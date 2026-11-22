import React, { useEffect, useMemo, useState } from 'react';
import type { Language, User } from '../../types/index.ts';
import { AlertCircle, ArrowRight, CheckCircle2, KeyRound, Lock, MailCheck, ShieldCheck, X } from 'lucide-react';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';
import { unlockSteadyVoiceAudio } from '../../utils/steadyVoicePlayer.ts';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthSuccess: (user: User, token: string, isNewRegistration: boolean) => void;
  lang: Language;
}

type AccountProvider = 'google' | 'qq';
type AuthMode = 'otp' | 'password' | 'register';

function normalizeClientAccount(raw: string, provider: AccountProvider): { ok: boolean; email: string } {
  const clean = raw.trim().toLowerCase();
  if (!clean) return { ok: false, email: '' };
  if (provider === 'qq') {
    if (/^[1-9]\d{4,11}$/.test(clean)) return { ok: true, email: `${clean}@qq.com` };
    if (/^[^\s@]+@(qq\.com|vip\.qq\.com|foxmail\.com)$/.test(clean)) return { ok: true, email: clean };
    return { ok: false, email: '' };
  }
  if (/^[^\s@]+@(gmail\.com|googlemail\.com)$/.test(clean)) return { ok: true, email: clean };
  return { ok: false, email: '' };
}

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose, onAuthSuccess, lang }) => {
  const isZh = lang === 'zh';
  const [provider, setProvider] = useState<AccountProvider>('google');
  const [authMode, setAuthMode] = useState<AuthMode>('password');
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [accountInput, setAccountInput] = useState('');
  const [password, setPassword] = useState('');
  const [otpChallengeId, setOtpChallengeId] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [sendingOtp, setSendingOtp] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetch('/api/auth/status')
      .then((r) => r.json())
      .then((data) => {
        if (!active || !data?.success) return;
        const ok = Boolean(data?.emailVerification?.smtpConfigured);
        setSmtpConfigured(ok);
        if (ok) setAuthMode('otp');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const normalized = useMemo(() => normalizeClientAccount(accountInput, provider), [accountInput, provider]);

  if (!isOpen) return null;

  const sendCode = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    if (!normalized.ok) {
      setErrorMsg(provider === 'qq' ? '请输入有效的 QQ 号或 QQ 邮箱。' : '请输入有效的 Google Gmail 邮箱。');
      return;
    }
    setSendingOtp(true);
    try {
      const res = await fetch('/api/auth/email/send-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: accountInput.trim(), provider }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.challengeId) {
        setOtpChallengeId(data.challengeId);
        setCooldown(60);
        setInfoMsg(data.message || `6 位验证码已发送至 ${normalized.email}`);
      } else {
        setErrorMsg(data?.error || '发送验证码失败。');
      }
    } catch {
      setErrorMsg('网络异常，请稍后重试。');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    unlockSteadyVoiceAudio();
    setErrorMsg(null);
    setInfoMsg(null);

    if (!normalized.ok) {
      setErrorMsg(provider === 'qq' ? '请输入有效的 QQ 号或 QQ 邮箱。' : '请输入有效的 Google Gmail 邮箱。');
      return;
    }

    if (authMode === 'otp') {
      if (!otpChallengeId || otpCode.trim().length < 6) {
        setErrorMsg('请先发送并输入 6 位邮箱验证码。');
        return;
      }
      setIsLoading(true);
      try {
        const res = await fetch('/api/auth/otp/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            provider,
            account: accountInput.trim(),
            challengeId: otpChallengeId,
            code: otpCode.trim(),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.success && data?.user) {
          onAuthSuccess(data.user, data.token || '', Boolean(data.isNewRegistration));
          onClose();
        } else {
          setErrorMsg(data?.error || '验证失败，请检查验证码。');
        }
      } catch {
        setErrorMsg('网络错误，请重试。');
      } finally {
        setIsLoading(false);
      }
      return;
    }

    if (password.length < 6) {
      setErrorMsg('请输入至少 6 位密码。');
      return;
    }

    setIsLoading(true);
    try {
      const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body =
        authMode === 'register'
          ? { provider, email: accountInput.trim(), password }
          : { provider, identifier: accountInput.trim(), password };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.user) {
        onAuthSuccess(data.user, data.token || '', authMode === 'register');
        onClose();
      } else {
        setErrorMsg(data?.error || (authMode === 'register' ? '注册失败，请重试。' : '邮箱或密码错误。'));
      }
    } catch {
      setErrorMsg('网络错误，请重试。');
    } finally {
      setIsLoading(false);
    }
  };

  const canSubmit =
    !isLoading &&
    normalized.ok &&
    (authMode === 'otp' ? Boolean(otpChallengeId) && otpCode.length >= 6 : password.length >= 6);

  return (
    <div className="fixed inset-0 z-50 bg-[#020712]/72 backdrop-blur-lg flex items-center justify-center p-4">
      <div
        className="w-full max-w-md rounded-[28px] border border-sky-300/24 bg-[#071224]/82 text-slate-100 shadow-[0_24px_80px_rgba(1,6,18,0.7)] backdrop-blur-2xl relative space-y-4 p-6 sm:p-7"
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
            <h2 className="text-lg font-semibold text-white">{isZh ? 'Google / QQ 安全登录' : 'Google & QQ Sign In'}</h2>
            <p className="text-[11px] text-sky-200/65 mt-0.5 tracking-[0.16em]">EARTH ONE</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 p-1 rounded-xl border border-sky-300/16 bg-slate-950/60 text-xs font-semibold">
          <button
            type="button"
            onClick={() => { setProvider('google'); setAccountInput(''); setOtpChallengeId(''); setOtpCode(''); setErrorMsg(null); }}
            className={`py-2.5 rounded-lg transition-colors cursor-pointer ${
              provider === 'google'
                ? 'bg-sky-400/22 border border-sky-300/45 text-white'
                : 'text-slate-300/75 hover:text-white'
            }`}
          >
            Google 账号
          </button>
          <button
            type="button"
            onClick={() => { setProvider('qq'); setAccountInput(''); setOtpChallengeId(''); setOtpCode(''); setErrorMsg(null); }}
            className={`py-2.5 rounded-lg transition-colors cursor-pointer ${
              provider === 'qq'
                ? 'bg-sky-400/22 border border-sky-300/45 text-white'
                : 'text-slate-300/75 hover:text-white'
            }`}
          >
            QQ 账号
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl border border-sky-300/14 bg-slate-950/45 text-[11px] font-medium">
          <button
            type="button"
            onClick={() => { setAuthMode('password'); setErrorMsg(null); setInfoMsg(null); }}
            className={`py-1.5 rounded-lg cursor-pointer ${authMode === 'password' ? 'bg-white/12 text-white' : 'text-slate-300/70 hover:text-white'}`}
          >
            {isZh ? '密码登录' : 'Password'}
          </button>
          <button
            type="button"
            onClick={() => { setAuthMode('register'); setErrorMsg(null); setInfoMsg(null); }}
            className={`py-1.5 rounded-lg cursor-pointer ${authMode === 'register' ? 'bg-white/12 text-white' : 'text-slate-300/70 hover:text-white'}`}
          >
            {isZh ? '密码注册' : 'Sign Up'}
          </button>
          <button
            type="button"
            onClick={() => { setAuthMode('otp'); setErrorMsg(null); setInfoMsg(null); }}
            className={`py-1.5 rounded-lg cursor-pointer ${authMode === 'otp' ? 'bg-white/12 text-white' : 'text-slate-300/70 hover:text-white'}`}
          >
            {isZh ? '邮箱验证码' : 'Email Code'}
          </button>
        </div>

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
        {!smtpConfigured && authMode === 'otp' && (
          <div className="p-2.5 rounded-xl bg-sky-950/55 border border-sky-300/20 text-[11px] text-sky-200/85">
            {isZh ? '服务端尚未配置邮件凭据，请先切换上方「密码登录 / 密码注册」。' : 'Email service not configured yet. Switch to Password or Sign Up above.'}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block text-sky-100/85 mb-1">
              {provider === 'google' ? 'Google 邮箱 (@gmail.com)' : 'QQ 号 / QQ 邮箱 (@qq.com)'}
            </label>
            <input
              type={provider === 'google' ? 'email' : 'text'}
              required
              value={accountInput}
              onChange={(e) => { setAccountInput(e.target.value); setOtpChallengeId(''); setOtpCode(''); }}
              placeholder={provider === 'google' ? 'name@gmail.com' : '123456789 或 123456789@qq.com'}
              className="w-full h-10 rounded-xl border border-sky-300/22 bg-slate-950/65 px-3 text-white placeholder:text-slate-400/60 focus:outline-none focus:border-sky-400"
            />
            {normalized.ok && (
              <p className="mt-1 text-[11px] text-sky-300/85 flex items-center gap-1">
                <MailCheck className="w-3.5 h-3.5" />
                <span>{normalized.email}</span>
              </p>
            )}
          </div>

          {authMode === 'otp' ? (
            <div className="flex gap-2">
              <div className="relative flex-1">
                <KeyRound className="w-4 h-4 absolute left-3 top-3 text-sky-300/70" />
                <input
                  inputMode="numeric"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
                  placeholder="6 位验证码"
                  className="w-full h-10 rounded-xl border border-sky-300/22 bg-slate-950/65 pl-9 pr-3 text-white tracking-[0.2em] font-mono tabular-nums placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400/60 focus:outline-none focus:border-sky-400"
                />
              </div>
              <button
                type="button"
                onClick={sendCode}
                disabled={sendingOtp || cooldown > 0 || !normalized.ok}
                className="px-3.5 h-10 rounded-xl border border-sky-300/32 bg-sky-400/18 text-sky-100 text-[11px] font-semibold whitespace-nowrap disabled:opacity-45 cursor-pointer"
              >
                {sendingOtp ? '发送中…' : cooldown > 0 ? `${cooldown}s` : '发送验证码'}
              </button>
            </div>
          ) : (
            <div className="relative">
              <Lock className="w-4 h-4 absolute left-3 top-3 text-sky-300/70" />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={authMode === 'register' ? '设置至少 6 位密码' : '输入登录密码'}
                className="w-full h-10 rounded-xl border border-sky-300/22 bg-slate-950/65 pl-9 pr-3 text-white placeholder:text-slate-400/60 focus:outline-none focus:border-sky-400"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={!canSubmit}
            className="w-full h-10 rounded-xl bg-gradient-to-r from-sky-400 to-cyan-300 hover:brightness-110 disabled:opacity-45 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5 mt-1 shadow-md transition cursor-pointer"
          >
            <span>
              {isLoading
                ? '验证中…'
                : authMode === 'register'
                  ? isZh ? '注册并进入' : 'Create Account'
                  : authMode === 'password'
                    ? isZh ? '密码登录' : 'Sign In'
                    : isZh ? '验证并进入' : 'Verify & Sign In'}
            </span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </form>

        <div className="text-center text-[11px] text-sky-200/65 flex items-center justify-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-sky-300" />
          <span>{isZh ? '支持 Google 与 QQ 密码及邮箱验证码登录' : 'Google & QQ Password + Email OTP'}</span>
        </div>
      </div>
    </div>
  );
};
