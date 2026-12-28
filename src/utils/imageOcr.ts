import { ParsedCircleDraft, parseAnnouncementText } from '../core/postParser';
import { compressImageFile } from './imageCompressor';
import { resolveXMetadataFromInput } from './xUrlResolver';

export interface CompressedPhotoData {
  dataUrl: string;
  width: number;
  height: number;
}

export interface SmartImportAnalysisResult {
  draft: ParsedCircleDraft;
  attachedImages: CompressedPhotoData[];
  ocrUsed: boolean;
}

/**
 * 画像（DataURL または https://pbs.twimg.com/... URL）から日本語＋英数字テキストをOCR抽出する
 * 1. PCローカルサーバー稼働時は Windows標準の超高速日本語OCR (約0.3秒) を優先使用
 * 2. 外出先・スマホ単体時はブラウザ内 Tesseract.js (jpn+eng) へ自動フォールバック
 */
export async function recognizeJapaneseOcrFromImage(
  source: { dataUrl?: string; imageUrl?: string }
): Promise<string> {
  // 1. ローカル高速OCRエンドポイントを試行
  try {
    const res = await fetch('/__ocr_image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(source),
    });
    if (res.ok) {
      const data = (await res.json()) as { text?: string; fallback?: boolean };
      if (!data.fallback && typeof data.text === 'string' && data.text.trim()) {
        return data.text.trim();
      }
    }
  } catch {
    // ブラウザ内OCRへフォールバック
  }

  // 2. ブラウザ内 Tesseract.js フォールバック
  const imgSrc = source.dataUrl || source.imageUrl;
  if (!imgSrc) return '';
  try {
    const Tesseract = await import('tesseract.js');
    const result = await Tesseract.recognize(imgSrc, 'jpn+eng');
    return result?.data?.text?.trim() || '';
  } catch {
    return '';
  }
}

/**
 * ツイートに添付されたお品書き画像URLをダウンロード＆リサイズ圧縮する
 */
export async function downloadAndCompressTweetPhotos(
  photoUrls: string[],
  maxImages = 2
): Promise<CompressedPhotoData[]> {
  const targets = photoUrls.slice(0, maxImages);
  const results: CompressedPhotoData[] = [];

  for (const url of targets) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const blob = await res.blob();
      const compressed = await compressImageFile(blob, 1500, 0.84);
      results.push(compressed);
    } catch {
      // ignore individual photo fetch error
    }
  }

  return results;
}

/**
 * テキスト/XのURL/貼り付け画像ファイルを丸ごと解析する統合スマートローダー
 * - ツイートURLに添付されたお品書き画像を自動取得して attachedImages に格納
 * - テキストやプロフィールからスペース番号が取れなかった場合（またはお品書き画像のみ渡された場合）、
 *   自動的に画像をOCR読み取りしてスペース番号（A-15b→東7、あ24b→西2、マ-18b→東3 等）と価格を抽出する
 */
export async function analyzeInputWithTweetAndImageOcr(params: {
  rawText: string;
  fallbackDayIndex: number;
  imageFiles?: File[];
  onProgressStatus?: (msg: string) => void;
}): Promise<SmartImportAnalysisResult> {
  const { rawText, fallbackDayIndex, imageFiles, onProgressStatus } = params;
  const attachedImages: CompressedPhotoData[] = [];

  // 1. ユーザーが直接お品書き画像ファイルを渡した場合、先に圧縮
  if (imageFiles && imageFiles.length > 0) {
    onProgressStatus?.('お品書き画像を読み込み中...');
    for (const f of imageFiles.slice(0, 3)) {
      if (f.type.startsWith('image/')) {
        attachedImages.push(await compressImageFile(f));
      }
    }
  }

  // 2. XのURLや@IDが含まれていればツイート本文・プロフィール・添付画像URLを取得
  const cleanText = rawText.trim();
  const hasXUrlOrHandle =
    /(?:x\.com|twitter\.com|fixupx\.com|vxtwitter\.com)\/(?:i\/web\/|[A-Za-z0-9_]+\/)/i.test(
      cleanText
    ) ||
    /(?:x\.com|twitter\.com)\/[A-Za-z0-9_]+/i.test(cleanText) ||
    /^@[A-Za-z0-9_]{2,20}$/.test(cleanText);

  let resolvedX = null;
  if (hasXUrlOrHandle) {
    onProgressStatus?.('Xからツイート・プロフィール情報を取得中...');
    resolvedX = await resolveXMetadataFromInput(cleanText);
  }

  // ツイートに添付画像（お品書き等）があれば自動取得してお品書き画像として添付
  if (resolvedX?.photoUrls && resolvedX.photoUrls.length > 0 && attachedImages.length === 0) {
    onProgressStatus?.('ツイートの添付お品書き画像を取得中...');
    const downloaded = await downloadAndCompressTweetPhotos(resolvedX.photoUrls, 2);
    attachedImages.push(...downloaded);
  }

  // 3. まずテキスト＋ツイート本文＋プロフィール情報で1次解析
  let draft = parseAnnouncementText(cleanText, fallbackDayIndex, resolvedX, null);
  let ocrUsed = false;

  // 4. スペース番号が本文に書かれていなかった（画像お品書きのみ）場合、または価格情報が無い場合は添付画像をOCR読み取り！
  const needsOcr =
    (!draft.spaceDetected || draft.items.length === 0) &&
    (attachedImages.length > 0 || (resolvedX?.photoUrls?.length ?? 0) > 0);

  if (needsOcr) {
    onProgressStatus?.('お品書き画像内の文字（スペース番号・価格）をOCR読み取り中...');
    const ocrTexts: string[] = [];

    if (attachedImages.length > 0) {
      for (const img of attachedImages.slice(0, 2)) {
        const t = await recognizeJapaneseOcrFromImage({ dataUrl: img.dataUrl });
        if (t) ocrTexts.push(t);
      }
    } else if (resolvedX?.photoUrls?.length) {
      for (const url of resolvedX.photoUrls.slice(0, 2)) {
        const t = await recognizeJapaneseOcrFromImage({ imageUrl: url });
        if (t) ocrTexts.push(t);
      }
    }

    const combinedOcr = ocrTexts.join('\n').trim();
    if (combinedOcr) {
      ocrUsed = true;
      draft = parseAnnouncementText(
        cleanText,
        fallbackDayIndex,
        resolvedX,
        combinedOcr
      );
    }
  }

  return {
    draft,
    attachedImages,
    ocrUsed,
  };
}
