import { BlockDefinition, BlockRowSegment } from '../types';

export const C109_MAP_IDS = {
  e123: 'map_c109_e123_p1',
  e7: 'map_c109_e7_p1',
  w12: 'map_c109_w12_p1',
  s12: 'map_c109_s12_p1',
} as const;

function makeIsland(
  id: string,
  mapAssetId: string,
  hall: string,
  block: string,
  x: number,
  w: number,
  endNo: number,
  rowSegments: BlockRowSegment[]
): BlockDefinition {
  const topY = rowSegments[0].y;
  const last = rowSegments[rowSegments.length - 1];
  const totalH = Number((last.y + last.h - topY).toFixed(4));
  return {
    id,
    mapAssetId,
    hall,
    block,
    pattern: 'island_u_turn',
    x,
    y: topY,
    w,
    h: totalH,
    startNo: 1,
    endNo,
    rowSegments,
  };
}

/**
 * C109 公式B4配置図PDF 全4枚（東1-3 / 東7 / 西1-2 / 南1-2）のベクター座標から実測抽出した
 * 全109島＋全外周・内周壁の完全版 BlockDefinition セットを返す
 */
export function createC109OfficialBlockDefinitions(): BlockDefinition[] {
  const defs: BlockDefinition[] = [];

  // =========================================================================
  // 1. 東1・2・3ホール (C109Map_e123_B4.pdf -> map_c109_e123_p1)
  // =========================================================================
  const e123Seg60: BlockRowSegment[] = [
    { rows: 7, y: 0.2649, h: 0.0754 },
    { rows: 8, y: 0.3523, h: 0.0851 },
    { rows: 8, y: 0.4726, h: 0.0851 },
    { rows: 7, y: 0.5694, h: 0.0742 },
  ];
  const e123Seg52: BlockRowSegment[] = [
    { rows: 7, y: 0.2649, h: 0.0754 },
    { rows: 6, y: 0.3523, h: 0.0641 },
    { rows: 6, y: 0.4940, h: 0.0638 },
    { rows: 7, y: 0.5694, h: 0.0742 },
  ];
  const e123Seg48: BlockRowSegment[] = [
    { rows: 5, y: 0.2872, h: 0.0531 },
    { rows: 7, y: 0.3523, h: 0.0746 },
    { rows: 7, y: 0.4822, h: 0.0754 },
    { rows: 5, y: 0.5694, h: 0.0528 },
  ];

  const e123Cols: Array<{ block: string; hall: string; x: number; seats: 60 | 52 | 48 }> = [
    { block: 'イ', hall: '東1', x: 0.9199, seats: 52 },
    { block: 'ウ', hall: '東1', x: 0.8980, seats: 60 },
    { block: 'エ', hall: '東1', x: 0.8763, seats: 60 },
    { block: 'オ', hall: '東1', x: 0.8532, seats: 60 },
    { block: 'カ', hall: '東1', x: 0.8317, seats: 60 },
    { block: 'キ', hall: '東1', x: 0.8099, seats: 60 },
    { block: 'ク', hall: '東1', x: 0.7878, seats: 60 },
    { block: 'ケ', hall: '東1', x: 0.7547, seats: 60 },
    { block: 'コ', hall: '東1', x: 0.7339, seats: 60 },
    { block: 'サ', hall: '東1', x: 0.7122, seats: 60 },
    { block: 'シ', hall: '東1', x: 0.6908, seats: 60 },
    { block: 'ス', hall: '東2', x: 0.6614, seats: 48 },
    { block: 'セ', hall: '東2', x: 0.6301, seats: 60 },
    { block: 'ソ', hall: '東2', x: 0.6081, seats: 60 },
    { block: 'タ', hall: '東2', x: 0.5864, seats: 60 },
    { block: 'チ', hall: '東2', x: 0.5648, seats: 60 },
    { block: 'ツ', hall: '東2', x: 0.5430, seats: 60 },
    { block: 'テ', hall: '東2', x: 0.5212, seats: 60 },
    { block: 'ト', hall: '東2', x: 0.4997, seats: 60 },
    { block: 'ナ', hall: '東2', x: 0.4650, seats: 60 },
    { block: 'ニ', hall: '東2', x: 0.4432, seats: 60 },
    { block: 'ヌ', hall: '東2', x: 0.4214, seats: 60 },
    { block: 'ネ', hall: '東2', x: 0.3989, seats: 60 },
    { block: 'ノ', hall: '東2', x: 0.3757, seats: 60 },
    { block: 'ハ', hall: '東3', x: 0.3451, seats: 48 },
    { block: 'ヒ', hall: '東3', x: 0.3118, seats: 60 },
    { block: 'フ', hall: '東3', x: 0.2907, seats: 60 },
    { block: 'ヘ', hall: '東3', x: 0.2696, seats: 60 },
    { block: 'ホ', hall: '東3', x: 0.2486, seats: 60 },
    { block: 'マ', hall: '東3', x: 0.2278, seats: 60 },
    { block: 'ミ', hall: '東3', x: 0.2067, seats: 60 },
    { block: 'ム', hall: '東3', x: 0.1850, seats: 60 },
    { block: 'メ', hall: '東3', x: 0.1427, seats: 60 },
    { block: 'モ', hall: '東3', x: 0.1209, seats: 60 },
    { block: 'ヤ', hall: '東3', x: 0.0984, seats: 60 },
    { block: 'ユ', hall: '東3', x: 0.0756, seats: 52 },
  ];

  for (const col of e123Cols) {
    const segs =
      col.seats === 60 ? e123Seg60 : col.seats === 52 ? e123Seg52 : e123Seg48;
    defs.push(
      makeIsland(
        `c109_e123_${col.block}`,
        C109_MAP_IDS.e123,
        col.hall,
        col.block,
        col.x,
        0.0182,
        col.seats,
        segs
      )
    );
  }

  // 東1-3 壁「ア」(1..22: 東1右壁 下→上, 23..39: 東1上壁 右→左, 40..56: 東2上壁 右→左, 57..73: 東3上壁 右→左, 74..95: 東3左壁 上→下)
  defs.push(
    {
      id: 'c109_e123_a_1_22',
      mapAssetId: C109_MAP_IDS.e123,
      hall: '東1',
      block: 'ア',
      pattern: 'wall_vertical',
      x: 0.953,
      y: 0.258,
      w: 0.009,
      h: 0.402,
      startNo: 1,
      endNo: 22,
      reverseOrder: true,
    },
    {
      id: 'c109_e123_a_23_39',
      mapAssetId: C109_MAP_IDS.e123,
      hall: '東1',
      block: 'ア',
      pattern: 'wall_horizontal',
      x: 0.686,
      y: 0.218,
      w: 0.248,
      h: 0.014,
      startNo: 23,
      endNo: 39,
      reverseOrder: true,
    },
    {
      id: 'c109_e123_a_40_56',
      mapAssetId: C109_MAP_IDS.e123,
      hall: '東2',
      block: 'ア',
      pattern: 'wall_horizontal',
      x: 0.380,
      y: 0.218,
      w: 0.252,
      h: 0.014,
      startNo: 40,
      endNo: 56,
      reverseOrder: true,
    },
    {
      id: 'c109_e123_a_57_73',
      mapAssetId: C109_MAP_IDS.e123,
      hall: '東3',
      block: 'ア',
      pattern: 'wall_horizontal',
      x: 0.076,
      y: 0.218,
      w: 0.258,
      h: 0.014,
      startNo: 57,
      endNo: 73,
      reverseOrder: true,
    },
    {
      id: 'c109_e123_a_74_95',
      mapAssetId: C109_MAP_IDS.e123,
      hall: '東3',
      block: 'ア',
      pattern: 'wall_vertical',
      x: 0.044,
      y: 0.265,
      w: 0.009,
      h: 0.395,
      startNo: 74,
      endNo: 95,
      reverseOrder: false,
    }
  );

  // =========================================================================
  // 2. 東7ホール (C109Map_e7_B4.pdf -> map_c109_e7_p1)
  // =========================================================================
  const e7TopSeg48: BlockRowSegment[] = [
    { rows: 12, y: 0.1775, h: 0.1428 },
    { rows: 12, y: 0.3540, h: 0.1428 },
  ];
  const e7TopCols: Array<{ block: string; x: number }> = [
    { block: 'B', x: 0.4738 },
    { block: 'C', x: 0.4453 },
    { block: 'D', x: 0.4173 },
    { block: 'E', x: 0.3879 },
    { block: 'F', x: 0.3588 },
    { block: 'G', x: 0.3174 },
    { block: 'H', x: 0.2884 },
    { block: 'I', x: 0.2580 },
    { block: 'J', x: 0.2180 },
    { block: 'K', x: 0.1880 },
    { block: 'L', x: 0.1576 },
    { block: 'M', x: 0.1265 },
  ];
  for (const col of e7TopCols) {
    defs.push(
      makeIsland(
        `c109_e7_${col.block}`,
        C109_MAP_IDS.e7,
        '東7',
        col.block,
        col.x,
        0.0200,
        48,
        e7TopSeg48
      )
    );
  }

  // 東7下段: N(12), O(24), P(24), Q..S(46), T..W(48)
  defs.push(
    makeIsland('c109_e7_N', C109_MAP_IDS.e7, '東7', 'N', 0.4172, 0.0200, 12, [
      { rows: 6, y: 0.5335, h: 0.0724 },
    ]),
    makeIsland('c109_e7_O', C109_MAP_IDS.e7, '東7', 'O', 0.3879, 0.0200, 24, [
      { rows: 12, y: 0.5335, h: 0.1428 },
    ]),
    makeIsland('c109_e7_P', C109_MAP_IDS.e7, '東7', 'P', 0.3582, 0.0200, 24, [
      { rows: 12, y: 0.5335, h: 0.1428 },
    ])
  );
  const e7BotSeg46: BlockRowSegment[] = [
    { rows: 12, y: 0.5334, h: 0.1428 },
    { rows: 11, y: 0.7040, h: 0.1306 },
  ];
  for (const col of [
    { block: 'Q', x: 0.3191 },
    { block: 'R', x: 0.2892 },
    { block: 'S', x: 0.2580 },
  ]) {
    defs.push(
      makeIsland(
        `c109_e7_${col.block}`,
        C109_MAP_IDS.e7,
        '東7',
        col.block,
        col.x,
        0.0200,
        46,
        e7BotSeg46
      )
    );
  }
  const e7BotSeg48: BlockRowSegment[] = [
    { rows: 12, y: 0.5335, h: 0.1428 },
    { rows: 12, y: 0.7041, h: 0.1428 },
  ];
  for (const col of [
    { block: 'T', x: 0.2180 },
    { block: 'U', x: 0.1880 },
    { block: 'V', x: 0.1576 },
    { block: 'W', x: 0.1265 },
  ]) {
    defs.push(
      makeIsland(
        `c109_e7_${col.block}`,
        C109_MAP_IDS.e7,
        '東7',
        col.block,
        col.x,
        0.0200,
        48,
        e7BotSeg48
      )
    );
  }

  // 東7 壁「A」(1..18 右下斜め壁, 19..34 上壁, 35..48 左壁)
  defs.push(
    {
      id: 'c109_e7_A_1_9',
      mapAssetId: C109_MAP_IDS.e7,
      hall: '東7',
      block: 'A',
      pattern: 'wall_vertical',
      x: 0.376,
      y: 0.735,
      w: 0.014,
      h: 0.125,
      startNo: 1,
      endNo: 9,
      reverseOrder: true,
    },
    {
      id: 'c109_e7_A_10_18',
      mapAssetId: C109_MAP_IDS.e7,
      hall: '東7',
      block: 'A',
      pattern: 'wall_vertical',
      x: 0.465,
      y: 0.535,
      w: 0.014,
      h: 0.165,
      startNo: 10,
      endNo: 18,
      reverseOrder: true,
    },
    {
      id: 'c109_e7_A_19_34',
      mapAssetId: C109_MAP_IDS.e7,
      hall: '東7',
      block: 'A',
      pattern: 'wall_horizontal',
      x: 0.092,
      y: 0.131,
      w: 0.298,
      h: 0.012,
      startNo: 19,
      endNo: 34,
      reverseOrder: true,
    },
    {
      id: 'c109_e7_A_35_48',
      mapAssetId: C109_MAP_IDS.e7,
      hall: '東7',
      block: 'A',
      pattern: 'wall_vertical',
      x: 0.089,
      y: 0.586,
      w: 0.009,
      h: 0.270,
      startNo: 35,
      endNo: 48,
      reverseOrder: false,
    }
  );

  // =========================================================================
  // 3. 西1・2ホール (C109Map_w12_B4.pdf -> map_c109_w12_p1)
  // =========================================================================
  const w12TopSeg52: BlockRowSegment[] = [
    { rows: 8, y: 0.1514, h: 0.0974 },
    { rows: 7, y: 0.2728, h: 0.0850 },
    { rows: 11, y: 0.3703, h: 0.1315 },
  ];
  const w12TopSeg26: BlockRowSegment[] = [
    { rows: 8, y: 0.1514, h: 0.0974 },
    { rows: 5, y: 0.2728, h: 0.0615 },
  ];
  const w12TopSeg28: BlockRowSegment[] = [
    { rows: 8, y: 0.1514, h: 0.0974 },
    { rows: 6, y: 0.2728, h: 0.0737 },
  ];
  const w12BotSeg52: BlockRowSegment[] = [
    { rows: 7, y: 0.5276, h: 0.0849 },
    { rows: 6, y: 0.6275, h: 0.0733 },
    { rows: 7, y: 0.7136, h: 0.0849 },
    { rows: 6, y: 0.8200, h: 0.0733 },
  ];

  // 西2・西1 下段10島
  for (const col of [
    { block: 'い', hall: '西2', x: 0.8792 },
    { block: 'う', hall: '西2', x: 0.8463 },
    { block: 'え', hall: '西2', x: 0.8143 },
    { block: 'お', hall: '西2', x: 0.7830 },
    { block: 'か', hall: '西2', x: 0.7515 },
    { block: 'へ', hall: '西1', x: 0.2347 },
    { block: 'ほ', hall: '西1', x: 0.2017 },
    { block: 'ま', hall: '西1', x: 0.1707 },
    { block: 'み', hall: '西1', x: 0.1385 },
    { block: 'む', hall: '西1', x: 0.1070 },
  ]) {
    defs.push(
      makeIsland(
        `c109_w12_${col.block}`,
        C109_MAP_IDS.w12,
        col.hall,
        col.block,
        col.x,
        0.0239,
        52,
        w12BotSeg52
      )
    );
  }

  // 西2・西1 上段22島
  const w12TopCols: Array<{
    block: string;
    hall: '西1' | '西2';
    x: number;
    seats: 52 | 26 | 28;
  }> = [
    { block: 'き', hall: '西2', x: 0.8792, seats: 52 },
    { block: 'く', hall: '西2', x: 0.8465, seats: 52 },
    { block: 'け', hall: '西2', x: 0.8143, seats: 52 },
    { block: 'こ', hall: '西2', x: 0.7829, seats: 52 },
    { block: 'さ', hall: '西2', x: 0.7514, seats: 52 },
    { block: 'し', hall: '西2', x: 0.7201, seats: 26 },
    { block: 'す', hall: '西2', x: 0.6896, seats: 26 },
    { block: 'せ', hall: '西2', x: 0.6583, seats: 28 },
    { block: 'そ', hall: '西2', x: 0.6272, seats: 28 },
    { block: 'た', hall: '西2', x: 0.5837, seats: 28 },
    { block: 'ち', hall: '西2', x: 0.5514, seats: 28 },
    { block: 'つ', hall: '西1', x: 0.4320, seats: 28 },
    { block: 'て', hall: '西1', x: 0.3998, seats: 28 },
    { block: 'と', hall: '西1', x: 0.3589, seats: 28 },
    { block: 'な', hall: '西1', x: 0.3278, seats: 28 },
    { block: 'に', hall: '西1', x: 0.2959, seats: 26 },
    { block: 'ぬ', hall: '西1', x: 0.2654, seats: 26 },
    { block: 'ね', hall: '西1', x: 0.2347, seats: 52 },
    { block: 'の', hall: '西1', x: 0.2020, seats: 52 },
    { block: 'は', hall: '西1', x: 0.1708, seats: 52 },
    { block: 'ひ', hall: '西1', x: 0.1384, seats: 52 },
    { block: 'ふ', hall: '西1', x: 0.1069, seats: 52 },
  ];

  for (const col of w12TopCols) {
    const segs =
      col.seats === 52
        ? w12TopSeg52
        : col.seats === 26
          ? w12TopSeg26
          : w12TopSeg28;
    defs.push(
      makeIsland(
        `c109_w12_${col.block}`,
        C109_MAP_IDS.w12,
        col.hall,
        col.block,
        col.x,
        0.0239,
        col.seats,
        segs
      )
    );
  }

  // 西2 壁「あ」 & 西1 壁「め」
  defs.push(
    {
      id: 'c109_w12_a_1_15',
      mapAssetId: C109_MAP_IDS.w12,
      hall: '西2',
      block: 'あ',
      pattern: 'wall_horizontal',
      x: 0.743,
      y: 0.919,
      w: 0.168,
      h: 0.012,
      startNo: 1,
      endNo: 15,
      reverseOrder: false,
    },
    {
      id: 'c109_w12_a_16_39',
      mapAssetId: C109_MAP_IDS.w12,
      hall: '西2',
      block: 'あ',
      pattern: 'wall_vertical',
      x: 0.926,
      y: 0.145,
      w: 0.009,
      h: 0.740,
      startNo: 16,
      endNo: 39,
      reverseOrder: true,
    },
    {
      id: 'c109_w12_a_40_57',
      mapAssetId: C109_MAP_IDS.w12,
      hall: '西2',
      block: 'あ',
      pattern: 'wall_horizontal',
      x: 0.542,
      y: 0.107,
      w: 0.355,
      h: 0.012,
      startNo: 40,
      endNo: 57,
      reverseOrder: true,
    },
    {
      id: 'c109_w12_a_58_61',
      mapAssetId: C109_MAP_IDS.w12,
      hall: '西2',
      block: 'あ',
      pattern: 'wall_horizontal',
      x: 0.645,
      y: 0.379,
      w: 0.046,
      h: 0.012,
      startNo: 58,
      endNo: 61,
      reverseOrder: false,
    },
    {
      id: 'c109_w12_a_62_73',
      mapAssetId: C109_MAP_IDS.w12,
      hall: '西2',
      block: 'あ',
      pattern: 'wall_vertical',
      x: 0.713,
      y: 0.684,
      w: 0.009,
      h: 0.205,
      startNo: 62,
      endNo: 73,
      reverseOrder: false,
    },
    {
      id: 'c109_w12_me_1_15',
      mapAssetId: C109_MAP_IDS.w12,
      hall: '西1',
      block: 'め',
      pattern: 'wall_horizontal',
      x: 0.096,
      y: 0.919,
      w: 0.170,
      h: 0.012,
      startNo: 1,
      endNo: 15,
      reverseOrder: true,
    },
    {
      id: 'c109_w12_me_16_39',
      mapAssetId: C109_MAP_IDS.w12,
      hall: '西1',
      block: 'め',
      pattern: 'wall_vertical',
      x: 0.072,
      y: 0.145,
      w: 0.009,
      h: 0.740,
      startNo: 16,
      endNo: 39,
      reverseOrder: true,
    },
    {
      id: 'c109_w12_me_40_57',
      mapAssetId: C109_MAP_IDS.w12,
      hall: '西1',
      block: 'め',
      pattern: 'wall_horizontal',
      x: 0.109,
      y: 0.107,
      w: 0.355,
      h: 0.012,
      startNo: 40,
      endNo: 57,
      reverseOrder: false,
    },
    {
      id: 'c109_w12_me_58_61',
      mapAssetId: C109_MAP_IDS.w12,
      hall: '西1',
      block: 'め',
      pattern: 'wall_horizontal',
      x: 0.318,
      y: 0.379,
      w: 0.046,
      h: 0.012,
      startNo: 58,
      endNo: 61,
      reverseOrder: true,
    },
    {
      id: 'c109_w12_me_62_73',
      mapAssetId: C109_MAP_IDS.w12,
      hall: '西1',
      block: 'め',
      pattern: 'wall_vertical',
      x: 0.285,
      y: 0.684,
      w: 0.009,
      h: 0.205,
      startNo: 62,
      endNo: 73,
      reverseOrder: false,
    }
  );

  // =========================================================================
  // 4. 南1・2ホール (C109Map_s12_B4.pdf -> map_c109_s12_p1)
  // =========================================================================
  const s12Seg46: BlockRowSegment[] = [
    { rows: 7, y: 0.1968, h: 0.1176 },
    { rows: 7, y: 0.3448, h: 0.1176 },
    { rows: 9, y: 0.5031, h: 0.1504 },
  ];
  const s12Seg42: BlockRowSegment[] = [
    { rows: 5, y: 0.2299, h: 0.0843 },
    { rows: 7, y: 0.3448, h: 0.1176 },
    { rows: 9, y: 0.5030, h: 0.1504 },
  ];
  const s12Seg44: BlockRowSegment[] = [
    { rows: 6, y: 0.2145, h: 0.1001 },
    { rows: 7, y: 0.3452, h: 0.1176 },
    { rows: 9, y: 0.5034, h: 0.1504 },
  ];

  const s12Cols: Array<{
    block: string;
    hall: '南1' | '南2';
    x: number;
    seats: 46 | 44 | 42;
  }> = [
    { block: 'b', hall: '南2', x: 0.8777, seats: 46 },
    { block: 'c', hall: '南2', x: 0.8405, seats: 46 },
    { block: 'd', hall: '南2', x: 0.7975, seats: 46 },
    { block: 'e', hall: '南2', x: 0.7564, seats: 42 },
    { block: 'f', hall: '南2', x: 0.7135, seats: 42 },
    { block: 'g', hall: '南2', x: 0.6714, seats: 42 },
    { block: 'h', hall: '南2', x: 0.6115, seats: 44 },
    { block: 'i', hall: '南2', x: 0.5705, seats: 44 },
    { block: 'j', hall: '南2', x: 0.5307, seats: 46 },
    { block: 'k', hall: '南1', x: 0.4696, seats: 46 },
    { block: 'l', hall: '南1', x: 0.4324, seats: 46 },
    { block: 'm', hall: '南1', x: 0.3953, seats: 46 },
    { block: 'n', hall: '南1', x: 0.3587, seats: 46 },
    { block: 'o', hall: '南1', x: 0.3089, seats: 44 },
    { block: 'p', hall: '南1', x: 0.2714, seats: 44 },
    { block: 'q', hall: '南1', x: 0.2345, seats: 44 },
    { block: 'r', hall: '南1', x: 0.1790, seats: 44 },
    { block: 's', hall: '南1', x: 0.1419, seats: 44 },
    { block: 't', hall: '南1', x: 0.1051, seats: 44 },
  ];

  for (const col of s12Cols) {
    const segs =
      col.seats === 46 ? s12Seg46 : col.seats === 44 ? s12Seg44 : s12Seg42;
    defs.push(
      makeIsland(
        `c109_s12_${col.block}`,
        C109_MAP_IDS.s12,
        col.hall,
        col.block,
        col.x,
        0.0254,
        col.seats,
        segs
      )
    );
  }

  // 南1-2 壁「a」(1..4 右下, 5..20 右壁, 21..44 上壁, 45..50 左壁, 51..54 中央下)
  defs.push(
    {
      id: 'c109_s12_a_1_4',
      mapAssetId: C109_MAP_IDS.s12,
      hall: '南2',
      block: 'a',
      pattern: 'wall_horizontal',
      x: 0.865,
      y: 0.703,
      w: 0.056,
      h: 0.015,
      startNo: 1,
      endNo: 4,
      reverseOrder: false,
    },
    {
      id: 'c109_s12_a_5_20',
      mapAssetId: C109_MAP_IDS.s12,
      hall: '南2',
      block: 'a',
      pattern: 'wall_vertical',
      x: 0.933,
      y: 0.196,
      w: 0.011,
      h: 0.435,
      startNo: 5,
      endNo: 20,
      reverseOrder: true,
    },
    {
      id: 'c109_s12_a_21_44',
      mapAssetId: C109_MAP_IDS.s12,
      hall: '南1',
      block: 'a',
      pattern: 'wall_horizontal',
      x: 0.080,
      y: 0.144,
      w: 0.812,
      h: 0.022,
      startNo: 21,
      endNo: 44,
      reverseOrder: true,
    },
    {
      id: 'c109_s12_a_45_50',
      mapAssetId: C109_MAP_IDS.s12,
      hall: '南1',
      block: 'a',
      pattern: 'wall_vertical',
      x: 0.056,
      y: 0.558,
      w: 0.011,
      h: 0.140,
      startNo: 45,
      endNo: 50,
      reverseOrder: false,
    },
    {
      id: 'c109_s12_a_51_54',
      mapAssetId: C109_MAP_IDS.s12,
      hall: '南1',
      block: 'a',
      pattern: 'wall_horizontal',
      x: 0.408,
      y: 0.689,
      w: 0.050,
      h: 0.015,
      startNo: 51,
      endNo: 54,
      reverseOrder: false,
    }
  );

  return defs;
}
