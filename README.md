# LOL 海克斯大乱斗助手 (TypeScript)

纯外部只读架构的《英雄联盟：海克斯大乱斗（ARAM: Mayhem / Queue `2400`）》Windows 桌面助手，基于 **Electron + TypeScript + React + Koffi (Win32) + ONNX Runtime (PP-OCRv4)**。

> **合规声明**：严格保持纯外部只读（官方本地 LCU + `127.0.0.1:2999` 接口 + 局部截屏 OCR + 外部点击穿透透明悬浮窗），**不读取游戏内存、不注入 DLL、不向游戏发送模拟键鼠操作**。

## 核心功能

### 1. 选人阶段（Champ Select）
- **随机卡片推荐**：本地 PP-OCRv4 自动识别 `选择你的英雄` 随机卡片（2 卡 / 3 卡），在卡片下方悬浮显示评级、胜率、排名与主流玩法简述。
- **备选席 & 队友角标**：顶部「可用」备选席英雄图标左下角、左侧队友已选英雄右下角同步显示紧凑的 `评级 / 胜率` 角标。
- **召唤师技能自动导入**：进入选人后自动导入主流召唤师技能组合（支持 `F闪 / D闪` 偏好切换）。

### 2. 对局内（In-Game）
- **自动整合配装方案**：包含分职业 **出门装**、最多 3 套带胜率/登场率的主流核心流派，以及结合 LCU 敌方 5 人阵容动态生成的 **【针对对面阵容】** 装备栏（自动过滤大乱斗禁用装备）。
- **海克斯选卡推荐与联动计算**：
  - 自动兼容 **3 卡** 与 **4 卡** 回合，浮窗精准对齐卡片底部留白区，不遮挡标题和效果说明文字。
  - 支持单卡 / 多卡 **`↻` 刷新** 增量识别，未变化槽位缓存零重复推理。
  - 多维联动评分（精选配对规则、标签矩阵、吸血/屹立不倒联动、英雄契合度、急速收益递减与套装共鸣）。
- **双源防漏记与「质变」追踪**：
  - **10ms 点击锁**（边沿检测 + 选卡后 1s 防商店误点保护 + 刷新按钮即时清锁 + 折叠 0 误判）。
  - **DBNet + PP-OCRv4 左下角聊天栏监听**：分级校验普通选择与 **质变（`1237` / `1238` / `1243`）** 60s 长窗口，支持全半角标点去重与噪声过滤。
  - **`ambient_watch` 低开销心跳**：对局前台即使处于存活或已选满常规回合，仍以 1.1s 极小区域采样捕捉 **K/DA 集卡奖励** 等额外弹窗。
- **极简主控台**：默认 `420×540` 紧凑小窗，仅保留 3 个核心开关与 `F/D闪` 切换；低频设置（分段、数据更新、ROI 校准、防截屏隐身）收纳于「更多设置」。

## Windows 兼容细节

- 启动首行开启 `PER_MONITOR_AWARE_V2` 高 DPI 感知，统一使用客户区坐标，兼容 125%/150% 缩放、窗口化、带鱼屏与竖屏。
- 浮窗配置 `WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TRANSPARENT`，严格点穿不抢焦点。
- 所有本地回环请求（LCU / 2999）强制绕过系统代理，自动区分加载期 `404` 与退局断连。
- 默认关闭 `WDA_EXCLUDEFROMCAPTURE` 以兼容 OBS / 录屏 / 远程桌面；建议以管理员权限运行以匹配国服 WeGame 游戏进程权限。

## 快捷键

- `F8`：手动触发识别
- `F9`：显示 / 隐藏悬浮窗
- `Ctrl+Shift+F10`：开关 ROI 校准框

## 开发与验证

```powershell
# 安装依赖
npm install

# 1. 类型检查
npm run typecheck

# 2. 单元测试（Vitest）
npm run test

# 3. 构建主进程 / Vision Worker / 3套渲染层
npm run build

# 4. 本地开发运行（建议管理员权限终端）
npm run dev

# 5. 打包 Windows 管理员安装包（requireAdministrator + PerMonitorV2）
npm run dist:win
```

## 内置模型与数据来源

- **PP-OCRv4 ONNX 模型**：已内置于 `resources/models/`（`ch_ppocr_det.onnx`、`ch_ppocr_rec.onnx`、`ppocr_keys_v1.txt`），开箱即用；识别线程数限制为 1–2，避免抢占游戏渲染核。
- **基线数据快照**：`resources/data/snapshot/`（源自 [`czgreat/aramhex-data`](https://github.com/czgreat/aramhex-data)，遵循 CC BY-NC 4.0，并补齐 `1337: 尊我为王`）。
- **联动规则图谱**：`resources/data/synergy_rules.json`（含正联动加成、负向机制冲突预警及 `1237` / `1238` / `1243` 质变替换表）。

## License

Code is licensed under the [MIT License](./LICENSE).
