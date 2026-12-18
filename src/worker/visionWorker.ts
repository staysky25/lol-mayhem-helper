import {
  AugmentSlotTracker,
  type VisionCardSlotResult
} from '@shared/augmentSlotTracker';
import { buildAugmentIndex, matchAugmentName, type IndexedAugment } from '@shared/augmentTextMatcher';
import {
  buildChampionIndex,
  matchChampionName,
  type IndexedChampion
} from '@shared/championTextMatcher';
import { parseChatAugmentLines } from '@shared/chatLogParser';
import type { ChatAugmentEvent, RawAugment, Rect } from '@shared/types';
import { getWin32, WIN32_CONSTANTS } from '../main/win32/native';
import { OcrEngine } from './ocrEngine';
import {
  type BgraFrame,
  captureScreenRoiBgra,
  computeThumbnailMad,
  downsampleLumaThumbnail,
  isDarkAugmentBackdrop
} from './roiCapture';

export type { VisionCardSlotResult };

export type VisionMode =
  | 'sleep'
  | 'ambient_watch'
  | 'champ_card_scan'
  | 'augment_scan'
  | 'chat_verify';

export interface VisionChampCardSlotResult {
  slotIndex: number;
  championId: number;
  name: string;
  title: string;
  confidence: number;
  rawText: string;
}

export interface VisionConfigMessage {
  type: 'config';
  mode: VisionMode;
  ocrTitleRois: Rect[];
  ocrTitleRois4?: Rect[];
  darkBackdropSampleRoi: Rect | null;
  darkBackdropSampleRois?: Rect[];
  darkBackdropSampleRois4?: Rect[];
  champTitleRois2?: Rect[];
  champTitleRois3?: Rect[];
  heroes?: Record<string, { name: string; title: string }>;
  chatBoxRoi: Rect | null;
  localPlayerNames: string[];
  otherPlayerNames: string[];
  pendingTransmuteId?: string | null;
  augments: Record<string, RawAugment>;
  modelDir: string;
  ocrThreads: number;
  resetChatHashes?: boolean;
  forceRescan?: boolean;
}

export type VisionOutMessage =
  | { type: 'ready'; ocrModelReady: boolean }
  | {
      type: 'champ-cards';
      cardCount: 2 | 3;
      slots: VisionChampCardSlotResult[];
      elapsedMs: number;
    }
  | { type: 'champ-cards-cleared'; elapsedMs: number }
  | {
      type: 'augment-cards';
      slots: VisionCardSlotResult[];
      pendingSlots?: number[];
      unmatchedRawTexts?: Record<number, string>;
      cardCount: 3 | 4;
      elapsedMs: number;
    }
  | { type: 'augment-cleared'; elapsedMs: number }
  | { type: 'chat-augments'; events: ChatAugmentEvent[]; elapsedMs: number }
  | { type: 'chat-debug'; lines: string[]; elapsedMs: number }
  | { type: 'error'; message: string };

interface ProbeLayoutResult {
  cardCount: 3 | 4;
  thumbs: Uint8Array[];
  resultsMap: Map<number, VisionCardSlotResult | null>;
  unmatchedRaw: Record<number, string>;
  validCount: number;
  avgConf: number;
}

function lowerCurrentThreadPriority(): void {
  const win32 = getWin32();
  if (!win32) return;
  try {
    const hThread = win32.kernel32.GetCurrentThread();
    win32.kernel32.SetThreadPriority(hThread, WIN32_CONSTANTS.THREAD_PRIORITY_BELOW_NORMAL);
  } catch {
    // ignore
  }
}

class VisionWorkerRuntime {
  private mode: VisionMode = 'sleep';
  private ocrTitleRois: Rect[] = [];
  private ocrTitleRois4: Rect[] = [];
  private darkBackdropSampleRois: Rect[] = [];
  private darkBackdropSampleRois4: Rect[] = [];
  private champTitleRois2: Rect[] = [];
  private champTitleRois3: Rect[] = [];
  private chatBoxRoi: Rect | null = null;
  private localPlayerNames: string[] = [];
  private otherPlayerNames: string[] = [];
  private pendingTransmuteId: string | null = null;
  private augmentIndex: IndexedAugment[] = [];
  private championIndex: IndexedChampion[] = [];
  private seenChatHashes = new Set<string>();
  private ocr: OcrEngine | null = null;

  private activeCardCount: 3 | 4 | null = null;
  private prevProbeThumbs3: Array<Uint8Array | null> = [null, null, null];
  private prevProbeThumbs4: Array<Uint8Array | null> = [null, null, null, null];
  private tracker = new AugmentSlotTracker(3);
  private unmatchedRawCache: Record<number, string> = {};
  private prevChampThumbs2: Array<Uint8Array | null> = [null, null];
  private prevChampCenterThumb3: Uint8Array | null = null;
  private lastChampEmitKey = '';
  private hadChampCardsVisible = false;
  private prevChatThumb: Uint8Array | null = null;
  private lastChatDebugKey = '';
  private loopTimer: NodeJS.Timeout | null = null;
  private busy = false;
  private backoffMs = 0;

  public start(): void {
    lowerCurrentThreadPriority();

    if (process.parentPort) {
      process.parentPort.on('message', (ev) => {
        void this.handleMessage(ev.data as VisionConfigMessage);
      });
    }
  }

  private post(msg: VisionOutMessage): void {
    process.parentPort?.postMessage(msg);
  }

  private resetAllCardState(): void {
    this.activeCardCount = null;
    this.prevProbeThumbs3 = [null, null, null];
    this.prevProbeThumbs4 = [null, null, null, null];
    this.unmatchedRawCache = {};
    this.tracker.setSlotCount(3);
    this.tracker.reset();
  }

  private resetChampCardState(): void {
    this.prevChampThumbs2 = [null, null];
    this.prevChampCenterThumb3 = null;
    this.lastChampEmitKey = '';
    this.hadChampCardsVisible = false;
  }

  private async handleMessage(msg: VisionConfigMessage): Promise<void> {
    if (msg.type !== 'config') return;

    const prevMode = this.mode;
    this.mode = msg.mode;
    this.ocrTitleRois = msg.ocrTitleRois;
    this.ocrTitleRois4 = msg.ocrTitleRois4 ?? [];
    this.darkBackdropSampleRois =
      msg.darkBackdropSampleRois && msg.darkBackdropSampleRois.length > 0
        ? msg.darkBackdropSampleRois
        : msg.darkBackdropSampleRoi
          ? [msg.darkBackdropSampleRoi]
          : [];
    this.darkBackdropSampleRois4 = msg.darkBackdropSampleRois4 ?? [];

    const champRoisChanged =
      JSON.stringify(this.champTitleRois2) !== JSON.stringify(msg.champTitleRois2 ?? []) ||
      JSON.stringify(this.champTitleRois3) !== JSON.stringify(msg.champTitleRois3 ?? []);
    this.champTitleRois2 = msg.champTitleRois2 ?? [];
    this.champTitleRois3 = msg.champTitleRois3 ?? [];

    this.chatBoxRoi = msg.chatBoxRoi;
    this.localPlayerNames = msg.localPlayerNames;
    this.otherPlayerNames = msg.otherPlayerNames;
    this.pendingTransmuteId = msg.pendingTransmuteId ?? null;

    if (msg.mode !== 'champ_card_scan' || champRoisChanged) {
      if (prevMode === 'champ_card_scan' && msg.mode !== 'champ_card_scan') {
        this.resetChampCardState();
      } else if (champRoisChanged) {
        this.prevChampThumbs2 = [null, null];
        this.prevChampCenterThumb3 = null;
      }
    }

    if (msg.resetChatHashes) {
      this.seenChatHashes.clear();
      this.prevChatThumb = null;
      this.lastChatDebugKey = '';
    } else if (msg.mode === 'chat_verify' && prevMode !== 'chat_verify') {
      this.prevChatThumb = null;
      this.lastChatDebugKey = '';
    }

    if (msg.forceRescan) {
      this.resetAllCardState();
      this.resetChampCardState();
    }

    if (Object.keys(msg.augments).length > 0 && this.augmentIndex.length === 0) {
      this.augmentIndex = buildAugmentIndex(msg.augments);
    }

    if (msg.heroes && Object.keys(msg.heroes).length > 0 && this.championIndex.length === 0) {
      this.championIndex = buildChampionIndex(msg.heroes);
    }

    if (!this.ocr) {
      this.ocr = new OcrEngine({
        modelDir: msg.modelDir,
        threads: msg.ocrThreads
      });
      const ok = await this.ocr.init();
      this.post({ type: 'ready', ocrModelReady: ok });
    }

    this.scheduleLoop();
  }

  private scheduleLoop(): void {
    if (this.loopTimer) {
      clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }

    if (this.mode === 'sleep') {
      this.resetAllCardState();
      this.resetChampCardState();
      return;
    }

    const baseInterval =
      this.mode === 'augment_scan'
        ? this.tracker.hasPendingRetry()
          ? 150
          : 250
        : this.mode === 'champ_card_scan'
          ? 300
          : this.mode === 'ambient_watch'
            ? 1100
            : 700;
    const interval = this.backoffMs > 0 ? this.backoffMs : baseInterval;
    this.loopTimer = setTimeout(() => {
      void this.tick();
    }, interval);
  }

  private async tick(): Promise<void> {
    if (this.busy || this.mode === 'sleep') return;
    this.busy = true;
    const t0 = performance.now();

    try {
      if (this.mode === 'champ_card_scan') {
        await this.scanChampSelectCards(t0);
      } else if (this.mode === 'augment_scan') {
        await this.scanAugmentCards(t0);
      } else if (this.mode === 'ambient_watch') {
        await this.ambientProbeAugmentCards(t0);
      } else if (this.mode === 'chat_verify') {
        await this.scanChatBox(t0);
      }
      this.backoffMs = 0;
    } catch (err) {
      // Lockscreen / RDP WinDisc resilience: never crash worker thread; back off & retry
      this.backoffMs = Math.min(5000, this.backoffMs > 0 ? this.backoffMs * 2 : 1000);
      this.post({
        type: 'error',
        message: err instanceof Error ? err.message : String(err)
      });
    } finally {
      this.busy = false;
      this.scheduleLoop();
    }
  }

  private async recognizeChampionSlot(
    slotIndex: number,
    frame: BgraFrame
  ): Promise<VisionChampCardSlotResult | null> {
    if (!this.ocr) return null;
    const lines = await this.ocr.recognizeLines(frame, false);
    const joined = lines.map((l) => l.text).join('');
    const matched = matchChampionName(joined, this.championIndex);
    if (!matched) return null;
    return {
      slotIndex,
      championId: matched.championId,
      name: matched.name,
      title: matched.title,
      confidence: Number((matched.confidence * (lines[0]?.confidence ?? 0.9)).toFixed(3)),
      rawText: joined
    };
  }

  private async scanChampSelectCards(t0: number): Promise<void> {
    if (
      !this.ocr?.isReady() ||
      this.championIndex.length === 0 ||
      this.champTitleRois2.length !== 2 ||
      this.champTitleRois3.length !== 3
    ) {
      return;
    }

    const frames2 = this.champTitleRois2.map((roi) => captureScreenRoiBgra(roi));
    const thumbs2 = frames2.map((f) => downsampleLumaThumbnail(f));
    const centerFrame3 = captureScreenRoiBgra(this.champTitleRois3[1]);
    const centerThumb3 = downsampleLumaThumbnail(centerFrame3);

    const changed2 =
      !this.prevChampThumbs2[0] ||
      !this.prevChampThumbs2[1] ||
      computeThumbnailMad(this.prevChampThumbs2[0], thumbs2[0]) >= 2.0 ||
      computeThumbnailMad(this.prevChampThumbs2[1], thumbs2[1]) >= 2.0;
    const changed3Center =
      !this.prevChampCenterThumb3 ||
      computeThumbnailMad(this.prevChampCenterThumb3, centerThumb3) >= 2.0;

    if (!changed2 && !changed3Center) {
      return;
    }

    this.prevChampThumbs2 = thumbs2;
    this.prevChampCenterThumb3 = centerThumb3;

    // Discriminate 2-card vs 3-card via center slot of 3-card layout
    const centerHero = await this.recognizeChampionSlot(1, centerFrame3);
    let cardCount: 2 | 3 = 2;
    const slots: VisionChampCardSlotResult[] = [];

    if (centerHero) {
      cardCount = 3;
      const leftFrame = captureScreenRoiBgra(this.champTitleRois3[0]);
      const rightFrame = captureScreenRoiBgra(this.champTitleRois3[2]);
      const leftHero = await this.recognizeChampionSlot(0, leftFrame);
      const rightHero = await this.recognizeChampionSlot(2, rightFrame);
      if (leftHero) slots.push(leftHero);
      slots.push(centerHero);
      if (rightHero) slots.push(rightHero);
    } else {
      cardCount = 2;
      for (let i = 0; i < 2; i++) {
        const res = await this.recognizeChampionSlot(i, frames2[i]);
        if (res) slots.push(res);
      }
    }

    if (slots.length >= 1) {
      this.hadChampCardsVisible = true;
      const emitKey = `${cardCount}|${slots.map((s) => `${s.slotIndex}:${s.championId}`).join('|')}`;
      if (emitKey !== this.lastChampEmitKey) {
        this.lastChampEmitKey = emitKey;
        this.post({
          type: 'champ-cards',
          cardCount,
          slots,
          elapsedMs: Number((performance.now() - t0).toFixed(2))
        });
      }
    } else if (this.hadChampCardsVisible) {
      this.hadChampCardsVisible = false;
      this.lastChampEmitKey = '';
      this.post({
        type: 'champ-cards-cleared',
        elapsedMs: Number((performance.now() - t0).toFixed(2))
      });
    }
  }

  private countDarkBackdrop(rois: Rect[]): number {
    let darkCount = 0;
    for (const roi of rois) {
      const sample = captureScreenRoiBgra(roi);
      if (isDarkAugmentBackdrop(sample)) {
        darkCount++;
      }
    }
    return darkCount;
  }

  private async recognizeSlots(
    rois: Rect[],
    frames: BgraFrame[],
    indices: number[],
    expectedRarity?: RawAugment['rarity']
  ): Promise<{
    results: Map<number, VisionCardSlotResult | null>;
    unmatchedRaw: Record<number, string>;
  }> {
    const results = new Map<number, VisionCardSlotResult | null>();
    const unmatchedRaw: Record<number, string> = {};
    if (!this.ocr) return { results, unmatchedRaw };

    const thresholds = [130, 165, 105];
    const matchOptions = expectedRarity ? { expectedRarity } : undefined;

    for (const i of indices) {
      let matchedSlot: VisionCardSlotResult | null = null;
      let longestRaw = '';

      for (const threshold of thresholds) {
        const lines = await this.ocr.recognizeLines(frames[i], false, threshold);
        const joined = lines.map((l) => l.text).join('').trim();
        if (joined.length > longestRaw.length) {
          longestRaw = joined;
        }
        const matched = matchAugmentName(joined, this.augmentIndex, 0.56, matchOptions);
        if (matched) {
          const bbox = lines[0]?.bbox;
          const roi = rois[i];
          const textCenterX = bbox ? Math.round(roi.x + bbox.x + bbox.width * 0.5) : undefined;
          matchedSlot = {
            slotIndex: i,
            augmentId: matched.augmentId,
            name: matched.name,
            rarity: matched.rarity,
            confidence: Number((matched.confidence * (lines[0]?.confidence ?? 0.9)).toFixed(3)),
            rawText: joined,
            textCenterX
          };
          break;
        }
      }

      results.set(i, matchedSlot);
      if (matchedSlot) {
        delete this.unmatchedRawCache[i];
      } else {
        unmatchedRaw[i] = longestRaw;
        this.unmatchedRawCache[i] = longestRaw;
      }
    }
    return { results, unmatchedRaw };
  }

  private async probeLayout(
    cardCount: 3 | 4,
    rois: Rect[],
    prevProbeThumbs: Array<Uint8Array | null>
  ): Promise<ProbeLayoutResult | null> {
    if (rois.length !== cardCount) return null;

    const frames = rois.map((roi) => captureScreenRoiBgra(roi));
    const thumbs = frames.map((f) => downsampleLumaThumbnail(f));

    let hasChange = false;
    for (let i = 0; i < cardCount; i++) {
      const prev = prevProbeThumbs[i];
      if (!prev || computeThumbnailMad(prev, thumbs[i]) >= 2.0) {
        hasChange = true;
        break;
      }
    }
    if (!hasChange) {
      return null; // Static non-modal background -> skip ONNX work
    }

    for (let i = 0; i < cardCount; i++) {
      prevProbeThumbs[i] = thumbs[i];
    }

    const allIndices = Array.from({ length: cardCount }, (_, idx) => idx);
    const { results: resultsMap, unmatchedRaw } = await this.recognizeSlots(rois, frames, allIndices);

    let validCount = 0;
    let confSum = 0;
    const matchedRarities: RawAugment['rarity'][] = [];
    for (const v of resultsMap.values()) {
      if (v) {
        validCount++;
        confSum += v.confidence;
        if (v.rarity) matchedRarities.push(v.rarity);
      }
    }

    // Re-evaluate unmatched raw OCR strings using consensus rarity when >=2 slots agreed
    if (
      validCount >= 2 &&
      validCount < cardCount &&
      matchedRarities.length >= 2 &&
      matchedRarities.every((r) => r === matchedRarities[0])
    ) {
      const consensusRarity = matchedRarities[0];
      for (const [slotKey, rawText] of Object.entries(unmatchedRaw)) {
        const slotIndex = Number(slotKey);
        if (!rawText) continue;
        const matched = matchAugmentName(rawText, this.augmentIndex, 0.56, {
          expectedRarity: consensusRarity
        });
        if (matched) {
          const recovered: VisionCardSlotResult = {
            slotIndex,
            augmentId: matched.augmentId,
            name: matched.name,
            rarity: matched.rarity,
            confidence: Number((matched.confidence * 0.9).toFixed(3)),
            rawText
          };
          resultsMap.set(slotIndex, recovered);
          delete unmatchedRaw[slotIndex];
          delete this.unmatchedRawCache[slotIndex];
          validCount++;
          confSum += recovered.confidence;
        }
      }
    }

    return {
      cardCount,
      thumbs,
      resultsMap,
      unmatchedRaw,
      validCount,
      avgConf: validCount > 0 ? confSum / validCount : 0
    };
  }

  private collectPendingRawTexts(pendingSlots: number[]): Record<number, string> | undefined {
    if (pendingSlots.length === 0) return undefined;
    const out: Record<number, string> = {};
    for (const idx of pendingSlots) {
      if (idx in this.unmatchedRawCache) {
        out[idx] = this.unmatchedRawCache[idx];
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }

  private async scanAugmentCards(t0: number): Promise<void> {
    if (!this.ocr?.isReady() || this.ocrTitleRois.length !== 3) return;

    // Locked mode (either 3-card or 4-card): run incremental per-slot tracker
    if (this.activeCardCount !== null) {
      const cardCount = this.activeCardCount;
      const sampleRois =
        cardCount === 4 ? this.darkBackdropSampleRois4 : this.darkBackdropSampleRois;
      const rois = cardCount === 4 ? this.ocrTitleRois4 : this.ocrTitleRois;

      if (sampleRois.length > 0) {
        const darkCount = this.countDarkBackdrop(sampleRois);
        const gate = this.tracker.evaluateBackdrop(darkCount);
        if (gate === 'cleared') {
          this.resetAllCardState();
          this.post({
            type: 'augment-cleared',
            elapsedMs: Number((performance.now() - t0).toFixed(2))
          });
          return;
        }
        if (gate === 'skip' || gate === 'wait_debounce') {
          return;
        }
      }

      const frames = rois.map((roi) => captureScreenRoiBgra(roi));
      const thumbs = frames.map((f) => downsampleLumaThumbnail(f));

      const dirtySlots = this.tracker.selectDirtySlots(thumbs, computeThumbnailMad, 2.0);
      if (dirtySlots.length === 0) {
        return;
      }

      const consensusRarity = this.tracker.getConsensusRarity();
      const { results: ocrResults } = await this.recognizeSlots(
        rois,
        frames,
        dirtySlots,
        consensusRarity
      );
      const outcome = this.tracker.applySlotResults(thumbs, ocrResults);
      if (outcome.type === 'emit-cards') {
        const unmatchedRawTexts = this.collectPendingRawTexts(outcome.pendingSlots);
        this.post({
          type: 'augment-cards',
          slots: outcome.slots,
          pendingSlots: outcome.pendingSlots,
          unmatchedRawTexts,
          cardCount,
          elapsedMs: Number((performance.now() - t0).toFixed(2))
        });
      } else if (outcome.type === 'cleared') {
        this.resetAllCardState();
        this.post({
          type: 'augment-cleared',
          elapsedMs: Number((performance.now() - t0).toFixed(2))
        });
      }
      return;
    }

    // Unlocked probe mode: automatically detect 3-card vs 4-card modal
    await this.probeUnlockedModals(t0, 1);
  }

  private shrinkCenterStrip(roi: Rect | undefined, targetW = 36, targetH = 14): Rect | null {
    if (!roi || roi.width <= 0 || roi.height <= 0) return null;
    const w = Math.min(roi.width, targetW);
    const h = Math.min(roi.height, targetH);
    return {
      x: Math.round(roi.x + (roi.width - w) * 0.5),
      y: Math.round(roi.y + (roi.height - h) * 0.5),
      width: w,
      height: h
    };
  }

  /**
   * Ultra-lightweight (< 0.5ms) heartbeat while alive/post-schedule so bonus K/DA 4-card
   * or extra-round modals immediately wake up overlay recommendations with zero combat FPS impact.
   */
  private async ambientProbeAugmentCards(t0: number): Promise<void> {
    if (!this.ocr?.isReady() || this.ocrTitleRois.length !== 3) return;
    if (this.activeCardCount !== null) {
      await this.scanAugmentCards(t0);
      return;
    }

    const tiny3 = this.shrinkCenterStrip(
      this.darkBackdropSampleRois[1] ?? this.darkBackdropSampleRois[0]
    );
    const tiny4 = this.shrinkCenterStrip(
      this.darkBackdropSampleRois4[1] ?? this.darkBackdropSampleRois4[0]
    );

    const hit3 = tiny3 ? isDarkAugmentBackdrop(captureScreenRoiBgra(tiny3)) : false;
    const hit4 = !hit3 && tiny4 ? isDarkAugmentBackdrop(captureScreenRoiBgra(tiny4)) : false;
    if (!hit3 && !hit4) {
      return; // Bright Howling Abyss map -> skip all title captures and ONNX
    }

    await this.probeUnlockedModals(t0, 2);
  }

  private async probeUnlockedModals(t0: number, minDarkCount: number): Promise<void> {
    const darkCount3 =
      this.darkBackdropSampleRois.length > 0
        ? this.countDarkBackdrop(this.darkBackdropSampleRois)
        : 3;
    const darkCount4 =
      this.darkBackdropSampleRois4.length > 0
        ? this.countDarkBackdrop(this.darkBackdropSampleRois4)
        : 0;

    if (darkCount3 < minDarkCount && darkCount4 < minDarkCount) {
      return;
    }

    let probe3: ProbeLayoutResult | null = null;
    if (darkCount3 >= minDarkCount) {
      probe3 = await this.probeLayout(3, this.ocrTitleRois, this.prevProbeThumbs3);
      // Fast path: 3/3 full match cleanly identifies standard 3-card offering
      if (probe3 && probe3.validCount === 3) {
        this.lockAndEmitProbe(probe3, t0);
        return;
      }
    }

    let probe4: ProbeLayoutResult | null = null;
    if (darkCount4 >= minDarkCount && this.ocrTitleRois4.length === 4) {
      probe4 = await this.probeLayout(4, this.ocrTitleRois4, this.prevProbeThumbs4);
    }

    const v3 = probe3?.validCount ?? 0;
    const v4 = probe4?.validCount ?? 0;

    let chosen: ProbeLayoutResult | null = null;
    if (v4 >= 2 && (v4 > v3 || (v4 === v3 && (probe4?.avgConf ?? 0) >= (probe3?.avgConf ?? 0)))) {
      chosen = probe4;
    } else if (v3 >= 2) {
      chosen = probe3;
    }

    if (chosen) {
      this.lockAndEmitProbe(chosen, t0);
    }
  }

  private lockAndEmitProbe(probe: ProbeLayoutResult, t0: number): void {
    this.activeCardCount = probe.cardCount;
    this.tracker.setSlotCount(probe.cardCount);
    this.unmatchedRawCache = { ...probe.unmatchedRaw };
    const outcome = this.tracker.applySlotResults(probe.thumbs, probe.resultsMap);
    if (outcome.type === 'emit-cards') {
      const unmatchedRawTexts = this.collectPendingRawTexts(outcome.pendingSlots);
      this.post({
        type: 'augment-cards',
        slots: outcome.slots,
        pendingSlots: outcome.pendingSlots,
        unmatchedRawTexts,
        cardCount: probe.cardCount,
        elapsedMs: Number((performance.now() - t0).toFixed(2))
      });
    }
  }

  private async scanChatBox(t0: number): Promise<void> {
    if (!this.ocr?.isReady() || !this.chatBoxRoi) return;

    const frame = captureScreenRoiBgra(this.chatBoxRoi);
    const thumb = downsampleLumaThumbnail(frame, 64, 24);
    const mad = this.prevChatThumb ? computeThumbnailMad(this.prevChatThumb, thumb) : 255;
    if (!this.pendingTransmuteId && mad < 0.35) return;
    this.prevChatThumb = thumb;

    const lines = await this.ocr.recognizeLines(frame, true);
    const rawTexts = lines.map((l) => l.text).filter((t) => t.length > 0);
    const debugKey = rawTexts.join('|');
    if (rawTexts.length > 0 && debugKey !== this.lastChatDebugKey) {
      this.lastChatDebugKey = debugKey;
      this.post({
        type: 'chat-debug',
        lines: rawTexts,
        elapsedMs: Number((performance.now() - t0).toFixed(2))
      });
    }

    const parsed = parseChatAugmentLines(rawTexts, {
      localPlayerNames: this.localPlayerNames,
      otherPlayerNames: this.otherPlayerNames,
      pendingTransmuteId: this.pendingTransmuteId,
      augmentIndex: this.augmentIndex,
      seenLineHashes: this.seenChatHashes
    });

    if (parsed.events.length > 0) {
      this.post({
        type: 'chat-augments',
        events: parsed.events,
        elapsedMs: Number((performance.now() - t0).toFixed(2))
      });
    }
  }
}

const runtime = new VisionWorkerRuntime();
runtime.start();
