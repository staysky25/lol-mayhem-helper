import type { FlashKey } from '@shared/types';
import type { MayhemDataStore } from '../data/dataSyncService';
import type { LcuClient } from './lcuClient';

export const SUMMONER_SPELL_NAMES: Record<number, string> = {
  1: '净化',
  3: '虚弱',
  4: '闪现',
  6: '疾跑',
  7: '治疗',
  11: '惩戒',
  13: '清晰术',
  14: '点燃',
  21: '屏障',
  32: '标记'
};

export interface SelectedSpellsPlan {
  spell1Id: number;
  spell2Id: number;
  label: string;
}

export function chooseBestSpellsForChampion(
  championId: number,
  flashKey: FlashKey,
  store: MayhemDataStore
): SelectedSpellsPlan | null {
  const spellMap = store.heroSpells[String(championId)];
  if (!spellMap) return null;

  const entries = Object.entries(spellMap);
  if (entries.length === 0) return null;

  // Filter out tiny noisy combos unless everything is low_sample
  const nonLow = entries.filter(([, v]) => !v.low_sample && v.games >= 500);
  const pool = nonLow.length > 0 ? nonLow : entries;

  const totalGames = pool.reduce((acc, [, v]) => acc + v.games, 0) || 1;
  pool.sort((a, b) => {
    const scoreA = a[1].win_rate * 0.7 + (a[1].games / totalGames) * 0.3;
    const scoreB = b[1].win_rate * 0.7 + (b[1].games / totalGames) * 0.3;
    return scoreB - scoreA;
  });

  const [bestKey] = pool[0];
  const ids = bestKey
    .split('+')
    .map((s) => Number.parseInt(s, 10))
    .filter((n) => Number.isFinite(n));
  if (ids.length !== 2) return null;

  let spell1Id = ids[0];
  let spell2Id = ids[1];

  if (ids.includes(4)) {
    const other = ids[0] === 4 ? ids[1] : ids[0];
    if (flashKey === 'F') {
      spell1Id = other;
      spell2Id = 4;
    } else {
      spell1Id = 4;
      spell2Id = other;
    }
  }

  const name1 = SUMMONER_SPELL_NAMES[spell1Id] ?? `#${spell1Id}`;
  const name2 = SUMMONER_SPELL_NAMES[spell2Id] ?? `#${spell2Id}`;

  return {
    spell1Id,
    spell2Id,
    label: `${name1}(D) + ${name2}(F)`
  };
}

export class SpellAutoImporter {
  private lastImportedChampId: number | null = null;
  private lastWrittenPair: { spell1Id: number; spell2Id: number } | null = null;
  private lockedByManualChangeForChamp: number | null = null;

  public reset(): void {
    this.lastImportedChampId = null;
    this.lastWrittenPair = null;
    this.lockedByManualChangeForChamp = null;
  }

  public async maybeImport(params: {
    lcu: LcuClient;
    championId: number;
    currentSpell1Id?: number;
    currentSpell2Id?: number;
    flashKey: FlashKey;
    store: MayhemDataStore;
  }): Promise<string | null> {
    if (params.championId <= 0) return null;

    // Detect if user manually edited spells after our auto-import on the same champion
    if (
      this.lastImportedChampId === params.championId &&
      this.lastWrittenPair &&
      params.currentSpell1Id &&
      params.currentSpell2Id
    ) {
      const matchesOurLast =
        params.currentSpell1Id === this.lastWrittenPair.spell1Id &&
        params.currentSpell2Id === this.lastWrittenPair.spell2Id;
      if (!matchesOurLast) {
        this.lockedByManualChangeForChamp = params.championId;
        return null;
      }
      return null;
    }

    if (this.lockedByManualChangeForChamp === params.championId) {
      return null;
    }

    const plan = chooseBestSpellsForChampion(params.championId, params.flashKey, params.store);
    if (!plan) return null;

    this.lastImportedChampId = params.championId;
    this.lastWrittenPair = { spell1Id: plan.spell1Id, spell2Id: plan.spell2Id };

    if (
      params.currentSpell1Id === plan.spell1Id &&
      params.currentSpell2Id === plan.spell2Id
    ) {
      return `✓ 当前已是推荐技能：${plan.label}`;
    }

    try {
      await params.lcu.patch('/lol-champ-select/v1/session/my-selection', {
        spell1Id: plan.spell1Id,
        spell2Id: plan.spell2Id
      });
      return `✓ 已自动导入推荐技能：${plan.label}`;
    } catch {
      return null;
    }
  }
}
