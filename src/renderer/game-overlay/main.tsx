import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import type { GameOverlayState, Rect, TierGrade } from '@shared/types';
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

function expectedRoundsForLevel(level: number): number {
  if (level >= 15) return 4;
  if (level >= 11) return 3;
  if (level >= 7) return 2;
  if (level >= 1) return 1;
  return 0;
}

function GameOverlayApp(): React.ReactElement | null {
  const [state, setState] = useState<GameOverlayState | null>(null);

  useEffect(() => {
    if (!window.helperApi) return;
    return window.helperApi.onGameOverlayState((next) => setState(next));
  }, []);

  if (!state || !state.visible) return null;
  const origin = state.viewportOrigin ?? { x: 0, y: 0 };

  return (
    <div className="relative w-full h-full pointer-events-none">
      {/* Picked Augments Pill (Top-Center) */}
      {(state.pickedAugments.length > 0 || state.statusBanner) && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 flex flex-wrap items-center gap-2 px-3 py-1 rounded-full bg-slate-950/88 border border-cyan-500/40 text-xs text-slate-100 shadow-lg">
          <span className="text-slate-400">已选海克斯:</span>
          {state.pickedAugments.length === 0 ? (
            <span className="text-slate-300">暂无</span>
          ) : (
            state.pickedAugments.map((p) => (
              <span
                key={p.augmentId}
                className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                  p.source === 'transmute'
                    ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                    : 'bg-cyan-500/15 text-cyan-200 border-cyan-500/35'
                }`}
              >
                {p.name}
                {p.transmutedFromName ? ` (质变)` : ''}
              </span>
            ))
          )}
          {state.statusBanner && (
            <span className="text-amber-300 text-[11px] ml-1">{state.statusBanner}</span>
          )}
          {state.cards.length > 0 &&
            state.pickedAugments.length < expectedRoundsForLevel(state.level) - 1 && (
              <span className="text-slate-400 text-[10px] ml-1">
                (若有漏记可在助手补充)
              </span>
            )}
        </div>
      )}

      {/* Compact Footer Overlays on 3 Augment Cards (below description text, zero occlusion) */}
      {state.cards.map((card) => (
        <div
          key={`aug-${card.slotIndex}-${card.augmentId}`}
          style={toCssRect(card.rect, origin)}
          className={`rounded-lg bg-slate-950/92 border px-2.5 py-1.5 flex flex-col justify-center gap-1 shadow-xl ${
            card.isBestPick
              ? 'border-amber-400 ring-1 ring-amber-400/50'
              : 'border-slate-600/80'
          }`}
        >
          <div className="flex items-center justify-between gap-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className={`px-1.5 py-0.5 rounded text-[11px] font-bold leading-none ${tierClass(card.tier)}`}>
                {card.tier}
              </span>
              <span
                className={`text-xs font-mono font-bold whitespace-nowrap ${
                  card.totalYield >= 0 ? 'text-emerald-300' : 'text-rose-400'
                }`}
              >
                {fmtSignedPct(card.totalYield)}
              </span>
              <span className="text-[11px] font-mono text-slate-300 whitespace-nowrap">
                胜{(card.estimatedWinRate * 100).toFixed(1)}%
              </span>
            </div>
            {card.isBestPick && (
              <span className="shrink-0 px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-bold leading-none">
                👑 推荐
              </span>
            )}
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono bg-slate-900/90 rounded px-2 py-0.5 border border-slate-800">
            <span className="text-slate-300">单卡 {fmtSignedPct(card.baseYield)}</span>
            <span
              className={
                card.synergyLift > 0
                  ? 'text-cyan-300'
                  : card.synergyLift < 0
                    ? 'text-rose-400'
                    : 'text-slate-400'
              }
            >
              联动 {fmtSignedPct(card.synergyLift)}
            </span>
          </div>

          <div className="text-[11px] leading-tight truncate">
            {card.synergyNotes.length > 0 ? (
              <span className={card.synergyNotes[0].delta >= 0 ? 'text-cyan-200' : 'text-rose-300'}>
                {card.synergyNotes[0].reason}
              </span>
            ) : (
              <span className="text-slate-400">
                {card.lowSample ? '样本较少（已贝叶斯平滑）' : '按单卡胜率基准推荐'}
              </span>
            )}
          </div>
        </div>
      ))}

      {/* Compact Refreshing Placeholders for Slots Currently Mid-Reroll Animation */}
      {(state.pendingSlotRects ?? []).map((pending) => (
        <div
          key={`pending-${pending.slotIndex}`}
          style={toCssRect(pending.rect, origin)}
          className="rounded-lg bg-slate-950/92 border border-cyan-400/70 px-2.5 py-1.5 flex items-center justify-center shadow-xl animate-pulse"
        >
          <span className="text-xs font-medium text-cyan-200 tracking-wide">
            ↻ 正在识别刷新后的海克斯...
          </span>
        </div>
      ))}

      {/* Calibration Visualizer (Only shown when Ctrl+Shift+F10 calibration mode is toggled) */}
      {state.calibrationMode && (
        <>
          {state.ocrRois.map((roi, idx) => (
            <div
              key={`cal-ocr-${idx}`}
              style={toCssRect(roi, origin)}
              className="border-2 border-dashed border-sky-400 bg-sky-500/10 flex items-end justify-center pb-1"
            >
              <span className="text-[10px] font-mono text-sky-200 bg-slate-950/80 px-1 rounded">
                OCR 标题框 #{idx + 1}
              </span>
            </div>
          ))}
          {state.chatRoi && (
            <div
              style={toCssRect(state.chatRoi, origin)}
              className="border-2 border-dashed border-emerald-400 bg-emerald-500/10 flex items-start justify-end p-1"
            >
              <span className="text-[10px] font-mono text-emerald-200 bg-slate-950/80 px-1 rounded">
                左下角聊天栏质变识别框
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
