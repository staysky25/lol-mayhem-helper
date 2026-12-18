import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type {
  LatestManifest,
  MmrBand,
  RawAugment,
  RawCoreBuild,
  RawHeroAugment,
  RawHeroAugmentItems,
  RawHeroStats,
  RawItemMeta,
  RawSpellCombo,
  SynergyRuleset
} from '@shared/types';
import { buildAugmentIndex, type IndexedAugment } from '@shared/augmentTextMatcher';

export interface MayhemDataStore {
  patch: string;
  seq: number;
  sourceLabel: string;
  band: MmrBand;
  augments: Record<string, RawAugment>;
  augmentIndex: IndexedAugment[];
  heroes: Record<string, RawHeroStats>;
  heroAugments: Record<string, Record<string, RawHeroAugment>>;
  coreBuilds: Record<string, RawCoreBuild[]>;
  heroAugmentItems: Record<string, Record<string, RawHeroAugmentItems>>;
  heroSpells: Record<string, Record<string, RawSpellCombo>>;
  itemMeta: Record<string, RawItemMeta>;
  synergyRules: SynergyRuleset;
}

const ARAMHEX_MIRRORS = [
  'https://raw.githubusercontent.com/czgreat/aramhex-data/main',
  'https://cdn.jsdelivr.net/gh/czgreat/aramhex-data@main'
];

const EXTRA_KNOWN_AUGMENTS: Record<string, RawAugment> = {
  '1337': { name: '尊我为王', rarity: 'prismatic' }
};

function mergeKnownAugments(augments: Record<string, RawAugment>): Record<string, RawAugment> {
  const merged = { ...augments };
  for (const [id, aug] of Object.entries(EXTRA_KNOWN_AUGMENTS)) {
    if (!merged[id]) {
      merged[id] = aug;
    }
  }
  return merged;
}

function readJsonUtf8<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

function sha256Utf8(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

async function fetchTextWithTimeout(url: string, timeoutMs = 8000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'LolMayhemHelper/0.1' }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export class DataSyncService {
  private readonly snapshotDir: string;
  private readonly cacheDir: string;
  private readonly rulesPath: string;
  private store: MayhemDataStore | null = null;

  constructor(options: { snapshotDir: string; cacheDir: string; rulesPath: string }) {
    this.snapshotDir = options.snapshotDir;
    this.cacheDir = options.cacheDir;
    this.rulesPath = options.rulesPath;
  }

  public getStore(): MayhemDataStore {
    if (!this.store) {
      this.store = this.loadLocalSnapshot('normal');
    }
    return this.store;
  }

  public loadLocalSnapshot(band: MmrBand = 'normal'): MayhemDataStore {
    const manifest = readJsonUtf8<LatestManifest>(path.join(this.snapshotDir, 'latest.json'));
    const augments = mergeKnownAugments(
      readJsonUtf8<Record<string, RawAugment>>(path.join(this.snapshotDir, 'augments.json'))
    );
    const heroes = readJsonUtf8<Record<string, RawHeroStats>>(
      path.join(this.snapshotDir, 'heroes.json')
    );
    const heroAugments = readJsonUtf8<Record<string, Record<string, RawHeroAugment>>>(
      path.join(this.snapshotDir, 'hero_augments.json')
    );
    const coreBuilds = readJsonUtf8<Record<string, RawCoreBuild[]>>(
      path.join(this.snapshotDir, 'core_builds.json')
    );
    const haiPath = path.join(this.snapshotDir, 'hero_augment_items.json');
    const heroAugmentItems = fs.existsSync(haiPath)
      ? readJsonUtf8<Record<string, Record<string, RawHeroAugmentItems>>>(haiPath)
      : {};
    const heroSpells = readJsonUtf8<Record<string, Record<string, RawSpellCombo>>>(
      path.join(this.snapshotDir, 'hero_spells.json')
    );
    const itemMeta = readJsonUtf8<Record<string, RawItemMeta>>(
      path.join(this.snapshotDir, 'item_metadata.json')
    );
    const synergyRules = readJsonUtf8<SynergyRuleset>(this.rulesPath);

    const store: MayhemDataStore = {
      patch: manifest.patch,
      seq: manifest.seq,
      sourceLabel: '内置基线快照 (aramhex-data)',
      band,
      augments,
      augmentIndex: buildAugmentIndex(augments),
      heroes,
      heroAugments,
      coreBuilds,
      heroAugmentItems,
      heroSpells,
      itemMeta,
      synergyRules
    };
    this.store = store;
    return store;
  }

  /**
   * Synchronizes latest patch & selected MMR band from aramhex-data mirrors,
   * verifying SHA-256 and writing atomically to UTF-8 cache.
   */
  public async syncLatest(band: MmrBand = 'normal'): Promise<{
    updated: boolean;
    store: MayhemDataStore;
    error?: string;
  }> {
    const current = this.getStore();
    let lastError: string | undefined;

    for (const mirror of ARAMHEX_MIRRORS) {
      try {
        const latestText = await fetchTextWithTimeout(`${mirror}/latest.json`, 7000);
        const latest = JSON.parse(latestText) as LatestManifest;

        const bandPrefix = band === 'normal' ? '' : `bands/${band}/`;
        const targetFiles = [
          { remote: 'augments.json', local: 'augments.json' },
          { remote: `${bandPrefix}heroes.json`, local: 'heroes.json' },
          { remote: `${bandPrefix}hero_augments.json`, local: 'hero_augments.json' },
          { remote: 'core_builds.json', local: 'core_builds.json' },
          { remote: `${bandPrefix}hero_spells.json`, local: 'hero_spells.json' },
          { remote: 'item_metadata.json', local: 'item_metadata.json' }
        ];

        const patchCacheDir = path.join(this.cacheDir, `${latest.patch}_${band}`);
        fs.mkdirSync(patchCacheDir, { recursive: true });

        const cachedManifestPath = path.join(patchCacheDir, 'latest.json');
        const cacheHit =
          fs.existsSync(cachedManifestPath) &&
          this.verifyAllFiles(patchCacheDir, latest, targetFiles);

        if (!cacheHit) {
          for (const f of targetFiles) {
            const expectedSha = latest.files[f.remote]?.sha256;
            const raw = await fetchTextWithTimeout(`${mirror}/${latest.path}/${f.remote}`, 15000);
            if (expectedSha && sha256Utf8(raw) !== expectedSha) {
              throw new Error(`SHA-256 mismatch on ${f.remote}`);
            }
            const tmpPath = path.join(patchCacheDir, `${f.local}.tmp`);
            const finalPath = path.join(patchCacheDir, f.local);
            fs.writeFileSync(tmpPath, raw, 'utf8');
            fs.renameSync(tmpPath, finalPath);
          }
          fs.writeFileSync(cachedManifestPath, latestText, 'utf8');
        }

        const augments = mergeKnownAugments(
          readJsonUtf8<Record<string, RawAugment>>(path.join(patchCacheDir, 'augments.json'))
        );
        const nextStore: MayhemDataStore = {
          patch: latest.patch,
          seq: latest.seq,
          sourceLabel: `aramhex-data (${band})`,
          band,
          augments,
          augmentIndex: buildAugmentIndex(augments),
          heroes: readJsonUtf8(path.join(patchCacheDir, 'heroes.json')),
          heroAugments: readJsonUtf8(path.join(patchCacheDir, 'hero_augments.json')),
          coreBuilds: readJsonUtf8(path.join(patchCacheDir, 'core_builds.json')),
          heroAugmentItems: current.heroAugmentItems,
          heroSpells: readJsonUtf8(path.join(patchCacheDir, 'hero_spells.json')),
          itemMeta: readJsonUtf8(path.join(patchCacheDir, 'item_metadata.json')),
          synergyRules: readJsonUtf8(this.rulesPath)
        };

        this.store = nextStore;
        return {
          updated: latest.seq !== current.seq || latest.patch !== current.patch || band !== current.band,
          store: nextStore
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    return { updated: false, store: current, error: lastError };
  }

  private verifyAllFiles(
    dir: string,
    manifest: LatestManifest,
    files: Array<{ remote: string; local: string }>
  ): boolean {
    for (const f of files) {
      const p = path.join(dir, f.local);
      if (!fs.existsSync(p)) return false;
      const expected = manifest.files[f.remote]?.sha256;
      if (expected) {
        const raw = fs.readFileSync(p, 'utf8');
        if (sha256Utf8(raw) !== expected) return false;
      }
    }
    return true;
  }
}
