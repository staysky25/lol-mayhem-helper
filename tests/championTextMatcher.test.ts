import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { buildChampionIndex, matchChampionName } from '@shared/championTextMatcher';
import type { RawHeroStats } from '@shared/types';

const heroesPath = path.resolve(__dirname, '../resources/data/snapshot/heroes.json');
const heroes = JSON.parse(fs.readFileSync(heroesPath, 'utf8')) as Record<string, RawHeroStats>;
const index = buildChampionIndex(heroes);

describe('championTextMatcher', () => {
  it('matches exact CN champion titles from initial random cards', () => {
    const urgot = matchChampionName('无畏战车', index);
    expect(urgot?.championId).toBe(6);
    expect(urgot?.name).toBe('厄加特');
    expect(urgot?.matchType).toBe('exact');

    const illaoi = matchChampionName('海兽祭司', index);
    expect(illaoi?.championId).toBe(420);
    expect(illaoi?.name).toBe('俄洛伊');

    const fiora = matchChampionName('无双剑姬', index);
    expect(fiora?.championId).toBe(114);
    expect(fiora?.name).toBe('菲奥娜');
  });

  it('tolerates slight OCR noise and rejects non-champion gibberish', () => {
    const noisyUrgot = matchChampionName('无畏战东', index);
    expect(noisyUrgot?.championId).toBe(6);
    expect(noisyUrgot?.matchType).toBe('fuzzy');

    expect(matchChampionName('无关杂音123', index)).toBeNull();
    expect(matchChampionName('A', index)).toBeNull();
  });
});
