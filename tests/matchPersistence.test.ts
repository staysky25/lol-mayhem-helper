import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearActiveMatch,
  loadRestorableActiveMatch,
  saveActiveMatch
} from '../src/main/state/matchPersistence';

const tmpFiles: string[] = [];

function tempMatchFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mayhem-persist-'));
  const file = path.join(dir, 'active_match.json');
  tmpFiles.push(dir);
  return file;
}

afterEach(() => {
  while (tmpFiles.length > 0) {
    const dir = tmpFiles.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('matchPersistence', () => {
  it('saves and restores picked augments by matching gameId or active match championId', () => {
    const file = tempMatchFile();
    const now = 1_700_000_000_000;

    saveActiveMatch(file, {
      gameId: 987654321,
      championId: 875,
      pickedAugments: [
        {
          augmentId: '1053',
          name: '科学狂人',
          rarity: 'gold',
          source: 'cursor',
          pickedAtLevel: 3
        }
      ],
      savedAtMs: now
    });

    // Restore by exact gameId even before 2999 reports gameTime
    expect(
      loadRestorableActiveMatch(file, {
        gameId: 987654321,
        championId: 875,
        gameTime: 0,
        nowMs: now + 5000
      })
    ).toHaveLength(1);

    // Reject different gameId
    expect(
      loadRestorableActiveMatch(file, {
        gameId: 111111111,
        championId: 875,
        gameTime: 180,
        nowMs: now + 5000
      })
    ).toEqual([]);

    // Restore by championId + gameTime > 25 when gameId is unavailable
    expect(
      loadRestorableActiveMatch(file, {
        gameId: 0,
        championId: 875,
        gameTime: 120,
        nowMs: now + 5000
      })
    ).toHaveLength(1);

    // Reject brand-new match (gameTime <= 25) without gameId match
    expect(
      loadRestorableActiveMatch(file, {
        gameId: 0,
        championId: 875,
        gameTime: 10,
        nowMs: now + 5000
      })
    ).toEqual([]);

    // Reject expired saves (> 60 minutes old)
    expect(
      loadRestorableActiveMatch(file, {
        gameId: 987654321,
        championId: 875,
        gameTime: 300,
        nowMs: now + 61 * 60 * 1000
      })
    ).toEqual([]);

    clearActiveMatch(file);
    expect(
      loadRestorableActiveMatch(file, {
        gameId: 987654321,
        championId: 875,
        gameTime: 300,
        nowMs: now + 5000
      })
    ).toEqual([]);
  });
});
