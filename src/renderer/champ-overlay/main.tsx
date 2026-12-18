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

function tierTextColor(tier: TierGrade): string {
  switch (tier) {
    case 'S+':
      return 'text-[#F5D27A]';
    case 'S':
      return 'text-[#E5B85B]';
    case 'A':
      return 'text-slate-200';
    case 'B':
      return 'text-[#7ce8de]';
    default:
      return 'text-slate-400';
  }
}

function winRateColor(wr: number): string {
  if (wr >= 0.53) return 'text-[#0AC8B9]';
  if (wr >= 0.5) return 'text-slate-100';
  return 'text-slate-400';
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
      {/* Bench bottom-left ultra-compact badges (unified winrate palette) */}
      {state.benchBadges.map((b) => (
        <div
          key={`bench-${b.slotIndex}-${b.championId}`}
          style={toCssRect(b.rect, origin)}
          className="flex items-center justify-center gap-1 px-1 py-0.5 rounded bg-[#090d14]/92 leading-none shadow"
        >
          <span className={`text-[10px] font-bold ${tierTextColor(b.tier)}`}>{b.tier}</span>
          <span className={`text-[10px] tabular font-semibold ${winRateColor(b.winRate)}`}>
            {(b.winRate * 100).toFixed(0)}%
          </span>
        </div>
      ))}

      {/* Left-team bottom-right teammate champion badges (unified winrate palette) */}
      {(state.teammateBadges ?? []).map((t) => (
        <div
          key={`mate-${t.cellId}-${t.championId}`}
          style={toCssRect(t.rect, origin)}
          className={`flex items-center justify-center gap-1 px-1.5 py-0.5 rounded bg-[#090d14]/92 leading-none shadow-md ${
            t.isLocalPlayer ? 'border border-[#0AC8B9]/60' : 'border border-[#C8AA6E]/35'
          }`}
        >
          <span className={`text-[10px] font-bold ${tierTextColor(t.tier)}`}>{t.tier}</span>
          <span className={`text-[10px] tabular font-semibold ${winRateColor(t.winRate)}`}>
            {(t.winRate * 100).toFixed(1)}%
          </span>
        </div>
      ))}

      {/* Lower-half card overlays with feathered top gradient */}
      {state.cards.map((card) => (
        <div
          key={`card-${card.slotIndex}-${card.championId}`}
          style={{
            ...toCssRect(card.rect, origin),
            background:
              'linear-gradient(to top, rgba(8,11,18,0.96) 62%, rgba(8,11,18,0.78) 84%, rgba(8,11,18,0) 100%)'
          }}
          className="rounded-b-xl px-2.5 pt-5 pb-2 flex flex-col justify-end gap-1"
        >
          <div className="flex items-baseline justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`px-1.5 py-0.5 rounded text-[11px] leading-none shrink-0 ${tierClass(card.tier)}`}
              >
                {card.tier}
              </span>
              <span className={`text-sm font-bold tabular shrink-0 ${winRateColor(card.winRate)}`}>
                {(card.winRate * 100).toFixed(1)}%
              </span>
              <span className="text-[11px] font-medium text-amber-100/85 truncate">
                {card.name}
              </span>
            </div>
            {card.rank > 0 && (
              <span className="text-[11px] tabular text-[#E5B85B]/80 shrink-0">#{card.rank}</span>
            )}
          </div>
          <p className="text-[11px] text-slate-200/90 leading-snug line-clamp-2">
            {card.playstyle}
          </p>
        </div>
      ))}

      {/* Auto-imported spell confirmation pill */}
      {state.spellToast && (
        <div className="hx-top-pill absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full text-[#7ce8de] text-xs">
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
