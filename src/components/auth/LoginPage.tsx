import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Language, User } from '../../types/index.ts';
import { ArrowRight, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Lock, MailCheck, ShieldCheck } from 'lucide-react';
import { PWAInstallButton } from '../layout/PWAInstallButton.tsx';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';
import { unlockSteadyVoiceAudio } from '../../utils/steadyVoicePlayer.ts';

interface LoginPageProps {
  lang: Language;
  onAuthSuccess: (user: User, token: string, isNewRegistration: boolean) => void;
  onOpenBrand?: () => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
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
  if (/^[^\s@]+@(gmail\.com|googlemail\.com)$/.test(clean)) {
    return { ok: true, email: clean };
  }
  return { ok: false, email: '' };
}

export const LoginPage: React.FC<LoginPageProps> = ({ lang, onAuthSuccess, onOpenBrand }) => {
  const L = (zh: string, en: string, ar?: string) => (lang === 'ar' ? (ar || en) : lang === 'en' ? en : zh);
  const [provider, setProvider] = useState<AccountProvider>('google');
  const [authMode, setAuthMode] = useState<AuthMode>('otp');
  const [modeManuallyChosen, setModeManuallyChosen] = useState(false);
  const [accountInput, setAccountInput] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [otpChallengeId, setOtpChallengeId] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [sendingOtp, setSendingOtp] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<{
    loaded: boolean;
    googleConfigured: boolean;
    smtpConfigured: boolean;
    mailProvider: string;
  }>({ loaded: false, googleConfigured: false, smtpConfigured: false, mailProvider: 'unconfigured' });
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/status')
      .then((r) => r.json())
      .then((data) => {
        if (!active || !data?.success) return;
        const smtpConfigured = Boolean(data?.emailVerification?.smtpConfigured);
        setAuthStatus({
          loaded: true,
          googleConfigured: Boolean(data?.google?.configured),
          smtpConfigured,
          mailProvider: String(data?.emailVerification?.mailProvider || 'unconfigured'),
        });
        if (!smtpConfigured) {
          setAuthMode((prev) => (prev === 'otp' ? 'password' : prev));
        }
      })
      .catch(() => {
        if (active) setAuthStatus((s) => ({ ...s, loaded: true }));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const t = window.setTimeout(() => setOtpCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [otpCooldown]);

  const normalized = useMemo(() => normalizeClientAccount(accountInput, provider), [accountInput, provider]);

  // Subtle high-tech cool glass light-particles backdrop
  useEffect(() => {
    const canvas = bgCanvasRef.current;
    if (!canvas || typeof window === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let disposed = false;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
      canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const nodes = Array.from({ length: 38 }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      vx: (Math.random() - 0.5) * 0.32,
      vy: (Math.random() - 0.5) * 0.28,
      r: 1.4 + Math.random() * 2.1,
      phase: Math.random() * Math.PI * 2,
    }));

    let t = 0;
    const draw = () => {
      if (disposed) return;
      t += 0.015;
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);

      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < -10) n.x = w + 10;
        if (n.x > w + 10) n.x = -10;
        if (n.y < -10) n.y = h + 10;
        if (n.y > h + 10) n.y = -10;

        for (let j = i + 1; j < nodes.length; j++) {
          const m = nodes[j];
          const dist = Math.hypot(n.x - m.x, n.y - m.y);
          if (dist < 135) {
            ctx.strokeStyle = `rgba(56, 189, 248, ${(1 - dist / 135) * 0.14})`;
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(n.x, n.y);
            ctx.lineTo(m.x, m.y);
            ctx.stroke();
          }
        }

        const glow = 0.45 + 0.55 * Math.sin(t * 2 + n.phase);
        ctx.fillStyle = `rgba(125, 211, 252, ${0.42 * glow})`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, []);

  const parseJsonSafe = async (res: Response) => {
    try {
      return await res.json();
    } catch {
      return {};
    }
  };

  const completeWithTransition = (user: User, token: string, isNewRegistration: boolean) => {
    unlockSteadyVoiceAudio();
    setIsTransitioning(true);
    const delay =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 60 : 420;
    window.setTimeout(() => {
      onAuthSuccess(user, token, isNewRegistration);
    }, delay);
  };

  const handleSelectProvider = (next: AccountProvider) => {
    if (loading || sendingOtp || isTransitioning) return;
    setProvider(next);
    setAccountInput('');
    setOtpChallengeId('');
    setOtpCode('');
    setErrorMsg(null);
    setInfoMsg(null);
  };

  const handleSelectMode = (next: AuthMode) => {
    if (loading || sendingOtp || isTransitioning) return;
    setModeManuallyChosen(true);
    setAuthMode(next);
    setErrorMsg(null);
    setInfoMsg(null);
  };

  const requestVerificationCode = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    if (!normalized.ok) {
      setErrorMsg(
        provider === 'qq'
          ? L('请输入有效的 QQ 号（如 123456789）或 QQ 邮箱（@qq.com）。', 'Enter a valid QQ number or @qq.com address.')
          : L('请输入有效的 Google 邮箱（例如 name@gmail.com）。', 'Enter a valid Google Gmail address (name@gmail.com).')
      );
      return;
    }

    setSendingOtp(true);
    try {
      const res = await fetch('/api/auth/email/send-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: accountInput.trim(), provider }),
      });
      const data = await parseJsonSafe(res);
      if (res.ok && data?.success && data?.challengeId) {
        setOtpChallengeId(data.challengeId);
        setOtpCooldown(60);
        setInfoMsg(
          data.message ||
            L(`6 位验证码已发送至 ${normalized.email}，请查收邮箱（如未看到请检查垃圾邮件箱）。`, `6-digit code sent to ${normalized.email}. Check your inbox or spam folder.`)
        );
      } else {
        setErrorMsg(data?.error || L('验证码发送失败，请稍后重试。', 'Unable to send verification code.'));
      }
    } catch {
      setErrorMsg(L('网络连接异常，无法发送验证码。', 'Network error while sending verification code.'));
    } finally {
      setSendingOtp(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || isTransitioning) return;
    unlockSteadyVoiceAudio();
    setErrorMsg(null);
    setInfoMsg(null);

    if (!normalized.ok) {
      setErrorMsg(
        provider === 'qq'
          ? L('请输入有效的 QQ 号或 QQ 邮箱。', 'Enter a valid QQ number or QQ Mail.')
          : L('请输入有效的 Google Gmail 邮箱。', 'Enter a valid Google Gmail address.')
      );
      return;
    }

    if (authMode === 'otp') {
      if (!otpChallengeId || otpCode.trim().length < 6) {
        setErrorMsg(L('请先点击发送验证码，并输入邮箱收到的 6 位验证码。', 'Send and enter the 6-digit verification code from your inbox.'));
        return;
      }

      setLoading(true);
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
            displayName: displayName.trim() || undefined,
          }),
        });
        const data = await parseJsonSafe(res);
        if (res.ok && data?.success && data?.user) {
          completeWithTransition(data.user, data.token || '', Boolean(data.isNewRegistration || !data.user.hasCompletedOnboarding));
        } else {
          setErrorMsg(data?.error || L('验证码校验失败，请检查后重试。', 'Verification failed. Check your code and try again.'));
        }
      } catch {
        setErrorMsg(L('网络连接失败，请稍后重试。', 'Network error. Please try again.'));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (password.length < 6) {
      setErrorMsg(L('请输入至少 6 位密码。', 'Password must be at least 6 characters.'));
      return;
    }

    setLoading(true);
    try {
      const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload =
        authMode === 'register'
          ? {
              provider,
              email: accountInput.trim(),
              password,
              displayName: displayName.trim() || undefined,
            }
          : {
              provider,
              identifier: accountInput.trim(),
              password,
            };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await parseJsonSafe(res);
      if (res.ok && data?.success && data?.user) {
        completeWithTransition(
          data.user,
          data.token || '',
          authMode === 'register' || Boolean(!data.user.hasCompletedOnboarding)
        );
      } else {
        setErrorMsg(
          data?.error ||
            (authMode === 'register'
              ? L('注册失败，请检查账号信息后重试。', 'Registration failed. Please try again.')
              : L('登录失败，请检查邮箱或密码。', 'Sign-in failed. Check your email and password.'))
        );
      }
    } catch {
      setErrorMsg(L('网络连接失败，请稍后重试。', 'Network error. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const canSubmit =
    !loading &&
    !isTransitioning &&
    normalized.ok &&
    (authMode === 'otp' ? otpCode.length >= 6 && Boolean(otpChallengeId) : password.length >= 6);

  return (
    <div
      className={`relative min-h-[100dvh] overflow-hidden flex items-center justify-center px-4 py-8 bg-[#040914] text-[#eef6ff] transition-all duration-500 ease-out ${
        isTransitioning ? 'opacity-0 scale-[1.015] pointer-events-none' : 'opacity-100 scale-100'
      }`}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      {/* Cool High-Tech Atmospheric Glass Glows */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 65% 50% at 22% 10%, rgba(56,189,248,0.22), transparent 60%), radial-gradient(ellipse 62% 52% at 82% 20%, rgba(99,102,241,0.2), transparent 58%), radial-gradient(ellipse 60% 48% at 50% 95%, rgba(6,182,212,0.16), transparent 62%)',
        }}
      />

      <canvas ref={bgCanvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 w-full h-full z-0" />

      <div className="fixed right-4 top-[max(1rem,env(safe-area-inset-top))] z-20 flex items-center gap-2">
        <PWAInstallButton lang={lang} compact={true} />
      </div>

      <div className="relative z-10 w-full max-w-[436px]">
        <div className="mb-6 flex flex-col items-center text-center">
          <ParadiseBrandEmblem
            surface="garden-night"
            variant="crest"
            size={70}
            subtitle="EARTH ONE · ONE WORLD"
          />
          <h1 className="mt-5 text-[24px] leading-tight font-semibold tracking-tight text-white text-balance">
            {L('验证身份进入 EARTH ONE', 'Verify & Enter EARTH ONE', 'تحقق وادخل EARTH ONE')}
          </h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-sky-200/72">
            {L('支持 Google 账号与 QQ 账号，可使用密码或邮箱验证码安全登录。', 'Google & QQ accounts supported via password or 6-digit email code.')}
          </p>
        </div>

        {/* High-Tech Frosted Glass Auth Card */}
        <div
          className="rounded-[28px] border border-sky-300/22 bg-[#081326]/66 p-6 sm:p-7 shadow-[0_24px_70px_rgba(1,6,18,0.68),inset_0_1px_0_rgba(186,230,253,0.18)] backdrop-blur-2xl"
          style={{ WebkitBackdropFilter: 'blur(24px)' }}
        >
          {/* Strict 2-Account Selector: Google & QQ Only */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl border border-sky-300/16 bg-slate-950/55 mb-3.5">
            <button
              type="button"
              onClick={() => handleSelectProvider('google')}
              className={`h-11 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                provider === 'google'
                  ? 'bg-sky-400/22 border border-sky-300/45 text-white shadow-[0_0_20px_rgba(56,189,248,0.22)]'
                  : 'border border-transparent text-slate-300/75 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
              </svg>
              <span>{L('Google 账号', 'Google Account')}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectProvider('qq')}
              className={`h-11 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                provider === 'qq'
                  ? 'bg-sky-400/22 border border-sky-300/45 text-white shadow-[0_0_20px_rgba(56,189,248,0.22)]'
                  : 'border border-transparent text-slate-300/75 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#38BDF8" d="M12 2.2c-3.8 0-6.2 2.8-6.2 6.8 0 .7.1 1.4.2 2-.9 1.1-1.7 2.6-1.9 4-.2 1.2.4 1.8 1.2 1.3.4-.3.8-.8 1.2-1.4.4 1.3 1.1 2.4 2 3.2-.8.4-1.5 1-1.5 1.6 0 .8 1.3 1.3 3 1.3.9 0 1.6-.2 2-.5.4.3 1.1.5 2 .5 1.7 0 3-.5 3-1.3 0-.6-.7-1.2-1.5-1.6.9-.8 1.6-1.9 2-3.2.4.6.8 1.1 1.2 1.4.8.5 1.4-.1 1.2-1.3-.2-1.4-1-2.9-1.9-4 .1-.6.2-1.3.2-2 0-4-2.4-6.8-6.2-6.8z"/>
              </svg>
              <span>{L('QQ 账号', 'QQ Account')}</span>
            </button>
          </div>

          {/* Auth Mode Selector: Password Login / Password Register / Email OTP */}
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl border border-sky-300/14 bg-slate-950/45 mb-5">
            <button
              type="button"
              onClick={() => handleSelectMode('password')}
              className={`h-8 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                authMode === 'password'
                  ? 'bg-white/12 text-white border border-sky-300/30'
                  : 'text-slate-300/70 hover:text-white'
              }`}
            >
              {L('密码登录', 'Password')}
            </button>
            <button
              type="button"
              onClick={() => handleSelectMode('register')}
              className={`h-8 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                authMode === 'register'
                  ? 'bg-white/12 text-white border border-sky-300/30'
                  : 'text-slate-300/70 hover:text-white'
              }`}
            >
              {L('密码注册', 'Sign Up')}
            </button>
            <button
              type="button"
              onClick={() => handleSelectMode('otp')}
              className={`h-8 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                authMode === 'otp'
                  ? 'bg-white/12 text-white border border-sky-300/30'
                  : 'text-slate-300/70 hover:text-white'
              }`}
            >
              {L('邮箱验证码', 'Email Code')}
            </button>
          </div>

          {errorMsg && (
            <div className="mb-4 rounded-xl border border-rose-400/35 bg-rose-500/14 px-3.5 py-2.5 text-xs text-rose-200 leading-relaxed space-y-2">
              <div>{errorMsg}</div>
              {authMode === 'otp' && (
                <button
                  type="button"
                  onClick={() => handleSelectMode('register')}
                  className="text-[11px] font-semibold text-sky-300 hover:text-sky-200 underline underline-offset-2 cursor-pointer"
                >
                  {L('暂未收到验证码？改用「密码注册 / 登录」直接进入 →', 'No code received? Use Password Sign-Up / Sign-In →')}
                </button>
              )}
            </div>
          )}
          {infoMsg && (
            <div className="mb-4 rounded-xl border border-sky-400/35 bg-sky-500/14 px-3.5 py-2.5 text-xs text-sky-100 leading-relaxed flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}
          {authStatus.loaded && !authStatus.smtpConfigured && authMode === 'otp' && (
            <div className="mb-4 rounded-xl border border-sky-300/22 bg-sky-950/55 px-3.5 py-2.5 text-[11px] text-sky-200/88 leading-relaxed space-y-2">
              <p>
                {L(
                  '当前服务端尚未配置发信服务（SMTP_USER + SMTP_PASS 授权码、RESEND_API_KEY 或 BREVO_API_KEY），因此无法向邮箱投递验证码。',
                  'Email delivery is not yet configured on the server (set SMTP_USER + SMTP_PASS, RESEND_API_KEY, or BREVO_API_KEY).'
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectMode('password')}
                  className="px-2.5 py-1 rounded-lg bg-sky-400/20 border border-sky-300/35 text-sky-100 font-medium hover:bg-sky-400/30 transition cursor-pointer"
                >
                  {L('使用密码登录', 'Use Password Login')}
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectMode('register')}
                  className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-white font-medium hover:bg-white/15 transition cursor-pointer"
                >
                  {L('注册新账号', 'Create Account')}
                </button>
              </div>
            </div>
          )}
          {authStatus.loaded && !authStatus.smtpConfigured && !modeManuallyChosen && authMode === 'password' && (
            <div className="mb-4 rounded-xl border border-sky-300/18 bg-sky-950/40 px-3.5 py-2 text-[11px] text-sky-200/80 leading-relaxed">
              {L(
                '当前可使用 Google / QQ 账号密码登录；首次使用请点击上方「密码注册」。',
                'Sign in with your Google/QQ email and password, or switch to Sign Up for a new account.'
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-sky-100/90 flex items-center justify-between">
                <span>
                  {provider === 'google'
                    ? L('Google 邮箱地址', 'Google Gmail Address')
                    : L('QQ 号或 QQ 邮箱', 'QQ Number or QQ Mail')}
                </span>
                <span className="text-[11px] font-normal text-sky-300/85">
                  {provider === 'google' ? '@gmail.com' : '@qq.com'}
                </span>
              </span>
              <input
                type={provider === 'google' ? 'email' : 'text'}
                autoComplete="email"
                value={accountInput}
                onChange={(e) => {
                  setAccountInput(e.target.value);
                  if (otpChallengeId) {
                    setOtpChallengeId('');
                    setOtpCode('');
                  }
                }}
                disabled={loading}
                className="w-full h-11 rounded-xl border border-sky-300/22 bg-slate-950/65 px-3.5 text-sm text-white placeholder:text-slate-400/65 outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-400/25 disabled:opacity-50"
                placeholder={
                  provider === 'google'
                    ? 'yourname@gmail.com'
                    : L('输入 QQ 号（如 123456789）或 123456789@qq.com', 'QQ number or 123456789@qq.com')
                }
              />
              {normalized.ok && (
                <p className="text-[11px] text-sky-300/85 flex items-center gap-1.5">
                  <MailCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {authMode === 'otp'
                      ? L(`验证码将发送至：${normalized.email}`, `Code will be sent to: ${normalized.email}`)
                      : L(`已识别账号：${normalized.email}`, `Account: ${normalized.email}`)}
                  </span>
                </p>
              )}
            </label>

            {authMode === 'otp' ? (
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-sky-100/90 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-sky-300" />
                  <span>{L('邮箱验证码（6 位）', '6-Digit Email Verification Code')}</span>
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
                    disabled={loading}
                    placeholder={L('输入 6 位验证码', '6-digit code')}
                    className="flex-1 h-11 rounded-xl border border-sky-300/22 bg-slate-950/65 px-3.5 text-sm tracking-[0.26em] font-mono tabular-nums text-white placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400/65 outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-400/25 disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={requestVerificationCode}
                    disabled={sendingOtp || otpCooldown > 0 || loading || !normalized.ok}
                    className="h-11 px-4 rounded-xl border border-sky-300/32 bg-sky-400/18 text-sky-100 text-xs font-semibold whitespace-nowrap transition hover:bg-sky-400/28 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {sendingOtp
                      ? L('发送中…', 'Sending…')
                      : otpCooldown > 0
                        ? `${otpCooldown}s`
                        : otpChallengeId
                          ? L('重新发送', 'Resend')
                          : L('发送验证码', 'Send Code')}
                  </button>
                </div>
              </div>
            ) : (
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-sky-100/90 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-sky-300" />
                  <span>
                    {authMode === 'register'
                      ? L('设置登录密码（至少 6 位）', 'Create Password (min 6 chars)')
                      : L('登录密码', 'Password')}
                  </span>
                </span>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={loading}
                    placeholder={authMode === 'register' ? L('请输入至少 6 位安全密码', 'At least 6 characters') : L('请输入您的密码', 'Enter your password')}
                    className="w-full h-11 rounded-xl border border-sky-300/22 bg-slate-950/65 pl-3.5 pr-10 text-sm text-white placeholder:text-slate-400/65 outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-400/25 disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? L('隐藏密码', 'Hide password') : L('显示密码', 'Show password')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-sky-200/65 hover:text-white cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>
            )}

            {(authMode === 'otp' || authMode === 'register') && (
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-sky-200/75">
                  {L('昵称（可选）', 'Display Name (optional)')}
                </span>
                <input
                  type="text"
                  maxLength={40}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  disabled={loading}
                  className="w-full h-10 rounded-xl border border-sky-300/16 bg-slate-950/50 px-3.5 text-xs text-white placeholder:text-slate-400/55 outline-none transition focus:border-sky-400/70 disabled:opacity-50"
                  placeholder={L('选填，用于展示您的称呼', 'Optional display name')}
                />
              </label>
            )}

            <button
              type="submit"
              disabled={!canSubmit}
              className="w-full h-11 mt-1 rounded-xl bg-gradient-to-r from-sky-400 to-cyan-300 text-slate-950 text-sm font-semibold shadow-[0_8px_28px_rgba(56,189,248,0.34)] transition hover:brightness-110 active:scale-[0.99] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
            >
              {(loading || isTransitioning) && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {isTransitioning
                  ? L('正在开启 EARTH ONE…', 'Entering EARTH ONE…')
                  : loading
                    ? L('正在验证…', 'Verifying…')
                    : authMode === 'register'
                      ? L('创建账号并进入 EARTH ONE', 'Create Account & Enter')
                      : authMode === 'password'
                        ? L('登录进入 EARTH ONE', 'Sign In to EARTH ONE')
                        : L('验证并进入 EARTH ONE', 'Verify & Enter EARTH ONE')}
              </span>
              {!loading && !isTransitioning && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          {authStatus.googleConfigured && provider === 'google' && (
            <div className="mt-4">
              <div className="flex items-center gap-3 mb-3">
                <div className="h-px flex-1 bg-sky-300/15" />
                <span className="text-[11px] text-sky-200/60">{L('或使用官方快捷授权', 'or official Google OAuth')}</span>
                <div className="h-px flex-1 bg-sky-300/15" />
              </div>
              <a
                href="/api/auth/google/start"
                className="w-full h-10 rounded-xl border border-sky-300/22 bg-white/[0.06] text-xs font-medium text-sky-100 inline-flex items-center justify-center gap-2 transition hover:bg-white/[0.12]"
              >
                <span>{L('使用 Google 一键授权登录', 'Continue with Google OAuth')}</span>
              </a>
            </div>
          )}

          <div className="mt-5 pt-4 border-t border-sky-300/12 flex items-center justify-center gap-1.5 text-[11px] text-sky-200/65">
            <ShieldCheck className="w-3.5 h-3.5 text-sky-300 shrink-0" />
            <span>{L('Google 与 QQ 账号加密会话保护 · 支持密码与邮箱验证码', 'Google & QQ Encrypted Session · Password & Email OTP')}</span>
          </div>
        </div>

        {onOpenBrand && (
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              onClick={onOpenBrand}
              className="inline-flex items-center gap-2 text-xs text-sky-200/70 hover:text-white transition-colors cursor-pointer"
            >
              <ParadiseBrandEmblem surface="garden-night" variant="medallion" size={20} />
              <span>{L('探索「独一 EARTH ONE」品牌视觉系统', 'Explore EARTH ONE Brand System')}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
