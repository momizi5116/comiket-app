import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  MapPin,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  BlockDefinition,
  Circle,
  LocationType,
  RoutePlan,
  RouteStop,
} from '../types';
import {
  evaluateRouteTimeline,
  formatMinutesToHHMM,
  generateOptimizedStops,
} from '../core/routeOptimizer';
import { normalizeSpaceKey } from '../core/seatLocator';
import { LocationMemoModal } from './LocationMemoModal';

interface RoutesTabProps {
  eventName?: string;
  dayCount: number;
  activeDay: number;
  circles: Circle[];
  blockDefinitions: BlockDefinition[];
  routePlans: RoutePlan[];
  defaultWaits: Record<LocationType, number>;
  defaultHallPenalty: number;
  onSwitchDay: (day: number) => void;
  onSaveRoutePlan: (plan: RoutePlan) => Promise<void>;
  onSetActiveRoutePlan: (planId: string, dayIndex: number) => Promise<void>;
  onDeleteRoutePlan: (planId: string) => Promise<void>;
  onJumpToMapSeat: (circle: Circle) => void;
}

export const RoutesTab: React.FC<RoutesTabProps> = ({
  eventName = 'C109',
  dayCount,
  activeDay,
  circles,
  blockDefinitions,
  routePlans,
  defaultWaits,
  defaultHallPenalty,
  onSwitchDay,
  onSaveRoutePlan,
  onSetActiveRoutePlan,
  onDeleteRoutePlan,
  onJumpToMapSeat,
}) => {
  const dayCircles = useMemo(
    () => circles.filter((c) => c.dayIndex === activeDay),
    [circles, activeDay]
  );

  const dayPlans = useMemo(
    () =>
      routePlans
        .filter((p) => p.dayIndex === activeDay)
        .sort((a, b) => Number(b.isActive) - Number(a.isActive)),
    [routePlans, activeDay]
  );

  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [memoModalOpen, setMemoModalOpen] = useState(false);

  const currentPlan = useMemo(() => {
    if (dayPlans.length === 0) return null;
    return (
      dayPlans.find((p) => p.id === selectedPlanId) ??
      dayPlans.find((p) => p.isActive) ??
      dayPlans[0]
    );
  }, [dayPlans, selectedPlanId]);

  const evaluationsByPlanId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateRouteTimeline>>();
    for (const p of dayPlans) {
      map.set(p.id, evaluateRouteTimeline(p, dayCircles, defaultWaits));
    }
    return map;
  }, [dayPlans, dayCircles, defaultWaits]);

  const currentEval = currentPlan ? evaluationsByPlanId.get(currentPlan.id) ?? null : null;

  // ルート未追加の同日サークル
  const unassignedCircles = useMemo(() => {
    if (!currentPlan) return dayCircles;
    const stopKeySet = new Set(
      currentPlan.stops.map((s) => normalizeSpaceKey(s.spaceKey))
    );
    return dayCircles.filter((c) => !stopKeySet.has(normalizeSpaceKey(c.spaceKey)));
  }, [currentPlan, dayCircles]);

  const createNewPlan = async (withAutoOptimize: boolean) => {
    const labelChar = String.fromCharCode(65 + dayPlans.length); // A, B, C...
    const stops = withAutoOptimize
      ? generateOptimizedStops(dayCircles, blockDefinitions, defaultWaits)
      : [];
    const newPlan: RoutePlan = {
      id: `route_${activeDay}_${Date.now()}`,
      dayIndex: activeDay,
      name: `${labelChar}案：${withAutoOptimize ? '自動最適化ルート' : 'カスタムルート'}`,
      startTimeMinutes: 630, // 10:30
      hallMovePenaltyMin: defaultHallPenalty,
      isActive: dayPlans.length === 0,
      stops,
      updatedAt: Date.now(),
    };
    await onSaveRoutePlan(newPlan);
    setSelectedPlanId(newPlan.id);
  };

  const duplicatePlan = async (plan: RoutePlan) => {
    const cloned: RoutePlan = {
      ...plan,
      id: `route_${activeDay}_${Date.now()}`,
      name: `${plan.name} (複製比較案)`,
      isActive: false,
      stops: plan.stops.map((s) => ({ ...s })),
      updatedAt: Date.now(),
    };
    await onSaveRoutePlan(cloned);
    setSelectedPlanId(cloned.id);
  };

  const runAutoOptimize = async (excludeCompleted: boolean) => {
    if (!currentPlan) {
      await createNewPlan(true);
      return;
    }
    const optimizedStops = generateOptimizedStops(
      dayCircles,
      blockDefinitions,
      defaultWaits,
      { excludeCompleted }
    );
    await onSaveRoutePlan({
      ...currentPlan,
      stops: optimizedStops,
      updatedAt: Date.now(),
    });
  };

  const moveStop = async (index: number, delta: -1 | 1) => {
    if (!currentPlan) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= currentPlan.stops.length) return;
    const nextStops = [...currentPlan.stops];
    const [moved] = nextStops.splice(index, 1);
    nextStops.splice(targetIdx, 0, moved);
    await onSaveRoutePlan({
      ...currentPlan,
      stops: nextStops,
      updatedAt: Date.now(),
    });
  };

  const updateStopWait = async (index: number, waitMin: number) => {
    if (!currentPlan) return;
    const nextStops: RouteStop[] = currentPlan.stops.map((s, idx) =>
      idx === index ? { ...s, estimatedWaitMin: Math.max(0, waitMin) } : s
    );
    await onSaveRoutePlan({
      ...currentPlan,
      stops: nextStops,
      updatedAt: Date.now(),
    });
  };

  const removeStop = async (index: number) => {
    if (!currentPlan) return;
    const nextStops = currentPlan.stops.filter((_, idx) => idx !== index);
    await onSaveRoutePlan({
      ...currentPlan,
      stops: nextStops,
      updatedAt: Date.now(),
    });
  };

  const addCircleToCurrentPlan = async (circle: Circle) => {
    if (!currentPlan) return;
    const nextStops: RouteStop[] = [
      ...currentPlan.stops,
      {
        spaceKey: circle.spaceKey,
        estimatedWaitMin: defaultWaits[circle.locationType] ?? 5,
      },
    ];
    await onSaveRoutePlan({
      ...currentPlan,
      stops: nextStops,
      updatedAt: Date.now(),
    });
  };

  const parseHHMMToMinutes = (hhmm: string): number => {
    const [h, m] = hhmm.split(':').map((v) => parseInt(v, 10) || 0);
    return h * 60 + m;
  };

  // Googleカレンダーへ巡回ルートタイムラインをワンタップ登録するURL生成
  const buildGoogleCalendarUrl = () => {
    if (!currentPlan || !currentEval) return '#';
    // C109開催日基準 (1日目=20261229, 2日目=20261230, 3日目=20261231)
    const dayDateMap: Record<number, string> = {
      1: '20261229',
      2: '20261230',
      3: '20261231',
    };
    const ymd = dayDateMap[activeDay] ?? '20261229';
    const toCalTime = (mins: number) => {
      const h = String(Math.floor(mins / 60) % 24).padStart(2, '0');
      const m = String(mins % 60).padStart(2, '0');
      return `${ymd}T${h}${m}00`;
    };
    const startStr = toCalTime(currentEval.startTimeMinutes);
    const endStr = toCalTime(
      Math.max(currentEval.startTimeMinutes + 15, currentEval.completionTimeMinutes)
    );
    const title = `コミケ ${activeDay}日目 巡回 (${currentPlan.name})`;
    const detailsLines = currentEval.stops.map((st, i) => {
      const time = formatMinutesToHHMM(st.arrivalMinutes);
      if (!st.circle) return `${i + 1}. ${time} ${st.stop.spaceKey}`;
      const c = st.circle;
      return `${i + 1}. ${time} [${c.priority}] ${c.hall} ${c.block}-${String(c.spaceNo).padStart(2, '0')}${c.spaceSide} ${c.circleName}`;
    });
    const details = `総件数: ${currentEval.totalStops}件 / ホール移動: ${currentEval.hallMoveCount}回\n\n${detailsLines.join('\n')}`;
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${startStr}/${endStr}&details=${encodeURIComponent(details)}&location=${encodeURIComponent('東京ビッグサイト')}`;
  };

  return (
    <div className="mx-auto h-full max-w-5xl space-y-4 overflow-y-auto p-3 pb-20 sm:p-4">
      {/* 上部日程切替＆新規案作成 */}
      <div className="hc-card flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-900 p-3">
        <div className="flex items-center gap-1.5">
          {Array.from({ length: Math.max(3, dayCount) }, (_, i) => i + 1).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => onSwitchDay(d)}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-extrabold transition ${
                activeDay === d
                  ? 'bg-sky-500 text-slate-950 shadow'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {d}日目 ({circles.filter((c) => c.dayIndex === d).length}件)
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void createNewPlan(true)}
            className="inline-flex items-center gap-1 rounded-xl bg-sky-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 shadow hover:bg-sky-400"
          >
            <Plus className="h-3.5 w-3.5" />
            新しいルート案を作成
          </button>
        </div>
      </div>

      {/* 1. 複数ルート案（A案／B案）横並び比較カード */}
      {dayPlans.length === 0 ? (
        <div className="hc-card rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center">
          <p className="text-sm text-slate-300">
            {activeDay}日目のルート案がまだ作成されていません。
          </p>
          <button
            type="button"
            onClick={() => void createNewPlan(true)}
            className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-extrabold text-slate-950"
          >
            <Sparkles className="h-4 w-4" />
            自動最適化（S→A→B＋2-opt）でA案を生成する
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {dayPlans.map((plan) => {
              const ev = evaluationsByPlanId.get(plan.id)!;
              const isSelected = currentPlan?.id === plan.id;

              return (
                <div
                  key={plan.id}
                  onClick={() => setSelectedPlanId(plan.id)}
                  className={`hc-card cursor-pointer rounded-2xl border p-3.5 transition ${
                    isSelected
                      ? 'border-sky-400 bg-slate-900 shadow-lg ring-1 ring-sky-400/50'
                      : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {plan.isActive ? (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-extrabold text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            マップ表示中 (ACTIVE)
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onSetActiveRoutePlan(plan.id, plan.dayIndex);
                            }}
                            className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-300 hover:bg-emerald-700 hover:text-white"
                          >
                            この案をマップに適用
                          </button>
                        )}
                      </div>
                      <h3 className="mt-1 truncate text-sm font-extrabold text-white">
                        {plan.name}
                      </h3>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void duplicatePlan(plan);
                        }}
                        title="この案を複製して比較案を作る"
                        className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      {dayPlans.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (window.confirm(`「${plan.name}」を削除しますか？`)) {
                              void onDeleteRoutePlan(plan.id);
                            }
                          }}
                          title="ルート案を削除"
                          className="rounded-lg bg-slate-800 p-1.5 text-rose-300 hover:bg-rose-950"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 比較指標4項目 */}
                  <div className="mt-3 grid grid-cols-4 gap-2 rounded-xl bg-slate-950/80 p-2.5 text-center">
                    <div>
                      <div className="text-[10px] text-slate-400">総件数</div>
                      <div className="text-sm font-black text-white">
                        {ev.totalStops}
                        <span className="text-[10px] font-normal text-slate-400">件</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">ホール移動</div>
                      <div className="text-sm font-black text-amber-300">
                        {ev.hallMoveCount}
                        <span className="text-[10px] font-normal text-slate-400">回</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">総見積時間</div>
                      <div className="text-sm font-black text-sky-300">
                        {ev.totalEstimatedMinutes}
                        <span className="text-[10px] font-normal text-slate-400">分</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">完了予定</div>
                      <div className="font-mono text-sm font-black text-emerald-300">
                        {formatMinutesToHHMM(ev.completionTimeMinutes)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* 2. 選択中ルート案の詳細編集＆自動最適化 */}
          {currentPlan && currentEval && (
            <div className="hc-card space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={currentPlan.name}
                    onChange={(e) =>
                      void onSaveRoutePlan({
                        ...currentPlan,
                        name: e.target.value,
                        updatedAt: Date.now(),
                      })
                    }
                    className="w-56 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-bold text-white sm:w-72"
                  />

                  <div className="flex items-center gap-1 text-xs">
                    <Clock className="h-3.5 w-3.5 text-slate-400" />
                    <span className="text-slate-400">開始:</span>
                    <input
                      type="time"
                      value={formatMinutesToHHMM(currentPlan.startTimeMinutes)}
                      onChange={(e) =>
                        void onSaveRoutePlan({
                          ...currentPlan,
                          startTimeMinutes: parseHHMMToMinutes(e.target.value),
                          updatedAt: Date.now(),
                        })
                      }
                      className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white"
                    />
                  </div>

                  <div className="flex items-center gap-1 text-xs">
                    <ArrowRightLeft className="h-3.5 w-3.5 text-amber-400" />
                    <span className="text-slate-400">ホール移動:</span>
                    <input
                      type="number"
                      min={0}
                      max={60}
                      value={currentPlan.hallMovePenaltyMin}
                      onChange={(e) =>
                        void onSaveRoutePlan({
                          ...currentPlan,
                          hallMovePenaltyMin: Number(e.target.value),
                          updatedAt: Date.now(),
                        })
                      }
                      className="w-14 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-center font-mono text-xs text-white"
                    />
                    <span className="text-slate-400">分</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void runAutoOptimize(false)}
                    className="inline-flex items-center gap-1 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 shadow hover:bg-amber-400"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    全件で自動ルート提案 (S→A→B + 2-opt)
                  </button>
                  <button
                    type="button"
                    onClick={() => void runAutoOptimize(true)}
                    className="inline-flex items-center gap-1 rounded-xl border border-amber-500/60 bg-slate-950 px-2.5 py-1.5 text-xs font-bold text-amber-300 hover:bg-slate-800"
                  >
                    未訪問分のみで再構築
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemoModalOpen(true)}
                    className="inline-flex items-center gap-1 rounded-xl border border-amber-500/70 bg-amber-950/60 px-2.5 py-1.5 text-xs font-extrabold text-amber-300 hover:bg-amber-900/70"
                    title="この巡回ルート順で場所＋購入品メモ（値段なし）.txtをダウンロード"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    ルート順メモ(.txt)
                  </button>
                  <a
                    href={buildGoogleCalendarUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-xl border border-emerald-600/70 bg-emerald-950/60 px-2.5 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-900/70"
                    title="この巡回ルート案をGoogleカレンダーへ1タップ追加"
                  >
                    <CalendarPlus className="h-3.5 w-3.5" />
                    Googleカレンダー登録
                  </a>
                </div>
              </div>

              {/* タイムラインリスト */}
              {currentEval.stops.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">
                  このルート案にはストップがありません。「全件で自動ルート提案」を押すか、下の未追加サークルから追加してください。
                </p>
              ) : (
                <div className="space-y-2">
                  {currentEval.stops.map((detail, idx) => {
                    const c = detail.circle;
                    const padNo = c ? String(c.spaceNo).padStart(2, '0') : '??';

                    return (
                      <React.Fragment key={`${detail.stop.spaceKey}_${idx}`}>
                        {detail.hallMovedFromPrev && (
                          <div className="flex items-center gap-2 rounded-lg border border-amber-800/60 bg-amber-950/30 px-3 py-1 text-[11px] font-bold text-amber-300">
                            <ArrowRightLeft className="h-3.5 w-3.5" />
                            ホール跨ぎ移動ペナルティ +{detail.movePenaltyMinutes}分
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/80 p-2.5 text-xs">
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <div className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-slate-800 font-mono text-xs font-black text-amber-300">
                              {idx + 1}
                            </div>

                            <div className="w-24 flex-none font-mono text-[11px] text-slate-300">
                              <div>{formatMinutesToHHMM(detail.arrivalMinutes)} 着</div>
                              <div className="text-slate-500">
                                {formatMinutesToHHMM(detail.departureMinutes)} 発
                              </div>
                            </div>

                            {c ? (
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-black text-white ${
                                      c.priority === 'S'
                                        ? 'bg-rose-600'
                                        : c.priority === 'A'
                                          ? 'bg-sky-600'
                                          : 'bg-indigo-600'
                                    }`}
                                  >
                                    {c.priority}
                                  </span>
                                  <span className="font-extrabold text-white">
                                    {c.hall} {c.block}-{padNo}
                                    {c.spaceSide}
                                  </span>
                                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                                    {c.locationType}
                                  </span>
                                  {c.status === 'purchased' && (
                                    <span className="rounded bg-emerald-950 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                                      購入済
                                    </span>
                                  )}
                                </div>
                                <div className="truncate font-bold text-slate-200">
                                  {c.circleName}
                                </div>
                              </div>
                            ) : (
                              <div className="text-slate-400">
                                未登録キー: {detail.stop.spaceKey}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] text-slate-400">待機</span>
                              <input
                                type="number"
                                min={0}
                                max={180}
                                value={detail.waitMinutes}
                                onChange={(e) =>
                                  void updateStopWait(idx, Number(e.target.value))
                                }
                                className="w-14 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-center font-mono text-xs text-white"
                              />
                              <span className="text-[10px] text-slate-400">分</span>
                            </div>

                            {c && (
                              <button
                                type="button"
                                onClick={() => onJumpToMapSeat(c)}
                                title="マップで席を確認"
                                className="rounded-lg bg-slate-800 p-1.5 text-sky-300 hover:bg-slate-700"
                              >
                                <MapPin className="h-3.5 w-3.5" />
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => void moveStop(idx, -1)}
                              className="rounded-lg bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700 disabled:opacity-30"
                              title="上へ移動"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === currentEval.stops.length - 1}
                              onClick={() => void moveStop(idx, 1)}
                              className="rounded-lg bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700 disabled:opacity-30"
                              title="下へ移動"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void removeStop(idx)}
                              className="rounded-lg bg-slate-800 p-1.5 text-rose-300 hover:bg-rose-950"
                              title="ルートから外す"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })}
                </div>
              )}

              {/* ルート未追加サークルのクイック追加 */}
              {unassignedCircles.length > 0 && (
                <div className="border-t border-slate-800 pt-3">
                  <div className="mb-2 text-xs font-bold text-slate-300">
                    このルート案に未追加のサークル ({unassignedCircles.length}件)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {unassignedCircles.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => void addCircleToCurrentPlan(c)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 hover:border-sky-500 hover:bg-slate-800"
                      >
                        <Plus className="h-3 w-3 text-sky-400" />
                        <span className="font-bold">
                          [{c.priority}] {c.hall} {c.block}-{c.spaceNo}
                          {c.spaceSide}
                        </span>
                        <span className="max-w-[8rem] truncate text-slate-400">
                          {c.circleName}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      <LocationMemoModal
        isOpen={memoModalOpen}
        eventName={eventName}
        dayCount={dayCount}
        initialScope={activeDay}
        initialOrderMode="route"
        selectedRoutePlanId={currentPlan?.id ?? null}
        allCircles={circles}
        routePlans={routePlans}
        onClose={() => setMemoModalOpen(false)}
      />
    </div>
  );
};
