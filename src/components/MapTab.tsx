import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ClipboardPaste,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  FileUp,
  Grid,
  Image as ImageIcon,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  Navigation,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  Tag,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BlockDefinition,
  BlockLayoutPattern,
  Circle,
  MapAsset,
  MenuImageRecord,
  RoutePlan,
  SeatHitResult,
  SeatRect,
  VisitStatus,
} from '../types';
import {
  computeSeatRectInBlock,
  hitTestSeat,
  locateSeat,
  normalizeBlock,
  normalizeHall,
  normalizeSpaceKey,
  toHalfWidth,
} from '../core/seatLocator';
import { calcCirclePlannedSubtotal } from '../core/currencyCalc';

export type MapFilterMode = 'ALL' | 'UNVISITED' | 'POSTPONED' | 'S_PRIORITY';
export type MapVisualStyle = 'clean' | 'hybrid' | 'original';

interface MapTabProps {
  eventName: string;
  activeDay: number;
  highContrast: boolean;
  mapAssets: MapAsset[];
  activeMapAsset: MapAsset | null;
  blockDefinitions: BlockDefinition[];
  circles: Circle[];
  menuImages: MenuImageRecord[];
  activeRoutePlan: RoutePlan | null;
  selectedCircleId: string | null;
  selectedEmptySeat: SeatHitResult | null;
  manualAdjustCircle: Circle | null;
  focusTargetSpaceKey: string | null;
  isImportingClipboard?: boolean;
  onOneTapClipboardImport?: () => Promise<void>;
  onClearFocusTarget: () => void;
  onSelectMapAsset: (mapAssetId: string) => void;
  onSwitchDay: (dayIndex: number) => void;
  onToggleHighContrast: () => void;
  onSelectCircle: (circle: Circle | null) => void;
  onSelectEmptySeat: (seat: SeatHitResult | null) => void;
  onQuickPurchaseCircle: (circle: Circle) => Promise<void>;
  onUndoLastStatus: (() => Promise<void>) | null;
  lastUndoLabel?: string | null;
  onSaveBlockDefinition: (blockDef: BlockDefinition) => Promise<void>;
  onBulkSaveBlockDefinitions: (defs: BlockDefinition[]) => Promise<void>;
  onDeleteBlockDefinition: (blockId: string) => Promise<void>;
  onSaveManualAdjust: (
    circle: Circle,
    rect: { mapAssetId: string; x: number; y: number; w: number; h: number }
  ) => Promise<void>;
  onCancelManualAdjust: () => void;
  onJumpToPdfSettings: () => void;
}

const NEXT_CHAR_SEQUENCES = [
  'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワ',
  'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわ',
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  'abcdefghijklmnopqrstuvwxyz',
];

function incrementBlockChar(ch: string, step = 1): string {
  const clean = ch.trim();
  for (const seq of NEXT_CHAR_SEQUENCES) {
    const idx = seq.indexOf(clean);
    if (idx >= 0 && idx + step >= 0 && idx + step < seq.length) {
      return seq[idx + step];
    }
  }
  return clean;
}

function getCircleFillStyle(circle: Circle, highContrast: boolean): {
  fill: string;
  stroke: string;
  badgeBg: string;
  fillOpacity: number;
} {
  const fillOpacity = highContrast ? 0.65 : 0.5;
  if (circle.status === 'purchased') {
    return {
      fill: '#22c55e',
      stroke: highContrast ? '#86efac' : '#15803d',
      badgeBg: '#16a34a',
      fillOpacity,
    };
  }
  if (circle.status === 'postponed') {
    return {
      fill: '#a855f7',
      stroke: highContrast ? '#e9d5ff' : '#6b21a8',
      badgeBg: '#9333ea',
      fillOpacity,
    };
  }
  if (circle.status === 'sold_out' || circle.status === 'absent') {
    return {
      fill: '#64748b',
      stroke: highContrast ? '#cbd5e1' : '#334155',
      badgeBg: '#475569',
      fillOpacity,
    };
  }
  if (circle.priority === 'S') {
    return {
      fill: '#ef4444',
      stroke: highContrast ? '#fecaca' : '#b91c1c',
      badgeBg: '#dc2626',
      fillOpacity,
    };
  }
  if (circle.priority === 'A') {
    return {
      fill: '#2563eb',
      stroke: highContrast ? '#bfdbfe' : '#1d4ed8',
      badgeBg: '#2563eb',
      fillOpacity,
    };
  }
  return {
    fill: '#0284c7',
    stroke: highContrast ? '#bae6fd' : '#0369a1',
    badgeBg: '#0284c7',
    fillOpacity,
  };
}

interface CalloutLayoutItem {
  circle: Circle;
  anchorX: number;
  anchorY: number;
  cardX: number;
  cardY: number;
  cardW: number;
  cardH: number;
  routeNum?: number;
  plannedYen: number;
  hasMenuImg: boolean;
}

/**
 * CircleMap2 / Caico 風の引き出しサークル名カードが互いに重ならないよう反発配置する
 */
function computeCalloutLayouts(
  entries: Array<{ circle: Circle; rect: SeatRect }>,
  mapW: number,
  mapH: number,
  cardScale: number,
  routeOrderMap: Map<string, number>,
  imageSpaceKeys: Set<string>
): CalloutLayoutItem[] {
  if (entries.length === 0) return [];
  const cardW = 144 * cardScale;
  const cardH = 36 * cardScale;
  const pad = 5 * cardScale;

  const items: CalloutLayoutItem[] = entries.map(({ circle, rect }, idx) => {
    const ax = rect.cx * mapW;
    const ay = rect.cy * mapH;
    // 右端の壁なら左へ、左端の壁なら右へ、島なら少し斜め上または下へ初期オフセット
    const dirX = rect.cx > 0.86 ? -1 : rect.cx < 0.14 ? 1 : idx % 2 === 0 ? 1 : -1;
    const dirY = rect.cy < 0.24 ? 1 : -1;
    const initX =
      dirX > 0 ? ax + 14 * cardScale : ax - cardW - 14 * cardScale;
    const initY =
      dirY < 0 ? ay - cardH - 12 * cardScale : ay + 12 * cardScale;

    return {
      circle,
      anchorX: ax,
      anchorY: ay,
      cardX: Math.max(8, Math.min(mapW - cardW - 8, initX)),
      cardY: Math.max(8, Math.min(mapH - cardH - 8, initY)),
      cardW,
      cardH,
      routeNum:
        routeOrderMap.get(circle.spaceKey) ??
        routeOrderMap.get(normalizeSpaceKey(circle.spaceKey)),
      plannedYen: calcCirclePlannedSubtotal(circle),
      hasMenuImg: imageSpaceKeys.has(circle.spaceKey),
    };
  });

  // 簡易衝突解消ソルバー (最大14回反復)
  for (let iter = 0; iter < 14; iter++) {
    let moved = false;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        const overlapX =
          Math.min(a.cardX + a.cardW + pad, b.cardX + b.cardW + pad) -
          Math.max(a.cardX, b.cardX);
        const overlapY =
          Math.min(a.cardY + a.cardH + pad, b.cardY + b.cardH + pad) -
          Math.max(a.cardY, b.cardY);

        if (overlapX > 0 && overlapY > 0) {
          moved = true;
          if (overlapY <= overlapX) {
            const push = overlapY / 2 + 0.5;
            if (a.cardY <= b.cardY) {
              a.cardY -= push;
              b.cardY += push;
            } else {
              a.cardY += push;
              b.cardY -= push;
            }
          } else {
            const push = overlapX / 2 + 0.5;
            if (a.cardX <= b.cardX) {
              a.cardX -= push;
              b.cardX += push;
            } else {
              a.cardX += push;
              b.cardX -= push;
            }
          }
          a.cardX = Math.max(6, Math.min(mapW - cardW - 6, a.cardX));
          a.cardY = Math.max(6, Math.min(mapH - cardH - 6, a.cardY));
          b.cardX = Math.max(6, Math.min(mapW - cardW - 6, b.cardX));
          b.cardY = Math.max(6, Math.min(mapH - cardH - 6, b.cardY));
        }
      }
    }
    if (!moved) break;
  }

  return items;
}

export const MapTab: React.FC<MapTabProps> = ({
  eventName,
  activeDay,
  highContrast,
  mapAssets,
  activeMapAsset,
  blockDefinitions,
  circles,
  menuImages,
  activeRoutePlan,
  selectedCircleId,
  selectedEmptySeat,
  manualAdjustCircle,
  focusTargetSpaceKey,
  isImportingClipboard,
  onOneTapClipboardImport,
  onClearFocusTarget,
  onSelectMapAsset,
  onSwitchDay,
  onToggleHighContrast,
  onSelectCircle,
  onSelectEmptySeat,
  onQuickPurchaseCircle,
  onUndoLastStatus,
  lastUndoLabel,
  onSaveBlockDefinition,
  onBulkSaveBlockDefinitions,
  onDeleteBlockDefinition,
  onSaveManualAdjust,
  onCancelManualAdjust,
  onJumpToPdfSettings,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const svgOverlayRef = useRef<SVGSVGElement | null>(null);

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [filterMode, setFilterMode] = useState<MapFilterMode>('ALL');
  const [visualStyle, setVisualStyle] = useState<MapVisualStyle>(() => {
    const saved = localStorage.getItem('comiket_map_visual_style');
    return saved === 'original' || saved === 'hybrid' || saved === 'clean'
      ? saved
      : 'clean';
  });
  const [showRouteOverlay, setShowRouteOverlay] = useState(true);
  const [showPinMarkers, setShowPinMarkers] = useState(true);
  const [showCalloutCards, setShowCalloutCards] = useState(true);
  const [calibrationMode, setCalibrationMode] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [pulsingSpaceKey, setPulsingSpaceKey] = useState<string | null>(null);

  const [editingBlock, setEditingBlock] = useState<BlockDefinition | null>(null);
  const [dragDrawRect, setDragDrawRect] = useState<{
    startX: number;
    startY: number;
    currX: number;
    currY: number;
  } | null>(null);
  const [lastPitchX, setLastPitchX] = useState<number>(0.118);
  const [bulkBlocksNames, setBulkBlocksNames] = useState<string>('');

  const panStateRef = useRef<{
    isPanning: boolean;
    startClientX: number;
    startClientY: number;
    originOffsetX: number;
    originOffsetY: number;
    movedPx: number;
  } | null>(null);

  const pinchStateRef = useRef<{
    initialDistance: number;
    initialScale: number;
    midClientX: number;
    midClientY: number;
    initialOffsetX: number;
    initialOffsetY: number;
  } | null>(null);

  const mapW = activeMapAsset?.width || 1600;
  const mapH = activeMapAsset?.height || 1000;

  const changeVisualStyle = (next: MapVisualStyle) => {
    setVisualStyle(next);
    try {
      localStorage.setItem('comiket_map_visual_style', next);
    } catch {
      // ignore
    }
  };

  const fitMapToViewport = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || !activeMapAsset) return;
    const vw = vp.clientWidth;
    const vh = vp.clientHeight;
    if (vw <= 0 || vh <= 0) return;

    const fitScale =
      Math.min(vw / activeMapAsset.width, vh / activeMapAsset.height) * 0.96;
    const nextScale = Math.max(0.15, Math.min(3, fitScale));
    const nx = (vw - activeMapAsset.width * nextScale) / 2;
    const ny = (vh - activeMapAsset.height * nextScale) / 2;
    setScale(nextScale);
    setOffset({ x: nx, y: ny });
  }, [activeMapAsset]);

  useEffect(() => {
    if (focusTargetSpaceKey) return;
    const id = requestAnimationFrame(() => fitMapToViewport());
    return () => cancelAnimationFrame(id);
  }, [activeMapAsset?.id, fitMapToViewport, focusTargetSpaceKey]);

  const focusNormalizedPoint = useCallback(
    (normCx: number, normCy: number, targetZoomMultiplier = 2.4) => {
      const vp = viewportRef.current;
      if (!vp || !activeMapAsset) return;
      const vw = vp.clientWidth;
      const vh = vp.clientHeight;
      const baseFit = Math.min(vw / activeMapAsset.width, vh / activeMapAsset.height);
      const nextScale = Math.max(baseFit * targetZoomMultiplier, 0.5);
      const px = normCx * activeMapAsset.width;
      const py = normCy * activeMapAsset.height;
      setScale(nextScale);
      setOffset({
        x: vw / 2 - px * nextScale,
        y: vh / 2 - py * nextScale,
      });
    },
    [activeMapAsset]
  );

  const circleSeatMap = useMemo(() => {
    const result = new Map<string, SeatRect>();
    for (const c of circles) {
      if (c.manualRect) {
        const manual: SeatRect = {
          ...c.manualRect,
          cx: c.manualRect.x + c.manualRect.w / 2,
          cy: c.manualRect.y + c.manualRect.h / 2,
        };
        result.set(c.id, manual);
        result.set(c.spaceKey, manual);
        continue;
      }
      const seat = locateSeat(
        blockDefinitions,
        c.hall,
        c.block,
        c.spaceNo,
        c.spaceSide,
        activeMapAsset?.id
      );
      if (seat) {
        result.set(c.id, seat);
        result.set(c.spaceKey, seat);
      }
    }
    return result;
  }, [circles, blockDefinitions, activeMapAsset?.id]);

  useEffect(() => {
    if (!focusTargetSpaceKey) return;
    const targetCircle = circles.find(
      (c) =>
        c.id === focusTargetSpaceKey ||
        c.spaceKey === focusTargetSpaceKey ||
        normalizeSpaceKey(c.spaceKey) === normalizeSpaceKey(focusTargetSpaceKey)
    );
    if (!targetCircle) {
      onClearFocusTarget();
      return;
    }
    if (targetCircle.dayIndex !== activeDay) {
      onSwitchDay(targetCircle.dayIndex);
    }
    const seat =
      circleSeatMap.get(targetCircle.id) ?? circleSeatMap.get(targetCircle.spaceKey);
    if (seat) {
      const targetMapExists = mapAssets.some((m) => m.id === seat.mapAssetId);
      if (targetMapExists && activeMapAsset?.id !== seat.mapAssetId) {
        onSelectMapAsset(seat.mapAssetId);
        return;
      }
      requestAnimationFrame(() => {
        focusNormalizedPoint(seat.cx, seat.cy, 2.8);
      });
    }
    onSelectEmptySeat(null);
    onSelectCircle(targetCircle);
    setPulsingSpaceKey(targetCircle.spaceKey);
    onClearFocusTarget();
  }, [
    focusTargetSpaceKey,
    circles,
    activeDay,
    circleSeatMap,
    mapAssets,
    activeMapAsset?.id,
    onSwitchDay,
    onSelectMapAsset,
    focusNormalizedPoint,
    onSelectEmptySeat,
    onSelectCircle,
    onClearFocusTarget,
  ]);

  useEffect(() => {
    if (!pulsingSpaceKey) return;
    const timer = setTimeout(() => setPulsingSpaceKey(null), 3500);
    return () => clearTimeout(timer);
  }, [pulsingSpaceKey]);

  const dayCircles = useMemo(
    () => circles.filter((c) => c.dayIndex === activeDay),
    [circles, activeDay]
  );

  const visibleMappedCircles = useMemo(() => {
    if (!activeMapAsset) return [];
    return dayCircles
      .filter((c) => {
        if (filterMode === 'UNVISITED' && c.status !== 'unvisited') return false;
        if (filterMode === 'POSTPONED' && c.status !== 'postponed') return false;
        if (filterMode === 'S_PRIORITY' && c.priority !== 'S') return false;
        return true;
      })
      .map((c) => ({
        circle: c,
        rect: circleSeatMap.get(c.id) ?? circleSeatMap.get(c.spaceKey) ?? null,
      }))
      .filter(
        (entry): entry is { circle: Circle; rect: SeatRect } =>
          entry.rect !== null && entry.rect.mapAssetId === activeMapAsset.id
      );
  }, [dayCircles, filterMode, circleSeatMap, activeMapAsset]);

  const blocksOnActiveMap = useMemo(
    () =>
      activeMapAsset
        ? blockDefinitions.filter((b) => b.mapAssetId === activeMapAsset.id)
        : [],
    [blockDefinitions, activeMapAsset]
  );

  // ブロック 정의が存在しないカスタム取込画像の場合は自動で原本表示へフォールバック
  const effectiveVisualStyle: MapVisualStyle =
    blocksOnActiveMap.length === 0 ? 'original' : visualStyle;

  // 整理マップ用：お目当てサークルが含まれるブロック集合 ＆ ホール別ゾーン矩形
  const targetBlockPriorityMap = useMemo(() => {
    const m = new Map<string, 'S' | 'AB' | 'DONE'>();
    for (const { circle } of visibleMappedCircles) {
      const b = normalizeBlock(circle.block);
      const cur = m.get(b);
      if (circle.status !== 'purchased' && circle.priority === 'S') {
        m.set(b, 'S');
      } else if (circle.status !== 'purchased' && cur !== 'S') {
        m.set(b, 'AB');
      } else if (!cur) {
        m.set(b, 'DONE');
      }
    }
    return m;
  }, [visibleMappedCircles]);

  const hallZonesOnActiveMap = useMemo(() => {
    const byHall = new Map<
      string,
      { hall: string; minX: number; minY: number; maxX: number; maxY: number }
    >();
    // 島ブロックを基準にホールゾーンを算出（外周壁だけで全体覆うのを防ぐためまずislandを優先）
    const islands = blocksOnActiveMap.filter((b) => b.pattern === 'island_u_turn');
    const source = islands.length > 0 ? islands : blocksOnActiveMap;

    for (const blk of source) {
      const h = blk.hall || 'ホール';
      const ex = byHall.get(h);
      if (!ex) {
        byHall.set(h, {
          hall: h,
          minX: blk.x,
          minY: blk.y,
          maxX: blk.x + blk.w,
          maxY: blk.y + blk.h,
        });
      } else {
        ex.minX = Math.min(ex.minX, blk.x);
        ex.minY = Math.min(ex.minY, blk.y);
        ex.maxX = Math.max(ex.maxX, blk.x + blk.w);
        ex.maxY = Math.max(ex.maxY, blk.y + blk.h);
      }
    }
    return Array.from(byHall.values());
  }, [blocksOnActiveMap]);

  const routeOrderBySpaceKey = useMemo(() => {
    const m = new Map<string, number>();
    if (!activeRoutePlan) return m;
    activeRoutePlan.stops.forEach((s, idx) => {
      m.set(s.spaceKey, idx + 1);
      m.set(normalizeSpaceKey(s.spaceKey), idx + 1);
    });
    return m;
  }, [activeRoutePlan]);

  const imageSpaceKeySet = useMemo(() => {
    const s = new Set<string>();
    menuImages.forEach((img) => s.add(img.spaceKey));
    return s;
  }, [menuImages]);

  const cardScale = useMemo(
    () => Math.max(0.46, Math.min(1.25, 0.95 / Math.sqrt(scale))),
    [scale]
  );

  const calloutLayouts = useMemo(() => {
    if (!showCalloutCards || calibrationMode) return [];
    return computeCalloutLayouts(
      visibleMappedCircles,
      mapW,
      mapH,
      cardScale,
      routeOrderBySpaceKey,
      imageSpaceKeySet
    );
  }, [
    showCalloutCards,
    calibrationMode,
    visibleMappedCircles,
    mapW,
    mapH,
    cardScale,
    routeOrderBySpaceKey,
    imageSpaceKeySet,
  ]);

  const routeSegmentsOnActiveMap = useMemo(() => {
    if (!activeRoutePlan || !activeMapAsset) return [];
    const pts: Array<{ cx: number; cy: number; order: number; status: VisitStatus }> = [];

    activeRoutePlan.stops.forEach((stop, idx) => {
      const c = dayCircles.find(
        (item) =>
          item.spaceKey === stop.spaceKey ||
          normalizeSpaceKey(item.spaceKey) === normalizeSpaceKey(stop.spaceKey)
      );
      if (!c) return;
      const rect = circleSeatMap.get(c.id) ?? circleSeatMap.get(c.spaceKey);
      if (!rect || rect.mapAssetId !== activeMapAsset.id) return;
      pts.push({
        cx: rect.cx * mapW,
        cy: rect.cy * mapH,
        order: idx + 1,
        status: c.status,
      });
    });

    const segs: Array<{
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      completed: boolean;
    }> = [];
    for (let i = 0; i < pts.length - 1; i++) {
      segs.push({
        x1: pts[i].cx,
        y1: pts[i].cy,
        x2: pts[i + 1].cx,
        y2: pts[i + 1].cy,
        completed: pts[i].status === 'purchased',
      });
    }
    return segs;
  }, [activeRoutePlan, activeMapAsset, dayCircles, circleSeatMap, mapW, mapH]);

  const nextTargetCircle = useMemo(() => {
    if (activeRoutePlan) {
      for (const stop of activeRoutePlan.stops) {
        const c = dayCircles.find(
          (item) =>
            item.spaceKey === stop.spaceKey ||
            normalizeSpaceKey(item.spaceKey) === normalizeSpaceKey(stop.spaceKey)
        );
        if (c && c.status === 'unvisited') return c;
      }
    }
    const prioWeight = { S: 0, A: 1, B: 2 };
    const unvisited = dayCircles
      .filter((c) => c.status === 'unvisited')
      .sort((a, b) => prioWeight[a.priority] - prioWeight[b.priority]);
    return unvisited[0] ?? null;
  }, [activeRoutePlan, dayCircles]);

  const searchResults = useMemo(() => {
    const q = toHalfWidth(searchQuery).toLowerCase().replace(/-/g, '');
    if (!q) return [];

    return circles
      .filter((c) => {
        const padNo = String(c.spaceNo).padStart(2, '0');
        const spaceCompact = `${c.hall}${c.block}${c.spaceNo}${c.spaceSide}`.toLowerCase();
        const spacePadded = `${c.hall}${c.block}${padNo}${c.spaceSide}`.toLowerCase();
        const itemsText = c.items.map((i) => i.title).join(' ').toLowerCase();
        return (
          spaceCompact.includes(q) ||
          spacePadded.includes(q) ||
          c.circleName.toLowerCase().includes(q) ||
          c.authorName.toLowerCase().includes(q) ||
          itemsText.includes(q)
        );
      })
      .slice(0, 12);
  }, [circles, searchQuery]);

  const clientToNormalized = useCallback(
    (clientX: number, clientY: number): { nx: number; ny: number } | null => {
      const vp = viewportRef.current;
      if (!vp || !activeMapAsset) return null;
      const bounds = vp.getBoundingClientRect();
      const mapPxX = (clientX - bounds.left - offset.x) / scale;
      const mapPxY = (clientY - bounds.top - offset.y) / scale;
      return {
        nx: mapPxX / activeMapAsset.width,
        ny: mapPxY / activeMapAsset.height,
      };
    },
    [activeMapAsset, offset, scale]
  );

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      const vp = viewportRef.current;
      if (!vp) return;
      const bounds = vp.getBoundingClientRect();
      const cursorX = e.clientX - bounds.left;
      const cursorY = e.clientY - bounds.top;

      const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
      const nextScale = Math.max(0.15, Math.min(10, scale * factor));
      const ratio = nextScale / scale;

      setScale(nextScale);
      setOffset({
        x: cursorX - (cursorX - offset.x) * ratio,
        y: cursorY - (cursorY - offset.y) * ratio,
      });
    },
    [scale, offset]
  );

  const handleMapTap = useCallback(
    (clientX: number, clientY: number) => {
      if (!activeMapAsset) return;
      const pt = clientToNormalized(clientX, clientY);
      if (!pt) return;
      const { nx, ny } = pt;
      if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return;

      if (manualAdjustCircle) {
        const currentRect =
          circleSeatMap.get(manualAdjustCircle.id) ??
          circleSeatMap.get(manualAdjustCircle.spaceKey);
        const w = currentRect?.w ?? 0.016;
        const h = currentRect?.h ?? 0.014;
        void onSaveManualAdjust(manualAdjustCircle, {
          mapAssetId: activeMapAsset.id,
          x: Math.max(0, Math.min(1 - w, nx - w / 2)),
          y: Math.max(0, Math.min(1 - h, ny - h / 2)),
          w,
          h,
        });
        return;
      }

      if (calibrationMode) {
        for (let i = blocksOnActiveMap.length - 1; i >= 0; i--) {
          const b = blocksOnActiveMap[i];
          if (nx >= b.x && nx <= b.x + b.w && ny >= b.y && ny <= b.y + b.h) {
            setEditingBlock({ ...b });
            return;
          }
        }
        return;
      }

      // 0. 引き出し吹き出しカードへのタップ判定
      if (showCalloutCards) {
        const px = nx * mapW;
        const py = ny * mapH;
        for (let i = calloutLayouts.length - 1; i >= 0; i--) {
          const card = calloutLayouts[i];
          if (
            px >= card.cardX &&
            px <= card.cardX + card.cardW &&
            py >= card.cardY &&
            py <= card.cardY + card.cardH
          ) {
            onSelectEmptySeat(null);
            onSelectCircle(card.circle);
            return;
          }
        }
      }

      // 1. 登録済みサークル席矩形・ピンマーカーへのヒット判定
      const pinHitRadiusX = 16 / Math.max(0.4, Math.sqrt(scale)) / mapW;
      const pinHitRadiusY = 26 / Math.max(0.4, Math.sqrt(scale)) / mapH;
      for (let i = visibleMappedCircles.length - 1; i >= 0; i--) {
        const { circle, rect } = visibleMappedCircles[i];
        const inSeatBox =
          nx >= rect.x &&
          nx <= rect.x + rect.w &&
          ny >= rect.y &&
          ny <= rect.y + rect.h;
        const inPinMarker =
          showPinMarkers &&
          Math.abs(nx - rect.cx) <= pinHitRadiusX &&
          ny >= rect.cy - pinHitRadiusY * 1.4 &&
          ny <= rect.cy + pinHitRadiusY * 0.3;
        if (inSeatBox || inPinMarker) {
          onSelectEmptySeat(null);
          onSelectCircle(circle);
          return;
        }
      }

      // 2. ブロック定義からの逆引き hitTestSeat
      const hit = hitTestSeat(blockDefinitions, activeMapAsset.id, nx, ny);
      if (hit) {
        const matchedCircle = dayCircles.find(
          (c) =>
            normalizeBlock(c.block) === normalizeBlock(hit.block) &&
            c.spaceNo === hit.spaceNo &&
            (c.spaceSide === 'ab' || c.spaceSide === hit.spaceSide)
        );
        if (matchedCircle) {
          onSelectEmptySeat(null);
          onSelectCircle(matchedCircle);
        } else {
          onSelectCircle(null);
          onSelectEmptySeat(hit);
        }
        return;
      }

      onSelectCircle(null);
      onSelectEmptySeat(null);
    },
    [
      activeMapAsset,
      clientToNormalized,
      manualAdjustCircle,
      circleSeatMap,
      onSaveManualAdjust,
      calibrationMode,
      blocksOnActiveMap,
      showCalloutCards,
      calloutLayouts,
      mapW,
      mapH,
      scale,
      visibleMappedCircles,
      showPinMarkers,
      blockDefinitions,
      dayCircles,
      onSelectCircle,
      onSelectEmptySeat,
    ]
  );

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (calibrationMode && e.shiftKey === false && activeMapAsset) {
      const pt = clientToNormalized(e.clientX, e.clientY);
      if (pt && pt.nx >= 0 && pt.nx <= 1 && pt.ny >= 0 && pt.ny <= 1) {
        setDragDrawRect({
          startX: pt.nx,
          startY: pt.ny,
          currX: pt.nx,
          currY: pt.ny,
        });
        panStateRef.current = {
          isPanning: false,
          startClientX: e.clientX,
          startClientY: e.clientY,
          originOffsetX: offset.x,
          originOffsetY: offset.y,
          movedPx: 0,
        };
        return;
      }
    }

    panStateRef.current = {
      isPanning: true,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originOffsetX: offset.x,
      originOffsetY: offset.y,
      movedPx: 0,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    if (!pan) return;
    const dx = e.clientX - pan.startClientX;
    const dy = e.clientY - pan.startClientY;
    pan.movedPx = Math.hypot(dx, dy);

    if (dragDrawRect) {
      const pt = clientToNormalized(e.clientX, e.clientY);
      if (pt) {
        setDragDrawRect((prev) =>
          prev
            ? {
                ...prev,
                currX: Math.max(0, Math.min(1, pt.nx)),
                currY: Math.max(0, Math.min(1, pt.ny)),
              }
            : null
        );
      }
      return;
    }

    if (pan.isPanning) {
      setOffset({
        x: pan.originOffsetX + dx,
        y: pan.originOffsetY + dy,
      });
    }
  };

  const finalizeDragOrTap = (clientX: number, clientY: number) => {
    const pan = panStateRef.current;
    panStateRef.current = null;

    if (dragDrawRect && activeMapAsset) {
      const rx = Math.min(dragDrawRect.startX, dragDrawRect.currX);
      const ry = Math.min(dragDrawRect.startY, dragDrawRect.currY);
      const rw = Math.abs(dragDrawRect.currX - dragDrawRect.startX);
      const rh = Math.abs(dragDrawRect.currY - dragDrawRect.startY);
      setDragDrawRect(null);

      if (rw >= 0.01 && rh >= 0.01) {
        const isHorizontalWall = rw > rh * 2;
        const defaultHall = activeMapAsset.halls[0] || '東3';
        setEditingBlock({
          id: `blk_${Date.now()}`,
          mapAssetId: activeMapAsset.id,
          hall: defaultHall,
          block: isHorizontalWall ? 'ア' : 'ク',
          pattern: isHorizontalWall ? 'wall_horizontal' : 'island_u_turn',
          x: Number(rx.toFixed(4)),
          y: Number(ry.toFixed(4)),
          w: Number(rw.toFixed(4)),
          h: Number(rh.toFixed(4)),
          startNo: 1,
          endNo: isHorizontalWall ? 30 : 60,
          reverseOrder: false,
          splitGapRatio: isHorizontalWall ? 0 : 0.08,
          splitIndex: isHorizontalWall ? undefined : 15,
        });
        return;
      }
    }

    if (pan && pan.movedPx < 8) {
      handleMapTap(clientX, clientY);
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const vp = viewportRef.current;
      const bounds = vp?.getBoundingClientRect();
      const midX = (t1.clientX + t2.clientX) / 2 - (bounds?.left ?? 0);
      const midY = (t1.clientY + t2.clientY) / 2 - (bounds?.top ?? 0);

      pinchStateRef.current = {
        initialDistance: Math.max(10, dist),
        initialScale: scale,
        midClientX: midX,
        midClientY: midY,
        initialOffsetX: offset.x,
        initialOffsetY: offset.y,
      };
      panStateRef.current = null;
      setDragDrawRect(null);
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      if (calibrationMode && activeMapAsset) {
        const pt = clientToNormalized(t.clientX, t.clientY);
        if (pt && pt.nx >= 0 && pt.nx <= 1 && pt.ny >= 0 && pt.ny <= 1) {
          setDragDrawRect({
            startX: pt.nx,
            startY: pt.ny,
            currX: pt.nx,
            currY: pt.ny,
          });
        }
      }
      panStateRef.current = {
        isPanning: !calibrationMode,
        startClientX: t.clientX,
        startClientY: t.clientY,
        originOffsetX: offset.x,
        originOffsetY: offset.y,
        movedPx: 0,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStateRef.current) {
      const p = pinchStateRef.current;
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const nextScale = Math.max(
        0.15,
        Math.min(10, p.initialScale * (dist / p.initialDistance))
      );
      const ratio = nextScale / p.initialScale;

      setScale(nextScale);
      setOffset({
        x: p.midClientX - (p.midClientX - p.initialOffsetX) * ratio,
        y: p.midClientY - (p.midClientY - p.initialOffsetY) * ratio,
      });
      return;
    }

    if (e.touches.length === 1 && panStateRef.current) {
      const t = e.touches[0];
      const pan = panStateRef.current;
      const dx = t.clientX - pan.startClientX;
      const dy = t.clientY - pan.startClientY;
      pan.movedPx = Math.hypot(dx, dy);

      if (dragDrawRect) {
        const pt = clientToNormalized(t.clientX, t.clientY);
        if (pt) {
          setDragDrawRect((prev) =>
            prev
              ? {
                  ...prev,
                  currX: Math.max(0, Math.min(1, pt.nx)),
                  currY: Math.max(0, Math.min(1, pt.ny)),
                }
              : null
          );
        }
        return;
      }

      if (pan.isPanning) {
        setOffset({
          x: pan.originOffsetX + dx,
          y: pan.originOffsetY + dy,
        });
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pinchStateRef.current) {
      if (e.touches.length < 2) {
        pinchStateRef.current = null;
      }
      return;
    }
    const changed = e.changedTouches[0];
    if (changed) {
      finalizeDragOrTap(changed.clientX, changed.clientY);
    }
  };

  // 現在表示中の見やすいマップ＋ルート＋吹き出しカードを1枚のPNG画像として書き出し保存（CircleMap2 / 巡回ルートメーカー風）
  const handleExportMapImage = async () => {
    if (!activeMapAsset || !svgOverlayRef.current || exportingPng) return;
    setExportingPng(true);
    try {
      const outW = 2400;
      const outH = Math.round((mapH / mapW) * outW);
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = highContrast ? '#09090b' : '#f8fafc';
      ctx.fillRect(0, 0, outW, outH);

      if (effectiveVisualStyle !== 'clean') {
        const bgImg = await new Promise<HTMLImageElement>((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = reject;
          im.src = activeMapAsset.imageDataUrl;
        });
        ctx.save();
        ctx.globalAlpha = effectiveVisualStyle === 'hybrid' ? 0.32 : 1;
        ctx.drawImage(bgImg, 0, 0, outW, outH);
        ctx.restore();
      }

      const svgClone = svgOverlayRef.current.cloneNode(true) as SVGSVGElement;
      svgClone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      svgClone.setAttribute('width', String(outW));
      svgClone.setAttribute('height', String(outH));
      const svgXml = new XMLSerializer().serializeToString(svgClone);
      const svgUrl =
        'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgXml);

      const overlayImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = svgUrl;
      });
      ctx.drawImage(overlayImg, 0, 0, outW, outH);

      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = `${eventName}_${activeDay}日目_${activeMapAsset.hallGroup}_巡回マップ.png`;
      a.click();
    } finally {
      setExportingPng(false);
    }
  };

  const applyBlockPreset = (
    presetType: 'island60' | 'island48' | 'island56' | 'wallH' | 'wallV'
  ) => {
    if (!editingBlock) return;
    if (presetType === 'island60') {
      setEditingBlock({
        ...editingBlock,
        pattern: 'island_u_turn',
        startNo: 1,
        endNo: 60,
        splitGapRatio: 0.08,
        splitIndex: 15,
        rowSegments: undefined,
      });
    } else if (presetType === 'island48') {
      setEditingBlock({
        ...editingBlock,
        pattern: 'island_u_turn',
        startNo: 1,
        endNo: 48,
        splitGapRatio: 0.08,
        splitIndex: 12,
        rowSegments: undefined,
      });
    } else if (presetType === 'island56') {
      setEditingBlock({
        ...editingBlock,
        pattern: 'island_u_turn',
        startNo: 1,
        endNo: 56,
        splitGapRatio: 0.07,
        splitIndex: 14,
        rowSegments: undefined,
      });
    } else if (presetType === 'wallH') {
      setEditingBlock({
        ...editingBlock,
        pattern: 'wall_horizontal',
        splitGapRatio: 0,
        splitIndex: undefined,
        rowSegments: undefined,
      });
    } else {
      setEditingBlock({
        ...editingBlock,
        pattern: 'wall_vertical',
        splitGapRatio: 0,
        splitIndex: undefined,
        rowSegments: undefined,
      });
    }
  };

  const duplicateEditingBlock = async (direction: 1 | -1) => {
    if (!editingBlock) return;
    await onSaveBlockDefinition(editingBlock);
    const pitch =
      lastPitchX > 0.01 ? lastPitchX : Number((editingBlock.w * 1.55).toFixed(4));
    const nextX = Math.max(
      0,
      Math.min(1 - editingBlock.w, editingBlock.x + direction * pitch)
    );
    const nextBlockChar = incrementBlockChar(
      editingBlock.block,
      direction > 0 ? -1 : 1
    );
    const cloned: BlockDefinition = {
      ...editingBlock,
      id: `blk_${Date.now()}`,
      x: Number(nextX.toFixed(4)),
      block: nextBlockChar,
    };
    await onSaveBlockDefinition(cloned);
    setEditingBlock(cloned);
  };

  const handleBulkGenerateBlocks = async () => {
    if (!editingBlock || !bulkBlocksNames.trim()) return;
    const names = bulkBlocksNames
      .split(/[,、\s]+/)
      .map((s) => normalizeBlock(s))
      .filter(Boolean);
    if (names.length === 0) return;

    const pitch = lastPitchX > 0.005 ? lastPitchX : editingBlock.w * 1.5;
    const created: BlockDefinition[] = names.map((bName, idx) => ({
      ...editingBlock,
      id: idx === 0 ? editingBlock.id : `blk_${Date.now()}_${idx}`,
      block: bName,
      x: Number(
        Math.max(0, Math.min(1 - editingBlock.w, editingBlock.x + idx * pitch)).toFixed(
          4
        )
      ),
    }));

    await onBulkSaveBlockDefinitions(created);
    setBulkBlocksNames('');
    setEditingBlock(created[created.length - 1]);
  };

  const otherMapDaySummary = useMemo(() => {
    const countsByMap = new Map<string, number>();
    let trulyUnplaced = 0;
    for (const c of dayCircles) {
      const r = circleSeatMap.get(c.id) ?? circleSeatMap.get(c.spaceKey);
      if (!r) {
        trulyUnplaced++;
      } else if (activeMapAsset && r.mapAssetId !== activeMapAsset.id) {
        countsByMap.set(r.mapAssetId, (countsByMap.get(r.mapAssetId) ?? 0) + 1);
      }
    }
    return { countsByMap, trulyUnplaced };
  }, [dayCircles, circleSeatMap, activeMapAsset]);

  return (
    <div className="relative flex h-full flex-col overflow-hidden select-none">
      {/* 上部コントロールバー */}
      <div className="hc-surface z-20 border-b border-slate-800 bg-slate-900/95 px-3 py-2 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          {/* ホールマップ選択 */}
          <div className="flex items-center gap-1">
            <Layers className="h-4 w-4 text-sky-400" />
            <select
              value={activeMapAsset?.id ?? ''}
              onChange={(e) => onSelectMapAsset(e.target.value)}
              className="max-w-[10.5rem] truncate rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs font-bold text-white sm:max-w-[15rem]"
            >
              {mapAssets.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onJumpToPdfSettings}
              title="PDF/画像マップの追加・管理"
              className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-sky-300 hover:bg-slate-700"
            >
              <FileUp className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* 見やすいマップ 3モード切替スイッチ（整理マップ / 重ね合わせ / 取り込み原本） */}
          <div className="flex items-center rounded-xl border border-slate-700 bg-slate-950 p-0.5 text-[11px] font-extrabold">
            <button
              type="button"
              onClick={() => changeVisualStyle('clean')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition ${
                effectiveVisualStyle === 'clean'
                  ? 'bg-emerald-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
              title="ノイズのないスッキリしたデジタル整理マップで表示"
            >
              <Sparkles className="h-3 w-3" />
              整理マップ
            </button>
            <button
              type="button"
              onClick={() => changeVisualStyle('hybrid')}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 transition ${
                effectiveVisualStyle === 'hybrid'
                  ? 'bg-sky-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
              title="取り込んだ元画像を薄く敷いて上に整理ブロックとカードを表示"
            >
              重ね表示
            </button>
            <button
              type="button"
              onClick={() => changeVisualStyle('original')}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 transition ${
                effectiveVisualStyle === 'original'
                  ? 'bg-amber-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
              title="取り込んだPDF/画像をそのまま表示"
            >
              <ImageIcon className="h-3 w-3" />
              原本画像
            </button>
          </div>

          {/* オフライン横断検索 */}
          <div className="relative min-w-[10rem] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="検索（ク12a / サークル名 / 新刊名）"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-7 text-xs text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            {searchFocused && searchQuery.trim() && (
              <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-1 shadow-2xl">
                {searchResults.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-slate-400">
                    一致する登録サークルがありません
                  </div>
                ) : (
                  searchResults.map((c) => {
                    const hasSeat =
                      circleSeatMap.has(c.id) || circleSeatMap.has(c.spaceKey);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setSearchQuery('');
                          setSearchFocused(false);
                          if (c.dayIndex !== activeDay) {
                            onSwitchDay(c.dayIndex);
                          }
                          const seat =
                            circleSeatMap.get(c.id) ?? circleSeatMap.get(c.spaceKey);
                          if (seat) {
                            if (activeMapAsset?.id !== seat.mapAssetId) {
                              onSelectMapAsset(seat.mapAssetId);
                            }
                            setTimeout(() => {
                              focusNormalizedPoint(seat.cx, seat.cy, 2.6);
                            }, 80);
                          }
                          onSelectCircle(c);
                          setPulsingSpaceKey(c.spaceKey);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-slate-800"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-white">
                            <span className="mr-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-sky-300">
                              {c.dayIndex}日目 {c.hall} {c.block}-
                              {String(c.spaceNo).padStart(2, '0')}
                              {c.spaceSide}
                            </span>
                            {c.circleName}
                          </div>
                          <div className="truncate text-[11px] text-slate-400">
                            {c.authorName}
                            {c.items.length > 0 &&
                              ` / ${c.items.map((i) => i.title).join(', ')}`}
                          </div>
                        </div>
                        <span
                          className={`flex-none rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            hasSeat
                              ? 'bg-emerald-950 text-emerald-300'
                              : 'bg-amber-950 text-amber-300'
                          }`}
                        >
                          {hasSeat ? '席へズーム' : '未配置'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

        {/* 2段目: フィルタ & 吹き出しカード・ピン・ルート切替 & ブロック設定 */}
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'ALL', label: '全件' },
                { id: 'UNVISITED', label: '未訪問' },
                { id: 'POSTPONED', label: '後回し' },
                { id: 'S_PRIORITY', label: 'S優先' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterMode(f.id)}
                className={`rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                  filterMode === f.id
                    ? 'bg-sky-500 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {f.label}
              </button>
            ))}

            {Array.from(otherMapDaySummary.countsByMap.entries()).map(
              ([mId, cnt]) => {
                const targetMap = mapAssets.find((m) => m.id === mId);
                if (!targetMap) return null;
                return (
                  <button
                    key={mId}
                    type="button"
                    onClick={() => onSelectMapAsset(mId)}
                    className="ml-0.5 inline-flex items-center gap-1 rounded-lg bg-sky-900/70 px-2 py-0.5 text-[10px] font-bold text-sky-200 hover:bg-sky-800"
                  >
                    <MapPin className="h-3 w-3" />
                    {targetMap.hallGroup}に{cnt}件(切替)
                  </button>
                );
              }
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setShowCalloutCards((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold ${
                showCalloutCards
                  ? 'border border-emerald-500/40 bg-emerald-500/20 text-emerald-200'
                  : 'bg-slate-800 text-slate-400'
              }`}
              title="CircleMap2風の引き出しサークル名カード表示切替"
            >
              <Tag className="h-3.5 w-3.5" />
              名札カード
            </button>

            <button
              type="button"
              onClick={() => setShowPinMarkers((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold ${
                showPinMarkers
                  ? 'border border-rose-500/40 bg-rose-500/20 text-rose-200'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              <MapPin className="h-3.5 w-3.5" />
              ピン
            </button>

            <button
              type="button"
              onClick={() => setShowRouteOverlay((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold ${
                showRouteOverlay
                  ? 'border border-amber-500/40 bg-amber-500/20 text-amber-300'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {showRouteOverlay ? (
                <Eye className="h-3.5 w-3.5" />
              ) : (
                <EyeOff className="h-3.5 w-3.5" />
              )}
              ルート
            </button>

            <button
              type="button"
              onClick={() => {
                setCalibrationMode((v) => !v);
                setEditingBlock(null);
                onSelectCircle(null);
                onSelectEmptySeat(null);
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold ${
                calibrationMode
                  ? 'bg-cyan-400 text-slate-950 shadow'
                  : 'bg-slate-800 text-cyan-300 hover:bg-slate-700'
              }`}
            >
              <Grid className="h-3.5 w-3.5" />
              枠調整
            </button>

            <button
              type="button"
              onClick={onToggleHighContrast}
              title="屋外向け高コントラスト切替"
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold ${
                highContrast
                  ? 'bg-yellow-400 text-black'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <Sun className="h-3.5 w-3.5" />
              HC
            </button>
          </div>
        </div>
      </div>

      {/* 手動微調整バナー */}
      {manualAdjustCircle && (
        <div className="z-20 flex items-center justify-between bg-teal-600 px-3 py-2 text-xs font-bold text-white shadow">
          <div className="flex items-center gap-2">
            <Crosshair className="h-4 w-4 animate-pulse" />
            <span>
              「{manualAdjustCircle.circleName}（{manualAdjustCircle.block}-
              {manualAdjustCircle.spaceNo}
              {manualAdjustCircle.spaceSide}）」の刺したい席をタップしてください
            </span>
          </div>
          <button
            type="button"
            onClick={onCancelManualAdjust}
            className="rounded bg-black/30 px-2.5 py-1 text-xs hover:bg-black/50"
          >
            キャンセル
          </button>
        </div>
      )}

      {/* キャリブレーションモード案内バナー */}
      {calibrationMode && (
        <div className="z-20 flex flex-wrap items-center justify-between gap-2 border-b border-cyan-700 bg-cyan-950/95 px-3 py-1.5 text-xs text-cyan-100">
          <span>
            <strong>ブロック枠設定モード：</strong>
            取り込んだ画像上で島や壁をドラッグして枠を引くと、その枠定義から「整理マップ」も自動生成されます（現在{' '}
            {blocksOnActiveMap.length}枠）
          </span>
          <button
            type="button"
            onClick={() => {
              setCalibrationMode(false);
              setEditingBlock(null);
            }}
            className="rounded bg-cyan-400 px-2.5 py-0.5 font-bold text-slate-950"
          >
            完了
          </button>
        </div>
      )}

      {/* メインマップビューポート */}
      <div
        ref={viewportRef}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={(e) => finalizeDragOrTap(e.clientX, e.clientY)}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={{ touchAction: 'none' }}
        className={`relative flex-1 overflow-hidden ${
          highContrast ? 'bg-black' : 'bg-slate-900'
        } ${
          calibrationMode || manualAdjustCircle
            ? 'cursor-crosshair'
            : 'cursor-grab active:cursor-grabbing'
        }`}
      >
        {activeMapAsset ? (
          <div
            style={{
              width: `${mapW}px`,
              height: `${mapH}px`,
              transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
              transformOrigin: '0 0',
            }}
            className={`relative rounded-lg shadow-2xl will-change-transform ${
              highContrast ? 'bg-zinc-950' : 'bg-slate-50'
            }`}
          >
            {/* 取り込み元マップ画像（整理マップモード時は非表示、重ね表示モード時は透過32%） */}
            {effectiveVisualStyle !== 'clean' && (
              <img
                src={activeMapAsset.imageDataUrl}
                alt={activeMapAsset.name}
                draggable={false}
                style={{
                  opacity: effectiveVisualStyle === 'hybrid' ? 0.32 : 1,
                }}
                className="pointer-events-none block h-full w-full select-none"
              />
            )}

            {/* SVG オーバーレイ（見やすい整理マップ図 ＋ ルート線 ＋ 席マス直塗り ＋ ピン ＋ 吹き出し名札カード） */}
            <svg
              ref={svgOverlayRef}
              viewBox={`0 0 ${mapW} ${mapH}`}
              width={mapW}
              height={mapH}
              className="pointer-events-none absolute inset-0"
            >
              <defs>
                <marker
                  id="route-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="5.5"
                  markerHeight="5.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#f59e0b" />
                </marker>
                <marker
                  id="route-arrow-done"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#22c55e" />
                </marker>
                <filter id="card-shadow" x="-10%" y="-10%" width="120%" height="130%">
                  <feDropShadow
                    dx="0"
                    dy="2"
                    stdDeviation="2.5"
                    floodColor="#0f172a"
                    floodOpacity="0.32"
                  />
                </filter>
              </defs>

              {/* 0. 整理マップ / 重ね表示モード用：スッキリ見やすいデジタル会場図レイヤー */}
              {effectiveVisualStyle !== 'original' && (
                <g>
                  {effectiveVisualStyle === 'clean' && (
                    <rect
                      x={12}
                      y={12}
                      width={mapW - 24}
                      height={mapH - 24}
                      rx={18}
                      fill={highContrast ? '#09090b' : '#f8fafc'}
                      stroke={highContrast ? '#52525b' : '#cbd5e1'}
                      strokeWidth={3}
                    />
                  )}

                  {/* ホール別ゾーン枠＆特大ホール看板 */}
                  {hallZonesOnActiveMap.map((hz, idx) => {
                    const padX = mapW * 0.018;
                    const padTop = mapH * 0.055;
                    const padBot = mapH * 0.025;
                    const zx = Math.max(20, hz.minX * mapW - padX);
                    const zy = Math.max(20, hz.minY * mapH - padTop);
                    const zw = Math.min(mapW - 40, (hz.maxX - hz.minX) * mapW + padX * 2);
                    const zh = Math.min(
                      mapH - 40,
                      (hz.maxY - hz.minY) * mapH + padTop + padBot
                    );
                    const zonePalette = highContrast
                      ? { bg: '#18181b', border: '#52525b', badge: '#27272a', text: '#ffffff' }
                      : idx % 3 === 0
                        ? { bg: '#f1f5f9', border: '#cbd5e1', badge: '#0f172a', text: '#ffffff' }
                        : idx % 3 === 1
                          ? { bg: '#eff6ff', border: '#bfdbfe', badge: '#1e3a8a', text: '#ffffff' }
                          : { bg: '#f0fdf4', border: '#bbf7d0', badge: '#14532d', text: '#ffffff' };

                    return (
                      <g key={`zone_${hz.hall}`}>
                        <rect
                          x={zx}
                          y={zy}
                          width={zw}
                          height={zh}
                          rx={14}
                          fill={zonePalette.bg}
                          fillOpacity={effectiveVisualStyle === 'hybrid' ? 0.35 : 0.72}
                          stroke={zonePalette.border}
                          strokeWidth={2}
                          strokeDasharray="8 6"
                        />
                        <rect
                          x={zx + zw / 2 - 58}
                          y={Math.max(16, zy - 14)}
                          width={116}
                          height={30}
                          rx={15}
                          fill={zonePalette.badge}
                        />
                        <text
                          x={zx + zw / 2}
                          y={Math.max(16, zy - 14) + 20.5}
                          fontSize={16.5}
                          fontWeight="900"
                          fill={zonePalette.text}
                          textAnchor="middle"
                        >
                          {hz.hall}ホール
                        </text>
                      </g>
                    );
                  })}

                  {/* 各島・各壁のクリーンデジタルブロック描画 */}
                  {blocksOnActiveMap.map((blk) => {
                    const normB = normalizeBlock(blk.block);
                    const targetPrio = targetBlockPriorityMap.get(normB);
                    const hasTarget = Boolean(targetPrio);
                    const bx = blk.x * mapW;
                    const by = blk.y * mapH;
                    const bw = blk.w * mapW;
                    const bh = blk.h * mapH;

                    const blockFill = highContrast
                      ? hasTarget
                        ? '#27272a'
                        : '#18181b'
                      : targetPrio === 'S'
                        ? '#fff1f2'
                        : targetPrio === 'AB'
                          ? '#eff6ff'
                          : '#ffffff';
                    const blockStroke = highContrast
                      ? hasTarget
                        ? '#facc15'
                        : '#52525b'
                      : targetPrio === 'S'
                        ? '#fb7185'
                        : targetPrio === 'AB'
                          ? '#38bdf8'
                          : '#cbd5e1';

                    // セグメント単位または全体枠を描画
                    const segmentRects =
                      blk.pattern === 'island_u_turn' &&
                      blk.rowSegments &&
                      blk.rowSegments.length > 0
                        ? blk.rowSegments.map((seg, sIdx) => (
                            <rect
                              key={`${blk.id}_seg_${sIdx}`}
                              x={bx}
                              y={seg.y * mapH}
                              width={bw}
                              height={seg.h * mapH}
                              rx={3}
                              fill={blockFill}
                              fillOpacity={effectiveVisualStyle === 'hybrid' ? 0.65 : 1}
                              stroke={blockStroke}
                              strokeWidth={hasTarget ? 2 : 1.2}
                            />
                          ))
                        : (
                            <rect
                              x={bx}
                              y={by}
                              width={bw}
                              height={bh}
                              rx={3}
                              fill={blockFill}
                              fillOpacity={effectiveVisualStyle === 'hybrid' ? 0.65 : 1}
                              stroke={blockStroke}
                              strokeWidth={hasTarget ? 2 : 1.2}
                            />
                          );

                    // お目当てがある島、または拡大時(scale >= 1.8)のみ席の区切り細線と端番号を表示（引きではスッキリ！）
                    const showFineGrid = hasTarget || scale >= 1.85;
                    const fineCells: React.ReactNode[] = [];
                    if (showFineGrid) {
                      for (let no = blk.startNo; no <= blk.endNo; no++) {
                        const r = computeSeatRectInBlock(blk, no, 'ab');
                        if (!r) continue;
                        const cx = r.x * mapW;
                        const cy = r.y * mapH;
                        const cw = r.w * mapW;
                        const ch = r.h * mapH;
                        const isMilestoneNo =
                          scale >= 2.6 ||
                          no === blk.startNo ||
                          no === blk.endNo ||
                          no === Math.ceil((blk.startNo + blk.endNo) / 2);

                        fineCells.push(
                          <g key={`${blk.id}_f_${no}`}>
                            <rect
                              x={cx}
                              y={cy}
                              width={cw}
                              height={ch}
                              fill="none"
                              stroke={highContrast ? '#3f3f46' : '#e2e8f0'}
                              strokeWidth={0.75}
                            />
                            {isMilestoneNo && Math.min(cw, ch) >= 5.5 && (
                              <text
                                x={cx + cw / 2}
                                y={cy + ch / 2 + Math.min(cw, ch) * 0.28}
                                fontSize={Math.min(8.5, Math.min(cw, ch) * 0.68)}
                                fontWeight="700"
                                fill={highContrast ? '#a1a1aa' : '#64748b'}
                                textAnchor="middle"
                              >
                                {no}
                              </text>
                            )}
                          </g>
                        );
                      }
                    }

                    // ブロック文字ラベルの位置（中央通路ギャップ位置またはブロック中央）
                    let labelCenterY = by + bh / 2;
                    if (blk.rowSegments && blk.rowSegments.length >= 2) {
                      const midIdx = Math.floor(blk.rowSegments.length / 2) - 1;
                      const upper = blk.rowSegments[midIdx];
                      const lower = blk.rowSegments[midIdx + 1];
                      labelCenterY = ((upper.y + upper.h + lower.y) / 2) * mapH;
                    }
                    const labelCenterX = bx + bw / 2;
                    const badgeSize = hasTarget
                      ? Math.max(18, Math.min(25, bw * 1.15))
                      : Math.max(14, Math.min(20, bw * 0.95));

                    return (
                      <g key={`clean_${blk.id}`}>
                        {segmentRects}
                        {fineCells}
                        {blk.pattern === 'island_u_turn' ? (
                          <g>
                            {hasTarget && (
                              <rect
                                x={labelCenterX - badgeSize * 0.62}
                                y={labelCenterY - badgeSize * 0.56}
                                width={badgeSize * 1.24}
                                height={badgeSize * 1.12}
                                rx={5}
                                fill={
                                  targetPrio === 'S'
                                    ? '#e11d48'
                                    : targetPrio === 'AB'
                                      ? '#0284c7'
                                      : '#16a34a'
                                }
                              />
                            )}
                            <text
                              x={labelCenterX}
                              y={labelCenterY + badgeSize * 0.34}
                              fontSize={badgeSize * 0.85}
                              fontWeight="900"
                              fill={
                                hasTarget
                                  ? '#ffffff'
                                  : highContrast
                                    ? '#d4d4d8'
                                    : '#334155'
                              }
                              textAnchor="middle"
                            >
                              {blk.block}
                            </text>
                          </g>
                        ) : (
                          // 壁ラベル
                          hasTarget && (
                            <text
                              x={labelCenterX}
                              y={Math.max(14, by - 4)}
                              fontSize={12}
                              fontWeight="900"
                              fill={highContrast ? '#facc15' : '#dc2626'}
                              textAnchor="middle"
                            >
                              壁 {blk.block} ({blk.startNo}-{blk.endNo})
                            </text>
                          )
                        )}
                      </g>
                    );
                  })}
                </g>
              )}

              {/* 1. キャリブレーションモード時のブロック定義枠＆全席グリッドプレビュー */}
              {calibrationMode &&
                blocksOnActiveMap.map((blk) => {
                  const isSelected = editingBlock?.id === blk.id;
                  const bx = blk.x * mapW;
                  const by = blk.y * mapH;
                  const bw = blk.w * mapW;
                  const bh = blk.h * mapH;

                  const seatCells: React.ReactNode[] = [];
                  for (let no = blk.startNo; no <= blk.endNo; no++) {
                    const r = computeSeatRectInBlock(blk, no, 'ab');
                    if (!r) continue;
                    seatCells.push(
                      <rect
                        key={`${blk.id}_${no}`}
                        x={r.x * mapW}
                        y={r.y * mapH}
                        width={r.w * mapW}
                        height={r.h * mapH}
                        fill="none"
                        stroke={isSelected ? '#22d3ee' : '#0284c7'}
                        strokeWidth={isSelected ? 1.2 : 0.8}
                        strokeOpacity={0.65}
                      />
                    );
                  }

                  return (
                    <g key={blk.id}>
                      <rect
                        x={bx}
                        y={by}
                        width={bw}
                        height={bh}
                        fill={isSelected ? '#06b6d4' : '#0ea5e9'}
                        fillOpacity={isSelected ? 0.18 : 0.08}
                        stroke={isSelected ? '#facc15' : '#0284c7'}
                        strokeWidth={isSelected ? 3 : 2}
                      />
                      {seatCells}
                      <rect
                        x={bx}
                        y={Math.max(0, by - 22)}
                        width={Math.max(54, bw)}
                        height={20}
                        rx={4}
                        fill={isSelected ? '#facc15' : '#0369a1'}
                      />
                      <text
                        x={bx + Math.max(54, bw) / 2}
                        y={Math.max(14, by - 8)}
                        fontSize={12}
                        fontWeight="900"
                        fill={isSelected ? '#0f172a' : '#ffffff'}
                        textAnchor="middle"
                      >
                        {blk.hall} {blk.block} ({blk.startNo}-{blk.endNo})
                      </text>
                    </g>
                  );
                })}

              {dragDrawRect && (
                <rect
                  x={Math.min(dragDrawRect.startX, dragDrawRect.currX) * mapW}
                  y={Math.min(dragDrawRect.startY, dragDrawRect.currY) * mapH}
                  width={Math.abs(dragDrawRect.currX - dragDrawRect.startX) * mapW}
                  height={Math.abs(dragDrawRect.currY - dragDrawRect.startY) * mapH}
                  fill="#22d3ee"
                  fillOpacity={0.25}
                  stroke="#06b6d4"
                  strokeWidth={2.5}
                  strokeDasharray="6 4"
                />
              )}

              {/* 2. アクティブルートの破線＋矢印接続 */}
              {showRouteOverlay &&
                routeSegmentsOnActiveMap.map((seg, idx) => (
                  <line
                    key={`rseg_${idx}`}
                    x1={seg.x1}
                    y1={seg.y1}
                    x2={seg.x2}
                    y2={seg.y2}
                    stroke={seg.completed ? '#22c55e' : '#f59e0b'}
                    strokeWidth={highContrast ? 3.8 : 2.8}
                    strokeDasharray="9 6"
                    strokeOpacity={0.95}
                    markerEnd={
                      seg.completed ? 'url(#route-arrow-done)' : 'url(#route-arrow)'
                    }
                  />
                ))}

              {/* 3. 登録済みサークルの席マス直塗り ＋ ピンマーカー */}
              {visibleMappedCircles.map(({ circle, rect }) => {
                const style = getCircleFillStyle(circle, highContrast);
                const rx = rect.x * mapW;
                const ry = rect.y * mapH;
                const rw = rect.w * mapW;
                const rh = rect.h * mapH;
                const cx = rect.cx * mapW;
                const cy = rect.cy * mapH;
                const isSelected = selectedCircleId === circle.id;
                const isPulsing = pulsingSpaceKey === circle.spaceKey;
                const routeNum =
                  routeOrderBySpaceKey.get(circle.spaceKey) ??
                  routeOrderBySpaceKey.get(normalizeSpaceKey(circle.spaceKey));

                const badgeR = Math.max(5.5, Math.min(9.5, Math.min(rw, rh) * 0.45));
                const pinScale = Math.max(0.38, Math.min(1.4, 1.02 / Math.sqrt(scale)));
                const pinLabel =
                  routeNum !== undefined
                    ? `${routeNum}`
                    : `${circle.block}${circle.spaceNo}`;

                return (
                  <g key={circle.id}>
                    {isPulsing && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={Math.max(20, rw * 2)}
                        fill="none"
                        stroke="#facc15"
                        strokeWidth={4}
                      />
                    )}
                    <rect
                      x={rx}
                      y={ry}
                      width={rw}
                      height={rh}
                      fill={style.fill}
                      fillOpacity={
                        effectiveVisualStyle === 'clean' ? 0.85 : style.fillOpacity
                      }
                      stroke={isSelected ? '#facc15' : style.stroke}
                      strokeWidth={isSelected ? 2.8 : highContrast ? 2.2 : 1.5}
                    />

                    {showPinMarkers ? (
                      <g
                        transform={`translate(${cx.toFixed(2)}, ${cy.toFixed(2)}) scale(${pinScale.toFixed(3)})`}
                      >
                        <path
                          d="M 0 0 C -4 -7 -11 -13 -11 -20 A 11 11 0 1 1 11 -20 C 11 -13 4 -7 0 0 Z"
                          fill={style.fill}
                          stroke={isSelected ? '#facc15' : '#ffffff'}
                          strokeWidth={isSelected ? 2.6 : 1.8}
                        />
                        <text
                          x={0}
                          y={-16.5}
                          fontSize={routeNum !== undefined ? 10 : 7.8}
                          fontWeight="900"
                          fill="#ffffff"
                          textAnchor="middle"
                        >
                          {pinLabel}
                        </text>
                      </g>
                    ) : (
                      routeNum !== undefined && (
                        <g>
                          <circle
                            cx={rx + rw}
                            cy={ry}
                            r={badgeR}
                            fill={circle.priority === 'S' ? '#dc2626' : '#0f172a'}
                            stroke="#ffffff"
                            strokeWidth={1.2}
                          />
                          <text
                            x={rx + rw}
                            y={ry + badgeR * 0.36}
                            fontSize={badgeR * 1.15}
                            fontWeight="900"
                            fill="#ffffff"
                            textAnchor="middle"
                          >
                            {routeNum}
                          </text>
                        </g>
                      )
                    )}
                  </g>
                );
              })}

              {/* 4. CircleMap2 / Caico 風：重なり自動回避・引き出しサークル名札カード */}
              {calloutLayouts.map((card) => {
                const c = card.circle;
                const style = getCircleFillStyle(c, highContrast);
                const isSelected = selectedCircleId === c.id;
                const targetX = Math.max(
                  card.cardX,
                  Math.min(card.cardX + card.cardW, card.anchorX)
                );
                const targetY = Math.max(
                  card.cardY,
                  Math.min(card.cardY + card.cardH, card.anchorY)
                );
                const padNo = String(c.spaceNo).padStart(2, '0');
                const titleStr =
                  c.circleName.length > 10
                    ? `${c.circleName.slice(0, 10)}…`
                    : c.circleName;
                const subStr =
                  c.status === 'purchased'
                    ? `✓ 購入済 (¥${card.plannedYen.toLocaleString()})`
                    : card.plannedYen > 0
                      ? `¥${card.plannedYen.toLocaleString()}${
                          c.items[0] ? ` ${c.items[0].title.slice(0, 6)}` : ''
                        }`
                      : c.authorName.slice(0, 10) || c.locationType;
                const sideBarW = 24 * cardScale;

                return (
                  <g key={`callout_${c.id}`}>
                    <line
                      x1={card.anchorX}
                      y1={card.anchorY}
                      x2={targetX}
                      y2={targetY}
                      stroke={style.fill}
                      strokeWidth={1.8 * cardScale}
                      strokeOpacity={0.9}
                    />
                    <g filter="url(#card-shadow)">
                      <rect
                        x={card.cardX}
                        y={card.cardY}
                        width={card.cardW}
                        height={card.cardH}
                        rx={6 * cardScale}
                        fill={c.status === 'purchased' ? '#052e16' : '#0f172a'}
                        fillOpacity={0.94}
                        stroke={isSelected ? '#facc15' : style.fill}
                        strokeWidth={isSelected ? 2.6 * cardScale : 1.6 * cardScale}
                      />
                      <rect
                        x={card.cardX}
                        y={card.cardY}
                        width={sideBarW}
                        height={card.cardH}
                        rx={5 * cardScale}
                        fill={style.badgeBg}
                      />
                      <text
                        x={card.cardX + sideBarW / 2}
                        y={card.cardY + card.cardH * 0.62}
                        fontSize={10.5 * cardScale}
                        fontWeight="900"
                        fill="#ffffff"
                        textAnchor="middle"
                      >
                        {c.status === 'purchased'
                          ? '✓'
                          : card.routeNum !== undefined
                            ? `#${card.routeNum}`
                            : c.priority}
                      </text>
                      <text
                        x={card.cardX + sideBarW + 5 * cardScale}
                        y={card.cardY + 14.5 * cardScale}
                        fontSize={9.6 * cardScale}
                        fontWeight="800"
                        fill="#ffffff"
                      >
                        {c.block}-{padNo}
                        {c.spaceSide} {titleStr}
                      </text>
                      <text
                        x={card.cardX + sideBarW + 5 * cardScale}
                        y={card.cardY + 28.5 * cardScale}
                        fontSize={8.4 * cardScale}
                        fontWeight="700"
                        fill={c.status === 'purchased' ? '#86efac' : '#cbd5e1'}
                      >
                        {subStr}
                        {card.hasMenuImg ? ' [お品書]' : ''}
                      </text>
                    </g>
                  </g>
                );
              })}

              {/* 5. 未登録の空き席タップ時のハイライト枠 */}
              {selectedEmptySeat &&
                selectedEmptySeat.rect.mapAssetId === activeMapAsset.id && (
                  <rect
                    x={selectedEmptySeat.rect.x * mapW}
                    y={selectedEmptySeat.rect.y * mapH}
                    width={selectedEmptySeat.rect.w * mapW}
                    height={selectedEmptySeat.rect.h * mapH}
                    fill="#38bdf8"
                    fillOpacity={0.45}
                    stroke="#facc15"
                    strokeWidth={3}
                  />
                )}
            </svg>
          </div>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-slate-400">
            マップを読み込んでいます...
          </div>
        )}

        {/* 右上フローティング: 色分け凡例 ＆ PNG画像書き出し ＆ ズームボタン */}
        <div className="pointer-events-auto absolute right-3 top-3 z-10 flex flex-col items-end gap-2">
          <div className="hc-card hidden rounded-xl border border-slate-800 bg-slate-900/90 px-2.5 py-1.5 text-[10px] font-bold text-slate-200 shadow backdrop-blur sm:flex sm:items-center sm:gap-2.5">
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2.5 w-2.5 rounded-sm bg-red-500" />
              S未訪問
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2.5 w-2.5 rounded-sm bg-blue-500" />
              A/B未訪問
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2.5 w-2.5 rounded-sm bg-green-500" />
              購入済
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2.5 w-2.5 rounded-sm bg-purple-500" />
              後回し
            </span>
          </div>

          <button
            type="button"
            disabled={exportingPng}
            onClick={() => void handleExportMapImage()}
            title="現在の見やすい整理マップ＋ルート＋名札カードを1枚の画像として保存（スマホ保存・印刷用）"
            className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900/95 px-2.5 py-2 text-[11px] font-extrabold text-emerald-300 shadow-lg backdrop-blur hover:bg-slate-800"
          >
            {exportingPng ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Camera className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">地図を画像保存</span>
          </button>

          <div className="flex flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900/90 shadow-lg backdrop-blur">
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(10, s * 1.28))}
              className="p-2.5 text-slate-200 hover:bg-slate-800"
              title="ズームイン"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setScale((s) => Math.max(0.15, s / 1.28))}
              className="border-t border-slate-800 p-2.5 text-slate-200 hover:bg-slate-800"
              title="ズームアウト"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={fitMapToViewport}
              className="border-t border-slate-800 p-2.5 text-slate-200 hover:bg-slate-800"
              title="全体表示にフィット"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 右下フローティング：コピー中のXリンク・告知をマップ画面上でそのまま1タップ読み込み＆即ピン配置するFAB */}
        {!calibrationMode && onOneTapClipboardImport && (
          <div className="pointer-events-auto absolute bottom-3 right-3 z-10">
            <button
              type="button"
              disabled={isImportingClipboard}
              onClick={() => void onOneTapClipboardImport()}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-sky-500 px-3.5 py-2.5 text-xs font-extrabold text-slate-950 shadow-xl ring-2 ring-sky-300/40 transition hover:bg-sky-400 active:scale-95 disabled:opacity-60"
              title="コピーしたXのURLや告知ポストを1タップで自動解析してマップの席へピンを刺します"
            >
              {isImportingClipboard ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ClipboardPaste className="h-4 w-4" />
              )}
              <span>コピーから1タップ登録</span>
            </button>
          </div>
        )}

        {/* キャリブレーション編集パネル */}
        {calibrationMode && editingBlock && (
          <div
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            className="pointer-events-auto absolute bottom-3 left-3 right-3 z-30 mx-auto max-w-xl rounded-2xl border border-cyan-600 bg-slate-900/98 p-3.5 text-xs shadow-2xl backdrop-blur"
          >
            <div className="mb-2 flex items-center justify-between">
              <div className="font-extrabold text-cyan-300">
                ブロック枠の編集・連続複製（{editingBlock.hall} {editingBlock.block}）
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => applyBlockPreset('island60')}
                  className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-200 hover:bg-slate-700"
                >
                  標準60席島
                </button>
                <button
                  type="button"
                  onClick={() => applyBlockPreset('island48')}
                  className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-200 hover:bg-slate-700"
                >
                  短島48席
                </button>
                <button
                  type="button"
                  onClick={() => applyBlockPreset('island56')}
                  className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-200 hover:bg-slate-700"
                >
                  東7島56席
                </button>
                <button
                  type="button"
                  onClick={() => applyBlockPreset('wallH')}
                  className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-200 hover:bg-slate-700"
                >
                  壁横列
                </button>
                <button
                  type="button"
                  onClick={() => setEditingBlock(null)}
                  className="rounded p-1 text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              <div>
                <label className="block text-[10px] text-slate-400">ホール</label>
                <input
                  type="text"
                  value={editingBlock.hall}
                  onChange={(e) =>
                    setEditingBlock({
                      ...editingBlock,
                      hall: normalizeHall(e.target.value),
                    })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400">ブロック名</label>
                <input
                  type="text"
                  value={editingBlock.block}
                  onChange={(e) =>
                    setEditingBlock({
                      ...editingBlock,
                      block: normalizeBlock(e.target.value),
                    })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-bold text-cyan-300"
                />
              </div>
              <div className="col-span-1 sm:col-span-2">
                <label className="block text-[10px] text-slate-400">配置パターン</label>
                <select
                  value={editingBlock.pattern}
                  onChange={(e) =>
                    setEditingBlock({
                      ...editingBlock,
                      pattern: e.target.value as BlockLayoutPattern,
                    })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-white"
                >
                  <option value="island_u_turn">標準島(Uターン2列)</option>
                  <option value="wall_horizontal">壁・横一列</option>
                  <option value="wall_vertical">壁・縦一列</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-slate-400">開始番号</label>
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={editingBlock.startNo}
                  onChange={(e) =>
                    setEditingBlock({
                      ...editingBlock,
                      startNo: Number(e.target.value),
                    })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400">終了番号</label>
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={editingBlock.endNo}
                  onChange={(e) =>
                    setEditingBlock({
                      ...editingBlock,
                      endNo: Number(e.target.value),
                    })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                />
              </div>
            </div>

            <div className="mt-2 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              <div>
                <label className="block text-[10px] text-slate-400">X座標</label>
                <input
                  type="number"
                  step={0.002}
                  value={editingBlock.x}
                  onChange={(e) =>
                    setEditingBlock({ ...editingBlock, x: Number(e.target.value) })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400">Y座標</label>
                <input
                  type="number"
                  step={0.002}
                  value={editingBlock.y}
                  onChange={(e) =>
                    setEditingBlock({ ...editingBlock, y: Number(e.target.value) })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400">幅 W</label>
                <input
                  type="number"
                  step={0.002}
                  value={editingBlock.w}
                  onChange={(e) =>
                    setEditingBlock({ ...editingBlock, w: Number(e.target.value) })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400">高さ H</label>
                <input
                  type="number"
                  step={0.002}
                  value={editingBlock.h}
                  onChange={(e) =>
                    setEditingBlock({ ...editingBlock, h: Number(e.target.value) })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400">中央通路比率</label>
                <input
                  type="number"
                  step={0.01}
                  min={0}
                  max={0.5}
                  value={editingBlock.splitGapRatio ?? 0}
                  onChange={(e) =>
                    setEditingBlock({
                      ...editingBlock,
                      splitGapRatio: Number(e.target.value),
                      rowSegments: undefined,
                    })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-white"
                />
              </div>
              <div className="flex items-end pb-1">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-200">
                  <input
                    type="checkbox"
                    checked={Boolean(editingBlock.reverseOrder)}
                    onChange={(e) =>
                      setEditingBlock({
                        ...editingBlock,
                        reverseOrder: e.target.checked,
                      })
                    }
                    className="rounded border-slate-600"
                  />
                  連番反転
                </label>
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] text-slate-400">横ピッチ:</span>
                <input
                  type="number"
                  step={0.002}
                  value={lastPitchX}
                  onChange={(e) => setLastPitchX(Number(e.target.value))}
                  className="w-16 rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] text-white"
                />
                <button
                  type="button"
                  onClick={() => void duplicateEditingBlock(1)}
                  className="inline-flex items-center gap-1 rounded-lg bg-cyan-800 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-cyan-700"
                >
                  <Copy className="h-3 w-3" />
                  右隣へ複製
                </button>
                <input
                  type="text"
                  value={bulkBlocksNames}
                  onChange={(e) => setBulkBlocksNames(e.target.value)}
                  placeholder="一括例: シ,サ,コ,ケ"
                  className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white"
                />
                {bulkBlocksNames.trim() && (
                  <button
                    type="button"
                    onClick={() => void handleBulkGenerateBlocks()}
                    className="rounded-lg bg-amber-500 px-2 py-1 text-[11px] font-bold text-slate-950"
                  >
                    一括生成
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await onDeleteBlockDefinition(editingBlock.id);
                    setEditingBlock(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-rose-950 px-2.5 py-1.5 font-bold text-rose-300 hover:bg-rose-900"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  削除
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onSaveBlockDefinition(editingBlock);
                    setEditingBlock(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-cyan-400 px-3.5 py-1.5 font-extrabold text-slate-950 hover:bg-cyan-300"
                >
                  <Check className="h-3.5 w-3.5" />
                  枠を保存
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 下部ネクストターゲット固定バー */}
      {!calibrationMode && (
        <div className="hc-surface z-20 flex items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/95 px-3 py-2 backdrop-blur">
          {nextTargetCircle ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const seat =
                    circleSeatMap.get(nextTargetCircle.id) ??
                    circleSeatMap.get(nextTargetCircle.spaceKey);
                  if (seat) {
                    if (activeMapAsset?.id !== seat.mapAssetId) {
                      onSelectMapAsset(seat.mapAssetId);
                    }
                    setTimeout(() => focusNormalizedPoint(seat.cx, seat.cy, 2.5), 60);
                  }
                  onSelectCircle(nextTargetCircle);
                  setPulsingSpaceKey(nextTargetCircle.spaceKey);
                }}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <div
                  className={`flex h-9 w-9 flex-none items-center justify-center rounded-xl text-xs font-black text-white ${
                    nextTargetCircle.priority === 'S' ? 'bg-rose-600' : 'bg-sky-600'
                  }`}
                >
                  <Navigation className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                    <span className="font-bold text-amber-300">NEXT</span>
                    <span className="font-extrabold text-white">
                      {nextTargetCircle.hall} {nextTargetCircle.block}-
                      {String(nextTargetCircle.spaceNo).padStart(2, '0')}
                      {nextTargetCircle.spaceSide}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-emerald-300">
                      予定 ¥{calcCirclePlannedSubtotal(nextTargetCircle).toLocaleString()}
                    </span>
                  </div>
                  <div className="truncate text-xs font-bold text-white">
                    {nextTargetCircle.circleName}
                  </div>
                </div>
              </button>

              <div className="flex flex-none items-center gap-1.5">
                {onUndoLastStatus && (
                  <button
                    type="button"
                    onClick={() => void onUndoLastStatus()}
                    title={lastUndoLabel || '直前の変更を元に戻す'}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs font-bold text-amber-300 hover:bg-slate-700"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    戻す
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void onQuickPurchaseCircle(nextTargetCircle)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-extrabold text-slate-950 shadow hover:bg-emerald-400 active:scale-95"
                >
                  <Check className="h-4 w-4" />
                  購入済
                </button>
              </div>
            </>
          ) : (
            <div className="flex w-full items-center justify-between py-1 text-xs">
              <span className="font-bold text-emerald-400">
                {activeDay}日目の未訪問サークルはすべて巡回完了しました！（全
                {dayCircles.length}件）
              </span>
              {onUndoLastStatus && (
                <button
                  type="button"
                  onClick={() => void onUndoLastStatus()}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-bold text-amber-300"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  直前を戻す
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
