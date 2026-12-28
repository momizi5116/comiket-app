import Dexie, { Table } from 'dexie';
import {
  AppSettings,
  BlockDefinition,
  Circle,
  MapAsset,
  MenuImageRecord,
  RoutePlan,
} from '../types';
import {
  createDefaultSettings,
  createSampleBlockDefinitions,
  createSampleCircles,
  createSampleMapAsset,
  createSampleRoutePlans,
} from './sampleData';
import {
  C109_MAP_IDS,
  createC109OfficialBlockDefinitions,
} from './c109OfficialBlocks';
import {
  C109_PRESET_PDFS,
  loadC109PresetPdfToMapAssets,
} from '../utils/pdfLoader';

export class ComiketDatabase extends Dexie {
  mapAssets!: Table<MapAsset, string>;
  blockDefinitions!: Table<BlockDefinition, string>;
  circles!: Table<Circle, string>;
  menuImages!: Table<MenuImageRecord, string>;
  routePlans!: Table<RoutePlan, string>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super('ComiketSeatMapPwaDB_v1');
    this.version(1).stores({
      mapAssets: 'id, hallGroup, order, createdAt',
      blockDefinitions: 'id, mapAssetId, hall, block',
      circles: 'id, &spaceKey, dayIndex, hall, block, priority, status, updatedAt',
      menuImages: 'id, spaceKey, createdAt',
      routePlans: 'id, dayIndex, isActive, updatedAt',
      settings: 'id',
    });
    // v2: spaceKeyの強制ユニーク上書きを解除し、万が一同一スペースに複数サークル（合同・委託等）を登録しても前のサークルが消えないようにする
    this.version(2).stores({
      mapAssets: 'id, hallGroup, order, createdAt',
      blockDefinitions: 'id, mapAssetId, hall, block',
      circles: 'id, spaceKey, dayIndex, hall, block, priority, status, updatedAt',
      menuImages: 'id, spaceKey, createdAt',
      routePlans: 'id, dayIndex, isActive, updatedAt',
      settings: 'id',
    });
  }
}

export const db = new ComiketDatabase();

let seedPromise: Promise<void> | null = null;
let officialMapsPromise: Promise<void> | null = null;

/**
 * 初回起動時のデータ投入＋既存DBへのC109公式全ホール実測BlockDefinition自動マイグレーション
 */
export async function ensureInitialSeedData(): Promise<void> {
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    const existingSettings = await db.settings.get('singleton');
    const mapCount = await db.mapAssets.count();
    const officialBlocks = createC109OfficialBlockDefinitions();

    if (!existingSettings || mapCount === 0) {
      const sampleBlocks = createSampleBlockDefinitions();
      const sampleMap = createSampleMapAsset(sampleBlocks);
      sampleMap.order = 99; // 公式PDF読み込み完了後は末尾に回す
      const circles = createSampleCircles();
      const routes = createSampleRoutePlans(circles);
      const settings = createDefaultSettings();

      await db.transaction(
        'rw',
        [db.mapAssets, db.blockDefinitions, db.circles, db.routePlans, db.settings],
        async () => {
          if ((await db.mapAssets.count()) === 0) {
            await db.mapAssets.add(sampleMap);
          }
          await db.blockDefinitions.bulkPut([...sampleBlocks, ...officialBlocks]);
          if ((await db.circles.count()) === 0) {
            await db.circles.bulkPut(circles);
          }
          if ((await db.routePlans.count()) === 0) {
            await db.routePlans.bulkPut(routes);
          }
          if (!existingSettings) {
            await db.settings.put(settings);
          }
        }
      );
      return;
    }

    // 既存DBがある場合も、C109公式全109島＋全壁のBlockDefinitionが未投入なら自動追加する（ユーザーデータは一切消さない）
    const hasOfficialE123 = await db.blockDefinitions.get('c109_e123_イ');
    const hasOfficialS12 = await db.blockDefinitions.get('c109_s12_k');
    if (!hasOfficialE123 || !hasOfficialS12) {
      await db.blockDefinitions.bulkPut(officialBlocks);
    }
  })();

  return seedPromise;
}

/**
 * 同梱されているC109公式B4配置図PDF全4枚（東1-3 / 東7 / 西1-2 / 南1-2）を自動変換してIndexedDBへ格納する
 * すでにIndexedDBに保存済みの場合はネットワーク不要で即完了する
 */
export async function ensureOfficialC109MapsLoaded(
  onMapReady?: () => Promise<void> | void
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (officialMapsPromise) return officialMapsPromise;

  officialMapsPromise = (async () => {
    for (let i = 0; i < C109_PRESET_PDFS.length; i++) {
      const preset = C109_PRESET_PDFS[i];
      const expectedId = `map_${preset.presetId}_p1`;
      const exists = await db.mapAssets.get(expectedId);
      if (exists) continue;

      try {
        const rendered = await loadC109PresetPdfToMapAssets(preset, i + 1);
        await db.mapAssets.bulkPut(rendered);

        // 東1-3公式マップが最初に準備できた時点で、まだサンプルマップを表示中なら公式東1-3マップへ自動切替
        if (expectedId === C109_MAP_IDS.e123) {
          const st = await db.settings.get('singleton');
          if (st && st.activeMapAssetId === 'map_sample_e123') {
            await db.settings.put({
              ...st,
              activeMapAssetId: C109_MAP_IDS.e123,
            });
          }
        }
        await onMapReady?.();
      } catch {
        // オフライン環境等でPDFが未キャッシュの場合は既存マップのまま継続
      }
    }
  })();

  return officialMapsPromise;
}

/**
 * サンプル初期状態へリセット（公式マップ画像キャッシュとお品書き画像は保持可能）
 */
export async function resetToSampleData(keepMenuImages = true): Promise<void> {
  const sampleBlocks = createSampleBlockDefinitions();
  const officialBlocks = createC109OfficialBlockDefinitions();
  const circles = createSampleCircles();
  const routes = createSampleRoutePlans(circles);
  const hasOfficialE123Map = Boolean(await db.mapAssets.get(C109_MAP_IDS.e123));
  const settings: AppSettings = {
    ...createDefaultSettings(),
    activeMapAssetId: hasOfficialE123Map ? C109_MAP_IDS.e123 : 'map_sample_e123',
  };

  await db.transaction(
    'rw',
    [
      db.mapAssets,
      db.blockDefinitions,
      db.circles,
      db.routePlans,
      db.settings,
      db.menuImages,
    ],
    async () => {
      if (!hasOfficialE123Map) {
        const sampleMap = createSampleMapAsset(sampleBlocks);
        await db.mapAssets.put(sampleMap);
      }
      await db.blockDefinitions.clear();
      await db.circles.clear();
      await db.routePlans.clear();
      if (!keepMenuImages) {
        await db.menuImages.clear();
      }
      await db.blockDefinitions.bulkPut([...sampleBlocks, ...officialBlocks]);
      await db.circles.bulkPut(circles);
      await db.routePlans.bulkPut(routes);
      await db.settings.put(settings);
    }
  );
}
