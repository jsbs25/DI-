import React, { useEffect, useRef, useState } from 'react';
import type { Language, User } from '../../types/index.ts';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  Heart,
  KeyRound,
  Languages,
  Loader2,
  Lock,
  Moon,
  Music,
  RotateCcw,
  Shield,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { siteIntro } from '../../config/siteIntro.ts';
import { PWAInstallButton } from '../layout/PWAInstallButton.tsx';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';
import { getClientDeviceId } from '../../utils/deviceId.ts';
import { unlockSteadyVoiceAudio } from '../../utils/steadyVoicePlayer.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { COMPANION_EDITIONS, getCompanionEdition } from '../ai/companionEditions.ts';

interface LoginPageProps {
  lang: Language;
  onAuthSuccess: (user: User, token: string, isNewRegistration: boolean) => void;
  onOpenBrand?: () => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
}

const BOSS_TRIGGER_HASHES = new Set(['26c983ad', 'ab6d338e', 'd24a4750']);

const GoogleGIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z" />
    <path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z" />
    <path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.211 35.091 26.715 36 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z" />
    <path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303c-.792 2.237-2.231 4.166-4.087 5.571l6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z" />
  </svg>
);

const GoogleLoginButton: React.FC<{ isLight: boolean; disabled?: boolean; label: string; hint: string }> = ({ isLight, disabled, label, hint }) => (
  <>
    <div className="flex items-center gap-3 pt-1" aria-hidden="true">
      <span className={`h-px flex-1 ${isLight ? 'bg-slate-200' : 'bg-sky-300/15'}`} />
      <span className={`text-[11px] ${isLight ? 'text-slate-400' : 'text-sky-200/50'}`}>或</span>
      <span className={`h-px flex-1 ${isLight ? 'bg-slate-200' : 'bg-sky-300/15'}`} />
    </div>
    <button
      type="button"
      disabled={disabled}
      onClick={() => { window.location.href = '/api/auth/google/start'; }}
      className={`w-full h-11 rounded-xl text-sm font-semibold transition active:scale-[0.99] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2.5 border ${
        isLight
          ? 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200 shadow-[0_4px_16px_rgba(15,23,42,0.08)]'
          : 'bg-white/95 hover:bg-white text-slate-800 border-white/20 shadow-[0_4px_16px_rgba(0,0,0,0.35)]'
      }`}
    >
      <GoogleGIcon className="w-[18px] h-[18px] shrink-0" />
      <span>{label}</span>
    </button>
    <p className={`text-[11px] leading-relaxed text-center ${isLight ? 'text-slate-400' : 'text-sky-200/50'}`}>{hint}</p>
  </>
);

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
  return clean.length >= 6 && BOSS_TRIGGER_HASHES.has(fnv1aHex(clean));
};

const normalizeFixedInput = (val: string) =>
  val.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

const detectCoupleMember = (
  val: string,
  hashes?: { c1?: string | null; c2?: string | null } | null,
): '00001' | '00002' | null => {
  if (!hashes) return null;
  const clean = normalizeFixedInput(val);
  if (clean.length < 4) return null;
  const h = fnv1aHex(clean);
  if (hashes.c1 && h === hashes.c1) return '00001';
  if (hashes.c2 && h === hashes.c2) return '00002';
  return null;
};

export const LoginPage: React.FC<LoginPageProps> = ({
  lang,
  onAuthSuccess,
  onOpenBrand,
  theme = 'dark',
  onToggleTheme,
}) => {
  const L = (zh: string, en: string, ar?: string) => (lang === 'ar' ? (ar || en) : lang === 'en' ? en : zh);
  const [localTheme, setLocalTheme] = useState<'light' | 'dark'>(theme);
  useEffect(() => {
    setLocalTheme(theme);
  }, [theme]);
  const activeTheme = onToggleTheme ? theme : localTheme;
  const isLight = activeTheme === 'light';
  const handleToggleTheme = () => {
    if (onToggleTheme) {
      onToggleTheme();
    } else {
      setLocalTheme((prev) => {
        const next = prev === 'dark' ? 'light' : 'dark';
        document.documentElement.classList.toggle('dark', next === 'dark');
        return next;
      });
    }
  };

  const [unlockCode, setUnlockCode] = useState('');
  const [memberName, setMemberName] = useState('');
  // 固定账号（001/002）：解锁码之外还要输密码；解锁后先展示欢迎语
  const [fixedPassword, setFixedPassword] = useState('');
  const [needFixedPassword, setNeedFixedPassword] = useState(false);
  const [welcomePhrases, setWelcomePhrases] = useState<string[] | null>(null);
  const [enteringLayer, setEnteringLayer] = useState(false);
  const [pendingAuth, setPendingAuth] = useState<{ user: User; token: string } | null>(null);
  const [phraseIdx, setPhraseIdx] = useState(0);

  useEffect(() => {
    if (!welcomePhrases || welcomePhrases.length <= 1) return;
    const t = window.setInterval(() => setPhraseIdx((i) => (i + 1) % welcomePhrases.length), 3400);
    return () => window.clearInterval(t);
  }, [welcomePhrases]);

  // 固定账号欢迎界面分主题：002（妻子）温馨爱情风，001（用户）暖金回家风
  const welcomeMember = pendingAuth?.user?.memberNumber || '';
  const isRomanticWelcome = welcomeMember === '00002';
  const [bossPassword, setBossPassword] = useState('');
  const [bossPasswordConfirm, setBossPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showFixedPassword, setShowFixedPassword] = useState(false);
  const [coupleIntroActive, setCoupleIntroActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [status, setStatus] = useState<{
    loaded: boolean;
    bossClaimed: boolean;
    bossEnvConfigured: boolean;
    smtpConfigured: boolean;
    bossRecoveryHint: string | null;
    fixedPortalHashes: { c1: string | null; c2: string | null } | null;
    googleConfigured: boolean;
  }>({ loaded: false, bossClaimed: true, bossEnvConfigured: false, smtpConfigured: false, bossRecoveryHint: null, fixedPortalHashes: null, googleConfigured: false });

  // Boss forgot password / re-register state
  const [bossForgotMode, setBossForgotMode] = useState(false);
  const [resetMethod, setResetMethod] = useState<'email_otp' | 'recovery_key'>('recovery_key');
  const [forgotChallengeId, setForgotChallengeId] = useState('');
  const [forgotOtpCode, setForgotOtpCode] = useState('');
  const [forgotRecoveryKey, setForgotRecoveryKey] = useState('');
  const [forgotNewPwd, setForgotNewPwd] = useState('');
  const [forgotConfirmPwd, setForgotConfirmPwd] = useState('');
  const [sendingResetCode, setSendingResetCode] = useState(false);
  const [resetCooldown, setResetCooldown] = useState(0);
  // 邮箱验证码登录
  const [otpEmail, setOtpEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpChallengeId, setOtpChallengeId] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [otpLoggingIn, setOtpLoggingIn] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  // 申请钥匙码（解锁页入口）：填邮箱+选时长提交，Boss 确认后凭邮箱+申请编号领取
  const [showApply, setShowApply] = useState(false);
  const [applyEmail, setApplyEmail] = useState('');
  const [applyDuration, setApplyDuration] = useState<'1m' | '2m' | '3m' | '6m' | '1y'>('1m');
  const [applySubmitting, setApplySubmitting] = useState(false);
  const [applyResult, setApplyResult] = useState<{ claimCode: string; amount: string } | null>(null);
  const [claimEmail, setClaimEmail] = useState('');
  const [claimCodeInput, setClaimCodeInput] = useState('');
  const [claimLoading, setClaimLoading] = useState(false);
  const [claimResult, setClaimResult] = useState<{ status: string; keyCode?: string } | null>(null);
  const [price6m, setPrice6m] = useState('');
  const [payQrs, setPayQrs] = useState<{ wechat: string; alipay: string }>({ wechat: '', alipay: '' });
  const [autoConfirm, setAutoConfirm] = useState(false);
  const [autoKeyCode, setAutoKeyCode] = useState('');
  const [wechatContact, setWechatContact] = useState<{ qr: string; wechatId: string }>({ qr: '', wechatId: '' });
  const [wechatCopied, setWechatCopied] = useState(false);
  const [paidMarking, setPaidMarking] = useState(false);
  const [paidMarked, setPaidMarked] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/key-applications/prices')
      .then((r) => r.json())
      .then((data) => {
        if (active && data?.success) setPrice6m(String(data?.prices?.['6m'] || ''));
      })
      .catch(() => undefined);
    fetch('/api/key-applications/payment-qrs')
      .then((r) => r.json())
      .then((data) => {
        if (active && data?.success) {
          setPayQrs({ wechat: String(data.wechat || ''), alipay: String(data.alipay || '') });
          setAutoConfirm(Boolean(data.autoConfirm));
        }
      })
      .catch(() => undefined);
    fetch('/api/key-applications/wechat-contact')
      .then((r) => r.json())
      .then((data) => {
        if (active && data?.success) setWechatContact({ qr: String(data.qr || ''), wechatId: String(data.wechatId || '') });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const handleApplyKey = async () => {
    const email = applyEmail.trim().toLowerCase();
    if (!email || applySubmitting) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setApplySubmitting(true);
    try {
      const res = await fetch('/api/key-applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, duration: applyDuration }),
      });
      const data = await parseJsonSafe(res);
      if (res.ok && data?.success && data?.claimCode) {
        setApplyResult({ claimCode: data.claimCode, amount: data.amount || '' });
        setClaimEmail(email);
        setClaimCodeInput(data.claimCode);
      } else {
        setErrorMsg(data?.error || L('申请提交失败，请重试。', 'Failed to submit. Please try again.'));
      }
    } catch {
      setErrorMsg(L('网络连接失败，请稍后重试。', 'Network error. Please try again.'));
    } finally {
      setApplySubmitting(false);
    }
  };

  const handleMarkPaid = async () => {
    if (!applyResult) return;
    setPaidMarking(true);
    try {
      const response = await fetch('/api/key-applications/paid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: applyEmail.trim(), claimCode: applyResult.claimCode }),
      });
      const data = await parseJsonSafe(response);
      if (!response.ok || !data?.success) throw new Error(data?.error || '提交失败，请稍后再试。');
      setPaidMarked(true);
    } catch (err: any) {
      setErrorMsg(err?.message || '提交失败，请稍后再试。');
    } finally {
      setPaidMarking(false);
    }
  };

  // 申请提交后轮询领取状态：自动到账开通（或 Boss 确认）后直接显示钥匙码
  useEffect(() => {
    if (!applyResult || autoKeyCode) return;
    let stopped = false;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(
          `/api/key-applications/claim?email=${encodeURIComponent(applyEmail.trim())}&claimCode=${encodeURIComponent(applyResult.claimCode)}`,
          { credentials: 'include' },
        );
        const data = await parseJsonSafe(res);
        if (!stopped && res.ok && data?.success && data.status === 'approved' && data.keyCode) {
          setAutoKeyCode(String(data.keyCode));
        }
      } catch {
        // ignore
      }
    }, 5000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [applyResult, autoKeyCode, applyEmail]);

  const handleClaimKey = async () => {
    const email = claimEmail.trim().toLowerCase();
    const code = claimCodeInput.trim().toUpperCase();
    if (!email || !code || claimLoading) return;
    setErrorMsg(null);
    setClaimLoading(true);
    try {
      const res = await fetch(`/api/key-applications/claim?email=${encodeURIComponent(email)}&claimCode=${encodeURIComponent(code)}`, {
        credentials: 'include',
      });
      const data = await parseJsonSafe(res);
      if (res.ok && data?.success) {
        setClaimResult({ status: data.status, keyCode: data.keyCode });
      } else {
        setClaimResult(null);
        setErrorMsg(data?.error || L('查询失败，请核对邮箱和申请编号。', 'Lookup failed. Check your email and application number.'));
      }
    } catch {
      setErrorMsg(L('网络连接失败，请稍后重试。', 'Network error. Please try again.'));
    } finally {
      setClaimLoading(false);
    }
  };

  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bossPwdInputRef = useRef<HTMLInputElement | null>(null);
  const fixedPwdInputRef = useRef<HTMLInputElement | null>(null);
  const lastCoupleTriggerRef = useRef<'00001' | '00002' | null>(null);
  const isBossMode = isBossTriggerInput(unlockCode);
  const coupleMember = !isBossMode ? detectCoupleMember(unlockCode, status.fixedPortalHashes) : null;
  const isCoupleMode = coupleMember !== null;
  const isWifeCoupleMode = coupleMember === '00002';

  useEffect(() => {
    const bgColor = isBossMode
      ? isLight ? '#F4F6F9' : '#06070B'
      : isCoupleMode
        ? isWifeCoupleMode
          ? isLight ? '#fff1f5' : '#260a18'
          : isLight ? '#fdf4f6' : '#1b0d17'
        : isLight ? '#EEF6FD' : '#040b18';
    const metaTags = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));
    metaTags.forEach((m) => m.setAttribute('content', bgColor));
    document.documentElement.style.backgroundColor = bgColor;
    document.body.style.backgroundColor = bgColor;
  }, [isLight, isBossMode, isCoupleMode, isWifeCoupleMode]);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/status')
      .then((r) => r.json())
      .then((data) => {
        if (!active || !data?.success) return;
        const smtp = Boolean(data?.emailVerification?.smtpConfigured);
        setStatus({
          loaded: true,
          bossClaimed: Boolean(data?.bossClaimed),
          bossEnvConfigured: Boolean(data?.bossEnvConfigured),
          smtpConfigured: smtp,
          bossRecoveryHint: data?.bossRecoveryHint || null,
          fixedPortalHashes: data?.fixedPortalHashes || null,
          googleConfigured: Boolean(data?.google?.configured),
        });
        setResetMethod(smtp ? 'email_otp' : 'recovery_key');
      })
      .catch(() => {
        if (active) setStatus((s) => ({ ...s, loaded: true }));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (resetCooldown <= 0) return;
    const timer = window.setTimeout(() => setResetCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resetCooldown]);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = window.setTimeout(() => setOtpCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [otpCooldown]);

  const handleSendOtp = async () => {
    const email = otpEmail.trim().toLowerCase();
    if (!email || otpSending || otpCooldown > 0) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setOtpSending(true);
    try {
      const res = await fetch('/api/auth/email/send-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email }),
      });
      const data = await parseJsonSafe(res);
      if (res.ok && data?.success && data?.challengeId) {
        setOtpChallengeId(data.challengeId);
        setOtpCooldown(60);
        setInfoMsg(data.message || L('验证码已发送，请查收邮箱。', 'Code sent. Check your inbox.'));
      } else {
        setErrorMsg(data?.error || L('验证码发送失败，请重试。', 'Failed to send code.'));
      }
    } catch {
      setErrorMsg(L('网络连接失败，请稍后重试。', 'Network error. Please try again.'));
    } finally {
      setOtpSending(false);
    }
  };

  const handleOtpLogin = async () => {
    const email = otpEmail.trim().toLowerCase();
    if (!email || !otpChallengeId || !otpCode.trim() || otpLoggingIn || isTransitioning) return;
    unlockSteadyVoiceAudio();
    setErrorMsg(null);
    setInfoMsg(null);
    setOtpLoggingIn(true);
    try {
      const res = await fetch('/api/auth/otp/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, challengeId: otpChallengeId, code: otpCode.trim() }),
      });
      const data = await parseJsonSafe(res);
      if (res.ok && data?.success && data?.user) {
        completeWithTransition(data.user, data.token || '');
      } else {
        setErrorMsg(data?.error || L('登录失败，请重试。', 'Login failed.'));
      }
    } catch {
      setErrorMsg(L('网络连接失败，请稍后重试。', 'Network error. Please try again.'));
    } finally {
      setOtpLoggingIn(false);
    }
  };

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
      setBossForgotMode(false);
      setForgotChallengeId('');
      setForgotOtpCode('');
      setForgotRecoveryKey('');
      setForgotNewPwd('');
      setForgotConfirmPwd('');
    }
  }, [isBossMode]);

  useEffect(() => {
    if (coupleMember && lastCoupleTriggerRef.current !== coupleMember) {
      lastCoupleTriggerRef.current = coupleMember;
      setErrorMsg(null);
      setInfoMsg(null);
      setNeedFixedPassword(true);
      const reducedMotion =
        typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion) {
        setCoupleIntroActive(false);
        const focusTimer = window.setTimeout(() => fixedPwdInputRef.current?.focus(), 60);
        return () => window.clearTimeout(focusTimer);
      }
      setCoupleIntroActive(true);
      const timer = window.setTimeout(() => {
        setCoupleIntroActive(false);
        window.setTimeout(() => fixedPwdInputRef.current?.focus(), 80);
      }, 2200);
      return () => window.clearTimeout(timer);
    } else if (!coupleMember) {
      lastCoupleTriggerRef.current = null;
      setCoupleIntroActive(false);
    }
  }, [coupleMember]);

  // Dual canvas backdrop: Consumer Arctic Constellation vs Boss Sovereign Architectural Grid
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

    const nodes = Array.from({ length: 36 }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      vx: (Math.random() - 0.5) * 0.3,
      vy: (Math.random() - 0.5) * 0.25,
      r: 1.4 + Math.random() * 2,
      phase: Math.random() * Math.PI * 2,
    }));

    let t = 0;
    const draw = () => {
      if (disposed) return;
      t += 0.015;
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);

      if (isBossMode) {
        // Boss Command Architectural Lattice Grid (Day Alabaster Draft vs Night Obsidian Vault)
        const spacing = 56;
        ctx.strokeStyle = isLight ? 'rgba(180, 83, 9, 0.085)' : 'rgba(245, 158, 11, 0.075)';
        ctx.lineWidth = 1;
        for (let x = 0; x <= w; x += spacing) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();
        }
        for (let y = 0; y <= h; y += spacing) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
        // Subtle sweeping coordinate beam
        const sweepY = ((t * 42) % (h + 160)) - 80;
        const grad = ctx.createLinearGradient(0, sweepY - 60, 0, sweepY + 60);
        grad.addColorStop(0, 'rgba(245, 158, 11, 0)');
        grad.addColorStop(0.5, isLight ? 'rgba(217, 119, 6, 0.10)' : 'rgba(245, 158, 11, 0.09)');
        grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, sweepY - 60, w, 120);
      } else if (isCoupleMode) {
        // Couple Romantic Blossom & Rose-Gold Dust Backdrop
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          n.x += n.vx * 0.7;
          n.y += (Math.abs(n.vy) + 0.14) * 0.75;
          if (n.x < -10) n.x = w + 10;
          if (n.x > w + 10) n.x = -10;
          if (n.y > h + 10) n.y = -10;
          const glow = 0.4 + 0.6 * Math.sin(t * 2.2 + n.phase);
          ctx.fillStyle = isWifeCoupleMode
            ? `rgba(244, 114, 182, ${(isLight ? 0.34 : 0.46) * glow})`
            : i % 2 === 0
              ? `rgba(249, 168, 212, ${(isLight ? 0.32 : 0.44) * glow})`
              : `rgba(232, 200, 138, ${(isLight ? 0.3 : 0.42) * glow})`;
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r * 1.15, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Regular Arctic Sky Constellation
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
              ctx.strokeStyle = isLight
                ? `rgba(14, 116, 144, ${(1 - dist / 135) * 0.14})`
                : `rgba(56, 189, 248, ${(1 - dist / 135) * 0.14})`;
              ctx.lineWidth = 0.8;
              ctx.beginPath();
              ctx.moveTo(n.x, n.y);
              ctx.lineTo(m.x, m.y);
              ctx.stroke();
            }
          }
          const glow = 0.45 + 0.55 * Math.sin(t * 2 + n.phase);
          ctx.fillStyle = isLight
            ? `rgba(2, 132, 199, ${0.28 * glow})`
            : `rgba(125, 211, 252, ${0.42 * glow})`;
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [isBossMode, isCoupleMode, isWifeCoupleMode, isLight]);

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
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 60 : 320;
    window.setTimeout(() => {
      onAuthSuccess(user, token, false);
    }, delay);
  };

  const needsBossFirstSetup = status.loaded && !status.bossClaimed && !status.bossEnvConfigured;

  const resetToStandardUnlock = () => {
    setUnlockCode('');
    setFixedPassword('');
    setNeedFixedPassword(false);
    setCoupleIntroActive(false);
    setBossPassword('');
    setBossPasswordConfirm('');
    setBossForgotMode(false);
    setErrorMsg(null);
    setInfoMsg(null);
  };

  const handleSendBossResetCode = async () => {
    if (sendingResetCode || resetCooldown > 0) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setSendingResetCode(true);
    try {
      const res = await fetch('/api/auth/boss/forgot/send-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ account: unlockCode.trim() }),
      });
      const data = await parseJsonSafe(res);
      if (res.ok && data?.success && data?.challengeId) {
        setForgotChallengeId(data.challengeId);
        setResetCooldown(60);
        setInfoMsg(L('验证码已发送至主控绑定邮箱，请查收。', 'Verification code sent to administrator email.'));
      } else {
        setErrorMsg(data?.error || L('验证码发送失败。', 'Failed to send verification code.'));
      }
    } catch {
      setErrorMsg(L('网络异常，请重试。', 'Network error.'));
    } finally {
      setSendingResetCode(false);
    }
  };

  const handleBossForgotReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || isTransitioning) return;
    setErrorMsg(null);
    setInfoMsg(null);

    if (resetMethod === 'email_otp') {
      if (!forgotChallengeId || forgotOtpCode.trim().length < 4) {
        setErrorMsg(L('请先发送并填写 QQ 邮箱验证码。', 'Send and enter the email verification code first.'));
        return;
      }
    } else if (forgotRecoveryKey.trim().length < 6) {
      setErrorMsg(L('请输入有效的 Boss 恢复密钥。', 'Enter a valid Boss recovery key.'));
      return;
    }

    if (forgotNewPwd.length < 6) {
      setErrorMsg(L('新密码至少需要 6 位字符。', 'New password must be at least 6 characters.'));
      return;
    }
    if (forgotNewPwd !== forgotConfirmPwd) {
      setErrorMsg(L('两次输入的新密码不一致，请核对。', 'Passwords do not match.'));
      return;
    }

    setLoading(true);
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
      const data = await parseJsonSafe(res);
      if (res.ok && data?.success && data?.user) {
        setStatus((s) => ({ ...s, bossClaimed: true }));
        completeWithTransition(data.user, data.token || '');
      } else {
        setErrorMsg(data?.error || L('密码重设失败，请核对验证信息。', 'Password reset failed.'));
      }
    } catch {
      setErrorMsg(L('网络连接失败，请稍后重试。', 'Network error. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || isTransitioning) return;
    unlockSteadyVoiceAudio();
    setErrorMsg(null);
    setInfoMsg(null);

    if (!isBossMode) {
      const cleanCode = unlockCode.trim().toUpperCase();
      if (!isCoupleMode && cleanCode.length < 8) {
        setErrorMsg(L('请输入完整的钥匙码（例如 ONE-XXXX-XXXX-XXXX-XXXX）。', 'Enter your complete unlock key.'));
        return;
      }
      if (isCoupleMode && !fixedPassword.trim()) {
        setErrorMsg(L('请输入夫妻专属私密口令。', 'Enter your fixed account password.'));
        fixedPwdInputRef.current?.focus();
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
            deviceId: getClientDeviceId(),
            password: (isCoupleMode || needFixedPassword) ? fixedPassword.trim() : undefined,
          }),
        });
        const data = await parseJsonSafe(res);
        if (data?.needPassword) {
          setNeedFixedPassword(true);
          setInfoMsg(L('该固定账号需要输入密码，请输入后再解锁。', 'This fixed account requires a password.'));
          return;
        }
        if (res.ok && data?.success && data?.user) {
          if (data?.deviceWarning) {
            setInfoMsg(data.deviceWarning);
          }
          if (Array.isArray(data?.welcomePhrases) && data.welcomePhrases.length > 0) {
            setWelcomePhrases(data.welcomePhrases);
            setPendingAuth({ user: data.user, token: data.token || '' });
            setPhraseIdx(0);
          } else {
            completeWithTransition(data.user, data.token || '');
          }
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

    if (bossPassword.length < 6) {
      setErrorMsg(L('请输入至少 6 位 Boss 管理密码。', 'Password must be at least 6 characters.'));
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
          body: JSON.stringify({ account: unlockCode.trim(), password: bossPassword }),
        });
        const data = await parseJsonSafe(res);
        if (res.ok && data?.success && data?.user) {
          setStatus((s) => ({ ...s, loaded: true, bossClaimed: true, bossEnvConfigured: false }));
          completeWithTransition(data.user, data.token || '');
        } else {
          setErrorMsg(data?.error || L('管理后台初始化失败，请重试。', 'Failed to initialize Boss password.'));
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
        body: JSON.stringify({ account: unlockCode.trim(), password: bossPassword }),
      });
      const data = await parseJsonSafe(res);
      if (res.ok && data?.success && data?.user) {
        completeWithTransition(data.user, data.token || '');
      } else if (data?.code === 'BOSS_NOT_CLAIMED') {
        setStatus((s) => ({ ...s, loaded: true, bossClaimed: false, bossEnvConfigured: false }));
        setInfoMsg(L('首次使用请设置管理后台主密码。', 'Create your Boss Console password below.'));
      } else {
        setErrorMsg(data?.error || L('管理密码不正确，请重试。', 'Incorrect password.'));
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
      ? (isCoupleMode ? fixedPassword.trim().length > 0 : unlockCode.trim().length >= 8 && (!needFixedPassword || fixedPassword.length > 0))
      : bossPassword.length >= 6 && (!needsBossFirstSetup || bossPasswordConfirm.length >= 6));

  // =========================================================================
  // TRANSFORMED BOSS MANAGEMENT BACKEND AUTHENTICATION INTERFACE
  // =========================================================================
  if (isBossMode) {
    return (
      <div
        data-testid="boss-login-view"
        data-theme={activeTheme}
        className={`relative min-h-screen min-h-[100lvh] w-full overflow-x-clip flex flex-col justify-between transition-colors duration-300 ${
          isLight ? 'bg-[#F4F6F9] text-slate-900' : 'bg-[#06070B] text-slate-100'
        } ${isTransitioning ? 'opacity-0 scale-[1.01]' : 'opacity-100'}`}
      >
        <canvas ref={bgCanvasRef} className="pointer-events-none fixed inset-0 h-full w-full" aria-hidden="true" />
        <div
          className="pointer-events-none fixed inset-0"
          style={{
            background: isLight
              ? 'radial-gradient(ellipse 68% 48% at 50% 0%, rgba(217,119,6,0.08) 0%, rgba(244,246,249,0) 70%)'
              : 'radial-gradient(ellipse 68% 48% at 50% 0%, rgba(245,158,11,0.09) 0%, rgba(6,7,11,0) 70%)',
          }}
        />

        {/* Minimal Sovereign Console Top Header */}
        <header
          className={`relative z-10 flex items-center justify-between gap-3 border-b px-4 pt-[calc(var(--one-safe-top)+0.75rem)] pb-3.5 backdrop-blur-md sm:px-6 ${
            isLight
              ? 'border-slate-200 bg-white/88'
              : 'border-slate-800/80 bg-[#06070B]/85'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                isLight
                  ? 'border-amber-300 bg-amber-50 text-amber-700'
                  : 'border-amber-500/40 bg-amber-500/12 text-amber-400'
              }`}
            >
              <Shield className="h-4 w-4" />
            </span>
            <span
              className={`truncate text-sm font-semibold tracking-tight ${
                isLight ? 'text-slate-900' : 'text-slate-100'
              }`}
            >
              {L('ONE 系统管理后台', 'ONE Management Console')}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="login-theme-toggle"
              onClick={handleToggleTheme}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                isLight
                  ? 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                  : 'border-slate-700 bg-slate-900/80 text-slate-200 hover:border-slate-500 hover:text-white'
              }`}
            >
              {isLight ? <Moon className="h-3.5 w-3.5 text-slate-600" /> : <Sun className="h-3.5 w-3.5 text-amber-300" />}
              <span>{isLight ? L('夜间模式', 'Night') : L('白天模式', 'Day')}</span>
            </button>

            <button
              type="button"
              onClick={resetToStandardUnlock}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                isLight
                  ? 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:text-slate-900'
                  : 'border-slate-700 bg-slate-900/80 text-slate-200 hover:border-slate-500 hover:text-white'
              }`}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{L('返回普通钥匙码解锁', 'Back to Standard Unlock')}</span>
              <span className="sm:hidden">{L('返回', 'Back')}</span>
            </button>
          </div>
        </header>

        {/* Main Authoritative Two-Column Management Access Stage */}
        <main className="relative z-10 mx-auto flex w-full max-w-[920px] lg:max-w-[1080px] flex-1 items-center px-4 py-10 sm:px-6 lg:px-8">
          <div
            className={`grid w-full overflow-hidden rounded-2xl border md:grid-cols-12 ${
              isLight
                ? 'border-slate-200 bg-white shadow-[0_24px_60px_rgba(15,23,42,0.08)]'
                : 'border-amber-500/30 bg-[#0B0E15]/95 shadow-[0_28px_80px_rgba(0,0,0,0.85)]'
            }`}
          >
            {/* Left Identity & Governance Architecture Summary */}
            <div
              className={`flex flex-col justify-between border-b p-7 sm:p-8 md:col-span-5 md:border-b-0 md:border-r ${
                isLight
                  ? 'border-slate-200 bg-[#F8FAFC]'
                  : 'border-slate-800/90 bg-[#080A10]'
              }`}
            >
              <div>
                <div
                  className={`flex items-center gap-2.5 text-xs font-medium ${
                    isLight ? 'text-amber-700' : 'text-amber-400'
                  }`}
                >
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>{L('Boss 专属控制平面', 'Boss Master Control Plane')}</span>
                </div>
                <h1
                  className={`mt-4 text-2xl font-semibold tracking-tight text-balance ${
                    isLight ? 'text-slate-900' : 'text-white'
                  }`}
                >
                  {L('总控管理后台认证', 'Management Console Sign-In')}
                </h1>
                <p className={`mt-2 text-xs leading-relaxed ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                  {L(
                    '已识别主管理账号，当前页面已切换为纯管理后台认证通道。验证成功后将直接进入系统治理与运维中心，不加载普通前台页面。',
                    'Master administrator account detected. Signing in opens the dedicated management console directly without consumer views.'
                  )}
                </p>

                <div
                  className={`mt-6 rounded-xl border p-3.5 ${
                    isLight
                      ? 'border-amber-200 bg-amber-50/70'
                      : 'border-slate-800 bg-[#0D111A]'
                  }`}
                >
                  <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                    {L('已锁定管理员账号', 'Locked Administrator Account')}
                  </div>
                  <div
                    className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                      isLight ? 'text-amber-800' : 'text-amber-300'
                    }`}
                  >
                    NO. 00001 · Sovereign Boss
                  </div>
                </div>

                <dl
                  className={`mt-6 space-y-3 border-t pt-5 text-xs ${
                    isLight ? 'border-slate-200 text-slate-600' : 'border-slate-800/80 text-slate-300'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-sm ${isLight ? 'bg-amber-600' : 'bg-amber-400'}`} />
                    <div>
                      <dt className={`font-medium ${isLight ? 'text-slate-900' : 'text-slate-100'}`}>
                        {L('钥匙码签发与生命周期管控', 'Access Key Lifecycle')}
                      </dt>
                      <dd className={isLight ? 'text-slate-500' : 'text-slate-400'}>
                        {L('批量生成 1月 / 2月 / 3月 / 1年解锁码、延期与即时吊销', 'Batch mint, extend, revoke & audit member keys')}
                      </dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-sm ${isLight ? 'bg-amber-600' : 'bg-amber-400'}`} />
                    <div>
                      <dt className={`font-medium ${isLight ? 'text-slate-900' : 'text-slate-100'}`}>
                        {L('成员会话、通讯与内容治理', 'Users, Comms & Content Governance')}
                      </dt>
                      <dd className={isLight ? 'text-slate-500' : 'text-slate-400'}>
                        {L('账号状态管理、强退在线会话、系统公告广播与书库审核', 'Account moderation, session control & announcements')}
                      </dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-sm ${isLight ? 'bg-amber-600' : 'bg-amber-400'}`} />
                    <div>
                      <dt className={`font-medium ${isLight ? 'text-slate-900' : 'text-slate-100'}`}>
                        {L('ONE AI 调度与自我开发引擎', 'ONE AI Control & Self-Evolution')}
                      </dt>
                      <dd className={isLight ? 'text-slate-500' : 'text-slate-400'}>
                        {L('模型路由策略、密钥库管理与 AI 自动代码进化验证', 'Routing policies, encrypted vault & self-dev studio')}
                      </dd>
                    </div>
                  </div>
                </dl>
              </div>

              <p className={`mt-6 text-[11px] ${isLight ? 'text-slate-500' : 'text-slate-500'}`}>
                {L('普通成员请在常规界面使用钥匙码解锁进入应用。', 'Standard users authenticate with an access unlock key.')}
              </p>
            </div>

            {/* Right Authentication Form */}
            <div className="flex flex-col justify-center p-7 sm:p-8 md:col-span-7">
              <div className="mb-5">
                <h2 className={`text-base font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  {bossForgotMode
                    ? L('忘记密码 · 重新设置 Boss 密码', 'Reset & Re-Register Boss Password')
                    : needsBossFirstSetup
                      ? L('首次设置 Boss 后台密码', 'Initialize Boss Console Password')
                      : L('验证 Boss 主账号密码', 'Authenticate Boss Account')}
                </h2>
                <p className={`mt-1 text-xs ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                  {bossForgotMode
                    ? L('通过 QQ 邮箱验证码或 Boss 恢复密钥验证身份后，可直接重新设置并启用新密码。', 'Verify via QQ Mail OTP or Boss Recovery Key to set a new password and sign in.')
                    : needsBossFirstSetup
                      ? L('请创建不少于 6 位的管理后台专属密码，完成后立即生效。', 'Set a secure password (min 6 characters) to activate management access.')
                      : L('请输入您的专属密码以解锁总控后台。', 'Enter your master password to open the management console.')}
                </p>
              </div>

              {errorMsg && (
                <div
                  className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                    isLight
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : 'border-rose-500/40 bg-rose-500/12 text-rose-200'
                  }`}
                >
                  {errorMsg}
                </div>
              )}

              {infoMsg && (
                <div
                  className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed flex items-start gap-2 ${
                    isLight
                      ? 'border-amber-200 bg-amber-50 text-amber-800'
                      : 'border-amber-400/40 bg-amber-500/12 text-amber-100'
                  }`}
                >
                  <CheckCircle2 className={`w-4 h-4 shrink-0 mt-0.5 ${isLight ? 'text-amber-600' : 'text-amber-300'}`} />
                  <span>{infoMsg}</span>
                </div>
              )}

              {bossForgotMode ? (
                <form onSubmit={handleBossForgotReset} className="space-y-4">
                  <div
                    className={`grid grid-cols-2 gap-1 rounded-lg border p-1 text-xs ${
                      isLight ? 'border-slate-200 bg-slate-100' : 'border-slate-800 bg-[#07090E]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setResetMethod('email_otp');
                        setErrorMsg(null);
                      }}
                      className={`rounded-md py-1.5 font-medium transition cursor-pointer ${
                        resetMethod === 'email_otp'
                          ? isLight
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'bg-slate-800 text-amber-300'
                          : isLight
                            ? 'text-slate-600 hover:text-slate-900'
                            : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {L('QQ 邮箱验证码', 'QQ Email OTP')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setResetMethod('recovery_key');
                        setErrorMsg(null);
                      }}
                      className={`rounded-md py-1.5 font-medium transition cursor-pointer ${
                        resetMethod === 'recovery_key'
                          ? isLight
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'bg-slate-800 text-amber-300'
                          : isLight
                            ? 'text-slate-600 hover:text-slate-900'
                            : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {L('恢复密钥验证', 'Recovery Key')}
                    </button>
                  </div>

                  {resetMethod === 'email_otp' ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-xs font-mono ${isLight ? 'text-slate-700' : 'text-slate-300'}`}>
                          {L('主控绑定邮箱 (NO. 00001)', 'Bound Admin Email (NO. 00001)')}
                        </span>
                        <button
                          type="button"
                          onClick={handleSendBossResetCode}
                          disabled={sendingResetCode || resetCooldown > 0}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer disabled:opacity-50 ${
                            isLight
                              ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                              : 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          }`}
                        >
                          {sendingResetCode
                            ? L('发送中…', 'Sending…')
                            : resetCooldown > 0
                              ? `${resetCooldown}s`
                              : L('发送验证码', 'Send Code')}
                        </button>
                      </div>
                      {!status.smtpConfigured && (
                        <p className={`text-[11px] leading-relaxed ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                          {L('若未配置邮件服务，可切换右侧「恢复密钥验证」直接重设密码。', 'If mail delivery is not configured, switch to Recovery Key.')}
                        </p>
                      )}
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={8}
                        value={forgotOtpCode}
                        onChange={(e) => setForgotOtpCode(e.target.value)}
                        placeholder={L('输入 6 位邮箱验证码', '6-digit verification code')}
                        className={`w-full h-11 rounded-lg border px-3.5 text-sm font-mono tracking-widest outline-none transition ${
                          isLight
                            ? 'border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:border-amber-500'
                            : 'border-slate-700 bg-[#06080D] text-white placeholder:text-slate-500 focus:border-amber-400'
                        }`}
                      />
                    </div>
                  ) : (
                    <label className="block space-y-1.5">
                      <span className={`flex items-center justify-between text-xs font-medium ${isLight ? 'text-slate-700' : 'text-slate-200'}`}>
                        <span>{L('Boss 恢复密钥', 'Boss Recovery Key')}</span>
                        {status.bossRecoveryHint && (
                          <span className={`font-mono text-[11px] ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                            {L('当前尾号', 'Hint')}: {status.bossRecoveryHint}
                          </span>
                        )}
                      </span>
                      <input
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        value={forgotRecoveryKey}
                        onChange={(e) => setForgotRecoveryKey(e.target.value)}
                        placeholder="BOSS-XXXX-XXXX-XXXX-XXXX"
                        className={`w-full h-11 rounded-lg border px-3.5 text-sm font-mono outline-none transition ${
                          isLight
                            ? 'border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:border-amber-500'
                            : 'border-slate-700 bg-[#06080D] text-white placeholder:text-slate-500 focus:border-amber-400'
                        }`}
                      />
                    </label>
                  )}

                  <label className="block space-y-1.5">
                    <span className={`text-xs font-medium ${isLight ? 'text-slate-700' : 'text-slate-200'}`}>
                      {L('设置新管理密码（至少 6 位）', 'New Password (min 6 chars)')}
                    </span>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={forgotNewPwd}
                      onChange={(e) => setForgotNewPwd(e.target.value)}
                      placeholder={L('输入新的 Boss 密码', 'New password')}
                      className={`w-full h-11 rounded-lg border px-3.5 text-sm outline-none transition ${
                        isLight
                          ? 'border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:border-amber-500'
                          : 'border-slate-700 bg-[#06080D] text-white placeholder:text-slate-500 focus:border-amber-400'
                      }`}
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className={`text-xs font-medium ${isLight ? 'text-slate-700' : 'text-slate-200'}`}>
                      {L('确认新管理密码', 'Confirm New Password')}
                    </span>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={forgotConfirmPwd}
                      onChange={(e) => setForgotConfirmPwd(e.target.value)}
                      placeholder={L('再次输入新密码', 'Confirm new password')}
                      className={`w-full h-11 rounded-lg border px-3.5 text-sm outline-none transition ${
                        isLight
                          ? 'border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:border-amber-500'
                          : 'border-slate-700 bg-[#06080D] text-white placeholder:text-slate-500 focus:border-amber-400'
                      }`}
                    />
                  </label>

                  <div className="flex items-center justify-between text-xs pt-1">
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className={`cursor-pointer ${isLight ? 'text-slate-600 hover:text-slate-900' : 'text-slate-400 hover:text-white'}`}
                    >
                      {showPassword ? L('隐藏密码明文', 'Hide password') : L('显示密码明文', 'Show password')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBossForgotMode(false);
                        setErrorMsg(null);
                        setInfoMsg(null);
                      }}
                      className={`font-medium underline underline-offset-2 cursor-pointer ${
                        isLight ? 'text-amber-700 hover:text-amber-900' : 'text-amber-300 hover:text-amber-200'
                      }`}
                    >
                      {L('返回密码登录', 'Back to Password Login')}
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={loading || isTransitioning || forgotNewPwd.length < 6 || forgotNewPwd !== forgotConfirmPwd}
                    className={`w-full h-11 rounded-lg text-sm font-semibold transition active:scale-[0.99] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 ${
                      isLight
                        ? 'bg-amber-600 hover:bg-amber-500 text-white'
                        : 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                    }`}
                  >
                    {(loading || isTransitioning) && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{L('验证并启用新密码登录', 'Verify, Reset & Sign In')}</span>
                    {!loading && !isTransitioning && <ArrowRight className="w-4 h-4" />}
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
                      <span className="inline-flex items-center gap-1.5">
                        <KeyRound className={`w-3.5 h-3.5 ${isLight ? 'text-amber-600' : 'text-amber-400'}`} />
                        <span>{L('账号识别码', 'Account Identifier')}</span>
                      </span>
                      <button
                        type="button"
                        onClick={resetToStandardUnlock}
                        className={`text-[11px] cursor-pointer underline underline-offset-2 ${
                          isLight ? 'text-amber-700 hover:text-amber-900' : 'text-amber-300 hover:text-amber-200'
                        }`}
                      >
                        {L('切换回普通解锁', 'Switch to key unlock')}
                      </button>
                    </span>
                    <input
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={unlockCode}
                      onChange={(e) => setUnlockCode(e.target.value)}
                      disabled={loading}
                      className={`w-full h-11 rounded-lg border px-3.5 text-sm font-mono outline-none transition disabled:opacity-50 ${
                        isLight
                          ? 'border-amber-300 bg-amber-50/40 text-amber-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15'
                          : 'border-amber-500/40 bg-[#06080D] text-amber-200 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20'
                      }`}
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span
                      className={`flex items-center justify-between gap-2 text-xs font-medium ${
                        isLight ? 'text-slate-700' : 'text-slate-200'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Lock className={`w-3.5 h-3.5 ${isLight ? 'text-amber-600' : 'text-amber-400'}`} />
                        <span>
                          {needsBossFirstSetup
                            ? L('设置管理后台密码（至少 6 位）', 'Create Console Password (min 6 chars)')
                            : L('管理后台密码', 'Console Password')}
                        </span>
                      </span>
                      {!needsBossFirstSetup && (
                        <button
                          type="button"
                          data-testid="boss-forgot-password-btn"
                          onClick={() => {
                            setBossForgotMode(true);
                            setErrorMsg(null);
                            setInfoMsg(null);
                          }}
                          className={`text-[11px] cursor-pointer underline underline-offset-2 ${
                            isLight ? 'text-amber-700 hover:text-amber-900' : 'text-amber-300 hover:text-amber-200'
                          }`}
                        >
                          {L('忘记密码？重新设置', 'Forgot password?')}
                        </button>
                      )}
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
                            ? L('设置 Boss 专属密码', 'Set your Boss password')
                            : L('输入 Boss 专属密码', 'Enter Boss password')
                        }
                        className={`w-full h-11 rounded-lg border pl-3.5 pr-10 text-sm outline-none transition disabled:opacity-50 ${
                          isLight
                            ? 'border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15'
                            : 'border-slate-700 bg-[#06080D] text-white placeholder:text-slate-500 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? L('隐藏密码', 'Hide password') : L('显示密码', 'Show password')}
                        className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 cursor-pointer ${
                          isLight ? 'text-slate-400 hover:text-slate-900' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </label>

                  {needsBossFirstSetup && (
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${isLight ? 'text-slate-700' : 'text-slate-200'}`}>
                        {L('确认管理后台密码', 'Confirm Console Password')}
                      </span>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={bossPasswordConfirm}
                        onChange={(e) => setBossPasswordConfirm(e.target.value)}
                        disabled={loading}
                        placeholder={L('再次输入密码确认', 'Re-enter password')}
                        className={`w-full h-11 rounded-lg border px-3.5 text-sm outline-none transition disabled:opacity-50 ${
                          isLight
                            ? 'border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15'
                            : 'border-slate-700 bg-[#06080D] text-white placeholder:text-slate-500 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20'
                        }`}
                      />
                    </label>
                  )}

                  <button
                    type="submit"
                    disabled={!canSubmit}
                    className={`w-full h-11 mt-2 rounded-lg text-sm font-semibold transition active:scale-[0.99] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 ${
                      isLight
                        ? 'bg-amber-600 hover:bg-amber-500 text-white'
                        : 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                    }`}
                  >
                    {(loading || isTransitioning) && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>
                      {isTransitioning
                        ? L('正在进入管理后台…', 'Opening Management Console…')
                        : loading
                          ? L('正在验证身份…', 'Authenticating…')
                          : needsBossFirstSetup
                            ? L('激活主密码并进入管理后台', 'Initialize & Open Console')
                            : L('进入 Boss 管理后台', 'Enter Management Console')}
                    </span>
                    {!loading && !isTransitioning && <ArrowRight className="w-4 h-4" />}
                  </button>
                </form>
              )}
            </div>
          </div>
        </main>

        <footer
          className={`relative z-10 border-t px-6 pt-3 pb-[calc(var(--one-safe-bottom)+0.75rem)] text-center text-[11px] ${
            isLight
              ? 'border-slate-200 text-slate-500 bg-white/75'
              : 'border-slate-800/70 text-slate-500'
          }`}
        >
          {L('ONE Sovereign Governance · 仅限授权管理员访问', 'ONE Sovereign Governance · Authorized Administrator Access Only')}
        </footer>
      </div>
    );
  }

  const couplePostAuthOverlays = (
    <>
      {welcomePhrases && pendingAuth && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-7 overflow-hidden px-6 text-center"
          style={{
            background: isRomanticWelcome
              ? 'radial-gradient(ellipse 90% 60% at 50% 38%, rgba(255,150,180,0.28), transparent 60%), radial-gradient(ellipse 70% 50% at 80% 90%, rgba(255,190,120,0.16), transparent 60%), linear-gradient(165deg, #2b0f1e 0%, #471631 42%, #6d2447 72%, #8a3358 100%)'
              : 'radial-gradient(ellipse 90% 60% at 50% 38%, rgba(232,200,138,0.22), transparent 60%), radial-gradient(ellipse 70% 50% at 20% 90%, rgba(120,220,200,0.12), transparent 60%), linear-gradient(165deg, #071a1c 0%, #0d2b2b 45%, #14383a 75%, #1a4442 100%)',
          }}
        >
          <style>{`
            @keyframes eoFloatUp { 0% { transform: translateY(12vh) rotate(-8deg) scale(0.8); opacity: 0; } 12% { opacity: var(--eo-op, 0.5); } 85% { opacity: var(--eo-op, 0.5); } 100% { transform: translateY(-78vh) rotate(10deg) scale(1.05); opacity: 0; } }
            @keyframes eoPhraseIn { 0% { opacity: 0; transform: translateY(16px); filter: blur(6px); } 100% { opacity: 1; transform: translateY(0); filter: blur(0); } }
            @keyframes eoGlowPulse { 0%, 100% { opacity: 0.55; transform: scale(1); } 50% { opacity: 0.9; transform: scale(1.08); } }
            @keyframes eoTwinkle { 0%, 100% { opacity: 0.15; } 50% { opacity: 0.85; } }
            @media (prefers-reduced-motion: reduce) { .eo-anim { animation: none !important; } }
          `}</style>
          <div
            aria-hidden
            className="eo-anim pointer-events-none absolute left-1/2 top-[38%] h-[46vmin] w-[46vmin] -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl"
            style={{
              background: isRomanticWelcome
                ? 'radial-gradient(circle, rgba(255,170,200,0.35), rgba(255,140,170,0.08) 60%, transparent 72%)'
                : 'radial-gradient(circle, rgba(240,210,150,0.3), rgba(160,220,200,0.08) 60%, transparent 72%)',
              animation: 'eoGlowPulse 5s ease-in-out infinite',
            }}
          />
          {Array.from({ length: 16 }).map((_, i) => {
            const left = (i * 67 + 11) % 100;
            const size = 10 + ((i * 37) % 20);
            const delay = ((i * 13) % 90) / 10;
            const duration = 10 + ((i * 53) % 7);
            const op = 0.22 + (i % 5) * 0.09;
            return isRomanticWelcome ? (
              <svg
                key={i}
                aria-hidden
                viewBox="0 0 24 24"
                className="eo-anim pointer-events-none absolute bottom-[-4vh]"
                style={{
                  left: `${left}%`,
                  width: size,
                  height: size,
                  ['--eo-op' as any]: op,
                  animation: `eoFloatUp ${duration}s linear ${delay}s infinite`,
                }}
              >
                <path
                  d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"
                  fill={i % 3 === 0 ? '#ffd9a0' : '#ff9ebb'}
                />
              </svg>
            ) : (
              <span
                key={i}
                aria-hidden
                className="eo-anim pointer-events-none absolute bottom-[-2vh] rounded-full"
                style={{
                  left: `${left}%`,
                  width: Math.max(3, size / 3),
                  height: Math.max(3, size / 3),
                  background: i % 3 === 0 ? '#a8d8d0' : '#f0d296',
                  boxShadow: `0 0 ${size}px ${i % 3 === 0 ? 'rgba(168,216,208,0.8)' : 'rgba(240,210,150,0.85)'}`,
                  ['--eo-op' as any]: op,
                  animation: `eoFloatUp ${duration}s linear ${delay}s infinite, eoTwinkle ${2 + (i % 3)}s ease-in-out infinite`,
                }}
              />
            );
          })}
          <div
            className="relative text-[13px] font-medium tracking-[0.5em]"
            style={{ color: isRomanticWelcome ? 'rgba(255,205,220,0.85)' : 'rgba(240,220,170,0.85)' }}
          >
            {isRomanticWelcome ? L('给 最 爱 的 你', 'FOR MY LOVE') : L('欢 迎 回 家', 'WELCOME HOME')}
          </div>
          <div
            key={phraseIdx}
            className="eo-anim relative max-w-[560px] text-[30px] font-semibold leading-[1.7] sm:text-[38px]"
            style={{
              fontFamily: '"Noto Serif SC", "Songti SC", "SimSun", serif',
              letterSpacing: '0.06em',
              color: isRomanticWelcome ? '#fff1f4' : '#fdf6e3',
              textShadow: isRomanticWelcome
                ? '0 0 26px rgba(255,150,180,0.55), 0 2px 14px rgba(0,0,0,0.35)'
                : '0 0 26px rgba(240,205,140,0.5), 0 2px 14px rgba(0,0,0,0.35)',
              animation: 'eoPhraseIn 0.9s ease-out both',
            }}
          >
            {welcomePhrases[phraseIdx % welcomePhrases.length]}
          </div>
          <div className="relative flex items-center gap-1.5">
            {welcomePhrases.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all ${i === phraseIdx % welcomePhrases.length ? 'w-5' : 'w-1.5'}`}
                style={{
                  background: i === phraseIdx % welcomePhrases.length
                    ? (isRomanticWelcome ? '#ffb3c9' : '#f0d296')
                    : (isRomanticWelcome ? 'rgba(255,179,201,0.35)' : 'rgba(240,210,150,0.35)'),
                }}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              setWelcomePhrases(null);
              setEnteringLayer(true);
              window.setTimeout(() => {
                const auth = pendingAuth;
                setEnteringLayer(false);
                setPendingAuth(null);
                if (auth) completeWithTransition(auth.user, auth.token);
              }, 1800);
            }}
            className="relative inline-flex h-12 items-center gap-2 rounded-full px-8 text-[15px] font-semibold transition hover:brightness-110 cursor-pointer"
            style={{
              background: isRomanticWelcome
                ? 'linear-gradient(120deg, #ff8fab, #ffb3c9 45%, #ffd9a0)'
                : 'linear-gradient(120deg, #e8c88a, #f0d296 45%, #a8d8d0)',
              color: isRomanticWelcome ? '#4a1025' : '#22331f',
              boxShadow: isRomanticWelcome
                ? '0 10px 34px rgba(255,143,171,0.5)'
                : '0 10px 34px rgba(232,200,138,0.45)',
            }}
          >
            {isRomanticWelcome ? (
              <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" fill="currentColor" />
              </svg>
            ) : null}
            <span>{L('进入庭院', 'Enter the Garden')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {enteringLayer && pendingAuth && (() => {
        const edition = getCompanionEdition(pendingAuth.user.memberNumber || '');
        return (
          <div
            className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 overflow-hidden px-6 text-center"
            style={{
              background: isRomanticWelcome
                ? 'radial-gradient(ellipse 90% 60% at 50% 42%, rgba(255,150,180,0.32), transparent 62%), linear-gradient(165deg, #2b0f1e 0%, #571d3d 55%, #8a3358 100%)'
                : 'radial-gradient(ellipse 90% 60% at 50% 42%, rgba(232,200,138,0.28), transparent 62%), linear-gradient(165deg, #071a1c 0%, #123a3a 55%, #1a4442 100%)',
            }}
          >
            <style>{`
              @keyframes eoLayerRing { 0% { transform: scale(0.55); opacity: 0.85; } 100% { transform: scale(1.9); opacity: 0; } }
              @keyframes eoLayerIn { 0% { opacity: 0; transform: scale(0.8); } 100% { opacity: 1; transform: scale(1); } }
              @media (prefers-reduced-motion: reduce) { .eo-layer-anim { animation: none !important; } }
            `}</style>
            <div className="relative flex items-center justify-center">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  aria-hidden
                  className="eo-layer-anim pointer-events-none absolute rounded-full border-2"
                  style={{
                    width: 150, height: 150,
                    borderColor: edition ? edition.theme.ring : 'rgba(255,255,255,0.4)',
                    animation: `eoLayerRing 1.8s ease-out ${i * 0.45}s infinite`,
                  }}
                />
              ))}
              <div className="eo-layer-anim" style={{ animation: 'eoLayerIn 0.6s ease-out both' }}>
                {edition ? (
                  <CompanionAvatar edition={edition} size={128} phase="speaking" />
                ) : (
                  <div className="flex h-32 w-32 items-center justify-center rounded-full bg-white/10 text-4xl text-white">ONE</div>
                )}
              </div>
            </div>
            <div
              className="text-[22px] font-semibold tracking-[0.18em]"
              style={{
                fontFamily: '"Noto Serif SC", "Songti SC", "SimSun", serif',
                color: isRomanticWelcome ? '#fff1f4' : '#fdf6e3',
                textShadow: isRomanticWelcome ? '0 0 24px rgba(255,150,180,0.55)' : '0 0 24px rgba(240,205,140,0.5)',
              }}
            >
              {edition
                ? L(`正在进入${edition.name}的庭院…`, `Entering ${edition.nameEn}'s garden…`)
                : L('正在进入庭院…', 'Entering the garden…')}
            </div>
          </div>
        );
      })()}
    </>
  );

  // =========================================================================
  // COUPLE EXCLUSIVE FIXED PORTAL & CUSTOM ENTRANCE ANIMATION (00001 / 00002)
  // Triggered immediately when typing either fixed couple key in the Key box
  // =========================================================================
  if (isCoupleMode && coupleMember) {
    const activeEdition = getCompanionEdition(coupleMember);
    const xiaoxiaoEdition = COMPANION_EDITIONS[0];
    const chengchengEdition = COMPANION_EDITIONS[1];

    return (
      <div
        data-testid="couple-login-view"
        data-theme={activeTheme}
        className={`relative min-h-screen min-h-[100lvh] w-full overflow-x-clip flex flex-col justify-between transition-colors duration-500 ${
          isWifeCoupleMode ? 'pink-theme ' : ''
        }${
          isLight
            ? isWifeCoupleMode ? 'bg-[#fff1f5] text-[#4a102a]' : 'bg-[#fdf4f6] text-[#3a1220]'
            : isWifeCoupleMode ? 'bg-[#260a18] text-[#fff1f6]' : 'bg-[#1b0d17] text-[#fdf4f6]'
        } ${isTransitioning ? 'opacity-0 scale-[1.02]' : 'opacity-100'}`}
      >
        <canvas ref={bgCanvasRef} className="pointer-events-none fixed inset-0 h-full w-full" aria-hidden="true" />
        <div
          className="pointer-events-none fixed inset-0"
          style={{
            background: isWifeCoupleMode
              ? isLight
                ? 'radial-gradient(ellipse 80% 58% at 50% 14%, rgba(244,114,182,0.22), transparent 62%), radial-gradient(ellipse 68% 48% at 50% 92%, rgba(251,207,232,0.34), transparent 66%)'
                : 'radial-gradient(ellipse 80% 58% at 50% 14%, rgba(244,114,182,0.28), transparent 62%), radial-gradient(ellipse 68% 48% at 50% 92%, rgba(251,113,133,0.18), transparent 66%)'
              : isLight
                ? 'radial-gradient(ellipse 80% 58% at 50% 14%, rgba(232,200,138,0.24), transparent 62%), radial-gradient(ellipse 68% 48% at 50% 92%, rgba(244,114,182,0.16), transparent 66%)'
                : 'radial-gradient(ellipse 80% 58% at 50% 14%, rgba(232,200,138,0.2), transparent 62%), radial-gradient(ellipse 68% 48% at 50% 92%, rgba(244,114,182,0.18), transparent 66%)',
          }}
        />

        {/* 专属夫妻入场动画（在钥匙输入框识别到 00001/00002 固定入口时自动展开） */}
        {coupleIntroActive && (
          <div
            data-testid="couple-entrance-animation"
            className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 overflow-hidden px-6 text-center"
            style={{
              background: isWifeCoupleMode
                ? 'radial-gradient(ellipse 88% 60% at 50% 42%, rgba(244,114,182,0.36), transparent 62%), linear-gradient(160deg, #2b0b1d 0%, #4e1534 48%, #7b2350 100%)'
                : 'radial-gradient(ellipse 88% 60% at 50% 42%, rgba(232,200,138,0.26), transparent 60%), radial-gradient(ellipse 70% 50% at 78% 85%, rgba(244,114,182,0.2), transparent 62%), linear-gradient(160deg, #1b0d17 0%, #2d1424 50%, #441c32 100%)',
            }}
          >
            <style>{`
              @keyframes eoCoupleOrbitLeft { 0% { opacity: 0; transform: translateX(-72px) scale(0.75); } 60% { opacity: 1; transform: translateX(6px) scale(1.04); } 100% { opacity: 1; transform: translateX(0) scale(1); } }
              @keyframes eoCoupleOrbitRight { 0% { opacity: 0; transform: translateX(72px) scale(0.75); } 60% { opacity: 1; transform: translateX(-6px) scale(1.04); } 100% { opacity: 1; transform: translateX(0) scale(1); } }
              @keyframes eoCoupleHeartPop { 0% { opacity: 0; transform: scale(0.4); } 65% { opacity: 1; transform: scale(1.18); } 100% { opacity: 1; transform: scale(1); } }
              @keyframes eoCoupleRingPulse { 0% { transform: scale(0.72); opacity: 0.78; } 100% { transform: scale(1.75); opacity: 0; } }
              @keyframes eoPetalDrift { 0% { transform: translateY(-10vh) translateX(0) rotate(0deg); opacity: 0; } 15% { opacity: 0.75; } 85% { opacity: 0.75; } 100% { transform: translateY(105vh) translateX(36px) rotate(180deg); opacity: 0; } }
              @media (prefers-reduced-motion: reduce) { .eo-couple-anim { animation: none !important; } }
            `}</style>
            {Array.from({ length: 18 }).map((_, idx) => (
              <span
                key={idx}
                aria-hidden="true"
                className="eo-couple-anim pointer-events-none absolute top-[-6vh] rounded-full"
                style={{
                  left: `${(idx * 53 + 7) % 98}%`,
                  width: 8 + (idx % 4) * 3,
                  height: 6 + (idx % 3) * 3,
                  borderRadius: '70% 30% 65% 35%',
                  background: isWifeCoupleMode
                    ? (idx % 2 === 0 ? '#f9a8d4' : '#f472b6')
                    : (idx % 3 === 0 ? '#f0d296' : '#f9a8d4'),
                  animation: `eoPetalDrift ${5.5 + (idx % 4) * 1.4}s linear ${(idx % 6) * 0.35}s infinite`,
                }}
              />
            ))}

            <div className="relative flex items-center justify-center gap-4 sm:gap-7">
              <span
                aria-hidden="true"
                className="eo-couple-anim pointer-events-none absolute h-48 w-48 rounded-full border border-pink-300/40"
                style={{ animation: 'eoCoupleRingPulse 2s ease-out infinite' }}
              />
              <span
                aria-hidden="true"
                className="eo-couple-anim pointer-events-none absolute h-64 w-64 rounded-full border border-amber-200/25"
                style={{ animation: 'eoCoupleRingPulse 2s ease-out 0.6s infinite' }}
              />
              <div
                className="eo-couple-anim flex flex-col items-center gap-1.5"
                style={{ animation: 'eoCoupleOrbitLeft 0.9s cubic-bezier(0.22,1,0.36,1) both' }}
              >
                <div className={`rounded-full p-1 border-2 ${coupleMember === '00001' ? 'border-amber-300 shadow-[0_0_24px_rgba(240,205,140,0.55)]' : 'border-pink-200/45 opacity-80'}`}>
                  <CompanionAvatar edition={chengchengEdition} size={76} phase="idle" />
                </div>
                <span className="text-[11px] font-mono tracking-wider text-amber-100/90">NO. 00001</span>
              </div>

              <div
                className="eo-couple-anim flex h-12 w-12 items-center justify-center rounded-full border border-pink-300/50 bg-pink-400/20 shadow-[0_0_32px_rgba(244,114,182,0.55)]"
                style={{ animation: 'eoCoupleHeartPop 0.95s cubic-bezier(0.22,1,0.36,1) 0.25s both' }}
              >
                <Heart className="h-6 w-6 fill-pink-300 text-pink-100" />
              </div>

              <div
                className="eo-couple-anim flex flex-col items-center gap-1.5"
                style={{ animation: 'eoCoupleOrbitRight 0.9s cubic-bezier(0.22,1,0.36,1) both' }}
              >
                <div className={`rounded-full p-1 border-2 ${coupleMember === '00002' ? 'border-pink-300 shadow-[0_0_24px_rgba(244,114,182,0.65)]' : 'border-pink-200/45 opacity-80'}`}>
                  <CompanionAvatar edition={xiaoxiaoEdition} size={76} phase="idle" />
                </div>
                <span className="text-[11px] font-mono tracking-wider text-pink-100/90">NO. 00002</span>
              </div>
            </div>

            <div className="relative space-y-2">
              <div className="text-xs font-medium tracking-[0.42em] text-pink-200/90">
                {L('夫 妻 专 属 永 久 通 道', 'EXCLUSIVE COUPLE PORTAL')}
              </div>
              <h2
                className="text-2xl sm:text-3xl font-semibold tracking-wide text-white"
                style={{ fontFamily: '"Noto Serif SC", "Songti SC", "SimSun", serif', textShadow: '0 0 24px rgba(244,114,182,0.55)' }}
              >
                {isWifeCoupleMode
                  ? L('专属全粉浪漫庭院 · 为最爱的你而开', 'For My Beloved · All-Pink Sanctuary Awaits')
                  : L('只属于我们俩的星海庭院 · 欢迎回家', 'Our Shared Universe · Welcome Home')}
              </h2>
              <p className="text-xs text-pink-100/75">
                {activeEdition
                  ? L(`${activeEdition.name}已经在花园里等你，请验证口令进入`, `${activeEdition.nameEn} is waiting in the garden`)
                  : L('正在开启夫妻专属私密入口…', 'Opening private couple entrance…')}
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setCoupleIntroActive(false);
                window.setTimeout(() => fixedPwdInputRef.current?.focus(), 60);
              }}
              className="relative inline-flex items-center gap-1.5 rounded-full border border-pink-200/35 bg-white/10 px-5 py-2 text-xs font-medium text-pink-50 backdrop-blur-md transition hover:bg-white/20 cursor-pointer"
            >
              <span>{L('直接输入夫妻口令', 'Enter Password Now')}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <header
          className={`relative z-10 flex items-center justify-between gap-3 border-b px-4 pt-[calc(var(--one-safe-top)+0.75rem)] pb-3.5 backdrop-blur-md sm:px-6 ${
            isLight
              ? 'border-pink-200/80 bg-white/75'
              : 'border-pink-300/18 bg-[#240a17]/75'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border ${
                isLight
                  ? 'border-pink-300 bg-pink-50 text-pink-600'
                  : 'border-pink-400/40 bg-pink-500/15 text-pink-300'
              }`}
            >
              <Heart className="h-4 w-4 fill-current" />
            </span>
            <div className="min-w-0">
              <div className={`truncate text-sm font-semibold tracking-tight ${isLight ? 'text-[#4a102a]' : 'text-pink-50'}`}>
                {isWifeCoupleMode
                  ? L('专属全粉夫妻入口 · NO. 00002', 'Wife Sanctuary · NO. 00002')
                  : L('夫妻专属回家入口 · NO. 00001', 'Husband Sanctuary · NO. 00001')}
              </div>
              <div className={`truncate text-[11px] ${isLight ? 'text-pink-700/75' : 'text-pink-200/70'}`}>
                {L('永久有效 · 00001 晓晓 ❤ 00002 成成', 'Permanent · 00001 Xiaoxiao ❤ 00002 Chengcheng')}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setCoupleIntroActive(true);
                window.setTimeout(() => setCoupleIntroActive(false), 2200);
              }}
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                isLight
                  ? 'border-pink-200 bg-pink-50/90 text-pink-700 hover:bg-pink-100'
                  : 'border-pink-300/25 bg-pink-500/12 text-pink-100 hover:bg-pink-500/22'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{L('重播入场动画', 'Replay Intro')}</span>
            </button>
            <button
              type="button"
              data-testid="login-theme-toggle"
              onClick={handleToggleTheme}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                isLight
                  ? 'border-pink-200 bg-white/85 text-pink-800 hover:bg-white'
                  : 'border-pink-300/25 bg-pink-950/60 text-pink-100 hover:bg-pink-900/60'
              }`}
            >
              {isLight ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5 text-pink-300" />}
              <span>{isLight ? L('夜间', 'Night') : L('白天', 'Day')}</span>
            </button>
            <button
              type="button"
              onClick={resetToStandardUnlock}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                isLight
                  ? 'border-pink-200 bg-white/85 text-pink-800 hover:bg-white'
                  : 'border-pink-300/25 bg-pink-950/60 text-pink-100 hover:bg-pink-900/60'
              }`}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{L('切换普通钥匙码', 'Standard Key')}</span>
              <span className="sm:hidden">{L('返回', 'Back')}</span>
            </button>
          </div>
        </header>

        <main className="relative z-10 mx-auto flex w-full max-w-[460px] flex-1 items-center px-4 py-8">
          <div
            className={`w-full rounded-[30px] border p-6 sm:p-7 backdrop-blur-2xl ${
              isLight
                ? 'border-pink-200/90 bg-white/88 shadow-[0_24px_60px_rgba(236,72,153,0.16)]'
                : 'border-pink-300/28 bg-[#361124]/78 shadow-[0_24px_70px_rgba(24,4,15,0.72),inset_0_1px_0_rgba(251,207,232,0.2)]'
            }`}
            style={{ WebkitBackdropFilter: 'blur(24px)' }}
          >
            <div className="mb-6 flex flex-col items-center text-center">
              <div className="relative flex items-center justify-center gap-3">
                <div className={`rounded-full p-1 border-2 transition ${coupleMember === '00001' ? 'border-amber-300 scale-105 shadow-[0_0_20px_rgba(232,200,138,0.45)]' : 'border-pink-200/40 opacity-70 scale-95'}`}>
                  <CompanionAvatar edition={chengchengEdition} size={58} phase={coupleMember === '00001' ? 'speaking' : 'idle'} />
                </div>
                <Heart className="h-5 w-5 fill-pink-400 text-pink-400 animate-pulse" />
                <div className={`rounded-full p-1 border-2 transition ${coupleMember === '00002' ? 'border-pink-400 scale-105 shadow-[0_0_20px_rgba(244,114,182,0.55)]' : 'border-pink-200/40 opacity-70 scale-95'}`}>
                  <CompanionAvatar edition={xiaoxiaoEdition} size={58} phase={coupleMember === '00002' ? 'speaking' : 'idle'} />
                </div>
              </div>
              <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-pink-300/35 bg-pink-500/12 px-3 py-1 text-[11px] font-medium text-pink-500 dark:text-pink-200">
                <Sparkles className="h-3 w-3" />
                <span>
                  {isWifeCoupleMode
                    ? L('已识别妻子专属入口 · NO. 00002（全粉庭院）', 'Wife Portal · NO. 00002 (All-Pink Estate)')
                    : L('已识别丈夫专属入口 · NO. 00001（星海回家）', 'Husband Portal · NO. 00001 (Home Sanctuary)')}
                </span>
              </div>
              <h1
                className={`mt-3 text-2xl font-semibold tracking-tight ${isLight ? 'text-[#4a102a]' : 'text-pink-50'}`}
                style={{ fontFamily: '"Noto Serif SC", "Songti SC", "SimSun", serif' }}
              >
                {isWifeCoupleMode
                  ? L('亲爱的，欢迎回到你的粉色花园', 'Welcome to Your Pink Sanctuary')
                  : L('欢迎回家，开启我们俩的庭院', 'Welcome Back to Our Garden')}
              </h1>
            </div>

            {errorMsg && (
              <div
                className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                  isLight
                    ? 'border-rose-200 bg-rose-50 text-rose-700'
                    : 'border-rose-400/40 bg-rose-500/18 text-rose-100'
                }`}
              >
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${
                  isLight ? 'border-pink-200 bg-pink-50/75' : 'border-pink-300/22 bg-pink-950/45'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <KeyRound className={`h-4 w-4 shrink-0 ${isLight ? 'text-pink-600' : 'text-pink-300'}`} />
                  <div className="min-w-0">
                    <div className={`text-[11px] ${isLight ? 'text-pink-700/80' : 'text-pink-200/70'}`}>
                      {L('已识别固定专属码', 'Recognized Fixed Code')}
                    </div>
                    <div className={`font-mono text-sm font-semibold tracking-wider truncate ${isLight ? 'text-[#4a102a]' : 'text-pink-50'}`}>
                      {unlockCode.trim()}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={resetToStandardUnlock}
                  className={`shrink-0 text-xs font-medium underline underline-offset-2 cursor-pointer ${
                    isLight ? 'text-pink-600 hover:text-pink-800' : 'text-pink-300 hover:text-pink-100'
                  }`}
                >
                  {L('更换', 'Change')}
                </button>
              </div>

              <label className="block space-y-1.5">
                <span className={`text-xs font-medium flex items-center justify-between ${isLight ? 'text-[#4a102a]' : 'text-pink-100'}`}>
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className={`w-3.5 h-3.5 ${isLight ? 'text-pink-600' : 'text-pink-300'}`} />
                    <span>{L('夫妻专属私密口令', 'Couple Private Password')}</span>
                  </span>
                  <span className={`text-[11px] font-normal ${isLight ? 'text-pink-600/80' : 'text-pink-200/65'}`}>
                    {L('验证后进入告白庭院', 'Unlocks romantic welcome')}
                  </span>
                </span>
                <div className="relative">
                  <input
                    ref={fixedPwdInputRef}
                    type={showFixedPassword ? 'text' : 'password'}
                    autoComplete="off"
                    value={fixedPassword}
                    onChange={(e) => setFixedPassword(e.target.value)}
                    disabled={loading}
                    placeholder={L('请输入我们的专属密码', 'Enter our private password')}
                    className={`w-full h-12 rounded-xl border pl-3.5 pr-10 text-sm outline-none transition disabled:opacity-50 ${
                      isLight
                        ? 'border-pink-200 bg-white text-[#4a102a] placeholder:text-pink-300 focus:border-pink-400 focus:ring-2 focus:ring-pink-400/20'
                        : 'border-pink-300/28 bg-[#240a17]/75 text-pink-50 placeholder:text-pink-200/45 focus:border-pink-400 focus:ring-2 focus:ring-pink-400/25'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowFixedPassword((v) => !v)}
                    aria-label={showFixedPassword ? L('隐藏密码', 'Hide password') : L('显示密码', 'Show password')}
                    className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 cursor-pointer ${
                      isLight ? 'text-pink-400 hover:text-pink-700' : 'text-pink-300/70 hover:text-pink-100'
                    }`}
                  >
                    {showFixedPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>

              <button
                type="submit"
                disabled={!canSubmit}
                className="w-full h-12 mt-1 rounded-xl text-sm font-semibold transition active:scale-[0.99] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 hover:brightness-110"
                style={{
                  background: isWifeCoupleMode
                    ? 'linear-gradient(120deg, #ec4899, #f472b6 55%, #f9a8d4)'
                    : 'linear-gradient(120deg, #e8c88a, #f472b6 58%, #f9a8d4)',
                  color: isWifeCoupleMode ? '#fff5f8' : '#3a0c1e',
                  boxShadow: isWifeCoupleMode
                    ? '0 10px 30px rgba(236, 72, 153, 0.38)'
                    : '0 10px 30px rgba(244, 114, 182, 0.34)',
                }}
              >
                {(loading || isTransitioning) ? <Loader2 className="w-4 h-4 animate-spin" /> : <Heart className="w-4 h-4 fill-current" />}
                <span>
                  {isTransitioning
                    ? L('正在开启我们的庭院…', 'Entering Our Garden…')
                    : loading
                      ? L('正在验证心意…', 'Verifying…')
                      : L('开启我们的专属花园', 'Enter Our Private Garden')}
                </span>
                {!loading && !isTransitioning && <ArrowRight className="w-4 h-4" />}
              </button>

              {status.googleConfigured && (
                <GoogleLoginButton
                  isLight={isLight}
                  disabled={loading || isTransitioning}
                  label={L('用 Google 登录', 'Continue with Google')}
                  hint={L('已绑定 Google 的账号可直接登录；还没绑定的请先用钥匙码进入，在通讯中心绑定 Google。', 'Accounts already linked to Google can sign in directly. Otherwise enter with your key first, then link Google in the Comms Centre.')}
                />
              )}
            </form>
          </div>
        </main>

        <footer
          className={`relative z-10 border-t px-6 pt-3 pb-[calc(var(--one-safe-bottom)+0.75rem)] text-center text-[11px] ${
            isLight
              ? 'border-pink-200/70 text-pink-700/70 bg-white/65'
              : 'border-pink-300/15 text-pink-200/55'
          }`}
        >
          {L('ONE · 00001 ❤ 00002 夫妻专属永久定制空间', 'ONE · 00001 ❤ 00002 Permanent Couple Sanctuary')}
        </footer>

        {couplePostAuthOverlays}
      </div>
    );
  }

  // =========================================================================
  // STANDARD REGULAR USER ACCESS KEY UNLOCK PORTAL
  // =========================================================================
  return (
    <div
      data-testid="standard-login-view"
      data-theme={activeTheme}
      className={`relative min-h-screen min-h-[100lvh] w-full overflow-x-clip flex items-center justify-center px-4 sm:px-6 pt-[calc(var(--one-safe-top)+4rem)] pb-[calc(var(--one-safe-bottom)+2rem)] transition-colors duration-300 ${
        isLight ? 'bg-[#EEF6FD] text-slate-900' : 'bg-[#040b18] text-slate-100'
      } ${isTransitioning ? 'opacity-0 scale-[1.02]' : 'opacity-100'}`}
    >
      <canvas ref={bgCanvasRef} className="pointer-events-none fixed inset-0 h-full w-full" aria-hidden="true" />
      <div
        className="pointer-events-none fixed inset-0"
        style={{
          background: isLight
            ? 'radial-gradient(ellipse 75% 58% at 50% 18%, rgba(56,189,248,0.18) 0%, rgba(224,242,254,0.45) 52%, rgba(238,246,253,0.92) 100%)'
            : 'radial-gradient(ellipse 75% 58% at 50% 18%, rgba(56,189,248,0.16) 0%, rgba(14,32,64,0.42) 48%, rgba(4,11,24,0.92) 100%)',
        }}
      />

      <div className="fixed right-4 top-[calc(var(--one-safe-top)+0.75rem)] z-30 flex items-center gap-2">
        <button
          type="button"
          data-testid="login-theme-toggle"
          onClick={handleToggleTheme}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium backdrop-blur-md transition cursor-pointer ${
            isLight
              ? 'border-sky-200 bg-white/85 text-slate-700 hover:bg-white shadow-xs'
              : 'border-sky-300/20 bg-slate-950/60 text-sky-100 hover:bg-slate-900'
          }`}
        >
          {isLight ? <Moon className="h-3.5 w-3.5 text-slate-600" /> : <Sun className="h-3.5 w-3.5 text-amber-300" />}
          <span>{isLight ? L('夜间', 'Night') : L('白天', 'Day')}</span>
        </button>
        <PWAInstallButton lang={lang} />
      </div>

      <div className="relative z-10 w-full max-w-[420px] lg:max-w-[1180px] lg:grid lg:grid-cols-[1fr_420px_1fr] lg:gap-6 lg:items-start">
        {/* 左侧介绍（桌面端） */}
        <aside className="hidden lg:block lg:pt-24">
          <div className={`rounded-[24px] border p-5 backdrop-blur-2xl ${isLight ? 'border-sky-200/90 bg-white/88 shadow-[0_24px_60px_rgba(14,116,144,0.12)]' : 'border-sky-300/22 bg-[#081326]/68 shadow-[0_24px_70px_rgba(1,6,18,0.68)]'}`} style={{ WebkitBackdropFilter: 'blur(24px)' }}>
            <h2 className={`text-[15px] font-semibold tracking-tight ${isLight ? 'text-slate-900' : 'text-white'}`}>{L('ONE 是什么', 'What is ONE')}</h2>
            <p className={`mt-2 text-[13px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-sky-200/72'}`}>
              {L('一座可以住进去学习的 3D 中式庭院：读书、学语言、听音乐，还有一位 AI 伙伴陪你一起学习。', 'A 3D Chinese garden you can step into to read, learn languages, enjoy music, and study with an AI companion.')}
            </p>
            <ul className="mt-4 space-y-2.5">
              {[
                { icon: BookOpen, zh: '燃灯书库', en: 'Reading Library', descZh: '经典与好书在线阅读', descEn: 'Classics and books to read online' },
                { icon: Languages, zh: '语言中心', en: 'Language Centre', descZh: '多语言课程与词典', descEn: 'Courses and dictionaries in many languages' },
                { icon: Sparkles, zh: 'ONE AI 伙伴', en: 'ONE AI Companion', descZh: '能聊天、能答疑的学习伙伴', descEn: 'A study companion that chats and answers' },
                { icon: Music, zh: '音乐', en: 'Music', descZh: '学习时陪你的音乐', descEn: 'Music to study along with' },
                { icon: BarChart3, zh: '每日学习成绩', en: 'Daily Learning Score', descZh: '每天的学习进度一目了然', descEn: 'See your daily progress at a glance' },
              ].map((item) => (
                <li key={item.zh} className="flex items-start gap-2">
                  <item.icon className={`mt-0.5 h-4 w-4 shrink-0 ${isLight ? 'text-sky-600' : 'text-sky-300'}`} />
                  <span className={`text-[12.5px] leading-snug ${isLight ? 'text-slate-700' : 'text-sky-100/85'}`}>
                    <span className="font-medium">{L(item.zh, item.en)}</span>
                    <span className={isLight ? 'text-slate-500' : 'text-sky-200/60'}> · {L(item.descZh, item.descEn)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </aside>

        <div>
        <div className="mb-6 flex flex-col items-center text-center">
          <ParadiseBrandEmblem
            surface={isLight ? 'garden-day' : 'garden-night'}
            variant="crest"
            size={70}
            subtitle="ONE · ACCESS KEY"
          />
          <h1 className={`mt-5 text-[24px] leading-tight font-semibold tracking-tight text-balance ${isLight ? 'text-slate-900' : 'text-white'}`}>
            {L('欢迎来到 ONE', 'Welcome to ONE', 'مرحباً بك في ONE')}
          </h1>
          <p className={`mt-1.5 text-[13px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-sky-200/72'}`}>
            {L('无需注册账号，输入有效钥匙码即可直接进入', 'No account setup required. Enter your access key to continue.')}
          </p>
        </div>

        <div
          className={`rounded-[28px] border p-6 sm:p-7 backdrop-blur-2xl ${
            isLight
              ? 'border-sky-200/90 bg-white/88 shadow-[0_24px_60px_rgba(14,116,144,0.12)]'
              : 'border-sky-300/22 bg-[#081326]/68 shadow-[0_24px_70px_rgba(1,6,18,0.68),inset_0_1px_0_rgba(186,230,253,0.18)]'
          }`}
          style={{ WebkitBackdropFilter: 'blur(24px)' }}
        >
          {errorMsg && (
            <div
              className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                isLight
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : 'border-rose-400/35 bg-rose-500/14 text-rose-200'
              }`}
            >
              {errorMsg}
            </div>
          )}

          {infoMsg && (
            <div
              className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed flex items-start gap-2 ${
                isLight
                  ? 'border-sky-200 bg-sky-50 text-sky-800'
                  : 'border-sky-400/35 bg-sky-500/14 text-sky-100'
              }`}
            >
              <CheckCircle2 className={`w-4 h-4 shrink-0 mt-0.5 ${isLight ? 'text-sky-600' : 'text-sky-300'}`} />
              <span>{infoMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block space-y-1.5">
              <span className={`text-xs font-medium flex items-center justify-between ${isLight ? 'text-slate-700' : 'text-sky-100/90'}`}>
                <span className="inline-flex items-center gap-1.5">
                  <KeyRound className={`w-3.5 h-3.5 ${isLight ? 'text-sky-600' : 'text-sky-300'}`} />
                  <span>{L('钥匙码（解锁码）', 'Access Unlock Key')}</span>
                </span>
                <span className={`text-[11px] font-normal ${isLight ? 'text-sky-700' : 'text-sky-300/80'}`}>
                  {L('支持 1月 / 2月 / 3月 / 1年', '1m / 2m / 3m / 1y')}
                </span>
              </span>
              <input
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={unlockCode}
                onChange={(e) => setUnlockCode(e.target.value)}
                disabled={loading}
                placeholder="ONE-XXXX-XXXX-XXXX-XXXX"
                className={`w-full h-12 rounded-xl border px-3.5 text-sm font-mono tracking-wider placeholder:tracking-normal placeholder:font-sans outline-none transition disabled:opacity-50 ${
                  isLight
                    ? 'border-sky-200 bg-slate-50/90 text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15'
                    : 'border-sky-300/24 bg-slate-950/70 text-white placeholder:text-slate-400/60 focus:border-sky-400 focus:ring-2 focus:ring-sky-400/25'
                }`}
              />
            </label>

            {needFixedPassword && (
              <label className="block space-y-1.5">
                <span className={`text-xs font-medium flex items-center justify-between ${isLight ? 'text-slate-700' : 'text-sky-100/80'}`}>
                  <span>{L('固定账号密码', 'Fixed Account Password')}</span>
                  <span className={`text-[11px] font-normal ${isLight ? 'text-slate-500' : 'text-sky-200/55'}`}>{L('001 / 002 专属', 'For 001 / 002')}</span>
                </span>
                <input
                  type="password"
                  autoComplete="off"
                  autoFocus
                  value={fixedPassword}
                  onChange={(e) => setFixedPassword(e.target.value)}
                  disabled={loading}
                  placeholder={L('请输入密码', 'Enter password')}
                  className={`w-full h-11 rounded-xl border px-3.5 text-sm outline-none transition disabled:opacity-50 ${
                    isLight
                      ? 'border-rose-200 bg-rose-50/70 text-slate-900 placeholder:text-slate-400 focus:border-rose-400 focus:ring-2 focus:ring-rose-500/15'
                      : 'border-rose-300/25 bg-slate-950/60 text-white placeholder:text-slate-400/60 focus:border-rose-300 focus:ring-2 focus:ring-rose-400/20'
                  }`}
                />
              </label>
            )}

            {/* 申请解锁码入口：没有钥匙码的新用户在这里申请 */}
            <div className={`rounded-xl border p-3 ${isLight ? 'border-sky-200/80 bg-sky-50/60' : 'border-sky-300/15 bg-slate-950/40'}`}>
              <button
                type="button"
                onClick={() => setShowApply((v) => !v)}
                className={`w-full flex items-center justify-between text-xs font-semibold cursor-pointer ${isLight ? 'text-sky-700' : 'text-sky-200'}`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5" />
                  {L('没有钥匙码？申请解锁码', 'No key yet? Apply for one')}
                </span>
                <span>{showApply ? '−' : '+'}</span>
              </button>

              {showApply && (
                <div className="mt-3 space-y-3">
                  {applyResult ? (
                    <div className={`rounded-lg border px-3 py-2.5 text-xs leading-relaxed ${isLight ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'}`}>
                      <div className="font-semibold">{L('申请已提交，请加微信付款', 'Application submitted — add us on WeChat to pay')}</div>
                      <div className="mt-1">
                        {L('申请编号：', 'Application number: ')}
                        <span className="font-mono font-bold tracking-wider">{applyResult.claimCode}</span>
                      </div>
                      {applyResult.amount && (
                        <div className="mt-1">
                          {L('应付金额：', 'Amount due: ')}
                          <span className="font-bold">{applyResult.amount}</span>
                        </div>
                      )}
                      {(wechatContact.qr || wechatContact.wechatId) ? (
                        <div className="mt-2 flex items-center gap-3">
                          {wechatContact.qr && (
                            <img src={wechatContact.qr} alt={L('微信加好友二维码', 'WeChat QR')} className="w-28 h-28 rounded-lg border bg-white object-contain p-1" />
                          )}
                          <div>
                            {wechatContact.wechatId && (
                              <div className="text-sm flex flex-wrap items-center gap-2">
                                <span>
                                  {L('微信号：', 'WeChat ID: ')}
                                  <span className="font-mono font-bold select-all">{wechatContact.wechatId}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => { void navigator.clipboard?.writeText(wechatContact.wechatId).catch(() => undefined); setWechatCopied(true); window.setTimeout(() => setWechatCopied(false), 2000); }}
                                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold cursor-pointer ${isLight ? 'bg-emerald-600 text-white hover:bg-emerald-500' : 'bg-emerald-400 text-slate-950 hover:bg-emerald-300'}`}
                                >
                                  {wechatCopied ? L('已复制', 'Copied') : L('复制微信号', 'Copy ID')}
                                </button>
                              </div>
                            )}
                            <div className="mt-1">{L('扫码或搜微信号加好友', 'Scan or search to add')}</div>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-2">{L('微信号待公布，请稍后再来，或先保存好申请编号。', 'WeChat contact coming soon. Please keep your application number safe.')}</div>
                      )}
                      <div className="mt-2">
                        {L('加微信后付款（请备注申请编号），付款后站长会发钥匙码；也可以稍后用「邮箱 + 申请编号」在下方查询领取。', 'Add us on WeChat and pay (note your application number); your key will be sent after payment, or claim it below with email + number.')}
                      </div>
                      {autoKeyCode ? (
                        <div className="mt-2">
                          <div className="font-semibold">{L('已开通，您的钥匙码：', 'Approved! Your key: ')}</div>
                          <div className="mt-1 font-mono font-bold tracking-wider break-all">{autoKeyCode}</div>
                          <button
                            type="button"
                            onClick={() => { setUnlockCode(autoKeyCode); setShowApply(false); }}
                            className={`mt-2 rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${isLight ? 'bg-sky-600 text-white hover:bg-sky-500' : 'bg-sky-400 text-slate-950 hover:bg-sky-300'}`}
                          >
                            {L('填入上方解锁框', 'Fill into the unlock box above')}
                          </button>
                        </div>
                      ) : paidMarked ? (
                        <div className="mt-2 font-semibold">{L('已收到付款通知，正在等待站长确认…', 'Payment notice received, waiting for confirmation…')}</div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleMarkPaid()}
                          disabled={paidMarking}
                          className={`mt-2 w-full h-9 rounded-lg text-xs font-semibold transition active:scale-[0.99] cursor-pointer disabled:opacity-45 inline-flex items-center justify-center gap-2 ${
                            isLight ? 'bg-emerald-600 hover:bg-emerald-500 text-white' : 'bg-emerald-400/90 hover:bg-emerald-300 text-slate-950'
                          }`}
                        >
                          {paidMarking && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          <span>{L('我已在微信付款', 'I have paid on WeChat')}</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      <input
                        type="email"
                        autoComplete="email"
                        value={applyEmail}
                        onChange={(e) => setApplyEmail(e.target.value)}
                        disabled={applySubmitting}
                        placeholder={L('您的邮箱（QQ 邮箱 / Gmail）', 'Your email (QQ Mail / Gmail)')}
                        className={`h-10 w-full rounded-lg border px-3 text-sm outline-none transition disabled:opacity-50 ${
                          isLight
                            ? 'border-sky-200 bg-white text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15'
                            : 'border-sky-300/20 bg-slate-950/60 text-white placeholder:text-slate-400/60 focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20'
                        }`}
                      />
                      <div className="grid grid-cols-5 gap-1.5">
                        {([
                          { id: '1m' as const, label: L('1月', '1m'), price: siteIntro.prices.month1 },
                          { id: '2m' as const, label: L('2月', '2m'), price: siteIntro.prices.month2 },
                          { id: '3m' as const, label: L('3月', '3m'), price: siteIntro.prices.month3 },
                          { id: '6m' as const, label: L('6月', '6m'), price: price6m },
                          { id: '1y' as const, label: L('1年', '1y'), price: siteIntro.prices.year },
                        ]).map((tier) => {
                          const disabledTier = !tier.price;
                          const selected = applyDuration === tier.id;
                          return (
                            <button
                              key={tier.id}
                              type="button"
                              disabled={disabledTier || applySubmitting}
                              onClick={() => setApplyDuration(tier.id)}
                              className={`rounded-lg border px-1 py-1.5 text-center transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
                                selected
                                  ? isLight
                                    ? 'border-sky-500 bg-sky-600 text-white'
                                    : 'border-sky-300 bg-sky-400 text-slate-950'
                                  : isLight
                                    ? 'border-sky-200 bg-white text-slate-700 hover:border-sky-400'
                                    : 'border-sky-300/20 bg-slate-950/60 text-sky-100/85 hover:border-sky-400/50'
                              }`}
                            >
                              <span className="block text-[11px] font-semibold">{tier.label}</span>
                              <span className="block text-[10px] mt-0.5">{tier.price || L('待定', 'TBD')}</span>
                            </button>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleApplyKey()}
                        disabled={!applyEmail.trim() || applySubmitting}
                        className={`w-full h-10 rounded-lg text-xs font-semibold transition active:scale-[0.99] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 ${
                          isLight ? 'bg-sky-600 hover:bg-sky-500 text-white' : 'bg-sky-400/90 hover:bg-sky-300 text-slate-950'
                        }`}
                      >
                        {applySubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>{L('提交申请', 'Submit Application')}</span>
                      </button>
                    </>
                  )}

                  {/* 查询领取 */}
                  <div className={`border-t pt-3 ${isLight ? 'border-sky-200/70' : 'border-sky-300/12'}`}>
                    <div className={`text-[11px] font-semibold ${isLight ? 'text-slate-600' : 'text-sky-200/70'}`}>
                      {L('已申请？查询领取钥匙码', 'Already applied? Claim your key')}
                    </div>
                    <div className="mt-2 flex gap-2">
                      <input
                        type="email"
                        autoComplete="email"
                        value={claimEmail}
                        onChange={(e) => setClaimEmail(e.target.value)}
                        disabled={claimLoading}
                        placeholder={L('申请时填的邮箱', 'Email you applied with')}
                        className={`h-9 min-w-0 flex-1 rounded-lg border px-2.5 text-xs outline-none transition disabled:opacity-50 ${
                          isLight
                            ? 'border-sky-200 bg-white text-slate-900 placeholder:text-slate-400 focus:border-sky-500'
                            : 'border-sky-300/20 bg-slate-950/60 text-white placeholder:text-slate-400/60 focus:border-sky-400'
                        }`}
                      />
                      <input
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        value={claimCodeInput}
                        onChange={(e) => setClaimCodeInput(e.target.value.toUpperCase())}
                        disabled={claimLoading}
                        placeholder="SQ-XXXXXXXX"
                        className={`h-9 w-[118px] shrink-0 rounded-lg border px-2.5 text-xs font-mono outline-none transition disabled:opacity-50 ${
                          isLight
                            ? 'border-sky-200 bg-white text-slate-900 placeholder:text-slate-400 focus:border-sky-500'
                            : 'border-sky-300/20 bg-slate-950/60 text-white placeholder:text-slate-400/60 focus:border-sky-400'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => void handleClaimKey()}
                        disabled={!claimEmail.trim() || !claimCodeInput.trim() || claimLoading}
                        className={`h-9 shrink-0 rounded-lg px-3 text-xs font-semibold transition active:scale-[0.99] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center gap-1.5 ${
                          isLight ? 'bg-slate-800 hover:bg-slate-700 text-white' : 'bg-white/95 hover:bg-white text-slate-900'
                        }`}
                      >
                        {claimLoading && <Loader2 className="w-3 h-3 animate-spin" />}
                        <span>{L('查询', 'Check')}</span>
                      </button>
                    </div>
                    {claimResult && (
                      <div className={`mt-2 rounded-lg border px-3 py-2 text-xs leading-relaxed ${isLight ? 'border-sky-200 bg-white text-slate-700' : 'border-sky-300/20 bg-slate-950/60 text-sky-100/90'}`}>
                        {claimResult.status === 'approved' && claimResult.keyCode ? (
                          <>
                            <div>{L('已开通，您的钥匙码：', 'Approved! Your key: ')}</div>
                            <div className="mt-1 font-mono font-bold tracking-wider break-all">{claimResult.keyCode}</div>
                            <button
                              type="button"
                              onClick={() => { setUnlockCode(claimResult.keyCode || ''); setShowApply(false); }}
                              className={`mt-2 rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${isLight ? 'bg-sky-600 text-white hover:bg-sky-500' : 'bg-sky-400 text-slate-950 hover:bg-sky-300'}`}
                            >
                              {L('填入上方解锁框', 'Fill into the unlock box above')}
                            </button>
                          </>
                        ) : claimResult.status === 'rejected' ? (
                          <span>{L('这条申请未通过，请核对邮箱后重新申请，或联系站长。', 'This application was not approved. Please re-apply or contact the site owner.')}</span>
                        ) : claimResult.status === 'paid' ? (
                          <span>{L('已收到付款通知，站长核对确认后即可在这里领取，请稍后再来查询。', 'Payment received, awaiting confirmation. Check back here soon.')}</span>
                        ) : (
                          <span>{L('申请处理中，站长确认后即可在这里领取，请稍后再来查询。', 'Still processing. Check back here once confirmed.')}</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={!canSubmit}
              className={`w-full h-11 mt-1 rounded-xl text-sm font-semibold transition active:scale-[0.99] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 ${
                isLight
                  ? 'bg-sky-600 hover:bg-sky-500 text-white shadow-[0_8px_24px_rgba(2,132,199,0.28)]'
                  : 'bg-gradient-to-r from-sky-400 to-cyan-300 text-slate-950 shadow-[0_8px_28px_rgba(56,189,248,0.34)] hover:brightness-110'
              }`}
            >
              {(loading || isTransitioning) && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {isTransitioning
                  ? L('正在进入 ONE…', 'Entering ONE…')
                  : loading
                    ? L('正在验证…', 'Verifying…')
                    : L('解锁进入 ONE', 'Unlock & Enter ONE')}
              </span>
              {!loading && !isTransitioning && <ArrowRight className="w-4 h-4" />}
            </button>

            {status.googleConfigured && (
              <GoogleLoginButton
                isLight={isLight}
                disabled={loading || isTransitioning}
                label={L('用 Google 登录', 'Continue with Google')}
                hint={L('已绑定 Google 的账号可直接登录；还没绑定的请先用钥匙码进入，在通讯中心绑定 Google。', 'Accounts already linked to Google can sign in directly. Otherwise enter with your key first, then link Google in the Comms Centre.')}
              />
            )}

            {status.smtpConfigured && (
              <div className={`space-y-2.5 rounded-xl border p-3 ${isLight ? 'border-sky-200/80 bg-sky-50/60' : 'border-sky-300/15 bg-slate-950/40'}`}>
                <div className={`text-xs font-semibold ${isLight ? 'text-slate-700' : 'text-sky-100/90'}`}>{L('邮箱验证码登录', 'Email Code Sign-in')}</div>
                <div className="flex gap-2">
                  <input
                    type="email"
                    autoComplete="email"
                    value={otpEmail}
                    onChange={(e) => setOtpEmail(e.target.value)}
                    disabled={otpSending || otpLoggingIn}
                    placeholder={L('QQ 邮箱 / Gmail', 'QQ Mail / Gmail')}
                    className={`h-10 min-w-0 flex-1 rounded-lg border px-3 text-sm outline-none transition disabled:opacity-50 ${
                      isLight
                        ? 'border-sky-200 bg-white text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15'
                        : 'border-sky-300/20 bg-slate-950/60 text-white placeholder:text-slate-400/60 focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => void handleSendOtp()}
                    disabled={!otpEmail.trim() || otpSending || otpCooldown > 0}
                    className={`h-10 shrink-0 rounded-lg px-3 text-xs font-semibold transition active:scale-[0.99] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      isLight ? 'bg-sky-600 hover:bg-sky-500 text-white' : 'bg-sky-400/90 hover:bg-sky-300 text-slate-950'
                    }`}
                  >
                    {otpSending ? L('发送中…', 'Sending…') : otpCooldown > 0 ? `${otpCooldown}s` : L('发送验证码', 'Send Code')}
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                    disabled={otpLoggingIn}
                    placeholder={L('6 位验证码', '6-digit code')}
                    className={`h-10 min-w-0 flex-1 rounded-lg border px-3 text-sm tracking-[0.3em] outline-none transition disabled:opacity-50 ${
                      isLight
                        ? 'border-sky-200 bg-white text-slate-900 placeholder:text-slate-400 placeholder:tracking-normal focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15'
                        : 'border-sky-300/20 bg-slate-950/60 text-white placeholder:text-slate-400/60 placeholder:tracking-normal focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => void handleOtpLogin()}
                    disabled={!otpChallengeId || otpCode.trim().length < 6 || otpLoggingIn || isTransitioning}
                    className={`h-10 shrink-0 rounded-lg px-4 text-xs font-semibold transition active:scale-[0.99] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center gap-1.5 ${
                      isLight ? 'bg-slate-800 hover:bg-slate-700 text-white' : 'bg-white/95 hover:bg-white text-slate-900'
                    }`}
                  >
                    {otpLoggingIn && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{L('登录', 'Sign In')}</span>
                  </button>
                </div>
                <p className={`text-[11px] leading-relaxed ${isLight ? 'text-slate-400' : 'text-sky-200/50'}`}>
                  {L('已绑定邮箱的账号可用验证码直接登录；还没绑定的请先用钥匙码进入，在个人中心绑定邮箱。', 'Accounts with a linked email can sign in with a code. Otherwise enter with your key first, then link your email.')}
                </p>
              </div>
            )}
          </form>

          <div className={`mt-5 pt-4 border-t flex items-center justify-center gap-1.5 text-[11px] text-center ${
            isLight ? 'border-slate-200 text-slate-500' : 'border-sky-300/12 text-sky-200/65'
          }`}>
            <ShieldCheck className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-sky-600' : 'text-sky-300'}`} />
            <span>
              {L('无需注册账号 · 钥匙码到期后自动失效', 'No registration required · Keys expire automatically')}
            </span>
          </div>
        </div>

        {/* 手机端紧凑介绍：功能一行 + 价格五档（桌面端介绍在左右两栏） */}
        <section
          aria-label={L('ONE 简单介绍', 'About ONE')}
          className={`mt-4 rounded-[24px] border p-4 backdrop-blur-2xl lg:hidden ${
            isLight
              ? 'border-sky-200/90 bg-white/88 shadow-[0_24px_60px_rgba(14,116,144,0.12)]'
              : 'border-sky-300/22 bg-[#081326]/68 shadow-[0_24px_70px_rgba(1,6,18,0.68),inset_0_1px_0_rgba(186,230,253,0.18)]'
          }`}
          style={{ WebkitBackdropFilter: 'blur(24px)' }}
        >
          <p className={`text-[12.5px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-sky-200/72'}`}>
            {L(
              'ONE 是一座可以住进去学习的 3D 中式庭院：燃灯书库、语言中心、音乐，还有一位 AI 伙伴陪你一起学习。',
              'ONE is a 3D Chinese garden for reading, languages, music, and studying with an AI companion.',
            )}
          </p>
          <div className="mt-3 grid grid-cols-5 gap-1.5">
            {[
              { label: L('1 个月', '1 month'), value: siteIntro.prices.month1 },
              { label: L('2 个月', '2 months'), value: siteIntro.prices.month2 },
              { label: L('3 个月', '3 months'), value: siteIntro.prices.month3 },
              { label: L('6 个月', '6 months'), value: price6m },
              { label: L('1 年', '1 year'), value: siteIntro.prices.year },
            ].map((tier) => (
              <div
                key={tier.label}
                className={`rounded-xl border px-1 py-2 text-center ${
                  isLight ? 'border-sky-200/90 bg-sky-50/70' : 'border-sky-300/16 bg-slate-950/50'
                }`}
              >
                <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-sky-200/60'}`}>{tier.label}</div>
                <div className={`mt-0.5 text-[11.5px] font-semibold ${isLight ? 'text-sky-700' : 'text-sky-200'}`}>
                  {tier.value || L('待定', 'TBD')}
                </div>
              </div>
            ))}
          </div>
          <p className={`mt-2.5 text-[12px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-sky-200/72'}`}>
            {siteIntro.howToGet || L('还没有钥匙码？点上方「申请解锁码」，填邮箱选时长即可申请。', 'No key yet? Tap “Apply for one” above and pick a duration.')}
          </p>
          {siteIntro.contact && (
            <p className={`mt-1.5 text-[12.5px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-sky-200/72'}`}>
              <span className={`font-medium ${isLight ? 'text-slate-800' : 'text-sky-100'}`}>{L('联系方式：', 'Contact: ')}</span>
              {siteIntro.contact}
            </p>
          )}
          {siteIntro.operator && (
            <p className={`mt-2 text-[11px] ${isLight ? 'text-slate-400' : 'text-sky-200/45'}`}>
              {L('运营方：', 'Operated by: ')}{siteIntro.operator}
            </p>
          )}
        </section>

        {couplePostAuthOverlays}

        {onOpenBrand && (
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              onClick={onOpenBrand}
              className={`inline-flex items-center gap-2 text-xs transition-colors cursor-pointer ${
                isLight ? 'text-slate-600 hover:text-slate-900' : 'text-sky-200/70 hover:text-white'
              }`}
            >
              <ParadiseBrandEmblem surface={isLight ? 'garden-day' : 'garden-night'} variant="medallion" size={20} />
              <span>{L('探索「独一 ONE」品牌视觉系统', 'Explore ONE Brand System')}</span>
            </button>
          </div>
        )}
        </div>

        {/* 右侧介绍（桌面端）：怎么进入 + 价格 */}
        <aside className="hidden lg:block lg:pt-24">
          <div className={`rounded-[24px] border p-5 backdrop-blur-2xl ${isLight ? 'border-sky-200/90 bg-white/88 shadow-[0_24px_60px_rgba(14,116,144,0.12)]' : 'border-sky-300/22 bg-[#081326]/68 shadow-[0_24px_70px_rgba(1,6,18,0.68)]'}`} style={{ WebkitBackdropFilter: 'blur(24px)' }}>
            <h2 className={`text-[15px] font-semibold tracking-tight ${isLight ? 'text-slate-900' : 'text-white'}`}>{L('怎么进入', 'How to enter')}</h2>
            <p className={`mt-2 text-[13px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-sky-200/72'}`}>
              {L('无需注册账号，在中间输入钥匙码即可直接进入庭院。钥匙码分为 1 个月、2 个月、3 个月、6 个月和 1 年五种时长，到期后自动失效。', 'No account needed — enter your access key in the middle to step into the garden. Keys come in 1, 2, 3, 6-month and 1-year durations and expire automatically.')}
            </p>
            <div className="mt-4 space-y-2">
              {[
                { label: L('1 个月', '1 month'), value: siteIntro.prices.month1 },
                { label: L('2 个月', '2 months'), value: siteIntro.prices.month2 },
                { label: L('3 个月', '3 months'), value: siteIntro.prices.month3 },
                { label: L('6 个月', '6 months'), value: price6m },
                { label: L('1 年', '1 year'), value: siteIntro.prices.year },
              ].map((tier) => (
                <div key={tier.label} className={`flex items-center justify-between rounded-xl border px-3 py-2 ${isLight ? 'border-sky-200/90 bg-sky-50/70' : 'border-sky-300/16 bg-slate-950/50'}`}>
                  <span className={`text-[12px] ${isLight ? 'text-slate-600' : 'text-sky-200/70'}`}>{tier.label}</span>
                  <span className={`text-[13px] font-semibold ${isLight ? 'text-sky-700' : 'text-sky-200'}`}>{tier.value || L('待定', 'TBD')}</span>
                </div>
              ))}
            </div>
            <p className={`mt-4 text-[12.5px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-sky-200/72'}`}>
              {siteIntro.howToGet || L('还没有钥匙码？点中间的「申请解锁码」，填邮箱选时长即可申请，站长确认后凭申请编号领取。', 'No key yet? Apply in the middle with your email, then claim your key once confirmed.')}
            </p>
            {siteIntro.contact && (
              <p className={`mt-2 text-[12.5px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-sky-200/72'}`}>
                <span className={`font-medium ${isLight ? 'text-slate-800' : 'text-sky-100'}`}>{L('联系方式：', 'Contact: ')}</span>
                {siteIntro.contact}
              </p>
            )}
            {siteIntro.operator && (
              <p className={`mt-3 text-[11px] ${isLight ? 'text-slate-400' : 'text-sky-200/45'}`}>
                {L('运营方：', 'Operated by: ')}{siteIntro.operator}
              </p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};

export default LoginPage;
