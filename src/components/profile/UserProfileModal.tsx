import React, { useRef, useState } from 'react';
import { User, Language } from '../../types/index.ts';
import { translations } from '../../i18n/translations.ts';
import {
  X,
  MapPin,
  Cpu,
  Users,
  DollarSign,
  Globe,
  MessageCircle,
  Eye,
  EyeOff,
  Check,
  Edit3,
  Camera,
  Settings
} from 'lucide-react';

interface UserProfileModalProps {
  user: User;
  currentUser: User | null;
  onClose: () => void;
  onFollow: (userId: string) => void;
  onDirectMessage: (user: User) => void;
  onUpdateProfile?: (data: Partial<User>) => void;
  onOpenSettings?: () => void;
  lang: Language;
}

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  user,
  currentUser,
  onClose,
  onFollow,
  onDirectMessage,
  onUpdateProfile,
  onOpenSettings,
  lang
}) => {
  const t = translations[lang];
  const isZh = lang === 'zh';
  const isMe = !!currentUser && user.id === currentUser.id;

  const [isEditing, setIsEditing] = useState(false);
  const [displayName, setDisplayName] = useState(user.displayName);
  const [bio, setBio] = useState(user.bio);
  const [cityName, setCityName] = useState(user.location.cityName);
  const [isPublicLocation, setIsPublicLocation] = useState(user.location.isPublic);
  const [isFollowing, setIsFollowing] = useState(false);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState('');
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const hasCustomAvatar = (avatarPreview || user.avatar || '').startsWith('/api/messenger/avatar/');

  const handleSave = () => {
    if (onUpdateProfile) {
      onUpdateProfile({
        displayName,
        bio,
        location: {
          ...user.location,
          cityName,
          isPublic: isPublicLocation
        }
      });
    }
    setIsEditing(false);
  };

  // 换头像：选图 → 本地压到 512px → 上传到服务器
  const handleAvatarFile = async (file: File) => {
    setAvatarError('');
    setAvatarBusy(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('read failed'));
        reader.readAsDataURL(file);
      });
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('image failed'));
        el.src = dataUrl;
      });
      const max = 512;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) throw new Error('canvas failed');
      ctx2d.drawImage(img, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL('image/jpeg', 0.85);
      const base64 = jpeg.split(',')[1] || '';
      const res = await fetch('/api/messenger/profile/avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'avatar.jpg', mimeType: 'image/jpeg', dataBase64: base64 })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.avatar) {
        throw new Error(data.error || (isZh ? '上传失败' : 'Upload failed'));
      }
      setAvatarPreview(data.avatar);
      // 同步刷新 App 里的当前用户（顶栏头像跟着变）
      onUpdateProfile?.({ avatar: data.avatar });
    } catch (err: any) {
      setAvatarError(err?.message || (isZh ? '换头像失败，请再试一次' : 'Failed to change avatar'));
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleResetAvatar = async () => {
    setAvatarError('');
    setAvatarBusy(true);
    try {
      const res = await fetch('/api/messenger/profile/avatar', { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || (isZh ? '恢复失败' : 'Reset failed'));
      setAvatarPreview(data.user?.avatar || null);
      onUpdateProfile?.({ avatar: data.user?.avatar || '' });
    } catch (err: any) {
      setAvatarError(err?.message || (isZh ? '恢复默认头像失败' : 'Failed to reset avatar'));
    } finally {
      setAvatarBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#141413]/30 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[var(--bg-paper)] border border-[var(--hairline-strong)] overflow-hidden relative space-y-4 text-[var(--ink-primary)] shadow-[0_24px_64px_rgba(20,20,19,0.12)]">
        {/* Banner */}
        <div className="h-28 bg-[#EAE8E1] border-b border-[var(--hairline)] relative">
          {user.banner && (
            <img
              src={user.banner}
              alt="Profile banner"
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover opacity-80"
            />
          )}
          <button
            onClick={onClose}
            aria-label="关闭"
            className="absolute top-3 right-3 inline-flex h-9 w-9 items-center justify-center border border-[var(--hairline-strong)] bg-[var(--bg-paper)]/90 text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:border-[var(--ink-primary)] cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Avatar & Action Row */}
        <div className="px-6 relative -mt-12 flex items-end justify-between">
          <div className="relative">
            <img
              src={avatarPreview || user.avatar}
              alt={user.displayName}
              className="w-20 h-20 object-cover border-2 border-[var(--bg-paper)] bg-[#EAE8E1]"
            />
            {user.isOnline && (
              <span className="absolute bottom-1 right-1 w-3 h-3 rounded-full bg-[var(--accent-vermilion)] ring-2 ring-[var(--bg-paper)]" />
            )}
            {isMe && (
              <>
                <button
                  type="button"
                  disabled={avatarBusy}
                  onClick={() => avatarInputRef.current?.click()}
                  title={isZh ? '换头像' : 'Change avatar'}
                  className="absolute -bottom-1.5 -right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-[var(--ink-primary)] text-[var(--bg-paper)] transition hover:opacity-85 disabled:opacity-60 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void handleAvatarFile(f);
                  }}
                />
              </>
            )}
          </div>

          <div className="flex items-center space-x-2">
            {isMe ? (
              <>
                <button
                  onClick={() => (isEditing ? handleSave() : setIsEditing(true))}
                  className="flex items-center space-x-1.5 px-3.5 py-1.5 bg-[var(--ink-primary)] hover:opacity-85 text-[var(--bg-paper)] font-medium text-xs cursor-pointer"
                >
                  {isEditing ? <Check className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                  <span>{isZh ? (isEditing ? '保存' : '编辑资料') : (isEditing ? 'Save Profile' : 'Edit Profile')}</span>
                </button>
                {onOpenSettings && (
                  <button
                    onClick={onOpenSettings}
                    className="flex items-center space-x-1.5 px-3 py-1.5 border border-[var(--hairline-strong)] bg-[var(--bg-paper)] hover:border-[var(--ink-primary)] text-[var(--ink-primary)] font-medium text-xs cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span>{isZh ? '设置' : 'Settings'}</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  onClick={() => {
                    setIsFollowing(!isFollowing);
                    onFollow(user.id);
                  }}
                  className={`px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                    isFollowing
                      ? 'bg-transparent text-[var(--ink-stone)] border border-[var(--hairline-strong)]'
                      : 'bg-[var(--ink-primary)] hover:opacity-85 text-[var(--bg-paper)]'
                  }`}
                >
                  {isFollowing ? t.following : t.follow}
                </button>
                <button
                  onClick={() => {
                    onDirectMessage(user);
                    onClose();
                  }}
                  className="flex items-center space-x-1 px-3 py-1.5 border border-[var(--hairline-strong)] bg-[var(--bg-paper)] hover:border-[var(--ink-primary)] text-[var(--ink-primary)] text-xs font-medium cursor-pointer"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>{t.directMessage}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* User Details */}
        <div className="px-6 pb-6 space-y-4">
          {isEditing ? (
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[var(--ink-stone)] mb-1">{isZh ? '网名' : 'Display Name'}</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                  placeholder={isZh ? '给自己起个网名' : 'Your display name'}
                  className="w-full px-3 py-1.5 bg-[#F8F7F3] border border-[var(--hairline-strong)] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--ink-primary)]"
                />
              </div>
              <div>
                <label className="block text-[var(--ink-stone)] mb-1">{isZh ? '头像' : 'Avatar'}</label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={avatarBusy}
                    onClick={() => avatarInputRef.current?.click()}
                    className="px-3 py-1.5 bg-[var(--ink-primary)] text-[var(--bg-paper)] font-medium text-xs cursor-pointer disabled:opacity-60"
                  >
                    {avatarBusy ? (isZh ? '上传中…' : 'Uploading…') : (isZh ? '换头像' : 'Change avatar')}
                  </button>
                  {hasCustomAvatar && (
                    <button
                      type="button"
                      disabled={avatarBusy}
                      onClick={() => void handleResetAvatar()}
                      className="px-3 py-1.5 border border-[var(--hairline-strong)] bg-[var(--bg-paper)] text-[var(--ink-primary)] font-medium text-xs cursor-pointer disabled:opacity-60"
                    >
                      {isZh ? '恢复默认头像' : 'Reset avatar'}
                    </button>
                  )}
                </div>
                {avatarError && <p className="mt-1 text-[11px] text-[var(--accent-vermilion)]">{avatarError}</p>}
              </div>
              <div>
                <label className="block text-[var(--ink-stone)] mb-1">{isZh ? '城市' : 'City'}</label>
                <input
                  type="text"
                  value={cityName}
                  onChange={e => setCityName(e.target.value)}
                  className="w-full px-3 py-1.5 bg-[#F8F7F3] border border-[var(--hairline-strong)] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--ink-primary)]"
                />
              </div>
              <div>
                <label className="block text-[var(--ink-stone)] mb-1">{isZh ? '简介' : 'Bio / Perspective'}</label>
                <textarea
                  rows={2}
                  value={bio}
                  onChange={e => setBio(e.target.value)}
                  className="w-full px-3 py-1.5 bg-[#F8F7F3] border border-[var(--hairline-strong)] text-[var(--ink-primary)] resize-none focus:outline-none focus:border-[var(--ink-primary)]"
                />
              </div>
              <div className="flex items-center space-x-2 pt-1">
                <input
                  type="checkbox"
                  id="locPublic"
                  checked={isPublicLocation}
                  onChange={e => setIsPublicLocation(e.target.checked)}
                  className="accent-[var(--ink-primary)]"
                />
                <label htmlFor="locPublic" className="text-[var(--ink-stone)]">
                  {isZh ? '公开我的城市坐标' : 'Publicly show my city'}
                </label>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center space-x-2">
                <h2 className="atelier-serif-zh text-lg font-medium text-[var(--ink-primary)]">{user.displayName}</h2>
                <span className="atelier-mono text-xs text-[var(--ink-archive)]">@{user.username}</span>
              </div>

              <div className="flex items-center space-x-3 text-xs text-[var(--ink-stone)]">
                <span className="flex items-center space-x-1">
                  <MapPin className="w-3.5 h-3.5 text-[var(--ink-archive)]" />
                  <span>
                    {user.location.cityName}, {user.location.countryName} ({user.location.countryCode})
                  </span>
                </span>
                <span>·</span>
                <span className="flex items-center space-x-1">
                  {user.location.isPublic ? (
                    <Eye className="w-3 h-3 text-[var(--ink-primary)]" />
                  ) : (
                    <EyeOff className="w-3 h-3 text-[var(--ink-archive)]" />
                  )}
                  <span>{user.location.isPublic ? (isZh ? '位置公开' : 'Publicly Mapped') : (isZh ? '坐标私密' : 'Coordinates Private')}</span>
                </span>
              </div>

              <p className="text-xs text-[var(--ink-stone)] leading-relaxed pt-1">
                {user.bio}
              </p>
            </div>
          )}

          {/* Interests Tags */}
          {user.interests && user.interests.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-2">
              {user.interests.map((interest, idx) => (
                <span
                  key={idx}
                  className="px-2.5 py-1 bg-[#EAE8E1] text-[11px] font-medium text-[var(--ink-primary)] border border-[var(--hairline)]"
                >
                  #{interest}
                </span>
              ))}
            </div>
          )}

          {/* Metrics */}
          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-[var(--hairline)] text-center text-xs">
            <div className="p-2.5 bg-[#F8F7F3] border border-[var(--hairline)]">
              <span className="block atelier-mono font-medium text-[var(--ink-primary)]">{user.followersCount}</span>
              <span className="text-[11px] text-[var(--ink-archive)]">{isZh ? '关注者' : 'Followers'}</span>
            </div>
            <div className="p-2.5 bg-[#F8F7F3] border border-[var(--hairline)]">
              <span className="block atelier-mono font-medium text-[var(--ink-primary)]">{user.followingCount}</span>
              <span className="text-[11px] text-[var(--ink-archive)]">{isZh ? '正在关注' : 'Following'}</span>
            </div>
            <div className="p-2.5 bg-[#F8F7F3] border border-[var(--hairline)]">
              <span className="block atelier-mono font-medium text-[var(--accent-vermilion)]">${user.tipsReceived}</span>
              <span className="text-[11px] text-[var(--ink-archive)]">{isZh ? '赞赏' : 'Tips Recv'}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
