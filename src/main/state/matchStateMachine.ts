import { TRANSMUTE_AUGMENT_IDS } from '@shared/chatLogParser';
import type {
  AugmentRarity,
  ChatAugmentEvent,
  MatchPhase,
  PickedAugmentEntry,
  RawAugment
} from '@shared/types';
import type { LiveGameSnapshot } from '../league/liveClient';

/**
 * Maps current champion level in ARAM: Mayhem to expected cumulative augment picks:
 * Level 1/3 -> 1st, Level 7 -> 2nd, Level 11 -> 3rd, Level 15 -> 4th.
 */
export function expectedAugmentsForLevel(level: number): number {
  if (level >= 15) return 4;
  if (level >= 11) return 3;
  if (level >= 7) return 2;
  if (level >= 1) return 1;
  return 0;
}

export interface GatingDecision {
  shouldScanAugments: boolean;
  shouldScanChat: boolean;
  shouldAmbientWatch: boolean;
}

/**
 * Pure state machine managing match phase, level/death/chat-verify gating,
 * and Transmute (质变) placeholder replacement so combat frames trigger 0 captures.
 */
export class MatchStateMachine {
  public phase: MatchPhase = 'IDLE';
  public pickedAugments: PickedAugmentEntry[] = [];
  public currentLevel = 0;
  public isDead = false;
  public lastSeenCardSlots: Array<{ slotIndex: number; augmentId: string }> = [];
  public lastCursorSlotIndex: number | null = null;
  public chatVerifyUntilMs = 0;
  public manualTriggerUntilMs = 0;
  private wasDead = false;
  private recentlyRespawnedUntilMs = 0;
  private lastCardHoverAtMs = 0;
  private closedFromNonPickZone = false;
  private clickedSlotIndex: number | null = null;
  private clickedAugmentId: string | null = null;
  private clickedSlotAtMs = 0;
  private lastModalClosedAtMs = 0;

  public resetForNewGame(): void {
    this.phase = 'IDLE';
    this.pickedAugments = [];
    this.currentLevel = 0;
    this.isDead = false;
    this.wasDead = false;
    this.lastSeenCardSlots = [];
    this.lastCursorSlotIndex = null;
    this.chatVerifyUntilMs = 0;
    this.manualTriggerUntilMs = 0;
    this.recentlyRespawnedUntilMs = 0;
    this.lastCardHoverAtMs = 0;
    this.closedFromNonPickZone = false;
    this.clickedSlotIndex = null;
    this.clickedAugmentId = null;
    this.clickedSlotAtMs = 0;
    this.lastModalClosedAtMs = 0;
  }

  public onGameflowPhase(lcuPhase: string): void {
    if (lcuPhase === 'ChampSelect') {
      this.pickedAugments = [];
      this.phase = 'CHAMP_SELECT';
    } else if (lcuPhase === 'GameStart' || lcuPhase === 'InProgress') {
      if (this.phase === 'CHAMP_SELECT' || this.phase === 'IDLE') {
        this.phase = 'LOADING';
      }
    } else if (lcuPhase === 'None' || lcuPhase === 'Lobby' || lcuPhase === 'EndOfGame') {
      if (this.phase === 'CHAMP_SELECT') {
        this.phase = 'IDLE';
      }
    }
  }

  public onLiveSnapshot(snap: LiveGameSnapshot, nowMs = Date.now()): void {
    if (snap.state === 'loading_404') {
      // Loading screen 404 MUST NOT reset match state
      if (this.phase !== 'CHAMP_SELECT') {
        this.phase = 'LOADING';
      }
      return;
    }

    if (snap.state === 'disconnected') {
      // Do NOT wipe IDLE or CHAMP_SELECT when 2999 hasn't spun up yet (every 900ms)
      if (this.phase === 'IDLE' || this.phase === 'CHAMP_SELECT') {
        return;
      }
      this.resetForNewGame();
      return;
    }

    // snap.state === 'in_game'
    this.currentLevel = snap.level;
    if (this.wasDead && !snap.isDead) {
      // Keep brief respawn window in case player clicked right as they revived
      this.recentlyRespawnedUntilMs = nowMs + 6000;
    }
    this.wasDead = snap.isDead;
    this.isDead = snap.isDead;

    if (this.phase === 'LOADING' || this.phase === 'IDLE' || this.phase === 'CHAMP_SELECT') {
      this.phase = 'IN_GAME_SLEEP';
    }
  }

  public triggerManualScan(nowMs = Date.now()): void {
    this.manualTriggerUntilMs = nowMs + 8000;
    this.chatVerifyUntilMs = Math.max(this.chatVerifyUntilMs, nowMs + 4500);
  }

  public recordCardClick(slotIndex: number, nowMs = Date.now()): void {
    const matchedSlot = this.lastSeenCardSlots.find((s) => s.slotIndex === slotIndex);
    this.clickedSlotIndex = slotIndex;
    this.clickedAugmentId = matchedSlot?.augmentId ?? null;
    this.clickedSlotAtMs = nowMs;
    this.lastCursorSlotIndex = slotIndex;
    this.lastCardHoverAtMs = nowMs;
    this.closedFromNonPickZone = false;
  }

  public recordNonPickControlClick(): void {
    this.clickedSlotIndex = null;
    this.clickedAugmentId = null;
    this.clickedSlotAtMs = 0;
    this.lastCursorSlotIndex = null;
    this.closedFromNonPickZone = true;
  }

  public recordRerollClick(): void {
    this.recordNonPickControlClick();
  }

  /**
   * Protects a recent genuine card pick click against an immediate post-pick shop/ground click
   * during the short window before VisionWorker detects that the modal closed.
   */
  public recordOutsideClick(nowMs = Date.now()): void {
    if (this.clickedSlotIndex !== null && nowMs - this.clickedSlotAtMs < 1000) {
      return;
    }
    this.recordNonPickControlClick();
  }

  public updateCursorPosition(
    hoveredCardSlot: number | null,
    inNonPickControlZone: boolean,
    nowMs = Date.now()
  ): void {
    if (hoveredCardSlot !== null) {
      this.lastCursorSlotIndex = hoveredCardSlot;
      this.lastCardHoverAtMs = nowMs;
      this.closedFromNonPickZone = false;
      return;
    }

    if (inNonPickControlZone) {
      this.lastCursorSlotIndex = null;
      this.closedFromNonPickZone = true;
      return;
    }

    this.closedFromNonPickZone = false;
    if (this.lastCursorSlotIndex !== null && nowMs - this.lastCardHoverAtMs > 1200) {
      this.lastCursorSlotIndex = null;
    }
  }

  public onAugmentCardsDetected(
    slots: Array<{ slotIndex: number; augmentId: string }>,
    _nowMs = Date.now()
  ): void {
    // CRITICAL: when all cards vanish mid-debounce (slots=[]), NEVER wipe lastSeenCardSlots!
    // Otherwise onAugmentModalClosed() runs ~750ms later with empty slots and loses the pick.
    if (slots.length === 0) {
      return;
    }

    // Precision rollback: only pop a tentative unconfirmed cursor pick if the SAME cards reopen at the same level
    // (never rolls back chat/transmute/manual confirmed picks).
    if (this.pickedAugments.length > 0) {
      const rollbackIdx = [...this.pickedAugments]
        .map((p, idx) => ({ p, idx }))
        .reverse()
        .find(
          ({ p }) =>
            p.source === 'cursor' &&
            Math.abs(p.pickedAtLevel - this.currentLevel) <= 1 &&
            slots.some((s) => s.augmentId === p.augmentId)
        )?.idx;
      if (rollbackIdx !== undefined) {
        this.pickedAugments.splice(rollbackIdx, 1);
      }
    }

    // Merge detected slots into lastSeenCardSlots by slotIndex so transient pending=[i] flickers
    // never drop the clicked card's ID. Only clear a locked click when an actual slot changes ID.
    if (this.lastSeenCardSlots.length > 0) {
      const prevMap = new Map<number, string>();
      for (const prev of this.lastSeenCardSlots) {
        prevMap.set(prev.slotIndex, prev.augmentId);
      }

      const rerolledLockedSlot = slots.some((s) => {
        const prevId = prevMap.get(s.slotIndex);
        return (
          (prevId !== undefined && prevId !== s.augmentId) ||
          (this.clickedSlotIndex === s.slotIndex &&
            this.clickedAugmentId !== null &&
            s.augmentId !== this.clickedAugmentId)
        );
      });
      if (rerolledLockedSlot) {
        this.clickedSlotIndex = null;
        this.clickedAugmentId = null;
        this.clickedSlotAtMs = 0;
      }

      for (const s of slots) {
        prevMap.set(s.slotIndex, s.augmentId);
      }
      this.lastSeenCardSlots = Array.from(prevMap.entries())
        .sort(([a], [b]) => a - b)
        .map(([slotIndex, augmentId]) => ({ slotIndex, augmentId }));
    } else {
      this.lastSeenCardSlots = slots;
    }

    if (this.phase !== 'IDLE' && this.phase !== 'CHAMP_SELECT') {
      this.phase = 'IN_GAME_OVERLAY';
    }
  }

  /**
   * Called when 3-card or 4-card modal closes: requires an actual card click to record a tentative pick,
   * and opens a dual-source chat verification window:
   * - 质变 (1237/1238/1243): 60s
   * - Normal tentative click: 6s (upgrades to `chat` or corrects mis-click)
   * - No click locked (fold vs rare missed click): 5s quiet backfill (0 false picks on fold)
   */
  public onAugmentModalClosed(
    augmentsDict: Record<string, RawAugment>,
    enableChatWatcher: boolean,
    nowMs = Date.now()
  ): PickedAugmentEntry | null {
    const hasFreshClick =
      this.clickedSlotIndex !== null && nowMs - this.clickedSlotAtMs <= 4500;
    const chosenSlot = hasFreshClick ? this.clickedSlotIndex : null;
    const chosenAugmentId =
      hasFreshClick && chosenSlot !== null
        ? this.lastSeenCardSlots.find((s) => s.slotIndex === chosenSlot)?.augmentId ??
          this.clickedAugmentId
        : null;

    let recorded: PickedAugmentEntry | null = null;
    if (chosenAugmentId && !this.pickedAugments.some((p) => p.augmentId === chosenAugmentId)) {
      const meta = augmentsDict[chosenAugmentId];
      recorded = {
        augmentId: chosenAugmentId,
        name: meta?.name ?? chosenAugmentId,
        rarity: meta?.rarity ?? 'silver',
        source: 'cursor',
        pickedAtLevel: this.currentLevel
      };
      this.pickedAugments.push(recorded);
    }

    const hadPendingCards = this.lastSeenCardSlots.length > 0;
    this.lastSeenCardSlots = [];
    this.lastCursorSlotIndex = null;
    this.clickedSlotIndex = null;
    this.clickedAugmentId = null;
    this.clickedSlotAtMs = 0;
    this.closedFromNonPickZone = false;
    this.lastModalClosedAtMs = nowMs;

    if (enableChatWatcher) {
      if (recorded !== null && TRANSMUTE_AUGMENT_IDS.has(recorded.augmentId)) {
        this.chatVerifyUntilMs = nowMs + 60000;
        this.phase = 'CHAT_VERIFY';
      } else if (recorded !== null) {
        this.chatVerifyUntilMs = nowMs + 6000;
        this.phase = 'CHAT_VERIFY';
      } else if (hadPendingCards) {
        this.chatVerifyUntilMs = nowMs + 5000;
        this.phase = 'CHAT_VERIFY';
      } else {
        this.chatVerifyUntilMs = 0;
        this.phase = 'IN_GAME_SLEEP';
      }
    } else {
      this.chatVerifyUntilMs = 0;
      this.phase = 'IN_GAME_SLEEP';
    }

    return recorded;
  }

  /**
   * Integrates ground-truth events from the bottom-left chat box.
   * Replaces cursor guesses and substitutes 质变 (1237/1238/1243) placeholders with real rolled augments!
   */
  public applyChatAugmentEvents(events: ChatAugmentEvent[]): void {
    for (const ev of events) {
      if (ev.isTransmuteResult) {
        // Find latest transmute placeholder (1237/1238/1243)
        const transIdx = this.findLatestTransmuteIndex();
        if (transIdx !== -1) {
          const placeholder = this.pickedAugments[transIdx];
          const replacedEntry: PickedAugmentEntry = {
            augmentId: ev.augmentId,
            name: ev.name,
            rarity: ev.rarity,
            source: 'transmute',
            transmutedFromId: placeholder.augmentId,
            transmutedFromName: placeholder.name,
            pickedAtLevel: placeholder.pickedAtLevel
          };

          // 质变：混沌 (1243) grants 2 augments; replace placeholder on first, push second
          if (placeholder.augmentId === '1243') {
            this.pickedAugments.splice(transIdx, 1, replacedEntry);
          } else {
            this.pickedAugments[transIdx] = replacedEntry;
          }
          continue;
        }

        // Second result from 质变：混沌 (placeholder already replaced by first)
        const latestTransmute = [...this.pickedAugments]
          .reverse()
          .find((p) => p.source === 'transmute');
        const hasBonusAtLevel = this.pickedAugments.some(
          (p) => p.isBonusTransmuteSecond === true && p.pickedAtLevel === this.currentLevel
        );
        if (
          latestTransmute?.transmutedFromId === '1243' &&
          !hasBonusAtLevel &&
          !this.pickedAugments.some((p) => p.augmentId === ev.augmentId)
        ) {
          this.pickedAugments.push({
            augmentId: ev.augmentId,
            name: ev.name,
            rarity: ev.rarity,
            source: 'transmute',
            transmutedFromId: '1243',
            transmutedFromName: '质变：混沌',
            pickedAtLevel: this.currentLevel,
            isBonusTransmuteSecond: true
          });
        }
        continue;
      }

      // Normal picked augment confirmation from chat
      const existingIdx = this.pickedAugments.findIndex((p) => p.augmentId === ev.augmentId);
      if (existingIdx !== -1) {
        this.pickedAugments[existingIdx].source = 'chat';
        continue;
      }

      // Override latest unconfirmed cursor guess from the same level if chat disagrees
      // (including correcting a mis-clicked cursor 质变 placeholder when chat explicitly says 已选择了<X>).
      const unconfirmedCursorIdx = [...this.pickedAugments]
        .map((p, idx) => ({ p, idx }))
        .reverse()
        .find(
          ({ p }) => p.source === 'cursor' && Math.abs(p.pickedAtLevel - this.currentLevel) <= 1
        )?.idx;
      const confirmedEntry: PickedAugmentEntry = {
        augmentId: ev.augmentId,
        name: ev.name,
        rarity: ev.rarity,
        source: 'chat',
        pickedAtLevel: this.currentLevel
      };
      if (unconfirmedCursorIdx !== undefined) {
        this.pickedAugments[unconfirmedCursorIdx] = confirmedEntry;
      } else {
        this.pickedAugments.push(confirmedEntry);
      }
    }

    // Stop chat watcher immediately once 质变 is resolved (unless 质变：混沌 is still awaiting its 2nd roll)
    if (events.length > 0 && this.getPendingTransmuteId() === null) {
      const latestTransmute = [...this.pickedAugments]
        .reverse()
        .find((p) => p.source === 'transmute');
      const hasBonusAtLevel = this.pickedAugments.some(
        (p) => p.isBonusTransmuteSecond === true && p.pickedAtLevel === this.currentLevel
      );
      const waitingChaosSecond =
        latestTransmute?.transmutedFromId === '1243' &&
        Math.abs(latestTransmute.pickedAtLevel - this.currentLevel) <= 1 &&
        !hasBonusAtLevel;
      if (!waitingChaosSecond) {
        this.chatVerifyUntilMs = 0;
        if (this.phase === 'CHAT_VERIFY') {
          this.phase = 'IN_GAME_SLEEP';
        }
      }
    }
  }

  private findLatestTransmuteIndex(): number {
    for (let i = this.pickedAugments.length - 1; i >= 0; i--) {
      if (TRANSMUTE_AUGMENT_IDS.has(this.pickedAugments[i].augmentId)) {
        return i;
      }
    }
    return -1;
  }

  public getPendingTransmuteId(): string | null {
    const idx = this.findLatestTransmuteIndex();
    return idx !== -1 ? this.pickedAugments[idx].augmentId : null;
  }

  public addManualAugment(augmentId: string, name: string, rarity: AugmentRarity): void {
    if (this.pickedAugments.some((p) => p.augmentId === augmentId)) return;
    this.pickedAugments.push({
      augmentId,
      name,
      rarity,
      source: 'manual',
      pickedAtLevel: this.currentLevel
    });
  }

  public removePickedAugment(augmentId: string): void {
    this.pickedAugments = this.pickedAugments.filter((p) => p.augmentId !== augmentId);
  }

  public restorePickedAugments(entries: PickedAugmentEntry[]): void {
    if (this.pickedAugments.length === 0 && entries.length > 0) {
      this.pickedAugments = entries.map((e) => ({ ...e }));
    }
  }

  /**
   * Counts completed augment selection rounds (excluding the bonus 2nd card from 质变：混沌).
   */
  public getCompletedPickCount(): number {
    return this.pickedAugments.filter((p) => !p.isBonusTransmuteSecond).length;
  }

  public evaluateVisionGating(nowMs = Date.now(), enableChatWatcher = true): GatingDecision {
    const inGame =
      this.phase === 'IN_GAME_SLEEP' ||
      this.phase === 'IN_GAME_SCAN' ||
      this.phase === 'IN_GAME_OVERLAY' ||
      this.phase === 'CHAT_VERIFY';

    if (!inGame) {
      return { shouldScanAugments: false, shouldScanChat: false, shouldAmbientWatch: false };
    }

    const shouldScanChat = enableChatWatcher && nowMs < this.chatVerifyUntilMs;
    if (shouldScanChat && this.phase === 'IN_GAME_SLEEP') {
      this.phase = 'CHAT_VERIFY';
    } else if (!shouldScanChat && this.phase === 'CHAT_VERIFY') {
      this.phase = 'IN_GAME_SLEEP';
    }

    const expected = expectedAugmentsForLevel(this.currentLevel);
    const completedPicks = this.getCompletedPickCount();
    const needsPick = completedPicks < expected;
    const manualActive = nowMs < this.manualTriggerUntilMs;
    const levelZeroPick = completedPicks === 0;
    const deathWindow = this.isDead || nowMs < this.recentlyRespawnedUntilMs;

    const shouldScanAugments =
      this.phase === 'IN_GAME_OVERLAY' ||
      manualActive ||
      (needsPick && (levelZeroPick || deathWindow));

    const shouldAmbientWatch = !shouldScanAugments && !shouldScanChat;

    if (shouldScanAugments && this.phase === 'IN_GAME_SLEEP') {
      this.phase = 'IN_GAME_SCAN';
    } else if (!shouldScanAugments && this.phase === 'IN_GAME_SCAN') {
      this.phase = shouldScanChat ? 'CHAT_VERIFY' : 'IN_GAME_SLEEP';
    }

    return { shouldScanAugments, shouldScanChat, shouldAmbientWatch };
  }
}
