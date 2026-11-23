import React, { useEffect, useRef, useState } from 'react';
import type { Language, User } from '../../types/index.ts';
import { AlertCircle, ArrowRight, CheckCircle2, Crown, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';
import { unlockSteadyVoiceAudio } from '../../utils/steadyVoicePlayer.ts';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthSuccess: (user: User, token: string, isNewRegistration: boolean) => void;
  lang: Language;
}

const BOSS_ACCOUNT_ID = '3218884729';
const BOSS_EMAIL = '3218884729@qq.com';

const isBossTriggerInput = (val: string) => {
  const clean = val.trim().toLowerCase();
  return clean === BOSS_ACCOUNT_ID || clean === BOSS_EMAIL || clean === `${BOSS_ACCOUNT_ID}qq.com`;
};

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose, onAuthSuccess, lang }) => {
  const isZh = lang !== 'en';
  const [unlockCode, setUnlockCode] = useState('');
  const [bossPassword, setBossPassword] = useState('');
  const [bossPasswordConfirm, setBossPasswordConfirm] = useState('');
  const [bossClaimed, setBossClaimed] = useState(true);
  const [bossEnvConfigured, setBossEnvConfigured] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const pwdRef = useRef<HTMLInputElement | null>(null);

  const isBossMode = isBossTriggerInput(unlockCode);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetch('/api/auth/status')
      .then((r) => r.json())
      .then((data) => {
        if (!active || !data?.success) return;
        setBossClaimed(Boolean(data?.bossClaimed));
        setBossEnvConfigured(Boolean(data?.bossEnvConfigured));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (isBossMode) {
      setErrorMsg(null);
      setInfoMsg(null);
      const t = window.setTimeout(() => pwdRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    } else {
      setBossPassword('');
      setBossPasswordConfirm('');
    }
  }, [isBossMode]);

  if (!isOpen) return null;

  const needsBossSetup = !bossClaimed && !bossEnvConfigured;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    unlockSteadyVoiceAudio();
    setErrorMsg(null);
    setInfoMsg(null);

    if (!isBossMode) {
      if (unlockCode.trim().length < 8) {
        setErrorMsg(isZh ? '请输入完整的钥匙码。' : 'Enter a valid unlock key.');
        return;
      }
      setIsLoading(true);
      try {
        const res = await fetch('/api/auth/unlock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ code: unlockCode.trim().toUpperCase() }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.success && data?.user) {
          onAuthSuccess(data.user, data.token || '', false);
          onClose();
        } else {
          setErrorMsg(data?.error || (isZh ? '钥匙码无效或已过期。' : 'Invalid or expired key.'));
        }
      } catch {
        setErrorMsg(isZh ? '网络错误，请重试。' : 'Network error.');
      } finally {
        setIsLoading(false);
      }
      return;
    }

    if (bossPassword.length < 6) {
      setErrorMsg(isZh ? '请输入至少 6 位密码。' : 'Password must be at least 6 characters.');
      return;
    }
    if (needsBossSetup && bossPassword !== bossPasswordConfirm) {
      setErrorMsg(isZh ? '两次输入的密码不一致。' : 'Passwords do not match.');
      return;
    }

    setIsLoading(true);
    try {
      const endpoint = needsBossSetup ? '/api/auth/boss/claim' : '/api/auth/boss/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ account: BOSS_EMAIL, password: bossPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.user) {
        onAuthSuccess(data.user, data.token || '', false);
        onClose();
      } else if (data?.code === 'BOSS_NOT_CLAIMED') {
        setBossClaimed(false);
        setInfoMsg(isZh ? '请先设置您的主账号专属密码。' : 'Set your Boss password first.');
      } else {
        setErrorMsg(data?.error || (isZh ? '密码不正确。' : 'Incorrect password.'));
      }
    } catch {
      setErrorMsg(isZh ? '网络错误，请重试。' : 'Network error.');
    } finally {
      setIsLoading(false);
    }
  };

  const canSubmit =
    !isLoading &&
    (!isBossMode
      ? unlockCode.trim().length >= 8
      : bossPassword.length >= 6 && (!needsBossSetup || bossPasswordConfirm.length >= 6));

  return (
    <div className="fixed inset-0 z-50 bg-[#020712]/72 backdrop-blur-lg flex items-center justify-center p-4">
      <div
        className={`w-full max-w-md rounded-[28px] border bg-[#071224]/86 text-slate-100 shadow-[0_24px_80px_rgba(1,6,18,0.7)] backdrop-blur-2xl relative space-y-4 p-6 sm:p-7 ${
          isBossMode ? 'border-amber-300/38' : 'border-sky-300/24'
        }`}
        style={{ WebkitBackdropFilter: 'blur(24px)' }}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute top-5 right-5 p-2 rounded-xl border border-sky-300/18 bg-white/[0.06] text-sky-200/80 hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex flex-col items-center text-center space-y-2 pt-1">
          <ParadiseBrandEmblem variant="medallion" size={54} surface="garden-night" />
          <div>
            <h2 className="text-lg font-semibold text-white">
              {isZh ? '钥匙码解锁进入' : 'Unlock with Access Key'}
            </h2>
            <p className="text-[11px] text-sky-200/65 mt-0.5 tracking-[0.16em]">EARTH ONE</p>
          </div>
        </div>

        {isBossMode && (
          <div className="p-3 rounded-xl bg-amber-500/14 border border-amber-300/35 text-amber-100 text-xs flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium truncate">
              <Crown className="w-4 h-4 text-amber-300 shrink-0" />
              <span className="truncate">{isZh ? `已切换为 Boss 主账号（${BOSS_EMAIL}）` : `Boss Account (${BOSS_EMAIL})`}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setUnlockCode('');
                setBossPassword('');
                setBossPasswordConfirm('');
                setErrorMsg(null);
              }}
              className="text-[11px] text-amber-200/80 hover:text-white underline cursor-pointer shrink-0"
            >
              {isZh ? '清空' : 'Clear'}
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 text-rose-200 text-xs flex gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
        {infoMsg && (
          <div className="p-3 rounded-xl bg-sky-500/15 border border-sky-400/35 text-sky-100 text-xs flex gap-2">
            <CheckCircle2 className="w-4 h-4 text-sky-300 shrink-0" />
            <span>{infoMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block text-sky-100/85 mb-1 inline-flex items-center gap-1.5">
              <KeyRound className={`w-3.5 h-3.5 ${isBossMode ? 'text-amber-300' : 'text-sky-300'}`} />
              <span>{isZh ? '钥匙码（解锁码）' : 'Access Key'}</span>
            </label>
            <input
              type="text"
              required
              spellCheck={false}
              value={unlockCode}
              onChange={(e) => setUnlockCode(e.target.value)}
              placeholder="ONE-XXXX-XXXX-XXXX-XXXX"
              className="w-full h-11 rounded-xl border border-sky-300/22 bg-slate-950/65 px-3 font-mono tracking-wider text-white placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-400/60 focus:outline-none focus:border-sky-400"
            />
          </div>

          {isBossMode && (
            <>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3 top-3 text-amber-300/70" />
                <input
                  ref={pwdRef}
                  type="password"
                  required
                  minLength={6}
                  value={bossPassword}
                  onChange={(e) => setBossPassword(e.target.value)}
                  placeholder={
                    needsBossSetup
                      ? isZh ? '首次设置 Boss 密码（至少 6 位）' : 'Create Boss password'
                      : isZh ? '输入 Boss 密码' : 'Enter Boss password'
                  }
                  className="w-full h-10 rounded-xl border border-amber-300/28 bg-slate-950/65 pl-9 pr-3 text-white placeholder:text-slate-400/60 focus:outline-none focus:border-amber-300"
                />
              </div>
              {needsBossSetup && (
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3 top-3 text-amber-300/70" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={bossPasswordConfirm}
                    onChange={(e) => setBossPasswordConfirm(e.target.value)}
                    placeholder={isZh ? '再次确认 Boss 密码' : 'Confirm Boss password'}
                    className="w-full h-10 rounded-xl border border-amber-300/28 bg-slate-950/65 pl-9 pr-3 text-white placeholder:text-slate-400/60 focus:outline-none focus:border-amber-300"
                  />
                </div>
              )}
            </>
          )}

          <button
            type="submit"
            disabled={!canSubmit}
            className={`w-full h-10 rounded-xl hover:brightness-110 disabled:opacity-45 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5 mt-1 shadow-md transition cursor-pointer ${
              isBossMode
                ? 'bg-gradient-to-r from-amber-300 via-amber-200 to-sky-300'
                : 'bg-gradient-to-r from-sky-400 to-cyan-300'
            }`}
          >
            <span>
              {isLoading
                ? isZh ? '验证中…' : 'Verifying…'
                : !isBossMode
                  ? isZh ? '解锁进入' : 'Unlock & Enter'
                  : needsBossSetup
                    ? isZh ? '激活 Boss 主账号并进入' : 'Activate Boss'
                    : isZh ? '验证 Boss 主账号并进入' : 'Verify Boss'}
            </span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </form>

        <div className="text-center text-[11px] text-sky-200/65 flex items-center justify-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-sky-300" />
          <span>{isZh ? '无需注册账号 · 钥匙码到期后自动失效' : 'No registration · Keys expire automatically'}</span>
        </div>
      </div>
    </div>
  );
};
