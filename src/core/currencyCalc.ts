import { Circle, PriorityLevel } from '../types';

export type BudgetPriorityFilter = 'S_ONLY' | 'S_AND_A' | 'ALL';

export interface DenominationBreakdown {
  note10000: number;
  note5000: number;
  note1000: number;
  coin500: number;
  coin100: number;
  remainderYen: number; // 100円未満の端数（存在する場合）
  totalAmount: number;
}

export interface BudgetSummary {
  filter: BudgetPriorityFilter;
  circleCount: number;
  plannedTotal: number;
  spentTotal: number;
  remainingTotal: number;
  /** 全予定ベースのお釣りなし推奨準備金種（出発前の両替用） */
  plannedDenominations: DenominationBreakdown;
  /** 未訪問・後回しサークルの残り必要金種（当日会場での小銭残量確認用） */
  remainingDenominations: DenominationBreakdown;
}

export interface RequesterSettlement {
  requesterName: string;
  plannedAmount: number;
  purchasedAmount: number;
  items: Array<{
    circleName: string;
    spaceLabel: string;
    itemTitle: string;
    unitPrice: number;
    plannedQty: number;
    purchasedQty: number;
  }>;
}

/**
 * 1つのサークル小計金額に対し、お釣りが出ない最小枚数に分解する
 */
export function decomposeExactChange(amountYen: number): DenominationBreakdown {
  const safeAmount = Math.max(0, Math.floor(amountYen));
  let rem = safeAmount;

  const note10000 = Math.floor(rem / 10000);
  rem %= 10000;

  const note5000 = Math.floor(rem / 5000);
  rem %= 5000;

  const note1000 = Math.floor(rem / 1000);
  rem %= 1000;

  const coin500 = Math.floor(rem / 500);
  rem %= 500;

  const coin100 = Math.floor(rem / 100);
  rem %= 100;

  return {
    note10000,
    note5000,
    note1000,
    coin500,
    coin100,
    remainderYen: rem,
    totalAmount: safeAmount,
  };
}

export function sumDenominations(list: DenominationBreakdown[]): DenominationBreakdown {
  return list.reduce<DenominationBreakdown>(
    (acc, cur) => ({
      note10000: acc.note10000 + cur.note10000,
      note5000: acc.note5000 + cur.note5000,
      note1000: acc.note1000 + cur.note1000,
      coin500: acc.coin500 + cur.coin500,
      coin100: acc.coin100 + cur.coin100,
      remainderYen: acc.remainderYen + cur.remainderYen,
      totalAmount: acc.totalAmount + cur.totalAmount,
    }),
    {
      note10000: 0,
      note5000: 0,
      note1000: 0,
      coin500: 0,
      coin100: 0,
      remainderYen: 0,
      totalAmount: 0,
    }
  );
}

export function calcCirclePlannedSubtotal(circle: Circle): number {
  return circle.items.reduce(
    (sum, item) => sum + Math.max(0, item.unitPrice) * Math.max(0, item.plannedQty),
    0
  );
}

export function calcCircleSpentSubtotal(circle: Circle): number {
  // 個別購入済数が入力されている場合はそれを使い、status==='purchased' で全アイテム purchasedQty===0 の場合は予定数分購入とみなす
  const explicitSpent = circle.items.reduce(
    (sum, item) => sum + Math.max(0, item.unitPrice) * Math.max(0, item.purchasedQty),
    0
  );
  if (explicitSpent > 0) return explicitSpent;
  if (circle.status === 'purchased') {
    return calcCirclePlannedSubtotal(circle);
  }
  return 0;
}

function matchesPriorityFilter(priority: PriorityLevel, filter: BudgetPriorityFilter): boolean {
  if (filter === 'S_ONLY') return priority === 'S';
  if (filter === 'S_AND_A') return priority === 'S' || priority === 'A';
  return true;
}

/**
 * 優先度フィルタ別の予算実績・各サークル小計合算による推奨金種を計算する
 */
export function calculateBudgetSummary(
  circles: Circle[],
  filter: BudgetPriorityFilter = 'ALL'
): BudgetSummary {
  const targets = circles.filter((c) => matchesPriorityFilter(c.priority, filter));

  let plannedTotal = 0;
  let spentTotal = 0;
  let remainingTotal = 0;
  const plannedDenoms: DenominationBreakdown[] = [];
  const remainingDenoms: DenominationBreakdown[] = [];

  for (const c of targets) {
    const planned = calcCirclePlannedSubtotal(c);
    const spent = calcCircleSpentSubtotal(c);
    plannedTotal += planned;
    spentTotal += spent;

    if (planned > 0) {
      plannedDenoms.push(decomposeExactChange(planned));
    }

    // 未訪問または後回しのサークルのみ、これから支払う残り予算・金種に加算
    if (c.status === 'unvisited' || c.status === 'postponed') {
      const remForCircle = Math.max(0, planned - spent);
      remainingTotal += remForCircle;
      if (remForCircle > 0) {
        remainingDenoms.push(decomposeExactChange(remForCircle));
      }
    }
  }

  return {
    filter,
    circleCount: targets.length,
    plannedTotal,
    spentTotal,
    remainingTotal,
    plannedDenominations: sumDenominations(plannedDenoms),
    remainingDenominations: sumDenominations(remainingDenoms),
  };
}

/**
 * おつかい（代理購入）依頼主別の精算サマリーを計算する
 */
export function calculateRequesterSettlements(circles: Circle[]): RequesterSettlement[] {
  const map = new Map<string, RequesterSettlement>();

  for (const c of circles) {
    const spaceLabel = `${c.dayIndex}日目 ${c.hall} ${c.block}-${String(c.spaceNo).padStart(2, '0')}${c.spaceSide}`;
    const treatAllAsPurchased =
      c.status === 'purchased' && c.items.every((it) => it.purchasedQty === 0);

    for (const item of c.items) {
      const req = item.requesterName?.trim();
      if (!req) continue;

      const actualPurchasedQty = treatAllAsPurchased ? item.plannedQty : item.purchasedQty;
      const entry = map.get(req) ?? {
        requesterName: req,
        plannedAmount: 0,
        purchasedAmount: 0,
        items: [],
      };

      entry.plannedAmount += item.unitPrice * item.plannedQty;
      entry.purchasedAmount += item.unitPrice * actualPurchasedQty;
      entry.items.push({
        circleName: c.circleName,
        spaceLabel,
        itemTitle: item.title,
        unitPrice: item.unitPrice,
        plannedQty: item.plannedQty,
        purchasedQty: actualPurchasedQty,
      });

      map.set(req, entry);
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    a.requesterName.localeCompare(b.requesterName, 'ja')
  );
}
