import { Circle, DistributionItem, LocationType, RoutePlan } from '../types';
import { normalizeSpaceKey } from '../core/seatLocator';

export type MemoOrderMode = 'hall' | 'route';

export interface LocationMemoTxtOptions {
  eventName: string;
  /** 見出し用の対象ラベル（例: "3日目" / "全日程"） */
  scopeLabel?: string;
  /** 並び順: 'hall' = 日程・ホール・スペース順, 'route' = 巡回ルート順 */
  orderMode?: MemoOrderMode;
  /** ルート順出力時に使用するルート案一覧 */
  routePlans?: RoutePlan[];
  /** 特定のルート案IDを指定する場合 */
  selectedRoutePlanId?: string | null;
  /** 未購入（未訪問・後回し）のみに絞るか */
  onlyPending?: boolean;
  /** 作家名を併記するか（デフォルト: true） */
  includeAuthorName?: boolean;
  /** チェックボックス記号（□ / ☑）を付けるか（デフォルト: true） */
  includeCheckbox?: boolean;
  /** 特定のおつかい依頼主のアイテムのみ抽出する場合 */
  requesterFilter?: string;
}

const HALL_DISPLAY_ORDER: Record<string, number> = {
  東1: 10,
  東2: 11,
  東3: 12,
  東4: 13,
  東5: 14,
  東6: 15,
  東7: 16,
  東8: 17,
  西1: 20,
  西2: 21,
  西3: 22,
  西4: 23,
  南1: 30,
  南2: 31,
  南3: 32,
  南4: 33,
};

function getHallSortRank(hall: string): number {
  return HALL_DISPLAY_ORDER[hall] ?? 99;
}

function formatLocationBadge(locationType: LocationType): string {
  if (locationType === 'shutter') return ' [シャッター]';
  if (locationType === 'wall') return ' [壁]';
  return '';
}

/**
 * 品名の中に万が一「1500円」「¥1,500」「￥500」などの金額表記が混じっていても完全に除去する
 */
export function stripPriceExpressions(text: string): string {
  if (!text) return '';
  return text
    .replace(/[（(【\[]?\s*(?:¥|￥)\s*\d[\d,]*\s*(?:円)?\s*[）)】\]]?/gu, '')
    .replace(/[（(【\[]?\s*\d[\d,]*\s*(?:円|yen|YEN)\s*[）)】\]]?/gu, '')
    .replace(/[-・:：/／]+\s*$/u, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function formatPurchaseItemsPriceFree(
  items: DistributionItem[],
  requesterFilter: string
): string {
  const targetItems =
    requesterFilter && requesterFilter !== 'ALL'
      ? items.filter((it) => (it.requesterName ?? '').trim() === requesterFilter)
      : items;

  const activeItems = targetItems.filter((it) => it.plannedQty > 0 || it.purchasedQty > 0);
  if (activeItems.length === 0) {
    return '（購入品メモなし）';
  }

  return activeItems
    .map((it) => {
      const cleanTitle = stripPriceExpressions(it.title) || '頒布物';
      const qty = it.plannedQty > 0 ? it.plannedQty : it.purchasedQty;
      const qtySuffix = qty >= 1 ? ` ×${qty}` : '';
      return `${cleanTitle}${qtySuffix}`;
    })
    .join(' / ');
}

function formatSingleCircleBlock(
  c: Circle,
  opts: {
    prefix?: string;
    includeHallInLine: boolean;
    includeAuthorName: boolean;
    includeCheckbox: boolean;
    requesterFilter: string;
  }
): string {
  const padNo = String(c.spaceNo).padStart(2, '0');
  const check = opts.includeCheckbox
    ? c.status === 'purchased'
      ? '☑ '
      : '□ '
    : '';
  const ordPrefix = opts.prefix ? `${opts.prefix} ` : '';
  const hallPart = opts.includeHallInLine ? `${c.hall} ` : '';
  const spaceStr = `${hallPart}${c.block}-${padNo}${c.spaceSide}`;

  const cleanCircleName = stripPriceExpressions(c.circleName) || spaceStr;
  const cleanAuthor = opts.includeAuthorName
    ? stripPriceExpressions(c.authorName)
    : '';
  const authorSuffix =
    cleanAuthor && cleanAuthor !== cleanCircleName ? `（${cleanAuthor}）` : '';
  const locBadge = formatLocationBadge(c.locationType);

  const itemsText = formatPurchaseItemsPriceFree(c.items, opts.requesterFilter);

  return `${check}${ordPrefix}${spaceStr}  ${cleanCircleName}${authorSuffix}${locBadge}\n   購入品: ${itemsText}`;
}

/**
 * 他の人にそのまま渡せる「場所＋購入品メモ（値段表記一切なし）」のプレーンテキスト(.txt)を生成する
 */
export function buildLocationMemoTxt(
  circles: Circle[],
  options: LocationMemoTxtOptions
): string {
  const {
    eventName,
    scopeLabel,
    orderMode = 'hall',
    routePlans = [],
    selectedRoutePlanId = null,
    onlyPending = false,
    includeAuthorName = true,
    includeCheckbox = true,
    requesterFilter = 'ALL',
  } = options;

  const targetCircles = circles.filter((c) => {
    if (onlyPending && c.status !== 'unvisited' && c.status !== 'postponed') {
      return false;
    }
    if (requesterFilter && requesterFilter !== 'ALL') {
      return c.items.some(
        (it) => (it.requesterName ?? '').trim() === requesterFilter
      );
    }
    return true;
  });

  if (targetCircles.length === 0) {
    return `${eventName} 場所・購入品メモ\n該当するサークルがありません。`;
  }

  // 日程ごとにグループ化
  const days = Array.from(new Set(targetCircles.map((c) => c.dayIndex))).sort(
    (a, b) => a - b
  );

  const headerTitle = [
    eventName || 'コミケ',
    '場所・購入品メモ',
    scopeLabel ? `（${scopeLabel}）` : '',
  ].join(' ');

  const subMetaParts = [
    `全${targetCircles.length}件`,
    orderMode === 'route' ? '巡回ルート順' : 'ホール・スペース順',
    requesterFilter !== 'ALL' ? `依頼: ${requesterFilter}` : '',
  ].filter(Boolean);

  const lines: string[] = [
    '========================================',
    headerTitle,
    subMetaParts.join(' / '),
    '========================================',
  ];

  for (const day of days) {
    const dayCircles = targetCircles.filter((c) => c.dayIndex === day);
    lines.push('');
    lines.push(`■ ${day}日目（${dayCircles.length}件）`);

    if (orderMode === 'route') {
      const dayPlan =
        (selectedRoutePlanId
          ? routePlans.find(
              (p) => p.id === selectedRoutePlanId && p.dayIndex === day
            )
          : null) ??
        routePlans.find((p) => p.dayIndex === day && p.isActive) ??
        routePlans.find((p) => p.dayIndex === day) ??
        null;

      if (dayPlan && dayPlan.stops.length > 0) {
        lines.push(`［ルート: ${dayPlan.name}］`);
        const circleByNormKey = new Map<string, Circle>();
        for (const c of dayCircles) {
          circleByNormKey.set(normalizeSpaceKey(c.spaceKey), c);
        }

        const usedIds = new Set<string>();
        let orderNo = 1;
        let prevHall = '';

        for (const stop of dayPlan.stops) {
          const c = circleByNormKey.get(normalizeSpaceKey(stop.spaceKey));
          if (!c || usedIds.has(c.id)) continue;
          usedIds.add(c.id);

          if (prevHall && prevHall !== c.hall) {
            lines.push(`   --- ホール移動: ${prevHall} → ${c.hall} ---`);
          }
          prevHall = c.hall;

          lines.push(
            formatSingleCircleBlock(c, {
              prefix: `${String(orderNo).padStart(2, '0')}.`,
              includeHallInLine: true,
              includeAuthorName,
              includeCheckbox,
              requesterFilter,
            })
          );
          orderNo++;
        }

        const remaining = dayCircles
          .filter((c) => !usedIds.has(c.id))
          .sort((a, b) => {
            const hr = getHallSortRank(a.hall) - getHallSortRank(b.hall);
            if (hr !== 0) return hr;
            if (a.hall !== b.hall) return a.hall.localeCompare(b.hall, 'ja');
            if (a.block !== b.block) return a.block.localeCompare(b.block, 'ja');
            return a.spaceNo - b.spaceNo;
          });

        if (remaining.length > 0) {
          lines.push('');
          lines.push(`［ルート未組込（${remaining.length}件）］`);
          for (const c of remaining) {
            lines.push(
              formatSingleCircleBlock(c, {
                includeHallInLine: true,
                includeAuthorName,
                includeCheckbox,
                requesterFilter,
              })
            );
          }
        }
        continue;
      }
    }

    // ホール・スペース順
    const sorted = [...dayCircles].sort((a, b) => {
      const hr = getHallSortRank(a.hall) - getHallSortRank(b.hall);
      if (hr !== 0) return hr;
      if (a.hall !== b.hall) return a.hall.localeCompare(b.hall, 'ja');
      if (a.block !== b.block) return a.block.localeCompare(b.block, 'ja');
      if (a.spaceNo !== b.spaceNo) return a.spaceNo - b.spaceNo;
      return a.spaceSide.localeCompare(b.spaceSide);
    });

    const hallsInDay: string[] = [];
    for (const c of sorted) {
      const h = c.hall || 'ホール未定';
      if (!hallsInDay.includes(h)) hallsInDay.push(h);
    }

    for (const hall of hallsInDay) {
      const hallList = sorted.filter((c) => (c.hall || 'ホール未定') === hall);
      const hallLabel = hall.endsWith('ホール') || hall === 'ホール未定' ? hall : `${hall}ホール`;
      lines.push('');
      lines.push(`【${hallLabel}】（${hallList.length}件）`);
      for (const c of hallList) {
        lines.push(
          formatSingleCircleBlock(c, {
            includeHallInLine: false,
            includeAuthorName,
            includeCheckbox,
            requesterFilter,
          })
        );
      }
    }
  }

  lines.push('');
  return lines.join('\n');
}

/**
 * 文字列を .txt ファイルとしてダウンロードさせる
 */
export function downloadPlainTextFile(content: string, filename: string): void {
  const safeName = filename.replace(/[\\/:*?"<>|]+/g, '_');
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName.endsWith('.txt') ? safeName : `${safeName}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}
