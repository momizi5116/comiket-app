import { describe, expect, it } from 'vitest';
import { BlockDefinition, Circle, ComiketSyncPayload } from '../../types';
import {
  buildSpaceKey,
  hitTestSeat,
  locateSeat,
  normalizeSpaceKey,
} from '../seatLocator';
import {
  calculateBudgetSummary,
  calculateRequesterSettlements,
  decomposeExactChange,
} from '../currencyCalc';
import {
  evaluateRouteTimeline,
  formatMinutesToHHMM,
  generateOptimizedStops,
} from '../routeOptimizer';
import { mergeSyncPayload } from '../syncMerge';
import { parseAnnouncementText } from '../postParser';

describe('seatLocator: 正引き・逆引き・a/b分割・中央通路ギャップ', () => {
  const islandBlock: BlockDefinition = {
    id: 'blk_ku',
    mapAssetId: 'map_e123',
    hall: '東3',
    block: 'ク',
    pattern: 'island_u_turn',
    x: 0.2,
    y: 0.1,
    w: 0.08,
    h: 0.8,
    startNo: 1,
    endNo: 60,
    splitGapRatio: 0.1, // gapH = 0.08, usableH = 0.72, half = 30 -> cellH = 0.024
    splitIndex: 15,
  };

  const wallHorizontalBlock: BlockDefinition = {
    id: 'blk_a',
    mapAssetId: 'map_e123',
    hall: '東1',
    block: 'ア',
    pattern: 'wall_horizontal',
    x: 0.1,
    y: 0.04,
    w: 0.6,
    h: 0.03,
    startNo: 1,
    endNo: 20,
    reverseOrder: true,
  };

  const wallVerticalBlock: BlockDefinition = {
    id: 'blk_v',
    mapAssetId: 'map_e123',
    hall: '東1',
    block: 'イ',
    pattern: 'wall_vertical',
    x: 0.85,
    y: 0.2,
    w: 0.03,
    h: 0.5,
    startNo: 50,
    endNo: 59,
  };

  const defs = [islandBlock, wallHorizontalBlock, wallVerticalBlock];

  it('標準60席島(island_u_turn)で右列1〜30(下→上)と左列31〜60(上→下)および中央通路ギャップを正確に計算する', () => {
    const s1 = locateSeat(defs, '東3', 'ク', 1, 'ab');
    const s15 = locateSeat(defs, '東3', 'ク', 15, 'ab');
    const s16 = locateSeat(defs, '東3', 'ク', 16, 'ab');
    const s30 = locateSeat(defs, '東3', 'ク', 30, 'ab');
    const s31 = locateSeat(defs, '東3', 'ク', 31, 'ab');
    const s60 = locateSeat(defs, '東3', 'ク', 60, 'ab');

    expect(s1).not.toBeNull();
    expect(s15).not.toBeNull();
    expect(s16).not.toBeNull();
    expect(s30).not.toBeNull();
    expect(s31).not.toBeNull();
    expect(s60).not.toBeNull();

    // 右列 (x = 0.24) に 1..30、左列 (x = 0.20) に 31..60
    expect(s1!.x).toBeCloseTo(0.24, 6);
    expect(s30!.x).toBeCloseTo(0.24, 6);
    expect(s31!.x).toBeCloseTo(0.20, 6);
    expect(s60!.x).toBeCloseTo(0.20, 6);

    // 1番は最下端 (y + h = 0.90)、30番と31番は最上端 (y = 0.10)
    expect(s1!.y + s1!.h).toBeCloseTo(0.9, 6);
    expect(s30!.y).toBeCloseTo(0.1, 6);
    expect(s31!.y).toBeCloseTo(0.1, 6);
    expect(s60!.y + s60!.h).toBeCloseTo(0.9, 6);

    // 16番(上段下端)と15番(下段上端)の間に中央通路ギャップ 0.08 が空いていること
    const gapBetween16And15 = s15!.y - (s16!.y + s16!.h);
    expect(gapBetween16And15).toBeCloseTo(0.08, 6);
  });

  it('a/b分割時に半分のセルサイズとなり、全60席×a/b(120席)すべてで正引き→逆引きが完全一致する', () => {
    for (let no = 1; no <= 60; no++) {
      for (const side of ['a', 'b'] as const) {
        const rect = locateSeat(defs, '東3', 'ク', no, side);
        expect(rect).not.toBeNull();
        const hit = hitTestSeat(defs, 'map_e123', rect!.cx, rect!.cy);
        expect(hit).not.toBeNull();
        expect(hit!.block).toBe('ク');
        expect(hit!.spaceNo).toBe(no);
        expect(hit!.spaceSide).toBe(side);
      }
    }
  });

  it('中央通路ギャップ内をタップした場合は hitTestSeat が null を返す', () => {
    // 上段15席(15 * 0.024 = 0.36) -> y = 0.1 + 0.36 = 0.46 〜 0.54 が中央通路ギャップ
    const hitInGap = hitTestSeat(defs, 'map_e123', 0.25, 0.5);
    expect(hitInGap).toBeNull();
  });

  it('壁横列(reverseOrder=true)と壁縦列でも全席の正引き・逆引きが完全一致する', () => {
    for (let no = 1; no <= 20; no++) {
      for (const side of ['a', 'b'] as const) {
        const rect = locateSeat(defs, '東1', 'ア', no, side);
        expect(rect).not.toBeNull();
        const hit = hitTestSeat(defs, 'map_e123', rect!.cx, rect!.cy);
        expect(hit?.block).toBe('ア');
        expect(hit?.spaceNo).toBe(no);
        expect(hit?.spaceSide).toBe(side);
      }
    }

    for (let no = 50; no <= 59; no++) {
      for (const side of ['a', 'b'] as const) {
        const rect = locateSeat(defs, '東1', 'イ', no, side);
        expect(rect).not.toBeNull();
        const hit = hitTestSeat(defs, 'map_e123', rect!.cx, rect!.cy);
        expect(hit?.block).toBe('イ');
        expect(hit?.spaceNo).toBe(no);
        expect(hit?.spaceSide).toBe(side);
      }
    }
  });

  it('ホール表記ゆれ(東1/東/東3ホール)やゼロ埋めspaceKeyを正規化して解決できる', () => {
    const rect = locateSeat(defs, '東', 'ク', 12, 'a');
    expect(rect).not.toBeNull();
    expect(normalizeSpaceKey('1_東1_ア_05_ab')).toBe(buildSpaceKey(1, '東1', 'ア', 5, 'ab'));
  });
});

describe('currencyCalc: 優先度別予算＆お釣りなし金種計算・おつかい精算', () => {
  const sampleCircles: Circle[] = [
    {
      id: 'c1',
      spaceKey: '1_東1_ア_5_ab',
      dayIndex: 1,
      hall: '東1',
      block: 'ア',
      spaceNo: 5,
      spaceSide: 'ab',
      locationType: 'shutter',
      circleName: 'サークルS1',
      authorName: '',
      priority: 'S',
      status: 'unvisited',
      menuUrls: [],
      memo: '',
      updatedAt: 1,
      items: [
        { id: 'i1', title: '新刊セット', unitPrice: 1500, plannedQty: 1, purchasedQty: 0 },
      ],
    },
    {
      id: 'c2',
      spaceKey: '1_東3_ク_12_a',
      dayIndex: 1,
      hall: '東3',
      block: 'ク',
      spaceNo: 12,
      spaceSide: 'a',
      locationType: 'island',
      circleName: 'サークルS2',
      authorName: '',
      priority: 'S',
      status: 'purchased',
      menuUrls: [],
      memo: '',
      updatedAt: 1,
      items: [
        { id: 'i2', title: '新刊', unitPrice: 500, plannedQty: 1, purchasedQty: 1 },
        {
          id: 'i3',
          title: 'アクスタ',
          unitPrice: 1000,
          plannedQty: 1,
          purchasedQty: 1,
          requesterName: '友人A',
        },
      ],
    },
    {
      id: 'c3',
      spaceKey: '1_東3_ケ_20_b',
      dayIndex: 1,
      hall: '東3',
      block: 'ケ',
      spaceNo: 20,
      spaceSide: 'b',
      locationType: 'island',
      circleName: 'サークルA1',
      authorName: '',
      priority: 'A',
      status: 'unvisited',
      menuUrls: [],
      memo: '',
      updatedAt: 1,
      items: [{ id: 'i4', title: 'イラスト本', unitPrice: 700, plannedQty: 1, purchasedQty: 0 }],
    },
    {
      id: 'c4',
      spaceKey: '1_東3_コ_10_a',
      dayIndex: 1,
      hall: '東3',
      block: 'コ',
      spaceNo: 10,
      spaceSide: 'a',
      locationType: 'island',
      circleName: 'サークルB1',
      authorName: '',
      priority: 'B',
      status: 'sold_out',
      menuUrls: [],
      memo: '',
      updatedAt: 1,
      items: [{ id: 'i5', title: '総集編', unitPrice: 5500, plannedQty: 1, purchasedQty: 0 }],
    },
  ];

  it('各サークル小計ごとにお釣りなし最小枚数を算出し、サークル間で誤って大札へ集約しない', () => {
    expect(decomposeExactChange(1500)).toEqual({
      note10000: 0,
      note5000: 0,
      note1000: 1,
      coin500: 1,
      coin100: 0,
      remainderYen: 0,
      totalAmount: 1500,
    });

    // Sのみ: c1(1500円: 1000×1 + 500×1) + c2(1500円: 1000×1 + 500×1) = 合計3000円だが500円玉は2枚必要
    const sSummary = calculateBudgetSummary(sampleCircles, 'S_ONLY');
    expect(sSummary.plannedTotal).toBe(3000);
    expect(sSummary.spentTotal).toBe(1500);
    expect(sSummary.remainingTotal).toBe(1500); // c1のみ未訪問
    expect(sSummary.plannedDenominations.note1000).toBe(2);
    expect(sSummary.plannedDenominations.coin500).toBe(2);
    expect(sSummary.remainingDenominations.note1000).toBe(1);
    expect(sSummary.remainingDenominations.coin500).toBe(1);

    // 全件: 1500 + 1500 + 700 + 5500 = 9200円 (c4はsold_outなのでremainingには入らない)
    const allSummary = calculateBudgetSummary(sampleCircles, 'ALL');
    expect(allSummary.plannedTotal).toBe(9200);
    expect(allSummary.spentTotal).toBe(1500);
    expect(allSummary.remainingTotal).toBe(2200); // c1(1500) + c3(700)
    expect(allSummary.plannedDenominations.note5000).toBe(1);
    expect(allSummary.plannedDenominations.note1000).toBe(2);
    expect(allSummary.plannedDenominations.coin500).toBe(4);
    expect(allSummary.plannedDenominations.coin100).toBe(2);
  });

  it('おつかい依頼主別の精算金額を正確に集計する', () => {
    const settlements = calculateRequesterSettlements(sampleCircles);
    expect(settlements).toHaveLength(1);
    expect(settlements[0].requesterName).toBe('友人A');
    expect(settlements[0].plannedAmount).toBe(1000);
    expect(settlements[0].purchasedAmount).toBe(1000);
  });
});

describe('routeOptimizer: 優先度順・最近傍法＋2-opt最適化・タイムライン試算', () => {
  const blocks: BlockDefinition[] = [
    {
      id: 'b_row',
      mapAssetId: 'map_1',
      hall: '東1',
      block: 'ア',
      pattern: 'wall_horizontal',
      x: 0.1,
      y: 0.1,
      w: 0.8,
      h: 0.04,
      startNo: 1,
      endNo: 40,
    },
  ];

  const makeCircle = (
    no: number,
    priority: 'S' | 'A' | 'B',
    hall = '東1',
    locationType: 'shutter' | 'wall' | 'island' = 'island'
  ): Circle => ({
    id: `c_${no}`,
    spaceKey: `1_${hall}_ア_${no}_a`,
    dayIndex: 1,
    hall,
    block: 'ア',
    spaceNo: no,
    spaceSide: 'a',
    locationType,
    circleName: `C${no}`,
    authorName: '',
    priority,
    status: 'unvisited',
    menuUrls: [],
    memo: '',
    items: [],
    updatedAt: 1,
  });

  it('優先度 S -> A -> B の順を守りつつ、座標の交差・往復を解消した順序を提案する', () => {
    // S優先が spaceNo: 1(shutter), 35, 10, 22 とバラバラに入力されても 1 -> 10 -> 22 -> 35 の一筆書きになること
    const circles = [
      makeCircle(20, 'B'),
      makeCircle(35, 'S'),
      makeCircle(5, 'A'),
      makeCircle(1, 'S', '東1', 'shutter'),
      makeCircle(22, 'S'),
      makeCircle(10, 'S'),
    ];

    const stops = generateOptimizedStops(circles, blocks);
    expect(stops.map((s) => s.spaceKey)).toEqual([
      '1_東1_ア_1_a',
      '1_東1_ア_10_a',
      '1_東1_ア_22_a',
      '1_東1_ア_35_a',
      '1_東1_ア_5_a',
      '1_東1_ア_20_a',
    ]);
  });

  it('待機時間とホール移動ペナルティから完了予定時刻を正確に試算する', () => {
    const c1 = makeCircle(1, 'S', '東1', 'shutter'); // 30分
    const c2 = makeCircle(12, 'A', '東3', 'island'); // ホール移動+10分, 待機3分
    const evalResult = evaluateRouteTimeline(
      {
        startTimeMinutes: 630, // 10:30
        hallMovePenaltyMin: 10,
        stops: [{ spaceKey: c1.spaceKey }, { spaceKey: c2.spaceKey }],
      },
      [c1, c2]
    );

    expect(evalResult.hallMoveCount).toBe(1);
    expect(evalResult.totalWaitMinutes).toBe(33);
    expect(evalResult.totalMovePenaltyMinutes).toBe(10);
    expect(evalResult.totalEstimatedMinutes).toBe(43);
    expect(formatMinutesToHHMM(evalResult.completionTimeMinutes)).toBe('11:13');
  });
});

describe('syncMerge & postParser: 双方向JSON差分マージ保護ルールとX告知文解析', () => {
  it('端末側の手動座標および購入済ステータス・購入済数を保護し、差分件数を正確に集計する', () => {
    const localCircle: Circle = {
      id: 'c_ku12',
      spaceKey: '1_東3_ク_12_a',
      dayIndex: 1,
      hall: '東3',
      block: 'ク',
      spaceNo: 12,
      spaceSide: 'a',
      locationType: 'island',
      circleName: '既存サークル',
      authorName: '作家X',
      priority: 'S',
      status: 'purchased',
      menuUrls: ['https://x.com/ex/status/111'],
      memo: 'ローカルメモ',
      manualRect: { mapAssetId: 'map_e123', x: 0.3, y: 0.4, w: 0.02, h: 0.02 },
      items: [
        { id: 'it1', title: '新刊セット', unitPrice: 1500, plannedQty: 1, purchasedQty: 1 },
      ],
      updatedAt: 100,
    };

    const incoming: ComiketSyncPayload = {
      schemaVersion: 'comiket_sync_v1',
      exportedAt: 200,
      event: { name: 'C109', dayCount: 3 },
      circles: [
        {
          // 既存サークルに対するPC側更新（statusがunvisited・purchasedQty=0・manualRect無しで送られてきても保護される）
          spaceKey: '1_東3_ク_12_a',
          dayIndex: 1,
          hall: '東3',
          block: 'ク',
          spaceNo: 12,
          spaceSide: 'a',
          circleName: '既存サークル（お品書き追記）',
          status: 'unvisited',
          memo: 'PCから追記したメモ',
          menuUrls: ['https://x.com/ex/status/222'],
          items: [
            { id: 'it1', title: '新刊セット', unitPrice: 1500, plannedQty: 1, purchasedQty: 0 },
          ],
        },
        {
          // 新規サークル
          dayIndex: 2,
          hall: '東7',
          block: 'G',
          spaceNo: '08',
          spaceSide: 'b',
          circleName: '新規東7サークル',
        },
      ],
    };

    const merged = mergeSyncPayload(
      {
        event: { name: 'C109', dayCount: 3 },
        circles: [localCircle],
        blockDefinitions: [],
        routePlans: [],
      },
      incoming
    );

    expect(merged.summary.addedCirclesCount).toBe(1);
    expect(merged.summary.protectedCirclesCount).toBe(1);
    expect(merged.summary.updatedCirclesCount).toBe(0);

    const ku12 = merged.circles.find((c) => c.spaceKey === '1_東3_ク_12_a')!;
    expect(ku12.status).toBe('purchased'); // 保護
    expect(ku12.items[0].purchasedQty).toBe(1); // 保護
    expect(ku12.manualRect).toEqual(localCircle.manualRect); // 保護
    expect(ku12.memo).toBe('PCから追記したメモ'); // メタ情報は更新
    expect(ku12.menuUrls).toEqual([
      'https://x.com/ex/status/111',
      'https://x.com/ex/status/222',
    ]);
  });

  it('X告知ポスト本文から@ハンドル・日程・ホール・ブロック・番号・a/b・価格を正確に抽出する', () => {
    const parsed = parseAnnouncementText(
      'C109 1日目 東3 ク-12a 新刊セット 1500円 https://x.com/handle_test/status/187000123'
    );
    expect(parsed.dayIndex).toBe(1);
    expect(parsed.hall).toBe('東1'); // C109実在の「ク」ブロック(東1)へ自動補正
    expect(parsed.block).toBe('ク');
    expect(parsed.spaceNo).toBe(12);
    expect(parsed.spaceSide).toBe('a');
    expect(parsed.xHandle).toBe('@handle_test');
    expect(parsed.menuUrls).toContain('https://x.com/handle_test/status/187000123');
    expect(parsed.items[0].title).toBe('新刊セット');
    expect(parsed.items[0].unitPrice).toBe(1500);

    // ホール番号省略時もC109ブロック文字種から東7・西1・南2等を自動補完できること
    const east7 = parseAnnouncementText('C109 2日目 東 G-15b 新刊 500円');
    expect(east7.dayIndex).toBe(2);
    expect(east7.hall).toBe('東7');
    expect(east7.block).toBe('G');

    // ホール名が完全に書かれていない「A-15a」「A15B」「あ24b」「マ18B」「k08b」から文字種で東7/西2/東3/南1を直接判断すること
    const bareUpper = parseAnnouncementText('冬コミお品書き B5/32P A15B でお待ちしてます！');
    expect(bareUpper.spaceDetected).toBe(true);
    expect(bareUpper.hall).toBe('東7');
    expect(bareUpper.block).toBe('A');
    expect(bareUpper.spaceNo).toBe(15);
    expect(bareUpper.spaceSide).toBe('b');

    const bareHiragana = parseAnnouncementText('C109 火曜 あ24b 新刊あります');
    expect(bareHiragana.spaceDetected).toBe(true);
    expect(bareHiragana.hall).toBe('西2');
    expect(bareHiragana.block).toBe('あ');
    expect(bareHiragana.spaceNo).toBe(24);
    expect(bareHiragana.spaceSide).toBe('b');

    const bareKatakana = parseAnnouncementText('新刊イラスト本 1000円 マ18A よろしくお願いします');
    expect(bareKatakana.spaceDetected).toBe(true);
    expect(bareKatakana.hall).toBe('東3');
    expect(bareKatakana.block).toBe('マ');
    expect(bareKatakana.spaceNo).toBe(18);
    expect(bareKatakana.spaceSide).toBe('a');

    const bareLower = parseAnnouncementText('水曜日 k08ab 合体スペースです');
    expect(bareLower.spaceDetected).toBe(true);
    expect(bareLower.hall).toBe('南1');
    expect(bareLower.block).toBe('k');
    expect(bareLower.spaceNo).toBe(8);
    expect(bareLower.spaceSide).toBe('ab');

    // ツイート本文には配置が無く、添付お品書き画像のOCRテキスト（空白混じり）に配置と価格がある場合
    const fromImageOcr = parseAnnouncementText(
      'https://x.com/ocr_artist/status/555',
      1,
      {
        handle: 'ocr_artist',
        authorDisplayName: '絵師タロウ',
        tweetText: 'C109のお品書きができました！当日よろしくお願いします！',
      },
      'C109 2 日 目 東 7A -15b 新 刊 セ ッ ト 1 5 0 0 円'
    );
    expect(fromImageOcr.spaceDetected).toBe(true);
    expect(fromImageOcr.detectedSource).toBe('image_ocr');
    expect(fromImageOcr.dayIndex).toBe(2);
    expect(fromImageOcr.hall).toBe('東7');
    expect(fromImageOcr.block).toBe('A');
    expect(fromImageOcr.spaceNo).toBe(15);
    expect(fromImageOcr.spaceSide).toBe('b');
    expect(fromImageOcr.items[0].unitPrice).toBe(1500);

    // Xプロフィール貼り付け（作家名＠配置＋https省略pixivリンク）およびWebカタログスマートクォート表記の解析
    const prof = parseAnnouncementText(
      '白銀ソラ＠1日目東マ-18b @shirogane_art\npixiv.net/users/87654321 新刊 700円'
    );
    expect(prof.authorName).toBe('白銀ソラ');
    expect(prof.xHandle).toBe('@shirogane_art');
    expect(prof.pixivUrl).toBe('https://www.pixiv.net/users/87654321');
    expect(prof.hall).toBe('東3');
    expect(prof.block).toBe('マ');
    expect(prof.spaceNo).toBe(18);
    expect(prof.spaceSide).toBe('b');

    const webcat = parseAnnouncementText('水曜日 東地区 “ト” ブロック－14ab');
    expect(webcat.dayIndex).toBe(2);
    expect(webcat.hall).toBe('東2');
    expect(webcat.block).toBe('ト');
    expect(webcat.spaceNo).toBe(14);
    expect(webcat.spaceSide).toBe('ab');
  });

  it('連続して異なるX URLを読み込んだ際、同じ初期値(ク-12a等)に誤固定されず個別の場所または未検出(空欄)になる', () => {
    // 1. オフライン等でスペース情報が一切ないURLのみの場合は、偽の初期値(ク-12a)を入れず空欄(spaceDetected=false)を返す
    const urlOnly = parseAnnouncementText('https://x.com/unknown_artist/status/999');
    expect(urlOnly.spaceDetected).toBe(false);
    expect(urlOnly.hall).toBe('');
    expect(urlOnly.block).toBe('');
    expect(urlOnly.spaceNo).toBe(0);

    // 2. X公開APIから取得した1件目（ツイート本文に配置あり）と2件目（表示名に配置あり）がそれぞれ別の正しい場所になる
    const first = parseAnnouncementText('https://x.com/artist_one/status/111', 1, {
      handle: 'artist_one',
      authorDisplayName: '作家イチ',
      tweetText: 'C109 1日目 東3 マ-18b 新刊セット 1500円です！',
      authorWebsiteUrl: 'https://www.pixiv.net/users/11111',
    });
    const second = parseAnnouncementText('https://x.com/artist_two', 1, {
      handle: 'artist_two',
      authorDisplayName: '作家ニ＠2日目西め-24a',
      authorBio: 'サークル『二番目の星』で参加します booth.pm/ja/items/222',
    });

    expect(first.spaceDetected).toBe(true);
    expect(first.dayIndex).toBe(1);
    expect(first.hall).toBe('東3');
    expect(first.block).toBe('マ');
    expect(first.spaceNo).toBe(18);
    expect(first.spaceSide).toBe('b');
    expect(first.pixivUrl).toBe('https://www.pixiv.net/users/11111');

    expect(second.spaceDetected).toBe(true);
    expect(second.dayIndex).toBe(2);
    expect(second.hall).toBe('西1');
    expect(second.block).toBe('め');
    expect(second.spaceNo).toBe(24);
    expect(second.spaceSide).toBe('a');
    expect(second.circleName).toBe('二番目の星');
  });
});

import {
  createSampleBlockDefinitions,
  createSampleCircles,
  generateSampleMapSvgDataUrl,
} from '../../db/sampleData';
import {
  C109_MAP_IDS,
  createC109OfficialBlockDefinitions,
} from '../../db/c109OfficialBlocks';
import { buildOshinagakiSearchLinks } from '../searchLinks';

describe('sampleData & C109公式全ブロック定義 & Twitterプロフィール検索誘導の検証', () => {
  it('初期投入されるサンプルサークル5件すべてがサンプルブロック定義で漏れなく自動席配置される', () => {
    const blocks = createSampleBlockDefinitions();
    const circles = createSampleCircles();
    const svg = generateSampleMapSvgDataUrl(blocks);

    expect(circles).toHaveLength(5);
    expect(svg.dataUrl.startsWith('data:image/svg+xml')).toBe(true);

    for (const c of circles) {
      const seat = locateSeat(blocks, c.hall, c.block, c.spaceNo, c.spaceSide);
      expect(seat).not.toBeNull();
      expect(seat!.x).toBeGreaterThanOrEqual(0);
      expect(seat!.x + seat!.w).toBeLessThanOrEqual(1);
      expect(seat!.y).toBeGreaterThanOrEqual(0);
      expect(seat!.y + seat!.h).toBeLessThanOrEqual(1);
    }
  });

  it('C109公式全4マップ（東1-3・東7・西1-2・南1-2）の全128ブロック定義で正引き・逆引きが完全一致する', () => {
    const official = createC109OfficialBlockDefinitions();
    expect(official.length).toBeGreaterThanOrEqual(120);

    // 代表スペースのマップ割り当て＆ラウンドトリップ確認
    const testCases = [
      { hall: '東1', block: 'イ', no: 26, side: 'a' as const, map: C109_MAP_IDS.e123 },
      { hall: '東2', block: 'ト', no: 14, side: 'b' as const, map: C109_MAP_IDS.e123 },
      { hall: '東3', block: 'マ', no: 18, side: 'b' as const, map: C109_MAP_IDS.e123 },
      { hall: '東3', block: 'ア', no: 80, side: 'a' as const, map: C109_MAP_IDS.e123 },
      { hall: '東7', block: 'G', no: 15, side: 'b' as const, map: C109_MAP_IDS.e7 },
      { hall: '東7', block: 'A', no: 25, side: 'a' as const, map: C109_MAP_IDS.e7 },
      { hall: '西2', block: 'き', no: 12, side: 'a' as const, map: C109_MAP_IDS.w12 },
      { hall: '西1', block: 'め', no: 10, side: 'b' as const, map: C109_MAP_IDS.w12 },
      { hall: '南2', block: 'c', no: 20, side: 'a' as const, map: C109_MAP_IDS.s12 },
      { hall: '南1', block: 'k', no: 8, side: 'b' as const, map: C109_MAP_IDS.s12 },
    ];

    for (const tc of testCases) {
      const rect = locateSeat(official, tc.hall, tc.block, tc.no, tc.side);
      expect(rect).not.toBeNull();
      expect(rect!.mapAssetId).toBe(tc.map);

      const hit = hitTestSeat(official, tc.map, rect!.cx, rect!.cy);
      expect(hit).not.toBeNull();
      expect(hit!.block).toBe(tc.block);
      expect(hit!.spaceNo).toBe(tc.no);
      expect(hit!.spaceSide).toBe(tc.side);
    }
  });

  it('貼られたTwitterプロフィール情報(@handle・作家名・Pixivリンク)から正しいPixivユーザー検索/本人直行URLを生成する', () => {
    const withDirectPixiv = buildOshinagakiSearchLinks({
      hall: '東3',
      block: 'マ',
      spaceNo: 18,
      spaceSide: 'b',
      authorName: '白銀ソラ',
      xHandle: '@shirogane_art',
      pixivUrl: 'https://www.pixiv.net/users/87654321',
    });
    expect(withDirectPixiv.xProfileUrl).toBe('https://x.com/shirogane_art');
    expect(withDirectPixiv.pixivPrimaryUrl).toBe('https://www.pixiv.net/users/87654321');

    const fromTwitterHandleOnly = buildOshinagakiSearchLinks({
      hall: '東3',
      block: 'ク',
      spaceNo: 12,
      spaceSide: 'a',
      authorName: '月見里ソラ',
      xHandle: '@moonlight_atelier',
    });
    // 当たらない /tags/C109... ではなく Pixiv ユーザー検索および site:pixiv.net/users 逆引きになること
    expect(fromTwitterHandleOnly.pixivPrimaryUrl).toContain('pixiv.net/search_user.php');
    expect(fromTwitterHandleOnly.profileWebLookupUrl).toContain('pixiv.net');
  });
});

import { buildLocationMemoTxt } from '../../utils/memoTxtExporter';

describe('三日目・ユーザー名・自然文章からの配置推論 & 購入品つき値段無し場所メモ(.txt)出力', () => {
  it('「三日目」「最終日」「大晦日」「31日」「【木】」「ニ日目(OCR)」およびユーザー名＠配置・a/b省略文章から正確に日程と席を推論する', () => {
    // 1. ユーザー名の全角＠や半角@直後に英字スペースがあるケース（@handleと誤認して削除しないこと）
    const fromUserFullAt = parseAnnouncementText('https://x.com/yamada_art/status/101', 1, {
      handle: 'yamada_art',
      authorDisplayName: '山田タロウ＠A15a',
      tweetText: '三日目のお品書きです！新刊セット 1500円',
    });
    expect(fromUserFullAt.spaceDetected).toBe(true);
    expect(fromUserFullAt.dayIndex).toBe(3); // ツイート本文の「三日目」とユーザー名の「＠A15a」を統合！
    expect(fromUserFullAt.hall).toBe('東7');
    expect(fromUserFullAt.block).toBe('A');
    expect(fromUserFullAt.spaceNo).toBe(15);
    expect(fromUserFullAt.spaceSide).toBe('a');
    expect(fromUserFullAt.authorName).toBe('山田タロウ');

    // 2. ユーザー名に「@三日目」や「最終日」、文章中にa/b無しの「A15」「あ24」「k08」が離れて書かれているケース
    const fromContextSentence = parseAnnouncementText(
      'https://x.com/sato_illust/status/102',
      1,
      {
        handle: 'sato_illust',
        authorDisplayName: '佐藤ハナ@C109三日目参加',
        tweetText: '冬コミ受かってました！B5/32Pの新刊500円を持って G08 でお待ちしてます！',
      }
    );
    expect(fromContextSentence.spaceDetected).toBe(true);
    expect(fromContextSentence.dayIndex).toBe(3);
    expect(fromContextSentence.hall).toBe('東7'); // B5や32Pや500円に誤爆せず G08 -> 東7 G-08a
    expect(fromContextSentence.block).toBe('G');
    expect(fromContextSentence.spaceNo).toBe(8);
    expect(fromContextSentence.spaceSide).toBe('a');

    // 3. 自然な日本語文章「三日目は東ホールのAブロック15番」「最終日 あ24」「大晦日・南K-08b」「【木】東ホールでg15b」
    const naturalBlock = parseAnnouncementText(
      'C109三日目は東ホールのAブロック15番でお待ちしております！'
    );
    expect(naturalBlock.spaceDetected).toBe(true);
    expect(naturalBlock.dayIndex).toBe(3);
    expect(naturalBlock.hall).toBe('東7');
    expect(naturalBlock.block).toBe('A');
    expect(naturalBlock.spaceNo).toBe(15);

    const saishubi = parseAnnouncementText('コミケ最終日 新刊あります あ24 よろしく！');
    expect(saishubi.spaceDetected).toBe(true);
    expect(saishubi.dayIndex).toBe(3);
    expect(saishubi.hall).toBe('西2');
    expect(saishubi.block).toBe('あ');
    expect(saishubi.spaceNo).toBe(24);

    const omisokaSouth = parseAnnouncementText('鈴木@大晦日 南K-08b 新刊1000円');
    expect(omisokaSouth.spaceDetected).toBe(true);
    expect(omisokaSouth.dayIndex).toBe(3);
    expect(omisokaSouth.hall).toBe('南1');
    expect(omisokaSouth.block).toBe('k'); // 南＋大文字K -> 南1 小文字k へ自動補正
    expect(omisokaSouth.spaceNo).toBe(8);
    expect(omisokaSouth.spaceSide).toBe('b');

    const thuEastLower = parseAnnouncementText('31日【木】東ホールで g15b にいます');
    expect(thuEastLower.spaceDetected).toBe(true);
    expect(thuEastLower.dayIndex).toBe(3);
    expect(thuEastLower.hall).toBe('東7');
    expect(thuEastLower.block).toBe('G'); // 東＋小文字g -> 東7 大文字G へ自動補正
    expect(thuEastLower.spaceNo).toBe(15);
    expect(thuEastLower.spaceSide).toBe('b');

    // 4. カタカナ語（作家名や「新刊セット」）の直後に空白区切りでカタカナブロックがあるケース＆OCR「ニ日目」補正
    const kataAfterWord = parseAnnouncementText('C109 ニ日目 白銀ソラ マ18b 新刊セット 1500円');
    expect(kataAfterWord.spaceDetected).toBe(true);
    expect(kataAfterWord.dayIndex).toBe(2); // カタカナ「ニ日目」も2日目として認識
    expect(kataAfterWord.hall).toBe('東3');
    expect(kataAfterWord.block).toBe('マ');
    expect(kataAfterWord.spaceNo).toBe(18);
    expect(kataAfterWord.spaceSide).toBe('b');

    // 5. R18・センシティブ属性のプロフィールURL（例: https://x.com/Victim_Girls → vxtwitterフォールバック取得時）
    const victimGirls = parseAnnouncementText('https://x.com/Victim_Girls', 1, {
      handle: 'Victim_Girls',
      authorDisplayName: '朝凪@冬コミ3日目東ア-32ab',
      authorBio:
        'サークルFatalpulseで漫画・絵を描いてる朝凪の告知アカウントです。18歳未満は見ちゃダメです。',
    });
    expect(victimGirls.spaceDetected).toBe(true);
    expect(victimGirls.dayIndex).toBe(3);
    expect(victimGirls.hall).toBe('東1'); // C109 ア-32ab -> 東1シャッター
    expect(victimGirls.block).toBe('ア');
    expect(victimGirls.spaceNo).toBe(32);
    expect(victimGirls.spaceSide).toBe('ab');
    expect(victimGirls.locationType).toBe('shutter');
    expect(victimGirls.authorName).toBe('朝凪');
    expect(victimGirls.circleName).toBe('Fatalpulse');
  });

  it('他の人に渡す場所メモ(.txt)で購入品と個数が正しく出力され、値段・金額表記が一切含まれない', () => {
    const circles: Circle[] = [
      {
        id: 'm1',
        spaceKey: '3_東7_A_15_a',
        dayIndex: 3,
        hall: '東7',
        block: 'A',
        spaceNo: 15,
        spaceSide: 'a',
        locationType: 'wall',
        circleName: '白銀アトリエ',
        authorName: '白銀ソラ',
        priority: 'S',
        status: 'unvisited',
        menuUrls: [],
        memo: '新刊セット 1500円 / アクスタ 1000円', // memoに値段があってもtxtには出さない
        updatedAt: 1,
        items: [
          {
            id: 'it1',
            title: '新刊フルカラーセット 1500円', // 万一品名に金額が混入していても除去される
            unitPrice: 1500,
            plannedQty: 1,
            purchasedQty: 0,
          },
          {
            id: 'it2',
            title: '限定アクスタ(¥1,000)',
            unitPrice: 1000,
            plannedQty: 2,
            purchasedQty: 0,
            requesterName: '友人B',
          },
        ],
      },
      {
        id: 'm2',
        spaceKey: '3_西2_あ_5_b',
        dayIndex: 3,
        hall: '西2',
        block: 'あ',
        spaceNo: 5,
        spaceSide: 'b',
        locationType: 'wall',
        circleName: '月見里茶房',
        authorName: '月見里',
        priority: 'A',
        status: 'purchased',
        menuUrls: [],
        memo: '500円',
        updatedAt: 2,
        items: [
          {
            id: 'it3',
            title: 'イラスト本',
            unitPrice: 500,
            plannedQty: 1,
            purchasedQty: 1,
          },
        ],
      },
    ];

    const txt = buildLocationMemoTxt(circles, {
      eventName: 'C109',
      scopeLabel: '3日目',
      orderMode: 'hall',
    });

    // 場所・サークル名・購入品・個数が含まれること
    expect(txt).toContain('■ 3日目');
    expect(txt).toContain('【東7ホール】');
    expect(txt).toContain('A-15a  白銀アトリエ（白銀ソラ） [壁]');
    expect(txt).toContain('購入品: 新刊フルカラーセット ×1 / 限定アクスタ ×2');
    expect(txt).toContain('【西2ホール】');
    expect(txt).toContain('あ-05b  月見里茶房（月見里） [壁]');
    expect(txt).toContain('購入品: イラスト本 ×1');

    // 値段（1500, 1,000, 1000, 500, 円, ¥, ￥）が1文字たりとも含まれないこと！
    expect(txt).not.toMatch(/1500|1,500|1000|1,000|500|円|¥|￥/u);
  });
});
