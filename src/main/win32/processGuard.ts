import * as net from 'net';
import { getWin32, WIN32_CONSTANTS } from './native';

const MUTEX_NAME = 'Local\\LolMayhemHelper_SingleInstance';
const PIPE_NAME = '\\\\.\\pipe\\LolMayhemHelper_ControlPipe';

let mutexHandle: number | null = null;
let pipeServer: net.Server | null = null;

/**
 * Must be called at startup BEFORE creating any BrowserWindow or reading screen coordinates.
 */
export function initDpiAwareness(): void {
  const win32 = getWin32();
  if (!win32) return;
  try {
    const ok = win32.user32.SetProcessDpiAwarenessContext(
      WIN32_CONSTANTS.DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
    );
    if (!ok) {
      win32.user32.SetProcessDPIAware();
    }
  } catch {
    try {
      win32.user32.SetProcessDPIAware();
    } catch {
      // ignore on older runtimes
    }
  }
}

/**
 * Prevents accidental mouse clicks inside a dev console window from freezing the app.
 */
export function disableConsoleQuickEdit(): void {
  const win32 = getWin32();
  if (!win32) return;
  try {
    const hStdin = win32.kernel32.GetStdHandle(WIN32_CONSTANTS.STD_INPUT_HANDLE);
    if (!hStdin || hStdin === -1) return;
    const modeArr = new Uint32Array(1);
    if (!win32.kernel32.GetConsoleMode(hStdin, modeArr)) return;
    const newMode =
      (modeArr[0] & ~WIN32_CONSTANTS.ENABLE_QUICK_EDIT_MODE) | WIN32_CONSTANTS.ENABLE_EXTENDED_FLAGS;
    win32.kernel32.SetConsoleMode(hStdin, newMode);
  } catch {
    // GUI subsystem has no console handle
  }
}

export function setLowProcessPriority(): void {
  const win32 = getWin32();
  if (!win32) return;
  try {
    const hProc = win32.kernel32.GetCurrentProcess();
    win32.kernel32.SetPriorityClass(hProc, WIN32_CONSTANTS.BELOW_NORMAL_PRIORITY_CLASS);
  } catch {
    // non-fatal
  }
}

export function isRunningAsAdmin(): boolean {
  const win32 = getWin32();
  if (!win32) return false;
  try {
    return win32.shell32.IsUserAnAdmin();
  } catch {
    return false;
  }
}

function sendReplaceSignalToExisting(): Promise<number | null> {
  return new Promise((resolve) => {
    const client = net.connect(PIPE_NAME);
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        client.destroy();
        resolve(null);
      }
    }, 1500);

    client.on('connect', () => {
      client.write('REPLACE_EXIT\n');
    });
    client.on('data', (chunk) => {
      const pid = Number.parseInt(chunk.toString('utf8').trim(), 10);
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        client.end();
        resolve(Number.isFinite(pid) ? pid : null);
      }
    });
    client.on('error', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(null);
      }
    });
  });
}

function forceTerminatePid(pid: number): void {
  const win32 = getWin32();
  if (!win32 || pid <= 0 || pid === process.pid) return;
  const hProc = win32.kernel32.OpenProcess(WIN32_CONSTANTS.PROCESS_TERMINATE, false, pid);
  if (hProc) {
    try {
      win32.kernel32.TerminateProcess(hProc, 0);
    } finally {
      win32.kernel32.CloseHandle(hProc);
    }
  }
}

/**
 * Enforces single-instance lock via Win32 CreateMutexW.
 * When `--replace` is passed (both instances elevated), signals the previous instance
 * cleanly over named pipe and falls back to TerminateProcess if needed.
 */
export async function acquireSingleInstance(
  replaceMode: boolean,
  onReplaceRequested: () => void
): Promise<boolean> {
  const win32 = getWin32();
  if (!win32) return true;

  mutexHandle = win32.kernel32.CreateMutexW(null, true, MUTEX_NAME);
  const err = win32.kernel32.GetLastError();

  if (err === WIN32_CONSTANTS.ERROR_ALREADY_EXISTS) {
    if (mutexHandle) {
      win32.kernel32.CloseHandle(mutexHandle);
      mutexHandle = null;
    }

    if (!replaceMode) {
      return false;
    }

    const oldPid = await sendReplaceSignalToExisting();
    await new Promise((r) => setTimeout(r, 400));

    // Retry mutex acquisition; force terminate old elevated PID if still holding lock
    mutexHandle = win32.kernel32.CreateMutexW(null, true, MUTEX_NAME);
    if (win32.kernel32.GetLastError() === WIN32_CONSTANTS.ERROR_ALREADY_EXISTS) {
      if (oldPid) forceTerminatePid(oldPid);
      await new Promise((r) => setTimeout(r, 300));
      if (mutexHandle) win32.kernel32.CloseHandle(mutexHandle);
      mutexHandle = win32.kernel32.CreateMutexW(null, true, MUTEX_NAME);
    }
  }

  // Start pipe server so future `--replace` elevated instances can ask us to exit cleanly
  try {
    pipeServer = net.createServer((socket) => {
      socket.on('data', (buf) => {
        if (buf.toString('utf8').includes('REPLACE_EXIT')) {
          socket.write(`${process.pid}\n`);
          socket.end();
          onReplaceRequested();
        }
      });
    });
    pipeServer.listen(PIPE_NAME);
  } catch {
    // ignore pipe collisions
  }

  return true;
}

export function releaseSingleInstance(): void {
  try {
    pipeServer?.close();
    pipeServer = null;
  } catch {
    // ignore
  }
  const win32 = getWin32();
  if (win32 && mutexHandle) {
    try {
      win32.kernel32.CloseHandle(mutexHandle);
    } catch {
      // ignore
    }
    mutexHandle = null;
  }
}
