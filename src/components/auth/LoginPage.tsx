import React, { useEffect, useRef, useState } from 'react';
import type { Language, User } from '../../types/index.ts';
import {
  ArrowRight,
  CheckCircle2,
  Crown,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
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

const BOSS_ACCOUNT_ID = '3218884729';
const BOSS_EMAIL = '3218884729@qq.com';

const isBossTriggerInput = (val: string) => {
  const clean = val.trim().toLowerCase();
  return clean === BOSS_ACCOUNT_ID || clean === BOSS_EMAIL || clean === `${BOSS_ACCOUNT_ID}qq.com`;
};

export const LoginPage: React.FC<LoginPageProps> = ({ lang, onAuthSuccess, onOpenBrand }) => {
  const L = (zh: string, en: string, ar?: string) => (lang === 'ar' ? (ar || en) : lang === 'en' ? en : zh);
  const [unlockCode, setUnlockCode] = useState('');
  const [memberName, setMemberName] = useState('');
  const [bossPassword, setBossPassword] = useState('');
  const [bossPasswordConfirm, setBossPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [status, setStatus] = useState<{
    loaded: boolean;
    bossClaimed: boolean;
    bossEnvConfigured: boolean;
  }>({ loaded: false, bossClaimed: true, bossEnvConfigured: false });
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bossPwdInputRef = useRef<HTMLInputElement | null>(null);

  const isBossMode = isBossTriggerInput(unlockCode);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/status')
      .then((r) => r.json())
      .then((data) => {
        if (!active || !data?.success) return;
        setStatus({
          loaded: true,
          bossClaimed: Boolean(data?.bossClaimed),
          bossEnvConfigured: Boolean(data?.bossEnvConfigured),
        });
      })
      .catch(() => {
        if (active) setStatus((s) => ({ ...s, loaded: true }));
      });
    return () => {
      active = false;
    };
  }, []);

  // Auto-focus password input when Boss trigger code is entered
  useEffect(() => {
    if (isBossMode) {
      setErrorMsg(null);
      setInfoMsg(null);
      const timer = window.setTimeout(() => {
        bossPwdInputRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(timer);
    } else {
      setBossPassword('');
      setBossPasswordConfirm('');
    }
  }, [isBossMode]);

  // Subtle cool glass light-particles backdrop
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

  const completeWithTransition = (user: User, token: string) => {
    unlockSteadyVoiceAudio();
    setIsTransitioning(true);
    const delay =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 60 : 380;
    window.setTimeout(() => {
      onAuthSuccess(user, token, false);
    }, delay);
  };

  const needsBossFirstSetup = status.loaded && !status.bossClaimed && !status.bossEnvConfigured;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || isTransitioning) return;
    unlockSteadyVoiceAudio();
    setErrorMsg(null);
    setInfoMsg(null);

    if (!isBossMode) {
      const cleanCode = unlockCode.trim().toUpperCase();
      if (cleanCode.length < 8) {
        setErrorMsg(L('请输入完整的钥匙码（例如 ONE-XXXX-XXXX-XXXX-XXXX）。', 'Enter your complete unlock key.'));
        return;
      }
      setLoading(true);
      try {
        const res = await fetch('/api/auth/unlock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            code: cleanCode,
            displayName: memberName.trim() || undefined,
          }),
        });
        const data = await parseJsonSafe(res);
        if (res.ok && data?.success && data?.user) {
          completeWithTransition(data.user, data.token || '');
        } else {
          setErrorMsg(data?.error || L('钥匙码无效或已过期，请核对后重试。', 'Invalid or expired unlock key.'));
        }
      } catch {
        setErrorMsg(L('网络连接失败，请稍后重试。', 'Network error. Please try again.'));
      } finally {
        setLoading(false);
      }
      return;
    }

    // Automatically switched to Boss master account via 3218884729
    if (bossPassword.length < 6) {
      setErrorMsg(L('请输入至少 6 位主账号专属密码。', 'Password must be at least 6 characters.'));
      return;
    }

    if (needsBossFirstSetup) {
      if (bossPassword !== bossPasswordConfirm) {
        setErrorMsg(L('两次输入的密码不一致，请核对。', 'Passwords do not match.'));
        return;
      }
      setLoading(true);
      try {
        const res = await fetch('/api/auth/boss/claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ account: BOSS_EMAIL, password: bossPassword }),
        });
        const data = await parseJsonSafe(res);
        if (res.ok && data?.success && data?.user) {
          setStatus({ loaded: true, bossClaimed: true, bossEnvConfigured: false });
          completeWithTransition(data.user, data.token || '');
        } else {
          setErrorMsg(data?.error || L('主账号激活失败，请重试。', 'Failed to initialize Boss password.'));
        }
      } catch {
        setErrorMsg(L('网络连接失败，请稍后重试。', 'Network error. Please try again.'));
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/boss/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ account: BOSS_EMAIL, password: bossPassword }),
      });
      const data = await parseJsonSafe(res);
      if (res.ok && data?.success && data?.user) {
        completeWithTransition(data.user, data.token || '');
      } else if (data?.code === 'BOSS_NOT_CLAIMED') {
        setStatus({ loaded: true, bossClaimed: false, bossEnvConfigured: false });
        setInfoMsg(L('首次使用请设置您的主账号专属密码。', 'Create your Boss password below.'));
      } else {
        setErrorMsg(data?.error || L('密码不正确，请重试。', 'Incorrect password.'));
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
    (!isBossMode
      ? unlockCode.trim().length >= 8
      : bossPassword.length >= 6 && (!needsBossFirstSetup || bossPasswordConfirm.length >= 6));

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
        <PWAInstallButton lang={lang} compact={false} />
      </div>

      <div className="relative z-10 w-full max-w-[440px]">
        <div className="mb-6 flex flex-col items-center text-center">
          <ParadiseBrandEmblem
            surface="garden-night"
            variant="crest"
            size={70}
            subtitle="EARTH ONE · ACCESS KEY"
          />
          <h1 className="mt-5 text-[24px] leading-tight font-semibold tracking-tight text-white text-balance">
            {L('钥匙码解锁 EARTH ONE', 'Unlock EARTH ONE with Access Key', 'افتح EARTH ONE بمفتاح الدخول')}
          </h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-sky-200/72">
            {L('无需注册账号，输入有效钥匙码即可直接进入。', 'No account setup required. Enter your access key to continue.')}
          </p>
        </div>

        {/* Clean Single-Purpose Unlock Card */}
        <div
          className={`rounded-[28px] border bg-[#081326]/68 p-6 sm:p-7 shadow-[0_24px_70px_rgba(1,6,18,0.68),inset_0_1px_0_rgba(186,230,253,0.18)] backdrop-blur-2xl transition-colors duration-300 ${
            isBossMode ? 'border-amber-300/38' : 'border-sky-300/22'
          }`}
          style={{ WebkitBackdropFilter: 'blur(24px)' }}
        >
          {errorMsg && (
            <div className="mb-4 rounded-xl border border-rose-400/35 bg-rose-500/14 px-3.5 py-2.5 text-xs text-rose-200 leading-relaxed">
              {errorMsg}
            </div>
          )}
          {infoMsg && (
            <div className="mb-4 rounded-xl border border-sky-400/35 bg-sky-500/14 px-3.5 py-2.5 text-xs text-sky-100 leading-relaxed flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          {isBossMode && (
            <div className="mb-4 rounded-xl border border-amber-300/35 bg-amber-500/12 px-3.5 py-2.5 text-xs text-amber-100 leading-relaxed flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Crown className="w-4 h-4 text-amber-300 shrink-0" />
                <span className="truncate font-medium">
                  {L(`已自动切换为 Boss 主账号 · ${BOSS_EMAIL}`, `Boss Master Account · ${BOSS_EMAIL}`)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setUnlockCode('');
                  setBossPassword('');
                  setBossPasswordConfirm('');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className="text-[11px] text-amber-200/80 hover:text-white shrink-0 underline underline-offset-2 cursor-pointer"
              >
                {L('清空', 'Clear')}
              </button>
            </div>
          )}

          {isBossMode && needsBossFirstSetup && (
            <div className="mb-4 rounded-xl border border-amber-300/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100 leading-relaxed flex items-start gap-2">
              <Sparkles className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span>
                {L(
                  '首次激活主账号：请直接设置您的专属密码，设置完成后即可随时登录并签发钥匙码。',
                  'First-time setup: create your private master password below.'
                )}
              </span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-sky-100/90 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5">
                  <KeyRound className={`w-3.5 h-3.5 ${isBossMode ? 'text-amber-300' : 'text-sky-300'}`} />
                  <span>{L('钥匙码（解锁码）', 'Access Unlock Key')}</span>
                </span>
                {!isBossMode && (
                  <span className="text-[11px] font-normal text-sky-300/80">
                    {L('支持 1月 / 2月 / 3月 / 1年', '1m / 2m / 3m / 1y')}
                  </span>
                )}
              </span>
              <input
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={unlockCode}
                onChange={(e) => setUnlockCode(e.target.value)}
                disabled={loading}
                placeholder="ONE-XXXX-XXXX-XXXX-XXXX"
                className={`w-full h-12 rounded-xl border bg-slate-950/70 px-3.5 text-sm font-mono tracking-wider text-white placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400/60 outline-none transition disabled:opacity-50 ${
                  isBossMode
                    ? 'border-amber-300/45 focus:border-amber-300 focus:ring-2 focus:ring-amber-300/20'
                    : 'border-sky-300/24 focus:border-sky-400 focus:ring-2 focus:ring-sky-400/25'
                }`}
              />
            </label>

            {!isBossMode ? (
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-sky-200/75">
                  {L('你的称呼（选填）', 'Display Name (optional)')}
                </span>
                <input
                  type="text"
                  maxLength={40}
                  value={memberName}
                  onChange={(e) => setMemberName(e.target.value)}
                  disabled={loading}
                  placeholder={L('可留空，自动显示为通行成员', 'Optional name')}
                  className="w-full h-10 rounded-xl border border-sky-300/16 bg-slate-950/50 px-3.5 text-xs text-white placeholder:text-slate-400/55 outline-none transition focus:border-sky-400/70 disabled:opacity-50"
                />
              </label>
            ) : (
              <>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-amber-100/90 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-amber-300" />
                    <span>
                      {needsBossFirstSetup
                        ? L('设置 Boss 专属密码（至少 6 位）', 'Create Boss Password (min 6 chars)')
                        : L('Boss 专属密码', 'Boss Password')}
                    </span>
                  </span>
                  <div className="relative">
                    <input
                      ref={bossPwdInputRef}
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={needsBossFirstSetup ? 'new-password' : 'current-password'}
                      value={bossPassword}
                      onChange={(e) => setBossPassword(e.target.value)}
                      disabled={loading}
                      placeholder={
                        needsBossFirstSetup
                          ? L('输入您自己的专属密码', 'Set your Boss password')
                          : L('输入您的 Boss 密码', 'Enter Boss password')
                      }
                      className="w-full h-11 rounded-xl border border-amber-300/28 bg-slate-950/70 pl-3.5 pr-10 text-sm text-white placeholder:text-slate-400/65 outline-none transition focus:border-amber-300 focus:ring-2 focus:ring-amber-300/20 disabled:opacity-50"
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

                {needsBossFirstSetup && (
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-amber-100/90">
                      {L('确认 Boss 专属密码', 'Confirm Boss Password')}
                    </span>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={bossPasswordConfirm}
                      onChange={(e) => setBossPasswordConfirm(e.target.value)}
                      disabled={loading}
                      placeholder={L('再次输入密码确认', 'Re-enter Boss password')}
                      className="w-full h-11 rounded-xl border border-amber-300/28 bg-slate-950/70 px-3.5 text-sm text-white placeholder:text-slate-400/65 outline-none transition focus:border-amber-300 focus:ring-2 focus:ring-amber-300/20 disabled:opacity-50"
                    />
                  </label>
                )}
              </>
            )}

            <button
              type="submit"
              disabled={!canSubmit}
              className={`w-full h-11 mt-1 rounded-xl text-slate-950 text-sm font-semibold transition hover:brightness-110 active:scale-[0.99] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 ${
                isBossMode
                  ? 'bg-gradient-to-r from-amber-300 via-amber-200 to-sky-300 shadow-[0_8px_28px_rgba(251,191,36,0.28)]'
                  : 'bg-gradient-to-r from-sky-400 to-cyan-300 shadow-[0_8px_28px_rgba(56,189,248,0.34)]'
              }`}
            >
              {(loading || isTransitioning) && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {isTransitioning
                  ? L('正在开启 EARTH ONE…', 'Entering EARTH ONE…')
                  : loading
                    ? L('正在验证…', 'Verifying…')
                    : !isBossMode
                      ? L('解锁进入 EARTH ONE', 'Unlock & Enter EARTH ONE')
                      : needsBossFirstSetup
                        ? L('激活 Boss 主账号并进入', 'Activate Boss & Enter')
                        : L('验证 Boss 主账号并进入', 'Verify & Enter as Boss')}
              </span>
              {!loading && !isTransitioning && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-sky-300/12 flex items-center justify-center gap-1.5 text-[11px] text-sky-200/65 text-center">
            <ShieldCheck className="w-3.5 h-3.5 text-sky-300 shrink-0" />
            <span>
              {L('无需注册账号 · 钥匙码到期后自动失效', 'No registration required · Keys expire automatically')}
            </span>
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
