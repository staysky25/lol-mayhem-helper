import type { MayhemDataStore } from '../data/dataSyncService';
import type { LcuItemSetBlock } from './itemSetImporter';

export type HeroCombatClass =
  | 'tank'
  | 'ap_mage'
  | 'ad_crit'
  | 'ad_bruiser'
  | 'ad_assassin'
  | 'enchanter';

export interface EnemyCompProfile {
  enemyCount: number;
  apCount: number;
  adCount: number;
  tankCount: number;
  healCount: number;
  shieldCount: number;
  hardCcCount: number;
  critCount: number;
  heavyAp: boolean;
  heavyAd: boolean;
  heavyTank: boolean;
  heavyHeal: boolean;
  heavyShield: boolean;
  heavyCc: boolean;
  summaryTags: string[];
}

const ENCHANTER_ITEM_IDS = new Set(['6617', '3504', '3107', '6616', '2526', '2065', '3222']);

// Verified ARAM: Mayhem heavy-sustain / heavy-healing champions (triggering Grievous Wounds)
const HEALER_CHAMP_IDS = new Set([
  8, 16, 19, 24, 36, 48, 50, 56, 77, 82, 83, 86, 102, 114, 120, 121, 141, 154, 164, 200, 223,
  234, 235, 246, 266, 267, 350, 360, 412, 420, 421, 516, 517, 518, 526, 777, 875, 887, 895,
  897, 902, 950
]);

// High-tankiness frontline champions that scale rapidly into high HP/resistances in ARAM
const MEGA_TANK_CHAMP_IDS = new Set([
  12, 31, 32, 33, 36, 48, 53, 54, 57, 75, 78, 79, 86, 89, 106, 111, 113, 154, 201, 223, 412,
  420, 516, 526, 875, 897, 14
]);

// High-shield champions (triggering Serpent's Fang / Shadowflame)
const SHIELD_CHAMP_IDS = new Set([
  1, 12, 23, 27, 37, 40, 43, 53, 57, 64, 72, 74, 80, 82, 85, 89, 92, 98, 99, 107, 117, 127,
  143, 147, 154, 164, 201, 223, 235, 245, 254, 267, 268, 350, 412, 429, 497, 498, 516, 517,
  526, 777, 875, 887, 895, 897, 902
]);

// High hard-CC engage/lockdown champions (triggering QSS / Tenacity / Zhonya's / Edge of Night)
const HARD_CC_CHAMP_IDS = new Set([
  1, 3, 9, 12, 17, 20, 22, 25, 31, 32, 33, 37, 41, 44, 53, 54, 57, 61, 63, 71, 72, 78, 80, 89,
  90, 99, 101, 103, 106, 111, 113, 117, 127, 134, 142, 143, 147, 154, 157, 201, 236, 240, 245,
  254, 267, 412, 432, 497, 516, 518, 526, 711, 777, 875, 876, 888, 910
]);

function pct(val: number): string {
  return `${(val * 100).toFixed(1)}%`;
}

function dedupeValidItems(ids: string[], store: MayhemDataStore): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!seen.has(id) && store.itemMeta[id]) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * Classifies a champion into a concrete ARAM combat archetype using their top core builds.
 */
export function classifyChampionCombatClass(
  championId: number,
  store: MayhemDataStore
): HeroCombatClass {
  const builds = store.coreBuilds[String(championId)] ?? [];
  const sampleItems = builds.slice(0, 2).flatMap((b) => b.items);

  let apScore = 0;
  let adScore = 0;
  let critScore = 0;
  let lethalityScore = 0;
  let tankScore = 0;
  let enchanterScore = 0;

  for (const rawId of sampleItems) {
    const id = String(rawId);
    const meta = store.itemMeta[id];
    const types = meta?.types ?? [];
    if (ENCHANTER_ITEM_IDS.has(id)) {
      enchanterScore += 2;
    }
    if (types.includes('ManaRegen') && types.includes('CooldownReduction')) {
      enchanterScore += 1;
    }
    if (types.includes('SpellDamage')) {
      apScore += 1;
    }
    if (types.includes('Damage')) {
      adScore += 1;
    }
    if (types.includes('CriticalStrike')) {
      critScore += 1;
    }
    if (types.includes('ArmorPenetration') && !types.includes('Health') && !types.includes('CriticalStrike')) {
      lethalityScore += 1;
    }
    if (types.includes('Armor') || types.includes('SpellBlock') || types.includes('HealthRegen')) {
      tankScore += 1;
    }
    if (types.includes('Health') && !types.includes('SpellDamage') && !types.includes('Damage')) {
      tankScore += 1.5;
    }
  }

  if (enchanterScore >= 2 && apScore >= 1) {
    return 'enchanter';
  }
  if (critScore >= 2) {
    return 'ad_crit';
  }
  if (tankScore >= Math.max(2, adScore + 1) && tankScore >= apScore + 1) {
    return 'tank';
  }
  if (apScore > adScore + 0.5 && critScore === 0) {
    return 'ap_mage';
  }
  if (lethalityScore >= 2 && tankScore <= 1) {
    return 'ad_assassin';
  }
  if (adScore >= 1) {
    return 'ad_bruiser';
  }
  if (MEGA_TANK_CHAMP_IDS.has(championId)) {
    return 'tank';
  }
  return apScore > 0 ? 'ap_mage' : 'ad_bruiser';
}

/**
 * Analyzes up to 5 enemy champions to produce actionable item-counter flags.
 */
export function analyzeEnemyComp(
  enemyChampionIds: number[],
  store: MayhemDataStore
): EnemyCompProfile {
  const cleanIds = enemyChampionIds.filter((id) => Number.isFinite(id) && id > 0);
  let apCount = 0;
  let adCount = 0;
  let tankCount = 0;
  let healCount = 0;
  let shieldCount = 0;
  let hardCcCount = 0;
  let critCount = 0;

  for (const cid of cleanIds) {
    const cls = classifyChampionCombatClass(cid, store);
    if (cls === 'ap_mage') {
      apCount++;
    } else if (cls === 'ad_crit') {
      adCount++;
      critCount++;
    } else if (cls === 'ad_assassin' || cls === 'ad_bruiser') {
      adCount++;
    } else if (cls === 'tank') {
      tankCount++;
    } else if (cls === 'enchanter') {
      healCount++;
      shieldCount++;
    }

    if (HEALER_CHAMP_IDS.has(cid)) healCount++;
    if (MEGA_TANK_CHAMP_IDS.has(cid) && cls !== 'tank') tankCount++;
    if (SHIELD_CHAMP_IDS.has(cid) && cls !== 'enchanter') shieldCount++;
    if (HARD_CC_CHAMP_IDS.has(cid)) hardCcCount++;
  }

  const heavyHeal = healCount >= 1;
  const heavyTank = tankCount >= 2;
  const heavyAp = apCount >= 2;
  const heavyAd = adCount >= 3 || critCount >= 2;
  const heavyShield = shieldCount >= 2;
  const heavyCc = hardCcCount >= 2;

  const summaryTags: string[] = [];
  if (heavyHeal) summaryTags.push('必出重伤');
  if (heavyTank) summaryTags.push('打肉穿透');
  if (heavyAp) summaryTags.push('补魔抗');
  if (heavyAd) summaryTags.push('补护甲');
  if (heavyShield) summaryTags.push('破盾');
  if (heavyCc) summaryTags.push('解控/水银');
  if (summaryTags.length === 0 && cleanIds.length > 0) {
    summaryTags.push('均衡对阵');
  }

  return {
    enemyCount: cleanIds.length,
    apCount,
    adCount,
    tankCount,
    healCount,
    shieldCount,
    hardCcCount,
    critCount,
    heavyAp,
    heavyAd,
    heavyTank,
    heavyHeal,
    heavyShield,
    heavyCc,
    summaryTags
  };
}

/**
 * Builds class-specific Howling Abyss (1400g) starting items + enemy-aware recommended boots.
 */
export function buildAramStarterBlock(
  championId: number,
  heroClass: HeroCombatClass,
  enemyProfile: EnemyCompProfile | null,
  store: MayhemDataStore
): LcuItemSetBlock {
  const heroWr = store.heroes[String(championId)]?.win_rate ?? 0.5;
  let starterIds: string[];
  let defaultBoot: string;

  switch (heroClass) {
    case 'tank':
      starterIds = ['2051', '1001', '2031', '2003'];
      defaultBoot = '3047';
      break;
    case 'ap_mage':
      starterIds = ['3802', '3112', '3070', '1001', '2031'];
      defaultBoot = '3020';
      break;
    case 'enchanter':
      starterIds = ['3112', '3070', '1001', '2031'];
      defaultBoot = '3158';
      break;
    case 'ad_crit':
      starterIds = ['3184', '1001', '2031', '1036'];
      defaultBoot = '3006';
      break;
    case 'ad_assassin':
      starterIds = ['3177', '3134', '1001', '2031'];
      defaultBoot = '3158';
      break;
    case 'ad_bruiser':
    default:
      starterIds = ['2051', '3184', '3177', '1001', '2031'];
      defaultBoot = '3047';
      break;
  }

  let recBoot = defaultBoot;
  if (enemyProfile && enemyProfile.enemyCount > 0) {
    if (enemyProfile.heavyAd && !enemyProfile.heavyAp) {
      recBoot = '3047'; // 铁板靴
    } else if (enemyProfile.heavyCc || (enemyProfile.heavyAp && !enemyProfile.heavyAd)) {
      recBoot = '3111'; // 水银之靴
    }
  }

  const valid = dedupeValidItems([...starterIds, recBoot], store);
  return {
    type: `【出门装】嚎哭深渊 1400金开局 & 鞋子推荐 (胜率 ${pct(heroWr)})`,
    items: valid.map((id) => ({ id, count: 1 }))
  };
}

/**
 * Builds dynamic enemy-comp counter items tailored to both our champion class
 * and the actual 5 enemy threats (heavy heal, tanks, AP, AD/crit, shields, hard CC).
 */
export function buildEnemyCounterBlock(
  heroClass: HeroCombatClass,
  enemyProfile: EnemyCompProfile | null,
  store: MayhemDataStore
): LcuItemSetBlock {
  const isMagicClass = heroClass === 'ap_mage' || heroClass === 'enchanter';
  const isTank = heroClass === 'tank';

  if (!enemyProfile || enemyProfile.enemyCount === 0) {
    const fallbackIds = isTank
      ? ['3075', '2504', '3143', '3111', '3047', '3053']
      : isMagicClass
        ? ['3916', '3165', '3135', '3157', '3102', '4645']
        : ['3123', '3033', '6695', '3156', '3153', '6333'];
    return {
      type: '【针对局势备选】重伤 / 破盾 / 穿透 / 保命',
      items: dedupeValidItems(fallbackIds, store).map((id) => ({ id, count: 1 }))
    };
  }

  const ids: string[] = [];

  if (enemyProfile.heavyHeal) {
    if (isTank) ids.push('3076', '3075');
    else if (isMagicClass) ids.push('3916', '3165');
    else ids.push('3123', '3033');
  }

  if (enemyProfile.heavyTank) {
    if (isTank) ids.push('3068', '8020');
    else if (isMagicClass) ids.push('6653', '3135');
    else if (heroClass === 'ad_crit') ids.push('3036', '3153');
    else ids.push('3071', '3153', '6694');
  }

  if (enemyProfile.heavyAp) {
    if (isTank) ids.push('2504', '4401', '3111');
    else if (isMagicClass) ids.push('3102', '3111');
    else ids.push('3156', '3111');
  }

  if (enemyProfile.heavyAd) {
    if (isTank) ids.push('3143', '3110', '3075', '3047');
    else if (isMagicClass) ids.push('3157', '3047');
    else ids.push('6333', '3047');
  }

  if (enemyProfile.heavyShield) {
    if (isMagicClass) ids.push('4645');
    else if (!isTank) ids.push('6695');
  }

  if (enemyProfile.heavyCc) {
    if (isTank) ids.push('3053', '3111');
    else if (isMagicClass) ids.push('3102', '3157', '3111');
    else ids.push('3140', '3139', '3814', '3111');
  }

  // Ensure at least 4 high-utility survival/counter items when enemy comp has few flags
  const baselineFill = isTank
    ? ['3075', '2504', '3143', '3053']
    : isMagicClass
      ? ['3157', '3135', '3102', '4645']
      : ['6333', '3156', '3033', '3814'];
  let valid = dedupeValidItems(ids, store);
  if (valid.length < 4) {
    valid = dedupeValidItems([...valid, ...baselineFill], store);
  }
  valid = valid.slice(0, 8);

  const tankNote = enemyProfile.tankCount > 0 ? `/${enemyProfile.tankCount}坦` : '';
  return {
    type: `【针对对面阵容】${enemyProfile.summaryTags.join(' · ')} (敌方 ${enemyProfile.apCount}AP/${enemyProfile.adCount}AD${tankNote})`,
    items: valid.map((id) => ({ id, count: 1 }))
  };
}
