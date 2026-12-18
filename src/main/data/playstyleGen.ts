import type { MayhemDataStore } from './dataSyncService';

function inferArchetypeFromItems(itemIds: string[], store: MayhemDataStore): string {
  const types = new Set<string>();
  const names: string[] = [];
  for (const id of itemIds) {
    const meta = store.itemMeta[id];
    if (!meta) continue;
    names.push(meta.name);
    for (const t of meta.types ?? []) types.add(t);
  }

  const joined = names.join(' ');
  if (joined.includes('兰德里的折磨') || joined.includes('卢登') || joined.includes('残疫')) {
    return '高爆发/灼烧法核流';
  }
  if (types.has('SpellDamage') && (types.has('AttackSpeed') || joined.includes('纳什'))) {
    return '法强攻速双修流';
  }
  if (types.has('SpellDamage')) {
    return 'AP 消耗爆发流';
  }
  if (types.has('CriticalStrike')) {
    return '暴击持续输出流';
  }
  if (types.has('ArmorPenetration') || joined.includes('幽梦') || joined.includes('夜之锋刃')) {
    return '穿甲 Poke 秒杀流';
  }
  if (types.has('OnHit') || types.has('AttackSpeed')) {
    return '攻速特效流';
  }
  if (types.has('Armor') || types.has('SpellBlock') || joined.includes('心之钢')) {
    return '前排坦度拉扯流';
  }
  if (joined.includes('月石') || joined.includes('流水') || joined.includes('炽热香炉')) {
    return '护盾治疗软辅流';
  }
  return '战士半肉冲阵流';
}

export function generateBuildArchetypeLabel(itemIds: string[], store: MayhemDataStore): string {
  return inferArchetypeFromItems(itemIds, store);
}

/**
 * Generates a concise Chinese playstyle summary for Champ Select cards
 * combining the champion's top core build and top-2 highest-yield augments.
 */
export function generateChampionPlaystyle(championId: number, store: MayhemDataStore): string {
  const key = String(championId);
  const builds = store.coreBuilds[key] ?? [];
  const topBuild = [...builds].sort((a, b) => b.win * 0.6 + b.pick * 0.4 - (a.win * 0.6 + a.pick * 0.4))[0];
  const heroStats = store.heroes[key];
  const heroWr = heroStats?.win_rate ?? 0.5;

  const archetype = topBuild ? inferArchetypeFromItems(topBuild.items, store) : '海克斯主流打法';
  const coreNames = topBuild
    ? topBuild.items
        .slice(0, 2)
        .map((id) => store.itemMeta[id]?.name)
        .filter((n): n is string => Boolean(n))
    : [];

  const augMap = store.heroAugments[key] ?? {};
  const topAugs = Object.entries(augMap)
    .filter(([, stats]) => !stats.low_sample && stats.games >= 300)
    .sort((a, b) => b[1].win_rate - heroWr - (a[1].win_rate - heroWr))
    .slice(0, 2)
    .map(([augId]) => store.augments[augId]?.name)
    .filter((n): n is string => Boolean(n));

  const itemPart = coreNames.length ? `核心${coreNames.join('+')}` : '';
  const augPart = topAugs.length ? `优选[${topAugs.join(']/[')}]` : '';

  return [archetype, itemPart, augPart].filter(Boolean).join(' · ');
}
