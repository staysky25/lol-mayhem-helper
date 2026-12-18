import { describe, expect, it } from 'vitest';
import {
  alignOverlayRectToCenterX,
  computeChampSelectLayout,
  computeChatBoxRoi,
  computeGameAugmentLayout,
  computeSymmetricFourCardOverlayRects,
  DEFAULT_CALIBRATION,
  rectsOverlap
} from '@shared/layoutCalculator';
import type { Rect } from '@shared/types';

function assertInside(inner: Rect, outer: Rect) {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
}

describe('layoutCalculator', () => {
  const viewports: Array<{ name: string; rect: Rect }> = [
    { name: '1080p 16:9', rect: { x: 0, y: 0, width: 1920, height: 1080 } },
    { name: '1440p 16:9 offset', rect: { x: 100, y: 50, width: 2560, height: 1440 } },
    { name: '3440x1440 21:9 ultrawide', rect: { x: 0, y: 0, width: 3440, height: 1440 } },
    { name: '1280x720 windowed', rect: { x: 240, y: 120, width: 1280, height: 720 } },
    { name: '1080x1920 portrait', rect: { x: 0, y: 0, width: 1080, height: 1920 } }
  ];

  it('keeps game OCR ROIs and lower overlays strictly non-overlapping and inside bounds', () => {
    for (const vp of viewports) {
      const layout = computeGameAugmentLayout(vp.rect);
      expect(layout.ocrTitleRois).toHaveLength(3);
      expect(layout.overlayRects).toHaveLength(3);

      for (let i = 0; i < 3; i++) {
        assertInside(layout.ocrTitleRois[i], vp.rect);
        assertInside(layout.overlayRects[i], vp.rect);
        assertInside(layout.darkBackdropSampleRois[i], vp.rect);
        assertInside(layout.rerollButtonRects[i], vp.rect);
        // Zero overlap between OCR scan zone, dark sample strip, lower overlay, and reroll button
        expect(rectsOverlap(layout.ocrTitleRois[i], layout.overlayRects[i])).toBe(false);
        expect(rectsOverlap(layout.overlayRects[i], layout.rerollButtonRects[i])).toBe(false);
        expect(layout.overlayRects[i].y).toBeGreaterThan(
          layout.ocrTitleRois[i].y + layout.ocrTitleRois[i].height
        );
        expect(layout.rerollButtonRects[i].y).toBeGreaterThan(
          layout.overlayRects[i].y + layout.overlayRects[i].height
        );
      }

      const chatRoi = computeChatBoxRoi(vp.rect);
      assertInside(chatRoi, vp.rect);
      // Chat box should sit in the left half & bottom half
      expect(chatRoi.x + chatRoi.width).toBeLessThan(vp.rect.x + vp.rect.width * 0.55);
      expect(chatRoi.y).toBeGreaterThan(vp.rect.y + vp.rect.height * 0.45);
    }
  });

  it('centers ultrawide 21:9 augment cards around centerX instead of stretching to 21:9 width', () => {
    const std = computeGameAugmentLayout({ x: 0, y: 0, width: 2560, height: 1440 });
    const uw = computeGameAugmentLayout({ x: 0, y: 0, width: 3440, height: 1440 });

    // Card widths scale by height H (both 1440), so card width should remain identical!
    expect(uw.cardBounds[1].width).toBe(std.cardBounds[1].width);
    expect(uw.cardBounds[1].x + uw.cardBounds[1].width / 2).toBeCloseTo(1720, -1);
  });

  it('keeps champ select cards and up to 10 bench badges clamped inside clientRect', () => {
    const clientRect: Rect = { x: 160, y: 90, width: 1600, height: 900 };
    const layout = computeChampSelectLayout(clientRect, 3, 10);
    expect(layout.cardOverlayRects).toHaveLength(3);
    expect(layout.benchBadgeRects).toHaveLength(10);

    for (const r of layout.cardOverlayRects) assertInside(r, clientRect);
    for (const r of layout.benchBadgeRects) assertInside(r, clientRect);
    assertInside(layout.currentHeroSummaryRect, clientRect);
    for (const r of layout.benchBadgeRects) {
      expect(rectsOverlap(layout.currentHeroSummaryRect, r)).toBe(false);
    }

    expect(layout.teammateBadgeRects).toHaveLength(5);
    for (let i = 0; i < layout.teammateBadgeRects.length; i++) {
      const r = layout.teammateBadgeRects[i];
      assertInside(r, clientRect);
      expect(r.x + r.width).toBeLessThan(clientRect.x + clientRect.width * 0.28);
      expect(rectsOverlap(r, layout.currentHeroSummaryRect)).toBe(false);
      for (const b of layout.benchBadgeRects) {
        expect(rectsOverlap(r, b)).toBe(false);
      }
      if (i > 0) {
        expect(rectsOverlap(layout.teammateBadgeRects[i - 1], r)).toBe(false);
        expect(r.y).toBeGreaterThan(layout.teammateBadgeRects[i - 1].y);
      }
    }
  });

  it('supports 4-card augment rounds without overlapping adjacent OCR ROIs or controls', () => {
    for (const vp of viewports) {
      const layout = computeGameAugmentLayout(vp.rect, DEFAULT_CALIBRATION, 4);
      expect(layout.cardBounds).toHaveLength(4);
      expect(layout.ocrTitleRois).toHaveLength(4);
      expect(layout.overlayRects).toHaveLength(4);
      expect(layout.darkBackdropSampleRois).toHaveLength(4);
      expect(layout.rerollButtonRects).toHaveLength(4);

      for (let i = 0; i < 4; i++) {
        assertInside(layout.ocrTitleRois[i], vp.rect);
        assertInside(layout.overlayRects[i], vp.rect);
        assertInside(layout.darkBackdropSampleRois[i], vp.rect);
        assertInside(layout.rerollButtonRects[i], vp.rect);

        expect(rectsOverlap(layout.ocrTitleRois[i], layout.overlayRects[i])).toBe(false);
        expect(rectsOverlap(layout.overlayRects[i], layout.rerollButtonRects[i])).toBe(false);
        expect(layout.overlayRects[i].y).toBeGreaterThan(
          layout.ocrTitleRois[i].y + layout.ocrTitleRois[i].height
        );

        if (i > 0) {
          expect(rectsOverlap(layout.ocrTitleRois[i - 1], layout.ocrTitleRois[i])).toBe(false);
          expect(rectsOverlap(layout.overlayRects[i - 1], layout.overlayRects[i])).toBe(false);
        }
      }
    }
  });

  it('alignOverlayRectToCenterX shifts horizontally within maxShiftPx and stays clamped inside bounds', () => {
    const bounds: Rect = { x: 0, y: 0, width: 2560, height: 1440 };
    const orig: Rect = { x: 100, y: 800, width: 320, height: 100 };

    // Measured center = 300 (current center = 260, delta = +40 <= maxShiftPx 80)
    const shifted = alignOverlayRectToCenterX(orig, 300, 80, bounds);
    expect(shifted.x).toBe(140);

    // Clamps shift to maxShiftPx when delta exceeds limit
    const capped = alignOverlayRectToCenterX(orig, 500, 50, bounds);
    expect(capped.x).toBe(150);

    // Clamps inside left boundary
    const leftClamped = alignOverlayRectToCenterX(orig, 20, 150, bounds);
    expect(leftClamped.x).toBe(0);
  });

  it('places 2-card and 3-card champ select overlays below title ROIs without overlapping', () => {
    const clientRect: Rect = { x: 480, y: 270, width: 1600, height: 900 };
    for (const cardCount of [2, 3] as const) {
      const layout = computeChampSelectLayout(clientRect, cardCount, 0);
      expect(layout.cardTitleRois).toHaveLength(cardCount);
      expect(layout.cardOverlayRects).toHaveLength(cardCount);

      for (let i = 0; i < cardCount; i++) {
        assertInside(layout.cardTitleRois[i], clientRect);
        assertInside(layout.cardOverlayRects[i], clientRect);
        expect(rectsOverlap(layout.cardTitleRois[i], layout.cardOverlayRects[i])).toBe(false);
        expect(layout.cardOverlayRects[i].y).toBeGreaterThan(
          layout.cardTitleRois[i].y + layout.cardTitleRois[i].height
        );
        if (i > 0) {
          expect(rectsOverlap(layout.cardOverlayRects[i - 1], layout.cardOverlayRects[i])).toBe(
            false
          );
          expect(rectsOverlap(layout.cardTitleRois[i - 1], layout.cardTitleRois[i])).toBe(false);
        }
      }
    }
  });

  it('keeps 4-card augment overlays symmetric using group median pitch', () => {
    const vp: Rect = { x: 0, y: 0, width: 2560, height: 1440 };
    const centerX = vp.width / 2;
    const realPitch = 460; // measured e.g. slightly tighter pitch
    const offsets = [-1.5, -0.5, 0.5, 1.5];
    const measuredSlots = [
      { slotIndex: 0, textCenterX: centerX + offsets[0] * realPitch - 4 },
      { slotIndex: 1, textCenterX: centerX + offsets[1] * realPitch + 3 },
      { slotIndex: 2, textCenterX: centerX + offsets[2] * realPitch },
      { slotIndex: 3, textCenterX: centerX + offsets[3] * realPitch + 5 }
    ];

    const rects = computeSymmetricFourCardOverlayRects(vp, DEFAULT_CALIBRATION, measuredSlots);
    expect(rects).toHaveLength(4);
    // Symmetric spacing around screen centerX!
    const centers = rects.map((r) => r.x + r.width * 0.5);
    expect(centers[0] + centers[3]).toBeCloseTo(2 * centerX, -1);
    expect(centers[1] + centers[2]).toBeCloseTo(2 * centerX, -1);
    expect(centers[2] - centers[1]).toBeCloseTo(centers[1] - centers[0], -1);
  });
});
