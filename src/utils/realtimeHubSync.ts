import {
  BlockDefinition,
  Circle,
  ComiketSyncPayload,
  MenuImageRecord,
  RoutePlan,
} from '../types';
import { buildSyncExportPayload } from '../core/syncMerge';
import {
  GoogleSyncConfig,
  isGoogleSyncConfigured,
  loadGoogleSyncConfig,
  saveGoogleSyncConfig,
} from './googleCloudSync';

export interface HubRemoteState {
  revision: number;
  updatedAt: number;
  syncPayload: ComiketSyncPayload | null;
  menuImages: MenuImageRecord[];
  deletedCircleIds: string[];
  googleSyncConfig?: GoogleSyncConfig | null;
}

const DELETED_IDS_KEY = 'comiket_pwa_deleted_circle_ids_v1';

export function getLocalDeletedCircleIds(): string[] {
  try {
    const raw = localStorage.getItem(DELETED_IDS_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr;
    }
  } catch {
    // ignore
  }
  return [];
}

export function recordDeletedCircleId(circleId: string): void {
  try {
    const cur = new Set(getLocalDeletedCircleIds());
    cur.add(circleId);
    localStorage.setItem(
      DELETED_IDS_KEY,
      JSON.stringify(Array.from(cur).slice(-500))
    );
  } catch {
    // ignore
  }
}

export function mergeDeletedCircleIds(remoteIds: string[]): Set<string> {
  const merged = new Set([...getLocalDeletedCircleIds(), ...remoteIds]);
  try {
    localStorage.setItem(
      DELETED_IDS_KEY,
      JSON.stringify(Array.from(merged).slice(-500))
    );
  } catch {
    // ignore
  }
  return merged;
}

/**
 * ローカルPCサーバーの /__hub_sync の最新リビジョン番号を超軽量取得する
 */
export async function checkHubMeta(): Promise<{
  available: boolean;
  revision: number;
  hasData: boolean;
}> {
  try {
    const res = await fetch(`/__hub_sync?meta=1&t=${Date.now()}`, {
      cache: 'no-store',
    });
    if (!res.ok) return { available: false, revision: 0, hasData: false };
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      return { available: false, revision: 0, hasData: false };
    }
    const json = (await res.json()) as {
      revision?: number;
      hasData?: boolean;
    };
    return {
      available: true,
      revision: json.revision ?? 0,
      hasData: Boolean(json.hasData),
    };
  } catch {
    return { available: false, revision: 0, hasData: false };
  }
}

/**
 * ローカルの変更を /__hub_sync へプッシュし、ハブ側で全端末（Web / アプリ / スマホ）の最新状態を統合した結果を受け取る
 */
export async function pushAndMergeWithHub(local: {
  event: { name: string; dayCount: number };
  circles: Circle[];
  blockDefinitions: BlockDefinition[];
  routePlans: RoutePlan[];
  menuImages: MenuImageRecord[];
}): Promise<HubRemoteState | null> {
  try {
    const customBlocks = local.blockDefinitions.filter(
      (b) => !b.id.startsWith('c109_') && !b.id.startsWith('blk_sample_')
    );
    const payload = buildSyncExportPayload({
      event: local.event,
      blockDefinitions: customBlocks,
      circles: local.circles,
      routePlans: local.routePlans,
    });
    const gCfg = loadGoogleSyncConfig();

    const res = await fetch('/__hub_sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        syncPayload: payload,
        menuImages: local.menuImages,
        deletedCircleIds: getLocalDeletedCircleIds(),
        googleSyncConfig: isGoogleSyncConfigured(gCfg) ? gCfg : undefined,
      }),
    });

    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;

    const json = (await res.json()) as {
      ok?: boolean;
      state?: HubRemoteState;
    };
    if (!json.ok || !json.state) return null;

    if (
      json.state.googleSyncConfig &&
      isGoogleSyncConfigured(json.state.googleSyncConfig)
    ) {
      const curG = loadGoogleSyncConfig();
      if (!isGoogleSyncConfigured(curG)) {
        saveGoogleSyncConfig(json.state.googleSyncConfig);
      }
    }

    return json.state;
  } catch {
    return null;
  }
}

/**
 * /__hub_sync から最新状態をプル取得する
 */
export async function pullFromHub(): Promise<HubRemoteState | null> {
  try {
    const res = await fetch(`/__hub_sync?t=${Date.now()}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    const state = (await res.json()) as HubRemoteState;
    if (!state || !state.syncPayload) return null;

    if (state.googleSyncConfig && isGoogleSyncConfigured(state.googleSyncConfig)) {
      const curG = loadGoogleSyncConfig();
      if (!isGoogleSyncConfigured(curG)) {
        saveGoogleSyncConfig(state.googleSyncConfig);
      }
    }
    return state;
  } catch {
    return null;
  }
}
