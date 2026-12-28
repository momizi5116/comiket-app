import {
  AppSettings,
  BlockDefinition,
  Circle,
  MapAsset,
  RoutePlan,
} from '../types';
import { buildSpaceKey, computeSeatRectInBlock } from '../core/seatLocator';
import { DEFAULT_WAIT_MINUTES } from '../core/routeOptimizer';

export const SAMPLE_MAP_ID = 'map_sample_e123';

export function createSampleBlockDefinitions(mapAssetId = SAMPLE_MAP_ID): BlockDefinition[] {
  const blocks: BlockDefinition[] = [
    {
      id: 'blk_sample_a',
      mapAssetId,
      hall: '東1',
      block: 'ア',
      pattern: 'wall_horizontal',
      x: 0.08,
      y: 0.09,
      w: 0.84,
      h: 0.036,
      startNo: 1,
      endNo: 35,
      reverseOrder: true, // 東1(右)=1 〜 東3(左)=35
    },
  ];

  // 左(東3)から右(東1)へ並ぶ7島: シ, サ, コ, ケ, ク, キ, カ
  const islands: Array<{ block: string; hall: string }> = [
    { block: 'シ', hall: '東3' },
    { block: 'サ', hall: '東3' },
    { block: 'コ', hall: '東2' },
    { block: 'ケ', hall: '東2' },
    { block: 'ク', hall: '東3' },
    { block: 'キ', hall: '東1' },
    { block: 'カ', hall: '東1' },
  ];

  islands.forEach((item, idx) => {
    blocks.push({
      id: `blk_sample_${idx}_${item.block}`,
      mapAssetId,
      hall: item.hall,
      block: item.block,
      pattern: 'island_u_turn',
      x: Number((0.108 + idx * 0.118).toFixed(4)),
      y: 0.18,
      w: 0.075,
      h: 0.72,
      startNo: 1,
      endNo: 60,
      splitGapRatio: 0.08,
      splitIndex: 15,
    });
  });

  return blocks;
}

/**
 * BlockDefinition と 1ピクセルの狂いもなく完全一致する高精細サンプル東1-3配置図SVGを生成する
 */
export function generateSampleMapSvgDataUrl(blocks: BlockDefinition[]): {
  dataUrl: string;
  width: number;
  height: number;
} {
  const W = 1600;
  const H = 1000;
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`,
    `<rect width="${W}" height="${H}" fill="#f8fafc"/>`,
    // ホール外枠
    `<rect x="44" y="42" width="${W - 88}" height="${H - 84}" rx="12" fill="#ffffff" stroke="#334155" stroke-width="4"/>`,
    // ホール境界破線 (東3 / 東2 / 東1)
    `<line x1="560" y1="50" x2="560" y2="950" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="10 8"/>`,
    `<line x1="1040" y1="50" x2="1040" y2="950" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="10 8"/>`,
    // ホール見出し
    `<text x="280" y="74" font-family="sans-serif" font-size="26" font-weight="800" fill="#1e293b" text-anchor="middle">東3ホール (C109 サンプル配置図)</text>`,
    `<text x="800" y="74" font-family="sans-serif" font-size="26" font-weight="800" fill="#1e293b" text-anchor="middle">東2ホール</text>`,
    `<text x="1310" y="74" font-family="sans-serif" font-size="26" font-weight="800" fill="#1e293b" text-anchor="middle">東1ホール</text>`,
    // シャッター・設備表記
    `<rect x="210" y="34" width="120" height="16" rx="3" fill="#ef4444"/><text x="270" y="46" font-family="sans-serif" font-size="11" font-weight="700" fill="#ffffff" text-anchor="middle">シャッター</text>`,
    `<rect x="740" y="34" width="120" height="16" rx="3" fill="#ef4444"/><text x="800" y="46" font-family="sans-serif" font-size="11" font-weight="700" fill="#ffffff" text-anchor="middle">シャッター</text>`,
    `<rect x="1250" y="34" width="120" height="16" rx="3" fill="#ef4444"/><text x="1310" y="46" font-family="sans-serif" font-size="11" font-weight="700" fill="#ffffff" text-anchor="middle">シャッター</text>`,
    // 下部通路・入口案内
    `<rect x="120" y="924" width="220" height="28" rx="6" fill="#e2e8f0" stroke="#64748b" stroke-width="1.5"/>`,
    `<text x="230" y="943" font-family="sans-serif" font-size="13" font-weight="700" fill="#334155" text-anchor="middle">東3 連絡通路・トイレ</text>`,
    `<rect x="690" y="924" width="220" height="28" rx="6" fill="#e2e8f0" stroke="#64748b" stroke-width="1.5"/>`,
    `<text x="800" y="943" font-family="sans-serif" font-size="13" font-weight="700" fill="#334155" text-anchor="middle">地区本部・インフォメーション</text>`,
    `<rect x="1240" y="924" width="220" height="28" rx="6" fill="#e2e8f0" stroke="#64748b" stroke-width="1.5"/>`,
    `<text x="1350" y="943" font-family="sans-serif" font-size="13" font-weight="700" fill="#334155" text-anchor="middle">東1 ガレリア側出入口・救護室</text>`
  );

  // 各ブロックの全席マスとスペース番号を描画
  for (const def of blocks) {
    // 壁ラベル
    if (def.pattern === 'wall_horizontal') {
      const lx = def.x * W - 26;
      const ly = (def.y + def.h / 2) * H + 7;
      parts.push(
        `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" font-family="sans-serif" font-size="22" font-weight="900" fill="#0f172a" text-anchor="middle">${def.block}</text>`,
        `<text x="${((def.x + def.w) * W + 26).toFixed(1)}" y="${ly.toFixed(1)}" font-family="sans-serif" font-size="22" font-weight="900" fill="#0f172a" text-anchor="middle">${def.block}</text>`
      );
    }

    // 島の中央通路ブロック文字ラベル
    if (def.pattern === 'island_u_turn') {
      const cx = (def.x + def.w / 2) * W;
      const cy = (def.y + def.h / 2) * H + 10;
      parts.push(
        `<text x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" font-family="sans-serif" font-size="28" font-weight="900" fill="#0f172a" text-anchor="middle">${def.block}</text>`
      );
    }

    for (let no = def.startNo; no <= def.endNo; no++) {
      const rect = computeSeatRectInBlock(def, no, 'ab');
      if (!rect) continue;
      const rx = rect.x * W;
      const ry = rect.y * H;
      const rw = rect.w * W;
      const rh = rect.h * H;

      parts.push(
        `<rect x="${rx.toFixed(2)}" y="${ry.toFixed(2)}" width="${rw.toFixed(2)}" height="${rh.toFixed(2)}" fill="#ffffff" stroke="#475569" stroke-width="1.2"/>`
      );
      // a/b 境界の薄い補助点線
      if (def.pattern === 'island_u_turn') {
        const midY = ry + rh / 2;
        parts.push(
          `<line x1="${rx.toFixed(1)}" y1="${midY.toFixed(1)}" x2="${(rx + rw).toFixed(1)}" y2="${midY.toFixed(1)}" stroke="#e2e8f0" stroke-width="0.8"/>`
        );
      } else if (def.pattern === 'wall_horizontal') {
        const midX = rx + rw / 2;
        parts.push(
          `<line x1="${midX.toFixed(1)}" y1="${ry.toFixed(1)}" x2="${midX.toFixed(1)}" y2="${(ry + rh).toFixed(1)}" stroke="#e2e8f0" stroke-width="0.8"/>`
        );
      }

      const tx = rx + rw / 2;
      const ty = ry + rh / 2 + 4.2;
      parts.push(
        `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" font-family="sans-serif" font-size="11.5" font-weight="700" fill="#1e293b" text-anchor="middle">${no}</text>`
      );
    }
  }

  parts.push(`</svg>`);
  const svgString = parts.join('');
  const encoded = encodeURIComponent(svgString);
  return {
    dataUrl: `data:image/svg+xml;charset=utf-8,${encoded}`,
    width: W,
    height: H,
  };
}

export function createSampleMapAsset(blocks: BlockDefinition[]): MapAsset {
  const { dataUrl, width, height } = generateSampleMapSvgDataUrl(blocks);
  return {
    id: SAMPLE_MAP_ID,
    name: '東1-3ホール（サンプル配置図・即体験可）',
    hallGroup: '東1-3',
    halls: ['東1', '東2', '東3'],
    imageDataUrl: dataUrl,
    width,
    height,
    sourceType: 'sample',
    order: 0,
    createdAt: Date.now(),
  };
}

export function createSampleCircles(): Circle[] {
  const now = Date.now();
  const list: Array<Omit<Circle, 'id' | 'spaceKey' | 'updatedAt'>> = [
    {
      dayIndex: 1,
      hall: '東1',
      block: 'ア',
      spaceNo: 5,
      spaceSide: 'ab',
      locationType: 'shutter',
      circleName: '蒼穹クロニクル',
      authorName: '蒼井ハルカ',
      priority: 'S',
      status: 'unvisited',
      xUrl: 'https://x.com/sokyu_chronicle',
      xHandle: '@sokyu_chronicle',
      pixivUrl: 'https://www.pixiv.net/users/10001',
      catalogUrl: null,
      menuUrls: [],
      memo: '開場直後に東1シャッター列へ直行。限定会場セットあり',
      manualRect: null,
      items: [
        {
          id: 'smp_item_1',
          title: 'C109総集編イラストブックセット',
          category: 'set',
          unitPrice: 2000,
          plannedQty: 1,
          purchasedQty: 0,
          requesterName: null,
        },
      ],
    },
    {
      dayIndex: 1,
      hall: '東3',
      block: 'ク',
      spaceNo: 12,
      spaceSide: 'a',
      locationType: 'island',
      circleName: '月光アトリエ',
      authorName: '月見里ソラ',
      priority: 'S',
      status: 'unvisited',
      xUrl: 'https://x.com/moonlight_atelier',
      xHandle: '@moonlight_atelier',
      pixivUrl: null,
      catalogUrl: null,
      menuUrls: ['https://x.com/moonlight_atelier/status/187000000001'],
      memo: '新刊セット＋友人Aからのアクスタおつかい分',
      manualRect: null,
      items: [
        {
          id: 'smp_item_2',
          title: '新刊フルカラーセット',
          category: 'set',
          unitPrice: 1500,
          plannedQty: 1,
          purchasedQty: 0,
          requesterName: null,
        },
        {
          id: 'smp_item_3',
          title: '限定アクリルスタンド',
          category: 'goods',
          unitPrice: 1000,
          plannedQty: 1,
          purchasedQty: 0,
          requesterName: '友人A',
        },
      ],
    },
    {
      dayIndex: 1,
      hall: '東1',
      block: 'カ',
      spaceNo: 28,
      spaceSide: 'b',
      locationType: 'island',
      circleName: '星屑ラボラトリー',
      authorName: '星野ルナ',
      priority: 'A',
      status: 'purchased',
      xUrl: 'https://x.com/stardust_lab',
      xHandle: '@stardust_lab',
      pixivUrl: null,
      catalogUrl: null,
      menuUrls: [],
      memo: '購入済ステータスの緑色マス直塗りサンプル',
      manualRect: null,
      items: [
        {
          id: 'smp_item_4',
          title: '星図イラストメイキング本',
          category: 'new',
          unitPrice: 1000,
          plannedQty: 1,
          purchasedQty: 1,
          requesterName: null,
        },
      ],
    },
    {
      dayIndex: 1,
      hall: '東2',
      block: 'ケ',
      spaceNo: 44,
      spaceSide: 'a',
      locationType: 'island',
      circleName: '琥珀色カフェ',
      authorName: '琥珀レン',
      priority: 'A',
      status: 'unvisited',
      xUrl: 'https://x.com/amber_cafe',
      xHandle: '@amber_cafe',
      pixivUrl: null,
      catalogUrl: null,
      menuUrls: [],
      memo: '既刊も残っていれば一緒に購入',
      manualRect: null,
      items: [
        {
          id: 'smp_item_5',
          title: '冬コミ新刊ストーリー本',
          category: 'new',
          unitPrice: 700,
          plannedQty: 1,
          purchasedQty: 0,
          requesterName: null,
        },
        {
          id: 'smp_item_6',
          title: '夏コミ既刊再版',
          category: 'old',
          unitPrice: 500,
          plannedQty: 1,
          purchasedQty: 0,
          requesterName: null,
        },
      ],
    },
    {
      dayIndex: 1,
      hall: '東3',
      block: 'シ',
      spaceNo: 1,
      spaceSide: 'ab',
      locationType: 'corner',
      circleName: '極光シンフォニア',
      authorName: '白銀ノエル',
      priority: 'B',
      status: 'postponed',
      xUrl: 'https://x.com/aurora_symphonia',
      xHandle: '@aurora_symphonia',
      pixivUrl: null,
      catalogUrl: null,
      menuUrls: [],
      memo: '列が長ければ後回し（紫色マス直塗りサンプル）',
      manualRect: null,
      items: [
        {
          id: 'smp_item_7',
          title: 'タペストリー＆CDセット',
          category: 'goods',
          unitPrice: 2500,
          plannedQty: 1,
          purchasedQty: 0,
          requesterName: '友人B',
        },
      ],
    },
  ];

  return list.map((c) => {
    const spaceKey = buildSpaceKey(c.dayIndex, c.hall, c.block, c.spaceNo, c.spaceSide);
    return {
      ...c,
      id: `cir_${spaceKey}`,
      spaceKey,
      updatedAt: now,
    };
  });
}

export function createSampleRoutePlans(circles: Circle[]): RoutePlan[] {
  const now = Date.now();
  const findKey = (block: string) =>
    circles.find((c) => c.block === block)?.spaceKey ?? '';

  return [
    {
      id: 'route_sample_a',
      dayIndex: 1,
      name: 'A案：東1シャッター→東1〜3横断（推奨）',
      startTimeMinutes: 630, // 10:30
      hallMovePenaltyMin: 10,
      isActive: true,
      updatedAt: now,
      stops: [
        { spaceKey: findKey('ア'), estimatedWaitMin: 30 },
        { spaceKey: findKey('カ'), estimatedWaitMin: 3 },
        { spaceKey: findKey('ク'), estimatedWaitMin: 5 },
        { spaceKey: findKey('ケ'), estimatedWaitMin: 3 },
        { spaceKey: findKey('シ'), estimatedWaitMin: 10 },
      ].filter((s) => Boolean(s.spaceKey)),
    },
    {
      id: 'route_sample_b',
      dayIndex: 1,
      name: 'B案：東3島先行→シャッター後回し比較案',
      startTimeMinutes: 630,
      hallMovePenaltyMin: 10,
      isActive: false,
      updatedAt: now,
      stops: [
        { spaceKey: findKey('ク'), estimatedWaitMin: 5 },
        { spaceKey: findKey('シ'), estimatedWaitMin: 10 },
        { spaceKey: findKey('ケ'), estimatedWaitMin: 3 },
        { spaceKey: findKey('カ'), estimatedWaitMin: 3 },
        { spaceKey: findKey('ア'), estimatedWaitMin: 20 },
      ].filter((s) => Boolean(s.spaceKey)),
    },
  ];
}

export function createDefaultSettings(): AppSettings {
  return {
    id: 'singleton',
    eventName: 'C109',
    dayCount: 3,
    activeDay: 1,
    activeMapAssetId: SAMPLE_MAP_ID,
    highContrast: false,
    defaultWaits: { ...DEFAULT_WAIT_MINUTES },
    hallMovePenaltyMin: 10,
  };
}
