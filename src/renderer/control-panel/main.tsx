import React, { useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom/client';
import type {
  AppSettings,
  AugmentRarity,
  HealthStatus,
  ItemAdviceKind,
  MatchPhase,
  MmrBand,
  RawAugment
} from '@shared/types';
import '../styles.css';

function formatPhaseBadge(phase?: MatchPhase): { text: string; live: boolean; cls: string } {
  switch (phase) {
    case 'CHAMP_SELECT':
      return {
        text: '选人中',
        live: true,
        cls: 'bg-[#0AC8B9]/12 text-[#7ce8de] border-[#0AC8B9]/35'
      };
    case 'LOADING':
      return {
        text: '加载中',
        live: true,
        cls: 'bg-[#E5B85B]/12 text-[#F5D27A] border-[#E5B85B]/40'
      };
    case 'IN_GAME_SLEEP':
    case 'IN_GAME_SCAN':
    case 'IN_GAME_OVERLAY':
    case 'CHAT_VERIFY':
      return {
        text: '对局中',
        live: true,
        cls: 'bg-[#0AC8B9]/12 text-[#7ce8de] border-[#0AC8B9]/35'
      };
    default:
      return {
        text: '待命中',
        live: false,
        cls: 'bg-white/[0.04] text-slate-300 border-white/10'
      };
  }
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

function HexLogo(): React.ReactElement {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" className="shrink-0">
      <path
        d="M12 2L20.5 7V17L12 22L3.5 17V7L12 2Z"
        stroke="#E5B85B"
        strokeWidth="1.6"
        fill="rgba(229,184,91,0.1)"
      />
      <path
        d="M12 6.2L16.8 9V15L12 17.8L7.2 15V9L12 6.2Z"
        stroke="#0AC8B9"
        strokeWidth="1.4"
        fill="rgba(10,200,185,0.18)"
      />
      <circle cx="12" cy="12" r="1.8" fill="#F5D27A" />
    </svg>
  );
}

function ToggleSwitch({
  checked,
  onChange
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-on={checked ? 'true' : 'false'}
      onClick={() => onChange(!checked)}
      className="hx-switch"
    />
  );
}

function ControlPanelApp(): React.ReactElement {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [augments, setAugments] = useState<Record<string, RawAugment>>({});
  const [syncMsg, setSyncMsg] = useState<string>('');
  const [augSearch, setAugSearch] = useState<string>('');
  const [showAddAug, setShowAddAug] = useState<boolean>(false);
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);

  useEffect(() => {
    if (!window.helperApi) return;
    void window.helperApi.getInitialState().then((res) => {
      setSettings(res.settings);
      setHealth(res.health);
      setAugments(res.augments);
    });
    return window.helperApi.onHealthUpdate((next) => setHealth(next));
  }, []);

  const filteredAugments = useMemo(() => {
    const q = augSearch.trim();
    if (!q) return [];
    return Object.entries(augments)
      .filter(([, a]) => a.name.includes(q))
      .slice(0, 6);
  }, [augments, augSearch]);

  const patchSettings = async (patch: Partial<AppSettings>) => {
    if (!window.helperApi) return;
    const next = await window.helperApi.updateSettings(patch);
    setSettings(next);
  };

  const handleSync = async () => {
    if (!window.helperApi) return;
    setSyncMsg('同步中...');
    const res = await window.helperApi.syncDataNow();
    setSyncMsg(res.error ? `失败: ${res.error}` : `Patch ${res.patch}`);
  };

  const phaseBadge = formatPhaseBadge(health?.matchPhase);
  const inMatch =
    health?.matchPhase === 'IN_GAME_SLEEP' ||
    health?.matchPhase === 'IN_GAME_SCAN' ||
    health?.matchPhase === 'IN_GAME_OVERLAY' ||
    health?.matchPhase === 'CHAT_VERIFY';
  const showPickedSection = inMatch || (health?.pickedAugments.length ?? 0) > 0;
  const advice = health?.itemAdvice ?? null;

  return (
    <div className="min-h-screen hx-panel-bg text-slate-100 px-4 py-4">
      <div className="max-w-[396px] mx-auto space-y-3.5">
        {/* Header */}
        <header className="flex items-center justify-between gap-2 pb-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <HexLogo />
            <div className="min-w-0">
              <h1 className="text-sm font-semibold tracking-tight leading-tight truncate">
                海克斯大乱斗助手
              </h1>
              <div className="text-[11px] text-slate-400 tabular mt-0.5 truncate">
                Patch {health?.dataPatch ?? '-'} ·{' '}
                {health?.lcuConnected ? '客户端已连接' : '等待客户端'}
                {health?.ocrModelReady ? ' · 识别就绪' : ''}
              </div>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] border shrink-0 ${phaseBadge.cls}`}
          >
            {phaseBadge.live && (
              <span className="w-1.5 h-1.5 rounded-full bg-current hx-live-dot" />
            )}
            {phaseBadge.text}
          </span>
        </header>

        {/* Conditional actionable warnings */}
        {health && !health.isAdmin && (
          <div className="px-3 py-2 rounded-xl bg-[#E5B85B]/10 border border-[#E5B85B]/35 text-[11px] text-[#F5D27A]">
            当前非管理员权限，请使用管理员快捷方式启动以覆盖游戏窗口。
          </div>
        )}
        {health?.displayMode === 'exclusive_fullscreen' && (
          <div className="px-3 py-2 rounded-xl bg-[#E85D75]/10 border border-[#E85D75]/35 text-[11px] text-[#f7a1b0]">
            若浮窗被遮挡，请在游戏视频设置中切换“无边框”。
          </div>
        )}

        {/* Active champion pill */}
        {health?.championName && (
          <div className="px-3.5 py-2 rounded-xl bg-white/[0.03] border border-[#C8AA6E]/20 flex items-center justify-between text-xs">
            <span className="text-slate-400">当前英雄</span>
            <span className="font-medium text-[#F5D27A] truncate ml-2">{health.championName}</span>
          </div>
        )}

        {/* Merged Picked Augments + Live Item Advice Card */}
        {showPickedSection && (
          <section className="rounded-xl bg-white/[0.02] border border-[#C8AA6E]/22 overflow-hidden text-xs">
            <div className="px-3.5 py-2.5 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#E5B85B]/90">
                  已选海克斯 ({health?.pickedAugments.length ?? 0})
                </span>
                <button
                  onClick={() => setShowAddAug((v) => !v)}
                  className="text-slate-400 hover:text-[#7ce8de] transition"
                >
                  {showAddAug ? '收起' : '+ 补充'}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(health?.pickedAugments ?? []).map((p) => (
                  <span
                    key={p.augmentId}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/10 text-[11px] text-slate-100"
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ background: rarityDotColor(p.rarity) }}
                    />
                    <span>{p.name}</span>
                    <button
                      onClick={() => void window.helperApi?.removePickedAugment(p.augmentId)}
                      className="text-slate-500 hover:text-[#E85D75] leading-none"
                      title="移除"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {(health?.pickedAugments.length ?? 0) === 0 && (
                  <span className="text-[11px] text-slate-500">选卡后自动同步</span>
                )}
              </div>
              {showAddAug && (
                <div className="pt-1 space-y-1.5">
                  <input
                    value={augSearch}
                    onChange={(e) => setAugSearch(e.target.value)}
                    placeholder="输入海克斯中文名搜索..."
                    className="w-full px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/10 text-xs focus:outline-none focus:border-[#0AC8B9]/60"
                  />
                  {filteredAugments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {filteredAugments.map(([id, a]) => (
                        <button
                          key={id}
                          onClick={() => {
                            void window.helperApi?.addManualAugment(id);
                            setAugSearch('');
                            setShowAddAug(false);
                          }}
                          className="px-2 py-0.5 rounded-md bg-white/[0.05] hover:bg-[#0AC8B9]/15 border border-white/10 text-[11px]"
                        >
                          + {a.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {advice && (
              <div className="px-3.5 py-2.5 border-t border-white/[0.06] bg-black/25 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold border leading-none ${itemBadgeCls(advice.kind)}`}
                    >
                      {advice.badge}
                    </span>
                    <span className="text-slate-300">出装修正</span>
                  </div>
                  <span className="text-[10px] text-slate-500">{advice.sourceTag}</span>
                </div>
                {advice.items.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {advice.items.map((it, i) => (
                      <span
                        key={`${it.name}-${i}`}
                        className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.08] text-slate-100"
                      >
                        {it.name}{' '}
                        <span className={`tabular text-[10px] ${itemDeltaColor(advice.kind)}`}>
                          {it.label}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
                {advice.avoid && (
                  <div className="text-[11px] text-[#f7a1b0] flex items-center gap-1.5 pt-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#E85D75]" />
                    {advice.avoid}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Core toggles (clean, zero fluff) */}
        <section className="rounded-xl bg-white/[0.025] border border-white/[0.07] divide-y divide-white/[0.06] text-xs">
          <div className="flex items-center justify-between px-3.5 py-3 gap-2">
            <span className="text-slate-100">召唤师技能</span>
            <div className="flex items-center gap-2.5">
              {settings && (
                <div className="inline-flex rounded-md bg-black/40 border border-white/10 p-0.5 text-[11px]">
                  {(['F', 'D'] as const).map((key) => (
                    <button
                      key={key}
                      onClick={() => void patchSettings({ flashKey: key })}
                      className={`px-2 py-0.5 rounded transition ${
                        settings.flashKey === key
                          ? 'bg-[#E5B85B] text-[#171207] font-bold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {key}闪
                    </button>
                  ))}
                </div>
              )}
              <ToggleSwitch
                checked={settings?.autoImportSpells ?? true}
                onChange={(v) => void patchSettings({ autoImportSpells: v })}
              />
            </div>
          </div>

          <div className="flex items-center justify-between px-3.5 py-3 gap-2">
            <span className="text-slate-100">主流与针对配装</span>
            <ToggleSwitch
              checked={settings?.autoImportItemSets ?? true}
              onChange={(v) => void patchSettings({ autoImportItemSets: v })}
            />
          </div>

          <div className="flex items-center justify-between px-3.5 py-3 gap-2">
            <span className="text-slate-100">海克斯推荐与质变</span>
            <ToggleSwitch
              checked={settings?.enableChatWatcher ?? true}
              onChange={(v) => void patchSettings({ enableChatWatcher: v })}
            />
          </div>
        </section>

        {/* Footer & collapsible advanced settings */}
        <footer className="space-y-2 pt-0.5">
          <div className="flex items-center justify-between text-[11px] text-slate-500 px-0.5">
            <span>F9 显隐 · F8 识别</span>
            <button
              onClick={() => setShowAdvanced((v) => !v)}
              className="text-slate-300 hover:text-[#F5D27A] transition"
            >
              更多设置 {showAdvanced ? '▴' : '▾'}
            </button>
          </div>

          {showAdvanced && settings && (
            <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-300">统计分段</span>
                <select
                  value={settings.mmrBand}
                  onChange={(e) => void patchSettings({ mmrBand: e.target.value as MmrBand })}
                  className="bg-black/40 border border-white/10 rounded-md px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-[#E5B85B]/50"
                >
                  <option value="normal">全分段</option>
                  <option value="high">高分段</option>
                  <option value="top">顶尖 5%</option>
                  <option value="mid">中分段</option>
                  <option value="casual">休闲分段</option>
                </select>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-slate-300">防截屏隐身</span>
                <ToggleSwitch
                  checked={settings.excludeFromCapture}
                  onChange={(v) => void patchSettings({ excludeFromCapture: v })}
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                <button
                  onClick={() => void window.helperApi?.toggleCalibration()}
                  className="px-2.5 py-1 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-[11px] text-slate-300 transition"
                >
                  ROI 校准框
                </button>
                <div className="flex items-center gap-2">
                  {syncMsg && <span className="text-[11px] text-[#7ce8de]">{syncMsg}</span>}
                  <button
                    onClick={() => void handleSync()}
                    className="px-2.5 py-1 rounded-md bg-[#E5B85B]/15 hover:bg-[#E5B85B]/25 border border-[#E5B85B]/40 text-[11px] text-[#F5D27A] transition"
                  >
                    更新数据
                  </button>
                </div>
              </div>
            </div>
          )}
        </footer>
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ControlPanelApp />
  </React.StrictMode>
);
