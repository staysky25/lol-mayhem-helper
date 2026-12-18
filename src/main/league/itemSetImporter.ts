import * as fs from 'fs';
import * as path from 'path';
import type { MayhemDataStore } from '../data/dataSyncService';
import { generateBuildArchetypeLabel } from '../data/playstyleGen';
import {
  analyzeEnemyComp,
  buildAramStarterBlock,
  buildEnemyCounterBlock,
  classifyChampionCombatClass
} from './enemyCounterEngine';
import type { LcuClient, LcuCurrentSummoner } from './lcuClient';

export const HELPER_ITEMSET_UID = 'lol-mayhem-helper-auto';

export interface LcuItemSetBlock {
  type: string;
  items: Array<{ id: string; count: number }>;
}

export interface LcuItemSet {
  uid: string;
  title: string;
  associatedChampions: number[];
  associatedMaps: number[];
  map: string;
  mode: string;
  type: string;
  sortrank: number;
  blocks: LcuItemSetBlock[];
}

function pct(val: number): string {
  return `${(val * 100).toFixed(1)}%`;
}

/**
 * Builds ONE consolidated ItemSet containing:
 * 1) Class-appropriate ARAM 1400g starter & boots block
 * 2) Up to 3 core builds with winrates & pickrates
 * 3) Dynamic enemy-comp counter block tailored to enemy AP/AD/heal/tank/shield/CC
 */
export function buildConsolidatedItemSet(
  championId: number,
  store: MayhemDataStore,
  enemyChampionIds: number[] = []
): LcuItemSet {
  const champKey = String(championId);
  const hero = store.heroes[champKey];
  const heroName = hero?.name ?? `英雄#${championId}`;
  const builds = [...(store.coreBuilds[champKey] ?? [])].sort(
    (a, b) => b.win * 0.65 + b.pick * 0.35 - (a.win * 0.65 + a.pick * 0.35)
  );

  const heroClass = classifyChampionCombatClass(championId, store);
  const enemyProfile =
    enemyChampionIds.length > 0 ? analyzeEnemyComp(enemyChampionIds, store) : null;

  const blocks: LcuItemSetBlock[] = [];

  // 1. ARAM Howling Abyss 1400g starter & enemy-aware boot recommendation
  blocks.push(buildAramStarterBlock(championId, heroClass, enemyProfile, store));

  // 2. Up to 3 distinct core builds with winrates & pickrates
  const icons = ['★ 流派1', '◆ 流派2', '◇ 流派3'];
  const selectedBuilds = builds.slice(0, 3);
  selectedBuilds.forEach((b, idx) => {
    const label = generateBuildArchetypeLabel(b.items, store);
    blocks.push({
      type: `${icons[idx]}: ${label} | 胜率 ${pct(b.win)} · 登场 ${pct(b.pick)}`,
      items: b.items.map((id) => ({ id: String(id), count: 1 }))
    });
  });

  // 3. Dynamic enemy-composition counter items block
  blocks.push(buildEnemyCounterBlock(heroClass, enemyProfile, store));

  return {
    uid: HELPER_ITEMSET_UID,
    title: `[海斗助手] ${heroName} · 出门装/核心/针对装 (${store.patch})`,
    associatedChampions: [championId],
    associatedMaps: [12],
    map: 'HA',
    mode: 'any',
    type: 'custom',
    sortrank: 0,
    blocks
  };
}

export async function importConsolidatedItemSet(params: {
  lcu: LcuClient;
  championId: number;
  store: MayhemDataStore;
  enemyChampionIds?: number[];
  lolInstallDir?: string | null;
}): Promise<{ ok: boolean; method: 'lcu' | 'file' | 'failed'; error?: string }> {
  if (params.championId <= 0) return { ok: false, method: 'failed', error: 'Invalid championId' };

  const itemSet = buildConsolidatedItemSet(
    params.championId,
    params.store,
    params.enemyChampionIds ?? []
  );

  // 1. Primary: LCU Item Sets API (replaces only our dedicated uid)
  try {
    const summoner = await params.lcu.get<LcuCurrentSummoner>('/lol-summoner/v1/current-summoner');
    if (summoner?.summonerId) {
      const existing = await params.lcu.get<{ itemSets?: LcuItemSet[]; accountId?: number }>(
        `/lol-item-sets/v1/item-sets/${summoner.summonerId}/sets`
      );
      const filtered = (existing?.itemSets ?? []).filter((s) => s.uid !== HELPER_ITEMSET_UID);
      await params.lcu.put(`/lol-item-sets/v1/item-sets/${summoner.summonerId}/sets`, {
        accountId: existing?.accountId ?? summoner.summonerId,
        itemSets: [itemSet, ...filtered]
      });
      return { ok: true, method: 'lcu' };
    }
  } catch {
    // Fall back to local Recommended JSON file
  }

  // 2. Fallback: write UTF-8 Recommended JSON into Game Config directory
  if (params.lolInstallDir) {
    try {
      const gameRoot = params.lolInstallDir.toLowerCase().endsWith('leagueclient')
        ? path.join(path.dirname(params.lolInstallDir), 'Game')
        : path.join(params.lolInstallDir, 'Game');
      const recDir = path.join(gameRoot, 'Config', 'Champions', String(params.championId), 'Recommended');
      fs.mkdirSync(recDir, { recursive: true });
      fs.writeFileSync(
        path.join(recDir, `MayhemHelper_${params.championId}.json`),
        JSON.stringify(itemSet, null, 2),
        'utf8'
      );
      return { ok: true, method: 'file' };
    } catch (err) {
      return { ok: false, method: 'failed', error: String(err) };
    }
  }

  return { ok: false, method: 'failed', error: 'LCU item-sets unavailable and installDir unknown' };
}
