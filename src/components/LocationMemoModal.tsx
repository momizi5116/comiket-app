import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, FileText, X } from 'lucide-react';
import { Circle, RoutePlan } from '../types';
import {
  buildLocationMemoTxt,
  downloadPlainTextFile,
  MemoOrderMode,
} from '../utils/memoTxtExporter';

export type MemoScopeType = 'FILTERED' | 'ALL' | number;

interface LocationMemoModalProps {
  isOpen: boolean;
  eventName: string;
  dayCount: number;
  initialScope: MemoScopeType;
  initialOrderMode?: MemoOrderMode;
  selectedRoutePlanId?: string | null;
  allCircles: Circle[];
  filteredCircles?: Circle[];
  routePlans: RoutePlan[];
  onClose: () => void;
}

export const LocationMemoModal: React.FC<LocationMemoModalProps> = ({
  isOpen,
  eventName,
  dayCount,
  initialScope,
  initialOrderMode = 'hall',
  selectedRoutePlanId = null,
  allCircles,
  filteredCircles,
  routePlans,
  onClose,
}) => {
  const [scope, setScope] = useState<MemoScopeType>(initialScope);
  const [orderMode, setOrderMode] = useState<MemoOrderMode>(initialOrderMode);
  const [onlyPending, setOnlyPending] = useState<boolean>(false);
  const [includeAuthorName, setIncludeAuthorName] = useState<boolean>(true);
  const [includeCheckbox, setIncludeCheckbox] = useState<boolean>(true);
  const [requesterFilter, setRequesterFilter] = useState<string>('ALL');
  const [copied, setCopied] = useState<boolean>(false);

  useEffect(() => {
    if (isOpen) {
      setScope(initialScope);
      setOrderMode(initialOrderMode);
      setCopied(false);
    }
  }, [isOpen, initialScope, initialOrderMode]);

  const requesters = useMemo(() => {
    const s = new Set<string>();
    for (const c of allCircles) {
      for (const it of c.items) {
        const name = (it.requesterName ?? '').trim();
        if (name) s.add(name);
      }
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [allCircles]);

  const scopedCircles = useMemo(() => {
    if (scope === 'FILTERED' && filteredCircles) {
      return filteredCircles;
    }
    if (scope === 'ALL' || scope === 'FILTERED') {
      return allCircles;
    }
    return allCircles.filter((c) => c.dayIndex === scope);
  }, [scope, allCircles, filteredCircles]);

  const scopeLabel = useMemo(() => {
    if (scope === 'FILTERED') return '絞り込み中リスト';
    if (scope === 'ALL') return '全日程';
    return `${scope}日目`;
  }, [scope]);

  const memoText = useMemo(() => {
    return buildLocationMemoTxt(scopedCircles, {
      eventName,
      scopeLabel,
      orderMode,
      routePlans,
      selectedRoutePlanId,
      onlyPending,
      includeAuthorName,
      includeCheckbox,
      requesterFilter,
    });
  }, [
    scopedCircles,
    eventName,
    scopeLabel,
    orderMode,
    routePlans,
    selectedRoutePlanId,
    onlyPending,
    includeAuthorName,
    includeCheckbox,
    requesterFilter,
  ]);

  if (!isOpen) return null;

  const handleDownloadTxt = () => {
    const suffix =
      scope === 'ALL'
        ? '全日程'
        : scope === 'FILTERED'
          ? '一覧'
          : `${scope}日目`;
    const orderSuffix = orderMode === 'route' ? '_ルート順' : '';
    const reqSuffix = requesterFilter !== 'ALL' ? `_${requesterFilter}分` : '';
    const filename = `${eventName || 'C109'}_${suffix}${orderSuffix}${reqSuffix}_場所メモ.txt`;
    downloadPlainTextFile(memoText, filename);
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(memoText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      window.alert('コピーに失敗しました。下のプレビュー欄から選択してコピーしてください。');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ヘッダー */}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="text-sm font-extrabold text-white">
                配布・おつかい用「場所メモ一覧 (.txt)」出力
              </h2>
              <p className="text-[11px] text-emerald-300">
                購入品・個数つき ／ 値段・金額表記は一切含まれません
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* オプション切替バー */}
        <div className="space-y-2.5 border-b border-slate-800 bg-slate-950/60 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-400">対象:</span>
            {filteredCircles && (
              <button
                type="button"
                onClick={() => setScope('FILTERED')}
                className={`rounded-lg px-2.5 py-1 font-bold transition ${
                  scope === 'FILTERED'
                    ? 'bg-sky-500 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                現在の絞り込み ({filteredCircles.length}件)
              </button>
            )}
            {Array.from({ length: Math.max(3, dayCount) }, (_, i) => i + 1).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setScope(d)}
                className={`rounded-lg px-2.5 py-1 font-bold transition ${
                  scope === d
                    ? 'bg-sky-500 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {d}日目 ({allCircles.filter((c) => c.dayIndex === d).length}件)
              </button>
            ))}
            <button
              type="button"
              onClick={() => setScope('ALL')}
              className={`rounded-lg px-2.5 py-1 font-bold transition ${
                scope === 'ALL'
                  ? 'bg-sky-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              全日程 ({allCircles.length}件)
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-400">並び順:</span>
              <button
                type="button"
                onClick={() => setOrderMode('hall')}
                className={`rounded-lg px-2.5 py-1 font-bold transition ${
                  orderMode === 'hall'
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                ホール・スペース順
              </button>
              <button
                type="button"
                onClick={() => setOrderMode('route')}
                className={`rounded-lg px-2.5 py-1 font-bold transition ${
                  orderMode === 'route'
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                巡回ルート順
              </button>

              {requesters.length > 0 && (
                <select
                  value={requesterFilter}
                  onChange={(e) => setRequesterFilter(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                >
                  <option value="ALL">すべての購入品</option>
                  {requesters.map((r) => (
                    <option key={r} value={r}>
                      依頼主「{r}」のみ
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
              <label className="inline-flex cursor-pointer items-center gap-1">
                <input
                  type="checkbox"
                  checked={onlyPending}
                  onChange={(e) => setOnlyPending(e.target.checked)}
                  className="rounded border-slate-600"
                />
                未購入のみ
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1">
                <input
                  type="checkbox"
                  checked={includeAuthorName}
                  onChange={(e) => setIncludeAuthorName(e.target.checked)}
                  className="rounded border-slate-600"
                />
                作家名を併記
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1">
                <input
                  type="checkbox"
                  checked={includeCheckbox}
                  onChange={(e) => setIncludeCheckbox(e.target.checked)}
                  className="rounded border-slate-600"
                />
                □チェック枠
              </label>
            </div>
          </div>
        </div>

        {/* テキストプレビュー */}
        <div className="flex-1 overflow-y-auto p-4">
          <pre className="max-h-[46vh] overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-200">
            {memoText}
          </pre>
        </div>

        {/* フッターアクション */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900 px-4 py-3">
          <span className="text-[11px] text-slate-400">
            LINE・Discord等への貼り付けや、スマホ・印刷での受け渡しにそのまま使えます
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyText()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-100 hover:bg-slate-700"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  コピーしました
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  テキストをコピー
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownloadTxt}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-extrabold text-slate-950 shadow hover:bg-amber-300"
            >
              <Download className="h-4 w-4" />
              .txtをダウンロード
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
