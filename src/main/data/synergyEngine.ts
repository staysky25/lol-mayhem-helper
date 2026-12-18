import type {
  AugmentRecommendation,
  PickedAugmentEntry,
  RawHeroAugment,
  SynergyNote,
  SynergyRuleset,
  SynergyTagRule,
  TierGrade
} from '@shared/types';
import { clamp } from '@shared/layoutCalculator';
import { getAugmentItemTip } from './augmentItemEngine';
import type { MayhemDataStore } from './dataSyncService';

const BAYES_PRIOR_GAMES = 80;

export function computeChampionTier(winRate: number): TierGrade {
  if (winRate >= 0.555) return 'S+';
  if (winRate >= 0.53) return 'S';
  if (winRate >= 0.505) return 'A';
  if (winRate >= 0.48) return 'B';
  return 'C';
}

export function computeAugmentTier(totalYield: number): TierGrade {
  if (totalYield >= 0.055) return 'S+';
  if (totalYield >= 0.035) return 'S';
  if (totalYield >= 0.015) return 'A';
  if (totalYield >= -0.005) return 'B';
  return 'C';
}

export function computeBayesianWinRate(
  raw: RawHeroAugment | undefined,
  heroBaselineWr: number,
  priorGames = BAYES_PRIOR_GAMES
): number {
  if (!raw || raw.games <= 0) return heroBaselineWr;
  return (raw.games * raw.win_rate + priorGames * heroBaselineWr) / (raw.games + priorGames);
}

interface PairEvalResult {
  rawDelta: number;
  notes: SynergyNote[];
  isPureDiminishingStatPair: boolean;
  diminishingTag?: string;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function evaluatePairSynergy(
  pickedId: string,
  pickedName: string,
  candidateId: string,
  rules: SynergyRuleset
): PairEvalResult {
  if (pickedId === candidateId) {
    return { rawDelta: 0, notes: [], isPureDiminishingStatPair: false };
  }

  // 1. Explicit curated pair rules (strongest mechanism combos & explicit conflicts)
  const curatedMatches: SynergyNote[] = [];
  for (const rule of rules.pairRules) {
    if (
      (rule.a === pickedId && rule.b === candidateId) ||
      (rule.b === pickedId && rule.a === candidateId)
    ) {
      curatedMatches.push({ delta: rule.delta, reason: rule.reason });
    }
  }
  if (curatedMatches.length > 0) {
    const rawDelta = curatedMatches.reduce((acc, n) => acc + n.delta, 0);
    return {
      rawDelta: clamp(rawDelta, -0.045, 0.042),
      notes: curatedMatches,
      isPureDiminishingStatPair: false
    };
  }

  // 2. Multi-axis mechanic tag-matrix evaluation
  const tagsA = rules.augmentTags[pickedId] ?? [];
  const tagsB = rules.augmentTags[candidateId] ?? [];
  if (tagsA.length === 0 || tagsB.length === 0) {
    return { rawDelta: 0, notes: [], isPureDiminishingStatPair: false };
  }

  const seenTagPairs = new Set<string>();
  const matchedRules: Array<{ rule: SynergyTagRule; key: string }> = [];

  for (const tA of tagsA) {
    for (const tB of tagsB) {
      for (const m of rules.tagMatrix) {
        if ((m.tagA === tA && m.tagB === tB) || (m.tagB === tA && m.tagA === tB)) {
          const key = pairKey(m.tagA, m.tagB);
          if (!seenTagPairs.has(key)) {
            seenTagPairs.add(key);
            matchedRules.push({ rule: m, key });
          }
        }
      }
    }
  }

  if (matchedRules.length === 0) {
    return { rawDelta: 0, notes: [], isPureDiminishingStatPair: false };
  }

  const conflicts = matchedRules
    .filter((x) => x.rule.delta < 0)
    .sort((a, b) => a.rule.delta - b.rule.delta);
  if (conflicts.length > 0) {
    const worst = conflicts[0].rule;
    return {
      rawDelta: clamp(worst.delta, -0.045, 0),
      notes: [{ delta: worst.delta, reason: `⚠ 与[${pickedName}]：${worst.reason}` }],
      isPureDiminishingStatPair: false
    };
  }

  const positives = matchedRules
    .filter((x) => x.rule.delta > 0)
    .sort((a, b) => b.rule.delta - a.rule.delta);
  const primary = positives[0].rule;
  const secondary = positives[1]?.rule;
  const combinedDelta = clamp(
    primary.delta + (secondary ? secondary.delta * 0.35 : 0),
    0,
    0.042
  );

  const diminishingSet = new Set(rules.diminishingTags ?? []);
  const isPureDiminishingStatPair =
    positives.length === 1 &&
    primary.tagA === primary.tagB &&
    diminishingSet.has(primary.tagA);

  const reason = secondary
    ? `⚡ 与[${pickedName}]：${primary.reason}（多重协同）`
    : `⚡ 与[${pickedName}]：${primary.reason}`;

  return {
    rawDelta: combinedDelta,
    notes: [{ delta: combinedDelta, reason }],
    isPureDiminishingStatPair,
    diminishingTag: isPureDiminishingStatPair ? primary.tagA : undefined
  };
}

export interface CandidateInput {
  slotIndex: number;
  augmentId: string;
  matchConfidence: number;
  matchSource: 'ocr' | 'icon' | 'manual';
  rect: AugmentRecommendation['rect'];
}

/**
 * Scores 3 or 4 in-game candidate augments by combining:
 * 1) Bayesian-shrunk single-card base yield over hero baseline winrate
 * 2) Multi-axis synergy lift / conflict penalties against already-picked augments
 * 3) Hero-fit scaling (actual hero augment affinity) + 3/4-card archetype resonance bonus
 */
export function scoreAugmentCandidates(
  championId: number,
  candidates: CandidateInput[],
  pickedAugments: PickedAugmentEntry[],
  store: MayhemDataStore
): AugmentRecommendation[] {
  const champKey = String(championId);
  const heroStats = store.heroes[champKey];
  const heroBaselineWr = heroStats?.win_rate ?? 0.5;
  const heroAugMap = store.heroAugments[champKey] ?? {};
  const rules = store.synergyRules;
  const archetypeLabels = rules.archetypeLabels ?? {};

  const scored = candidates.map((cand) => {
    const augMeta = store.augments[cand.augmentId];
    const augStats = heroAugMap[cand.augmentId];

    const shrunkWr = computeBayesianWinRate(augStats, heroBaselineWr);
    const baseYield = shrunkWr - heroBaselineWr;

    const allNotes: SynergyNote[] = [];
    const candTags = rules.augmentTags[cand.augmentId] ?? [];
    const positivePartnerArchCounts = new Map<string, number>();
    const diminishingSeenCounts = new Map<string, number>();
    let rawLift = 0;

    for (const picked of pickedAugments) {
      const pickedName =
        picked.name || store.augments[picked.augmentId]?.name || `#${picked.augmentId}`;
      const evalRes = evaluatePairSynergy(picked.augmentId, pickedName, cand.augmentId, rules);
      if (evalRes.rawDelta === 0) continue;

      const pickedStats = heroAugMap[picked.augmentId];
      const pickedBaseYield =
        computeBayesianWinRate(pickedStats, heroBaselineWr) - heroBaselineWr;

      // Positive synergies scale with how well both cards fit this specific champion;
      // conflict penalties stay at full strength.
      let scaledDelta = evalRes.rawDelta;
      if (evalRes.rawDelta > 0) {
        const isCurated = rules.pairRules.some(
          (r) =>
            (r.a === picked.augmentId && r.b === cand.augmentId) ||
            (r.b === picked.augmentId && r.a === cand.augmentId)
        );
        const fitScale = isCurated
          ? clamp(1.0 + (baseYield + pickedBaseYield) * 2.0, 0.78, 1.22)
          : clamp(1.0 + (baseYield + pickedBaseYield) * 3.0, 0.6, 1.25);
        scaledDelta *= fitScale;

        if (evalRes.isPureDiminishingStatPair && evalRes.diminishingTag) {
          const prevCount = diminishingSeenCounts.get(evalRes.diminishingTag) ?? 0;
          diminishingSeenCounts.set(evalRes.diminishingTag, prevCount + 1);
          if (prevCount >= 1) {
            scaledDelta *= 0.75;
          }
        }

        // Count positive synergy contributions per build archetype for resonance bonus
        const partnerTags = rules.augmentTags[picked.augmentId] ?? [];
        const touchedArchetypes = new Set<string>();
        for (const t of partnerTags) {
          if (archetypeLabels[t]) touchedArchetypes.add(t);
        }
        for (const t of candTags) {
          if (archetypeLabels[t]) touchedArchetypes.add(t);
        }
        for (const archTag of touchedArchetypes) {
          positivePartnerArchCounts.set(
            archTag,
            (positivePartnerArchCounts.get(archTag) ?? 0) + 1
          );
        }
      }

      rawLift += scaledDelta;
      for (const note of evalRes.notes) {
        const ratio = evalRes.rawDelta !== 0 ? scaledDelta / evalRes.rawDelta : 1;
        allNotes.push({
          delta: Number((note.delta * ratio).toFixed(4)),
          reason: note.reason
        });
      }
    }

    // 3-card / 4-card Build Archetype Resonance Bonus when candidate links with >= 2 picks
    let bestArchTag: string | null = null;
    let bestArchPartnerCount = 0;
    for (const [archTag, partnerCount] of positivePartnerArchCounts.entries()) {
      if (partnerCount >= 2 && partnerCount > bestArchPartnerCount) {
        bestArchPartnerCount = partnerCount;
        bestArchTag = archTag;
      }
    }
    if (bestArchTag && bestArchPartnerCount >= 2) {
      const resonanceBonus = Math.min(0.015, bestArchPartnerCount >= 3 ? 0.013 : 0.008);
      rawLift += resonanceBonus;
      const archLabel = archetypeLabels[bestArchTag] ?? bestArchTag;
      allNotes.push({
        delta: resonanceBonus,
        reason: `🔥 ${archLabel}体系共振 (${bestArchPartnerCount + 1}件联动)`
      });
    }

    const synergyLift = clamp(rawLift, -0.065, 0.095);
    const totalYield = baseYield + synergyLift;
    const estimatedWinRate = clamp(heroBaselineWr + totalYield, 0.2, 0.85);

    allNotes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

    return {
      slotIndex: cand.slotIndex,
      augmentId: cand.augmentId,
      name: augMeta?.name ?? `未知海克斯#${cand.augmentId}`,
      rarity: augMeta?.rarity ?? 'silver',
      tier: computeAugmentTier(totalYield),
      baseWinRate: shrunkWr,
      baseYield,
      synergyLift,
      totalYield,
      estimatedWinRate,
      lowSample: augStats ? augStats.low_sample : true,
      isBestPick: false,
      matchConfidence: cand.matchConfidence,
      matchSource: cand.matchSource,
      synergyNotes: allNotes.slice(0, 3),
      itemTip: getAugmentItemTip(championId, cand.augmentId, pickedAugments, store),
      rect: cand.rect
    };
  });

  if (scored.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < scored.length; i++) {
      if (scored[i].totalYield > scored[bestIdx].totalYield) {
        bestIdx = i;
      }
    }
    scored[bestIdx].isBestPick = true;
  }

  return scored;
}
