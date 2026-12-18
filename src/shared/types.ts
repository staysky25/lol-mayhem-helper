export type TierGrade = 'S+' | 'S' | 'A' | 'B' | 'C';
export type AugmentRarity = 'silver' | 'gold' | 'prismatic';
export type MmrBand = 'normal' | 'casual' | 'mid' | 'high' | 'top';
export type FlashKey = 'D' | 'F';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RawAugment {
  name: string;
  rarity: AugmentRarity;
}

export interface RawHeroStats {
  name: string;
  title: string;
  games: number;
  wins: number;
  win_rate: number;
  pick_rate: number;
  rank: number;
  low_sample: boolean;
}

export interface RawHeroAugment {
  games: number;
  wins: number;
  win_rate: number;
  low_sample: boolean;
}

export interface RawCoreBuild {
  items: string[];
  ordered: boolean;
  games: number;
  wins: number;
  win: number;
  pick: number;
}

export interface RawSpellCombo {
  games: number;
  wins: number;
  win_rate: number;
  low_sample: boolean;
}

export interface RawItemMeta {
  name: string;
  icon: string;
  category: string;
  total: number;
  types: string[];
  into?: string[];
}

export interface RawHeroAugmentItemEntry {
  item: string;
  name: string;
  games: number;
  wins: number;
  low_sample: boolean;
  style?: string;
  style_holders?: number;
  control?: {
    games: number;
    wins: number;
  };
}

export interface RawHeroAugmentItems {
  baseline?: { games: number; wins: number };
  items: RawHeroAugmentItemEntry[];
  source?: string;
  total?: number;
}

export type ItemAdviceKind = 'good' | 'pivot' | 'warn';

export interface AugmentItemTipItem {
  itemId?: string;
  name: string;
  label: string;
  delta?: number;
}

export interface AugmentItemTip {
  kind: ItemAdviceKind;
  badge: string;
  sourceTag: string;
  items: AugmentItemTipItem[];
  avoid?: string;
  compactText: string;
}

export interface LatestManifest {
  patch: string;
  seq: number;
  mode: string;
  snapshot_at: string;
  path: string;
  files: Record<string, { sha256: string; size: number }>;
}

export interface SynergyRulePair {
  a: string;
  b: string;
  delta: number;
  reason: string;
}

export interface SynergyTagRule {
  tagA: string;
  tagB: string;
  delta: number;
  reason: string;
}

export interface TransmuteConfig {
  expectedCount: number;
  tier: 'gold' | 'prismatic' | 'any';
  label: string;
}

export interface SynergyRuleset {
  schemaVersion: number;
  transmuteMap: Record<string, TransmuteConfig>;
  archetypeLabels?: Record<string, string>;
  diminishingTags?: string[];
  augmentTags: Record<string, string[]>;
  pairRules: SynergyRulePair[];
  tagMatrix: SynergyTagRule[];
}

export interface LayoutCalibration {
  cardOffsetYRatio: number;
  chatOffsetXRatio: number;
  chatOffsetYRatio: number;
  chatWidthRatio: number;
  chatHeightRatio: number;
}

export interface AppSettings {
  autoImportSpells: boolean;
  flashKey: FlashKey;
  autoImportItemSets: boolean;
  mmrBand: MmrBand;
  excludeFromCapture: boolean;
  showInStandardAram: boolean;
  enableChatWatcher: boolean;
  ocrThreads: number;
  calibration: LayoutCalibration;
}

export interface ChampCardRecommendation {
  slotIndex: number;
  championId: number;
  name: string;
  title: string;
  tier: TierGrade;
  winRate: number;
  pickRate: number;
  rank: number;
  playstyle: string;
  rect: Rect;
}

export interface BenchChampBadge {
  slotIndex: number;
  championId: number;
  name: string;
  tier: TierGrade;
  winRate: number;
  rect: Rect;
}

export interface TeammateChampBadge {
  slotIndex: number;
  cellId: number;
  championId: number;
  name: string;
  tier: TierGrade;
  winRate: number;
  isLocalPlayer: boolean;
  rect: Rect;
}

export interface ChampSelectOverlayState {
  visible: boolean;
  viewportOrigin?: { x: number; y: number };
  queueId: number;
  localChampionId: number;
  spellToast: string | null;
  cards: ChampCardRecommendation[];
  benchBadges: BenchChampBadge[];
  teammateBadges?: TeammateChampBadge[];
  calibrationMode: boolean;
}

export interface SynergyNote {
  delta: number;
  reason: string;
}

export interface AugmentRecommendation {
  slotIndex: number;
  augmentId: string;
  name: string;
  rarity: AugmentRarity;
  tier: TierGrade;
  baseWinRate: number;
  baseYield: number;
  synergyLift: number;
  totalYield: number;
  estimatedWinRate: number;
  lowSample: boolean;
  isBestPick: boolean;
  matchConfidence: number;
  matchSource: 'ocr' | 'icon' | 'manual';
  synergyNotes: SynergyNote[];
  itemTip?: AugmentItemTip | null;
  rect: Rect;
}

export interface PickedAugmentEntry {
  augmentId: string;
  name: string;
  rarity: AugmentRarity;
  source: 'cursor' | 'chat' | 'transmute' | 'manual';
  transmutedFromId?: string;
  transmutedFromName?: string;
  pickedAtLevel: number;
  isBonusTransmuteSecond?: boolean;
}

export interface GameOverlayState {
  visible: boolean;
  viewportOrigin?: { x: number; y: number };
  championId: number;
  championName: string;
  level: number;
  isDead: boolean;
  calibrationMode: boolean;
  chatVerifyActive: boolean;
  cards: AugmentRecommendation[];
  pendingSlotRects?: Array<{ slotIndex: number; rect: Rect }>;
  pickedAugments: PickedAugmentEntry[];
  itemAdvice?: AugmentItemTip | null;
  ocrRois: Rect[];
  chatRoi: Rect | null;
  statusBanner: string | null;
}

export type MatchPhase =
  | 'IDLE'
  | 'CHAMP_SELECT'
  | 'LOADING'
  | 'IN_GAME_SLEEP'
  | 'IN_GAME_SCAN'
  | 'IN_GAME_OVERLAY'
  | 'CHAT_VERIFY';

export interface HealthStatus {
  isAdmin: boolean;
  lcuConnected: boolean;
  lcuPort: number | null;
  liveClientStatus: 'disconnected' | 'loading_404' | 'in_game';
  displayMode: 'unknown' | 'borderless_or_windowed' | 'exclusive_fullscreen';
  matchPhase: MatchPhase;
  visionMode: 'sleep' | 'ambient_watch' | 'champ_card_scan' | 'augment_scan' | 'chat_verify';
  ocrModelReady: boolean;
  ocrLastMs: number;
  dataPatch: string;
  dataSeq: number;
  dataSource: string;
  championName?: string;
  pickedAugments: PickedAugmentEntry[];
  itemAdvice?: AugmentItemTip | null;
  lastWarning: string | null;
}

export interface AugmentMatchResult {
  augmentId: string;
  name: string;
  rarity: AugmentRarity;
  confidence: number;
  matchType: 'exact' | 'contained' | 'fuzzy';
}

export interface ChatAugmentEvent {
  augmentId: string;
  name: string;
  rarity: AugmentRarity;
  rawLine: string;
  isTransmuteResult: boolean;
  confidence: number;
}
