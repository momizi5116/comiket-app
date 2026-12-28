import {
  BlockDefinition,
  Circle,
  ComiketSyncPayload,
  MapAsset,
  MenuImageRecord,
  RoutePlan,
} from '../types';
import {
  buildSyncExportPayload,
  mergeSyncPayload,
  SyncMergeResult,
} from '../core/syncMerge';

export type GoogleSyncMode = 'gas' | 'oauth';

export interface GoogleSyncConfig {
  mode: GoogleSyncMode;
  gasWebAppUrl: string;
  oauthClientId: string;
  autoSync: boolean;
  lastSyncedAt: number | null;
}

export interface CloudFullBundle {
  syncPayload: ComiketSyncPayload;
  menuImages: MenuImageRecord[];
  mapAssets?: MapAsset[];
  spreadsheetRows?: Array<Array<string | number>>;
}

const STORAGE_KEY = 'comiket_pwa_google_sync_config_v1';
const DRIVE_FILENAME = 'ComiketSeatMap_CloudSync_v1.json';

export function loadGoogleSyncConfig(): GoogleSyncConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GoogleSyncConfig>;
      return {
        mode: parsed.mode === 'oauth' ? 'oauth' : 'gas',
        gasWebAppUrl: parsed.gasWebAppUrl ?? '',
        oauthClientId:
          parsed.oauthClientId ??
          (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ??
          '',
        autoSync: Boolean(parsed.autoSync),
        lastSyncedAt: parsed.lastSyncedAt ?? null,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    mode: import.meta.env.VITE_GOOGLE_CLIENT_ID ? 'oauth' : 'gas',
    gasWebAppUrl: '',
    oauthClientId:
      (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '',
    autoSync: false,
    lastSyncedAt: null,
  };
}

export function saveGoogleSyncConfig(config: GoogleSyncConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore
  }
}

export function isGoogleSyncConfigured(config: GoogleSyncConfig): boolean {
  if (config.mode === 'gas') {
    return /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/i.test(
      config.gasWebAppUrl.trim()
    );
  }
  return config.oauthClientId.trim().endsWith('.apps.googleusercontent.com');
}

function buildSpreadsheetRows(circles: Circle[]): Array<Array<string | number>> {
  const header = [
    '日程',
    'ホール',
    'スペース',
    '優先度',
    'ステータス',
    'サークル名',
    '作家名',
    '予定金額(円)',
    '頒布物メモ',
    'X URL',
    'Pixiv URL',
    'メモ',
  ];
  const sorted = [...circles].sort((a, b) => {
    if (a.dayIndex !== b.dayIndex) return a.dayIndex - b.dayIndex;
    if (a.hall !== b.hall) return a.hall.localeCompare(b.hall, 'ja');
    if (a.block !== b.block) return a.block.localeCompare(b.block, 'ja');
    return a.spaceNo - b.spaceNo;
  });

  const rows = sorted.map((c) => {
    const subtotal = c.items.reduce(
      (sum, it) => sum + it.unitPrice * it.plannedQty,
      0
    );
    const itemsStr = c.items
      .map(
        (it) =>
          `${it.title}(¥${it.unitPrice}×${it.plannedQty}${
            it.requesterName ? `/依頼:${it.requesterName}` : ''
          })`
      )
      .join(', ');
    return [
      `${c.dayIndex}日目`,
      c.hall,
      `${c.block}-${String(c.spaceNo).padStart(2, '0')}${c.spaceSide}`,
      c.priority,
      c.status,
      c.circleName,
      c.authorName,
      subtotal,
      itemsStr,
      c.xUrl ?? '',
      c.pixivUrl ?? '',
      c.memo ?? '',
    ];
  });

  return [header, ...rows];
}

function mergeMenuImages(
  localImages: MenuImageRecord[],
  remoteImages: MenuImageRecord[] | undefined
): MenuImageRecord[] {
  const map = new Map<string, MenuImageRecord>();
  for (const img of localImages) map.set(img.id, img);
  for (const img of remoteImages ?? []) {
    if (img && img.id && img.dataUrl && !map.has(img.id)) {
      map.set(img.id, img);
    }
  }
  return Array.from(map.values());
}

function mergeMapAssets(
  localMaps: MapAsset[],
  remoteMaps: MapAsset[] | undefined
): MapAsset[] {
  const map = new Map<string, MapAsset>();
  for (const m of localMaps) {
    if (m && m.id && m.imageDataUrl) {
      map.set(m.id, m);
    }
  }
  for (const m of remoteMaps ?? []) {
    if (!m || !m.id || !m.imageDataUrl) continue;
    const ex = map.get(m.id);
    if (!ex || (m.createdAt ?? 0) > (ex.createdAt ?? 0)) {
      map.set(m.id, m);
    }
  }
  return Array.from(map.values()).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function compactCustomBlocks(blocks: BlockDefinition[]): BlockDefinition[] {
  return blocks.filter(
    (b) => !b.id.startsWith('c109_') && !b.id.startsWith('blk_sample_')
  );
}

function inspectGasHtmlError(htmlText: string): string | null {
  if (!/<!doctype html>|<html[\s>]/i.test(htmlText)) {
    return null;
  }
  if (/スクリプト関数が見つかりません\s*[:：]\s*do(?:Get|Post)|Script function not found:\s*do(?:Get|Post)/i.test(htmlText)) {
    return 'Apps Scriptのコードが「未保存」のままデプロイされています。Apps Script画面で Ctrl+S（💾アイコン）を押して保存したあと、「デプロイ → デプロイを管理 → ✏️編集 → バージョン：新バージョン → デプロイ」を実行してください。';
  }
  if (/accounts\.google\.com|ServiceLogin|ログイン/i.test(htmlText)) {
    return 'Google Apps Scriptのアクセス権限エラーです。「デプロイを管理 → ✏️編集」で、アクセスできるユーザーを「全員」に設定して新バージョンでデプロイしてください。';
  }
  const divMatch = htmlText.match(
    /<div[^>]*font-family:\s*monospace[^>]*>([^<]{4,240})<\/div>/i
  );
  if (divMatch?.[1]) {
    return `Apps Script側でエラーが発生しました: ${divMatch[1].trim()}`;
  }
  return 'Apps ScriptからHTMLエラーページが返されました。「保存(Ctrl+S)」と「デプロイを管理 → ✏️編集 → 新バージョンでデプロイ（全員アクセス可）」を確認してください。';
}

async function requestGasEndpoint(
  gasUrl: string,
  method: 'GET' | 'POST',
  payload?: string
): Promise<string> {
  // 1. ローカルサーバー稼働時はCORS制限を受けずエラー詳細も取得できる /__gas_proxy を優先使用
  try {
    const proxyRes = await fetch('/__gas_proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gasUrl, method, payload }),
    });
    if (proxyRes.ok) {
      const data = (await proxyRes.json()) as {
        ok?: boolean;
        status?: number;
        body?: string;
        error?: string;
      };
      if (typeof data.body === 'string') {
        const htmlErr = inspectGasHtmlError(data.body);
        if (htmlErr) throw new Error(htmlErr);
        if (!data.ok) {
          throw new Error(`Google Apps Script 通信エラー (${data.status ?? 500})`);
        }
        return data.body;
      }
    }
  } catch (err) {
    if (err instanceof Error && !/Failed to fetch|NetworkError|JSON/i.test(err.message)) {
      throw err;
    }
    // プロキシ非稼働（静的ホスティング等）の場合はブラウザ直接fetchへフォールバック
  }

  // 2. ブラウザからの直接 fetch
  let res: Response;
  try {
    res = await fetch(gasUrl, {
      method,
      redirect: 'follow',
      headers:
        method === 'POST'
          ? { 'Content-Type': 'text/plain;charset=utf-8' }
          : undefined,
      body: method === 'POST' ? payload : undefined,
    });
  } catch {
    throw new Error(
      'Apps Scriptへの通信がブロックされました（Failed to fetch）。①Apps Scriptエディタで Ctrl+S（💾保存）を押したか、②「デプロイを管理 → ✏️編集 → バージョン：新バージョン」でアクセス権「全員」として更新デプロイしたかを確認してください。'
    );
  }

  const text = await res.text();
  const htmlErr = inspectGasHtmlError(text);
  if (htmlErr) throw new Error(htmlErr);
  if (!res.ok) {
    throw new Error(`Google Apps Script 通信エラー (${res.status})`);
  }
  return text;
}

// ============================================================================
// 方式1: Google Apps Script (Google ドライブ + Google スプレッドシート ワンタップ同期)
// ============================================================================
async function syncViaGasWebApp(
  gasUrl: string,
  localState: {
    event: { name: string; dayCount: number };
    circles: Circle[];
    blockDefinitions: BlockDefinition[];
    routePlans: RoutePlan[];
    menuImages: MenuImageRecord[];
    mapAssets: MapAsset[];
  }
): Promise<{
  mergeResult: SyncMergeResult;
  mergedImages: MenuImageRecord[];
  mergedMaps: MapAsset[];
}> {
  const cleanUrl = gasUrl.trim();

  // 1. クラウド上の既存データを取得 (GET)
  let remoteBundle: Partial<CloudFullBundle> | null = null;
  const pullText = await requestGasEndpoint(
    `${cleanUrl}?action=pull&t=${Date.now()}`,
    'GET'
  );
  try {
    const parsed = JSON.parse(pullText);
    if (parsed && parsed.syncPayload && Array.isArray(parsed.syncPayload.circles)) {
      remoteBundle = parsed as CloudFullBundle;
    }
  } catch {
    // 初回未作成時は空('{}')として扱う
  }

  // 2. ローカルと保護ルール付きで双方向マージ
  const mergeResult: SyncMergeResult = remoteBundle?.syncPayload
    ? mergeSyncPayload(
        {
          event: localState.event,
          circles: localState.circles,
          blockDefinitions: localState.blockDefinitions,
          routePlans: localState.routePlans,
        },
        remoteBundle.syncPayload
      )
    : {
        event: localState.event,
        circles: localState.circles,
        blockDefinitions: localState.blockDefinitions,
        routePlans: localState.routePlans,
        summary: {
          addedCirclesCount: 0,
          updatedCirclesCount: 0,
          protectedCirclesCount: 0,
          addedBlocksCount: 0,
          updatedBlocksCount: 0,
          addedRoutesCount: 0,
          updatedRoutesCount: 0,
          circleChanges: [],
        },
      };

  const mergedImages = mergeMenuImages(
    localState.menuImages,
    remoteBundle?.menuImages
  );
  const mergedMaps = mergeMapAssets(
    localState.mapAssets,
    remoteBundle?.mapAssets
  );

  // 3. マージ後の最新データを Google ドライブ & スプレッドシートへ保存 (POST)
  const nextBundle: CloudFullBundle = {
    syncPayload: buildSyncExportPayload({
      event: mergeResult.event,
      blockDefinitions: compactCustomBlocks(mergeResult.blockDefinitions),
      circles: mergeResult.circles,
      routePlans: mergeResult.routePlans,
    }),
    menuImages: mergedImages,
    mapAssets: mergedMaps,
    spreadsheetRows: buildSpreadsheetRows(mergeResult.circles),
  };

  await requestGasEndpoint(cleanUrl, 'POST', JSON.stringify(nextBundle));

  return { mergeResult, mergedImages, mergedMaps };
}

// ============================================================================
// 方式2: Google Identity Services (OAuth 2.0) + Google Drive REST API v3 直結同期
// ============================================================================
interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: {
              access_token?: string;
              expires_in?: number;
              error?: string;
            }) => void;
          }) => GisTokenClient;
        };
      };
    };
  }
}

let cachedAccessToken: string | null = null;
let cachedTokenExpiresAt = 0;

function loadGisScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () =>
        reject(new Error('Google認証スクリプトの読み込みに失敗しました。'))
      );
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () =>
      reject(new Error('Google認証スクリプトの読み込みに失敗しました。'));
    document.head.appendChild(script);
  });
}

async function getGoogleDriveAccessToken(clientId: string): Promise<string> {
  if (cachedAccessToken && Date.now() < cachedTokenExpiresAt - 30_000) {
    return cachedAccessToken;
  }
  await loadGisScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google OAuth2 クライアントを初期化できませんでした。');
  }

  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId.trim(),
      scope: 'https://www.googleapis.com/auth/drive.file',
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(
            new Error(
              resp.error
                ? `Google認証エラー: ${resp.error}`
                : 'アクセストークンを取得できませんでした。'
            )
          );
          return;
        }
        cachedAccessToken = resp.access_token;
        cachedTokenExpiresAt =
          Date.now() + Number(resp.expires_in ?? 3500) * 1000;
        resolve(resp.access_token);
      },
    });
    client.requestAccessToken({ prompt: cachedAccessToken ? '' : undefined });
  });
}

async function syncViaGoogleDriveOAuth(
  clientId: string,
  localState: {
    event: { name: string; dayCount: number };
    circles: Circle[];
    blockDefinitions: BlockDefinition[];
    routePlans: RoutePlan[];
    menuImages: MenuImageRecord[];
    mapAssets: MapAsset[];
  }
): Promise<{
  mergeResult: SyncMergeResult;
  mergedImages: MenuImageRecord[];
  mergedMaps: MapAsset[];
}> {
  const token = await getGoogleDriveAccessToken(clientId);
  const authHeader = { Authorization: `Bearer ${token}` };

  // 1. Google Drive 内の既存同期ファイルを検索
  const q = encodeURIComponent(
    `name = '${DRIVE_FILENAME}' and trashed = false`
  );
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&fields=files(id,name,modifiedTime)`,
    { headers: authHeader }
  );
  if (!listRes.ok) {
    if (listRes.status === 401) cachedAccessToken = null;
    throw new Error(`Google Drive ファイル検索に失敗しました (${listRes.status})`);
  }
  const listJson = (await listRes.json()) as {
    files?: Array<{ id: string; name: string }>;
  };
  const existingFile = listJson.files?.[0];

  // 2. 既存ファイルがあればダウンロード
  let remoteBundle: Partial<CloudFullBundle> | null = null;
  if (existingFile) {
    const dlRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${existingFile.id}?alt=media`,
      { headers: authHeader }
    );
    if (dlRes.ok) {
      try {
        remoteBundle = (await dlRes.json()) as CloudFullBundle;
      } catch {
        remoteBundle = null;
      }
    }
  }

  // 3. 双方向マージ
  const mergeResult: SyncMergeResult = remoteBundle?.syncPayload
    ? mergeSyncPayload(
        {
          event: localState.event,
          circles: localState.circles,
          blockDefinitions: localState.blockDefinitions,
          routePlans: localState.routePlans,
        },
        remoteBundle.syncPayload
      )
    : {
        event: localState.event,
        circles: localState.circles,
        blockDefinitions: localState.blockDefinitions,
        routePlans: localState.routePlans,
        summary: {
          addedCirclesCount: 0,
          updatedCirclesCount: 0,
          protectedCirclesCount: 0,
          addedBlocksCount: 0,
          updatedBlocksCount: 0,
          addedRoutesCount: 0,
          updatedRoutesCount: 0,
          circleChanges: [],
        },
      };

  const mergedImages = mergeMenuImages(
    localState.menuImages,
    remoteBundle?.menuImages
  );
  const mergedMaps = mergeMapAssets(
    localState.mapAssets,
    remoteBundle?.mapAssets
  );

  // 4. Google Drive へアップロード保存 (新規作成 or 上書きPATCH)
  const nextBundle: CloudFullBundle = {
    syncPayload: buildSyncExportPayload({
      event: mergeResult.event,
      blockDefinitions: compactCustomBlocks(mergeResult.blockDefinitions),
      circles: mergeResult.circles,
      routePlans: mergeResult.routePlans,
    }),
    menuImages: mergedImages,
    mapAssets: mergedMaps,
  };

  const metadata = existingFile
    ? { mimeType: 'application/json' }
    : { name: DRIVE_FILENAME, mimeType: 'application/json' };
  const boundary = '-------comiket_pwa_sync_boundary_2026';
  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(nextBundle)}\r\n` +
    `--${boundary}--`;

  const uploadUrl = existingFile
    ? `https://www.googleapis.com/upload/drive/v3/files/${existingFile.id}?uploadType=multipart`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart`;

  const upRes = await fetch(uploadUrl, {
    method: existingFile ? 'PATCH' : 'POST',
    headers: {
      ...authHeader,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  if (!upRes.ok) {
    throw new Error(`Google Drive へのアップロードに失敗しました (${upRes.status})`);
  }

  return { mergeResult, mergedImages, mergedMaps };
}

/**
 * 設定中のGoogle連携方式（GAS または Google Drive OAuth）でワンタップ双方向同期を実行する
 */
export async function executeOneTapGoogleSync(
  config: GoogleSyncConfig,
  localState: {
    event: { name: string; dayCount: number };
    circles: Circle[];
    blockDefinitions: BlockDefinition[];
    routePlans: RoutePlan[];
    menuImages: MenuImageRecord[];
    mapAssets: MapAsset[];
  }
): Promise<{
  mergeResult: SyncMergeResult;
  mergedImages: MenuImageRecord[];
  mergedMaps: MapAsset[];
  syncedAt: number;
}> {
  if (!isGoogleSyncConfigured(config)) {
    throw new Error('Google連携の初期設定が完了していません。');
  }

  const res =
    config.mode === 'gas'
      ? await syncViaGasWebApp(config.gasWebAppUrl, localState)
      : await syncViaGoogleDriveOAuth(config.oauthClientId, localState);

  const syncedAt = Date.now();
  saveGoogleSyncConfig({ ...config, lastSyncedAt: syncedAt });
  return { ...res, syncedAt };
}

/**
 * ユーザーが Google スプレッドシートの「拡張機能 → Apps Script」に貼り付けるだけの完成済みスクリプト
 * Google ドライブへの完全JSON同期（お品書き画像含む）＋ Google スプレッドシートへの見やすい一覧表出力を自動で行う
 */
export const GOOGLE_APPS_SCRIPT_TEMPLATE = `// コミケ席マップ＆巡回プランナー Googleドライブ＆スプレッドシート自動同期スクリプト
const FILE_NAME = 'ComiketSeatMap_CloudSync_v1.json';

function doGet() {
  const files = DriveApp.getFilesByName(FILE_NAME);
  const content = files.hasNext() ? files.next().getBlob().getDataAsString('UTF-8') : '{}';
  return ContentService.createTextOutput(content).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  const raw = e.postData.contents;
  const files = DriveApp.getFilesByName(FILE_NAME);
  if (files.hasNext()) {
    files.next().setContent(raw);
  } else {
    DriveApp.createFile(FILE_NAME, raw, MimeType.PLAIN_TEXT);
  }
  try {
    const data = JSON.parse(raw);
    if (Array.isArray(data.spreadsheetRows) && data.spreadsheetRows.length > 0) {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      if (ss) {
        let sheet = ss.getSheetByName('サークル一覧') || ss.insertSheet('サークル一覧');
        sheet.clearContents();
        sheet.getRange(1, 1, data.spreadsheetRows.length, data.spreadsheetRows[0].length).setValues(data.spreadsheetRows);
        sheet.getRange(1, 1, 1, data.spreadsheetRows[0].length).setBackground('#0f172a').setFontColor('#ffffff').setFontWeight('bold');
        sheet.setFrozenRows(1);
      }
    }
  } catch (err) {}
  return ContentService.createTextOutput(JSON.stringify({ ok: true, updatedAt: Date.now() }))
    .setMimeType(ContentService.MimeType.JSON);
}
`;
