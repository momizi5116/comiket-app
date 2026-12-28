import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

function getLocalLanIps(): string[] {
  const nets = os.networkInterfaces();
  const candidates: Array<{ ip: string; score: number }> = [];

  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    const lower = name.toLowerCase();
    const isVirtual = /vethernet|wsl|docker|vbox|vmware|virtual|loopback/i.test(lower);
    for (const net of list) {
      if (net.family === 'IPv4' && !net.internal) {
        let score = isVirtual ? 1 : 10;
        if (net.address.startsWith('192.168.')) score += 5;
        else if (net.address.startsWith('10.') || net.address.startsWith('172.')) score += 2;
        if (/wi-fi|wlan|wireless/i.test(lower)) score += 4;
        candidates.push({ ip: net.address, score });
      }
    }
  }

  return candidates.sort((a, b) => b.score - a.score).map((c) => c.ip);
}

interface HubStoredState {
  revision: number;
  updatedAt: number;
  syncPayload: {
    schemaVersion: 'comiket_sync_v1' | 1;
    exportedAt: number;
    event: { name: string; dayCount: number };
    blockDefinitions?: Array<Record<string, unknown> & { id: string }>;
    circles: Array<Record<string, unknown> & { id?: string; spaceKey?: string; updatedAt?: number }>;
    routePlans?: Array<Record<string, unknown> & { id?: string; dayIndex: number; name: string }>;
  } | null;
  menuImages: Array<{
    id: string;
    spaceKey: string;
    dataUrl: string;
    width: number;
    height: number;
    createdAt: number;
  }>;
  deletedCircleIds: string[];
  googleSyncConfig?: Record<string, unknown> | null;
}

function readBodyBuffer(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function runWindowsNativeOcr(imageFilePath: string): Promise<string> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve('');
      return;
    }
    const escapedPath = imageFilePath.replace(/'/g, "''");
    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
Function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}
[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync('${escapedPath}')) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$stream.Dispose()
foreach ($line in $result.Lines) { Write-Output $line.Text }
`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 10000, encoding: 'utf8', maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve('');
          return;
        }
        resolve((stdout || '').trim());
      }
    );
  });
}

/**
 * 1. Webブラウザ(localhost) ⇔ アプリウィンドウ ⇔ スマホPWAアプリ(LAN IP) のデータを永続ファイルで自動リアルタイム同期するハブ
 * 2. Windows標準日本語OCRエンジンによるツイート画像・お品書き画像の高速文字読み取り
 * 3. X公式oEmbedフォールバック中継
 */
function comiketLocalBackendPlugin(): Plugin {
  const storeDir = path.resolve(process.cwd(), '.sync_data');
  const storeFile = path.join(storeDir, 'hub_state.json');

  const loadHubState = (): HubStoredState => {
    try {
      if (fs.existsSync(storeFile)) {
        const parsed = JSON.parse(fs.readFileSync(storeFile, 'utf-8')) as HubStoredState;
        return {
          revision: parsed.revision || 1,
          updatedAt: parsed.updatedAt || Date.now(),
          syncPayload: parsed.syncPayload || null,
          menuImages: Array.isArray(parsed.menuImages) ? parsed.menuImages : [],
          deletedCircleIds: Array.isArray(parsed.deletedCircleIds)
            ? parsed.deletedCircleIds
            : [],
          googleSyncConfig: parsed.googleSyncConfig ?? null,
        };
      }
    } catch {
      // ignore corrupted file
    }
    return {
      revision: 0,
      updatedAt: 0,
      syncPayload: null,
      menuImages: [],
      deletedCircleIds: [],
      googleSyncConfig: null,
    };
  };

  const saveHubState = (next: HubStoredState) => {
    if (!fs.existsSync(storeDir)) {
      fs.mkdirSync(storeDir, { recursive: true });
    }
    fs.writeFileSync(storeFile, JSON.stringify(next), 'utf-8');
  };

  const mergeIncomingIntoHub = (incoming: Partial<HubStoredState>): HubStoredState => {
    const cur = loadHubState();
    const deletedSet = new Set<string>([
      ...cur.deletedCircleIds,
      ...(incoming.deletedCircleIds ?? []),
    ]);

    // サークルを id (または spaceKey) と updatedAt で最新優先マージし、削除済IDは除外
    const circleMap = new Map<
      string,
      Record<string, unknown> & { id?: string; spaceKey?: string; updatedAt?: number }
    >();
    for (const c of cur.syncPayload?.circles ?? []) {
      const key = String(c.id || c.spaceKey || '');
      if (key && !deletedSet.has(key)) circleMap.set(key, c);
    }
    for (const c of incoming.syncPayload?.circles ?? []) {
      const key = String(c.id || c.spaceKey || '');
      if (!key || deletedSet.has(key)) continue;
      const ex = circleMap.get(key);
      if (!ex || Number(c.updatedAt ?? 0) >= Number(ex.updatedAt ?? 0)) {
        circleMap.set(key, c);
      }
    }

    // カスタムブロック定義マージ
    const blockMap = new Map<string, Record<string, unknown> & { id: string }>();
    for (const b of cur.syncPayload?.blockDefinitions ?? []) {
      if (b.id && !b.id.startsWith('c109_') && !b.id.startsWith('blk_sample_')) {
        blockMap.set(b.id, b);
      }
    }
    for (const b of incoming.syncPayload?.blockDefinitions ?? []) {
      if (b.id && !b.id.startsWith('c109_') && !b.id.startsWith('blk_sample_')) {
        blockMap.set(b.id, b);
      }
    }

    // ルート案マージ
    const routeMap = new Map<
      string,
      Record<string, unknown> & { id?: string; dayIndex: number; name: string; updatedAt?: number }
    >();
    for (const r of cur.syncPayload?.routePlans ?? []) {
      const rk = String(r.id || `${r.dayIndex}_${r.name}`);
      routeMap.set(rk, r);
    }
    for (const r of incoming.syncPayload?.routePlans ?? []) {
      const rk = String(r.id || `${r.dayIndex}_${r.name}`);
      const ex = routeMap.get(rk);
      if (!ex || Number((r as { updatedAt?: number }).updatedAt ?? 0) >= Number(ex.updatedAt ?? 0)) {
        routeMap.set(rk, r);
      }
    }

    // お品書き画像マージ
    const imgMap = new Map<string, HubStoredState['menuImages'][number]>();
    for (const img of cur.menuImages) imgMap.set(img.id, img);
    for (const img of incoming.menuImages ?? []) {
      if (img && img.id && img.dataUrl) imgMap.set(img.id, img);
    }

    const now = Date.now();
    const nextState: HubStoredState = {
      revision: cur.revision + 1,
      updatedAt: now,
      syncPayload: {
        schemaVersion: 'comiket_sync_v1',
        exportedAt: now,
        event:
          incoming.syncPayload?.event ??
          cur.syncPayload?.event ?? { name: 'C109', dayCount: 3 },
        blockDefinitions: Array.from(blockMap.values()),
        circles: Array.from(circleMap.values()),
        routePlans: Array.from(routeMap.values()),
      },
      menuImages: Array.from(imgMap.values()),
      deletedCircleIds: Array.from(deletedSet).slice(-500),
      googleSyncConfig:
        incoming.googleSyncConfig &&
        ((incoming.googleSyncConfig as { gasWebAppUrl?: string }).gasWebAppUrl ||
          (incoming.googleSyncConfig as { oauthClientId?: string }).oauthClientId)
          ? incoming.googleSyncConfig
          : cur.googleSyncConfig,
    };

    saveHubState(nextState);
    return nextState;
  };

  const attachMiddleware = (middlewares: {
    use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
  }) => {
    middlewares.use((req, res, next) => {
      if (!req.url) return next();

      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS' && req.url.startsWith('/__')) {
        res.statusCode = 204;
        res.end();
        return;
      }

      if (req.url.startsWith('/__lan_info')) {
        const ips = getLocalLanIps();
        const cur = loadHubState();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(
          JSON.stringify({
            ips,
            hasLiveBundle: Boolean(cur.syncPayload),
            revision: cur.revision,
            updatedAt: cur.updatedAt,
          })
        );
        return;
      }

      // Web ⇔ アプリ ⇔ スマホ 永続リアルタイム同期ハブ
      if (req.url.startsWith('/__hub_sync') || req.url.startsWith('/__live_sync')) {
        if (req.method === 'GET') {
          const cur = loadHubState();
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          if (req.url.includes('meta=1')) {
            res.statusCode = 200;
            res.end(
              JSON.stringify({
                revision: cur.revision,
                updatedAt: cur.updatedAt,
                hasData: Boolean(cur.syncPayload),
              })
            );
            return;
          }
          if (!cur.syncPayload) {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: 'NO_HUB_DATA', revision: 0 }));
            return;
          }
          res.statusCode = 200;
          res.end(JSON.stringify(cur));
          return;
        }

        if (req.method === 'POST') {
          void (async () => {
            try {
              const buf = await readBodyBuffer(req);
              const incoming = JSON.parse(buf.toString('utf-8')) as Partial<HubStoredState>;
              const merged = mergeIncomingIntoHub(incoming);
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(
                JSON.stringify({
                  ok: true,
                  revision: merged.revision,
                  updatedAt: merged.updatedAt,
                  state: merged,
                })
              );
            } catch (err) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ error: String(err) }));
            }
          })();
          return;
        }
      }

      // Google Apps Script 同期用ローカルCORS回避プロキシ（エラーHTMLの中身も正確に取得可能にする）
      if (req.url.startsWith('/__gas_proxy') && req.method === 'POST') {
        void (async () => {
          try {
            const buf = await readBodyBuffer(req);
            const reqData = JSON.parse(buf.toString('utf-8')) as {
              gasUrl?: string;
              method?: 'GET' | 'POST';
              payload?: string;
            };
            const targetUrl = (reqData.gasUrl || '').trim();
            if (
              !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec(?:\?.*)?$/i.test(
                targetUrl
              )
            ) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: false, error: 'INVALID_GAS_URL' }));
              return;
            }

            const upstream = await fetch(targetUrl, {
              method: reqData.method === 'POST' ? 'POST' : 'GET',
              redirect: 'follow',
              headers:
                reqData.method === 'POST'
                  ? { 'Content-Type': 'text/plain;charset=utf-8' }
                  : undefined,
              body: reqData.method === 'POST' ? reqData.payload ?? '{}' : undefined,
            });
            const bodyText = await upstream.text();
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                ok: upstream.ok,
                status: upstream.status,
                finalUrl: upstream.url,
                body: bodyText,
              })
            );
          } catch (err) {
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: String(err) }));
          }
        })();
        return;
      }

      // X公式 oEmbed フォールバック中継
      if (req.url.startsWith('/__x_oembed')) {
        void (async () => {
          try {
            const parsedUrl = new URL(req.url!, 'http://localhost');
            const target = parsedUrl.searchParams.get('url') || '';
            const oembedRes = await fetch(
              `https://publish.twitter.com/oembed?omit_script=true&url=${encodeURIComponent(target)}`
            );
            if (!oembedRes.ok) {
              res.statusCode = oembedRes.status;
              res.end(JSON.stringify({ error: 'OEMBED_FAILED' }));
              return;
            }
            const data = (await oembedRes.json()) as {
              author_name?: string;
              author_url?: string;
              html?: string;
            };
            const plainText = (data.html || '')
              .replace(/<br\s*\/?>/gi, '\n')
              .replace(/<[^>]+>/g, ' ')
              .replace(/&mdash;.*$/s, '')
              .replace(/&amp;/g, '&')
              .replace(/&quot;/g, '"')
              .replace(/&#39;/g, "'")
              .trim();
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                authorDisplayName: data.author_name || '',
                authorUrl: data.author_url || '',
                tweetText: plainText,
              })
            );
          } catch {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: 'OEMBED_EXCEPTION' }));
          }
        })();
        return;
      }

      // Windowsネイティブ日本語OCRエンドポイント
      if (req.url.startsWith('/__ocr_image') && req.method === 'POST') {
        void (async () => {
          const tmpFile = path.join(
            os.tmpdir(),
            `comiket_ocr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`
          );
          try {
            const buf = await readBodyBuffer(req);
            const body = JSON.parse(buf.toString('utf-8')) as {
              dataUrl?: string;
              imageUrl?: string;
            };

            if (body.dataUrl && body.dataUrl.includes(',')) {
              const b64 = body.dataUrl.split(',')[1];
              fs.writeFileSync(tmpFile, Buffer.from(b64, 'base64'));
            } else if (body.imageUrl && /^https?:\/\//i.test(body.imageUrl)) {
              const imgRes = await fetch(body.imageUrl);
              if (!imgRes.ok) throw new Error('IMAGE_FETCH_FAILED');
              const arrBuf = await imgRes.arrayBuffer();
              fs.writeFileSync(tmpFile, Buffer.from(arrBuf));
            } else {
              throw new Error('NO_IMAGE_PROVIDED');
            }

            const text = await runWindowsNativeOcr(tmpFile);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ text, engine: 'windows_native_ja' }));
          } catch {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ text: '', fallback: true }));
          } finally {
            try {
              if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
            } catch {
              // ignore
            }
          }
        })();
        return;
      }

      next();
    });
  };

  return {
    name: 'comiket-local-backend-hub',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [
    react(),
    comiketLocalBackendPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'コミケ席マップ直塗り＆巡回プランナー',
        short_name: 'コミケ席マップ',
        description: 'コミケ配置図の席マス直塗り・ピン自動配置・ルート精査・金種計算・完全オフラインPWA',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        orientation: 'portrait-primary',
        start_url: './',
        share_target: {
          action: './',
          method: 'GET',
          enctype: 'application/x-www-form-urlencoded',
          params: {
            title: 'shared_title',
            text: 'shared_text',
            url: 'shared_url',
          },
        },
        icons: [
          {
            src: 'icon.svg',
            sizes: '192x192 512x512',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,mjs}'],
        globIgnores: ['**/preset-maps/*.pdf'],
        navigateFallbackDenylist: [/^\/__/],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /\/__.*$/,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /\/preset-maps\/.*\.pdf$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'comiket-preset-pdfs',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 90,
              },
            },
          },
        ],
      },
    }),
  ],
});
