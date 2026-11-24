import type { User } from '../src/types/index.ts';
import { normalizePrivacySettings, type PrivacySettings } from './privacyPolicy.ts';

const BOSS_SECRET_TOKEN = '3218884729';

export type PublicUser = Omit<
  User,
  'email' | 'hasCompletedOnboarding' | 'phone' | 'linkedIdentities' | 'friendIds' | 'blockedUserIds' | 'emailVerified' | 'phoneVerified' | 'isBoss' | 'role'
> & {
  location?: any;
  isOnline?: boolean;
  lastActiveAt?: string;
  joinedAt?: string;
  memberNumber?: string;
};

/**
 * Scrub any accidental appearance of Boss's private login number from public text fields.
 */
export function sanitizePublicIdentityText(value: string | undefined | null, fallback = ''): string {
  const s = String(value || '').trim();
  if (!s) return fallback;
  if (s.includes(BOSS_SECRET_TOKEN)) {
    const cleaned = s
      .replace(/3218884729@qq\.com/gi, '')
      .replace(/3218884729/g, '')
      .replace(/^[·\-\s|]+|[·\-\s|]+$/g, '')
      .trim();
    return cleaned || fallback;
  }
  return s;
}

export function isBossLikeUser(user: Partial<User> | undefined | null): boolean {
  if (!user) return false;
  if (user.isBoss === true || user.role === 'boss') return true;
  if (user.id === 'user_boss_00001' || user.id === 'user_boss_3218884729') return true;
  if (String(user.email || '').toLowerCase().includes(BOSS_SECRET_TOKEN)) return true;
  if (String(user.username || '').toLowerCase().includes(BOSS_SECRET_TOKEN)) return true;
  return false;
}

/**
 * Return only fields intended for public directory/search surfaces.
 * Enforces strict Boss privacy (never exposes 3218884729 or Boss login metadata to other accounts)
 * and privacy defaults for unauthenticated/viewer-less contexts.
 */
export function toPublicUser(user: User, opts?: { privacy?: Partial<PrivacySettings> | null }): PublicUser {
  const priv = normalizePrivacySettings(opts?.privacy || (user as any)?.__privacy || {});
  const bossFlag = isBossLikeUser(user);
  const memberNumber = bossFlag ? '00001' : ((user as any).memberNumber || (user as any).earthId || undefined);
  const safeUsername = bossFlag
    ? (sanitizePublicIdentityText(user.username, '00001') === 'Boss' ? '00001' : sanitizePublicIdentityText(user.username, '00001'))
    : sanitizePublicIdentityText(user.username, memberNumber || 'member');
  const safeDisplayName = bossFlag
    ? sanitizePublicIdentityText(user.displayName, 'EARTH ONE · 00001')
    : sanitizePublicIdentityText(user.displayName, safeUsername);
  const safeBio = sanitizePublicIdentityText(user.bio, '');
  const loc = user.location
    ? {
        countryCode: user.location.countryCode,
        countryName: user.location.countryName,
        cityName: user.location.cityName,
        isPublic: !!user.location.isPublic,
        lat: user.location.isPublic ? user.location.lat : 0,
        lng: user.location.isPublic ? user.location.lng : 0,
      }
    : undefined;
  return {
    id: bossFlag ? 'user_boss_00001' : user.id,
    memberNumber,
    earthId: memberNumber || (user as any).earthId,
    username: safeUsername,
    displayName: safeDisplayName,
    avatar: user.avatar,
    banner: user.banner,
    bio: safeBio,
    location: loc as any,
    interests: [...(user.interests || [])],
    followersCount: user.followersCount,
    followingCount: user.followingCount,
    tipsReceived: user.tipsReceived,
    isOnline: priv.showOnlineStatus ? !!(user as any).isOnline : false,
    lastActiveAt: priv.showLastActive ? (user as any).lastActiveAt : undefined,
    verified: user.verified,
    joinedAt: user.joinedAt,
    accountStatus: (user as any).accountStatus,
  } as PublicUser;
}
