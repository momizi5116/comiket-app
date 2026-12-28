import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { MapAsset } from '../types';

// 完全オフライン動作のため、CDNではなくローカルバンドルされたWorkerを使用する
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface RenderedPdfPage {
  pageNumber: number;
  imageDataUrl: string;
  width: number;
  height: number;
}

export interface C109PresetPdfMeta {
  presetId: string;
  label: string;
  url: string;
  hallGroup: string;
  halls: string[];
}

export const C109_PRESET_PDFS: C109PresetPdfMeta[] = [
  {
    presetId: 'c109_e123',
    label: 'C109 公式 東1・2・3ホール配置図 (B4 PDF)',
    url: './preset-maps/C109Map_e123_B4.pdf',
    hallGroup: '東1-3',
    halls: ['東1', '東2', '東3'],
  },
  {
    presetId: 'c109_e7',
    label: 'C109 公式 東7ホール配置図 (B4 PDF)',
    url: './preset-maps/C109Map_e7_B4.pdf',
    hallGroup: '東7',
    halls: ['東7'],
  },
  {
    presetId: 'c109_w12',
    label: 'C109 公式 西1・2ホール配置図 (B4 PDF)',
    url: './preset-maps/C109Map_w12_B4.pdf',
    hallGroup: '西1-2',
    halls: ['西1', '西2'],
  },
  {
    presetId: 'c109_s12',
    label: 'C109 公式 南1・2ホール配置図 (B4 PDF)',
    url: './preset-maps/C109Map_s12_B4.pdf',
    hallGroup: '南1-2',
    halls: ['南1', '南2'],
  },
];

/**
 * PDF ArrayBuffer の全ページを高解像度画像（オフラインキャッシュ用）へレンダリングする
 */
export async function renderPdfToImages(
  pdfBuffer: ArrayBuffer,
  options?: {
    maxLongEdgePx?: number;
    onProgress?: (current: number, total: number) => void;
  }
): Promise<RenderedPdfPage[]> {
  const maxLongEdgePx = options?.maxLongEdgePx ?? 2800;
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(pdfBuffer) });
  const pdfDoc = await loadingTask.promise;
  const results: RenderedPdfPage[] = [];

  for (let p = 1; p <= pdfDoc.numPages; p++) {
    options?.onProgress?.(p, pdfDoc.numPages);
    const page = await pdfDoc.getPage(p);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(
      3.5,
      Math.max(1.5, maxLongEdgePx / Math.max(baseViewport.width, baseViewport.height))
    );
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('PDFレンダリング用のCanvasコンテキストを取得できませんでした。');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      viewport,
    }).promise;

    // 文字エッジがシャープかつ容量効率の良い高品質JPEG/PNGを選択（B4白黒配置図はJPEG quality 0.90で極めて鮮明＆軽量）
    const imageDataUrl = canvas.toDataURL('image/jpeg', 0.9);
    results.push({
      pageNumber: p,
      imageDataUrl,
      width: canvas.width,
      height: canvas.height,
    });
  }

  return results;
}

/**
 * ファイル名からホールグループと対象ホール配列を自動推定する
 */
export function guessHallMetaFromFilename(filename: string): {
  hallGroup: string;
  halls: string[];
} {
  const lower = filename.toLowerCase();
  if (lower.includes('e123') || filename.includes('東1')) {
    return { hallGroup: '東1-3', halls: ['東1', '東2', '東3'] };
  }
  if (lower.includes('e456') || filename.includes('東4')) {
    return { hallGroup: '東4-6', halls: ['東4', '東5', '東6'] };
  }
  if (lower.includes('e7') || filename.includes('東7')) {
    return { hallGroup: '東7', halls: ['東7'] };
  }
  if (lower.includes('w12') || filename.includes('西')) {
    return { hallGroup: '西1-2', halls: ['西1', '西2'] };
  }
  if (lower.includes('s12') || filename.includes('南')) {
    return { hallGroup: '南1-2', halls: ['南1', '南2'] };
  }
  return { hallGroup: '東1-3', halls: ['東1', '東2', '東3'] };
}

/**
 * ファイル名から C109 公式プリセット配置図に該当するかを判定する
 */
export function matchC109PresetFromFilename(
  filename: string
): C109PresetPdfMeta | undefined {
  const lower = filename.toLowerCase();
  if (lower.includes('e123') || filename.includes('東1')) {
    return C109_PRESET_PDFS.find((p) => p.presetId === 'c109_e123');
  }
  if (lower.includes('e7') || filename.includes('東7')) {
    return C109_PRESET_PDFS.find((p) => p.presetId === 'c109_e7');
  }
  if (lower.includes('w12') || filename.includes('西')) {
    return C109_PRESET_PDFS.find((p) => p.presetId === 'c109_w12');
  }
  if (lower.includes('s12') || filename.includes('南')) {
    return C109_PRESET_PDFS.find((p) => p.presetId === 'c109_s12');
  }
  return undefined;
}

export async function importPdfFileToMapAssets(
  file: File,
  existingOrderBase = 10,
  onProgress?: (current: number, total: number) => void
): Promise<MapAsset[]> {
  const matchedPreset = matchC109PresetFromFilename(file.name);

  // 画像ファイル（PNG / JPG / WebP 等）が選択された場合もそのまま高解像度マップとして取り込む
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
    const bitmapUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('マップ画像の読み込みに失敗しました。'));
        el.src = bitmapUrl;
      });
      const maxEdge = 2800;
      const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D コンテキストを初期化できませんでした。');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      const baseName = file.name.replace(/\.[^.]+$/, '');
      const meta = matchedPreset
        ? { hallGroup: matchedPreset.hallGroup, halls: matchedPreset.halls }
        : guessHallMetaFromFilename(file.name);
      const now = Date.now();
      return [
        {
          id: matchedPreset ? `map_${matchedPreset.presetId}_p1` : `map_img_${now}`,
          name: matchedPreset
            ? `C109 ${matchedPreset.hallGroup}ホール (公式PDF)`
            : `${baseName} (${meta.hallGroup})`,
          hallGroup: meta.hallGroup,
          halls: meta.halls,
          imageDataUrl: canvas.toDataURL('image/jpeg', 0.9),
          width: w,
          height: h,
          sourceType: 'image',
          presetId: matchedPreset?.presetId,
          order: existingOrderBase,
          createdAt: now,
        },
      ];
    } finally {
      URL.revokeObjectURL(bitmapUrl);
    }
  }

  const buffer = await file.arrayBuffer();
  const pages = await renderPdfToImages(buffer, { onProgress });
  const baseName = file.name.replace(/\.pdf$/i, '');
  const meta = matchedPreset
    ? { hallGroup: matchedPreset.hallGroup, halls: matchedPreset.halls }
    : guessHallMetaFromFilename(file.name);
  const now = Date.now();

  return pages.map((pg, idx) => ({
    id: matchedPreset
      ? `map_${matchedPreset.presetId}_p${pg.pageNumber}`
      : `map_pdf_${now}_${pg.pageNumber}`,
    name: matchedPreset
      ? pages.length > 1
        ? `${matchedPreset.label} (P.${pg.pageNumber})`
        : `C109 ${matchedPreset.hallGroup}ホール (公式PDF)`
      : pages.length > 1
        ? `${baseName} (P.${pg.pageNumber})`
        : `${baseName} (${meta.hallGroup})`,
    hallGroup: meta.hallGroup,
    halls: meta.halls,
    imageDataUrl: pg.imageDataUrl,
    width: pg.width,
    height: pg.height,
    sourceType: 'pdf',
    presetId: matchedPreset?.presetId,
    order: existingOrderBase + idx,
    createdAt: now + idx,
  }));
}

export async function loadC109PresetPdfToMapAssets(
  preset: C109PresetPdfMeta,
  existingOrderBase = 10
): Promise<MapAsset[]> {
  const res = await fetch(preset.url);
  if (!res.ok) {
    throw new Error(`プリセットPDFの取得に失敗しました (${res.status})`);
  }
  const buffer = await res.arrayBuffer();
  const pages = await renderPdfToImages(buffer);
  const now = Date.now();

  return pages.map((pg, idx) => ({
    id: `map_${preset.presetId}_p${pg.pageNumber}`,
    name:
      pages.length > 1
        ? `${preset.label} (P.${pg.pageNumber})`
        : `C109 ${preset.hallGroup}ホール (公式PDF)`,
    hallGroup: preset.hallGroup,
    halls: preset.halls,
    imageDataUrl: pg.imageDataUrl,
    width: pg.width,
    height: pg.height,
    sourceType: 'pdf',
    presetId: preset.presetId,
    order: existingOrderBase + idx,
    createdAt: now + idx,
  }));
}
