import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  MapPin,
  Plus,
  Search,
  Sparkles,
  User,
  Wand2,
} from 'lucide-react';
import {
  BlockDefinition,
  Circle,
  MenuImageRecord,
  PriorityLevel,
  RoutePlan,
  VisitStatus,
} from '../types';
import {
  ParsedCircleDraft,
} from '../core/postParser';
import {
  analyzeInputWithTweetAndImageOcr,
  CompressedPhotoData,
} from '../utils/imageOcr';
import { buildSpaceKey, locateSeat } from '../core/seatLocator';
import { calcCirclePlannedSubtotal } from '../core/currencyCalc';
import { buildOshinagakiSearchLinks } from '../core/searchLinks';
import { exportCirclesToCsv, parseCirclesFromCsv } from '../utils/csvHelper';
import { LocationMemoModal } from './LocationMemoModal';

interface CirclesTabProps {
  eventName: string;
  dayCount: number;
  activeDay: number;
  circles: Circle[];
  blockDefinitions: BlockDefinition[];
  menuImages: MenuImageRecord[];
  routePlans?: RoutePlan[];
  onSwitchDay: (day: number) => void;
  onOpenCreateModal: (
    prefill?: Partial<Circle> & {
      spaceDetected?: boolean;
      stagedImages?: CompressedPhotoData[];
    }
  ) => void;
  onOpenEditModal: (circle: Circle) => void;
  onQuickSaveCircles: (
    circlesToSave: Circle[],
    imagesBySpaceKey?: Record<string, CompressedPhotoData[]>
  ) => Promise<void>;
  onUpdateStatus: (circle: Circle, status: VisitStatus) => Promise<void>;
  onJumpToMapSeat: (circle: Circle) => void;
  onOpenCircleImages: (spaceKey: string) => void;
}

const SAMPLE_POST_TEXT =
  '白銀ソラ＠1日目東マ-18b @shirogane_art\nC109新刊フルカラーセット 1500円 / アクスタ 1000円\npixiv.net/users/12345678 https://x.com/shirogane_art/status/1871234567890';

export const CirclesTab: React.FC<CirclesTabProps> = ({
  eventName,
  dayCount,
  activeDay,
  circles,
  blockDefinitions,
  menuImages,
  routePlans = [],
  onSwitchDay,
  onOpenCreateModal,
  onOpenEditModal,
  onQuickSaveCircles,
  onUpdateStatus,
  onJumpToMapSeat,
  onOpenCircleImages,
}) => {
  const [pasteText, setPasteText] = useState('');
  const [bulkMode, setBulkMode] = useState(false);
  const [isResolvingUrl, setIsResolvingUrl] = useState(false);
  const [resolveProgressMsg, setResolveProgressMsg] = useState('');
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const [dayFilter, setDayFilter] = useState<number | 'ALL'>(activeDay);
  const [hallFilter, setHallFilter] = useState<string>('ALL');
  const [prioFilter, setPrioFilter] = useState<PriorityLevel | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<VisitStatus | 'ALL'>('ALL');
  const [keyword, setKeyword] = useState('');
  const [memoModalOpen, setMemoModalOpen] = useState(false);

  const imageCountBySpaceKey = useMemo(() => {
    const m = new Map<string, number>();
    for (const img of menuImages) {
      m.set(img.spaceKey, (m.get(img.spaceKey) ?? 0) + 1);
    }
    return m;
  }, [menuImages]);

  const hallsList = useMemo(() => {
    const set = new Set<string>();
    circles.forEach((c) => set.add(c.hall));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [circles]);

  const filteredCircles = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    const prioRank = { S: 0, A: 1, B: 2 };
    return circles
      .filter((c) => {
        if (dayFilter !== 'ALL' && c.dayIndex !== dayFilter) return false;
        if (hallFilter !== 'ALL' && c.hall !== hallFilter) return false;
        if (prioFilter !== 'ALL' && c.priority !== prioFilter) return false;
        if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
        if (q) {
          const text =
            `${c.hall} ${c.block}-${c.spaceNo}${c.spaceSide} ${c.circleName} ${c.authorName} ${c.memo} ${c.items.map((i) => `${i.title} ${i.requesterName ?? ''}`).join(' ')}`.toLowerCase();
          if (!text.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.dayIndex !== b.dayIndex) return a.dayIndex - b.dayIndex;
        if (prioRank[a.priority] !== prioRank[b.priority]) {
          return prioRank[a.priority] - prioRank[b.priority];
        }
        if (a.hall !== b.hall) return a.hall.localeCompare(b.hall, 'ja');
        if (a.block !== b.block) return a.block.localeCompare(b.block, 'ja');
        return a.spaceNo - b.spaceNo;
      });
  }, [circles, dayFilter, hallFilter, prioFilter, statusFilter, keyword]);

  const openModalFromDraft = (
    draft: ParsedCircleDraft,
    attachedImages?: CompressedPhotoData[]
  ) => {
    onOpenCreateModal({
      dayIndex: draft.dayIndex,
      hall: draft.hall,
      block: draft.block,
      spaceNo: draft.spaceNo,
      spaceSide: draft.spaceSide,
      locationType: draft.locationType,
      circleName: draft.circleName,
      authorName: draft.authorName,
      priority: draft.priority,
      xUrl: draft.xUrl || null,
      xHandle: draft.xHandle || null,
      pixivUrl: draft.pixivUrl || null,
      catalogUrl: draft.catalogUrl || null,
      menuUrls: draft.menuUrls,
      items: draft.items,
      memo: draft.memo,
      spaceDetected: draft.spaceDetected,
      stagedImages: attachedImages,
    });
  };

  // お品書き画像ファイルの直接OCR読み取り登録
  const handleDirectImageOcrImport = async (files: File[]) => {
    if (files.length === 0 || isResolvingUrl) return;
    setIsResolvingUrl(true);
    setResolveProgressMsg('お品書き画像をOCR読み取り中...');
    try {
      const res = await analyzeInputWithTweetAndImageOcr({
        rawText: pasteText,
        fallbackDayIndex: activeDay,
        imageFiles: files,
        onProgressStatus: setResolveProgressMsg,
      });
      setPasteText('');
      if (!res.draft.spaceDetected) {
        openModalFromDraft(res.draft, res.attachedImages);
        return;
      }
      const d = res.draft;
      const now = Date.now();
      const spaceKey = buildSpaceKey(d.dayIndex, d.hall, d.block, d.spaceNo, d.spaceSide);
      const c: Circle = {
        id: `cir_${now}_${Math.random().toString(36).slice(2, 6)}`,
        spaceKey,
        dayIndex: d.dayIndex,
        hall: d.hall,
        block: d.block,
        spaceNo: d.spaceNo,
        spaceSide: d.spaceSide,
        locationType: d.locationType,
        circleName:
          d.circleName || `${d.block}-${String(d.spaceNo).padStart(2, '0')}${d.spaceSide}`,
        authorName: d.authorName,
        priority: d.priority,
        status: 'unvisited',
        xUrl: d.xUrl || null,
        xHandle: d.xHandle || null,
        pixivUrl: d.pixivUrl || null,
        catalogUrl: d.catalogUrl || null,
        menuUrls: d.menuUrls,
        memo: d.memo,
        items: d.items,
        manualRect: null,
        updatedAt: now,
      };
      await onQuickSaveCircles(
        [c],
        res.attachedImages.length > 0 ? { [spaceKey]: res.attachedImages } : undefined
      );
      onSwitchDay(c.dayIndex);
      setDayFilter(c.dayIndex);
      onJumpToMapSeat(c);
    } finally {
      setIsResolvingUrl(false);
      setResolveProgressMsg('');
    }
  };

  const handleParseToForm = async () => {
    const raw = pasteText.trim();
    if (!raw || isResolvingUrl) return;
    setIsResolvingUrl(true);
    setResolveProgressMsg('テキスト・画像情報を解析中...');
    try {
      const res = await analyzeInputWithTweetAndImageOcr({
        rawText: raw,
        fallbackDayIndex: activeDay,
        onProgressStatus: setResolveProgressMsg,
      });
      setPasteText('');
      openModalFromDraft(res.draft, res.attachedImages);
    } finally {
      setIsResolvingUrl(false);
      setResolveProgressMsg('');
    }
  };

  const handleInstantSaveFromPaste = async (jumpToMapAfterSave: boolean) => {
    const raw = pasteText.trim();
    if (!raw || isResolvingUrl) return;

    setIsResolvingUrl(true);
    let results: Array<{
      draft: ParsedCircleDraft;
      attachedImages: CompressedPhotoData[];
      ocrUsed: boolean;
    }> = [];
    try {
      if (bulkMode) {
        const lines = raw
          .split(/\r?\n+/)
          .map((l) => l.trim())
          .filter((l) => l.length >= 2);
        for (let i = 0; i < lines.length; i++) {
          setResolveProgressMsg(`一括読み込み中 (${i + 1}/${lines.length})...`);
          results.push(
            await analyzeInputWithTweetAndImageOcr({
              rawText: lines[i],
              fallbackDayIndex: activeDay,
            })
          );
        }
      } else {
        results = [
          await analyzeInputWithTweetAndImageOcr({
            rawText: raw,
            fallbackDayIndex: activeDay,
            onProgressStatus: setResolveProgressMsg,
          }),
        ];
      }
    } finally {
      setIsResolvingUrl(false);
      setResolveProgressMsg('');
    }

    if (!bulkMode && results.length === 1 && !results[0].draft.spaceDetected) {
      setPasteText('');
      openModalFromDraft(results[0].draft, results[0].attachedImages);
      return;
    }

    const validEntries = results.filter(
      (r) => r.draft.spaceDetected && r.draft.block && r.draft.spaceNo > 0
    );
    const unresolvedCount = results.length - validEntries.length;
    if (validEntries.length === 0) {
      setFeedbackMsg(
        '本文・プロフィール・添付画像のいずれからもスペース番号が見つかりませんでした。「フォームで確認」から番号を入力してください。'
      );
      return;
    }

    const now = Date.now();
    const imagesBySpaceKey: Record<string, CompressedPhotoData[]> = {};
    const newCircles: Circle[] = validEntries.map((entry, idx) => {
      const d = entry.draft;
      const spaceKey = buildSpaceKey(d.dayIndex, d.hall, d.block, d.spaceNo, d.spaceSide);
      if (entry.attachedImages.length > 0) {
        imagesBySpaceKey[spaceKey] = [
          ...(imagesBySpaceKey[spaceKey] ?? []),
          ...entry.attachedImages,
        ];
      }
      return {
        id: `cir_${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        spaceKey,
        dayIndex: d.dayIndex,
        hall: d.hall,
        block: d.block,
        spaceNo: d.spaceNo,
        spaceSide: d.spaceSide,
        locationType: d.locationType,
        circleName:
          d.circleName || `${d.block}-${String(d.spaceNo).padStart(2, '0')}${d.spaceSide}`,
        authorName: d.authorName,
        priority: d.priority,
        status: 'unvisited',
        xUrl: d.xUrl || null,
        xHandle: d.xHandle || null,
        pixivUrl: d.pixivUrl || null,
        catalogUrl: d.catalogUrl || null,
        menuUrls: d.menuUrls,
        memo: d.memo,
        items: d.items,
        manualRect: null,
        updatedAt: now + idx,
      };
    });

    await onQuickSaveCircles(newCircles, imagesBySpaceKey);
    setPasteText('');

    if (newCircles.length === 1) {
      const c = newCircles[0];
      const usedOcr = validEntries[0].ocrUsed;
      onSwitchDay(c.dayIndex);
      setDayFilter(c.dayIndex);

      if (jumpToMapAfterSave) {
        onJumpToMapSeat(c);
        return;
      }

      const placed = locateSeat(blockDefinitions, c.hall, c.block, c.spaceNo, c.spaceSide);
      setFeedbackMsg(
        placed
          ? `「${c.dayIndex}日目 ${c.hall} ${c.block}-${c.spaceNo}${c.spaceSide} ${c.circleName}」を${
              usedOcr ? 'お品書き画像OCRから読み取り、' : ''
            }マップ該当席へ自動配置しました！`
          : `「${c.dayIndex}日目 ${c.hall} ${c.block}-${c.spaceNo}${c.spaceSide}」を登録しました。`
      );
    } else {
      setFeedbackMsg(
        `${newCircles.length}件のサークルを一括解析・自動席配置しました！${
          unresolvedCount > 0 ? `（※スペース未記載の ${unresolvedCount} 件はスキップ）` : ''
        }`
      );
    }
    setTimeout(() => setFeedbackMsg(null), 5500);
  };

  const handleCsvFileImport = async (file: File) => {
    const text = await file.text();
    const parsed = parseCirclesFromCsv(text, activeDay);
    if (parsed.length === 0) {
      window.alert('CSVから有効なサークル行を読み取れませんでした。');
      return;
    }
    await onQuickSaveCircles(parsed);
    setFeedbackMsg(`CSVから ${parsed.length} 件のサークルをインポート＆自動席配置しました！`);
    setTimeout(() => setFeedbackMsg(null), 5000);
  };

  const handleCsvExport = () => {
    const csv = exportCirclesToCsv(filteredCircles);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${eventName}_circles.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto h-full max-w-5xl space-y-4 overflow-y-auto p-3 pb-20 sm:p-4">
      {/* 1. Xプロフィール・告知ポスト自動解析ボックス */}
      <div className="hc-card rounded-2xl border border-sky-800/70 bg-gradient-to-br from-slate-900 to-sky-950/30 p-3.5 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wand2 className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-extrabold text-white">
              Xプロフィール / 告知ポスト自動解析 → C109全ホール正確な席へ自動ピン配置
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPasteText(SAMPLE_POST_TEXT)}
              className="rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-sky-300 hover:bg-slate-700"
            >
              プロフ＋告知サンプルを入力
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={bulkMode}
                onChange={(e) => setBulkMode(e.target.checked)}
                className="rounded border-slate-600"
              />
              複数行まとめ一括登録
            </label>
          </div>
        </div>

        <p className="mt-1 text-xs text-slate-400">
          ホール名や末尾a/bが無くても、ユーザー名・文章中の「三日目」「最終日」等の条件やブロック文字（<code className="rounded bg-slate-950 px-1 text-sky-300">A15</code>=東7、<code className="rounded bg-slate-950 px-1 text-sky-300">あ24</code>=西2、<code className="rounded bg-slate-950 px-1 text-sky-300">マ18</code>=東3、<code className="rounded bg-slate-950 px-1 text-sky-300">k08</code>=南1）から自動推論して配置します。<strong>添付画像やスクショ貼付(Ctrl+V)のOCR読取</strong>にも対応！
        </p>

        <textarea
          rows={bulkMode ? 4 : 3}
          value={pasteText}
          onChange={(e) => setPasteText(e.target.value)}
          onPaste={(e) => {
            const items = e.clipboardData?.items;
            if (!items) return;
            const imgFiles: File[] = [];
            for (let i = 0; i < items.length; i++) {
              if (items[i].type.startsWith('image/')) {
                const f = items[i].getAsFile();
                if (f) imgFiles.push(f);
              }
            }
            if (imgFiles.length > 0) {
              e.preventDefault();
              void handleDirectImageOcrImport(imgFiles);
            }
          }}
          placeholder={
            bulkMode
              ? '1行に1つずつXのURLや告知文を貼り付けて一括登録できます'
              : 'XのツイートURL・プロフィール文を貼るか、お品書きスクショを Ctrl+V で直接貼り付け...'
          }
          className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
        />

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-amber-300 hover:bg-slate-700">
            <ImagePlus className="h-3.5 w-3.5" />
            お品書き画像からOCR読取登録
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleDirectImageOcrImport(Array.from(e.target.files));
                  e.target.value = '';
                }
              }}
            />
          </label>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {isResolvingUrl && (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {resolveProgressMsg || 'X・お品書き画像を読み取り中...'}
              </span>
            )}
          {!bulkMode && (
            <button
              type="button"
              disabled={!pasteText.trim() || isResolvingUrl}
              onClick={() => void handleParseToForm()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-600 bg-slate-900 px-3 py-2 text-xs font-bold text-sky-300 hover:bg-slate-800 disabled:opacity-40"
            >
              <Edit3 className="h-3.5 w-3.5" />
              フォームで確認
            </button>
          )}
          <button
            type="button"
            disabled={!pasteText.trim() || isResolvingUrl}
            onClick={() => void handleInstantSaveFromPaste(false)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-700 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            {bulkMode ? '一括登録する' : '即登録（続けて入力）'}
          </button>
            {!bulkMode && (
              <button
                type="button"
                disabled={!pasteText.trim() || isResolvingUrl}
                onClick={() => void handleInstantSaveFromPaste(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-extrabold text-slate-950 shadow hover:bg-sky-400 disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                即登録してマップのピンを見る
              </button>
            )}
          </div>
        </div>

        {feedbackMsg && (
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-emerald-700 bg-emerald-950/60 px-3 py-2 text-xs font-bold text-emerald-200">
            <CheckCircle2 className="h-4 w-4 flex-none text-emerald-400" />
            {feedbackMsg}
          </div>
        )}
      </div>

      {/* 2. アクション＆絞り込みバー */}
      <div className="hc-card flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-900 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={dayFilter}
            onChange={(e) => {
              const v = e.target.value === 'ALL' ? 'ALL' : Number(e.target.value);
              setDayFilter(v);
              if (typeof v === 'number') onSwitchDay(v);
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-bold text-white"
          >
            <option value="ALL">全日程 ({circles.length}件)</option>
            {Array.from({ length: Math.max(3, dayCount) }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}日目 ({circles.filter((c) => c.dayIndex === d).length}件)
              </option>
            ))}
          </select>

          <select
            value={hallFilter}
            onChange={(e) => setHallFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          >
            <option value="ALL">全ホール</option>
            {hallsList.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>

          <select
            value={prioFilter}
            onChange={(e) => setPrioFilter(e.target.value as PriorityLevel | 'ALL')}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          >
            <option value="ALL">全優先度</option>
            <option value="S">S優先のみ</option>
            <option value="A">A優先のみ</option>
            <option value="B">B優先のみ</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as VisitStatus | 'ALL')}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          >
            <option value="ALL">全ステータス</option>
            <option value="unvisited">未訪問</option>
            <option value="purchased">購入済</option>
            <option value="postponed">後回し</option>
            <option value="sold_out">完売</option>
            <option value="absent">欠席/撤収</option>
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="キーワード絞り込み"
              className="w-40 rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-2.5 text-xs text-white sm:w-52"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setMemoModalOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/70 bg-amber-950/60 px-2.5 py-1.5 text-xs font-extrabold text-amber-300 hover:bg-amber-900/70"
            title="他の人に渡せる場所＋購入品メモ（値段なし）を.txtでダウンロード"
          >
            <FileText className="h-3.5 w-3.5" />
            場所メモ(.txt)
          </button>
          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700">
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
            CSV読込
            <input
              type="file"
              accept=".csv,.tsv,text/csv,text/plain"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  void handleCsvFileImport(f);
                  e.target.value = '';
                }
              }}
            />
          </label>
          <button
            type="button"
            onClick={handleCsvExport}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700"
            title="CSV書き出し"
          >
            <Download className="h-3.5 w-3.5" />
            CSV出力
          </button>
          <button
            type="button"
            onClick={() => onOpenCreateModal()}
            className="inline-flex items-center gap-1 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 shadow hover:bg-sky-400"
          >
            <Plus className="h-4 w-4" />
            新規登録
          </button>
        </div>
      </div>

      {/* 3. サークル一覧 */}
      {filteredCircles.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
          条件に一致するサークルがありません。上のクイック解析ボックスまたは「新規登録」から追加してください。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {filteredCircles.map((c) => {
            const padNo = String(c.spaceNo).padStart(2, '0');
            const seat =
              c.manualRect ??
              locateSeat(blockDefinitions, c.hall, c.block, c.spaceNo, c.spaceSide);
            const planned = calcCirclePlannedSubtotal(c);
            const imgCount = imageCountBySpaceKey.get(c.spaceKey) ?? 0;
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

            return (
              <div
                key={c.id}
                className="hc-card flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900 p-3.5 transition hover:border-slate-700"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-black text-white ${
                          c.priority === 'S'
                            ? 'bg-rose-600'
                            : c.priority === 'A'
                              ? 'bg-sky-600'
                              : 'bg-indigo-600'
                        }`}
                      >
                        {c.priority}
                      </span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-extrabold text-white">
                        {c.dayIndex}日目 {c.hall} {c.block}-{padNo}
                        {c.spaceSide}
                      </span>
                      {seat ? (
                        <button
                          type="button"
                          onClick={() => onJumpToMapSeat(c)}
                          className="inline-flex items-center gap-1 rounded bg-emerald-950/90 px-2 py-0.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-900"
                        >
                          <MapPin className="h-3 w-3" />
                          ピンを表示
                        </button>
                      ) : (
                        <span
                          title="マップタブの「ブロック枠設定」で該当ブロックを追加すると自動配置されます"
                          className="rounded bg-amber-950/90 px-2 py-0.5 text-[11px] font-bold text-amber-300"
                        >
                          未配置
                        </span>
                      )}
                    </div>

                    <select
                      value={c.status}
                      onChange={(e) => void onUpdateStatus(c, e.target.value as VisitStatus)}
                      className={`rounded-lg border px-2 py-1 text-xs font-bold ${
                        c.status === 'purchased'
                          ? 'border-emerald-600 bg-emerald-950 text-emerald-300'
                          : c.status === 'postponed'
                            ? 'border-purple-600 bg-purple-950 text-purple-300'
                            : c.status === 'sold_out' || c.status === 'absent'
                              ? 'border-slate-600 bg-slate-800 text-slate-300'
                              : 'border-slate-700 bg-slate-950 text-sky-300'
                      }`}
                    >
                      <option value="unvisited">未訪問</option>
                      <option value="purchased">購入済</option>
                      <option value="postponed">後回し</option>
                      <option value="sold_out">完売</option>
                      <option value="absent">欠席/撤収</option>
                    </select>
                  </div>

                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <h3 className="truncate text-sm font-extrabold text-white">
                      {c.circleName}
                      {c.authorName && (
                        <span className="ml-1.5 text-xs font-normal text-slate-400">
                          / {c.authorName}
                        </span>
                      )}
                    </h3>
                    <span className="flex-none font-mono text-xs font-bold text-emerald-300">
                      ¥{planned.toLocaleString()}
                    </span>
                  </div>

                  {c.items.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {c.items.map((it) => (
                        <span
                          key={it.id}
                          className="rounded bg-slate-950 px-2 py-0.5 text-[11px] text-slate-300"
                        >
                          {it.title} ¥{it.unitPrice.toLocaleString()}×{it.plannedQty}
                          {it.requesterName ? ` (依頼:${it.requesterName})` : ''}
                        </span>
                      ))}
                    </div>
                  )}

                  {c.memo && (
                    <p className="mt-1.5 line-clamp-2 text-xs text-slate-400">{c.memo}</p>
                  )}
                </div>

                {/* 下部：Twitterプロフィール起点の検索・誘導リンク */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-800/80 pt-2.5 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1">
                    <a
                      href={links.xProfileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-2 py-1 font-bold text-amber-300 hover:bg-slate-700"
                    >
                      <User className="h-3 w-3" />
                      {links.xProfileLabel}
                    </a>
                    <a
                      href={links.xMenuSearchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded bg-slate-800 px-2 py-1 font-bold text-sky-300 hover:bg-slate-700"
                    >
                      {links.xMenuSearchLabel}
                    </a>
                    <a
                      href={links.pixivPrimaryUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-2 py-1 font-semibold text-sky-200 hover:bg-slate-700"
                    >
                      {links.pixivPrimaryLabel}
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                    <a
                      href={links.profileWebLookupUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded bg-slate-800 px-2 py-1 font-semibold text-emerald-300 hover:bg-slate-700"
                    >
                      {links.profileWebLookupLabel}
                    </a>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {imgCount > 0 && (
                      <button
                        type="button"
                        onClick={() => onOpenCircleImages(c.spaceKey)}
                        className="inline-flex items-center gap-1 rounded bg-sky-950 px-2 py-1 font-bold text-sky-300 hover:bg-sky-900"
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        お品書き({imgCount})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenEditModal(c)}
                      className="inline-flex items-center gap-1 rounded bg-slate-800 px-2.5 py-1 font-bold text-white hover:bg-slate-700"
                    >
                      <Edit3 className="h-3 w-3" />
                      編集
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <LocationMemoModal
        isOpen={memoModalOpen}
        eventName={eventName}
        dayCount={dayCount}
        initialScope={
          hallFilter !== 'ALL' ||
          prioFilter !== 'ALL' ||
          statusFilter !== 'ALL' ||
          keyword.trim() !== ''
            ? 'FILTERED'
            : dayFilter === 'ALL'
              ? 'ALL'
              : dayFilter
        }
        allCircles={circles}
        filteredCircles={filteredCircles}
        routePlans={routePlans}
        onClose={() => setMemoModalOpen(false)}
      />
    </div>
  );
};
