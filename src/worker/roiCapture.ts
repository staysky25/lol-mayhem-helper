import type { Rect } from '@shared/types';
import { BITMAPINFO_STRUCT, getWin32, WIN32_CONSTANTS } from '../main/win32/native';

export interface BgraFrame {
  width: number;
  height: number;
  data: Uint8Array; // BGRA top-down
}

/**
 * Captures ONLY a small Region of Interest (ROI) from desktop via GDI BitBlt,
 * avoiding expensive full-screen capture. All GDI handles are strictly released.
 * Throws cleanly on lockscreen / RDP WinDisc so the caller can sleep & retry.
 */
export function captureScreenRoiBgra(roi: Rect): BgraFrame {
  const win32 = getWin32();
  if (!win32) {
    throw new Error('GDI capture unavailable on non-Windows platform');
  }

  const w = Math.max(1, Math.round(roi.width));
  const h = Math.max(1, Math.round(roi.height));
  const x = Math.round(roi.x);
  const y = Math.round(roi.y);

  const hdcScreen = win32.user32.GetDC(0);
  if (!hdcScreen) {
    throw new Error('screen grab failed: GetDC(0) returned 0 (lockscreen or WinDisc)');
  }

  let hdcMem = 0;
  let hbm = 0;
  let oldObj = 0;
  try {
    hdcMem = win32.gdi32.CreateCompatibleDC(hdcScreen);
    if (!hdcMem) throw new Error('screen grab failed: CreateCompatibleDC failed');

    hbm = win32.gdi32.CreateCompatibleBitmap(hdcScreen, w, h);
    if (!hbm) throw new Error('screen grab failed: CreateCompatibleBitmap failed');

    oldObj = win32.gdi32.SelectObject(hdcMem, hbm);
    const ok = win32.gdi32.BitBlt(
      hdcMem,
      0,
      0,
      w,
      h,
      hdcScreen,
      x,
      y,
      WIN32_CONSTANTS.SRCCOPY
    );
    if (!ok) {
      throw new Error('screen grab failed: BitBlt returned false');
    }

    const buf = new Uint8Array(w * h * 4);
    const bmi = {
      bmiHeader: {
        biSize: 40,
        biWidth: w,
        biHeight: -h, // top-down DIB
        biPlanes: 1,
        biBitCount: 32,
        biCompression: WIN32_CONSTANTS.BI_RGB,
        biSizeImage: buf.length,
        biXPelsPerMeter: 0,
        biYPelsPerMeter: 0,
        biClrUsed: 0,
        biClrImportant: 0
      },
      bmiColors: [0]
    };

    const lines = win32.gdi32.GetDIBits(
      hdcMem,
      hbm,
      0,
      h,
      buf,
      bmi,
      WIN32_CONSTANTS.DIB_RGB_COLORS
    );
    if (lines === 0) {
      throw new Error('screen grab failed: GetDIBits failed');
    }

    // Touch BITMAPINFO_STRUCT reference so koffi struct stays bundled
    void BITMAPINFO_STRUCT;

    return { width: w, height: h, data: buf };
  } finally {
    if (oldObj && hdcMem) win32.gdi32.SelectObject(hdcMem, oldObj);
    if (hbm) win32.gdi32.DeleteObject(hbm);
    if (hdcMem) win32.gdi32.DeleteDC(hdcMem);
    win32.user32.ReleaseDC(0, hdcScreen);
  }
}

/**
 * Downsamples a BGRA frame to a tiny 48x16 luma thumbnail for ultra-fast (<0.3ms) frame diffing.
 */
export function downsampleLumaThumbnail(frame: BgraFrame, tw = 48, th = 16): Uint8Array {
  const thumb = new Uint8Array(tw * th);
  const { width, height, data } = frame;
  for (let ty = 0; ty < th; ty++) {
    const sy = Math.min(height - 1, Math.floor(((ty + 0.5) * height) / th));
    for (let tx = 0; tx < tw; tx++) {
      const sx = Math.min(width - 1, Math.floor(((tx + 0.5) * width) / tw));
      const idx = (sy * width + sx) * 4;
      const b = data[idx];
      const g = data[idx + 1];
      const r = data[idx + 2];
      thumb[ty * tw + tx] = (r * 77 + g * 150 + b * 29) >> 8;
    }
  }
  return thumb;
}

export function computeThumbnailMad(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length || a.length === 0) return 255;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / a.length;
}

/**
 * Checks whether the sampled backdrop strip above the cards has the dark overlay tint
 * characteristic of LoL's Augment selection modal (skips bright combat scenes in <0.2ms).
 */
export function isDarkAugmentBackdrop(frame: BgraFrame): boolean {
  const { width, height, data } = frame;
  if (width === 0 || height === 0) return false;
  let darkPixels = 0;
  let total = 0;
  const stepX = Math.max(1, Math.floor(width / 24));
  const stepY = Math.max(1, Math.floor(height / 6));
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const idx = (y * width + x) * 4;
      const luma = (data[idx + 2] * 77 + data[idx + 1] * 150 + data[idx] * 29) >> 8;
      if (luma < 68) darkPixels++;
      total++;
    }
  }
  return total > 0 && darkPixels / total >= 0.65;
}
