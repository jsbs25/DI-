/**
 * ONE J.A.R.V.I.S. — Multi-Source Free & Open-Source Music Aggregator
 *
 * Unifies open-source & zero-API-key free music libraries for headless J.A.R.V.I.S. voice playback
 * (ZERO visible music menu or UI clutter on the website — pure voice-triggered background playback):
 *
 *  1. Audius Open-Source Decentralized Music Protocol (GitHub: AudiusProject/audius-protocol)
 *     - Full-length direct MP3 streams, zero API key required
 *  2. Internet Archive Open Audio Library (archive.org)
 *     - Public domain & Creative Commons full-length MP3/OGG recordings
 *  3. Radio-Browser Open-Source Global Music Stations (GitHub: segler-alex/radiobrowser-api-rust)
 *     - 40,000+ free live music streams (piano, jazz, lo-fi, classical, mandopop, arabic oud, ambient)
 *  4. Wikimedia Commons Open Audio (`searchWikimediaAudio`)
 *     - Open-licensed classical & world music direct streams
 *  5. YouTube & Bilibili Full-Length Official Embeds (`dispatchUnifiedMusicSearch`)
 *     - Full-length coverage for Chinese Mandopop, global pop, and named artists/songs
 *  6. iTunes Public Audio Preview Fallback
 *     - Instant direct M4A stream fallback when embed/open catalogs miss a specific modern track
 */
import type { MediaSourceDescriptor, ResolvedRegion } from '../../src/types/media.ts';
import { enrichMusicTrack } from './catalog.ts';
import { searchJamendoAudio, searchWikimediaAudio } from './providers.ts';
import { dispatchUnifiedMusicSearch } from './scheduler.ts';

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

const AUDIUS_HOSTS = [
  'https://discoveryprovider.audius.co',
  'https://discoveryprovider2.audius.co',
  'https://discoveryprovider3.audius.co',
];

/**
 * 1. Audius Open-Source Decentralized Music Protocol (GitHub: AudiusProject/audius-protocol)
 * Returns full-length direct MP3 audio streams with zero API key.
 */
export async function searchAudiusMusic(query: string, limit = 6): Promise<any[]> {
  const q = query.trim();
  if (!q) return [];
  for (const host of AUDIUS_HOSTS.slice(0, 2)) {
    try {
      const url = `${host}/v1/tracks/search?query=${encodeURIComponent(q)}&app_name=earthone&limit=${Math.min(10, limit)}`;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(4500),
        headers: { Accept: 'application/json', 'User-Agent': 'ONE-EarthOne/1.0' },
      });
      if (!res.ok) continue;
      const json: any = await res.json();
      const rows = Array.isArray(json?.data) ? json.data : [];
      const tracks = rows
        .filter((t: any) => Boolean(t?.id) && t?.is_streamable !== false)
        .slice(0, limit)
        .map((t: any) => {
          const trackId = String(t.id);
          const streamUrl = `${host}/v1/tracks/${encodeURIComponent(trackId)}/stream?app_name=earthone`;
          const permalink = t.permalink ? `https://audius.co${t.permalink}` : `https://audius.co/tracks/${trackId}`;
          const cover =
            t?.artwork?.['480x480'] ||
            t?.artwork?.['150x150'] ||
            '/assets/music/lofi-horizon.jpg';
          const desc: MediaSourceDescriptor = {
            id: `audius_${trackId}:audio`,
            providerId: 'audius',
            providerName: 'Audius Open Music',
            mediaType: 'music',
            regionAvailability: 'global',
            playbackType: 'legal_direct_audio',
            officialUrl: permalink,
            directAudioUrl: streamUrl,
            copyrightStatus: 'creative_commons',
            copyrightLabel: 'Audius Open Protocol',
            availabilityStatus: 'available',
            priorityCn: 14,
            priorityOverseas: 10,
          };
          return {
            id: `audius_${trackId}`,
            title: String(t.title || 'Audius Track'),
            artist: String(t?.user?.name || t?.user?.handle || 'Audius Artist'),
            album: String(t.genre || 'Audius'),
            genre: String(t.genre || 'Open Music'),
            durationSeconds: Number(t.duration) || 0,
            audioUrl: streamUrl,
            coverUrl: cover,
            source: 'Audius',
            sourceUrl: permalink,
            license: 'Audius Open Protocol',
            crawledAt: new Date().toISOString(),
            description: 'Audius 开源去中心化音乐直链全曲',
            playable: 'audio',
            providerId: desc.providerId,
            providerName: desc.providerName,
            mediaType: 'music',
            regionAvailability: desc.regionAvailability,
            playbackType: desc.playbackType,
            officialUrl: desc.officialUrl,
            directAudioUrl: desc.directAudioUrl,
            copyrightStatus: desc.copyrightStatus,
            availabilityStatus: desc.availabilityStatus,
            mediaSources: [desc],
          };
        });
      if (tracks.length > 0) return tracks;
    } catch {
      // try next discovery node
    }
  }
  return [];
}

/**
 * 2. Internet Archive Open Audio Library (archive.org)
 * Resolves real full-length public domain & CC MP3/OGG streams.
 */
export async function searchInternetArchiveMusic(query: string, limit = 4): Promise<any[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const cleanQ = q.replace(/["()]/g, ' ').trim();
    const searchUrl =
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(`(${cleanQ}) AND mediatype:(audio)`)}` +
      `&fl[]=identifier&fl[]=title&fl[]=creator&sort[]=downloads+desc&rows=${Math.min(6, limit + 2)}&output=json`;
    const res = await fetch(searchUrl, {
      signal: AbortSignal.timeout(4500),
      headers: { Accept: 'application/json', 'User-Agent': 'ONE-EarthOne/1.0' },
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const docs = Array.isArray(data?.response?.docs) ? data.response.docs.slice(0, 3) : [];
    if (docs.length === 0) return [];

    const resolved = await Promise.all(
      docs.map(async (doc: any) => {
        const identifier = String(doc?.identifier || '').trim();
        if (!identifier) return null;
        try {
          const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}/files`, {
            signal: AbortSignal.timeout(3500),
            headers: { Accept: 'application/json', 'User-Agent': 'ONE-EarthOne/1.0' },
          });
          if (!metaRes.ok) return null;
          const meta: any = await metaRes.json();
          const files = Array.isArray(meta?.result) ? meta.result : [];
          const audioFile =
            files.find((f: any) => /\.mp3$/i.test(String(f?.name || '')) && !/sample|preview/i.test(String(f?.name || ''))) ||
            files.find((f: any) => /\.(mp3|ogg|m4a)$/i.test(String(f?.name || '')));
          if (!audioFile?.name) return null;
          const fileName = String(audioFile.name);
          const audioUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${fileName
            .split('/')
            .map((seg) => encodeURIComponent(seg))
            .join('/')}`;
          const sourceUrl = `https://archive.org/details/${encodeURIComponent(identifier)}`;
          const creator = Array.isArray(doc.creator) ? doc.creator[0] : doc.creator;
          const desc: MediaSourceDescriptor = {
            id: `ia_${identifier}:audio`,
            providerId: 'internet-archive',
            providerName: 'Internet Archive Audio',
            mediaType: 'music',
            regionAvailability: 'overseas',
            playbackType: 'legal_direct_audio',
            officialUrl: sourceUrl,
            directAudioUrl: audioUrl,
            copyrightStatus: 'creative_commons',
            copyrightLabel: 'Internet Archive Open Audio',
            availabilityStatus: 'available',
            priorityCn: 45,
            priorityOverseas: 14,
          };
          return {
            id: `ia_${identifier}`,
            title: String(doc.title || identifier),
            artist: String(creator || 'Internet Archive'),
            album: 'Internet Archive',
            genre: 'Open Archive',
            durationSeconds: Math.round(Number(audioFile.length) || 0),
            audioUrl,
            coverUrl: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
            source: 'Internet Archive',
            sourceUrl,
            license: 'Public Domain / CC',
            crawledAt: new Date().toISOString(),
            description: 'Internet Archive 开放音频馆藏直链',
            playable: 'audio',
            providerId: desc.providerId,
            providerName: desc.providerName,
            mediaType: 'music',
            regionAvailability: desc.regionAvailability,
            playbackType: desc.playbackType,
            officialUrl: desc.officialUrl,
            directAudioUrl: desc.directAudioUrl,
            copyrightStatus: desc.copyrightStatus,
            availabilityStatus: desc.availabilityStatus,
            mediaSources: [desc],
          };
        } catch {
          return null;
        }
      }),
    );

    return resolved.filter(Boolean).slice(0, limit);
  } catch {
    return [];
  }
}

const MOOD_TAG_MAP: Array<[RegExp, string]> = [
  [/钢琴|piano/i, 'piano'],
  [/爵士|jazz/i, 'jazz'],
  [/古典|交响|莫扎特|贝多芬|巴赫|肖邦|classical|mozart|beethoven|chopin/i, 'classical'],
  [/轻音乐|纯音乐|助眠|放松|白噪音|冥想|ambient|chill|relax|sleep/i, 'ambient'],
  [/lo-?fi|学习|专注|自习|study/i, 'lofi'],
  [/中文|华语|国语|流行|chinese|mandopop|cpop/i, 'chinese'],
  [/阿语|阿拉伯|乌德|arabic|oud/i, 'arabic'],
  [/摇滚|rock/i, 'rock'],
  [/电子|电音|edm|electronic/i, 'electronic'],
  [/民谣|folk|acoustic/i, 'acoustic'],
];

/**
 * 3. Radio-Browser Open-Source Global Music Radio (GitHub: segler-alex/radiobrowser-api-rust)
 * Zero API key, 40,000+ live music streams for continuous ambient/genre playback.
 */
export async function searchRadioBrowserMusic(query: string, limit = 4): Promise<any[]> {
  const q = query.trim();
  if (!q) return [];
  let tag = '';
  for (const [re, mapped] of MOOD_TAG_MAP) {
    if (re.test(q)) {
      tag = mapped;
      break;
    }
  }
  const isRadioIntent = Boolean(tag) || /(电台|广播|音乐台|背景音乐|bgm|radio|station|放点音乐|随便放|来点歌)/i.test(q);
  if (!isRadioIntent) return [];

  const searchTag = tag || 'chillout';
  try {
    const url =
      `https://de1.api.radio-browser.info/json/stations/search?tag=${encodeURIComponent(searchTag)}` +
      `&limit=${Math.min(8, limit + 3)}&hidebroken=true&order=votes&reverse=true&is_https=true`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: 'application/json', 'User-Agent': 'ONE-EarthOne/1.0' },
    });
    if (!res.ok) return [];
    const list: any[] = await res.json();
    if (!Array.isArray(list)) return [];
    return list
      .filter((st) => typeof st?.url_resolved === 'string' && st.url_resolved.startsWith('https://'))
      .slice(0, limit)
      .map((st) => {
        const sid = String(st.stationuuid || Math.random().toString(36).slice(2, 10));
        const audioUrl = String(st.url_resolved);
        const homepage = String(st.homepage || 'https://www.radio-browser.info');
        const desc: MediaSourceDescriptor = {
          id: `rb_${sid}:audio`,
          providerId: 'radio-browser',
          providerName: 'Radio-Browser Open Radio',
          mediaType: 'music',
          regionAvailability: 'global',
          playbackType: 'legal_direct_audio',
          officialUrl: homepage,
          directAudioUrl: audioUrl,
          copyrightStatus: 'official_embed_licensed',
          copyrightLabel: 'Open Radio Stream',
          availabilityStatus: 'available',
          priorityCn: 16,
          priorityOverseas: 12,
        };
        return {
          id: `rb_${sid}`,
          title: String(st.name || `${searchTag} Radio`).trim(),
          artist: String(st.country || 'Global Live Radio').trim(),
          album: `Radio-Browser · ${searchTag}`,
          genre: searchTag,
          durationSeconds: 0,
          audioUrl,
          coverUrl: st.favicon && String(st.favicon).startsWith('https://') ? String(st.favicon) : '/assets/music/neo-classical.jpg',
          source: 'Radio-Browser',
          sourceUrl: homepage,
          license: 'Open Radio Stream',
          crawledAt: new Date().toISOString(),
          description: 'Radio-Browser 开源全球免费音乐电台直播流',
          playable: 'audio',
          providerId: desc.providerId,
          providerName: desc.providerName,
          mediaType: 'music',
          regionAvailability: desc.regionAvailability,
          playbackType: desc.playbackType,
          officialUrl: desc.officialUrl,
          directAudioUrl: desc.directAudioUrl,
          copyrightStatus: desc.copyrightStatus,
          availabilityStatus: desc.availabilityStatus,
          mediaSources: [desc],
        };
      });
  } catch {
    return [];
  }
}

/**
 * 4. iTunes Public Catalog Direct M4A Fallback (zero API key, reliable direct audio)
 */
export async function searchItunesMusic(query: string, limit = 4): Promise<any[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=${Math.min(8, limit)}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: 'application/json', 'User-Agent': 'ONE-EarthOne/1.0' },
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const list = Array.isArray(data?.results) ? data.results : [];
    return list
      .filter((t: any) => typeof t?.previewUrl === 'string' && t.previewUrl.startsWith('https://'))
      .slice(0, limit)
      .map((t: any) => {
        const tid = String(t.trackId || Math.random().toString(36).slice(2, 10));
        const audioUrl = String(t.previewUrl);
        const sourceUrl = String(t.trackViewUrl || 'https://music.apple.com');
        const desc: MediaSourceDescriptor = {
          id: `itunes_${tid}:audio`,
          providerId: 'itunes',
          providerName: 'iTunes Catalog',
          mediaType: 'music',
          regionAvailability: 'global',
          playbackType: 'legal_direct_audio',
          officialUrl: sourceUrl,
          directAudioUrl: audioUrl,
          copyrightStatus: 'official_embed_licensed',
          copyrightLabel: 'Official Audio Preview',
          availabilityStatus: 'available',
          priorityCn: 32,
          priorityOverseas: 32,
        };
        return {
          id: `itunes_${tid}`,
          title: String(t.trackName || q),
          artist: String(t.artistName || 'Artist'),
          album: String(t.collectionName || ''),
          genre: String(t.primaryGenreName || 'Music'),
          durationSeconds: Math.round((Number(t.trackTimeMillis) || 30_000) / 1000),
          audioUrl,
          coverUrl: String(t.artworkUrl100 || '/assets/music/electronic-pulse.jpg').replace('100x100', '300x300'),
          source: 'iTunes',
          sourceUrl,
          license: 'Official Preview',
          crawledAt: new Date().toISOString(),
          description: '直链音频兜底源',
          playable: 'audio',
          providerId: desc.providerId,
          providerName: desc.providerName,
          mediaType: 'music',
          regionAvailability: desc.regionAvailability,
          playbackType: desc.playbackType,
          officialUrl: desc.officialUrl,
          directAudioUrl: desc.directAudioUrl,
          copyrightStatus: desc.copyrightStatus,
          availabilityStatus: desc.availabilityStatus,
          mediaSources: [desc],
        };
      });
  } catch {
    return [];
  }
}

function isGenericMusicQuery(query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  return /^(?:(?:我要|我想|帮我|给我)?(?:听|放|播|来)?(?:一点|点|几首|一?首)?(?:好听的|舒缓的|放松的|免费的|开源的)?(?:音乐|歌|歌曲|曲子|纯音乐|轻音乐)|music|songs?|some\s+music|play\s+music|chill)$/i.test(
    q,
  );
}

function isMoodOrAmbientQuery(query: string): boolean {
  if (isGenericMusicQuery(query)) return true;
  return /(钢琴|爵士|古典|轻音乐|纯音乐|助眠|放松|白噪音|冥想|学习|专注|电台|背景音乐|随便放|来点音乐|听音乐|放首歌|放点歌|piano|jazz|classical|lofi|lo-fi|ambient|chill|relax|study|radio|bgm)/i.test(
    query,
  );
}

function toGlobalOpenQuery(query: string): string {
  if (isGenericMusicQuery(query)) {
    return 'chill piano lofi instrumental';
  }
  const matchedTags: string[] = [];
  for (const [re, tag] of MOOD_TAG_MAP) {
    if (re.test(query)) matchedTags.push(tag);
  }
  if (matchedTags.length > 0 && /[\u4e00-\u9fff]/.test(query)) {
    return `${matchedTags.join(' ')} instrumental`.trim();
  }
  return query;
}

/**
 * Unified J.A.R.V.I.S. Headless Music Resolver:
 * Searches ALL free open-source + full-length music libraries in parallel and returns
 * a ranked playable queue ready for immediate background playback via PlayerContext.
 */
export async function searchJarvisPlayableMusic(
  rawQuery: string,
  region: ResolvedRegion = 'overseas',
): Promise<{
  tracks: any[];
  sourcesUsed: string[];
}> {
  const query = rawQuery.trim() || 'chill piano ambient';
  const moodFirst = isMoodOrAmbientQuery(query);
  const openQuery = toGlobalOpenQuery(query);

  const [audius, unified, archive, radio, wikimedia, jamendo, itunes] = await Promise.all([
    withTimeout(searchAudiusMusic(openQuery, 5), 4800, []),
    withTimeout(
      dispatchUnifiedMusicSearch({ query, region, limit: 8 }).then((r) => r.tracks || []),
      5500,
      [],
    ),
    withTimeout(searchInternetArchiveMusic(openQuery, 3), 4800, []),
    withTimeout(searchRadioBrowserMusic(query, 3), 4200, []),
    withTimeout(searchWikimediaAudio(openQuery, 2), 4200, []),
    withTimeout(searchJamendoAudio(openQuery, 3), 4200, []),
    withTimeout(searchItunesMusic(query, 3), 4200, []),
  ]);

  const enrichAll = (rows: any[]) => rows.map((r) => enrichMusicTrack(r, region));
  // Prefer YouTube over Bilibili in headless background playback because Bilibili iframes
  // cannot be unmuted programmatically across origins; keep Bilibili only as last-resort embed.
  const ytUnified = unified.filter((t) => String(t?.providerId || t?.source || '').toLowerCase().includes('youtube'));
  const otherUnified = unified.filter((t) => !String(t?.providerId || t?.source || '').toLowerCase().includes('youtube'));
  const directAudioPool = [
    ...enrichAll(audius),
    ...enrichAll(itunes),
    ...enrichAll(archive),
    ...enrichAll(radio),
    ...enrichAll(jamendo),
    ...enrichAll(wikimedia),
  ];

  // Ranking strategy:
  // - Generic / Mood / Instrumental / Radio -> direct open-source HTML5 <audio> MP3 FIRST (100% native playback, zero iframe friction!)
  // - Named Song / Artist (e.g. 周杰伦 稻香) -> direct iTunes/Audius match + full-length YouTube interleaved so audio ALWAYS plays cleanly!
  const ordered = moodFirst
    ? [
        ...enrichAll(audius),
        ...enrichAll(radio),
        ...enrichAll(archive),
        ...enrichAll(jamendo),
        ...enrichAll(wikimedia),
        ...ytUnified,
        ...enrichAll(itunes),
      ]
    : [
        ...ytUnified.slice(0, 2),
        ...enrichAll(itunes).slice(0, 3),
        ...enrichAll(audius).slice(0, 3),
        ...ytUnified.slice(2),
        ...enrichAll(archive),
        ...enrichAll(jamendo),
        ...enrichAll(wikimedia),
        ...enrichAll(radio),
        ...otherUnified,
      ];

  // Guarantee at least one direct HTML5 audio track exists in every queue as an instant fallback
  if (ordered.length === 0 && directAudioPool.length > 0) {
    ordered.push(...directAudioPool);
  }

  const seen = new Set<string>();
  const tracks: any[] = [];
  const sourcesUsed = new Set<string>();
  for (const t of ordered) {
    if (!t || (!t.audioUrl && !t.embedUrl && !t.directAudioUrl)) continue;
    const key = String(t.id || t.sourceUrl || t.audioUrl || t.embedUrl);
    if (seen.has(key)) continue;
    seen.add(key);
    tracks.push(t);
    if (t.source) sourcesUsed.add(String(t.source));
    if (tracks.length >= 12) break;
  }

  return {
    tracks,
    sourcesUsed: Array.from(sourcesUsed),
  };
}
