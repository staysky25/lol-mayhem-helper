import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { DataSyncService } from '../src/main/data/dataSyncService';
import { computeBayesianWinRate, scoreAugmentCandidates } from '../src/main/data/synergyEngine';
import type { PickedAugmentEntry } from '@shared/types';

const dataService = new DataSyncService({
  snapshotDir: path.resolve(__dirname, '../resources/data/snapshot'),
  cacheDir: path.resolve(__dirname, '../.vitest-cache'),
  rulesPath: path.resolve(__dirname, '../resources/data/synergy_rules.json')
});
const store = dataService.loadLocalSnapshot('normal');
const dummyRect = { x: 0, y: 0, width: 200, height: 200 };

describe('synergyEngine', () => {
  it('validates that every augment ID in synergy_rules.json exists in snapshot augments.json', () => {
    const validIds = new Set(Object.keys(store.augments));
    expect(store.synergyRules.schemaVersion).toBe(2);
    expect(Object.keys(store.synergyRules.augmentTags).length).toBeGreaterThanOrEqual(150);

    for (const id of Object.keys(store.synergyRules.augmentTags)) {
      expect(validIds.has(id)).toBe(true);
    }
    for (const r of store.synergyRules.pairRules) {
      expect(validIds.has(r.a)).toBe(true);
      expect(validIds.has(r.b)).toBe(true);
    }
    for (const tId of Object.keys(store.synergyRules.transmuteMap)) {
      expect(validIds.has(tId)).toBe(true);
    }
  });

  it('shrinks tiny low-sample augment winrates toward hero baseline', () => {
    const shrunk = computeBayesianWinRate(
      { games: 5, wins: 5, win_rate: 1.0, low_sample: true },
      0.5,
      80
    );
    expect(shrunk).toBeLessThan(0.55);
    expect(shrunk).toBeGreaterThan(0.5);
  });

  it('applies positive synergy lift for 炼狱导管 + 魔法飞弹/易损 and negative conflict for 亮出你的剑', () => {
    const candidates = [
      { slotIndex: 0, augmentId: '1133', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }, // 魔法飞弹
      { slotIndex: 1, augmentId: '1115', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }, // 最万用的瞄准镜
      { slotIndex: 2, augmentId: '1007', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }  // 大力
    ];

    const withInfernal: PickedAugmentEntry[] = [
      { augmentId: '1045', name: '炼狱导管', rarity: 'prismatic', source: 'chat', pickedAtLevel: 3 }
    ];
    const scoredInf = scoreAugmentCandidates(63, candidates, withInfernal, store);
    const missileCard = scoredInf.find((c) => c.augmentId === '1133')!;
    expect(missileCard.synergyLift).toBeGreaterThan(0.025);
    expect(missileCard.synergyNotes.length).toBeGreaterThan(0);

    const withSword: PickedAugmentEntry[] = [
      { augmentId: '1134', name: '亮出你的剑', rarity: 'prismatic', source: 'chat', pickedAtLevel: 3 }
    ];
    const scoredSword = scoreAugmentCandidates(51, candidates, withSword, store);
    const scopeCard = scoredSword.find((c) => c.augmentId === '1115')!;
    expect(scopeCard.synergyLift).toBeLessThan(-0.03);
    expect(scopeCard.synergyNotes[0].reason).toContain('⚠');
  });

  it('links 屹立不倒 (3131) with all lifesteal, omnivamp, heal, and 死亡之环 augments while penalizing 玻璃大炮', () => {
    const withLastStand: PickedAugmentEntry[] = [
      { augmentId: '3131', name: '屹立不倒', rarity: 'gold', source: 'cursor', pickedAtLevel: 3 }
    ];

    const vampCandidates = [
      { slotIndex: 0, augmentId: '1138', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }, // 渴血
      { slotIndex: 1, augmentId: '1077', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }, // 灵魂虹吸
      { slotIndex: 2, augmentId: '2073', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }, // 虹吸
      { slotIndex: 3, augmentId: '2132', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }  // 术士果汁盒
    ];
    // Test on Nilah (895) / Fiora (114)
    const scoredVamp = scoreAugmentCandidates(895, vampCandidates, withLastStand, store);
    for (const card of scoredVamp) {
      expect(card.synergyLift).toBeGreaterThan(0.012);
      expect(card.synergyNotes[0].reason).toContain('屹立不倒');
    }

    const survivalAndConflict = [
      { slotIndex: 0, augmentId: '2157', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }, // 升级：死亡之舞
      { slotIndex: 1, augmentId: '1015', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }, // 死亡之环
      { slotIndex: 2, augmentId: '1037', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }, // 急救用具
      { slotIndex: 3, augmentId: '1325', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }  // 玻璃大炮
    ];
    const scoredMore = scoreAugmentCandidates(895, survivalAndConflict, withLastStand, store);
    expect(scoredMore[0].synergyLift).toBeGreaterThan(0.018);
    expect(scoredMore[1].synergyLift).toBeGreaterThan(0.018);
    expect(scoredMore[2].synergyLift).toBeGreaterThan(0.015);
    expect(scoredMore[3].synergyLift).toBeLessThan(-0.02);
    expect(scoredMore[3].synergyNotes[0].reason).toContain('⚠');
  });

  it('links general vamp augments together and triggers 3-card archetype resonance bonus', () => {
    const withThirst: PickedAugmentEntry[] = [
      { augmentId: '1138', name: '渴血', rarity: 'silver', source: 'cursor', pickedAtLevel: 3 }
    ];
    const singleVampPair = scoreAugmentCandidates(
      875,
      [
        { slotIndex: 0, augmentId: '3129', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }, // 吸元秘术
        { slotIndex: 1, augmentId: '1375', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }, // 吞噬灵魂
        { slotIndex: 2, augmentId: '1015', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }  // 死亡之环
      ],
      withThirst,
      store
    );
    expect(singleVampPair[0].synergyLift).toBeGreaterThan(0.01);
    expect(singleVampPair[1].synergyLift).toBeGreaterThan(0.01);
    expect(singleVampPair[2].synergyLift).toBeGreaterThan(0.02);

    // 2 picked vamp/low-hp augments + 死亡之环 (1015) triggers 🔥 3-card archetype resonance
    const twoVampPicks: PickedAugmentEntry[] = [
      { augmentId: '3131', name: '屹立不倒', rarity: 'gold', source: 'cursor', pickedAtLevel: 3 },
      { augmentId: '1138', name: '渴血', rarity: 'silver', source: 'cursor', pickedAtLevel: 7 }
    ];
    const twoCardRing = scoreAugmentCandidates(
      895,
      [{ slotIndex: 0, augmentId: '1015', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }],
      withThirst,
      store
    )[0];
    const threeCardRing = scoreAugmentCandidates(
      895,
      [{ slotIndex: 0, augmentId: '1015', matchConfidence: 0.99, matchSource: 'ocr' as const, rect: dummyRect }],
      twoVampPicks,
      store
    )[0];

    expect(threeCardRing.synergyLift).toBeGreaterThan(twoCardRing.synergyLift + 0.02);
    expect(threeCardRing.synergyNotes.some((n) => n.reason.includes('🔥') && n.reason.includes('3件联动'))).toBe(
      true
    );
  });
});
