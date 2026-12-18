import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { DataSyncService } from '../src/main/data/dataSyncService';
import { classifyChampionCombatClass } from '../src/main/league/enemyCounterEngine';
import { buildConsolidatedItemSet, HELPER_ITEMSET_UID } from '../src/main/league/itemSetImporter';
import { chooseBestSpellsForChampion } from '../src/main/league/spellImporter';

const dataService = new DataSyncService({
  snapshotDir: path.resolve(__dirname, '../resources/data/snapshot'),
  cacheDir: path.resolve(__dirname, '../.vitest-cache'),
  rulesPath: path.resolve(__dirname, '../resources/data/synergy_rules.json')
});
const store = dataService.loadLocalSnapshot('normal');

describe('itemSet & spell importer', () => {
  it('builds class-specific ARAM starters and validates all emitted items against snapshot', () => {
    expect(classifyChampionCombatClass(36, store)).toBe('tank');
    expect(classifyChampionCombatClass(111, store)).toBe('tank');
    expect(classifyChampionCombatClass(99, store)).toBe('ap_mage');
    expect(classifyChampionCombatClass(157, store)).toBe('ad_crit');
    expect(classifyChampionCombatClass(238, store)).toBe('ad_assassin');
    expect(classifyChampionCombatClass(117, store)).toBe('enchanter');

    const tankSet = buildConsolidatedItemSet(111, store);
    expect(tankSet.blocks[0].type).toContain('【出门装】');
    expect(tankSet.blocks[0].items.map((i) => i.id)).toContain('2051'); // 守护者号角
    expect(tankSet.blocks[0].items.map((i) => i.id)).not.toContain('3112');

    const mageSet = buildConsolidatedItemSet(99, store);
    expect(mageSet.blocks[0].items.map((i) => i.id)).toContain('3802'); // 遗失的章节

    const yasuoSet = buildConsolidatedItemSet(157, store);
    expect(yasuoSet.blocks[0].items.map((i) => i.id)).toContain('3184'); // 守护者战锤

    for (const champId of [10, 36, 99, 111, 114, 117, 157, 238, 875]) {
      const set = buildConsolidatedItemSet(champId, store, [238, 30, 53, 36, 245]);
      expect(set.uid).toBe(HELPER_ITEMSET_UID);
      expect(set.associatedChampions).toEqual([champId]);
      expect(set.associatedMaps).toEqual([12]);
      expect(set.blocks.length).toBeGreaterThanOrEqual(4);
      for (const blk of set.blocks) {
        for (const item of blk.items) {
          expect(store.itemMeta[item.id]).toBeDefined();
          expect(item.id).not.toBe('3026'); // Guardian Angel is removed in ARAM
        }
      }
    }
  });

  it('builds dynamic enemy-comp counter blocks tailored to live 5v5 threats', () => {
    // Live comp: [238 Zed, 30 Karthus, 53 Blitz, 36 Mundo, 245 Ekko] vs Yasuo (157)
    const yasuoVsMixed = buildConsolidatedItemSet(157, store, [238, 30, 53, 36, 245]);
    const counterBlock = yasuoVsMixed.blocks[yasuoVsMixed.blocks.length - 1];
    expect(counterBlock.type).toContain('【针对对面阵容】');
    expect(counterBlock.type).toContain('重伤');
    expect(counterBlock.type).toContain('打肉');
    expect(counterBlock.type).toContain('魔抗');
    const itemIds = counterBlock.items.map((i) => i.id);
    expect(itemIds.some((id) => id === '3123' || id === '3033')).toBe(true); // 重伤
    expect(itemIds).toContain('3156'); // 饮魔刀
    expect(itemIds.some((id) => id === '3153' || id === '3036')).toBe(true); // 打肉

    // All-AD + double enchanter shields [157 Yasuo, 238 Zed, 114 Fiora, 117 Lulu, 43 Karma] vs Lux (99)
    const luxVsAdShield = buildConsolidatedItemSet(99, store, [157, 238, 114, 117, 43]);
    const luxCounter = luxVsAdShield.blocks[luxVsAdShield.blocks.length - 1];
    expect(luxCounter.type).toContain('【针对对面阵容】');
    expect(luxCounter.type).toContain('护甲');
    expect(luxCounter.type).toContain('破盾');
    const luxIds = luxCounter.items.map((i) => i.id);
    expect(luxIds).toContain('3157'); // 中娅沙漏
    expect(luxIds).toContain('3047'); // 铁板靴
    expect(luxIds).toContain('4645'); // 影焰
  });

  it('places Flash on user-preferred D or F slot', () => {
    const onF = chooseBestSpellsForChampion(10, 'F', store);
    const onD = chooseBestSpellsForChampion(10, 'D', store);
    expect(onF).not.toBeNull();
    expect(onD).not.toBeNull();
    expect(onF!.spell2Id).toBe(4);
    expect(onD!.spell1Id).toBe(4);
  });
});
