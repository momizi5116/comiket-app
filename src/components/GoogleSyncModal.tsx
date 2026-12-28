import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cloud,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  Table2,
  X,
} from 'lucide-react';
import {
  GOOGLE_APPS_SCRIPT_TEMPLATE,
  GoogleSyncConfig,
  isGoogleSyncConfigured,
  saveGoogleSyncConfig,
} from '../utils/googleCloudSync';

interface GoogleSyncModalProps {
  isOpen: boolean;
  config: GoogleSyncConfig;
  isSyncing: boolean;
  onClose: () => void;
  onChangeConfig: (next: GoogleSyncConfig) => void;
  onRunOneTapSync: (cfg?: GoogleSyncConfig) => Promise<void>;
}

export const GoogleSyncModal: React.FC<GoogleSyncModalProps> = ({
  isOpen,
  config,
  isSyncing,
  onClose,
  onChangeConfig,
  onRunOneTapSync,
}) => {
  const [draft, setDraft] = useState<GoogleSyncConfig>(config);
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showScriptCode, setShowScriptCode] = useState<boolean>(false);

  const handleCopyScript = async () => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_TEMPLATE);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = GOOGLE_APPS_SCRIPT_TEMPLATE;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    setShowScriptCode(true);
    if (ok) {
      setCopiedMsg('連携用スクリプト（全33行）をコピーしました！Apps Script画面で Ctrl+V で貼り付けてください。');
      setTimeout(() => setCopiedMsg(null), 4500);
    } else {
      setErrorMsg('自動コピーがブラウザにブロックされました。下に表示されたコード欄を全選択(Ctrl+A)してコピー(Ctrl+C)してください。');
    }
  };

  if (!isOpen) return null;

  const configured = isGoogleSyncConfigured(draft);

  const handleSaveAndSync = async () => {
    setErrorMsg(null);
    saveGoogleSyncConfig(draft);
    onChangeConfig(draft);
    if (!isGoogleSyncConfigured(draft)) {
      setErrorMsg(
        draft.mode === 'gas'
          ? 'Google Apps Script のウェブアプリURL（https://script.google.com/macros/s/.../exec）を入力してください。'
          : 'Google OAuth クライアントID（xxxx.apps.googleusercontent.com）を入力してください。'
      );
      return;
    }
    try {
      await onRunOneTapSync(draft);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Google同期中にエラーが発生しました。'
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3"
      onClick={onClose}
    >
      <div
        className="hc-card max-h-[92vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-4 text-xs shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
          <div className="flex items-center gap-2">
            <Cloud className="h-5 w-5 text-emerald-400" />
            <h2 className="text-base font-extrabold text-white">
              Google ワンタップ連携（PC ⇔ スマホ自動同期）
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

        <p className="text-slate-300">
          一度繋ぐだけで、以降は画面上部の <strong>「☁️ Google同期」ボタンを1タップ</strong>（または自動同期ONで0タップ）するだけで、PCとスマホの全サークル・お品書き画像・ルート案がGoogleクラウド経由で双方向同期されます。
        </p>

        {copiedMsg && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-600 bg-emerald-950/80 px-3 py-2 font-bold text-emerald-200">
            <Check className="h-4 w-4 flex-none text-emerald-400" />
            <span>{copiedMsg}</span>
          </div>
        )}
        {errorMsg && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-600 bg-rose-950/80 px-3 py-2 font-bold text-rose-200">
            <AlertTriangle className="h-4 w-4 flex-none text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* 連携方式タブ切替 */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setDraft({ ...draft, mode: 'gas' })}
            className={`rounded-xl border p-2.5 text-left transition ${
              draft.mode === 'gas'
                ? 'border-emerald-400 bg-emerald-950/40 text-white'
                : 'border-slate-800 bg-slate-950 text-slate-400'
            }`}
          >
            <div className="flex items-center gap-1.5 font-extrabold text-emerald-300">
              <Table2 className="h-4 w-4" />
              方式A：スプレッドシート＆Drive連携
            </div>
            <div className="mt-0.5 text-[11px] text-slate-300">
              【おすすめ・約1分】GCP登録不要・ログイン切れなし・スプレッドシートにも一覧表を自動作成！
            </div>
          </button>

          <button
            type="button"
            onClick={() => setDraft({ ...draft, mode: 'oauth' })}
            className={`rounded-xl border p-2.5 text-left transition ${
              draft.mode === 'oauth'
                ? 'border-sky-400 bg-sky-950/40 text-white'
                : 'border-slate-800 bg-slate-950 text-slate-400'
            }`}
          >
            <div className="flex items-center gap-1.5 font-extrabold text-sky-300">
              <Cloud className="h-4 w-4" />
              方式B：Googleアカウント OAuth直結
            </div>
            <div className="mt-0.5 text-[11px] text-slate-300">
              Google Cloud の OAuth クライアントIDを使って Google Drive API に直接サインインします。
            </div>
          </button>
        </div>

        {/* 方式A: GAS設定 */}
        {draft.mode === 'gas' ? (
          <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/80 p-3.5">
            <div className="font-bold text-white">
              かんたん初期設定（最初の1回だけ・約1分）
            </div>
            <ol className="list-decimal space-y-2 pl-4 text-slate-300">
              <li>
                下のボタンで連携用スクリプトをコピーし、新しいGoogleスプレッドシートを開きます：
                <div className="mt-1.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyScript()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 font-extrabold text-slate-950 hover:bg-emerald-400"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    ① 連携スクリプトをコピー
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowScriptCode((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-bold text-slate-200 hover:bg-slate-700"
                  >
                    {showScriptCode ? 'コードを隠す' : 'コードを表示'}
                  </button>
                  <a
                    href="https://sheets.new"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 font-bold text-sky-300 hover:bg-slate-700"
                  >
                    ② 新規Googleスプレッドシートを開く
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
                {showScriptCode && (
                  <textarea
                    readOnly
                    rows={7}
                    value={GOOGLE_APPS_SCRIPT_TEMPLATE}
                    onFocus={(e) => e.currentTarget.select()}
                    className="mt-2 w-full rounded-xl border border-emerald-700/60 bg-slate-900 p-2.5 font-mono text-[11px] leading-relaxed text-emerald-200 focus:outline-none"
                  />
                )}
              </li>
              <li>
                スプレッドシート上部のメニュー <strong>「拡張機能」→「Apps Script」</strong> を開き、最初から書いてあるコードを消して貼り付け、<strong>必ず <code className="rounded bg-slate-800 px-1 text-amber-300">Ctrl + S</code>（上部の💾保存アイコン）を押して保存</strong>します。
              </li>
              <li>
                右上の <strong>「デプロイ」→「新しいデプロイ」</strong>（更新時は「デプロイを管理」→右上の✏️編集→<strong>バージョン「新バージョン」</strong>）→ 種類で <strong>「ウェブアプリ」</strong> を選び、アクセスできるユーザーを <strong>「全員」</strong> にしてデプロイし、<code>https://script.google.com/macros/s/.../exec</code> のURLを下に貼り付けます。
              </li>
            </ol>

            <div>
              <label className="mb-1 block font-bold text-emerald-300">
                発行されたウェブアプリ URL
              </label>
              <input
                type="url"
                value={draft.gasWebAppUrl}
                onChange={(e) =>
                  setDraft({ ...draft, gasWebAppUrl: e.target.value })
                }
                placeholder="https://script.google.com/macros/s/XXXX.../exec"
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white focus:border-emerald-400 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                ※PCで設定したあと「スマホ共有」QRコードを1回読み取ると、このGoogle連携URLもスマホへ自動引き継ぎされるためスマホでの再入力は不要です！
              </p>
            </div>
          </div>
        ) : (
          /* 方式B: Google OAuth Client ID 設定 */
          <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/80 p-3.5">
            <div className="font-bold text-white">
              Google OAuth 2.0 クライアントID 設定（Google Drive API 直結）
            </div>
            <p className="text-slate-300">
              Google Cloud Console で Google Drive API を有効化し、「認証情報 → OAuth クライアントID（ウェブアプリケーション）」の「承認済みのJavaScript生成元」に{' '}
              <code className="rounded bg-slate-800 px-1.5 py-0.5 text-sky-300">
                {window.location.origin}
              </code>{' '}
              を登録して発行したクライアントIDを入力してください。
            </p>
            <div>
              <label className="mb-1 block font-bold text-sky-300">
                OAuth クライアント ID
              </label>
              <input
                type="text"
                value={draft.oauthClientId}
                onChange={(e) =>
                  setDraft({ ...draft, oauthClientId: e.target.value })
                }
                placeholder="1234567890-xxxxxxx.apps.googleusercontent.com"
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* 自動同期トグル */}
        <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
          <div>
            <div className="font-bold text-white">
              サークル追加・ステータス変更時に自動でGoogleへ保存（オートシンク）
            </div>
            <div className="text-[11px] text-slate-400">
              ONにするとボタンを押さなくても変更の3秒後に自動でGoogleクラウドを更新します
            </div>
          </div>
          <input
            type="checkbox"
            checked={draft.autoSync}
            onChange={(e) => {
              const next = { ...draft, autoSync: e.target.checked };
              setDraft(next);
              saveGoogleSyncConfig(next);
              onChangeConfig(next);
            }}
            className="h-4 w-4 rounded border-slate-600"
          />
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 pt-3">
          <div className="text-[11px] text-slate-400">
            {config.lastSyncedAt
              ? `最終同期: ${new Date(config.lastSyncedAt).toLocaleString('ja-JP')}`
              : '未同期'}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                saveGoogleSyncConfig(draft);
                onChangeConfig(draft);
                onClose();
              }}
              className="rounded-xl border border-slate-700 px-3.5 py-2 font-bold text-slate-300 hover:bg-slate-800"
            >
              設定のみ保存
            </button>
            <button
              type="button"
              disabled={isSyncing}
              onClick={() => void handleSaveAndSync()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 font-extrabold text-slate-950 shadow hover:bg-emerald-400 disabled:opacity-50"
            >
              {isSyncing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              {configured ? '保存して今すぐワンタップ同期' : '設定を保存して同期テスト'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
