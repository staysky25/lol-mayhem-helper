import * as os from 'os';
import { screen, type BrowserWindow } from 'electron';
import type { Rect } from '@shared/types';
import { bufferToHwndNumber, getWin32, WIN32_CONSTANTS } from './native';

function isWindows11OrNewer(): boolean {
  if (process.platform !== 'win32') return false;
  const parts = os.release().split('.');
  const build = Number.parseInt(parts[2] ?? '0', 10);
  return Number.isFinite(build) && build >= 22000;
}

/**
 * Configures pure click-through, non-focus-stealing topmost layered overlay window.
 * Never applies DWM borders to transparent click-through canvases.
 * WDA_EXCLUDEFROMCAPTURE defaults to OFF so OBS/RDP/screenshots remain compatible.
 */
export function applyClickThroughOverlayStyle(
  win: BrowserWindow,
  excludeFromCapture = false
): void {
  if (win.isDestroyed()) return;
  win.setIgnoreMouseEvents(true, { forward: false });
  win.setAlwaysOnTop(true, 'screen-saver');

  const win32 = getWin32();
  if (!win32) return;

  const hwnd = bufferToHwndNumber(win.getNativeWindowHandle());
  if (!hwnd) return;

  // Do NOT OR WS_EX_LAYERED onto Electron's DirectComposition transparent window
  const exStyle = win32.user32.GetWindowLongPtrW(hwnd, WIN32_CONSTANTS.GWL_EXSTYLE);
  const nextExStyle =
    exStyle |
    WIN32_CONSTANTS.WS_EX_TOPMOST |
    WIN32_CONSTANTS.WS_EX_TOOLWINDOW |
    WIN32_CONSTANTS.WS_EX_NOACTIVATE |
    WIN32_CONSTANTS.WS_EX_TRANSPARENT;

  win32.user32.SetWindowLongPtrW(hwnd, WIN32_CONSTANTS.GWL_EXSTYLE, nextExStyle);
  win32.user32.SetWindowPos(
    hwnd,
    WIN32_CONSTANTS.HWND_TOPMOST,
    0,
    0,
    0,
    0,
    WIN32_CONSTANTS.SWP_NOMOVE |
      WIN32_CONSTANTS.SWP_NOSIZE |
      WIN32_CONSTANTS.SWP_NOACTIVATE |
      WIN32_CONSTANTS.SWP_NOOWNERZORDER |
      WIN32_CONSTANTS.SWP_FRAMECHANGED
  );

  try {
    win32.user32.SetWindowDisplayAffinity(
      hwnd,
      excludeFromCapture ? WIN32_CONSTANTS.WDA_EXCLUDEFROMCAPTURE : WIN32_CONSTANTS.WDA_NONE
    );
  } catch {
    // non-fatal on unsupported environments
  }
}

export function setOverlayCaptureExclusion(win: BrowserWindow, exclude: boolean): void {
  const win32 = getWin32();
  if (!win32 || win.isDestroyed()) return;
  const hwnd = bufferToHwndNumber(win.getNativeWindowHandle());
  if (!hwnd) return;
  try {
    win32.user32.SetWindowDisplayAffinity(
      hwnd,
      exclude ? WIN32_CONSTANTS.WDA_EXCLUDEFROMCAPTURE : WIN32_CONSTANTS.WDA_NONE
    );
  } catch {
    // ignore
  }
}

/**
 * Repositions & shows overlay in physical screen coordinates WITHOUT stealing focus.
 */
export function showOverlayAtPhysicalRectNoActivate(
  win: BrowserWindow,
  physicalRect: Rect,
  excludeFromCapture = false
): void {
  if (win.isDestroyed()) return;

  const phys = {
    x: Math.round(physicalRect.x),
    y: Math.round(physicalRect.y),
    width: Math.round(physicalRect.width),
    height: Math.round(physicalRect.height)
  };

  try {
    const dipRect = screen.screenToDipRect(win, phys);
    win.setBounds(dipRect, false);
  } catch {
    // fallback if screen conversion unavailable
  }

  if (!win.isVisible()) {
    win.showInactive();
    applyClickThroughOverlayStyle(win, excludeFromCapture);
  }

  const win32 = getWin32();
  if (!win32) return;

  const hwnd = bufferToHwndNumber(win.getNativeWindowHandle());
  if (!hwnd) return;

  win32.user32.SetWindowPos(
    hwnd,
    WIN32_CONSTANTS.HWND_TOPMOST,
    phys.x,
    phys.y,
    phys.width,
    phys.height,
    WIN32_CONSTANTS.SWP_NOACTIVATE | WIN32_CONSTANTS.SWP_NOOWNERZORDER
  );
}

export function hideOverlayWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  if (win.isVisible()) {
    win.hide();
  }
}

/**
 * Applies Win11 DWM immersive dark mode & rounded corners ONLY to the Control Panel window.
 * Gracefully degrades on Windows 10.
 */
export function applyWin11PanelDwm(win: BrowserWindow): void {
  if (!isWindows11OrNewer() || win.isDestroyed()) return;
  const win32 = getWin32();
  if (!win32) return;

  const hwnd = bufferToHwndNumber(win.getNativeWindowHandle());
  if (!hwnd) return;

  try {
    const darkVal = Buffer.alloc(4);
    darkVal.writeInt32LE(1, 0);
    win32.dwmapi.DwmSetWindowAttribute(
      hwnd,
      WIN32_CONSTANTS.DWMWA_USE_IMMERSIVE_DARK_MODE,
      darkVal,
      4
    );

    const roundVal = Buffer.alloc(4);
    roundVal.writeInt32LE(WIN32_CONSTANTS.DWMWCP_ROUND, 0);
    win32.dwmapi.DwmSetWindowAttribute(
      hwnd,
      WIN32_CONSTANTS.DWMWA_WINDOW_CORNER_PREFERENCE,
      roundVal,
      4
    );
  } catch {
    // Win10 / older builds ignore gracefully
  }
}
