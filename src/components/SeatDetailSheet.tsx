import React, { useCallback, useEffect } from 'react';
import {
  CheckCircle2,
  Clock,
  Crosshair,
  Edit3,
  ExternalLink,
  ImagePlus,
  Minus,
  Plus,
  PlusCircle,
  RotateCcw,
  Search,
  Sparkles,
  User,
  X,
  XCircle,
} from 'lucide-react';
import {
  Circle,
  MenuImageRecord,
  SeatHitResult,
  VisitStatus,
} from '../types';
import { buildOshinagakiSearchLinks } from '../core/searchLinks';
import { calcCirclePlannedSubtotal, calcCircleSpentSubtotal } from '../core/currencyCalc';
import { compressImageFile } from '../utils/imageCompressor';

interface SeatDetailSheetProps {
  eventName: string;
  activeDay: number;
  selectedCircle: Circle | null;
  selectedEmptySeat: SeatHitResult | null;
  menuImages: MenuImageRecord[];
  isInActiveRoute: boolean;
  routeOrderNumber?: number | null;
  onClose: () => void;
  onUpdateStatus: (circle: Circle, nextStatus: VisitStatus) => Promise<void>;
  onUpdateItemPurchasedQty: (circle: Circle, itemId: string, qty: number) => Promise<void>;
  onEditCircle: (circle: Circle) => void;
  onCreateAtEmptySeat: (hit: SeatHitResult) => void;
  onQuickAddToRoute: (circle: Circle) => Promise<void>;
  onAddMenuImages: (
    spaceKey: string,
    imgs: Array<{ dataUrl: string; width: number; height: number }>
  ) => Promise<void>;
  onOpenLightbox: (index: number) => void;
  onStartManualAdjust: (circle: Circle) => void;
  onResetManualAdjust: (circle: Circle) => Promise<void>;
}

const STATUS_BUTTONS: Array<{
  status: VisitStatus;
  label: string;
  activeClass: string;
}> = [
  {
    status: 'unvisited',
    label: '未訪問',
    activeClass: 'bg-sky-600 text-white border-sky-400',
  },
  {
    status: 'purchased',
    label: '購入済',
    activeClass: 'bg-emerald-600 text-white border-emerald-400',
  },
  {
    status: 'postponed',
    label: '後回し',
    activeClass: 'bg-purple-600 text-white border-purple-400',
  },
  {
    status: 'sold_out',
    label: '完売',
    activeClass: 'bg-slate-600 text-white border-slate-400',
  },
  {
    status: 'absent',
    label: '撤収/欠席',
    activeClass: 'bg-zinc-700 text-zinc-200 border-zinc-400',
  },
];

export const SeatDetailSheet: React.FC<SeatDetailSheetProps> = ({
  eventName,
  activeDay,
  selectedCircle,
  selectedEmptySeat,
  menuImages,
  isInActiveRoute,
  routeOrderNumber,
  onClose,
  onUpdateStatus,
  onUpdateItemPurchasedQty,
  onEditCircle,
  onCreateAtEmptySeat,
  onQuickAddToRoute,
  onAddMenuImages,
  onOpenLightbox,
  onStartManualAdjust,
  onResetManualAdjust,
}) => {
  const handleFiles = useCallback(
    async (files: FileList | File[]) => {
      if (!selectedCircle) return;
      const arr = Array.from(files).filter((f) => f.type.startsWith('image/'));
      if (arr.length === 0) return;
      const compressed: Array<{ dataUrl: string; width: number; height: number }> = [];
      for (const f of arr) {
        compressed.push(await compressImageFile(f));
      }
      await onAddMenuImages(selectedCircle.spaceKey, compressed);
    },
    [selectedCircle, onAddMenuImages]
  );

  useEffect(() => {
    if (!selectedCircle) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        void handleFiles(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [selectedCircle, handleFiles]);

  if (!selectedCircle && !selectedEmptySeat) return null;

  // 1. 未登録の空き席タップ時
  if (!selectedCircle && selectedEmptySeat) {
    const padNo = String(selectedEmptySeat.spaceNo).padStart(2, '0');
    const links = buildOshinagakiSearchLinks({
      eventName,
      hall: selectedEmptySeat.hall,
      block: selectedEmptySeat.block,
      spaceNo: selectedEmptySeat.spaceNo,
      spaceSide: selectedEmptySeat.spaceSide,
    });

    return (
      <div className="hc-card fixed inset-x-0 bottom-14 z-30 mx-auto max-w-2xl rounded-t-2xl border-t border-slate-700 bg-slate-900/98 p-4 shadow-2xl backdrop-blur sm:bottom-16 sm:rounded-2xl sm:border">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-bold text-sky-300">
                {activeDay}日目（空き席・未登録）
              </span>
              <span className="text-lg font-extrabold text-white">
                {selectedEmptySeat.hall} {selectedEmptySeat.block}-{padNo}
                {selectedEmptySeat.spaceSide}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              タップした席番号を逆引き特定しました。お品書き検索または新規サークル登録へ進めます。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2">
          <a
            href={links.xSpaceGeneralUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2.5 text-xs font-bold text-sky-300 hover:bg-slate-700"
          >
            <Search className="h-3.5 w-3.5" />
            Xお品書き検索
          </a>
          <a
            href={links.xProfileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2.5 text-xs font-bold text-amber-300 hover:bg-slate-700"
          >
            <User className="h-3.5 w-3.5" />
            {links.xProfileLabel}
          </a>
          <a
            href={links.pixivPrimaryUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2.5 text-xs font-bold text-sky-200 hover:bg-slate-700"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {links.pixivPrimaryLabel}
          </a>
        </div>

        <button
          type="button"
          onClick={() => onCreateAtEmptySeat(selectedEmptySeat)}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 py-2.5 text-sm font-extrabold text-slate-950 shadow hover:bg-sky-400"
        >
          <PlusCircle className="h-4 w-4" />
          「{selectedEmptySeat.hall} {selectedEmptySeat.block}-{padNo}
          {selectedEmptySeat.spaceSide}」に新規サークルを登録
        </button>
      </div>
    );
  }

  // 2. 登録済みサークル席タップ時
  const c = selectedCircle!;
  const padNo = String(c.spaceNo).padStart(2, '0');
  const planned = calcCirclePlannedSubtotal(c);
  const spent = calcCircleSpentSubtotal(c);
  const links = buildOshinagakiSearchLinks({
    eventName,
    hall: c.hall,
    block: c.block,
    spaceNo: c.spaceNo,
    spaceSide: c.spaceSide,
    circleName: c.circleName,
    authorName: c.authorName,
    xHandle: c.xHandle,
    xUrl: c.xUrl,
    pixivUrl: c.pixivUrl,
    catalogUrl: c.catalogUrl,
  });

  const prioColor =
    c.priority === 'S'
      ? 'bg-rose-600 text-white'
      : c.priority === 'A'
        ? 'bg-sky-600 text-white'
        : 'bg-indigo-600 text-white';

  return (
    <div className="hc-card fixed inset-x-0 bottom-14 z-30 mx-auto flex max-h-[66vh] max-w-2xl flex-col rounded-t-2xl border-t border-slate-700 bg-slate-900/98 shadow-2xl backdrop-blur sm:bottom-16 sm:rounded-2xl sm:border">
      {/* ヘッダー */}
      <div className="flex items-start justify-between gap-2 border-b border-slate-800 px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`rounded px-2 py-0.5 text-xs font-black ${prioColor}`}>
              優先度 {c.priority}
            </span>
            <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-bold text-slate-200">
              {c.dayIndex}日目 {c.hall} {c.block}-{padNo}
              {c.spaceSide}
            </span>
            {routeOrderNumber ? (
              <span className="rounded bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-amber-300">
                ルート #{routeOrderNumber}
              </span>
            ) : null}
            {c.manualRect ? (
              <span className="rounded bg-teal-900/60 px-1.5 py-0.5 text-[10px] font-semibold text-teal-200">
                手動ピン位置調整済
              </span>
            ) : null}
          </div>
          <h3 className="mt-1 truncate text-base font-extrabold text-white">
            {c.circleName}
            {c.authorName && (
              <span className="ml-2 text-xs font-normal text-slate-300">
                / {c.authorName}
              </span>
            )}
          </h3>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onEditCircle(c)}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700"
          >
            <Edit3 className="h-3.5 w-3.5" />
            編集
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* ボディ */}
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-xs">
        {/* ワンタップステータス切替 */}
        <div className="grid grid-cols-5 gap-1.5">
          {STATUS_BUTTONS.map((btn) => {
            const active = c.status === btn.status;
            return (
              <button
                key={btn.status}
                type="button"
                onClick={() => void onUpdateStatus(c, btn.status)}
                className={`rounded-lg border py-2 text-center text-xs font-bold transition ${
                  active
                    ? btn.activeClass
                    : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {btn.status === 'purchased' && (
                  <CheckCircle2 className="mx-auto mb-0.5 h-3.5 w-3.5" />
                )}
                {btn.status === 'postponed' && (
                  <Clock className="mx-auto mb-0.5 h-3.5 w-3.5" />
                )}
                {btn.status === 'sold_out' && (
                  <XCircle className="mx-auto mb-0.5 h-3.5 w-3.5" />
                )}
                {btn.label}
              </button>
            );
          })}
        </div>

        {/* 頒布物＆購入数ワンタップ調整 */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
          <div className="mb-1.5 flex items-center justify-between text-slate-300">
            <span className="font-bold">頒布物・購入チェック</span>
            <span>
              予定 <strong className="text-white">¥{planned.toLocaleString()}</strong> / 支出{' '}
              <strong className="text-emerald-400">¥{spent.toLocaleString()}</strong>
            </span>
          </div>
          {c.items.length === 0 ? (
            <div className="text-slate-400">頒布物未登録（「編集」から追加可能）</div>
          ) : (
            <div className="space-y-1.5">
              {c.items.map((it) => (
                <div
                  key={it.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-slate-900 px-2.5 py-1.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-white">
                      {it.title}
                      {it.requesterName && (
                        <span className="ml-1.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                          依頼: {it.requesterName}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      ¥{it.unitPrice.toLocaleString()} × 予定 {it.plannedQty}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void onUpdateItemPurchasedQty(
                          c,
                          it.id,
                          Math.max(0, it.purchasedQty - 1)
                        )
                      }
                      className="rounded bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="min-w-[2.2rem] text-center font-mono text-xs font-bold text-emerald-300">
                      {it.purchasedQty}/{it.plannedQty}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void onUpdateItemPurchasedQty(c, it.id, it.purchasedQty + 1)
                      }
                      className="rounded bg-emerald-700/80 p-1 text-white hover:bg-emerald-600"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* メモ */}
        {c.memo && (
          <div className="rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-slate-200">
            {c.memo}
          </div>
        )}

        {/* お品書き画像サムネイル＆直接追加 */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-2.5">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-200">
              保存済お品書き画像 ({menuImages.length}枚 / Ctrl+V対応)
            </span>
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-bold text-sky-300 hover:bg-slate-700">
              <ImagePlus className="h-3.5 w-3.5" />
              画像追加
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    void handleFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
            </label>
          </div>
          {menuImages.length > 0 && (
            <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
              {menuImages.map((img, idx) => (
                <img
                  key={img.id}
                  src={img.dataUrl}
                  alt="お品書き"
                  onClick={() => onOpenLightbox(idx)}
                  className="h-20 w-20 flex-none cursor-pointer rounded-lg border border-slate-700 object-cover hover:border-sky-400"
                />
              ))}
            </div>
          )}
        </div>

        {/* Twitterプロフィール・@ID起点のお品書き＆Pixiv・通販誘導リンク */}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          <a
            href={links.xProfileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1 truncate rounded-lg bg-slate-800 px-2 py-2 font-bold text-amber-300 hover:bg-slate-700"
            title="Xプロフィールを開いて固定ポストや外部リンク(Pixiv/BOOTH等)を確認"
          >
            <User className="h-3.5 w-3.5 flex-none" />
            <span className="truncate">{links.xProfileLabel}</span>
          </a>
          <a
            href={links.xMenuSearchUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1 truncate rounded-lg bg-slate-800 px-2 py-2 font-bold text-sky-300 hover:bg-slate-700"
          >
            <Sparkles className="h-3.5 w-3.5 flex-none" />
            <span className="truncate">{links.xMenuSearchLabel}</span>
          </a>
          <a
            href={links.pixivPrimaryUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1 truncate rounded-lg bg-slate-800 px-2 py-2 font-bold text-sky-200 hover:bg-slate-700"
            title="登録済Pixivページ直行、またはTwitter ID・作家名でPixivユーザー検索"
          >
            <ExternalLink className="h-3.5 w-3.5 flex-none" />
            <span className="truncate">{links.pixivPrimaryLabel}</span>
          </a>
          <a
            href={links.profileWebLookupUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1 truncate rounded-lg bg-slate-800 px-2 py-2 font-bold text-emerald-300 hover:bg-slate-700"
            title="Twitter ID・作家名から本人のPixiv/BOOTH/メロンブックスページを横断逆引き"
          >
            <Search className="h-3.5 w-3.5 flex-none" />
            <span className="truncate">{links.profileWebLookupLabel}</span>
          </a>
        </div>

        {/* ルート追加＆ピン位置手動微調整 */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {!isInActiveRoute ? (
            <button
              type="button"
              onClick={() => void onQuickAddToRoute(c)}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-3 py-1.5 font-bold text-amber-300 hover:bg-amber-500/30"
            >
              <PlusCircle className="h-3.5 w-3.5" />
              アクティブなルート案へ追加
            </button>
          ) : (
            <span className="text-[11px] text-slate-400">
              現在のルート案に登録済み（#{routeOrderNumber}）
            </span>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onStartManualAdjust(c)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
            >
              <Crosshair className="h-3.5 w-3.5" />
              ピン位置を手動で刺し直す
            </button>
            {c.manualRect && (
              <button
                type="button"
                onClick={() => void onResetManualAdjust(c)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-300 hover:bg-slate-800"
                title="ブロック自動計算座標に戻す"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                自動位置へ戻す
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
