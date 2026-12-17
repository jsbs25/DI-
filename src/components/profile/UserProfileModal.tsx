import React, { useRef, useState } from 'react';
import { User, Language } from '../../types/index.ts';
import { translations } from '../../i18n/translations.ts';
import {
  X,
  MapPin,
  Sparkles,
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
    <div className="one-industrial-profile-overlay fixed inset-0 z-50 bg-[rgba(5,7,11,0.78)] backdrop-blur-md flex items-center justify-center p-4">
      <div className="one-industrial-profile-panel i2-glass-strong i2-scale-in w-full max-w-lg bg-[rgba(12,16,23,0.82)] border border-white/10 rounded-[28px] overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.4)] backdrop-blur-xl relative space-y-4">
        {/* Banner */}
        <div className="h-32 bg-gradient-to-r from-white/[0.08] via-white/[0.03] to-transparent relative">
          {user.banner && (
            <img
              src={user.banner}
              alt="Profile banner"
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover opacity-60"
            />
          )}
          <button
            onClick={onClose}
            aria-label="关闭"
            className="absolute top-3 right-3 inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-black/30 text-slate-300 hover:text-white backdrop-blur-sm cursor-pointer"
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
              className="w-20 h-20 rounded-2xl object-cover border-2 border-white/15 shadow-xl"
            />
            {user.isOnline && (
              <span className="absolute bottom-1 right-1 w-3.5 h-3.5 rounded-full bg-emerald-400 ring-2 ring-slate-900" />
            )}
            {isMe && (
              <>
                <button
                  type="button"
                  disabled={avatarBusy}
                  onClick={() => avatarInputRef.current?.click()}
                  title={isZh ? '换头像' : 'Change avatar'}
                  className="absolute -bottom-1.5 -right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-slate-400 text-slate-950 shadow-md transition hover:bg-slate-300 disabled:opacity-60 cursor-pointer"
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
                  className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-slate-400 hover:bg-slate-300 text-slate-950 font-bold text-xs cursor-pointer shadow-md"
                >
                  {isEditing ? <Check className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                  <span>{isZh ? (isEditing ? '保存' : '编辑资料') : (isEditing ? 'Save Profile' : 'Edit Profile')}</span>
                </button>
                {onOpenSettings && (
                  <button
                    onClick={onOpenSettings}
                    className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-slate-200 font-medium text-xs cursor-pointer"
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
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                    isFollowing
                      ? 'bg-white/[0.04] text-slate-300 border border-white/10'
                      : 'bg-slate-400 hover:bg-slate-300 text-slate-950 shadow-md'
                  }`}
                >
                  {isFollowing ? t.following : t.follow}
                </button>
                <button
                  onClick={() => {
                    onDirectMessage(user);
                    onClose();
                  }}
                  className="flex items-center space-x-1 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-slate-200 text-xs font-medium cursor-pointer"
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
                <label className="block text-slate-400 mb-1">{isZh ? '网名' : 'Display Name'}</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                  placeholder={isZh ? '给自己起个网名' : 'Your display name'}
                  className="w-full px-3 py-1.5 rounded-xl bg-black/20 border border-white/10 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">{isZh ? '头像' : 'Avatar'}</label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={avatarBusy}
                    onClick={() => avatarInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-xl bg-slate-400 hover:bg-slate-300 text-slate-950 font-bold text-xs cursor-pointer shadow-md disabled:opacity-60"
                  >
                    {avatarBusy ? (isZh ? '上传中…' : 'Uploading…') : (isZh ? '换头像' : 'Change avatar')}
                  </button>
                  {hasCustomAvatar && (
                    <button
                      type="button"
                      disabled={avatarBusy}
                      onClick={() => void handleResetAvatar()}
                      className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-slate-200 font-medium text-xs cursor-pointer disabled:opacity-60"
                    >
                      {isZh ? '恢复默认头像' : 'Reset avatar'}
                    </button>
                  )}
                </div>
                {avatarError && <p className="mt-1 text-[11px] text-rose-300">{avatarError}</p>}
              </div>
              <div>
                <label className="block text-slate-400 mb-1">{isZh ? '城市' : 'City'}</label>
                <input
                  type="text"
                  value={cityName}
                  onChange={e => setCityName(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl bg-black/20 border border-white/10 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">{isZh ? '简介' : 'Bio / Perspective'}</label>
                <textarea
                  rows={2}
                  value={bio}
                  onChange={e => setBio(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl bg-black/20 border border-white/10 text-slate-100 resize-none"
                />
              </div>
              <div className="flex items-center space-x-2 pt-1">
                <input
                  type="checkbox"
                  id="locPublic"
                  checked={isPublicLocation}
                  onChange={e => setIsPublicLocation(e.target.checked)}
                  className="rounded border-slate-700"
                />
                <label htmlFor="locPublic" className="text-slate-300">
                  {isZh ? '在地图上公开我的城市' : 'Publicly pin my city on the 3D Digital Globe'}
                </label>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center space-x-2">
                <h2 className="text-lg font-bold text-slate-100">{user.displayName}</h2>
                {user.verified && <Sparkles className="w-4 h-4 text-slate-400 fill-slate-400" />}
                <span className="text-xs font-mono text-slate-400">@{user.username}</span>
              </div>

              <div className="flex items-center space-x-3 text-xs text-slate-400">
                <span className="flex items-center space-x-1">
                  <MapPin className="w-3.5 h-3.5 text-slate-400" />
                  <span>
                    {user.location.cityName}, {user.location.countryName} ({user.location.countryCode})
                  </span>
                </span>
                <span>·</span>
                <span className="flex items-center space-x-1">
                  {user.location.isPublic ? (
                    <Eye className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <EyeOff className="w-3 h-3 text-amber-400" />
                  )}
                  <span>{user.location.isPublic ? 'Publicly Mapped' : 'Coordinates Private'}</span>
                </span>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed pt-1">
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
                  className="px-2.5 py-1 rounded-lg bg-slate-800 text-[11px] font-medium text-slate-300 border border-slate-700/60"
                >
                  #{interest}
                </span>
              ))}
            </div>
          )}

          {/* Metrics */}
          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-800/80 text-center text-xs">
            <div className="p-2 rounded-xl bg-white/[0.03] border border-white/10">
              <span className="block font-mono font-bold text-slate-100">{user.followersCount}</span>
              <span className="text-[11px] text-slate-500">Followers</span>
            </div>
            <div className="p-2 rounded-xl bg-white/[0.03] border border-white/10">
              <span className="block font-mono font-bold text-slate-100">{user.followingCount}</span>
              <span className="text-[11px] text-slate-500">Following</span>
            </div>
            <div className="p-2 rounded-xl bg-white/[0.03] border border-white/10">
              <span className="block font-mono font-bold text-emerald-400">${user.tipsReceived}</span>
              <span className="text-[11px] text-slate-500">Tips Recv</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
