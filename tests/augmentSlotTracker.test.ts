import { describe, expect, it } from 'vitest';
import {
  AugmentSlotTracker,
  type VisionCardSlotResult
} from '@shared/augmentSlotTracker';

function makeThumb(val: number): Uint8Array {
  return new Uint8Array(40 * 16).fill(val);
}

function fakeMad(a: Uint8Array, b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

function makeSlot(slotIndex: number, augmentId: string, name: string): VisionCardSlotResult {
  return { slotIndex, augmentId, name, confidence: 0.99, rawText: name };
}

describe('AugmentSlotTracker (reroll & debounce)', () => {
  it('handles single-card reroll without losing other 2 cards or falsely closing modal', () => {
    const tracker = new AugmentSlotTracker();

    // Initial modal detection: 3 cards (1001, 1002, 1003)
    expect(tracker.evaluateBackdrop(3)).toBe('proceed');
    const t0 = [makeThumb(10), makeThumb(20), makeThumb(30)];
    expect(tracker.selectDirtySlots(t0, fakeMad)).toEqual([0, 1, 2]);
    const res0 = tracker.applySlotResults(
      t0,
      new Map([
        [0, makeSlot(0, '1001', '坚不可破')],
        [1, makeSlot(1, '1002', '暗影疾奔')],
        [2, makeSlot(2, '1003', '旋转至胜')]
      ])
    );
    expect(res0).toEqual({
      type: 'emit-cards',
      slots: [
        makeSlot(0, '1001', '坚不可破'),
        makeSlot(1, '1002', '暗影疾奔'),
        makeSlot(2, '1003', '旋转至胜')
      ],
      pendingSlots: []
    });

    // Static frame -> 0 dirty slots (0 OCR work)
    expect(tracker.selectDirtySlots(t0, fakeMad)).toEqual([]);

    // User clicks reroll on slot 1: brief flip flash drops darkCount to 2, thumb[1] changes
    expect(tracker.evaluateBackdrop(2)).toBe('proceed');
    const tFlip = [makeThumb(10), makeThumb(80), makeThumb(30)];
    // Only slot 1 is dirty! Slots 0 and 2 must NOT be re-OCRed!
    expect(tracker.selectDirtySlots(tFlip, fakeMad)).toEqual([1]);
    const resFlip = tracker.applySlotResults(tFlip, new Map([[1, null]]));
    expect(resFlip).toEqual({
      type: 'emit-cards',
      slots: [makeSlot(0, '1001', '坚不可破'), makeSlot(2, '1003', '旋转至胜')],
      pendingSlots: [1]
    });
    expect(tracker.hasPendingRetry()).toBe(true);

    // Next tick: even if MAD were below threshold, slotNeedsRetry[1] forces re-OCR on slot 1 only
    const tSettled = [makeThumb(10), makeThumb(81), makeThumb(30)];
    expect(tracker.selectDirtySlots(tSettled, fakeMad)).toEqual([1]);
    const resSettled = tracker.applySlotResults(
      tSettled,
      new Map([[1, makeSlot(1, '1045', '炼狱导管')]])
    );
    expect(resSettled).toEqual({
      type: 'emit-cards',
      slots: [
        makeSlot(0, '1001', '坚不可破'),
        makeSlot(1, '1045', '炼狱导管'),
        makeSlot(2, '1003', '旋转至胜')
      ],
      pendingSlots: []
    });
    expect(tracker.isModalVisible()).toBe(true);
    expect(tracker.hasPendingRetry()).toBe(false);
  });

  it('debounces brief darkCount===0 flashes during reroll animation without clearing', () => {
    const tracker = new AugmentSlotTracker();
    expect(tracker.evaluateBackdrop(3)).toBe('proceed');
    const t0 = [makeThumb(10), makeThumb(20), makeThumb(30)];
    tracker.applySlotResults(
      t0,
      new Map([
        [0, makeSlot(0, '1001', '坚不可破')],
        [1, makeSlot(1, '1002', '暗影疾奔')],
        [2, makeSlot(2, '1003', '旋转至胜')]
      ])
    );

    // 2 frames of darkCount=0 must wait_debounce (not cleared!)
    expect(tracker.evaluateBackdrop(0)).toBe('wait_debounce');
    expect(tracker.evaluateBackdrop(0)).toBe('wait_debounce');
    // Modal backdrop returns on tick 3 -> proceed cleanly & reset empty counter
    expect(tracker.evaluateBackdrop(3)).toBe('proceed');
    expect(tracker.isModalVisible()).toBe(true);

    // Genuine modal close: 3 consecutive darkCount=0 frames -> cleared
    expect(tracker.evaluateBackdrop(0)).toBe('wait_debounce');
    expect(tracker.evaluateBackdrop(0)).toBe('wait_debounce');
    expect(tracker.evaluateBackdrop(0)).toBe('cleared');
    expect(tracker.isModalVisible()).toBe(false);
  });

  it('survives rapid all-3-card reroll flip frames and emits updated 3 cards', () => {
    const tracker = new AugmentSlotTracker();
    const t0 = [makeThumb(10), makeThumb(20), makeThumb(30)];
    tracker.applySlotResults(
      t0,
      new Map([
        [0, makeSlot(0, '1001', '坚不可破')],
        [1, makeSlot(1, '1002', '暗影疾奔')],
        [2, makeSlot(2, '1003', '旋转至胜')]
      ])
    );

    // All 4-frame close when validSlots === 0 emits empty pendingSlots (no false "刷新中" flash!)
    const tFlip1 = [makeThumb(90), makeThumb(95), makeThumb(100)];
    const r1 = tracker.applySlotResults(
      tFlip1,
      new Map([
        [0, null],
        [1, null],
        [2, null]
      ])
    );
    expect(r1).toEqual({ type: 'emit-cards', slots: [], pendingSlots: [] });
    expect(tracker.isModalVisible()).toBe(true);

    const tFlip2 = [makeThumb(91), makeThumb(96), makeThumb(101)];
    const r2 = tracker.applySlotResults(
      tFlip2,
      new Map([
        [0, null],
        [1, null],
        [2, null]
      ])
    );
    expect(r2.type).toBe('noop');

    // Cards settle to 3 new augments
    const tDone = [makeThumb(140), makeThumb(150), makeThumb(160)];
    const r3 = tracker.applySlotResults(
      tDone,
      new Map([
        [0, makeSlot(0, '1010', '星界躯体')],
        [1, makeSlot(1, '1011', '歌利亚巨人')],
        [2, makeSlot(2, '1012', '秘术冲拳')]
      ])
    );
    expect(r3).toEqual({
      type: 'emit-cards',
      slots: [
        makeSlot(0, '1010', '星界躯体'),
        makeSlot(1, '1011', '歌利亚巨人'),
        makeSlot(2, '1012', '秘术冲拳')
      ],
      pendingSlots: []
    });
  });

  it('supports 4-card augment rounds, single-card reroll on slot 2, and clean close', () => {
    const tracker = new AugmentSlotTracker(4);
    expect(tracker.getSlotCount()).toBe(4);
    expect(tracker.evaluateBackdrop(4)).toBe('proceed');

    const t0 = [makeThumb(10), makeThumb(20), makeThumb(30), makeThumb(40)];
    expect(tracker.selectDirtySlots(t0, fakeMad)).toEqual([0, 1, 2, 3]);
    const res0 = tracker.applySlotResults(
      t0,
      new Map([
        [0, makeSlot(0, '1001', '坚不可破')],
        [1, makeSlot(1, '1002', '暗影疾奔')],
        [2, makeSlot(2, '1003', '旋转至胜')],
        [3, makeSlot(3, '1045', '炼狱导管')]
      ])
    );
    expect(res0).toEqual({
      type: 'emit-cards',
      slots: [
        makeSlot(0, '1001', '坚不可破'),
        makeSlot(1, '1002', '暗影疾奔'),
        makeSlot(2, '1003', '旋转至胜'),
        makeSlot(3, '1045', '炼狱导管')
      ],
      pendingSlots: []
    });

    // Reroll slot 2 -> only slot 2 dirty
    const tFlip = [makeThumb(10), makeThumb(20), makeThumb(88), makeThumb(40)];
    expect(tracker.selectDirtySlots(tFlip, fakeMad)).toEqual([2]);
    const resFlip = tracker.applySlotResults(tFlip, new Map([[2, null]]));
    expect(resFlip).toEqual({
      type: 'emit-cards',
      slots: [
        makeSlot(0, '1001', '坚不可破'),
        makeSlot(1, '1002', '暗影疾奔'),
        makeSlot(3, '1045', '炼狱导管')
      ],
      pendingSlots: [2]
    });

    // Slot 2 settles to new augment
    const tDone = [makeThumb(10), makeThumb(20), makeThumb(95), makeThumb(40)];
    expect(tracker.selectDirtySlots(tDone, fakeMad)).toEqual([2]);
    const resDone = tracker.applySlotResults(
      tDone,
      new Map([[2, makeSlot(2, '1092', '易损')]])
    );
    expect(resDone).toEqual({
      type: 'emit-cards',
      slots: [
        makeSlot(0, '1001', '坚不可破'),
        makeSlot(1, '1002', '暗影疾奔'),
        makeSlot(2, '1092', '易损'),
        makeSlot(3, '1045', '炼狱导管')
      ],
      pendingSlots: []
    });

    // Player picks -> all 4 cards disappear immediately without pending boxes
    const tEmpty = [makeThumb(0), makeThumb(0), makeThumb(0), makeThumb(0)];
    const resPick = tracker.applySlotResults(
      tEmpty,
      new Map([
        [0, null],
        [1, null],
        [2, null],
        [3, null]
      ])
    );
    expect(resPick).toEqual({ type: 'emit-cards', slots: [], pendingSlots: [] });
  });

  it('clears retry flags on non-modal dark frames so idle combat stays at 0 extra OCR', () => {
    const tracker = new AugmentSlotTracker();
    const t0 = [makeThumb(10), makeThumb(20), makeThumb(30)];
    expect(tracker.selectDirtySlots(t0, fakeMad)).toEqual([0, 1, 2]);
    const out = tracker.applySlotResults(
      t0,
      new Map([
        [0, null],
        [1, null],
        [2, null]
      ])
    );
    expect(out.type).toBe('noop');
    // Same dark background frame on next tick -> 0 dirty slots!
    expect(tracker.selectDirtySlots(t0, fakeMad)).toEqual([]);
  });
});
