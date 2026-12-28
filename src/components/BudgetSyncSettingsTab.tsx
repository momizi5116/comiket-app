import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Coins,
  Copy,
  Download,
  FileJson,
  FileUp,
  Grid,
  RefreshCw,
  Settings,
  Sun,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import {
  AppSettings,
  BlockDefinition,
  Circle,
  LocationType,
  MapAsset,
  RoutePlan,
} from '../types';
import {
  BudgetPriorityFilter,
  calculateBudgetSummary,
  calculateRequesterSettlements,
} from '../core/currencyCalc';
import {
  buildSyncExportPayload,
  mergeSyncPayload,
  parseSyncJsonText,
  SyncMergeResult,
} from '../core/syncMerge';
import {
  C109_PRESET_PDFS,
  C109PresetPdfMeta,
  importPdfFileToMapAssets,
  loadC109PresetPdfToMapAssets,
} from '../utils/pdfLoader';

interface BudgetSyncSettingsTabProps {
  settings: AppSettings;
  mapAssets: MapAsset[];
  blockDefinitions: BlockDefinition[];
  circles: Circle[];
  routePlans: RoutePlan[];
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onApplySyncMerge: (merged: SyncMergeResult) => Promise<void>;
  onAddMapAssets: (assets: MapAsset[]) => Promise<void>;
  onUpdateMapAsset: (asset: MapAsset) => Promise<void>;
  onDeleteMapAsset: (assetId: string) => Promise<void>;
  onImportBlockDefinitions: (defs: BlockDefinition[]) => Promise<void>;
  onResetSampleData: () => Promise<void>;
}

const AI_PROMPT_HEADER = `あなたはコミックマーケット巡回プランナーPWA（comiket_sync_v1 形式）のデータ編集アシスタントです。
以下のルールを厳守して、添付した JSON を更新し、有効な JSON のみを出力してください。
1. schemaVersion: "comiket_sync_v1" および既存の blockDefinitions はそのまま維持する。
2. 既存サークルの status / purchasedQty / manualRect / menuUrls は勝手に初期化・削除しない。
3. spaceKey は "\${dayIndex}_\${hall}_\${block}_\${spaceNo}_\${spaceSide}" 形式で記述する。

【依頼内容】
（ここに「1日目 東3 カ-14b ○○亭 新刊700円を追加」などを記入してください）

--- 現在の同期JSON ---
`;

export const BudgetSyncSettingsTab: React.FC<BudgetSyncSettingsTabProps> = ({
  settings,
  mapAssets,
  blockDefinitions,
  circles,
  routePlans,
  onUpdateSettings,
  onApplySyncMerge,
  onAddMapAssets,
  onUpdateMapAsset,
  onDeleteMapAsset,
  onImportBlockDefinitions,
  onResetSampleData,
}) => {
  // 予算集計フィルタ
  const [budgetDayScope, setBudgetDayScope] = useState<'ACTIVE_DAY' | 'ALL_DAYS'>('ALL_DAYS');
  const [budgetPrioFilter, setBudgetPrioFilter] = useState<BudgetPriorityFilter>('ALL');
  const [denomMode, setDenomMode] = useState<'PLANNED' | 'REMAINING'>('PLANNED');

  // JSON同期ステート
  const [syncInputText, setSyncInputText] = useState('');
  const [forceOverwriteStatus, setForceOverwriteStatus] = useState(false);
  const [syncPreview, setSyncPreview] = useState<SyncMergeResult | null>(null);
  const [syncStatusMsg, setSyncStatusMsg] = useState<string | null>(null);
  const [syncErrorMsg, setSyncErrorMsg] = useState<string | null>(null);

  // PDF読み込み進捗
  const [pdfLoadingMsg, setPdfLoadingMsg] = useState<string | null>(null);

  const scopedCircles = useMemo(
    () =>
      budgetDayScope === 'ALL_DAYS'
        ? circles
        : circles.filter((c) => c.dayIndex === settings.activeDay),
    [circles, budgetDayScope, settings.activeDay]
  );

  const summaryS = useMemo(
    () => calculateBudgetSummary(scopedCircles, 'S_ONLY'),
    [scopedCircles]
  );
  const summarySA = useMemo(
    () => calculateBudgetSummary(scopedCircles, 'S_AND_A'),
    [scopedCircles]
  );
  const summaryAll = useMemo(
    () => calculateBudgetSummary(scopedCircles, 'ALL'),
    [scopedCircles]
  );

  const activeBudgetSummary =
    budgetPrioFilter === 'S_ONLY'
      ? summaryS
      : budgetPrioFilter === 'S_AND_A'
        ? summarySA
        : summaryAll;

  const displayedDenoms =
    denomMode === 'PLANNED'
      ? activeBudgetSummary.plannedDenominations
      : activeBudgetSummary.remainingDenominations;

  // おつかい依頼主別サマリー
  const requesterSettlements = useMemo(
    () => calculateRequesterSettlements(circles),
    [circles]
  );

  const copySettlementText = async (reqName: string) => {
    const target = requesterSettlements.find((r) => r.requesterName === reqName);
    if (!target) return;
    const lines = [
      `【${settings.eventName} おつかい精算明細：${target.requesterName} 様】`,
      `購入確定合計: ¥${target.purchasedAmount.toLocaleString()} (予定: ¥${target.plannedAmount.toLocaleString()})`,
      ...target.items.map(
        (it) =>
          `・${it.circleName} (${it.spaceLabel})「${it.itemTitle}」¥${it.unitPrice.toLocaleString()} × 購入${it.purchasedQty} (予定${it.plannedQty})`
      ),
    ];
    await navigator.clipboard.writeText(lines.join('\n'));
    setSyncStatusMsg(`「${reqName}」様向けの精算明細をクリップボードにコピーしました！`);
    setTimeout(() => setSyncStatusMsg(null), 3500);
  };

  // JSON同期エクスポート生成
  const buildCurrentJsonString = () => {
    const payload = buildSyncExportPayload({
      event: { name: settings.eventName, dayCount: settings.dayCount },
      blockDefinitions,
      circles,
      routePlans,
    });
    return JSON.stringify(payload, null, 2);
  };

  const handleCopySyncJson = async (withAiPrompt: boolean) => {
    const json = buildCurrentJsonString();
    const content = withAiPrompt ? `${AI_PROMPT_HEADER}${json}` : json;
    await navigator.clipboard.writeText(content);
    setSyncStatusMsg(
      withAiPrompt
        ? 'AI編集指示プロンプト＋現在の同期JSONをコピーしました！そのままChatGPT/Claude/Geminiに貼り付けられます。'
        : '現在の同期JSON（comiket_sync_v1）をクリップボードにコピーしました！'
    );
    setTimeout(() => setSyncStatusMsg(null), 4000);
  };

  const handleDownloadSyncJson = () => {
    const json = buildCurrentJsonString();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${settings.eventName}_comiket_sync_v1.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePreviewSync = (rawText: string) => {
    setSyncErrorMsg(null);
    try {
      const payload = parseSyncJsonText(rawText);
      const preview = mergeSyncPayload(
        {
          event: { name: settings.eventName, dayCount: settings.dayCount },
          circles,
          blockDefinitions,
          routePlans,
        },
        payload,
        {
          forceOverwriteStatus,
          defaultMapAssetId: settings.activeMapAssetId,
        }
      );
      setSyncPreview(preview);
    } catch (err) {
      setSyncPreview(null);
      setSyncErrorMsg(
        err instanceof Error ? err.message : 'JSONの解析に失敗しました。'
      );
    }
  };

  const handleConfirmSyncMerge = async () => {
    if (!syncPreview) return;
    await onApplySyncMerge(syncPreview);
    setSyncStatusMsg(
      `同期マージ完了：新規 ${syncPreview.summary.addedCirclesCount}件 / 更新 ${syncPreview.summary.updatedCirclesCount}件 / 保護 ${syncPreview.summary.protectedCirclesCount}件`
    );
    setSyncPreview(null);
    setSyncInputText('');
    setTimeout(() => setSyncStatusMsg(null), 5000);
  };

  // PDFマップ読み込み
  const handlePdfUpload = async (file: File) => {
    setPdfLoadingMsg(`「${file.name}」を高解像度画像へ変換中...`);
    try {
      const assets = await importPdfFileToMapAssets(
        file,
        mapAssets.length + 1,
        (curr, total) => {
          setPdfLoadingMsg(`PDFページ変換中 (${curr} / ${total})...`);
        }
      );
      await onAddMapAssets(assets);
      setPdfLoadingMsg(null);
      setSyncStatusMsg(`PDFから ${assets.length} ページのマップをオフライン保存しました！`);
      setTimeout(() => setSyncStatusMsg(null), 4000);
    } catch (err) {
      setPdfLoadingMsg(null);
      setSyncErrorMsg(
        err instanceof Error ? err.message : 'PDFの読み込みに失敗しました。'
      );
    }
  };

  const handleLoadC109Preset = async (preset: C109PresetPdfMeta) => {
    setPdfLoadingMsg(`「${preset.label}」を高解像度レンダリング中...`);
    try {
      const assets = await loadC109PresetPdfToMapAssets(preset, mapAssets.length + 1);
      await onAddMapAssets(assets);
      setPdfLoadingMsg(null);
      setSyncStatusMsg(`「${preset.label}」をIndexedDBにオフラインキャッシュしました！`);
      setTimeout(() => setSyncStatusMsg(null), 4000);
    } catch (err) {
      setPdfLoadingMsg(null);
      setSyncErrorMsg(
        err instanceof Error ? err.message : 'プリセットPDFの変換に失敗しました。'
      );
    }
  };

  // ブロック定義JSON単体エクスポート／インポート
  const handleExportBlocksJson = () => {
    const json = JSON.stringify(blockDefinitions, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${settings.eventName}_block_definitions.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBlocksJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const arr: BlockDefinition[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.blockDefinitions)
          ? parsed.blockDefinitions
          : [];
      if (arr.length === 0) {
        window.alert('有効な BlockDefinition 配列が見つかりませんでした。');
        return;
      }
      await onImportBlockDefinitions(arr);
      setSyncStatusMsg(`${arr.length} 件のブロック枠定義をインポートしました！`);
      setTimeout(() => setSyncStatusMsg(null), 4000);
    } catch {
      window.alert('ブロック定義JSONの読み込みに失敗しました。');
    }
  };

  return (
    <div className="mx-auto h-full max-w-5xl space-y-5 overflow-y-auto p-3 pb-24 sm:p-4">
      {syncStatusMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-600 bg-emerald-950/80 px-3.5 py-2.5 text-xs font-bold text-emerald-200 shadow">
          <Check className="h-4 w-4 flex-none text-emerald-400" />
          {syncStatusMsg}
        </div>
      )}
      {syncErrorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-600 bg-rose-950/80 px-3.5 py-2.5 text-xs font-bold text-rose-200 shadow">
          <AlertTriangle className="h-4 w-4 flex-none text-rose-400" />
          {syncErrorMsg}
        </div>
      )}

      {/* 1. 予算・実績支出・お釣りなし推奨準備金種表 */}
      <section className="hc-card rounded-2xl border border-slate-800 bg-slate-900 p-4 shadow">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Coins className="h-5 w-5 text-amber-400" />
            <h2 className="text-sm font-extrabold text-white">
              予算・支出管理 ＆ お釣りなし推奨準備金種
            </h2>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setBudgetDayScope('ALL_DAYS')}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                budgetDayScope === 'ALL_DAYS'
                  ? 'bg-sky-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              全日程合算
            </button>
            <button
              type="button"
              onClick={() => setBudgetDayScope('ACTIVE_DAY')}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                budgetDayScope === 'ACTIVE_DAY'
                  ? 'bg-sky-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              {settings.activeDay}日目のみ
            </button>
          </div>
        </div>

        {/* 優先度別サマリー切替カード（Sのみ / S+A / 全件） */}
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {(
            [
              { id: 'S_ONLY', title: 'S優先のみ', data: summaryS },
              { id: 'S_AND_A', title: 'S + A 優先', data: summarySA },
              { id: 'ALL', title: '全登録サークル', data: summaryAll },
            ] as const
          ).map((card) => {
            const active = budgetPrioFilter === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => setBudgetPrioFilter(card.id)}
                className={`rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-amber-400 bg-slate-950 ring-1 ring-amber-400/40'
                    : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-300">{card.title}</span>
                  <span className="text-[11px] text-slate-400">{card.data.circleCount}件</span>
                </div>
                <div className="mt-1 font-mono text-lg font-black text-white">
                  ¥{card.data.plannedTotal.toLocaleString()}
                </div>
                <div className="mt-1 flex justify-between text-[11px]">
                  <span className="text-emerald-400">
                    支出済 ¥{card.data.spentTotal.toLocaleString()}
                  </span>
                  <span className="text-amber-300">
                    残 ¥{card.data.remainingTotal.toLocaleString()}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* お釣りなし金種ブレークダウン */}
        <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/80 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-200">
              各サークル小計ごとにお釣りが出ない推奨枚数（合算）
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setDenomMode('PLANNED')}
                className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                  denomMode === 'PLANNED'
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                出発前の全予定ベース
              </button>
              <button
                type="button"
                onClick={() => setDenomMode('REMAINING')}
                className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                  denomMode === 'REMAINING'
                    ? 'bg-emerald-400 text-slate-950'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                未訪問の残り必要枚数
              </button>
            </div>
          </div>

          <div className="grid grid-cols-5 gap-2 text-center">
            {[
              { label: '1万円札', count: displayedDenoms.note10000, unit: '枚', accent: 'text-slate-200' },
              { label: '5千円札', count: displayedDenoms.note5000, unit: '枚', accent: 'text-purple-300' },
              { label: '千円札', count: displayedDenoms.note1000, unit: '枚', accent: 'text-sky-300' },
              { label: '500円玉', count: displayedDenoms.coin500, unit: '枚', accent: 'text-amber-300' },
              { label: '100円玉', count: displayedDenoms.coin100, unit: '枚', accent: 'text-emerald-300' },
            ].map((d) => (
              <div
                key={d.label}
                className="rounded-xl border border-slate-800 bg-slate-900 p-2.5"
              >
                <div className="text-[11px] font-semibold text-slate-400">{d.label}</div>
                <div className={`mt-1 font-mono text-lg font-black ${d.accent}`}>
                  {d.count}
                  <span className="ml-0.5 text-xs font-normal text-slate-400">{d.unit}</span>
                </div>
              </div>
            ))}
          </div>
          {displayedDenoms.remainderYen > 0 && (
            <p className="mt-2 text-[11px] text-amber-300">
              ※100円未満の端数合計: ¥{displayedDenoms.remainderYen}
            </p>
          )}
        </div>
      </section>

      {/* 2. おつかい（代理購入）依頼主別 精算サマリー */}
      {requesterSettlements.length > 0 && (
        <section className="hc-card rounded-2xl border border-slate-800 bg-slate-900 p-4 shadow">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-sky-400" />
            <h2 className="text-sm font-extrabold text-white">
              おつかい（代理購入）依頼主別 精算サマリー
            </h2>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {requesterSettlements.map((req) => (
              <div
                key={req.requesterName}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-extrabold text-amber-300">
                    {req.requesterName}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copySettlementText(req.requesterName)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-sky-300 hover:bg-slate-700"
                  >
                    <Copy className="h-3 w-3" />
                    明細コピー
                  </button>
                </div>
                <div className="mt-1 flex gap-3 font-mono">
                  <span className="text-emerald-300 font-bold">
                    購入確定: ¥{req.purchasedAmount.toLocaleString()}
                  </span>
                  <span className="text-slate-400">
                    (予定: ¥{req.plannedAmount.toLocaleString()})
                  </span>
                </div>
                <ul className="mt-2 space-y-1 text-[11px] text-slate-300">
                  {req.items.map((it, idx) => (
                    <li key={idx} className="truncate">
                      ・{it.circleName}「{it.itemTitle}」¥{it.unitPrice.toLocaleString()} × 購
                      {it.purchasedQty}/予{it.plannedQty}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3. PC・AI 双方向JSON同期（comiket_sync_v1 / 差分マージ保護ルール対応） */}
      <section className="hc-card rounded-2xl border border-slate-800 bg-slate-900 p-4 shadow">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileJson className="h-5 w-5 text-emerald-400" />
            <h2 className="text-sm font-extrabold text-white">
              PC・AI 双方向JSON同期（comiket_sync_v1 差分マージ）
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopySyncJson(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-purple-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-purple-500"
            >
              <Bot className="h-3.5 w-3.5" />
              AI指示文＋JSONをコピー
            </button>
            <button
              type="button"
              onClick={() => void handleCopySyncJson(false)}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700"
            >
              <Copy className="h-3.5 w-3.5" />
              JSONコピー
            </button>
            <button
              type="button"
              onClick={handleDownloadSyncJson}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-bold text-sky-300 hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5" />
              JSON書き出し
            </button>
          </div>
        </div>

        <p className="mt-1.5 text-xs text-slate-400">
          端末内の保存済お品書き画像（IndexedDB）・手動微調整座標・購入済/後回し/完売ステータスは自動的に保護されます。
        </p>

        <textarea
          rows={4}
          value={syncInputText}
          onChange={(e) => {
            setSyncInputText(e.target.value);
            setSyncPreview(null);
          }}
          placeholder="PCやAIが出力した comiket_sync_v1 JSON をここに貼り付けるか、下の「JSONファイル読込」を選択してください..."
          className="mt-2.5 w-full rounded-xl border border-slate-700 bg-slate-950 p-2.5 font-mono text-xs text-white placeholder:text-slate-500"
        />

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700">
              <Upload className="h-3.5 w-3.5 text-sky-400" />
              JSONファイル読込
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    const txt = await f.text();
                    setSyncInputText(txt);
                    handlePreviewSync(txt);
                    e.target.value = '';
                  }
                }}
              />
            </label>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={forceOverwriteStatus}
                onChange={(e) => {
                  setForceOverwriteStatus(e.target.checked);
                  if (syncInputText.trim()) {
                    handlePreviewSync(syncInputText);
                  }
                }}
                className="rounded border-slate-600"
              />
              購入済/後回し/完売ステータスも強制上書きする
            </label>
          </div>

          <button
            type="button"
            disabled={!syncInputText.trim()}
            onClick={() => handlePreviewSync(syncInputText)}
            className="rounded-xl bg-sky-500 px-4 py-1.5 text-xs font-extrabold text-slate-950 shadow hover:bg-sky-400 disabled:opacity-40"
          >
            差分プレビューを確認
          </button>
        </div>

        {/* 差分プレビュー結果＆確定 */}
        {syncPreview && (
          <div className="mt-3 rounded-xl border border-sky-600 bg-slate-950 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 font-bold">
                <span className="rounded bg-emerald-950 px-2 py-1 text-emerald-300">
                  新規 {syncPreview.summary.addedCirclesCount}件
                </span>
                <span className="rounded bg-sky-950 px-2 py-1 text-sky-300">
                  更新 {syncPreview.summary.updatedCirclesCount}件
                </span>
                <span className="rounded bg-amber-950 px-2 py-1 text-amber-300">
                  保護 {syncPreview.summary.protectedCirclesCount}件
                </span>
                {(syncPreview.summary.addedBlocksCount > 0 ||
                  syncPreview.summary.updatedBlocksCount > 0) && (
                  <span className="rounded bg-cyan-950 px-2 py-1 text-cyan-300">
                    ブロック定義 +{syncPreview.summary.addedBlocksCount} / 更新
                    {syncPreview.summary.updatedBlocksCount}
                  </span>
                )}
                {(syncPreview.summary.addedRoutesCount > 0 ||
                  syncPreview.summary.updatedRoutesCount > 0) && (
                  <span className="rounded bg-purple-950 px-2 py-1 text-purple-300">
                    ルート案 +{syncPreview.summary.addedRoutesCount} / 更新
                    {syncPreview.summary.updatedRoutesCount}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleConfirmSyncMerge()}
                className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-extrabold text-slate-950 shadow hover:bg-emerald-400"
              >
                <Check className="h-4 w-4" />
                この内容でマージを確定
              </button>
            </div>

            {syncPreview.summary.circleChanges.length > 0 && (
              <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto border-t border-slate-800 pt-2 text-[11px] text-slate-300">
                {syncPreview.summary.circleChanges.map((ch) => (
                  <li key={ch.spaceKey}>
                    <span
                      className={`mr-1.5 font-bold ${
                        ch.action === 'added'
                          ? 'text-emerald-400'
                          : ch.action === 'protected'
                            ? 'text-amber-300'
                            : 'text-sky-300'
                      }`}
                    >
                      [{ch.action === 'added' ? '新規' : ch.action === 'protected' ? '保護更新' : '更新'}]
                    </span>
                    {ch.spaceKey}「{ch.circleName}」 — {ch.notes.join(' / ')}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* 4. PDF/画像マップ読み込み＆ページ管理（C109全4枚ワンタッププリセット＋任意PDF/画像対応） */}
      <section className="hc-card rounded-2xl border border-slate-800 bg-slate-900 p-4 shadow">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileUp className="h-5 w-5 text-sky-400" />
            <h2 className="text-sm font-extrabold text-white">
              PDF・画像マップ取り込み ＆ 見やすい整理マップ生成管理
            </h2>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 shadow hover:bg-sky-400">
            <FileUp className="h-4 w-4" />
            PDF / 画像マップを取り込む
            <input
              type="file"
              accept="application/pdf,.pdf,image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  void handlePdfUpload(f);
                  e.target.value = '';
                }
              }}
            />
          </label>
        </div>

        {pdfLoadingMsg && (
          <div className="mt-2 rounded-xl border border-sky-600 bg-sky-950/60 px-3 py-2 text-xs font-bold text-sky-200">
            {pdfLoadingMsg}
          </div>
        )}

        {/* 同梱C109公式配置図プリセットワンタップ取込 */}
        <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <div className="mb-2 text-xs font-bold text-slate-200">
            C109 公式B4配置図プリセット（ワンタップで高解像度変換＆オフライン保存）
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {C109_PRESET_PDFS.map((preset) => {
              const alreadyLoaded = mapAssets.some((m) => m.presetId === preset.presetId);
              return (
                <button
                  key={preset.presetId}
                  type="button"
                  disabled={Boolean(pdfLoadingMsg)}
                  onClick={() => void handleLoadC109Preset(preset)}
                  className="flex items-center justify-between rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-left text-xs hover:border-sky-500 hover:bg-slate-800 disabled:opacity-50"
                >
                  <span className="font-bold text-white">{preset.label}</span>
                  <span
                    className={`ml-2 flex-none rounded px-1.5 py-0.5 text-[10px] font-bold ${
                      alreadyLoaded
                        ? 'bg-emerald-950 text-emerald-300'
                        : 'bg-sky-950 text-sky-300'
                    }`}
                  >
                    {alreadyLoaded ? '再読込' : '読込'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 保存済マップ一覧 */}
        <div className="mt-3 space-y-2">
          {mapAssets.map((asset) => (
            <div
              key={asset.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 text-xs"
            >
              <div className="min-w-0 flex-1">
                <input
                  type="text"
                  value={asset.name}
                  onChange={(e) =>
                    void onUpdateMapAsset({ ...asset, name: e.target.value })
                  }
                  className="w-full max-w-sm rounded border border-transparent bg-transparent px-1 py-0.5 font-bold text-white hover:border-slate-700 focus:border-sky-500 focus:bg-slate-900 focus:outline-none"
                />
                <div className="px-1 text-[11px] text-slate-400">
                  解像度: {asset.width}×{asset.height}px / 対象ホール:{' '}
                  {asset.halls.join('・')} / ブロック定義:{' '}
                  {blockDefinitions.filter((b) => b.mapAssetId === asset.id).length}件
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void onUpdateSettings({ activeMapAssetId: asset.id })}
                  className={`rounded-lg px-2.5 py-1 font-bold ${
                    settings.activeMapAssetId === asset.id
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {settings.activeMapAssetId === asset.id ? '表示中' : '表示切替'}
                </button>
                {mapAssets.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`マップ「${asset.name}」を削除しますか？`)) {
                        void onDeleteMapAsset(asset.id);
                      }
                    }}
                    className="rounded-lg bg-slate-800 p-1.5 text-rose-300 hover:bg-rose-950"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 5. ブロック定義JSON入出力 ＆ イベント・屋外表示設定 */}
      <section className="hc-card rounded-2xl border border-slate-800 bg-slate-900 p-4 shadow">
        <div className="flex items-center gap-2">
          <Settings className="h-5 w-5 text-slate-300" />
          <h2 className="text-sm font-extrabold text-white">
            ブロック枠定義（キャリブレーション）共有 ＆ アプリ設定
          </h2>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportBlocksJson}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-700 bg-cyan-950/50 px-3 py-2 text-xs font-bold text-cyan-200 hover:bg-cyan-900/60"
          >
            <Grid className="h-3.5 w-3.5" />
            ブロック定義JSONを書き出し ({blockDefinitions.length}件)
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700">
            <Upload className="h-3.5 w-3.5 text-cyan-400" />
            ブロック定義JSONを読み込み
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  void handleImportBlocksJson(f);
                  e.target.value = '';
                }
              }}
            />
          </label>

          <button
            type="button"
            onClick={() =>
              void onUpdateSettings({ highContrast: !settings.highContrast })
            }
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold ${
              settings.highContrast
                ? 'bg-yellow-400 text-black'
                : 'border border-slate-700 bg-slate-800 text-slate-200'
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
            屋外向け高コントラスト: {settings.highContrast ? 'ON' : 'OFF'}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-800 pt-3 text-xs sm:grid-cols-6">
          <div>
            <label className="mb-1 block text-slate-400">イベント名</label>
            <input
              type="text"
              value={settings.eventName}
              onChange={(e) => void onUpdateSettings({ eventName: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-bold text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-slate-400">開催日数</label>
            <select
              value={settings.dayCount}
              onChange={(e) => void onUpdateSettings({ dayCount: Number(e.target.value) })}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
            >
              <option value={2}>2日間</option>
              <option value={3}>3日間 (C109)</option>
              <option value={4}>4日間</option>
            </select>
          </div>
          {(
            [
              { key: 'shutter', label: 'シャッター待機(分)' },
              { key: 'wall', label: '壁待機(分)' },
              { key: 'corner', label: '誕席待機(分)' },
              { key: 'island', label: '島中待機(分)' },
            ] as Array<{ key: LocationType; label: string }>
          ).map((w) => (
            <div key={w.key}>
              <label className="mb-1 block text-slate-400">{w.label}</label>
              <input
                type="number"
                min={0}
                max={180}
                value={settings.defaultWaits[w.key]}
                onChange={(e) =>
                  void onUpdateSettings({
                    defaultWaits: {
                      ...settings.defaultWaits,
                      [w.key]: Number(e.target.value),
                    },
                  })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white"
              />
            </div>
          ))}
        </div>

        <div className="mt-4 flex justify-end border-t border-slate-800 pt-3">
          <button
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  '初期サンプルデータ（東1-3サンプル配置図＋サンプルサークル5件）へリセットしますか？（保存済のお品書き画像は保持されます）'
                )
              ) {
                void onResetSampleData();
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-800/70 bg-rose-950/40 px-3 py-1.5 text-xs font-bold text-rose-300 hover:bg-rose-900/60"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            サンプル初期状態に復元
          </button>
        </div>
      </section>
    </div>
  );
};
