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

/**
 * テキスト内の X (Twitter) ポストURL（/i/web/status/..., fixupx, vxtwitter 含む）・プロフィールURL・@handle から、
 * ツイート本文・引用元ツイート本文・画像ALTテキスト・表示名・プロフィールbio・Webリンク・添付お品書き画像URLを取得する。
 */
export async function resolveXMetadataFromInput(
  rawInput: string,
  timeoutMs = 5500
): Promise<ResolvedXMetadata | null> {
  if (typeof fetch === 'undefined') return null;

  const text = rawInput.trim();

  // 1. ポストURL（x.com/handle/status/123, x.com/i/web/status/123, x.com/i/status/123 等）
  const statusMatch = text.match(
    /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com|fixupx\.com|vxtwitter\.com)\/(?:i\/web\/|([A-Za-z0-9_]{1,20})\/)status\/(\d+)/i
  );

  // 2. プロフィールURL
  const profileUrlMatch = !statusMatch
    ? text.match(
        /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,20})(?:[/?#\s]|$)/i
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

      try {
        const apiUrl = `https://api.fxtwitter.com/${rawHandle}/status/${statusId}`;
        const res = await fetch(apiUrl, { signal: controller.signal });
        if (res.ok) {
          const data = await res.json();
          const tweet = data?.tweet;
          if (tweet) {
            const author = tweet.author ?? {};
            const actualHandle = author.screen_name || (rawHandle !== 'i' ? rawHandle : '');
            const websiteUrl =
              typeof author.website === 'string'
                ? author.website
                : author.website?.url ?? undefined;

            const mainPhotos: FxPhotoItem[] = Array.isArray(tweet?.media?.photos)
              ? tweet.media.photos
              : [];
            const quotePhotos: FxPhotoItem[] = Array.isArray(tweet?.quote?.media?.photos)
              ? tweet.quote.media.photos
              : [];
            const allPhotos = [...mainPhotos, ...quotePhotos];

            const photoUrls = allPhotos
              .map((p) => p?.url)
              .filter((u): u is string => typeof u === 'string');

            const altTexts = allPhotos
              .map((p) => p?.altText)
              .filter((a): a is string => typeof a === 'string' && a.trim().length > 0);

            return {
              handle: actualHandle,
              tweetText: tweet.text || undefined,
              quotedTweetText: tweet.quote?.text || undefined,
              mediaAltText: altTexts.length > 0 ? altTexts.join('\n') : undefined,
              authorDisplayName: author.name || undefined,
              authorBio: author.description || undefined,
              authorWebsiteUrl: websiteUrl,
              tweetUrl: `https://x.com/${actualHandle || 'i'}/status/${statusId}`,
              photoUrls,
            };
          }
        }
      } catch {
        // セカンダリ(oEmbed)へフォールバック
      }

      // セカンダリ: ローカルサーバー経由の公式 oEmbed（＋ハンドル判明時はプロフィール情報も補完取得）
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

          let profileBio: string | undefined;
          let profileWebsite: string | undefined;
          let profileDisplayName = oe.authorDisplayName || undefined;

          if (handleFromAuthorUrl && handleFromAuthorUrl.toLowerCase() !== 'i') {
            try {
              const profRes = await fetch(
                `https://api.fxtwitter.com/${handleFromAuthorUrl}`,
                { signal: controller.signal }
              );
              if (profRes.ok) {
                const profData = await profRes.json();
                const user = profData?.user;
                if (user) {
                  profileDisplayName = user.name || profileDisplayName;
                  profileBio = user.description || undefined;
                  profileWebsite =
                    typeof user.website === 'string'
                      ? user.website
                      : user.website?.url ?? undefined;
                }
              }
            } catch {
              // プロフィール補完失敗時は oEmbed 情報のみで続行
            }
          }

          return {
            handle: handleFromAuthorUrl,
            tweetText: oe.tweetText || undefined,
            authorDisplayName: profileDisplayName,
            authorBio: profileBio,
            authorWebsiteUrl: profileWebsite,
            tweetUrl: canonicalInputUrl,
          };
        }
      } catch {
        // ignore
      }
      return null;
    }

    const targetHandle = profileUrlMatch?.[1] ?? bareHandleMatch?.[1];
    if (
      targetHandle &&
      !['i', 'intent', 'search', 'hashtag', 'home', 'explore'].includes(
        targetHandle.toLowerCase()
      )
    ) {
      const apiUrl = `https://api.fxtwitter.com/${targetHandle}`;
      const res = await fetch(apiUrl, { signal: controller.signal });
      if (!res.ok) return null;
      const data = await res.json();
      const user = data?.user;
      if (!user) return null;

      const websiteUrl =
        typeof user.website === 'string'
          ? user.website
          : user.website?.url ?? undefined;

      return {
        handle: user.screen_name || targetHandle,
        authorDisplayName: user.name || undefined,
        authorBio: user.description || undefined,
        authorWebsiteUrl: websiteUrl,
      };
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
