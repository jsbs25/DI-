import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  KeyRound,
  ShieldCheck,
  Loader2,
  Eye,
  EyeOff,
  Shield,
  Lock,
  ArrowRight,
  CheckCircle2,
  Heart,
} from 'lucide-react';
import type { User, Language } from '../../types/index.ts';
import { getClientDeviceId } from '../../utils/deviceId.ts';
import { unlockSteadyVoiceAudio } from '../../utils/steadyVoicePlayer.ts';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthSuccess: (user: User, token: string, isNewRegistration: boolean) => void;
  lang: Language;
  theme?: 'light' | 'dark';
  // 2026-12-11：从 logo 打开时作私人空间登录薄层，改个更明白的标题
  heading?: string;
  subheading?: string;
}

const BOSS_TRIGGER_HASHES = new Set(['26c983ad', 'ab6d338e', 'd24a4750']);

const fnv1aHex = (input: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
};

const isBossTriggerInput = (val: string) => {
  const clean = val.replace(/\s+/g, '').trim().toLowerCase();
  // 001/00001/boss 也直接进 Boss 模式（之前长度不够 6，填了也进不去）。
  if (clean === '001' || clean === '00001' || clean === 'boss') return true;
  return clean.length >= 6 && BOSS_TRIGGER_HASHES.has(fnv1aHex(clean));
};

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onAuthSuccess,
  lang,
  theme = 'dark',
  heading,
  subheading,
}) => {
  const isZh = lang !== 'en';
  const isLight = theme === 'light';
  const [unlockCode, setUnlockCode] = useState('');
  const [bossPassword, setBossPassword] = useState('');
  const [bossPasswordConfirm, setBossPasswordConfirm] = useState('');
  const [bossIdentityConfigured, setBossIdentityConfigured] = useState(true);
  const [bossClaimed, setBossClaimed] = useState(true);
  const [bossEnvConfigured, setBossEnvConfigured] = useState(false);
  const [manualBossMode, setManualBossMode] = useState(false);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [bossRecoveryHint, setBossRecoveryHint] = useState<string | null>(null);
  const [bossForgotMode, setBossForgotMode] = useState(false);
  const [resetMethod, setResetMethod] = useState<'email_otp' | 'recovery_key'>('recovery_key');
  const [forgotChallengeId, setForgotChallengeId] = useState('');
  const [forgotOtpCode, setForgotOtpCode] = useState('');
  const [forgotRecoveryKey, setForgotRecoveryKey] = useState('');
  const [forgotNewPwd, setForgotNewPwd] = useState('');
  const [forgotConfirmPwd, setForgotConfirmPwd] = useState('');
  const [sendingCode, setSendingCode] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [showPwd, setShowPwd] = useState(false);
  const [fixedPassword, setFixedPassword] = useState('');
  const [needFixedPassword, setNeedFixedPassword] = useState(false);
  const [fixedPortalHashes, setFixedPortalHashes] = useState<{ c1: string | null; c2: string | null } | null>(null);
  const pwdRef = useRef<HTMLInputElement | null>(null);
  const fixedPwdRef = useRef<HTMLInputElement | null>(null);

  const isBossMode = manualBossMode || isBossTriggerInput(unlockCode);
  const coupleMember = (() => {
    if (isBossMode || !fixedPortalHashes) return null;
    const clean = unlockCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length < 4) return null;
    const h = fnv1aHex(clean);
    if (fixedPortalHashes.c1 && h === fixedPortalHashes.c1) return '00001' as const;
    if (fixedPortalHashes.c2 && h === fixedPortalHashes.c2) return '00002' as const;
    return null;
  })();
  const isCoupleMode = coupleMember !== null;

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetch('/api/auth/status')
      .then((r) => r.json())
      .then((data) => {
        if (!active || !data?.success) return;
        const smtp = Boolean(data?.emailVerification?.smtpConfigured);
        setBossIdentityConfigured(data?.bossIdentityConfigured !== false);
        setBossClaimed(Boolean(data?.bossClaimed));
        setBossEnvConfigured(Boolean(data?.bossEnvConfigured));
        setSmtpConfigured(smtp);
        setBossRecoveryHint(data?.bossRecoveryHint || null);
        setFixedPortalHashes(data?.fixedPortalHashes || null);
        setResetMethod(smtp ? 'email_otp' : 'recovery_key');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    if (isBossMode) {
      setErrorMsg(null);
      setInfoMsg(null);
      const t = window.setTimeout(() => pwdRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    } else {
      setBossPassword('');
      setBossPasswordConfirm('');
      setBossForgotMode(false);
    }
  }, [isBossMode]);

  if (!isOpen) return null;

  const needsBossSetup = !bossClaimed && !bossEnvConfigured;

  const handleSendResetCode = async () => {
    if (sendingCode || cooldown > 0) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setSendingCode(true);
    try {
      const res = await fetch('/api/auth/boss/forgot/send-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ account: unlockCode.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.challengeId) {
        setForgotChallengeId(data.challengeId);
        setCooldown(60);
        setInfoMsg(isZh ? '验证码已发往主控绑定邮箱' : 'Code sent to administrator email');
      } else {
        setErrorMsg(data?.error || (isZh ? '验证码发送失败。' : 'Failed to send code.'));
      }
    } catch {
      setErrorMsg(isZh ? '网络错误，请重试。' : 'Network error.');
    } finally {
      setSendingCode(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    if (forgotNewPwd.length < 6) {
      setErrorMsg(isZh ? '新密码至少 6 位。' : 'Min 6 characters.');
      return;
    }
    if (forgotNewPwd !== forgotConfirmPwd) {
      setErrorMsg(isZh ? '两次输入的新密码不一致。' : 'Passwords do not match.');
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch('/api/auth/boss/forgot/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          account: unlockCode.trim(),
          method: resetMethod,
          challengeId: forgotChallengeId,
          code: forgotOtpCode.trim(),
          recoveryKey: forgotRecoveryKey.trim(),
          newPassword: forgotNewPwd,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.user) {
        onAuthSuccess(data.user, data.token || '', false);
        onClose();
      } else {
        setErrorMsg(data?.error || (isZh ? '重置失败，请核对验证信息。' : 'Reset failed.'));
      }
    } catch {
      setErrorMsg(isZh ? '网络错误，请重试。' : 'Network error.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    unlockSteadyVoiceAudio();
    setErrorMsg(null);
    setInfoMsg(null);

    if (!isBossMode) {
      if (!isCoupleMode && unlockCode.trim().length < 8) {
        setErrorMsg(isZh ? '请输入完整的钥匙码。' : 'Enter a valid unlock key.');
        return;
      }
      if ((isCoupleMode || needFixedPassword) && !fixedPassword.trim()) {
        setErrorMsg(isZh ? '请输入夫妻专属私密口令。' : 'Enter fixed account password.');
        fixedPwdRef.current?.focus();
        return;
      }
      setIsLoading(true);
      try {
        const res = await fetch('/api/auth/unlock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            code: unlockCode.trim().toUpperCase(),
            deviceId: getClientDeviceId(),
            password: (isCoupleMode || needFixedPassword) ? fixedPassword.trim() : undefined,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (data?.needPassword) {
          setNeedFixedPassword(true);
          setInfoMsg(isZh ? '该固定账号需要输入密码。' : 'Password required.');
          return;
        }
        if (res.ok && data?.success && data?.user) {
          if (data?.deviceWarning) setInfoMsg(data.deviceWarning);
          onAuthSuccess(data.user, data.token || '', false);
          onClose();
        } else {
          setErrorMsg(data?.error || (isZh ? '钥匙码无效或已过期。' : 'Invalid or expired unlock key.'));
        }
      } catch {
        setErrorMsg(isZh ? '网络错误，请重试。' : 'Network error.');
      } finally {
        setIsLoading(false);
      }
      return;
    }

    if (!unlockCode.trim()) {
      setErrorMsg(isZh ? '请输入填 00001 或 Boss 邮箱。' : 'Enter your configured Boss account or email.');
      return;
    }
    if (!bossPassword) {
      setErrorMsg(isZh ? '请输入 Boss 管理密码。' : 'Enter your Boss password.');
      pwdRef.current?.focus();
      return;
    }
    if (needsBossSetup && bossPassword.length < 6) {
      setErrorMsg(isZh ? '首次设置密码至少需要 6 位字符。' : 'Password must be at least 6 characters.');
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
        body: JSON.stringify({ account: unlockCode.trim(), password: bossPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.user) {
        onAuthSuccess(data.user, data.token || '', false);
        onClose();
      } else if (data?.code === 'BOSS_NOT_CLAIMED') {
        setBossClaimed(false);
        setBossEnvConfigured(false);
        setInfoMsg(isZh ? '首次使用请设置您的管理后台专属密码。' : 'Create your Boss password below.');
      } else {
        setErrorMsg(data?.error || (isZh ? '密码不正确。' : 'Incorrect password.'));
      }
    } catch {
      setErrorMsg(isZh ? '网络错误，请重试。' : 'Network error.');
    } finally {
      setIsLoading(false);
    }
  };

  const cardSurface = isBossMode
    ? isLight
      ? 'border-[var(--hairline-strong)] bg-[var(--bg-paper)] text-[var(--ink-primary)]'
      : 'border-amber-500/40 bg-[#090C12] text-slate-100'
    : isCoupleMode
      ? isLight
        ? 'border-[var(--hairline-strong)] bg-[var(--bg-paper)] text-[var(--ink-primary)]'
        : 'border-slate-300/32 bg-[#2c0c1d] text-slate-50'
      : isLight
        ? 'border-[var(--hairline-strong)] bg-[var(--bg-paper)] text-[var(--ink-primary)]'
        : 'border-sky-300/24 bg-[#071224] text-white';

  const inputBase = isBossMode
    ? isLight
      ? 'border-[var(--hairline-strong)] bg-[#F8F7F3] text-[var(--ink-primary)] focus:border-[var(--ink-primary)]'
      : 'border-amber-500/45 bg-[#06080D] text-amber-200 focus:border-amber-400'
    : isCoupleMode
      ? isLight
        ? 'border-[var(--hairline-strong)] bg-[#F8F7F3] text-[var(--ink-primary)] focus:border-[var(--ink-primary)]'
        : 'border-slate-300/30 bg-[#200814] text-slate-50 focus:border-slate-400'
      : isLight
        ? 'border-[var(--hairline-strong)] bg-[#F8F7F3] text-[var(--ink-primary)] focus:border-[var(--ink-primary)]'
        : 'border-sky-300/24 bg-slate-950/70 text-white focus:border-sky-400';

  return (
    <div
      className={`fixed inset-0 z-[70] flex items-center justify-center p-4  ${
        coupleMember === '00002' ? 'pink-theme ' : ''
      }${
        isLight ? 'bg-slate-900/40' : 'bg-black/75'
      }`}
    >
      <div className={`relative w-full max-w-md rounded-lg border p-6 transition-colors duration-200 ${cardSurface}`}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className={`absolute right-4 top-4 rounded-lg p-1.5 cursor-pointer ${
            isLight
              ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
              : 'text-slate-400 hover:bg-white/10 hover:text-white'
          }`}
        >
          <X className="w-4 h-4" />
        </button>

        <div className="mb-5 flex items-center gap-2.5">
          {isBossMode ? (
            <span
              className={`flex h-9 w-9 items-center justify-center rounded-lg border ${
                isLight
                  ? 'border-amber-300 bg-amber-50 text-amber-700'
                  : 'border-amber-500/35 bg-amber-500/12 text-amber-400'
              }`}
            >
              <Shield className="w-4.5 h-4.5" />
            </span>
          ) : (
            <span
              className={`flex h-9 w-9 items-center justify-center rounded-lg border ${
                isLight
                  ? 'border-sky-200 bg-sky-50 text-sky-600'
                  : 'border-sky-400/30 bg-sky-400/12 text-sky-300'
              }`}
            >
              <KeyRound className="w-4.5 h-4.5" />
            </span>
          )}
          <div>
            <h2 className="text-base font-semibold tracking-tight">
              {heading || (isBossMode
                ? isZh
                  ? 'Boss 管理后台认证'
                  : 'Boss Console Sign-In'
                : isZh
                  ? '切换钥匙码账号'
                  : 'Switch Access Key')}
            </h2>
            <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
              {subheading || (isBossMode
                ? `NO. 00001 · ${isZh ? '登录后将直接进入独立管理后台' : 'Opens management console'}`
                : isZh
                  ? '输入新的钥匙码或切换管理员账号'
                  : 'Enter unlock key or administrator account')}
            </p>
          </div>
        </div>

        {errorMsg && (
          <div
            className={`mb-4 rounded-xl border px-3 py-2 text-xs ${
              isLight
                ? 'border-rose-200 bg-rose-50 text-rose-700'
                : 'border-rose-500/35 bg-rose-500/12 text-rose-200'
            }`}
          >
            {errorMsg}
          </div>
        )}

        {infoMsg && (
          <div
            className={`mb-4 rounded-xl border px-3 py-2 text-xs flex items-center gap-2 ${
              isLight
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-amber-400/35 bg-amber-500/12 text-amber-100'
            }`}
          >
            <CheckCircle2 className={`w-4 h-4 shrink-0 ${isLight ? 'text-amber-600' : 'text-amber-300'}`} />
            <span>{infoMsg}</span>
          </div>
        )}

        {isBossMode && bossForgotMode ? (
          <form onSubmit={handleForgotSubmit} className="space-y-3.5">
            <div
              className={`grid grid-cols-2 gap-1 rounded-lg border p-1 text-xs ${
                isLight ? 'border-slate-200 bg-slate-100' : 'border-slate-800 bg-[#06080D]'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setResetMethod('email_otp');
                  setErrorMsg(null);
                }}
                className={`rounded-md py-1.5 font-medium cursor-pointer ${
                  resetMethod === 'email_otp'
                    ? isLight
                      ? 'bg-white text-slate-900 '
                      : 'bg-slate-800 text-amber-300'
                    : isLight
                      ? 'text-slate-600'
                      : 'text-slate-400'
                }`}
              >
                {isZh ? 'QQ 邮箱验证码' : 'QQ Email OTP'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setResetMethod('recovery_key');
                  setErrorMsg(null);
                }}
                className={`rounded-md py-1.5 font-medium cursor-pointer ${
                  resetMethod === 'recovery_key'
                    ? isLight
                      ? 'bg-white text-slate-900 '
                      : 'bg-slate-800 text-amber-300'
                    : isLight
                      ? 'text-slate-600'
                      : 'text-slate-400'
                }`}
              >
                {isZh ? '恢复密钥' : 'Recovery Key'}
              </button>
            </div>

            {resetMethod === 'email_otp' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-mono ${isLight ? 'text-slate-700' : 'text-slate-300'}`}>{isZh ? '主控绑定邮箱 (NO. 00001)' : 'Admin Email (NO. 00001)'}</span>
                  <button
                    type="button"
                    onClick={handleSendResetCode}
                    disabled={sendingCode || cooldown > 0}
                    className={`rounded-lg border px-2.5 py-1 text-xs cursor-pointer disabled:opacity-50 ${
                      isLight
                        ? 'border-amber-300 bg-amber-50 text-amber-800'
                        : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                    }`}
                  >
                    {sendingCode ? (isZh ? '发送中…' : 'Sending…') : cooldown > 0 ? `${cooldown}s` : isZh ? '发送验证码' : 'Send Code'}
                  </button>
                </div>
                {!smtpConfigured && (
                  <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                    {isZh ? '未配置邮件服务时，请改用「恢复密钥」重设。' : 'Use Recovery Key if mail is unconfigured.'}
                  </p>
                )}
                <input
                  type="text"
                  inputMode="numeric"
                  value={forgotOtpCode}
                  onChange={(e) => setForgotOtpCode(e.target.value)}
                  placeholder={isZh ? '6 位邮箱验证码' : '6-digit code'}
                  className={`w-full h-10 rounded-lg border px-3 text-sm font-mono outline-none ${inputBase}`}
                />
              </div>
            ) : (
              <label className="block space-y-1">
                <span className={`flex items-center justify-between text-xs font-medium ${isLight ? 'text-slate-700' : 'text-slate-200'}`}>
                  <span>{isZh ? 'Boss 恢复密钥' : 'Recovery Key'}</span>
                  {bossRecoveryHint && (
                    <span className={`font-mono text-[11px] ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                      {bossRecoveryHint}
                    </span>
                  )}
                </span>
                <input
                  type="text"
                  value={forgotRecoveryKey}
                  onChange={(e) => setForgotRecoveryKey(e.target.value)}
                  placeholder="BOSS-XXXX-XXXX-XXXX-XXXX"
                  className={`w-full h-10 rounded-lg border px-3 text-sm font-mono outline-none ${inputBase}`}
                />
              </label>
            )}

            <input
              type={showPwd ? 'text' : 'password'}
              value={forgotNewPwd}
              onChange={(e) => setForgotNewPwd(e.target.value)}
              placeholder={isZh ? '设置新密码（至少 6 位）' : 'New password (min 6)'}
              className={`w-full h-10 rounded-lg border px-3 text-sm outline-none ${inputBase}`}
            />
            <input
              type={showPwd ? 'text' : 'password'}
              value={forgotConfirmPwd}
              onChange={(e) => setForgotConfirmPwd(e.target.value)}
              placeholder={isZh ? '确认新密码' : 'Confirm new password'}
              className={`w-full h-10 rounded-lg border px-3 text-sm outline-none ${inputBase}`}
            />

            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                className={`cursor-pointer ${isLight ? 'text-slate-600' : 'text-slate-400'}`}
              >
                {showPwd ? (isZh ? '隐藏密码' : 'Hide') : (isZh ? '显示密码' : 'Show')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setBossForgotMode(false);
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className={`underline cursor-pointer ${isLight ? 'text-amber-700' : 'text-amber-300'}`}
              >
                {isZh ? '返回密码登录' : 'Back to login'}
              </button>
            </div>

            <button
              type="submit"
              disabled={isLoading || forgotNewPwd.length < 6 || forgotNewPwd !== forgotConfirmPwd}
              className={`w-full h-11 rounded-lg text-sm font-semibold transition inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 ${
                isLight ? 'bg-amber-600 text-white hover:bg-amber-500' : 'bg-amber-400 text-slate-950 hover:bg-amber-300'
              }`}
            >
              {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{isZh ? '验证并重置密码登录' : 'Reset & Sign In'}</span>
              {!isLoading && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block space-y-1.5">
              <span
                className={`flex items-center justify-between text-xs font-medium ${
                  isLight ? 'text-slate-700' : 'text-slate-300'
                }`}
              >
                <span>{isBossMode ? (isZh ? '管理员账号' : 'Admin Account') : (isZh ? '钥匙码' : 'Unlock Key')}</span>
                {isBossMode ? (
                  <button
                    type="button"
                    onClick={() => {
                      setManualBossMode(false);
                      setUnlockCode('');
                      setBossPassword('');
                      setBossPasswordConfirm('');
                      setErrorMsg(null);
                    }}
                    className={`text-[11px] hover:underline cursor-pointer ${
                      isLight ? 'text-amber-700' : 'text-amber-300'
                    }`}
                  >
                    {isZh ? '清空切回钥匙码' : 'Clear'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setManualBossMode(true);
                      setErrorMsg(null);
                      setInfoMsg(null);
                    }}
                    className={`text-[11px] underline underline-offset-2 cursor-pointer ${
                      isLight ? 'text-slate-500 hover:text-slate-900' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {isZh ? '管理员登录' : 'Admin Sign-In'}
                  </button>
                )}
              </span>
              <input
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={unlockCode}
                onChange={(e) => setUnlockCode(e.target.value)}
                placeholder={isBossMode ? (isZh ? '填 00001 或 Boss 邮箱' : '00001 or Boss email') : 'ONE-XXXX-XXXX-XXXX-XXXX'}
                className={`w-full h-11 rounded-lg border px-3 text-sm font-mono outline-none transition ${inputBase}`}
              />
            </label>

            {isBossMode && !bossIdentityConfigured && (
              <div
                role="alert"
                className={`rounded-xl border px-3 py-2 text-xs leading-relaxed ${
                  isLight
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-amber-500/45 bg-amber-500/12 text-amber-100'
                }`}
              >
                {isZh
                  ? '服务端尚未配置 Boss 登录账号或邮箱，请先在环境变量中配置 EARTH_ONE_BOSS_ACCOUNT_ID / EARTH_ONE_BOSS_EMAIL。'
                  : 'Boss login identifier is not configured yet. Set EARTH_ONE_BOSS_ACCOUNT_ID / EARTH_ONE_BOSS_EMAIL.'}
              </div>
            )}

            {isBossMode && (
              <>
                <label className="block space-y-1.5">
                  <span
                    className={`flex items-center justify-between gap-2 text-xs font-medium ${
                      isLight ? 'text-slate-700' : 'text-slate-200'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Lock className={`w-3.5 h-3.5 ${isLight ? 'text-amber-600' : 'text-amber-400'}`} />
                      <span>{needsBossSetup ? (isZh ? '设置管理后台密码' : 'Set Password') : (isZh ? '管理后台密码' : 'Password')}</span>
                    </span>
                    {!needsBossSetup && (
                      <button
                        type="button"
                        onClick={() => {
                          setBossForgotMode(true);
                          setErrorMsg(null);
                          setInfoMsg(null);
                        }}
                        className={`text-[11px] underline cursor-pointer ${
                          isLight ? 'text-amber-700 hover:text-amber-900' : 'text-amber-300 hover:text-amber-200'
                        }`}
                      >
                        {isZh ? '忘记密码？重新设置' : 'Forgot password?'}
                      </button>
                    )}
                  </span>
                  <div className="relative">
                    <input
                      ref={pwdRef}
                      type={showPwd ? 'text' : 'password'}
                      value={bossPassword}
                      onChange={(e) => setBossPassword(e.target.value)}
                      placeholder={isZh ? '至少 6 位密码' : 'Min 6 characters'}
                      className={`w-full h-11 rounded-lg border pl-3 pr-10 text-sm outline-none ${
                        isLight
                          ? 'border-slate-300 bg-white text-slate-900 focus:border-amber-500'
                          : 'border-slate-700 bg-[#06080D] text-white focus:border-amber-400'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd((v) => !v)}
                      className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1 cursor-pointer ${
                        isLight ? 'text-slate-400 hover:text-slate-800' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </label>

                {needsBossSetup && (
                  <label className="block space-y-1.5">
                    <span className={`text-xs font-medium ${isLight ? 'text-slate-700' : 'text-slate-200'}`}>
                      {isZh ? '确认密码' : 'Confirm Password'}
                    </span>
                    <input
                      type={showPwd ? 'text' : 'password'}
                      value={bossPasswordConfirm}
                      onChange={(e) => setBossPasswordConfirm(e.target.value)}
                      placeholder={isZh ? '再次输入密码' : 'Confirm password'}
                      className={`w-full h-11 rounded-lg border px-3 text-sm outline-none ${
                        isLight
                          ? 'border-slate-300 bg-white text-slate-900 focus:border-amber-500'
                          : 'border-slate-700 bg-[#06080D] text-white focus:border-amber-400'
                      }`}
                    />
                  </label>
                )}
              </>
            )}

            {(isCoupleMode || needFixedPassword) && !isBossMode && (
              <label className="block space-y-1.5">
                <span className={`text-xs font-medium flex items-center justify-between ${isLight ? 'text-[#4a102a]' : 'text-slate-100'}`}>
                  <span className="inline-flex items-center gap-1.5">
                    <Heart className="w-3.5 h-3.5 fill-slate-400 text-slate-400" />
                    <span>{isZh ? `夫妻专属私密口令 (${coupleMember || '001/002'})` : 'Couple Fixed Password'}</span>
                  </span>
                </span>
                <input
                  ref={fixedPwdRef}
                  type="password"
                  autoComplete="off"
                  value={fixedPassword}
                  onChange={(e) => setFixedPassword(e.target.value)}
                  placeholder={isZh ? '请输入固定账号密码' : 'Enter fixed password'}
                  className={`w-full h-11 rounded-lg border px-3 text-sm outline-none transition ${inputBase}`}
                />
              </label>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className={`w-full h-11 rounded-lg text-sm font-semibold transition inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                isBossMode
                  ? isLight
                    ? 'bg-amber-600 text-white hover:bg-amber-500'
                    : 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                  : isCoupleMode
                    ? 'bg-gradient-to-r from-slate-500 to-rose-400 text-white hover:brightness-110'
                    : isLight
                      ? 'bg-sky-600 text-white hover:bg-sky-500'
                      : 'bg-sky-400 text-slate-950 hover:bg-sky-300'
              }`}
            >
              {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {isBossMode
                  ? isZh
                    ? '进入 Boss 管理后台'
                    : 'Enter Management Console'
                  : isCoupleMode
                    ? isZh
                      ? '开启夫妻专属花园'
                      : 'Enter Couple Garden'
                    : isZh
                      ? '验证钥匙码'
                      : 'Unlock'}
              </span>
              {!isLoading && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>
        )}

        <div className={`mt-4 flex items-center justify-center gap-1.5 text-[11px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
          <ShieldCheck className={`w-3.5 h-3.5 ${isLight ? 'text-slate-400' : 'text-slate-400'}`} />
          <span>{isZh ? '会话状态自动同步校验' : 'Session verified automatically'}</span>
        </div>
      </div>
    </div>
  );
};
