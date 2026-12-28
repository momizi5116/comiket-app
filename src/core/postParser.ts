import {
  DistributionItem,
  LocationType,
  PriorityLevel,
  SpaceSide,
} from '../types';
import {
  inferHallFromBlockChar,
  normalizeBlock,
  normalizeHall,
  toHalfWidth,
} from './seatLocator';
import type { ResolvedXMetadata } from '../utils/xUrlResolver';

export interface ParsedCircleDraft {
  dayIndex: number;
  hall: string;
  block: string;
  spaceNo: number;
  spaceSide: SpaceSide;
  locationType: LocationType;
  circleName: string;
  authorName: string;
  priority: PriorityLevel;
  xUrl: string;
  xHandle: string;
  pixivUrl: string;
  catalogUrl: string;
  menuUrls: string[];
  items: DistributionItem[];
  memo: string;
  spaceDetected: boolean;
  detectedSource?: 'input' | 'tweet' | 'profile' | 'image_ocr';
}

const WALL_BLOCKS = new Set(['ア', 'A', 'N', 'あ', 'め', 'a']);

// C109公式マップに実在する有効ブロック文字セット
const VALID_KATAKANA_BLOCKS = new Set(
  'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユ'.split('')
);
const VALID_HIRAGANA_BLOCKS = new Set(
  'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめ'.split('')
);
const VALID_UPPER_BLOCKS = new Set('ABCDEFGHIJKLMNOPQRSTUVW'.split(''));
const VALID_LOWER_BLOCKS = new Set('abcdefghijklmnopqrst'.split(''));

// 紙サイズ・イベント名・規格名等の誤認除外リスト
const NON_SPACE_TOKENS = new Set([
  'A1',
  'A2',
  'A3',
  'A4',
  'A5',
  'A6',
  'A7',
  'B1',
  'B2',
  'B3',
  'B4',
  'B5',
  'B6',
  'B7',
  'R15',
  'R18',
  'C99',
  'C10',
  '2D',
  '3D',
  'S1',
  'S2',
  'W1',
  'W2',
  'E1',
  'E2',
  'E3',
  'E7',
]);

// 数字の直後にこれらが続く場合はスペース番号ではなく金額・日付・ページ数・時刻等とみなす
const NON_SPACE_UNIT_SUFFIX_RE =
  /^\s*(?:円|yen|YEN|p|P|ページ|頁|部|冊|枚|種|個|点|限|時|分|秒|日|月|年|歳|回|階|番線|人|本|話|巻|章|%|％|万|千)/u;

interface ExtractedSpaceInfo {
  hall: string;
  block: string;
  spaceNo: number;
  spaceSide: SpaceSide;
  dayIndex: number | null;
}

export interface SpaceExtractOptions {
  hasComiketContext?: boolean;
  isProfileName?: boolean;
  knownHandles?: string[];
}

/**
 * OCR出力特有の1文字ずつの空白（例: "3 日 目 東 7 A - 1 5 b" や "新 刊 セ ッ ト 1 5 0 0 円"）を整えつつ、
 * 通常の日本語単語とブロック文字の間の空白（例: "白銀ソラ マ18b"、"新刊セット ク12a"）は壊さず維持する。
 */
export function normalizeOcrAndTweetText(raw: string): string {
  // 全角「＠」はTwitterメンションではなくユーザー名の場所区切り（例: 山田＠A15a）なので先に区切り記号として保護
  const preProtected = raw.replace(/＠/g, ' ｜ ');
  let s = toHalfWidth(preProtected);

  // 単独1文字ずつ空白で分断された日本語文字の連続（OCR出力）のみを結合する
  s = s.replace(
    /(?<![一-龯ァ-ヶぁ-ん])([一-龯ァ-ヶぁ-ん])(?:\s+([一-龯ァ-ヶぁ-ん])(?![一-龯ァ-ヶぁ-ん]))+/gu,
    (match) => match.replace(/\s+/g, '')
  );

  // OCRで頻出する日程・会場キーワードの分断や誤字（カタカナ「ニ日目」、長音「ー日目」、「3日日」など）を補正
  s = s
    .replace(/([1-3一二三ニ壱弐参①②③⑴⑵⑶⒈⒉⒊])\s*日\s*[目日]/gu, '$1日目')
    .replace(/(?<![0-9A-Za-z一二三ニ参])-\s*日\s*目/gu, '1日目')
    .replace(/最\s*終\s*日/gu, '最終日')
    .replace(/大\s*晦\s*日/gu, '大晦日')
    .replace(/初\s*日/gu, '初日')
    .replace(/([火水木])\s*曜(?:\s*日)?/gu, '$1曜日')
    .replace(/([東西南])\s+([1-8])(?![0-9])/gu, '$1$2')
    .replace(/((?:\d[\s,]*){2,5}\d)\s*円/gu, (_, nums: string) => nums.replace(/\s+/g, '') + '円');

  return s;
}

/**
 * テキスト・ユーザー名・文章中から日程（1日目 / 2日目 / 3日目）を幅広く抽出する。
 * 「三日目」「3日目」「最終日」「大晦日」「31日」「(木)」「【木】」「木曜」「Day3」やOCR誤字「ニ日目」等に対応。
 */
export function extractDayFromText(text: string): number | null {
  if (!text || !text.trim()) return null;
  const norm = normalizeOcrAndTweetText(text);

  // 1. 明示的な「N日目」表記（漢数字・算用数字・丸数字・大字・カタカナ「ニ」誤字対応）
  const dayNumMatch = norm.match(/([1-3一二三ニ壱弐参①②③⑴⑵⑶⒈⒉⒊])\s*日目/u);
  if (dayNumMatch) {
    const mapDay: Record<string, number> = {
      '1': 1,
      一: 1,
      壱: 1,
      '①': 1,
      '⑴': 1,
      '⒈': 1,
      '2': 2,
      二: 2,
      ニ: 2,
      弐: 2,
      '②': 2,
      '⑵': 2,
      '⒉': 2,
      '3': 3,
      三: 3,
      参: 3,
      '③': 3,
      '⑶': 3,
      '⒊': 3,
    };
    if (mapDay[dayNumMatch[1]]) {
      return mapDay[dayNumMatch[1]];
    }
  }

  // 2. 初日 / 最終日 / 大晦日 / Day 1~3
  if (/最終日|大晦日|\bday\s*[-.:]?\s*3\b|\b3rd\s*day\b/iu.test(norm)) return 3;
  if (/\bday\s*[-.:]?\s*2\b|\b2nd\s*day\b/iu.test(norm)) return 2;
  if (/初日|\bday\s*[-.:]?\s*1\b|\b1st\s*day\b/iu.test(norm)) return 1;

  // 3. C109開催日付（12/29=1日目, 12/30=2日目, 12/31=3日目）
  if (/12\s*[/月.-]\s*31(?:\s*日)?/u.test(norm)) return 3;
  if (/12\s*[/月.-]\s*30(?:\s*日)?/u.test(norm)) return 2;
  if (/12\s*[/月.-]\s*29(?:\s*日)?/u.test(norm)) return 1;

  // 月省略の「29日」「30日」「31日」（「あと30日」「残り30日」等のカウントダウンは除外）
  if (!/(?:あと|残り|全)\s*(?:29|30|31)\s*日/u.test(norm)) {
    if (/(?<![0-9/月.-])31\s*日/u.test(norm)) return 3;
    if (/(?<![0-9/月.-])30\s*日/u.test(norm)) return 2;
    if (/(?<![0-9/月.-])29\s*日/u.test(norm)) return 1;
  }

  // 4. 曜日表記（C109: 1日目=火, 2日目=水, 3日目=木）
  if (
    /木曜(?:日)?|[(\[【［〈《<]\s*木\s*[)\]】］〉》>]|(?:C10\d|コミケ|冬コミ)[\s/・:：-]*木(?![一-龯])/iu.test(
      norm
    )
  ) {
    return 3;
  }
  if (
    /水曜(?:日)?|[(\[【［〈《<]\s*水\s*[)\]】］〉》>]|(?:C10\d|コミケ|冬コミ)[\s/・:：-]*水(?![一-龯])/iu.test(
      norm
    )
  ) {
    return 2;
  }
  if (
    /火曜(?:日)?|[(\[【［〈《<]\s*火\s*[)\]】］〉》>]|(?:C10\d|コミケ|冬コミ)[\s/・:：-]*火(?![一-龯])/iu.test(
      norm
    )
  ) {
    return 1;
  }

  return null;
}

/**
 * テキスト群にコミケ告知・配置に関する文脈語が含まれているか判定する
 */
export function detectComiketContext(text: string): boolean {
  if (!text) return false;
  const norm = normalizeOcrAndTweetText(text);
  if (extractDayFromText(norm) !== null) return true;
  return /C10\d|コミケ|コミックマーケット|冬コミ|夏コミ|お品書き|新刊|既刊|頒布|スペース|配置|サークル|東[1-8東西ホール地区]|西[1-4ホール地区]|南[1-4ホール地区]|ビッグサイト|貴サークル/iu.test(
    norm
  );
}

function isValidC109BlockAndNo(block: string, spaceNo: number): boolean {
  if (!block || block.length !== 1 || Number.isNaN(spaceNo) || spaceNo < 1 || spaceNo > 95) {
    return false;
  }
  if (VALID_KATAKANA_BLOCKS.has(block)) {
    return block === 'ア' ? spaceNo <= 95 : spaceNo <= 60;
  }
  if (VALID_UPPER_BLOCKS.has(block)) {
    return spaceNo <= 48;
  }
  if (VALID_HIRAGANA_BLOCKS.has(block)) {
    return block === 'あ' || block === 'め' ? spaceNo <= 73 : spaceNo <= 52;
  }
  if (VALID_LOWER_BLOCKS.has(block)) {
    return block === 'a' ? spaceNo <= 54 : spaceNo <= 46;
  }
  return false;
}

function katakanaToHiraganaChar(ch: string): string {
  const code = ch.charCodeAt(0);
  if (code >= 0x30a1 && code <= 0x30f3) {
    return String.fromCharCode(code - 0x60);
  }
  return ch;
}

/**
 * ホール指定（東/西/南）とブロック文字（大小・かな種）に表記ゆれがある場合でも
 * C109の実在ホール＆正規ブロック文字へスマートに補正する。
 * 例: 「東 g-15b」→ 東7 G-15b / 「南 K-08b」→ 南1 k-08b / 「西 ヘ-10a」→ 西1 へ-10a
 */
function resolveAccurateHallAndBlock(
  rawHallInput: string,
  rawBlockInput: string,
  spaceNo: number
): { hall: string; block: string } | null {
  let block = normalizeBlock(rawBlockInput);
  if (!block || block.length !== 1) return null;

  const cleanHall = normalizeHall(rawHallInput);
  if (cleanHall.startsWith('東')) {
    if (/^[a-w]$/.test(block)) {
      // 「東 a-15a」「東7 g15b」など小文字で書かれた東7ブロックを大文字へ自動補正
      block = block.toUpperCase();
    } else if (VALID_HIRAGANA_BLOCKS.has(block)) {
      // 東ホールにはひらがなブロックは存在しないため（「東に 10」等の助詞誤認を防止）不一致とする
      return null;
    }
  } else if (cleanHall.startsWith('南')) {
    if (/^[A-T]$/.test(block)) {
      // 「南 K-08b」など大文字で書かれた南ブロックを小文字へ自動補正
      block = block.toLowerCase();
    } else if (VALID_HIRAGANA_BLOCKS.has(block) || VALID_KATAKANA_BLOCKS.has(block)) {
      return null;
    }
  } else if (cleanHall.startsWith('西')) {
    if (VALID_KATAKANA_BLOCKS.has(block)) {
      // 「西 ヘ-10a」などOCRや入力でカタカナになった西ブロックをひらがなへ自動補正
      const hira = katakanaToHiraganaChar(block);
      if (VALID_HIRAGANA_BLOCKS.has(hira)) block = hira;
    } else if (/^[A-Za-z]$/.test(block)) {
      return null;
    }
  }

  if (!isValidC109BlockAndNo(block, spaceNo)) {
    return null;
  }

  const inferred = inferHallFromBlockChar(block, spaceNo);
  const hall = inferred
    ? inferred
    : !cleanHall || /^[東西南]$/u.test(cleanHall)
      ? cleanHall
        ? `${cleanHall}1`
        : '東1'
      : cleanHall;

  return { hall, block };
}

function parseSide(rawSide?: string): SpaceSide {
  const s = (rawSide || 'a').toLowerCase();
  return s === 'ab' ? 'ab' : s === 'b' ? 'b' : 'a';
}

/**
 * 半角 @ の後ろにある文字列について、本物のTwitterハンドル（@alice12a, @shirogane_art 等）だけを除去し、
 * 「山田@A15a」「山田@G08」「山田@C109三日目A15」のような配置メモは消さずに残す。
 */
function stripTwitterHandlesPreservingSpaces(
  text: string,
  knownHandles: string[] = []
): string {
  let result = text;
  for (const h of knownHandles) {
    const bare = h.replace(/^@/, '').trim();
    if (bare.length >= 2) {
      const escaped = bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      result = result.replace(new RegExp(`@${escaped}(?![A-Za-z0-9_])`, 'gi'), ' ');
    }
  }

  return result.replace(/@([A-Za-z0-9_]{2,20})/g, (_full, token: string) => {
    // 「@A15a」「@G08」「@k12b」のようにスペース番号そのものの形なら '@' を区切り空白に変えて中身を残す
    if (/^[A-Wa-t]\d{1,2}(?:ab|a|b)?$/i.test(token)) {
      const b = token[0];
      const n = parseInt(token.slice(1), 10);
      const tokenUpper = `${b}${n}`.toUpperCase();
      if (!NON_SPACE_TOKENS.has(tokenUpper)) {
        return ` | ${token}`;
      }
    }
    // 「@C109...」「@3day...」のようにイベント名で始まる場合も残す
    if (/^c10\d/i.test(token)) {
      return ` | ${token}`;
    }
    // それ以外の英数字・アンダースコアID（例: @alice12a, @user_name）はハンドルとして除去
    return ' ';
  });
}

function isFollowedByNonSpaceUnit(fullText: string, matchEndIndex: number): boolean {
  const rest = fullText.slice(matchEndIndex);
  return NON_SPACE_UNIT_SUFFIX_RE.test(rest);
}

/**
 * 単一テキスト断片（ユーザー入力・ツイート本文・ユーザー名・プロフィール・画像OCRテキスト）からスペース配置を抽出する。
 * ホール名が書かれていなくても、「A-15a」「A15」→東7、「あ-24b」「あ24」→西2、「ク12A」→東1、「k08b」→南1 と文字種＋文脈から自動判断する。
 */
export function extractSpaceFromTextFragment(
  rawFragment: string,
  options: SpaceExtractOptions = {}
): ExtractedSpaceInfo | null {
  if (!rawFragment || !rawFragment.trim()) return null;
  const normalized = normalizeOcrAndTweetText(rawFragment);
  const textWithoutUrls = stripTwitterHandlesPreservingSpaces(
    normalized
      .replace(/https?:\/\/\S+/gi, ' ')
      .replace(/(?:www\.)?pixiv\.net\/\S+/gi, ' ')
      .replace(/[a-z0-9-]+\.booth\.pm\S*/gi, ' '),
    options.knownHandles
  );

  const detectedDay = extractDayFromText(textWithoutUrls);
  const hasContext =
    Boolean(options.hasComiketContext) ||
    Boolean(options.isProfileName) ||
    detectedDay !== null ||
    detectComiketContext(textWithoutUrls);

  // Stage 1: Webカタログ公式＆自然文「ブロック」明示形式
  // 例: 「東地区 "ク" ブロック 12a」「東7のAブロック15番b」「あブロックの24」「「め」ブロック 10番」
  const catalogOrBlockWordRegex =
    /(?:([東西南]\s*(?:1-3|123|4-6|456|1-2|12|[1-8])?)\s*(?:地区|ホール|館)?\s*(?:の\s*)?)?["'「『【(]?\s*([ァ-ヶぁ-んA-Za-z])\s*["'」』】)]?\s*ブロック\s*(?:の\s*)?[-\s]*(\d{1,2})\s*(?:番(?:席)?\s*)?-?\s*(ab|a|b)?(?![0-9A-Za-z])/giu;
  let mc: RegExpExecArray | null;
  while ((mc = catalogOrBlockWordRegex.exec(textWithoutUrls)) !== null) {
    const no = parseInt(mc[3], 10);
    const resolved = resolveAccurateHallAndBlock(mc[1] || '', mc[2], no);
    if (resolved) {
      return {
        hall: resolved.hall,
        block: resolved.block,
        spaceNo: no,
        spaceSide: parseSide(mc[4]),
        dayIndex: detectedDay,
      };
    }
  }

  // Stage 2: ホール・方角付き形式（自然文の「東ホールのAの15番」「東ホールでg15」「西のあ24」「南K-08b」等も網羅）
  const withHallRegex =
    /([東西南]\s*(?:1-3|123|4-6|456|1-2|12|[1-8])?)(?:(?:ホール|地区|館)(?:\s*(?:の|で|にて|は))?|\s+の)?[\s/・:：-]*["'「『【(]?\s*([ァ-ヶぁ-んA-Za-z])\s*["'」』】)]?(?:\s*ブロック)?(?:\s*の|[\s-]*)(\d{1,2})\s*(?:番(?:席)?\s*)?-?\s*(ab|a|b)?(?![0-9A-Za-z])/giu;
  let mh: RegExpExecArray | null;
  while ((mh = withHallRegex.exec(textWithoutUrls)) !== null) {
    const endIdx = mh.index + mh[0].length;
    if (!mh[4] && isFollowedByNonSpaceUnit(textWithoutUrls, endIdx)) continue;
    const no = parseInt(mh[3], 10);
    const tokenUpper = `${normalizeBlock(mh[2])}${no}`.toUpperCase();
    if (NON_SPACE_TOKENS.has(tokenUpper)) continue;
    const resolved = resolveAccurateHallAndBlock(mh[1], mh[2], no);
    if (resolved) {
      return {
        hall: resolved.hall,
        block: resolved.block,
        spaceNo: no,
        spaceSide: parseSide(mh[4]),
        dayIndex: detectedDay,
      };
    }
  }

  // Stage 3: 日程・曜日・最終日・大晦日・ラベル・自然文導入（「三日目 A15」「最終日 あ24」「場所はA15」「スペースはG08」等）
  const afterDayOrLabelRegex =
    /(?:[1-3一二三ニ壱弐参①②③⑴⑵⑶⒈⒉⒊]\s*日目(?:\s*[(\[【［〈《<][火水木土日][曜)\]】］〉》>])?|初日|最終日|大晦日|[火水木]曜(?:日)?|[(\[【［〈《<][火水木][)\]】］〉》>]|(?:12\s*[/月.-]\s*)?(?:29|30|31)\s*日(?:\s*[(\[【][火水木][)\]】])?|スペース|配置|場所|当スペース|弊スペース|SP|sp)(?:は|が|：|:|／|\/|・|、|\s|-)+["'「『【(]?\s*([ァ-ヶぁ-んA-Za-z])\s*["'」』】)]?(?:\s*の|[\s-]?)(\d{1,2})\s*(?:番(?:席)?\s*)?-?\s*(ab|a|b)?(?![0-9A-Za-z])/giu;
  let md: RegExpExecArray | null;
  while ((md = afterDayOrLabelRegex.exec(textWithoutUrls)) !== null) {
    const endIdx = md.index + md[0].length;
    if (!md[3] && isFollowedByNonSpaceUnit(textWithoutUrls, endIdx)) continue;
    const rawBlock = md[1];
    const no = parseInt(md[2], 10);
    if (NON_SPACE_TOKENS.has(`${rawBlock}${no}`.toUpperCase())) continue;
    if ((rawBlock === 'C' || rawBlock === 'c') && no >= 90) continue;
    const resolved = resolveAccurateHallAndBlock('', rawBlock, no);
    if (resolved) {
      return {
        hall: resolved.hall,
        block: resolved.block,
        spaceNo: no,
        spaceSide: parseSide(md[3]),
        dayIndex: detectedDay,
      };
    }
  }

  // Stage 4: ユーザー名区切り（＠ / | / ／ 等）直後・ハイフン付き・括弧囲み・または「Aの15番」形式
  // 例: 「山田｜A15」「A-15a」「A-15」「あ-24」「【G15】」「「あ24」」「Aの15番」
  const delimiterHyphenBracketRegex =
    /(?:^|[\s｜|/:：、。])(?:["'「『【(]\s*([ァ-ヶぁ-んA-Za-z])\s*[-\s]?\s*(\d{1,2})\s*(?:番\s*)?-?\s*(ab|a|b)?\s*["'」』】)]|([ァ-ヶぁ-んA-Za-z])\s*-\s*(\d{1,2})\s*-?\s*(ab|a|b)?|([ァ-ヶA-Wa-t])\s*の\s*(\d{1,2})\s*(?:番(?:席)?\s*)(ab|a|b)?)(?![0-9A-Za-z])/giu;
  let mb: RegExpExecArray | null;
  while ((mb = delimiterHyphenBracketRegex.exec(textWithoutUrls)) !== null) {
    const endIdx = mb.index + mb[0].length;
    const rawBlock = mb[1] || mb[4] || mb[7];
    const rawNo = mb[2] || mb[5] || mb[8];
    const sideRaw = mb[3] || mb[6] || mb[9];
    if (!sideRaw && isFollowedByNonSpaceUnit(textWithoutUrls, endIdx)) continue;
    const no = parseInt(rawNo, 10);
    const tokenUpper = `${rawBlock}${no}`.toUpperCase();
    if (NON_SPACE_TOKENS.has(tokenUpper)) continue;
    if ((rawBlock === 'C' || rawBlock === 'c') && no >= 90) continue;
    const resolved = resolveAccurateHallAndBlock('', rawBlock, no);
    if (resolved) {
      return {
        hall: resolved.hall,
        block: resolved.block,
        spaceNo: no,
        spaceSide: parseSide(sideRaw),
        dayIndex: detectedDay,
      };
    }
  }

  // Stage 5: ホール名もハイフンも無いダイレクト文字種判定！
  // 5-A: カタカナ1文字(前後に他のカタカナが連続しない) + 数字 + 任意のa/b (例: 「ク12a」「マ18B」「ア05」)
  const bareKatakanaRegex =
    /(?<![ァ-ヶー])([アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユ])\s*(\d{1,2})\s*(ab|a|b)?(?![0-9A-Za-zァ-ヶー])/giu;
  let mk: RegExpExecArray | null;
  while ((mk = bareKatakanaRegex.exec(textWithoutUrls)) !== null) {
    const endIdx = mk.index + mk[0].length;
    if (!mk[3] && isFollowedByNonSpaceUnit(textWithoutUrls, endIdx)) continue;
    const block = mk[1];
    const no = parseInt(mk[2], 10);
    if (isValidC109BlockAndNo(block, no)) {
      return {
        hall: resolveAccurateHallAndBlock('', block, no)!.hall,
        block,
        spaceNo: no,
        spaceSide: parseSide(mk[3]),
        dayIndex: detectedDay,
      };
    }
  }

  // 5-B: 英字(A〜W=東7 / a〜t=南1-2) または ひらがな(あ〜め=西1-2) + 数字1〜2桁 + 明示的な a/b/ab
  // 例: 「A15a」「G08B」「あ24b」「め12A」「k08b」
  const bareAlphaHiraWithSideRegex =
    /(?<![A-Za-z0-9])([A-Wa-tあ-ちつ-ふへ-むめ])\s*(\d{1,2})\s*(ab|AB|Ab|a|b|A|B)(?![0-9A-Za-z])/gu;
  let ma: RegExpExecArray | null;
  while ((ma = bareAlphaHiraWithSideRegex.exec(textWithoutUrls)) !== null) {
    const block = ma[1]; // 大文字(東7)と小文字(南1-2)を厳密に区別したまま保持！
    const no = parseInt(ma[2], 10);
    if (NON_SPACE_TOKENS.has(`${block}${no}`.toUpperCase())) continue;
    if (isValidC109BlockAndNo(block, no)) {
      return {
        hall: resolveAccurateHallAndBlock('', block, no)!.hall,
        block,
        spaceNo: no,
        spaceSide: parseSide(ma[3]),
        dayIndex: detectedDay,
      };
    }
  }

  // Stage 6: コミケ文脈（三日目・冬コミ・新刊・お品書き・ユーザー名区切り等）がある場合の a/b 省略・自然文内表記！
  // 例: 「三日目 新刊あります A15」「ユーザー名＠三日目 あ24」「C109は G08 で参加します」「最終日 k08 です」
  if (hasContext) {
    // 6-A: 英字ブロック (A〜W=東7 / a〜t=南1-2) + 数字1〜2桁 (a/b省略)
    const contextBareAlphaRegex =
      /(?<![A-Za-z0-9/.-])([A-Wa-t])\s*(\d{1,2})(?:\s*番(?:席)?)?(?![0-9A-Za-z/.-])/gu;
    let mca: RegExpExecArray | null;
    while ((mca = contextBareAlphaRegex.exec(textWithoutUrls)) !== null) {
      const endIdx = mca.index + mca[0].length;
      if (isFollowedByNonSpaceUnit(textWithoutUrls, endIdx)) continue;
      const block = mca[1];
      const no = parseInt(mca[2], 10);
      const tokenUpper = `${block}${no}`.toUpperCase();
      if (NON_SPACE_TOKENS.has(tokenUpper)) continue;
      if ((block === 'C' || block === 'c') && no >= 90) continue;
      if (isValidC109BlockAndNo(block, no)) {
        return {
          hall: resolveAccurateHallAndBlock('', block, no)!.hall,
          block,
          spaceNo: no,
          spaceSide: 'a',
          dayIndex: detectedDay,
        };
      }
    }

    // 6-B: ひらがなブロック (あ〜め=西1-2) + 数字1〜2桁 (a/b省略)
    // ※「あと3日」「この2冊」「その1」等の一般日本語を誤認しないよう、直前が区切り記号・空白・行頭の場合のみマッチ
    const contextBareHiraganaRegex =
      /(?:^|[\s｜|/:：、。「『【(])([あ-ちつ-ふへ-むめ])\s*(\d{1,2})(?:\s*番(?:席)?)?(?![0-9A-Za-z])/gu;
    let mch: RegExpExecArray | null;
    while ((mch = contextBareHiraganaRegex.exec(textWithoutUrls)) !== null) {
      const endIdx = mch.index + mch[0].length;
      if (isFollowedByNonSpaceUnit(textWithoutUrls, endIdx)) continue;
      const block = mch[1];
      const no = parseInt(mch[2], 10);
      if (isValidC109BlockAndNo(block, no)) {
        return {
          hall: resolveAccurateHallAndBlock('', block, no)!.hall,
          block,
          spaceNo: no,
          spaceSide: 'a',
          dayIndex: detectedDay,
        };
      }
    }
  }

  return null;
}

/**
 * 最終手段: @handle 自体に「_A15a」「_3day_G08b」のような明確なスペース表記が含まれている場合に救済する
 */
function extractSpaceFromHandleFallback(handle: string): ExtractedSpaceInfo | null {
  const bare = handle.replace(/^@/, '').trim();
  if (!bare) return null;
  // アンダースコア等で区切られた末尾またはトークンに「c109_e7_A15a」「3day_G08b」等があるケースのみ（@alice12a は除外）
  const parts = bare.split('_').filter(Boolean);
  if (parts.length < 2) return null;
  for (const part of parts) {
    const m = part.match(/^([A-Wa-t])(\d{2})(ab|a|b)$/i);
    if (m) {
      const block = m[1];
      const no = parseInt(m[2], 10);
      if (
        !NON_SPACE_TOKENS.has(`${block}${no}`.toUpperCase()) &&
        isValidC109BlockAndNo(block, no)
      ) {
        return {
          hall: resolveAccurateHallAndBlock('', block, no)!.hall,
          block,
          spaceNo: no,
          spaceSide: parseSide(m[3]),
          dayIndex: null,
        };
      }
    }
  }
  return null;
}

function extractExternalUrls(allText: string): {
  xUrl: string;
  xHandle: string;
  pixivUrl: string;
  catalogUrl: string;
  menuUrls: string[];
} {
  let xUrl = '';
  let xHandle = '';
  let pixivUrl = '';
  let catalogUrl = '';
  const menuUrls: string[] = [];

  const normalized = toHalfWidth(allText);
  const urlMatches = allText.match(/https?:\/\/[^\s)）」』】]+/gi) ?? [];

  for (const url of urlMatches) {
    const cleanUrl = url.replace(/[.,、。]+$/, '');
    if (
      /(?:x\.com|twitter\.com|fixupx\.com|vxtwitter\.com)\/([A-Za-z0-9_]{1,20})(?:\/status\/(\d+))?/i.test(
        cleanUrl
      )
    ) {
      const m = cleanUrl.match(
        /(?:x\.com|twitter\.com|fixupx\.com|vxtwitter\.com)\/([A-Za-z0-9_]{1,20})(?:\/status\/(\d+))?/i
      );
      if (
        m &&
        m[1] &&
        ![
          'i',
          'intent',
          'search',
          'hashtag',
          'home',
          'explore',
          'messages',
        ].includes(m[1].toLowerCase())
      ) {
        if (!xHandle) {
          xHandle = `@${m[1]}`;
          xUrl = `https://x.com/${m[1]}`;
        }
        if (m[2]) {
          const canonicalTweet = `https://x.com/${m[1]}/status/${m[2]}`;
          if (!menuUrls.includes(canonicalTweet)) {
            menuUrls.push(canonicalTweet);
          }
        }
      }
    } else if (/pixiv\.(?:net|me)/i.test(cleanUrl)) {
      if (!pixivUrl) pixivUrl = cleanUrl;
    } else if (
      /webcatalog|circle\.ms|melonbooks\.co\.jp|booth\.pm|toranoana\.jp|lit\.link|potofu\.me/i.test(
        cleanUrl
      )
    ) {
      if (!catalogUrl) catalogUrl = cleanUrl;
    }
  }

  if (!pixivUrl) {
    const barePixivUser = normalized.match(
      /(?:www\.)?pixiv\.net\/(?:en\/)?(?:users|u)\/(\d+)/i
    );
    const barePixivMember = normalized.match(
      /pixiv\.net\/member\.php\?id=(\d+)/i
    );
    const barePixivMe = normalized.match(/pixiv\.me\/([A-Za-z0-9_-]+)/i);
    const pixivIdText = normalized.match(/pixiv\s*(?:id)?\s*[:：=]\s*(\d{4,12})/i);

    if (barePixivUser) {
      pixivUrl = `https://www.pixiv.net/users/${barePixivUser[1]}`;
    } else if (barePixivMember) {
      pixivUrl = `https://www.pixiv.net/users/${barePixivMember[1]}`;
    } else if (barePixivMe) {
      pixivUrl = `https://pixiv.me/${barePixivMe[1]}`;
    } else if (pixivIdText) {
      pixivUrl = `https://www.pixiv.net/users/${pixivIdText[1]}`;
    }
  }

  if (!catalogUrl) {
    const bareShop = normalized.match(
      /(?:[a-z0-9-]+\.booth\.pm(?:\/items\/\d+)?|(?:www\.)?melonbooks\.co\.jp\/[^\s]+|lit\.link\/[A-Za-z0-9_.-]+|potofu\.me\/[A-Za-z0-9_.-]+)/i
    );
    if (bareShop) {
      catalogUrl = `https://${bareShop[0]}`;
    }
  }

  if (!xHandle) {
    // 元の文字列で全角「＠」だったもの（例: 山田＠A15a）をハンドルと誤認しないよう、元のテキストの半角 '@' のみを対象にする
    const halfWidthAtOnly = allText
      .replace(/＠/g, '｜')
      .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    const handleRegex = /(?:^|[\s(（])@([A-Za-z0-9_]{3,16})(?=$|[\s)）\n])/g;
    let hm: RegExpExecArray | null;
    while ((hm = handleRegex.exec(halfWidthAtOnly)) !== null) {
      const cand = hm[1];
      if (!/^c10\d$/i.test(cand) && !/^[A-Wa-t]\d{1,2}(?:ab|a|b)?$/i.test(cand)) {
        xHandle = `@${cand}`;
        xUrl = `https://x.com/${cand}`;
        break;
      }
    }
  }

  return { xUrl, xHandle, pixivUrl, catalogUrl, menuUrls };
}

function stripSpaceSuffixFromDisplayName(displayName: string): string {
  const cleaned = displayName
    .split(/[@＠｜|／/【「『(（]/)[0]
    .trim();
  return cleaned || displayName.trim();
}

/**
 * 入力文字列 ＋ X公開APIメタデータ（ユーザー名・引用元・画像ALT・bio含む） ＋ 画像OCRテキストを統合解析する
 */
export function parseAnnouncementText(
  rawText: string,
  fallbackDayIndex = 1,
  resolvedX?: ResolvedXMetadata | null,
  imageOcrText?: string | null
): ParsedCircleDraft {
  const original = rawText.trim();

  const combinedForLinks = [
    original,
    resolvedX?.tweetUrl ?? '',
    resolvedX?.tweetText ?? '',
    resolvedX?.quotedTweetText ?? '',
    resolvedX?.authorDisplayName ?? '',
    resolvedX?.authorWebsiteUrl ?? '',
    resolvedX?.authorBio ?? '',
    imageOcrText ?? '',
  ]
    .filter(Boolean)
    .join('\n');

  const urls = extractExternalUrls(combinedForLinks);
  if (!urls.xHandle && resolvedX?.handle) {
    urls.xHandle = `@${resolvedX.handle.replace(/^@/, '')}`;
    urls.xUrl = `https://x.com/${resolvedX.handle.replace(/^@/, '')}`;
  }

  const knownHandles = [
    urls.xHandle,
    resolvedX?.handle ?? '',
  ].filter(Boolean);

  // ユーザー名・投稿本文・OCR・bio全体のいずれかにコミケ・日程文脈があるかを統合判定
  const globalComiketContext = detectComiketContext(combinedForLinks);
  const commonExtractOpts: SpaceExtractOptions = {
    hasComiketContext: globalComiketContext,
    knownHandles,
  };

  // スペース検出優先順位:
  // 1. ユーザーが貼ったテキスト自体（ユーザー名＋文章のコピペ含む）
  // 2. ツイート本文 / 引用元ツイート本文 / 画像ALTテキスト
  // 3. ツイート添付画像または貼り付け画像の OCR 読み取りテキスト
  // 4. Xアカウント表示名＝ユーザー名 (例: 「作家名＠三日目東マ-18b」「作家名＠最終日A15」)
  // 5. Xプロフィール自己紹介文 (bio)
  // 6. @handle 内の明示的なスペースサフィックス (例: @artist_c109_A15a)
  const spaceFromInput = extractSpaceFromTextFragment(original, commonExtractOpts);
  const spaceFromTweet =
    !spaceFromInput &&
    (resolvedX?.tweetText || resolvedX?.quotedTweetText || resolvedX?.mediaAltText)
      ? extractSpaceFromTextFragment(
          [
            resolvedX?.tweetText ?? '',
            resolvedX?.quotedTweetText ?? '',
            resolvedX?.mediaAltText ?? '',
          ].join('\n'),
          commonExtractOpts
        )
      : null;
  const spaceFromOcr =
    !spaceFromInput && !spaceFromTweet && imageOcrText
      ? extractSpaceFromTextFragment(imageOcrText, commonExtractOpts)
      : null;
  const spaceFromDisplayName =
    !spaceFromInput &&
    !spaceFromTweet &&
    !spaceFromOcr &&
    resolvedX?.authorDisplayName
      ? extractSpaceFromTextFragment(resolvedX.authorDisplayName, {
          ...commonExtractOpts,
          isProfileName: true,
        })
      : null;
  const spaceFromBio =
    !spaceFromInput &&
    !spaceFromTweet &&
    !spaceFromOcr &&
    !spaceFromDisplayName &&
    resolvedX?.authorBio
      ? extractSpaceFromTextFragment(resolvedX.authorBio, commonExtractOpts)
      : null;
  const spaceFromHandle =
    !spaceFromInput &&
    !spaceFromTweet &&
    !spaceFromOcr &&
    !spaceFromDisplayName &&
    !spaceFromBio &&
    urls.xHandle
      ? extractSpaceFromHandleFallback(urls.xHandle)
      : null;

  const bestSpace =
    spaceFromInput ??
    spaceFromTweet ??
    spaceFromOcr ??
    spaceFromDisplayName ??
    spaceFromBio ??
    spaceFromHandle;

  const detectedSource: ParsedCircleDraft['detectedSource'] = spaceFromInput
    ? 'input'
    : spaceFromTweet
      ? 'tweet'
      : spaceFromOcr
        ? 'image_ocr'
        : spaceFromDisplayName || spaceFromBio || spaceFromHandle
          ? 'profile'
          : undefined;

  // 日程はスペース検出元だけでなく、入力文・ツイート文章・ユーザー名・OCR・プロフィールのどこに書かれていても統合して採用する
  const dayIndex =
    bestSpace?.dayIndex ??
    extractDayFromText(original) ??
    (resolvedX?.tweetText ? extractDayFromText(resolvedX.tweetText) : null) ??
    (resolvedX?.quotedTweetText
      ? extractDayFromText(resolvedX.quotedTweetText)
      : null) ??
    (resolvedX?.authorDisplayName
      ? extractDayFromText(resolvedX.authorDisplayName)
      : null) ??
    (imageOcrText ? extractDayFromText(imageOcrText) : null) ??
    (resolvedX?.authorBio ? extractDayFromText(resolvedX.authorBio) : null) ??
    fallbackDayIndex;

  const spaceDetected = Boolean(bestSpace);
  const hall = bestSpace?.hall ?? '';
  const block = bestSpace?.block ?? '';
  const spaceNo = bestSpace?.spaceNo ?? 0;
  const spaceSide: SpaceSide = bestSpace?.spaceSide ?? 'a';

  // 作家名（ユーザー名）抽出
  let authorName = '';
  const firstLine = original.split(/\r?\n/)[0]?.trim() ?? '';
  const profileNameMatch = firstLine.match(
    /^([^\n@＠｜|/／【「『(（]{2,24}?)\s*[@＠｜|【(（]\s*(?:C10\d|冬コミ|夏コミ|コミケ|[1-3一二三ニ参①②③]日目|初日|最終日|大晦日|(?:12[/月])?(?:29|30|31)日|[火水木土日]曜|[火水木]\)|[東西南]|[A-Za-zァ-ヶぁ-ん]\s*[-0-9])/iu
  );
  if (profileNameMatch && !/^https?:/i.test(profileNameMatch[1])) {
    authorName = profileNameMatch[1].trim();
  } else if (resolvedX?.authorDisplayName) {
    authorName = stripSpaceSuffixFromDisplayName(resolvedX.authorDisplayName);
  } else {
    // 2行目が @handle になっているXコピペ形式（1行目が表示名）に対応
    const lines = original.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (
      lines.length >= 2 &&
      /^@[A-Za-z0-9_]{2,20}$/.test(lines[1]) &&
      !/^https?:/i.test(lines[0]) &&
      lines[0].length <= 32
    ) {
      authorName = stripSpaceSuffixFromDisplayName(lines[0]);
    }
  }
  if (!authorName && urls.xHandle) {
    authorName = urls.xHandle;
  }

  // サークル名抽出
  const textPoolForMeta = [
    original,
    resolvedX?.authorDisplayName ?? '',
    resolvedX?.tweetText ?? '',
    resolvedX?.quotedTweetText ?? '',
    imageOcrText ?? '',
    resolvedX?.authorBio ?? '',
  ]
    .filter(Boolean)
    .join('\n');

  let circleName = '';
  const explicitCircle = textPoolForMeta.match(
    /サークル(?:名)?\s*[:：は]\s*[『「【]?([^\s\n』」】、。]{1,30})[』」】]?/u
  );
  // 「サークルFatalpulseで漫画・絵を描いてる…」のように括弧やコロン無しで続く英数字サークル名にも対応
  const inlineAsciiCircle = !explicitCircle
    ? textPoolForMeta.match(
        /サークル\s*([A-Za-z0-9][A-Za-z0-9_.'&-]{1,26})(?=[でにての、。\s]|$)/u
      )
    : null;
  const bracketCircles = Array.from(
    textPoolForMeta.matchAll(/[『「【]([^』」】\n]{2,30})[』」】]/gu)
  );
  if (explicitCircle) {
    circleName = explicitCircle[1].trim();
  } else if (inlineAsciiCircle) {
    circleName = inlineAsciiCircle[1].trim();
  } else {
    for (const bm of bracketCircles) {
      const cand = bm[1].trim();
      if (
        !/^(?:火|水|木|土|日)$|お品書き|新刊|既刊|告知|日目|最終日|大晦日|初日|コミケ|C10\d|冬コミ|夏コミ|[東西南]\d|サンプル|委託|スペース|参加/iu.test(
          cand
        )
      ) {
        circleName = cand;
        break;
      }
    }
  }

  if (!circleName) {
    circleName =
      authorName && !authorName.startsWith('@')
        ? authorName
        : urls.xHandle || '';
  }

  // 配置種別
  let locationType: LocationType = 'island';
  if (/シャッター/u.test(textPoolForMeta)) {
    locationType = 'shutter';
  } else if (/壁/u.test(textPoolForMeta) || (block && WALL_BLOCKS.has(block))) {
    locationType = spaceSide === 'ab' ? 'shutter' : 'wall';
  } else if (
    /誕席|角席/u.test(textPoolForMeta) ||
    spaceNo === 1 ||
    spaceNo === 30 ||
    spaceNo === 31 ||
    spaceNo === 60
  ) {
    locationType = 'corner';
  }

  // 価格＆頒布物抽出（手入力 ＋ ツイート本文 ＋ 画像OCRテキストからも価格抽出！）
  const priceSource = normalizeOcrAndTweetText(
    [
      original,
      resolvedX?.tweetText ?? '',
      resolvedX?.quotedTweetText ?? '',
      imageOcrText ?? '',
    ]
      .filter(Boolean)
      .join('\n')
  ).replace(/https?:\/\/\S+/gi, ' ');

  const items: DistributionItem[] = [];
  const seenItemKeys = new Set<string>();
  const priceRegex =
    /([^\s、。/／\n]{1,24}?)?\s*(?:¥|￥)?\s*(\d{1,2},?\d{3}|\d{3,5})\s*円/gu;
  let pm: RegExpExecArray | null;
  let itemIdx = 0;

  while ((pm = priceRegex.exec(priceSource)) !== null) {
    const rawTitle = (pm[1] ?? '').replace(/^[-・:：]+/, '').trim();
    const rawPrice = parseInt(pm[2].replace(/,/g, ''), 10);
    if (!Number.isNaN(rawPrice) && rawPrice >= 100 && rawPrice <= 100000) {
      const cleanTitle =
        rawTitle &&
        !/^[1-3]日目$|^[東西南]\d?$/u.test(rawTitle) &&
        rawTitle !== `${spaceNo}${spaceSide}`
          ? rawTitle
          : itemIdx === 0
            ? '新刊・頒布物'
            : `頒布物${itemIdx + 1}`;
      const dedupKey = `${cleanTitle}_${rawPrice}`;
      if (seenItemKeys.has(dedupKey)) continue;
      seenItemKeys.add(dedupKey);

      const category = /セット/u.test(cleanTitle)
        ? 'set'
        : /既刊|総集編/u.test(cleanTitle)
          ? 'old'
          : /アクスタ|グッズ|タペ|キーホルダー/u.test(cleanTitle)
            ? 'goods'
            : 'new';

      items.push({
        id: `parsed_item_${Date.now()}_${itemIdx}`,
        title: cleanTitle,
        category,
        unitPrice: rawPrice,
        plannedQty: 1,
        purchasedQty: 0,
        requesterName: null,
      });
      itemIdx++;
      if (items.length >= 10) break;
    }
  }

  const priority: PriorityLevel =
    locationType === 'shutter' || locationType === 'wall' ? 'S' : 'A';

  const memoParts = [
    resolvedX?.authorDisplayName ? `[${resolvedX.authorDisplayName}]` : '',
    resolvedX?.tweetText || resolvedX?.authorBio || original,
    detectedSource === 'image_ocr' ? '(お品書き画像から自動読取)' : '',
  ].filter(Boolean);

  return {
    dayIndex,
    hall,
    block,
    spaceNo,
    spaceSide,
    locationType,
    circleName,
    authorName,
    priority,
    xUrl: urls.xUrl,
    xHandle: urls.xHandle,
    pixivUrl: urls.pixivUrl,
    catalogUrl: urls.catalogUrl,
    menuUrls: urls.menuUrls,
    items,
    memo: memoParts.join(' ').slice(0, 260),
    spaceDetected,
    detectedSource,
  };
}

export function parseBulkAnnouncements(
  multilineText: string,
  fallbackDayIndex = 1
): ParsedCircleDraft[] {
  const lines = multilineText
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 2);

  return lines.map((line) => parseAnnouncementText(line, fallbackDayIndex));
}
