import React, { useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom/client';
import type { AppSettings, HealthStatus, MatchPhase, MmrBand, RawAugment } from '@shared/types';
import '../styles.css';

function formatPhaseBadge(phase?: MatchPhase): { text: string; cls: string } {
  switch (phase) {
    case 'CHAMP_SELECT':
      return {
        text: '选人中',
        cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40'
      };
    case 'LOADING':
      return {
        text: '加载中',
        cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40'
      };
    case 'IN_GAME_SLEEP':
    case 'IN_GAME_SCAN':
    case 'IN_GAME_OVERLAY':
    case 'CHAT_VERIFY':
      return {
        text: '对局中',
        cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
      };
    default:
      return {
        text: '待命中',
        cls: 'bg-slate-800 text-slate-300 border-slate-700'
      };
  }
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
    setSyncMsg(
      res.error
        ? `同步失败: ${res.error}`
        : `已更新 Patch ${res.patch}`
    );
  };

  const phaseBadge = formatPhaseBadge(health?.matchPhase);
  const inMatch =
    health?.matchPhase === 'IN_GAME_SLEEP' ||
    health?.matchPhase === 'IN_GAME_SCAN' ||
    health?.matchPhase === 'IN_GAME_OVERLAY' ||
    health?.matchPhase === 'CHAT_VERIFY';
  const showPickedSection = inMatch || (health?.pickedAugments.length ?? 0) > 0;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 px-4 py-4">
      <div className="max-w-md mx-auto space-y-3.5">
        {/* Clean Header */}
        <header className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-2 py-0.5 rounded bg-cyan-500 text-slate-950 text-[11px] font-bold tracking-wide shrink-0">
              HEX
            </span>
            <h1 className="text-sm font-semibold truncate">LOL 海克斯大乱斗助手</h1>
          </div>
          <span className={`px-2 py-0.5 rounded-full text-[11px] border shrink-0 ${phaseBadge.cls}`}>
            {phaseBadge.text}
          </span>
        </header>

        {/* Subtle status summary or actionable warning */}
        {health && !health.isAdmin && (
          <div className="px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/40 text-xs text-amber-200">
            当前非管理员权限，国服对局浮窗可能被游戏压在底层，请使用管理员快捷方式启动。
          </div>
        )}
        {health?.displayMode === 'exclusive_fullscreen' && (
          <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/40 text-xs text-rose-200">
            检测到游戏为独占全屏，请在游戏视频设置中切换为“无边框”。
          </div>
        )}

        <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5">
          <span>
            {health?.lcuConnected ? '● 客户端已连接' : '○ 等待游戏客户端'}
            {health?.ocrModelReady ? ' · 视觉识别就绪' : ' · 加载识别模型中'}
          </span>
          <span className="font-mono text-slate-500">Patch {health?.dataPatch ?? '-'}</span>
        </div>

        {/* Core In-Game Toggles */}
        <section className="bg-slate-900/75 border border-slate-800 rounded-xl p-3.5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="font-medium text-slate-100">自动导入召唤师技能</div>
              <div className="text-[11px] text-slate-400">进入选人自动配置闪现/雪球</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {settings && (
                <div className="inline-flex rounded bg-slate-950 border border-slate-800 p-0.5 text-[11px]">
                  {(['F', 'D'] as const).map((key) => (
                    <button
                      key={key}
                      onClick={() => void patchSettings({ flashKey: key })}
                      className={`px-2 py-0.5 rounded transition ${
                        settings.flashKey === key
                          ? 'bg-cyan-500 text-slate-950 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {key}闪
                    </button>
                  ))}
                </div>
              )}
              <input
                type="checkbox"
                checked={settings?.autoImportSpells ?? true}
                onChange={(e) => void patchSettings({ autoImportSpells: e.target.checked })}
                className="accent-cyan-400 h-4 w-4 cursor-pointer"
              />
            </div>
          </div>

          <div className="border-t border-slate-800/80 pt-3 flex items-center justify-between gap-2">
            <div>
              <div className="font-medium text-slate-100">自动导入主流配装</div>
              <div className="text-[11px] text-slate-400">含出门装、多流派核心与敌方针对装</div>
            </div>
            <input
              type="checkbox"
              checked={settings?.autoImportItemSets ?? true}
              onChange={(e) => void patchSettings({ autoImportItemSets: e.target.checked })}
              className="accent-cyan-400 h-4 w-4 cursor-pointer shrink-0"
            />
          </div>

          <div className="border-t border-slate-800/80 pt-3 flex items-center justify-between gap-2">
            <div>
              <div className="font-medium text-slate-100">海克斯推荐与质变追踪</div>
              <div className="text-[11px] text-slate-400">局内浮窗联动评分 + 聊天栏质变确认</div>
            </div>
            <input
              type="checkbox"
              checked={settings?.enableChatWatcher ?? true}
              onChange={(e) => void patchSettings({ enableChatWatcher: e.target.checked })}
              className="accent-cyan-400 h-4 w-4 cursor-pointer shrink-0"
            />
          </div>
        </section>

        {/* Picked Augments (only visible during/after an active match) */}
        {showPickedSection && (
          <section className="bg-slate-900/75 border border-slate-800 rounded-xl p-3.5 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-200">本局已选海克斯</span>
              <button
                onClick={() => setShowAddAug((v) => !v)}
                className="text-[11px] text-cyan-300 hover:text-cyan-200"
              >
                {showAddAug ? '收起' : '+ 补充'}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(health?.pickedAugments ?? []).map((p) => (
                <span
                  key={p.augmentId}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[11px]"
                >
                  <span>{p.name}</span>
                  <button
                    onClick={() => void window.helperApi?.removePickedAugment(p.augmentId)}
                    className="text-slate-400 hover:text-rose-400 leading-none"
                    title="移除"
                  >
                    ×
                  </button>
                </span>
              ))}
              {(health?.pickedAugments.length ?? 0) === 0 && (
                <span className="text-[11px] text-slate-500">选卡后自动记录，也可手动补充</span>
              )}
            </div>
            {showAddAug && (
              <div className="pt-1 space-y-1.5">
                <input
                  value={augSearch}
                  onChange={(e) => setAugSearch(e.target.value)}
                  placeholder="输入海克斯中文名搜索..."
                  className="w-full px-2.5 py-1.5 rounded bg-slate-950 border border-slate-700 text-xs focus:outline-none focus:border-cyan-400"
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
                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-cyan-900/50 border border-slate-700 text-[11px]"
                      >
                        + {a.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Quiet Footer + Collapsible Advanced Settings */}
        <footer className="space-y-2 pt-1">
          <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5">
            <span>F9 显隐浮窗 · F8 手动识别</span>
            <button
              onClick={() => setShowAdvanced((v) => !v)}
              className="text-slate-300 hover:text-white transition"
            >
              更多设置 {showAdvanced ? '▴' : '▾'}
            </button>
          </div>

          {showAdvanced && settings && (
            <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-300">推荐统计分段</span>
                <select
                  value={settings.mmrBand}
                  onChange={(e) => void patchSettings({ mmrBand: e.target.value as MmrBand })}
                  className="px-2 py-1 rounded bg-slate-950 border border-slate-700 text-xs"
                >
                  <option value="normal">全分段 (Normal)</option>
                  <option value="high">高分段 (High)</option>
                  <option value="top">顶尖 5% (Top)</option>
                  <option value="mid">中分段 (Mid)</option>
                  <option value="casual">休闲分段 (Casual)</option>
                </select>
              </div>

              <label className="flex items-center justify-between">
                <span className="text-slate-300">防截屏隐身 (OBS 不可见)</span>
                <input
                  type="checkbox"
                  checked={settings.excludeFromCapture}
                  onChange={(e) => void patchSettings({ excludeFromCapture: e.target.checked })}
                  className="accent-cyan-400 h-4 w-4 cursor-pointer"
                />
              </label>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                <button
                  onClick={() => void window.helperApi?.toggleCalibration()}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px]"
                >
                  ROI 校准框
                </button>
                <div className="flex items-center gap-2">
                  {syncMsg && <span className="text-[11px] text-cyan-300">{syncMsg}</span>}
                  <button
                    onClick={() => void handleSync()}
                    className="px-2.5 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-200 text-[11px]"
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
