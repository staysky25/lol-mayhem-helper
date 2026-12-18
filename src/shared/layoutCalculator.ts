import type { LayoutCalibration, Rect } from './types';

export const DEFAULT_CALIBRATION: LayoutCalibration = {
  cardOffsetYRatio: 0,
  chatOffsetXRatio: 0,
  chatOffsetYRatio: 0,
  chatWidthRatio: 1,
  chatHeightRatio: 1
};

export interface ChampSelectLayout {
  cardBounds: Rect[];
  cardTitleRois: Rect[];
  cardOverlayRects: Rect[];
  cardPortraitRois: Rect[];
  benchBadgeRects: Rect[];
  teammateBadgeRects: Rect[];
  currentHeroSummaryRect: Rect;
}

export interface GameAugmentLayout {
  cardBounds: Rect[];
  ocrTitleRois: Rect[];
  overlayRects: Rect[];
  darkBackdropSampleRoi: Rect;
  darkBackdropSampleRois: Rect[];
  rerollButtonRects: Rect[];
  collapseZoneMinY: number;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function clampRectToBounds(rect: Rect, bounds: Rect): Rect {
  const x = Math.round(clamp(rect.x, bounds.x, bounds.x + Math.max(0, bounds.width - 10)));
  const y = Math.round(clamp(rect.y, bounds.y, bounds.y + Math.max(0, bounds.height - 10)));
  const maxW = Math.max(10, bounds.x + bounds.width - x);
  const maxH = Math.max(10, bounds.y + bounds.height - y);
  return {
    x,
    y,
    width: Math.round(clamp(rect.width, 10, maxW)),
    height: Math.round(clamp(rect.height, 10, maxH))
  };
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

/**
 * Gently shifts a computed overlay rect horizontally toward the OCR-detected card title
 * center while bounding the shift and keeping the box strictly inside the viewport.
 */
export function alignOverlayRectToCenterX(
  rect: Rect,
  measuredCenterX: number,
  maxShiftPx: number,
  bounds: Rect
): Rect {
  const currentCenter = rect.x + rect.width * 0.5;
  const delta = clamp(measuredCenterX - currentCenter, -maxShiftPx, maxShiftPx);
  return clampRectToBounds({ ...rect, x: rect.x + delta }, bounds);
}

/**
 * Computes symmetric 4-card overlay rects from the median measured spacing of OCR titles
 * so individual OCR jitter never shifts cards asymmetrically.
 */
export function computeSymmetricFourCardOverlayRects(
  clientRect: Rect,
  calibration: LayoutCalibration,
  measuredSlots: Array<{ slotIndex: number; textCenterX?: number }>
): Rect[] {
  const layout4 = computeGameAugmentLayout(clientRect, calibration, 4);
  const H = clientRect.height;
  const centerX = clientRect.x + clientRect.width * 0.5;
  const offsets4 = [-1.5, -0.5, 0.5, 1.5];

  const impliedPitches: number[] = [];
  for (const s of measuredSlots) {
    if (s.textCenterX === undefined) continue;
    const off = offsets4[s.slotIndex];
    if (!off) continue;
    const pitch = Math.abs(s.textCenterX - centerX) / Math.abs(off);
    if (Number.isFinite(pitch) && pitch > 10) {
      impliedPitches.push(clamp(pitch, H * 0.29, H * 0.355));
    }
  }

  if (impliedPitches.length < 2) {
    return layout4.overlayRects;
  }

  impliedPitches.sort((a, b) => a - b);
  const mid = Math.floor(impliedPitches.length / 2);
  const medianPitch =
    impliedPitches.length % 2 === 1
      ? impliedPitches[mid]
      : (impliedPitches[mid - 1] + impliedPitches[mid]) * 0.5;

  return layout4.overlayRects.map((baseRect, i) => {
    const targetCenterX = centerX + offsets4[i] * medianPitch;
    return clampRectToBounds(
      {
        ...baseRect,
        x: targetCenterX - baseRect.width * 0.5
      },
      clientRect
    );
  });
}

/**
 * Dynamically calculates LoL client Champ Select overlay rects (no hardcoded 1080p/16:9).
 * Calibrated to live League Client ARAM random cards (`选择你的英雄`, 2-card or 3-card)
 * and top `可用` bench icons.
 */
export function computeChampSelectLayout(
  clientRect: Rect,
  cardCount: number,
  benchCount: number,
  calibration: LayoutCalibration = DEFAULT_CALIBRATION,
  teamCount = 5
): ChampSelectLayout {
  const safeCards = clamp(cardCount, 1, 3);
  const safeBench = clamp(benchCount, 0, 10);
  const safeTeam = clamp(teamCount, 0, 5);
  const H = clientRect.height;
  const W = clientRect.width;
  const centerX = clientRect.x + W * 0.5;

  // Measured from live League Client ARAM Champ Select: cards scale with client height H
  const cardW = Math.min(H * 0.237, W * 0.16);
  const cardH = H * 0.397;
  const cardPitch = Math.min(H * 0.285, W * 0.19);
  const cardTop = clientRect.y + H * (0.24 + calibration.cardOffsetYRatio);
  const offsets = safeCards === 1 ? [0] : safeCards === 2 ? [-0.5, 0.5] : [-1, 0, 1];

  const cardBounds: Rect[] = [];
  const cardTitleRois: Rect[] = [];
  const cardOverlayRects: Rect[] = [];
  const cardPortraitRois: Rect[] = [];

  for (const offset of offsets) {
    const cardCenterX = centerX + offset * cardPitch;
    const x = cardCenterX - cardW * 0.5;
    const fullCard = clampRectToBounds({ x, y: cardTop, width: cardW, height: cardH }, clientRect);
    cardBounds.push(fullCard);

    cardPortraitRois.push(
      clampRectToBounds(
        {
          x: fullCard.x + fullCard.width * 0.14,
          y: fullCard.y + fullCard.height * 0.06,
          width: fullCard.width * 0.72,
          height: fullCard.height * 0.48
        },
        clientRect
      )
    );

    // White hero title text band inside card (~54.5%..61.3% * H, e.g. "无畏战车" / "海兽祭司")
    cardTitleRois.push(
      clampRectToBounds(
        {
          x: cardCenterX - cardW * 0.44,
          y: clientRect.y + H * (0.545 + calibration.cardOffsetYRatio),
          width: cardW * 0.88,
          height: Math.max(22, H * 0.068)
        },
        clientRect
      )
    );

    // Compact recommendation panel cleanly below the card border (never blocks portrait or title!)
    const overlayW = Math.min(cardPitch - 8, Math.max(cardW * 1.04, H * 0.245));
    cardOverlayRects.push(
      clampRectToBounds(
        {
          x: cardCenterX - overlayW * 0.5,
          y: clientRect.y + H * (0.642 + calibration.cardOffsetYRatio),
          width: overlayW,
          height: Math.max(88, Math.round(H * 0.175))
        },
        clientRect
      )
    );
  }

  // Bench icons row near top-center of client
  const benchBadgeRects: Rect[] = [];
  if (safeBench > 0) {
    const iconSize = Math.min(H * 0.068, W * 0.042);
    const iconGap = iconSize * 0.185;
    const benchStartX = clientRect.x + W * 0.276;
    const benchTop = clientRect.y + H * 0.015;

    for (let i = 0; i < safeBench; i++) {
      const iconX = benchStartX + i * (iconSize + iconGap);
      const badgeW = Math.max(48, iconSize * 1.02);
      const badgeH = Math.max(16, iconSize * 0.3);
      benchBadgeRects.push(
        clampRectToBounds(
          {
            x: iconX - 2,
            y: benchTop + iconSize - badgeH + 2,
            width: badgeW,
            height: badgeH
          },
          clientRect
        )
      );
    }
  }

  // Bottom-right compact tier/winrate badges for each teammate row in left panel
  const teammateBadgeRects: Rect[] = [];
  if (safeTeam > 0) {
    const rowPitch = H * 0.1111;
    const teamStartY = clientRect.y + H * (0.408 - safeTeam * 0.1111 * 0.5);
    const badgeW = Math.max(62, Math.round(W * 0.068));
    const badgeH = Math.max(18, Math.round(H * 0.026));
    const badgeX = clientRect.x + W * 0.188;

    for (let i = 0; i < safeTeam; i++) {
      const rowBottom = teamStartY + (i + 1) * rowPitch;
      teammateBadgeRects.push(
        clampRectToBounds(
          {
            x: badgeX,
            y: rowBottom - badgeH - 3,
            width: badgeW,
            height: badgeH
          },
          clientRect
        )
      );
    }
  }

  // Empty right-lower dark zone for Stage B current-champion summary (below 对手 5, above 5V5 footer)
  const currentHeroSummaryRect = clampRectToBounds(
    {
      x: clientRect.x + W * 0.685,
      y: clientRect.y + H * 0.635,
      width: W * 0.29,
      height: H * 0.195
    },
    clientRect
  );

  return {
    cardBounds,
    cardTitleRois,
    cardOverlayRects,
    cardPortraitRois,
    benchBadgeRects,
    teammateBadgeRects,
    currentHeroSummaryRect
  };
}

/**
 * Computes in-game 3-card or 4-card Augment selection layout.
 * Pixel-calibrated to live League ARAM: Mayhem HUD (`cardW = 0.2944*H`, `cardH = 0.460*H`,
 * `topY = 0.192*H`, `cardPitch = 0.3407*H`, `halfInnerW = 0.118*H`, `overlayTop = 0.558*H`).
 */
export function computeGameAugmentLayout(
  clientRect: Rect,
  calibration: LayoutCalibration = DEFAULT_CALIBRATION,
  cardCount: 3 | 4 = 3
): GameAugmentLayout {
  const H = clientRect.height;
  const W = clientRect.width;
  const centerX = clientRect.x + W * 0.5;

  const isFourCard = cardCount === 4;
  const cardW = isFourCard ? Math.min(H * 0.285, W * 0.235) : H * 0.2944;
  const cardH = H * 0.46;
  const cardPitch = isFourCard
    ? Math.min(H * 0.33, W * 0.245)
    : Math.min(H * 0.3407, W * 0.42);
  const topY = clientRect.y + H * (0.192 + calibration.cardOffsetYRatio);
  const offsets = isFourCard ? [-1.5, -0.5, 0.5, 1.5] : [-1, 0, 1];

  const cardBounds: Rect[] = [];
  const ocrTitleRois: Rect[] = [];
  const overlayRects: Rect[] = [];
  const darkBackdropSampleRois: Rect[] = [];
  const rerollButtonRects: Rect[] = [];

  for (const offsetIdx of offsets) {
    const cardCenterX = centerX + offsetIdx * cardPitch;
    const x = cardCenterX - cardW * 0.5;
    const card = clampRectToBounds({ x, y: topY, width: cardW, height: cardH }, clientRect);
    cardBounds.push(card);

    // Per-card dark interior strip right above card title (~35.2% * H)
    const sampleW = isFourCard
      ? Math.min(H * 0.12, card.width * 0.45)
      : Math.min(H * 0.14, card.width * 0.55);
    darkBackdropSampleRois.push(
      clampRectToBounds(
        {
          x: cardCenterX - sampleW * 0.5,
          y: clientRect.y + H * (0.352 + calibration.cardOffsetYRatio),
          width: sampleW,
          height: Math.max(14, H * 0.025)
        },
        clientRect
      )
    );

    // Title text band (~38.4%..44% of H for 4-card, ~38.8%..43.6% of H for 3-card)
    const ocrW = isFourCard
      ? Math.min(H * 0.225, cardPitch * 0.72)
      : Math.min(H * 0.21, card.width * 0.84);
    const ocrH = isFourCard ? Math.max(24, H * 0.056) : Math.max(24, H * 0.048);
    const ocrYRatio = isFourCard ? 0.384 : 0.388;
    const ocrRoi = clampRectToBounds(
      {
        x: cardCenterX - ocrW * 0.5,
        y: clientRect.y + H * (ocrYRatio + calibration.cardOffsetYRatio),
        width: ocrW,
        height: ocrH
      },
      clientRect
    );
    ocrTitleRois.push(ocrRoi);

    // Compact footer overlay placed symmetrically in the dark interior BELOW description text
    const minOverlayTop = ocrRoi.y + ocrRoi.height + Math.max(6, Math.round(H * 0.01));
    const overlayTop = Math.max(
      minOverlayTop,
      clientRect.y + H * (0.558 + calibration.cardOffsetYRatio)
    );
    const halfInnerW = isFourCard ? Math.min(H * 0.115, cardW * 0.42) : H * 0.118;
    const clippedLeft = Math.max(clientRect.x + 4, cardCenterX - halfInnerW);
    const clippedRight = Math.min(clientRect.x + W - 4, cardCenterX + halfInnerW);
    const overlayW = Math.max(isFourCard ? 110 : 120, clippedRight - clippedLeft);
    const maxSafeH = Math.max(
      68,
      Math.floor(clientRect.y + H * (0.669 + calibration.cardOffsetYRatio) - overlayTop)
    );
    const overlayH = Math.min(maxSafeH, Math.max(76, Math.round(H * 0.098)));
    overlayRects.push(
      clampRectToBounds(
        {
          x: clippedLeft,
          y: overlayTop,
          width: overlayW,
          height: overlayH
        },
        clientRect
      )
    );

    // Per-card reroll button zone below each card (~67.5%..74.3% * H)
    const rerollW = card.width * 0.68;
    rerollButtonRects.push(
      clampRectToBounds(
        {
          x: cardCenterX - rerollW * 0.5,
          y: clientRect.y + H * (0.675 + calibration.cardOffsetYRatio),
          width: rerollW,
          height: H * 0.068
        },
        clientRect
      )
    );
  }

  // Backward-compatible sample ROI
  const darkBackdropSampleRoi = darkBackdropSampleRois[1] ?? darkBackdropSampleRois[0];
  const collapseZoneMinY = Math.round(clientRect.y + H * (0.665 + calibration.cardOffsetYRatio));

  return {
    cardBounds,
    ocrTitleRois,
    overlayRects,
    darkBackdropSampleRoi,
    darkBackdropSampleRois,
    rerollButtonRects,
    collapseZoneMinY
  };
}

/**
 * Computes the bottom-left League in-game chat box ROI for capturing
 * picked augment announcements and 质变 (Transmute) transformation results.
 */
export function computeChatBoxRoi(
  clientRect: Rect,
  calibration: LayoutCalibration = DEFAULT_CALIBRATION
): Rect {
  const H = clientRect.height;
  const W = clientRect.width;

  const baseW = Math.min(H * 0.48 * calibration.chatWidthRatio, W * 0.35);
  const baseH = Math.min(H * 0.23 * calibration.chatHeightRatio, H * 0.28);
  const x = clientRect.x + W * (0.008 + calibration.chatOffsetXRatio);
  const y = clientRect.y + H * (0.59 + calibration.chatOffsetYRatio);

  return clampRectToBounds({ x, y, width: baseW, height: baseH }, clientRect);
}
