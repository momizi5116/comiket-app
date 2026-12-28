import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Download,
  QrCode,
  Share2,
  Smartphone,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import {
  BlockDefinition,
  Circle,
  MenuImageRecord,
  RoutePlan,
} from '../types';
import { buildSyncExportPayload } from '../core/syncMerge';
import { encodePayloadToUrlToken } from '../utils/urlSyncCodec';
import { GoogleSyncConfig, loadGoogleSyncConfig } from '../utils/googleCloudSync';

export interface LiveSyncBundle {
  syncPayload: ReturnType<typeof buildSyncExportPayload>;
  menuImages: MenuImageRecord[];
  googleSyncConfig?: GoogleSyncConfig;
}

interface PhoneShareModalProps {
  isOpen: boolean;
  eventName: string;
  dayCount: number;
  blockDefinitions: BlockDefinition[];
  circles: Circle[];
  routePlans: RoutePlan[];
  menuImages: MenuImageRecord[];
  onClose: () => void;
  onPullFromPcBridge: () => Promise<void>;
  onImportJsonFile: (file: File) => Promise<void>;
}

export const PhoneShareModal: React.FC<PhoneShareModalProps> = ({
  isOpen,
  eventName,
  dayCount,
  blockDefinitions,
  circles,
  routePlans,
  menuImages,
  onClose,
  onPullFromPcBridge,
  onImportJsonFile,
}) => {
  const [lanIps, setLanIps] = useState<string[]>([]);
  const [selectedIp, setSelectedIp] = useState<string>('');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [targetUrl, setTargetUrl] = useState<string>('');
  const [shareUrlWithData, setShareUrlWithData] = useState<string>('');
  const [bridgeReady, setBridgeReady] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // モーダルを開いた時点でローカル同期ブリッジへ最新データを自動登録し、QRコードを生成
  useEffect(() => {
    if (!isOpen) return;

    void (async () => {
      const payload = buildSyncExportPayload({
        event: { name: eventName, dayCount },
        blockDefinitions,
        circles,
        routePlans,
      });

      // 1. URL埋め込みリンク生成（LINE/Discord/メモ共有用）
      try {
        const token = await encodePayloadToUrlToken(payload);
        const baseOrigin = window.location.origin + window.location.pathname;
        setShareUrlWithData(`${baseOrigin}#sync_b64=${token}`);
      } catch {
        setShareUrlWithData('');
      }

      // 2. ローカルPCサーバーのLAN IP取得＆データセット
      try {
        const bundle: LiveSyncBundle = {
          syncPayload: payload,
          menuImages,
          googleSyncConfig: loadGoogleSyncConfig(),
        };
        await fetch('/__live_sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bundle),
        });

        const infoRes = await fetch('/__lan_info');
        if (infoRes.ok) {
          const info = (await infoRes.json()) as { ips: string[] };
          setLanIps(info.ips || []);
          const ip = info.ips?.[0] || window.location.hostname;
          setSelectedIp(ip);
          setBridgeReady(true);
          return;
        }
      } catch {
        // 静的ホスティング時などは現在のURLをそのままQR化
      }

      setBridgeReady(false);
      setSelectedIp(window.location.hostname);
    })();
  }, [
    isOpen,
    eventName,
    dayCount,
    blockDefinitions,
    circles,
    routePlans,
    menuImages,
  ]);

  // 選択IPまたはホスティングURLからQRコードを描画
  useEffect(() => {
    if (!isOpen) return;
    const portPart = window.location.port ? `:${window.location.port}` : '';
    const protocol = window.location.protocol;
    let url = window.location.origin + window.location.pathname;

    if (bridgeReady && selectedIp && selectedIp !== 'localhost' && selectedIp !== '127.0.0.1') {
      url = `${protocol}//${selectedIp}${portPart}/?auto_sync=1`;
    } else if (shareUrlWithData && shareUrlWithData.length < 2600) {
      url = shareUrlWithData;
    }

    setTargetUrl(url);
    void QRCode.toDataURL(url, {
      width: 260,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    }).then(setQrDataUrl);
  }, [isOpen, bridgeReady, selectedIp, shareUrlWithData]);

  if (!isOpen) return null;

  const handleNativeFileShare = async () => {
    const payload = buildSyncExportPayload({
      event: { name: eventName, dayCount },
      blockDefinitions: blockDefinitions.filter(
        (b) => !b.id.startsWith('c109_') && !b.id.startsWith('blk_sample_')
      ),
      circles,
      routePlans,
    });
    const json = JSON.stringify(payload, null, 2);
    const filename = `${eventName}_circles_backup.json`;
    const file = new File([json], filename, { type: 'application/json' });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          title: `${eventName} サークル巡回データ`,
          text: 'コミケ巡回プランナーの同期データファイルです',
          files: [file],
        });
        return;
      } catch {
        // キャンセル時はダウンロードへフォールバック
      }
    }

    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('バックアップファイルを保存しました！LINE・Googleドライブ・Quick Share等でスマホへ送れます。');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3"
      onClick={onClose}
    >
      <div
        className="hc-card max-h-[92vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-4 text-xs shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
          <div className="flex items-center gap-2">
            <Smartphone className="h-5 w-5 text-sky-400" />
            <h2 className="text-base font-extrabold text-white">
              スマホへかんたん共有・データ引き継ぎ
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {statusMsg && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-600 bg-emerald-950/70 px-3 py-2 font-bold text-emerald-200">
            <Check className="h-4 w-4 flex-none text-emerald-400" />
            <span>{statusMsg}</span>
          </div>
        )}

        {/* 方法1: カメラでQRコードをかざすだけ（一番簡単） */}
        <div className="rounded-2xl border border-sky-700/70 bg-slate-950/80 p-3.5">
          <div className="flex items-center gap-1.5 text-sm font-extrabold text-sky-300">
            <QrCode className="h-4 w-4" />
            方法①：スマホのカメラでQRコードを読み取る（最速・ケーブル不要）
          </div>
          <p className="mt-1 text-slate-300">
            {bridgeReady
              ? 'PCと同じ自宅Wi-Fiに繋いだスマホで下のQRコードを読み取ると、アプリが開くと同時に登録済みの全サークル・お品書き画像・ルートがスマホへ自動コピーされます！'
              : 'スマホのカメラで下のQRコードを読み取ると、スマホ側で同じアプリ＆サークルデータをすぐ開けます。'}
          </p>

          {lanIps.length > 1 && (
            <div className="mt-2 flex items-center gap-2">
              <Wifi className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-slate-400">Wi-Fi IP切替:</span>
              <select
                value={selectedIp}
                onChange={(e) => setSelectedIp(e.target.value)}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-white"
              >
                {lanIps.map((ip) => (
                  <option key={ip} value={ip}>
                    {ip}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="mt-3 flex flex-col items-center gap-2">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="スマホ共有QRコード"
                className="h-52 w-52 rounded-xl border-4 border-white bg-white shadow-lg"
              />
            ) : (
              <div className="flex h-52 w-52 items-center justify-center rounded-xl bg-slate-900 text-slate-400">
                QR生成中...
              </div>
            )}
            <code className="max-w-full truncate rounded bg-slate-900 px-2.5 py-1 font-mono text-[11px] text-sky-300">
              {targetUrl}
            </code>
          </div>

          {bridgeReady && (
            <div className="mt-2.5 flex justify-center">
              <button
                type="button"
                onClick={async () => {
                  await onPullFromPcBridge();
                  setStatusMsg('PC側の最新データを受信して同期しました！');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-1.5 font-bold text-sky-300 hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5" />
                （スマホ側で開いている場合）PCの最新データを今すぐ受信
              </button>
            </div>
          )}
        </div>

        {/* 方法2: LINE / Discord / Googleドライブ / Quick Share で送る */}
        <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2.5">
          <div className="flex items-center gap-1.5 text-sm font-extrabold text-amber-300">
            <Share2 className="h-4 w-4" />
            方法②：URLリンク または ファイル1個で送る（別回線・外出先OK）
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {shareUrlWithData && (
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(shareUrlWithData);
                  setStatusMsg(
                    'データ入りの共有URLをコピーしました！LINEのKeepメモやDiscordに貼ってスマホでタップするだけで取り込めます。'
                  );
                }}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2.5 font-extrabold text-slate-950 shadow hover:bg-amber-400"
              >
                <Copy className="h-4 w-4" />
                データ入りURLをコピー
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleNativeFileShare()}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-sky-500 px-3 py-2.5 font-extrabold text-slate-950 shadow hover:bg-sky-400"
            >
              <Share2 className="h-4 w-4" />
              ファイルで共有 / 保存
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-slate-800 pt-2">
            <span className="text-slate-400">受け取ったファイルを取り込む場合：</span>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 font-bold text-white hover:bg-slate-700">
              <Upload className="h-3.5 w-3.5 text-emerald-400" />
              ファイルを選択して復元
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    await onImportJsonFile(f);
                    setStatusMsg('ファイルからデータを同期しました！');
                    e.target.value = '';
                  }
                }}
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};
