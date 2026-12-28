import { BlockDefinition, SeatHitResult, SeatRect, SpaceSide } from '../types';

const HALFWIDTH_KANA_MAP: Record<string, string> = {
  ｱ: 'ア', ｲ: 'イ', ｳ: 'ウ', ｴ: 'エ', ｵ: 'オ',
  ｶ: 'カ', ｷ: 'キ', ｸ: 'ク', ｹ: 'ケ', ｺ: 'コ',
  ｻ: 'サ', ｼ: 'シ', ｽ: 'ス', ｾ: 'セ', ｿ: 'ソ',
  ﾀ: 'タ', ﾁ: 'チ', ﾂ: 'ツ', ﾃ: 'テ', ﾄ: 'ト',
  ﾅ: 'ナ', ﾆ: 'ニ', ﾇ: 'ヌ', ﾈ: 'ネ', ﾉ: 'ノ',
  ﾊ: 'ハ', ﾋ: 'ヒ', ﾌ: 'フ', ﾍ: 'ヘ', ﾎ: 'ホ',
  ﾏ: 'マ', ﾐ: 'ミ', ﾑ: 'ム', ﾒ: 'メ', ﾓ: 'モ',
  ﾔ: 'ヤ', ﾕ: 'ユ', ﾖ: 'ヨ',
  ﾗ: 'ラ', ﾘ: 'リ', ﾙ: 'ル', ﾚ: 'レ', ﾛ: 'ロ',
  ﾜ: 'ワ', ｦ: 'ヲ', ﾝ: 'ン',
  ｯ: 'ッ', ｬ: 'ャ', ｭ: 'ュ', ｮ: 'ョ', ｰ: 'ー',
};

/**
 * 全角英数字・記号を半角へ、半角カタカナを全角カタカナへ正規化し、前後の空白を除去する
 * （「ホール」「スペース」「サークル」等のカタカナ語中の長音「ー」はハイフンに誤変換せず保護する）
 */
export function toHalfWidth(input: string): string {
  const LONG_VOWEL_TOKEN = '\uE000';
  return input
    .replace(/[ｱ-ﾝｯｬｭｮｰ]/g, (ch) => HALFWIDTH_KANA_MAP[ch] ?? ch)
    .replace(/(?<=[ァ-ヶ])ー(?=[ァ-ヶ])|(?<=[ァ-ヶ]{2})ー/gu, LONG_VOWEL_TOKEN)
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[“”‟]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[－―ー‐–—]/g, '-')
    .replace(new RegExp(LONG_VOWEL_TOKEN, 'g'), 'ー')
    .replace(/　/g, ' ')
    .trim();
}

export function normalizeHall(hall: string): string {
  return toHalfWidth(hall)
    .replace(/(?:ホール|地区)$/u, '')
    .replace(/\s+/g, '');
}

export function normalizeBlock(block: string): string {
  return toHalfWidth(block).replace(/["'”’“「」『』【】\s-]/g, '');
}

/**
 * ホール名から所属ホールグループ（同一マップ上の領域）を判定する
 */
export function inferHallGroup(hall: string): string {
  const h = normalizeHall(hall);
  if (/^東[123]?$/u.test(h) || h === '東1-3' || h === '東123') return '東1-3';
  if (/^東[456]$/u.test(h) || h === '東4-6' || h === '東456') return '東4-6';
  if (h === '東7' || h === '東8' || h === '東7-8') return '東7';
  if (/^西[1234]?$/u.test(h) || h === '西1-2' || h === '西12') return '西1-2';
  if (/^南[1234]?$/u.test(h) || h === '南1-2' || h === '南12') return '南1-2';
  return h;
}

export function areHallsCompatible(hallA: string, hallB: string): boolean {
  const a = normalizeHall(hallA);
  const b = normalizeHall(hallB);
  if (!a || !b) return true;
  if (a === b) return true;
  return inferHallGroup(a) === inferHallGroup(b);
}

/**
 * C109配置図ルールに基づき、ブロック文字から正確なホール名を自動推論する
 * - カタカナ: 東1-3（イ〜シ=東1, ス〜ノ=東2, ハ〜ユ=東3, 壁アは番号により東1〜3）
 * - 英大文字: 東7（A〜W）
 * - ひらがな: 西1-2（あ〜ち=西2, つ〜め=西1）
 * - 英小文字: 南1-2（a, b〜j=南2, k〜t=南1）
 */
export function inferHallFromBlockChar(block: string, spaceNo?: number): string | null {
  const b = normalizeBlock(block);
  if (!b || b.length !== 1) return null;
  const code = b.charCodeAt(0);
  // カタカナ (ァ-ヶ)
  if (code >= 0x30a1 && code <= 0x30f6) {
    if (b === 'ア') {
      if (spaceNo !== undefined) {
        if (spaceNo <= 39) return '東1';
        if (spaceNo <= 56) return '東2';
        return '東3';
      }
      return '東1';
    }
    if ('イウエオカキクケコサシ'.includes(b)) return '東1';
    if ('スセソタチツッテートナニヌネノ'.includes(b)) return '東2';
    return '東3';
  }
  // 英大文字 (A-Z)
  if (code >= 0x41 && code <= 0x5a) {
    return '東7';
  }
  // ひらがな (ぁ-ん)
  if (code >= 0x3041 && code <= 0x3093) {
    if ('あいうえおかきくけこさしすせそたち'.includes(b)) return '西2';
    return '西1';
  }
  // 英小文字 (a-z)
  if (code >= 0x61 && code <= 0x7a) {
    if (b === 'a') {
      if (spaceNo !== undefined && spaceNo >= 33 && spaceNo <= 54) return '南1';
      return '南2';
    }
    if ('bcdefghij'.includes(b)) return '南2';
    return '南1';
  }
  return null;
}

/**
 * 自然キー spaceKey = "${dayIndex}_${hall}_${block}_${spaceNo}_${spaceSide}" を生成
 */
export function buildSpaceKey(
  dayIndex: number,
  hall: string,
  block: string,
  spaceNo: number | string,
  spaceSide: SpaceSide = 'ab'
): string {
  const parsedNo =
    typeof spaceNo === 'number'
      ? spaceNo
      : parseInt(toHalfWidth(String(spaceNo)), 10) || 1;
  return `${dayIndex}_${normalizeHall(hall)}_${normalizeBlock(block)}_${parsedNo}_${spaceSide}`;
}

/**
 * 既存の spaceKey（例: "1_東1_ア_05_ab"）の数値ゼロ埋め揺れ等を標準形式へ正規化する
 */
export function normalizeSpaceKey(spaceKey: string): string {
  const parts = spaceKey.trim().split('_');
  if (parts.length < 5) return spaceKey.trim();
  const [dayStr, hall, block, noStr, sideStr] = parts;
  const day = parseInt(dayStr, 10) || 1;
  const no = parseInt(toHalfWidth(noStr), 10);
  const side: SpaceSide = sideStr === 'a' || sideStr === 'b' ? sideStr : 'ab';
  if (Number.isNaN(no)) return spaceKey.trim();
  return buildSpaceKey(day, hall, block, no, side);
}

/**
 * 単一の BlockDefinition 内の指定スペース番号・a/b の正規化矩形を計算する
 */
export function computeSeatRectInBlock(
  def: BlockDefinition,
  spaceNo: number,
  spaceSide: SpaceSide = 'ab'
): SeatRect | null {
  if (spaceNo < def.startNo || spaceNo > def.endNo) return null;
  const total = def.endNo - def.startNo + 1;
  if (total <= 0 || def.w <= 0 || def.h <= 0) return null;

  const offset = spaceNo - def.startNo;

  if (def.pattern === 'island_u_turn') {
    const half = Math.ceil(total / 2);
    const isFirstHalf = offset < half;
    const isRightCol = def.reverseOrder ? !isFirstHalf : isFirstHalf;
    const colX = isRightCol ? def.x + def.w / 2 : def.x;
    const colW = def.w / 2;

    const rowFromTop = isFirstHalf ? half - 1 - offset : offset - half;
    if (rowFromTop < 0 || rowFromTop >= half) return null;

    let baseY = 0;
    let cellH = 0;

    if (def.rowSegments && def.rowSegments.length > 0) {
      let acc = 0;
      let matched = false;
      for (const seg of def.rowSegments) {
        if (rowFromTop < acc + seg.rows) {
          const localRow = rowFromTop - acc;
          cellH = seg.h / seg.rows;
          baseY = seg.y + localRow * cellH;
          matched = true;
          break;
        }
        acc += seg.rows;
      }
      if (!matched) {
        cellH = def.h / half;
        baseY = def.y + rowFromTop * cellH;
      }
    } else {
      const gapRatio = Math.max(0, Math.min(0.8, def.splitGapRatio ?? 0));
      const splitIndex = def.splitIndex ?? Math.floor(half / 2);
      const hasGap = gapRatio > 0 && splitIndex > 0 && splitIndex < half;
      const gapH = hasGap ? def.h * gapRatio : 0;
      cellH = (def.h - gapH) / half;
      baseY = def.y + rowFromTop * cellH + (hasGap && rowFromTop >= splitIndex ? gapH : 0);
    }

    let y = baseY;
    let h = cellH;
    if (spaceSide === 'a' || spaceSide === 'b') {
      h = cellH / 2;
      if (isFirstHalf) {
        y = spaceSide === 'a' ? baseY + h : baseY;
      } else {
        y = spaceSide === 'a' ? baseY : baseY + h;
      }
    }

    return {
      x: colX,
      y,
      w: colW,
      h,
      cx: colX + colW / 2,
      cy: y + h / 2,
      mapAssetId: def.mapAssetId,
    };
  }

  if (def.pattern === 'wall_horizontal') {
    const colFromLeft = def.reverseOrder ? total - 1 - offset : offset;
    const gapRatio = Math.max(0, Math.min(0.8, def.splitGapRatio ?? 0));
    const splitIndex = def.splitIndex ?? Math.floor(total / 2);
    const hasGap = gapRatio > 0 && splitIndex > 0 && splitIndex < total;
    const gapW = hasGap ? def.w * gapRatio : 0;
    const cellW = (def.w - gapW) / total;
    const baseX = def.x + colFromLeft * cellW + (hasGap && colFromLeft >= splitIndex ? gapW : 0);

    let x = baseX;
    let w = cellW;
    if (spaceSide === 'a' || spaceSide === 'b') {
      w = cellW / 2;
      if (def.reverseOrder) {
        x = spaceSide === 'a' ? baseX + w : baseX;
      } else {
        x = spaceSide === 'a' ? baseX : baseX + w;
      }
    }

    return {
      x,
      y: def.y,
      w,
      h: def.h,
      cx: x + w / 2,
      cy: def.y + def.h / 2,
      mapAssetId: def.mapAssetId,
    };
  }

  // wall_vertical
  const rowFromTop = def.reverseOrder ? total - 1 - offset : offset;
  let baseY = 0;
  let cellH = 0;

  if (def.rowSegments && def.rowSegments.length > 0) {
    let acc = 0;
    let matched = false;
    for (const seg of def.rowSegments) {
      if (rowFromTop < acc + seg.rows) {
        const localRow = rowFromTop - acc;
        cellH = seg.h / seg.rows;
        baseY = seg.y + localRow * cellH;
        matched = true;
        break;
      }
      acc += seg.rows;
    }
    if (!matched) {
      cellH = def.h / total;
      baseY = def.y + rowFromTop * cellH;
    }
  } else {
    const gapRatio = Math.max(0, Math.min(0.8, def.splitGapRatio ?? 0));
    const splitIndex = def.splitIndex ?? Math.floor(total / 2);
    const hasGap = gapRatio > 0 && splitIndex > 0 && splitIndex < total;
    const gapH = hasGap ? def.h * gapRatio : 0;
    cellH = (def.h - gapH) / total;
    baseY = def.y + rowFromTop * cellH + (hasGap && rowFromTop >= splitIndex ? gapH : 0);
  }

  let y = baseY;
  let h = cellH;
  if (spaceSide === 'a' || spaceSide === 'b') {
    h = cellH / 2;
    if (def.reverseOrder) {
      y = spaceSide === 'a' ? baseY + h : baseY;
    } else {
      y = spaceSide === 'a' ? baseY : baseY + h;
    }
  }

  return {
    x: def.x,
    y,
    w: def.w,
    h,
    cx: def.x + def.w / 2,
    cy: y + h / 2,
    mapAssetId: def.mapAssetId,
  };
}

/**
 * 正引き: ホール・ブロック・スペース番号・a/b から正規化席矩形を算出する
 * preferredMapAssetId が指定されている場合はそのマップを最優先し、他ホールのサークルでも公式マップ定義があれば正確に返す
 */
export function locateSeat(
  blockDefs: BlockDefinition[],
  hall: string,
  block: string,
  spaceNo: number,
  spaceSide: SpaceSide = 'ab',
  preferredMapAssetId?: string
): SeatRect | null {
  const normHall = normalizeHall(hall);
  const normBlock = normalizeBlock(block);
  if (!normBlock || Number.isNaN(spaceNo)) return null;

  const candidates = blockDefs.filter(
    (d) =>
      normalizeBlock(d.block) === normBlock &&
      spaceNo >= d.startNo &&
      spaceNo <= d.endNo
  );
  if (candidates.length === 0) return null;

  // preferredMapAssetId があり、かつホール系統も矛盾しない場合はそのマップ上の定義を最優先
  const preferredPool = preferredMapAssetId
    ? candidates.filter(
        (d) =>
          d.mapAssetId === preferredMapAssetId &&
          areHallsCompatible(d.hall, normHall)
      )
    : [];

  // サンプルマップより実マップ（map_c109_*）やユーザー追加マップを優先
  const nonSamplePool = candidates.filter((d) => d.mapAssetId !== 'map_sample_e123');
  const searchPool =
    preferredPool.length > 0
      ? preferredPool
      : nonSamplePool.length > 0
        ? nonSamplePool
        : candidates;

  const target =
    searchPool.find((d) => normalizeHall(d.hall) === normHall) ??
    searchPool.find((d) => areHallsCompatible(d.hall, normHall)) ??
    searchPool[0];

  return computeSeatRectInBlock(target, spaceNo, spaceSide);
}

/**
 * 逆引き: マップ上のタップ位置 (normX, normY) から該当スペースと a/b を特定する
 */
export function hitTestSeat(
  blockDefs: BlockDefinition[],
  mapAssetId: string,
  normX: number,
  normY: number
): SeatHitResult | null {
  for (let i = blockDefs.length - 1; i >= 0; i--) {
    const def = blockDefs[i];
    if (def.mapAssetId !== mapAssetId) continue;
    if (def.w <= 0 || def.h <= 0) continue;
    if (
      normX < def.x ||
      normX > def.x + def.w ||
      normY < def.y ||
      normY > def.y + def.h
    ) {
      continue;
    }

    const total = def.endNo - def.startNo + 1;
    if (total <= 0) continue;

    if (def.pattern === 'island_u_turn') {
      const half = Math.ceil(total / 2);
      const isRightCol = normX >= def.x + def.w / 2;
      const isFirstHalf = def.reverseOrder ? !isRightCol : isRightCol;

      let rowFromTop = -1;
      let inCellY = 0;
      let cellH = 0;

      if (def.rowSegments && def.rowSegments.length > 0) {
        let acc = 0;
        for (const seg of def.rowSegments) {
          if (normY >= seg.y && normY <= seg.y + seg.h) {
            cellH = seg.h / seg.rows;
            const localRow = Math.min(
              seg.rows - 1,
              Math.max(0, Math.floor((normY - seg.y) / cellH))
            );
            rowFromTop = acc + localRow;
            inCellY = normY - seg.y - localRow * cellH;
            break;
          }
          acc += seg.rows;
        }
        if (rowFromTop < 0) continue; // 通路ギャップ内
      } else {
        const gapRatio = Math.max(0, Math.min(0.8, def.splitGapRatio ?? 0));
        const splitIndex = def.splitIndex ?? Math.floor(half / 2);
        const hasGap = gapRatio > 0 && splitIndex > 0 && splitIndex < half;
        const gapH = hasGap ? def.h * gapRatio : 0;
        cellH = (def.h - gapH) / half;
        if (cellH <= 0) continue;

        const localY = normY - def.y;
        if (hasGap) {
          const topSectionH = splitIndex * cellH;
          if (localY >= topSectionH && localY < topSectionH + gapH) {
            continue;
          }
          const adjustedY = localY >= topSectionH + gapH ? localY - gapH : localY;
          rowFromTop = Math.min(half - 1, Math.max(0, Math.floor(adjustedY / cellH)));
          inCellY = adjustedY - rowFromTop * cellH;
        } else {
          rowFromTop = Math.min(half - 1, Math.max(0, Math.floor(localY / cellH)));
          inCellY = localY - rowFromTop * cellH;
        }
      }

      const offset = isFirstHalf ? half - 1 - rowFromTop : half + rowFromTop;
      if (offset < 0 || offset >= total) continue;

      const spaceNo = def.startNo + offset;
      const isLowerHalf = inCellY >= cellH / 2;
      const spaceSide: 'a' | 'b' = isFirstHalf
        ? isLowerHalf
          ? 'a'
          : 'b'
        : isLowerHalf
          ? 'b'
          : 'a';

      const rect = computeSeatRectInBlock(def, spaceNo, spaceSide);
      if (!rect) continue;

      return {
        hall: def.hall,
        block: def.block,
        spaceNo,
        spaceSide,
        rect,
        blockId: def.id,
      };
    }

    if (def.pattern === 'wall_horizontal') {
      const gapRatio = Math.max(0, Math.min(0.8, def.splitGapRatio ?? 0));
      const splitIndex = def.splitIndex ?? Math.floor(total / 2);
      const hasGap = gapRatio > 0 && splitIndex > 0 && splitIndex < total;
      const gapW = hasGap ? def.w * gapRatio : 0;
      const cellW = (def.w - gapW) / total;
      if (cellW <= 0) continue;

      const localX = normX - def.x;
      let colFromLeft: number;
      let inCellX: number;

      if (hasGap) {
        const leftSectionW = splitIndex * cellW;
        if (localX >= leftSectionW && localX < leftSectionW + gapW) {
          continue;
        }
        const adjustedX = localX >= leftSectionW + gapW ? localX - gapW : localX;
        colFromLeft = Math.min(total - 1, Math.max(0, Math.floor(adjustedX / cellW)));
        inCellX = adjustedX - colFromLeft * cellW;
      } else {
        colFromLeft = Math.min(total - 1, Math.max(0, Math.floor(localX / cellW)));
        inCellX = localX - colFromLeft * cellW;
      }

      const offset = def.reverseOrder ? total - 1 - colFromLeft : colFromLeft;
      const spaceNo = def.startNo + offset;
      const isRightHalf = inCellX >= cellW / 2;
      const spaceSide: 'a' | 'b' = def.reverseOrder
        ? isRightHalf
          ? 'a'
          : 'b'
        : isRightHalf
          ? 'b'
          : 'a';

      const rect = computeSeatRectInBlock(def, spaceNo, spaceSide);
      if (!rect) continue;

      return {
        hall: def.hall,
        block: def.block,
        spaceNo,
        spaceSide,
        rect,
        blockId: def.id,
      };
    }

    // wall_vertical
    let rowFromTop = -1;
    let inCellY = 0;
    let cellH = 0;

    if (def.rowSegments && def.rowSegments.length > 0) {
      let acc = 0;
      for (const seg of def.rowSegments) {
        if (normY >= seg.y && normY <= seg.y + seg.h) {
          cellH = seg.h / seg.rows;
          const localRow = Math.min(
            seg.rows - 1,
            Math.max(0, Math.floor((normY - seg.y) / cellH))
          );
          rowFromTop = acc + localRow;
          inCellY = normY - seg.y - localRow * cellH;
          break;
        }
        acc += seg.rows;
      }
      if (rowFromTop < 0) continue;
    } else {
      const gapRatio = Math.max(0, Math.min(0.8, def.splitGapRatio ?? 0));
      const splitIndex = def.splitIndex ?? Math.floor(total / 2);
      const hasGap = gapRatio > 0 && splitIndex > 0 && splitIndex < total;
      const gapH = hasGap ? def.h * gapRatio : 0;
      cellH = (def.h - gapH) / total;
      if (cellH <= 0) continue;

      const localY = normY - def.y;
      if (hasGap) {
        const topSectionH = splitIndex * cellH;
        if (localY >= topSectionH && localY < topSectionH + gapH) {
          continue;
        }
        const adjustedY = localY >= topSectionH + gapH ? localY - gapH : localY;
        rowFromTop = Math.min(total - 1, Math.max(0, Math.floor(adjustedY / cellH)));
        inCellY = adjustedY - rowFromTop * cellH;
      } else {
        rowFromTop = Math.min(total - 1, Math.max(0, Math.floor(localY / cellH)));
        inCellY = localY - rowFromTop * cellH;
      }
    }

    const offset = def.reverseOrder ? total - 1 - rowFromTop : rowFromTop;
    const spaceNo = def.startNo + offset;
    const isLowerHalf = inCellY >= cellH / 2;
    const spaceSide: 'a' | 'b' = def.reverseOrder
      ? isLowerHalf
        ? 'a'
        : 'b'
      : isLowerHalf
        ? 'b'
        : 'a';

    const rect = computeSeatRectInBlock(def, spaceNo, spaceSide);
    if (!rect) continue;

    return {
      hall: def.hall,
      block: def.block,
      spaceNo,
      spaceSide,
      rect,
      blockId: def.id,
    };
  }

  return null;
}
