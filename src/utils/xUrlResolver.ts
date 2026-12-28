export interface ResolvedXMetadata {
  handle: string;
  tweetText?: string;
  quotedTweetText?: string;
  mediaAltText?: string;
  authorDisplayName?: string;
  authorBio?: string;
  authorWebsiteUrl?: string;
  tweetUrl?: string;
  photoUrls?: string[];
}

interface FxPhotoItem {
  url?: string;
  altText?: string;
}

interface VxMediaExtendedItem {
  type?: string;
  url?: string;
  altText?: string;
}

/**
 * 指定ハンドルのプロフィール情報（表示名・自己紹介bio・WebサイトURL）を取得する。
 * 1. api.fxtwitter.com を試行
 * 2. R18・センシティブ属性アカウント等で fxtwitter が 404 User not found を返した場合は
 *    api.vxtwitter.com へ自動フォールバックして確実に取得する（例: https://x.com/Victim_Girls 等）
 */
async function fetchUserProfileWithFallback(
  targetHandle: string,
  signal: AbortSignal
): Promise<ResolvedXMetadata | null> {
  const cleanHandle = targetHandle.replace(/^@/, '').trim();
  if (
    !cleanHandle ||
    ['i', 'intent', 'search', 'hashtag', 'home', 'explore', 'messages'].includes(
      cleanHandle.toLowerCase()
    )
  ) {
    return null;
  }

  // 1. fxtwitter プロフィールAPI
  try {
    const fxRes = await fetch(`https://api.fxtwitter.com/${cleanHandle}`, {
      signal,
    });
    if (fxRes.ok) {
      const data = await fxRes.json();
      const user = data?.user;
      if (user && (user.name || user.description)) {
        const websiteUrl =
          typeof user.website === 'string'
            ? user.website
            : user.website?.url ?? undefined;
        return {
          handle: user.screen_name || cleanHandle,
          authorDisplayName: user.name || undefined,
          authorBio: user.description || undefined,
          authorWebsiteUrl: websiteUrl,
        };
      }
    }
  } catch {
    // vxtwitter へフォールバック
  }

  // 2. vxtwitter プロフィールAPI（センシティブ・成人向けアカウントでも 200 OK で取得可能）
  try {
    const vxRes = await fetch(`https://api.vxtwitter.com/${cleanHandle}`, {
      signal,
    });
    if (vxRes.ok) {
      const user = await vxRes.json();
      if (user && (user.name || user.description || user.screen_name)) {
        return {
          handle: user.screen_name || cleanHandle,
          authorDisplayName: user.name || undefined,
          authorBio: user.description || undefined,
        };
      }
    }
  } catch {
    // ignore
  }

  return null;
}

/**
 * テキスト内の X (Twitter) ポストURL（/i/web/status/..., fixupx, vxtwitter 含む）・プロフィールURL・@handle から、
 * ツイート本文・引用元ツイート本文・画像ALTテキスト・表示名・プロフィールbio・Webリンク・添付お品書き画像URLを取得する。
 */
export async function resolveXMetadataFromInput(
  rawInput: string,
  timeoutMs = 6500
): Promise<ResolvedXMetadata | null> {
  if (typeof fetch === 'undefined') return null;

  const text = rawInput.trim();

  // 1. ポストURL（x.com/handle/status/123, x.com/i/web/status/123, x.com/i/status/123 等）
  const statusMatch = text.match(
    /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com|fixupx\.com|vxtwitter\.com)\/(?:i\/(?:web\/)?|([A-Za-z0-9_]{1,20})\/)status\/(\d+)/i
  );

  // 2. プロフィールURL
  const profileUrlMatch = !statusMatch
    ? text.match(
        /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com|fixupx\.com|vxtwitter\.com)\/([A-Za-z0-9_]{1,20})(?:[/?#\s]|$)/i
      )
    : null;

  // 3. 単独 @handle
  const bareHandleMatch =
    !statusMatch && !profileUrlMatch && /^@[A-Za-z0-9_]{2,20}$/.test(text)
      ? text.match(/^@([A-Za-z0-9_]{2,20})$/)
      : null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (statusMatch) {
      const rawHandle = statusMatch[1] || 'i';
      const statusId = statusMatch[2];
      const canonicalInputUrl = `https://x.com/${rawHandle}/status/${statusId}`;

      // プライマリ: api.fxtwitter.com
      try {
        const apiUrl = `https://api.fxtwitter.com/${rawHandle}/status/${statusId}`;
        const res = await fetch(apiUrl, { signal: controller.signal });
        if (res.ok) {
          const data = await res.json();
          const tweet = data?.tweet;
          if (tweet) {
            const author = tweet.author ?? {};
            const actualHandle =
              author.screen_name || (rawHandle !== 'i' ? rawHandle : '');
            const websiteUrl =
              typeof author.website === 'string'
                ? author.website
                : author.website?.url ?? undefined;

            const mainPhotos: FxPhotoItem[] = Array.isArray(tweet?.media?.photos)
              ? tweet.media.photos
              : [];
            const quotePhotos: FxPhotoItem[] = Array.isArray(
              tweet?.quote?.media?.photos
            )
              ? tweet.quote.media.photos
              : [];
            const allPhotos = [...mainPhotos, ...quotePhotos];

            const photoUrls = allPhotos
              .map((p) => p?.url)
              .filter((u): u is string => typeof u === 'string');

            const altTexts = allPhotos
              .map((p) => p?.altText)
              .filter(
                (a): a is string => typeof a === 'string' && a.trim().length > 0
              );

            return {
              handle: actualHandle,
              tweetText: tweet.text || undefined,
              quotedTweetText: tweet.quote?.text || undefined,
              mediaAltText:
                altTexts.length > 0 ? altTexts.join('\n') : undefined,
              authorDisplayName: author.name || undefined,
              authorBio: author.description || undefined,
              authorWebsiteUrl: websiteUrl,
              tweetUrl: `https://x.com/${actualHandle || 'i'}/status/${statusId}`,
              photoUrls,
            };
          }
        }
      } catch {
        // セカンダリ(vxtwitter)へフォールバック
      }

      // セカンダリ: api.vxtwitter.com（センシティブ・R18ツイートや fxtwitter 404 時にも画像・本文を取得可能）
      try {
        const vxUrl = `https://api.vxtwitter.com/${rawHandle}/status/${statusId}`;
        const vxRes = await fetch(vxUrl, { signal: controller.signal });
        if (vxRes.ok) {
          const vt = await vxRes.json();
          if (vt && (vt.text !== undefined || vt.user_name)) {
            const actualHandle =
              vt.user_screen_name || (rawHandle !== 'i' ? rawHandle : '');
            const extList: VxMediaExtendedItem[] = Array.isArray(
              vt.media_extended
            )
              ? vt.media_extended
              : [];
            const photoUrlsFromExt = extList
              .filter((m) => !m.type || m.type === 'image')
              .map((m) => m.url)
              .filter((u): u is string => typeof u === 'string');
            const photoUrls: string[] =
              photoUrlsFromExt.length > 0
                ? photoUrlsFromExt
                : Array.isArray(vt.mediaURLs)
                  ? vt.mediaURLs.filter(
                      (u: unknown): u is string =>
                        typeof u === 'string' && /\.(?:jpg|jpeg|png|webp)/i.test(u)
                    )
                  : [];
            const altTexts = extList
              .map((m) => m.altText)
              .filter(
                (a): a is string => typeof a === 'string' && a.trim().length > 0
              );

            const prof = actualHandle
              ? await fetchUserProfileWithFallback(
                  actualHandle,
                  controller.signal
                )
              : null;

            return {
              handle: actualHandle,
              tweetText: vt.text || undefined,
              quotedTweetText: vt.qrt?.text || undefined,
              mediaAltText:
                altTexts.length > 0 ? altTexts.join('\n') : undefined,
              authorDisplayName:
                vt.user_name || prof?.authorDisplayName || undefined,
              authorBio: prof?.authorBio || undefined,
              authorWebsiteUrl: prof?.authorWebsiteUrl || undefined,
              tweetUrl: `https://x.com/${actualHandle || 'i'}/status/${statusId}`,
              photoUrls,
            };
          }
        }
      } catch {
        // ターシャリ(oEmbed)へフォールバック
      }

      // ターシャリ: ローカルサーバー経由の公式 oEmbed ＋ プロフィール補完
      try {
        const oeRes = await fetch(
          `/__x_oembed?url=${encodeURIComponent(canonicalInputUrl)}`,
          { signal: controller.signal }
        );
        if (oeRes.ok) {
          const oe = (await oeRes.json()) as {
            authorDisplayName?: string;
            authorUrl?: string;
            tweetText?: string;
          };
          const handleFromAuthorUrl =
            oe.authorUrl?.match(/(?:x\.com|twitter\.com)\/([A-Za-z0-9_]+)/i)?.[1] ||
            (rawHandle !== 'i' ? rawHandle : '');

          const prof = handleFromAuthorUrl
            ? await fetchUserProfileWithFallback(
                handleFromAuthorUrl,
                controller.signal
              )
            : null;

          return {
            handle: handleFromAuthorUrl,
            tweetText: oe.tweetText || undefined,
            authorDisplayName:
              prof?.authorDisplayName || oe.authorDisplayName || undefined,
            authorBio: prof?.authorBio,
            authorWebsiteUrl: prof?.authorWebsiteUrl,
            tweetUrl: canonicalInputUrl,
          };
        }
      } catch {
        // ignore
      }
      return null;
    }

    // プロフィールURL または @handle 単体の解決
    const targetHandle = profileUrlMatch?.[1] ?? bareHandleMatch?.[1];
    if (targetHandle) {
      return await fetchUserProfileWithFallback(
        targetHandle,
        controller.signal
      );
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
