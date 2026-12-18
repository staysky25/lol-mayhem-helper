import type {
  AugmentItemTip,
  AugmentItemTipItem,
  PickedAugmentEntry
} from '@shared/types';
import type { MayhemDataStore } from './dataSyncService';

export type HeroItemArchetype =
  | 'tank'
  | 'bruiser'
  | 'crit'
  | 'onhit'
  | 'ap_burn'
  | 'ap_burst'
  | 'enchanter'
  | 'assassin'
  | 'other';

export interface HeroItemProfile {
  archetype: HeroItemArchetype;
  naturalHeartsteel: boolean;
  topItems: string[];
}

function shortItemName(name: string): string {
  const map: Record<string, string> = {
    '育恩塔尔荒野箭': '育恩塔尔',
    '破败王者之刃': '破败',
    '鬼索的狂暴之刃': '羊刀',
    '兰德里的折磨': '兰德里',
    '黯炎火炬': '黑火炬',
    '巨型九头蛇': '巨九',
    '贪欲九头蛇': '贪九',
    '死亡之舞': '死舞',
    '振奋盔甲': '振奋',
    '无终恨意': '无终恨意',
    '狂徒铠甲': '狂徒',
    '多米尼克领主的致意': '多米尼克',
    '海妖杀手': '海妖',
    '无尽之刃': '无尽',
    '饮血剑': '饮血',
    '日炎圣盾': '日炎',
    '璀璨回响': '璀璨',
    '时光之杖': '时光',
    '大天使之杖': '大天使'
  };
  return map[name] ?? name;
}

export function inferHeroItemProfile(
  championId: number,
  store: MayhemDataStore
): HeroItemProfile {
  const builds = store.coreBuilds[String(championId)] ?? [];
  const typeCounts: Record<string, number> = {};
  const itemCounts: Record<string, number> = {};
  let totalPick = 0;

  for (const b of builds) {
    const w = b.pick || 0.1;
    totalPick += w;
    for (const iid of b.items) {
      itemCounts[iid] = (itemCounts[iid] ?? 0) + w;
      const meta = store.itemMeta[iid];
      if (!meta) continue;
      for (const t of meta.types) {
        typeCounts[t] = (typeCounts[t] ?? 0) + w;
      }
    }
  }

  const denom = Math.max(0.01, totalPick);
  const score = (t: string) => (typeCounts[t] ?? 0) / denom;
  const topItems = Object.entries(itemCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id]) => id);
  const naturalHeartsteel = topItems.includes('3084');

  const hp = score('Health');
  const ad = score('Damage');
  const ap = score('SpellDamage');
  const crit = score('CriticalStrike');
  const aspd = score('AttackSpeed');
  const onHit = score('OnHit');
  const armorPen = score('ArmorPenetration');
  const magicPen = score('MagicPenetration');
  const manaRegen = score('ManaRegen');

  let archetype: HeroItemArchetype = 'other';
  if (manaRegen >= 1.5) archetype = 'enchanter';
  else if (hp >= 1.8 && ad < 0.8 && ap < 1.8) archetype = 'tank';
  else if (crit >= 1.5 && crit >= ap) archetype = 'crit';
  else if (aspd >= 1.0 && onHit >= 1.0 && ad >= 1.0) archetype = 'onhit';
  else if (crit >= 1.0 && ad >= 1.8 && ap < 1.2) archetype = 'crit';
  else if (hp >= 0.8 && ad >= 0.8 && ap < 1.2) archetype = 'bruiser';
  else if (ad >= 1.5 && armorPen >= 1.0 && crit < 1.5) archetype = 'assassin';
  else if (ap >= 1.5 && hp >= 0.8 && magicPen < 0.7) archetype = 'ap_burn';
  else if (ap >= 1.5) archetype = 'ap_burst';
  else if (hp >= 1.2 && ad < 0.8) archetype = 'tank';
  else if (crit >= 0.6 && ad >= 1.0) archetype = 'crit';
  else if (aspd >= 0.6 && onHit >= 0.5) archetype = 'onhit';
  else if (hp >= 0.5 && ad >= 0.8) archetype = 'bruiser';
  else if (ad >= 0.8 && armorPen >= 0.4) archetype = 'assassin';
  else if (ap >= 0.8) archetype = 'ap_burst';

  return { archetype, naturalHeartsteel, topItems };
}

function buildCompactText(items: AugmentItemTipItem[], avoid?: string): string {
  const parts: string[] = [];
  if (items.length > 0) {
    parts.push(
      items
        .slice(0, 2)
        .map((it) =>
          it.delta !== undefined
            ? `${shortItemName(it.name)}+${(it.delta * 100).toFixed(1)}%`
            : shortItemName(it.name)
        )
        .join('·')
    );
  }
  if (avoid) {
    parts.push(avoid);
  }
  return parts.join(' | ');
}

function validItem(id: string, store: MayhemDataStore): boolean {
  return Boolean(store.itemMeta[id]);
}

function mkItem(id: string, fallbackName: string, label: string, store: MayhemDataStore): AugmentItemTipItem {
  return {
    itemId: id,
    name: store.itemMeta[id]?.name ?? fallbackName,
    label
  };
}

/**
 * Computes a data-verified item synergy/stop-loss/avoidance hint for a single augment on a hero.
 * Priority: real control-group deltas (`hero_augment_items.json`) > backtested whitelist rules.
 */
export function getAugmentItemTip(
  championId: number,
  augmentId: string,
  pickedAugments: PickedAugmentEntry[],
  store: MayhemDataStore
): AugmentItemTip | null {
  const pickedIds = new Set(pickedAugments.map((p) => p.augmentId));
  const hasSoulSiphon = pickedIds.has('1077') || augmentId === '1077';
  const profile = inferHeroItemProfile(championId, store);

  // 1. Real control-group stats (currently covers 3081:命运之武器 across all 173 heroes)
  const haiEntry = store.heroAugmentItems[String(championId)]?.[augmentId];
  if (haiEntry && Array.isArray(haiEntry.items) && haiEntry.items.length > 0) {
    const scored = haiEntry.items
      .filter(
        (it) =>
          !it.low_sample &&
          it.games >= 100 &&
          it.control &&
          it.control.games >= 100 &&
          validItem(String(it.item), store)
      )
      .map((it) => {
        const wr = it.wins / it.games;
        const cwr = it.control!.wins / it.control!.games;
        return {
          itemId: String(it.item),
          name: it.name,
          delta: wr - cwr
        };
      })
      .filter((x) => x.delta >= 0.004)
      .sort((a, b) => b.delta - a.delta)
      .slice(0, 2);

    if (scored.length > 0) {
      const items: AugmentItemTipItem[] = scored.map((s) => ({
        itemId: s.itemId,
        name: s.name,
        label: `+${(s.delta * 100).toFixed(1)}%`,
        delta: s.delta
      }));
      const avoid = hasSoulSiphon && scored.some((s) => s.itemId === '3124') ? '禁羊刀' : undefined;
      return {
        kind: 'good',
        badge: '推荐补',
        sourceTag: '实测对照',
        items,
        avoid,
        compactText: `配 ${buildCompactText(items, avoid)}`
      };
    }
  }

  // 2. Backtested whitelist rules (verified against Patch 16.24 15.6M-match snapshot & public data)
  switch (augmentId) {
    case '1152': {
      // 钢化你心: tank/bruiser god-tier, non-tank trap (-15% on Ryze)
      if (profile.naturalHeartsteel || profile.archetype === 'tank' || profile.archetype === 'bruiser') {
        const items = [
          mkItem('3084', '心之钢', '核心', store),
          mkItem('2501', '霸王血铠', '质变', store),
          mkItem('3083', '狂徒铠甲', '联动', store)
        ].filter((it) => !it.itemId || validItem(it.itemId, store));
        return {
          kind: 'good',
          badge: '推荐补',
          sourceTag: '高胜率核心',
          items,
          compactText: `配 ${buildCompactText(items)}`
        };
      }
      return {
        kind: 'warn',
        badge: '避雷',
        sourceTag: '非坦克陷阱',
        items: [],
        avoid: '勿强补心之钢',
        compactText: '避雷 · 非坦克勿强补心之钢'
      };
    }

    case '1319': {
      // 升级：献祭 (21/22 tanks positive +2.51%)
      const items = [
        mkItem('3068', '日炎圣盾', '核心', store),
        mkItem('6664', '璀璨回响', '魔抗', store)
      ].filter((it) => !it.itemId || validItem(it.itemId, store));
      return {
        kind: 'good',
        badge: '推荐补',
        sourceTag: '强势升级',
        items,
        compactText: `配 ${buildCompactText(items)}`
      };
    }

    case '1041': {
      // 歌利亚巨人
      if (profile.archetype === 'tank' || profile.archetype === 'bruiser') {
        const items = [
          mkItem('3084', '心之钢', '核心', store),
          mkItem('2501', '霸王血铠', '血转攻', store),
          mkItem('3748', '巨型九头蛇', '联动', store)
        ].filter((it) => !it.itemId || validItem(it.itemId, store));
        return {
          kind: 'good',
          badge: '推荐补',
          sourceTag: '体型联动',
          items,
          compactText: `配 ${buildCompactText(items)}`
        };
      }
      return null;
    }

    case '3131': {
      // 屹立不倒 (crit 27/29 positive +3.07%)
      if (
        profile.archetype === 'crit' ||
        profile.archetype === 'onhit' ||
        profile.archetype === 'bruiser' ||
        profile.archetype === 'assassin'
      ) {
        const items = [
          mkItem('6333', '死亡之舞', '防秒', store),
          mkItem('3072', '饮血剑', '续航', store)
        ].filter((it) => !it.itemId || validItem(it.itemId, store));
        return {
          kind: 'good',
          badge: '推荐补',
          sourceTag: '残血反打',
          items,
          compactText: `配 ${buildCompactText(items)}`
        };
      }
      return null;
    }

    case '1225': {
      // 双刀流 (marksmen +1.55%)
      const items = [
        mkItem('3153', '破败王者之刃', '核心', store),
        mkItem('3302', '界弓', '穿透', store),
        mkItem('6672', '海妖杀手', '攻速', store)
      ].filter((it) => !it.itemId || validItem(it.itemId, store));
      const avoid = hasSoulSiphon ? '禁羊刀' : undefined;
      return {
        kind: 'good',
        badge: '推荐补',
        sourceTag: '双箭特效',
        items,
        avoid,
        compactText: `配 ${buildCompactText(items, avoid)}`
      };
    }

    case '1077': {
      // 灵魂虹吸 (crit +0.97%, skips BT & forbids Guinsoo)
      if (profile.archetype === 'crit' || profile.archetype === 'assassin') {
        const items = [mkItem('3031', '无尽之刃', '早出伤害', store)].filter(
          (it) => !it.itemId || validItem(it.itemId, store)
        );
        return {
          kind: 'pivot',
          badge: '改思路',
          sourceTag: '省格加速',
          items,
          avoid: '可省饮血 · 禁羊刀',
          compactText: '省饮血早出伤害 | 禁羊刀'
        };
      }
      return {
        kind: 'warn',
        badge: '避雷',
        sourceTag: '非暴击低效',
        items: [],
        avoid: '禁羊刀',
        compactText: '避雷 · 非暴击收益低'
      };
    }

    case '3129': {
      // 吸元秘术 (tanks 22/22 positive +1.96%)
      if (profile.archetype === 'tank' || profile.archetype === 'bruiser') {
        const items = [
          mkItem('3065', '振奋盔甲', '放大续航', store),
          mkItem('2502', '无终恨意', '持续回血', store)
        ].filter((it) => !it.itemId || validItem(it.itemId, store));
        return {
          kind: 'good',
          badge: '推荐补',
          sourceTag: '续航联动',
          items,
          compactText: `配 ${buildCompactText(items)}`
        };
      }
      return null;
    }

    case '1045': {
      // 炼狱导管 (Brand 55.05% +5.40%)
      if (profile.archetype === 'ap_burn' || profile.archetype === 'ap_burst') {
        const items = [
          mkItem('6653', '兰德里的折磨', '核弹', store),
          mkItem('2503', '黯炎火炬', '灼烧', store)
        ].filter((it) => !it.itemId || validItem(it.itemId, store));
        return {
          kind: 'good',
          badge: '推荐补',
          sourceTag: '高频减CD',
          items,
          compactText: `配 ${buildCompactText(items)}`
        };
      }
      return null;
    }

    case '1048': {
      // 珠光护手 (burn mages 0/24 negative -2.90%!)
      if (profile.archetype === 'ap_burn') {
        const items = [mkItem('4645', '影焰', '残血双暴', store)].filter(
          (it) => !it.itemId || validItem(it.itemId, store)
        );
        return {
          kind: 'pivot',
          badge: '改思路',
          sourceTag: '灼烧偏低',
          items,
          avoid: '勿强转无尽',
          compactText: '若选补影焰 | 灼烧收益偏低'
        };
      }
      if (profile.archetype === 'ap_burst' || profile.archetype === 'crit') {
        const items = [
          mkItem('4645', '影焰', '双暴', store),
          mkItem('3031', '无尽之刃', '爆伤', store)
        ].filter((it) => !it.itemId || validItem(it.itemId, store));
        return {
          kind: 'pivot',
          badge: '改思路',
          sourceTag: '技能暴击',
          items,
          compactText: `配 ${buildCompactText(items)}`
        };
      }
      return null;
    }

    case '3058': {
      // 嗡嗡怪兽 (global -4.93% trap -> stop-loss on-hit build only!)
      const items = [
        mkItem('3153', '破败王者之刃', '必出', store),
        mkItem('3124', '鬼索的狂暴之刃', '核心', store),
        mkItem('3302', '界弓', '穿透', store)
      ].filter((it) => !it.itemId || validItem(it.itemId, store));
      return {
        kind: 'pivot',
        badge: '改思路',
        sourceTag: '止损规则',
        items,
        avoid: '禁无尽 / 饮血',
        compactText: '止损: 破败·羊刀 | 禁无尽'
      };
    }

    case '2143': {
      // 升级：焚天 (0 positive across all classes -4.08%)
      return {
        kind: 'warn',
        badge: '避雷',
        sourceTag: '全职业-4.1%',
        items: [],
        avoid: '勿强锁焚天',
        compactText: '避雷 · 升级焚天实测负收益'
      };
    }

    case '2140': {
      // 升级：贪欲九头蛇 (-1.65% global)
      if (profile.archetype !== 'onhit' && profile.archetype !== 'assassin') {
        return {
          kind: 'warn',
          badge: '避雷',
          sourceTag: '机会成本高',
          items: [],
          avoid: '勿强换核心格',
          compactText: '避雷 · 勿强换核心槽位'
        };
      }
      return null;
    }

    case '1320': {
      // 升级：收集者 (-1.49% global)
      if (!profile.topItems.includes('6676')) {
        return {
          kind: 'warn',
          badge: '避雷',
          sourceTag: '实测-1.5%',
          items: [],
          avoid: '非常规勿强出收集者',
          compactText: '避雷 · 非常规勿强出收集者'
        };
      }
      return null;
    }

    case '1336': {
      // 升级：无尽之刃 (-1.28% global)
      if (profile.archetype === 'crit' || profile.topItems.includes('3031')) {
        const items = [mkItem('3031', '无尽之刃', '核心', store)];
        return {
          kind: 'pivot',
          badge: '改思路',
          sourceTag: '暴击才选',
          items,
          compactText: '仅暴击流补无尽'
        };
      }
      return {
        kind: 'warn',
        badge: '避雷',
        sourceTag: '非暴击负收益',
        items: [],
        avoid: '非暴击勿强追无尽',
        compactText: '避雷 · 非暴击勿强出无尽'
      };
    }

    case '3150': {
      // 升级：风暴狂涌 (burst mages +0.58%)
      if (profile.archetype === 'ap_burst') {
        const items = [mkItem('4646', '风暴狂涌', '爆发', store)];
        return {
          kind: 'good',
          badge: '推荐补',
          sourceTag: '爆发适配',
          items,
          compactText: `配 ${buildCompactText(items)}`
        };
      }
      return null;
    }

    default:
      return null;
  }
}

/**
 * Combines item hints across all currently picked augments into one crisp strip
 * for the top-center in-game pill and the Control Panel card.
 */
export function getMergedPickedItemAdvice(
  championId: number,
  pickedAugments: PickedAugmentEntry[],
  store: MayhemDataStore
): AugmentItemTip | null {
  if (championId <= 0 || pickedAugments.length === 0) return null;

  const tips: Array<{ priority: number; tip: AugmentItemTip }> = [];
  for (const p of pickedAugments) {
    const tip = getAugmentItemTip(championId, p.augmentId, pickedAugments, store);
    if (!tip) continue;
    const priority =
      tip.sourceTag === '实测对照'
        ? 4
        : tip.kind === 'warn'
          ? 3
          : tip.kind === 'pivot'
            ? 2
            : 1;
    tips.push({ priority, tip });
  }

  if (tips.length === 0) return null;
  tips.sort((a, b) => b.priority - a.priority);
  const top = tips[0].tip;

  // Merge up to 3 distinct recommended items & first avoidance warning
  const seenItemNames = new Set<string>();
  const mergedItems: AugmentItemTipItem[] = [];
  let avoid: string | undefined = top.avoid;

  for (const { tip } of tips) {
    for (const it of tip.items) {
      if (mergedItems.length >= 3) break;
      if (!seenItemNames.has(it.name)) {
        seenItemNames.add(it.name);
        mergedItems.push(it);
      }
    }
    if (!avoid && tip.avoid) {
      avoid = tip.avoid;
    }
  }

  return {
    kind: top.kind,
    badge: top.badge,
    sourceTag: top.sourceTag,
    items: mergedItems,
    avoid,
    compactText: buildCompactText(mergedItems, avoid)
  };
}
