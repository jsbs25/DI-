import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { GoogleGenAI } from '@google/genai';

export type VoiceGenderPref = 'auto' | 'female' | 'male';
export type ExpressiveVoiceName = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Aoede';

export interface GentleVoiceProfile {
  resolvedGender: 'female' | 'male';
  geminiVoice: ExpressiveVoiceName;
  neuralVoice: string;
  neuralFallbackVoice: string;
  ssmlLang: string;
  ssmlGender: 'Female' | 'Male';
  prosodyRate: string;
  prosodyPitch: string;
  styleInstruction: string;
}

export const ALLOWED_GEMINI_TTS_VOICES = new Set<ExpressiveVoiceName>([
  'Zephyr',
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Aoede',
]);

const ALLOWED_LOCALES = new Set([
  'ar-SA',
  'ar-EG',
  'en-US',
  'en-GB',
  'fr-FR',
  'fr-CA',
  'es-ES',
  'es-MX',
  'ja-JP',
  'ko-KR',
  'ru-RU',
  'de-DE',
  'de-AT',
  'it-IT',
  'zh-CN',
  'zh-TW',
]);

let ffmpegAvailableCached: boolean | null = null;
function hasFfmpeg(): boolean {
  if (ffmpegAvailableCached !== null) return ffmpegAvailableCached;
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 2500 });
    ffmpegAvailableCached = true;
  } catch {
    ffmpegAvailableCached = false;
  }
  return ffmpegAvailableCached;
}

export function normalizeSpeechLang(lang?: string, text?: string): string {
  const l = String(lang || '').trim().toLowerCase();
  if (l.startsWith('ar')) return 'ar';
  if (l.startsWith('zh') || l.startsWith('cmn')) return 'zh';
  if (l.startsWith('en')) return 'en';
  if (l.startsWith('fr')) return 'fr';
  if (l.startsWith('es')) return 'es';
  if (l.startsWith('ja') || l.startsWith('jp')) return 'ja';
  if (l.startsWith('ko') || l.startsWith('kr')) return 'ko';
  if (l.startsWith('ru')) return 'ru';
  if (l.startsWith('de')) return 'de';
  if (l.startsWith('it')) return 'it';
  const sample = String(text || '');
  if (/[\u0600-\u06FF]/.test(sample)) return 'ar';
  if (/[\u3040-\u30FF]/.test(sample)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(sample)) return 'ko';
  if (/[\u0400-\u04FF]/.test(sample)) return 'ru';
  if (/[\u4E00-\u9FFF]/.test(sample)) return 'zh';
  return 'en';
}

export function normalizeVoiceGender(gender?: string): VoiceGenderPref {
  const g = String(gender || '').trim().toLowerCase();
  if (g === 'female' || g === 'f' || g === 'woman' || g === 'girl') return 'female';
  if (g === 'male' || g === 'm' || g === 'man' || g === 'boy') return 'male';
  return 'auto';
}

export function sanitizeSafeLocale(locale?: string): string {
  const raw = String(locale || '').trim();
  return ALLOWED_LOCALES.has(raw) ? raw : '';
}

export function sanitizeSpeechText(raw: string, maxLen = 600): string {
  return String(raw || '')
    .replace(/\[\[(?:EMO|EMOTION):[^\]]+\]\]/gi, ' ')
    .replace(/\[\[ACTION:[\s\S]*?\]\]/gi, ' ')
    .replace(/\[\[ONE_FIG:[\s\S]*?\]\]/gi, ' ')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function resolveGentleVoiceProfile(params: {
  text: string;
  lang?: string;
  locale?: string;
  voiceGender?: string;
  voiceName?: string;
  module?: string;
  emotion?: string;
}): GentleVoiceProfile {
  const langCode = normalizeSpeechLang(params.lang, params.text);
  const safeLocale = sanitizeSafeLocale(params.locale);
  const genderPref = normalizeVoiceGender(params.voiceGender);
  const explicitGemini =
    params.voiceName && ALLOWED_GEMINI_TTS_VOICES.has(params.voiceName as ExpressiveVoiceName)
      ? (params.voiceName as ExpressiveVoiceName)
      : undefined;

  // Auto-match warm human gender to book language (respecting explicit user override)
  const resolvedGender: 'female' | 'male' =
    genderPref !== 'auto'
      ? genderPref
      : explicitGemini === 'Charon' || explicitGemini === 'Fenrir' || explicitGemini === 'Puck'
        ? 'male'
        : explicitGemini === 'Zephyr' || explicitGemini === 'Kore' || explicitGemini === 'Aoede'
          ? 'female'
          : langCode === 'ar'
            ? 'male'
            : 'female';

  const isTw = safeLocale === 'zh-TW';
  const isGb = safeLocale === 'en-GB';
  const isEg = safeLocale === 'ar-EG';
  const isShortWord =
    String(params.module || '') === 'language' && params.text.trim().length <= 36;

  let geminiVoice: ExpressiveVoiceName =
    explicitGemini ||
    (resolvedGender === 'male'
      ? langCode === 'en'
        ? 'Charon'
        : langCode === 'ar'
          ? 'Charon'
          : 'Charon'
      : langCode === 'zh' || langCode === 'ja' || langCode === 'ko'
        ? 'Zephyr'
        : 'Kore');

  if (genderPref === 'male' && (geminiVoice === 'Zephyr' || geminiVoice === 'Kore' || geminiVoice === 'Aoede')) {
    geminiVoice = 'Charon';
  } else if (genderPref === 'female' && (geminiVoice === 'Charon' || geminiVoice === 'Fenrir' || geminiVoice === 'Puck')) {
    geminiVoice = langCode === 'zh' || langCode === 'ja' ? 'Zephyr' : 'Kore';
  }

  type NeuralSpec = { ssmlLang: string; female: [string, string]; male: [string, string] };
  const NEURAL_VOICES: Record<string, NeuralSpec> = {
    zh: {
      ssmlLang: isTw ? 'zh-TW' : 'zh-CN',
      female: isTw
        ? ['zh-TW-HsiaoChenNeural', 'zh-CN-XiaoxiaoNeural']
        : ['zh-CN-XiaoxiaoNeural', 'zh-CN-XiaoyiNeural'],
      male: isTw
        ? ['zh-TW-YunJheNeural', 'zh-CN-YunxiNeural']
        : ['zh-CN-YunxiNeural', 'zh-CN-YunyangNeural'],
    },
    en: {
      ssmlLang: isGb ? 'en-GB' : 'en-US',
      female: isGb
        ? ['en-GB-SoniaNeural', 'en-US-AvaMultilingualNeural']
        : ['en-US-AvaMultilingualNeural', 'en-US-JennyNeural'],
      male: isGb
        ? ['en-GB-RyanNeural', 'en-US-AndrewMultilingualNeural']
        : ['en-US-AndrewMultilingualNeural', 'en-US-BrianNeural'],
    },
    ar: {
      ssmlLang: isEg ? 'ar-EG' : 'ar-SA',
      female: isEg ? ['ar-EG-SalmaNeural', 'ar-SA-ZariyahNeural'] : ['ar-SA-ZariyahNeural', 'ar-EG-SalmaNeural'],
      male: isEg ? ['ar-EG-ShakirNeural', 'ar-SA-HamedNeural'] : ['ar-SA-HamedNeural', 'ar-EG-ShakirNeural'],
    },
    fr: {
      ssmlLang: 'fr-FR',
      female: ['fr-FR-DeniseNeural', 'fr-CA-SylvieNeural'],
      male: ['fr-FR-HenriNeural', 'fr-CA-AntoineNeural'],
    },
    es: {
      ssmlLang: 'es-ES',
      female: ['es-ES-ElviraNeural', 'es-MX-DaliaNeural'],
      male: ['es-ES-AlvaroNeural', 'es-MX-JorgeNeural'],
    },
    ja: {
      ssmlLang: 'ja-JP',
      female: ['ja-JP-NanamiNeural', 'ja-JP-NanamiNeural'],
      male: ['ja-JP-KeitaNeural', 'ja-JP-KeitaNeural'],
    },
    ko: {
      ssmlLang: 'ko-KR',
      female: ['ko-KR-SunHiNeural', 'ko-KR-SunHiNeural'],
      male: ['ko-KR-InJoonNeural', 'ko-KR-InJoonNeural'],
    },
    ru: {
      ssmlLang: 'ru-RU',
      female: ['ru-RU-SvetlanaNeural', 'ru-RU-SvetlanaNeural'],
      male: ['ru-RU-DmitryNeural', 'ru-RU-DmitryNeural'],
    },
    de: {
      ssmlLang: 'de-DE',
      female: ['de-DE-KatjaNeural', 'de-DE-AmalaNeural'],
      male: ['de-DE-ConradNeural', 'de-DE-KillianNeural'],
    },
    it: {
      ssmlLang: 'it-IT',
      female: ['it-IT-ElsaNeural', 'it-IT-IsabellaNeural'],
      male: ['it-IT-DiegoNeural', 'it-IT-GiuseppeMultilingualNeural'],
    },
  };

  const entry = NEURAL_VOICES[langCode] || NEURAL_VOICES.en;
  const [neuralVoice, neuralFallbackVoice] =
    resolvedGender === 'male' ? entry.male : entry.female;

  const ssmlGender: 'Female' | 'Male' = resolvedGender === 'male' ? 'Male' : 'Female';
  // Gently soften rate & pitch so read-along feels tender, unhurried, and intimate (zero harsh robotic announcer tone)
  const prosodyRate = isShortWord ? '-3%' : '-6%';
  const prosodyPitch = isShortWord ? '0%' : resolvedGender === 'female' ? '-2%' : '-3%';

  const genderDesc =
    resolvedGender === 'male'
      ? 'gentle, warm, unhurried, quietly reassuring male audiobook narrator with soft chest resonance and natural breath'
      : 'soft, tender, soothing, unhurried female audiobook narrator with gentle breath, intimate warmth, and zero robotic stiffness';

  const emotionNorm = String(params.emotion || '').toLowerCase();
  const styleInstruction = isShortWord
    ? `Speak as a gentle, encouraging native speaker in a calm ${genderDesc} tone. Pronounce the given phrase cleanly and naturally without adding extra words.`
    : emotionNorm === 'warm_tutor'
      ? `Speak like a deeply gentle, patient, warm companion reading and explaining beside a close friend (${genderDesc}). Use natural conversational phrasing, soft breathing pauses at punctuation, and never sound mechanical.`
      : `Read aloud as a soothing, deeply human ${genderDesc}. Keep the delivery relaxed, affectionate, calm, and intimate—as if reading by quiet evening lamplight—with delicate natural pauses at commas and zero broadcaster stiffness.`;

  return {
    resolvedGender,
    geminiVoice,
    neuralVoice,
    neuralFallbackVoice,
    ssmlLang: safeLocale || entry.ssmlLang,
    ssmlGender,
    prosodyRate,
    prosodyPitch,
    styleInstruction,
  };
}

// ---------- Bing Neural Session Cache ----------
interface BingSession {
  ig: string;
  key: string;
  token: string;
  cookies: string;
  expiresAt: number;
}

const UA_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';

let cachedBingSession: BingSession | null = null;
let bingSessionPromise: Promise<BingSession | null> | null = null;

async function getBingSession(forceRefresh = false): Promise<BingSession | null> {
  if (!forceRefresh && cachedBingSession && Date.now() < cachedBingSession.expiresAt) {
    return cachedBingSession;
  }
  if (!forceRefresh && bingSessionPromise) return bingSessionPromise;

  bingSessionPromise = (async (): Promise<BingSession | null> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch('https://www.bing.com/translator', {
        signal: ctrl.signal,
        headers: {
          'User-Agent': UA_CHROME,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
        },
      });
      if (!res.ok) return null;
      const html = await res.text();
      const igMatch = html.match(/IG:"([^"]+)"/);
      const helperMatch = html.match(/params_AbusePreventionHelper\s*=\s*\[(\d+),"([^"]+)",(\d+)\]/);
      if (!igMatch || !helperMatch) return null;
      const headersAny = res.headers as unknown as { getSetCookie?: () => string[] };
      const cookies =
        typeof headersAny.getSetCookie === 'function'
          ? headersAny.getSetCookie().map((c) => c.split(';')[0]).join('; ')
          : '';
      cachedBingSession = {
        ig: igMatch[1],
        key: helperMatch[1],
        token: helperMatch[2],
        cookies,
        expiresAt: Date.now() + 7 * 60 * 1000,
      };
      return cachedBingSession;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      bingSessionPromise = null;
    }
  })();

  return bingSessionPromise;
}

async function fetchBingNeuralMp3(params: {
  text: string;
  ssmlLang: string;
  ssmlGender: 'Female' | 'Male';
  voiceName: string;
  prosodyRate: string;
  prosodyPitch: string;
  signal?: AbortSignal;
}): Promise<Buffer | null> {
  const escaped = escapeXml(params.text);
  const ssml = `<speak version="1.0" xml:lang="${params.ssmlLang}"><voice xml:lang="${params.ssmlLang}" xml:gender="${params.ssmlGender}" name="${params.voiceName}"><prosody rate="${params.prosodyRate}" pitch="${params.prosodyPitch}">${escaped}</prosody></voice></speak>`;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (params.signal?.aborted) return null;
    const session = await getBingSession(attempt === 1);
    if (!session) continue;

    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    params.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(), 7500);
    try {
      const form = new URLSearchParams({
        ssml,
        token: session.token,
        key: session.key,
      });
      const res = await fetch(
        `https://www.bing.com/tfettts?isVertical=1&&IG=${encodeURIComponent(session.ig)}&IID=translator.5028`,
        {
          method: 'POST',
          signal: ctrl.signal,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Origin: 'https://www.bing.com',
            Referer: 'https://www.bing.com/translator',
            'User-Agent': UA_CHROME,
            ...(session.cookies ? { Cookie: session.cookies } : {}),
          },
          body: form.toString(),
        },
      );
      if (res.status === 401 || res.status === 403) {
        cachedBingSession = null;
        continue;
      }
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 250) return buf;
    } catch {
      if (params.signal?.aborted) return null;
    } finally {
      clearTimeout(timer);
      params.signal?.removeEventListener('abort', onAbort);
    }
  }
  return null;
}

async function fetchGoogleTranslateFallbackMp3(
  text: string,
  lang: string,
  signal?: AbortSignal,
): Promise<Buffer | null> {
  const tlMap: Record<string, string> = {
    zh: 'zh-CN',
    en: 'en',
    ar: 'ar',
    fr: 'fr',
    es: 'es',
    ja: 'ja',
    ko: 'ko',
    ru: 'ru',
    de: 'de',
    it: 'it',
  };
  const tl = tlMap[lang] || 'en';
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(
      text.slice(0, 200),
    )}&tl=${tl}&client=tw-ob&ttsspeed=0.95`;
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': UA_CHROME,
        Referer: 'https://translate.google.com/',
      },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 250 ? buf : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function decodeMp3ToPcm24kChunks(
  mp3Buffer: Buffer,
  signal: AbortSignal | undefined,
  onChunk: (base64Pcm24k: string) => void | Promise<void>,
): Promise<number> {
  if (!hasFfmpeg() || mp3Buffer.length === 0 || signal?.aborted) return 0;

  return new Promise<number>((resolve) => {
    const ff = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'mp3',
        '-i',
        'pipe:0',
        '-af',
        'afade=t=in:ss=0:d=0.015',
        '-f',
        's16le',
        '-acodec',
        'pcm_s16le',
        '-ac',
        '1',
        '-ar',
        '24000',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] },
    );

    let carry: Buffer = Buffer.alloc(0);
    let sent = 0;
    let closed = false;
    let chain = Promise.resolve();

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (!closed) {
        closed = true;
        try {
          ff.kill('SIGKILL');
        } catch {}
        cleanup();
        resolve(sent);
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const CHUNK_BYTES = 9600; // 200ms @ 24kHz 16-bit mono
    ff.stdout.on('data', (data: Buffer) => {
      if (closed || signal?.aborted) return;
      carry = carry.length > 0 ? Buffer.concat([carry, data]) : Buffer.from(data);
      while (carry.length >= CHUNK_BYTES) {
        const piece = carry.subarray(0, CHUNK_BYTES);
        carry = carry.subarray(CHUNK_BYTES);
        const b64 = piece.toString('base64');
        sent += 1;
        chain = chain.then(() => onChunk(b64)).catch(() => {});
      }
    });

    ff.on('error', () => {
      if (!closed) {
        closed = true;
        cleanup();
        resolve(sent);
      }
    });

    ff.on('close', () => {
      if (closed) return;
      if (carry.length >= 2 && !signal?.aborted) {
        const evenLen = carry.length - (carry.length % 2);
        if (evenLen >= 2) {
          const b64 = carry.subarray(0, evenLen).toString('base64');
          sent += 1;
          chain = chain.then(() => onChunk(b64)).catch(() => {});
        }
      }
      void chain.finally(() => {
        closed = true;
        cleanup();
        resolve(sent);
      });
    });

    try {
      ff.stdin.end(mp3Buffer);
    } catch {
      try {
        ff.kill('SIGKILL');
      } catch {}
      closed = true;
      cleanup();
      resolve(0);
    }
  });
}

// ---------- Gemini 3.8 Interactions API TTS (when GEMINI_API_KEY is present) ----------
let geminiAudioClient: GoogleGenAI | null = null;
let geminiKeySnapshot = '';

function getGeminiAudioClient(): GoogleGenAI | null {
  const key = String(process.env.GEMINI_API_KEY || '').trim();
  if (!key) return null;
  if (!geminiAudioClient || geminiKeySnapshot !== key) {
    geminiKeySnapshot = key;
    geminiAudioClient = new GoogleGenAI({
      apiKey: key,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
  }
  return geminiAudioClient;
}

async function streamGeminiTtsChunks(params: {
  text: string;
  profile: GentleVoiceProfile;
  signal?: AbortSignal;
  onChunk: (base64Pcm24k: string) => void | Promise<void>;
}): Promise<{ chunksSent: number; model: string }> {
  const ai = getGeminiAudioClient();
  if (!ai || params.signal?.aborted) return { chunksSent: 0, model: 'unavailable' };

  const models = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'] as const;
  for (const model of models) {
    if (params.signal?.aborted) return { chunksSent: 0, model: 'aborted' };
    let chunksSent = 0;
    try {
      const stream = await (ai.interactions.create as any)(
        {
          model,
          input: [
            {
              type: 'text',
              text: params.text,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: params.profile.styleInstruction,
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language: params.profile.ssmlLang,
                voice: params.profile.geminiVoice,
              },
            ],
          },
          stream: true,
          store: false,
        },
        params.signal ? { signal: params.signal } : undefined,
      );

      for await (const event of stream) {
        if (params.signal?.aborted) break;
        const deltaData =
          event?.delta?.type === 'audio' && typeof event?.delta?.data === 'string'
            ? event.delta.data
            : event?.output_audio?.data;
        if (typeof deltaData === 'string' && deltaData.length > 0) {
          chunksSent += 1;
          await params.onChunk(deltaData);
        }
      }
      if (chunksSent > 0) return { chunksSent, model };
    } catch {
      if (chunksSent > 0) return { chunksSent, model };
    }
  }
  return { chunksSent: 0, model: 'unavailable' };
}

async function synthesizeGeminiWav(params: {
  text: string;
  profile: GentleVoiceProfile;
  signal?: AbortSignal;
}): Promise<{ base64: string; mimeType: string; model: string } | null> {
  const ai = getGeminiAudioClient();
  if (!ai || params.signal?.aborted) return null;

  const models = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'] as const;
  for (const model of models) {
    if (params.signal?.aborted) return null;
    try {
      const interaction = await (ai.interactions.create as any)(
        {
          model,
          input: [
            {
              type: 'text',
              text: params.text,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: params.profile.styleInstruction,
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language: params.profile.ssmlLang,
                voice: params.profile.geminiVoice,
              },
            ],
          },
          store: false,
        },
        params.signal ? { signal: params.signal } : undefined,
      );
      const data = interaction?.output_audio?.data;
      if (typeof data === 'string' && data.length > 64) {
        return { base64: data, mimeType: 'audio/wav', model };
      }
    } catch {
      // try fallback model
    }
  }
  return null;
}

// ---------- Bounded LRU Cache ----------
interface CachedPcmEntry {
  chunks: string[];
  model: string;
  voice: string;
  resolvedGender: 'female' | 'male';
}

interface CachedAudioEntry {
  audioBase64: string;
  mimeType: string;
  model: string;
  voice: string;
  resolvedGender: 'female' | 'male';
}

const PCM_CACHE_LIMIT = 120;
const AUDIO_CACHE_LIMIT = 120;
const pcmCache = new Map<string, CachedPcmEntry>();
const audioCache = new Map<string, CachedAudioEntry>();

function buildCacheKey(params: {
  text: string;
  profile: GentleVoiceProfile;
  module: string;
}): string {
  const hash = crypto
    .createHash('sha1')
    .update(
      `${params.module}:${params.profile.resolvedGender}:${params.profile.ssmlLang}:${params.profile.neuralVoice}:${params.text}`,
    )
    .digest('hex');
  return hash;
}

function putLru<T>(map: Map<string, T>, key: string, val: T, limit: number): void {
  if (map.has(key)) map.delete(key);
  while (map.size >= limit) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
  map.set(key, val);
}

export function estimateSegmentTimings(
  segments: Array<{ id: string; text: string }> | undefined,
  totalBytes: number,
  mimeType: string,
): Array<{ segmentId: string; startSec: number; endSec: number; estimated: boolean }> | undefined {
  if (!Array.isArray(segments) || segments.length === 0) return undefined;
  const estDurationSec = mimeType.includes('wav')
    ? Math.max(0.4, Math.max(0, totalBytes - 44) / 48000)
    : Math.max(0.4, totalBytes / 6000); // ~48kbps MP3 = ~6KB/sec
  const weights = segments.map((s) => Math.max(2, String(s.text || '').trim().length));
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;
  return segments.map((seg, idx) => {
    const span = (weights[idx] / sum) * estDurationSec;
    const startSec = Number(cursor.toFixed(3));
    cursor += span;
    return {
      segmentId: String(seg.id || idx),
      startSec,
      endSec: Number(cursor.toFixed(3)),
      estimated: true,
    };
  });
}

// Warm the Bing session once in the background cleanly without blocking startup
void getBingSession(false).catch(() => {});

export async function streamGentleSpeechPcm(params: {
  text: string;
  lang?: string;
  locale?: string;
  voiceGender?: string;
  voiceName?: string;
  module?: string;
  emotion?: string;
  signal?: AbortSignal;
  onChunk: (base64Pcm24k: string) => void | Promise<void>;
}): Promise<{ chunksSent: number; model: string; voice: string; resolvedGender: 'female' | 'male' }> {
  const cleanText = sanitizeSpeechText(params.text, 600);
  if (!cleanText || params.signal?.aborted) {
    return { chunksSent: 0, model: 'none', voice: 'none', resolvedGender: 'female' };
  }

  const mod = String(params.module || 'library');
  const profile = resolveGentleVoiceProfile({
    text: cleanText,
    lang: params.lang,
    locale: params.locale,
    voiceGender: params.voiceGender,
    voiceName: params.voiceName,
    module: mod,
    emotion: params.emotion,
  });
  const cacheKey = buildCacheKey({ text: cleanText, profile, module: mod });

  const cached = pcmCache.get(cacheKey);
  if (cached && cached.chunks.length > 0) {
    pcmCache.delete(cacheKey);
    pcmCache.set(cacheKey, cached);
    for (const chunk of cached.chunks) {
      if (params.signal?.aborted) break;
      await params.onChunk(chunk);
    }
    return {
      chunksSent: cached.chunks.length,
      model: cached.model,
      voice: cached.voice,
      resolvedGender: cached.resolvedGender,
    };
  }

  const collected: string[] = [];
  const collectAndEmit = async (b64: string) => {
    collected.push(b64);
    await params.onChunk(b64);
  };

  // Tier 1: Gemini 3.8 Expressive TTS (when GEMINI_API_KEY is configured)
  const geminiRes = await streamGeminiTtsChunks({
    text: cleanText,
    profile,
    signal: params.signal,
    onChunk: collectAndEmit,
  });
  if (geminiRes.chunksSent > 0) {
    if (!params.signal?.aborted) {
      putLru(
        pcmCache,
        cacheKey,
        {
          chunks: collected,
          model: geminiRes.model,
          voice: profile.geminiVoice,
          resolvedGender: profile.resolvedGender,
        },
        PCM_CACHE_LIMIT,
      );
    }
    return {
      chunksSent: geminiRes.chunksSent,
      model: geminiRes.model,
      voice: profile.geminiVoice,
      resolvedGender: profile.resolvedGender,
    };
  }

  if (params.signal?.aborted) {
    return { chunksSent: 0, model: 'aborted', voice: profile.neuralVoice, resolvedGender: profile.resolvedGender };
  }

  // Tier 2: Human Neural Read-Aloud Synthesis (zero-key natural female/male voices)
  let activeVoice = profile.neuralVoice;
  let mp3 = await fetchBingNeuralMp3({
    text: cleanText,
    ssmlLang: profile.ssmlLang,
    ssmlGender: profile.ssmlGender,
    voiceName: activeVoice,
    prosodyRate: profile.prosodyRate,
    prosodyPitch: profile.prosodyPitch,
    signal: params.signal,
  });

  if (!mp3 && profile.neuralFallbackVoice !== activeVoice && !params.signal?.aborted) {
    activeVoice = profile.neuralFallbackVoice;
    mp3 = await fetchBingNeuralMp3({
      text: cleanText,
      ssmlLang: profile.ssmlLang,
      ssmlGender: profile.ssmlGender,
      voiceName: activeVoice,
      prosodyRate: profile.prosodyRate,
      prosodyPitch: profile.prosodyPitch,
      signal: params.signal,
    });
  }

  // Tier 3: HTTP Google speech fallback if neural endpoint is unavailable
  let modelName = 'neural-gentle-tts';
  if (!mp3 && !params.signal?.aborted) {
    mp3 = await fetchGoogleTranslateFallbackMp3(
      cleanText,
      normalizeSpeechLang(params.lang, cleanText),
      params.signal,
    );
    modelName = 'google-translate-tts-fallback';
  }

  if (!mp3 || params.signal?.aborted) {
    return { chunksSent: 0, model: 'unavailable', voice: activeVoice, resolvedGender: profile.resolvedGender };
  }

  const pcmChunks = await decodeMp3ToPcm24kChunks(mp3, params.signal, collectAndEmit);
  if (pcmChunks > 0 && !params.signal?.aborted) {
    putLru(
      pcmCache,
      cacheKey,
      {
        chunks: collected,
        model: modelName,
        voice: activeVoice,
        resolvedGender: profile.resolvedGender,
      },
      PCM_CACHE_LIMIT,
    );
  }
  return {
    chunksSent: pcmChunks,
    model: pcmChunks > 0 ? modelName : 'unavailable',
    voice: activeVoice,
    resolvedGender: profile.resolvedGender,
  };
}

export async function synthesizeGentleSpeechAudio(params: {
  text: string;
  lang?: string;
  locale?: string;
  voiceGender?: string;
  voiceName?: string;
  module?: string;
  emotion?: string;
  signal?: AbortSignal;
}): Promise<{
  audioBase64: string;
  mimeType: string;
  model: string;
  voiceName: string;
  resolvedGender: 'female' | 'male';
  cached: boolean;
} | null> {
  const cleanText = sanitizeSpeechText(params.text, 600);
  if (!cleanText || params.signal?.aborted) return null;

  const mod = String(params.module || 'general');
  const profile = resolveGentleVoiceProfile({
    text: cleanText,
    lang: params.lang,
    locale: params.locale,
    voiceGender: params.voiceGender,
    voiceName: params.voiceName,
    module: mod,
    emotion: params.emotion,
  });
  const cacheKey = buildCacheKey({ text: cleanText, profile, module: mod });

  const cached = audioCache.get(cacheKey);
  if (cached) {
    audioCache.delete(cacheKey);
    audioCache.set(cacheKey, cached);
    return {
      audioBase64: cached.audioBase64,
      mimeType: cached.mimeType,
      model: cached.model,
      voiceName: cached.voice,
      resolvedGender: cached.resolvedGender,
      cached: true,
    };
  }

  // Tier 1: Gemini 3.8 Expressive TTS
  const geminiRes = await synthesizeGeminiWav({
    text: cleanText,
    profile,
    signal: params.signal,
  });
  if (geminiRes) {
    const entry: CachedAudioEntry = {
      audioBase64: geminiRes.base64,
      mimeType: geminiRes.mimeType,
      model: geminiRes.model,
      voice: profile.geminiVoice,
      resolvedGender: profile.resolvedGender,
    };
    putLru(audioCache, cacheKey, entry, AUDIO_CACHE_LIMIT);
    return {
      audioBase64: entry.audioBase64,
      mimeType: entry.mimeType,
      model: entry.model,
      voiceName: entry.voice,
      resolvedGender: entry.resolvedGender,
      cached: false,
    };
  }

  // Tier 2: Neural Human Voices
  let activeVoice = profile.neuralVoice;
  let mp3 = await fetchBingNeuralMp3({
    text: cleanText,
    ssmlLang: profile.ssmlLang,
    ssmlGender: profile.ssmlGender,
    voiceName: activeVoice,
    prosodyRate: profile.prosodyRate,
    prosodyPitch: profile.prosodyPitch,
    signal: params.signal,
  });
  if (!mp3 && profile.neuralFallbackVoice !== activeVoice && !params.signal?.aborted) {
    activeVoice = profile.neuralFallbackVoice;
    mp3 = await fetchBingNeuralMp3({
      text: cleanText,
      ssmlLang: profile.ssmlLang,
      ssmlGender: profile.ssmlGender,
      voiceName: activeVoice,
      prosodyRate: profile.prosodyRate,
      prosodyPitch: profile.prosodyPitch,
      signal: params.signal,
    });
  }

  let model = 'neural-gentle-tts';
  if (!mp3 && !params.signal?.aborted) {
    mp3 = await fetchGoogleTranslateFallbackMp3(
      cleanText,
      normalizeSpeechLang(params.lang, cleanText),
      params.signal,
    );
    model = 'google-translate-tts-fallback';
  }
  if (!mp3) return null;

  const entry: CachedAudioEntry = {
    audioBase64: mp3.toString('base64'),
    mimeType: 'audio/mpeg',
    model,
    voice: activeVoice,
    resolvedGender: profile.resolvedGender,
  };
  putLru(audioCache, cacheKey, entry, AUDIO_CACHE_LIMIT);
  return {
    audioBase64: entry.audioBase64,
    mimeType: entry.mimeType,
    model: entry.model,
    voiceName: entry.voice,
    resolvedGender: entry.resolvedGender,
    cached: false,
  };
}
