import {
  BlockDefinition,
  Circle,
  ComiketSyncPayload,
  DistributionItem,
  RoutePlan,
  SpaceSide,
  VisitStatus,
} from '../types';
import {
  buildSpaceKey,
  normalizeBlock,
  normalizeHall,
  normalizeSpaceKey,
  toHalfWidth,
} from './seatLocator';

const PROTECTED_STATUSES: ReadonlySet<VisitStatus> = new Set([
  'purchased',
  'postponed',
  'sold_out',
]);

export interface SyncMergeOptions {
  /** true の場合のみ、端末側の購入済/後回し/完売ステータスと購入済数も受信JSONで上書きする */
  forceOverwriteStatus?: boolean;
  /** 旧pin座標のフォールバック先マップID */
  defaultMapAssetId?: string;
}

export interface SyncMergeDiffSummary {
  addedCirclesCount: number;
  updatedCirclesCount: number;
  protectedCirclesCount: number;
  addedBlocksCount: number;
  updatedBlocksCount: number;
  addedRoutesCount: number;
  updatedRoutesCount: number;
  circleChanges: Array<{
    spaceKey: string;
    circleName: string;
    action: 'added' | 'updated' | 'protected';
    notes: string[];
  }>;
}

export interface SyncMergeResult {
  event: { name: string; dayCount: number };
  circles: Circle[];
  blockDefinitions: BlockDefinition[];
  routePlans: RoutePlan[];
  summary: SyncMergeDiffSummary;
}

function normalizeItems(
  rawItems: Partial<DistributionItem>[] | undefined,
  existingItems?: DistributionItem[],
  protectPurchasedQty?: boolean
): DistributionItem[] {
  if (!rawItems || rawItems.length === 0) {
    return existingItems ? existingItems.map((it) => ({ ...it })) : [];
  }

  return rawItems.map((raw, idx) => {
    const title = (raw.title ?? `頒布物${idx + 1}`).trim();
    const matchedLocal = existingItems?.find(
      (loc) => (raw.id && loc.id === raw.id) || loc.title.trim() === title
    );

    const incomingPurchased = Math.max(0, Number(raw.purchasedQty ?? 0));
    const purchasedQty =
      protectPurchasedQty && matchedLocal
        ? Math.max(matchedLocal.purchasedQty, incomingPurchased)
        : incomingPurchased;

    return {
      id: raw.id || matchedLocal?.id || `item_${Date.now()}_${idx}`,
      title,
      category: raw.category ?? matchedLocal?.category ?? 'new',
      unitPrice: Math.max(0, Number(raw.unitPrice ?? 0)),
      plannedQty: Math.max(0, Number(raw.plannedQty ?? 1)),
      purchasedQty,
      requesterName:
        raw.requesterName !== undefined
          ? raw.requesterName
          : matchedLocal?.requesterName ?? null,
    };
  });
}

/**
 * 共通JSON（comiket_sync_v1）をパース・バリデーションし、保護ルールに基づいてローカルデータと差分マージする
 * - 端末内の IndexedDB お品書き画像（menuImages テーブル）は独立保存のため一切消去されない
 * - 取り込みJSONに手動座標がない場合、端末側の manualRect を保護
 * - 端末側が purchased / postponed / sold_out の場合、forceOverwriteStatus でない限りステータスと購入済数を保護
 */
export function mergeSyncPayload(
  localState: {
    event: { name: string; dayCount: number };
    circles: Circle[];
    blockDefinitions: BlockDefinition[];
    routePlans: RoutePlan[];
  },
  payload: ComiketSyncPayload,
  options: SyncMergeOptions = {}
): SyncMergeResult {
  const now = Date.now();
  const force = Boolean(options.forceOverwriteStatus);

  // 1. イベント設定
  const mergedEvent = {
    name: payload.event?.name?.trim() || localState.event.name || 'C109',
    dayCount: Math.max(
      1,
      Math.min(5, Number(payload.event?.dayCount || localState.event.dayCount || 3))
    ),
  };

  // 2. ブロック定義マージ (id または mapAssetId+hall+block+startNo で名寄せ)
  const blockMap = new Map<string, BlockDefinition>();
  for (const b of localState.blockDefinitions) {
    blockMap.set(b.id, { ...b });
  }
  let addedBlocksCount = 0;
  let updatedBlocksCount = 0;

  for (const incoming of payload.blockDefinitions ?? []) {
    if (!incoming || !incoming.block) continue;
    const existingById = incoming.id ? blockMap.get(incoming.id) : undefined;
    const existingByNatural = !existingById
      ? Array.from(blockMap.values()).find(
          (b) =>
            b.mapAssetId === incoming.mapAssetId &&
            normalizeHall(b.hall) === normalizeHall(incoming.hall) &&
            normalizeBlock(b.block) === normalizeBlock(incoming.block) &&
            b.startNo === incoming.startNo
        )
      : undefined;
    const target = existingById ?? existingByNatural;

    if (target) {
      blockMap.set(target.id, {
        ...target,
        ...incoming,
        id: target.id,
      });
      updatedBlocksCount++;
    } else {
      const id =
        incoming.id ||
        `blk_${incoming.hall}_${incoming.block}_${incoming.startNo}_${now}`;
      blockMap.set(id, { ...incoming, id });
      addedBlocksCount++;
    }
  }

  // 3. サークル差分マージ
  const localByNormKey = new Map<string, Circle>();
  const orderedKeys: string[] = [];
  for (const c of localState.circles) {
    const nk = normalizeSpaceKey(c.spaceKey);
    localByNormKey.set(nk, c);
    orderedKeys.push(nk);
  }

  let addedCirclesCount = 0;
  let updatedCirclesCount = 0;
  let protectedCirclesCount = 0;
  const circleChanges: SyncMergeDiffSummary['circleChanges'] = [];

  for (const raw of payload.circles ?? []) {
    if (!raw || !raw.hall || !raw.block || raw.spaceNo === undefined) continue;

    const dayIndex = Math.max(1, Number(raw.dayIndex || 1));
    const hall = normalizeHall(raw.hall);
    const block = normalizeBlock(raw.block);
    const spaceNo =
      typeof raw.spaceNo === 'number'
        ? raw.spaceNo
        : parseInt(toHalfWidth(String(raw.spaceNo)), 10) || 1;
    const spaceSide: SpaceSide =
      raw.spaceSide === 'a' || raw.spaceSide === 'b' ? raw.spaceSide : 'ab';
    const canonicalKey = raw.spaceKey
      ? normalizeSpaceKey(raw.spaceKey)
      : buildSpaceKey(dayIndex, hall, block, spaceNo, spaceSide);

    const existing = localByNormKey.get(canonicalKey);

    // 旧形式 pin がある場合の manualRect フォールバック変換
    const incomingManualRect =
      raw.manualRect ??
      (raw.pin && typeof raw.pin.normX === 'number' && typeof raw.pin.normY === 'number'
        ? {
            mapAssetId: options.defaultMapAssetId || 'map_sample_e123',
            x: Math.max(0, raw.pin.normX - 0.008),
            y: Math.max(0, raw.pin.normY - 0.008),
            w: 0.016,
            h: 0.016,
          }
        : undefined);

    if (!existing) {
      const created: Circle = {
        id: raw.id || `cir_${canonicalKey}`,
        spaceKey: canonicalKey,
        dayIndex,
        hall,
        block,
        spaceNo,
        spaceSide,
        locationType: raw.locationType ?? 'island',
        circleName: (raw.circleName || `${block}-${spaceNo}${spaceSide}`).trim(),
        authorName: (raw.authorName ?? '').trim(),
        priority: raw.priority ?? 'A',
        status: raw.status ?? 'unvisited',
        xUrl: raw.xUrl ?? null,
        xHandle: raw.xHandle ?? null,
        pixivUrl: raw.pixivUrl ?? null,
        catalogUrl: raw.catalogUrl ?? null,
        menuUrls: Array.from(new Set(raw.menuUrls ?? [])),
        memo: raw.memo ?? '',
        items: normalizeItems(raw.items),
        manualRect: incomingManualRect ?? null,
        updatedAt: raw.updatedAt ?? now,
      };
      localByNormKey.set(canonicalKey, created);
      orderedKeys.push(canonicalKey);
      addedCirclesCount++;
      circleChanges.push({
        spaceKey: canonicalKey,
        circleName: created.circleName,
        action: 'added',
        notes: ['新規追加'],
      });
    } else {
      const notes: string[] = [];
      const isStatusProtected = !force && PROTECTED_STATUSES.has(existing.status);
      const isManualRectProtected =
        !incomingManualRect && Boolean(existing.manualRect);

      if (isStatusProtected) {
        notes.push(`当日ステータス(${existing.status})・購入済数を保護`);
      }
      if (isManualRectProtected) {
        notes.push('端末側の手動微調整座標を保護');
      }

      const finalStatus: VisitStatus = isStatusProtected
        ? existing.status
        : raw.status ?? existing.status;

      const finalManualRect = incomingManualRect
        ? incomingManualRect
        : existing.manualRect ?? null;

      // menuUrls は既存と新規の和集合で保護
      const mergedMenuUrls = Array.from(
        new Set([...(existing.menuUrls ?? []), ...(raw.menuUrls ?? [])])
      );

      const mergedItems = normalizeItems(
        raw.items,
        existing.items,
        isStatusProtected
      );

      const updated: Circle = {
        ...existing,
        dayIndex,
        hall,
        block,
        spaceNo,
        spaceSide,
        locationType: raw.locationType ?? existing.locationType,
        circleName: raw.circleName?.trim() || existing.circleName,
        authorName:
          raw.authorName !== undefined
            ? raw.authorName.trim()
            : existing.authorName,
        priority: raw.priority ?? existing.priority,
        status: finalStatus,
        xUrl: raw.xUrl !== undefined ? raw.xUrl : existing.xUrl,
        xHandle: raw.xHandle !== undefined ? raw.xHandle : existing.xHandle,
        pixivUrl: raw.pixivUrl !== undefined ? raw.pixivUrl : existing.pixivUrl,
        catalogUrl:
          raw.catalogUrl !== undefined ? raw.catalogUrl : existing.catalogUrl,
        menuUrls: mergedMenuUrls,
        memo: raw.memo !== undefined ? raw.memo : existing.memo,
        items: mergedItems,
        manualRect: finalManualRect,
        updatedAt: now,
      };

      localByNormKey.set(canonicalKey, updated);

      if (isStatusProtected || isManualRectProtected) {
        protectedCirclesCount++;
        circleChanges.push({
          spaceKey: canonicalKey,
          circleName: updated.circleName,
          action: 'protected',
          notes,
        });
      } else {
        updatedCirclesCount++;
        circleChanges.push({
          spaceKey: canonicalKey,
          circleName: updated.circleName,
          action: 'updated',
          notes: ['情報更新'],
        });
      }
    }
  }

  // 4. ルート案マージ (id または dayIndex + name で名寄せ、stops内のspaceKeyも正規化)
  const routeList = localState.routePlans.map((r) => ({
    ...r,
    stops: r.stops.map((s) => ({ ...s, spaceKey: normalizeSpaceKey(s.spaceKey) })),
  }));
  let addedRoutesCount = 0;
  let updatedRoutesCount = 0;

  for (const rawRoute of payload.routePlans ?? []) {
    if (!rawRoute || !rawRoute.name) continue;
    const normStops = (rawRoute.stops ?? []).map((s) => ({
      ...s,
      spaceKey: normalizeSpaceKey(s.spaceKey),
    }));

    const existingIdx = routeList.findIndex(
      (r) =>
        (rawRoute.id && r.id === rawRoute.id) ||
        (r.dayIndex === rawRoute.dayIndex && r.name.trim() === rawRoute.name.trim())
    );

    if (existingIdx >= 0) {
      const target = routeList[existingIdx];
      routeList[existingIdx] = {
        ...target,
        dayIndex: rawRoute.dayIndex ?? target.dayIndex,
        name: rawRoute.name.trim(),
        startTimeMinutes: rawRoute.startTimeMinutes ?? target.startTimeMinutes,
        hallMovePenaltyMin:
          rawRoute.hallMovePenaltyMin ?? target.hallMovePenaltyMin,
        isActive:
          rawRoute.isActive !== undefined ? rawRoute.isActive : target.isActive,
        stops: normStops,
        updatedAt: now,
      };
      updatedRoutesCount++;
    } else {
      routeList.push({
        id: rawRoute.id || `route_${rawRoute.dayIndex}_${now}_${addedRoutesCount}`,
        dayIndex: rawRoute.dayIndex || 1,
        name: rawRoute.name.trim(),
        startTimeMinutes: rawRoute.startTimeMinutes ?? 630,
        hallMovePenaltyMin: rawRoute.hallMovePenaltyMin ?? 10,
        isActive: rawRoute.isActive ?? false,
        stops: normStops,
        updatedAt: now,
      });
      addedRoutesCount++;
    }
  }

  return {
    event: mergedEvent,
    circles: orderedKeys.map((k) => localByNormKey.get(k)!),
    blockDefinitions: Array.from(blockMap.values()),
    routePlans: routeList,
    summary: {
      addedCirclesCount,
      updatedCirclesCount,
      protectedCirclesCount,
      addedBlocksCount,
      updatedBlocksCount,
      addedRoutesCount,
      updatedRoutesCount,
      circleChanges,
    },
  };
}

/**
 * 現在のローカルデータを comiket_sync_v1 共通JSONフォーマットへシリアライズする
 */
export function buildSyncExportPayload(state: {
  event: { name: string; dayCount: number };
  blockDefinitions: BlockDefinition[];
  circles: Circle[];
  routePlans: RoutePlan[];
}): ComiketSyncPayload {
  return {
    schemaVersion: 'comiket_sync_v1',
    exportedAt: Date.now(),
    event: {
      name: state.event.name,
      dayCount: state.event.dayCount,
    },
    blockDefinitions: state.blockDefinitions,
    circles: state.circles,
    routePlans: state.routePlans,
  };
}

export function parseSyncJsonText(jsonText: string): ComiketSyncPayload {
  const cleaned = jsonText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '');
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.circles)) {
    throw new Error('有効な comiket_sync_v1 形式のJSONではありません（circles 配列が必要です）。');
  }
  return parsed as ComiketSyncPayload;
}
