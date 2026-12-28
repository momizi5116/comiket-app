import { ComiketSyncPayload } from '../types';

/**
 * JSON文字列をGzip圧縮＋Base64URLエンコードし、URLハッシュ（#sync_b64=...）へ埋め込める軽量文字列に変換する
 */
export async function encodePayloadToUrlToken(
  payload: ComiketSyncPayload
): Promise<string> {
  // URL長を抑えるため、デフォルト内蔵の c109_* / blk_sample_* 以外のカスタムブロックのみ含める
  const compactPayload: ComiketSyncPayload = {
    ...payload,
    blockDefinitions: (payload.blockDefinitions ?? []).filter(
      (b) => !b.id.startsWith('c109_') && !b.id.startsWith('blk_sample_')
    ),
  };
  const json = JSON.stringify(compactPayload);
  const rawBytes = new TextEncoder().encode(json);

  if (typeof CompressionStream !== 'undefined') {
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    await writer.write(rawBytes);
    await writer.close();
    const compressedBuf = await new Response(cs.readable).arrayBuffer();
    return 'gz_' + bytesToBase64Url(new Uint8Array(compressedBuf));
  }

  return 'raw_' + bytesToBase64Url(rawBytes);
}

export async function decodeUrlTokenToPayload(
  token: string
): Promise<ComiketSyncPayload> {
  if (token.startsWith('gz_') && typeof DecompressionStream !== 'undefined') {
    const bytes = base64UrlToBytes(token.slice(3));
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    await writer.write(bytes);
    await writer.close();
    const decompressedBuf = await new Response(ds.readable).arrayBuffer();
    const json = new TextDecoder().decode(decompressedBuf);
    return JSON.parse(json) as ComiketSyncPayload;
  }

  const clean = token.startsWith('raw_') ? token.slice(4) : token;
  const bytes = base64UrlToBytes(clean);
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json) as ComiketSyncPayload;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
