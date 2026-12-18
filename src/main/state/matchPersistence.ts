import * as fs from 'fs';
import * as path from 'path';
import type { PickedAugmentEntry } from '@shared/types';

export interface PersistedActiveMatch {
  gameId: number;
  championId: number;
  pickedAugments: PickedAugmentEntry[];
  savedAtMs: number;
}

const MAX_ACTIVE_MATCH_AGE_MS = 60 * 60 * 1000;

export function saveActiveMatch(filePath: string, data: PersistedActiveMatch): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch {
    // ignore disk persistence failures cleanly
  }
}

export function loadRestorableActiveMatch(
  filePath: string,
  ctx: { gameId: number; championId: number; gameTime: number; nowMs?: number }
): PickedAugmentEntry[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<PersistedActiveMatch>;
    const savedAt = typeof parsed.savedAtMs === 'number' ? parsed.savedAtMs : 0;
    const nowMs = ctx.nowMs ?? Date.now();
    if (nowMs - savedAt > MAX_ACTIVE_MATCH_AGE_MS) {
      return [];
    }
    if (!Array.isArray(parsed.pickedAugments) || parsed.pickedAugments.length === 0) {
      return [];
    }

    const savedGameId = typeof parsed.gameId === 'number' ? parsed.gameId : 0;
    const savedChampId = typeof parsed.championId === 'number' ? parsed.championId : 0;

    if (ctx.gameId > 0 && savedGameId > 0) {
      return ctx.gameId === savedGameId ? parsed.pickedAugments : [];
    }

    if (ctx.championId > 0 && savedChampId === ctx.championId && ctx.gameTime > 25) {
      return parsed.pickedAugments;
    }

    return [];
  } catch {
    return [];
  }
}

export function clearActiveMatch(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore cleanup failures
  }
}
