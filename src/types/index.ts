export type BlockLayoutPattern =
  | 'island_u_turn'    // コミケ標準島（左列上から後半、右列下から前半の2列対称。中央通路ギャップ対応）
  | 'wall_horizontal'  // 壁・シャッター横一列（左→右 または 右→左）
  | 'wall_vertical';   // 壁・シャッター縦一列（上→下 または 下→上）

export interface BlockRowSegment {
  /** このサブブロックに含まれる片側行数（例: 東1-3標準60席島なら上から 7, 8, 8, 7） */
  rows: number;
  /** マップ画像上の正規化Y座標 (0.0 ~ 1.0) */
  y: number;
  /** マップ画像上の正規化高さ (0.0 ~ 1.0) */
  h: number;
}

export interface BlockDefinition {
  id: string;
  mapAssetId: string;
  hall: string;              // 例: "東3"
  block: string;             // 例: "ク" / "ア"
  pattern: BlockLayoutPattern;
  // マップ画像上の正規化矩形 (0.0 ~ 1.0)
  x: number;
  y: number;
  w: number;
  h: number;
  startNo: number;           // 例: 1（壁なら 50 等）
  endNo: number;             // 例: 60（壁なら 73 等）
  reverseOrder?: boolean;    // 連番の向き反転（例：壁が右から左へ減る場合など）
  splitGapRatio?: number;    // 島の中央通路の隙間比率（例: 0.06。上段と下段が分かれる標準島用）
  splitIndex?: number;       // 1列あたりの上段セル数（例: 60席の島なら片側30席のうち上段15席）
  rowSegments?: BlockRowSegment[]; // 公式配置図の複数通路ギャップに完全一致させる実測行セグメント
}

export type SpaceSide = 'a' | 'b' | 'ab';

export type LocationType = 'shutter' | 'wall' | 'corner' | 'island';

export type PriorityLevel = 'S' | 'A' | 'B';

export type VisitStatus =
  | 'unvisited'
  | 'purchased'
  | 'postponed'
  | 'sold_out'
  | 'absent';

export type ItemCategory = 'new' | 'old' | 'goods' | 'set' | 'consign';

export interface SeatRect {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  mapAssetId: string;
}

export interface SeatHitResult {
  hall: string;
  block: string;
  spaceNo: number;
  spaceSide: 'a' | 'b';
  rect: SeatRect;
  blockId: string;
}

export interface DistributionItem {
  id: string;
  title: string;
  category?: ItemCategory;
  unitPrice: number;
  plannedQty: number;
  purchasedQty: number;
  requesterName?: string | null;
}

export interface ManualSeatOverride {
  mapAssetId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Circle {
  id: string;
  spaceKey: string;          // 自然キー: `${dayIndex}_${hall}_${block}_${spaceNo}_${spaceSide}`
  dayIndex: number;          // 1 | 2 | 3
  hall: string;
  block: string;
  spaceNo: number;
  spaceSide: SpaceSide;
  locationType: LocationType;
  circleName: string;
  authorName: string;
  priority: PriorityLevel;
  status: VisitStatus;
  xUrl?: string | null;
  xHandle?: string | null;
  pixivUrl?: string | null;
  catalogUrl?: string | null;
  menuUrls: string[];
  memo: string;
  items: DistributionItem[];
  manualRect?: ManualSeatOverride | null;
  updatedAt: number;
}

export interface MenuImageRecord {
  id: string;
  spaceKey: string;
  dataUrl: string;
  width: number;
  height: number;
  caption?: string;
  createdAt: number;
}

export interface RouteStop {
  spaceKey: string;
  estimatedWaitMin?: number;
  note?: string;
}

export interface RoutePlan {
  id: string;
  dayIndex: number;
  name: string;
  startTimeMinutes: number;  // 0:00からの分数（例: 630 = 10:30）
  hallMovePenaltyMin: number;
  isActive: boolean;
  stops: RouteStop[];
  updatedAt: number;
}

export interface MapAsset {
  id: string;
  name: string;
  hallGroup: string;
  halls: string[];
  imageDataUrl: string;
  width: number;
  height: number;
  sourceType: 'sample' | 'pdf' | 'image';
  presetId?: string;
  order: number;
  createdAt: number;
}

export interface AppSettings {
  id: 'singleton';
  eventName: string;
  dayCount: number;
  activeDay: number;
  activeMapAssetId: string;
  highContrast: boolean;
  defaultWaits: Record<LocationType, number>;
  hallMovePenaltyMin: number;
}

export interface ComiketSyncPayload {
  schemaVersion: 'comiket_sync_v1' | 1;
  exportedAt: number;
  event: {
    name: string;
    dayCount: number;
  };
  blockDefinitions?: BlockDefinition[];
  circles: Array<Omit<Partial<Circle>, 'spaceNo'> & {
    dayIndex: number;
    hall: string;
    block: string;
    spaceNo: number | string;
    circleName: string;
    pin?: { hallName?: string; normX: number; normY: number } | null;
  }>;
  routePlans?: Array<Partial<RoutePlan> & {
    dayIndex: number;
    name: string;
    stops: RouteStop[];
  }>;
}
