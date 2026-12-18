import type { RawAugment } from './types';

export interface VisionCardSlotResult {
  slotIndex: number;
  augmentId: string;
  name: string;
  rarity?: RawAugment['rarity'];
  confidence: number;
  rawText: string;
  textCenterX?: number;
}

export type BackdropGateDecision = 'proceed' | 'skip' | 'wait_debounce' | 'cleared';

export type SlotTrackerOutcome =
  | { type: 'emit-cards'; slots: VisionCardSlotResult[]; pendingSlots: number[] }
  | { type: 'cleared' }
  | { type: 'noop' };

/**
 * Pure per-slot state machine for the 3-card or 4-card Augment modal.
 * Supports single-card and multi-card rerolls without false modal-close events,
 * caches unchanged card thumbnails to cut ONNX work during single rerolls,
 * and debounces transient flip/flash animations before emitting `cleared`.
 */
export class AugmentSlotTracker {
  private slotCount: number;
  private prevThumbs: Array<Uint8Array | null>;
  private slotCache: Array<VisionCardSlotResult | null>;
  private slotNeedsRetry: boolean[];
  private hadCardsVisible = false;
  private backdropEmptyCount = 0;
  private ocrEmptyCount = 0;
  private lastEmitKey = '';

  constructor(slotCount = 3) {
    this.slotCount = Math.max(1, slotCount);
    this.prevThumbs = new Array<Uint8Array | null>(this.slotCount).fill(null);
    this.slotCache = new Array<VisionCardSlotResult | null>(this.slotCount).fill(null);
    this.slotNeedsRetry = new Array<boolean>(this.slotCount).fill(false);
  }

  public getSlotCount(): number {
    return this.slotCount;
  }

  public setSlotCount(count: number): void {
    const normalized = Math.max(1, count);
    if (normalized === this.slotCount) return;
    this.slotCount = normalized;
    this.reset();
  }

  public reset(): void {
    this.prevThumbs = new Array<Uint8Array | null>(this.slotCount).fill(null);
    this.slotCache = new Array<VisionCardSlotResult | null>(this.slotCount).fill(null);
    this.slotNeedsRetry = new Array<boolean>(this.slotCount).fill(false);
    this.hadCardsVisible = false;
    this.backdropEmptyCount = 0;
    this.ocrEmptyCount = 0;
    this.lastEmitKey = '';
  }

  /**
   * Forces all slots to re-OCR on the next tick (e.g., manual F9 trigger)
   * without dropping active modal visibility state.
   */
  public forceRescan(): void {
    this.prevThumbs = new Array<Uint8Array | null>(this.slotCount).fill(null);
    this.slotCache = new Array<VisionCardSlotResult | null>(this.slotCount).fill(null);
    this.slotNeedsRetry = new Array<boolean>(this.slotCount).fill(false);
    this.lastEmitKey = '';
  }

  public isModalVisible(): boolean {
    return this.hadCardsVisible;
  }

  public hasPendingRetry(): boolean {
    return this.hadCardsVisible && this.slotNeedsRetry.some(Boolean);
  }

  public getConsensusRarity(): RawAugment['rarity'] | undefined {
    const rarities: RawAugment['rarity'][] = [];
    for (const slot of this.slotCache) {
      if (slot?.rarity) {
        rarities.push(slot.rarity);
      }
    }
    if (rarities.length < 2) return undefined;
    const first = rarities[0];
    return rarities.every((r) => r === first) ? first : undefined;
  }

  /**
   * Checks how many of the per-card backdrop strips are dark.
   * Requires 3 consecutive `darkCount === 0` ticks (~750ms) before closing the modal
   * so brief reroll flash animations never trigger false picks.
   */
  public evaluateBackdrop(darkCount: number): BackdropGateDecision {
    if (darkCount >= 1) {
      this.backdropEmptyCount = 0;
      return 'proceed';
    }

    if (!this.hadCardsVisible) {
      return 'skip';
    }

    this.backdropEmptyCount++;
    if (this.backdropEmptyCount >= 3) {
      this.reset();
      return 'cleared';
    }
    return 'wait_debounce';
  }

  /**
   * Picks only the slots whose title ROI changed, failed mid-flip on the previous tick,
   * or still lack a cached augment while the modal is visible.
   */
  public selectDirtySlots(
    thumbs: Uint8Array[],
    computeMad: (a: Uint8Array, b: Uint8Array) => number,
    madThreshold = 2.0
  ): number[] {
    const dirty: number[] = [];
    const limit = Math.min(this.slotCount, thumbs.length);
    for (let i = 0; i < limit; i++) {
      const prev = this.prevThumbs[i];
      if (
        prev === null ||
        computeMad(prev, thumbs[i]) >= madThreshold ||
        this.slotNeedsRetry[i] ||
        (this.hadCardsVisible && this.slotCache[i] === null)
      ) {
        dirty.push(i);
      }
    }
    return dirty;
  }

  /**
   * Applies newly computed OCR matches for the dirty slots while keeping untouched slots cached.
   */
  public applySlotResults(
    thumbs: Uint8Array[],
    ocrResults: ReadonlyMap<number, VisionCardSlotResult | null>
  ): SlotTrackerOutcome {
    for (const [i, res] of ocrResults.entries()) {
      if (i < 0 || i >= this.slotCount) continue;
      this.prevThumbs[i] = thumbs[i] ?? null;
      if (res !== null) {
        this.slotCache[i] = res;
        this.slotNeedsRetry[i] = false;
      } else {
        this.slotCache[i] = null;
        this.slotNeedsRetry[i] = true;
      }
    }

    const validSlots = this.slotCache.filter((s): s is VisionCardSlotResult => s !== null);
    const pendingSlots: number[] = [];
    for (let i = 0; i < this.slotCount; i++) {
      if (this.slotNeedsRetry[i] && this.slotCache[i] === null) {
        pendingSlots.push(i);
      }
    }

    if (validSlots.length >= 2) {
      this.hadCardsVisible = true;
      this.ocrEmptyCount = 0;
      const emitKey =
        validSlots.map((s) => `${s.slotIndex}:${s.augmentId}`).join('|') +
        '#' +
        pendingSlots.join(',');
      if (emitKey !== this.lastEmitKey) {
        this.lastEmitKey = emitKey;
        return { type: 'emit-cards', slots: validSlots, pendingSlots };
      }
      return { type: 'noop' };
    }

    if (this.hadCardsVisible) {
      this.ocrEmptyCount++;
      if (this.ocrEmptyCount >= 4) {
        this.reset();
        return { type: 'cleared' };
      }
      // If ALL slots vanished (likely picked an augment), hide overlays immediately without
      // flashing pending boxes while waiting out the 4-frame debounce for all-card rerolls.
      const effectivePending = validSlots.length === 0 ? [] : pendingSlots;
      const emitKey =
        validSlots.map((s) => `${s.slotIndex}:${s.augmentId}`).join('|') +
        '#' +
        effectivePending.join(',');
      if (emitKey !== this.lastEmitKey) {
        this.lastEmitKey = emitKey;
        return { type: 'emit-cards', slots: validSlots, pendingSlots: effectivePending };
      }
      return { type: 'noop' };
    }

    // Modal was NOT open yet and OCR matched < 2 slots: clear retry flags so
    // non-modal dark backgrounds do not re-run ONNX every tick while static.
    if (validSlots.length === 0) {
      this.slotNeedsRetry = new Array<boolean>(this.slotCount).fill(false);
    }
    return { type: 'noop' };
  }
}
