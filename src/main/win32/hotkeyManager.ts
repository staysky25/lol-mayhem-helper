import { globalShortcut } from 'electron';
import { getWin32 } from './native';

export interface HotkeyCallbacks {
  onManualScan: () => void;
  onToggleOverlays: () => void;
  onToggleCalibration: () => void;
}

const VK_F8 = 0x77;
const VK_F9 = 0x78;
const VK_F10 = 0x79;
const VK_CONTROL = 0x11;
const VK_SHIFT = 0x10;

/**
 * Registers global hotkeys on the main UI message-loop thread,
 * keeping a low-frequency (120ms, foreground-gated) GetAsyncKeyState fallback
 * in case another application claims F8/F9.
 */
export class HotkeyManager {
  private fallbackTimer: NodeJS.Timeout | null = null;
  private isTargetForegroundFn: () => boolean;
  private prevState = { f8: false, f9: false, f10Combo: false };

  constructor(isTargetForegroundFn: () => boolean) {
    this.isTargetForegroundFn = isTargetForegroundFn;
  }

  public start(callbacks: HotkeyCallbacks): void {
    let needFallback = false;

    const okF8 = this.tryRegister('F8', callbacks.onManualScan);
    const okF9 = this.tryRegister('F9', callbacks.onToggleOverlays);
    const okCal = this.tryRegister('CommandOrControl+Shift+F10', callbacks.onToggleCalibration);

    if (!okF8 || !okF9 || !okCal) {
      needFallback = true;
    }

    if (needFallback) {
      this.startFallbackPolling({
        f8: !okF8 ? callbacks.onManualScan : null,
        f9: !okF9 ? callbacks.onToggleOverlays : null,
        cal: !okCal ? callbacks.onToggleCalibration : null
      });
    }
  }

  private tryRegister(accelerator: string, handler: () => void): boolean {
    try {
      return globalShortcut.register(accelerator, handler);
    } catch {
      return false;
    }
  }

  private startFallbackPolling(handlers: {
    f8: (() => void) | null;
    f9: (() => void) | null;
    cal: (() => void) | null;
  }): void {
    const win32 = getWin32();
    if (!win32) return;

    this.fallbackTimer = setInterval(() => {
      if (!this.isTargetForegroundFn()) return;

      const isDown = (vk: number) => (win32.user32.GetAsyncKeyState(vk) & 0x8000) !== 0;

      if (handlers.f8) {
        const down = isDown(VK_F8);
        if (down && !this.prevState.f8) handlers.f8();
        this.prevState.f8 = down;
      }

      if (handlers.f9) {
        const down = isDown(VK_F9);
        if (down && !this.prevState.f9) handlers.f9();
        this.prevState.f9 = down;
      }

      if (handlers.cal) {
        const down = isDown(VK_CONTROL) && isDown(VK_SHIFT) && isDown(VK_F10);
        if (down && !this.prevState.f10Combo) handlers.cal();
        this.prevState.f10Combo = down;
      }
    }, 120);
  }

  public stop(): void {
    if (this.fallbackTimer) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    try {
      globalShortcut.unregisterAll();
    } catch {
      // ignore during teardown
    }
  }
}
