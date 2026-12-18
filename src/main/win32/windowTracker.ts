import koffi from 'koffi';
import type { Rect } from '@shared/types';
import {
  decodeUtf16ZeroTerminated,
  getWin32,
  WIN32_CONSTANTS
} from './native';

export interface TrackedWindow {
  hwnd: number;
  pid: number;
  title: string;
  className: string;
  clientRect: Rect;
  dpi: number;
  dpiScale: number;
}

function getWindowTitle(hwnd: number): string {
  const win32 = getWin32();
  if (!win32) return '';
  const buf = new Uint16Array(256);
  const len = win32.user32.GetWindowTextW(hwnd, buf, buf.length);
  return decodeUtf16ZeroTerminated(buf, len);
}

function getWindowClass(hwnd: number): string {
  const win32 = getWin32();
  if (!win32) return '';
  const buf = new Uint16Array(128);
  const len = win32.user32.GetClassNameW(hwnd, buf, buf.length);
  return decodeUtf16ZeroTerminated(buf, len);
}

export function getClientAreaScreenRect(hwnd: number): Rect | null {
  const win32 = getWin32();
  if (!win32 || !hwnd) return null;

  const rectOut = { left: 0, top: 0, right: 0, bottom: 0 };
  if (!win32.user32.GetClientRect(hwnd, rectOut)) return null;

  const width = rectOut.right - rectOut.left;
  const height = rectOut.bottom - rectOut.top;
  if (width <= 0 || height <= 0) return null;

  const pt = { x: 0, y: 0 };
  if (!win32.user32.ClientToScreen(hwnd, pt)) return null;

  return { x: pt.x, y: pt.y, width, height };
}

let activeEnumMatches: TrackedWindow[] | null = null;
let activeEnumFilter: ((hwnd: number, title: string, className: string) => boolean) | null = null;
let activeEnumIncludeMinimized = false;
let persistentEnumCb: unknown = null;

function ensurePersistentEnumCb(win32: NonNullable<ReturnType<typeof getWin32>>) {
  if (persistentEnumCb) return persistentEnumCb;
  persistentEnumCb = koffi.register((hwnd: number) => {
    try {
      if (!activeEnumMatches || !activeEnumFilter) return 1;
      if (
        !win32.user32.IsWindowVisible(hwnd) ||
        (!activeEnumIncludeMinimized && win32.user32.IsIconic(hwnd))
      ) {
        return 1;
      }
      const title = getWindowTitle(hwnd);
      const className = getWindowClass(hwnd);
      if (!activeEnumFilter(hwnd, title, className)) return 1;

      const clientRect =
        getClientAreaScreenRect(hwnd) ??
        (activeEnumIncludeMinimized ? { x: 0, y: 0, width: 0, height: 0 } : null);
      if (!clientRect) return 1;

      const pidArr = new Uint32Array(1);
      win32.user32.GetWindowThreadProcessId(hwnd, pidArr);
      const dpi = win32.user32.GetDpiForWindow(hwnd) || 96;

      activeEnumMatches.push({
        hwnd,
        pid: pidArr[0],
        title,
        className,
        clientRect,
        dpi,
        dpiScale: dpi / 96
      });
    } catch {
      // continue enumeration safely
    }
    return 1;
  }, koffi.pointer(win32.enumWindowsProto));
  return persistentEnumCb;
}

function enumVisibleWindows(
  filter: (hwnd: number, title: string, className: string) => boolean,
  includeMinimized = false
): TrackedWindow[] {
  const win32 = getWin32();
  if (!win32) return [];

  const matches: TrackedWindow[] = [];
  const cb = ensurePersistentEnumCb(win32);
  activeEnumMatches = matches;
  activeEnumFilter = filter;
  activeEnumIncludeMinimized = includeMinimized;
  try {
    win32.user32.EnumWindows(cb, 0);
  } finally {
    activeEnumMatches = null;
    activeEnumFilter = null;
    activeEnumIncludeMinimized = false;
  }

  return matches;
}

/**
 * Filters out 136x38 LeagueClientUx RCLIENT helper ghost windows!
 */
export function findLeagueClientWindow(): TrackedWindow | null {
  const candidates = enumVisibleWindows((_hwnd, title, className) => {
    return (
      className === 'RCLIENT' ||
      title === 'League of Legends' ||
      title === '英雄联盟'
    );
  }).filter(
    (w) =>
      w.className === 'RCLIENT' &&
      w.clientRect.width >= 600 &&
      w.clientRect.height >= 350
  );

  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      b.clientRect.width * b.clientRect.height - a.clientRect.width * a.clientRect.height
  );
  return candidates[0];
}

export function findLeagueGameWindow(): TrackedWindow | null {
  const candidates = enumVisibleWindows((_hwnd, title, className) => {
    return (
      className === 'RiotWindowClass' ||
      title.includes('League of Legends (TM) Client')
    );
  }).filter((w) => w.clientRect.width >= 600 && w.clientRect.height >= 400);

  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      b.clientRect.width * b.clientRect.height - a.clientRect.width * a.clientRect.height
  );
  return candidates[0];
}

/**
 * Checks whether the LoL game window exists at all (including when minimized / IsIconic),
 * so transient 2999 timeouts while Alt+Tabbed never wipe match state.
 */
export function isLeagueGameWindowPresent(): boolean {
  const matches = enumVisibleWindows((_hwnd, title, className) => {
    return (
      className === 'RiotWindowClass' ||
      title.includes('League of Legends (TM) Client')
    );
  }, true);
  return matches.length > 0;
}

/**
 * Handles Windows residual minimized foreground window bug:
 * after iconifying a panel, GetForegroundWindow() may stay on an iconic window at (-32000, -32000) or 0.
 */
export function isTargetEffectivelyForeground(targetHwnd: number): boolean {
  const win32 = getWin32();
  if (!win32 || !targetHwnd) return false;
  try {
    if (!win32.user32.IsWindowVisible(targetHwnd) || win32.user32.IsIconic(targetHwnd)) {
      return false;
    }
    const fg = win32.user32.GetForegroundWindow();
    if (fg === targetHwnd) return true;
    if (fg === 0 || win32.user32.IsIconic(fg)) {
      return true;
    }
    const targetPidArr = new Uint32Array(1);
    win32.user32.GetWindowThreadProcessId(targetHwnd, targetPidArr);
    const targetPid = targetPidArr[0];

    const fgPidArr = new Uint32Array(1);
    win32.user32.GetWindowThreadProcessId(fg, fgPidArr);
    if (fgPidArr[0] === process.pid || (targetPid > 0 && fgPidArr[0] === targetPid)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function detectExclusiveFullscreen(gameWin: TrackedWindow | null): boolean {
  const win32 = getWin32();
  if (!win32 || !gameWin) return false;
  try {
    const quns = new Int32Array(1);
    const hr = win32.shell32.SHQueryUserNotificationState(quns);
    if (hr === 0 && quns[0] === WIN32_CONSTANTS.QUNS_RUNNING_D3D_FULL_SCREEN) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getCursorScreenPos(): { x: number; y: number } | null {
  const win32 = getWin32();
  if (!win32) return null;
  try {
    const pt = { x: 0, y: 0 };
    if (win32.user32.GetCursorPos(pt)) {
      return pt;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Pure read-only VK_LBUTTON check via GetAsyncKeyState (no hooks, no SendInput).
 */
export function isLeftMouseButtonPressed(): { isDown: boolean; wasPressed: boolean } {
  const win32 = getWin32();
  if (!win32) return { isDown: false, wasPressed: false };
  try {
    const state = win32.user32.GetAsyncKeyState(0x01);
    return {
      isDown: (state & 0x8000) !== 0,
      wasPressed: (state & 0x0001) !== 0
    };
  } catch {
    return { isDown: false, wasPressed: false };
  }
}

export function queryProcessImagePath(pid: number): string | null {
  const win32 = getWin32();
  if (!win32 || pid <= 0) return null;
  const hProc = win32.kernel32.OpenProcess(
    WIN32_CONSTANTS.PROCESS_QUERY_LIMITED_INFORMATION,
    false,
    pid
  );
  if (!hProc) return null;
  try {
    const buf = new Uint16Array(1024);
    const sizeArr = new Uint32Array([buf.length]);
    if (win32.kernel32.QueryFullProcessImageNameW(hProc, 0, buf, sizeArr)) {
      return decodeUtf16ZeroTerminated(buf, sizeArr[0]);
    }
    return null;
  } finally {
    win32.kernel32.CloseHandle(hProc);
  }
}
