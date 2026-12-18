import * as path from 'path';
import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron';
import type { HealthStatus } from '@shared/types';
import { applyWin11PanelDwm } from '../win32/overlayStyle';

function buildFallbackTrayIcon() {
  // 16x16 RGBA hextech cyan/gold badge encoded cleanly without external file dependency
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const border = x <= 1 || x >= size - 2 || y <= 1 || y >= size - 2;
      if (border) {
        buf[idx] = 200; // R
        buf[idx + 1] = 155; // G
        buf[idx + 2] = 60; // B
        buf[idx + 3] = 255;
      } else {
        buf[idx] = 10;
        buf[idx + 1] = 200;
        buf[idx + 2] = 185;
        buf[idx + 3] = 255;
      }
    }
  }
  return nativeImage.createFromBuffer(buf, { width: size, height: size });
}

export class PanelAndTrayManager {
  private panelWin: BrowserWindow | null = null;
  private tray: Tray | null = null;
  private quitting = false;
  private lastExclusiveAlertMs = 0;

  public createPanel(): BrowserWindow {
    const win = new BrowserWindow({
      width: 416,
      height: 560,
      minWidth: 360,
      minHeight: 440,
      show: true,
      title: 'LOL 海克斯大乱斗助手',
      backgroundColor: '#0b0f17',
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    if (process.env.ELECTRON_RENDERER_URL) {
      void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/control-panel.html`);
    } else {
      void win.loadFile(path.join(__dirname, '../renderer/control-panel.html'));
    }

    win.once('ready-to-show', () => {
      applyWin11PanelDwm(win);
    });

    win.on('close', (e) => {
      if (!this.quitting) {
        e.preventDefault();
        win.hide();
      }
    });

    this.panelWin = win;
    return win;
  }

  public createTray(callbacks: {
    onToggleOverlays: () => void;
    onManualScan: () => void;
    onQuit: () => void;
  }): void {
    const icon = buildFallbackTrayIcon();
    this.tray = new Tray(icon);
    this.tray.setToolTip('LOL 海克斯大乱斗助手');

    const menu = Menu.buildFromTemplate([
      {
        label: '打开主控台',
        click: () => this.showPanel()
      },
      {
        label: '显示/隐藏悬浮窗 (F9)',
        click: callbacks.onToggleOverlays
      },
      {
        label: '手动触发识别 (F8)',
        click: callbacks.onManualScan
      },
      { type: 'separator' },
      {
        label: '退出助手',
        click: callbacks.onQuit
      }
    ]);

    this.tray.setContextMenu(menu);
    this.tray.on('double-click', () => this.showPanel());
  }

  public showPanel(): void {
    if (!this.panelWin || this.panelWin.isDestroyed()) return;
    if (this.panelWin.isMinimized()) this.panelWin.restore();
    this.panelWin.show();
    this.panelWin.focus();
  }

  public sendHealth(status: HealthStatus): void {
    if (this.panelWin && !this.panelWin.isDestroyed()) {
      this.panelWin.webContents.send('panel:health', status);
    }
  }

  public notifyExclusiveFullscreen(): void {
    const now = Date.now();
    if (now - this.lastExclusiveAlertMs < 30000) return;
    this.lastExclusiveAlertMs = now;
    try {
      this.tray?.displayBalloon({
        title: '检测到游戏处于独占全屏',
        content: 'Windows 桌面悬浮窗无法覆盖独占全屏游戏，请在视频设置中切换为「无边框」模式。'
      });
    } catch {
      // ignore on unsupported OS
    }
  }

  public markQuitting(): void {
    this.quitting = true;
  }

  public cleanup(): void {
    this.quitting = true;
    try {
      this.tray?.destroy();
    } catch {
      // ignore
    }
    this.tray = null;
    if (this.panelWin && !this.panelWin.isDestroyed()) {
      this.panelWin.destroy();
    }
    this.panelWin = null;
  }
}

export function registerProcessTeardownCleanup(cleanupFn: () => void): void {
  let cleaned = false;
  const once = () => {
    if (cleaned) return;
    cleaned = true;
    cleanupFn();
  };

  app.on('before-quit', once);
  process.on('exit', once);
  process.on('SIGINT', () => {
    once();
    app.quit();
  });
  process.on('SIGTERM', () => {
    once();
    app.quit();
  });
  process.on('uncaughtException', (err) => {
    console.error('Uncaught exception:', err);
    once();
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled rejection:', reason);
  });
}
