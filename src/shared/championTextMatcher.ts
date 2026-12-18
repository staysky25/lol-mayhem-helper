import { levenshteinDistance, normalizeCnText } from './augmentTextMatcher';
import type { RawHeroStats } from './types';

export interface IndexedChampion {
  championId: number;
  name: string;
  title: string;
  normName: string;
  normTitle: string;
}

export interface ChampionMatchResult {
  championId: number;
  name: string;
  title: string;
  confidence: number;
  matchType: 'exact' | 'contained' | 'fuzzy';
}

/**
 * Builds an index over CN champion titles (e.g. "无畏战车") and names ("厄加特")
 * for matching initial ARAM: Mayhem Champ Select random cards via local OCR.
 */
export function buildChampionIndex(
  heroes: Record<string, Pick<RawHeroStats, 'name' | 'title'>>
): IndexedChampion[] {
  return Object.entries(heroes)
    .map(([id, hero]) => ({
      championId: Number.parseInt(id, 10),
      name: hero.name,
      title: hero.title,
      normName: normalizeCnText(hero.name),
      normTitle: normalizeCnText(hero.title)
    }))
    .filter((entry) => Number.isFinite(entry.championId) && entry.championId > 0)
    .sort((a, b) => b.normTitle.length - a.normTitle.length);
}

/**
 * Matches a single OCR card title string against known LoL champion titles & names.
 */
export function matchChampionName(
  rawText: string,
  index: IndexedChampion[]
): ChampionMatchResult | null {
  const norm = normalizeCnText(rawText);
  if (norm.length < 2) return null;

  // Pass 1: exact match against title or name
  for (const item of index) {
    if ((item.normTitle && item.normTitle === norm) || (item.normName && item.normName === norm)) {
      return {
        championId: item.championId,
        name: item.name,
        title: item.title,
        confidence: 1,
        matchType: 'exact'
      };
    }
  }

  // Pass 2: contained substring match (length >= 2)
  let bestContained: ChampionMatchResult | null = null;
  let bestContainedLen = 0;
  for (const item of index) {
    for (const candidate of [item.normTitle, item.normName]) {
      if (candidate.length < 2) continue;
      if (norm.includes(candidate) || candidate.includes(norm)) {
        const overlapLen = Math.min(norm.length, candidate.length);
        const maxLen = Math.max(norm.length, candidate.length);
        const ratio = overlapLen / maxLen;
        if (ratio >= 0.5 && overlapLen > bestContainedLen) {
          bestContainedLen = overlapLen;
          bestContained = {
            championId: item.championId,
            name: item.name,
            title: item.title,
            confidence: Number(Math.min(0.95, 0.82 + ratio * 0.13).toFixed(3)),
            matchType: 'contained'
          };
        }
      }
    }
  }
  if (bestContained) return bestContained;

  // Pass 3: Levenshtein similarity >= 0.62
  let bestFuzzy: ChampionMatchResult | null = null;
  let bestScore = 0;
  for (const item of index) {
    for (const candidate of [item.normTitle, item.normName]) {
      if (candidate.length < 2) continue;
      const dist = levenshteinDistance(norm, candidate);
      const maxLen = Math.max(norm.length, candidate.length);
      const sim = 1 - dist / maxLen;
      if (sim >= 0.62 && sim > bestScore) {
        bestScore = sim;
        bestFuzzy = {
          championId: item.championId,
          name: item.name,
          title: item.title,
          confidence: Number(sim.toFixed(3)),
          matchType: 'fuzzy'
        };
      }
    }
  }

  return bestFuzzy;
}
