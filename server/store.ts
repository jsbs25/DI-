import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { isCatalogJunkBook, normalizeBookTitleKey } from './library/formalBookFilter.ts';

/**
 * Simple in-process async mutex/queue used to serialize state-mutating
 * operations that include async gaps (e.g. crawling) so their read-modify-write
 * sequences cannot interleave with other writers.
 */
class WriteMutex {
  private queue: Promise<void> = Promise.resolve();

  async runExclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = async () => await fn();
    const resultPromise = this.queue.then(run, run);
    // Keep queue alive even if this task fails.
    this.queue = resultPromise.then(() => undefined, () => undefined);
    return resultPromise;
  }
}
import {
  User,
  Post,
  ChatMessage,
  Conversation,
  CreatorArticle,
  VideoItem,
  Community,
  GameRoom,
  Advertisement,
  GlobeCountryStat,
  GlobeUserNode,
  Book,
  BookAnnotation,
  BookReadingPosition,
  BookShelfItem,
  BookshelfStatus,
  CrawlerTask,
  CrawledPage,
  BrowserBookmark,
  VideoFavorite,
  SavedArticle,
  LinkedIdentity,
  FriendRequest,
  SecurityAuditEvent,
  AccessKeyDuration,
  AccessKeyRecord,
  KeyApplicationRecord,
  AccountStatus,
  Booklist,
  BooklistEntry
} from '../src/types/index.ts';
import { mergeLocator, sanitizeLocator } from './library/readingLocator.ts';
import {
  mergeBookReadingLocation,
  sanitizeBookReadingLocation,
  sanitizeBookReadingPosition,
  sanitizeQuoteContext,
} from './library/readerLocation.ts';

// Boss 登录标识（账号/邮箱）只从服务器数据文件或环境变量读取，见 bossIdentity.ts，绝不写进源码。
export const BOSS_PUBLIC_NUMBER = '00001';
// Boss 公开标识：Boss 账号不占会员编号，对外只显示 Boss。
export const BOSS_PUBLIC_LABEL = 'Boss';
// 固定账号：001/002 为特定定制账号，永久有效；解锁码与密码只从服务器环境变量读取，不写进代码。
export const FIXED_MEMBER_NUMBERS = ['00001', '00002'] as const;
export const PERMANENT_MEMBER_NUMBERS = new Set<string>(FIXED_MEMBER_NUMBERS);
export const PERMANENT_EXPIRES_AT = '9999-12-31T00:00:00.000Z';

export function isPermanentMemberNumber(memberNumber?: string | null): boolean {
  return PERMANENT_MEMBER_NUMBERS.has(String(memberNumber || '').trim());
}

export function isPermanentUserRecord(user: any): boolean {
  if (!user) return false;
  return isPermanentMemberNumber(user.memberNumber || user.earthId);
}

// 夫妻固定账号（00001 成成 / 00002 晓晓）隐私定版：对其他所有会员完全不可见，
// 网站任何列表/搜索/目录都不得出现。例外：本人、对方（夫妻互见）、Boss 后台管理。
export function isFixedCoupleUserRecord(user: any): boolean {
  if (!user) return false;
  if (isBossUser(user)) return false;
  return isPermanentMemberNumber(user.memberNumber || user.earthId);
}

export function fixedCouplePartnerNumber(memberNumber?: string | null): string | null {
  const n = String(memberNumber || '').trim();
  if (n === '00001') return '00002';
  if (n === '00002') return '00001';
  return null;
}

export function isPermanentKeyRecord(key: any): boolean {
  if (!key) return false;
  return isPermanentMemberNumber(key.boundMemberNumber) || isPermanentMemberNumber(key.fixedMemberNumber);
}

const DEFAULT_FIXED1_WELCOME = [
  '欢迎回家 · 00001 ❤ 00002',
  '不管世界多大，这里永远是只属于我们俩的星海庭院',
  '花园里一切温柔如初，只等你回家',
  '一生一世，携手同行',
];

const DEFAULT_FIXED2_WELCOME = [
  '一生一世，只爱你一个',
  '往后余生，都是你',
  '你是我所有温柔的来源',
  '1314521，一生一世我爱你',
];

function splitEnvPhrases(raw?: string): string[] {
  return String(raw || '').split('|').map(x => x.trim()).filter(Boolean).slice(0, 12);
}

function fixedAccountEnv() {
  return {
    code1: String(process.env.EARTH_ONE_FIXED1_CODE || '').trim(),
    code2: String(process.env.EARTH_ONE_FIXED2_CODE || '').trim(),
    password: String(process.env.EARTH_ONE_FIXED_PASSWORD || '').trim(),
    welcome1: splitEnvPhrases(process.env.EARTH_ONE_FIXED1_WELCOME),
    welcome2: splitEnvPhrases(process.env.EARTH_ONE_FIXED2_WELCOME),
  };
}
export const BOSS_USER_ID = 'user_boss_00001';

export function formatMemberNumber(seq: number): string {
  const safe = Math.max(1, Math.floor(seq));
  return String(safe).padStart(5, '0');
}

function scrubBossSecret(raw: string | undefined | null, fallback = ''): string {
  return scrubBossSecretText(raw, fallback);
}

export const ACCESS_KEY_DURATIONS: Record<AccessKeyDuration, { days: number; label: string; labelEn: string }> = {
  '1m': { days: 30, label: '1 个月', labelEn: '1 Month' },
  '2m': { days: 60, label: '2 个月', labelEn: '2 Months' },
  '3m': { days: 90, label: '3 个月', labelEn: '3 Months' },
  '6m': { days: 180, label: '6 个月', labelEn: '6 Months' },
  '1y': { days: 365, label: '1 年', labelEn: '1 Year' },
};

const ACCESS_KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function isBossIdentifier(raw: string | undefined | null): boolean {
  return isBossIdentifierValue(raw);
}

export function isBossUser(user: User | undefined | null): boolean {
  if (!user) return false;
  if (user.isBoss === true || user.role === 'boss') return true;
  if (user.id === BOSS_USER_ID) return true;
  const legacyId = legacyBossUserId();
  if (legacyId && user.id === legacyId) return true;
  const email = String(user.email || '').trim().toLowerCase();
  const be = bossEmail();
  const ba = bossAccountId();
  if (be && email === be) return true;
  if (ba && email === `${ba}qq.com`) return true;
  if (ba && String(user.username || '').trim().toLowerCase() === ba) return true;
  return false;
}

function normalizeKeyCode(raw: string): string {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function fnv1aHex(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

function generateSecureAccessCode(): string {
  const bytes = crypto.randomBytes(16);
  const chars: string[] = [];
  for (let i = 0; i < 16; i++) {
    chars.push(ACCESS_KEY_ALPHABET[bytes[i] % ACCESS_KEY_ALPHABET.length]);
  }
  return `ONE-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}-${chars.slice(12, 16).join('')}`;
}
import { resolveCoordinates } from '../src/utils/geoData.ts';
import { normalizePrivacySettings, DEFAULT_PRIVACY_SETTINGS, canViewProfileByPolicy, canSearchByField } from './privacyPolicy.ts';
import { SEED_BOOKS, SEED_CRAWLER_TASKS, SEED_CRAWLED_PAGES } from './seedKnowledge.ts';
import { crawlWebsite } from './webFetcher.ts';
import {
  bossAccountId,
  bossEmail,
  legacyBossUserId,
  setBossIdentity,
  isBossIdentifierValue,
  scrubBossSecretText,
  maskBossIdentifier,
} from './bossIdentity.ts';

const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
const DATA_FILE = path.resolve(process.env.EARTH_ONE_DATA_FILE || path.join(path.dirname(DATA_DIR), 'server_data.json'));
// Full-text book content is stored here (one JSON file per book) instead of
// bloating server_data.json with every chapter's body. This keeps the main
// store small and makes the atomic whole-file rewrite cheap.
const BOOKS_DIR = path.resolve(process.env.EARTH_ONE_BOOKS_DIR || path.join(DATA_DIR, 'books'));
const AVATARS_DIR = path.resolve(process.env.EARTH_ONE_AVATARS_DIR || path.join(DATA_DIR, 'uploads', 'avatars'));

export interface AuthAccount {
  userId: string;
  email: string;
  passwordHash: string;
  salt: string;
  token?: string;
}

// Initial seed countries
export const SEED_COUNTRIES: GlobeCountryStat[] = [
  { code: 'CN', name: 'China', nativeName: '中国', lat: 35.8617, lng: 104.1954, userCount: 3840, onlineCount: 620, postsCount: 12400 },
  { code: 'US', name: 'United States', nativeName: 'United States', lat: 37.0902, lng: -95.7129, userCount: 3120, onlineCount: 540, postsCount: 10890 },
  { code: 'JO', name: 'Jordan', nativeName: 'الأردن', lat: 30.5852, lng: 36.2384, userCount: 940, onlineCount: 180, postsCount: 3200 },
  { code: 'SA', name: 'Saudi Arabia', nativeName: 'المملكة العربية السعودية', lat: 23.8859, lng: 45.0792, userCount: 1450, onlineCount: 290, postsCount: 4720 },
  { code: 'FR', name: 'France', nativeName: 'France', lat: 46.2276, lng: 2.2137, userCount: 1820, onlineCount: 310, postsCount: 6100 },
  { code: 'ES', name: 'Spain', nativeName: 'España', lat: 40.4637, lng: -3.7492, userCount: 1540, onlineCount: 260, postsCount: 4950 },
  { code: 'RU', name: 'Russia', nativeName: 'Россия', lat: 61.5240, lng: 105.3188, userCount: 2100, onlineCount: 380, postsCount: 7420 },
  { code: 'JP', name: 'Japan', nativeName: '日本', lat: 36.2048, lng: 138.2529, userCount: 2400, onlineCount: 420, postsCount: 8900 },
  { code: 'BR', name: 'Brazil', nativeName: 'Brasil', lat: -14.2350, lng: -51.9253, userCount: 1780, onlineCount: 330, postsCount: 5600 },
  { code: 'EG', name: 'Egypt', nativeName: 'مصر', lat: 26.8206, lng: 30.8025, userCount: 1120, onlineCount: 210, postsCount: 3890 },
  { code: 'GB', name: 'United Kingdom', nativeName: 'United Kingdom', lat: 55.3781, lng: -3.4360, userCount: 1980, onlineCount: 360, postsCount: 6840 },
  { code: 'DE', name: 'Germany', nativeName: 'Deutschland', lat: 51.1657, lng: 10.4515, userCount: 1890, onlineCount: 340, postsCount: 6410 }
];

// Initial seed users representing diverse cultures across continents
export const SEED_USERS: User[] = [
  {
    id: 'user_cn_1',
    username: 'li_wei',
    displayName: 'Li Wei (李伟)',
    avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
    banner: 'https://images.unsplash.com/photo-1508804185872-d7badad00f7d?w=800&auto=format&fit=crop&q=80',
    bio: 'Architect in Beijing. Exploring high-tech timber structures and classical Eastern spatial philosophy.',
    location: { countryCode: 'CN', countryName: 'China', cityName: 'Beijing', lat: 39.9042, lng: 116.4074, isPublic: true },
    interests: ['Architecture', 'Tea Culture', 'AI & Design', 'Chess'],
    followersCount: 1420,
    followingCount: 310,
    tipsReceived: 450,
    isOnline: true,
    verified: true,
    joinedAt: '2026-01-15'
  },
  {
    id: 'user_us_1',
    username: 'sarah_sky',
    displayName: 'Sarah Jenkins',
    avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150&auto=format&fit=crop&q=80',
    banner: 'https://images.unsplash.com/photo-1501785888041-af3ef285b470?w=800&auto=format&fit=crop&q=80',
    bio: 'Astrophysics PhD researcher at Berkeley. Star gazer, digital nomad, and amateur cellist.',
    location: { countryCode: 'US', countryName: 'United States', cityName: 'San Francisco', lat: 37.7749, lng: -122.4194, isPublic: true },
    interests: ['Astronomy', 'Space Tech', 'Music', 'Deep Learning'],
    followersCount: 2310,
    followingCount: 420,
    tipsReceived: 880,
    isOnline: true,
    verified: true,
    joinedAt: '2026-02-01'
  },
  {
    id: 'user_jo_1',
    username: 'tariq_amman',
    displayName: 'Tariq Al-Hashemi (طارق)',
    avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
    banner: 'https://images.unsplash.com/photo-1579606032834-de00b1a0e10b?w=800&auto=format&fit=crop&q=80',
    bio: 'Heritage storyteller and photographer in Amman. Connecting ancient Petra & modern Levant innovation.',
    location: { countryCode: 'JO', countryName: 'Jordan', cityName: 'Amman', lat: 31.9454, lng: 35.9284, isPublic: true },
    interests: ['Levantine History', 'Photography', 'Arabic Calligraphy', 'Poetry'],
    followersCount: 1890,
    followingCount: 280,
    tipsReceived: 620,
    isOnline: true,
    verified: true,
    joinedAt: '2026-01-20'
  },
  {
    id: 'user_sa_1',
    username: 'noura_riyadh',
    displayName: 'Noura Al-Saud (نورة)',
    avatar: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&auto=format&fit=crop&q=80',
    banner: 'https://images.unsplash.com/photo-1586724237569-f3d0c1dee8c6?w=800&auto=format&fit=crop&q=80',
    bio: 'Clean tech entrepreneur in Riyadh. Working on solar-desalination and green desert agriculture.',
    location: { countryCode: 'SA', countryName: 'Saudi Arabia', cityName: 'Riyadh', lat: 24.7136, lng: 46.6753, isPublic: true },
    interests: ['Renewable Energy', 'Future Cities', 'Equestrian', 'AI Hub'],
    followersCount: 3140,
    followingCount: 560,
    tipsReceived: 1200,
    isOnline: true,
    verified: true,
    joinedAt: '2026-02-10'
  },
  {
    id: 'user_fr_1',
    username: 'julien_paris',
    displayName: 'Julien Moreau',
    avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80',
    banner: 'https://images.unsplash.com/photo-1502602898657-3e91760cbb34?w=800&auto=format&fit=crop&q=80',
    bio: 'Philosopher and literary essayist in Paris. Writing about human consciousness in the era of artificial general intelligence.',
    location: { countryCode: 'FR', countryName: 'France', cityName: 'Paris', lat: 48.8566, lng: 2.3522, isPublic: true },
    interests: ['Philosophy', 'Literature', 'Cinema', 'Gomoku'],
    followersCount: 2050,
    followingCount: 390,
    tipsReceived: 740,
    isOnline: false,
    verified: true,
    joinedAt: '2026-01-28'
  },
  {
    id: 'user_es_1',
    username: 'elena_bcn',
    displayName: 'Elena Gómez',
    avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=150&auto=format&fit=crop&q=80',
    banner: 'https://images.unsplash.com/photo-1511527661048-7fe73d85e9a4?w=800&auto=format&fit=crop&q=80',
    bio: 'Visual artist and generative sculptor in Barcelona. Blending Mediterranean light with computational shaders.',
    location: { countryCode: 'ES', countryName: 'Spain', cityName: 'Barcelona', lat: 41.3879, lng: 2.1699, isPublic: true },
    interests: ['Digital Art', 'Three.js', 'Flamenco', 'Culinary'],
    followersCount: 1670,
    followingCount: 340,
    tipsReceived: 590,
    isOnline: true,
    verified: true,
    joinedAt: '2026-02-18'
  },
  {
    id: 'user_ru_1',
    username: 'dmitry_spb',
    displayName: 'Dmitry Volkov (Дмитрий)',
    avatar: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=150&auto=format&fit=crop&q=80',
    banner: 'https://images.unsplash.com/photo-1513622470522-26c3c8a854bc?w=800&auto=format&fit=crop&q=80',
    bio: 'Mathematician and Grandmaster chess coach in Saint Petersburg. Believer in algorithmic clarity and human warmth.',
    location: { countryCode: 'RU', countryName: 'Russia', cityName: 'Saint Petersburg', lat: 59.9343, lng: 30.3351, isPublic: true },
    interests: ['Chess', 'Number Theory', 'Classical Music', 'Winter Sports'],
    followersCount: 2890,
    followingCount: 210,
    tipsReceived: 980,
    isOnline: true,
    verified: true,
    joinedAt: '2026-01-10'
  }
];

// Initial seed posts
export const SEED_POSTS: Post[] = [
  {
    id: 'post_1',
    userId: 'user_cn_1',
    author: {
      id: 'user_cn_1',
      displayName: 'Li Wei (李伟)',
      username: 'li_wei',
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
      countryCode: 'CN',
      countryName: 'China',
      cityName: 'Beijing',
      verified: true
    },
    content: 'Sunset over the Western Hills of Beijing. Watching how traditional dougong wooden brackets inspire our new bio-climatic canopy. Architecture is frozen music across centuries. ⛩️🌅',
    mediaUrl: 'https://images.unsplash.com/photo-1508804185872-d7badad00f7d?w=1200&auto=format&fit=crop&q=80',
    mediaType: 'image',
    countryCode: 'CN',
    countryName: 'China',
    cityName: 'Beijing',
    category: 'culture',
    likesCount: 142,
    commentsCount: 24,
    sharesCount: 18,
    liked: false,
    saved: false,
    createdAt: '2026-11-03T08:15:00Z',
    comments: [
      {
        id: 'c_1',
        postId: 'post_1',
        userId: 'user_fr_1',
        author: {
          id: 'user_fr_1',
          displayName: 'Julien Moreau',
          username: 'julien_paris',
          avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80',
          countryCode: 'FR'
        },
        content: 'Magnificent symmetry! In French classical architecture, we pursue ratio; here you balance harmony between heaven and earth.',
        createdAt: '2026-11-03T08:32:00Z',
        likesCount: 15,
        liked: false
      }
    ]
  },
  {
    id: 'post_2',
    userId: 'user_jo_1',
    author: {
      id: 'user_jo_1',
      displayName: 'Tariq Al-Hashemi (طارق)',
      username: 'tariq_amman',
      avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
      countryCode: 'JO',
      countryName: 'Jordan',
      cityName: 'Amman',
      verified: true
    },
    content: 'صباح الخير من عمان! (Good morning from Amman!) Morning coffee flavored with cardamom overlooking the Roman Theatre. A greeting of peace to every soul on Earth One today. ☕✨',
    mediaUrl: 'https://images.unsplash.com/photo-1579606032834-de00b1a0e10b?w=1200&auto=format&fit=crop&q=80',
    mediaType: 'image',
    countryCode: 'JO',
    countryName: 'Jordan',
    cityName: 'Amman',
    category: 'life',
    likesCount: 289,
    commentsCount: 39,
    sharesCount: 31,
    liked: true,
    saved: true,
    createdAt: '2026-11-03T07:45:00Z',
    comments: [
      {
        id: 'c_2',
        postId: 'post_2',
        userId: 'user_us_1',
        author: {
          id: 'user_us_1',
          displayName: 'Sarah Jenkins',
          username: 'sarah_sky',
          avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150&auto=format&fit=crop&q=80',
          countryCode: 'US'
        },
        content: 'Warmest greetings from California, Tariq! That golden sandstone glowing in the morning light is breathtaking.',
        createdAt: '2026-11-03T08:00:00Z',
        likesCount: 22,
        liked: false
      }
    ]
  },
  {
    id: 'post_3',
    userId: 'user_sa_1',
    author: {
      id: 'user_sa_1',
      displayName: 'Noura Al-Saud (نورة)',
      username: 'noura_riyadh',
      avatar: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&auto=format&fit=crop&q=80',
      countryCode: 'SA',
      countryName: 'Saudi Arabia',
      cityName: 'Riyadh',
      verified: true
    },
    content: 'Testing our new agrivoltaic farm near Riyadh. Shading date palms with bifacial photovoltaic panels reduces evaporative water loss by 40% while generating clean megawatt-hours. One earth, one future! ☀️🌿',
    mediaUrl: 'https://images.unsplash.com/photo-1509391365360-2e959784a276?w=1200&auto=format&fit=crop&q=80',
    mediaType: 'image',
    countryCode: 'SA',
    countryName: 'Saudi Arabia',
    cityName: 'Riyadh',
    category: 'tech',
    likesCount: 412,
    commentsCount: 52,
    sharesCount: 65,
    liked: false,
    saved: false,
    createdAt: '2026-11-03T06:30:00Z',
    comments: []
  },
  {
    id: 'post_4',
    userId: 'user_ru_1',
    author: {
      id: 'user_ru_1',
      displayName: 'Dmitry Volkov (Дмитрий)',
      username: 'dmitry_spb',
      avatar: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=150&auto=format&fit=crop&q=80',
      countryCode: 'RU',
      countryName: 'Russia',
      cityName: 'Saint Petersburg',
      verified: true
    },
    content: 'First snowfall over the Fontanka canal in Saint Petersburg. Setting up the chess board with a hot samovar. Who wants an international match on Earth One Game Center today? ♟️❄️',
    mediaUrl: 'https://images.unsplash.com/photo-1513622470522-26c3c8a854bc?w=1200&auto=format&fit=crop&q=80',
    mediaType: 'image',
    countryCode: 'RU',
    countryName: 'Russia',
    cityName: 'Saint Petersburg',
    category: 'life',
    likesCount: 198,
    commentsCount: 34,
    sharesCount: 14,
    liked: false,
    saved: false,
    createdAt: '2026-11-03T05:10:00Z',
    comments: []
  }
];

export const SEED_ARTICLES: CreatorArticle[] = [
  {
    id: 'art_1',
    authorId: 'user_fr_1',
    author: {
      displayName: 'Julien Moreau',
      username: 'julien_paris',
      avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80',
      countryCode: 'FR'
    },
    title: 'The Digital Agora: Reclaiming Human Connection Across Continents',
    summary: 'Why spatial awareness and cultural translation are replacing the algorithmic echo chambers of the first internet era.',
    content: `When we look at the night sky or view our blue planet from orbit, no political borders are visible. The lights of cities shine as interconnected constellations of human warmth, work, and wonder.

The first era of social media flattened human geography into 2D algorithmic engagement traps. In contrast, Earth One reconstructs the digital space around authentic planetary presence: you can feel the physical distance, celebrate cultural specificity, and instantly dissolve language barriers through artificial intelligence.

When an architect in Beijing speaks with a researcher in California and an entrepreneur in Riyadh, true mutual civilizational enrichment occurs. Let us cultivate this shared planet together.`,
    coverUrl: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=1000&auto=format&fit=crop&q=80',
    category: 'Philosophy & Society',
    readTime: '6 min read',
    clapsCount: 428,
    clapped: false,
    tipsTotal: 240,
    createdAt: '2026-11-01T14:00:00Z'
  },
  {
    id: 'art_2',
    authorId: 'user_cn_1',
    author: {
      displayName: 'Li Wei (李伟)',
      username: 'li_wei',
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
      countryCode: 'CN'
    },
    title: 'Modern Timber & Biophilic Architecture for 21st-Century Megacities',
    summary: 'A deep dive into cross-laminated timber, passive airflow, and centuries of Chinese mortise-and-tenon craftsmanship.',
    content: `For thousands of years, ancient master carpenters built pagodas that survived 8.0-magnitude earthquakes without a single metal nail. The secret lies in flexible mortise and tenon joints that dissipate seismic kinetic energy.

Today, combining this ancestral heritage with satellite parametric modeling and engineered timber allows us to build carbon-negative skyscrapers. By returning to biological materials, our cities transform from concrete canyons into breathing vertical forests.`,
    coverUrl: 'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=1000&auto=format&fit=crop&q=80',
    category: 'Architecture & Nature',
    readTime: '8 min read',
    clapsCount: 312,
    clapped: true,
    tipsTotal: 180,
    createdAt: '2026-10-28T10:30:00Z'
  }
];

export const SEED_VIDEOS: VideoItem[] = [
  {
    id: 'vid_1',
    creatorId: 'user_jo_1',
    creator: {
      displayName: 'Tariq Al-Hashemi',
      username: 'tariq_amman',
      avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
      countryCode: 'JO'
    },
    title: 'Wadi Rum at Twilight: The Martian Wonder of Jordan',
    description: 'Cinematic journey through the towering sandstone monoliths and Bedouin night fires under millions of stars.',
    videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1547234935-80c7145ec969?w=800&auto=format&fit=crop&q=80',
    duration: '03:45',
    viewsCount: 14200,
    likesCount: 1850,
    liked: false,
    category: 'Travel & Nature',
    countryName: 'Jordan',
    createdAt: '2026-10-30T16:00:00Z'
  },
  {
    id: 'vid_2',
    creatorId: 'user_es_1',
    creator: {
      displayName: 'Elena Gómez',
      username: 'elena_bcn',
      avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=150&auto=format&fit=crop&q=80',
      countryCode: 'ES'
    },
    title: 'Sculpting Light: Interactive Three.js Geometries in Barcelona',
    description: 'Behind the scenes at my studio exhibition exploring generative mathematics and glass reflection.',
    videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1518770660439-4636190af475?w=800&auto=format&fit=crop&q=80',
    duration: '04:12',
    viewsCount: 9800,
    likesCount: 1120,
    liked: true,
    category: 'Creative Arts',
    countryName: 'Spain',
    createdAt: '2026-11-02T12:00:00Z'
  }
];

export const SEED_COMMUNITIES: Community[] = [
  {
    id: 'comm_1',
    name: 'Global Polyglots & Language Exchange',
    slug: 'language-exchange',
    description: 'Learn Chinese, English, Arabic, Spanish, French, and Russian with native speakers powered by AI translation.',
    category: 'Education & Linguistics',
    membersCount: 4280,
    icon: '🗣️',
    banner: 'https://images.unsplash.com/photo-1456513080510-7bf3a84b82f8?w=800&auto=format&fit=crop&q=80',
    isJoined: true,
    leaderName: 'Li Wei & Julien'
  },
  {
    id: 'comm_2',
    name: 'Earth Architecture & Regenerative Cities',
    slug: 'earth-architecture',
    description: 'Architects, engineers, and urbanists collaborating on climate-positive structures and bio-materials.',
    category: 'Architecture & Design',
    membersCount: 3120,
    icon: '🏛️',
    banner: 'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?w=800&auto=format&fit=crop&q=80',
    isJoined: false,
    leaderName: 'Li Wei'
  },
  {
    id: 'comm_3',
    name: 'Cosmology, Space & Astrophysics',
    slug: 'astrophysics-space',
    description: 'Discussing planetary science, space telescopes, quantum gravity, and stellar nucleosynthesis.',
    category: 'Science & Cosmos',
    membersCount: 5690,
    icon: '🌌',
    banner: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=800&auto=format&fit=crop&q=80',
    isJoined: true,
    leaderName: 'Sarah Jenkins'
  },
  {
    id: 'comm_4',
    name: 'World Intellectual Games (Chess & Gomoku)',
    slug: 'intellectual-games',
    description: 'Daily tactics, classical masters analysis, international friendly tournaments, and strategy guides.',
    category: 'Games & Strategy',
    membersCount: 2940,
    icon: '♟️',
    banner: 'https://images.unsplash.com/photo-1529699211952-734e80c4d42b?w=800&auto=format&fit=crop&q=80',
    isJoined: false,
    leaderName: 'Dmitry Volkov'
  }
];

export const SEED_ADS: Advertisement[] = [
  {
    id: 'ad_1',
    brand: 'Orbital Horizon Space Exploration',
    tagline: 'See Earth from 400km above. The Overview Effect changes everything.',
    description: 'Next-generation orbital scientific missions open for global research collaboration and civilian observers.',
    ctaText: 'Explore Mission',
    ctaUrl: '#',
    imageUrl: 'https://images.unsplash.com/photo-1446776811953-b23d57bd21aa?w=600&auto=format&fit=crop&q=80',
    category: 'global',
    impressions: 12400,
    clicks: 890
  },
  {
    id: 'ad_2',
    brand: 'Silk & Desert Cultural Fellowship',
    tagline: 'Bridging heritage craftsmanship with artificial intelligence.',
    description: 'A global endowment supporting traditional artisans, calligraphers, and digital sculptors worldwide.',
    ctaText: 'Apply for Grant',
    ctaUrl: '#',
    imageUrl: 'https://images.unsplash.com/photo-1586724237569-f3d0c1dee8c6?w=600&auto=format&fit=crop&q=80',
    category: 'culture',
    impressions: 9800,
    clicks: 720
  }
];

// Persistent state holder
/**
 * Return a copy of a book with chapter bodies removed. Used by list/shelf
 * endpoints so they never ship megabytes of full text when only metadata is
 * needed. The reader fetches a single book by id to get full content.
 */
export function stripBookContent(book: Book): Book {
  const chapters = book.chapters || [];
  const computedChars = chapters.reduce((sum, c) => sum + (c.content?.length || 0), 0);
  const totalChars = computedChars > 0 ? computedChars : (book.totalChars || 0);
  const isCjk = /zh|ja|ko/i.test(book.language || '') || /[\u4e00-\u9fff]/.test(book.title || '');
  const charsPerMin = isCjk ? 380 : 1050;
  const estimatedMinutes =
    totalChars > 0
      ? Math.max(3, Math.round(totalChars / charsPerMin))
      : book.estimatedMinutes || (chapters.length > 0 ? Math.max(5, chapters.length * 6) : undefined);

  return {
    ...book,
    totalChars: totalChars > 0 ? totalChars : undefined,
    estimatedMinutes,
    chapters: chapters.map(c => ({ id: c.id, title: c.title, content: '' }))
  };
}


function createSeedBooklists(): Booklist[] {
  const now = new Date().toISOString();
  return [
    {
      id: "bl_arabic_canon",
      ownerId: "system",
      ownerName: "ONE 图书馆策展室",
      title: "阿拉伯古典与现代思想精粹 · Arabic Heritage & Thought",
      description: "涵盖古典历史哲学原典与现代文学代表作，支持站内逐章阅读与阿语词法 / Tashkeel 研读。",
      languageScope: "ar",
      isCurated: true,
      items: [
        { id: "ble_ar_1", title: "مقدمة ابن خلدون", author: "ابن خلدون", language: "ar", year: "1377", source: "turath", formatHint: "全本精读", note: "历史社会学奠基作，探讨文明兴衰与社会凝聚力。" },
        { id: "ble_ar_2", title: "حي بن يقظان", author: "ابن طفيل", language: "ar", year: "1160", source: "hindawi", formatHint: "EPUB / 全本", note: "阿拉伯哲学寓言杰作，对近代启蒙思想影响深远。" },
        { id: "ble_ar_3", title: "كليلة ودمنة", author: "عبد الله بن المقفع", language: "ar", year: "0750", source: "hindawi", formatHint: "校注读本", note: "古典阿拉伯散文典范，融汇政治寓言与修辞美学。" }
      ],
      createdAt: now,
      updatedAt: now
    },
    {
      id: "bl_chinese_classics",
      ownerId: "system",
      ownerName: "ONE 图书馆策展室",
      title: "先秦至明清典籍与善本珍藏 · Chinese Classics & Rare Editions",
      description: "精选中华传世经典文本与高清影印善本，涵盖经史子集核心原典。",
      languageScope: "zh",
      isCurated: true,
      items: [
        { id: "ble_zh_1", title: "道德經", author: "老子", language: "zh", source: "ctext", externalId: "ctp:dao-de-jing", formatHint: "结构化古籍", note: "先秦道家核心经典，支持逐章阅读与语义解读。" },
        { id: "ble_zh_2", title: "論語", author: "孔子及弟子", language: "zh", source: "ctext", externalId: "ctp:analects", formatHint: "结构化古籍", note: "儒家哲学与伦理实践的源头文本。" },
        { id: "ble_zh_3", title: "天工開物", author: "宋應星", language: "zh", year: "1637", source: "shuge", formatHint: "高清善本 PDF", note: "中国古代农业与手工业百科全书珍本。" }
      ],
      createdAt: now,
      updatedAt: now
    },
    {
      id: "bl_world_public_domain",
      ownerId: "system",
      ownerName: "ONE 图书馆策展室",
      title: "世界文学精校版书单 · World Literary Masterworks",
      description: "公版传世名著精校排版版本，原生适配 EPUB 3 阅读器与离线书架。",
      languageScope: "en",
      isCurated: true,
      items: [
        { id: "ble_en_1", title: "Meditations", author: "Marcus Aurelius", language: "en", year: "0180", source: "standardebooks", formatHint: "精校 EPUB", note: "斯多葛哲学个人沉思录，极佳的排版可读性。" },
        { id: "ble_en_2", title: "Frankenstein", author: "Mary Shelley", language: "en", year: "1818", source: "standardebooks", formatHint: "精校 EPUB", note: "现代科幻文学开山之作，探讨科学与伦理边界。" },
        { id: "ble_en_3", title: "The Odyssey", author: "Homer", language: "en", source: "gutendex", formatHint: "EPUB + 全文", note: "古希腊史诗代表作。" }
      ],
      createdAt: now,
      updatedAt: now
    },
    {
      id: "bl_open_academic_doab",
      ownerId: "system",
      ownerName: "ONE 图书馆策展室",
      title: "开放学术专著与计算机经典 · Open Academic & AI Textbooks",
      description: "精选同行评审开放获取学术专著与前沿论文，支持 PDF 在线研读与笔记导出。",
      languageScope: "en",
      isCurated: true,
      items: [
        { id: "ble_acad_1", title: "Artificial Intelligence and Society", author: "Open Access Scholars", language: "en", source: "doab", formatHint: "Open PDF / EPUB", note: "同行评审人工智能与社会影响学术专著。" },
        { id: "ble_acad_2", title: "Attention Is All You Need", author: "Ashish Vaswani et al.", language: "en", year: "2017", source: "arxiv", formatHint: "Open PDF", note: "现代大语言模型 Transformer 架构原论文。" }
      ],
      createdAt: now,
      updatedAt: now
    }
  ];
}

class DataStore {
  private readonly writeMutex = new WriteMutex();

  /** Serialize an async state mutation (read-modify-write with awaits). */
  async mutate<T>(fn: () => Promise<T> | T): Promise<T> {
    return this.writeMutex.runExclusive(fn);
  }

  users: User[] = [];
  posts: Post[] = [];
  articles: CreatorArticle[] = [];
  videos: VideoItem[] = [];
  communities: Community[] = [];
  conversations: Conversation[] = [];
  messages: ChatMessage[] = [];
  gameRooms: GameRoom[] = [];
  ads: Advertisement[] = [];
  countries: GlobeCountryStat[] = [];
  currentUser: User | undefined = undefined;
  accounts: Map<string, AuthAccount> = new Map(); // keyed by email, username, and userId
  sessions: Map<string, string> = new Map(); // token -> userId
  accessKeys: AccessKeyRecord[] = [];
  // 解锁页钥匙码申请（访客提交，Boss 确认后生成钥匙码）
  keyApplications: KeyApplicationRecord[] = [];
  // 钥匙码申请设置：6 个月价格（Boss 后台填写，存服务器数据文件；留空 = 待定，不可选）
  keyApplicationSettings: { price6m: string } = { price6m: '¥120' };
  // 钥匙码申请收款码（Boss 后台上传微信/支付宝二维码图，存服务器数据文件，不进代码仓库）
  paymentQrSettings: { wechat: string; alipay: string } = { wechat: '', alipay: '' };
  // 自动到账回调验签密钥（易支付/V免签兼容；Boss 后台填写，存服务器数据文件；未填时回调接口不生效）
  payNotifySettings: { key: string } = { key: '' };
  // Boss 微信联系方式（加好友二维码图 + 微信号，Boss 后台填写，存服务器数据文件；申请页展示，线下付款发码）
  wechatContactSettings: { qr: string; wechatId: string } = { qr: '', wechatId: 'YsuF0202' };

  // Digital Library & Ingestion collections
  books: Book[] = [];
  libraryClearVersion: string = '';
  libraryClearBackup: string = '';
  libraryClearCount: number = 0;
  bookAnnotations: BookAnnotation[] = [];
  bookShelf: BookShelfItem[] = [];
  booklists: Booklist[] = [];
  crawlerTasks: CrawlerTask[] = [];
  crawledPages: CrawledPage[] = [];
  browserBookmarks: BrowserBookmark[] = [];
  videoFavorites: VideoFavorite[] = [];
  savedArticles: SavedArticle[] = [];

  // Social / messenger
  friendRequests: FriendRequest[] = [];
  blockedBy: Record<string, string[]> = {}; // userId -> blocked userIds
  securityAudit: SecurityAuditEvent[] = [];
  loginFailures: Record<string, { count: number; lockedUntil?: number; lastAt: number }> = {};
  bossRecovery: { hash: string; salt: string; hint: string; updatedAt: string } | null = null;
  bossPasswordRevision: string = '';
  // Boss 登录标识（Boss 后台表单填写，存服务器数据文件；表单优先，表单为空时用环境变量
  // EARTH_ONE_BOSS_ACCOUNT_ID / EARTH_ONE_BOSS_EMAIL；标识绝不进代码仓库）
  bossLoginSettings: { accountId: string; email: string } = { accountId: '', email: '' };
  bossIdentitySource: string = 'none';
  // 固定账号 001/002 配置（Boss 后台填写，存服务器数据文件；环境变量优先）
  fixedAccountSettings: { code1: string; code2: string; password: string; welcome1: string; welcome2: string } = {
    code1: '', code2: '', password: '', welcome1: '', welcome2: '',
  };
  // Fish Audio 克隆声音配置（Boss 后台填写，存服务器数据文件；环境变量优先）
  fishVoiceSettings: { apiKey: string; voiceId: string } = { apiKey: '', voiceId: '' };
  // OpenRouter 免费模型配置（Boss 后台填写，存服务器数据文件；环境变量优先）
  openrouterSettings: { apiKey: string; enabled: boolean } = { apiKey: '', enabled: true };
  // Google 登录/绑定配置（Boss 后台填写，存服务器数据文件；环境变量优先；密钥绝不进代码仓库）
  googleOAuthSettings: { clientId: string; clientSecret: string } = { clientId: '', clientSecret: '' };
  // 邮件验证码发送配置（Boss 后台填写 QQ邮箱/Gmail 授权码，存服务器数据文件；环境变量优先；授权码绝不进代码仓库）
  mailSettings: { smtpUser: string; smtpPass: string } = { smtpUser: '', smtpPass: '' };
  // 通话服务 LiveKit 配置（Boss 后台填写 URL/API Key/API Secret，存服务器数据文件；后台表单优先，表单为空时用环境变量；密钥绝不进代码仓库）
  livekitSettings: { url: string; apiKey: string; apiSecret: string } = { url: '', apiKey: '', apiSecret: '' };
  // VPS 容器服务配置（Boss 后台填写 VPS Agent 地址/密钥，存服务器数据文件；后台表单优先，表单为空时用环境变量 ONE_AGENT_VPS_AGENT_URL / ONE_AGENT_VPS_AGENT_SECRET；密钥绝不进代码仓库）
  vpsAgentSettings: { url: string; secret: string } = { url: '', secret: '' };
  // 搜剧目录 TMDB 配置（Boss 后台填写 API 密钥，存服务器数据文件；后台表单优先，表单为空时用环境变量 TMDB_API_KEY；密钥绝不进代码仓库）
  tmdbSettings: { apiKey: string } = { apiKey: '' };
  // 微信服务号定时发布（Boss后台填AppID/AppSecret，存服务器数据文件；密钥绝不进仓库）
  wechatPublishSettings: { appId: string; appSecret: string; enabled: boolean; thumbMediaId: string; lastSlot: string } = { appId: '', appSecret: '', enabled: false, thumbMediaId: '', lastSlot: '' };
  // OMDb 评分配置（Boss 后台填写免费 API 密钥，存服务器数据文件；后台表单优先，表单为空时用环境变量 OMDB_API_KEY；密钥绝不进代码仓库）
  omdbSettings: { apiKey: string } = { apiKey: '' };
  // 火灾热点 NASA FIRMS 配置（Boss 后台填写免费 MAP_KEY，邮箱注册即发；存服务器数据文件；后台表单优先，表单为空时用环境变量 ONE_FIRMS_MAP_KEY；密钥绝不进代码仓库）
  firmsSettings: { mapKey: string } = { mapKey: '' };
  // GitHub 只读查询配置（里程碑⑤ github_read 工具；Boss 后台填写 token，存服务器数据文件；后台表单优先，表单为空时用环境变量 GITHUB_TOKEN；token 绝不进代码仓库、不下发前端）
  githubSettings: { token: string } = { token: '' };
  // Cloudflare 生图配置（工具中心 generate_image_file 用；Boss 后台填写 API Token + Account ID，存服务器数据文件；
  // 后台表单优先，表单为空时用环境变量 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID；未配置时该节点不启用，走 Pollinations 免密钥节点；密钥绝不进代码仓库、不下发前端）
  cloudflareImageSettings: { apiToken: string; accountId: string } = { apiToken: '', accountId: '' };
  // AI 伙伴自换形象存档（工具中心 set_companion_avatar 用；按用户 uid 记录生成图在工作区里的文件名；
  // 页面显示接入前伙伴仍用原帧图动画，此处只存档不假装已换上）
  companionAvatarSettings: Record<string, { fileName: string; updatedAt: string }> = {};
  // 微信收款码图片（Boss 后台上传，存服务器数据文件，不进公开仓库；首页点价格才弹出）
  paySettings: { qrDataUrl: string } = { qrDataUrl: '' };

  // Notifications & preferences
  notifications: any[] = [];
  notificationPrefs: Record<string, any> = {};
  privacySettings: Record<string, any> = {};
  calls: any[] = [];

  // EARTH ONE native identity (permanent public ID). Sequence is monotonic and never reused.
  nextEarthSequence: number = 2;
  /** Historical internal id -> permanent earthId mapping (compatibility). */
  earthIdMap: Record<string, string> = {};

  constructor() {
    const loaded = this.loadFromDisk();
    if (!loaded) {
      this.resolveBossIdentityFromSources();
      this.initSeedData();
      this.ensureBossPasswordRevision();
      this.saveToDisk();
    }
    // 自动净化历史残留的公文、疫情通报、判决书、无作者残缺短诗与重复书目（完整保留用户自传书与站内精选PDF）
    const purgedCount = this.purgeJunkCatalogBooks();
    if (purgedCount > 0) {
      console.log(`[store] auto-purged ${purgedCount} junk/duplicate catalog books on startup`);
      this.saveToDisk();
    }
    // 2026-12-14 Boss 下令书库清空重来：清空后不再回填种子书。
    if (!this.booklists || this.booklists.length === 0) {
      this.booklists = createSeedBooklists();
      this.saveToDisk();
    }
    if (this.books.length === 0 && !this.libraryClearVersion) {
      this.books = [...SEED_BOOKS];
    this.booklists = createSeedBooklists();
      this.saveToDisk();
    }
  }

  // -------------------------------------------------------------------------
  // Book full-text content store (one JSON file per book)
  // -------------------------------------------------------------------------
  private bookContentFile(bookId: string): string {
    return path.join(BOOKS_DIR, `${bookId}.json`);
  }

  private writeBookContent(book: Book): void {
    const chapters = book.chapters || [];
    if (chapters.length === 0) return;
    try {
      fs.mkdirSync(BOOKS_DIR, { recursive: true });
      fs.writeFileSync(this.bookContentFile(book.id), JSON.stringify({ chapters }, null, 2), 'utf-8');
    } catch (err) {
      console.error(`Failed to write book content for ${book.id}:`, err);
    }
  }

  private loadBookContent(book: Book): Book {
    try {
      const p = this.bookContentFile(book.id);
      if (!fs.existsSync(p)) return book;
      const data = JSON.parse(fs.readFileSync(p, 'utf-8'));
      if (data && Array.isArray(data.chapters)) book.chapters = data.chapters;
    } catch {
      // leave the in-memory book as-is on any read error
    }
    return book;
  }

  /**
   * Detect whether a book still carries inline chapter text (old format) so
   * it can be migrated into a content file.
   */
  private hasInlineContent(book: Book): boolean {
    return (book.chapters || []).some(c => (c.content || '').trim().length > 0);
  }

  saveToDisk(): void {
    try {
      this.persist();
    } catch (err) {
      console.error('Failed to save store to disk:', err);
    }
  }

  // ---- 审查第 5 批③：persist 防抖合并 ----
  // 此前每次 persist() 都全量 JSON 序列化 + 写盘，发消息/WS 关闭等高频路径反复触发，
  // 数据增长后内存峰值 + 事件循环阻塞。现在 persist() 只标脏并在短窗口内合并成一次写盘；
  // 进程退出（exit/SIGTERM/SIGINT）前强制 flush，崩溃窗口 = 防抖窗口（默认 250ms，可接受）。
  // EARTH_ONE_PERSIST_DEBOUNCE_MS=0 时退回同步直写（测试用，语义与旧版一致、错误同步抛出）。
  private persistTimer: NodeJS.Timeout | null = null;
  private persistDirty = false;

  private persistDebounceMs(): number {
    const raw = Number(process.env.EARTH_ONE_PERSIST_DEBOUNCE_MS);
    return Number.isFinite(raw) && raw >= 0 ? raw : 250;
  }

  /**
   * Mark the store dirty and schedule a coalesced disk write.
   * Use persistNow() when the caller needs the write on disk before returning.
   */
  persist(): void {
    const debounceMs = this.persistDebounceMs();
    if (debounceMs <= 0) {
      this.writeToDiskSync();
      return;
    }
    this.persistDirty = true;
    if (this.persistTimer) return; // 已有待写定时器，本次变更并入同一次落盘
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.flushPersist();
    }, debounceMs);
    this.persistTimer.unref?.();
  }

  /** Immediate synchronous write (cancels any pending debounced write). */
  persistNow(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.writeToDiskSync();
  }

  /** Flush a pending debounced write, if any. Safe to call on process exit. */
  flushPersist(): void {
    if (!this.persistDirty && !this.persistTimer) return;
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    try {
      this.writeToDiskSync();
    } catch (err) {
      console.error('Failed to flush store to disk:', err);
    }
  }

  /**
   * Persist and surface errors to callers. Use for request-path writes where
   * failure must be reported.
   */
  private writeToDiskSync(): void {
    const serializableAccounts: Record<string, AuthAccount> = {};
    this.accounts.forEach((acc, key) => {
      serializableAccounts[key] = acc;
    });

    const serializableSessions: Record<string, string> = {};
    this.sessions.forEach((userId, token) => {
      serializableSessions[token] = userId;
    });

    // Ensure any book that still carries inline full text (seed data or a
    // legacy server_data.json) is persisted to its own content file before
    // we strip it from the main store.
    for (const book of this.books) {
      if (this.hasInlineContent(book) && !fs.existsSync(this.bookContentFile(book.id))) {
        this.writeBookContent(book);
      }
    }

    // Serialize books as metadata only — chapter bodies live in per-book files.
    const booksMeta = this.books.map(stripBookContent);

    const payload = {
      users: this.users,
      posts: this.posts,
      articles: this.articles,
      videos: this.videos,
      communities: this.communities,
      conversations: this.conversations,
      messages: this.messages,
      gameRooms: this.gameRooms,
      ads: this.ads,
      countries: this.countries,
      books: booksMeta,
      libraryClearVersion: this.libraryClearVersion,
      libraryClearBackup: this.libraryClearBackup,
      libraryClearCount: this.libraryClearCount,
      bookAnnotations: this.bookAnnotations,
      bookShelf: this.bookShelf,
      booklists: this.booklists,
      crawlerTasks: this.crawlerTasks,
      crawledPages: this.crawledPages,
      browserBookmarks: this.browserBookmarks,
      videoFavorites: this.videoFavorites,
      savedArticles: this.savedArticles,
      friendRequests: this.friendRequests,
      blockedBy: this.blockedBy,
      securityAudit: this.securityAudit,
      loginFailures: this.loginFailures,
      notifications: this.notifications,
      notificationPrefs: this.notificationPrefs,
      privacySettings: this.privacySettings,
      calls: (this as any).calls || [],
      networkPeers: (this as any).networkPeers || [],
      nextEarthSequence: this.nextEarthSequence,
      earthIdMap: this.earthIdMap,
      currentUser: this.currentUser,
      accounts: serializableAccounts,
      sessions: serializableSessions,
      accessKeys: this.accessKeys,
      keyApplications: this.keyApplications,
      keyApplicationSettings: this.keyApplicationSettings,
      paymentQrSettings: this.paymentQrSettings,
      payNotifySettings: this.payNotifySettings,
      wechatContactSettings: this.wechatContactSettings,
      bossRecovery: this.bossRecovery,
      bossPasswordRevision: this.bossPasswordRevision,
      bossLoginSettings: this.bossLoginSettings,
      fixedAccountSettings: this.fixedAccountSettings,
      fishVoiceSettings: this.fishVoiceSettings,
      openrouterSettings: this.openrouterSettings,
      googleOAuthSettings: this.googleOAuthSettings,
      mailSettings: this.mailSettings,
      livekitSettings: this.livekitSettings,
      vpsAgentSettings: this.vpsAgentSettings,
      tmdbSettings: this.tmdbSettings,
      wechatPublishSettings: this.wechatPublishSettings,
      omdbSettings: this.omdbSettings,
      firmsSettings: this.firmsSettings,
      githubSettings: this.githubSettings,
      cloudflareImageSettings: this.cloudflareImageSettings,
      companionAvatarSettings: this.companionAvatarSettings,
      paySettings: this.paySettings,
      lastSavedAt: new Date().toISOString()
    };

    const dir = path.dirname(DATA_FILE);
    fs.mkdirSync(dir, { recursive: true });
    const tmpFile = `${DATA_FILE}.tmp`;
    // 紧凑 JSON（去掉美化缩进）：序列化更快、文件更小，JSON.parse 读取不受影响
    fs.writeFileSync(tmpFile, JSON.stringify(payload), 'utf-8');
    fs.renameSync(tmpFile, DATA_FILE);
    this.persistDirty = false;
  }

  loadFromDisk(): boolean {
    try {
      if (!fs.existsSync(DATA_FILE)) return false;
      const raw = fs.readFileSync(DATA_FILE, 'utf-8');
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.users)) return false;

      this.users = data.users;
      this.posts = data.posts || [];
      this.articles = data.articles || [];
      this.videos = data.videos || [];
      this.communities = data.communities || [];
      this.conversations = data.conversations || [];
      this.messages = data.messages || [];
      this.gameRooms = data.gameRooms || [];
      this.ads = data.ads || [];
      this.countries = data.countries || [...SEED_COUNTRIES];
      this.libraryClearVersion = typeof data.libraryClearVersion === 'string' ? data.libraryClearVersion : '';
      this.libraryClearBackup = typeof data.libraryClearBackup === 'string' ? data.libraryClearBackup : '';
      this.libraryClearCount = Number(data.libraryClearCount) || 0;
      this.books = Array.isArray(data.books) ? data.books : (this.libraryClearVersion ? [] : [...SEED_BOOKS]);
      this.bookAnnotations = data.bookAnnotations || [];
      this.bookShelf = data.bookShelf || [];
      this.booklists = Array.isArray(data.booklists) && data.booklists.length > 0 ? data.booklists : createSeedBooklists();

      // Rehydrate full text from per-book content files. Books that still
      // carry inline content (legacy format) are migrated into files so the
      // next save can strip them from the main store.
      let migrated = false;
      this.books = this.books.map(book => {
        if (this.hasInlineContent(book)) {
          this.writeBookContent(book);
          migrated = true;
          return book;
        }
        return this.loadBookContent(book);
      });

      // Smart-merge newly added curated SEED_BOOKS & upgrade legacy stub editions
      // (preserving user progress and all user-ingested books).
      const byId = new Map<string, Book>();
      for (const b of this.books) byId.set(b.id, b);

      // Assign bespoke cover to Tang Poetry classic if present without cover
      const tangPoetry = byId.get('wikisource_classic_唐诗三百首');
      if (tangPoetry && !tangPoetry.coverImage) {
        tangPoetry.coverImage = '/assets/library/cover-tang-poetry.webp';
        migrated = true;
      }

      // 封面 WebP 迁移（2026-12-04 免费提速④）：16 张本地封面已转 WebP
      // （14.9MB→1.22MB，原 JPG 文件保留可回滚），存量书的 .jpg 引用在加载时
      // 改写为 .webp；cover-origin-species 无对应文件（历史悬空引用）不改。
      const WEBP_COVERS = new Set([
        'cover-ai-computing', 'cover-anne-green-gables', 'cover-arabian-nights',
        'cover-art-of-war', 'cover-cosmos', 'cover-daodejing', 'cover-great-gatsby',
        'cover-jane-eyre', 'cover-little-prince', 'cover-meditations',
        'cover-pride-prejudice', 'cover-room-with-view', 'cover-spring-romance',
        'cover-tang-poetry', 'cover-walden', 'cover-wuthering-heights',
      ]);
      for (const b of this.books) {
        const m = /^\/assets\/library\/(cover-[a-z-]+)\.jpg$/.exec(b.coverImage || '');
        if (m && WEBP_COVERS.has(m[1])) {
          b.coverImage = `/assets/library/${m[1]}.webp`;
          migrated = true;
        }
      }

      // Deduplicate legacy wikisource Sun Tzu if curated bilingual Art of War is present
      if (byId.has('wikisource_classic_孙子兵法') && byId.has('book_art_of_war')) {
        const wsSun = byId.get('wikisource_classic_孙子兵法');
        if (wsSun && !wsSun.readProgress) {
          this.books = this.books.filter((b) => b.id !== 'wikisource_classic_孙子兵法');
          byId.delete('wikisource_classic_孙子兵法');
          migrated = true;
        }
      }

      for (const seed of (this.libraryClearVersion ? [] : SEED_BOOKS)) {
        const existing = byId.get(seed.id);
        if (!existing) {
          this.writeBookContent(seed);
          this.books.push({ ...seed });
          byId.set(seed.id, seed);
          migrated = true;
        } else {
          const seedChapters = seed.chapters?.length || 0;
          const existingChapters = existing.chapters?.length || 0;
          const seedChars = (seed.chapters || []).reduce((acc, ch) => acc + (ch.content?.length || 0), 0);
          const existingChars = (existing.chapters || []).reduce((acc, ch) => acc + (ch.content?.length || 0), 0);
          const coverChanged = seed.coverImage !== existing.coverImage;
          const needsFormatType = !existing.formatType && Boolean(seed.formatType);
          if (existingChapters < seedChapters || existingChars < seedChars || coverChanged || needsFormatType) {
            const upgraded: Book = {
              ...existing,
              title: seed.title,
              author: seed.author,
              category: seed.category,
              year: seed.year,
              formatType: seed.formatType || existing.formatType || 'text',
              coverImage: seed.coverImage,
              description: seed.description,
              textAvailability: seed.textAvailability,
              chapters: existingChapters < seedChapters || existingChars < seedChars ? seed.chapters : existing.chapters,
            };
            this.writeBookContent(upgraded);
            const idx = this.books.findIndex((b) => b.id === seed.id);
            if (idx !== -1) this.books[idx] = upgraded;
            migrated = true;
          }
        }
      }

      this.crawlerTasks = data.crawlerTasks && data.crawlerTasks.length > 0 ? data.crawlerTasks : [...SEED_CRAWLER_TASKS];
      this.crawledPages = data.crawledPages && data.crawledPages.length > 0 ? data.crawledPages : [...SEED_CRAWLED_PAGES];
      this.browserBookmarks = data.browserBookmarks || [];
      this.videoFavorites = Array.isArray(data.videoFavorites) ? data.videoFavorites : [];
      this.savedArticles = data.savedArticles || [];
      this.friendRequests = data.friendRequests || [];
      this.blockedBy = data.blockedBy || {};
      this.securityAudit = data.securityAudit || [];
      this.loginFailures = data.loginFailures || {};
      this.notifications = Array.isArray(data.notifications) ? data.notifications : [];
      this.notificationPrefs = data.notificationPrefs && typeof data.notificationPrefs === 'object' ? data.notificationPrefs : {};
      this.privacySettings = data.privacySettings && typeof data.privacySettings === 'object' ? data.privacySettings : {};
      (this as any).calls = Array.isArray(data.calls) ? data.calls : [];
      (this as any).networkPeers = Array.isArray(data.networkPeers) ? data.networkPeers : [];
      this.nextEarthSequence =
        Number.isFinite(data.nextEarthSequence) && data.nextEarthSequence >= 2 && data.nextEarthSequence < 100000
          ? Math.floor(data.nextEarthSequence)
          : 2;
      this.earthIdMap = data.earthIdMap && typeof data.earthIdMap === 'object' ? data.earthIdMap : {};
      this.currentUser = undefined;

      this.accounts.clear();
      if (data.accounts) {
        Object.entries(data.accounts).forEach(([k, v]) => {
          this.accounts.set(k, v as AuthAccount);
        });
      }

      this.sessions.clear();
      if (data.sessions) {
        Object.entries(data.sessions).forEach(([token, userId]) => {
          this.sessions.set(token, userId as string);
        });
      }

      this.accessKeys = Array.isArray(data.accessKeys) ? data.accessKeys : [];
      this.keyApplications = Array.isArray((data as any).keyApplications) ? (data as any).keyApplications : [];
      const kas = (data as any).keyApplicationSettings;
      if (kas && typeof kas === 'object') {
        this.keyApplicationSettings = { price6m: String(kas.price6m || '') };
      }
      const pqs = (data as any).paymentQrSettings;
      if (pqs && typeof pqs === 'object') {
        this.paymentQrSettings = { wechat: String(pqs.wechat || ''), alipay: String(pqs.alipay || '') };
      }
      const pns = (data as any).payNotifySettings;
      if (pns && typeof pns === 'object') {
        this.payNotifySettings = { key: String(pns.key || '') };
      }
      const wcs = (data as any).wechatContactSettings;
      if (wcs && typeof wcs === 'object') {
        this.wechatContactSettings = { qr: String(wcs.qr || ''), wechatId: String(wcs.wechatId || '') || 'YsuF0202' };
      }
      this.bossRecovery =
        data.bossRecovery && typeof data.bossRecovery === 'object' && data.bossRecovery.hash && data.bossRecovery.salt
          ? {
              hash: String(data.bossRecovery.hash),
              salt: String(data.bossRecovery.salt),
              hint: String(data.bossRecovery.hint || '****'),
              updatedAt: String(data.bossRecovery.updatedAt || new Date().toISOString()),
            }
          : null;
      this.bossPasswordRevision = typeof data.bossPasswordRevision === 'string' ? data.bossPasswordRevision : '';
      const fvs = (data as any).fishVoiceSettings;
      if (fvs && typeof fvs === 'object') {
        this.fishVoiceSettings = { apiKey: String(fvs.apiKey || ''), voiceId: String(fvs.voiceId || '') };
      }
      const ors = (data as any).openrouterSettings;
      if (ors && typeof ors === 'object') {
        this.openrouterSettings = { apiKey: String(ors.apiKey || ''), enabled: ors.enabled !== false };
      }
      const gos = (data as any).googleOAuthSettings;
      if (gos && typeof gos === 'object') {
        this.googleOAuthSettings = { clientId: String(gos.clientId || ''), clientSecret: String(gos.clientSecret || '') };
      }
      const ms = (data as any).mailSettings;
      if (ms && typeof ms === 'object') {
        this.mailSettings = { smtpUser: String(ms.smtpUser || ''), smtpPass: String(ms.smtpPass || '') };
      }
      const lks = (data as any).livekitSettings;
      if (lks && typeof lks === 'object') {
        this.livekitSettings = { url: String(lks.url || ''), apiKey: String(lks.apiKey || ''), apiSecret: String(lks.apiSecret || '') };
      }
      const vas = (data as any).vpsAgentSettings;
      if (vas && typeof vas === 'object') {
        this.vpsAgentSettings = { url: String(vas.url || ''), secret: String(vas.secret || '') };
      }
      const tks = (data as any).tmdbSettings;
      if (tks && typeof tks === 'object') {
        this.tmdbSettings = { apiKey: String(tks.apiKey || '') };
      }
      const wps = (data as any).wechatPublishSettings;
      if (wps && typeof wps === 'object') {
        this.wechatPublishSettings = { appId: String(wps.appId || ''), appSecret: String(wps.appSecret || ''), enabled: wps.enabled === true, thumbMediaId: String(wps.thumbMediaId || ''), lastSlot: String(wps.lastSlot || '') };
      }
      const oks = (data as any).omdbSettings;
      if (oks && typeof oks === 'object') {
        this.omdbSettings = { apiKey: String(oks.apiKey || '') };
      }
      const fks = (data as any).firmsSettings;
      if (fks && typeof fks === 'object') {
        this.firmsSettings = { mapKey: String(fks.mapKey || '') };
      }
      const ghs = (data as any).githubSettings;
      if (ghs && typeof ghs === 'object') {
        this.githubSettings = { token: String(ghs.token || '') };
      }
      const cfs = (data as any).cloudflareImageSettings;
      if (cfs && typeof cfs === 'object') {
        this.cloudflareImageSettings = { apiToken: String(cfs.apiToken || ''), accountId: String(cfs.accountId || '') };
      }
      const cas = (data as any).companionAvatarSettings;
      if (cas && typeof cas === 'object' && !Array.isArray(cas)) {
        const clean: Record<string, { fileName: string; updatedAt: string }> = {};
        for (const [k, v] of Object.entries(cas as Record<string, any>)) {
          if (v && typeof v === 'object' && typeof v.fileName === 'string' && v.fileName) {
            clean[String(k).slice(0, 128)] = { fileName: String(v.fileName).slice(0, 256), updatedAt: String(v.updatedAt || '') };
          }
        }
        this.companionAvatarSettings = clean;
      }
      const ps = (data as any).paySettings;
      if (ps && typeof ps === 'object') {
        this.paySettings = { qrDataUrl: String(ps.qrDataUrl || '') };
      }
      const fas = (data as any).fixedAccountSettings;
      if (fas && typeof fas === 'object') {
        this.fixedAccountSettings = {
          code1: String(fas.code1 || ''),
          code2: String(fas.code2 || ''),
          password: String(fas.password || ''),
          welcome1: String(fas.welcome1 || ''),
          welcome2: String(fas.welcome2 || ''),
        };
      }

      const bls = (data as any).bossLoginSettings;
      if (bls && typeof bls === 'object') {
        this.bossLoginSettings = { accountId: String(bls.accountId || ''), email: String(bls.email || '') };
      }
      // Boss 登录标识必须在 purge/密码播种之前解析（它们都依赖标识值）
      const bossIdentitySeeded = this.resolveBossIdentityFromSources();

      // 2026-12-14 Boss 下令「全删，书库清空重来」：一次性迁移。
      // 先把主数据文件 + 书正文目录 + PDF/EPUB 库完整备份到
      // server_data/backups/library-clear-2026-12-14/（可恢复），再清空
      // 书籍/书架/笔记与书文件。账号、会话、其它数据不动。
      const LIBRARY_CLEAR_VERSION = '2026-12-14-clear-v2';
      if (this.libraryClearVersion !== LIBRARY_CLEAR_VERSION) {
        try {
          const backupDir = path.join(DATA_DIR, 'backups', 'library-clear-2026-12-14');
          fs.mkdirSync(backupDir, { recursive: true });
          if (fs.existsSync(DATA_FILE)) fs.copyFileSync(DATA_FILE, path.join(backupDir, 'server_data.json'));
          for (const [srcDir, name] of [[BOOKS_DIR, 'books'], [path.resolve(process.cwd(), 'data', 'pdfs'), 'pdfs'], [path.resolve(process.cwd(), 'data', 'epubs'), 'epubs']] as const) {
            if (fs.existsSync(srcDir)) fs.cpSync(srcDir, path.join(backupDir, name), { recursive: true });
          }
          const clearedCount = this.books.length;
          fs.writeFileSync(path.join(backupDir, 'MANIFEST.json'), JSON.stringify({
            clearedAt: new Date().toISOString(),
            version: LIBRARY_CLEAR_VERSION,
            booksCleared: clearedCount,
            shelfItemsCleared: this.bookShelf.length,
            annotationsCleared: this.bookAnnotations.length,
            bookIds: this.books.map(b => b.id),
          }, null, 2), 'utf-8');
          this.books = [];
          this.bookShelf = [];
          this.bookAnnotations = [];
          for (const dir of [BOOKS_DIR, path.resolve(process.cwd(), 'data', 'pdfs'), path.resolve(process.cwd(), 'data', 'epubs')]) {
            try {
              if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
            } catch (e) { console.warn('Library clear file cleanup failed for', dir, e); }
          }
          this.libraryClearVersion = LIBRARY_CLEAR_VERSION;
          this.libraryClearBackup = backupDir;
          this.libraryClearCount = clearedCount;
          migrated = true;
          console.log(`[library-clear] backed up and cleared ${clearedCount} books; backup at ${backupDir}`);
        } catch (e) {
          console.error('[library-clear] FAILED, books NOT cleared:', e);
        }
      }

      const purged = this.purgeVirtualAndTestAccounts();
      const bossPwdMigrated = this.ensureBossPasswordRevision();

      // Persist the now-stripped (metadata-only) main store once after migrating
      // legacy inline content, boss password revision, or purging virtual/test accounts.
      if (migrated || purged || bossPwdMigrated || bossIdentitySeeded) this.saveToDisk();

      // In-memory identity normalization for runtime safety (defaults only).
      // Does NOT persist historical earthId assignment to real data here.
      try { this.ensureAccountIdentityDefaults({ persist: false, assignMissingEarthIds: false }); } catch (e) { console.warn('Identity defaults normalization failed:', e); }

      return true;
    } catch (err) {
      console.warn('Failed to load store from disk, falling back to seed:', err);
      return false;
    }
  }

  private isVirtualOrTestAccount(u: any): boolean {
    if (!u || typeof u !== 'object') return false;
    const id = String(u.id || '').trim();
    const username = String(u.username || '').trim().toLowerCase();
    const email = String(u.email || '').trim().toLowerCase();
    const staticSeedIds = new Set([
      'current_user', 'user_cn_1', 'user_us_1', 'user_jo_1',
      'user_sa_1', 'user_fr_1', 'user_es_1', 'user_ru_1',
    ]);
    const staticSeedHandles = new Set([
      'cosmic_explorer', 'li_wei', 'sarah_sky', 'tariq_amman',
      'noura_riyadh', 'julien_paris', 'elena_bcn', 'dmitry_spb',
      'alice_445489', 'bob_445489',
    ]);
    if (staticSeedIds.has(id) || staticSeedHandles.has(username)) return true;
    if (/^(e2e_|media_qa_|orb_|globe_e2e|globe_mob|globe_verify)/i.test(username)) return true;
    if (/@(earthone\.world|earthone\.test|test\.local|example\.com)$/i.test(email)) return true;
    if (/^globe_(e2e|mob|verify).*@earthone\.local$/i.test(email)) return true;
    return false;
  }

  private purgeVirtualAndTestAccounts(): boolean {
    const validKeyIds = new Set(this.accessKeys.map(k => k.id));
    const removedIds = new Set<string>();
    const keptUsers: User[] = [];
    let bossKept = false;
    let changed = false;

    // Remap legacy Boss user-id references (which embed the login identifier) to the
    // opaque BOSS_USER_ID so the identifier never leaks in IDs, chats, posts, or sessions.
    for (const [tok, uid] of Array.from(this.sessions.entries())) {
      if (uid === legacyBossUserId()) {
        this.sessions.set(tok, BOSS_USER_ID);
        changed = true;
      }
    }
    for (const c of this.conversations) {
      if (Array.isArray(c.participantIds) && c.participantIds.includes(legacyBossUserId())) {
        c.participantIds = c.participantIds.map(pid => (pid === legacyBossUserId() ? BOSS_USER_ID : pid));
        changed = true;
      }
    }
    for (const m of this.messages) {
      if (m.senderId === legacyBossUserId()) {
        m.senderId = BOSS_USER_ID;
        changed = true;
      }
    }
    for (const p of this.posts) {
      if (p.userId === legacyBossUserId()) {
        p.userId = BOSS_USER_ID;
        changed = true;
      }
      if (p.author && (p.author.id === legacyBossUserId() || (bossAccountId() !== '' && (String(p.author.username || '').includes(bossAccountId()) || String(p.author.displayName || '').includes(bossAccountId()))))) {
        p.author.id = BOSS_USER_ID;
        p.author.username = BOSS_PUBLIC_LABEL;
        p.author.displayName = scrubBossSecret(p.author.displayName, `EARTH ONE · ${BOSS_PUBLIC_LABEL}`);
        changed = true;
      }
    }
    for (const k of this.accessKeys) {
      if (k.createdBy === legacyBossUserId()) {
        k.createdBy = BOSS_USER_ID;
        changed = true;
      }
    }
    for (const fr of this.friendRequests) {
      if (fr.fromUserId === legacyBossUserId()) { fr.fromUserId = BOSS_USER_ID; changed = true; }
      if (fr.toUserId === legacyBossUserId()) { fr.toUserId = BOSS_USER_ID; changed = true; }
    }
    if (this.blockedBy[legacyBossUserId()]) {
      this.blockedBy[BOSS_USER_ID] = Array.from(new Set([...(this.blockedBy[BOSS_USER_ID] || []), ...this.blockedBy[legacyBossUserId()]]));
      delete this.blockedBy[legacyBossUserId()];
      changed = true;
    }
    if (this.privacySettings[legacyBossUserId()]) {
      this.privacySettings[BOSS_USER_ID] = this.privacySettings[BOSS_USER_ID] || this.privacySettings[legacyBossUserId()];
      delete this.privacySettings[legacyBossUserId()];
      changed = true;
    }

    for (const u of this.users) {
      if (!u || typeof u !== 'object') {
        changed = true;
        continue;
      }
      if (isBossUser(u)) {
        if (bossKept) {
          if (u.id) removedIds.add(u.id);
          changed = true;
          continue;
        }
        bossKept = true;
        if (u.id !== BOSS_USER_ID) {
          if (u.id !== legacyBossUserId()) removedIds.add(u.id);
          u.id = BOSS_USER_ID;
          changed = true;
        }
        if (bossEmail() && u.email !== bossEmail()) {
          u.email = bossEmail();
          changed = true;
        }
        // Public username and displayName MUST NEVER expose the Boss login identifier
        if (!u.username || (bossAccountId() !== '' && u.username.includes(bossAccountId())) || u.username === BOSS_PUBLIC_NUMBER) {
          u.username = BOSS_PUBLIC_LABEL;
          changed = true;
        }
        if (!u.displayName || (bossAccountId() !== '' && u.displayName.includes(bossAccountId())) || u.displayName === 'Boss' || u.displayName === `EARTH ONE · ${BOSS_PUBLIC_NUMBER}`) {
          u.displayName = `EARTH ONE · ${BOSS_PUBLIC_LABEL}`;
          changed = true;
        }
        // Boss 账号不占会员编号（001/002 是固定定制账号）
        if ((u as any).memberNumber || (u as any).earthId) {
          (u as any).memberNumber = undefined;
          (u as any).earthId = undefined;
          changed = true;
        }
        if (!u.isBoss || u.role !== 'boss') {
          u.isBoss = true;
          u.role = 'boss';
          changed = true;
        }
        if (!u.avatar || u.avatar.includes('unsplash.com')) {
          u.avatar = '/earth-one-icon.png';
          changed = true;
        }
        if (!u.banner || u.banner.includes('unsplash.com')) {
          u.banner = '/earth-one-cover.jpg';
          changed = true;
        }
        keptUsers.push(u);
      } else if (u.accessKeyId && validKeyIds.has(u.accessKeyId)) {
        if (!u.avatar || u.avatar.includes('unsplash.com')) {
          u.avatar = '/earth-one-icon.png';
          changed = true;
        }
        if (!u.banner || u.banner.includes('unsplash.com')) {
          u.banner = '/earth-one-cover.jpg';
          changed = true;
        }
        keptUsers.push(u);
      } else {
        // Purge all previous/legacy/seed/test accounts so ONLY Boss
        // and valid access-key members exist.
        if (u.id) removedIds.add(u.id);
        changed = true;
      }
    }

    const keptIds = new Set(keptUsers.map(u => u.id));
    if (keptUsers.length !== this.users.length) changed = true;
    this.users = keptUsers;

    // Only Boss account retains password credentials in this.accounts
    for (const [k, acc] of Array.from(this.accounts.entries())) {
      const belongsToBoss =
        acc &&
        (acc.userId === BOSS_USER_ID ||
          acc.userId === legacyBossUserId() ||
          isBossIdentifier(acc.email) ||
          isBossIdentifier(k));
      if (!belongsToBoss || !keptIds.has(BOSS_USER_ID)) {
        this.accounts.delete(k);
        changed = true;
      } else if (acc.userId !== BOSS_USER_ID || (bossEmail() && acc.email !== bossEmail())) {
        acc.userId = BOSS_USER_ID;
        if (bossEmail()) acc.email = bossEmail();
        changed = true;
      }
    }

    for (const [tok, uid] of Array.from(this.sessions.entries())) {
      if (removedIds.has(uid) || !keptIds.has(uid)) {
        this.sessions.delete(tok);
        changed = true;
      }
    }

    // Re-ensure Boss lookup keys exist when Boss account is present
    const bossUser = this.users.find(u => u.id === BOSS_USER_ID);
    if (bossUser) {
      const bossAcc =
        this.accounts.get(BOSS_USER_ID) ||
        this.accounts.get(legacyBossUserId()) ||
        this.accounts.get(bossEmail()) ||
        this.accounts.get(bossAccountId());
      if (bossAcc) {
        bossAcc.userId = BOSS_USER_ID;
        if (bossEmail()) bossAcc.email = bossEmail();
        this.accounts.set(BOSS_USER_ID, bossAcc);
        if (bossEmail()) this.accounts.set(bossEmail(), bossAcc);
        if (bossAccountId()) this.accounts.set(bossAccountId(), bossAcc);
        if (legacyBossUserId()) this.accounts.delete(legacyBossUserId());
      }
    }

    const removedConvIds = new Set<string>();
    const nextConvs: Conversation[] = [];
    for (const c of this.conversations) {
      if (c.type === 'direct') {
        const pids = Array.isArray(c.participantIds) ? c.participantIds : [];
        if (pids.some(pid => removedIds.has(pid) || !keptIds.has(pid))) {
          removedConvIds.add(c.id);
          changed = true;
          continue;
        }
      } else if (Array.isArray(c.participantIds)) {
        const filteredPids = c.participantIds.filter(pid => !removedIds.has(pid) && keptIds.has(pid));
        if (filteredPids.length !== c.participantIds.length) {
          c.participantIds = filteredPids;
          changed = true;
        }
      }
      nextConvs.push(c);
    }
    this.conversations = nextConvs;

    const nextMessages = this.messages.filter(m => !removedConvIds.has(m.conversationId) && !removedIds.has(m.senderId));
    if (nextMessages.length !== this.messages.length) {
      this.messages = nextMessages;
      changed = true;
    }

    const nextFriends = this.friendRequests.filter(fr => keptIds.has(fr.fromUserId) && keptIds.has(fr.toUserId));
    if (nextFriends.length !== this.friendRequests.length) {
      this.friendRequests = nextFriends;
      changed = true;
    }

    for (const uid of Object.keys(this.blockedBy || {})) {
      if (!keptIds.has(uid)) {
        delete this.blockedBy[uid];
        changed = true;
      } else {
        const filtered = (this.blockedBy[uid] || []).filter(bid => keptIds.has(bid));
        if (filtered.length !== (this.blockedBy[uid] || []).length) {
          this.blockedBy[uid] = filtered;
          changed = true;
        }
      }
    }

    for (const uid of Object.keys(this.earthIdMap || {})) {
      if (!keptIds.has(uid)) {
        delete this.earthIdMap[uid];
        changed = true;
      }
    }

    const nextNotifications = this.notifications.filter(n => !n?.userId || keptIds.has(n.userId));
    if (nextNotifications.length !== this.notifications.length) {
      this.notifications = nextNotifications;
      changed = true;
    }

    if (this.currentUser !== undefined) {
      this.currentUser = undefined;
      changed = true;
    }
    return changed;
  }

  initSeedData(): void {
    this.users = [];
    this.posts = [...SEED_POSTS];
    this.articles = [...SEED_ARTICLES];
    this.videos = [...SEED_VIDEOS];
    this.communities = [...SEED_COMMUNITIES];
    this.ads = [...SEED_ADS];
    this.countries = [...SEED_COUNTRIES];
    this.books = [...SEED_BOOKS];
    this.bookAnnotations = [];
    this.crawlerTasks = [...SEED_CRAWLER_TASKS];
    this.crawledPages = [...SEED_CRAWLED_PAGES];
    this.browserBookmarks = [
      { id: 'bm_1', title: 'NASA Earth Observatory', url: 'https://earthobservatory.nasa.gov', category: 'Science', createdAt: new Date().toISOString() },
      { id: 'bm_2', title: 'Project Gutenberg', url: 'https://www.gutenberg.org', category: 'Library', createdAt: new Date().toISOString() },
      { id: 'bm_3', title: 'arXiv Astrophysics', url: 'https://arxiv.org/archive/astro-ph', category: 'Research', createdAt: new Date().toISOString() },
      { id: 'bm_4', title: 'Stanford Encyclopedia of Philosophy', url: 'https://plato.stanford.edu', category: 'Philosophy', createdAt: new Date().toISOString() }
    ];
    this.savedArticles = [];
    this.friendRequests = [];
    this.blockedBy = {};
    this.securityAudit = [];
    this.loginFailures = {};
    this.accounts.clear();
    this.sessions.clear();
    this.currentUser = undefined;

    this.conversations = [
      {
        id: 'conv_global',
        type: 'global_channel',
        name: 'Earth One Global Lounge (全球交流大厅)',
        participantIds: [],
        lastMessage: 'Welcome to Earth One! Connect with real citizens worldwide.',
        lastMessageTime: 'Just now'
      }
    ];
    this.messages = [];
    this.gameRooms = [];
  }

  // Get active globe nodes for users with public location.
  // 夫妻固定账号 00001/00002 对无权查看者（普通会员/访客）完全隐藏，与 HTTP 层口径一致。
  getGlobeNodes(viewerId?: string | null): GlobeUserNode[] {
    return this.users
      .filter(u => u.location && u.location.isPublic && !this.isHiddenFromViewer(viewerId ?? null, u.id))
      .map(u => ({
        id: `node_${u.id}`,
        userId: u.id,
        displayName: u.displayName,
        avatar: u.avatar,
        countryCode: u.location.countryCode,
        countryName: u.location.countryName,
        cityName: u.location.cityName,
        lat: u.location.lat,
        lng: u.location.lng,
        isOnline: u.isOnline,
        latestThought: u.bio
      }));
  }

  // Add a post
  addPost(data: Partial<Post>, authorUser?: User): Post {
    const author = authorUser || this.currentUser;
    if (!author) throw new Error('Authentication required.');
    const newPost: Post = {
      id: `post_${Date.now()}`,
      userId: author.id,
      author: {
        id: author.id,
        displayName: author.displayName,
        username: author.username,
        avatar: author.avatar,
        countryCode: author.location.countryCode,
        countryName: author.location.countryName,
        cityName: author.location.cityName,
        verified: author.verified
      },
      content: data.content || '',
      mediaUrl: data.mediaUrl,
      mediaType: data.mediaType || 'image',
      countryCode: author.location.countryCode,
      countryName: author.location.countryName,
      cityName: author.location.cityName,
      category: data.category || 'thought',
      likesCount: 0,
      commentsCount: 0,
      sharesCount: 0,
      liked: false,
      saved: false,
      createdAt: new Date().toISOString(),
      comments: []
    };
    this.posts.unshift(newPost);
    this.saveToDisk();
    return newPost;
  }

  // Toggle like on a post
  togglePostLike(postId: string): { liked: boolean; likesCount: number } | null {
    const post = this.posts.find(p => p.id === postId);
    if (!post) return null;
    post.liked = !post.liked;
    post.likesCount += post.liked ? 1 : -1;
    this.saveToDisk();
    return { liked: post.liked, likesCount: post.likesCount };
  }

  // Add comment to post
  addComment(postId: string, content: string, authorUser?: User): Post | null {
    const post = this.posts.find(p => p.id === postId);
    if (!post) return null;
    const author = authorUser || this.currentUser;
    if (!author) throw new Error('Authentication required.');
    const newComment = {
      id: `c_${Date.now()}`,
      postId,
      userId: author.id,
      author: {
        id: author.id,
        displayName: author.displayName,
        username: author.username,
        avatar: author.avatar,
        countryCode: author.location.countryCode
      },
      content,
      createdAt: new Date().toISOString(),
      likesCount: 0,
      liked: false
    };
    post.comments.push(newComment);
    post.commentsCount = post.comments.length;
    this.saveToDisk();
    return post;
  }

  // Send message
  sendMessage(
    conversationId: string,
    content: string,
    authorUser?: User,
    translatedContent?: string,
    translatedTo?: string,
    extra?: { attachments?: ChatMessage['attachments']; replyToId?: string; status?: ChatMessage['status']; clientMsgId?: string }
  ): ChatMessage {
    const author = authorUser || this.currentUser;
    if (!author) throw new Error('Authentication required.');
    const now = new Date().toISOString();

    // Idempotency: same sender+conversation+clientMsgId must not create duplicates
    if (extra?.clientMsgId) {
      const existing = this.messages.find(m => m.conversationId === conversationId && m.senderId === author.id && (m as any).clientMsgId === extra.clientMsgId);
      if (existing) return existing;
    }

    const msg: ChatMessage = {
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2,6)}`,
      conversationId,
      senderId: author.id,
      senderName: author.displayName,
      senderAvatar: author.avatar,
      senderCountry: author.location?.countryCode || 'UN',
      content,
      translatedContent,
      translatedTo,
      createdAt: now,
      status: extra?.status || 'sent',
      deliveredTo: [],
      readBy: [author.id],
      deletedFor: [],
      attachments: extra?.attachments,
      replyToId: extra?.replyToId,
      clientMsgId: extra?.clientMsgId,
    } as any;
    this.messages.push(msg);

    const conv = this.conversations.find(c => c.id === conversationId);
    if (conv) {
      conv.lastMessage = msg.recalled ? 'Message recalled' : (content || (msg.attachments?.length ? '[attachment]' : ''));
      conv.lastMessageTime = new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      conv.lastMessageAt = now;
      conv.updatedAt = now;
    }
    this.saveToDisk();
    return msg;
  }

  updateMessageTranslation(
    conversationId: string,
    messageId: string,
    patch: {
      translatedContent?: string;
      translatedTo?: string;
      originalLanguage?: string;
      translatedPhonetic?: string;
      translatedStandard?: string;
      translatedDialectNote?: string;
      detectedDialect?: string;
      translationError?: string;
    }
  ): ChatMessage | null {
    const msg = this.messages.find(m => m.id === messageId && m.conversationId === conversationId);
    if (!msg) return null;
    if (patch.translatedContent !== undefined) msg.translatedContent = patch.translatedContent;
    if (patch.translatedTo !== undefined) msg.translatedTo = patch.translatedTo;
    if (patch.originalLanguage !== undefined) msg.originalLanguage = patch.originalLanguage;
    if (patch.translatedPhonetic !== undefined) msg.translatedPhonetic = patch.translatedPhonetic;
    if (patch.translatedStandard !== undefined) msg.translatedStandard = patch.translatedStandard;
    if (patch.translatedDialectNote !== undefined) msg.translatedDialectNote = patch.translatedDialectNote;
    if (patch.detectedDialect !== undefined) msg.detectedDialect = patch.detectedDialect;
    msg.translationError = patch.translationError;
    msg.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return msg;
  }

  static DEFAULT_AVATAR = '/earth-one-icon.png';

  validateUsername(raw: string): { ok: true; username: string } | { ok: false; error: string } {
    const username = String(raw || '')
      .replace(/[\r\n\t\u0000-\u001F\u007F]/g, '')
      .trim();
    const chars = Array.from(username);
    if (chars.length < 1 || chars.length > 40) {
      return { ok: false, error: 'Username must be 1-40 characters (any language, script, letters, numbers, or symbols).' };
    }
    return { ok: true, username };
  }

  isUsernameTaken(username: string, excludeUserId?: string): boolean {
    const u = String(username || '').trim().toLowerCase();
    if (!u) return false;
    if (this.users.some(x => x.id !== excludeUserId && String(x.username || '').trim().toLowerCase() === u)) return true;
    const acc = this.accounts.get(u) || this.accounts.get(String(username || '').trim());
    if (acc && acc.userId !== excludeUserId) return true;
    return false;
  }

  getAvatarStorageDir(userId: string): string {
    const dir = path.join(AVATARS_DIR, userId);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  clearCustomAvatarFiles(userId: string) {
    try {
      const dir = path.join(AVATARS_DIR, userId);
      if (!fs.existsSync(dir)) return;
      for (const f of fs.readdirSync(dir)) {
        if (/^av_[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(f)) {
          try { fs.unlinkSync(path.join(dir, f)); } catch {}
        }
      }
    } catch {}
  }

  // Update current or target user profile (safe fields only). Never trust client for id/permissions.
  updateProfile(data: any, userId?: string): User {
    const targetId = userId || this.currentUser?.id;
    if (!targetId) throw new Error('User not found.');
    const target = this.users.find(u => u.id === targetId);
    if (!target) throw new Error('User not found.');

    if (data && typeof data === 'object') {
      // display name
      if (Object.prototype.hasOwnProperty.call(data, 'displayName')) {
        const dn = String(data.displayName ?? '').trim();
        if (!dn) throw new Error('Display name cannot be empty.');
        if (dn.length > 40) throw new Error('Display name is too long (max 40).');
        target.displayName = dn;
      }
      // bio
      if (Object.prototype.hasOwnProperty.call(data, 'bio')) {
        const bio = String(data.bio ?? '').trim();
        if (bio.length > 300) throw new Error('Bio is too long (max 300).');
        target.bio = bio;
      }
      // username (unique, server-validated — universal Unicode support)
      if (Object.prototype.hasOwnProperty.call(data, 'username') && data.username !== undefined && data.username !== null) {
        const v = this.validateUsername(String(data.username));
        if (!v.ok) throw new Error(v.error);
        const oldRaw = String(target.username || '').trim();
        const oldLower = oldRaw.toLowerCase();
        const nextLower = v.username.toLowerCase();
        if (nextLower !== oldLower) {
          if (this.isUsernameTaken(v.username, target.id)) throw new Error('Username is already taken.');
        }
        if (v.username !== oldRaw) {
          const acc = this.accounts.get(target.id) || (oldLower ? this.accounts.get(oldLower) : undefined) || (oldRaw ? this.accounts.get(oldRaw) : undefined);
          if (acc) {
            if (oldRaw && this.accounts.get(oldRaw)?.userId === target.id) this.accounts.delete(oldRaw);
            if (oldLower && this.accounts.get(oldLower)?.userId === target.id) this.accounts.delete(oldLower);
            this.accounts.set(v.username, acc);
            this.accounts.set(nextLower, acc);
            this.accounts.set(target.id, acc);
          }
          target.username = v.username;
        }
      }
      // location merge (existing behavior) but do not allow id/ownership changes
      if (data.location && typeof data.location === 'object') {
        const loc = { ...target.location, ...data.location };
        // never trust arbitrary coords unless resolved
        if (data.location.cityName || data.location.countryCode) {
          const coords = resolveCoordinates(loc.countryCode, loc.cityName);
          loc.lat = coords.lat;
          loc.lng = coords.lng;
        }
        target.location = loc;
      }
      // Explicitly ignore immutable/sensitive fields from client: id, email, phone, linkedIdentities, friendIds, blockedUserIds, verified, joinedAt, followers/following/tips, isOnline/lastActiveAt managed by server, etc.
      if (Object.prototype.hasOwnProperty.call(data, 'avatar') && typeof data.avatar === 'string') {
        // allow server/internal callers to set avatar URL; basic guard
        const av = data.avatar.trim();
        if (av) target.avatar = av;
      }
    }

    this.propagateUserProfile(target.id);
    if (this.currentUser?.id === target.id) this.currentUser = target;
    this.saveToDisk();
    return target;
  }

  propagateUserProfile(userId: string) {
    const u = this.users.find(x => x.id === userId);
    if (!u) return;
    // update message sender snapshots
    for (const m of this.messages) {
      if (m.senderId === userId) {
        m.senderName = u.displayName;
        m.senderAvatar = u.avatar;
        (m as any).senderCountry = u.location?.countryCode || (m as any).senderCountry;
      }
    }
    // update direct conversation snapshots
    for (const c of this.conversations) {
      if (c.type === 'direct' && Array.isArray(c.participantIds) && c.participantIds.includes(userId)) {
        // otherUser/name/isOnline are viewer-relative in getConversationsForUser; keep base updated where safe
        if (c.otherUser && c.otherUser.id === userId) {
          c.otherUser = { ...c.otherUser, id: u.id, username: u.username, displayName: u.displayName, avatar: u.avatar, bio: u.bio, location: u.location, isOnline: (u as any).isOnline, lastActiveAt: (u as any).lastActiveAt, verified: u.verified, joinedAt: u.joinedAt } as any;
          c.name = u.displayName;
          c.isOnline = (u as any).isOnline;
        }
      }
    }
  }


  // -------------------------------------------------------------------------
  // EARTH ONE native sequential identity (00001 for Boss, 00002, 00003...) & account status
  // -------------------------------------------------------------------------
  private normalizeEarthId(value: any): string | null {
    if (typeof value !== 'string') return null;
    const v = value.trim();
    if (/^\d{5,}$/.test(v)) {
      const n = parseInt(v, 10);
      if (Number.isFinite(n) && n >= 1) return formatMemberNumber(n);
    }
    return null;
  }

  private earthSequenceFromId(earthId: string): number | null {
    const m = /^(\d{5,})$/.exec(String(earthId || '').trim());
    if (!m) return null;
    const n = parseInt(m[1], 10);
    return Number.isFinite(n) && n >= 1 ? n : null;
  }

  getAccountStatus(user: any): 'active' | 'suspended' | 'restricted' | 'deleted' {
    const s = user?.accountStatus;
    if (s === 'active' || s === 'suspended' || s === 'restricted' || s === 'deleted') return s;
    return 'active';
  }

  isAccountUsable(user: any): boolean {
    return this.getAccountStatus(user) === 'active' || this.getAccountStatus(user) === 'restricted';
  }

  canLoginAccount(user: any): boolean {
    return this.getAccountStatus(user) === 'active';
  }

  private rebuildEarthIdIndex() {
    // Boss 不占编号；会员编号从 00001 开始（00001/00002 为固定定制账号）。
    let maxSeq = 0;
    const used = new Set<string>();
    for (const u of this.users) {
      if (isBossUser(u)) {
        (u as any).earthId = undefined;
        (u as any).memberNumber = undefined;
        if (u.id) delete this.earthIdMap[u.id];
        continue;
      }
      const eid = this.normalizeEarthId((u as any).memberNumber || (u as any).earthId);
      if (eid && !used.has(eid)) {
        (u as any).earthId = eid;
        (u as any).memberNumber = eid;
        const seq = this.earthSequenceFromId(eid);
        if (seq != null && seq > maxSeq) maxSeq = seq;
        used.add(eid);
        if (u.id) this.earthIdMap[u.id] = eid;
      } else {
        (u as any).earthId = undefined;
        (u as any).memberNumber = undefined;
      }
    }
    if (this.earthIdMap && typeof this.earthIdMap === 'object') {
      for (const [uid, val] of Object.entries(this.earthIdMap)) {
        const eid = this.normalizeEarthId(val);
        if (!eid || used.has(eid)) continue;
        const u = this.users.find(x => x.id === uid);
        if (u && !isBossUser(u) && !(u as any).earthId) {
          (u as any).earthId = eid;
          (u as any).memberNumber = eid;
          used.add(eid);
          const seq = this.earthSequenceFromId(eid);
          if (seq != null && seq > maxSeq) maxSeq = seq;
        }
      }
    }
    const baseNext = Number.isFinite(this.nextEarthSequence) && this.nextEarthSequence < 100000 ? this.nextEarthSequence : 1;
    this.nextEarthSequence = Math.max(baseNext, maxSeq + 1, 1);
    this.applyPermanentMemberships();
  }

  // 固定账号（00001/00002）：用户与所绑钥匙码的到期时间统一置为永久。
  private applyPermanentMemberships() {
    for (const u of this.users) {
      if (isPermanentUserRecord(u)) {
        (u as any).accessExpiresAt = PERMANENT_EXPIRES_AT;
      }
    }
    for (const k of this.accessKeys) {
      const boundUser = k.boundUserId ? this.users.find(x => x.id === k.boundUserId) : null;
      if (isPermanentKeyRecord(k) || (boundUser && isPermanentUserRecord(boundUser))) {
        k.expiresAt = PERMANENT_EXPIRES_AT;
        if (!k.boundMemberNumber && boundUser) {
          k.boundMemberNumber = (boundUser as any).memberNumber || (boundUser as any).earthId;
        }
      }
    }
  }

  // 固定账号配置：Boss 后台填写的设置优先（存服务器数据文件），未填时读取环境变量（忽略单字符占位符）。
  fixedAccountConfig() {
    const env = fixedAccountEnv();
    const st = this.fixedAccountSettings;
    const validCode = (raw: string) => {
      const s = String(raw || '').trim();
      return normalizeKeyCode(s).length >= 4 ? s : '';
    };
    const validPw = (raw: string) => {
      const s = String(raw || '').trim();
      return s.length >= 4 ? s : '';
    };
    const validWelcomes = (arr: string[]) => arr.filter((p) => p.length >= 2);
    const stW1 = validWelcomes(splitEnvPhrases(st.welcome1));
    const stW2 = validWelcomes(splitEnvPhrases(st.welcome2));
    const envW1 = validWelcomes(env.welcome1);
    const envW2 = validWelcomes(env.welcome2);
    return {
      code1: validCode(st.code1) || validCode(env.code1),
      code2: validCode(st.code2) || validCode(env.code2),
      password: validPw(st.password) || validPw(env.password),
      welcome1: stW1.length ? stW1 : envW1,
      welcome2: stW2.length ? stW2 : envW2,
    };
  }

  getFixedAccountSettings() {
    return { ...this.fixedAccountSettings };
  }

  setFixedAccountSettings(partial: Partial<{ code1: string; code2: string; password: string; welcome1: string; welcome2: string }>) {
    const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
    const next = { ...this.fixedAccountSettings };
    const c1 = clean(partial.code1, 64); if (c1 !== undefined) next.code1 = c1;
    const c2 = clean(partial.code2, 64); if (c2 !== undefined) next.code2 = c2;
    const pw = clean(partial.password, 64); if (pw !== undefined) next.password = pw;
    const w1 = clean(partial.welcome1, 600); if (w1 !== undefined) next.welcome1 = w1;
    const w2 = clean(partial.welcome2, 600); if (w2 !== undefined) next.welcome2 = w2;
    this.fixedAccountSettings = next;
    this.persist();
    this.ensureFixedAccounts();
    return this.getFixedAccountSettings();
  }

  fishVoiceConfig() {
    return {
      apiKey: (process.env.FISH_API_KEY || '').trim() || this.fishVoiceSettings.apiKey.trim(),
      // 默认用 Fish 公共「浑厚男声」（用户 2026-11-26 选定，替代其克隆声音）；后台填了别的 ID 则用填的
      voiceId: (process.env.FISH_VOICE_ID || '').trim() || this.fishVoiceSettings.voiceId.trim() || '2db45fd24a3c4262b21c69a77945cf7f',
    };
  }

  getFishVoiceSettingsMasked() {
    return { hasApiKey: Boolean(this.fishVoiceConfig().apiKey), voiceId: this.fishVoiceSettings.voiceId };
  }

  openrouterConfig() {
    return {
      apiKey: (process.env.OPENROUTER_API_KEY || '').trim() || this.openrouterSettings.apiKey.trim(),
      enabled: this.openrouterSettings.enabled !== false,
    };
  }

  getOpenrouterSettingsMasked() {
    return { hasApiKey: Boolean(this.openrouterConfig().apiKey), enabled: this.openrouterSettings.enabled !== false };
  }

  getPaySettings() {
    return { hasQr: Boolean(this.paySettings.qrDataUrl) };
  }

  setPaySettings(partial: Partial<{ qrDataUrl: string }>) {
    if (typeof partial.qrDataUrl === 'string') {
      const v = partial.qrDataUrl.trim();
      if (v && !v.startsWith('data:image/')) throw new Error('收款码图片格式不正确。');
      this.paySettings = { qrDataUrl: v.slice(0, 2_000_000) };
    }
    this.persist();
    return this.getPaySettings();
  }

  setOpenrouterSettings(partial: Partial<{ apiKey: string; enabled: boolean }>) {
    const next = { ...this.openrouterSettings };
    if (typeof partial.apiKey === 'string' && partial.apiKey.trim()) next.apiKey = partial.apiKey.trim().slice(0, 256);
    if (typeof partial.enabled === 'boolean') next.enabled = partial.enabled;
    this.openrouterSettings = next;
    this.persist();
    return this.getOpenrouterSettingsMasked();
  }

  googleOAuthConfig() {
    return {
      clientId: (process.env.GOOGLE_CLIENT_ID || '').trim() || this.googleOAuthSettings.clientId.trim(),
      clientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim() || this.googleOAuthSettings.clientSecret.trim(),
    };
  }

  getGoogleOAuthSettingsMasked() {
    const cfg = this.googleOAuthConfig();
    return {
      clientId: cfg.clientId,
      hasClientSecret: Boolean(cfg.clientSecret),
      configured: Boolean(cfg.clientId && cfg.clientSecret),
    };
  }

  setGoogleOAuthSettings(partial: Partial<{ clientId: string; clientSecret: string }>) {
    const next = { ...this.googleOAuthSettings };
    if (typeof partial.clientId === 'string' && partial.clientId.trim()) next.clientId = partial.clientId.trim().slice(0, 256);
    if (typeof partial.clientSecret === 'string' && partial.clientSecret.trim()) next.clientSecret = partial.clientSecret.trim().slice(0, 256);
    this.googleOAuthSettings = next;
    this.persist();
    return this.getGoogleOAuthSettingsMasked();
  }

  mailConfig() {
    return {
      smtpUser: (process.env.SMTP_USER || '').trim() || this.mailSettings.smtpUser.trim(),
      smtpPass: (process.env.SMTP_PASS || '').trim() || this.mailSettings.smtpPass.trim(),
    };
  }

  getMailSettingsMasked() {
    const cfg = this.mailConfig();
    return {
      smtpUser: cfg.smtpUser,
      hasSmtpPass: Boolean(cfg.smtpPass),
      configured: Boolean(cfg.smtpUser && cfg.smtpPass),
    };
  }

  setMailSettings(partial: Partial<{ smtpUser: string; smtpPass: string }>) {
    const next = { ...this.mailSettings };
    if (typeof partial.smtpUser === 'string' && partial.smtpUser.trim()) next.smtpUser = partial.smtpUser.trim().slice(0, 256);
    if (typeof partial.smtpPass === 'string' && partial.smtpPass.trim()) next.smtpPass = partial.smtpPass.trim().slice(0, 256);
    this.mailSettings = next;
    this.persist();
    return this.getMailSettingsMasked();
  }

  livekitConfig() {
    return {
      url: this.livekitSettings.url.trim() || (process.env.LIVEKIT_PUBLIC_URL || process.env.LIVEKIT_URL || process.env.LIVEKIT_WS_URL || '').trim(),
      apiKey: this.livekitSettings.apiKey.trim() || (process.env.LIVEKIT_API_KEY || '').trim(),
      apiSecret: this.livekitSettings.apiSecret.trim() || (process.env.LIVEKIT_API_SECRET || '').trim(),
    };
  }

  // 接口返回一律打码：只回 URL 和「是否已保存」，API Key / Secret 绝不下发前端
  getLivekitSettingsMasked() {
    const cfg = this.livekitConfig();
    return {
      url: cfg.url,
      hasApiKey: Boolean(cfg.apiKey),
      hasApiSecret: Boolean(cfg.apiSecret),
      configured: Boolean(cfg.url && cfg.apiKey && cfg.apiSecret),
    };
  }

  setLivekitSettings(partial: Partial<{ url: string; apiKey: string; apiSecret: string }>) {
    const next = { ...this.livekitSettings };
    if (typeof partial.url === 'string' && partial.url.trim()) next.url = partial.url.trim().slice(0, 512);
    if (typeof partial.apiKey === 'string' && partial.apiKey.trim()) next.apiKey = partial.apiKey.trim().slice(0, 256);
    if (typeof partial.apiSecret === 'string' && partial.apiSecret.trim()) next.apiSecret = partial.apiSecret.trim().slice(0, 256);
    this.livekitSettings = next;
    this.persist();
    return this.getLivekitSettingsMasked();
  }

  vpsAgentConfig() {
    return {
      url: this.vpsAgentSettings.url.trim() || (process.env.ONE_AGENT_VPS_AGENT_URL || '').trim(),
      secret: this.vpsAgentSettings.secret.trim() || (process.env.ONE_AGENT_VPS_AGENT_SECRET || '').trim(),
    };
  }

  // 接口返回一律打码：只回 URL 和「是否已保存」，密钥绝不下发前端
  getVpsAgentSettingsMasked() {
    const cfg = this.vpsAgentConfig();
    return {
      url: cfg.url,
      hasSecret: Boolean(cfg.secret),
      configured: Boolean(cfg.url && cfg.secret),
    };
  }

  setVpsAgentSettings(partial: Partial<{ url: string; secret: string }>) {
    const next = { ...this.vpsAgentSettings };
    if (typeof partial.url === 'string' && partial.url.trim()) next.url = partial.url.trim().slice(0, 512);
    if (typeof partial.secret === 'string' && partial.secret.trim()) next.secret = partial.secret.trim().slice(0, 256);
    this.vpsAgentSettings = next;
    this.persist();
    return this.getVpsAgentSettingsMasked();
  }

  // 搜剧目录 TMDB：后台表单优先，表单为空时用环境变量 TMDB_API_KEY
  tmdbApiKey(): string {
    return this.tmdbSettings.apiKey.trim() || (process.env.TMDB_API_KEY || '').trim();
  }

  // 接口返回一律打码：只回「是否已保存/已生效」，密钥绝不下发前端
  getTmdbSettingsMasked() {
    const key = this.tmdbApiKey();
    return {
      hasApiKey: Boolean(key),
      configured: Boolean(key),
    };
  }

  wechatPublishConfig() {
    return {
      appId: this.wechatPublishSettings.appId.trim() || (process.env.WECHAT_APP_ID || '').trim(),
      appSecret: this.wechatPublishSettings.appSecret.trim() || (process.env.WECHAT_APP_SECRET || '').trim(),
      enabled: this.wechatPublishSettings.enabled === true,
      thumbMediaId: this.wechatPublishSettings.thumbMediaId.trim(),
    };
  }
  getWechatPublishSettingsMasked() {
    const c = this.wechatPublishConfig();
    return { hasAppId: Boolean(c.appId), hasAppSecret: Boolean(c.appSecret), enabled: c.enabled, hasThumb: Boolean(c.thumbMediaId), lastSlot: this.wechatPublishSettings.lastSlot, configured: Boolean(c.appId && c.appSecret) };
  }
  setWechatPublishSettings(partial: Partial<{ appId: string; appSecret: string; enabled: boolean; thumbMediaId: string; lastSlot: string }>) {
    const next = { ...this.wechatPublishSettings };
    if (typeof partial.appId === 'string' && partial.appId.trim()) next.appId = partial.appId.trim().slice(0, 128);
    if (typeof partial.appSecret === 'string' && partial.appSecret.trim()) next.appSecret = partial.appSecret.trim().slice(0, 256);
    if (typeof partial.thumbMediaId === 'string' && partial.thumbMediaId.trim()) next.thumbMediaId = partial.thumbMediaId.trim().slice(0, 256);
    if (typeof partial.lastSlot === 'string') next.lastSlot = partial.lastSlot.slice(0, 32);
    if (typeof partial.enabled === 'boolean') next.enabled = partial.enabled;
    this.wechatPublishSettings = next;
    this.persist();
    return this.getWechatPublishSettingsMasked();
  }

  setTmdbSettings(partial: Partial<{ apiKey: string }>) {
    const next = { ...this.tmdbSettings };
    if (typeof partial.apiKey === 'string' && partial.apiKey.trim()) next.apiKey = partial.apiKey.trim().slice(0, 512);
    this.tmdbSettings = next;
    this.persist();
    return this.getTmdbSettingsMasked();
  }

  // 火灾热点 NASA FIRMS：后台表单优先，表单为空时用环境变量 ONE_FIRMS_MAP_KEY
  firmsMapKey(): string {
    return this.firmsSettings.mapKey.trim() || (process.env.ONE_FIRMS_MAP_KEY || '').trim();
  }

  getFirmsSettingsMasked() {
    const key = this.firmsMapKey();
    return {
      hasMapKey: Boolean(key),
      configured: Boolean(key),
    };
  }

  setFirmsSettings(partial: Partial<{ mapKey: string }>) {
    const next = { ...this.firmsSettings };
    if (typeof partial.mapKey === 'string' && partial.mapKey.trim()) next.mapKey = partial.mapKey.trim().slice(0, 512);
    this.firmsSettings = next;
    this.persist();
    return this.getFirmsSettingsMasked();
  }

  // OMDb 评分：后台表单优先，表单为空时用环境变量 OMDB_API_KEY
  omdbApiKey(): string {
    return this.omdbSettings.apiKey.trim() || (process.env.OMDB_API_KEY || '').trim();
  }

  getOmdbSettingsMasked() {
    const key = this.omdbApiKey();
    return {
      hasApiKey: Boolean(key),
      configured: Boolean(key),
    };
  }

  setOmdbSettings(partial: Partial<{ apiKey: string }>) {
    const next = { ...this.omdbSettings };
    if (typeof partial.apiKey === 'string' && partial.apiKey.trim()) next.apiKey = partial.apiKey.trim().slice(0, 512);
    this.omdbSettings = next;
    this.persist();
    return this.getOmdbSettingsMasked();
  }

  // GitHub 只读 token（里程碑⑤）：后台表单优先，表单为空时用环境变量 GITHUB_TOKEN；无 token 时 github_read 走公开 API 低限额
  githubToken(): string {
    return this.githubSettings.token.trim() || (process.env.GITHUB_TOKEN || '').trim();
  }

  // 接口返回一律打码：只回「是否已保存」，token 绝不下发前端
  getGithubSettingsMasked() {
    const token = this.githubToken();
    return {
      hasToken: Boolean(token),
      configured: Boolean(token),
    };
  }

  setGithubSettings(partial: Partial<{ token: string }>) {
    const next = { ...this.githubSettings };
    if (typeof partial.token === 'string' && partial.token.trim()) next.token = partial.token.trim().slice(0, 512);
    this.githubSettings = next;
    this.persist();
    return this.getGithubSettingsMasked();
  }

  // Cloudflare 生图凭据：Boss 后台表单优先，表单为空时用环境变量；两者都空 = 未配置，该节点不启用
  cloudflareImageCreds(): { apiToken: string; accountId: string } {
    return {
      apiToken: this.cloudflareImageSettings.apiToken.trim() || (process.env.CLOUDFLARE_API_TOKEN || '').trim(),
      accountId: this.cloudflareImageSettings.accountId.trim() || (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim(),
    };
  }

  // 接口返回一律打码：只回「是否已保存」，token 与 accountId 绝不下发前端
  getCloudflareImageSettingsMasked() {
    const creds = this.cloudflareImageCreds();
    return {
      hasApiToken: Boolean(creds.apiToken),
      hasAccountId: Boolean(creds.accountId),
      configured: Boolean(creds.apiToken && creds.accountId),
    };
  }

  setCloudflareImageSettings(partial: Partial<{ apiToken: string; accountId: string }>) {
    const next = { ...this.cloudflareImageSettings };
    if (typeof partial.apiToken === 'string' && partial.apiToken.trim()) next.apiToken = partial.apiToken.trim().slice(0, 512);
    if (typeof partial.accountId === 'string' && partial.accountId.trim()) next.accountId = partial.accountId.trim().slice(0, 128);
    this.cloudflareImageSettings = next;
    this.persist();
    return this.getCloudflareImageSettingsMasked();
  }

  // Boss 登录标识：接口只回打码值与来源；轮换只改标识，密码与当前会话不受影响
  getBossLoginSettingsMasked() {
    const accountId = bossAccountId();
    const email = bossEmail();
    return {
      accountIdMasked: maskBossIdentifier(accountId),
      emailMasked: maskBossIdentifier(email),
      hasAccountId: Boolean(accountId),
      hasEmail: Boolean(email),
      configured: Boolean(accountId && email),
      source: this.bossIdentitySource,
    };
  }

  setBossLoginSettings(partial: Partial<{ accountId: string; email: string }>) {
    const nextAccountId =
      typeof partial.accountId === 'string' && partial.accountId.trim()
        ? partial.accountId.trim().slice(0, 64)
        : bossAccountId();
    const nextEmail =
      typeof partial.email === 'string' && partial.email.trim()
        ? partial.email.trim().toLowerCase().slice(0, 128)
        : bossEmail();
    if (!/^[A-Za-z0-9_.\-]{4,64}$/.test(nextAccountId)) {
      throw new Error('登录账号需为 4-64 位字母、数字或 ._-');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      throw new Error('登录邮箱格式不正确');
    }
    const clash = this.users.find(
      (u: any) => u.id !== BOSS_USER_ID && String(u.email || '').trim().toLowerCase() === nextEmail
    );
    if (clash) {
      throw new Error('该邮箱已被其他账号使用');
    }
    const oldAccountId = bossAccountId();
    const oldEmail = bossEmail();
    this.bossLoginSettings = { accountId: nextAccountId, email: nextEmail };
    setBossIdentity(nextAccountId, nextEmail);
    this.bossIdentitySource = 'settings';
    const boss = this.users.find((u: any) => u.id === BOSS_USER_ID);
    if (boss) boss.email = nextEmail;
    const acc =
      this.accounts.get(BOSS_USER_ID) ||
      (oldEmail ? this.accounts.get(oldEmail) : undefined) ||
      (oldAccountId ? this.accounts.get(oldAccountId) : undefined);
    if (acc) {
      acc.userId = BOSS_USER_ID;
      acc.email = nextEmail;
      if (oldEmail && oldEmail !== nextEmail) this.accounts.delete(oldEmail);
      if (oldAccountId && oldAccountId !== nextAccountId) this.accounts.delete(oldAccountId);
      this.accounts.set(BOSS_USER_ID, acc);
      this.accounts.set(nextEmail, acc);
      this.accounts.set(nextAccountId, acc);
    }
    this.persist();
    return this.getBossLoginSettingsMasked();
  }

  // AI 伙伴自换形象：只记录生成图文件名（页面显示接入前不生效，工具回包会如实说明）
  setCompanionAvatar(uid: string, fileName: string) {
    const key = String(uid || '').slice(0, 128);
    if (!key || !fileName) return null;
    const entry = { fileName: String(fileName).slice(0, 256), updatedAt: new Date().toISOString() };
    this.companionAvatarSettings = { ...this.companionAvatarSettings, [key]: entry };
    this.persist();
    return entry;
  }

  getCompanionAvatar(uid: string) {
    return this.companionAvatarSettings[String(uid || '').slice(0, 128)] || null;
  }

  // 影视收藏：按登录用户隔离，夫妻固定账号与普通会员各自独立、互不可见
  listVideoFavorites(userId: string): VideoFavorite[] {
    return this.videoFavorites
      .filter((f) => f.userId === userId)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  addVideoFavorite(
    userId: string,
    item: { mediaType: 'movie' | 'tv'; tmdbId: number; title: string; originalTitle?: string; year?: string; posterUrl?: string | null; rating?: number }
  ): VideoFavorite {
    const mediaType = item.mediaType === 'tv' ? 'tv' : 'movie';
    const tmdbId = Number(item.tmdbId || 0);
    const existing = this.videoFavorites.find((f) => f.userId === userId && f.mediaType === mediaType && f.tmdbId === tmdbId);
    if (existing) return existing;
    const fav: VideoFavorite = {
      id: `vfav_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      userId,
      mediaType,
      tmdbId,
      title: String(item.title || '').slice(0, 200),
      originalTitle: String(item.originalTitle || '').slice(0, 200),
      year: String(item.year || '').slice(0, 8),
      posterUrl: item.posterUrl ? String(item.posterUrl).slice(0, 512) : null,
      rating: Math.round(Number(item.rating || 0) * 10) / 10,
      createdAt: new Date().toISOString(),
    };
    this.videoFavorites.unshift(fav);
    this.persist();
    return fav;
  }

  removeVideoFavorite(userId: string, mediaType: 'movie' | 'tv', tmdbId: number): boolean {
    const before = this.videoFavorites.length;
    this.videoFavorites = this.videoFavorites.filter(
      (f) => !(f.userId === userId && f.mediaType === mediaType && f.tmdbId === Number(tmdbId || 0))
    );
    if (this.videoFavorites.length === before) return false;
    this.persist();
    return true;
  }

  // 邮箱验证码登录：只允许已绑定并验证过邮箱的账号（账号仍由钥匙码开通，邮箱只是登录方式）
  loginWithVerifiedEmail(email: string): { user: User; token: string } {
    const e = email.trim().toLowerCase();
    const user = this.findUserByEmail(e);
    if (!user) throw new Error('EMAIL_NOT_BOUND');
    if (!(user as any).emailVerified) throw new Error('EMAIL_NOT_VERIFIED');
    if (!this.canLoginAccount(user)) throw new Error('Account is not available.');
    const exp = (user as any).accessExpiresAt;
    if (exp && exp !== PERMANENT_EXPIRES_AT && Date.parse(exp) <= Date.now()) throw new Error('ACCESS_EXPIRED');
    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(token, user.id);
    user.isOnline = true; (user as any).lastActiveAt = new Date().toISOString();
    this.currentUser = user; this.saveToDisk();
    return { user, token };
  }

  setFishVoiceSettings(partial: Partial<{ apiKey: string; voiceId: string }>) {
    const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
    const next = { ...this.fishVoiceSettings };
    const k = clean(partial.apiKey, 256); if (k) next.apiKey = k;
    const v = clean(partial.voiceId, 128); if (v !== undefined) next.voiceId = v;
    this.fishVoiceSettings = next;
    this.persist();
    return this.getFishVoiceSettingsMasked();
  }

  getFixedPortalHashes(): { c1: string | null; c2: string | null } {
    const cfg = this.fixedAccountConfig();
    const n1 = normalizeKeyCode(cfg.code1);
    const n2 = normalizeKeyCode(cfg.code2);
    return {
      c1: n1.length >= 4 ? fnv1aHex(n1) : null,
      c2: n2.length >= 4 ? fnv1aHex(n2) : null,
    };
  }

  // 固定账号种子：解锁码来自环境变量或 Boss 后台设置，未配置则不创建。001=晓晓（用户），002=成成（妻子）。
  private ensureFixedAccounts() {
    const env = this.fixedAccountConfig();
    const specs = [
      { code: env.code1, memberNumber: '00001', welcome: env.welcome1.length ? env.welcome1 : DEFAULT_FIXED1_WELCOME, note: '固定账号 001' },
      { code: env.code2, memberNumber: '00002', welcome: env.welcome2.length ? env.welcome2 : DEFAULT_FIXED2_WELCOME, note: '固定账号 002' },
    ];
    let changed = false;
    const shouldRequirePassword = Boolean(env.password);
    for (const spec of specs) {
      if (!spec.code) continue;
      let key = this.accessKeys.find(k => k.fixedMemberNumber === spec.memberNumber)
        || this.accessKeys.find(k => !k.fixedMemberNumber && normalizeKeyCode(k.code) === normalizeKeyCode(spec.code));
      if (key && normalizeKeyCode(key.code) !== normalizeKeyCode(spec.code)) {
        key.code = spec.code;
        changed = true;
      }
      if (!key) {
        key = {
          id: `key_fixed_${spec.memberNumber}`,
          code: spec.code,
          duration: '1y',
          durationDays: 365,
          durationLabel: '永久',
          note: spec.note,
          createdAt: new Date().toISOString(),
          createdBy: BOSS_USER_ID,
          usageCount: 0,
          deviceSwitchCount: 0,
        } as AccessKeyRecord;
        this.accessKeys.unshift(key);
        changed = true;
      }
      if (key.fixedMemberNumber !== spec.memberNumber) { key.fixedMemberNumber = spec.memberNumber; changed = true; }
      if (Boolean(key.requiresPassword) !== shouldRequirePassword) { key.requiresPassword = shouldRequirePassword; changed = true; }
      if (key.deviceLockedAt) { key.deviceLockedAt = undefined; key.deviceLockReason = undefined; changed = true; }
      if (key.expiresAt !== PERMANENT_EXPIRES_AT) { key.expiresAt = PERMANENT_EXPIRES_AT; changed = true; }
      if (key.durationLabel !== '永久') { key.durationLabel = '永久'; changed = true; }
      const welcomeJson = JSON.stringify(spec.welcome);
      if (JSON.stringify(key.welcomePhrases || []) !== welcomeJson) { key.welcomePhrases = spec.welcome; changed = true; }
      const existing = this.users.find(u => !isBossUser(u) && this.normalizeEarthId((u as any).memberNumber || (u as any).earthId) === spec.memberNumber);
      if (existing && key.boundUserId !== existing.id) {
        key.boundUserId = existing.id;
        key.boundMemberNumber = spec.memberNumber;
        (existing as any).accessKeyId = key.id;
        (existing as any).accessExpiresAt = PERMANENT_EXPIRES_AT;
        changed = true;
      }
    }
    if (changed) this.persist();
  }

  getFirstRegisteredUserId(): string | null {
    const real = this.users.filter((u) => !String(u.id || '').startsWith('seed_'));
    const pool = real.length > 0 ? real : this.users;
    if (pool.length === 0) return null;
    const sorted = [...pool].sort((a, b) => {
      const ta = new Date((a as any).joinedAt || 0).getTime();
      const tb = new Date((b as any).joinedAt || 0).getTime();
      if (ta !== tb) return ta - tb;
      return String(a.id).localeCompare(String(b.id));
    });
    return sorted[0]?.id || null;
  }

  /** Deterministic, idempotent sequential assignment: Boss = 00001, members = 00002, 00003... */
  ensureEarthIdsForAll(opts?: { persist?: boolean; backupPath?: string }) {
    const persist = !!opts?.persist;
    const backupPath = opts?.backupPath;
    const before = JSON.stringify({ map: this.earthIdMap, next: this.nextEarthSequence, ids: this.users.map(u => ({ id: u.id, earthId: (u as any).earthId, memberNumber: (u as any).memberNumber })) });
    this.rebuildEarthIdIndex();
    const used = new Set<string>([
      ...(this.users.map(u => this.normalizeEarthId((u as any).memberNumber || (u as any).earthId)).filter(Boolean) as string[]),
    ]);
    const missing = this.users.filter(u => !isBossUser(u) && !this.normalizeEarthId((u as any).memberNumber || (u as any).earthId));
    missing.sort((a, b) => {
      const ta = new Date((a as any).joinedAt || 0).getTime();
      const tb = new Date((b as any).joinedAt || 0).getTime();
      if (ta !== tb) return ta - tb;
      return String(a.id).localeCompare(String(b.id));
    });
    let seq = Math.max(1, this.nextEarthSequence < 100000 ? this.nextEarthSequence : 1);
    const assigned: Array<{ id: string; earthId: string }> = [];
    for (const u of missing) {
      let eid = formatMemberNumber(seq++);
      while (used.has(eid) || PERMANENT_MEMBER_NUMBERS.has(eid)) eid = formatMemberNumber(seq++);
      (u as any).earthId = eid;
      (u as any).memberNumber = eid;
      used.add(eid);
      this.earthIdMap[u.id] = eid;
      assigned.push({ id: u.id, earthId: eid });
    }
    this.nextEarthSequence = Math.max(1, seq);
    for (const u of this.users) {
      if (isBossUser(u)) {
        (u as any).earthId = undefined;
        (u as any).memberNumber = undefined;
        if (u.id) delete this.earthIdMap[u.id];
        continue;
      }
      const eid = this.normalizeEarthId((u as any).memberNumber || (u as any).earthId);
      if (eid) {
        (u as any).earthId = eid;
        (u as any).memberNumber = eid;
        this.earthIdMap[u.id] = eid;
      }
    }
    for (const k of this.accessKeys) {
      if (k.boundUserId) {
        const bu = this.users.find(u => u.id === k.boundUserId);
        if (bu && (bu as any).memberNumber) {
          k.boundMemberNumber = (bu as any).memberNumber;
        }
      }
    }
    const after = JSON.stringify({ map: this.earthIdMap, next: this.nextEarthSequence, ids: this.users.map(u => ({ id: u.id, earthId: (u as any).earthId, memberNumber: (u as any).memberNumber })) });
    const changed = before !== after;
    if (changed && persist) {
      if (backupPath) {
        try {
          const dir = path.dirname(backupPath);
          fs.mkdirSync(dir, { recursive: true });
          if (fs.existsSync(DATA_FILE)) fs.copyFileSync(DATA_FILE, backupPath);
        } catch (e) {
          throw new Error(`Backup failed: ${(e as any)?.message || e}`);
        }
      }
      this.saveToDisk();
    }
    return { changed, assignedCount: assigned.length, assigned, nextEarthSequence: this.nextEarthSequence };
  }

  /** Ensure defaults; sequential memberNumber/earthId assignment. */
  ensureAccountIdentityDefaults(opts?: { persist?: boolean; assignMissingEarthIds?: boolean; backupPath?: string }) {
    const persist = !!opts?.persist;
    const assignMissingEarthIds = opts?.assignMissingEarthIds !== false;
    let changed = false;
    for (const u of this.users) {
      const st = this.getAccountStatus(u);
      if ((u as any).accountStatus !== st) { (u as any).accountStatus = st; changed = true; }
    }
    this.rebuildEarthIdIndex();
    this.ensureFixedAccounts();
    let migration: any = { changed: false, assignedCount: 0 };
    if (assignMissingEarthIds) {
      migration = this.ensureEarthIdsForAll({ persist: false });
      if (migration.changed) changed = true;
    }
    if (this.currentUser?.id) {
      const cuId = this.currentUser.id;
      const cu = this.users.find(u => u.id === cuId);
      if (cu) {
        this.currentUser = {
          ...this.currentUser,
          earthId: (cu as any).earthId,
          memberNumber: (cu as any).memberNumber,
          accountStatus: this.getAccountStatus(cu),
        } as any;
      }
    }
    if (changed && persist) this.saveToDisk();
    return { changed, migration };
  }

  allocateEarthId(): string {
    this.rebuildEarthIdIndex();
    const used = new Set<string>([
      ...(this.users.map(u => this.normalizeEarthId((u as any).memberNumber || (u as any).earthId)).filter(Boolean) as string[]),
    ]);
    let seq = Math.max(1, this.nextEarthSequence < 100000 ? this.nextEarthSequence : 1);
    let eid = formatMemberNumber(seq++);
    while (used.has(eid) || PERMANENT_MEMBER_NUMBERS.has(eid)) eid = formatMemberNumber(seq++);
    this.nextEarthSequence = seq;
    return eid;
  }

  findUserByEarthId(earthId: string): User | null {
    const eid = this.normalizeEarthId(earthId);
    if (!eid) return null;
    return this.users.find(u => this.normalizeEarthId((u as any).memberNumber || (u as any).earthId) === eid) || null;
  }

  getPublicEarthProfile(userId: string) {
    const u = this.users.find(x => x.id === userId);
    if (!u) return null;
    const boss = isBossUser(u);
    const num = boss ? undefined : ((u as any).memberNumber || (u as any).earthId);
    return {
      id: boss ? BOSS_USER_ID : u.id,
      memberNumber: num,
      earthId: num,
      username: boss ? scrubBossSecret(u.username, BOSS_PUBLIC_LABEL) : scrubBossSecret(u.username, num || 'member'),
      displayName: boss ? scrubBossSecret(u.displayName, `EARTH ONE · ${BOSS_PUBLIC_LABEL}`) : scrubBossSecret(u.displayName, u.username),
      avatar: u.avatar,
      accountStatus: this.getAccountStatus(u),
      joinedAt: u.joinedAt,
      verified: !!u.verified,
    };
  }

  getAccountMe(userId: string) {
    const u = this.users.find(x => x.id === userId);
    if (!u) return null;
    const boss = isBossUser(u);
    const num = boss ? undefined : ((u as any).memberNumber || (u as any).earthId);
    const linked = Array.isArray(u.linkedIdentities) ? u.linkedIdentities.map(i => ({
      provider: i.provider,
      linked: !!i.providerUserId,
      displayName: i.displayName,
      email: i.provider === 'email' ? (boss ? undefined : i.email) : undefined,
      phone: i.provider === 'phone' ? i.phone : undefined,
      linkedAt: i.linkedAt,
    })) : [];
    return {
      id: u.id,
      memberNumber: num,
      earthId: num,
      username: boss ? scrubBossSecret(u.username, BOSS_PUBLIC_LABEL) : u.username,
      displayName: boss ? scrubBossSecret(u.displayName, `EARTH ONE · ${BOSS_PUBLIC_LABEL}`) : u.displayName,
      avatar: u.avatar,
      accountStatus: this.getAccountStatus(u),
      createdAt: u.joinedAt,
      joinedAt: u.joinedAt,
      email: boss ? undefined : u.email,
      phone: (u as any).phone,
      verified: !!u.verified,
      linkedIdentities: linked,
      hasCompletedOnboarding: !!u.hasCompletedOnboarding,
    };
  }

  getSelfProfileView(userId: string) {
    const u = this.users.find(x => x.id === userId);
    if (!u) return null;
    const boss = isBossUser(u);
    const num = boss ? undefined : ((u as any).memberNumber || (u as any).earthId);
    const acc = this.accounts.get(userId);
    const linked = Array.isArray(u.linkedIdentities) ? u.linkedIdentities.map(i => ({
      provider: i.provider,
      linked: !!i.providerUserId,
      displayName: i.displayName,
      email: i.provider === 'email' ? (boss ? undefined : i.email) : undefined,
      phone: i.provider === 'phone' ? i.phone : undefined,
      linkedAt: i.linkedAt,
    })) : [];
    return {
      id: u.id,
      memberNumber: num,
      earthId: num,
      username: boss ? scrubBossSecret(u.username, BOSS_PUBLIC_LABEL) : u.username,
      displayName: boss ? scrubBossSecret(u.displayName, `EARTH ONE · ${BOSS_PUBLIC_LABEL}`) : u.displayName,
      avatar: u.avatar,
      banner: u.banner,
      bio: scrubBossSecret(u.bio, ''),
      location: u.location,
      interests: u.interests || [],
      followersCount: u.followersCount,
      followingCount: u.followingCount,
      tipsReceived: u.tipsReceived,
      isOnline: !!(u as any).isOnline,
      lastActiveAt: (u as any).lastActiveAt,
      verified: !!u.verified,
      joinedAt: u.joinedAt,
      createdAt: u.joinedAt,
      accountStatus: this.getAccountStatus(u),
      email: boss ? undefined : u.email,
      phone: (u as any).phone,
      emailVerified: !!(u as any).emailVerified,
      phoneVerified: !!(u as any).phoneVerified,
      linkedIdentities: linked,
      hasPassword: !!acc,
      bindingStatus: {
        email: { bound: !!u.email, verified: !!(u as any).emailVerified, value: boss ? null : (u.email || null) },
        phone: { bound: !!(u as any).phone, verified: !!(u as any).phoneVerified, value: (u as any).phone || null },
        google: { bound: linked.some(i => i.provider === 'google') },
        wechat: { bound: linked.some(i => i.provider === 'wechat') },
      }
    };
  }
  isFixedCoupleUserId(userId: string): boolean {
    const u = this.users.find(x => x.id === userId);
    return isFixedCoupleUserRecord(u);
  }

  // 固定账号可见性：target 是 00001/00002 时，只有本人、对方（夫妻）、Boss 能看见。
  canViewerSeeFixedUser(viewerId: string | null | undefined, target: any): boolean {
    if (!isFixedCoupleUserRecord(target)) return true;
    if (!viewerId) return false;
    if (viewerId === target.id) return true;
    const viewer = this.users.find(x => x.id === viewerId);
    if (!viewer) return false;
    if (isBossUser(viewer)) return true;
    const targetNum = String(target.memberNumber || target.earthId || '').trim();
    const viewerNum = String((viewer as any).memberNumber || (viewer as any).earthId || '').trim();
    return !!viewerNum && fixedCouplePartnerNumber(targetNum) === viewerNum;
  }

  isHiddenFromViewer(viewerId: string | null | undefined, targetId: string): boolean {
    const target = this.users.find(x => x.id === targetId);
    if (!target) return false;
    return !this.canViewerSeeFixedUser(viewerId, target);
  }

  getPublicProfileView(viewerId: string, targetId: string) {
    const u = this.users.find(x => x.id === targetId);
    if (!u) return null;
    const isSelf = viewerId === targetId;
    if (isSelf) return this.getSelfProfileView(targetId);
    const boss = isBossUser(u);
    // 夫妻固定账号对普通会员完全隐藏：强制 restricted 且壳子不带真实身份信息。
    const hiddenFixed = !this.canViewerSeeFixedUser(viewerId, u);
    const num = boss ? undefined : ((u as any).memberNumber || (u as any).earthId);
    const safeUsername = boss ? scrubBossSecret(u.username, BOSS_PUBLIC_LABEL) : scrubBossSecret(u.username, num || 'member');
    const safeDisplayName = boss ? scrubBossSecret(u.displayName, `EARTH ONE · ${BOSS_PUBLIC_LABEL}`) : scrubBossSecret(u.displayName, safeUsername);
    const isFriend = this.getFriendIds(viewerId).includes(targetId);
    const blockedEither = (this.blockedBy[viewerId]||[]).includes(targetId) || (this.blockedBy[targetId]||[]).includes(viewerId);
    const priv = this.getPrivacySettings(targetId);
    const canView = !hiddenFixed && canViewProfileByPolicy(false, isFriend, blockedEither, priv);
    const pending = hiddenFixed ? null : (this.friendRequests.find(r => r.status==='pending' && ((r.fromUserId===viewerId && r.toUserId===targetId) || (r.fromUserId===targetId && r.toUserId===viewerId))) || null);
    if (!canView) {
      return {
        user: {
          id: boss ? BOSS_USER_ID : u.id,
          memberNumber: hiddenFixed ? undefined : num,
          earthId: hiddenFixed ? undefined : num,
          username: hiddenFixed ? 'member' : safeUsername,
          displayName: hiddenFixed ? '用户' : safeDisplayName,
          avatar: hiddenFixed ? '' : u.avatar,
          bio: '',
          isOnline: false,
          lastActiveAt: undefined,
          joinedAt: undefined,
          verified: hiddenFixed ? false : !!u.verified,
        },
        isSelf, isFriend: hiddenFixed ? false : isFriend, blocked: blockedEither, pendingRequest: pending, restricted: true,
      } as any;
    }
    const loc = u.location ? {
      countryCode: u.location.countryCode,
      countryName: u.location.countryName,
      cityName: u.location.cityName,
      isPublic: u.location.isPublic,
      lat: u.location.isPublic ? u.location.lat : 0,
      lng: u.location.isPublic ? u.location.lng : 0,
    } : null;
    return {
      user: {
        id: boss ? BOSS_USER_ID : u.id,
        memberNumber: num,
        earthId: num,
        username: safeUsername,
        displayName: safeDisplayName,
        avatar: u.avatar,
        banner: u.banner,
        bio: scrubBossSecret(u.bio, ''),
        location: loc,
        interests: u.interests || [],
        followersCount: u.followersCount,
        followingCount: u.followingCount,
        isOnline: priv.showOnlineStatus ? !!(u as any).isOnline : false,
        lastActiveAt: priv.showLastActive ? (u as any).lastActiveAt : undefined,
        verified: !!u.verified,
        joinedAt: u.joinedAt,
        createdAt: u.joinedAt,
        accountStatus: this.getAccountStatus(u),
      },
      isSelf, isFriend, blocked: blockedEither, pendingRequest: pending, restricted: false,
    } as any;
  }

  getProfileUpdateRecipients(userId: string): string[] {
    const set = new Set<string>([userId]);
    for (const fid of this.getFriendIds(userId)) set.add(fid);
    for (const c of this.conversations) {
      if (Array.isArray(c.participantIds) && c.participantIds.includes(userId)) {
        for (const pid of c.participantIds) set.add(pid);
      }
    }
    // 夫妻固定账号的资料变更不广播给看不见他们的人。
    const target = this.users.find(x => x.id === userId);
    if (isFixedCoupleUserRecord(target)) {
      return Array.from(set).filter(rid => this.canViewerSeeFixedUser(rid, target));
    }
    return Array.from(set);
  }

  // Password hashing — scrypt (memory-hard), stored as a self-contained
  // `scrypt$salt$hash` string so verification needs no separate salt lookup.
  // Legacy accounts use plain SHA-256 hex and are transparently upgraded on
  // their next successful login.
  hashPassword(password: string, salt: string): string {
    const derived = crypto.scryptSync(password, salt, 64);
    return `scrypt$${salt}$${derived.toString('hex')}`;
  }

  verifyPassword(password: string, acc: AuthAccount): boolean {
    if (acc.passwordHash.startsWith('scrypt$')) {
      const parts = acc.passwordHash.split('$');
      if (parts.length !== 3) return false;
      const derived = crypto.scryptSync(password, parts[1], 64);
      const expected = Buffer.from(parts[2], 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    }
    // Legacy SHA-256 hash
    const legacy = crypto.createHash('sha256').update(password + acc.salt).digest();
    const expected = Buffer.from(acc.passwordHash, 'hex');
    if (legacy.length !== expected.length) return false;
    return crypto.timingSafeEqual(legacy, expected);
  }

  // Register new citizen
  registerUser(email: string, password: string, displayName?: string, username?: string): { user: User; token: string } {
    const cleanEmail = email.trim().toLowerCase();
    if (this.accounts.has(cleanEmail) || this.users.some(u => String(u.email || '').trim().toLowerCase() === cleanEmail)) {
      throw new Error('An account with this email already exists.');
    }

    const candidateRaw = (username !== undefined && username !== null && String(username).trim() !== '')
      ? String(username)
      : (cleanEmail.split('@')[0] || `citizen_${Date.now()}`);
    const v = this.validateUsername(candidateRaw);
    if (!v.ok) {
      throw new Error(v.error);
    }
    const cleanUsername = v.username;
    const usernameKey = cleanUsername.toLowerCase();

    if (this.isUsernameTaken(cleanUsername)) {
      throw new Error('This username is already taken. Please choose another.');
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = this.hashPassword(password, salt);
    const userId = `user_${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
    const token = crypto.randomBytes(32).toString('hex');
    const earthId = this.allocateEarthId();

    const newUser: User = {
      id: userId,
      earthId,
      accountStatus: 'active',
      email: cleanEmail,
      username: cleanUsername,
      displayName: (displayName || '').trim() || cleanUsername,
      avatar: '/earth-one-icon.png',
      banner: '/earth-one-cover.jpg',
      bio: 'Citizen exploring Earth One.',
      location: {
        countryCode: 'CN',
        countryName: 'China',
        cityName: 'Beijing',
        lat: 39.9042,
        lng: 116.4074,
        isPublic: true
      },
      interests: ['Global Dialogue', 'Astronomy', 'Culture'],
      followersCount: 1,
      followingCount: 1,
      tipsReceived: 0,
      isOnline: true,
      verified: false,
      joinedAt: new Date().toISOString(),
      hasCompletedOnboarding: false
    } as any;

    const acc: AuthAccount = {
      userId,
      email: cleanEmail,
      passwordHash,
      salt,
      token
    };

    this.users.unshift(newUser);
    this.accounts.set(userId, acc);
    this.accounts.set(cleanEmail, acc);
    this.accounts.set(cleanUsername, acc);
    this.accounts.set(usernameKey, acc);
    this.sessions.set(token, userId);
    if ((newUser as any).earthId) this.earthIdMap[userId] = (newUser as any).earthId;

    this.currentUser = newUser;
    this.saveToDisk();
    return { user: newUser, token };
  }

  // Login citizen
  loginUser(identifier: string, password: string): { user: User; token: string } {
    const rawId = String(identifier || '').trim();
    const cleanId = rawId.toLowerCase();
    let acc = this.accounts.get(rawId) || this.accounts.get(cleanId);
    if (!acc && rawId) {
      const matched = this.users.find(u =>
        String(u.username || '').trim().toLowerCase() === cleanId ||
        String(u.email || '').trim().toLowerCase() === cleanId
      );
      if (matched) acc = this.accounts.get(matched.id);
    }
    if (!acc) {
      throw new Error('Invalid email/username or password.');
    }

    if (!this.verifyPassword(password, acc)) {
      throw new Error('Invalid email/username or password.');
    }

    // Transparently upgrade legacy SHA-256 hashes to scrypt on successful login
    if (!acc.passwordHash.startsWith('scrypt$')) {
      acc.passwordHash = this.hashPassword(password, acc.salt);
    }

    const user = this.users.find(u => u.id === acc!.userId);
    if (!user) {
      throw new Error('User profile record not found.');
    }
    const status = this.getAccountStatus(user);
    if (status === 'suspended') throw new Error('Account is suspended.');
    if (status === 'deleted') throw new Error('Account is not available.');
    // restricted may login but features limited by server policies elsewhere

    const token = crypto.randomBytes(32).toString('hex');
    acc.token = token;
    this.sessions.set(token, user.id);
    user.isOnline = true;
    this.currentUser = user;
    this.saveToDisk();

    return { user, token };
  }

  // Get user by session token (enforces server-side expiration & revocation for access-key users)
  getUserByToken(token: string): User | null {
    const userId = this.sessions.get(token);
    if (!userId) return null;
    const u = this.users.find(x => x.id === userId) || null;
    if (!u) return null;
    const st = this.getAccountStatus(u);
    if (st === 'suspended' || st === 'deleted') return null;

    if (isBossUser(u)) {
      u.isBoss = true;
      u.role = 'boss';
      return u;
    }

    u.isBoss = false;
    if (u.accessKeyId) {
      const key = this.accessKeys.find(k => k.id === u.accessKeyId);
      if (!key || key.revokedAt || key.deviceLockedAt) {
        this.sessions.delete(token);
        return null;
      }
      const permanent = isPermanentUserRecord(u) || isPermanentKeyRecord(key);
      if (!permanent && key.expiresAt && Date.now() > new Date(key.expiresAt).getTime()) {
        this.sessions.delete(token);
        return null;
      }
      u.accessExpiresAt = permanent ? PERMANENT_EXPIRES_AT : key.expiresAt;
      u.accessKeyDuration = key.duration;
    }
    return u;
  }

  // ---- Boss Exclusive Account & Timed Access Keys ----
  isBossIdentityConfigured(): boolean {
    return Boolean(bossAccountId() || bossEmail());
  }

  // Boss 账号在数据文件里可能有多份记录（不同查找键各存一份，重启后互不引用）。
  // 校验时必须全查，只查第一份会把正确密码拒掉。
  private bossAccountCandidates(): AuthAccount[] {
    const seen = new Set<string>();
    const out: AuthAccount[] = [];
    const push = (acc?: AuthAccount) => {
      if (!acc || !acc.passwordHash) return;
      const key = `${acc.passwordHash}|${acc.salt || ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(acc);
    };
    push(this.accounts.get(BOSS_USER_ID));
    if (bossEmail()) push(this.accounts.get(bossEmail()));
    if (bossAccountId()) push(this.accounts.get(bossAccountId()));
    const legacyId = legacyBossUserId();
    if (legacyId) push(this.accounts.get(legacyId));
    for (const acc of this.accounts.values()) {
      if (acc && (acc.userId === BOSS_USER_ID || (bossEmail() && String(acc.email || '').trim().toLowerCase() === bossEmail()))) {
        push(acc);
      }
    }
    return out;
  }

  isBossPasswordClaimed(): boolean {
    return this.bossAccountCandidates().length > 0;
  }

  private ensureBossUserRecord(displayName?: string): User {
    let boss = this.users.find(
      u =>
        u.id === BOSS_USER_ID ||
        u.id === legacyBossUserId() ||
        String(u.email || '').trim().toLowerCase() === bossEmail() ||
        String(u.username || '').trim().toLowerCase() === bossAccountId()
    );
    const safeCustomName = scrubBossSecret(displayName, '');
    if (!boss) {
      boss = {
        id: BOSS_USER_ID,
        accountStatus: 'active',
        email: bossEmail(),
        username: BOSS_PUBLIC_LABEL,
        displayName: safeCustomName || `EARTH ONE · ${BOSS_PUBLIC_LABEL}`,
        avatar: '/earth-one-icon.png',
        banner: '/earth-one-cover.jpg',
        bio: 'EARTH ONE Founder',
        location: {
          countryCode: 'CN',
          countryName: 'China',
          cityName: 'Beijing',
          lat: 39.9042,
          lng: 116.4074,
          isPublic: true,
        },
        interests: ['EARTH ONE', 'Management', 'Knowledge'],
        followersCount: 1,
        followingCount: 1,
        tipsReceived: 0,
        isOnline: true,
        verified: true,
        joinedAt: new Date().toISOString(),
        hasCompletedOnboarding: true,
        isBoss: true,
        role: 'boss',
      };
      this.users.unshift(boss);
      delete this.earthIdMap[boss.id];
    } else {
      boss.id = BOSS_USER_ID;
      boss.memberNumber = undefined;
      boss.earthId = undefined;
      boss.isBoss = true;
      boss.role = 'boss';
      boss.verified = true;
      if (bossEmail()) boss.email = bossEmail();
      if (!boss.username || (bossAccountId() !== '' && boss.username.includes(bossAccountId())) || boss.username === BOSS_PUBLIC_NUMBER) {
        boss.username = BOSS_PUBLIC_LABEL;
      }
      if (!boss.displayName || (bossAccountId() !== '' && boss.displayName.includes(bossAccountId()))) {
        boss.displayName = safeCustomName || `EARTH ONE · ${BOSS_PUBLIC_LABEL}`;
      } else if (safeCustomName) {
        boss.displayName = safeCustomName.slice(0, 40);
      }
      boss.hasCompletedOnboarding = true;
      delete this.earthIdMap[boss.id];
    }
    return boss;
  }

  /**
   * Boss 登录标识解析（第 0 批安全急修）：数据文件表单 > 环境变量 > 已有 Boss 记录推导。
   * 解析结果注入 bossIdentity 持有者；表单为空且解析出值时播种一次写入数据文件。
   * 返回是否需要落盘。
   */
  private resolveBossIdentityFromSources(): boolean {
    let accountId = String(this.bossLoginSettings.accountId || '').trim();
    let email = String(this.bossLoginSettings.email || '').trim().toLowerCase();
    let source = accountId || email ? 'settings' : 'none';
    if (!accountId) accountId = String(process.env.EARTH_ONE_BOSS_ACCOUNT_ID || '').trim();
    if (!email) email = String(process.env.EARTH_ONE_BOSS_EMAIL || '').trim().toLowerCase();
    if ((accountId || email) && source === 'none') source = 'env';
    if (!email || !accountId) {
      const bossRec = (this.users || []).find(
        (u: any) => u && (u.id === BOSS_USER_ID || u.isBoss === true || u.role === 'boss')
      );
      if (bossRec) {
        if (!email && bossRec.email) {
          email = String(bossRec.email).trim().toLowerCase();
          if (source === 'none') source = 'record';
        }
        if (!accountId) {
          for (const [k, acc] of this.accounts.entries()) {
            if (acc && (acc as AuthAccount).userId === BOSS_USER_ID && k !== BOSS_USER_ID && k.toLowerCase() !== email) {
              accountId = k;
              break;
            }
          }
          if (!accountId && email.includes('@')) accountId = email.split('@')[0];
          if (accountId && source === 'none') source = 'record';
        }
      }
    }
    this.bossIdentitySource = source;
    setBossIdentity(accountId, email);
    if (accountId && email && (this.bossLoginSettings.accountId !== accountId || this.bossLoginSettings.email !== email)) {
      this.bossLoginSettings = { accountId, email };
      return true;
    }
    return false;
  }

  private ensureBossPasswordRevision(): boolean {
    const existing =
      this.accounts.get(BOSS_USER_ID) ||
      (bossEmail() ? this.accounts.get(bossEmail()) : undefined) ||
      (bossAccountId() ? this.accounts.get(bossAccountId()) : undefined);
    const boss = this.ensureBossUserRecord();
    if (existing?.passwordHash) {
      // 多份记录哈希不一致时不合并、不丢弃任何一份，登录时逐份校验，
      // 否则被丢弃的那份对应的正确密码会永远登不上。
      if (this.bossAccountCandidates().length > 1) {
        if (!this.bossRecovery) {
          this.rotateBossRecoveryKey();
        }
        return false;
      }
      // 永不覆盖已有密码（防把 Boss 锁在门外）；只补齐查找键与恢复密钥
      existing.userId = boss.id;
      if (bossEmail()) existing.email = bossEmail();
      this.accounts.set(boss.id, existing);
      this.accounts.set(BOSS_USER_ID, existing);
      if (bossEmail()) this.accounts.set(bossEmail(), existing);
      if (bossAccountId()) this.accounts.set(bossAccountId(), existing);
      if (!this.bossRecovery) {
        this.rotateBossRecoveryKey();
      }
      return false;
    }
    // 无密码哈希时不再播种任何默认密码（源码不留凭据）：Boss 首次登录走
    // 环境变量 BOSS_PASSWORD 或 /api/auth/boss/claim 设置密码；只补齐恢复密钥。
    this.clearBossLoginFailures();
    if (!this.bossRecovery) {
      this.rotateBossRecoveryKey();
    }
    return true;
  }

  private clearBossLoginFailures(): void {
    for (const k of Object.keys(this.loginFailures)) {
      if ((bossAccountId() !== '' && (k.includes(`:boss:${bossAccountId()}`) || k.endsWith(bossAccountId()))) || k.includes(':boss:00001')) {
        delete this.loginFailures[k];
      }
    }
  }

  getBossRecoveryStatus(): { configured: boolean; hint: string | null; updatedAt: string | null } {
    const envRecovery = String(process.env.BOSS_RECOVERY_KEY || '').trim();
    if (this.bossRecovery?.hash && this.bossRecovery?.salt) {
      return {
        configured: true,
        hint: this.bossRecovery.hint || '****',
        updatedAt: this.bossRecovery.updatedAt || null,
      };
    }
    if (envRecovery) {
      return { configured: true, hint: 'ENV', updatedAt: null };
    }
    return { configured: false, hint: null, updatedAt: null };
  }

  rotateBossRecoveryKey(): { recoveryKey: string; hint: string; updatedAt: string } {
    const bytes = crypto.randomBytes(16);
    const chars: string[] = [];
    for (let i = 0; i < 16; i++) {
      chars.push(ACCESS_KEY_ALPHABET[bytes[i] % ACCESS_KEY_ALPHABET.length]);
    }
    const recoveryKey = `BOSS-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}-${chars.slice(12, 16).join('')}`;
    const normalized = normalizeKeyCode(recoveryKey);
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = this.hashPassword(normalized, salt);
    const hint = `****-${chars.slice(12, 16).join('')}`;
    const updatedAt = new Date().toISOString();
    this.bossRecovery = { hash, salt, hint, updatedAt };
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const keyFile = path.join(DATA_DIR, 'boss_recovery_key.txt');
      fs.writeFileSync(keyFile, `${recoveryKey}\n`, { encoding: 'utf-8', mode: 0o600 });
    } catch {
      // Ignore if disk dir isn't writable in constrained test envs
    }
    this.persist();
    return { recoveryKey, hint, updatedAt };
  }

  verifyBossRecoveryKey(rawKey: string): boolean {
    const cleanRaw = String(rawKey || '').trim();
    if (!cleanRaw) return false;
    const normalizedInput = normalizeKeyCode(cleanRaw);
    if (this.bossRecovery?.hash && this.bossRecovery?.salt && normalizedInput.length >= 12) {
      const candidateHash = this.hashPassword(normalizedInput, this.bossRecovery.salt);
      const a = Buffer.from(candidateHash, 'utf8');
      const b = Buffer.from(this.bossRecovery.hash, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return true;
      }
    }
    const envRecovery = String(process.env.BOSS_RECOVERY_KEY || '').trim();
    if (envRecovery) {
      const a = crypto.createHash('sha256').update(cleanRaw).digest();
      const b = crypto.createHash('sha256').update(envRecovery).digest();
      if (crypto.timingSafeEqual(a, b)) return true;
    }
    const envPwd = String(process.env.BOSS_PASSWORD || '').trim();
    if (envPwd) {
      const a = crypto.createHash('sha256').update(cleanRaw).digest();
      const b = crypto.createHash('sha256').update(envPwd).digest();
      if (crypto.timingSafeEqual(a, b)) return true;
    }
    return false;
  }

  claimBossAccount(password: string, displayName?: string): { user: User; token: string } {
    if (this.isBossPasswordClaimed()) {
      throw new Error('BOSS_ALREADY_CLAIMED');
    }
    if (typeof password !== 'string' || password.length < 6) {
      throw new Error('请设置至少 6 位 Boss 专属密码。');
    }
    const boss = this.ensureBossUserRecord(displayName);
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = this.hashPassword(password, salt);
    const token = crypto.randomBytes(32).toString('hex');
    const acc: AuthAccount = {
      userId: boss.id,
      email: bossEmail(),
      passwordHash,
      salt,
      token,
    };
    this.accounts.set(boss.id, acc);
    this.accounts.set(BOSS_USER_ID, acc);
    if (bossEmail()) this.accounts.set(bossEmail(), acc);
    if (bossAccountId()) this.accounts.set(bossAccountId(), acc);
    this.sessions.set(token, boss.id);
    this.clearBossLoginFailures();
    if (!this.bossRecovery) {
      this.rotateBossRecoveryKey();
    }
    boss.isOnline = true;
    boss.lastActiveAt = new Date().toISOString();
    this.persistNow();
    return { user: boss, token };
  }

  setBossPassword(password: string, displayName?: string): { user: User; acc: AuthAccount } {
    if (typeof password !== 'string' || password.length < 6) {
      throw new Error('请设置至少 6 位 Boss 专属密码。');
    }
    const boss = this.ensureBossUserRecord(displayName);
    const existing =
      this.accounts.get(boss.id) ||
      this.accounts.get(BOSS_USER_ID) ||
      this.accounts.get(bossEmail()) ||
      this.accounts.get(bossAccountId());
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = this.hashPassword(password, salt);
    const acc: AuthAccount = {
      userId: boss.id,
      email: bossEmail(),
      passwordHash,
      salt,
      token: existing?.token || crypto.randomBytes(32).toString('hex'),
    };
    this.accounts.set(boss.id, acc);
    this.accounts.set(BOSS_USER_ID, acc);
    if (bossEmail()) this.accounts.set(bossEmail(), acc);
    if (bossAccountId()) this.accounts.set(bossAccountId(), acc);
    this.clearBossLoginFailures();
    if (!this.bossRecovery) {
      this.rotateBossRecoveryKey();
    }
    this.persist();
    return { user: boss, acc };
  }

  resetBossPasswordAndCreateSession(newPassword: string): { user: User; token: string } {
    const { user, acc } = this.setBossPassword(newPassword);
    for (const [tok, uid] of Array.from(this.sessions.entries())) {
      if (uid === user.id || uid === BOSS_USER_ID) {
        this.sessions.delete(tok);
      }
    }
    const token = crypto.randomBytes(32).toString('hex');
    acc.token = token;
    this.sessions.set(token, user.id);
    user.isOnline = true;
    user.lastActiveAt = new Date().toISOString();
    this.clearBossLoginFailures();
    this.persistNow();
    return { user, token };
  }

  loginBossWithPassword(password: string, envOverridePassword?: string): { user: User; token: string } {
    const candidates = this.bossAccountCandidates();
    // 手机输入容易带首尾空格：原样与去空格两种都试，密码本身不变。
    const rawPwd = String(password || '');
    const pwdVariants = rawPwd.trim() !== rawPwd ? [rawPwd, rawPwd.trim()] : [rawPwd];

    const finish = (acc?: AuthAccount, matchedPwd?: string) => {
      const boss = this.ensureBossUserRecord();
      const token = crypto.randomBytes(32).toString('hex');
      if (acc) {
        if (matchedPwd && !acc.passwordHash.startsWith('scrypt$')) {
          acc.passwordHash = this.hashPassword(matchedPwd, acc.salt);
        }
        acc.userId = boss.id;
        acc.token = token;
        // 命中的这份记录绑回全部查找键，后续登录稳定命中。
        this.accounts.set(boss.id, acc);
        this.accounts.set(BOSS_USER_ID, acc);
        if (bossEmail()) this.accounts.set(bossEmail(), acc);
        if (bossAccountId()) this.accounts.set(bossAccountId(), acc);
      }
      this.sessions.set(token, boss.id);
      boss.isOnline = true;
      boss.lastActiveAt = new Date().toISOString();
      this.persistNow();
      return { user: boss, token };
    };

    // 存量密码哈希优先全查；环境变量 BOSS_PASSWORD 只作额外一条路，
    // 不再遮蔽已设置的 Boss 密码（之前 env 一旦有值，存量密码直接失效）。
    for (const acc of candidates) {
      for (const pwd of pwdVariants) {
        if (this.verifyPassword(pwd, acc)) {
          return finish(acc, pwd);
        }
      }
    }

    const cleanEnvPwd = String(envOverridePassword || '').trim();
    if (cleanEnvPwd) {
      const expectedDigest = crypto.createHash('sha256').update(cleanEnvPwd).digest();
      for (const pwd of pwdVariants) {
        const providedDigest = crypto.createHash('sha256').update(pwd).digest();
        if (crypto.timingSafeEqual(providedDigest, expectedDigest)) {
          return finish(candidates[0]);
        }
      }
    }

    if (candidates.length > 0 || cleanEnvPwd) {
      throw new Error('Boss 密码不正确，请重试。');
    }
    throw new Error('BOSS_NOT_CLAIMED');
  }

  createAccessKey(bossUserId: string, duration: AccessKeyDuration, note?: string): AccessKeyRecord {
    const spec = ACCESS_KEY_DURATIONS[duration];
    if (!spec) {
      throw new Error('无效的有效期类型，仅支持 1 个月、2 个月、3 个月、1 年。');
    }
    let code = generateSecureAccessCode();
    let guard = 0;
    while (this.accessKeys.some(k => normalizeKeyCode(k.code) === normalizeKeyCode(code)) && guard < 10) {
      code = generateSecureAccessCode();
      guard += 1;
    }
    const record: AccessKeyRecord = {
      id: `key_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      code,
      duration,
      durationDays: spec.days,
      durationLabel: spec.label,
      note: typeof note === 'string' && note.trim() ? note.trim().slice(0, 60) : undefined,
      createdAt: new Date().toISOString(),
      createdBy: bossUserId,
      usageCount: 0,
      deviceSwitchCount: 0,
    };
    this.accessKeys.unshift(record);
    this.persist();
    return record;
  }

  listAccessKeys(): AccessKeyRecord[] {
    return this.accessKeys.map(k => {
      const boundUser = k.boundUserId ? this.users.find(u => u.id === k.boundUserId) : undefined;
      return {
        ...k,
        boundMemberNumber: boundUser ? ((boundUser as any).memberNumber || boundUser.earthId) : k.boundMemberNumber,
      };
    });
  }

  private invalidateSessionsForUser(userId?: string): void {
    if (!userId) return;
    for (const [tok, uid] of Array.from(this.sessions.entries())) {
      if (uid === userId) {
        this.sessions.delete(tok);
      }
    }
  }

  revokeAccessKey(keyId: string): AccessKeyRecord {
    const key = this.accessKeys.find(k => k.id === keyId);
    if (!key) {
      throw new Error('未找到该钥匙码。');
    }
    if (!key.revokedAt) {
      key.revokedAt = new Date().toISOString();
    }
    this.invalidateSessionsForUser(key.boundUserId);
    this.persist();
    return key;
  }

  deleteAccessKey(keyId: string): boolean {
    const idx = this.accessKeys.findIndex(k => k.id === keyId);
    if (idx === -1) return false;
    const [removed] = this.accessKeys.splice(idx, 1);
    this.invalidateSessionsForUser(removed.boundUserId);
    this.persist();
    return true;
  }

  extendAccessKey(keyId: string, duration: AccessKeyDuration): AccessKeyRecord {
    const spec = ACCESS_KEY_DURATIONS[duration];
    if (!spec) {
      throw new Error('无效的延期时长，仅支持 1 个月、2 个月、3 个月、1 年。');
    }
    const key = this.accessKeys.find(k => k.id === keyId);
    if (!key) {
      throw new Error('未找到该钥匙码。');
    }
    // Boss manual extend also clears device lock
    key.deviceLockedAt = undefined;
    key.deviceLockReason = undefined;
    key.deviceSwitchCount = 0;
    if (!key.activatedAt || !key.expiresAt) {
      key.durationDays = (key.durationDays || 0) + spec.days;
      key.durationLabel = `${key.durationDays} 天`;
      key.revokedAt = undefined;
    } else {
      const baseMs = Math.max(Date.now(), new Date(key.expiresAt).getTime());
      key.durationDays = (key.durationDays || 0) + spec.days;
      key.revokedAt = undefined;
      key.expiresAt = new Date(baseMs + spec.days * 24 * 60 * 60 * 1000).toISOString();
      if (key.boundUserId) {
        const boundUser = this.users.find(u => u.id === key.boundUserId);
        if (boundUser) {
          boundUser.accessExpiresAt = key.expiresAt;
        }
      }
    }
    this.persist();
    return key;
  }

  // -------------------------------------------------------------
  // 钥匙码申请（解锁页访客提交 → Boss 确认 → 自动生成钥匙码 → 凭邮箱+申请编号领取）
  // 支付通道未定：先由 Boss 在后台手动确认；将来接 Lemon Squeezy/Gumroad 等
  // 支付回调时，webhook 验签后同样调用 confirmKeyApplicationPayment 即可。
  // -------------------------------------------------------------
  keyApplicationPrice6m(): string {
    // 站长已定 6 个月价格 ¥120：后台未填时用此默认价，后台填了以填的为准。
    return String(this.keyApplicationSettings.price6m || '').trim() || '¥120';
  }

  updateKeyApplicationSettings(patch: { price6m?: string }): { price6m: string } {
    if (typeof patch.price6m === 'string') {
      this.keyApplicationSettings.price6m = patch.price6m.trim().slice(0, 20);
    }
    this.persist();
    return { price6m: this.keyApplicationPrice6m() };
  }

  createKeyApplication(email: string, duration: AccessKeyDuration, amount: string): KeyApplicationRecord {
    const spec = ACCESS_KEY_DURATIONS[duration];
    if (!spec) {
      throw new Error('请选择有效的时长：1 个月、2 个月、3 个月、6 个月或 1 年。');
    }
    const cleanEmail = String(email || '').trim().toLowerCase();
    const pendingCount = this.keyApplications.filter(
      (a) => a.email === cleanEmail && a.status === 'pending',
    ).length;
    if (pendingCount >= 3) {
      throw new Error('该邮箱已有待处理的申请，请等处理完再提交。');
    }
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const recentCount = this.keyApplications.filter(
      (a) => a.email === cleanEmail && new Date(a.createdAt).getTime() > dayAgo,
    ).length;
    if (recentCount >= 5) {
      throw new Error('申请次数过多，请明天再试。');
    }
    let claimCode = '';
    let guard = 0;
    do {
      const bytes = crypto.randomBytes(8);
      const chars: string[] = [];
      for (let i = 0; i < 8; i++) {
        chars.push(ACCESS_KEY_ALPHABET[bytes[i] % ACCESS_KEY_ALPHABET.length]);
      }
      claimCode = `SQ-${chars.join('')}`;
      guard += 1;
    } while (this.keyApplications.some((a) => a.claimCode === claimCode) && guard < 10);
    const record: KeyApplicationRecord = {
      id: `kapp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      claimCode,
      email: cleanEmail,
      duration,
      amount: String(amount || '').trim().slice(0, 20),
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    this.keyApplications.unshift(record);
    this.persist();
    return record;
  }

  listKeyApplications(): KeyApplicationRecord[] {
    return [...this.keyApplications];
  }

  paymentQrConfig(): { wechat: string; alipay: string } {
    return { ...this.paymentQrSettings };
  }

  updatePaymentQrSettings(patch: { wechat?: string; alipay?: string }): { wechat: string; alipay: string } {
    const clean = (v: unknown) => {
      const s = String(v || '');
      return s.startsWith('data:image/') ? s.slice(0, 2_000_000) : '';
    };
    if (typeof patch.wechat === 'string') this.paymentQrSettings.wechat = clean(patch.wechat);
    if (typeof patch.alipay === 'string') this.paymentQrSettings.alipay = clean(patch.alipay);
    this.persist();
    return { ...this.paymentQrSettings };
  }

  /** 申请人扫码付款后点「我已付款」：状态 pending → paid，等 Boss 核对确认。 */
  markKeyApplicationPaid(email: string, claimCode: string): KeyApplicationRecord {
    const app = this.findKeyApplicationByClaim(email, claimCode);
    if (!app) {
      throw new Error('没有找到这条申请，请核对邮箱和申请编号。');
    }
    if (app.status === 'pending') {
      app.status = 'paid';
      this.persist();
    }
    return app;
  }

  findKeyApplicationByClaim(email: string, claimCode: string): KeyApplicationRecord | undefined {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanCode = String(claimCode || '').trim().toUpperCase();
    return this.keyApplications.find((a) => a.email === cleanEmail && a.claimCode.toUpperCase() === cleanCode);
  }

  wechatContactConfig(): { qr: string; wechatId: string } {
    return { ...this.wechatContactSettings };
  }

  updateWechatContactSettings(patch: { qr?: string; wechatId?: string }): { qr: string; wechatId: string } {
    if (typeof patch.qr === 'string') {
      const s = patch.qr;
      this.wechatContactSettings.qr = s.startsWith('data:image/') ? s.slice(0, 2_000_000) : '';
    }
    if (typeof patch.wechatId === 'string') {
      this.wechatContactSettings.wechatId = patch.wechatId.trim().slice(0, 64);
    }
    this.persist();
    return { ...this.wechatContactSettings };
  }

  payNotifyKey(): string {
    return String(this.payNotifySettings.key || '').trim();
  }

  updatePayNotifySettings(key: string): { configured: boolean } {
    this.payNotifySettings = { key: String(key || '').trim().slice(0, 200) };
    this.persist();
    return { configured: Boolean(this.payNotifySettings.key) };
  }

  /** 自动到账回调按金额匹配：返回金额相同且待处理（pending/paid）的申请。 */
  matchKeyApplicationsByAmount(amountYuan: number): KeyApplicationRecord[] {
    if (!Number.isFinite(amountYuan) || amountYuan <= 0) return [];
    return this.keyApplications.filter((a) => {
      if (a.status !== 'pending' && a.status !== 'paid') return false;
      const num = parseFloat(String(a.amount || '').replace(/[^0-9.]/g, ''));
      return Number.isFinite(num) && Math.abs(num - amountYuan) < 0.005;
    });
  }

  /** 自动回调无法唯一匹配时给相关申请打标注，Boss 后台人工处理。 */
  noteKeyApplications(ids: string[], note: string): void {
    let changed = false;
    for (const app of this.keyApplications) {
      if (ids.includes(app.id)) {
        app.paymentNote = note;
        changed = true;
      }
    }
    if (changed) this.persist();
  }

  /** 付款确认统一入口：Boss 手动确认（source='boss'）或将来支付回调（source='webhook'）都走这里。 */
  confirmKeyApplicationPayment(
    applicationId: string,
    source: 'boss' | 'webhook',
    opts?: { bossUserId?: string; paymentProvider?: string; paymentRef?: string },
  ): KeyApplicationRecord {
    const app = this.keyApplications.find((a) => a.id === applicationId);
    if (!app) {
      throw new Error('未找到该申请。');
    }
    if (app.status === 'approved') {
      return app;
    }
    if (app.status === 'rejected') {
      throw new Error('该申请已被拒绝，不能确认。');
    }
    const key = this.createAccessKey(opts?.bossUserId || 'system', app.duration, `申请 ${app.claimCode}`);
    // 确认即开通：有效期从确认时起算，钥匙码登录与邮箱验证码登录共用同一到期时间。
    const nowMs = Date.now();
    key.activatedAt = new Date(nowMs).toISOString();
    key.expiresAt = new Date(nowMs + key.durationDays * 24 * 60 * 60 * 1000).toISOString();
    // 自动绑定申请人邮箱账号：该邮箱已有账号则把新钥匙挂到该账号（续期）；
    // 没有则预创建账号并绑定邮箱，申请人之后可用邮箱验证码直接登录，也可凭邮箱+申请编号领取钥匙码。
    try {
      const email = app.email;
      const existing = this.findUserByEmail(email);
      if (existing && !isBossUser(existing)) {
        key.boundUserId = existing.id;
        key.boundMemberNumber = (existing as any).memberNumber || existing.earthId;
        key.boundDisplayName = existing.displayName;
        (existing as any).accessKeyId = key.id;
        (existing as any).accessKeyDuration = key.duration;
        (existing as any).accessExpiresAt = key.expiresAt;
        if (!(existing as any).emailVerified) (existing as any).emailVerified = true;
      } else if (!existing) {
        const memberNumber = this.allocateEarthId();
        const user: User = {
          id: `user_key_${key.id}`,
          memberNumber,
          earthId: memberNumber,
          accountStatus: 'active',
          username: `u_${memberNumber}`,
          displayName: `成员 · ${memberNumber}`,
          email,
          avatar: '/earth-one-icon.png',
          banner: '/earth-one-cover.jpg',
          bio: `EARTH ONE 成员 NO.${memberNumber}（${key.durationLabel}）`,
          location: {
            countryCode: 'CN',
            countryName: 'China',
            cityName: 'Beijing',
            lat: 39.9042,
            lng: 116.4074,
            isPublic: false,
          },
          interests: ['EARTH ONE'],
          followersCount: 0,
          followingCount: 0,
          tipsReceived: 0,
          isOnline: false,
          verified: true,
          joinedAt: new Date(nowMs).toISOString(),
          hasCompletedOnboarding: true,
          isBoss: false,
          role: 'member',
          accessKeyId: key.id,
          accessKeyDuration: key.duration,
          accessExpiresAt: key.expiresAt,
        };
        (user as any).emailVerified = true;
        this.users.unshift(user);
        this.earthIdMap[user.id] = memberNumber;
        this.upsertLinkedIdentity(user, { provider: 'email' as any, providerUserId: email, email, linkedAt: new Date(nowMs).toISOString() } as any);
        key.boundUserId = user.id;
        key.boundMemberNumber = memberNumber;
        key.boundDisplayName = user.displayName;
      }
    } catch {
      // 绑定失败不影响发码，申请人仍可凭邮箱+申请编号领取钥匙码后手动绑定邮箱。
    }
    app.status = 'approved';
    app.decidedAt = new Date().toISOString();
    app.keyId = key.id;
    app.keyCode = key.code;
    if (opts?.paymentProvider) app.paymentProvider = opts.paymentProvider;
    if (opts?.paymentRef) app.paymentRef = opts.paymentRef;
    this.persist();
    return app;
  }

  rejectKeyApplication(applicationId: string): KeyApplicationRecord {
    const app = this.keyApplications.find((a) => a.id === applicationId);
    if (!app) {
      throw new Error('未找到该申请。');
    }
    if (app.status === 'approved') {
      throw new Error('该申请已确认开通，不能拒绝。');
    }
    app.status = 'rejected';
    app.decidedAt = new Date().toISOString();
    this.persist();
    return app;
  }

  listUsersForBoss() {
    const sessionCounts = new Map<string, number>();
    for (const uid of this.sessions.values()) {
      sessionCounts.set(uid, (sessionCounts.get(uid) || 0) + 1);
    }
    return this.users.map(u => {
      const key = u.accessKeyId ? this.accessKeys.find(k => k.id === u.accessKeyId) : undefined;
      const boss = isBossUser(u);
      const memberNumber = boss ? undefined : ((u as any).memberNumber || u.earthId);
      return {
        id: u.id,
        memberNumber,
        earthId: memberNumber,
        username: boss ? scrubBossSecret(u.username, BOSS_PUBLIC_LABEL) : u.username,
        displayName: boss ? scrubBossSecret(u.displayName, `EARTH ONE · ${BOSS_PUBLIC_LABEL}`) : u.displayName,
        email: boss ? undefined : u.email,
        avatar: u.avatar,
        isBoss: boss,
        role: boss ? 'boss' : (u.role || 'member'),
        aiTier: (u as any).aiTier || (boss ? 'admin' : 'free'),
        accountStatus: this.getAccountStatus(u),
        isOnline: Boolean(u.isOnline) || (sessionCounts.get(u.id) || 0) > 0,
        activeSessions: sessionCounts.get(u.id) || 0,
        joinedAt: u.joinedAt,
        lastActiveAt: u.lastActiveAt,
        accessKeyId: u.accessKeyId,
        accessKeyCode: key?.code,
        accessKeyDuration: key?.duration || u.accessKeyDuration,
        accessExpiresAt: key?.expiresAt || u.accessExpiresAt,
        accessKeyRevoked: Boolean(key?.revokedAt),
      };
    });
  }

  updateUserGovernanceForBoss(
    userId: string,
    patch: { accountStatus?: AccountStatus; aiTier?: 'free' | 'pro'; displayName?: string }
  ): User {
    const target = this.users.find(u => u.id === userId);
    if (!target) {
      throw new Error('未找到目标用户。');
    }
    if (isBossUser(target) && patch.accountStatus && patch.accountStatus !== 'active') {
      throw new Error('Boss 主账号受最高安全策略保护，禁止停用或删除。');
    }
    if (patch.accountStatus) {
      if (!['active', 'restricted', 'suspended', 'deleted'].includes(patch.accountStatus)) {
        throw new Error('无效的账号状态。');
      }
      target.accountStatus = patch.accountStatus;
      if (patch.accountStatus === 'suspended' || patch.accountStatus === 'deleted') {
        this.invalidateSessionsForUser(target.id);
        target.isOnline = false;
      }
    }
    if (patch.aiTier && !isBossUser(target)) {
      (target as any).aiTier = patch.aiTier;
    }
    if (typeof patch.displayName === 'string' && patch.displayName.trim()) {
      target.displayName = patch.displayName.trim().slice(0, 40);
    }
    this.persist();
    return target;
  }

  terminateUserSessionsForBoss(userId: string): number {
    const target = this.users.find(u => u.id === userId);
    if (!target) throw new Error('未找到目标用户。');
    if (isBossUser(target)) {
      throw new Error('不支持强制下线当前 Boss 主账号。');
    }
    let count = 0;
    for (const [tok, uid] of Array.from(this.sessions.entries())) {
      if (uid === userId) {
        this.sessions.delete(tok);
        count += 1;
      }
    }
    target.isOnline = false;
    this.persist();
    return count;
  }

  listAuditLogsForBoss(limit = 120) {
    return [...this.securityAudit].slice(-Math.max(1, Math.min(300, limit))).reverse();
  }

  deleteBookForBoss(bookId: string): boolean {
    const idx = this.books.findIndex(b => b.id === bookId);
    if (idx === -1) return false;
    this.books.splice(idx, 1);
    this.bookShelf = this.bookShelf.filter(s => s.bookId !== bookId);
    this.bookAnnotations = this.bookAnnotations.filter(a => a.bookId !== bookId);
    this.persist();
    return true;
  }

  deletePostForBoss(postId: string): boolean {
    const idx = this.posts.findIndex(p => p.id === postId);
    if (idx === -1) return false;
    this.posts.splice(idx, 1);
    this.persist();
    return true;
  }

  getBossOverviewSnapshot() {
    const now = Date.now();
    let unusedKeys = 0;
    let activeKeys = 0;
    let expiredKeys = 0;
    let revokedKeys = 0;
    for (const k of this.accessKeys) {
      if (k.revokedAt) revokedKeys += 1;
      else if (!k.activatedAt || !k.expiresAt) unusedKeys += 1;
      else if (now > new Date(k.expiresAt).getTime()) expiredKeys += 1;
      else activeKeys += 1;
    }
    return {
      usersTotal: this.users.length,
      membersCount: this.users.filter(u => !isBossUser(u)).length,
      activeSessionsCount: this.sessions.size,
      accessKeys: {
        total: this.accessKeys.length,
        unused: unusedKeys,
        active: activeKeys,
        expired: expiredKeys,
        revoked: revokedKeys,
      },
      comms: {
        conversationsCount: this.conversations.length,
        messagesCount: this.messages.length,
        notificationsCount: this.notifications.length,
      },
      content: {
        booksCount: this.books.length,
        postsCount: this.posts.length,
        annotationsCount: this.bookAnnotations.length,
      },
      auditCount: this.securityAudit.length,
    };
  }

  unlockWithAccessKey(rawCode: string, displayName?: string, deviceId?: string, password?: string): { user: User; token: string; key: AccessKeyRecord; kickedOtherDevice: boolean; deviceWarning?: string; welcomePhrases?: string[]; fixedMemberNumber?: string } {
    const normalizedInput = normalizeKeyCode(rawCode);
    const key = normalizedInput.length >= 4
      ? this.accessKeys.find(k => normalizeKeyCode(k.code) === normalizedInput)
      : undefined;
    if (!key && normalizedInput.length < 8) {
      throw new Error('请输入完整的钥匙码（例如 ONE-XXXX-XXXX-XXXX-XXXX）。');
    }
    if (!key) {
      throw new Error('钥匙码无效，请核对后重试或联系 Boss 获取。');
    }
    if (key.revokedAt) {
      throw new Error('该钥匙码已被 Boss 停用，请联系 Boss 获取新钥匙码。');
    }
    if (key.deviceLockedAt && !key.fixedMemberNumber) {
      throw new Error('该钥匙码因多设备异常登录已被自动锁定，请联系 Boss 重新解锁。');
    }

    // 固定账号：解锁码之外还要输入固定密码
    if (key.requiresPassword) {
      const expected = this.fixedAccountConfig().password;
      if (!expected) {
        throw new Error('该固定账号尚未配置密码，请联系 Boss。');
      }
      const given = typeof password === 'string' ? password.trim() : '';
      if (!given) {
        const err: any = new Error('该固定账号需要输入密码。');
        err.code = 'NEED_PASSWORD';
        err.fixedMemberNumber = key.fixedMemberNumber;
        throw err;
      }
      const givenBuf = Buffer.from(given, 'utf8');
      const expectedBuf = Buffer.from(expected, 'utf8');
      if (givenBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(givenBuf, expectedBuf)) {
        throw new Error('密码不正确，请核对后重试。');
      }
    }

    const nowMs = Date.now();
    if (isPermanentKeyRecord(key)) {
      if (!key.activatedAt) key.activatedAt = new Date(nowMs).toISOString();
      key.expiresAt = PERMANENT_EXPIRES_AT;
    } else if (key.activatedAt && key.expiresAt) {
      if (nowMs > new Date(key.expiresAt).getTime()) {
        throw new Error('该钥匙码已过期，请联系 Boss 获取新的解锁码。');
      }
    } else {
      const nowIso = new Date(nowMs).toISOString();
      const expIso = new Date(nowMs + key.durationDays * 24 * 60 * 60 * 1000).toISOString();
      key.activatedAt = nowIso;
      key.expiresAt = expIso;
    }

    const cleanDeviceId = typeof deviceId === 'string' && deviceId.trim() ? deviceId.trim().slice(0, 128) : '';
    let kickedOtherDevice = false;
    let deviceWarning: string | undefined;
    // 固定账号（001/002 本人及家人）多设备使用不计数、不锁定、不踢下线
    if (key.fixedMemberNumber) {
      if (cleanDeviceId) key.boundDeviceId = cleanDeviceId;
      if (key.deviceLockedAt) { key.deviceLockedAt = undefined; key.deviceLockReason = undefined; }
    } else if (cleanDeviceId) {
      if (!key.boundDeviceId) {
        key.boundDeviceId = cleanDeviceId;
        key.deviceSwitchCount = key.deviceSwitchCount || 0;
      } else if (key.boundDeviceId !== cleanDeviceId) {
        key.deviceSwitchCount = (key.deviceSwitchCount || 0) + 1;
        // Auto-lock at 3rd switch (i.e. 4th distinct device attempt pattern: 3 switches)
        if ((key.deviceSwitchCount || 0) >= 3) {
          key.deviceLockedAt = new Date(nowMs).toISOString();
          key.deviceLockReason = 'too_many_device_switches';
          this.invalidateSessionsForUser(key.boundUserId);
          this.persist();
          throw new Error('该钥匙码因多设备异常登录已被自动锁定，请联系 Boss 重新解锁。');
        }
        // Kick previous device sessions and bind to new device
        this.invalidateSessionsForUser(key.boundUserId);
        key.boundDeviceId = cleanDeviceId;
        kickedOtherDevice = true;
        const remaining = Math.max(0, 3 - (key.deviceSwitchCount || 0));
        deviceWarning = remaining <= 0
          ? '该钥匙码已被锁定。'
          : `检测到新设备登录，其他设备已下线。再切换 ${remaining} 次将自动锁定该钥匙码。`;
      }
    }

    const cleanName = typeof displayName === 'string' && displayName.trim() ? displayName.trim().slice(0, 40) : '';
    let user = key.boundUserId ? this.users.find(u => u.id === key.boundUserId) : undefined;
    if (!user && key.fixedMemberNumber) {
      user = this.users.find(u => !isBossUser(u) && this.normalizeEarthId((u as any).memberNumber || (u as any).earthId) === key.fixedMemberNumber);
    }
    if (!user) {
      const userId = `user_key_${key.id}`;
      const memberNumber = key.fixedMemberNumber || this.allocateEarthId();
      const resolvedName = cleanName || key.note?.trim() || `成员 · ${memberNumber}`;
      user = {
        id: userId,
        memberNumber,
        earthId: memberNumber,
        accountStatus: 'active',
        username: `u_${memberNumber}`,
        displayName: resolvedName,
        avatar: '/earth-one-icon.png',
        banner: '/earth-one-cover.jpg',
        bio: `EARTH ONE 成员 NO.${memberNumber}（${key.durationLabel}）`,
        location: {
          countryCode: 'CN',
          countryName: 'China',
          cityName: 'Beijing',
          lat: 39.9042,
          lng: 116.4074,
          isPublic: false,
        },
        interests: ['EARTH ONE'],
        followersCount: 0,
        followingCount: 0,
        tipsReceived: 0,
        isOnline: true,
        verified: true,
        joinedAt: new Date(nowMs).toISOString(),
        hasCompletedOnboarding: true,
        isBoss: false,
        role: 'member',
        accessKeyId: key.id,
        accessKeyDuration: key.duration,
        accessExpiresAt: key.expiresAt,
      };
      this.users.unshift(user);
      this.earthIdMap[user.id] = memberNumber;
    } else {
      if (cleanName) {
        user.displayName = cleanName;
      }
      if (key.fixedMemberNumber) {
        // 固定账号：编号固定为 001/002
        user.memberNumber = key.fixedMemberNumber;
        user.earthId = key.fixedMemberNumber;
        this.earthIdMap[user.id] = key.fixedMemberNumber;
      } else if (!user.memberNumber || !this.normalizeEarthId(user.memberNumber)) {
        const allocated = this.normalizeEarthId(user.earthId) || this.allocateEarthId();
        user.memberNumber = allocated;
        user.earthId = allocated;
        this.earthIdMap[user.id] = allocated;
      }
      user.isBoss = false;
      user.role = 'member';
      user.accessKeyId = key.id;
      user.accessKeyDuration = key.duration;
      user.accessExpiresAt = key.expiresAt;
      user.hasCompletedOnboarding = true;
      user.isOnline = true;
      user.lastActiveAt = new Date(nowMs).toISOString();
    }

    key.boundUserId = user.id;
    key.boundDisplayName = user.displayName;
    key.boundMemberNumber = user.memberNumber || user.earthId;
    key.lastUsedAt = new Date(nowMs).toISOString();
    key.usageCount = (key.usageCount || 0) + 1;

    if (isPermanentUserRecord(user) || isPermanentKeyRecord(key)) {
      key.expiresAt = PERMANENT_EXPIRES_AT;
      user.accessExpiresAt = PERMANENT_EXPIRES_AT;
    }

    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(token, user.id);
    this.persist();
    return {
      user,
      token,
      key,
      kickedOtherDevice,
      deviceWarning,
      welcomePhrases: key.welcomePhrases && key.welcomePhrases.length ? key.welcomePhrases : undefined,
      fixedMemberNumber: key.fixedMemberNumber,
    };
  }

  // Complete profile onboarding wizard
  completeOnboarding(userId: string, data: {
    username?: string;
    displayName?: string;
    avatar?: string;
    countryCode?: string;
    countryName?: string;
    cityName?: string;
    isPublic?: boolean;
    bio?: string;
    interests?: string[];
  }): User {
    const user = this.users.find(u => u.id === userId);
    if (!user) {
      throw new Error('User not found.');
    }

    if (data.username && data.username.trim() !== user.username) {
      const v = this.validateUsername(data.username);
      if (!v.ok) throw new Error(v.error);
      if (this.isUsernameTaken(v.username, user.id)) {
        throw new Error('Username is already taken.');
      }
      const oldRaw = String(user.username || '').trim();
      const oldLower = oldRaw.toLowerCase();
      const acc = this.accounts.get(user.id);
      if (acc) {
        if (oldRaw && this.accounts.get(oldRaw)?.userId === user.id) this.accounts.delete(oldRaw);
        if (oldLower && this.accounts.get(oldLower)?.userId === user.id) this.accounts.delete(oldLower);
        this.accounts.set(v.username, acc);
        this.accounts.set(v.username.toLowerCase(), acc);
      }
      user.username = v.username;
    }

    if (data.displayName) user.displayName = data.displayName.trim();
    if (data.avatar) user.avatar = data.avatar;
    if (data.bio) user.bio = data.bio.trim();
    if (data.interests && Array.isArray(data.interests)) user.interests = data.interests;

    // Resolve geographic coordinates
    const countryCode = data.countryCode || user.location.countryCode;
    const countryName = data.countryName || user.location.countryName;
    const cityName = data.cityName || user.location.cityName;
    const isPublic = data.isPublic !== undefined ? data.isPublic : true;
    const coords = resolveCoordinates(countryCode, cityName);

    user.location = {
      countryCode,
      countryName,
      cityName,
      lat: coords.lat,
      lng: coords.lng,
      isPublic
    };

    user.hasCompletedOnboarding = true;

    if (this.currentUser?.id === user.id) {
      this.currentUser = user;
    }

    this.saveToDisk();
    return user;
  }


  getOrCreateDirectConversation(currentUserId: string, targetUserId: string): Conversation | null {
    if (!targetUserId || currentUserId === targetUserId) return null;
    const target = this.users.find(u => u.id === targetUserId);
    if (!target) return null;
    // 夫妻固定账号与普通会员之间不建私聊（夫妻之间照常）。
    if (!this.canViewerSeeFixedUser(currentUserId, target) || this.isHiddenFromViewer(targetUserId, currentUserId)) return null;
    let conv = this.conversations.find(c => c.type === 'direct' && c.participantIds.includes(currentUserId) && c.participantIds.includes(targetUserId));
    if (!conv) {
      conv = {
        id: `conv_direct_${[currentUserId, targetUserId].sort().join('_')}`,
        type: 'direct',
        name: target.displayName,
        countryCode: target.location.countryCode,
        participantIds: [currentUserId, targetUserId],
        otherUser: target,
        lastMessage: 'Conversation opened',
        lastMessageTime: new Date().toISOString(),
        isOnline: target.isOnline,
        channel: 'earthone'
      };
      this.conversations.unshift(conv);
      this.saveToDisk();
    } else {
      conv.otherUser = target;
      conv.isOnline = target.isOnline;
      conv.name = target.displayName;
    }
    return conv;
  }

  getUnreadCountForUser(conversationId: string, userId: string, minCreatedAtMs?: number): number {
    return this.messages.filter(m =>
      m.conversationId === conversationId &&
      m.senderId !== userId &&
      !m.recalled &&
      !(m.deletedFor || []).includes(userId) &&
      !(m.readBy || []).includes(userId) &&
      (!minCreatedAtMs || new Date(m.createdAt || 0).getTime() >= minCreatedAtMs)
    ).length;
  }

  private getConversationOtherUserView(viewerId: string, other: any) {
    if (!other) return undefined;
    const view = this.getPublicProfileView(viewerId, other.id) as any;
    const base = view?.user || {};
    const priv = this.getPrivacySettings(other.id);
    const pres = this.getMaskedPresenceForViewer(viewerId, other.id);
    const loc = base.location || (other.location ? {
      countryCode: other.location.countryCode,
      countryName: other.location.countryName,
      cityName: other.location.cityName,
      isPublic: !!other.location.isPublic,
      lat: other.location.isPublic ? other.location.lat : 0,
      lng: other.location.isPublic ? other.location.lng : 0,
    } : undefined);
    // Minimal safe shape for conversation list/detail consumers (no email/phone/linkedIdentities/friendIds/internal fields)
    return {
      id: base.id || other.id,
      earthId: base.earthId || (other as any).earthId,
      username: base.username || other.username,
      displayName: base.displayName || other.displayName,
      avatar: base.avatar || other.avatar,
      bio: typeof base.bio === 'string' ? base.bio : '',
      location: loc,
      interests: Array.isArray(base.interests) ? base.interests : [],
      followersCount: typeof base.followersCount === 'number' ? base.followersCount : (other.followersCount || 0),
      followingCount: typeof base.followingCount === 'number' ? base.followingCount : (other.followingCount || 0),
      tipsReceived: typeof base.tipsReceived === 'number' ? base.tipsReceived : (other.tipsReceived || 0),
      isOnline: !!pres.isOnline,
      lastActiveAt: pres.lastActiveAt,
      verified: !!(base.verified ?? other.verified),
      joinedAt: base.joinedAt || other.joinedAt,
      accountStatus: base.accountStatus || this.getAccountStatus(other),
    } as any;
  }

  getConversationsForUser(userId: string): Conversation[] {
    const viewer = this.users.find(u => u.id === userId);
    const joinedMs = viewer?.joinedAt ? new Date(viewer.joinedAt).getTime() : 0;
    const sevenDaysAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const globalMinMs = Math.max(Number.isFinite(joinedMs) ? joinedMs : 0, sevenDaysAgoMs);
    return this.conversations
      .filter(c => c.type === 'global_channel' || c.type === 'country_room' || (Array.isArray(c.participantIds) && c.participantIds.includes(userId)))
      // 与夫妻固定账号的私聊对普通会员不出现（夫妻之间照常）。
      .filter(c => {
        if (c.type !== 'direct') return true;
        const otherId = (c.participantIds || []).find(id => id !== userId);
        return !otherId || !this.isHiddenFromViewer(userId, otherId);
      })
      .map(c => {
        if (c.type === 'direct') {
          const otherId = c.participantIds.find(id => id !== userId);
          const other = otherId ? this.users.find(u => u.id === otherId) : undefined;
          const unread = this.getUnreadCountForUser(c.id, userId);
          const otherMasked = this.getConversationOtherUserView(userId, other);
          return { ...c, name: otherMasked?.displayName || c.name, avatar: otherMasked?.avatar || c.avatar, otherUser: otherMasked as any, isOnline: !!otherMasked?.isOnline, unreadCount: unread };
        }
        if (c.type === 'group') {
          const unread = this.getUnreadCountForUser(c.id, userId);
          // 群成员列表里不出现对查看者隐藏的夫妻固定账号（只改返回副本，不动存档）。
          const visibleParticipantIds = (c.participantIds || []).filter(pid => pid === userId || !this.isHiddenFromViewer(userId, pid));
          return { ...c, participantIds: visibleParticipantIds, unreadCount: unread };
        }
        const unread = this.getUnreadCountForUser(c.id, userId, globalMinMs);
        return { ...c, unreadCount: unread };
      })
      .sort((a, b) => new Date(b.lastMessageAt || b.updatedAt || 0).getTime() - new Date(a.lastMessageAt || a.updatedAt || 0).getTime());
  }

  linkIdentity(userId: string, identity: LinkedIdentity): User {
    const user = this.users.find(u => u.id === userId);
    if (!user) throw new Error('User not found');
    const list = user.linkedIdentities || [];
    const idx = list.findIndex(i => i.provider === identity.provider);
    if (idx >= 0) list[idx] = identity; else list.push(identity);
    user.linkedIdentities = list;
    this.saveToDisk();
    return user;
  }

  findUserByLinkedIdentity(provider: LinkedIdentity['provider'], providerUserId: string): User | null {
    return this.users.find(u => (u.linkedIdentities || []).some(i => i.provider === provider && i.providerUserId === providerUserId)) || null;
  }

  createOrLoginOAuthUser(params: { provider: any; providerUserId: string; email?: string; displayName?: string; avatar?: string; bindToUserId?: string; allowCreate?: boolean }): { user: User; token: string; linkedExisting?: boolean } {
    const { provider, providerUserId, email, displayName, avatar, bindToUserId, allowCreate } = params;
    if (bindToUserId) {
      const target = this.users.find(u => u.id === bindToUserId);
      if (!target) throw new Error('User not found');
      const st = this.getAccountStatus(target);
      if (st === 'suspended' || st === 'deleted') throw new Error('Account is not available.');
      const owner = this.findUserByLinkedIdentity(provider, providerUserId);
      if (owner && owner.id !== target.id) throw new Error('This external identity is already linked to another account.');
      const identity: any = { provider, providerUserId, displayName, email, avatar, linkedAt: new Date().toISOString() };
      this.upsertLinkedIdentity(target, identity);
      const token = crypto.randomBytes(32).toString('hex');
      this.sessions.set(token, target.id);
      target.isOnline = true; (target as any).lastActiveAt = new Date().toISOString();
      this.currentUser = target; this.saveToDisk();
      return { user: target, token, linkedExisting: true };
    }

    let user: User | null = this.findUserByLinkedIdentity(provider, providerUserId) || null;
    if (!user) {
      // Security: never auto-bind unknown external identity to someone else's account and
      // never auto-create/login unbound external accounts for direct OAuth login.
      if (!allowCreate) {
        throw new Error('UNBOUND_EXTERNAL_IDENTITY');
      }
      // Explicit creation path only (not used for direct public OAuth login callbacks).
      const base = (displayName || email?.split('@')[0] || `${provider}_user`).replace(/[\r\n\t\u0000-\u001F\u007F]/g, '').trim().slice(0, 24) || provider;
      let username = base; let n = 1;
      while (this.isUsernameTaken(username)) { username = `${base}_${n++}`; }
      const userId = `user_${provider}_${Date.now()}_${Math.random().toString(36).slice(2,6)}`;
      const earthId = this.allocateEarthId();
      const created: User = {
        id: userId,
        earthId,
        accountStatus: 'active',
        username,
        displayName: displayName || username,
        email,
        avatar: avatar || '/earth-one-icon.png',
        bio: 'Citizen exploring Earth One.',
        location: { countryCode: 'UN', countryName: 'Global', cityName: 'Earth', lat: 0, lng: 0, isPublic: true },
        interests: ['Global Dialogue', 'Culture'],
        followersCount: 1, followingCount: 1, tipsReceived: 0,
        isOnline: true, verified: false, joinedAt: new Date().toISOString(), hasCompletedOnboarding: false,
        linkedIdentities: []
      } as any;
      this.users.unshift(created);
      const salt = crypto.randomBytes(16).toString('hex');
      const acc: AuthAccount = { userId, email: (email || `${userId}@earthone.local`).toLowerCase(), passwordHash: this.hashPassword(crypto.randomBytes(24).toString('hex'), salt), salt };
      this.accounts.set(userId, acc);
      this.accounts.set(acc.email, acc);
      this.accounts.set(username, acc);
      this.accounts.set(username.toLowerCase(), acc);
      this.earthIdMap[userId] = earthId;
      user = created;
    }
    const ensured = user as User;
    const st = this.getAccountStatus(ensured);
    if (st === 'suspended') throw new Error('Account is suspended.');
    if (st === 'deleted') throw new Error('Account is not available.');
    const identity: any = { provider, providerUserId, displayName, email, avatar, linkedAt: new Date().toISOString() };
    this.upsertLinkedIdentity(ensured, identity);
    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(token, ensured.id);
    ensured.isOnline = true; (ensured as any).lastActiveAt = new Date().toISOString();
    this.currentUser = ensured;
    this.saveToDisk();
    return { user: ensured, token };
  }


  // ---------------- Social / Friends / Messaging helpers ----------------
  addAudit(userId: string | undefined, type: string, detail?: string, ip?: string) {
    const ev: SecurityAuditEvent = { id: `aud_${Date.now()}_${Math.random().toString(36).slice(2,6)}`, userId, type, detail, ip, createdAt: new Date().toISOString() };
    this.securityAudit.unshift(ev);
    if (this.securityAudit.length > 500) this.securityAudit.length = 500;
  }

  publicUser(u: User): User {
    // minimal public projection helper (store-level)
    const { linkedIdentities, friendIds, blockedUserIds, email, phone, emailVerified, phoneVerified, ...rest } = u as any;
    return { ...rest, email: undefined, phone: undefined } as User;
  }

  searchUsers(query: string, viewerId?: string, limit = 30): User[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    // Never allow discovering Boss via the private login identifier
    if (bossAccountId() && q.includes(bossAccountId())) return [];
    const cleanQ = q.replace(/^@+/, '');
    const digitsOnly = q.replace(/\D/g, '');
    const blocked = viewerId ? (this.blockedBy[viewerId] || []) : [];
    const matches = this.users.filter(u => {
      if (viewerId && u.id === viewerId) return false;
      if (!this.canViewerSeeFixedUser(viewerId, u)) return false;
      if (blocked.includes(u.id)) return false;
      const theirs = this.blockedBy[u.id] || [];
      if (viewerId && theirs.includes(viewerId)) return false;
      const st = this.getAccountStatus(u);
      if (st === 'deleted') return false;
      const boss = isBossUser(u);
      const priv = this.getPrivacySettings(u.id);
      const memberNum = String(boss ? '' : ((u as any).memberNumber || (u as any).earthId || '')).toLowerCase();
      const email = boss ? '' : String((u as any).email || '').toLowerCase();
      const phone = boss ? '' : String((u as any).phone || '').replace(/\D/g, '');
      const safeUsername = boss ? scrubBossSecret(u.username, BOSS_PUBLIC_LABEL) : u.username;
      const safeDisplayName = boss ? scrubBossSecret(u.displayName, `EARTH ONE · ${BOSS_PUBLIC_LABEL}`) : u.displayName;
      const byField = canSearchByField(q, { id: u.id, username: safeUsername, displayName: safeDisplayName }, priv);
      const byEarthId = !!memberNum && !!cleanQ && (memberNum === cleanQ || memberNum.includes(cleanQ));
      const byEmail = !boss && q.includes('@') && !q.startsWith('@') && !!email && email === q;
      const byPhone = !boss && digitsOnly.length >= 6 && !!phone && phone.endsWith(digitsOnly);
      if (!byField && !byEarthId && !byEmail && !byPhone) return false;
      const isFriend = viewerId ? this.getFriendIds(viewerId).includes(u.id) : false;
      if (!canViewProfileByPolicy(false, isFriend, false, priv)) return false;
      return true;
    });
    matches.sort((a, b) => {
      const aReg = !a.id.startsWith('u_') ? 1 : 0;
      const bReg = !b.id.startsWith('u_') ? 1 : 0;
      if (aReg !== bReg) return bReg - aReg;
      return (b.isOnline ? 1 : 0) - (a.isOnline ? 1 : 0);
    });
    return matches.slice(0, limit);
  }

  getFriendIds(userId: string): string[] {
    const u = this.users.find(x => x.id === userId);
    return Array.isArray(u?.friendIds) ? u!.friendIds! : [];
  }

  sendFriendRequest(fromUserId: string, toUserId: string, message?: string): FriendRequest {
    const perm = this.canSendFriendRequestFrom(fromUserId, toUserId);
    if (!perm.ok) throw new Error(perm.error || 'Cannot send friend request.');
    const existing = this.friendRequests.find(r => r.fromUserId === fromUserId && r.toUserId === toUserId && r.status === 'pending');
    if (existing) return existing;
    const reverse = this.friendRequests.find(r => r.fromUserId === toUserId && r.toUserId === fromUserId && r.status === 'pending');
    if (reverse) { return this.respondFriendRequest(reverse.id, toUserId, true); }
    const req: FriendRequest = { id: `fr_${Date.now()}_${Math.random().toString(36).slice(2,6)}`, fromUserId, toUserId, status: 'pending', message, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    this.friendRequests.unshift(req);
    this.saveToDisk();
    return req;
  }

  respondFriendRequest(requestId: string, actorUserId: string, accept: boolean): FriendRequest {
    const req = this.friendRequests.find(r => r.id === requestId);
    if (!req) throw new Error('Friend request not found');
    if (req.toUserId !== actorUserId) throw new Error('Forbidden');
    if (req.status !== 'pending') return req;
    req.status = accept ? 'accepted' : 'rejected';
    req.updatedAt = new Date().toISOString();
    if (accept) {
      const a = this.users.find(u => u.id === req.fromUserId);
      const b = this.users.find(u => u.id === req.toUserId);
      if (a) { a.friendIds = Array.from(new Set([...(a.friendIds||[]), req.toUserId])); }
      if (b) { b.friendIds = Array.from(new Set([...(b.friendIds||[]), req.fromUserId])); }
    }
    this.saveToDisk();
    return req;
  }

  removeFriend(userId: string, otherUserId: string) {
    const a = this.users.find(u => u.id === userId);
    const b = this.users.find(u => u.id === otherUserId);
    if (a) a.friendIds = (a.friendIds||[]).filter(id => id !== otherUserId);
    if (b) b.friendIds = (b.friendIds||[]).filter(id => id !== userId);
    this.saveToDisk();
  }

  blockUser(userId: string, otherUserId: string) {
    if (userId === otherUserId) return;
    const list = this.blockedBy[userId] || [];
    if (!list.includes(otherUserId)) list.push(otherUserId);
    this.blockedBy[userId] = list;
    this.removeFriend(userId, otherUserId);
    // cancel pending friend requests between them
    for (const r of this.friendRequests) {
      if (r.status !== 'pending') continue;
      if ((r.fromUserId === userId && r.toUserId === otherUserId) || (r.fromUserId === otherUserId && r.toUserId === userId)) {
        r.status = 'rejected'; r.updatedAt = new Date().toISOString();
      }
    }
    this.saveToDisk();
  }

  unblockUser(userId: string, otherUserId: string) {
    this.blockedBy[userId] = (this.blockedBy[userId]||[]).filter(id => id !== otherUserId);
    this.saveToDisk();
  }

  canAccessConversation(userId: string, conv: Conversation): boolean {
    if (!conv) return false;
    if (conv.type === 'global_channel' || conv.type === 'country_room') return true;
    return Array.isArray(conv.participantIds) && conv.participantIds.includes(userId);
  }

  ensureMessageDefaults(msg: ChatMessage): ChatMessage {
    if (!msg.status) msg.status = 'sent';
    if (!Array.isArray(msg.deliveredTo)) msg.deliveredTo = [];
    if (!Array.isArray(msg.readBy)) msg.readBy = [];
    if (!Array.isArray(msg.deletedFor)) msg.deletedFor = [];
    return msg;
  }



  markConversationRead(conversationId: string, userId: string, opts?: { allowReadReceipt?: boolean }) {
    const now = new Date().toISOString();
    const allowReadReceipt = opts?.allowReadReceipt ?? this.shouldSendReadReceipt(userId);
    let changed = false;
    for (const m of this.messages) {
      if (m.conversationId !== conversationId) continue;
      if (m.senderId === userId) continue;
      if ((m as any).recalled) continue;
      // delivered can be tracked for transport; read receipt visibility controlled separately
      if (!(m.deliveredTo||[]).includes(userId)) { m.deliveredTo = [...(m.deliveredTo||[]), userId]; changed = true; }
      if (allowReadReceipt) {
        if (!(m.readBy||[]).includes(userId)) { m.readBy = [...(m.readBy||[]), userId]; changed = true; }
        if (m.status !== 'read') { m.status = 'read'; changed = true; }
      }
      if (!m.updatedAt) m.updatedAt = now;
    }
    const markedNotifs = this.markConversationNotificationsRead(userId, conversationId);
    if (markedNotifs > 0) changed = true;
    if (changed) this.saveToDisk();
    return { changed, markedNotifs };
  }

  createGroupConversation(ownerId: string, name: string, memberIds: string[], avatar?: string): Conversation | null {
    const owner = this.users.find(u => u.id === ownerId);
    if (!owner) return null;
    // 普通会员建群不能拉入夫妻固定账号（对建群者不可见的人一律剔除）。
    const visibleMemberIds = memberIds.filter(id => !this.isHiddenFromViewer(ownerId, id));
    const uniq = Array.from(new Set([ownerId, ...visibleMemberIds.filter(id => this.users.some(u=>u.id===id))]));
    if (uniq.length < 2) throw new Error('Group requires at least 2 members.');
    const now = new Date().toISOString();
    const conv: Conversation = { id: `group_${Date.now()}_${Math.random().toString(36).slice(2,6)}`, type: 'group', name: name || 'New Group', participantIds: uniq, adminIds: [ownerId], ownerId, avatar, createdAt: now, updatedAt: now, lastMessage: 'Group created', lastMessageAt: now, channel: 'earthone' };
    this.conversations.unshift(conv);
    this.saveToDisk();
    return conv;
  }

  updateGroupMembers(actorId: string, conversationId: string, addIds: string[] = [], removeIds: string[] = []) {
    const conv = this.conversations.find(c => c.id === conversationId && c.type === 'group');
    if (!conv) throw new Error('Group not found');
    const isAdmin = conv.ownerId === actorId || (conv.adminIds||[]).includes(actorId);
    if (!isAdmin) throw new Error('Forbidden');
    const set = new Set(conv.participantIds);
    // 普通会员拉人进群不能拉入夫妻固定账号。
    addIds.forEach(id => { if (!this.isHiddenFromViewer(actorId, id) && this.users.some(u=>u.id===id)) set.add(id); });
    removeIds.forEach(id => { if (id !== conv.ownerId) set.delete(id); });
    conv.participantIds = Array.from(set);
    conv.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return conv;
  }

  leaveGroup(userId: string, conversationId: string) {
    const conv = this.conversations.find(c => c.id === conversationId && c.type === 'group');
    if (!conv) throw new Error('Group not found');
    conv.participantIds = (conv.participantIds||[]).filter(id => id !== userId);
    conv.adminIds = (conv.adminIds||[]).filter(id => id !== userId);
    if (conv.ownerId === userId) {
      conv.ownerId = conv.adminIds?.[0] || conv.participantIds[0];
      if (conv.ownerId && !(conv.adminIds||[]).includes(conv.ownerId)) conv.adminIds = [conv.ownerId, ...(conv.adminIds||[])];
    }
    conv.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return conv;
  }

  recallMessage(userId: string, conversationId: string, messageId: string) {
    const msg = this.messages.find(m => m.id === messageId && m.conversationId === conversationId);
    if (!msg) throw new Error('Message not found');
    if (msg.senderId !== userId) throw new Error('Forbidden');
    msg.recalled = true; msg.recalledAt = new Date().toISOString(); msg.content = ''; msg.translatedContent = undefined; msg.attachments = []; msg.reactions = undefined; msg.updatedAt = msg.recalledAt;
    const conv = this.conversations.find(c => c.id === conversationId);
    if (conv) { conv.lastMessage = 'Message recalled'; conv.lastMessageAt = msg.recalledAt; }
    this.saveToDisk();
    return msg;
  }

  deleteMessageForUser(userId: string, conversationId: string, messageId: string) {
    const conv = this.conversations.find(c => c.id === conversationId);
    if (!conv || !this.canAccessConversation(userId, conv)) throw new Error('Forbidden');
    const msg = this.messages.find(m => m.id === messageId && m.conversationId === conversationId);
    if (!msg) throw new Error('Message not found');
    msg.deletedFor = Array.from(new Set([...(msg.deletedFor||[]), userId]));
    this.saveToDisk();
    return msg;
  }

  toggleMessageReaction(userId: string, conversationId: string, messageId: string, rawEmoji: string) {
    const conv = this.conversations.find(c => c.id === conversationId);
    if (!conv || !this.canAccessConversation(userId, conv)) throw new Error('Forbidden');
    const msg = this.messages.find(m => m.id === messageId && m.conversationId === conversationId);
    if (!msg || msg.recalled) throw new Error('Message not found');
    const emoji = String(rawEmoji || '').trim();
    if (!emoji || emoji.length > 16) throw new Error('Invalid reaction');
    const current: Record<string, string[]> = { ...(msg.reactions || {}) };
    const list = Array.isArray(current[emoji]) ? [...current[emoji]] : [];
    const idx = list.indexOf(userId);
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.push(userId);
    }
    if (list.length > 0) {
      current[emoji] = list;
    } else {
      delete current[emoji];
    }
    msg.reactions = Object.keys(current).length ? current : undefined;
    msg.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return msg;
  }

  findUserByEmail(email: string) {
    const e = email.trim().toLowerCase();
    return this.users.find(u => (u.email||'').toLowerCase() === e) || null;
  }
  findUserByPhone(phone: string) {
    return this.users.find(u => u.phone === phone) || null;
  }
  upsertLinkedIdentity(user: User, identity: LinkedIdentity) {
    const provider = identity?.provider;
    const providerUserId = identity?.providerUserId != null ? String((identity as any).providerUserId) : '';
    if (provider && providerUserId) {
      const owner = this.findUserByLinkedIdentity(provider as any, providerUserId);
      if (owner && owner.id !== user.id) throw new Error('This external identity is already linked to another account.');
    }
    if (provider === 'phone' && (identity as any)?.phone) {
      const owner = this.findUserByPhone(String((identity as any).phone));
      if (owner && owner.id !== user.id) throw new Error('Phone number is already linked to another account.');
    }
    if (provider === 'email' && (identity as any)?.email) {
      const owner = this.findUserByEmail(String((identity as any).email));
      if (owner && owner.id !== user.id) throw new Error('Email is already linked to another account.');
    }
    const list = Array.isArray(user.linkedIdentities) ? user.linkedIdentities : [];
    const idx = list.findIndex(i => i.provider === identity.provider);
    if (idx >= 0) list[idx] = { ...list[idx], ...identity }; else list.push(identity);
    user.linkedIdentities = list;
  }




  transferGroupOwner(actorId: string, conversationId: string, newOwnerId: string) {
    const conv = this.conversations.find(c => c.id === conversationId && c.type === 'group');
    if (!conv) throw new Error('Group not found');
    if (conv.ownerId !== actorId) throw new Error('Forbidden');
    if (!(conv.participantIds||[]).includes(newOwnerId)) throw new Error('New owner must be a group member');
    conv.ownerId = newOwnerId;
    conv.adminIds = Array.from(new Set([newOwnerId, ...(conv.adminIds||[])]));
    conv.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return conv;
  }

  renameGroup(actorId: string, conversationId: string, name?: string, avatar?: string) {
    const conv = this.conversations.find(c => c.id === conversationId && c.type === 'group');
    if (!conv) throw new Error('Group not found');
    const isAdmin = conv.ownerId === actorId || (conv.adminIds||[]).includes(actorId);
    if (!isAdmin) throw new Error('Forbidden');
    if (typeof name === 'string' && name.trim()) conv.name = name.trim().slice(0, 80);
    if (typeof avatar === 'string') conv.avatar = avatar;
    conv.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return conv;
  }
  setGroupAdmins(actorId: string, conversationId: string, adminIds: string[]) {
    const conv = this.conversations.find(c => c.id === conversationId && c.type === 'group');
    if (!conv) throw new Error('Group not found');
    if (conv.ownerId !== actorId) throw new Error('Forbidden');
    const valid = adminIds.filter(id => (conv.participantIds||[]).includes(id));
    conv.adminIds = Array.from(new Set([conv.ownerId, ...valid]));
    conv.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return conv;
  }
  getPublicProfile(viewerId: string, userId: string) {
    // Legacy helper: delegate to privacy-enforced view to avoid unmasked leaks
    const view = this.getPublicProfileView(viewerId, userId) as any;
    if (!view) return null;
    if (view.isSelf) return view; // caller expecting self/public shape should handle; kept for compat
    if (view.restricted) return null;
    return { user: view.user, isFriend: !!view.isFriend, blocked: !!view.blocked, pendingRequest: view.pendingRequest || null };
  }

  setPasswordForUser(userId: string, newPassword: string) {
    const acc = this.accounts.get(userId);
    if (!acc) throw new Error('Account not found');
    const salt = crypto.randomBytes(16).toString('hex');
    acc.salt = salt;
    acc.passwordHash = this.hashPassword(newPassword, salt);
    this.accounts.set(userId, acc);
    if (acc.email) this.accounts.set(acc.email.toLowerCase(), acc);
    const u = this.users.find(x=>x.id===userId);
    if (u) this.accounts.set(u.username.toLowerCase(), acc);
    this.saveToDisk();
  }

  bindEmail(userId: string, email: string) {
    const u = this.users.find(x=>x.id===userId);
    if (!u) throw new Error('User not found');
    const e = email.trim().toLowerCase();
    const owner = this.findUserByEmail(e);
    if (owner && owner.id !== userId) throw new Error('Email is already linked to another account.');
    u.email = e; (u as any).emailVerified = true;
    this.upsertLinkedIdentity(u, { provider: 'email' as any, providerUserId: e, email: e, linkedAt: new Date().toISOString() } as any);
    const acc = this.accounts.get(userId); if (acc) { acc.email = e; this.accounts.set(e, acc); }
    this.saveToDisk(); return u;
  }

  bindPhone(userId: string, phone: string) {
    const u = this.users.find(x=>x.id===userId);
    if (!u) throw new Error('User not found');
    const owner = this.findUserByPhone(phone);
    if (owner && owner.id !== userId) throw new Error('Phone number is already linked to another account.');
    u.phone = phone; (u as any).phoneVerified = true;
    this.upsertLinkedIdentity(u, { provider: 'phone' as any, providerUserId: phone, phone, linkedAt: new Date().toISOString() } as any);
    this.saveToDisk(); return u;
  }

  unlinkIdentity(userId: string, provider: string) {
    const u = this.users.find(x=>x.id===userId);
    if (!u) throw new Error('User not found');
    const before = (u.linkedIdentities||[]).length;
    u.linkedIdentities = (u.linkedIdentities||[]).filter(i => i.provider !== provider);
    if ((u.linkedIdentities||[]).length === before) throw new Error('Identity not linked');
    if (provider === 'phone') { delete (u as any).phone; (u as any).phoneVerified = false; }
    if (provider === 'email') { /* keep primary email for account recovery */ (u as any).emailVerified = false; }
    this.saveToDisk(); return u;
  }



  isLoginLocked(key: string): { locked: boolean; retryAfterMs?: number } {
    const e = this.loginFailures[key];
    if (!e?.lockedUntil) return { locked: false };
    if (e.lockedUntil <= Date.now()) { delete this.loginFailures[key]; this.saveToDisk(); return { locked: false }; }
    return { locked: true, retryAfterMs: e.lockedUntil - Date.now() };
  }
  recordLoginFailure(key: string, max = 5, windowMs = 15*60*1000, lockMs = 15*60*1000) {
    const now = Date.now();
    const e = this.loginFailures[key];
    if (!e || (now - e.lastAt) > windowMs) this.loginFailures[key] = { count: 1, lastAt: now };
    else { e.count += 1; e.lastAt = now; if (e.count >= max) e.lockedUntil = now + lockMs; }
    this.saveToDisk();
  }
  clearLoginFailures(key: string) { if (this.loginFailures[key]) { delete this.loginFailures[key]; this.saveToDisk(); } }

  // 审查第 5 批⑤：loginFailures（登录失败计数，即报告所指 authAttempts）key 只增不删。
  // 周期清扫超过 24 小时且未处于锁定期的条目，返回清理条数。
  pruneStaleLoginFailures(now = Date.now()): number {
    let removed = 0;
    for (const [key, e] of Object.entries(this.loginFailures)) {
      const locked = e.lockedUntil && e.lockedUntil > now;
      if (!locked && now - (e.lastAt || 0) > 24 * 60 * 60 * 1000) {
        delete this.loginFailures[key];
        removed += 1;
      }
    }
    if (removed > 0) this.saveToDisk();
    return removed;
  }

  // Digital Library Methods

  /** Removes persisted junk/bulletin/verdict/duplicate books while strictly preserving user uploads & local vault files. */
  purgeJunkCatalogBooks(): number {
    const before = this.books.length;
    const seenTitleKeys = new Set<string>();
    const kept: Book[] = [];
    for (const book of this.books) {
      const b: any = book;
      const isUserOwned =
        b.origin === "user_upload" ||
        Boolean(b.uploadedByUserId) ||
        String(b.id || "").startsWith("local_") ||
        (typeof b.pdfUrl === "string" && b.pdfUrl.startsWith("/books/"));
      if (isUserOwned) {
        kept.push(book);
        continue;
      }
      const hasFileOrReader = Boolean(b.pdfUrl || b.epubUrl || b.externalReadUrl);
      const loaded = Array.isArray(b.chapters) && b.chapters.length > 0 ? b : this.loadBookContent({ ...b });
      const totalChars = Array.isArray(loaded.chapters)
        ? loaded.chapters.reduce((sum: number, ch: any) => sum + String(ch?.content || "").length, 0)
        : 0;
      const isJunk = isCatalogJunkBook({
        title: b.title,
        author: b.author,
        source: b.connectorId || b.source,
        description: b.description,
        hasFileOrReader,
        charCount: totalChars > 0 ? totalChars : undefined,
      });
      if (isJunk) continue;
      const key = normalizeBookTitleKey(b.title);
      if (key && seenTitleKeys.has(key)) continue;
      if (key) seenTitleKeys.add(key);
      kept.push(book);
    }
    this.books = kept;
    return before - kept.length;
  }

  addBook(book: Book): Book {
    // 入库时间戳：主页书架按最新 20 本滚动排序靠它（2026-12-15）
    if (!(book as any).importedAt) (book as any).importedAt = new Date().toISOString();
    this.writeBookContent(book);
    const existing = this.books.find(b => b.id === book.id);
    if (existing) {
      // Refresh content but keep reading progress
      existing.chapters = book.chapters;
      existing.description = book.description;
      existing.coverImage = book.coverImage || existing.coverImage;
      this.writeBookContent(existing);
      this.saveToDisk();
      return existing;
    }
    this.books.unshift(book);
    this.saveToDisk();
    return book;
  }

  updateBook(bookId: string, updates: Partial<Book>): Book | null {
    const book = this.books.find(b => b.id === bookId);
    if (!book) return null;
    Object.assign(book, updates);
    if (updates.chapters) this.writeBookContent(book);
    this.saveToDisk();
    return book;
  }

  deleteBook(bookId: string): boolean {
    const initial = this.books.length;
    this.books = this.books.filter(b => b.id !== bookId);
    this.bookShelf = this.bookShelf.filter(s => s.bookId !== bookId);
    this.bookAnnotations = this.bookAnnotations.filter(a => a.bookId !== bookId);
    // Remove the extracted content file (best-effort)
    try { fs.unlinkSync(this.bookContentFile(bookId)); } catch { /* ignore */ }
    if (this.books.length !== initial) {
      this.saveToDisk();
      return true;
    }
    return false;
  }

  updateReadingProgress(bookId: string, progress: number): Book | null {
    const book = this.books.find(b => b.id === bookId);
    if (!book) return null;
    book.readProgress = Math.min(100, Math.max(0, progress));
    this.saveToDisk();
    return book;
  }

  // ---- Personal Bookshelf Methods ----
  getBookShelf(userId: string): BookShelfItem[] {
    return this.bookShelf.filter(s => s.userId === userId);
  }

  /** 游客临时书架 3 天清空（2026-12-13）：只删 guesttemp: 前缀且 updatedAt 早于截止时间的项，真删落盘。 */
  purgeExpiredGuestShelf(cutoffIso: string): number {
    const before = this.bookShelf.length;
    this.bookShelf = this.bookShelf.filter(
      s => !(s.userId.startsWith('guesttemp:') && String(s.updatedAt || s.savedAt || '') < cutoffIso),
    );
    const removed = before - this.bookShelf.length;
    if (removed > 0) this.saveToDisk();
    return removed;
  }

  addToBookShelf(userId: string, bookId: string, status: BookshelfStatus = 'want_to_read'): BookShelfItem {
    const existing = this.bookShelf.find(s => s.userId === userId && s.bookId === bookId);
    if (existing) {
      existing.status = status;
      existing.updatedAt = new Date().toISOString();
      this.saveToDisk();
      return existing;
    }
    const item: BookShelfItem = {
      id: `shelf_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      userId,
      bookId,
      status,
      progress: 0,
      savedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    this.bookShelf.push(item);
    this.saveToDisk();
    return item;
  }

  removeFromBookShelf(userId: string, bookId: string): boolean {
    const initial = this.bookShelf.length;
    this.bookShelf = this.bookShelf.filter(s => !(s.userId === userId && s.bookId === bookId));
    if (this.bookShelf.length !== initial) {
      this.saveToDisk();
      return true;
    }
    return false;
  }

  updateBookShelfProgress(userId: string, bookId: string, progress: number): BookShelfItem | null {
    const item = this.bookShelf.find(s => s.userId === userId && s.bookId === bookId);
    if (!item) return null;
    item.progress = Math.min(100, Math.max(0, progress));
    item.updatedAt = new Date().toISOString();
    if (progress >= 100 && item.status !== 'finished') {
      item.status = 'finished';
    }
    this.saveToDisk();
    return item;
  }

  updateBookShelfReadingState(userId: string, bookId: string, chapterId: string, progress: number): BookShelfItem | null {
    const item = this.bookShelf.find(s => s.userId === userId && s.bookId === bookId);
    if (!item) return null;
    item.lastReadChapterId = chapterId;
    item.progress = Math.min(100, Math.max(0, progress));
    item.updatedAt = new Date().toISOString();
    if (item.progress >= 100 && item.status !== 'finished') {
      item.status = 'finished';
    } else if (item.progress > 0 && item.status === 'want_to_read') {
      item.status = 'reading';
    }
    this.saveToDisk();
    return item;
  }

  getBookShelfItem(userId: string, bookId: string): BookShelfItem | undefined {
    return this.bookShelf.find(s => s.userId === userId && s.bookId === bookId);
  }

  saveBookReadingProgress(
    userId: string,
    bookId: string,
    payload: {
      progress: number;
      chapterId?: string;
      pageNumber?: number;
      totalPages?: number;
      scrollRatio?: number;
      segmentIndex?: number;
      cfi?: string;
      clientUpdatedAt?: string;
      /** Locator 化位置（Round 2B 增量）：清洗后按 updatedAt last-write-wins 存入 item.locator */
      locator?: unknown;
      /** Versioned format-aware location; additive beside the historic segment locator. */
      readerLocation?: unknown;
    }
  ): BookShelfItem {
    const now = new Date().toISOString();
    let item = this.bookShelf.find(s => s.userId === userId && s.bookId === bookId);
    const clampedProgress = Math.min(100, Math.max(0, Math.round(Number(payload.progress) || 0)));

    // Never allow a stale/offline older record to overwrite a newer server reading position
    if (item && payload.clientUpdatedAt) {
      const incomingMs = Date.parse(payload.clientUpdatedAt);
      const existingMs = Date.parse(item.updatedAt || '');
      if (Number.isFinite(incomingMs) && Number.isFinite(existingMs) && incomingMs + 1000 < existingMs) {
        return item;
      }
    }

    if (!item) {
      item = {
        id: `shelf_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        userId,
        bookId,
        status: clampedProgress >= 99 ? 'finished' : 'reading',
        progress: clampedProgress,
        savedAt: now,
        updatedAt: now,
      };
      this.bookShelf.push(item);
    }

    item.progress = clampedProgress;
    if (typeof payload.chapterId === 'string' && payload.chapterId.trim()) {
      item.lastReadChapterId = payload.chapterId.trim();
    }
    if (typeof payload.pageNumber === 'number' && Number.isFinite(payload.pageNumber) && payload.pageNumber >= 1) {
      item.lastReadPage = Math.floor(payload.pageNumber);
    }
    if (typeof payload.totalPages === 'number' && Number.isFinite(payload.totalPages) && payload.totalPages >= 1) {
      item.totalPages = Math.floor(payload.totalPages);
    }
    if (typeof payload.scrollRatio === 'number' && Number.isFinite(payload.scrollRatio)) {
      item.lastReadScrollRatio = Math.min(1, Math.max(0, payload.scrollRatio));
    }
    if (typeof payload.segmentIndex === 'number' && Number.isFinite(payload.segmentIndex) && payload.segmentIndex >= 0) {
      item.lastReadSegmentIndex = Math.floor(payload.segmentIndex);
    }
    if (typeof payload.cfi === 'string' && payload.cfi.trim()) {
      item.lastReadEpubCfi = payload.cfi.trim();
    }
    // Locator 同步（增量）：清洗非法值直接忽略（不影响旧字段保存）；
    // 冲突按 locator.updatedAt last-write-wins，旧的离线记录不覆盖新位置。
    if (payload.locator !== undefined) {
      const incomingLocator = sanitizeLocator(payload.locator, bookId);
      if (incomingLocator) {
        const winner = mergeLocator(item.locator, incomingLocator);
        if (winner) {
          item.locator = winner;
          // Locator 胜出时同步旧锚点字段，保证旧客户端/旧恢复路径看到同一位置
          if (winner === incomingLocator) {
            item.lastReadSegmentIndex = winner.segmentIndex;
            if (winner.chapterId) item.lastReadChapterId = winner.chapterId;
          }
        }
      }
    }
    if (payload.readerLocation !== undefined) {
      const incomingLocation = sanitizeBookReadingLocation(payload.readerLocation, bookId);
      if (incomingLocation) {
        item.readerLocation = mergeBookReadingLocation(item.readerLocation, incomingLocation);
        // Keep the long-standing page/CFI/segment columns populated for older clients.
        const position = item.readerLocation.locator;
        if (position.type === 'epub-cfi') item.lastReadEpubCfi = position.cfi;
        else if (position.type === 'pdf-page') {
          item.lastReadPage = position.page;
          if (position.pageCount) item.totalPages = position.pageCount;
        } else {
          if (position.segmentIndex !== undefined) item.lastReadSegmentIndex = position.segmentIndex;
          if (position.chapterId) item.lastReadChapterId = position.chapterId;
          if (position.scrollRatio !== undefined) item.lastReadScrollRatio = position.scrollRatio;
        }
      }
    }
    const incomingMs = payload.clientUpdatedAt ? Date.parse(payload.clientUpdatedAt) : NaN;
    const nowMs = Date.now();
    item.updatedAt =
      Number.isFinite(incomingMs) && incomingMs <= nowMs + 60_000
        ? new Date(Math.max(incomingMs, Date.parse(item.updatedAt || '') || 0)).toISOString()
        : now;

    if (item.progress >= 99 && item.status !== 'finished') {
      item.status = 'finished';
    } else if (item.progress > 0 && item.status === 'want_to_read') {
      item.status = 'reading';
    }

    const book = this.books.find(b => b.id === bookId);
    if (book) {
      book.readProgress = clampedProgress;
    }

    this.saveToDisk();
    return item;
  }

  updateBookShelfEpubReadingState(
    userId: string,
    bookId: string,
    cfi: string,
    progress: number,
    clientUpdatedAt?: string
  ): BookShelfItem | null {
    const item = this.bookShelf.find(s => s.userId === userId && s.bookId === bookId);
    if (!item) return null;
    if (clientUpdatedAt) {
      const incomingMs = Date.parse(clientUpdatedAt);
      const existingMs = Date.parse(item.updatedAt || '');
      if (Number.isFinite(incomingMs) && Number.isFinite(existingMs) && incomingMs + 1000 < existingMs) {
        return item;
      }
    }
    item.lastReadEpubCfi = cfi;
    item.progress = Math.min(100, Math.max(0, progress));
    item.updatedAt = new Date().toISOString();
    if (item.progress >= 100 && item.status !== 'finished') {
      item.status = 'finished';
    } else if (item.progress > 0 && item.status === 'want_to_read') {
      item.status = 'reading';
    }
    this.saveToDisk();
    return item;
  }

  updateBookShelfMeta(
    userId: string,
    bookId: string,
    patch: { isFavorite?: boolean; collections?: string[]; status?: BookshelfStatus }
  ): BookShelfItem {
    const now = new Date().toISOString();
    let item = this.bookShelf.find(s => s.userId === userId && s.bookId === bookId);
    if (!item) {
      item = {
        id: `shelf_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        userId,
        bookId,
        status: patch.status || (patch.isFavorite ? 'favorite' : 'want_to_read'),
        progress: 0,
        savedAt: now,
        updatedAt: now,
      };
      this.bookShelf.push(item);
    }
    if (typeof patch.isFavorite === 'boolean') {
      item.isFavorite = patch.isFavorite;
    }
    if (Array.isArray(patch.collections)) {
      item.collections = Array.from(
        new Set(
          patch.collections
            .map((c) => String(c || '').trim().slice(0, 60))
            .filter(Boolean)
        )
      ).slice(0, 24);
    }
    if (patch.status && ['reading', 'finished', 'want_to_read', 'favorite'].includes(patch.status)) {
      item.status = patch.status;
    }
    item.updatedAt = now;
    this.saveToDisk();
    return item;
  }

  addAnnotation(
    bookId: string,
    chapterId: string,
    selectedText: string,
    note: string,
    aiExplanation?: string,
    userId?: string,
    extra?: {
      color?: BookAnnotation['color'];
      kind?: BookAnnotation['kind'];
      pageIndex?: number;
      readerLocation?: BookReadingPosition;
      quoteContext?: BookAnnotation['quoteContext'];
    }
  ): BookAnnotation {
    const ann: BookAnnotation = {
      id: `ann_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      bookId,
      chapterId,
      selectedText,
      note,
      aiExplanation,
      ...(extra?.color ? { color: extra.color } : {}),
      ...(extra?.kind ? { kind: extra.kind } : {}),
      ...(typeof extra?.pageIndex === 'number' ? { pageIndex: extra.pageIndex } : {}),
      ...(extra?.readerLocation ? { readerLocation: extra.readerLocation } : {}),
      ...(extra?.quoteContext ? { quoteContext: extra.quoteContext } : {}),
      ...(userId ? { userId } : {}),
      createdAt: new Date().toISOString()
    };
    this.bookAnnotations.push(ann);
    this.saveToDisk();
    return ann;
  }

  deleteAnnotation(bookId: string, annotationId: string, userId?: string): boolean {
    const idx = this.bookAnnotations.findIndex(
      (a) => a.id === annotationId && a.bookId === bookId && (!a.userId || a.userId === userId)
    );
    if (idx === -1) return false;
    this.bookAnnotations.splice(idx, 1);
    this.saveToDisk();
    return true;
  }

  addUserAnnotation(
    userId: string,
    bookId: string,
    chapterId: string,
    selectedText: string,
    note: string,
    aiExplanation: string,
    citation: NonNullable<BookAnnotation['citation']>
  ): BookAnnotation {
    const annotation: BookAnnotation = {
      id: `ann_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      userId,
      bookId,
      chapterId,
      selectedText,
      note,
      aiExplanation,
      citation,
      createdAt: new Date().toISOString()
    };
    this.bookAnnotations.push(annotation);
    this.saveToDisk();
    return annotation;
  }

  getAnnotations(bookId: string, userId?: string): BookAnnotation[] {
    return this.bookAnnotations.filter(a => a.bookId === bookId && (!a.userId || a.userId === userId));
  }

  // Web Crawler Methods
  createCrawlerTask(name: string, targetDomain: string, startUrl: string, maxPages: number = 25): CrawlerTask {
    const task: CrawlerTask = {
      id: `task_${Date.now()}`,
      name,
      targetDomain,
      startUrl,
      maxPages,
      status: 'idle',
      pagesCrawled: 0,
      respectsRobotsTxt: true
    };
    this.crawlerTasks.unshift(task);
    this.saveToDisk();
    return task;
  }

  async executeCrawl(taskId: string): Promise<{ success: boolean; newPagesCount: number; error?: string }> {
    // Serialize the full async crawl lifecycle to avoid read-modify-write
    // interleaving with other mutations during the awaited network crawl.
    return this.mutate(async () => {
      const task = this.crawlerTasks.find(t => t.id === taskId);
      if (!task) return { success: false, newPagesCount: 0, error: 'Task not found' };

      task.status = 'running';
      task.lastRunAt = new Date().toISOString();
      this.saveToDisk();

      try {
        const results = await crawlWebsite(task.startUrl, task.maxPages, task.respectsRobotsTxt);

        const newPages: CrawledPage[] = results.map((r, i) => ({
          id: `crawled_${Date.now()}_${i}`,
          taskId: task.id,
          url: r.url,
          title: r.title,
          author: r.author,
          cleanContent: r.cleanContent,
          crawledAt: new Date().toISOString(),
          status: 'pending_review' as const
        }));

        if (newPages.length > 0) {
          this.crawledPages.unshift(...newPages);
        }
        task.pagesCrawled += newPages.length;
        task.status = newPages.length > 0 ? 'completed' : 'error';
        this.saveToDisk();

        return {
          success: newPages.length > 0,
          newPagesCount: newPages.length,
          error: newPages.length === 0 ? 'No pages could be extracted from this site (blocked, empty, or unreachable).' : undefined
        };
      } catch (err: any) {
        task.status = 'error';
        try { this.saveToDisk(); } catch { /* best effort on error path */ }
        return { success: false, newPagesCount: 0, error: err.message || 'Crawl failed' };
      }
    });
  }

  approveCrawledPage(pageId: string): CrawledPage | null {
    const page = this.crawledPages.find(p => p.id === pageId);
    if (!page) return null;
    page.status = 'approved';

    // Ingest into Digital Library
    const book: Book = {
      id: `ingested_${page.id}`,
      title: page.title,
      author: page.author,
      category: 'science',
      language: 'en',
      source: 'Open Access',
      coverImage: '/earth-one-cover.jpg',
      description: `Ingested from ${page.url} via EARTH ONE Ingestion Core.`,
      readProgress: 0,
      chapters: [
        {
          id: 'ch1',
          title: 'Full Ingested Text',
          content: page.cleanContent
        }
      ]
    };

    this.books.unshift(book);
    this.saveToDisk();
    return page;
  }

  // Web Browser Methods
  addBookmark(bm: { title: string; url: string; category?: string }): BrowserBookmark {
    const bookmark: BrowserBookmark = {
      id: `bm_${Date.now()}`,
      title: bm.title,
      url: bm.url,
      category: bm.category || 'General',
      createdAt: new Date().toISOString()
    };
    this.browserBookmarks.unshift(bookmark);
    this.saveToDisk();
    return bookmark;
  }

  saveArticleToKnowledge(articleData: Partial<SavedArticle>, userId: string): SavedArticle {
    const saved: SavedArticle = {
      id: `art_${Date.now()}`,
      url: articleData.url || '',
      title: articleData.title || 'Untitled Web Harvest',
      author: articleData.author || 'Web Author',
      content: articleData.content || '',
      aiSummary: articleData.aiSummary || '',
      savedAt: new Date().toISOString(),
      tags: articleData.tags || ['Web Knowledge'],
      userId
    };
    this.savedArticles.unshift(saved);
    this.saveToDisk();
    return saved;
  }

  deleteSavedArticle(id: string): boolean {
    const initial = this.savedArticles.length;
    this.savedArticles = this.savedArticles.filter(a => a.id !== id);
    if (this.savedArticles.length !== initial) {
      this.saveToDisk();
      return true;
    }
    return false;
  }
  // -------------------------------------------------------------------------
  // Notifications
  // -------------------------------------------------------------------------
  getDefaultNotificationPrefs() {
    return {
      friendRequests: true,
      friendAccepted: true,
      groupEvents: true,
      messages: true,
      desktop: true,
      sound: false,
      dndEnabled: false,
      dndStart: '22:00',
      dndEnd: '08:00',
    };
  }

  getNotificationPrefs(userId: string) {
    const base = this.getDefaultNotificationPrefs();
    const cur = this.notificationPrefs[userId] || {};
    const next: any = { ...base, ...cur };
    if (typeof next.friendAccepted !== 'boolean') next.friendAccepted = typeof cur.friendRequests === 'boolean' ? cur.friendRequests : base.friendAccepted;
    const boolKeys = ['friendRequests','friendAccepted','groupEvents','messages','desktop','sound','dndEnabled'];
    for (const k of boolKeys) if (typeof (next as any)[k] !== 'boolean') (next as any)[k] = (base as any)[k];
    const timeRe = /^([01]\d|2[0-3]):([0-5]\d)$/;
    next.dndStart = typeof next.dndStart === 'string' && timeRe.test(next.dndStart.slice(0,5)) ? next.dndStart.slice(0,5) : base.dndStart;
    next.dndEnd = typeof next.dndEnd === 'string' && timeRe.test(next.dndEnd.slice(0,5)) ? next.dndEnd.slice(0,5) : base.dndEnd;
    return next;
  }

  setNotificationPrefs(userId: string, patch: any) {
    const cur = this.getNotificationPrefs(userId);
    const next = { ...cur };
    const boolKeys = ['friendRequests','friendAccepted','groupEvents','messages','desktop','sound','dndEnabled'];
    for (const k of boolKeys) if (typeof patch?.[k] === 'boolean') next[k] = patch[k];
    const timeRe = /^([01]\d|2[0-3]):([0-5]\d)$/;
    if (typeof patch?.dndStart === 'string' && timeRe.test(patch.dndStart.slice(0,5))) next.dndStart = patch.dndStart.slice(0,5);
    if (typeof patch?.dndEnd === 'string' && timeRe.test(patch.dndEnd.slice(0,5))) next.dndEnd = patch.dndEnd.slice(0,5);
    // Backward compat: if client sends legacy friendRequests only, do not force friendAccepted off/on unexpectedly.
    this.notificationPrefs[userId] = next;
    return next;
  }


  // -------------------------------------------------------------------------
  // Privacy settings (server-authoritative)
  // -------------------------------------------------------------------------
  getDefaultPrivacySettings() {
    return { ...DEFAULT_PRIVACY_SETTINGS };
  }

  getPrivacySettings(userId: string) {
    const cur = this.privacySettings[userId] || {};
    const norm = normalizePrivacySettings(cur);
    this.privacySettings[userId] = norm;
    return norm;
  }

  setPrivacySettings(userId: string, patch: any) {
    const cur = this.getPrivacySettings(userId);
    const next = normalizePrivacySettings({ ...cur, ...(patch && typeof patch === 'object' ? patch : {}) });
    this.privacySettings[userId] = next;
    return next;
  }

  hasMutualGroup(userA: string, userB: string): boolean {
    if (!userA || !userB || userA === userB) return false;
    return this.conversations.some(c => c.type === 'group' && Array.isArray(c.participantIds) && c.participantIds.includes(userA) && c.participantIds.includes(userB));
  }

  canSendDirectMessageBetween(fromUserId: string, toUserId: string) {
    const to = this.users.find(u => u.id === toUserId);
    if (!to) return { ok: false, error: 'User not found' };
    // 夫妻固定账号与普通会员之间不互通私聊（不泄露存在性，统一报 not found）。
    if (!this.canViewerSeeFixedUser(fromUserId, to) || this.isHiddenFromViewer(toUserId, fromUserId)) return { ok: false, error: 'User not found' };
    const blockedEither = (this.blockedBy[toUserId]||[]).includes(fromUserId) || (this.blockedBy[fromUserId]||[]).includes(toUserId);
    if (blockedEither) return { ok: false, error: 'Messaging is not allowed due to block settings.' };
    const isFriend = this.getFriendIds(toUserId).includes(fromUserId) || this.getFriendIds(fromUserId).includes(toUserId);
    const hasMutualGroup = this.hasMutualGroup(fromUserId, toUserId);
    const targetPrivacy = this.getPrivacySettings(toUserId);
    if (targetPrivacy.strangerMessagePolicy === 'everyone') return { ok: true };
    if (targetPrivacy.strangerMessagePolicy === 'friends') return isFriend ? { ok: true } : { ok: false, error: 'This user only accepts messages from friends.' };
    return (isFriend || hasMutualGroup) ? { ok: true } : { ok: false, error: 'This user only accepts messages from friends or mutual group members.' };
  }

  canSendFriendRequestFrom(fromUserId: string, toUserId: string) {
    if (fromUserId === toUserId) return { ok: false, error: 'Cannot add yourself.' };
    const to = this.users.find(u => u.id === toUserId);
    if (!to) return { ok: false, error: 'User not found' };
    // 夫妻固定账号不接受普通会员的好友申请（统一报 not found，不泄露存在性）。
    if (!this.canViewerSeeFixedUser(fromUserId, to) || this.isHiddenFromViewer(toUserId, fromUserId)) return { ok: false, error: 'User not found' };
    const blockedEither = (this.blockedBy[toUserId]||[]).includes(fromUserId) || (this.blockedBy[fromUserId]||[]).includes(toUserId);
    if (blockedEither) return { ok: false, error: 'Cannot send friend request due to block settings.' };
    const isFriend = this.getFriendIds(fromUserId).includes(toUserId);
    if (isFriend) return { ok: false, error: 'Already friends.' };
    const targetPrivacy = this.getPrivacySettings(toUserId);
    if (targetPrivacy.friendRequestPolicy === 'everyone') return { ok: true };
    if (targetPrivacy.friendRequestPolicy === 'mutual_group') {
      return this.hasMutualGroup(fromUserId, toUserId) ? { ok: true } : { ok: false, error: 'This user only accepts friend requests from people in mutual groups.' };
    }
    return { ok: false, error: 'This user does not accept friend requests.' };
  }

  shouldSendReadReceipt(userId: string) {
    return !!this.getPrivacySettings(userId).readReceipts;
  }

  getMaskedPresenceForViewer(viewerId: string | null, targetId: string) {
    const u = this.users.find(x => x.id === targetId);
    if (!u) return { isOnline: false, lastActiveAt: undefined };
    if (viewerId && viewerId === targetId) return { isOnline: !!(u as any).isOnline, lastActiveAt: (u as any).lastActiveAt };
    const priv = this.getPrivacySettings(targetId);
    const isFriend = viewerId ? this.getFriendIds(viewerId).includes(targetId) : false;
    const blockedEither = viewerId ? ((this.blockedBy[viewerId]||[]).includes(targetId) || (this.blockedBy[targetId]||[]).includes(viewerId)) : false;
    if (blockedEither) return { isOnline: false, lastActiveAt: undefined };
    // 夫妻固定账号对无权查看者一律离线（与 HTTP 层不可见口径一致，防新调用方漏过滤）
    if (viewerId && this.isHiddenFromViewer(viewerId, targetId)) return { isOnline: false, lastActiveAt: undefined };
    // if viewer cannot view profile as "friends" context still allow presence? but spec says "关闭后，其他用户不能通过 API 或 WebSocket 获得被隐藏的信息"
    return { isOnline: priv.showOnlineStatus ? !!(u as any).isOnline : false, lastActiveAt: priv.showLastActive ? (u as any).lastActiveAt : undefined };
  }

  isBlockedEither(a: string, b: string) {
    return !!((this.blockedBy[a]||[]).includes(b) || (this.blockedBy[b]||[]).includes(a));
  }

  getBlockedUserIds(userId: string) {
    return Array.from(new Set(this.blockedBy[userId] || []));
  }

  clearConversationForUser(userId: string, conversationId: string) {
    const conv = this.conversations.find(c => c.id === conversationId);
    if (!conv || !this.canAccessConversation(userId, conv)) throw new Error('Forbidden');
    let count = 0;
    for (const m of this.messages) {
      if (m.conversationId !== conversationId) continue;
      if (!(m.deletedFor||[]).includes(userId)) { m.deletedFor = [...(m.deletedFor||[]), userId]; count++; }
    }
    if (count) this.saveToDisk();
    return { cleared: count };
  }


  /** 通知读时过滤：行为者是夫妻固定账号且查看者无权看见时不展示（创建侧已过滤，此处兜底存量/新入口） */
  private isNotificationVisibleTo(userId: string, n: any): boolean {
    const actorId = typeof n?.actorId === 'string' ? n.actorId : '';
    if (!actorId || actorId === userId) return true;
    return !this.isHiddenFromViewer(userId, actorId);
  }

  getUnreadNotificationCount(userId: string) {
    return this.notifications.filter(n => n.userId === userId && !n.read && this.isNotificationVisibleTo(userId, n)).length;
  }

  getNotificationsForUser(userId: string, opts?: { limit?: number; before?: string }) {
    const limit = Math.max(1, Math.min(100, opts?.limit || 30));
    let list = this.notifications.filter(n => n.userId === userId && this.isNotificationVisibleTo(userId, n)).sort((a,b)=> new Date(b.createdAt||0).getTime() - new Date(a.createdAt||0).getTime());
    if (opts?.before) {
      const t = new Date(opts.before).getTime();
      list = list.filter(n => new Date(n.createdAt||0).getTime() < t);
    }
    const slice = list.slice(0, limit);
    const hasMore = list.length > limit;
    const nextBefore = slice.length ? slice[slice.length - 1].createdAt : null;
    return { notifications: slice, unreadCount: this.getUnreadNotificationCount(userId), hasMore, nextBefore };
  }

  createNotification(input: any) {
    if (!input?.userId || !input?.type) return null;
    const n = {
      id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2,8)}`,
      userId: String(input.userId),
      type: String(input.type),
      title: String(input.title || '').slice(0, 200),
      body: input.body ? String(input.body).slice(0, 500) : undefined,
      read: false,
      createdAt: new Date().toISOString(),
      actorId: input.actorId,
      actorName: input.actorName,
      actorAvatar: input.actorAvatar,
      conversationId: input.conversationId,
      requestId: input.requestId,
      targetUserId: input.targetUserId,
      data: input.data && typeof input.data === 'object' ? input.data : undefined,
    };
    this.notifications.push(n);
    // cap per user to prevent unbounded growth
    const perUser = this.notifications.filter(x => x.userId === n.userId).sort((a,b)=> new Date(b.createdAt||0).getTime()-new Date(a.createdAt||0).getTime());
    if (perUser.length > 500) {
      const drop = new Set(perUser.slice(500).map(x => x.id));
      this.notifications = this.notifications.filter(x => !(x.userId === n.userId && drop.has(x.id)));
    }
    return n;
  }

  markNotificationRead(userId: string, id: string) {
    const n = this.notifications.find(x => x.id === id && x.userId === userId);
    if (!n) return null;
    if (!n.read) { n.read = true; n.readAt = new Date().toISOString(); }
    return n;
  }

  markConversationNotificationsRead(userId: string, conversationId: string) {
    if (!userId || !conversationId) return 0;
    const now = new Date().toISOString();
    let count = 0;
    for (const n of this.notifications) {
      if (n.userId === userId && n.conversationId === conversationId && n.type === 'message_new' && !n.read) {
        n.read = true;
        n.readAt = now;
        count++;
      }
    }
    return count;
  }

  markAllNotificationsRead(userId: string) {
    const now = new Date().toISOString();
    let count = 0;
    for (const n of this.notifications) {
      if (n.userId === userId && !n.read) { n.read = true; n.readAt = now; count++; }
    }
    return count;
  }


  getBooklists(): Booklist[] {
    if (!this.booklists || this.booklists.length === 0) {
      this.booklists = createSeedBooklists();
    }
    return this.booklists;
  }

  createBooklist(
    ownerId: string,
    ownerName: string,
    input: { title: string; description?: string; languageScope?: Booklist['languageScope']; initialEntry?: Omit<BooklistEntry, 'id'> }
  ): Booklist {
    const now = new Date().toISOString();
    const list: Booklist = {
      id: `bl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      ownerId,
      ownerName,
      title: input.title.trim().slice(0, 120),
      description: (input.description || '').trim().slice(0, 500),
      languageScope: input.languageScope || 'multilingual',
      isCurated: false,
      items: input.initialEntry
        ? [{ ...input.initialEntry, id: `ble_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }]
        : [],
      createdAt: now,
      updatedAt: now
    };
    this.booklists = [list, ...(this.booklists || [])];
    this.saveToDisk();
    return list;
  }

  addBooklistEntry(booklistId: string, userId: string, entry: Omit<BooklistEntry, 'id'>): Booklist | null {
    const list = this.getBooklists().find(b => b.id === booklistId);
    if (!list) return null;
    if (list.ownerId !== userId && list.ownerId !== 'system') return null;
    const duplicate = list.items.some(
      item =>
        (entry.bookId && item.bookId === entry.bookId) ||
        (entry.externalId && item.externalId === entry.externalId) ||
        (item.title.toLowerCase() === entry.title.trim().toLowerCase() && item.author.toLowerCase() === entry.author.trim().toLowerCase())
    );
    if (!duplicate) {
      list.items.unshift({
        ...entry,
        id: `ble_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: entry.title.trim().slice(0, 240),
        author: entry.author.trim().slice(0, 160)
      });
      list.updatedAt = new Date().toISOString();
      this.saveToDisk();
    }
    return list;
  }

  removeBooklistEntry(booklistId: string, entryId: string, userId: string): Booklist | null {
    const list = this.getBooklists().find(b => b.id === booklistId);
    if (!list || list.ownerId !== userId) return null;
    const before = list.items.length;
    list.items = list.items.filter(item => item.id !== entryId);
    if (list.items.length !== before) {
      list.updatedAt = new Date().toISOString();
      this.saveToDisk();
    }
    return list;
  }

  deleteBooklist(booklistId: string, userId: string): boolean {
    const list = this.getBooklists().find(b => b.id === booklistId);
    if (!list || list.isCurated || list.ownerId !== userId) return false;
    this.booklists = this.booklists.filter(b => b.id !== booklistId);
    this.saveToDisk();
    return true;
  }

  deleteNotification(userId: string, id: string) {
    const before = this.notifications.length;
    this.notifications = this.notifications.filter(x => !(x.id === id && x.userId === userId));
    return this.notifications.length !== before;
  }

}

export const store = new DataStore();

// 审查第 5 批③⑤：退出前 flush 防抖中的落盘 + 登录失败计数周期清扫
const flushStoreOnExit = () => {
  try { store.flushPersist(); } catch {}
};
process.on('exit', flushStoreOnExit);
process.once('SIGTERM', () => { flushStoreOnExit(); process.exit(0); });
process.once('SIGINT', () => { flushStoreOnExit(); process.exit(0); });

const loginFailureSweepTimer = setInterval(() => {
  try { store.pruneStaleLoginFailures(); } catch {}
}, 10 * 60 * 1000);
loginFailureSweepTimer.unref?.();
