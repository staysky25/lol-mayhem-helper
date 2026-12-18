import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import type {
  AugmentItemTip,
  AugmentRarity,
  GameOverlayState,
  ItemAdviceKind,
  Rect,
  TierGrade
} from '@shared/types';
import '../styles.css';

function tierClass(tier: TierGrade): string {
  switch (tier) {
    case 'S+':
      return 'tier-sp';
    case 'S':
      return 'tier-s';
    case 'A':
      return 'tier-a';
    case 'B':
      return 'tier-b';
    default:
      return 'tier-c';
  }
}

function toCssRect(rect: Rect, origin: { x: number; y: number }): React.CSSProperties {
  const dpr = window.devicePixelRatio || 1;
  return {
    position: 'absolute',
    left: `${(rect.x - origin.x) / dpr}px`,
    top: `${(rect.y - origin.y) / dpr}px`,
    width: `${rect.width / dpr}px`,
    height: `${rect.height / dpr}px`
  };
}

function fmtSignedPct(val: number): string {
  const pct = (val * 100).toFixed(1);
  return val >= 0 ? `+${pct}%` : `${pct}%`;
}

function rarityDotColor(rarity: AugmentRarity): string {
  if (rarity === 'prismatic') return '#c4b5fd';
  if (rarity === 'gold') return '#e5b85b';
  return '#cbd5e1';
}

function itemBadgeCls(kind: ItemAdviceKind): string {
  if (kind === 'good') return 'bg-[#0AC8B9]/15 text-[#7ce8de] border-[#0AC8B9]/45';
  if (kind === 'pivot') return 'bg-[#E5B85B]/15 text-[#F5D27A] border-[#E5B85B]/45';
  return 'bg-[#E85D75]/15 text-[#f7a1b0] border-[#E85D75]/45';
}

function itemDeltaColor(kind: ItemAdviceKind): string {
  if (kind === 'good') return 'text-[#0AC8B9]';
  if (kind === 'pivot') return 'text-[#E5B85B]';
  return 'text-[#E85D75]';
}

function expectedRoundsForLevel(level: number): number {
  if (level >= 15) return 4;
  if (level >= 11) return 3;
  if (level >= 7) return 2;
  if (level >= 1) return 1;
  return 0;
}

function TopItemAdviceStrip({ advice }: { advice: AugmentItemTip }): React.ReactElement {
  return (
    <div className="hx-item-bar inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 px-3 py-1 rounded-full text-[11px]">
      <span
        className={`px-1.5 py-0.5 rounded text-[10px] font-bold border leading-none ${itemBadgeCls(advice.kind)}`}
      >
        {advice.badge}
      </span>
      {advice.items.map((it, i) => (
        <React.Fragment key={`${it.name}-${i}`}>
          {i > 0 && <span className="text-slate-600">·</span>}
          <span className="inline-flex items-center gap-1 text-slate-100">
            <span className="font-medium">{it.name}</span>
            <span className={`text-[10px] tabular ${itemDeltaColor(advice.kind)}`}>{it.label}</span>
          </span>
        </React.Fragment>
      ))}
      {advice.avoid && (
        <>
          {advice.items.length > 0 && <span className="text-slate-600">|</span>}
          <span className="inline-flex items-center gap-1 text-[#f7a1b0]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#E85D75]" />
            <span>{advice.avoid}</span>
          </span>
        </>
      )}
      <span className="text-[10px] text-slate-500">({advice.sourceTag})</span>
    </div>
  );
}

function GameOverlayApp(): React.ReactElement | null {
  const [state, setState] = useState<GameOverlayState | null>(null);

  useEffect(() => {
    if (!window.helperApi) return;
    return window.helperApi.onGameOverlayState((next) => setState(next));
  }, []);

  if (!state || !state.visible) return null;
  const origin = state.viewportOrigin ?? { x: 0, y: 0 };

  const showTopContainer =
    state.pickedAugments.length > 0 || Boolean(state.statusBanner) || Boolean(state.itemAdvice);

  return (
    <div className="relative w-full h-full pointer-events-none">
      {/* Top-Center Picked Augments Pill + Integrated Item Advice Strip */}
      {showTopContainer && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 max-w-[80vw]">
          {(state.pickedAugments.length > 0 || state.statusBanner) && (
            <div className="hx-top-pill inline-flex flex-wrap items-center gap-2 px-3 py-1 rounded-full text-xs text-slate-200">
              <span className="text-[11px] text-[#E5B85B]/85 tracking-wide">已选</span>
              {state.pickedAugments.length === 0 ? (
                <span className="text-slate-400 text-[11px]">暂无</span>
              ) : (
                state.pickedAugments.map((p, idx) => (
                  <React.Fragment key={p.augmentId}>
                    {idx > 0 && <span className="text-slate-600">·</span>}
                    <span className="inline-flex items-center gap-1.5 text-xs text-slate-100">
                      <span
                        className="inline-block w-1.5 h-1.5 rounded-full"
                        style={{
                          background: rarityDotColor(p.rarity),
                          boxShadow: `0 0 6px ${rarityDotColor(p.rarity)}80`
                        }}
                      />
                      <span>{p.name}</span>
                      {p.transmutedFromName && (
                        <span className="text-[10px] text-[#E5B85B]/85">质变</span>
                      )}
                    </span>
                  </React.Fragment>
                ))
              )}
              {state.statusBanner && (
                <span className="text-[#F5D27A] text-[11px] ml-1">{state.statusBanner}</span>
              )}
              {state.cards.length > 0 &&
                state.pickedAugments.length < expectedRoundsForLevel(state.level) - 1 && (
                  <span className="text-slate-400 text-[10px] ml-1">
                    (若有漏记可在助手补充)
                  </span>
                )}
            </div>
          )}
          {state.itemAdvice && <TopItemAdviceStrip advice={state.itemAdvice} />}
        </div>
      )}

      {/* Hextech Minimal Card Footer Overlays (below description text, zero occlusion) */}
      {state.cards.map((card) => {
        const basePct = Math.max(8, Math.min(82, Math.abs(card.baseYield) * 900 + 18));
        const synPct = Math.max(0, Math.min(60, Math.abs(card.synergyLift) * 900));
        const synColor = card.synergyLift >= 0 ? '#0AC8B9' : '#E85D75';
        const yieldColor = card.isBestPick
          ? 'text-[#F5D27A]'
          : card.totalYield >= 0
            ? 'text-slate-100'
            : 'text-[#E85D75]';
        const noteColor =
          card.synergyNotes.length > 0
            ? card.synergyNotes[0].delta >= 0
              ? 'text-[#7ce8de]'
              : 'text-[#f298a8]'
            : 'text-slate-400';

        const tip = card.itemTip;
        const tipTextColor =
          tip?.kind === 'good'
            ? 'text-[#7ce8de]'
            : tip?.kind === 'pivot'
              ? 'text-[#F5D27A]'
              : 'text-[#f7a1b0]';

        return (
          <div
            key={`aug-${card.slotIndex}-${card.augmentId}`}
            style={toCssRect(card.rect, origin)}
            className={`relative rounded-[10px] px-2.5 py-1.5 flex flex-col justify-center gap-1 ${
              card.isBestPick ? 'hx-card-best' : 'hx-card-dim'
            }`}
          >
            {card.isBestPick && (
              <span className="absolute -top-2.5 right-2 px-2 py-0.5 rounded-full bg-gradient-to-r from-[#f2cc70] to-[#d4a342] text-[#171207] text-[10px] font-extrabold leading-none tracking-wide shadow">
                首选
              </span>
            )}

            {/* Row 1: Tier + Hero Decision Number + WinRate */}
            <div className="flex items-baseline justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`px-1.5 py-0.5 rounded text-[11px] leading-none shrink-0 ${tierClass(card.tier)}`}
                >
                  {card.tier}
                </span>
                <span className={`text-[15px] font-bold tabular leading-none ${yieldColor}`}>
                  {fmtSignedPct(card.totalYield)}
                </span>
              </div>
              <span className="text-[11px] tabular text-slate-400 shrink-0">
                {(card.estimatedWinRate * 100).toFixed(1)}%
              </span>
            </div>

            {/* Row 2: 2-tone Base vs Synergy contribution bar */}
            <div className="flex items-center gap-1.5">
              <div className="flex-1 h-1 rounded-full bg-slate-800/90 overflow-hidden flex items-center">
                <div className="h-full bg-slate-300/65" style={{ width: `${basePct}%` }} />
                {synPct > 0 && (
                  <div className="h-full" style={{ width: `${synPct}%`, background: synColor }} />
                )}
              </div>
              <span className="text-[10px] tabular text-slate-400 shrink-0 leading-none">
                {fmtSignedPct(card.baseYield)} /{' '}
                <span style={{ color: card.synergyLift === 0 ? '#94a3b8' : synColor }}>
                  {fmtSignedPct(card.synergyLift)}
                </span>
              </span>
            </div>

            {/* Row 3: Key synergy reason */}
            <div className={`text-[10px] leading-tight truncate ${noteColor}`}>
              {card.synergyNotes.length > 0
                ? card.synergyNotes[0].reason
                : card.lowSample
                  ? '样本较少（已平滑）'
                  : '单卡胜率基准'}
            </div>

            {/* Row 4: Data-verified Item Pairing / Stop-Loss / Warning (only when meaningful) */}
            {tip && (
              <div
                className={`text-[10px] leading-tight truncate flex items-center gap-1 border-t border-white/[0.06] pt-0.5 ${tipTextColor}`}
              >
                <span
                  className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                  style={{
                    background:
                      tip.kind === 'good'
                        ? '#0AC8B9'
                        : tip.kind === 'pivot'
                          ? '#E5B85B'
                          : '#E85D75'
                  }}
                />
                <span className="truncate">{tip.compactText}</span>
              </div>
            )}
          </div>
        );
      })}

      {/* Smooth shimmer placeholders for slots currently mid-reroll animation */}
      {(state.pendingSlotRects ?? []).map((pending) => (
        <div
          key={`pending-${pending.slotIndex}`}
          style={toCssRect(pending.rect, origin)}
          className="rounded-[10px] hx-card-dim px-3 py-2 flex flex-col justify-center gap-2"
        >
          <div className="flex items-center justify-between text-xs text-[#7ce8de]">
            <span>刷新识别中…</span>
            <span className="text-[11px] text-slate-500">↻</span>
          </div>
          <div className="h-1 w-full rounded-full overflow-hidden bg-slate-800/80">
            <div className="h-full w-full hx-shimmer-bar" />
          </div>
        </div>
      ))}

      {/* Calibration Visualizer (Ctrl+Shift+F10) */}
      {state.calibrationMode && (
        <>
          {state.ocrRois.map((roi, idx) => (
            <div
              key={`cal-ocr-${idx}`}
              style={toCssRect(roi, origin)}
              className="border-2 border-dashed border-[#0AC8B9]/80 bg-[#0AC8B9]/10 flex items-end justify-center pb-1"
            >
              <span className="text-[10px] tabular text-[#7ce8de] bg-[#0b0f17]/85 px-1 rounded">
                OCR 标题框 #{idx + 1}
              </span>
            </div>
          ))}
          {state.chatRoi && (
            <div
              style={toCssRect(state.chatRoi, origin)}
              className="border-2 border-dashed border-[#E5B85B]/80 bg-[#E5B85B]/10 flex items-start justify-end p-1"
            >
              <span className="text-[10px] tabular text-[#F5D27A] bg-[#0b0f17]/85 px-1 rounded">
                聊天栏质变框
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <GameOverlayApp />
  </React.StrictMode>
);
