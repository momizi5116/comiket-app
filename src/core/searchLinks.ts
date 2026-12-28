import { SpaceSide } from '../types';
import { normalizeBlock, normalizeHall } from './seatLocator';

export interface OshinagakiSearchLinks {
  /** Xプロフィール直行（@handleがある場合）またはスペース番号でのXアカウント・告知検索 */
  xProfileUrl: string;
  xProfileLabel: string;
  /** X本人のお品書き・メディア投稿検索（@handleがある場合）またはスペース番号表記ゆれお品書き検索 */
  xMenuSearchUrl: string;
  xMenuSearchLabel: string;
  /** スペース番号表記ゆれでのX全体検索（空き席や別人の戦利品・告知確認用） */
  xSpaceGeneralUrl: string;
  /**
   * Pixiv誘導:
   * 1. pixivUrl登録済なら本人Pixivページへ直行
   * 2. 未登録なら、貼られたTwitter @handle / 作家名 / サークル名から Pixivユーザー検索（search_user.php）
   */
  pixivPrimaryUrl: string;
  pixivPrimaryLabel: string;
  /** Twitter @ID・作家名から本人の pixiv.net/users/... や BOOTH / メロン等を逆引きするプロフィール横断検索 */
  profileWebLookupUrl: string;
  profileWebLookupLabel: string;
}

/**
 * 貼られたTwitter（X）のプロフィール/@handle・作家名・サークル名を軸に、
 * 実際に作家本人のPixivページやお品書きへ確実に到達できる検索・誘導URLを生成する
 */
export function buildOshinagakiSearchLinks(params: {
  eventName?: string;
  hall: string;
  block: string;
  spaceNo: number;
  spaceSide: SpaceSide;
  circleName?: string;
  authorName?: string;
  xHandle?: string | null;
  xUrl?: string | null;
  pixivUrl?: string | null;
  catalogUrl?: string | null;
}): OshinagakiSearchLinks {
  const event = params.eventName?.trim() || 'C109';
  const hall = normalizeHall(params.hall);
  const block = normalizeBlock(params.block);
  const noPlain = String(params.spaceNo);
  const noPadded = String(params.spaceNo).padStart(2, '0');
  const side = params.spaceSide === 'ab' ? '' : params.spaceSide;

  // スペース番号の表記ゆれ候補
  const variants = new Set<string>();
  if (side) {
    variants.add(`"${block}-${noPadded}${side}"`);
    variants.add(`"${block}${noPadded}${side}"`);
    if (noPlain !== noPadded) {
      variants.add(`"${block}-${noPlain}${side}"`);
      variants.add(`"${block}${noPlain}${side}"`);
    }
  } else {
    variants.add(`"${block}-${noPadded}"`);
    variants.add(`"${block}${noPadded}"`);
    if (noPlain !== noPadded) {
      variants.add(`"${block}-${noPlain}"`);
      variants.add(`"${block}${noPlain}"`);
    }
  }
  const spaceOrClause = `(${Array.from(variants).join(' OR ')})`;

  // Twitter @handle 抽出
  let cleanHandle = params.xHandle?.replace(/^@/, '').trim() || '';
  if (!cleanHandle && params.xUrl) {
    const m = params.xUrl.match(/(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,20})/i);
    if (
      m &&
      m[1] &&
      !['i', 'intent', 'search', 'hashtag', 'home'].includes(m[1].toLowerCase())
    ) {
      cleanHandle = m[1];
    }
  }
  if (!cleanHandle && params.authorName?.startsWith('@')) {
    cleanHandle = params.authorName.replace(/^@/, '').trim();
  }

  const cleanAuthor =
    params.authorName && !params.authorName.startsWith('@')
      ? params.authorName.trim()
      : '';
  const cleanCircle =
    params.circleName &&
    !params.circleName.startsWith('@') &&
    params.circleName !== `${block}-${noPadded}${params.spaceSide}` &&
    params.circleName !== `${block}-${noPlain}${params.spaceSide}`
      ? params.circleName.trim()
      : '';

  // 1. X全体スペース検索
  const xGeneralQuery = `${event} ${spaceOrClause} (お品書き OR 新刊 OR 頒布)`;
  const xSpaceGeneralUrl = `https://x.com/search?q=${encodeURIComponent(xGeneralQuery)}&src=typed_query&f=live`;

  // 2. Xプロフィール直行 & X本人お品書き投稿検索
  const xProfileUrl = cleanHandle
    ? `https://x.com/${cleanHandle}`
    : `https://x.com/search?q=${encodeURIComponent(`${event} ${block}${noPadded}${side} ${cleanCircle}`.trim())}&src=typed_query&f=user`;
  const xProfileLabel = cleanHandle ? `Xプロフ (@${cleanHandle})` : 'Xアカウント検索';

  const xMenuSearchUrl = cleanHandle
    ? `https://x.com/search?q=${encodeURIComponent(`from:${cleanHandle} (お品書き OR 新刊 OR サンプル OR ${event} OR コミケ)`)}&src=typed_query&f=live`
    : xSpaceGeneralUrl;
  const xMenuSearchLabel = cleanHandle ? 'X本人お品書き' : 'Xお品書き検索';

  // 3. Pixiv誘導（プロフィールURL直行 > 作家名/Twitter IDによるPixivユーザー検索）
  let pixivPrimaryUrl: string;
  let pixivPrimaryLabel: string;

  if (params.pixivUrl && params.pixivUrl.trim()) {
    pixivPrimaryUrl = params.pixivUrl.trim();
    pixivPrimaryLabel = 'Pixiv本人ページ';
  } else {
    // タグ検索(/tags/C109 ク12a)はヒットしないため廃止。作家名 > サークル名 > Twitter @ID の順でPixivユーザー検索を行う
    const userKeyword = cleanAuthor || cleanCircle || cleanHandle;
    if (userKeyword) {
      pixivPrimaryUrl = `https://www.pixiv.net/search_user.php?s_mode=s_usr&nick=${encodeURIComponent(userKeyword)}`;
      pixivPrimaryLabel = `Pixivユーザー検索`;
    } else {
      // 未登録空き席で名前もIDも不明な場合は Google でスペース番号から Pixiv お品書き投稿を逆引き
      pixivPrimaryUrl = `https://www.google.com/search?q=${encodeURIComponent(`site:pixiv.net ${event} "${block}-${noPadded}${side}" OR "${block}${noPadded}${side}"`)}`;
      pixivPrimaryLabel = 'Pixiv逆引き';
    }
  }

  // 4. Twitterプロフィール/@ID・作家名からの Pixiv / BOOTH / メロンブックス 横断逆引き
  let profileWebLookupUrl: string;
  let profileWebLookupLabel: string;

  if (params.catalogUrl && params.catalogUrl.trim()) {
    profileWebLookupUrl = params.catalogUrl.trim();
    profileWebLookupLabel = /booth\.pm/i.test(profileWebLookupUrl)
      ? 'BOOTH直行'
      : /melonbooks/i.test(profileWebLookupUrl)
        ? 'メロン直行'
        : /lit\.link|potofu/i.test(profileWebLookupUrl)
          ? 'プロフリンク集'
          : 'カタログ/通販';
  } else if (cleanHandle || cleanAuthor || cleanCircle) {
    const idTerms = [
      cleanHandle ? `"${cleanHandle}"` : '',
      cleanAuthor ? `"${cleanAuthor}"` : '',
      cleanCircle && cleanCircle !== cleanAuthor ? `"${cleanCircle}"` : '',
    ]
      .filter(Boolean)
      .join(' OR ');
    const lookupQuery = `(${idTerms}) (site:pixiv.net/users OR site:booth.pm OR site:melonbooks.co.jp OR お品書き)`;
    profileWebLookupUrl = `https://www.google.com/search?q=${encodeURIComponent(lookupQuery)}`;
    profileWebLookupLabel = 'IDからPixiv/通販特定';
  } else {
    const fallbackQuery = `${event} ${hall} ${block}-${noPadded}${side} お品書き`;
    profileWebLookupUrl = `https://www.google.com/search?q=${encodeURIComponent(fallbackQuery)}`;
    profileWebLookupLabel = 'Web検索';
  }

  return {
    xProfileUrl,
    xProfileLabel,
    xMenuSearchUrl,
    xMenuSearchLabel,
    xSpaceGeneralUrl,
    pixivPrimaryUrl,
    pixivPrimaryLabel,
    profileWebLookupUrl,
    profileWebLookupLabel,
  };
}
