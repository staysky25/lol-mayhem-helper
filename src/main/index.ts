import * as fs from 'fs';
import * as path from 'path';
import { app, ipcMain, utilityProcess, type UtilityProcess } from 'electron';
import {
  computeChampSelectLayout,
  computeChatBoxRoi,
  computeGameAugmentLayout,
  computeSymmetricFourCardOverlayRects,
  DEFAULT_CALIBRATION
} from '@shared/layoutCalculator';
import type {
  AppSettings,
  AugmentRecommendation,
  BenchChampBadge,
  ChampCardRecommendation,
  HealthStatus,
  Rect,
  TeammateChampBadge
} from '@shared/types';
import type {
  VisionChampCardSlotResult,
  VisionConfigMessage,
  VisionOutMessage
} from '../worker/visionWorker';
import { getMergedPickedItemAdvice } from './data/augmentItemEngine';
import { DataSyncService } from './data/dataSyncService';
import { generateChampionPlaystyle } from './data/playstyleGen';
import { computeChampionTier, scoreAugmentCandidates } from './data/synergyEngine';
import { importConsolidatedItemSet } from './league/itemSetImporter';
import { LcuClient, type LcuChampSelectSession, type LcuCurrentSummoner } from './league/lcuClient';
import { LiveClientWatcher, type LiveGameSnapshot } from './league/liveClient';
import { SpellAutoImporter } from './league/spellImporter';
import {
  clearActiveMatch,
  loadRestorableActiveMatch,
  saveActiveMatch
} from './state/matchPersistence';
import { MatchStateMachine } from './state/matchStateMachine';
import { HotkeyManager } from './win32/hotkeyManager';
import {
  acquireSingleInstance,
  disableConsoleQuickEdit,
  initDpiAwareness,
  isRunningAsAdmin,
  releaseSingleInstance,
  setLowProcessPriority
} from './win32/processGuard';
import {
  detectExclusiveFullscreen,
  findLeagueClientWindow,
  findLeagueGameWindow,
  getCursorScreenPos,
  isLeagueGameWindowPresent,
  isLeftMouseButtonPressed,
  isTargetEffectivelyForeground,
  type TrackedWindow
} from './win32/windowTracker';
import { OverlayManager } from './windows/overlayManager';
import { PanelAndTrayManager, registerProcessTeardownCleanup } from './windows/panelWindow';

// 1. Line-1 critical guards BEFORE creating any window or reading coordinates
initDpiAwareness();
disableConsoleQuickEdit();
setLowProcessPriority();

const ARAM_MAYHEM_QUEUE_IDS = new Set([2400, 3270]);
const STANDARD_ARAM_QUEUE_IDS = new Set([450]);

function resolveResourcePath(...segments: string[]): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'resources', ...segments);
  }
  return path.join(process.cwd(), 'resources', ...segments);
}

function loadSettings(settingsPath: string): AppSettings {
  const defaults: AppSettings = {
    autoImportSpells: true,
    flashKey: 'F',
    autoImportItemSets: true,
    mmrBand: 'normal',
    excludeFromCapture: false,
    showInStandardAram: false,
    enableChatWatcher: true,
    ocrThreads: 1,
    calibration: { ...DEFAULT_CALIBRATION }
  };
  try {
    if (fs.existsSync(settingsPath)) {
      const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Partial<AppSettings>;
      return {
        ...defaults,
        ...parsed,
        calibration: { ...defaults.calibration, ...(parsed.calibration ?? {}) }
      };
    }
  } catch {
    // ignore corrupted config
  }
  return defaults;
}

function saveSettings(settingsPath: string, settings: AppSettings): void {
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8');
}

async function bootstrap(): Promise<void> {
  const replaceMode = process.argv.includes('--replace');
  let panelManager: PanelAndTrayManager | null = null;
  let overlayManager: OverlayManager | null = null;
  let worker: UtilityProcess | null = null;
  let hotkeyManager: HotkeyManager | null = null;
  let mousePollTimer: NodeJS.Timeout | null = null;
  const lcu = new LcuClient();
  const liveClient = new LiveClientWatcher();

  const cleanupAll = () => {
    if (mousePollTimer) {
      clearInterval(mousePollTimer);
      mousePollTimer = null;
    }
    hotkeyManager?.stop();
    lcu.stop();
    liveClient.stop();
    try {
      worker?.kill();
    } catch {
      // ignore
    }
    overlayManager?.destroy();
    panelManager?.cleanup();
    releaseSingleInstance();
  };

  registerProcessTeardownCleanup(cleanupAll);

  const gotLock = await acquireSingleInstance(replaceMode, () => {
    cleanupAll();
    app.quit();
  });
  if (!gotLock) {
    app.quit();
    return;
  }

  await app.whenReady();

  const userDataDir = app.getPath('userData');
  const logPath = path.join(userDataDir, 'helper.log');
  const logLine = (msg: string) => {
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
    } catch {
      // ignore
    }
  };
  logLine(`Started pid=${process.pid} admin=${isRunningAsAdmin()} replace=${replaceMode}`);
  app.on('before-quit', () => logLine('Event: before-quit'));
  app.on('window-all-closed', () => logLine('Event: window-all-closed'));

  const settingsPath = path.join(userDataDir, 'settings.json');
  let settings = loadSettings(settingsPath);

  const dataService = new DataSyncService({
    snapshotDir: resolveResourcePath('data', 'snapshot'),
    cacheDir: path.join(userDataDir, 'cache'),
    rulesPath: resolveResourcePath('data', 'synergy_rules.json')
  });
  dataService.loadLocalSnapshot(settings.mmrBand);

  const stateMachine = new MatchStateMachine();
  const spellImporter = new SpellAutoImporter();
  overlayManager = new OverlayManager();
  overlayManager.init(settings.excludeFromCapture, logLine);

  panelManager = new PanelAndTrayManager();
  panelManager.createPanel();

  let trackedClient: TrackedWindow | null = null;
  let trackedGame: TrackedWindow | null = null;
  let latestSession: LcuChampSelectSession | null = null;
  let activeQueueId = 0;
  let activeGameMode = '';
  let lastSpellToast: string | null = null;
  let lastItemSetKey = '';
  let liveSnapshot: LiveGameSnapshot = {
    state: 'disconnected',
    gameTime: 0,
    level: 0,
    isDead: false,
    championName: '',
    localPlayerNames: [],
    otherPlayerNames: []
  };
  let localChampionId = 0;
  let activeGameId = 0;
  let restoredActiveMatch = false;
  const activeMatchPath = path.join(userDataDir, 'active_match.json');
  let currentCards: AugmentRecommendation[] = [];
  let currentPendingSlots: number[] = [];
  let activeAugmentCardCount: 3 | 4 = 3;
  let detectedChampCards: { cardCount: 2 | 3; slots: VisionChampCardSlotResult[] } | null = null;
  let lastChampScanBoundsKey = '';
  let lastPendingTransmuteSent: string | null = null;
  let ocrModelReady = false;
  let ocrLastMs = 0;
  let displayMode: HealthStatus['displayMode'] = 'unknown';
  let lastWarning: string | null = null;
  let calibrationMode = false;
  let visionMode: HealthStatus['visionMode'] = 'sleep';

  const persistPickedAugments = () => {
    saveActiveMatch(activeMatchPath, {
      gameId: activeGameId,
      championId: localChampionId,
      pickedAugments: stateMachine.pickedAugments,
      savedAtMs: Date.now()
    });
  };

  const tryRestoreActiveMatch = () => {
    if (restoredActiveMatch || stateMachine.pickedAugments.length > 0) return;
    if (activeGameId <= 0 && !(localChampionId > 0 && liveSnapshot.state === 'in_game')) return;
    const restored = loadRestorableActiveMatch(activeMatchPath, {
      gameId: activeGameId,
      championId: localChampionId,
      gameTime: liveSnapshot.gameTime
    });
    if (restored.length > 0) {
      stateMachine.restorePickedAugments(restored);
      restoredActiveMatch = true;
      logLine(
        `Restored ${restored.length} picked augments from active_match.json: ${restored.map((p) => p.name).join(', ')}`
      );
    }
  };

  let prevLeftDown = false;
  let prevHoveredCardSlot: number | null = null;
  let wasModalOpenForClick = false;
  const sampleModalCursorAndClick = (forceCaptureOnDisappear: boolean): void => {
    try {
      const modalOpen =
        stateMachine.phase === 'IN_GAME_OVERLAY' &&
        (currentCards.length > 0 || forceCaptureOnDisappear) &&
        trackedGame !== null;
      if (!modalOpen || !trackedGame) {
        if (wasModalOpenForClick) {
          wasModalOpenForClick = false;
          prevLeftDown = false;
          prevHoveredCardSlot = null;
        }
        return;
      }

      if (!wasModalOpenForClick) {
        wasModalOpenForClick = true;
        prevHoveredCardSlot = null;
        // Drain stale LSB latch once on modal open so prior combat clicks never misfire
        prevLeftDown = isLeftMouseButtonPressed().isDown;
        if (!forceCaptureOnDisappear) return;
      }

      const { isDown, wasPressed } = isLeftMouseButtonPressed();
      const pressedEdge = isDown && !prevLeftDown;
      prevLeftDown = isDown;

      const cursor = getCursorScreenPos();
      if (!cursor) return;
      const nowMs = Date.now();
      const layout = computeGameAugmentLayout(
        trackedGame.clientRect,
        settings.calibration,
        activeAugmentCardCount
      );

      let hoveredCardSlot: number | null = null;
      for (let i = 0; i < layout.cardBounds.length; i++) {
        const b = layout.cardBounds[i];
        const rerollMinY = layout.rerollButtonRects[i]?.y ?? layout.collapseZoneMinY;
        const maxBottom = Math.min(
          rerollMinY - 3,
          Math.max(b.y + b.height + 16, layout.collapseZoneMinY - 2)
        );
        if (
          cursor.x >= b.x - 6 &&
          cursor.x <= b.x + b.width + 6 &&
          cursor.y >= b.y - 6 &&
          cursor.y <= maxBottom
        ) {
          hoveredCardSlot = i;
          break;
        }
      }

      const stableSlotQuickClick =
        wasPressed && hoveredCardSlot !== null && prevHoveredCardSlot === hoveredCardSlot;
      const clicked = pressedEdge || wasPressed;
      const cardClicked =
        pressedEdge || stableSlotQuickClick || (forceCaptureOnDisappear && wasPressed);
      prevHoveredCardSlot = hoveredCardSlot;

      const inRerollZone = layout.rerollButtonRects.some(
        (r) =>
          cursor.x >= r.x &&
          cursor.x <= r.x + r.width &&
          cursor.y >= r.y &&
          cursor.y <= r.y + r.height
      );
      const inCollapseZone = cursor.y >= layout.collapseZoneMinY && !inRerollZone;

      if (hoveredCardSlot !== null) {
        stateMachine.updateCursorPosition(hoveredCardSlot, false, nowMs);
        if (cardClicked) {
          stateMachine.recordCardClick(hoveredCardSlot, nowMs);
          logLine(`Card click locked: slot=${hoveredCardSlot} (edge=${pressedEdge})`);
        }
      } else if (inRerollZone) {
        stateMachine.updateCursorPosition(null, true, nowMs);
        if (clicked) {
          stateMachine.recordRerollClick();
        }
      } else {
        stateMachine.updateCursorPosition(null, inCollapseZone, nowMs);
        if (clicked) {
          stateMachine.recordOutsideClick(nowMs);
        }
      }
    } catch {
      // ignore cursor polling errors cleanly
    }
  };

  const getModelDir = () => {
    const bundled = resolveResourcePath('models');
    if (fs.existsSync(path.join(bundled, 'ch_ppocr_rec.onnx'))) return bundled;
    return path.join(userDataDir, 'models');
  };

  // Start background Vision Worker in an isolated low-priority utilityProcess
  const workerPath = path.join(__dirname, 'visionWorker.js');
  if (fs.existsSync(workerPath)) {
    worker = utilityProcess.fork(workerPath);
    worker.on('message', (raw) => {
      const msg = raw as VisionOutMessage;
      if (msg.type === 'ready') {
        ocrModelReady = msg.ocrModelReady;
        logLine(`Vision worker ready: ocrModelReady=${ocrModelReady}`);
      } else if (msg.type === 'champ-cards') {
        ocrLastMs = msg.elapsedMs;
        detectedChampCards = { cardCount: msg.cardCount, slots: msg.slots };
        logLine(
          `Champ select random cards detected (${msg.elapsedMs}ms, ${msg.cardCount}-card): ${msg.slots.map((s) => `${s.slotIndex}:${s.name}/${s.title}(${s.confidence})`).join(', ')}`
        );
      } else if (msg.type === 'champ-cards-cleared') {
        detectedChampCards = null;
      } else if (msg.type === 'augment-cards') {
        ocrLastMs = msg.elapsedMs;
        currentPendingSlots = msg.pendingSlots ?? [];
        activeAugmentCardCount = msg.cardCount ?? 3;
        if (msg.slots.length === 0 && stateMachine.phase === 'IN_GAME_OVERLAY') {
          sampleModalCursorAndClick(true);
        }
        const rawHint =
          msg.unmatchedRawTexts && Object.keys(msg.unmatchedRawTexts).length > 0
            ? ` raw=${JSON.stringify(msg.unmatchedRawTexts)}`
            : '';
        logLine(
          `Augment cards detected (${msg.elapsedMs}ms, ${activeAugmentCardCount}-card): ${msg.slots.map((s) => `${s.slotIndex}:${s.name}(${s.confidence})`).join(', ')}${currentPendingSlots.length > 0 ? ` pending=[${currentPendingSlots.join(',')}]` : ''}${rawHint}`
        );
        stateMachine.onAugmentCardsDetected(
          msg.slots.map((s) => ({ slotIndex: s.slotIndex, augmentId: s.augmentId }))
        );
        if (trackedGame) {
          const layout = computeGameAugmentLayout(
            trackedGame.clientRect,
            settings.calibration,
            activeAugmentCardCount
          );
          const rectsToUse =
            activeAugmentCardCount === 4
              ? computeSymmetricFourCardOverlayRects(
                  trackedGame.clientRect,
                  settings.calibration,
                  msg.slots
                )
              : layout.overlayRects;
          currentCards =
            msg.slots.length > 0
              ? scoreAugmentCandidates(
                  localChampionId,
                  msg.slots.map((s) => ({
                    slotIndex: s.slotIndex,
                    augmentId: s.augmentId,
                    matchConfidence: s.confidence,
                    matchSource: 'ocr',
                    rect: rectsToUse[s.slotIndex] ?? rectsToUse[0]
                  })),
                  stateMachine.pickedAugments,
                  dataService.getStore()
                )
              : [];
        }
      } else if (msg.type === 'augment-cleared') {
        if (stateMachine.phase === 'IN_GAME_OVERLAY') {
          sampleModalCursorAndClick(true);
        }
        currentCards = [];
        currentPendingSlots = [];
        activeAugmentCardCount = 3;
        const picked = stateMachine.onAugmentModalClosed(
          dataService.getStore().augments,
          settings.enableChatWatcher
        );
        if (picked) {
          persistPickedAugments();
          logLine(
            `Picked augment recorded: ${picked.name} (id=${picked.augmentId}, level=${picked.pickedAtLevel}, total=${stateMachine.pickedAugments.length})`
          );
        } else {
          logLine(
            `Augment modal closed without recorded pick (total=${stateMachine.pickedAugments.length})`
          );
        }
      } else if (msg.type === 'chat-augments') {
        ocrLastMs = msg.elapsedMs;
        const before = stateMachine.pickedAugments.map((p) => `${p.augmentId}:${p.source}`).join(',');
        stateMachine.applyChatAugmentEvents(msg.events);
        const after = stateMachine.pickedAugments.map((p) => `${p.augmentId}:${p.source}`).join(',');
        logLine(
          `Chat augments detected (${msg.elapsedMs}ms): ${msg.events.map((e) => `${e.name}[transmute=${e.isTransmuteResult}]`).join(', ')}${before !== after ? ` -> updated=[${stateMachine.pickedAugments.map((p) => `${p.name}(${p.source})`).join(', ')}]` : ''}`
        );
        persistPickedAugments();
      } else if (msg.type === 'chat-debug') {
        logLine(`Chat OCR raw (${msg.elapsedMs}ms): ${JSON.stringify(msg.lines)}`);
      } else if (msg.type === 'error') {
        lastWarning = msg.message;
        logLine(`Vision error: ${msg.message}`);
      }
    });
  }

  const pushVisionConfig = (
    mode: HealthStatus['visionMode'],
    resetChatHashes = false,
    forceRescan = false
  ) => {
    if (!worker) return;
    const store = dataService.getStore();
    const clientRect: Rect | null = trackedClient?.clientRect ?? null;
    const gameRect: Rect | null = trackedGame?.clientRect ?? null;
    const effectiveMode: HealthStatus['visionMode'] =
      mode === 'champ_card_scan'
        ? clientRect
          ? 'champ_card_scan'
          : 'sleep'
        : gameRect
          ? mode
          : 'sleep';
    visionMode = effectiveMode;

    const layout3 = gameRect ? computeGameAugmentLayout(gameRect, settings.calibration, 3) : null;
    const layout4 = gameRect ? computeGameAugmentLayout(gameRect, settings.calibration, 4) : null;
    const champLayout2 = clientRect
      ? computeChampSelectLayout(clientRect, 2, 0, settings.calibration)
      : null;
    const champLayout3 = clientRect
      ? computeChampSelectLayout(clientRect, 3, 0, settings.calibration)
      : null;
    const chatRoi = gameRect ? computeChatBoxRoi(gameRect, settings.calibration) : null;

    const heroesForWorker: Record<string, { name: string; title: string }> = {};
    for (const [hid, h] of Object.entries(store.heroes)) {
      heroesForWorker[hid] = { name: h.name, title: h.title };
    }

    const cfg: VisionConfigMessage = {
      type: 'config',
      mode: effectiveMode,
      ocrTitleRois: layout3?.ocrTitleRois ?? [],
      ocrTitleRois4: layout4?.ocrTitleRois ?? [],
      darkBackdropSampleRoi: layout3?.darkBackdropSampleRoi ?? null,
      darkBackdropSampleRois: layout3?.darkBackdropSampleRois ?? [],
      darkBackdropSampleRois4: layout4?.darkBackdropSampleRois ?? [],
      champTitleRois2: champLayout2?.cardTitleRois ?? [],
      champTitleRois3: champLayout3?.cardTitleRois ?? [],
      heroes: heroesForWorker,
      chatBoxRoi: chatRoi,
      localPlayerNames: liveSnapshot.localPlayerNames,
      otherPlayerNames: liveSnapshot.otherPlayerNames,
      pendingTransmuteId: stateMachine.getPendingTransmuteId(),
      augments: store.augments,
      modelDir: getModelDir(),
      ocrThreads: settings.ocrThreads,
      resetChatHashes,
      forceRescan
    };
    worker.postMessage(cfg);
  };

  // Trigger initial Vision Worker model load so Control Panel immediately reflects ONNX readiness
  pushVisionConfig('sleep');

  interface LcuTeamMember {
    championId?: number;
    summonerId?: number;
  }

  interface LcuGameflowSessionResponse {
    phase?: string;
    gameData?: {
      gameId?: number;
      queue?: { id?: number; gameMode?: string };
      playerChampionSelections?: Array<{ championId?: number }>;
      teamOne?: LcuTeamMember[];
      teamTwo?: LcuTeamMember[];
    };
  }

  const refreshItemSetFromSession = async (flowArg?: LcuGameflowSessionResponse): Promise<void> => {
    if (!settings.autoImportItemSets) return;
    try {
      const flow =
        flowArg ?? (await lcu.get<LcuGameflowSessionResponse>('/lol-gameflow/v1/session'));
      const t1 = flow?.gameData?.teamOne ?? [];
      const t2 = flow?.gameData?.teamTwo ?? [];
      let mySummonerId = 0;
      try {
        const summ = await lcu.get<LcuCurrentSummoner>('/lol-summoner/v1/current-summoner');
        mySummonerId = summ?.summonerId ?? 0;
      } catch {
        // ignore
      }

      if (localChampionId === 0 && mySummonerId > 0) {
        const meInTeams = [...t1, ...t2].find((p) => p.summonerId === mySummonerId);
        if (meInTeams?.championId && meInTeams.championId > 0) {
          localChampionId = meInTeams.championId;
        }
      }
      if (localChampionId <= 0) return;

      let enemyTeam: LcuTeamMember[] = [];
      if (mySummonerId > 0) {
        if (t1.some((p) => p.summonerId === mySummonerId)) enemyTeam = t2;
        else if (t2.some((p) => p.summonerId === mySummonerId)) enemyTeam = t1;
      }
      if (enemyTeam.length === 0) {
        const inT1 = t1.some((p) => p.championId === localChampionId);
        const inT2 = t2.some((p) => p.championId === localChampionId);
        if (inT1 && !inT2) enemyTeam = t2;
        else if (inT2 && !inT1) enemyTeam = t1;
      }

      const enemyChampionIds = enemyTeam
        .map((p) => p.championId ?? 0)
        .filter((id) => id > 0);
      const nextKey = `${localChampionId}|${enemyChampionIds.join(',')}`;
      if (nextKey === lastItemSetKey) return;
      lastItemSetKey = nextKey;

      const res = await importConsolidatedItemSet({
        lcu,
        championId: localChampionId,
        store: dataService.getStore(),
        enemyChampionIds,
        lolInstallDir: lcu.getCredentials()?.installDir
      });
      logLine(
        `ItemSet import champ=${localChampionId} enemies=[${enemyChampionIds.join(',')}]: ${JSON.stringify(res)}`
      );
    } catch {
      // ignore transient LCU query errors cleanly
    }
  };

  // LCU Event Wiring
  lcu.on('connected', async () => {
    try {
      const flow = await lcu.get<LcuGameflowSessionResponse>('/lol-gameflow/v1/session');
      activeGameId = flow?.gameData?.gameId ?? 0;
      activeQueueId = flow?.gameData?.queue?.id ?? 0;
      activeGameMode = flow?.gameData?.queue?.gameMode ?? '';
      if (localChampionId === 0 && flow?.gameData?.playerChampionSelections?.[0]?.championId) {
        localChampionId = flow.gameData.playerChampionSelections[0].championId;
      }
      logLine(`LCU connected port=${lcu.getCredentials()?.port} gameId=${activeGameId} queueId=${activeQueueId} mode=${activeGameMode} champ=${localChampionId}`);
      tryRestoreActiveMatch();
      if (flow?.phase === 'GameStart' || flow?.phase === 'InProgress') {
        void refreshItemSetFromSession(flow);
      }
    } catch {
      // ignore
    }
  });

  lcu.on('gameflow-phase', async (phase: string) => {
    logLine(`Gameflow phase=${phase}`);
    stateMachine.onGameflowPhase(phase);
    if (phase === 'ChampSelect') {
      localChampionId = 0;
      activeGameId = 0;
      restoredActiveMatch = false;
      clearActiveMatch(activeMatchPath);
      detectedChampCards = null;
      lastChampScanBoundsKey = '';
      spellImporter.reset();
      lastItemSetKey = '';
      lastSpellToast = null;
      try {
        const flow = await lcu.get<LcuGameflowSessionResponse>('/lol-gameflow/v1/session');
        activeGameId = flow?.gameData?.gameId ?? 0;
        activeQueueId = flow?.gameData?.queue?.id ?? 0;
        activeGameMode = flow?.gameData?.queue?.gameMode ?? '';
      } catch {
        // ignore
      }
    } else if (phase === 'GameStart' || phase === 'InProgress') {
      latestSession = null;
      detectedChampCards = null;
      try {
        const flow = await lcu.get<LcuGameflowSessionResponse>('/lol-gameflow/v1/session');
        if (activeGameId === 0) {
          activeGameId = flow?.gameData?.gameId ?? 0;
        }
        await refreshItemSetFromSession(flow);
      } catch {
        await refreshItemSetFromSession();
      }
    } else if (phase === 'None' || phase === 'Lobby' || phase === 'EndOfGame') {
      latestSession = null;
      detectedChampCards = null;
      activeGameId = 0;
      lastItemSetKey = '';
      restoredActiveMatch = false;
      clearActiveMatch(activeMatchPath);
    }
  });

  lcu.on('champ-select', (session: LcuChampSelectSession) => {
    latestSession = session;
    if (session.queueId && session.queueId > 0) {
      activeQueueId = session.queueId;
    }
    if (stateMachine.phase === 'IDLE') {
      stateMachine.onGameflowPhase('ChampSelect');
    }
    const me = session.myTeam?.find((p) => p.cellId === session.localPlayerCellId);
    const champId = me?.championId ?? me?.championPickIntent ?? 0;
    if (champId > 0) {
      localChampionId = champId;
      const queueMatched =
        ARAM_MAYHEM_QUEUE_IDS.has(activeQueueId) ||
        activeGameMode === 'KIWI' ||
        (settings.showInStandardAram && STANDARD_ARAM_QUEUE_IDS.has(activeQueueId)) ||
        activeQueueId <= 0;

      if (queueMatched && settings.autoImportSpells && me?.championId) {
        void spellImporter
          .maybeImport({
            lcu,
            championId: me.championId,
            currentSpell1Id: me.spell1Id,
            currentSpell2Id: me.spell2Id,
            flashKey: settings.flashKey,
            store: dataService.getStore()
          })
          .then((toast) => {
            if (toast) lastSpellToast = toast;
          });
      }
    }
  });

  liveClient.on('snapshot', (snap: LiveGameSnapshot) => {
    const prevState = liveSnapshot.state;
    liveSnapshot = snap;
    if (localChampionId === 0 && snap.championName) {
      const heroes = dataService.getStore().heroes;
      const found = Object.entries(heroes).find(
        ([, h]) => h.name === snap.championName || h.title === snap.championName
      );
      if (found) {
        localChampionId = Number.parseInt(found[0], 10);
        logLine(`Resolved champion from 2999: ${snap.championName} -> id=${localChampionId}`);
      }
    }
    stateMachine.onLiveSnapshot(snap);
    if (prevState !== 'in_game' && snap.state === 'in_game') {
      currentCards = [];
      currentPendingSlots = [];
      activeAugmentCardCount = 3;
      tryRestoreActiveMatch();
      pushVisionConfig('sleep', true);
    } else if (snap.state === 'disconnected' && prevState !== 'disconnected') {
      currentCards = [];
      currentPendingSlots = [];
      activeAugmentCardCount = 3;
      activeGameId = 0;
      restoredActiveMatch = false;
      clearActiveMatch(activeMatchPath);
    }
  });

  lcu.start(() => trackedClient?.pid);
  liveClient.start(isLeagueGameWindowPresent);

  // Hotkeys + Tray
  const toggleOverlays = () => {
    overlayManager?.setUserHidden(!overlayManager.isUserHidden());
  };
  const triggerManualScan = () => {
    stateMachine.triggerManualScan();
    pushVisionConfig('augment_scan', false, true);
  };

  panelManager.createTray({
    onToggleOverlays: toggleOverlays,
    onManualScan: triggerManualScan,
    onQuit: () => {
      panelManager?.markQuitting();
      cleanupAll();
      app.quit();
    }
  });

  hotkeyManager = new HotkeyManager(() => {
    return (
      (trackedGame && isTargetEffectivelyForeground(trackedGame.hwnd)) ||
      (trackedClient && isTargetEffectivelyForeground(trackedClient.hwnd)) ||
      false
    );
  });
  hotkeyManager.start({
    onManualScan: triggerManualScan,
    onToggleOverlays: toggleOverlays,
    onToggleCalibration: () => {
      calibrationMode = !calibrationMode;
    }
  });

  // Fast read-only hover + click tracker active ONLY while augment modal cards are open
  mousePollTimer = setInterval(() => {
    sampleModalCursorAndClick(false);
  }, 10);

  // Main UI / Tracking / Gating Loop (250ms, fault-isolated)
  let lastVisionMode: HealthStatus['visionMode'] = 'sleep';
  setInterval(() => {
    try {
      trackedClient = findLeagueClientWindow();
      trackedGame = findLeagueGameWindow();

      if (trackedGame) {
        const isExcl = detectExclusiveFullscreen(trackedGame);
        displayMode = isExcl ? 'exclusive_fullscreen' : 'borderless_or_windowed';
        if (isExcl) {
          panelManager?.notifyExclusiveFullscreen();
        }
      } else {
        displayMode = 'unknown';
      }

      // Evaluate Champ Select context first so champ_card_scan gating is synchronized
      const store = dataService.getStore();
      const clientFg = trackedClient ? isTargetEffectivelyForeground(trackedClient.hwnd) : false;
      const session = latestSession;
      const showChamp =
        stateMachine.phase === 'CHAMP_SELECT' &&
        Boolean(trackedClient) &&
        clientFg &&
        Boolean(session) &&
        (ARAM_MAYHEM_QUEUE_IDS.has(activeQueueId) ||
          activeGameMode === 'KIWI' ||
          (settings.showInStandardAram && STANDARD_ARAM_QUEUE_IDS.has(activeQueueId)) ||
          activeQueueId <= 0);

      const me = session?.myTeam?.find((p) => p.cellId === session.localPlayerCellId);
      const bench = session?.benchChampions ?? [];
      const priorityBench = bench.filter((b) => b.isPriority === true);
      const myChampId = me?.championId ?? me?.championPickIntent ?? 0;
      if (myChampId > 0 || stateMachine.phase !== 'CHAMP_SELECT') {
        detectedChampCards = null;
      }

      const wantsChampCardScan = showChamp && myChampId === 0 && priorityBench.length === 0;

      // Evaluate gating for vision worker
      const gameFg = trackedGame ? isTargetEffectivelyForeground(trackedGame.hwnd) : false;
      const gating = stateMachine.evaluateVisionGating(Date.now(), settings.enableChatWatcher);
      const nextMode: HealthStatus['visionMode'] = wantsChampCardScan
        ? 'champ_card_scan'
        : stateMachine.phase === 'CHAT_VERIFY' && gating.shouldScanChat
          ? 'chat_verify'
          : gating.shouldScanAugments
            ? 'augment_scan'
            : gating.shouldScanChat
              ? 'chat_verify'
              : gating.shouldAmbientWatch && gameFg
                ? 'ambient_watch'
                : 'sleep';

      const champBoundsKey = trackedClient
        ? `${trackedClient.clientRect.x},${trackedClient.clientRect.y},${trackedClient.clientRect.width},${trackedClient.clientRect.height}`
        : '';

      const currentPendingTransmute = stateMachine.getPendingTransmuteId();
      if (
        nextMode !== lastVisionMode ||
        (nextMode === 'champ_card_scan' && champBoundsKey !== lastChampScanBoundsKey) ||
        (nextMode === 'chat_verify' && currentPendingTransmute !== lastPendingTransmuteSent)
      ) {
        lastVisionMode = nextMode;
        lastChampScanBoundsKey = nextMode === 'champ_card_scan' ? champBoundsKey : '';
        lastPendingTransmuteSent = currentPendingTransmute;
        logLine(
          `Vision mode -> ${nextMode} (clientRect=${trackedClient ? JSON.stringify(trackedClient.clientRect) : 'null'}, gameRect=${trackedGame ? JSON.stringify(trackedGame.clientRect) : 'null'}, level=${stateMachine.currentLevel})`
        );
        pushVisionConfig(nextMode);
      }

      if (showChamp && trackedClient && session) {
        const usePriorityCards = priorityBench.length > 0;
        const useOcrRandomCards =
          !usePriorityCards &&
          myChampId === 0 &&
          detectedChampCards !== null &&
          detectedChampCards.slots.length > 0;

        const sortedTeam = [...(session.myTeam ?? [])].sort((a, b) => a.cellId - b.cellId);
        let layoutCardCount = 1;
        let cardSpecs: Array<{ slotIndex: number; championId: number; fallbackName?: string; fallbackTitle?: string }> = [];
        let useSummaryRect = false;

        if (usePriorityCards) {
          const cardChampIds = Array.from(
            new Set(
              [myChampId > 0 ? myChampId : localChampionId, ...priorityBench.slice(0, 2).map((b) => b.championId)].filter(
                (id) => id > 0
              )
            )
          ).slice(0, 3);
          layoutCardCount = Math.max(1, Math.min(3, cardChampIds.length));
          cardSpecs = cardChampIds.map((cid, idx) => ({ slotIndex: idx, championId: cid }));
        } else if (useOcrRandomCards && detectedChampCards) {
          layoutCardCount = detectedChampCards.cardCount;
          cardSpecs = detectedChampCards.slots.map((s) => ({
            slotIndex: s.slotIndex,
            championId: s.championId,
            fallbackName: s.name,
            fallbackTitle: s.title
          }));
        } else {
          useSummaryRect = true;
          const activeCid = myChampId > 0 ? myChampId : localChampionId;
          if (activeCid > 0) {
            cardSpecs = [{ slotIndex: 0, championId: activeCid }];
          }
        }

        const layout = computeChampSelectLayout(
          trackedClient.clientRect,
          layoutCardCount,
          bench.length,
          settings.calibration,
          sortedTeam.length
        );

        const cards: ChampCardRecommendation[] = cardSpecs.map((spec) => {
          const hero = store.heroes[String(spec.championId)];
          const wr = hero?.win_rate ?? 0.5;
          return {
            slotIndex: spec.slotIndex,
            championId: spec.championId,
            name: hero?.name ?? spec.fallbackName ?? `英雄#${spec.championId}`,
            title: hero?.title ?? spec.fallbackTitle ?? '',
            tier: computeChampionTier(wr),
            winRate: wr,
            pickRate: hero?.pick_rate ?? 0,
            rank: hero?.rank ?? 0,
            playstyle: generateChampionPlaystyle(spec.championId, store),
            rect: useSummaryRect
              ? layout.currentHeroSummaryRect
              : (layout.cardOverlayRects[spec.slotIndex] ?? layout.cardOverlayRects[0])
          };
        });

        const benchBadges: BenchChampBadge[] = bench.slice(0, 10).map((b, idx) => {
          const hero = store.heroes[String(b.championId)];
          const wr = hero?.win_rate ?? 0.5;
          return {
            slotIndex: idx,
            championId: b.championId,
            name: hero?.name ?? `#${b.championId}`,
            tier: computeChampionTier(wr),
            winRate: wr,
            rect: layout.benchBadgeRects[idx] ?? { x: 0, y: 0, width: 52, height: 18 }
          };
        });

        const teammateBadges: TeammateChampBadge[] = sortedTeam.flatMap((member, idx) => {
          if (member.championId <= 0) return [];
          const rect = layout.teammateBadgeRects[idx];
          if (!rect) return [];
          const hero = store.heroes[String(member.championId)];
          const wr = hero?.win_rate ?? 0.5;
          return [
            {
              slotIndex: idx,
              cellId: member.cellId,
              championId: member.championId,
              name: hero?.name ?? `#${member.championId}`,
              tier: computeChampionTier(wr),
              winRate: wr,
              isLocalPlayer: member.cellId === session.localPlayerCellId,
              rect
            }
          ];
        });

        const hasVisibleContent =
          cards.length > 0 || benchBadges.length > 0 || teammateBadges.length > 0;
        overlayManager?.updateChampOverlay(trackedClient.clientRect, {
          visible: hasVisibleContent,
          viewportOrigin: { x: trackedClient.clientRect.x, y: trackedClient.clientRect.y },
          queueId: activeQueueId,
          localChampionId,
          spellToast: lastSpellToast,
          cards,
          benchBadges,
          teammateBadges,
          calibrationMode
        });
      } else {
        overlayManager?.updateChampOverlay(trackedClient?.clientRect ?? null, {
          visible: false,
          queueId: activeQueueId,
          localChampionId,
          spellToast: null,
          cards: [],
          benchBadges: [],
          teammateBadges: [],
          calibrationMode: false
        });
      }

      // Update In-Game Overlay
      const showGame =
        Boolean(trackedGame) &&
        gameFg &&
        (stateMachine.phase === 'IN_GAME_OVERLAY' ||
          stateMachine.phase === 'CHAT_VERIFY' ||
          calibrationMode ||
          currentCards.length > 0 ||
          currentPendingSlots.length > 0);

      if (showGame && trackedGame) {
        const layout = computeGameAugmentLayout(
          trackedGame.clientRect,
          settings.calibration,
          activeAugmentCardCount
        );
        const chatRoi = computeChatBoxRoi(trackedGame.clientRect, settings.calibration);
        const hero = store.heroes[String(localChampionId)];
        const itemAdvice = getMergedPickedItemAdvice(
          localChampionId,
          stateMachine.pickedAugments,
          store
        );

        overlayManager?.updateGameOverlay(trackedGame.clientRect, {
          visible: true,
          viewportOrigin: { x: trackedGame.clientRect.x, y: trackedGame.clientRect.y },
          championId: localChampionId,
          championName: hero?.name ?? liveSnapshot.championName,
          level: stateMachine.currentLevel,
          isDead: stateMachine.isDead,
          calibrationMode,
          chatVerifyActive: visionMode === 'chat_verify',
          cards: currentCards,
          pendingSlotRects: currentPendingSlots.map((slotIndex) => ({
            slotIndex,
            rect: layout.overlayRects[slotIndex] ?? layout.overlayRects[0]
          })),
          pickedAugments: stateMachine.pickedAugments,
          itemAdvice,
          ocrRois: layout.ocrTitleRois,
          chatRoi,
          statusBanner:
            visionMode === 'chat_verify' && stateMachine.getPendingTransmuteId() !== null
              ? '⏳ 等待质变结果（关商店或按 Z 自动同步）'
              : null
        });
      } else {
        overlayManager?.updateGameOverlay(trackedGame?.clientRect ?? null, {
          visible: false,
          championId: localChampionId,
          championName: '',
          level: stateMachine.currentLevel,
          isDead: stateMachine.isDead,
          calibrationMode: false,
          chatVerifyActive: false,
          cards: [],
          pendingSlotRects: [],
          pickedAugments: stateMachine.pickedAugments,
          itemAdvice: null,
          ocrRois: [],
          chatRoi: null,
          statusBanner: null
        });
      }

      const activeHero = store.heroes[String(localChampionId)];
      const activeChampLabel = activeHero
        ? `${activeHero.title} · ${activeHero.name}`
        : liveSnapshot.championName || undefined;
      const activeItemAdvice = getMergedPickedItemAdvice(
        localChampionId,
        stateMachine.pickedAugments,
        store
      );

      // Send health status to Control Panel
      panelManager?.sendHealth({
        isAdmin: isRunningAsAdmin(),
        lcuConnected: lcu.isConnected(),
        lcuPort: lcu.getCredentials()?.port ?? null,
        liveClientStatus: liveSnapshot.state,
        displayMode,
        matchPhase: stateMachine.phase,
        visionMode,
        ocrModelReady,
        ocrLastMs,
        dataPatch: store.patch,
        dataSeq: store.seq,
        dataSource: store.sourceLabel,
        championName: activeChampLabel,
        pickedAugments: stateMachine.pickedAugments,
        itemAdvice: activeItemAdvice,
        lastWarning
      });
    } catch (err) {
      lastWarning = err instanceof Error ? err.message : String(err);
    }
  }, 250);

  // IPC Handlers for Control Panel
  ipcMain.handle('panel:get-initial', () => {
    const store = dataService.getStore();
    const activeHero = store.heroes[String(localChampionId)];
    const activeChampLabel = activeHero
      ? `${activeHero.title} · ${activeHero.name}`
      : liveSnapshot.championName || undefined;
    return {
      settings,
      augments: store.augments,
      health: {
        isAdmin: isRunningAsAdmin(),
        lcuConnected: lcu.isConnected(),
        lcuPort: lcu.getCredentials()?.port ?? null,
        liveClientStatus: liveSnapshot.state,
        displayMode,
        matchPhase: stateMachine.phase,
        visionMode,
        ocrModelReady,
        ocrLastMs,
        dataPatch: store.patch,
        dataSeq: store.seq,
        dataSource: store.sourceLabel,
        championName: activeChampLabel,
        pickedAugments: stateMachine.pickedAugments,
        itemAdvice: getMergedPickedItemAdvice(
          localChampionId,
          stateMachine.pickedAugments,
          store
        ),
        lastWarning
      }
    };
  });

  ipcMain.handle('panel:update-settings', async (_ev, patch: Partial<AppSettings>) => {
    const prevBand = settings.mmrBand;
    settings = {
      ...settings,
      ...patch,
      calibration: { ...settings.calibration, ...(patch.calibration ?? {}) }
    };
    saveSettings(settingsPath, settings);
    overlayManager?.setExcludeFromCapture(settings.excludeFromCapture);
    if (patch.mmrBand && patch.mmrBand !== prevBand) {
      await dataService.syncLatest(settings.mmrBand);
    }
    return settings;
  });

  ipcMain.handle('panel:sync-data', async () => {
    const res = await dataService.syncLatest(settings.mmrBand);
    return {
      updated: res.updated,
      patch: res.store.patch,
      seq: res.store.seq,
      error: res.error
    };
  });

  ipcMain.handle('panel:manual-scan', () => {
    triggerManualScan();
  });

  ipcMain.handle('panel:toggle-calibration', () => {
    calibrationMode = !calibrationMode;
  });

  ipcMain.handle('panel:add-manual-augment', (_ev, augmentId: string) => {
    const meta = dataService.getStore().augments[augmentId];
    if (meta) {
      stateMachine.addManualAugment(augmentId, meta.name, meta.rarity);
      persistPickedAugments();
    }
  });

  ipcMain.handle('panel:remove-picked-augment', (_ev, augmentId: string) => {
    stateMachine.removePickedAugment(augmentId);
    persistPickedAugments();
  });

  // Initial background sync without blocking UI startup
  void dataService.syncLatest(settings.mmrBand);
}

void bootstrap();
