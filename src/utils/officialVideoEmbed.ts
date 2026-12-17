/**
 * Strict URL policy for in-chat official video embeds.
 *
 * The server's existing Video Center matcher can return only these player
 * families. Canonicalization strips arbitrary query parameters and forces
 * YouTube onto its privacy-enhanced embed host.
 */
export function normalizeOfficialVideoEmbedUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || url.hash) {
    return null;
  }

  const host = url.hostname.toLowerCase();
  const keys = [...url.searchParams.keys()];
  if (new Set(keys).size !== keys.length) return null;

  if (host === 'player.bilibili.com' && url.pathname === '/player.html') {
    const allowed = new Set(['bvid', 'page', 'high_quality', 'as_wide', 'danmaku', 'autoplay']);
    if (keys.some((key) => !allowed.has(key))) return null;

    const bvid = url.searchParams.get('bvid') || '';
    if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) return null;

    const pageRaw = url.searchParams.get('page') || '1';
    if (!/^\d{1,3}$/.test(pageRaw) || Number(pageRaw) < 1) return null;
    const page = Number(pageRaw);

    for (const key of ['high_quality', 'as_wide', 'danmaku', 'autoplay']) {
      const value = url.searchParams.get(key);
      if (value !== null && value !== '0' && value !== '1') return null;
    }

    const out = new URL('https://player.bilibili.com/player.html');
    out.searchParams.set('bvid', bvid);
    out.searchParams.set('page', String(page));
    out.searchParams.set('high_quality', '1');
    out.searchParams.set('as_wide', '1');
    out.searchParams.set('danmaku', '0');
    out.searchParams.set('autoplay', '0');
    return out.toString();
  }

  if (host === 'www.youtube.com' || host === 'youtube.com' || host === 'www.youtube-nocookie.com') {
    const match = url.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})$/);
    if (!match) return null;
    const allowed = new Set(['enablejsapi', 'rel', 'autoplay', 'mute']);
    if (keys.some((key) => !allowed.has(key))) return null;

    for (const key of keys) {
      const value = url.searchParams.get(key);
      if (value !== '0' && value !== '1') return null;
    }

    return `https://www.youtube-nocookie.com/embed/${match[1]}?rel=0`;
  }

  if (host === 'archive.org' && !url.search && /^\/embed\/[A-Za-z0-9._-]{1,128}$/.test(url.pathname)) {
    return `https://archive.org${url.pathname}`;
  }

  return null;
}
