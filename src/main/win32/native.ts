import koffi from 'koffi';

export const WIN32_CONSTANTS = {
  GWL_STYLE: -16,
  GWL_EXSTYLE: -20,

  WS_POPUP: 0x80000000,
  WS_BORDER: 0x00800000,
  WS_CAPTION: 0x00c00000,

  WS_EX_TOPMOST: 0x00000008,
  WS_EX_TRANSPARENT: 0x00000020,
  WS_EX_TOOLWINDOW: 0x00000080,
  WS_EX_LAYERED: 0x00080000,
  WS_EX_NOACTIVATE: 0x08000000,

  HWND_TOPMOST: -1,
  SWP_NOSIZE: 0x0001,
  SWP_NOMOVE: 0x0002,
  SWP_NOZORDER: 0x0004,
  SWP_NOACTIVATE: 0x0010,
  SWP_FRAMECHANGED: 0x0020,
  SWP_SHOWWINDOW: 0x0040,
  SWP_NOOWNERZORDER: 0x0200,

  SW_HIDE: 0,
  SW_SHOWNOACTIVATE: 4,

  WDA_NONE: 0x00000000,
  WDA_EXCLUDEFROMCAPTURE: 0x00000011,

  DWMWA_USE_IMMERSIVE_DARK_MODE: 20,
  DWMWA_WINDOW_CORNER_PREFERENCE: 33,
  DWMWCP_ROUND: 2,

  DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2: -4,

  BELOW_NORMAL_PRIORITY_CLASS: 0x00004000,
  THREAD_PRIORITY_BELOW_NORMAL: -1,

  STD_INPUT_HANDLE: -10,
  ENABLE_QUICK_EDIT_MODE: 0x0040,
  ENABLE_EXTENDED_FLAGS: 0x0080,

  ERROR_ALREADY_EXISTS: 183,
  PROCESS_TERMINATE: 0x0001,
  PROCESS_QUERY_LIMITED_INFORMATION: 0x1000,

  QUNS_RUNNING_D3D_FULL_SCREEN: 3,

  SRCCOPY: 0x00cc0020,
  BI_RGB: 0,
  DIB_RGB_COLORS: 0
} as const;

export const RECT_STRUCT = koffi.struct('WIN32_RECT', {
  left: 'long',
  top: 'long',
  right: 'long',
  bottom: 'long'
});

export const POINT_STRUCT = koffi.struct('WIN32_POINT', {
  x: 'long',
  y: 'long'
});

export const BITMAPINFOHEADER_STRUCT = koffi.struct('BITMAPINFOHEADER', {
  biSize: 'uint32',
  biWidth: 'int32',
  biHeight: 'int32',
  biPlanes: 'uint16',
  biBitCount: 'uint16',
  biCompression: 'uint32',
  biSizeImage: 'uint32',
  biXPelsPerMeter: 'int32',
  biYPelsPerMeter: 'int32',
  biClrUsed: 'uint32',
  biClrImportant: 'uint32'
});

export const BITMAPINFO_STRUCT = koffi.struct('BITMAPINFO', {
  bmiHeader: BITMAPINFOHEADER_STRUCT,
  bmiColors: koffi.array('uint32', 1)
});

export interface Win32Apis {
  user32: {
    EnumWindows: (cb: unknown, lParam: number) => boolean;
    GetWindowTextW: (hwnd: number, buf: Uint16Array, maxCount: number) => number;
    GetClassNameW: (hwnd: number, buf: Uint16Array, maxCount: number) => number;
    IsWindowVisible: (hwnd: number) => boolean;
    IsIconic: (hwnd: number) => boolean;
    GetForegroundWindow: () => number;
    GetClientRect: (hwnd: number, rectOut: Record<string, number>) => boolean;
    GetWindowRect: (hwnd: number, rectOut: Record<string, number>) => boolean;
    ClientToScreen: (hwnd: number, ptOut: Record<string, number>) => boolean;
    GetWindowThreadProcessId: (hwnd: number, pidOut: Uint32Array) => number;
    GetWindowLongPtrW: (hwnd: number, nIndex: number) => number;
    SetWindowLongPtrW: (hwnd: number, nIndex: number, dwNewLong: number) => number;
    SetWindowPos: (
      hwnd: number,
      hwndInsertAfter: number,
      x: number,
      y: number,
      cx: number,
      cy: number,
      uFlags: number
    ) => boolean;
    ShowWindow: (hwnd: number, nCmdShow: number) => boolean;
    SetWindowDisplayAffinity: (hwnd: number, dwAffinity: number) => boolean;
    GetCursorPos: (ptOut: Record<string, number>) => boolean;
    GetAsyncKeyState: (vKey: number) => number;
    GetDpiForWindow: (hwnd: number) => number;
    SetProcessDpiAwarenessContext: (ctx: number) => boolean;
    SetProcessDPIAware: () => boolean;
    GetDC: (hwnd: number) => number;
    ReleaseDC: (hwnd: number, hdc: number) => number;
  };
  kernel32: {
    GetCurrentProcess: () => number;
    GetCurrentThread: () => number;
    SetPriorityClass: (hProcess: number, dwPriorityClass: number) => boolean;
    SetThreadPriority: (hThread: number, nPriority: number) => boolean;
    CreateMutexW: (attrs: null, initialOwner: boolean, name: string) => number;
    GetLastError: () => number;
    OpenProcess: (dwDesiredAccess: number, bInheritHandle: boolean, dwProcessId: number) => number;
    TerminateProcess: (hProcess: number, uExitCode: number) => boolean;
    CloseHandle: (hObject: number) => boolean;
    QueryFullProcessImageNameW: (
      hProcess: number,
      dwFlags: number,
      lpExeName: Uint16Array,
      lpdwSize: Uint32Array
    ) => boolean;
    GetStdHandle: (nStdHandle: number) => number;
    GetConsoleMode: (hConsoleHandle: number, lpMode: Uint32Array) => boolean;
    SetConsoleMode: (hConsoleHandle: number, dwMode: number) => boolean;
  };
  dwmapi: {
    DwmSetWindowAttribute: (
      hwnd: number,
      dwAttribute: number,
      pvAttribute: Buffer,
      cbAttribute: number
    ) => number;
  };
  shell32: {
    SHQueryUserNotificationState: (pqunsOut: Int32Array) => number;
    IsUserAnAdmin: () => boolean;
  };
  gdi32: {
    CreateCompatibleDC: (hdc: number) => number;
    CreateCompatibleBitmap: (hdc: number, cx: number, cy: number) => number;
    SelectObject: (hdc: number, h: number) => number;
    BitBlt: (
      hdcDest: number,
      x: number,
      y: number,
      cx: number,
      cy: number,
      hdcSrc: number,
      x1: number,
      y1: number,
      rop: number
    ) => boolean;
    GetDIBits: (
      hdc: number,
      hbm: number,
      start: number,
      cLines: number,
      lpvBits: Uint8Array,
      lpbmi: unknown,
      usage: number
    ) => number;
    DeleteObject: (ho: number) => boolean;
    DeleteDC: (hdc: number) => boolean;
  };
  enumWindowsProto: ReturnType<typeof koffi.proto>;
}

let cachedApis: Win32Apis | null = null;

export function getWin32(): Win32Apis | null {
  if (process.platform !== 'win32') return null;
  if (cachedApis) return cachedApis;

  const user32Lib = koffi.load('user32.dll');
  const kernel32Lib = koffi.load('kernel32.dll');
  const dwmapiLib = koffi.load('dwmapi.dll');
  const shell32Lib = koffi.load('shell32.dll');
  const gdi32Lib = koffi.load('gdi32.dll');

  const enumWindowsProto = koffi.proto('int __stdcall EnumWindowsProc(uintptr hWnd, intptr lParam)');
  const ptrSuffix = process.arch === 'x64' ? 'int64' : 'int32';

  cachedApis = {
    enumWindowsProto,
    user32: {
      EnumWindows: user32Lib.func('int __stdcall EnumWindows(EnumWindowsProc *lpEnumFunc, intptr lParam)') as unknown as (
        cb: unknown,
        lParam: number
      ) => boolean,
      GetWindowTextW: user32Lib.func('int __stdcall GetWindowTextW(uintptr hWnd, uint16 *lpString, int nMaxCount)'),
      GetClassNameW: user32Lib.func('int __stdcall GetClassNameW(uintptr hWnd, uint16 *lpClassName, int nMaxCount)'),
      IsWindowVisible: user32Lib.func('bool __stdcall IsWindowVisible(uintptr hWnd)'),
      IsIconic: user32Lib.func('bool __stdcall IsIconic(uintptr hWnd)'),
      GetForegroundWindow: user32Lib.func('uintptr __stdcall GetForegroundWindow()'),
      GetClientRect: user32Lib.func('bool __stdcall GetClientRect(uintptr hWnd, _Out_ WIN32_RECT *lpRect)'),
      GetWindowRect: user32Lib.func('bool __stdcall GetWindowRect(uintptr hWnd, _Out_ WIN32_RECT *lpRect)'),
      ClientToScreen: user32Lib.func('bool __stdcall ClientToScreen(uintptr hWnd, _Inout_ WIN32_POINT *lpPoint)'),
      GetWindowThreadProcessId: user32Lib.func('uint32 __stdcall GetWindowThreadProcessId(uintptr hWnd, _Out_ uint32 *lpdwProcessId)'),
      GetWindowLongPtrW: user32Lib.func(`${ptrSuffix} __stdcall GetWindowLongPtrW(uintptr hWnd, int nIndex)`),
      SetWindowLongPtrW: user32Lib.func(`${ptrSuffix} __stdcall SetWindowLongPtrW(uintptr hWnd, int nIndex, ${ptrSuffix} dwNewLong)`),
      SetWindowPos: user32Lib.func(
        'bool __stdcall SetWindowPos(uintptr hWnd, intptr hWndInsertAfter, int X, int Y, int cx, int cy, uint32 uFlags)'
      ),
      ShowWindow: user32Lib.func('bool __stdcall ShowWindow(uintptr hWnd, int nCmdShow)'),
      SetWindowDisplayAffinity: user32Lib.func('bool __stdcall SetWindowDisplayAffinity(uintptr hWnd, uint32 dwAffinity)'),
      GetCursorPos: user32Lib.func('bool __stdcall GetCursorPos(_Out_ WIN32_POINT *lpPoint)'),
      GetAsyncKeyState: user32Lib.func('int16 __stdcall GetAsyncKeyState(int vKey)'),
      GetDpiForWindow: user32Lib.func('uint32 __stdcall GetDpiForWindow(uintptr hWnd)'),
      SetProcessDpiAwarenessContext: user32Lib.func('bool __stdcall SetProcessDpiAwarenessContext(intptr value)'),
      SetProcessDPIAware: user32Lib.func('bool __stdcall SetProcessDPIAware()'),
      GetDC: user32Lib.func('uintptr __stdcall GetDC(uintptr hWnd)'),
      ReleaseDC: user32Lib.func('int __stdcall ReleaseDC(uintptr hWnd, uintptr hDC)')
    },
    kernel32: {
      GetCurrentProcess: kernel32Lib.func('uintptr __stdcall GetCurrentProcess()'),
      GetCurrentThread: kernel32Lib.func('uintptr __stdcall GetCurrentThread()'),
      SetPriorityClass: kernel32Lib.func('bool __stdcall SetPriorityClass(uintptr hProcess, uint32 dwPriorityClass)'),
      SetThreadPriority: kernel32Lib.func('bool __stdcall SetThreadPriority(uintptr hThread, int nPriority)'),
      CreateMutexW: kernel32Lib.func('uintptr __stdcall CreateMutexW(void *lpMutexAttributes, bool bInitialOwner, str16 lpName)'),
      GetLastError: kernel32Lib.func('uint32 __stdcall GetLastError()'),
      OpenProcess: kernel32Lib.func('uintptr __stdcall OpenProcess(uint32 dwDesiredAccess, bool bInheritHandle, uint32 dwProcessId)'),
      TerminateProcess: kernel32Lib.func('bool __stdcall TerminateProcess(uintptr hProcess, uint32 uExitCode)'),
      CloseHandle: kernel32Lib.func('bool __stdcall CloseHandle(uintptr hObject)'),
      QueryFullProcessImageNameW: kernel32Lib.func(
        'bool __stdcall QueryFullProcessImageNameW(uintptr hProcess, uint32 dwFlags, uint16 *lpExeName, _Inout_ uint32 *lpdwSize)'
      ),
      GetStdHandle: kernel32Lib.func('uintptr __stdcall GetStdHandle(int32 nStdHandle)'),
      GetConsoleMode: kernel32Lib.func('bool __stdcall GetConsoleMode(uintptr hConsoleHandle, _Out_ uint32 *lpMode)'),
      SetConsoleMode: kernel32Lib.func('bool __stdcall SetConsoleMode(uintptr hConsoleHandle, uint32 dwMode)')
    },
    dwmapi: {
      DwmSetWindowAttribute: dwmapiLib.func(
        'int32 __stdcall DwmSetWindowAttribute(uintptr hwnd, uint32 dwAttribute, void *pvAttribute, uint32 cbAttribute)'
      )
    },
    shell32: {
      SHQueryUserNotificationState: shell32Lib.func('int32 __stdcall SHQueryUserNotificationState(_Out_ int32 *pquns)'),
      IsUserAnAdmin: shell32Lib.func('bool __stdcall IsUserAnAdmin()')
    },
    gdi32: {
      CreateCompatibleDC: gdi32Lib.func('uintptr __stdcall CreateCompatibleDC(uintptr hdc)'),
      CreateCompatibleBitmap: gdi32Lib.func('uintptr __stdcall CreateCompatibleBitmap(uintptr hdc, int cx, int cy)'),
      SelectObject: gdi32Lib.func('uintptr __stdcall SelectObject(uintptr hdc, uintptr h)'),
      BitBlt: gdi32Lib.func(
        'bool __stdcall BitBlt(uintptr hdc, int x, int y, int cx, int cy, uintptr hdcSrc, int x1, int y1, uint32 rop)'
      ),
      GetDIBits: gdi32Lib.func(
        'int __stdcall GetDIBits(uintptr hdc, uintptr hbm, uint32 start, uint32 cLines, _Out_ uint8 *lpvBits, _Inout_ BITMAPINFO *lpbmi, uint32 usage)'
      ),
      DeleteObject: gdi32Lib.func('bool __stdcall DeleteObject(uintptr ho)'),
      DeleteDC: gdi32Lib.func('bool __stdcall DeleteDC(uintptr hdc)')
    }
  };

  return cachedApis;
}

export function decodeUtf16ZeroTerminated(buf: Uint16Array, len: number): string {
  if (len <= 0) return '';
  return Buffer.from(buf.buffer, buf.byteOffset, len * 2).toString('utf16le');
}

export function bufferToHwndNumber(buf: Buffer): number {
  if (buf.length >= 8) {
    return Number(buf.readBigUInt64LE(0));
  }
  return buf.readUInt32LE(0);
}
