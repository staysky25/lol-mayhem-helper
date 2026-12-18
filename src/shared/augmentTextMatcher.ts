import type { AugmentMatchResult, RawAugment } from './types';

export interface IndexedAugment {
  id: string;
  name: string;
  rarity: RawAugment['rarity'];
  normalized: string;
  bigrams: Set<string>;
  noPunct: string;
  noPunctBigrams: Set<string>;
  deduped: string;
  dedupBigrams: Set<string>;
  hasRepeat: boolean;
}

export interface AugmentMatchOptions {
  expectedRarity?: RawAugment['rarity'];
}

const CHAR_CONFUSION_MAP: Record<string, string> = {
  '：': ':',
  '！': '!',
  '·': '',
  '•': '',
  '—': '-',
  '－': '-',
  '–': '-',
  '“': '"',
  '”': '"',
  '‘': "'",
  '’': "'",
  '（': '(',
  '）': ')',
  '朵': '朵',
  '潘': '潘',
  '质': '质',
  '变': '变'
};

/**
 * Unambiguous high-frequency PP-OCRv4 variants mapped directly to canonical augment IDs.
 */
const AUGMENT_OCR_ALIASES: Record<string, string> = {
  '稳稳怪兽': '3058',
  '翁翁怪兽': '3058',
  '呜呜怪兽': '3058',
  '鸣鸣怪兽': '3058',
  '潘多拉的盒子': '12317'
};

function dedupRepeatChars(s: string): string {
  return s.replace(/(.)\1+/g, '$1');
}

function stripPunctuation(s: string): string {
  return s.replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
}

function charMultisetSim(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  const counts = new Map<string, number>();
  for (const ch of a) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let inter = 0;
  for (const ch of b) {
    const c = counts.get(ch) ?? 0;
    if (c > 0) {
      inter++;
      counts.set(ch, c - 1);
    }
  }
  return inter / maxLen;
}

function compositeSimilarity(
  a: string,
  b: string,
  aBigrams: Set<string>,
  bBigrams: Set<string>
): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  const dist = levenshteinDistance(a, b);
  const levSim = 1 - dist / maxLen;
  const charSim = charMultisetSim(a, b);
  const bgSim = jaccardBigrams(aBigrams, bBigrams);
  return 0.55 * levSim + 0.25 * charSim + 0.20 * bgSim;
}

export function normalizeCnText(raw: string): string {
  let out = raw.trim().toLowerCase();
  out = out.replace(/[\s\u3000\r\n\t]+/g, '');
  let mapped = '';
  for (const ch of out) {
    mapped += CHAR_CONFUSION_MAP[ch] ?? ch;
  }
  // Strip outer quotes or brackets from OCR noise
  return mapped.replace(/^[\[\]「」『』【】"'`]+|[\[\]「」『』【】"'`]+$/g, '');
}

function buildBigrams(s: string): Set<string> {
  const set = new Set<string>();
  if (s.length <= 1) {
    if (s.length === 1) set.add(s);
    return set;
  }
  for (let i = 0; i < s.length - 1; i++) {
    set.add(s.slice(i, i + 2));
  }
  return set;
}

function jaccardBigrams(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const bg of a) {
    if (b.has(bg)) inter++;
  }
  return inter / (a.size + b.size - inter);
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

export function buildAugmentIndex(dict: Record<string, RawAugment>): IndexedAugment[] {
  return Object.entries(dict)
    .map(([id, aug]) => {
      const normalized = normalizeCnText(aug.name);
      const noPunct = stripPunctuation(normalized);
      const deduped = dedupRepeatChars(noPunct || normalized);
      return {
        id,
        name: aug.name,
        rarity: aug.rarity,
        normalized,
        bigrams: buildBigrams(normalized),
        noPunct,
        noPunctBigrams: buildBigrams(noPunct),
        deduped,
        dedupBigrams: buildBigrams(deduped),
        hasRepeat: /(.)\1/.test(normalized)
      };
    })
    .sort((a, b) => b.normalized.length - a.normalized.length);
}

/**
 * Matches an OCR-extracted card title (or single clause) against the full CN augment dictionary.
 */
export function matchAugmentName(
  ocrText: string,
  index: IndexedAugment[],
  minFuzzyScore = 0.56,
  options?: AugmentMatchOptions
): AugmentMatchResult | null {
  const norm = normalizeCnText(ocrText);
  if (!norm || norm.length < 2) return null;

  // 1. Exact normalized match
  for (const item of index) {
    if (item.normalized === norm) {
      return {
        augmentId: item.id,
        name: item.name,
        rarity: item.rarity,
        confidence: 1.0,
        matchType: 'exact'
      };
    }
  }

  // 1.5 Unambiguous high-frequency PP-OCRv4 alias match
  const aliasId = AUGMENT_OCR_ALIASES[norm];
  if (aliasId) {
    const aliasItem = index.find((item) => item.id === aliasId);
    if (aliasItem) {
      return {
        augmentId: aliasItem.id,
        name: aliasItem.name,
        rarity: aliasItem.rarity,
        confidence: 0.95,
        matchType: 'fuzzy'
      };
    }
  }

  // 1.75 Punctuation-stripped exact match (when unique or disambiguated by expectedRarity)
  const normNoPunct = stripPunctuation(norm);
  if (normNoPunct.length >= 2) {
    const noPunctMatches = index.filter((item) => item.noPunct === normNoPunct);
    if (noPunctMatches.length === 1) {
      const only = noPunctMatches[0];
      return {
        augmentId: only.id,
        name: only.name,
        rarity: only.rarity,
        confidence: 0.96,
        matchType: 'exact'
      };
    }
    if (noPunctMatches.length > 1 && options?.expectedRarity) {
      const rarityFiltered = noPunctMatches.filter((item) => item.rarity === options.expectedRarity);
      if (rarityFiltered.length === 1) {
        const only = rarityFiltered[0];
        return {
          augmentId: only.id,
          name: only.name,
          rarity: only.rarity,
          confidence: 0.94,
          matchType: 'exact'
        };
      }
    }
  }

  // 2. Containment match (prefer longest augment name contained in OCR line, avoiding short substring false hits)
  for (const item of index) {
    if (item.normalized.length >= 2 && norm.includes(item.normalized)) {
      const lenRatio = item.normalized.length / norm.length;
      if (lenRatio >= 0.45 || item.normalized.length >= 4) {
        return {
          augmentId: item.id,
          name: item.name,
          rarity: item.rarity,
          confidence: Math.min(0.97, 0.85 + lenRatio * 0.12),
          matchType: 'contained'
        };
      }
    }
  }

  // 3. Composite Similarity (Levenshtein + Char Multiset + Bigram Jaccard) + Repeat-Char Dedup + Rarity Tie-Break
  const queryBigrams = buildBigrams(norm);
  const queryNoPunctBigrams = buildBigrams(normNoPunct);
  const queryHasRepeat = /(.)\1/.test(norm);
  const dedupQuery = dedupRepeatChars(normNoPunct || norm);
  const dedupQueryBigrams = buildBigrams(dedupQuery);

  let best: IndexedAugment | null = null;
  let bestEffectiveScore = 0;
  let bestCandidateScore = 0;

  for (const item of index) {
    const maxLen = Math.max(norm.length, item.normalized.length);
    if (maxLen === 0) continue;

    const rawScore = compositeSimilarity(norm, item.normalized, queryBigrams, item.bigrams);
    const baseScore =
      normNoPunct.length >= 3 && item.noPunct.length >= 3
        ? Math.max(
            rawScore,
            compositeSimilarity(normNoPunct, item.noPunct, queryNoPunctBigrams, item.noPunctBigrams) * 0.98
          )
        : rawScore;

    const dedupScore =
      item.hasRepeat &&
      dedupQuery.length >= 3 &&
      item.deduped.length >= 3 &&
      (queryHasRepeat || normNoPunct.length === item.deduped.length)
        ? Math.min(
            0.92,
            compositeSimilarity(dedupQuery, item.deduped, dedupQueryBigrams, item.dedupBigrams)
          )
        : 0;

    const candidateScore = Math.max(baseScore, dedupScore);
    const rarityBonus =
      options?.expectedRarity && item.rarity === options.expectedRarity && candidateScore >= 0.45
        ? 0.03
        : 0;
    const effectiveScore = Math.min(0.94, candidateScore + rarityBonus);

    if (effectiveScore > bestEffectiveScore) {
      bestEffectiveScore = effectiveScore;
      bestCandidateScore = candidateScore;
      best = item;
    }
  }

  if (best && bestEffectiveScore >= minFuzzyScore && bestCandidateScore >= minFuzzyScore - 0.03) {
    return {
      augmentId: best.id,
      name: best.name,
      rarity: best.rarity,
      confidence: Number(bestEffectiveScore.toFixed(3)),
      matchType: 'fuzzy'
    };
  }

  return null;
}

/**
 * Extracts all matching augments from a chat announcement segment (handles 1 or 2 augments in one line).
 */
export function extractAugmentsFromSegment(
  segment: string,
  index: IndexedAugment[]
): AugmentMatchResult[] {
  const results: AugmentMatchResult[] = [];
  const seenIds = new Set<string>();

  // Split by common separators (comma, dunhao, slash, plus, whitespace)
  const parts = segment
    .split(/[、，,\/\+&\s]+|与|和/g)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2);

  for (const part of parts) {
    const matched = matchAugmentName(part, index, 0.68);
    if (matched && !seenIds.has(matched.augmentId)) {
      seenIds.add(matched.augmentId);
      results.push(matched);
    }
  }

  if (results.length > 0) return results;

  // Fallback: scan longest-first substring occurrences inside the whole normalized segment
  let remaining = normalizeCnText(segment);
  for (const item of index) {
    if (item.normalized.length >= 2 && remaining.includes(item.normalized)) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        results.push({
          augmentId: item.id,
          name: item.name,
          rarity: item.rarity,
          confidence: 0.92,
          matchType: 'contained'
        });
        remaining = remaining.replace(item.normalized, ' ');
      }
    }
  }

  return results;
}
