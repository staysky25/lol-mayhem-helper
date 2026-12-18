import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { DataSyncService } from '../src/main/data/dataSyncService';
import {
  getAugmentItemTip,
  getMergedPickedItemAdvice,
  inferHeroItemProfile
} from '../src/main/data/augmentItemEngine';
import { scoreAugmentCandidates } from '../src/main/data/synergyEngine';
import type { PickedAugmentEntry } from '@shared/types';

const dataService = new DataSyncService({
  snapshotDir: path.resolve(__dirname, '../resources/data/snapshot'),
  cacheDir: path.resolve(__dirname, '../.vitest-cache'),
  rulesPath: path.resolve(__dirname, '../resources/data/synergy_rules.json')
});
const store = dataService.loadLocalSnapshot('normal');
const dummyRect = { x: 0, y: 0, width: 200, height: 200 };

describe('augmentItemEngine', () => {
  it('classifies hero item archetypes accurately from snapshot core builds', () => {
    const yasuo = inferHeroItemProfile(157, store);
    expect(yasuo.archetype).toBe('crit');

    const sett = inferHeroItemProfile(875, store);
    expect(sett.naturalHeartsteel).toBe(true);

    const ryze = inferHeroItemProfile(13, store);
    expect(ryze.archetype).not.toBe('tank');
    expect(ryze.archetype).not.toBe('bruiser');
    expect(ryze.naturalHeartsteel).toBe(false);

    const brand = inferHeroItemProfile(63, store);
    expect(brand.archetype).toBe('ap_burn');
  });

  it('uses real control-group deltas for 命运之武器 (3081) on 亚索 and excludes negative traps', () => {
    const tip = getAugmentItemTip(157, '3081', [], store);
    expect(tip).not.toBeNull();
    expect(tip!.kind).toBe('good');
    expect(tip!.sourceTag).toBe('实测对照');
    const names = tip!.items.map((it) => it.name);
    expect(names).toContain('育恩塔尔荒野箭');
    expect(names).toContain('破败王者之刃');
    expect(names).not.toContain('帝国指令');
    expect(tip!.compactText).toContain('配 ');
  });

  it('gates 钢化你心 (1152) by hero archetype (瑟提 good vs 瑞兹 warn)', () => {
    const settTip = getAugmentItemTip(875, '1152', [], store);
    expect(settTip).not.toBeNull();
    expect(settTip!.kind).toBe('good');
    expect(settTip!.items.map((it) => it.name)).toContain('心之钢');

    const ryzeTip = getAugmentItemTip(13, '1152', [], store);
    expect(ryzeTip).not.toBeNull();
    expect(ryzeTip!.kind).toBe('warn');
    expect(ryzeTip!.avoid).toContain('心之钢');
  });

  it('provides stop-loss / pivot / warn hints for 嗡嗡怪兽, 灵魂虹吸, and 升级：焚天', () => {
    const buzzVayne = getAugmentItemTip(67, '3058', [], store);
    expect(buzzVayne).not.toBeNull();
    expect(buzzVayne!.kind).toBe('pivot');
    expect(buzzVayne!.compactText).toContain('破败');
    expect(buzzVayne!.compactText).toContain('羊刀');
    expect(buzzVayne!.compactText).toContain('禁无尽');

    const soulYasuo = getAugmentItemTip(157, '1077', [], store);
    expect(soulYasuo).not.toBeNull();
    expect(soulYasuo!.kind).toBe('pivot');
    expect(soulYasuo!.avoid).toContain('禁羊刀');

    const sunderedTip = getAugmentItemTip(875, '2143', [], store);
    expect(sunderedTip).not.toBeNull();
    expect(sunderedTip!.kind).toBe('warn');
  });

  it('populates itemTip on candidate cards returned by scoreAugmentCandidates', () => {
    const scored = scoreAugmentCandidates(
      157,
      [
        {
          slotIndex: 0,
          augmentId: '3081',
          matchConfidence: 0.99,
          matchSource: 'ocr',
          rect: dummyRect
        },
        {
          slotIndex: 1,
          augmentId: '1077',
          matchConfidence: 0.99,
          matchSource: 'ocr',
          rect: dummyRect
        }
      ],
      [],
      store
    );
    const woa = scored.find((c) => c.augmentId === '3081')!;
    const soul = scored.find((c) => c.augmentId === '1077')!;
    expect(woa.itemTip?.sourceTag).toBe('实测对照');
    expect(soul.itemTip?.kind).toBe('pivot');
  });

  it('merges picked augment item advice prioritizing 实测对照 and caps distinct items at 3', () => {
    const picks: PickedAugmentEntry[] = [
      { augmentId: '1225', name: '双刀流', rarity: 'gold', source: 'cursor', pickedAtLevel: 3 },
      { augmentId: '3058', name: '嗡嗡怪兽', rarity: 'prismatic', source: 'cursor', pickedAtLevel: 7 },
      { augmentId: '3081', name: '命运之武器', rarity: 'gold', source: 'chat', pickedAtLevel: 11 }
    ];
    const merged = getMergedPickedItemAdvice(157, picks, store);
    expect(merged).not.toBeNull();
    expect(merged!.sourceTag).toBe('实测对照');
    expect(merged!.items.length).toBeLessThanOrEqual(3);
    const uniqueNames = new Set(merged!.items.map((it) => it.name));
    expect(uniqueNames.size).toBe(merged!.items.length);
  });

  it('returns null when no hero or picked augments are provided', () => {
    expect(getMergedPickedItemAdvice(0, [], store)).toBeNull();
    expect(getMergedPickedItemAdvice(157, [], store)).toBeNull();
  });
});
