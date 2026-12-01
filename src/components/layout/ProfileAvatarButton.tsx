import React from 'react';
import type { User } from '../../types/index.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { getCompanionEdition, getMemberCompanionEdition } from '../ai/companionEditions.ts';

// 顶栏个人中心入口（与 Navbar 右上角头像同一套解析逻辑）：
// 定制账号头像用对方伴侣形象（001 头像=成成、AI=晓晓；002 头像=晓晓、AI=成成），
// 用户自己上传的头像优先。书库 / AI 中心等自带顶栏的页面共用，保证每页都有个人中心入口。
export const ProfileAvatarButton: React.FC<{
  currentUser?: (Partial<User> & { memberNumber?: string }) | null;
  onOpenProfile?: () => void;
  size?: number;
  className?: string;
}> = ({ currentUser, onOpenProfile, size = 36, className = '' }) => {
  if (!currentUser || !onOpenProfile) return null;
  const crossAvatarMember =
    currentUser.memberNumber === '00001' ? '00002' : currentUser.memberNumber === '00002' ? '00001' : undefined;
  const memberGender = (() => {
    try {
      return localStorage.getItem('eo-member-companion-gender') === 'boy' ? ('boy' as const) : ('girl' as const);
    } catch {
      return 'girl' as const;
    }
  })();
  const companionEdition = crossAvatarMember
    ? getCompanionEdition(crossAvatarMember)
    : !currentUser.isBoss
      ? getMemberCompanionEdition(memberGender)
      : null;
  const customAvatar = currentUser.avatar?.startsWith('/api/messenger/avatar/') ? currentUser.avatar : undefined;
  const displayAvatar = customAvatar || companionEdition?.avatarSrc || currentUser.avatar;
  return (
    <button
      type="button"
      onClick={onOpenProfile}
      aria-label={currentUser.displayName || '个人中心'}
      title={currentUser.displayName || '个人中心'}
      className={`flex shrink-0 items-center justify-center rounded-full transition-[scale] duration-150 ease-out active:scale-[0.96] cursor-pointer ${className}`}
      style={{ width: size, height: size }}
    >
      {companionEdition && !customAvatar ? (
        <CompanionAvatar edition={companionEdition} size={size} phase="idle" />
      ) : displayAvatar ? (
        <img
          src={displayAvatar}
          alt={currentUser.displayName || ''}
          className="h-full w-full rounded-full object-cover ring-1 ring-[var(--i2-border-strong)]"
        />
      ) : (
        <span className="flex h-full w-full items-center justify-center rounded-full bg-[var(--i2-silver-3)] text-[13px] font-semibold text-[var(--i2-text)] ring-1 ring-[var(--i2-border-strong)]">
          {(currentUser.displayName || 'ONE').slice(0, 1)}
        </span>
      )}
    </button>
  );
};
