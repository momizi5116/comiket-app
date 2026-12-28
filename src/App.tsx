import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  Check,
  Cloud,
  Coins,
  Download,
  FileText,
  ListChecks,
  Loader2,
  Map as MapIcon,
  QrCode,
  RefreshCw,
  Route as RouteIcon,
  Settings,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  AppSettings,
  BlockDefinition,
  Circle,
  MapAsset,
  MenuImageRecord,
  RoutePlan,
  SeatHitResult,
  VisitStatus,
} from './types';
import {
  db,
  ensureInitialSeedData,
  ensureOfficialC109MapsLoaded,
  resetToSampleData,
} from './db/database';
import { createDefaultSettings } from './db/sampleData';
import { MapTab } from './components/MapTab';
import { CirclesTab } from './components/CirclesTab';
import { RoutesTab } from './components/RoutesTab';
import { BudgetSyncSettingsTab } from './components/BudgetSyncSettingsTab';
import { SeatDetailSheet } from './components/SeatDetailSheet';
import {
  CircleFormInitialValues,
  CircleFormModal,
} from './components/CircleFormModal';
import { MenuLightbox } from './components/MenuLightbox';
import { LiveSyncBundle, PhoneShareModal } from './components/PhoneShareModal';
import { GoogleSyncModal } from './components/GoogleSyncModal';
import { LocationMemoModal } from './components/LocationMemoModal';
import { buildSpaceKey, normalizeSpaceKey } from './core/seatLocator';
import {
  mergeSyncPayload,
  parseSyncJsonText,
  SyncMergeResult,
} from './core/syncMerge';
import {
  analyzeInputWithTweetAndImageOcr,
  CompressedPhotoData,
} from './utils/imageOcr';
import { decodeUrlTokenToPayload } from './utils/urlSyncCodec';
import {
  executeOneTapGoogleSync,
  GoogleSyncConfig,
  isGoogleSyncConfigured,
  loadGoogleSyncConfig,
  saveGoogleSyncConfig,
} from './utils/googleCloudSync';
import {
  checkHubMeta,
  HubRemoteState,
  mergeDeletedCircleIds,
  pullFromHub,
  pushAndMergeWithHub,
  recordDeletedCircleId,
} from './utils/realtimeHubSync';
import { usePwaInstall } from './hooks/usePwaInstall';

type ActiveTab = 'map' | 'circles' | 'routes' | 'budget';

interface UndoSnapshot {
  circleId: string;
  prevStatus: VisitStatus;
  prevItems: Circle['items'];
  label: string;
}

export const App: React.FC = () => {
  const [ready, setReady] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('map');
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const { canInstall, promptInstall } = usePwaInstall();

  // IndexedDB 全状態
  const [settings, setSettings] = useState<AppSettings>(createDefaultSettings());
  const [mapAssets, setMapAssets] = useState<MapAsset[]>([]);
  const [blockDefinitions, setBlockDefinitions] = useState<BlockDefinition[]>([]);
  const [circles, setCircles] = useState<Circle[]>([]);
  const [menuImages, setMenuImages] = useState<MenuImageRecord[]>([]);
  const [routePlans, setRoutePlans] = useState<RoutePlan[]>([]);

  // Web ⇔ アプリ リアルタイムハブ同期状態
  const [hubLinked, setHubLinked] = useState(false);
  const [isHubSyncing, setIsHubSyncing] = useState(false);
  const lastHubRevisionRef = useRef<number>(0);
  const hubBusyRef = useRef<boolean>(false);

  // Google連携状態
  const [googleConfig, setGoogleConfig] = useState<GoogleSyncConfig>(() =>
    loadGoogleSyncConfig()
  );
  const [googleModalOpen, setGoogleModalOpen] = useState(false);
  const [isGoogleSyncing, setIsGoogleSyncing] = useState(false);
  const autoSyncTimerRef = useRef<number | null>(null);

  // ワンタップクリップボード読み込み状態
  const [isImportingClipboard, setIsImportingClipboard] = useState(false);

  // UI選択状態
  const [selectedCircleId, setSelectedCircleId] = useState<string | null>(null);
  const [selectedEmptySeat, setSelectedEmptySeat] = useState<SeatHitResult | null>(
    null
  );
  const [manualAdjustCircle, setManualAdjustCircle] = useState<Circle | null>(null);
  const [focusTargetSpaceKey, setFocusTargetSpaceKey] = useState<string | null>(
    null
  );
  const [undoSnapshot, setUndoSnapshot] = useState<UndoSnapshot | null>(null);

  // モーダル・ライトボックス・スマホ共有
  const [formOpen, setFormOpen] = useState(false);
  const [modalSessionKey, setModalSessionKey] = useState(0);
  const [formInitial, setFormInitial] = useState<CircleFormInitialValues>({});
  const [phoneShareOpen, setPhoneShareOpen] = useState(false);
  const [globalMemoOpen, setGlobalMemoOpen] = useState(false);
  const [toastBanner, setToastBanner] = useState<string | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    spaceKey: string;
    index: number;
  } | null>(null);

  const showToast = useCallback((msg: string, ms = 4800) => {
    setToastBanner(msg);
    setTimeout(() => {
      setToastBanner((cur) => (cur === msg ? null : cur));
    }, ms);
  }, []);

  const openCircleModal = useCallback((init: CircleFormInitialValues) => {
    setFormInitial(init);
    setModalSessionKey((k) => k + 1);
    setFormOpen(true);
  }, []);

  const closeCircleModal = useCallback(() => {
    setFormOpen(false);
    setFormInitial({});
  }, []);

  const reloadAllFromDb = useCallback(async () => {
    const [st, maps, blocks, cirs, imgs, routes] = await Promise.all([
      db.settings.get('singleton'),
      db.mapAssets.orderBy('order').toArray(),
      db.blockDefinitions.toArray(),
      db.circles.toArray(),
      db.menuImages.orderBy('createdAt').toArray(),
      db.routePlans.toArray(),
    ]);
    if (st) setSettings(st);
    setMapAssets(maps);
    setBlockDefinitions(blocks);
    setCircles(cirs);
    setMenuImages(imgs);
    setRoutePlans(routes);
  }, []);

  // ハブから受け取った最新統合状態をローカルIndexedDBへ適用する（削除墓標も反映）
  const applyRemoteHubStateToDb = useCallback(
    async (remote: HubRemoteState) => {
      const deletedSet = mergeDeletedCircleIds(remote.deletedCircleIds ?? []);
      const [curSt, curCircles, curBlocks, curRoutes] = await Promise.all([
        db.settings.get('singleton'),
        db.circles.toArray(),
        db.blockDefinitions.toArray(),
        db.routePlans.toArray(),
      ]);

      const aliveLocalCircles = curCircles.filter((c) => !deletedSet.has(c.id));

      if (remote.syncPayload) {
        const merged = mergeSyncPayload(
          {
            event: {
              name: curSt?.eventName || 'C109',
              dayCount: curSt?.dayCount || 3,
            },
            circles: aliveLocalCircles,
            blockDefinitions: curBlocks,
            routePlans: curRoutes,
          },
          {
            ...remote.syncPayload,
            circles: (remote.syncPayload.circles ?? []).filter(
              (c) => !c.id || !deletedSet.has(c.id)
            ),
          }
        );

        await db.transaction(
          'rw',
          [db.settings, db.circles, db.blockDefinitions, db.routePlans, db.menuImages],
          async () => {
            if (curSt) {
              await db.settings.put({
                ...curSt,
                eventName: merged.event.name,
                dayCount: merged.event.dayCount,
              });
            }
            // 削除されたサークルをローカルDBからも削除
            for (const delId of deletedSet) {
              await db.circles.delete(delId);
            }
            await db.circles.bulkPut(
              merged.circles.filter((c) => !deletedSet.has(c.id))
            );
            await db.blockDefinitions.bulkPut(merged.blockDefinitions);
            await db.routePlans.bulkPut(merged.routePlans);
            if (remote.menuImages?.length) {
              await db.menuImages.bulkPut(remote.menuImages);
            }
          }
        );
      }

      if (remote.googleSyncConfig && isGoogleSyncConfigured(remote.googleSyncConfig)) {
        setGoogleConfig(loadGoogleSyncConfig());
      }

      lastHubRevisionRef.current = remote.revision;
      setHubLinked(true);
      await reloadAllFromDb();
    },
    [reloadAllFromDb]
  );

  // ローカルDBの最新状態をハブへプッシュしてWeb・アプリ・スマホを双方向一致させる
  const syncLocalWithHub = useCallback(async () => {
    if (hubBusyRef.current) return;
    hubBusyRef.current = true;
    setIsHubSyncing(true);
    try {
      const [curSt, curCircles, curBlocks, curRoutes, curImgs] = await Promise.all([
        db.settings.get('singleton'),
        db.circles.toArray(),
        db.blockDefinitions.toArray(),
        db.routePlans.toArray(),
        db.menuImages.toArray(),
      ]);
      const hubState = await pushAndMergeWithHub({
        event: {
          name: curSt?.eventName || 'C109',
          dayCount: curSt?.dayCount || 3,
        },
        circles: curCircles,
        blockDefinitions: curBlocks,
        routePlans: curRoutes,
        menuImages: curImgs,
      });
      if (hubState) {
        await applyRemoteHubStateToDb(hubState);
      }
    } finally {
      hubBusyRef.current = false;
      setIsHubSyncing(false);
    }
  }, [applyRemoteHubStateToDb]);

  // 初期化 ＆ 初回Web/アプリ自動統合
  useEffect(() => {
    void (async () => {
      await ensureInitialSeedData();
      await reloadAllFromDb();
      setReady(true);

      // Web側とアプリ側で別れていたデータを起動直後に自動統合
      await syncLocalWithHub();

      void ensureOfficialC109MapsLoaded(async () => {
        await reloadAllFromDb();
      });
    })();
  }, [reloadAllFromDb, syncLocalWithHub]);

  // 4秒ごとの軽量リビジョンチェック ＋ ウィンドウアクティブ復帰時の即時同期（Webでの変更がアプリへ即自動反映される）
  useEffect(() => {
    if (!ready) return;

    const checkAndPullIfUpdated = async () => {
      if (hubBusyRef.current) return;
      const meta = await checkHubMeta();
      if (!meta.available) {
        setHubLinked(false);
        return;
      }
      setHubLinked(true);
      if (meta.hasData && meta.revision > lastHubRevisionRef.current) {
        hubBusyRef.current = true;
        setIsHubSyncing(true);
        try {
          const remote = await pullFromHub();
          if (remote) {
            await applyRemoteHubStateToDb(remote);
          }
        } finally {
          hubBusyRef.current = false;
          setIsHubSyncing(false);
        }
      }
    };

    const intervalId = window.setInterval(() => {
      void checkAndPullIfUpdated();
    }, 4000);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void checkAndPullIfUpdated();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [ready, applyRemoteHubStateToDb]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const next: AppSettings = { ...settings, ...patch, id: 'singleton' };
      await db.settings.put(next);
      setSettings(next);
    },
    [settings]
  );

  // JSON差分マージ確定
  const handleApplySyncMerge = useCallback(
    async (merged: SyncMergeResult) => {
      await db.transaction(
        'rw',
        [db.settings, db.circles, db.blockDefinitions, db.routePlans],
        async () => {
          await db.settings.put({
            ...settings,
            eventName: merged.event.name,
            dayCount: merged.event.dayCount,
          });
          await db.circles.bulkPut(merged.circles);
          await db.blockDefinitions.bulkPut(merged.blockDefinitions);
          await db.routePlans.bulkPut(merged.routePlans);
        }
      );
      await reloadAllFromDb();
      void syncLocalWithHub();
    },
    [settings, reloadAllFromDb, syncLocalWithHub]
  );

  // Google ワンタップ双方向同期
  const handleRunOneTapGoogleSync = useCallback(
    async (overrideCfg?: GoogleSyncConfig, silent = false) => {
      const cfg = overrideCfg ?? googleConfig;
      if (!isGoogleSyncConfigured(cfg)) {
        if (!silent) setGoogleModalOpen(true);
        return;
      }
      setIsGoogleSyncing(true);
      try {
        const [curCircles, curBlocks, curRoutes, curImgs, curMaps, curSt] = await Promise.all([
          db.circles.toArray(),
          db.blockDefinitions.toArray(),
          db.routePlans.toArray(),
          db.menuImages.toArray(),
          db.mapAssets.toArray(),
          db.settings.get('singleton'),
        ]);
        const result = await executeOneTapGoogleSync(cfg, {
          event: {
            name: curSt?.eventName || settings.eventName,
            dayCount: curSt?.dayCount || settings.dayCount,
          },
          circles: curCircles,
          blockDefinitions: curBlocks,
          routePlans: curRoutes,
          menuImages: curImgs,
          mapAssets: curMaps,
        });
        await handleApplySyncMerge(result.mergeResult);
        let needReload = false;
        if (result.mergedImages.length > 0) {
          await db.menuImages.bulkPut(result.mergedImages);
          needReload = true;
        }
        if (result.mergedMaps.length > 0) {
          await db.mapAssets.bulkPut(result.mergedMaps);
          needReload = true;
        }
        if (needReload) {
          await reloadAllFromDb();
        }
        const nextCfg = { ...cfg, lastSyncedAt: result.syncedAt };
        saveGoogleSyncConfig(nextCfg);
        setGoogleConfig(nextCfg);
        void syncLocalWithHub();
        if (!silent) {
          showToast(
            `☁️ Googleワンタップ同期完了！（新規${result.mergeResult.summary.addedCirclesCount}件 / 更新${result.mergeResult.summary.updatedCirclesCount}件 / マップ${result.mergedMaps.length}枚）`
          );
          setGoogleModalOpen(false);
        }
      } catch (err) {
        if (!silent) {
          window.alert(
            err instanceof Error
              ? err.message
              : 'Google同期に失敗しました。設定を確認してください。'
          );
        }
      } finally {
        setIsGoogleSyncing(false);
      }
    },
    [
      googleConfig,
      settings.eventName,
      settings.dayCount,
      handleApplySyncMerge,
      reloadAllFromDb,
      syncLocalWithHub,
      showToast,
    ]
  );

  const scheduleAllAutoSyncs = useCallback(() => {
    // 1. ローカルハブ（Web ⇔ アプリ ⇔ 同一Wi-Fiスマホ）は即座にリアルタイム同期
    void syncLocalWithHub();

    // 2. Googleクラウドオートシンクはデバウンス3秒後に実行
    if (!googleConfig.autoSync || !isGoogleSyncConfigured(googleConfig)) return;
    if (autoSyncTimerRef.current) {
      window.clearTimeout(autoSyncTimerRef.current);
    }
    autoSyncTimerRef.current = window.setTimeout(() => {
      void handleRunOneTapGoogleSync(undefined, true);
    }, 3000);
  }, [syncLocalWithHub, googleConfig, handleRunOneTapGoogleSync]);

  // テキスト/XのURL/クリップボード画像から自動解析＆お品書き画像OCR＆ピン配置
  const importTextOrImagesAndPlacePin = useCallback(
    async (rawText: string, imageFiles?: File[]) => {
      const clean = rawText.trim();
      if (!clean && (!imageFiles || imageFiles.length === 0)) {
        showToast('クリップボードにXのURL・告知テキスト・またはお品書き画像がありません。');
        return;
      }
      setIsImportingClipboard(true);
      try {
        const { draft, attachedImages, ocrUsed } =
          await analyzeInputWithTweetAndImageOcr({
            rawText: clean,
            fallbackDayIndex: settings.activeDay,
            imageFiles,
          });

        if (!draft.spaceDetected || !draft.block || draft.spaceNo <= 0) {
          openCircleModal({
            prefill: {
              dayIndex: draft.dayIndex,
              hall: draft.hall,
              block: draft.block,
              spaceNo: draft.spaceNo,
              spaceSide: draft.spaceSide,
              locationType: draft.locationType,
              circleName: draft.circleName,
              authorName: draft.authorName,
              priority: draft.priority,
              xUrl: draft.xUrl || null,
              xHandle: draft.xHandle || null,
              pixivUrl: draft.pixivUrl || null,
              catalogUrl: draft.catalogUrl || null,
              menuUrls: draft.menuUrls,
              items: draft.items,
              memo: draft.memo,
              spaceDetected: false,
              stagedImages: attachedImages,
            },
          });
          return;
        }

        const spaceKey = buildSpaceKey(
          draft.dayIndex,
          draft.hall,
          draft.block,
          draft.spaceNo,
          draft.spaceSide
        );
        const now = Date.now();
        const circle: Circle = {
          id: `cir_${now}_${Math.random().toString(36).slice(2, 7)}`,
          spaceKey,
          dayIndex: draft.dayIndex,
          hall: draft.hall,
          block: draft.block,
          spaceNo: draft.spaceNo,
          spaceSide: draft.spaceSide,
          locationType: draft.locationType,
          circleName:
            draft.circleName ||
            `${draft.block}-${String(draft.spaceNo).padStart(2, '0')}${draft.spaceSide}`,
          authorName: draft.authorName,
          priority: draft.priority,
          status: 'unvisited',
          xUrl: draft.xUrl || null,
          xHandle: draft.xHandle || null,
          pixivUrl: draft.pixivUrl || null,
          catalogUrl: draft.catalogUrl || null,
          menuUrls: draft.menuUrls,
          memo: draft.memo,
          items: draft.items,
          manualRect: null,
          updatedAt: now,
        };

        let targetId = circle.id;
        await db.transaction('rw', [db.circles, db.menuImages], async () => {
          const sameSpaceList = await db.circles
            .where('spaceKey')
            .equals(spaceKey)
            .toArray();
          const exactSame = sameSpaceList.find(
            (ex) =>
              ex.circleName === circle.circleName ||
              (ex.xHandle && circle.xHandle && ex.xHandle === circle.xHandle)
          );
          if (exactSame) {
            targetId = exactSame.id;
            await db.circles.put({
              ...exactSame,
              ...circle,
              id: exactSame.id,
              status: exactSame.status,
              manualRect: exactSame.manualRect,
            });
          } else {
            await db.circles.put(circle);
          }

          if (attachedImages.length > 0) {
            const imgRecords: MenuImageRecord[] = attachedImages.map((img, i) => ({
              id: `mimg_${now}_${i}`,
              spaceKey,
              dataUrl: img.dataUrl,
              width: img.width,
              height: img.height,
              createdAt: now + i,
            }));
            await db.menuImages.bulkPut(imgRecords);
          }
        });

        await reloadAllFromDb();
        scheduleAllAutoSyncs();
        setFocusTargetSpaceKey(targetId);
        setActiveTab('map');
        showToast(
          `⚡ ${ocrUsed ? 'お品書き画像OCRから' : ''}「${circle.dayIndex}日目 ${circle.hall} ${circle.block}-${circle.spaceNo}${circle.spaceSide} ${circle.circleName}」を自動配置しました！`
        );
      } finally {
        setIsImportingClipboard(false);
      }
    },
    [
      settings.activeDay,
      openCircleModal,
      reloadAllFromDb,
      scheduleAllAutoSyncs,
      showToast,
    ]
  );

  // ワンタップでクリップボード（コピー中の画像スクショ または Xリンク/テキスト）を読み取って即ピン配置
  const handleOneTapClipboardImport = useCallback(async () => {
    try {
      if (navigator.clipboard.read) {
        try {
          const clipItems = await navigator.clipboard.read();
          const imageFiles: File[] = [];
          for (const item of clipItems) {
            const imgType = item.types.find((t) => t.startsWith('image/'));
            if (imgType) {
              const blob = await item.getType(imgType);
              imageFiles.push(new File([blob], 'clipboard_menu.png', { type: imgType }));
            }
          }
          if (imageFiles.length > 0) {
            await importTextOrImagesAndPlacePin('', imageFiles);
            return;
          }
        } catch {
          // read() 非対応またはテキストのみの場合は readText() へ進む
        }
      }
      const text = await navigator.clipboard.readText();
      await importTextOrImagesAndPlacePin(text);
    } catch {
      const manual = window.prompt(
        'XのURLまたは告知ポスト・スペース番号（例: A-15a / あ24b / ク12a）を貼り付けてください：'
      );
      if (manual) {
        await importTextOrImagesAndPlacePin(manual);
      }
    }
  }, [importTextOrImagesAndPlacePin]);

  const activeMapAsset = useMemo(
    () =>
      mapAssets.find((m) => m.id === settings.activeMapAssetId) ??
      mapAssets[0] ??
      null,
    [mapAssets, settings.activeMapAssetId]
  );

  const activeRoutePlan = useMemo(
    () => {
      const dayPlans = routePlans.filter((p) => p.dayIndex === settings.activeDay);
      return dayPlans.find((p) => p.isActive) ?? dayPlans[0] ?? null;
    },
    [routePlans, settings.activeDay]
  );

  const selectedCircle = useMemo(
    () => circles.find((c) => c.id === selectedCircleId) ?? null,
    [circles, selectedCircleId]
  );

  const handleSaveCircleWithImages = useCallback(
    async (
      circle: Circle,
      newImgs: Array<{ dataUrl: string; width: number; height: number }>,
      previousSpaceKey?: string
    ) => {
      await db.transaction(
        'rw',
        [db.circles, db.menuImages, db.routePlans],
        async () => {
          if (previousSpaceKey && previousSpaceKey !== circle.spaceKey) {
            const oldImgs = await db.menuImages
              .where('spaceKey')
              .equals(previousSpaceKey)
              .toArray();
            for (const img of oldImgs) {
              await db.menuImages.put({ ...img, spaceKey: circle.spaceKey });
            }
          }
          await db.circles.put(circle);

          if (newImgs.length > 0) {
            const now = Date.now();
            const records: MenuImageRecord[] = newImgs.map((img, i) => ({
              id: `mimg_${now}_${i}`,
              spaceKey: circle.spaceKey,
              dataUrl: img.dataUrl,
              width: img.width,
              height: img.height,
              createdAt: now + i,
            }));
            await db.menuImages.bulkPut(records);
          }
        }
      );
      await reloadAllFromDb();
      scheduleAllAutoSyncs();
    },
    [reloadAllFromDb, scheduleAllAutoSyncs]
  );

  const handleQuickSaveCircles = useCallback(
    async (
      newCircles: Circle[],
      imagesBySpaceKey?: Record<string, CompressedPhotoData[]>
    ) => {
      await db.transaction('rw', [db.circles, db.menuImages], async () => {
        const now = Date.now();
        let imgSeq = 0;
        for (const c of newCircles) {
          const sameSpaceList = await db.circles
            .where('spaceKey')
            .equals(c.spaceKey)
            .toArray();
          const exactSameCircle = sameSpaceList.find(
            (ex) =>
              ex.circleName === c.circleName ||
              (ex.xHandle && c.xHandle && ex.xHandle === c.xHandle)
          );
          if (exactSameCircle) {
            await db.circles.put({
              ...exactSameCircle,
              ...c,
              id: exactSameCircle.id,
              status: exactSameCircle.status,
              manualRect: exactSameCircle.manualRect,
            });
          } else {
            await db.circles.put(c);
          }

          const attached = imagesBySpaceKey?.[c.spaceKey];
          if (attached && attached.length > 0) {
            const records: MenuImageRecord[] = attached.map((img) => {
              imgSeq++;
              return {
                id: `mimg_${now}_${imgSeq}`,
                spaceKey: c.spaceKey,
                dataUrl: img.dataUrl,
                width: img.width,
                height: img.height,
                createdAt: now + imgSeq,
              };
            });
            await db.menuImages.bulkPut(records);
          }
        }
      });
      await reloadAllFromDb();
      scheduleAllAutoSyncs();
    },
    [reloadAllFromDb, scheduleAllAutoSyncs]
  );

  const handleDeleteCircle = useCallback(
    async (circleId: string) => {
      recordDeletedCircleId(circleId);
      await db.circles.delete(circleId);
      if (selectedCircleId === circleId) setSelectedCircleId(null);
      await reloadAllFromDb();
      scheduleAllAutoSyncs();
    },
    [reloadAllFromDb, selectedCircleId, scheduleAllAutoSyncs]
  );

  const handleUpdateCircleStatus = useCallback(
    async (circle: Circle, nextStatus: VisitStatus) => {
      setUndoSnapshot({
        circleId: circle.id,
        prevStatus: circle.status,
        prevItems: circle.items.map((it) => ({ ...it })),
        label: `${circle.circleName} のステータス変更を元に戻す`,
      });

      const nextItems =
        nextStatus === 'purchased' &&
        circle.items.every((it) => it.purchasedQty === 0)
          ? circle.items.map((it) => ({ ...it, purchasedQty: it.plannedQty }))
          : nextStatus === 'unvisited'
            ? circle.items.map((it) => ({ ...it, purchasedQty: 0 }))
            : circle.items;

      await db.circles.put({
        ...circle,
        status: nextStatus,
        items: nextItems,
        updatedAt: Date.now(),
      });
      await reloadAllFromDb();
      scheduleAllAutoSyncs();
    },
    [reloadAllFromDb, scheduleAllAutoSyncs]
  );

  const handleUndoLastStatus = useCallback(async () => {
    if (!undoSnapshot) return;
    const target = await db.circles.get(undoSnapshot.circleId);
    if (target) {
      await db.circles.put({
        ...target,
        status: undoSnapshot.prevStatus,
        items: undoSnapshot.prevItems,
        updatedAt: Date.now(),
      });
      await reloadAllFromDb();
      scheduleAllAutoSyncs();
    }
    setUndoSnapshot(null);
  }, [undoSnapshot, reloadAllFromDb, scheduleAllAutoSyncs]);

  const handleUpdateItemPurchasedQty = useCallback(
    async (circle: Circle, itemId: string, qty: number) => {
      const nextItems = circle.items.map((it) =>
        it.id === itemId ? { ...it, purchasedQty: Math.max(0, qty) } : it
      );
      const anyPurchased = nextItems.some((it) => it.purchasedQty > 0);
      const nextStatus: VisitStatus =
        anyPurchased && circle.status === 'unvisited'
          ? 'purchased'
          : circle.status;

      await db.circles.put({
        ...circle,
        items: nextItems,
        status: nextStatus,
        updatedAt: Date.now(),
      });
      await reloadAllFromDb();
      scheduleAllAutoSyncs();
    },
    [reloadAllFromDb, scheduleAllAutoSyncs]
  );

  const handleAddMenuImages = useCallback(
    async (
      spaceKey: string,
      imgs: Array<{ dataUrl: string; width: number; height: number }>
    ) => {
      const now = Date.now();
      const records: MenuImageRecord[] = imgs.map((img, i) => ({
        id: `mimg_${now}_${i}`,
        spaceKey,
        dataUrl: img.dataUrl,
        width: img.width,
        height: img.height,
        createdAt: now + i,
      }));
      await db.menuImages.bulkPut(records);
      await reloadAllFromDb();
      scheduleAllAutoSyncs();
    },
    [reloadAllFromDb, scheduleAllAutoSyncs]
  );

  const handleDeleteMenuImage = useCallback(
    async (imageId: string) => {
      await db.menuImages.delete(imageId);
      await reloadAllFromDb();
    },
    [reloadAllFromDb]
  );

  const handleSaveBlockDefinition = useCallback(
    async (blockDef: BlockDefinition) => {
      await db.blockDefinitions.put(blockDef);
      await reloadAllFromDb();
      scheduleAllAutoSyncs();
    },
    [reloadAllFromDb, scheduleAllAutoSyncs]
  );

  const handleBulkSaveBlockDefinitions = useCallback(
    async (defs: BlockDefinition[]) => {
      await db.blockDefinitions.bulkPut(defs);
      await reloadAllFromDb();
      scheduleAllAutoSyncs();
    },
    [reloadAllFromDb, scheduleAllAutoSyncs]
  );

  const handleDeleteBlockDefinition = useCallback(
    async (blockId: string) => {
      await db.blockDefinitions.delete(blockId);
      await reloadAllFromDb();
    },
    [reloadAllFromDb]
  );

  const handleSaveRoutePlan = useCallback(
    async (plan: RoutePlan) => {
      await db.routePlans.put(plan);
      await reloadAllFromDb();
      scheduleAllAutoSyncs();
    },
    [reloadAllFromDb, scheduleAllAutoSyncs]
  );

  const handleSetActiveRoutePlan = useCallback(
    async (planId: string, dayIndex: number) => {
      const sameDayPlans = await db.routePlans
        .where('dayIndex')
        .equals(dayIndex)
        .toArray();
      await db.routePlans.bulkPut(
        sameDayPlans.map((p) => ({
          ...p,
          isActive: p.id === planId,
          updatedAt: Date.now(),
        }))
      );
      await reloadAllFromDb();
      scheduleAllAutoSyncs();
    },
    [reloadAllFromDb, scheduleAllAutoSyncs]
  );

  const handleDeleteRoutePlan = useCallback(
    async (planId: string) => {
      await db.routePlans.delete(planId);
      await reloadAllFromDb();
    },
    [reloadAllFromDb]
  );

  const handleQuickAddToRoute = useCallback(
    async (circle: Circle) => {
      if (activeRoutePlan && activeRoutePlan.dayIndex === circle.dayIndex) {
        await db.routePlans.put({
          ...activeRoutePlan,
          stops: [
            ...activeRoutePlan.stops,
            {
              spaceKey: circle.spaceKey,
              estimatedWaitMin: settings.defaultWaits[circle.locationType] ?? 5,
            },
          ],
          updatedAt: Date.now(),
        });
      } else {
        await db.routePlans.put({
          id: `route_${circle.dayIndex}_${Date.now()}`,
          dayIndex: circle.dayIndex,
          name: 'A案：巡回ルート',
          startTimeMinutes: 630,
          hallMovePenaltyMin: settings.hallMovePenaltyMin,
          isActive: true,
          stops: [
            {
              spaceKey: circle.spaceKey,
              estimatedWaitMin: settings.defaultWaits[circle.locationType] ?? 5,
            },
          ],
          updatedAt: Date.now(),
        });
      }
      await reloadAllFromDb();
      scheduleAllAutoSyncs();
    },
    [activeRoutePlan, settings, reloadAllFromDb, scheduleAllAutoSyncs]
  );

  const handlePullFromPcBridge = useCallback(async () => {
    const remote = await pullFromHub();
    if (!remote || !remote.syncPayload) {
      const res = await fetch('/__live_sync');
      if (!res.ok) {
        throw new Error('PC側の共有データがまだセットされていません。');
      }
      const bundle = (await res.json()) as LiveSyncBundle;
      const [curCircles, curBlocks, curRoutes, curSettings] = await Promise.all([
        db.circles.toArray(),
        db.blockDefinitions.toArray(),
        db.routePlans.toArray(),
        db.settings.get('singleton'),
      ]);
      const merged = mergeSyncPayload(
        {
          event: {
            name: curSettings?.eventName || 'C109',
            dayCount: curSettings?.dayCount || 3,
          },
          circles: curCircles,
          blockDefinitions: curBlocks,
          routePlans: curRoutes,
        },
        bundle.syncPayload
      );
      await handleApplySyncMerge(merged);
      if (bundle.menuImages?.length) {
        await db.menuImages.bulkPut(bundle.menuImages);
        await reloadAllFromDb();
      }
      if (
        bundle.googleSyncConfig &&
        isGoogleSyncConfigured(bundle.googleSyncConfig)
      ) {
        saveGoogleSyncConfig(bundle.googleSyncConfig);
        setGoogleConfig(bundle.googleSyncConfig);
      }
      showToast('PCとアプリの内容を同期しました！');
      return;
    }

    await applyRemoteHubStateToDb(remote);
    showToast('Webとアプリの最新データを同期しました！');
  }, [applyRemoteHubStateToDb, handleApplySyncMerge, reloadAllFromDb, showToast]);

  useEffect(() => {
    if (!ready) return;
    const params = new URLSearchParams(window.location.search);
    const hash = window.location.hash;

    const sharedTitle = params.get('shared_title') ?? '';
    const sharedText = params.get('shared_text') ?? '';
    const sharedUrl = params.get('shared_url') ?? '';
    if (sharedTitle || sharedText || sharedUrl) {
      const combined = [sharedTitle, sharedText, sharedUrl]
        .filter(Boolean)
        .join('\n');
      window.history.replaceState({}, '', window.location.pathname);
      void importTextOrImagesAndPlacePin(combined);
      return;
    }

    if (params.get('auto_sync') === '1') {
      window.history.replaceState({}, '', window.location.pathname);
      void handlePullFromPcBridge().catch(() => {});
      return;
    }

    if (hash.startsWith('#sync_b64=')) {
      const token = hash.slice('#sync_b64='.length);
      window.history.replaceState({}, '', window.location.pathname);
      void (async () => {
        try {
          const payload = await decodeUrlTokenToPayload(token);
          const [curCircles, curBlocks, curRoutes] = await Promise.all([
            db.circles.toArray(),
            db.blockDefinitions.toArray(),
            db.routePlans.toArray(),
          ]);
          const merged = mergeSyncPayload(
            {
              event: { name: settings.eventName, dayCount: settings.dayCount },
              circles: curCircles,
              blockDefinitions: curBlocks,
              routePlans: curRoutes,
            },
            payload
          );
          await handleApplySyncMerge(merged);
          showToast(
            `共有リンクからデータを同期しました！（新規${merged.summary.addedCirclesCount}件 / 更新${merged.summary.updatedCirclesCount}件）`
          );
        } catch {
          window.alert('共有リンクのデータ復元に失敗しました。');
        }
      })();
    }
  }, [
    ready,
    importTextOrImagesAndPlacePin,
    handlePullFromPcBridge,
    handleApplySyncMerge,
    settings.eventName,
    settings.dayCount,
    showToast,
  ]);

  const handleAddMapAssets = useCallback(
    async (assets: MapAsset[]) => {
      if (assets.length === 0) return;
      await db.mapAssets.bulkPut(assets);
      await updateSettings({ activeMapAssetId: assets[0].id });
      await reloadAllFromDb();
    },
    [reloadAllFromDb, updateSettings]
  );

  const handleUpdateMapAsset = useCallback(
    async (asset: MapAsset) => {
      await db.mapAssets.put(asset);
      await reloadAllFromDb();
    },
    [reloadAllFromDb]
  );

  const handleDeleteMapAsset = useCallback(
    async (assetId: string) => {
      await db.mapAssets.delete(assetId);
      const rest = await db.mapAssets.orderBy('order').toArray();
      if (rest.length > 0 && settings.activeMapAssetId === assetId) {
        await updateSettings({ activeMapAssetId: rest[0].id });
      }
      await reloadAllFromDb();
    },
    [reloadAllFromDb, settings.activeMapAssetId, updateSettings]
  );

  const selectedCircleRouteOrder = useMemo(() => {
    if (!selectedCircle || !activeRoutePlan) return null;
    const idx = activeRoutePlan.stops.findIndex(
      (s) =>
        normalizeSpaceKey(s.spaceKey) ===
        normalizeSpaceKey(selectedCircle.spaceKey)
    );
    return idx >= 0 ? idx + 1 : null;
  }, [selectedCircle, activeRoutePlan]);

  const selectedCircleImages = useMemo(
    () =>
      selectedCircle
        ? menuImages.filter((m) => m.spaceKey === selectedCircle.spaceKey)
        : [],
    [menuImages, selectedCircle]
  );

  const editingTargetImages = useMemo(() => {
    const sk = formInitial.existingCircle?.spaceKey;
    return sk ? menuImages.filter((m) => m.spaceKey === sk) : [];
  }, [formInitial, menuImages]);

  const lightboxImages = useMemo(
    () =>
      lightboxState
        ? menuImages.filter((m) => m.spaceKey === lightboxState.spaceKey)
        : [],
    [lightboxState, menuImages]
  );

  const activeDayStats = useMemo(() => {
    const list = circles.filter((c) => c.dayIndex === settings.activeDay);
    const done = list.filter((c) => c.status === 'purchased').length;
    const unvisited = list.filter((c) => c.status === 'unvisited').length;
    return { total: list.length, done, unvisited };
  }, [circles, settings.activeDay]);

  const googleConfigured = isGoogleSyncConfigured(googleConfig);

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-950 text-sm font-bold text-slate-300">
        オフラインデータベースを初期化しています...
      </div>
    );
  }

  return (
    <div
      className={`flex h-full flex-col ${
        settings.highContrast
          ? 'high-contrast bg-black text-white'
          : 'bg-slate-950 text-slate-100'
      }`}
    >
      {/* トップヘッダー：日程切替 ＆ Web/アプリリアルタイム同期 ＆ Googleワンタップ同期 */}
      <header className="hc-surface z-30 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3 py-2">
        <div className="flex items-center gap-1.5">
          <span className="rounded-lg bg-sky-500 px-2 py-0.5 text-xs font-black text-slate-950">
            {settings.eventName}
          </span>
          <div className="flex items-center gap-1">
            <CalendarDays className="hidden h-3.5 w-3.5 text-slate-400 md:block" />
            {Array.from({ length: Math.max(3, settings.dayCount) }, (_, i) => i + 1).map(
              (day) => (
                <button
                  key={day}
                  type="button"
                  onClick={() => {
                    void updateSettings({ activeDay: day });
                    setSelectedCircleId(null);
                    setSelectedEmptySeat(null);
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-extrabold transition ${
                    settings.activeDay === day
                      ? 'bg-amber-400 text-slate-950 shadow'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {day}日目
                </button>
              )
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-xs">
          {/* Web ⇔ アプリ ローカルリアルタイム同期ボタン */}
          {hubLinked && (
            <button
              type="button"
              onClick={() => {
                void syncLocalWithHub().then(() =>
                  showToast('🔄 Webとアプリのデータを最新状態に同期しました！')
                );
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-700/60 bg-sky-950/70 px-2 py-1 text-[11px] font-bold text-sky-300 hover:bg-sky-900"
              title="Webブラウザ・PCアプリ・同一Wi-Fiスマホアプリ間で自動リアルタイム同期中（クリックで今すぐ強制同期）"
            >
              <RefreshCw
                className={`h-3 w-3 ${isHubSyncing ? 'animate-spin text-sky-400' : ''}`}
              />
              <span className="hidden sm:inline">Web/アプリ自動同期中</span>
            </button>
          )}

          {/* Google ワンタップ同期ボタングループ */}
          <div className="inline-flex overflow-hidden rounded-lg shadow">
            <button
              type="button"
              disabled={isGoogleSyncing}
              onClick={() => void handleRunOneTapGoogleSync()}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-extrabold transition ${
                googleConfigured
                  ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                  : 'bg-emerald-900/80 text-emerald-200 hover:bg-emerald-800'
              }`}
              title={
                googleConfigured
                  ? 'ワンタップでGoogleドライブ・スプレッドシートと双方向同期します'
                  : 'Googleワンタップ同期を初期設定します'
              }
            >
              {isGoogleSyncing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Cloud className="h-3.5 w-3.5" />
              )}
              <span>{googleConfigured ? 'Google同期' : 'Google連携'}</span>
            </button>
            {googleConfigured && (
              <button
                type="button"
                onClick={() => setGoogleModalOpen(true)}
                className="border-l border-emerald-700/50 bg-emerald-600 px-1.5 py-1 text-slate-950 hover:bg-emerald-400"
                title="Google連携設定を開く"
              >
                <Settings className="h-3 w-3" />
              </button>
            )}
          </div>

          {canInstall && (
            <button
              type="button"
              onClick={() => void promptInstall()}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-2.5 py-1 text-[11px] font-extrabold text-white shadow hover:bg-indigo-400"
            >
              <Download className="h-3.5 w-3.5" />
              <span>アプリ化</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setGlobalMemoOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/60 bg-amber-950/60 px-2 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-900/70"
            title="他の人に渡せる場所＋購入品メモ（値段なし）.txtをダウンロード"
          >
            <FileText className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">メモtxt</span>
          </button>

          <button
            type="button"
            onClick={() => setPhoneShareOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[11px] font-bold text-sky-300 hover:bg-slate-700"
          >
            <QrCode className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">QR共有</span>
          </button>

          <span className="hidden rounded-lg bg-slate-800 px-2 py-1 font-mono text-[11px] font-bold text-slate-200 md:inline-block">
            <strong className="text-emerald-400">{activeDayStats.done}</strong>/
            {activeDayStats.total}
          </span>

          <span
            title={
              isOnline
                ? 'オンライン（圏外でも動作します）'
                : '圏外オフライン動作中'
            }
            className={`inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-bold ${
              isOnline
                ? 'bg-emerald-950 text-emerald-300'
                : 'bg-amber-950 text-amber-300'
            }`}
          >
            {isOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
          </span>
        </div>
      </header>

      {toastBanner && (
        <div className="z-40 flex items-center justify-center gap-2 bg-emerald-600 px-3 py-1.5 text-xs font-extrabold text-white shadow">
          <Check className="h-4 w-4 flex-none" />
          <span className="truncate">{toastBanner}</span>
        </div>
      )}

      {/* メインコンテンツ領域 */}
      <main className="relative flex-1 overflow-hidden">
        {activeTab === 'map' && (
          <>
            <MapTab
              eventName={settings.eventName}
              activeDay={settings.activeDay}
              highContrast={settings.highContrast}
              mapAssets={mapAssets}
              activeMapAsset={activeMapAsset}
              blockDefinitions={blockDefinitions}
              circles={circles}
              menuImages={menuImages}
              activeRoutePlan={activeRoutePlan}
              selectedCircleId={selectedCircleId}
              selectedEmptySeat={selectedEmptySeat}
              manualAdjustCircle={manualAdjustCircle}
              focusTargetSpaceKey={focusTargetSpaceKey}
              isImportingClipboard={isImportingClipboard}
              onOneTapClipboardImport={handleOneTapClipboardImport}
              onClearFocusTarget={() => setFocusTargetSpaceKey(null)}
              onSelectMapAsset={(id) => void updateSettings({ activeMapAssetId: id })}
              onSwitchDay={(d) => void updateSettings({ activeDay: d })}
              onToggleHighContrast={() =>
                void updateSettings({ highContrast: !settings.highContrast })
              }
              onSelectCircle={(c) => setSelectedCircleId(c?.id ?? null)}
              onSelectEmptySeat={setSelectedEmptySeat}
              onQuickPurchaseCircle={(c) => handleUpdateCircleStatus(c, 'purchased')}
              onUndoLastStatus={undoSnapshot ? handleUndoLastStatus : null}
              lastUndoLabel={undoSnapshot?.label}
              onSaveBlockDefinition={handleSaveBlockDefinition}
              onBulkSaveBlockDefinitions={handleBulkSaveBlockDefinitions}
              onDeleteBlockDefinition={handleDeleteBlockDefinition}
              onSaveManualAdjust={async (circle, rect) => {
                await db.circles.put({
                  ...circle,
                  manualRect: rect,
                  updatedAt: Date.now(),
                });
                setManualAdjustCircle(null);
                await reloadAllFromDb();
                scheduleAllAutoSyncs();
              }}
              onCancelManualAdjust={() => setManualAdjustCircle(null)}
              onJumpToPdfSettings={() => setActiveTab('budget')}
            />

            {!manualAdjustCircle && (
              <SeatDetailSheet
                eventName={settings.eventName}
                activeDay={settings.activeDay}
                selectedCircle={selectedCircle}
                selectedEmptySeat={selectedEmptySeat}
                menuImages={selectedCircleImages}
                isInActiveRoute={selectedCircleRouteOrder !== null}
                routeOrderNumber={selectedCircleRouteOrder}
                onClose={() => {
                  setSelectedCircleId(null);
                  setSelectedEmptySeat(null);
                }}
                onUpdateStatus={handleUpdateCircleStatus}
                onUpdateItemPurchasedQty={handleUpdateItemPurchasedQty}
                onEditCircle={(circle) => {
                  openCircleModal({ existingCircle: circle });
                }}
                onCreateAtEmptySeat={(hit) => {
                  setSelectedEmptySeat(null);
                  openCircleModal({
                    prefill: {
                      dayIndex: settings.activeDay,
                      hall: hit.hall,
                      block: hit.block,
                      spaceNo: hit.spaceNo,
                      spaceSide: hit.spaceSide,
                      locationType: ['ア', 'A', 'N', 'あ', 'め', 'a'].includes(
                        hit.block
                      )
                        ? 'wall'
                        : 'island',
                      spaceDetected: true,
                    },
                  });
                }}
                onQuickAddToRoute={handleQuickAddToRoute}
                onAddMenuImages={handleAddMenuImages}
                onOpenLightbox={(idx) => {
                  if (selectedCircle) {
                    setLightboxState({
                      spaceKey: selectedCircle.spaceKey,
                      index: idx,
                    });
                  }
                }}
                onStartManualAdjust={(circle) => {
                  setSelectedCircleId(null);
                  setManualAdjustCircle(circle);
                }}
                onResetManualAdjust={async (circle) => {
                  await db.circles.put({
                    ...circle,
                    manualRect: null,
                    updatedAt: Date.now(),
                  });
                  await reloadAllFromDb();
                  scheduleAllAutoSyncs();
                }}
              />
            )}
          </>
        )}

        {activeTab === 'circles' && (
          <CirclesTab
            eventName={settings.eventName}
            dayCount={settings.dayCount}
            activeDay={settings.activeDay}
            circles={circles}
            blockDefinitions={blockDefinitions}
            menuImages={menuImages}
            routePlans={routePlans}
            onSwitchDay={(d) => void updateSettings({ activeDay: d })}
            onOpenCreateModal={(prefill) => {
              openCircleModal({ prefill });
            }}
            onOpenEditModal={(circle) => {
              openCircleModal({ existingCircle: circle });
            }}
            onQuickSaveCircles={handleQuickSaveCircles}
            onUpdateStatus={handleUpdateCircleStatus}
            onJumpToMapSeat={(circle) => {
              setFocusTargetSpaceKey(circle.id);
              setActiveTab('map');
            }}
            onOpenCircleImages={(spaceKey) =>
              setLightboxState({ spaceKey, index: 0 })
            }
          />
        )}

        {activeTab === 'routes' && (
          <RoutesTab
            eventName={settings.eventName}
            dayCount={settings.dayCount}
            activeDay={settings.activeDay}
            circles={circles}
            blockDefinitions={blockDefinitions}
            routePlans={routePlans}
            defaultWaits={settings.defaultWaits}
            defaultHallPenalty={settings.hallMovePenaltyMin}
            onSwitchDay={(d) => void updateSettings({ activeDay: d })}
            onSaveRoutePlan={handleSaveRoutePlan}
            onSetActiveRoutePlan={handleSetActiveRoutePlan}
            onDeleteRoutePlan={handleDeleteRoutePlan}
            onJumpToMapSeat={(circle) => {
              setFocusTargetSpaceKey(circle.id);
              setActiveTab('map');
            }}
          />
        )}

        {activeTab === 'budget' && (
          <BudgetSyncSettingsTab
            settings={settings}
            mapAssets={mapAssets}
            blockDefinitions={blockDefinitions}
            circles={circles}
            routePlans={routePlans}
            onUpdateSettings={updateSettings}
            onApplySyncMerge={handleApplySyncMerge}
            onAddMapAssets={handleAddMapAssets}
            onUpdateMapAsset={handleUpdateMapAsset}
            onDeleteMapAsset={handleDeleteMapAsset}
            onImportBlockDefinitions={handleBulkSaveBlockDefinitions}
            onResetSampleData={async () => {
              await resetToSampleData(true);
              await reloadAllFromDb();
              scheduleAllAutoSyncs();
            }}
          />
        )}
      </main>

      {/* 下部4タブナビゲーション */}
      <nav className="hc-surface z-30 grid grid-cols-4 border-t border-slate-800 bg-slate-900">
        {(
          [
            { id: 'map', label: 'マップ', icon: MapIcon },
            { id: 'circles', label: `サークル(${circles.length})`, icon: ListChecks },
            { id: 'routes', label: 'ルート精査', icon: RouteIcon },
            { id: 'budget', label: '予算・同期・設定', icon: Coins },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-extrabold transition sm:flex-row sm:gap-2 sm:py-3 sm:text-xs ${
                active
                  ? 'border-t-2 border-sky-400 bg-slate-800/90 text-sky-400'
                  : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* サークル登録・編集モーダル */}
      <CircleFormModal
        key={modalSessionKey}
        isOpen={formOpen}
        dayCount={settings.dayCount}
        defaultDay={settings.activeDay}
        initial={formInitial}
        allCircles={circles}
        existingImages={editingTargetImages}
        onClose={closeCircleModal}
        onSave={async (circle, newImgs, prevKey) => {
          await handleSaveCircleWithImages(circle, newImgs, prevKey);
          setFocusTargetSpaceKey(circle.id);
          setActiveTab('map');
        }}
        onDeleteCircle={handleDeleteCircle}
        onDeleteImage={handleDeleteMenuImage}
        onPreviewImage={(idx) => {
          const sk = formInitial.existingCircle?.spaceKey;
          if (sk) setLightboxState({ spaceKey: sk, index: idx });
        }}
      />

      {/* Google ワンタップ連携モーダル */}
      <GoogleSyncModal
        isOpen={googleModalOpen}
        config={googleConfig}
        isSyncing={isGoogleSyncing}
        onClose={() => setGoogleModalOpen(false)}
        onChangeConfig={(cfg) => {
          setGoogleConfig(cfg);
          void syncLocalWithHub();
        }}
        onRunOneTapSync={(cfg) => handleRunOneTapGoogleSync(cfg)}
      />

      {/* スマホかんたん共有モーダル */}
      <PhoneShareModal
        isOpen={phoneShareOpen}
        eventName={settings.eventName}
        dayCount={settings.dayCount}
        blockDefinitions={blockDefinitions}
        circles={circles}
        routePlans={routePlans}
        menuImages={menuImages}
        onClose={() => setPhoneShareOpen(false)}
        onPullFromPcBridge={handlePullFromPcBridge}
        onImportJsonFile={async (file) => {
          const txt = await file.text();
          const payload = parseSyncJsonText(txt);
          const merged = mergeSyncPayload(
            {
              event: { name: settings.eventName, dayCount: settings.dayCount },
              circles,
              blockDefinitions,
              routePlans,
            },
            payload
          );
          await handleApplySyncMerge(merged);
        }}
      />

      {/* 配布・おつかい用 場所メモ(.txt)出力モーダル */}
      <LocationMemoModal
        isOpen={globalMemoOpen}
        eventName={settings.eventName}
        dayCount={settings.dayCount}
        initialScope={settings.activeDay}
        allCircles={circles}
        routePlans={routePlans}
        onClose={() => setGlobalMemoOpen(false)}
      />

      {/* お品書き画像 全画面拡大ビューア */}
      {lightboxState && lightboxImages.length > 0 && (
        <MenuLightbox
          images={lightboxImages}
          initialIndex={lightboxState.index}
          title="保存済お品書き画像（ダブルタップ・ボタンで拡大）"
          onClose={() => setLightboxState(null)}
          onDelete={(id) => void handleDeleteMenuImage(id)}
        />
      )}
    </div>
  );
};

export default App;
