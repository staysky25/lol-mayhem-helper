import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import type { ChampSelectOverlayState, Rect, TierGrade } from '@shared/types';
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

function ChampOverlayApp(): React.ReactElement | null {
  const [state, setState] = useState<ChampSelectOverlayState | null>(null);

  useEffect(() => {
    if (!window.helperApi) return;
    return window.helperApi.onChampOverlayState((next) => setState(next));
  }, []);

  if (!state || !state.visible) return null;
  const origin = state.viewportOrigin ?? { x: 0, y: 0 };

  return (
    <div className="relative w-full h-full pointer-events-none">
      {/* Bench bottom-left compact badges */}
      {state.benchBadges.map((b) => (
        <div
          key={`bench-${b.slotIndex}-${b.championId}`}
          style={toCssRect(b.rect, origin)}
          className="flex items-center gap-1 px-1 py-0.5 rounded-tr bg-slate-950/90 border-t border-r border-amber-500/40 leading-none shadow"
        >
          <span className={`px-1 py-0.5 rounded text-[10px] font-bold ${tierClass(b.tier)}`}>
            {b.tier}
          </span>
          <span className="text-[10px] font-mono font-semibold text-amber-200">
            {(b.winRate * 100).toFixed(1)}%
          </span>
        </div>
      ))}

      {/* Left-team bottom-right teammate champion badges */}
      {(state.teammateBadges ?? []).map((t) => (
        <div
          key={`mate-${t.cellId}-${t.championId}`}
          style={toCssRect(t.rect, origin)}
          className={`flex items-center justify-center gap-1 px-1.5 py-0.5 rounded-tl-md rounded-br-sm bg-slate-950/90 border leading-none shadow-md ${
            t.isLocalPlayer ? 'border-cyan-400/70' : 'border-amber-500/45'
          }`}
        >
          <span className={`px-1 py-0.5 rounded text-[10px] font-bold ${tierClass(t.tier)}`}>
            {t.tier}
          </span>
          <span className="text-[10px] font-mono font-semibold text-emerald-300">
            {(t.winRate * 100).toFixed(1)}%
          </span>
        </div>
      ))}

      {/* Lower-half card overlays */}
      {state.cards.map((card) => (
        <div
          key={`card-${card.slotIndex}-${card.championId}`}
          style={toCssRect(card.rect, origin)}
          className="rounded-b-xl bg-slate-950/88 border border-amber-500/45 p-2.5 flex flex-col justify-between shadow-xl"
        >
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className={`px-1.5 py-0.5 rounded text-xs font-bold shrink-0 ${tierClass(card.tier)}`}>
                {card.tier}
              </span>
              <span className="text-xs font-semibold text-amber-100 truncate">
                {card.name}
              </span>
              <span className="text-xs font-mono font-semibold text-emerald-300 shrink-0">
                {(card.winRate * 100).toFixed(1)}%
              </span>
            </div>
            {card.rank > 0 && (
              <span className="text-[11px] font-mono text-amber-200/80 shrink-0">#{card.rank}</span>
            )}
          </div>
          <p className="text-[11px] text-slate-100/95 leading-snug line-clamp-3">
            {card.playstyle}
          </p>
        </div>
      ))}

      {/* Auto-imported spell confirmation pill */}
      {state.spellToast && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-emerald-950/90 border border-emerald-400/50 text-emerald-200 text-xs shadow-lg">
          {state.spellToast}
        </div>
      )}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ChampOverlayApp />
  </React.StrictMode>
);
