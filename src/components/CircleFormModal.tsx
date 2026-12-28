import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ImagePlus,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  Circle,
  DistributionItem,
  ItemCategory,
  LocationType,
  MenuImageRecord,
  PriorityLevel,
  SpaceSide,
  VisitStatus,
} from '../types';
import {
  buildSpaceKey,
  inferHallFromBlockChar,
  normalizeBlock,
  normalizeHall,
} from '../core/seatLocator';
import { compressImageFile } from '../utils/imageCompressor';

export interface CircleFormInitialValues {
  existingCircle?: Circle | null;
  prefill?: Partial<Circle> & {
    spaceDetected?: boolean;
    stagedImages?: Array<{ dataUrl: string; width: number; height: number }>;
  };
}

interface CircleFormModalProps {
  isOpen: boolean;
  dayCount: number;
  defaultDay: number;
  initial: CircleFormInitialValues;
  allCircles: Circle[];
  existingImages: MenuImageRecord[];
  onClose: () => void;
  onSave: (
    circle: Circle,
    newImages: Array<{ dataUrl: string; width: number; height: number }>,
    previousSpaceKey?: string
  ) => Promise<void>;
  onDeleteCircle?: (circleId: string) => Promise<void>;
  onDeleteImage?: (imageId: string) => Promise<void>;
  onPreviewImage?: (index: number) => void;
}

export const CircleFormModal: React.FC<CircleFormModalProps> = ({
  isOpen,
  dayCount,
  defaultDay,
  initial,
  allCircles,
  existingImages,
  onClose,
  onSave,
  onDeleteCircle,
  onDeleteImage,
  onPreviewImage,
}) => {
  const base = initial.existingCircle;
  const pre = initial.prefill;

  // スペース未検出時や純粋な新規追加時は偽の固定値（ク-12a等）を入れず空欄にして誤登録を防ぐ
  const initialHall = base?.hall ?? pre?.hall ?? '';
  const initialBlock = base?.block ?? pre?.block ?? '';
  const initialSpaceNo: number | '' =
    base?.spaceNo && base.spaceNo > 0
      ? base.spaceNo
      : pre?.spaceNo && pre.spaceNo > 0
        ? pre.spaceNo
        : '';

  const [dayIndex, setDayIndex] = useState<number>(
    base?.dayIndex ?? pre?.dayIndex ?? defaultDay
  );
  const [hall, setHall] = useState<string>(initialHall);
  const [block, setBlock] = useState<string>(initialBlock);
  const [spaceNo, setSpaceNo] = useState<number | ''>(initialSpaceNo);
  const [spaceSide, setSpaceSide] = useState<SpaceSide>(
    base?.spaceSide ?? pre?.spaceSide ?? 'a'
  );
  const [locationType, setLocationType] = useState<LocationType>(
    base?.locationType ?? pre?.locationType ?? 'island'
  );
  const [circleName, setCircleName] = useState<string>(
    base?.circleName ?? pre?.circleName ?? ''
  );
  const [authorName, setAuthorName] = useState<string>(
    base?.authorName ?? pre?.authorName ?? ''
  );
  const [priority, setPriority] = useState<PriorityLevel>(
    base?.priority ?? pre?.priority ?? 'A'
  );
  const [status, setStatus] = useState<VisitStatus>(
    base?.status ?? pre?.status ?? 'unvisited'
  );
  const [xUrl, setXUrl] = useState<string>(base?.xUrl ?? pre?.xUrl ?? '');
  const [pixivUrl, setPixivUrl] = useState<string>(
    base?.pixivUrl ?? pre?.pixivUrl ?? ''
  );
  const [catalogUrl, setCatalogUrl] = useState<string>(
    base?.catalogUrl ?? pre?.catalogUrl ?? ''
  );
  const [menuUrlInput, setMenuUrlInput] = useState<string>(
    (base?.menuUrls ?? pre?.menuUrls ?? []).join('\n')
  );
  const [memo, setMemo] = useState<string>(base?.memo ?? pre?.memo ?? '');
  const [items, setItems] = useState<DistributionItem[]>(
    base?.items?.length
      ? base.items.map((it) => ({ ...it }))
      : pre?.items?.length
        ? pre.items.map((it) => ({ ...it }))
        : [
            {
              id: `item_${Date.now()}`,
              title: '新刊',
              category: 'new',
              unitPrice: 500,
              plannedQty: 1,
              purchasedQty: 0,
              requesterName: null,
            },
          ]
  );
  const [stagedImages, setStagedImages] = useState<
    Array<{ dataUrl: string; width: number; height: number }>
  >(() => (pre?.stagedImages ? [...pre.stagedImages] : []));
  const [isDraggingImg, setIsDraggingImg] = useState(false);
  const [saving, setSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  // ブロック文字が入力された際、ホール欄が未入力ならC109法則でホール名を自動補完
  const handleBlockChange = (nextBlockRaw: string) => {
    setBlock(nextBlockRaw);
    setValidationError(null);
    const cleanB = normalizeBlock(nextBlockRaw);
    if (cleanB) {
      const inferred = inferHallFromBlockChar(
        cleanB,
        typeof spaceNo === 'number' ? spaceNo : undefined
      );
      if (inferred && !hall.trim()) {
        setHall(inferred);
      }
      if (['ア', 'A', 'N', 'あ', 'め', 'a'].includes(cleanB) && locationType === 'island') {
        setLocationType(spaceSide === 'ab' ? 'shutter' : 'wall');
      }
    }
  };

  // 現在入力中のスペースに既に別サークルが登録されているかリアルタイムチェック
  const duplicateAtSameSeat = useMemo(() => {
    const cleanBlock = normalizeBlock(block);
    const num = typeof spaceNo === 'number' ? spaceNo : 0;
    if (!cleanBlock || num <= 0) return null;
    const cleanHall =
      normalizeHall(hall) || inferHallFromBlockChar(cleanBlock, num) || '';
    if (!cleanHall) return null;

    const candKey = buildSpaceKey(dayIndex, cleanHall, cleanBlock, num, spaceSide);
    return (
      allCircles.find(
        (c) => c.spaceKey === candKey && (!base || c.id !== base.id)
      ) ?? null
    );
  }, [allCircles, base, dayIndex, hall, block, spaceNo, spaceSide]);

  const handleImageFiles = useCallback(async (files: FileList | File[]) => {
    const arr = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (arr.length === 0) return;
    const compressed: Array<{ dataUrl: string; width: number; height: number }> = [];
    for (const f of arr) {
      const res = await compressImageFile(f);
      compressed.push(res);
    }
    setStagedImages((prev) => [...prev, ...compressed]);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onPaste = (e: ClipboardEvent) => {
      const clipboardItems = e.clipboardData?.items;
      if (!clipboardItems) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < clipboardItems.length; i++) {
        const it = clipboardItems[i];
        if (it.type.startsWith('image/')) {
          const f = it.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void handleImageFiles(imageFiles);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isOpen, handleImageFiles]);

  if (!isOpen) return null;

  const addEmptyItem = () => {
    setItems((prev) => [
      ...prev,
      {
        id: `item_${Date.now()}_${prev.length}`,
        title: '',
        category: 'new',
        unitPrice: 500,
        plannedQty: 1,
        purchasedQty: 0,
        requesterName: null,
      },
    ]);
  };

  const updateItem = (idx: number, patch: Partial<DistributionItem>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const removeItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanBlock = normalizeBlock(block);
    const cleanNo = typeof spaceNo === 'number' ? Math.floor(spaceNo) : 0;

    if (!cleanBlock || cleanNo < 1) {
      setValidationError(
        'ブロック名（例: ク, マ, G, め, k）とスペース番号（1〜99）を入力してください。'
      );
      return;
    }

    const cleanHall =
      normalizeHall(hall) || inferHallFromBlockChar(cleanBlock, cleanNo) || '東1';
    const newSpaceKey = buildSpaceKey(
      dayIndex,
      cleanHall,
      cleanBlock,
      cleanNo,
      spaceSide
    );

    if (duplicateAtSameSeat) {
      const ok = window.confirm(
        `「${dayIndex}日目 ${cleanHall} ${cleanBlock}-${cleanNo}${spaceSide}」には既に『${duplicateAtSameSeat.circleName}』が登録されています。\n同じスペースへ追加登録してよろしいですか？（既存のサークルは消えません）`
      );
      if (!ok) return;
    }

    const finalName =
      circleName.trim() ||
      `${cleanBlock}-${String(cleanNo).padStart(2, '0')}${spaceSide}`;

    const handleMatch = xUrl.match(/(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,20})/i);
    const derivedHandle = handleMatch
      ? `@${handleMatch[1]}`
      : base?.xHandle ?? pre?.xHandle ?? null;

    // 編集でスペース番号を変えた場合は古い場所の手動ピン座標を引き継がず必ずクリアする
    const keepManualRect =
      base && base.spaceKey === newSpaceKey ? base.manualRect ?? null : null;

    const uniqueId =
      base?.id ??
      `cir_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const circleObj: Circle = {
      id: uniqueId,
      spaceKey: newSpaceKey,
      dayIndex,
      hall: cleanHall,
      block: cleanBlock,
      spaceNo: cleanNo,
      spaceSide,
      locationType,
      circleName: finalName,
      authorName: authorName.trim(),
      priority,
      status,
      xUrl: xUrl.trim() || null,
      xHandle: derivedHandle,
      pixivUrl: pixivUrl.trim() || null,
      catalogUrl: catalogUrl.trim() || null,
      menuUrls: menuUrlInput
        .split(/\r?\n/)
        .map((u) => u.trim())
        .filter(Boolean),
      memo: memo.trim(),
      items: items
        .filter((it) => it.title.trim() || it.unitPrice > 0)
        .map((it, idx) => ({
          ...it,
          title: it.title.trim() || `頒布物${idx + 1}`,
          unitPrice: Math.max(0, Number(it.unitPrice) || 0),
          plannedQty: Math.max(0, Number(it.plannedQty) || 0),
          purchasedQty: Math.max(0, Number(it.purchasedQty) || 0),
          requesterName: it.requesterName?.trim() || null,
        })),
      manualRect: keepManualRect,
      updatedAt: Date.now(),
    };

    setSaving(true);
    try {
      await onSave(circleObj, stagedImages, base?.spaceKey);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const plannedTotal = items.reduce(
    (sum, it) => sum + (Number(it.unitPrice) || 0) * (Number(it.plannedQty) || 0),
    0
  );

  const isSpaceUnfilled = !block.trim() || spaceNo === '' || spaceNo <= 0;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 sm:items-center sm:p-4">
      <div className="hc-card flex max-h-[92vh] w-full max-w-2xl flex-col rounded-t-2xl border border-slate-700 bg-slate-900 shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <h2 className="text-base font-bold text-white">
            {base ? 'サークル情報の編集' : '新規サークル登録（自動席配置）'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
          {pre && pre.spaceDetected === false && isSpaceUnfilled && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/70 bg-amber-950/60 px-3 py-2.5 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-amber-400" />
              <div>
                <strong>投稿・プロフィールからスペース番号が見つかりませんでした。</strong>
                <br />
                ブロック名（例: <code className="text-white">マ</code>, <code className="text-white">G</code>, <code className="text-white">め</code>, <code className="text-white">k</code>）と番号を入力してください（ホール名はブロック文字から自動補完されます）。
              </div>
            </div>
          )}

          {validationError && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500 bg-rose-950/70 px-3 py-2 text-xs font-bold text-rose-200">
              <AlertTriangle className="h-4 w-4 flex-none text-rose-400" />
              <span>{validationError}</span>
            </div>
          )}

          {duplicateAtSameSeat && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/70 bg-amber-950/50 px-3 py-2 text-xs text-amber-200">
              <AlertTriangle className="h-4 w-4 flex-none text-amber-400" />
              <span>
                このスペースには既に『<strong>{duplicateAtSameSeat.circleName}</strong>』が登録されています。スペース番号が正しいかご確認ください。
              </span>
            </div>
          )}

          {/* 配置情報 */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">日程</label>
              <select
                value={dayIndex}
                onChange={(e) => setDayIndex(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
              >
                {Array.from({ length: Math.max(3, dayCount) }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    {d}日目
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                ブロック <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                value={block}
                onChange={(e) => handleBlockChange(e.target.value)}
                placeholder="例: ク / G / め"
                autoFocus={isSpaceUnfilled}
                required
                className={`w-full rounded-lg border bg-slate-950 px-2.5 py-2 font-bold text-white ${
                  !block.trim() ? 'border-amber-500' : 'border-slate-700'
                }`}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                番号 <span className="text-rose-400">*</span>
              </label>
              <input
                type="number"
                min={1}
                max={99}
                value={spaceNo}
                onChange={(e) => {
                  setValidationError(null);
                  const val = e.target.value;
                  setSpaceNo(val === '' ? '' : Number(val));
                }}
                placeholder="1〜95"
                required
                className={`w-full rounded-lg border bg-slate-950 px-2.5 py-2 font-bold text-white ${
                  spaceNo === '' ? 'border-amber-500' : 'border-slate-700'
                }`}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">a / b</label>
              <select
                value={spaceSide}
                onChange={(e) => setSpaceSide(e.target.value as SpaceSide)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
              >
                <option value="a">a</option>
                <option value="b">b</option>
                <option value="ab">ab (合体/2SP)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                ホール(自動補完)
              </label>
              <input
                type="text"
                list="hall-suggestions"
                value={hall}
                onChange={(e) => setHall(e.target.value)}
                placeholder="東1〜南2"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
              />
              <datalist id="hall-suggestions">
                <option value="東1" />
                <option value="東2" />
                <option value="東3" />
                <option value="東7" />
                <option value="西1" />
                <option value="西2" />
                <option value="南1" />
                <option value="南2" />
              </datalist>
            </div>
          </div>

          {/* サークル名・作家名 */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                サークル名
              </label>
              <input
                type="text"
                value={circleName}
                onChange={(e) => setCircleName(e.target.value)}
                placeholder="未入力時はスペース番号で自動補完"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                作家名 / @ハンドル
              </label>
              <input
                type="text"
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                placeholder="作家名"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              />
            </div>
          </div>

          {/* 優先度・配置種別・ステータス */}
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">優先度</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
              >
                <option value="S">S (最優先・赤)</option>
                <option value="A">A (高優先・青)</option>
                <option value="B">B (余裕あれば・青)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">配置種別</label>
              <select
                value={locationType}
                onChange={(e) => setLocationType(e.target.value as LocationType)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
              >
                <option value="shutter">シャッター (30分)</option>
                <option value="wall">壁 (15分)</option>
                <option value="corner">誕席・角 (10分)</option>
                <option value="island">島中 (3分)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">ステータス</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as VisitStatus)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
              >
                <option value="unvisited">未訪問</option>
                <option value="purchased">購入済</option>
                <option value="postponed">後回し</option>
                <option value="sold_out">完売</option>
                <option value="absent">欠席・撤収</option>
              </select>
            </div>
          </div>

          {/* 頒布物リスト */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-200">
                頒布物リスト（予定小計: ¥{plannedTotal.toLocaleString()}）
              </span>
              <button
                type="button"
                onClick={addEmptyItem}
                className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-sky-500"
              >
                <Plus className="h-3.5 w-3.5" />
                頒布物を追加
              </button>
            </div>

            {items.length === 0 ? (
              <p className="py-2 text-center text-xs text-slate-400">
                頒布物が未登録です。「頒布物を追加」から新刊やセットを登録できます。
              </p>
            ) : (
              <div className="space-y-2">
                {items.map((item, idx) => (
                  <div
                    key={item.id}
                    className="grid grid-cols-12 items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 p-2"
                  >
                    <input
                      type="text"
                      value={item.title}
                      onChange={(e) => updateItem(idx, { title: e.target.value })}
                      placeholder="品名（新刊セット等）"
                      className="col-span-5 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white sm:col-span-4"
                    />
                    <select
                      value={item.category ?? 'new'}
                      onChange={(e) =>
                        updateItem(idx, { category: e.target.value as ItemCategory })
                      }
                      className="col-span-3 rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-xs text-white sm:col-span-2"
                    >
                      <option value="new">新刊</option>
                      <option value="set">セット</option>
                      <option value="goods">グッズ</option>
                      <option value="old">既刊</option>
                      <option value="consign">委託</option>
                    </select>
                    <input
                      type="number"
                      min={0}
                      step={100}
                      value={item.unitPrice}
                      onChange={(e) => updateItem(idx, { unitPrice: Number(e.target.value) })}
                      placeholder="単価"
                      title="単価(円)"
                      className="col-span-3 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right text-xs text-white sm:col-span-2"
                    />
                    <div className="col-span-4 flex items-center gap-1 sm:col-span-2">
                      <span className="text-[10px] text-slate-400">予</span>
                      <input
                        type="number"
                        min={0}
                        max={99}
                        value={item.plannedQty}
                        onChange={(e) => updateItem(idx, { plannedQty: Number(e.target.value) })}
                        className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-center text-xs text-white"
                      />
                    </div>
                    <input
                      type="text"
                      value={item.requesterName ?? ''}
                      onChange={(e) => updateItem(idx, { requesterName: e.target.value })}
                      placeholder="おつかい依頼主"
                      className="col-span-7 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-amber-200 sm:col-span-1"
                      title="おつかい依頼主名（自分用なら空欄）"
                    />
                    <button
                      type="button"
                      onClick={() => removeItem(idx)}
                      className="col-span-1 flex justify-center rounded p-1 text-slate-400 hover:bg-rose-950 hover:text-rose-300"
                      title="削除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* お品書き画像（ファイル選択 / D&D / Ctrl+V ペースト） */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingImg(true);
            }}
            onDragLeave={() => setIsDraggingImg(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingImg(false);
              if (e.dataTransfer.files?.length) {
                void handleImageFiles(e.dataTransfer.files);
              }
            }}
            className={`rounded-xl border-2 border-dashed p-3 transition-colors ${
              isDraggingImg
                ? 'border-sky-400 bg-sky-950/30'
                : 'border-slate-700 bg-slate-950/40'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-slate-200">
                  お品書き画像（オフライン保存・タップで拡大）
                </div>
                <div className="text-[11px] text-slate-400">
                  画像ドロップ・ファイル選択・またはこの画面で{' '}
                  <kbd className="rounded bg-slate-800 px-1">Ctrl+V</kbd> 貼り付け対応
                </div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-slate-700">
                <ImagePlus className="h-4 w-4" />
                画像を選択
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void handleImageFiles(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />
              </label>
            </div>

            {(existingImages.length > 0 || stagedImages.length > 0) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {existingImages.map((img, idx) => (
                  <div
                    key={img.id}
                    className="group relative h-20 w-20 overflow-hidden rounded-lg border border-slate-700 bg-black"
                  >
                    <img
                      src={img.dataUrl}
                      alt="保存済お品書き"
                      onClick={() => onPreviewImage?.(idx)}
                      className="h-full w-full cursor-pointer object-cover"
                    />
                    {onDeleteImage && (
                      <button
                        type="button"
                        onClick={() => void onDeleteImage(img.id)}
                        className="absolute right-1 top-1 rounded bg-black/75 p-1 text-rose-300 hover:bg-rose-900"
                        title="画像を削除"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
                {stagedImages.map((img, idx) => (
                  <div
                    key={`staged_${idx}`}
                    className="relative h-20 w-20 overflow-hidden rounded-lg border-2 border-sky-500 bg-black"
                  >
                    <img
                      src={img.dataUrl}
                      alt="追加予定お品書き"
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute bottom-0 left-0 right-0 bg-sky-600/90 text-center text-[9px] font-bold text-white">
                      保存待ち
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setStagedImages((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="absolute right-1 top-1 rounded bg-black/75 p-1 text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* URL・メモ */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                X (Twitter) URL
              </label>
              <input
                type="url"
                value={xUrl}
                onChange={(e) => setXUrl(e.target.value)}
                placeholder="https://x.com/..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                Pixiv URL
              </label>
              <input
                type="url"
                value={pixivUrl}
                onChange={(e) => setPixivUrl(e.target.value)}
                placeholder="https://www.pixiv.net/users/..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                通販 / カタログ URL
              </label>
              <input
                type="url"
                value={catalogUrl}
                onChange={(e) => setCatalogUrl(e.target.value)}
                placeholder="BOOTH / メロン / Webカタログ"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                お品書きポストURL（改行区切り）
              </label>
              <textarea
                rows={2}
                value={menuUrlInput}
                onChange={(e) => setMenuUrlInput(e.target.value)}
                placeholder="https://x.com/.../status/..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">メモ</label>
              <textarea
                rows={2}
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="購入条件・限数・おつかいメモなど"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-800 pt-3">
            {base && onDeleteCircle ? (
              <button
                type="button"
                onClick={async () => {
                  if (window.confirm(`「${base.circleName}」を削除しますか？`)) {
                    await onDeleteCircle(base.id);
                    onClose();
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-rose-950/80 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-900"
              >
                <Trash2 className="h-4 w-4" />
                削除
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800"
              >
                キャンセル
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-sky-500 px-5 py-2 text-xs font-bold text-slate-950 shadow hover:bg-sky-400 disabled:opacity-50"
              >
                {saving ? '保存中...' : '保存して席へ配置'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
