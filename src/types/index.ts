export type Language = 'en' | 'zh' | 'ar' | 'es' | 'fr' | 'ru';

export interface UserLocation {
  countryCode: string; // ISO 2-letter e.g. 'CN', 'US', 'JO', 'SA', 'FR', 'ES', 'RU'
  countryName: string;
  cityName: string;
  lat: number;
  lng: number;
  isPublic: boolean;
}

export type AuthProvider = 'google' | 'wechat' | 'phone' | 'email';

export interface LinkedIdentity {
  provider: AuthProvider;
  providerUserId: string;
  displayName?: string;
  email?: string;
  phone?: string;
  avatar?: string;
  linkedAt: string;
}

export type AccountStatus = 'active' | 'suspended' | 'restricted' | 'deleted';

export type AccessKeyDuration = '1m' | '2m' | '3m' | '6m' | '1y';

/** 访客在解锁页提交的钥匙码申请（Boss 确认后生成钥匙码，凭邮箱+申请编号领取）。 */
export interface KeyApplicationRecord {
  id: string;
  /** 申请编号（领取凭证，与邮箱一起用），如 SQ-XXXXXXXX */
  claimCode: string;
  email: string;
  duration: AccessKeyDuration;
  /** 提交时的价格快照文本（如 ¥20）；6 个月未定价时不允许提交 */
  amount: string;
  /** pending=待付款，paid=申请人已点「我已付款」待 Boss 确认，approved=已开通，rejected=已拒绝 */
  status: 'pending' | 'paid' | 'approved' | 'rejected';
  createdAt: string;
  decidedAt?: string;
  /** 确认后生成的钥匙码 */
  keyId?: string;
  keyCode?: string;
  /** 支付通道预留：将来接 Lemon Squeezy/Gumroad 等回调时记录来源与流水号 */
  paymentProvider?: string;
  paymentRef?: string;
  /** 自动到账回调异常标注（如金额匹配到多笔待处理，需人工确认） */
  paymentNote?: string;
}

export interface AccessKeyRecord {
  id: string;
  code: string;
  duration: AccessKeyDuration;
  durationDays: number;
  durationLabel: string;
  note?: string;
  createdAt: string;
  createdBy: string;
  activatedAt?: string;
  expiresAt?: string;
  revokedAt?: string;
  boundUserId?: string;
  boundDisplayName?: string;
  /** Independent 5-digit sequential member number (e.g. 00002, 00003). */
  boundMemberNumber?: string;
  /** Fixed custom account: this key always unlocks into this member number (00001/00002). */
  fixedMemberNumber?: string;
  /** Fixed custom account: unlock also requires the fixed-account password. */
  requiresPassword?: boolean;
  /** Fixed custom account: welcome phrases shown right after unlock. */
  welcomePhrases?: string[];
  lastUsedAt?: string;
  usageCount: number;
  /** Single-device binding: first device that activated/used the key. */
  boundDeviceId?: string;
  /** Number of times a different device attempted login (kicks previous device). */
  deviceSwitchCount?: number;
  /** Auto-locked after excessive device switches. */
  deviceLockedAt?: string;
  deviceLockReason?: string;
}

export interface User {
  /** Internal user ID (legacy-compatible). Keep for existing data references. */
  id: string;
  /** Permanent EARTH ONE sequential 5-digit account number (00001, 00002, 00003...). */
  memberNumber?: string;
  /** Permanent EARTH ONE public identity (synced to 00001, 00002, 00003...). */
  earthId?: string;
  username: string;
  displayName: string;
  email?: string;
  phone?: string;
  emailVerified?: boolean;
  phoneVerified?: boolean;
  avatar: string;
  banner?: string;
  bio: string;
  location: UserLocation;
  interests: string[];
  followersCount: number;
  followingCount: number;
  tipsReceived: number;
  isOnline: boolean;
  lastActiveAt?: string;
  verified: boolean;
  joinedAt: string;
  hasCompletedOnboarding?: boolean;
  linkedIdentities?: LinkedIdentity[];
  friendIds?: string[];
  blockedUserIds?: string[];
  /** Server-authoritative account state. Defaults to active for legacy accounts. */
  accountStatus?: AccountStatus;
  /** Server-authoritative Boss privilege flag. */
  isBoss?: boolean;
  role?: 'boss' | 'admin' | 'member';
  /** Present for members unlocked via a Boss-issued access key. */
  accessKeyId?: string;
  accessKeyDuration?: AccessKeyDuration;
  accessExpiresAt?: string;
}

export interface PostComment {
  id: string;
  postId: string;
  userId: string;
  author: {
    id: string;
    displayName: string;
    username: string;
    avatar: string;
    countryCode: string;
  };
  content: string;
  createdAt: string;
  likesCount: number;
  liked: boolean;
}

export interface Post {
  id: string;
  userId: string;
  author: {
    id: string;
    displayName: string;
    username: string;
    avatar: string;
    countryCode: string;
    countryName: string;
    cityName: string;
    verified: boolean;
  };
  content: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video';
  countryCode: string;
  countryName: string;
  cityName: string;
  category: 'life' | 'travel' | 'study' | 'thought' | 'tech' | 'culture';
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  liked?: boolean;
  saved?: boolean;
  createdAt: string;
  comments: PostComment[];
}

export type ChatMessageStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface ChatAttachment {
  id: string;
  type: 'image' | 'file' | 'audio';
  name: string;
  url: string;
  size?: number;
  mimeType?: string;
  durationSec?: number;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  senderCountry: string;
  content: string;
  originalLanguage?: string;
  translatedContent?: string;
  translatedTo?: string;
  translatedPhonetic?: string;
  translatedStandard?: string;
  translatedDialectNote?: string;
  detectedDialect?: string;
  translationError?: string;
  createdAt: string;
  updatedAt?: string;
  mediaUrl?: string;
  attachments?: ChatAttachment[];
  status?: ChatMessageStatus;
  deliveredTo?: string[];
  readBy?: string[];
  replyToId?: string;
  reactions?: Record<string, string[]>;
  editedAt?: string;
  deletedFor?: string[];
  recalled?: boolean;
  recalledAt?: string;
  clientMsgId?: string;
  channel?: 'earthone' | 'google' | 'wechat' | 'whatsapp' | 'telegram';
}

export interface Conversation {
  id: string;
  type: 'direct' | 'country_room' | 'global_channel' | 'channel' | 'group';
  name: string;
  countryCode?: string;
  participantIds: string[];
  adminIds?: string[];
  ownerId?: string;
  avatar?: string;
  unreadCount?: number;
  lastMessage?: string;
  lastMessageTime?: string;
  lastMessageAt?: string;
  isOnline?: boolean;
  otherUser?: User;
  pinned?: boolean;
  typingUserIds?: string[];
  channel?: 'earthone' | 'google' | 'wechat' | 'whatsapp' | 'telegram';
  externalRef?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ChannelIntegration {
  id: 'google' | 'wechat' | 'whatsapp' | 'telegram' | 'phone' | 'email';
  name: string;
  category: 'identity' | 'messaging';
  status: 'available' | 'config_required' | 'planned';
  official: boolean;
  capabilities: string[];
  limitations: string[];
  setupHint: string;
  linked?: boolean;
  linkedLabel?: string;
}

export interface CreatorArticle {
  id: string;
  authorId: string;
  author: {
    displayName: string;
    username: string;
    avatar: string;
    countryCode: string;
  };
  title: string;
  summary: string;
  content: string;
  coverUrl: string;
  category: string;
  readTime: string;
  clapsCount: number;
  clapped?: boolean;
  tipsTotal: number;
  createdAt: string;
}

export interface VideoItem {
  id: string;
  creatorId: string;
  creator: {
    displayName: string;
    username: string;
    avatar: string;
    countryCode: string;
  };
  title: string;
  description: string;
  videoUrl: string;
  embedUrl?: string;
  sourceUrl?: string;
  source?: string;
  bvid?: string;
  thumbnailUrl: string;
  duration: string;
  viewsCount: number;
  likesCount: number;
  liked?: boolean;
  category: string;
  countryName: string;
  createdAt: string;
  providerId?: import('./media.ts').MediaProviderId;
  providerName?: string;
  regionAvailability?: import('./media.ts').MediaRegionAvailability;
  playbackType?: import('./media.ts').MediaPlaybackType;
  copyrightStatus?: import('./media.ts').MediaCopyrightStatus;
  availabilityStatus?: import('./media.ts').MediaAvailabilityStatus;
  mediaSources?: import('./media.ts').MediaSourceDescriptor[];
}

// 影视收藏（存本站数据库，按登录用户隔离）
export interface VideoFavorite {
  id: string;
  userId: string;
  mediaType: 'movie' | 'tv';
  tmdbId: number;
  title: string;
  originalTitle: string;
  year: string;
  posterUrl: string | null;
  rating: number;
  createdAt: string;
}

// AI 搜剧结果卡片（聊天里展示，点开进视频中心详情）
export interface MovieCardItem {
  id: number;
  mediaType: 'movie' | 'tv';
  title: string;
  year: string;
  posterUrl: string | null;
  rating: number;
}

export interface Community {
  id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  membersCount: number;
  icon: string;
  banner: string;
  isJoined?: boolean;
  leaderName: string;
}

export interface GameRoom {
  id: string;
  gameSlug: 'chess' | 'gomoku' | 'trivia';
  title: string;
  host: {
    id: string;
    displayName: string;
    countryCode: string;
    avatar: string;
  };
  guest?: {
    id: string;
    displayName: string;
    countryCode: string;
    avatar: string;
  };
  status: 'waiting' | 'in_progress' | 'finished';
  currentTurn: 'white' | 'black' | 'player1' | 'player2';
  boardState: any;
  winner?: string;
  lastMoveTime?: string;
}

export interface Advertisement {
  id: string;
  brand: string;
  tagline: string;
  description: string;
  ctaText: string;
  ctaUrl: string;
  imageUrl: string;
  category: 'global' | 'culture' | 'tech' | 'education';
  impressions: number;
  clicks: number;
}

export interface GlobeUserNode {
  id: string;
  userId: string;
  displayName: string;
  avatar: string;
  countryCode: string;
  countryName: string;
  cityName: string;
  lat: number;
  lng: number;
  isOnline: boolean;
  latestThought?: string;
}

export interface GlobeCountryStat {
  code: string;
  name: string;
  nativeName: string;
  lat: number;
  lng: number;
  userCount: number;
  onlineCount: number;
  postsCount: number;
}

export interface Chapter {
  id: string;
  title: string;
  content: string;
}

export type BookCategory =
  | 'romance'
  | 'modern_fiction'
  | 'literature'
  | 'history'
  | 'philosophy'
  | 'science'
  | 'geography'
  | 'languages'
  | 'education'
  | 'religion'
  | 'islamic_studies'
  | 'computer_science'
  | 'ai'
  | 'economics'
  | 'social_sciences';

export type BookCopyrightStatus = 'public_domain' | 'open_access' | 'licensed' | 'copyrighted';

export interface Book {
  id: string;
  title: string;
  author: string;
  category: BookCategory;
  language: string;
  originalLanguage?: string;
  year?: string;
  publisher?: string;
  isbn?: string;
  source: 'ONE 书库' | 'Project Gutenberg' | 'Internet Archive' | 'Open Library' | 'Open Access';
  coverImage?: string;
  description: string;
  readProgress: number;
  chapters: Chapter[];
  copyrightStatus?: BookCopyrightStatus;
  formatType?: 'text' | 'epub' | 'pdf';
  /** External link to a legally accessible resource (read/borrow/download). */
  externalReadUrl?: string;
  /** EPUB download URL (served via backend proxy to avoid CORS). */
  epubUrl?: string;
  /** Comma-separated subject tags. */
  subjects?: string;
  /** Stable provider identifier such as `openlibrary` or `archive`. */
  connectorId?: string;
  /** Provider-native work, edition, or item identifier. */
  externalId?: string;
  /** Canonical source page for attribution and lawful external access. */
  sourceUrl?: string;
  /** Provider-supplied rights/license evidence; never inferred from searchability. */
  licenseUrl?: string;
  rightsClassification?: string;
  rightsNote?: string;
  /** Explicitly distinguishes imported full text from excerpts and metadata-only records. */
  textAvailability?: 'full_text' | 'excerpt' | 'metadata_only' | 'unknown';
  /** Precomputed character count across chapters (preserved even when chapter bodies are stripped). */
  totalChars?: number;
  /** Estimated reading time in minutes (preserved even when chapter bodies are stripped). */
  estimatedMinutes?: number;
  /** Optional total page count for imported PDF / paginated books. */
  pageCount?: number;
  /** Optional ISO timestamp recording when this book was imported. */
  importedAt?: string;
  /**
   * 用户自传书的上传者（memberNumber/userId）。有值时仅本人与 Boss 可见，
   * 其他用户在书目、详情、文件直链与 OCR 接口均不可见；对外响应中剥离。
   */
  ownerId?: string;
}

export type BookshelfStatus = 'reading' | 'finished' | 'want_to_read' | 'favorite';

export interface BookChapterOutline {
  id: string;
  title: string;
  index: number;
  charCount: number;
  segmentCount: number;
  startSegmentIndex: number;
}

export interface BookSegmentItem {
  index: number;
  id: string;
  chapterIndex: number;
  chapterId: string;
  chapterTitle: string;
  paragraphIndex: number;
  isChapterStart: boolean;
  text: string;
}

/**
 * 跨设备阅读位置真源（Round 2B，借鉴 Readium Locator 思想自研）：
 * 以 segment 为锚点同步，不同步页码（页码随设备/字号变化，不可作真源）。
 * 同步冲突按 updatedAt 做 last-write-wins；旧页码/章节进度字段保留兜底。
 */
export interface ReadingLocator {
  bookId: string;
  /** 服务端 segment id（如 `${chapterId}_seg_${paragraphIndex}`）；缺失时用 segmentIndex 定位 */
  segmentId?: string;
  /** 全局 segment 序号（0 起），跨设备稳定的位置锚点 */
  segmentIndex: number;
  /** segment 内字符偏移（0 起），缺省 0 */
  offset: number;
  /** 全书进度比例 0-1（segmentIndex / totalSegments 的归一化值） */
  progression: number;
  chapterId?: string;
  /** 客户端产生该位置的时刻（ISO），last-write-wins 比较依据 */
  updatedAt: string;
  /** 产生该位置的设备标识（本地生成的匿名 id，仅用于冲突诊断） */
  deviceId: string;
}

/**
 * Canonical cross-format reading position. It supplements, never replaces, the
 * historical segment locator and lastRead* fields until all clients have migrated.
 */
export type BookReadingPosition =
  | {
      type: 'segment';
      progression: number;
      chapterId?: string;
      segmentId?: string;
      segmentIndex?: number;
      /** UTF-16 code-unit offset within the segment. */
      offset: number;
      scrollRatio?: number;
    }
  | {
      type: 'epub-cfi';
      progression: number;
      cfi: string;
      href?: string;
    }
  | {
      type: 'pdf-page';
      progression: number;
      /** 1-based original PDF page number. */
      page: number;
      pageCount?: number;
      pageOffset?: number;
    };

export interface BookReadingLocation {
  schemaVersion: 1;
  bookId: string;
  format: 'epub' | 'pdf' | 'text';
  locator: BookReadingPosition;
  updatedAt: string;
  deviceId?: string;
}

export interface BookShelfItem {
  id: string;
  userId: string;
  bookId: string;
  status: BookshelfStatus;
  progress: number; // 0-100
  /** Locator 化阅读位置（增量字段，旧客户端忽略即可）；恢复位置时优先于页码/segmentIndex 旧字段 */
  locator?: ReadingLocator;
  /** Versioned multi-format location; legacy fields remain for older clients. */
  readerLocation?: BookReadingLocation;
  /** Stable chapter identifier used to resume a text book for this user. */
  lastReadChapterId?: string;
  /** Last read page number (1-indexed) for PDF or paginated books. */
  lastReadPage?: number;
  /** Total pages recorded when saving progress. */
  totalPages?: number;
  /** Fine-grained vertical scroll ratio (0-1) within the book or chapter. */
  lastReadScrollRatio?: number;
  /** Fine-grained segment index for virtualized segmented text reading. */
  lastReadSegmentIndex?: number;
  /** EPUB CFI location used to resume an EPUB for this user. */
  lastReadEpubCfi?: string;
  /** Whether the user marked this book as a favorite. */
  isFavorite?: boolean;
  /** Custom collection IDs / names assigned by this user. */
  collections?: string[];
  savedAt: string;
  updatedAt: string;
}

export interface BookInkPoint {
  /** Normalized page coordinates (0..1), independent of PDF zoom and device pixel ratio. */
  x: number;
  y: number;
  /** Pointer pressure normalized to 0..1; mouse input uses a stable fallback. */
  pressure: number;
}

export interface BookInkStroke {
  tool: 'pen' | 'highlighter';
  color: string;
  /** Stroke width normalized to a 1000-unit page width. */
  width: number;
  points: BookInkPoint[];
}

export interface BookAnnotation {
  id: string;
  bookId: string;
  /** Set only for user-private AI reading notes; legacy notes remain shared as before. */
  userId?: string;
  chapterId: string;
  selectedText: string;
  note: string;
  aiExplanation?: string;
  color?: 'yellow' | 'green' | 'blue' | 'pink' | 'purple';
  kind?: 'highlight' | 'bookmark' | 'note' | 'ink';
  pageIndex?: number;
  /** Stable EPUB/PDF/text anchor, independent of the visible page layout. */
  readerLocation?: BookReadingPosition;
  /** Optional quote context for robust highlight re-anchoring after repagination. */
  quoteContext?: { exact: string; prefix?: string; suffix?: string };
  /** One normalized freehand stroke on a fixed-layout PDF page. */
  inkStroke?: BookInkStroke;
  citation?: {
    title: string;
    author: string;
    version: string;
    location: string;
    sourceUrl: string;
  };
  createdAt: string;
}

export interface BooklistEntry {
  id: string;
  title: string;
  author: string;
  language?: string;
  year?: string;
  coverImage?: string;
  source?: string;
  sourceUrl?: string;
  bookId?: string;
  externalId?: string;
  formatHint?: string;
  note?: string;
}

export interface Booklist {
  id: string;
  ownerId: string;
  ownerName: string;
  title: string;
  description: string;
  languageScope: 'all' | 'ar' | 'zh' | 'en' | 'multilingual';
  isCurated?: boolean;
  items: BooklistEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface CrawlerTask {
  id: string;
  name: string;
  targetDomain: string;
  startUrl: string;
  maxPages: number;
  status: 'idle' | 'running' | 'completed' | 'error';
  lastRunAt?: string;
  pagesCrawled: number;
  respectsRobotsTxt: boolean;
}

export interface CrawledPage {
  id: string;
  taskId: string;
  url: string;
  title: string;
  author: string;
  cleanContent: string;
  crawledAt: string;
  status: 'pending_review' | 'approved' | 'rejected';
  aiSummary?: string;
  aiModelUsed?: string;
}

export interface BrowserBookmark {
  id: string;
  title: string;
  url: string;
  category: string;
  createdAt: string;
}

export interface SavedArticle {
  id: string;
  url: string;
  title: string;
  author: string;
  content: string;
  aiSummary: string;
  savedAt: string;
  tags: string[];
  userId: string;
}

export type KnowledgeNodeType =
  | 'civilization'
  | 'historical_period'
  | 'person'
  | 'place'
  | 'language'
  | 'book'
  | 'scientific_concept'
  | 'thought'
  | 'artwork'
  | 'historical_event';

export interface KnowledgeNode {
  id: string;
  type: KnowledgeNodeType;
  /** Primary display title (Chinese by default). */
  title: string;
  /** English/romanized title used for cross-language search matching. */
  titleEn?: string;
  description: string;
  aliases?: string[];
  tags?: string[];
  /** Graph edges to other knowledge nodes. */
  relatedIds: string[];
  /** Optional link to a globe country code (cross-module: EARTH). */
  countryCode?: string;
  /** Optional links to library books by store id (cross-module: LIBRARY). */
  bookIds?: string[];
}


export type FriendRequestStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled';

export interface FriendRequest {
  id: string;
  fromUserId: string;
  toUserId: string;
  status: FriendRequestStatus;
  message?: string;
  createdAt: string;
  updatedAt: string;
  fromUser?: User;
  toUser?: User;
}

export interface SecurityAuditEvent {
  id: string;
  userId?: string;
  type: string;
  detail?: string;
  ip?: string;
  createdAt: string;
}


export type AppNotificationType =
  | 'message_new'
  | 'friend_request'
  | 'friend_accepted'
  | 'group_invite'
  | 'group_member_joined'
  | 'group_member_left'
  | 'group_admin_changed'
  | 'group_owner_transferred'
  | 'call_invite'
  | 'call_missed'
  | 'account_security';

export interface AppNotification {
  id: string;
  userId: string;
  type: AppNotificationType;
  title: string;
  body?: string;
  read: boolean;
  createdAt: string;
  readAt?: string;
  actorId?: string;
  actorName?: string;
  actorAvatar?: string;
  conversationId?: string;
  requestId?: string;
  targetUserId?: string;
  data?: Record<string, any>;
}

export interface NotificationPreferences {
  friendRequests: boolean;
  groupEvents: boolean;
  messages: boolean;
  desktop: boolean;
  sound: boolean;
  dndEnabled: boolean;
  dndStart?: string; // HH:mm
  dndEnd?: string;   // HH:mm
}

export type PrivacyAudience = 'everyone' | 'friends' | 'nobody';

export interface UserPrivacySettings {
  discoverableBy: PrivacyAudience;
  friendRequestsFrom: PrivacyAudience;
  onlineStatusVisibleTo: PrivacyAudience;
  lastActiveVisibleTo: PrivacyAudience;
  allowStrangerMessages: boolean;
}
