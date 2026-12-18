import * as fs from 'fs';
import * as path from 'path';
import * as ort from 'onnxruntime-node';
import type { BgraFrame } from './roiCapture';

export interface OcrBbox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrLineResult {
  text: string;
  confidence: number;
  bbox?: OcrBbox;
}

export interface OcrEngineOptions {
  modelDir: string;
  threads: number;
}

/**
 * Lightweight PP-OCR ONNX engine explicitly capped to 1-2 threads so it never
 * competes with League of Legends rendering cores.
 */
export class OcrEngine {
  private recSession: ort.InferenceSession | null = null;
  private detSession: ort.InferenceSession | null = null;
  private dict: string[] = [];
  private ready = false;
  private modelDir: string;
  private threads: number;

  constructor(options: OcrEngineOptions) {
    this.modelDir = options.modelDir;
    this.threads = Math.max(1, Math.min(2, options.threads));
  }

  public isReady(): boolean {
    return this.ready;
  }

  public async init(): Promise<boolean> {
    const recPath = path.join(this.modelDir, 'ch_ppocr_rec.onnx');
    const detPath = path.join(this.modelDir, 'ch_ppocr_det.onnx');
    const dictPath = path.join(this.modelDir, 'ppocr_keys_v1.txt');

    if (!fs.existsSync(recPath) || !fs.existsSync(dictPath)) {
      this.ready = false;
      return false;
    }

    const sessionOpts: ort.InferenceSession.SessionOptions = {
      intraOpNumThreads: this.threads,
      interOpNumThreads: 1,
      executionMode: 'sequential',
      graphOptimizationLevel: 'all'
    };

    try {
      this.dict = ['blank', ...fs.readFileSync(dictPath, 'utf8').split(/\r?\n/), ' '];
      this.recSession = await ort.InferenceSession.create(recPath, sessionOpts);
      if (fs.existsSync(detPath)) {
        this.detSession = await ort.InferenceSession.create(detPath, sessionOpts);
      }
      this.ready = true;
      return true;
    } catch {
      this.ready = false;
      return false;
    }
  }

  /**
   * Recognizes text inside a tight ROI BGRA frame (card title or chat lines).
   * For multi-line chat boxes, runs PP-OCRv4 DBNet text detection first (immune to bright snow)
   * and falls back to horizontal edge-contrast segmentation if the detector is unavailable.
   */
  public async recognizeLines(
    frame: BgraFrame,
    multiLine: boolean,
    lumaThreshold = 130
  ): Promise<OcrLineResult[]> {
    if (!this.ready || !this.recSession) {
      return [];
    }

    if (multiLine) {
      const results: OcrLineResult[] = [];
      let boxes: OcrBbox[] = [];
      if (this.detSession) {
        try {
          boxes = await this.detectTextBoxesWithDbNet(frame);
        } catch {
          boxes = [];
        }
      }

      if (boxes.length > 0) {
        for (const box of boxes) {
          const cropped = this.cropBgraRect(frame, box);
          const textRes = await this.runRecOnSingleLine(cropped, lumaThreshold, true);
          if (textRes && textRes.text.trim().length > 0) {
            results.push({ ...textRes, bbox: box });
          }
        }
        return results;
      }

      const bands = this.segmentHighContrastTextBands(frame);
      for (const band of bands) {
        const textRes = await this.runRecOnSingleLine(band, lumaThreshold, true);
        if (textRes && textRes.text.trim().length > 0) {
          results.push(textRes);
        }
      }
      return results;
    }

    const textRes = await this.runRecOnSingleLine(frame, lumaThreshold, false);
    return textRes && textRes.text.trim().length > 0 ? [textRes] : [];
  }

  private cropBgraRect(frame: BgraFrame, box: OcrBbox): BgraFrame {
    const x0 = Math.max(0, Math.min(frame.width - 1, box.x));
    const y0 = Math.max(0, Math.min(frame.height - 1, box.y));
    const cw = Math.max(1, Math.min(frame.width - x0, box.width));
    const ch = Math.max(1, Math.min(frame.height - y0, box.height));
    const cropped = new Uint8Array(cw * ch * 4);
    for (let row = 0; row < ch; row++) {
      const srcStart = ((y0 + row) * frame.width + x0) * 4;
      cropped.set(frame.data.subarray(srcStart, srcStart + cw * 4), row * cw * 4);
    }
    return { width: cw, height: ch, data: cropped };
  }

  private async detectTextBoxesWithDbNet(frame: BgraFrame): Promise<OcrBbox[]> {
    if (!this.detSession || frame.width < 16 || frame.height < 12) return [];

    const maxSide = 640;
    const scale = Math.min(1, maxSide / Math.max(frame.width, frame.height));
    const detW = Math.max(32, Math.round((frame.width * scale) / 32) * 32);
    const detH = Math.max(32, Math.round((frame.height * scale) / 32) * 32);

    const mean = [0.485, 0.456, 0.406];
    const std = [0.229, 0.224, 0.225];
    const tensorData = new Float32Array(3 * detH * detW);
    const hw = detH * detW;

    for (let y = 0; y < detH; y++) {
      const sy = Math.min(frame.height - 1, Math.floor((y * frame.height) / detH));
      for (let x = 0; x < detW; x++) {
        const sx = Math.min(frame.width - 1, Math.floor((x * frame.width) / detW));
        const si = (sy * frame.width + sx) * 4;
        const di = y * detW + x;
        tensorData[di] = (frame.data[si] / 255 - mean[0]) / std[0];
        tensorData[hw + di] = (frame.data[si + 1] / 255 - mean[1]) / std[1];
        tensorData[2 * hw + di] = (frame.data[si + 2] / 255 - mean[2]) / std[2];
      }
    }

    const inputName = this.detSession.inputNames[0] ?? 'x';
    const inputTensor = new ort.Tensor('float32', tensorData, [1, 3, detH, detW]);
    const outputs = await this.detSession.run({ [inputName]: inputTensor });
    const outName = this.detSession.outputNames[0];
    const outTensor = outputs[outName];
    if (!outTensor) return [];

    const probs = outTensor.data as Float32Array;
    const outH = outTensor.dims[2] ?? detH;
    const outW = outTensor.dims[3] ?? detW;
    const visited = new Uint8Array(outW * outH);
    const queue = new Int32Array(outW * outH);
    const rawBoxes: OcrBbox[] = [];

    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const startIdx = y * outW + x;
        if (visited[startIdx] || probs[startIdx] < 0.3) continue;

        let head = 0;
        let tail = 0;
        queue[tail++] = startIdx;
        visited[startIdx] = 1;

        let minX = x;
        let maxX = x;
        let minY = y;
        let maxY = y;
        let area = 0;

        while (head < tail) {
          const cur = queue[head++];
          const cy = Math.floor(cur / outW);
          const cx = cur - cy * outW;
          area++;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          const neighbors = [
            cx > 0 ? cur - 1 : -1,
            cx + 1 < outW ? cur + 1 : -1,
            cy > 0 ? cur - outW : -1,
            cy + 1 < outH ? cur + outW : -1
          ];
          for (const nIdx of neighbors) {
            if (nIdx >= 0 && !visited[nIdx] && probs[nIdx] >= 0.3) {
              visited[nIdx] = 1;
              queue[tail++] = nIdx;
            }
          }
        }

        const bwDet = maxX - minX + 1;
        const bhDet = maxY - minY + 1;
        if (area < 10 || bwDet < 4 || bhDet < 3) continue;

        const scaleX = frame.width / outW;
        const scaleY = frame.height / outH;
        const origX = Math.round(minX * scaleX);
        const origY = Math.round(minY * scaleY);
        const origW = Math.round(bwDet * scaleX);
        const origH = Math.round(bhDet * scaleY);

        const padX = Math.max(8, Math.round(origH * 0.45));
        const padY = Math.max(5, Math.round(origH * 0.45));
        const x0 = Math.max(0, origX - padX);
        const y0 = Math.max(0, origY - padY);
        const x1 = Math.min(frame.width, origX + origW + padX);
        const y1 = Math.min(frame.height, origY + origH + padY);
        const cw = x1 - x0;
        const ch = y1 - y0;
        if (cw >= 12 && ch >= 8 && ch <= 64) {
          rawBoxes.push({ x: x0, y: y0, width: cw, height: ch });
        }
      }
    }

    if (rawBoxes.length === 0) return [];
    return this.mergeHorizontalBoxes(rawBoxes).slice(0, 12);
  }

  private mergeHorizontalBoxes(boxes: OcrBbox[]): OcrBbox[] {
    const sorted = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x);
    const merged: OcrBbox[] = [];

    for (const box of sorted) {
      let target: OcrBbox | null = null;
      for (const existing of merged) {
        const overlapTop = Math.max(existing.y, box.y);
        const overlapBottom = Math.min(existing.y + existing.height, box.y + box.height);
        const overlapH = overlapBottom - overlapTop;
        const minH = Math.min(existing.height, box.height);
        if (overlapH >= minH * 0.45) {
          target = existing;
          break;
        }
      }
      if (target) {
        const x0 = Math.min(target.x, box.x);
        const y0 = Math.min(target.y, box.y);
        const x1 = Math.max(target.x + target.width, box.x + box.width);
        const y1 = Math.max(target.y + target.height, box.y + box.height);
        target.x = x0;
        target.y = y0;
        target.width = x1 - x0;
        target.height = y1 - y0;
      } else {
        merged.push({ ...box });
      }
    }

    return merged.sort((a, b) => a.y - b.y);
  }

  private segmentHighContrastTextBands(frame: BgraFrame): BgraFrame[] {
    const { width, height, data } = frame;
    const activeRows = new Uint8Array(height);
    for (let y = 0; y < height; y++) {
      let edges = 0;
      let prevLuma = -1;
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const luma = (data[idx + 2] * 77 + data[idx + 1] * 150 + data[idx] * 29) >> 8;
        if (prevLuma >= 0 && Math.abs(luma - prevLuma) >= 55) {
          edges++;
        }
        prevLuma = luma;
      }
      activeRows[y] = edges >= 6 ? 1 : 0;
    }

    const bands: BgraFrame[] = [];
    let start = -1;
    for (let y = 0; y <= height; y++) {
      const active = y < height && activeRows[y] === 1;
      if (active && start === -1) {
        start = Math.max(0, y - 3);
      } else if (!active && start !== -1) {
        const end = Math.min(height, y + 3);
        const bh = end - start;
        if (bh >= 10 && bh <= 52) {
          const sub = new Uint8Array(width * bh * 4);
          sub.set(data.subarray(start * width * 4, end * width * 4));
          bands.push({ width, height: bh, data: sub });
        }
        start = -1;
      }
    }

    return bands.length > 0 ? bands : [frame];
  }

  private cropBrightTextBbox(
    frame: BgraFrame,
    lumaThreshold = 130,
    pad = 6
  ): { frame: BgraFrame; bbox: OcrBbox } | null {
    const { width, height, data } = frame;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let brightCount = 0;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const luma = (data[idx + 2] * 77 + data[idx + 1] * 150 + data[idx] * 29) >> 8;
        if (luma >= lumaThreshold) {
          brightCount++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (brightCount < 12 || maxX < minX || maxY < minY) {
      return null;
    }

    const x0 = Math.max(0, minX - pad);
    const y0 = Math.max(0, minY - pad);
    const x1 = Math.min(width, maxX + pad + 1);
    const y1 = Math.min(height, maxY + pad + 1);
    const cw = x1 - x0;
    const ch = y1 - y0;
    const cropped = new Uint8Array(cw * ch * 4);
    for (let row = 0; row < ch; row++) {
      const srcStart = ((y0 + row) * width + x0) * 4;
      cropped.set(data.subarray(srcStart, srcStart + cw * 4), row * cw * 4);
    }
    return {
      frame: { width: cw, height: ch, data: cropped },
      bbox: { x: x0, y: y0, width: cw, height: ch }
    };
  }

  private async runRecOnSingleLine(
    rawFrame: BgraFrame,
    lumaThreshold = 130,
    skipBrightCrop = false
  ): Promise<OcrLineResult | null> {
    if (!this.recSession) return null;
    const cropped = skipBrightCrop ? null : this.cropBrightTextBbox(rawFrame, lumaThreshold, 6);
    if (!skipBrightCrop && !cropped) return null;
    const frame = cropped ? cropped.frame : rawFrame;

    const targetH = 48;
    const ratio = frame.width / Math.max(1, frame.height);
    const targetW = Math.max(48, Math.min(640, Math.round(targetH * ratio)));

    const tensorData = new Float32Array(3 * targetH * targetW);
    const hw = targetH * targetW;

    for (let y = 0; y < targetH; y++) {
      const sy = Math.min(frame.height - 1, Math.floor((y * frame.height) / targetH));
      for (let x = 0; x < targetW; x++) {
        const sx = Math.min(frame.width - 1, Math.floor((x * frame.width) / targetW));
        const srcIdx = (sy * frame.width + sx) * 4;
        const dstIdx = y * targetW + x;
        // PP-OCR standard normalization: (pixel / 255 - 0.5) / 0.5
        tensorData[dstIdx] = frame.data[srcIdx] / 127.5 - 1.0; // B
        tensorData[hw + dstIdx] = frame.data[srcIdx + 1] / 127.5 - 1.0; // G
        tensorData[2 * hw + dstIdx] = frame.data[srcIdx + 2] / 127.5 - 1.0; // R
      }
    }

    const inputName = this.recSession.inputNames[0] ?? 'x';
    const inputTensor = new ort.Tensor('float32', tensorData, [1, 3, targetH, targetW]);
    const outputs = await this.recSession.run({ [inputName]: inputTensor });
    const outName = this.recSession.outputNames[0];
    const outTensor = outputs[outName];
    if (!outTensor) return null;

    const dims = outTensor.dims; // [1, seqLen, numClasses]
    const seqLen = dims[1] ?? 0;
    const numClasses = dims[2] ?? 0;
    const probs = outTensor.data as Float32Array;

    let text = '';
    let confSum = 0;
    let charCount = 0;
    let prevIdx = 0;

    for (let t = 0; t < seqLen; t++) {
      const offset = t * numClasses;
      let maxIdx = 0;
      let maxVal = probs[offset];
      for (let c = 1; c < numClasses; c++) {
        if (probs[offset + c] > maxVal) {
          maxVal = probs[offset + c];
          maxIdx = c;
        }
      }
      if (maxIdx > 0 && maxIdx !== prevIdx) {
        const ch = this.dict[maxIdx];
        if (ch !== undefined) {
          text += ch;
          confSum += maxVal;
          charCount++;
        }
      }
      prevIdx = maxIdx;
    }

    // Keep reference to detSession for future full-region detection if loaded
    void this.detSession;

    return {
      text: text.trim(),
      confidence: charCount > 0 ? confSum / charCount : 0,
      bbox: cropped?.bbox
    };
  }
}
