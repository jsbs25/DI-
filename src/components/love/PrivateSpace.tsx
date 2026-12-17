import React from 'react';
import { X, UserRound, ShieldCheck, Shield, LogOut, Heart, Home } from 'lucide-react';
import type { User, Language } from '../../types/index.ts';

// 2026-12-11 全开放定版：点 logo 的落点页，只对已登录的 00001 / 00002 渲染。
// 游客永远看不到这个组件（App 里点 logo 时游客只会打开登录薄层）。
interface PrivateSpaceProps {
  currentUser: User;
  lang: Language;
  onClose: () => void;
  onOpenProfile: () => void;
  onOpenSecurity: () => void;
  onOpenBossLogin: () => void;
  onLogout: () => void;
  onBackToGarden: () => void;
}

export const PrivateSpace: React.FC<PrivateSpaceProps> = ({
  currentUser,
  lang,
  onClose,
  onOpenProfile,
  onOpenSecurity,
  onOpenBossLogin,
  onLogout,
  onBackToGarden,
}) => {
  const isZh = lang !== 'en';
  const isBossMember = String((currentUser as any).memberNumber || (currentUser as any).earthId || '').trim() === '00001';
  const memberLabel = isBossMember ? '00001' : '00002';
  const expires = (currentUser as any).accessExpiresAt as string | undefined;
  const permanent = expires ? new Date(expires).getFullYear() >= 9999 : true;

  const Row = ({ icon, title, desc, onClick, accent }: { icon: React.ReactNode; title: string; desc: string; onClick: () => void; accent?: boolean }) => (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] px-4 py-3.5 text-left transition active:scale-[0.99] cursor-pointer"
    >
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${accent ? 'bg-[var(--color-one-accent)] text-white' : 'bg-[var(--color-one-surface)] text-[var(--color-one-text)]'}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-[var(--color-one-text)]">{title}</span>
        <span className="block truncate text-xs text-[var(--color-one-text-muted)]">{desc}</span>
      </span>
      <span aria-hidden="true" className="text-[var(--color-one-text-muted)]">›</span>
    </button>
  );

  return (
    <div className="one-industrial-private-space fixed inset-0 z-[85] overflow-y-auto bg-[var(--color-one-bg)]" role="dialog" aria-label={isZh ? '私人空间' : 'Private Space'}>
      <div className="mx-auto w-full max-w-lg px-4 pt-[calc(var(--one-safe-top)+1rem)] pb-[calc(2rem+var(--one-safe-bottom))]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--color-one-accent)] text-white">
              <Heart className="h-4.5 w-4.5" />
            </span>
            <div>
              <h1 className="text-lg font-semibold text-[var(--color-one-text)]">{isZh ? '私人空间' : 'Private Space'}</h1>
              <p className="text-xs text-[var(--color-one-text-muted)]">{isZh ? '只有你和妻子能看到这里' : 'Only you and your wife can see this'}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] cursor-pointer">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
          <p className="text-sm font-semibold text-[var(--color-one-text)]">{currentUser.displayName}</p>
          <p className="mt-0.5 text-xs text-[var(--color-one-text-muted)]">
            {isZh ? `成员编号 ${memberLabel} · ${permanent ? '永久有效' : `有效期至 ${expires ? new Date(expires).toLocaleDateString() : ''}`}` : `Member ${memberLabel}`}
          </p>
        </div>

        <div className="mt-4 space-y-2.5">
          <Row
            icon={<Home className="h-5 w-5" />}
            title={isZh ? '回到庭院' : 'Back to Garden'}
            desc={isZh ? '看对方状态与今日内容' : 'See your partner and today'}
            onClick={() => { onClose(); onBackToGarden(); }}
          />
          <Row
            icon={<UserRound className="h-5 w-5" />}
            title={isZh ? '个人资料' : 'Profile'}
            desc={isZh ? '头像、名字与个人介绍' : 'Avatar, name and bio'}
            onClick={() => { onClose(); onOpenProfile(); }}
          />
          <Row
            icon={<ShieldCheck className="h-5 w-5" />}
            title={isZh ? '账号与安全' : 'Account & Security'}
            desc={isZh ? '密码、绑定与隐私' : 'Password, linking and privacy'}
            onClick={() => { onClose(); onOpenSecurity(); }}
          />
          {isBossMember && (
            <Row
              icon={<Shield className="h-5 w-5" />}
              title={isZh ? '管理账号入口' : 'Manage Accounts'}
              desc={isZh ? '进入 Boss 管理后台（需再输管理密码）' : 'Open Boss console (password required)'}
              onClick={() => { onClose(); onOpenBossLogin(); }}
              accent
            />
          )}
          <Row
            icon={<LogOut className="h-5 w-5" />}
            title={isZh ? '退出登录' : 'Log Out'}
            desc={isZh ? '退出后网站仍可游客浏览' : 'Guest browsing stays open after logout'}
            onClick={() => { onClose(); onLogout(); }}
          />
        </div>
      </div>
    </div>
  );
};
