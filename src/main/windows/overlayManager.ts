import * as path from 'path';
import { BrowserWindow } from 'electron';
import type {
  ChampSelectOverlayState,
  GameOverlayState,
  Rect
} from '@shared/types';
import {
  applyClickThroughOverlayStyle,
  hideOverlayWindow,
  setOverlayCaptureExclusion,
  showOverlayAtPhysicalRectNoActivate
} from '../win32/overlayStyle';

function createOverlayWindow(htmlName: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    x: 0,
    y: 0,
    show: false,
    transparent: true,
    frame: false,
    resizable: true,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true, // Keep true + WS_EX_NOACTIVATE via Win32 so layered click-through behaves cleanly
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/${htmlName}`);
  } else {
    void win.loadFile(path.join(__dirname, `../renderer/${htmlName}`));
  }

  return win;
}

export class OverlayManager {
  private champWin: BrowserWindow | null = null;
  private gameWin: BrowserWindow | null = null;
  private lastChampFingerprint = '';
  private lastGameFingerprint = '';
  private lastChampBoundsKey = '';
  private lastGameBoundsKey = '';
  private excludeFromCapture = false;
  private userHidden = false;
  private onLog?: (msg: string) => void;

  public init(excludeFromCapture: boolean, onLog?: (msg: string) => void): void {
    this.excludeFromCapture = excludeFromCapture;
    this.onLog = onLog;

    this.champWin = createOverlayWindow('champ-overlay.html');
    this.champWin.setIgnoreMouseEvents(true, { forward: false });
    this.champWin.once('ready-to-show', () => {
      if (this.champWin) applyClickThroughOverlayStyle(this.champWin, this.excludeFromCapture);
    });

    this.gameWin = createOverlayWindow('game-overlay.html');
    this.gameWin.setIgnoreMouseEvents(true, { forward: false });
    this.gameWin.once('ready-to-show', () => {
      if (this.gameWin) applyClickThroughOverlayStyle(this.gameWin, this.excludeFromCapture);
    });
  }

  public setUserHidden(hidden: boolean): void {
    this.userHidden = hidden;
    if (hidden) {
      this.hideAll();
    }
  }

  public isUserHidden(): boolean {
    return this.userHidden;
  }

  public setExcludeFromCapture(exclude: boolean): void {
    this.excludeFromCapture = exclude;
    if (this.champWin) setOverlayCaptureExclusion(this.champWin, exclude);
    if (this.gameWin) setOverlayCaptureExclusion(this.gameWin, exclude);
  }

  public updateChampOverlay(
    clientRect: Rect | null,
    state: ChampSelectOverlayState
  ): void {
    if (!this.champWin || this.champWin.isDestroyed()) return;
    if (this.userHidden || !clientRect || !state.visible) {
      if (this.lastChampFingerprint !== 'HIDDEN') {
        this.lastChampFingerprint = 'HIDDEN';
        hideOverlayWindow(this.champWin);
      }
      return;
    }

    const boundsKey = `${clientRect.x},${clientRect.y},${clientRect.width},${clientRect.height}`;
    const fingerprint = JSON.stringify(state);

    if (fingerprint !== this.lastChampFingerprint) {
      this.lastChampFingerprint = fingerprint;
      this.champWin.webContents.send('overlay:champ-state', state);
    }

    if (boundsKey !== this.lastChampBoundsKey || !this.champWin.isVisible()) {
      this.lastChampBoundsKey = boundsKey;
      this.onLog?.(`Show champOverlay bounds=${boundsKey} cards=${state.cards.length} bench=${state.benchBadges.length}`);
      showOverlayAtPhysicalRectNoActivate(this.champWin, clientRect, this.excludeFromCapture);
    }
  }

  public updateGameOverlay(clientRect: Rect | null, state: GameOverlayState): void {
    if (!this.gameWin || this.gameWin.isDestroyed()) return;
    if (this.userHidden || !clientRect || !state.visible) {
      if (this.lastGameFingerprint !== 'HIDDEN') {
        this.lastGameFingerprint = 'HIDDEN';
        hideOverlayWindow(this.gameWin);
      }
      return;
    }

    const boundsKey = `${clientRect.x},${clientRect.y},${clientRect.width},${clientRect.height}`;
    const fingerprint = JSON.stringify(state);

    if (fingerprint !== this.lastGameFingerprint) {
      this.lastGameFingerprint = fingerprint;
      this.gameWin.webContents.send('overlay:game-state', state);
    }

    if (boundsKey !== this.lastGameBoundsKey || !this.gameWin.isVisible()) {
      this.lastGameBoundsKey = boundsKey;
      this.onLog?.(`Show gameOverlay bounds=${boundsKey} cards=${state.cards.length}`);
      showOverlayAtPhysicalRectNoActivate(this.gameWin, clientRect, this.excludeFromCapture);
    }
  }

  public hideAll(): void {
    this.lastChampFingerprint = 'HIDDEN';
    this.lastGameFingerprint = 'HIDDEN';
    if (this.champWin && !this.champWin.isDestroyed()) hideOverlayWindow(this.champWin);
    if (this.gameWin && !this.gameWin.isDestroyed()) hideOverlayWindow(this.gameWin);
  }

  public destroy(): void {
    if (this.champWin && !this.champWin.isDestroyed()) this.champWin.destroy();
    if (this.gameWin && !this.gameWin.isDestroyed()) this.gameWin.destroy();
    this.champWin = null;
    this.gameWin = null;
  }
}
