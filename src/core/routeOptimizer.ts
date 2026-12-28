import {
  BlockDefinition,
  Circle,
  LocationType,
  PriorityLevel,
  RoutePlan,
  RouteStop,
} from '../types';
import { inferHallGroup, locateSeat, normalizeHall, normalizeSpaceKey } from './seatLocator';

export const DEFAULT_WAIT_MINUTES: Record<LocationType, number> = {
  shutter: 30,
  wall: 15,
  corner: 10,
  island: 3,
};

export interface TimelineStopDetail {
  index: number;
  stop: RouteStop;
  circle: Circle | null;
  arrivalMinutes: number;
  waitMinutes: number;
  departureMinutes: number;
  hallMovedFromPrev: boolean;
  movePenaltyMinutes: number;
}

export interface RouteTimelineEvaluation {
  totalStops: number;
  validStops: number;
  hallMoveCount: number;
  totalWaitMinutes: number;
  totalMovePenaltyMinutes: number;
  totalEstimatedMinutes: number;
  startTimeMinutes: number;
  completionTimeMinutes: number;
  priorityCounts: Record<PriorityLevel, number>;
  stops: TimelineStopDetail[];
}

interface PointNode {
  circle: Circle;
  cx: number;
  cy: number;
  mapKey: string;
  hasCoord: boolean;
}

function dist(a: { cx: number; cy: number }, b: { cx: number; cy: number }): number {
  return Math.hypot(a.cx - b.cx, a.cy - b.cy);
}

function resolveCircleNode(circle: Circle, blockDefs: BlockDefinition[]): PointNode {
  if (circle.manualRect) {
    return {
      circle,
      cx: circle.manualRect.x + circle.manualRect.w / 2,
      cy: circle.manualRect.y + circle.manualRect.h / 2,
      mapKey: circle.manualRect.mapAssetId,
      hasCoord: true,
    };
  }
  const seat = locateSeat(
    blockDefs,
    circle.hall,
    circle.block,
    circle.spaceNo,
    circle.spaceSide
  );
  if (seat) {
    return {
      circle,
      cx: seat.cx,
      cy: seat.cy,
      mapKey: seat.mapAssetId,
      hasCoord: true,
    };
  }
  return {
    circle,
    cx: 0.5,
    cy: 0.5,
    mapKey: `unplaced_${inferHallGroup(circle.hall)}`,
    hasCoord: false,
  };
}

const LOCATION_ORDER: Record<LocationType, number> = {
  shutter: 0,
  wall: 1,
  corner: 2,
  island: 3,
};

/**
 * 同一マップ内のノード群に対し、最近傍法＋2-opt改善で巡回順を最適化する
 */
function optimizeClusterNearestAnd2Opt(
  nodes: PointNode[],
  anchor?: { cx: number; cy: number } | null
): PointNode[] {
  if (nodes.length <= 1) return [...nodes];

  const remaining = [...nodes];
  // 始点の決定: 直前アンカーがあれば最も近い点、なければ shutter > wall > corner > island 優先
  let startIndex = 0;
  if (anchor) {
    let bestD = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = dist(anchor, remaining[i]);
      if (d < bestD) {
        bestD = d;
        startIndex = i;
      }
    }
  } else {
    remaining.sort((a, b) => {
      const locDiff =
        LOCATION_ORDER[a.circle.locationType] - LOCATION_ORDER[b.circle.locationType];
      if (locDiff !== 0) return locDiff;
      return a.circle.spaceKey.localeCompare(b.circle.spaceKey, 'ja');
    });
    startIndex = 0;
  }

  const ordered: PointNode[] = [remaining.splice(startIndex, 1)[0]];

  // 最近傍法 (Nearest Neighbor)
  while (remaining.length > 0) {
    const last = ordered[ordered.length - 1];
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = dist(last, remaining[i]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    ordered.push(remaining.splice(bestIdx, 1)[0]);
  }

  // 2-opt 改善（オープンパス: 始点は固定し、中間〜終端の交差を解消）
  if (ordered.length >= 4) {
    const pathLength = (arr: PointNode[]) => {
      let sum = anchor ? dist(anchor, arr[0]) : 0;
      for (let i = 0; i < arr.length - 1; i++) {
        sum += dist(arr[i], arr[i + 1]);
      }
      return sum;
    };

    let improved = true;
    let guard = 0;
    while (improved && guard < 60) {
      improved = false;
      guard++;
      let currentBest = pathLength(ordered);

      for (let i = 0; i < ordered.length - 2; i++) {
        for (let k = i + 1; k < ordered.length; k++) {
          // 区間 [i+1 .. k] を反転した候補を評価（i=0 の場合も先頭0番を維持したまま [1..k] 反転を試す）
          const revStart = anchor ? i : i + 1;
          if (revStart >= k) continue;
          const candidate = [
            ...ordered.slice(0, revStart),
            ...ordered.slice(revStart, k + 1).reverse(),
            ...ordered.slice(k + 1),
          ];
          const candLen = pathLength(candidate);
          if (candLen + 1e-9 < currentBest) {
            for (let idx = 0; idx < ordered.length; idx++) {
              ordered[idx] = candidate[idx];
            }
            currentBest = candLen;
            improved = true;
          }
        }
      }
    }
  }

  return ordered;
}

/**
 * 優先度（S → A → B）ごとに同一マップ内の席中心座標で最近傍法＋2-opt改善を実行し、最適ルートStop配列を返す
 */
export function generateOptimizedStops(
  circles: Circle[],
  blockDefs: BlockDefinition[],
  defaultWaits: Record<LocationType, number> = DEFAULT_WAIT_MINUTES,
  options?: { excludeCompleted?: boolean }
): RouteStop[] {
  const targetCircles = options?.excludeCompleted
    ? circles.filter((c) => c.status === 'unvisited' || c.status === 'postponed')
    : [...circles];

  const priorities: PriorityLevel[] = ['S', 'A', 'B'];
  const finalNodes: PointNode[] = [];
  let lastMapKey: string | null = null;
  let lastAnchor: { cx: number; cy: number } | null = null;

  for (const prio of priorities) {
    const group = targetCircles
      .filter((c) => c.priority === prio)
      .map((c) => resolveCircleNode(c, blockDefs));

    if (group.length === 0) continue;

    // mapKey ごとに分類
    const byMap = new Map<string, PointNode[]>();
    for (const node of group) {
      const list = byMap.get(node.mapKey) ?? [];
      list.push(node);
      byMap.set(node.mapKey, list);
    }

    // 直前と同じマップがあればそこから開始し、無駄なホール移動を抑制
    const mapKeys = Array.from(byMap.keys()).sort((a, b) => {
      if (lastMapKey && a === lastMapKey) return -1;
      if (lastMapKey && b === lastMapKey) return 1;
      // S件数・シャッター数が多いマップを先に
      const listA = byMap.get(a)!;
      const listB = byMap.get(b)!;
      const minLocA = Math.min(...listA.map((n) => LOCATION_ORDER[n.circle.locationType]));
      const minLocB = Math.min(...listB.map((n) => LOCATION_ORDER[n.circle.locationType]));
      if (minLocA !== minLocB) return minLocA - minLocB;
      return listB.length - listA.length;
    });

    for (const mKey of mapKeys) {
      const cluster = byMap.get(mKey)!;
      const placed = cluster.filter((n) => n.hasCoord);
      const unplaced = cluster.filter((n) => !n.hasCoord);

      const anchorForThisMap = lastMapKey === mKey ? lastAnchor : null;
      const optimizedPlaced = optimizeClusterNearestAnd2Opt(placed, anchorForThisMap);
      finalNodes.push(...optimizedPlaced, ...unplaced);

      if (optimizedPlaced.length > 0) {
        const tail = optimizedPlaced[optimizedPlaced.length - 1];
        lastMapKey = mKey;
        lastAnchor = { cx: tail.cx, cy: tail.cy };
      } else {
        lastMapKey = mKey;
        lastAnchor = null;
      }
    }
  }

  return finalNodes.map((n) => ({
    spaceKey: n.circle.spaceKey,
    estimatedWaitMin: defaultWaits[n.circle.locationType] ?? 5,
  }));
}

/**
 * ルート案のタイムライン・ホール移動回数・完了予定時刻を試算する
 */
export function evaluateRouteTimeline(
  plan: Pick<RoutePlan, 'startTimeMinutes' | 'hallMovePenaltyMin' | 'stops'>,
  circles: Circle[],
  defaultWaits: Record<LocationType, number> = DEFAULT_WAIT_MINUTES
): RouteTimelineEvaluation {
  const circleMap = new Map<string, Circle>();
  for (const c of circles) {
    circleMap.set(c.spaceKey, c);
    circleMap.set(normalizeSpaceKey(c.spaceKey), c);
  }

  let currentTime = plan.startTimeMinutes;
  let hallMoveCount = 0;
  let totalWaitMinutes = 0;
  let totalMovePenaltyMinutes = 0;
  let prevHall: string | null = null;
  let validStops = 0;

  const priorityCounts: Record<PriorityLevel, number> = { S: 0, A: 0, B: 0 };
  const details: TimelineStopDetail[] = [];

  plan.stops.forEach((stop, index) => {
    const circle =
      circleMap.get(stop.spaceKey) ??
      circleMap.get(normalizeSpaceKey(stop.spaceKey)) ??
      null;

    let hallMovedFromPrev = false;
    let movePenaltyMinutes = 0;

    if (circle) {
      validStops++;
      priorityCounts[circle.priority]++;
      const currHall = normalizeHall(circle.hall);
      if (prevHall !== null && currHall && prevHall !== currHall) {
        hallMovedFromPrev = true;
        hallMoveCount++;
        movePenaltyMinutes = Math.max(0, plan.hallMovePenaltyMin);
        currentTime += movePenaltyMinutes;
        totalMovePenaltyMinutes += movePenaltyMinutes;
      }
      if (currHall) {
        prevHall = currHall;
      }
    }

    const arrivalMinutes = currentTime;
    const waitMinutes = Math.max(
      0,
      stop.estimatedWaitMin ??
        (circle ? defaultWaits[circle.locationType] : 5) ??
        5
    );
    const departureMinutes = arrivalMinutes + waitMinutes;

    totalWaitMinutes += waitMinutes;
    currentTime = departureMinutes;

    details.push({
      index,
      stop,
      circle,
      arrivalMinutes,
      waitMinutes,
      departureMinutes,
      hallMovedFromPrev,
      movePenaltyMinutes,
    });
  });

  return {
    totalStops: plan.stops.length,
    validStops,
    hallMoveCount,
    totalWaitMinutes,
    totalMovePenaltyMinutes,
    totalEstimatedMinutes: currentTime - plan.startTimeMinutes,
    startTimeMinutes: plan.startTimeMinutes,
    completionTimeMinutes: currentTime,
    priorityCounts,
    stops: details,
  };
}

export function formatMinutesToHHMM(totalMinutes: number): string {
  const safe = Math.max(0, Math.floor(totalMinutes));
  const h = Math.floor(safe / 60) % 24;
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
