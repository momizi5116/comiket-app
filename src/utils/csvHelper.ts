import { Circle, LocationType, PriorityLevel, SpaceSide } from '../types';
import {
  buildSpaceKey,
  inferHallFromBlockChar,
  normalizeBlock,
  normalizeHall,
  toHalfWidth,
} from '../core/seatLocator';

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((ch === ',' || ch === '\t') && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

const DAY_WORD_TO_INDEX: Record<string, number> = {
  '1': 1,
  '1日目': 1,
  一日目: 1,
  火: 1,
  火曜: 1,
  火曜日: 1,
  '2': 2,
  '2日目': 2,
  二日目: 2,
  水: 2,
  水曜: 2,
  水曜日: 2,
  '3': 3,
  '3日目': 3,
  三日目: 3,
  木: 3,
  木曜: 3,
  木曜日: 3,
};

/**
 * CSVテキスト（標準形式＆コミケWebカタログお気に入りCSV形式の両対応）からサークル配列を生成する
 * 標準形式列例: 日程, ホール, ブロック, スペース番号, a/b, サークル名, 作家名, 優先度, 配置種別, 価格, メモ, X_URL
 */
export function parseCirclesFromCsv(csvText: string, defaultDay = 1): Circle[] {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  if (lines.length === 0) return [];

  const circles: Circle[] = [];
  const now = Date.now();

  for (let i = 0; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 3) continue;

    // ヘッダー行スキップ
    if (
      i === 0 &&
      (cols[0].includes('日') ||
        cols[0].toLowerCase().includes('day') ||
        cols[0] === 'Header' ||
        cols.some((c) => c.includes('サークル名') || c.toLowerCase() === 'circlename'))
    ) {
      if (cols[0] === 'Header') continue;
      if (cols.some((c) => c.includes('サークル') || c.toLowerCase().includes('block'))) {
        continue;
      }
    }

    // コミケWebカタログCSV ("Circle", id, ..., 曜日, 地区, ブロック, スペース番号, ..., サークル名, カナ, 作家名, ..., URL, ..., メモ, ..., a/bフラグ)
    if (cols[0] === 'Circle' && cols.length >= 15) {
      const dayRaw = toHalfWidth(cols[5] || '');
      const dayIndex = DAY_WORD_TO_INDEX[dayRaw] ?? defaultDay;
      const areaRaw = normalizeHall(cols[6] || '');
      const block = normalizeBlock(cols[7] || 'ク');
      const spaceNo = parseInt(toHalfWidth(cols[8] || '1'), 10) || 1;
      const circleName = cols[10] || `${block}-${spaceNo}`;
      const authorName = cols[12] || '';
      const xOrWebUrl = cols[14] || cols[23] || '';
      const memo = cols[17] || '';
      const sideFlag = toHalfWidth(cols[21] || '0');
      const spaceSide: SpaceSide = sideFlag === '1' ? 'b' : 'a';
      const hall =
        /^[東西南]$/u.test(areaRaw) || !areaRaw
          ? inferHallFromBlockChar(block) ?? '東1'
          : areaRaw;

      const spaceKey = buildSpaceKey(dayIndex, hall, block, spaceNo, spaceSide);
      circles.push({
        id: `cir_${spaceKey}`,
        spaceKey,
        dayIndex,
        hall,
        block,
        spaceNo,
        spaceSide,
        locationType: ['ア', 'A', 'N', 'あ', 'め', 'a'].includes(block) ? 'wall' : 'island',
        circleName,
        authorName,
        priority: 'A',
        status: 'unvisited',
        xUrl: xOrWebUrl.includes('x.com') || xOrWebUrl.includes('twitter.com') ? xOrWebUrl : null,
        pixivUrl: xOrWebUrl.includes('pixiv.net') ? xOrWebUrl : null,
        catalogUrl: null,
        menuUrls: [],
        memo,
        items: [],
        manualRect: null,
        updatedAt: now + i,
      });
      continue;
    }

    // 標準CSV: [0]日程, [1]ホール, [2]ブロック, [3]スペース番号(12 or 12a), [4]a/b(またはサークル名), ...
    const dayRaw = toHalfWidth(cols[0]).replace(/日目$/u, '');
    const dayIndex = DAY_WORD_TO_INDEX[toHalfWidth(cols[0])] ?? (parseInt(dayRaw, 10) || defaultDay);
    const rawHall = normalizeHall(cols[1] || '');
    const block = normalizeBlock(cols[2] || 'ク');

    const rawNoCol = toHalfWidth(cols[3] || '1');
    const noMatch = rawNoCol.match(/^(\d{1,2})\s*(ab|a|b)?$/i);
    const spaceNo = noMatch ? parseInt(noMatch[1], 10) : parseInt(rawNoCol, 10) || 1;

    let spaceSide: SpaceSide = 'a';
    let offsetIdx = 4;
    const maybeSide = toHalfWidth(cols[4] || '').toLowerCase();
    if (maybeSide === 'a' || maybeSide === 'b' || maybeSide === 'ab') {
      spaceSide = maybeSide;
      offsetIdx = 5;
    } else if (noMatch && noMatch[2]) {
      const s = noMatch[2].toLowerCase();
      spaceSide = s === 'ab' ? 'ab' : s === 'b' ? 'b' : 'a';
      offsetIdx = 4;
    }

    const hall =
      !rawHall || /^[東西南]$/u.test(rawHall)
        ? inferHallFromBlockChar(block) ?? '東1'
        : rawHall;

    const circleName = cols[offsetIdx] || `${block}-${spaceNo}${spaceSide}`;
    const authorName = cols[offsetIdx + 1] || '';
    const prioRaw = toHalfWidth(cols[offsetIdx + 2] || 'A').toUpperCase();
    const priority: PriorityLevel =
      prioRaw === 'S' || prioRaw === 'A' || prioRaw === 'B' ? prioRaw : 'A';

    const locRaw = toHalfWidth(cols[offsetIdx + 3] || '').toLowerCase();
    const locationType: LocationType =
      locRaw === 'shutter' || locRaw === 'シャッター'
        ? 'shutter'
        : locRaw === 'wall' || locRaw === '壁'
          ? 'wall'
          : locRaw === 'corner' || locRaw === '誕席'
            ? 'corner'
            : ['ア', 'A', 'N', 'あ', 'め', 'a'].includes(block)
              ? 'wall'
              : 'island';

    const priceVal = parseInt(toHalfWidth(cols[offsetIdx + 4] || '0').replace(/[,円]/g, ''), 10);
    const memo = cols[offsetIdx + 5] || '';
    const xUrl = cols[offsetIdx + 6] || null;

    const spaceKey = buildSpaceKey(dayIndex, hall, block, spaceNo, spaceSide);
    circles.push({
      id: `cir_${spaceKey}`,
      spaceKey,
      dayIndex,
      hall,
      block,
      spaceNo,
      spaceSide,
      locationType,
      circleName,
      authorName,
      priority,
      status: 'unvisited',
      xUrl,
      pixivUrl: null,
      catalogUrl: null,
      menuUrls: [],
      memo,
      items:
        !Number.isNaN(priceVal) && priceVal > 0
          ? [
              {
                id: `csv_item_${now}_${i}`,
                title: '新刊・予定頒布物',
                category: 'new',
                unitPrice: priceVal,
                plannedQty: 1,
                purchasedQty: 0,
                requesterName: null,
              },
            ]
          : [],
      manualRect: null,
      updatedAt: now + i,
    });
  }

  return circles;
}

export function exportCirclesToCsv(circles: Circle[]): string {
  const header =
    '日程,ホール,ブロック,スペース番号,a/b,サークル名,作家名,優先度,配置種別,予定合計金額,ステータス,メモ,X_URL';
  const esc = (v: string | number | null | undefined) => {
    const s = String(v ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const rows = circles.map((c) => {
    const total = c.items.reduce((acc, it) => acc + it.unitPrice * it.plannedQty, 0);
    return [
      c.dayIndex,
      c.hall,
      c.block,
      c.spaceNo,
      c.spaceSide,
      c.circleName,
      c.authorName,
      c.priority,
      c.locationType,
      total,
      c.status,
      c.memo,
      c.xUrl ?? '',
    ]
      .map(esc)
      .join(',');
  });
  return '\uFEFF' + [header, ...rows].join('\r\n');
}
