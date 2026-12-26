import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { AccessKeyDuration, AccessKeyRecord, AccountStatus, Language, User } from '../../types/index.ts';
import {
  Activity,
  BookOpen,
  Check,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Languages,
  Loader2,
  Lock,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Shield,
  ShieldAlert,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { OneAiAdminConsole } from '../ai/OneAiAdminConsole.tsx';
import { BossAiModulesPanel } from './BossAiModulesPanel.tsx';
import { BossInterpreterObservabilityPanel } from './BossInterpreterObservabilityPanel.tsx';
import { BossRealtimeOnlinePanel } from './BossRealtimeOnlinePanel.tsx';

interface BossAdminPortalProps {
  currentUser: User;
  lang: Language;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onSelectLang: (lang: Language) => void;
  onLogout: () => void;
}

type BossSection = 'overview' | 'online' | 'keys' | 'users' | 'ai' | 'interpreter' | 'comms' | 'content' | 'security';

interface SerializedBossKey extends AccessKeyRecord {
  status: 'unused' | 'active' | 'expired' | 'revoked';
  remainingMs: number;
  remainingDays: number;
}

const KEY_DURATION_OPTIONS: Array<{ id: AccessKeyDuration; labelZh: string; labelEn: string }> = [
  { id: '1m', labelZh: '1 个月 (30天)', labelEn: '1 Month (30d)' },
  { id: '2m', labelZh: '2 个月 (60天)', labelEn: '2 Months (60d)' },
  { id: '3m', labelZh: '3 个月 (90天)', labelEn: '3 Months (90d)' },
  { id: '6m', labelZh: '6 个月 (180天)', labelEn: '6 Months (180d)' },
  { id: '1y', labelZh: '1 年 (365天)', labelEn: '1 Year (365d)' },
];

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const BossAdminPortal: React.FC<BossAdminPortalProps> = ({
  currentUser,
  lang,
  theme = 'dark',
  onToggleTheme,
  onSelectLang,
  onLogout,
}) => {
  const isZh = lang !== 'en';
  const L = useCallback((zh: string, en: string) => (isZh ? zh : en), [isZh]);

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
        document.documentElement.style.colorScheme = next;
        try {
          localStorage.setItem('earth-one-theme', next);
          localStorage.setItem('earth-one-theme-v2', next);
        } catch {}
        return next;
      });
    }
  };

  // Semantic Day / Night Design Tokens
  const t = useMemo(
    () => ({
      shell: isLight ? 'bg-[var(--i2-bg)] text-[var(--i2-text)]' : 'bg-[#07090E] text-slate-100',
      rail: isLight ? 'bg-[var(--i2-surface-elevated)] text-[var(--i2-text)]' : 'bg-[#090C12] text-slate-200',
      railBorder: isLight ? 'border-[var(--i2-card-border)]' : 'border-slate-800/90',
      topbar: isLight ? 'border-[var(--i2-card-border)] bg-[var(--i2-glass-bg-strong)]' : 'border-slate-800/90 bg-[#090C12]/95',
      card: isLight
        ? 'rounded-xl border border-[var(--i2-card-border)] bg-[var(--i2-surface-elevated)] '
        : 'rounded-xl border border-slate-800 bg-[#0D111A]',
      subCard: isLight
        ? 'border-[var(--i2-card-border)] bg-[var(--i2-fill-secondary)]'
        : 'border-slate-800 bg-[#090C12]',
      thead: isLight
        ? 'border-b border-[var(--i2-card-border)] bg-[var(--i2-fill-secondary)] text-[var(--i2-text-secondary)]'
        : 'border-b border-slate-800 bg-[#090C12] text-slate-400',
      tbody: isLight ? 'divide-y divide-[var(--i2-separator)]' : 'divide-y divide-slate-800/70',
      rowHover: isLight ? 'hover:bg-[var(--i2-fill-secondary)]' : 'hover:bg-slate-800/30',
      sectionDivider: isLight ? 'border-b border-[var(--i2-separator)] pb-4' : 'border-b border-slate-800/80 pb-4',
      heading: isLight ? "text-[var(--i2-text)]" : 'text-white',
      subtext: isLight ? "text-[var(--i2-text-secondary)]" : 'text-slate-300',
      muted: isLight ? "text-[var(--i2-text-tertiary)]" : 'text-slate-400',
      input: isLight
        ? 'border-[var(--i2-border-strong)] bg-[var(--i2-surface-elevated)] text-[var(--i2-text)] placeholder:text-[var(--i2-text-quaternary)] focus:border-[var(--i2-seal)]'
        : 'border-slate-700 bg-[#07090E] text-white placeholder:text-slate-500 focus:border-amber-400',
      searchInput: isLight
        ? 'border-[var(--i2-border-strong)] bg-[var(--i2-surface-elevated)] text-[var(--i2-text)] placeholder:text-[var(--i2-text-quaternary)] focus:border-[var(--i2-seal)]'
        : 'border-slate-800 bg-[#0D111A] text-white placeholder:text-slate-500 focus:border-amber-400',
      selectCompact: isLight
        ? 'border-[var(--i2-border-strong)] bg-[var(--i2-surface-elevated)] text-[var(--i2-text)]'
        : 'border-slate-700 bg-[#07090E] text-slate-200',
      filterGroup: isLight
        ? 'border-[var(--i2-card-border)] bg-[var(--i2-fill-secondary)]'
        : 'border-slate-800 bg-[#0D111A]',
      filterActive: isLight
        ? 'bg-[var(--i2-surface-elevated)] text-[var(--i2-text)] '
        : 'bg-slate-800 text-white',
      filterIdle: isLight
        ? 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
        : 'text-slate-400 hover:text-slate-200',
      primaryBtn: isLight
        ? 'bg-[var(--i2-seal)] hover:opacity-90 text-[var(--i2-on-seal)]'
        : 'bg-amber-400 hover:bg-amber-300 text-slate-950',
      headerBtn: isLight
        ? 'border-[var(--i2-card-border)] bg-white text-slate-700 hover:border-slate-300 hover:bg-[var(--i2-fill-secondary)] hover:text-slate-900'
        : 'border-slate-800 bg-[#0D111A] text-slate-200 hover:border-slate-600 hover:text-white',
      rowBtn: isLight
        ? 'border-[var(--i2-border-strong)] bg-[var(--i2-surface-elevated)] text-[var(--i2-text-secondary)] hover:border-[var(--i2-seal)] hover:text-[var(--i2-seal)]'
        : 'border-slate-700 text-slate-300 hover:border-amber-400/50 hover:text-amber-200',
      dangerRowBtn: isLight
        ? 'border-[var(--i2-border-strong)] bg-[var(--i2-surface-elevated)] text-[var(--i2-text-secondary)] hover:border-[var(--i2-danger)] hover:text-[var(--i2-danger)]'
        : 'border-slate-700 text-slate-300 hover:border-rose-400/50 hover:text-rose-200',
      accentText: isLight ? 'text-[var(--i2-warning)]' : 'text-amber-300',
      emeraldText: isLight ? 'text-[var(--i2-success)]' : 'text-emerald-400',
      roseText: isLight ? 'text-[var(--i2-danger)]' : 'text-rose-400',
      amberText: isLight ? 'text-[var(--i2-warning)]' : 'text-amber-400',
    }),
    [isLight]
  );

  const [section, setSection] = useState<BossSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Overview state
  const [overview, setOverview] = useState<any>(null);

  // Keys state
  const [keys, setKeys] = useState<SerializedBossKey[]>([]);
  const [keyFilter, setKeyFilter] = useState<'all' | 'unused' | 'active' | 'expired' | 'revoked'>('all');
  const [keyDuration, setKeyDuration] = useState<AccessKeyDuration>('1m');
  const [keyCount, setKeyCount] = useState<number>(1);
  const [keyNote, setKeyNote] = useState('');
  const [creatingKey, setCreatingKey] = useState(false);
  const [fixedSettings, setFixedSettings] = useState({ code1: '', code2: '', password: '', welcome1: '', welcome2: '' });
  const [fishSettings, setFishSettings] = useState({ apiKey: '', voiceId: '', hasApiKey: false });
  const [savingFish, setSavingFish] = useState(false);
  const [openrouterSettings, setOpenrouterSettings] = useState({ apiKey: '', enabled: true, hasApiKey: false });
  const [savingOpenrouter, setSavingOpenrouter] = useState(false);
  const [googleOAuthSettings, setGoogleOAuthSettings] = useState({ clientId: '', clientSecret: '', hasClientSecret: false, configured: false });
  const [savingGoogleOAuth, setSavingGoogleOAuth] = useState(false);
  const [mailSettings, setMailSettings] = useState({ smtpUser: '', smtpPass: '', hasSmtpPass: false, configured: false });
  const [savingMailSettings, setSavingMailSettings] = useState(false);
  const [livekitSettings, setLivekitSettings] = useState({ url: '', apiKey: '', apiSecret: '', hasApiKey: false, hasApiSecret: false, configured: false });
  const [livekitUsage, setLivekitUsage] = useState<{ month: string; estimatedMinutes: number; limitMinutes: number; percentUsed: number; level: string; callCount: number; note: string } | null>(null);
  const [vpsAgentSettings, setVpsAgentSettings] = useState({ url: '', secret: '', hasSecret: false, configured: false, healthReason: '' });
  const [savingVpsAgentSettings, setSavingVpsAgentSettings] = useState(false);
  const [githubSettings, setGithubSettings] = useState({ token: '', hasToken: false, configured: false });
  const [savingGithubSettings, setSavingGithubSettings] = useState(false);
  const [savingLivekitSettings, setSavingLivekitSettings] = useState(false);
  const [cloudflareImageSettings, setCloudflareImageSettings] = useState({ apiToken: '', accountId: '', hasApiToken: false, hasAccountId: false, configured: false });
  const [savingCloudflareImageSettings, setSavingCloudflareImageSettings] = useState(false);
  const [bossLoginSettings, setBossLoginSettings] = useState({ accountId: '', email: '', accountIdMasked: '', emailMasked: '', hasAccountId: false, hasEmail: false, configured: false });
  const [savingBossLoginSettings, setSavingBossLoginSettings] = useState(false);
  const [tmdbSettings, setTmdbSettings] = useState({ apiKey: '', hasApiKey: false, configured: false });
  const [wechatPublish, setWechatPublish] = useState({ appId: '', appSecret: '', enabled: false, hasAppId: false, hasAppSecret: false, configured: false, lastSlot: '' });
  const [savingWechatPublish, setSavingWechatPublish] = useState(false);
  const [savingTmdbSettings, setSavingTmdbSettings] = useState(false);
  const [omdbSettings, setOmdbSettings] = useState({ apiKey: '', hasApiKey: false, configured: false });
  const [savingOmdbSettings, setSavingOmdbSettings] = useState(false);
  const [firmsSettings, setFirmsSettings] = useState({ mapKey: '', hasMapKey: false, configured: false });
  const [savingFirmsSettings, setSavingFirmsSettings] = useState(false);
  const [savingFixed, setSavingFixed] = useState(false);
  // 钥匙码申请（解锁页访客提交）
  const [keyApplications, setKeyApplications] = useState<any[]>([]);
  const [price6mInput, setPrice6mInput] = useState('');
  const [savingPrice6m, setSavingPrice6m] = useState(false);
  const [payQrs, setPayQrs] = useState<{ wechat: string; alipay: string }>({ wechat: '', alipay: '' });
  const [uploadingQr, setUploadingQr] = useState<'wechat' | 'alipay' | null>(null);
  const [payNotifyConfigured, setPayNotifyConfigured] = useState(false);
  const [payNotifyKeyInput, setPayNotifyKeyInput] = useState('');
  const [savingPayNotify, setSavingPayNotify] = useState(false);
  const [wechatContact, setWechatContact] = useState<{ qr: string; wechatId: string }>({ qr: '', wechatId: '' });
  const [wechatIdInput, setWechatIdInput] = useState('');
  const [savingWechatContact, setSavingWechatContact] = useState(false);
  const [decidingAppId, setDecidingAppId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteKeyId, setConfirmDeleteKeyId] = useState<string | null>(null);

  // Users state
  const [users, setUsers] = useState<any[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState<'all' | 'online' | 'restricted' | 'suspended'>('all');
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  // Comms & Broadcast state
  const [commsOverview, setCommsOverview] = useState<any>(null);
  const [broadcastTitle, setBroadcastTitle] = useState('系统维护与更新通知');
  const [broadcastBody, setBroadcastBody] = useState('');
  const [broadcastGlobal, setBroadcastGlobal] = useState(true);
  const [sendingBroadcast, setSendingBroadcast] = useState(false);

  // Content & Library state
  const [libraryData, setLibraryData] = useState<{ books: any[]; posts: any[]; stats: any } | null>(null);
  const [contentTab, setContentTab] = useState<'books' | 'posts'>('books');
  const [contentSearch, setContentSearch] = useState('');
  const [confirmDeleteContent, setConfirmDeleteContent] = useState<string | null>(null);

  // Audit logs & Boss password change state
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmNewPwd, setConfirmNewPwd] = useState('');
  const [showPwdFields, setShowPwdFields] = useState(false);
  const [changingPwd, setChangingPwd] = useState(false);
  const [recoveryStatus, setRecoveryStatus] = useState<{ configured: boolean; hint: string | null; updatedAt: string | null } | null>(null);
  const [issuedRecoveryKey, setIssuedRecoveryKey] = useState<string | null>(null);
  const [rotatingRecoveryKey, setRotatingRecoveryKey] = useState(false);

  const flashBanner = useCallback((type: 'ok' | 'err', text: string) => {
    setBanner({ type, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const loadSectionData = useCallback(
    async (targetSection: BossSection = section) => {
      setLoading(true);
      try {
        if (targetSection === 'overview') {
          const res = await fetch('/api/boss/overview');
          const data = await res.json();
          if (res.ok && data?.success) setOverview(data);
        } else if (targetSection === 'keys') {
          const res = await fetch('/api/boss/keys');
          const data = await res.json();
          if (res.ok && data?.success) setKeys(data.keys || []);
          const fres = await fetch('/api/boss/fixed-accounts');
          const fdata = await fres.json().catch(() => ({}));
          if (fres.ok && fdata?.success && fdata.settings) setFixedSettings(fdata.settings);
          const vres = await fetch('/api/boss/fish-voice');
          const vdata = await vres.json().catch(() => ({}));
          if (vres.ok && vdata?.success && vdata.settings) setFishSettings((prev) => ({ ...prev, voiceId: vdata.settings.voiceId || '', hasApiKey: Boolean(vdata.settings.hasApiKey) }));
          const ores = await fetch('/api/boss/openrouter');
          const odata = await ores.json().catch(() => ({}));
          if (ores.ok && odata?.success && odata.settings) setOpenrouterSettings((prev) => ({ ...prev, enabled: odata.settings.enabled !== false, hasApiKey: Boolean(odata.settings.hasApiKey) }));
          const gres = await fetch('/api/boss/google-oauth');
          const gdata = await gres.json().catch(() => ({}));
          if (gres.ok && gdata?.success && gdata.settings) setGoogleOAuthSettings((prev) => ({ ...prev, clientId: gdata.settings.clientId || '', hasClientSecret: Boolean(gdata.settings.hasClientSecret), configured: Boolean(gdata.settings.configured) }));
          const mres = await fetch('/api/boss/mail-settings');
          const mdata = await mres.json().catch(() => ({}));
          if (mres.ok && mdata?.success && mdata.settings) setMailSettings((prev) => ({ ...prev, smtpUser: mdata.settings.smtpUser || '', hasSmtpPass: Boolean(mdata.settings.hasSmtpPass), configured: Boolean(mdata.settings.configured) }));
          const lkres = await fetch('/api/boss/livekit-settings');
          const lkdata = await lkres.json().catch(() => ({}));
          if (lkres.ok && lkdata?.success && lkdata.settings) setLivekitSettings((prev) => ({ ...prev, url: lkdata.settings.url || '', hasApiKey: Boolean(lkdata.settings.hasApiKey), hasApiSecret: Boolean(lkdata.settings.hasApiSecret), configured: Boolean(lkdata.settings.configured) }));
          if (lkres.ok && lkdata?.success && lkdata.usage) setLivekitUsage(lkdata.usage);
          const vares = await fetch('/api/boss/vps-agent-settings');
          const vadata = await vares.json().catch(() => ({}));
          if (vares.ok && vadata?.success && vadata.settings) setVpsAgentSettings((prev) => ({ ...prev, url: vadata.settings.url || '', hasSecret: Boolean(vadata.settings.hasSecret), configured: Boolean(vadata.settings.configured), healthReason: vadata.settings.health?.reason || '' }));
          const ghres = await fetch('/api/boss/github-settings');
          const ghdata = await ghres.json().catch(() => ({}));
          if (ghres.ok && ghdata?.success && ghdata.settings) setGithubSettings((prev) => ({ ...prev, hasToken: Boolean(ghdata.settings.hasToken), configured: Boolean(ghdata.settings.configured) }));
          const cfres = await fetch('/api/boss/cloudflare-image-settings');
          const cfdata = await cfres.json().catch(() => ({}));
          if (cfres.ok && cfdata?.success && cfdata.settings) setCloudflareImageSettings((prev) => ({ ...prev, hasApiToken: Boolean(cfdata.settings.hasApiToken), hasAccountId: Boolean(cfdata.settings.hasAccountId), configured: Boolean(cfdata.settings.configured) }));
          const blres = await fetch('/api/boss/boss-login-settings');
          const bldata = await blres.json().catch(() => ({}));
          if (blres.ok && bldata?.success && bldata.settings) setBossLoginSettings((prev) => ({ ...prev, accountIdMasked: bldata.settings.accountIdMasked || '', emailMasked: bldata.settings.emailMasked || '', hasAccountId: Boolean(bldata.settings.hasAccountId), hasEmail: Boolean(bldata.settings.hasEmail), configured: Boolean(bldata.settings.configured) }));
          const wpres = await fetch('/api/boss/wechat-publish-settings');
          const wpdata = await wpres.json().catch(() => ({}));
          if (wpres.ok && wpdata?.success && wpdata.settings) setWechatPublish((prev) => ({ ...prev, enabled: Boolean(wpdata.settings.enabled), hasAppId: Boolean(wpdata.settings.hasAppId), hasAppSecret: Boolean(wpdata.settings.hasAppSecret), configured: Boolean(wpdata.settings.configured), lastSlot: wpdata.settings.lastSlot || '' }));
          const tres = await fetch('/api/boss/tmdb-settings');
          const tdata = await tres.json().catch(() => ({}));
          if (tres.ok && tdata?.success && tdata.settings) setTmdbSettings((prev) => ({ ...prev, hasApiKey: Boolean(tdata.settings.hasApiKey), configured: Boolean(tdata.settings.configured) }));
          const omres = await fetch('/api/boss/omdb-settings');
          const omdata = await omres.json().catch(() => ({}));
          if (omres.ok && omdata?.success && omdata.settings) setOmdbSettings((prev) => ({ ...prev, hasApiKey: Boolean(omdata.settings.hasApiKey), configured: Boolean(omdata.settings.configured) }));
          const fires = await fetch('/api/boss/firms-settings');
          const fidesData = await fires.json().catch(() => ({}));
          if (fires.ok && fidesData?.success && fidesData.settings) setFirmsSettings((prev) => ({ ...prev, hasMapKey: Boolean(fidesData.settings.hasMapKey), configured: Boolean(fidesData.settings.configured) }));
          const ares = await fetch('/api/boss/key-applications');
          const adata = await ares.json().catch(() => ({}));
          if (ares.ok && adata?.success) setKeyApplications(adata.applications || []);
          const sres = await fetch('/api/boss/key-application-settings');
          const sdata = await sres.json().catch(() => ({}));
          if (sres.ok && sdata?.success) setPrice6mInput(sdata.price6m || '');
          const qres = await fetch('/api/boss/payment-qrs');
          const qdata = await qres.json().catch(() => ({}));
          if (qres.ok && qdata?.success) setPayQrs({ wechat: qdata.wechat || '', alipay: qdata.alipay || '' });
          const nres = await fetch('/api/boss/pay-notify-settings');
          const ndata = await nres.json().catch(() => ({}));
          if (nres.ok && ndata?.success) setPayNotifyConfigured(Boolean(ndata.configured));
          const wres = await fetch('/api/boss/wechat-contact');
          const wdata = await wres.json().catch(() => ({}));
          if (wres.ok && wdata?.success) {
            setWechatContact({ qr: wdata.qr || '', wechatId: wdata.wechatId || '' });
            setWechatIdInput(wdata.wechatId || '');
          }
        } else if (targetSection === 'users') {
          const res = await fetch('/api/boss/users');
          const data = await res.json();
          if (res.ok && data?.success) setUsers(data.users || []);
        } else if (targetSection === 'comms') {
          const res = await fetch('/api/boss/comms/overview');
          const data = await res.json();
          if (res.ok && data?.success) setCommsOverview(data);
        } else if (targetSection === 'content') {
          const res = await fetch('/api/boss/library/overview');
          const data = await res.json();
          if (res.ok && data?.success) {
            setLibraryData({ books: data.books || [], posts: data.posts || [], stats: data.stats || {} });
          }
        } else if (targetSection === 'security') {
          const [auditRes, recRes] = await Promise.all([
            fetch('/api/boss/audit?limit=150'),
            fetch('/api/boss/security/recovery-key'),
          ]);
          const data = await auditRes.json();
          if (auditRes.ok && data?.success) setAuditLogs(data.logs || []);
          const recData = await recRes.json().catch(() => ({}));
          if (recRes.ok && recData?.success) {
            setRecoveryStatus({
              configured: Boolean(recData.configured),
              hint: recData.hint || null,
              updatedAt: recData.updatedAt || null,
            });
          }
        }
      } catch {
        flashBanner('err', L('加载管理数据失败，请点击刷新重试。', 'Failed to load admin data.'));
      } finally {
        setLoading(false);
      }
    },
    [section, flashBanner, L]
  );

  useEffect(() => {
    if (section !== 'ai') {
      void loadSectionData(section);
    } else {
      setLoading(false);
    }
  }, [section, loadSectionData]);

  const copyText = async (text: string, labelId: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(labelId);
      window.setTimeout(() => setCopiedId((prev) => (prev === labelId ? null : prev)), 2000);
    } catch {
      flashBanner('err', L('剪贴板复制失败，请手动选中复制。', 'Clipboard copy failed.'));
    }
  };

  const handleSaveFixedAccounts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingFixed) return;
    setSavingFixed(true);
    try {
      const res = await fetch('/api/boss/fixed-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fixedSettings),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        if (data.settings) setFixedSettings(data.settings);
        flashBanner('ok', L('固定账号设置已保存，001/002 立即生效。', 'Fixed account settings saved and active.'));
        await loadSectionData('keys');
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingFixed(false);
    }
  };

  const handleSavePrice6m = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPrice6m) return;
    setSavingPrice6m(true);
    try {
      const res = await fetch('/api/boss/key-application-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ price6m: price6mInput.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setPrice6mInput(data.price6m || '');
        flashBanner('ok', data.price6m ? L('6 个月价格已保存，解锁页立即生效。', '6-month price saved and live.') : L('6 个月价格已清空，解锁页显示待定。', '6-month price cleared (shows TBD).'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingPrice6m(false);
    }
  };

  const handleUploadQr = async (kind: 'wechat' | 'alipay', file: File | null) => {
    if (!file) return;
    setUploadingQr(kind);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.readAsDataURL(file);
      });
      const res = await fetch('/api/boss/payment-qrs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [kind]: dataUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) setPayQrs({ wechat: data.wechat || '', alipay: data.alipay || '' });
    } catch {
      // ignore
    } finally {
      setUploadingQr(null);
    }
  };

  const handleSaveWechatContact = async (patch: { qr?: string; wechatId?: string }) => {
    setSavingWechatContact(true);
    try {
      const res = await fetch('/api/boss/wechat-contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setWechatContact({ qr: data.qr || '', wechatId: data.wechatId || '' });
        setWechatIdInput(data.wechatId || '');
      }
    } catch {
      // ignore
    } finally {
      setSavingWechatContact(false);
    }
  };

  const handleUploadWechatQr = async (file: File | null) => {
    if (!file) return;
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.readAsDataURL(file);
    }).catch(() => '');
    if (dataUrl) await handleSaveWechatContact({ qr: dataUrl });
  };

  const handleSavePayNotify = async (e: any) => {
    e.preventDefault();
    setSavingPayNotify(true);
    try {
      const res = await fetch('/api/boss/pay-notify-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: payNotifyKeyInput.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setPayNotifyConfigured(Boolean(data.configured));
        setPayNotifyKeyInput('');
      }
    } catch {
      // ignore
    } finally {
      setSavingPayNotify(false);
    }
  };

  const handleDecideApplication = async (appId: string, action: 'approve' | 'reject') => {
    if (decidingAppId) return;
    setDecidingAppId(appId);
    try {
      const res = await fetch(`/api/boss/key-applications/${encodeURIComponent(appId)}/${action}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        flashBanner('ok', action === 'approve'
          ? L('已确认，钥匙码已生成，申请人凭邮箱+申请编号即可领取。', 'Approved — key generated; applicant can claim it with email + application number.')
          : L('已拒绝该申请。', 'Application rejected.'));
        await loadSectionData('keys');
      } else {
        flashBanner('err', data?.error || L('操作失败，请重试。', 'Action failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，操作失败。', 'Network error, action failed.'));
    } finally {
      setDecidingAppId(null);
    }
  };

  const handleSaveFishVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingFish) return;
    setSavingFish(true);
    try {
      const res = await fetch('/api/boss/fish-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: fishSettings.apiKey, voiceId: fishSettings.voiceId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setFishSettings((prev) => ({ ...prev, apiKey: '', hasApiKey: Boolean(data.settings?.hasApiKey), voiceId: data.settings?.voiceId || prev.voiceId }));
        flashBanner('ok', L('克隆声音设置已保存（克隆已停用，全站仍用谷歌声音，不受影响）。', 'Cloned voice settings saved (clone disabled; site keeps Google voices).'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingFish(false);
    }
  };

  const handleSaveOpenrouter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingOpenrouter) return;
    setSavingOpenrouter(true);
    try {
      const res = await fetch('/api/boss/openrouter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: openrouterSettings.apiKey, enabled: openrouterSettings.enabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setOpenrouterSettings((prev) => ({ ...prev, apiKey: '', hasApiKey: Boolean(data.settings?.hasApiKey), enabled: data.settings?.enabled !== false }));
        flashBanner('ok', L('免费模型设置已保存，全站 AI 优先走免费模型。', 'Free model settings saved.'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingOpenrouter(false);
    }
  };

  const handleSaveGoogleOAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingGoogleOAuth) return;
    setSavingGoogleOAuth(true);
    try {
      const res = await fetch('/api/boss/google-oauth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: googleOAuthSettings.clientId, clientSecret: googleOAuthSettings.clientSecret }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setGoogleOAuthSettings((prev) => ({ ...prev, clientSecret: '', clientId: data.settings?.clientId || prev.clientId, hasClientSecret: Boolean(data.settings?.hasClientSecret), configured: Boolean(data.settings?.configured) }));
        flashBanner('ok', L('Google 登录设置已保存，绑定按钮已生效。', 'Google sign-in settings saved.'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingGoogleOAuth(false);
    }
  };

  const handleSaveMailSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingMailSettings) return;
    setSavingMailSettings(true);
    try {
      const res = await fetch('/api/boss/mail-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ smtpUser: mailSettings.smtpUser, smtpPass: mailSettings.smtpPass }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setMailSettings((prev) => ({ ...prev, smtpPass: '', smtpUser: data.settings?.smtpUser || prev.smtpUser, hasSmtpPass: Boolean(data.settings?.hasSmtpPass), configured: Boolean(data.settings?.configured) }));
        flashBanner('ok', L('邮件验证码设置已保存，邮箱验证码登录已生效。', 'Mail settings saved.'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingMailSettings(false);
    }
  };

  const handleSaveLivekitSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingLivekitSettings) return;
    setSavingLivekitSettings(true);
    try {
      const res = await fetch('/api/boss/livekit-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: livekitSettings.url, apiKey: livekitSettings.apiKey, apiSecret: livekitSettings.apiSecret }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setLivekitSettings((prev) => ({ ...prev, apiKey: '', apiSecret: '', url: data.settings?.url || prev.url, hasApiKey: Boolean(data.settings?.hasApiKey), hasApiSecret: Boolean(data.settings?.hasApiSecret), configured: Boolean(data.settings?.configured) }));
        flashBanner('ok', L('通话服务设置已保存，新通话将使用新的 LiveKit 配置。', 'LiveKit settings saved.'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingLivekitSettings(false);
    }
  };

  const handleSaveVpsAgentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingVpsAgentSettings) return;
    setSavingVpsAgentSettings(true);
    try {
      const res = await fetch('/api/boss/vps-agent-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: vpsAgentSettings.url, secret: vpsAgentSettings.secret }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setVpsAgentSettings((prev) => ({ ...prev, secret: '', url: data.settings?.url || prev.url, hasSecret: Boolean(data.settings?.hasSecret), configured: Boolean(data.settings?.configured), healthReason: data.settings?.health?.reason || '' }));
        flashBanner('ok', L('VPS 容器服务设置已保存。', 'VPS agent settings saved.'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingVpsAgentSettings(false);
    }
  };

  const handleSaveGithubSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingGithubSettings) return;
    setSavingGithubSettings(true);
    try {
      const res = await fetch('/api/boss/github-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: githubSettings.token }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setGithubSettings((prev) => ({ ...prev, token: '', hasToken: Boolean(data.settings?.hasToken), configured: Boolean(data.settings?.configured) }));
        flashBanner('ok', L('GitHub 令牌已保存。', 'GitHub token saved.'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingGithubSettings(false);
    }
  };

  const handleSaveOmdbSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingOmdbSettings) return;
    setSavingOmdbSettings(true);
    try {
      const res = await fetch('/api/boss/omdb-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: omdbSettings.apiKey }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setOmdbSettings((prev) => ({ ...prev, apiKey: '', hasApiKey: Boolean(data.settings?.hasApiKey), configured: Boolean(data.settings?.configured) }));
        flashBanner('ok', L('OMDb 评分设置已保存，影片详情将显示 IMDb 等评分。', 'OMDb settings saved.'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingOmdbSettings(false);
    }
  };

  const handleSaveFirmsSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingFirmsSettings) return;
    setSavingFirmsSettings(true);
    try {
      const res = await fetch('/api/boss/firms-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mapKey: firmsSettings.mapKey }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setFirmsSettings((prev) => ({ ...prev, mapKey: '', hasMapKey: Boolean(data.settings?.hasMapKey), configured: Boolean(data.settings?.configured) }));
        flashBanner('ok', L('火灾热点设置已保存，AI 中心可查卫星火点。', 'FIRMS settings saved.'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingFirmsSettings(false);
    }
  };

  const handleSaveWechatPublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingWechatPublish) return;
    setSavingWechatPublish(true);
    try {
      const res = await fetch('/api/boss/wechat-publish-settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appId: wechatPublish.appId, appSecret: wechatPublish.appSecret, enabled: wechatPublish.enabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setWechatPublish((prev) => ({ ...prev, appId: '', appSecret: '', enabled: Boolean(data.settings?.enabled), hasAppId: Boolean(data.settings?.hasAppId), hasAppSecret: Boolean(data.settings?.hasAppSecret), configured: Boolean(data.settings?.configured) }));
        flashBanner('ok', L('公众号设置已保存。记得在公众号后台把服务器IP加进IP白名单。', 'WeChat settings saved. Add server IP to the IP whitelist.'));
      } else flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed.'));
    } catch { flashBanner('err', L('网络错误，保存失败。', 'Network error.')); }
    finally { setSavingWechatPublish(false); }
  };

  const handleSaveTmdbSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingTmdbSettings) return;
    setSavingTmdbSettings(true);
    try {
      const res = await fetch('/api/boss/tmdb-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: tmdbSettings.apiKey }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setTmdbSettings((prev) => ({ ...prev, apiKey: '', hasApiKey: Boolean(data.settings?.hasApiKey), configured: Boolean(data.settings?.configured) }));
        flashBanner('ok', L('搜剧目录设置已保存，视频中心将启用搜剧看片。', 'TMDB settings saved.'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingTmdbSettings(false);
    }
  };

  const handleSaveCloudflareImageSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingCloudflareImageSettings) return;
    setSavingCloudflareImageSettings(true);
    try {
      const res = await fetch('/api/boss/cloudflare-image-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiToken: cloudflareImageSettings.apiToken, accountId: cloudflareImageSettings.accountId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setCloudflareImageSettings((prev) => ({ ...prev, apiToken: '', accountId: '', hasApiToken: Boolean(data.settings?.hasApiToken), hasAccountId: Boolean(data.settings?.hasAccountId), configured: Boolean(data.settings?.configured) }));
        flashBanner('ok', L('Cloudflare 生图设置已保存，AI 生成图片文件将优先用它。', 'Cloudflare image settings saved.'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingCloudflareImageSettings(false);
    }
  };

  const handleSaveBossLoginSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingBossLoginSettings) return;
    setSavingBossLoginSettings(true);
    try {
      const res = await fetch('/api/boss/boss-login-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: bossLoginSettings.accountId, email: bossLoginSettings.email }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setBossLoginSettings((prev) => ({ ...prev, accountId: '', email: '', accountIdMasked: data.settings?.accountIdMasked || prev.accountIdMasked, emailMasked: data.settings?.emailMasked || prev.emailMasked, hasAccountId: Boolean(data.settings?.hasAccountId), hasEmail: Boolean(data.settings?.hasEmail), configured: Boolean(data.settings?.configured) }));
        flashBanner('ok', L('Boss 登录标识已保存。下次登录请用新账号/邮箱，密码不变。', 'Boss login identifier saved. Use the new account/email next sign-in; password unchanged.'));
      } else {
        flashBanner('err', data?.error || L('保存失败，请重试。', 'Save failed, please retry.'));
      }
    } catch {
      flashBanner('err', L('网络错误，保存失败。', 'Network error, save failed.'));
    } finally {
      setSavingBossLoginSettings(false);
    }
  };

  // --- Key handlers ---
  const handleCreateKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingKey) return;
    setCreatingKey(true);
    try {
      const res = await fetch('/api/boss/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          duration: keyDuration,
          count: keyCount,
          note: keyNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        flashBanner('err', data?.error || L('生成钥匙码失败。', 'Failed to mint key.'));
      } else {
        const created: SerializedBossKey[] = data.keys || (data.key ? [data.key] : []);
        setKeyNote('');
        await loadSectionData('keys');
        if (created.length === 1) {
          await copyText(created[0].code, created[0].id);
          flashBanner('ok', L(`已生成钥匙码 ${created[0].code} 并复制到剪贴板`, `Minted & copied ${created[0].code}`));
        } else {
          flashBanner('ok', L(`已成功批量生成 ${created.length} 个钥匙码`, `Minted ${created.length} access keys`));
        }
      }
    } catch {
      flashBanner('err', L('生成请求异常。', 'Request failed.'));
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeKey = async (id: string) => {
    try {
      const res = await fetch(`/api/boss/keys/${encodeURIComponent(id)}/revoke`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        flashBanner('err', data?.error || L('停用失败', 'Revoke failed'));
      } else {
        flashBanner('ok', L('钥匙码已即时停用并注销对应会话', 'Key revoked and sessions cleared'));
        await loadSectionData('keys');
      }
    } catch {
      flashBanner('err', L('操作失败', 'Operation failed'));
    }
  };

  const handleExtendKey = async (id: string, dur: AccessKeyDuration) => {
    try {
      const res = await fetch(`/api/boss/keys/${encodeURIComponent(id)}/extend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ duration: dur }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        flashBanner('err', data?.error || L('延期失败', 'Extend failed'));
      } else {
        flashBanner('ok', L(`已成功延期 (${dur})`, `Extended (+${dur})`));
        await loadSectionData('keys');
      }
    } catch {
      flashBanner('err', L('操作失败', 'Operation failed'));
    }
  };

  const handleDeleteKey = async (id: string) => {
    try {
      const res = await fetch(`/api/boss/keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        flashBanner('err', data?.error || L('删除失败', 'Delete failed'));
      } else {
        setConfirmDeleteKeyId(null);
        flashBanner('ok', L('已删除钥匙码记录', 'Access key deleted'));
        await loadSectionData('keys');
      }
    } catch {
      flashBanner('err', L('操作失败', 'Operation failed'));
    }
  };

  // --- User governance handlers ---
  const handleUpdateUser = async (userId: string, patch: { accountStatus?: AccountStatus; aiTier?: 'free' | 'pro' }) => {
    setBusyUserId(userId);
    try {
      const res = await fetch(`/api/boss/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        flashBanner('err', data?.error || L('更新用户失败', 'Failed to update user'));
      } else {
        flashBanner('ok', L('成员权限或状态已更新', 'Member updated'));
        await loadSectionData('users');
      }
    } catch {
      flashBanner('err', L('更新失败', 'Update failed'));
    } finally {
      setBusyUserId(null);
    }
  };

  const handleTerminateSessions = async (userId: string) => {
    setBusyUserId(userId);
    try {
      const res = await fetch(`/api/boss/users/${encodeURIComponent(userId)}/terminate-sessions`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        flashBanner('err', data?.error || L('下线失败', 'Terminate failed'));
      } else {
        flashBanner('ok', L(`已清理 ${data.terminatedCount || 0} 个活跃会话`, `Terminated ${data.terminatedCount || 0} session(s)`));
        await loadSectionData('users');
      }
    } catch {
      flashBanner('err', L('下线失败', 'Operation failed'));
    } finally {
      setBusyUserId(null);
    }
  };

  // --- Comms broadcast ---
  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcastBody.trim() || sendingBroadcast) return;
    setSendingBroadcast(true);
    try {
      const res = await fetch('/api/boss/comms/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: broadcastTitle.trim() || '系统公告',
          body: broadcastBody.trim(),
          alsoPostToGlobal: broadcastGlobal,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        flashBanner('err', data?.error || L('公告发送失败', 'Broadcast failed'));
      } else {
        setBroadcastBody('');
        flashBanner('ok', L(`已推送至 ${data.deliveredCount || 0} 位成员`, `Delivered to ${data.deliveredCount || 0} members`));
        await loadSectionData('comms');
      }
    } catch {
      flashBanner('err', L('公告发送失败', 'Request failed'));
    } finally {
      setSendingBroadcast(false);
    }
  };

  // --- Content deletion ---
  const handleDeleteContent = async (kind: 'book' | 'post', id: string) => {
    const endpoint =
      kind === 'book'
        ? `/api/boss/library/books/${encodeURIComponent(id)}`
        : `/api/boss/posts/${encodeURIComponent(id)}`;
    try {
      const res = await fetch(endpoint, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        flashBanner('err', data?.error || L('删除失败', 'Delete failed'));
      } else {
        setConfirmDeleteContent(null);
        flashBanner('ok', L('记录已删除', 'Record removed'));
        await loadSectionData('content');
      }
    } catch {
      flashBanner('err', L('操作失败', 'Operation failed'));
    }
  };

  // --- Boss password update ---
  const handleChangeBossPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (changingPwd) return;
    if (!currentPwd) {
      flashBanner('err', L('请输入当前管理密码。', 'Enter your current password.'));
      return;
    }
    if (newPwd.length < 6) {
      flashBanner('err', L('新密码至少需要 6 位字符。', 'New password must be at least 6 characters.'));
      return;
    }
    if (newPwd !== confirmNewPwd) {
      flashBanner('err', L('两次输入的新密码不一致。', 'New passwords do not match.'));
      return;
    }
    setChangingPwd(true);
    try {
      const res = await fetch('/api/auth/password/change', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          currentPassword: currentPwd,
          newPassword: newPwd,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        flashBanner('err', data?.error || L('密码修改失败，请核对当前密码。', 'Failed to update password.'));
      } else {
        setCurrentPwd('');
        setNewPwd('');
        setConfirmNewPwd('');
        flashBanner('ok', L('Boss 管理密码已更新并立即生效', 'Boss password updated successfully'));
        await loadSectionData('security');
      }
    } catch {
      flashBanner('err', L('请求异常，请重试。', 'Request failed.'));
    } finally {
      setChangingPwd(false);
    }
  };

  const handleRotateRecoveryKey = async () => {
    if (rotatingRecoveryKey) return;
    setRotatingRecoveryKey(true);
    try {
      const res = await fetch('/api/boss/security/recovery-key/rotate', {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.recoveryKey) {
        setIssuedRecoveryKey(data.recoveryKey);
        setRecoveryStatus({
          configured: true,
          hint: data.hint || null,
          updatedAt: data.updatedAt || null,
        });
        flashBanner('ok', L('已生成新的 Boss 恢复密钥，请复制妥善保存。', 'New Boss recovery key generated.'));
        await loadSectionData('security');
      } else {
        flashBanner('err', data?.error || L('生成恢复密钥失败。', 'Failed to rotate recovery key.'));
      }
    } catch {
      flashBanner('err', L('请求异常，请重试。', 'Request failed.'));
    } finally {
      setRotatingRecoveryKey(false);
    }
  };

  const navItems: Array<{ id: BossSection; labelZh: string; labelEn: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', labelZh: '系统总览', labelEn: 'Overview', icon: Activity },
    { id: 'online', labelZh: '实时在线', labelEn: 'Live Online', icon: Radio },
    { id: 'keys', labelZh: '钥匙码管理', labelEn: 'Access Keys', icon: KeyRound },
    { id: 'users', labelZh: '成员与会话', labelEn: 'Users & Sessions', icon: Users },
    { id: 'ai', labelZh: 'AI 与自进化', labelEn: 'AI & Self-Dev', icon: Cpu },
    { id: 'interpreter', labelZh: '同声传译观测', labelEn: 'Interpreter Telemetry', icon: Languages },
    { id: 'comms', labelZh: '通讯与公告', labelEn: 'Comms & Alerts', icon: MessageSquare },
    { id: 'content', labelZh: '内容与书库', labelEn: 'Content & Books', icon: BookOpen },
    { id: 'security', labelZh: '密码与安全审计', labelEn: 'Security & Password', icon: ShieldAlert },
  ];

  const activeNavMeta = navItems.find((n) => n.id === section) || navItems[0];

  const filteredKeys = useMemo(() => {
    return keys.filter((k) => keyFilter === 'all' || k.status === keyFilter);
  }, [keys, keyFilter]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (userFilter === 'online' && !u.isOnline) return false;
      if (userFilter === 'restricted' && u.accountStatus !== 'restricted') return false;
      if (userFilter === 'suspended' && u.accountStatus !== 'suspended') return false;
      if (!q) return true;
      return (
        String(u.displayName || '').toLowerCase().includes(q) ||
        String(u.username || '').toLowerCase().includes(q) ||
        String(u.earthId || '').toLowerCase().includes(q) ||
        String(u.email || '').toLowerCase().includes(q) ||
        String(u.accessKeyCode || '').toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, userFilter]);

  const filteredBooks = useMemo(() => {
    const q = contentSearch.trim().toLowerCase();
    return (libraryData?.books || []).filter((b) => {
      if (!q) return true;
      return (
        String(b.title || '').toLowerCase().includes(q) ||
        String(b.author || '').toLowerCase().includes(q) ||
        String(b.category || '').toLowerCase().includes(q)
      );
    });
  }, [libraryData, contentSearch]);

  const filteredPosts = useMemo(() => {
    const q = contentSearch.trim().toLowerCase();
    return (libraryData?.posts || []).filter((p) => {
      if (!q) return true;
      return (
        String(p.content || '').toLowerCase().includes(q) ||
        String(p.authorName || p.userId || '').toLowerCase().includes(q)
      );
    });
  }, [libraryData, contentSearch]);

  const filteredAudit = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (!q) return true;
      return (
        String(log.action || '').toLowerCase().includes(q) ||
        String(log.userId || '').toLowerCase().includes(q) ||
        String(log.detail || '').toLowerCase().includes(q) ||
        String(log.ip || '').toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch]);

  const renderSidebarContent = () => (
    <div className={`flex h-full flex-col justify-between transition-colors duration-200 ${t.rail}`}>
      <div>
        <div className={`flex items-center justify-between border-b px-5 py-4 ${t.railBorder}`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                isLight
                  ? 'border-amber-300 bg-amber-50 text-amber-700'
                  : 'border-amber-500/40 bg-amber-500/12 text-amber-400'
              }`}
            >
              <Shield className="h-4 w-4" />
            </span>
            <span className={`truncate text-sm font-semibold tracking-tight ${t.heading}`}>
              {L('ONE 管理后台', 'ONE Console')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close sidebar"
            className={`rounded-lg p-1.5 lg:hidden cursor-pointer ${
              isLight
                ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                : 'text-slate-400 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="space-y-1 p-3" aria-label="Boss Console Sections">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  setMobileMenuOpen(false);
                }}
                aria-current={active ? 'page' : undefined}
                className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? isLight
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-amber-400/14 text-amber-300 border-amber-400/30'
                    : isLight
                      ? 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 border-transparent'
                      : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 border-transparent'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{isZh ? item.labelZh : item.labelEn}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className={`border-t p-4 space-y-3 ${t.railBorder}`}>
        <div className={`rounded-lg border px-3 py-2.5 ${t.subCard}`}>
          <div className={`text-[11px] ${t.muted}`}>{L('当前管理员', 'Signed In Administrator')}</div>
          <div className={`mt-0.5 truncate font-mono text-xs font-semibold tabular-nums ${t.accentText}`}>
            {currentUser.memberNumber || currentUser.earthId ? `NO. ${currentUser.memberNumber || currentUser.earthId}` : 'BOSS'}
          </div>
          <div className={`mt-1 text-[11px] ${t.muted}`}>
            {L('权限等级：Boss 总控全局治理（账号隐私保护）', 'Role: Sovereign Boss (Protected ID)')}
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className={`flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition cursor-pointer ${
            isLight
              ? 'border-slate-300 bg-white text-slate-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700'
              : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-200'
          }`}
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>{L('退出管理后台', 'Sign Out')}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div
      data-testid="boss-admin-portal"
      data-theme={activeTheme}
      className={`flex min-h-[100dvh] w-full transition-colors duration-200 ${t.shell}`}
    >
      {/* Desktop Left Sidebar (256px) */}
      <aside className={`hidden w-64 shrink-0 border-r lg:block ${t.railBorder}`}>
        <div className="sticky top-0 h-[100dvh]">{renderSidebarContent()}</div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className={`w-64 shrink-0 border-r pt-[var(--one-safe-top)] pb-[var(--one-safe-bottom)] ${t.railBorder} ${t.rail}`}>{renderSidebarContent()}</div>
          <div className="flex-1 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean 3-Zone Top Bar */}
        <header className={`sticky top-0 z-30 flex min-h-14 items-center justify-between gap-4 border-b px-4 pt-[var(--one-safe-top)]  sm:px-6 ${t.topbar}`}>
          <div className="flex h-14 items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className={`rounded-lg border p-2 lg:hidden cursor-pointer ${t.headerBtn}`}
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
              <span className={`${t.muted} whitespace-nowrap hidden sm:inline`}>
                {L('管理后台', 'Admin Console')}
              </span>
              <span className={`${t.muted} hidden sm:inline`}>/</span>
              <span className={`font-semibold truncate ${t.heading}`}>
                {isZh ? activeNavMeta.labelZh : activeNavMeta.labelEn}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Day / Night Theme Switcher */}
            <button
              type="button"
              data-testid="boss-theme-toggle"
              onClick={handleToggleTheme}
              title={isLight ? L('切换到夜间模式', 'Switch to Night Mode') : L('切换到白天模式', 'Switch to Day Mode')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap transition ${t.headerBtn}`}
            >
              {isLight ? (
                <>
                  <Moon className="h-3.5 w-3.5 text-slate-600" />
                  <span>{L('夜间模式', 'Night')}</span>
                </>
              ) : (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-300" />
                  <span>{L('白天模式', 'Day')}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => onSelectLang(isZh ? 'en' : 'zh')}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap transition ${t.headerBtn}`}
            >
              {isZh ? 'EN' : '中文'}
            </button>

            {section !== 'ai' && section !== 'online' && (
              <button
                type="button"
                onClick={() => void loadSectionData(section)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap transition ${t.headerBtn}`}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{L('刷新数据', 'Refresh')}</span>
              </button>
            )}
          </div>
        </header>

        {/* Feedback Banner */}
        {banner && (
          <div className="mx-4 mt-4 sm:mx-6">
            <div
              className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
                banner.type === 'ok'
                  ? isLight
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : isLight
                    ? 'border-rose-200 bg-rose-50 text-rose-800'
                    : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              }`}
            >
              {banner.text}
            </div>
          </div>
        )}

        {/* Section Body */}
        <main className="flex-1 p-4 sm:p-6">
          <div className="mx-auto max-w-[1280px] space-y-6">
            {/* ============================================================ */}
            {/* 1. OVERVIEW                                                  */}
            {/* ============================================================ */}
            {section === 'overview' && (
              <div className="space-y-6">
                <div className={`flex flex-wrap items-end justify-between gap-4 ${t.sectionDivider}`}>
                  <div>
                    <h1 className={`text-xl font-semibold tracking-tight ${t.heading}`}>
                      {L('系统运行总览', 'Executive System Overview')}
                    </h1>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L(
                        '实时监控账号体量、钥匙码状态、WebSocket 通讯负载、AI 调用量与核心服务健康度。',
                        'Real-time overview of accounts, access keys, WebSocket sessions, AI usage, and node health.'
                      )}
                    </p>
                  </div>
                  <div className={`text-xs font-mono tabular-nums ${t.muted}`}>
                    {overview?.generatedAt ? `${L('更新于 ', 'Updated ')}${formatDateTime(overview.generatedAt)}` : ''}
                  </div>
                </div>

                {/* Primary 4-Column Metric Row */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <div className={`${t.card} p-4`}>
                    <div className={`text-xs ${t.muted}`}>{L('注册/持码账号总数', 'Accounts Total')}</div>
                    <div className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${t.heading}`}>
                      {overview?.snapshot?.usersTotal ?? '—'}
                    </div>
                    <div className={`mt-1 text-[11px] tabular-nums ${t.muted}`}>
                      {L('活跃会话', 'Active Sessions')}: {overview?.snapshot?.activeSessionsCount ?? 0} ·{' '}
                      {L('WS 在线', 'WS Online')}: {overview?.wsMetrics?.onlineUsersCount ?? 0}
                    </div>
                  </div>

                  <div className={`${t.card} p-4`}>
                    <div className={`text-xs ${t.muted}`}>{L('通行钥匙码状态', 'Access Keys')}</div>
                    <div className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${t.accentText}`}>
                      {overview?.snapshot?.accessKeys?.active ?? 0}
                      <span className={`ml-1.5 text-sm font-normal ${t.muted}`}>
                        / {overview?.snapshot?.accessKeys?.total ?? 0}
                      </span>
                    </div>
                    <div className={`mt-1 text-[11px] tabular-nums ${t.muted}`}>
                      {L('未激活', 'Unused')}: {overview?.snapshot?.accessKeys?.unused ?? 0} ·{' '}
                      {L('已停用', 'Revoked')}: {overview?.snapshot?.accessKeys?.revoked ?? 0}
                    </div>
                  </div>

                  <div className={`${t.card} p-4`}>
                    <div className={`text-xs ${t.muted}`}>{L('通讯消息与会话', 'Messages & Threads')}</div>
                    <div className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${t.heading}`}>
                      {overview?.snapshot?.comms?.messagesCount ?? '—'}
                    </div>
                    <div className={`mt-1 text-[11px] tabular-nums ${t.muted}`}>
                      {L('会话通道', 'Conversations')}: {overview?.snapshot?.comms?.conversationsCount ?? 0} ·{' '}
                      {L('待阅通知', 'Notifications')}: {overview?.snapshot?.comms?.notificationsCount ?? 0}
                    </div>
                  </div>

                  <div className={`${t.card} p-4`}>
                    <div className={`text-xs ${t.muted}`}>{L('书库藏书与 AI 调用', 'Library & AI Calls')}</div>
                    <div className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${t.heading}`}>
                      {overview?.snapshot?.content?.booksCount ?? '—'}
                    </div>
                    <div className={`mt-1 text-[11px] tabular-nums ${t.muted}`}>
                      {L('总请求', 'AI Requests')}: {overview?.aiMetrics?.totalRequests ?? 0} ·{' '}
                      {L('广场动态', 'Posts')}: {overview?.snapshot?.content?.postsCount ?? 0}
                    </div>
                  </div>
                </div>

                {/* System Runtime & Quick Actions */}
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <section className={`${t.card} p-5`}>
                    <h2 className={`text-sm font-semibold ${t.heading}`}>{L('运行节点健康度', 'Runtime Health')}</h2>
                    <dl className={`mt-4 divide-y text-xs ${isLight ? 'divide-slate-200' : 'divide-slate-800/80'}`}>
                      <div className="flex items-center justify-between py-2.5">
                        <dt className={t.muted}>{L('进程运行时长', 'Process Uptime')}</dt>
                        <dd className={`font-mono tabular-nums ${t.heading}`}>
                          {overview?.systemHealth?.uptimeSec != null ? `${Math.floor(overview.systemHealth.uptimeSec / 60)} min` : '—'}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <dt className={t.muted}>{L('RSS / Heap 内存', 'Memory (RSS / Heap)')}</dt>
                        <dd className={`font-mono tabular-nums ${t.heading}`}>
                          {overview?.systemHealth?.memoryMb
                            ? `${overview.systemHealth.memoryMb.rss} MB / ${overview.systemHealth.memoryMb.heapUsed} MB`
                            : '—'}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <dt className={t.muted}>{L('Event Loop P95 延迟', 'Event Loop P95')}</dt>
                        <dd className={`font-mono tabular-nums ${t.heading}`}>
                          {overview?.systemHealth?.eventLoopLagMs?.p95 != null
                            ? `${overview.systemHealth.eventLoopLagMs.p95.toFixed(1)} ms`
                            : '—'}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <dt className={t.muted}>{L('WebSocket 活跃连接', 'WS Connections')}</dt>
                        <dd className={`font-mono tabular-nums ${t.heading}`}>
                          {overview?.wsMetrics?.activeConnections ?? 0}
                        </dd>
                      </div>
                    </dl>
                  </section>

                  <section className={`${t.card} p-5`}>
                    <h2 className={`text-sm font-semibold ${t.heading}`}>{L('快捷治理入口', 'Quick Governance Actions')}</h2>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('直接跳转至常用管理作业面板。', 'Jump directly to common operational workflows.')}
                    </p>
                    <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setSection('keys')}
                        className={`flex items-center justify-between rounded-lg border px-3.5 py-3 text-left text-xs font-medium transition cursor-pointer ${t.subCard} ${t.subtext} hover:border-amber-500/50`}
                      >
                        <span>{L('批量签发钥匙码', 'Mint Access Keys')}</span>
                        <KeyRound className={`h-4 w-4 ${isLight ? 'text-amber-600' : 'text-amber-400'}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setSection('users')}
                        className={`flex items-center justify-between rounded-lg border px-3.5 py-3 text-left text-xs font-medium transition cursor-pointer ${t.subCard} ${t.subtext} hover:border-amber-500/50`}
                      >
                        <span>{L('管理成员与权限', 'Govern Members')}</span>
                        <Users className={`h-4 w-4 ${isLight ? 'text-sky-600' : 'text-sky-400'}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setSection('ai')}
                        className={`flex items-center justify-between rounded-lg border px-3.5 py-3 text-left text-xs font-medium transition cursor-pointer ${t.subCard} ${t.subtext} hover:border-amber-500/50`}
                      >
                        <span>{L('AI 路由与自我进化', 'AI & Self-Dev')}</span>
                        <Cpu className={`h-4 w-4 ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setSection('comms')}
                        className={`flex items-center justify-between rounded-lg border px-3.5 py-3 text-left text-xs font-medium transition cursor-pointer ${t.subCard} ${t.subtext} hover:border-amber-500/50`}
                      >
                        <span>{L('发送全域系统公告', 'System Broadcast')}</span>
                        <Megaphone className={`h-4 w-4 ${isLight ? 'text-amber-600' : 'text-amber-300'}`} />
                      </button>
                    </div>
                  </section>
                </div>
              </div>
            )}

            {/* ============================================================ */}
            {/* 2. ACCESS KEYS LIFECYCLE                                     */}
            {/* ============================================================ */}
            {section === 'online' && (
              <BossRealtimeOnlinePanel isZh={isZh} isLight={isLight} />
            )}

            {section === 'keys' && (
              <div className="space-y-6">
                <div className={t.sectionDivider}>
                  <h1 className={`text-xl font-semibold tracking-tight ${t.heading}`}>
                    {L('钥匙码全周期管理', 'Access Key Lifecycle')}
                  </h1>
                  <p className={`mt-1 text-xs ${t.muted}`}>
                    {L('签发 1月 / 2月 / 3月 / 1年解锁钥匙码，支持批量生成、续期、吊销与绑定成员查看。', 'Mint, extend, revoke and track access keys bound to standard member accounts.')}
                  </p>
                </div>

                {/* Fixed Accounts 001/002 */}
                <form onSubmit={handleSaveFixedAccounts} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('固定账号 001 / 002（永久定制）', 'Fixed Accounts 001 / 002')}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('001 是你的账号，002 是妻子的账号。填好解锁码和密码保存后立即生效，不用改服务器配置。欢迎语用 | 分隔多句，002 会在解锁后全屏轮播。', '001 is yours, 002 is your wife’s. Save to activate instantly. Separate welcome phrases with |.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('001 解锁码（你的）', '001 Unlock Code')}</span>
                      <input type="text" value={fixedSettings.code1} onChange={(e) => setFixedSettings({ ...fixedSettings, code1: e.target.value })} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('002 解锁码（妻子的）', '002 Unlock Code')}</span>
                      <input type="text" value={fixedSettings.code2} onChange={(e) => setFixedSettings({ ...fixedSettings, code2: e.target.value })} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('两个账号的密码', 'Shared Password')}</span>
                      <input type="text" value={fixedSettings.password} onChange={(e) => setFixedSettings({ ...fixedSettings, password: e.target.value })} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('001 欢迎语（选填，| 分隔）', '001 Welcome (optional)')}</span>
                      <input type="text" value={fixedSettings.welcome1} onChange={(e) => setFixedSettings({ ...fixedSettings, welcome1: e.target.value })} className={`h-10 w-full rounded-lg border px-3 text-xs outline-none ${t.input}`} />
                    </label>
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('002 爱情句欢迎语（| 分隔）', '002 Love Phrases')}</span>
                      <input type="text" value={fixedSettings.welcome2} onChange={(e) => setFixedSettings({ ...fixedSettings, welcome2: e.target.value })} placeholder={L('例如：某某我爱你|一生一世都是你', 'e.g. I love you|Forever yours')} className={`h-10 w-full rounded-lg border px-3 text-xs outline-none ${t.input}`} />
                    </label>
                  </div>
                  <button type="submit" disabled={savingFixed} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingFixed ? L('保存中…', 'Saving…') : L('保存固定账号设置', 'Save Fixed Accounts')}
                  </button>
                </form>

                {/* Fish Audio Cloned Voice */}
                <form onSubmit={handleSaveFishVoice} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('我的克隆声音（Fish Audio，已停用）', 'My Cloned Voice (Fish Audio, disabled)')}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('克隆声音已停用：全站声音只用谷歌的声音（2026-11-27 定版）。这里保存只保留历史设置，不会改变全站声音。', 'Cloned voice is disabled: the whole site uses Google voices only. Saving here keeps legacy settings only and will not change site voices.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('Fish Audio API 密钥', 'Fish Audio API Key')}{fishSettings.hasApiKey ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input type="password" value={fishSettings.apiKey} onChange={(e) => setFishSettings({ ...fishSettings, apiKey: e.target.value })} placeholder="sk-fish-..." className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('声音 ID（留空=默认浑厚男声）', 'Voice ID (empty = default)')}</span>
                      <input type="text" value={fishSettings.voiceId} onChange={(e) => setFishSettings({ ...fishSettings, voiceId: e.target.value })} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                  </div>
                  <button type="submit" disabled={savingFish} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingFish ? L('保存中…', 'Saving…') : L('保存克隆声音设置', 'Save Voice Settings')}
                  </button>
                </form>

                {/* OpenRouter Free Models */}
                <form onSubmit={handleSaveOpenrouter} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('免费 AI 模型（OpenRouter）', 'Free AI Models (OpenRouter)')}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('填好 OpenRouter 的 API 密钥，保存后全站 AI 优先用免费模型回答（只用免费的，绝不碰收费模型）；免费模型忙不过来时自动切回原来的 AI，不会中断。去 openrouter.ai 注册就能免费拿密钥，不用充钱。', 'Fill in your OpenRouter API key; site AI will prefer free models (free only, never paid) and fall back automatically.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('OpenRouter API 密钥', 'OpenRouter API Key')}{openrouterSettings.hasApiKey ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input type="password" value={openrouterSettings.apiKey} onChange={(e) => setOpenrouterSettings({ ...openrouterSettings, apiKey: e.target.value })} placeholder="sk-or-..." className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                    <label className="flex items-center gap-2 pt-6">
                      <input type="checkbox" checked={openrouterSettings.enabled} onChange={(e) => setOpenrouterSettings({ ...openrouterSettings, enabled: e.target.checked })} className="h-4 w-4" />
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('开启免费模型优先', 'Prefer free models')}</span>
                    </label>
                  </div>
                  <button type="submit" disabled={savingOpenrouter} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingOpenrouter ? L('保存中…', 'Saving…') : L('保存免费模型设置', 'Save Free Model Settings')}
                  </button>
                </form>

                {/* Google Sign-in Binding */}
                <form onSubmit={handleSaveGoogleOAuth} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('Google 登录绑定', 'Google Sign-in Binding')}{googleOAuthSettings.configured ? L('（已生效）', ' (active)') : ''}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('在 Google Cloud 免费创建 OAuth 客户端（Web 应用），把下面这个回调地址填到「已获授权的重定向 URI」，再把客户端 ID 和密钥填到这里保存，通讯中心的 Google 绑定按钮就会生效。密钥只存在服务器上，不会进代码仓库。', 'Create a free OAuth client (Web application) in Google Cloud, add the redirect URI below, then save the Client ID and Secret here.')}
                    </p>
                    <p className={`mt-1 text-xs font-mono break-all ${t.subtext}`}>{typeof window !== 'undefined' ? `${window.location.origin}/api/auth/google/callback` : '/api/auth/google/callback'}</p>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('Google 客户端 ID', 'Google Client ID')}</span>
                      <input type="text" value={googleOAuthSettings.clientId} onChange={(e) => setGoogleOAuthSettings({ ...googleOAuthSettings, clientId: e.target.value })} placeholder="xxxx.apps.googleusercontent.com" className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('Google 客户端密钥', 'Google Client Secret')}{googleOAuthSettings.hasClientSecret ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input type="password" value={googleOAuthSettings.clientSecret} onChange={(e) => setGoogleOAuthSettings({ ...googleOAuthSettings, clientSecret: e.target.value })} placeholder="GOCSPX-..." className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                  </div>
                  <button type="submit" disabled={savingGoogleOAuth} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingGoogleOAuth ? L('保存中…', 'Saving…') : L('保存 Google 登录设置', 'Save Google Settings')}
                  </button>
                </form>

                {/* Email Verification Code Settings */}
                <form onSubmit={handleSaveMailSettings} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('邮件验证码（邮箱验证码登录）', 'Email Verification Codes')}{mailSettings.configured ? L('（已生效）', ' (active)') : ''}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('用你的 QQ 邮箱或 Gmail 发验证码：在邮箱设置里开启 SMTP 并生成「授权码」，把邮箱和授权码填到这里保存，登录页的「邮箱验证码登录」就会生效。授权码只存在服务器上，不会进代码仓库。', 'Use your QQ Mail or Gmail to send codes: enable SMTP in mail settings, generate an app password / authorization code, and save it here.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('发件邮箱', 'Sender Email')}</span>
                      <input type="text" value={mailSettings.smtpUser} onChange={(e) => setMailSettings({ ...mailSettings, smtpUser: e.target.value })} placeholder="xxxx@qq.com" className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('授权码', 'Authorization Code')}{mailSettings.hasSmtpPass ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input type="password" value={mailSettings.smtpPass} onChange={(e) => setMailSettings({ ...mailSettings, smtpPass: e.target.value })} placeholder={L('邮箱设置里生成的授权码', 'App password from mail settings')} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                  </div>
                  <button type="submit" disabled={savingMailSettings} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingMailSettings ? L('保存中…', 'Saving…') : L('保存邮件验证码设置', 'Save Mail Settings')}
                  </button>
                </form>

                {/* LiveKit Call Service Settings */}
                <form onSubmit={handleSaveLivekitSettings} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('通话服务（LiveKit）', 'Call Service (LiveKit)')}{livekitSettings.configured ? L('（已生效）', ' (active)') : ''}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('填 LiveKit Cloud 项目的 URL、API Key、API Secret 后保存即生效（在 LiveKit Cloud 后台的项目设置里复制这三项）。密钥只存在服务器上，不会进代码仓库，也不会显示在页面上。表单填了以表单为准；表单为空时用服务器环境变量的配置。', 'Paste the URL, API Key and API Secret from your LiveKit Cloud project settings and save to apply. Secrets stay on the server only.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('LiveKit 地址（URL）', 'LiveKit URL')}</span>
                      <input type="text" value={livekitSettings.url} onChange={(e) => setLivekitSettings({ ...livekitSettings, url: e.target.value })} placeholder="wss://xxxx.livekit.cloud" className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1.5">
                        <span className={`text-xs font-medium ${t.subtext}`}>{L('API Key', 'API Key')}{livekitSettings.hasApiKey ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                        <input type="password" value={livekitSettings.apiKey} onChange={(e) => setLivekitSettings({ ...livekitSettings, apiKey: e.target.value })} placeholder="APIxxxxxxxx" className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                      </label>
                      <label className="block space-y-1.5">
                        <span className={`text-xs font-medium ${t.subtext}`}>{L('API Secret', 'API Secret')}{livekitSettings.hasApiSecret ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                        <input type="password" value={livekitSettings.apiSecret} onChange={(e) => setLivekitSettings({ ...livekitSettings, apiSecret: e.target.value })} placeholder={L('LiveKit Cloud 后台的 Secret', 'Secret from LiveKit Cloud')} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                      </label>
                    </div>
                  </div>
                  {livekitUsage ? (
                    <div className={`rounded-lg border px-3 py-2 text-xs ${livekitUsage.level === 'critical' ? 'border-red-500/50 text-red-500' : livekitUsage.level === 'warn' ? 'border-amber-500/50 text-amber-600' : `${t.subtext}`}`}>
                      {L(`本月通话用量估算：已用约 ${livekitUsage.estimatedMinutes} / ${livekitUsage.limitMinutes} 分钟（${livekitUsage.percentUsed}%），共 ${livekitUsage.callCount} 通。${livekitUsage.level === 'critical' ? '已接近免费上限，通话可能被限流！' : livekitUsage.level === 'warn' ? '已接近免费上限，请留意。' : ''}${livekitUsage.note}`,
                        `This month (est.): ${livekitUsage.estimatedMinutes} / ${livekitUsage.limitMinutes} min (${livekitUsage.percentUsed}%), ${livekitUsage.callCount} calls. ${livekitUsage.note}`)}
                    </div>
                  ) : null}
                  <button type="submit" disabled={savingLivekitSettings} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingLivekitSettings ? L('保存中…', 'Saving…') : L('保存通话服务设置', 'Save LiveKit Settings')}
                  </button>
                </form>

                {/* VPS Container Agent Settings */}
                <form onSubmit={handleSaveVpsAgentSettings} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('VPS 容器服务', 'VPS Container Agent')}{vpsAgentSettings.configured ? L('（已生效）', ' (active)') : ''}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('把犹他 VPS 上跑的容器服务接回网站：填 VPS Agent 的地址和密钥后保存即生效（密钥在 VPS 上生成，见操作清单）。密钥只存在服务器上，不会进代码仓库，也不会显示在页面上。表单填了以表单为准；表单为空时用服务器环境变量。VPS 没连通时网站自动回退到轻量模式，不会假装容器可用。', 'Connect the container agent running on the Utah VPS. Secrets stay on the server only.')}
                    </p>
                    {vpsAgentSettings.healthReason ? (
                      <p className={`mt-1 text-xs ${t.muted}`}>{L('连通状态：', 'Status: ')}{vpsAgentSettings.healthReason}</p>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('VPS Agent 地址', 'VPS Agent URL')}</span>
                      <input type="text" value={vpsAgentSettings.url} onChange={(e) => setVpsAgentSettings({ ...vpsAgentSettings, url: e.target.value })} placeholder="http://153.75.84.29:8791" className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('密钥', 'Secret')}{vpsAgentSettings.hasSecret ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input type="password" value={vpsAgentSettings.secret} onChange={(e) => setVpsAgentSettings({ ...vpsAgentSettings, secret: e.target.value })} placeholder={L('VPS 上生成的那串密钥', 'Secret generated on the VPS')} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                  </div>
                  <button type="submit" disabled={savingVpsAgentSettings} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingVpsAgentSettings ? L('保存中…', 'Saving…') : L('保存 VPS 容器服务设置', 'Save VPS Agent Settings')}
                  </button>
                </form>

                {/* GitHub Token Settings */}
                <form onSubmit={handleSaveGithubSettings} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('GitHub 令牌', 'GitHub Token')}{githubSettings.configured ? L('（已生效）', ' (active)') : ''}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('网站 AI 查仓库、写代码（建分支/提交/开 PR）用。只读令牌只能查不能写；要让 AI 能写代码，令牌需要带写入权限：GitHub 网页 → 头像菜单 Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token，只勾选 DI- 这一个仓库，Permissions 里 Contents 和 Pull requests 都选 Read and write，生成后把令牌复制填到下面保存。令牌只存在服务器上，不会进代码仓库，也不会显示在页面上；不要把令牌发到聊天里。AI 写代码只能开 PR，永远不会直接改 main、不会自己合并。', 'Token for the site AI to read the repo and write code (branch/commit/PR). A read-only token can only read; for writing, create a Fine-grained token scoped to the DI- repo only with Contents and Pull requests set to Read and write. Secrets stay on the server only.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('GitHub 令牌', 'GitHub Token')}{githubSettings.hasToken ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input type="password" value={githubSettings.token} onChange={(e) => setGithubSettings({ ...githubSettings, token: e.target.value })} placeholder={L('在 GitHub 生成的那串令牌', 'Token generated on GitHub')} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                  </div>
                  <button type="submit" disabled={savingGithubSettings} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingGithubSettings ? L('保存中…', 'Saving…') : L('保存 GitHub 令牌', 'Save GitHub Token')}
                  </button>
                </form>

                {/* WeChat Official Account Scheduled Publish */}
                <form onSubmit={handleSaveWechatPublish} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('公众号定时发布', 'WeChat Scheduled Publish')}{wechatPublish.configured ? L('（已配置）', ' (configured)') : ''}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('北京时间早7点、晚8点各发一篇。AppID/AppSecret 在微信公众平台 → 设置与开发 → 基本配置里，自己粘进来保存，密钥只存服务器。还须在同一页「IP白名单」加入本服务器出口IP，否则微信拒绝（40164）。', 'Publishes 07:00 & 20:00 Beijing time. Paste AppID/AppSecret from WeChat admin → Settings → Basic config, and add this server IP to the IP whitelist there.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>AppID{wechatPublish.hasAppId ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input value={wechatPublish.appId} onChange={(e) => setWechatPublish({ ...wechatPublish, appId: e.target.value })} placeholder="wx…" className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>AppSecret{wechatPublish.hasAppSecret ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input type="password" value={wechatPublish.appSecret} onChange={(e) => setWechatPublish({ ...wechatPublish, appSecret: e.target.value })} placeholder={L('自己粘贴，不要发聊天', 'Paste it yourself')} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={wechatPublish.enabled} onChange={(e) => setWechatPublish({ ...wechatPublish, enabled: e.target.checked })} />
                      {L('开启定时发布', 'Enable scheduled publish')}{wechatPublish.lastSlot ? ` · ${L('上次', 'last')} ${wechatPublish.lastSlot}` : ''}
                    </label>
                  </div>
                  <button type="submit" disabled={savingWechatPublish} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingWechatPublish ? L('保存中…', 'Saving…') : L('保存公众号设置', 'Save WeChat Settings')}
                  </button>
                </form>

                {/* TMDB Drama Catalog Settings */}
                <form onSubmit={handleSaveTmdbSettings} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('搜剧目录（TMDB）', 'Drama Catalog (TMDB)')}{tmdbSettings.configured ? L('（已生效）', ' (active)') : ''}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('视频中心的「搜剧看片」用 TMDB 的正规数据（海报/简介/选集/演员/正版平台）。在 themoviedb.org 注册免费账号 → 设置 → API 里复制「API 密钥」或「API 读取访问令牌」填进来保存即生效。密钥只存在服务器上，不会进代码仓库，也不会显示在页面上。表单填了以表单为准；表单为空时用服务器环境变量 TMDB_API_KEY。注意：TMDB 免费密钥只供非商用，网站收费使用前需向 TMDB 申请商用许可。', 'Paste your TMDB API key or read access token from themoviedb.org (Settings → API) and save to enable drama search. Secrets stay on the server only. Note: TMDB free keys are for non-commercial use; apply for a commercial license before paid use.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('TMDB API 密钥', 'TMDB API Key')}{tmdbSettings.hasApiKey ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input type="password" value={tmdbSettings.apiKey} onChange={(e) => setTmdbSettings({ ...tmdbSettings, apiKey: e.target.value })} placeholder={L('TMDB 设置 → API 里的密钥', 'Key from TMDB Settings → API')} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                  </div>
                  <button type="submit" disabled={savingTmdbSettings} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingTmdbSettings ? L('保存中…', 'Saving…') : L('保存搜剧目录设置', 'Save TMDB Settings')}
                  </button>
                </form>

                {/* OMDb Ratings Settings */}
                <form onSubmit={handleSaveOmdbSettings} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('OMDb 评分', 'OMDb Ratings')}{omdbSettings.configured ? L('（已生效）', ' (active)') : ''}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('影片详情里补 IMDb、烂番茄、Metacritic 评分用。在 omdbapi.com/apikey.aspx 选 FREE 免费版，用邮箱注册后密钥会发到邮箱，填进来保存即生效。密钥只存在服务器上，不会进代码仓库，也不会显示在页面上。表单填了以表单为准；表单为空时用服务器环境变量 OMDB_API_KEY。', 'Adds IMDb / Rotten Tomatoes / Metacritic ratings to title details. Register a FREE key at omdbapi.com/apikey.aspx and paste it here. Secrets stay on the server only.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('OMDb API 密钥', 'OMDb API Key')}{omdbSettings.hasApiKey ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input type="password" value={omdbSettings.apiKey} onChange={(e) => setOmdbSettings({ ...omdbSettings, apiKey: e.target.value })} placeholder={L('OMDb 邮件里收到的密钥', 'Key from your OMDb email')} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                  </div>
                  <button type="submit" disabled={savingOmdbSettings} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingOmdbSettings ? L('保存中…', 'Saving…') : L('保存 OMDb 评分设置', 'Save OMDb Settings')}
                  </button>
                </form>

                {/* NASA FIRMS Fire Hotspots Settings */}
                <form onSubmit={handleSaveFirmsSettings} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('火灾热点（NASA FIRMS）', 'Fire Hotspots (NASA FIRMS)')}{firmsSettings.configured ? L('（已生效）', ' (active)') : ''}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('AI 中心「查火灾热点」用 NASA 卫星火点数据，需要一个免费 MAP_KEY：在 firms.modaps.eosdis.nasa.gov/api/map_key/ 用邮箱注册即发（无审批），把钥匙填进来保存即生效。密钥只存在服务器上，不会进代码仓库，也不会显示在页面上。表单填了以表单为准；表单为空时用服务器环境变量 ONE_FIRMS_MAP_KEY。不填则该工具会如实说未配置。', 'The fire-hotspots tool uses NASA FIRMS satellite data and needs a free MAP_KEY: register with your email at firms.modaps.eosdis.nasa.gov/api/map_key/ and paste it here. Secrets stay on the server only.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('FIRMS MAP_KEY', 'FIRMS MAP_KEY')}{firmsSettings.hasMapKey ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input type="password" value={firmsSettings.mapKey} onChange={(e) => setFirmsSettings({ ...firmsSettings, mapKey: e.target.value })} placeholder={L('NASA FIRMS 邮件里收到的钥匙', 'Key from your NASA FIRMS email')} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                  </div>
                  <button type="submit" disabled={savingFirmsSettings} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingFirmsSettings ? L('保存中…', 'Saving…') : L('保存火灾热点设置', 'Save FIRMS Settings')}
                  </button>
                </form>

                {/* Cloudflare Image Generation Settings */}
                <form onSubmit={handleSaveCloudflareImageSettings} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('生图服务（Cloudflare）', 'Image Service (Cloudflare)')}{cloudflareImageSettings.configured ? L('（已生效）', ' (active)') : ''}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('可选。注册 Cloudflare 免费账号后，在后台创建 API Token（需 Workers AI 权限），把 Token 和 Account ID 填进来保存即生效，AI 生成图片文件会优先用它（免费额度约每天一百多张）。不填也没关系：会走免密钥的免费生图节点，只是慢一些。密钥只存在服务器上，不会进代码仓库，也不会显示在页面上。表单填了以表单为准；表单为空时用服务器环境变量的配置。', 'Optional. Paste a Cloudflare API Token (Workers AI permission) and Account ID to enable fast image generation. Without it, the free no-key image node is used instead. Secrets stay on the server only.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('API Token', 'API Token')}{cloudflareImageSettings.hasApiToken ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input type="password" value={cloudflareImageSettings.apiToken} onChange={(e) => setCloudflareImageSettings({ ...cloudflareImageSettings, apiToken: e.target.value })} placeholder={L('Cloudflare 后台创建的 Token', 'Token from Cloudflare dashboard')} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('Account ID', 'Account ID')}{cloudflareImageSettings.hasAccountId ? L('（已保存，留空不改）', ' (saved)') : ''}</span>
                      <input type="password" value={cloudflareImageSettings.accountId} onChange={(e) => setCloudflareImageSettings({ ...cloudflareImageSettings, accountId: e.target.value })} placeholder={L('Cloudflare 账号 ID', 'Cloudflare Account ID')} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                  </div>
                  <button type="submit" disabled={savingCloudflareImageSettings} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingCloudflareImageSettings ? L('保存中…', 'Saving…') : L('保存生图服务设置', 'Save Image Settings')}
                  </button>
                </form>

                {/* Boss Login Identifier Settings */}
                <form onSubmit={handleSaveBossLoginSettings} className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>{L('Boss 登录标识', 'Boss Login Identifier')}{bossLoginSettings.configured ? L('（已生效）', ' (active)') : ''}</div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('你登录 Boss 后台时用的账号和邮箱，只存在服务器上，不会进代码仓库。改完后下次登录要用新的账号/邮箱，密码不变，你现在的登录不受影响。旧标识曾出现在公开代码里，建议换一个全新的。留空不改。', 'The account and email you sign in with. Stored on the server only. After changing, sign in with the new values next time; your password and current session are unaffected. Leave blank to keep.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('登录账号', 'Login Account')}{bossLoginSettings.hasAccountId ? L(`（当前 ${bossLoginSettings.accountIdMasked}，留空不改）`, ` (current ${bossLoginSettings.accountIdMasked})`) : ''}</span>
                      <input type="text" value={bossLoginSettings.accountId} onChange={(e) => setBossLoginSettings({ ...bossLoginSettings, accountId: e.target.value })} placeholder={L('新的登录账号', 'New login account')} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('登录邮箱', 'Login Email')}{bossLoginSettings.hasEmail ? L(`（当前 ${bossLoginSettings.emailMasked}，留空不改）`, ` (current ${bossLoginSettings.emailMasked})`) : ''}</span>
                      <input type="text" value={bossLoginSettings.email} onChange={(e) => setBossLoginSettings({ ...bossLoginSettings, email: e.target.value })} placeholder={L('新的登录邮箱', 'New login email')} className={`h-10 w-full rounded-lg border px-3 text-xs font-mono outline-none ${t.input}`} />
                    </label>
                  </div>
                  <button type="submit" disabled={savingBossLoginSettings} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                    {savingBossLoginSettings ? L('保存中…', 'Saving…') : L('保存 Boss 登录标识', 'Save Boss Login Identifier')}
                  </button>
                </form>

                {/* Batch Mint Form */}
                <form
                  onSubmit={handleCreateKeys}
                  className={`grid grid-cols-1 gap-3 ${t.card} p-4 sm:grid-cols-12 sm:items-end`}
                >
                  <label className="block space-y-1.5 sm:col-span-3">
                    <span className={`text-xs font-medium ${t.subtext}`}>{L('有效时长', 'Duration')}</span>
                    <select
                      value={keyDuration}
                      onChange={(e) => setKeyDuration(e.target.value as AccessKeyDuration)}
                      className={`h-10 w-full rounded-lg border px-3 text-xs outline-none ${t.input}`}
                    >
                      {KEY_DURATION_OPTIONS.map((d) => (
                        <option key={d.id} value={d.id}>
                          {isZh ? d.labelZh : d.labelEn}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1.5 sm:col-span-2">
                    <span className={`text-xs font-medium ${t.subtext}`}>{L('生成数量 (1-20)', 'Quantity')}</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={keyCount}
                      onChange={(e) => setKeyCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                      className={`h-10 w-full rounded-lg border px-3 text-xs font-mono tabular-nums outline-none ${t.input}`}
                    />
                  </label>

                  <label className="block space-y-1.5 sm:col-span-4">
                    <span className={`text-xs font-medium ${t.subtext}`}>{L('备注 / 使用人（选填）', 'Note / Recipient')}</span>
                    <input
                      type="text"
                      maxLength={50}
                      value={keyNote}
                      onChange={(e) => setKeyNote(e.target.value)}
                      placeholder={L('例如：内部成员 / 渠道批次 A', 'e.g. VIP Cohort A')}
                      className={`h-10 w-full rounded-lg border px-3 text-xs outline-none ${t.input}`}
                    />
                  </label>

                  <div className="sm:col-span-3">
                    <button
                      type="submit"
                      disabled={creatingKey}
                      className={`inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg px-4 text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap ${t.primaryBtn}`}
                    >
                      {creatingKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                      <span>{L('立即签发钥匙码', 'Mint Keys')}</span>
                    </button>
                  </div>
                </form>

                {/* Key Applications from unlock page */}
                <div className={`${t.card} space-y-3 p-4`}>
                  <div>
                    <div className={`text-sm font-semibold ${t.heading}`}>
                      {L('钥匙码申请（解锁页访客提交）', 'Key Applications')}
                      {keyApplications.filter((a) => a.status === 'pending' || a.status === 'paid').length > 0 && (
                        <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-600">
                          {L('待处理', 'Pending')} {keyApplications.filter((a) => a.status === 'pending' || a.status === 'paid').length}
                        </span>
                      )}
                    </div>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('访客在解锁页填邮箱+选时长提交申请。你确认收到付款后点「确认开通」，系统自动生成钥匙码，申请人凭邮箱+申请编号在解锁页领取（邮件服务配好时也会自动发邮件）。', 'Visitors apply with email + duration. Confirm payment here to auto-generate a key; applicants claim it with email + application number.')}
                    </p>
                  </div>
                  <form onSubmit={handleSavePrice6m} className="flex items-end gap-2">
                    <label className="block space-y-1.5 flex-1 max-w-[260px]">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('6 个月价格（留空 = 待定，不可选）', '6-month price (empty = TBD)')}</span>
                      <input type="text" value={price6mInput} onChange={(e) => setPrice6mInput(e.target.value)} placeholder="¥120" className={`h-10 w-full rounded-lg border px-3 text-xs outline-none ${t.input}`} />
                    </label>
                    <button type="submit" disabled={savingPrice6m} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                      {savingPrice6m ? L('保存中…', 'Saving…') : L('保存价格', 'Save Price')}
                    </button>
                  </form>
                  <div className="flex flex-wrap gap-4">
                    {([
                      { kind: 'wechat' as const, label: L('微信收款码', 'WeChat QR'), src: payQrs.wechat },
                      { kind: 'alipay' as const, label: L('支付宝收款码', 'Alipay QR'), src: payQrs.alipay },
                    ]).map((slot) => (
                      <div key={slot.kind} className="space-y-1.5">
                        <div className={`text-xs font-medium ${t.subtext}`}>{slot.label}</div>
                        {slot.src ? (
                          <img src={slot.src} alt={slot.label} className="w-24 h-24 rounded-lg border bg-white object-contain" />
                        ) : (
                          <div className={`w-24 h-24 rounded-lg border border-dashed flex items-center justify-center text-[11px] ${t.muted}`}>{L('未上传', 'Empty')}</div>
                        )}
                        <label className={`inline-flex h-8 cursor-pointer items-center rounded-lg px-3 text-[11px] font-semibold transition ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                          {uploadingQr === slot.kind ? L('上传中…', 'Uploading…') : L('上传/更换图片', 'Upload image')}
                          <input type="file" accept="image/*" className="hidden" onChange={(e) => { void handleUploadQr(slot.kind, e.target.files?.[0] || null); e.target.value = ''; }} />
                        </label>
                      </div>
                    ))}
                    <p className={`w-full text-[11px] ${t.muted}`}>{L('收款码目前不在申请页展示（先走加微信线下付款）；槽位保留，以后要用时在这里上传。', 'Payment QRs are not shown on the apply page for now (offline WeChat payment first).')}</p>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="space-y-1.5">
                        <div className={`text-xs font-medium ${t.subtext}`}>{L('微信加好友二维码（申请页展示）', 'WeChat QR (shown on apply page)')}</div>
                        {wechatContact.qr ? (
                          <img src={wechatContact.qr} alt={L('微信加好友二维码', 'WeChat QR')} className="w-24 h-24 rounded-lg border bg-white object-contain p-1" />
                        ) : (
                          <div className={`w-24 h-24 rounded-lg border border-dashed flex items-center justify-center text-[11px] ${t.muted}`}>{L('未上传', 'Empty')}</div>
                        )}
                        <label className={`inline-flex h-8 cursor-pointer items-center rounded-lg px-3 text-[11px] font-semibold transition ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                          {savingWechatContact ? L('保存中…', 'Saving…') : L('上传/更换二维码', 'Upload QR')}
                          <input type="file" accept="image/*" className="hidden" onChange={(e) => { void handleUploadWechatQr(e.target.files?.[0] || null); e.target.value = ''; }} />
                        </label>
                      </div>
                      <form onSubmit={(e) => { e.preventDefault(); void handleSaveWechatContact({ wechatId: wechatIdInput }); }} className="flex items-end gap-2">
                        <label className="block space-y-1.5 max-w-[240px]">
                          <span className={`text-xs font-medium ${t.subtext}`}>{L('微信号（申请页展示）', 'WeChat ID')}</span>
                          <input type="text" value={wechatIdInput} onChange={(e) => setWechatIdInput(e.target.value)} placeholder={L('填你的微信号', 'Your WeChat ID')} className={`h-10 w-full rounded-lg border px-3 text-xs outline-none ${t.input}`} />
                        </label>
                        <button type="submit" disabled={savingWechatContact} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                          {L('保存微信号', 'Save')}
                        </button>
                      </form>
                    </div>
                    <p className={`text-[11px] ${t.muted}`}>{L('申请人选好时长后会看到你的微信，加好友线下付款，你在微信里发钥匙码（或在下方申请列表点确认开通，申请人凭邮箱+编号领取）。没填时申请页显示「微信号待公布」。', 'Applicants see your WeChat after applying and pay offline.')}</p>
                  </div>
                  <form onSubmit={handleSavePayNotify} className="space-y-1.5">
                    <div className="flex items-end gap-2">
                      <label className="block space-y-1.5 flex-1 max-w-[320px]">
                        <span className={`text-xs font-medium ${t.subtext}`}>
                          {L('自动到账回调密钥（易支付/V免签）', 'Auto-pay notify key')}
                          {payNotifyConfigured && <span className="ml-2 text-emerald-600">{L('已配置', 'Configured')}</span>}
                        </span>
                        <input type="password" value={payNotifyKeyInput} onChange={(e) => setPayNotifyKeyInput(e.target.value)} placeholder={payNotifyConfigured ? L('已配置，留空保存则停用', 'Configured; save empty to disable') : L('填入回调验签密钥', 'Enter notify key')} className={`h-10 w-full rounded-lg border px-3 text-xs outline-none ${t.input}`} />
                      </label>
                      <button type="submit" disabled={savingPayNotify} className={`h-10 rounded-lg px-4 text-xs font-semibold transition disabled:opacity-50 ${t.primaryBtn || 'bg-sky-600 text-white hover:bg-sky-500'}`}>
                        {savingPayNotify ? L('保存中…', 'Saving…') : L('保存密钥', 'Save Key')}
                      </button>
                    </div>
                    <p className={`text-[11px] ${t.muted}`}>{L('回调地址：/api/payments/notify（兼容易支付与 V免签协议）。配置后到账自动发码；没配置时走上面的人工确认。个人码本身没有回调，还需配合到账监听端或支付平台使用。', 'Notify URL: /api/payments/notify (Epay/Vmq compatible).')}</p>
                  </form>
                  {keyApplications.length === 0 ? (
                    <p className={`text-xs ${t.muted}`}>{L('暂无申请。', 'No applications yet.')}</p>
                  ) : (
                    <div className="space-y-2">
                      {keyApplications.slice(0, 30).map((a) => (
                        <div key={a.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border px-3 py-2 text-xs ${t.filterGroup}`}>
                          <span className="font-mono font-semibold">{a.claimCode}</span>
                          <span className="break-all">{a.email}</span>
                          <span>{KEY_DURATION_OPTIONS.find((d) => d.id === a.duration)?.labelZh || a.duration}</span>
                          <span className="font-semibold">{a.amount}</span>
                          <span className={t.muted}>{formatDateTime(a.createdAt)}</span>
                          {a.paymentNote && <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-600">{a.paymentNote}</span>}
                          {a.status === 'paid' && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-600">{L('已付款待确认', 'Paid, awaiting confirmation')}</span>}
                          {a.status === 'pending' || a.status === 'paid' ? (
                            <span className="ml-auto inline-flex gap-1.5">
                              <button type="button" disabled={decidingAppId === a.id} onClick={() => void handleDecideApplication(a.id, 'approve')} className="rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50 cursor-pointer">
                                {decidingAppId === a.id ? '…' : L('确认开通', 'Approve')}
                              </button>
                              <button type="button" disabled={decidingAppId === a.id} onClick={() => void handleDecideApplication(a.id, 'reject')} className="rounded-md bg-rose-600/90 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50 cursor-pointer">
                                {L('拒绝', 'Reject')}
                              </button>
                            </span>
                          ) : a.status === 'approved' ? (
                            <span className="ml-auto inline-flex items-center gap-2">
                              <span className="text-emerald-600 font-medium">{L('已开通', 'Approved')}</span>
                              {a.keyCode && (
                                <button type="button" onClick={() => void copyText(a.keyCode, a.id)} className="font-mono text-[11px] underline underline-offset-2 cursor-pointer">
                                  {copiedId === a.id ? L('已复制', 'Copied') : a.keyCode}
                                </button>
                              )}
                            </span>
                          ) : (
                            <span className="ml-auto text-rose-500 font-medium">{L('已拒绝', 'Rejected')}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Status Filter Segmented Controls */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className={`inline-flex items-center gap-1 rounded-lg border p-1 text-xs ${t.filterGroup}`}>
                    {[
                      { id: 'all', label: L('全部', 'All') },
                      { id: 'unused', label: L('未激活', 'Unused') },
                      { id: 'active', label: L('使用中', 'Active') },
                      { id: 'expired', label: L('已到期', 'Expired') },
                      { id: 'revoked', label: L('已停用', 'Revoked') },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setKeyFilter(f.id as any)}
                        className={`rounded-md px-3 py-1.5 font-medium transition cursor-pointer whitespace-nowrap ${
                          keyFilter === f.id ? t.filterActive : t.filterIdle
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <div className={`text-xs font-mono tabular-nums ${t.muted}`}>
                    {L('显示', 'Showing')} {filteredKeys.length} / {keys.length}
                  </div>
                </div>

                {/* High-Density Keys Table */}
                <div className={`overflow-x-auto ${t.card}`}>
                  <table className="w-full text-left text-xs">
                    <thead className={t.thead}>
                      <tr>
                        <th className="px-4 py-3 font-medium">{L('钥匙码', 'Access Key')}</th>
                        <th className="px-4 py-3 font-medium">{L('状态', 'Status')}</th>
                        <th className="px-4 py-3 font-medium">{L('时长 / 备注', 'Duration / Note')}</th>
                        <th className="px-4 py-3 font-medium">{L('绑定成员', 'Bound Member')}</th>
                        <th className="px-4 py-3 font-medium">{L('到期时间', 'Expires At')}</th>
                        <th className="px-4 py-3 text-right font-medium">{L('操作', 'Actions')}</th>
                      </tr>
                    </thead>
                    <tbody className={t.tbody}>
                      {filteredKeys.length === 0 ? (
                        <tr>
                          <td colSpan={6} className={`px-4 py-10 text-center ${t.muted}`}>
                            {L('当前筛选条件下暂无钥匙码记录。', 'No access keys match this filter.')}
                          </td>
                        </tr>
                      ) : (
                        filteredKeys.map((k) => {
                          const statusLabel =
                            k.status === 'active'
                              ? L('使用中', 'Active')
                              : k.status === 'unused'
                                ? L('未激活', 'Unused')
                                : k.status === 'expired'
                                  ? L('已到期', 'Expired')
                                  : L('已停用', 'Revoked');
                          const statusColor =
                            k.status === 'active'
                              ? t.emeraldText
                              : k.status === 'unused'
                                ? t.accentText
                                : k.status === 'expired'
                                  ? t.muted
                                  : t.roseText;

                          return (
                            <tr key={k.id} className={t.rowHover}>
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-2">
                                  <code className={`font-mono text-xs font-medium tabular-nums ${t.heading}`}>{k.code}</code>
                                  <button
                                    type="button"
                                    onClick={() => void copyText(k.code, k.id)}
                                    title={L('复制钥匙码', 'Copy key')}
                                    className={`rounded p-1 cursor-pointer ${
                                      isLight
                                        ? 'text-slate-400 hover:bg-slate-100 hover:text-slate-900'
                                        : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                                    }`}
                                  >
                                    {copiedId === k.id ? <Check className={`h-3.5 w-3.5 ${t.emeraldText}`} /> : <Copy className="h-3.5 w-3.5" />}
                                  </button>
                                </div>
                              </td>
                              <td className={`px-4 py-3 font-medium whitespace-nowrap ${statusColor}`}>
                                <div>{statusLabel}</div>
                                {(k.deviceSwitchCount || 0) > 0 && (
                                  <div className={`text-[10px] font-normal ${k.deviceLockedAt ? t.roseText : t.amberText}`}>
                                    {k.deviceLockedAt ? L('设备已锁定', 'Device locked') : L(`设备切换 ${k.deviceSwitchCount} 次`, `${k.deviceSwitchCount} device switches`)}
                                  </div>
                                )}
                              </td>
                              <td className={`px-4 py-3 ${t.subtext}`}>
                                <span className="tabular-nums">{k.durationLabel}</span>
                                {k.note && <span className={t.muted}> · {k.note}</span>}
                              </td>
                              <td className={`px-4 py-3 ${t.subtext}`}>
                                <div className="flex items-center gap-1.5">
                                  {k.boundMemberNumber && (
                                    <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${isLight ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-amber-400/30 bg-amber-500/15 text-amber-200'}`}>
                                      {k.boundMemberNumber}
                                    </span>
                                  )}
                                  <span>{k.boundDisplayName || k.boundUserId || <span className={t.muted}>—</span>}</span>
                                </div>
                                {k.boundDeviceId && <div className={`mt-0.5 text-[10px] font-mono ${t.muted}`}>{k.boundDeviceId.slice(0, 12)}…</div>}
                              </td>
                              <td className={`px-4 py-3 font-mono tabular-nums whitespace-nowrap ${t.subtext}`}>
                                {k.expiresAt ? formatDateTime(k.expiresAt) : L('首次解锁起算', 'On first unlock')}
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => void handleExtendKey(k.id, '1m')}
                                    className={`rounded border px-2 py-1 text-[11px] cursor-pointer whitespace-nowrap transition ${t.rowBtn}`}
                                  >
                                    +1月
                                  </button>
                                  {k.status !== 'revoked' && (
                                    <button
                                      type="button"
                                      onClick={() => void handleRevokeKey(k.id)}
                                      className={`rounded border px-2 py-1 text-[11px] cursor-pointer whitespace-nowrap transition ${t.dangerRowBtn}`}
                                    >
                                      {L('停用', 'Revoke')}
                                    </button>
                                  )}
                                  {confirmDeleteKeyId === k.id ? (
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteKey(k.id)}
                                      className={`rounded border px-2 py-1 text-[11px] cursor-pointer whitespace-nowrap ${
                                        isLight
                                          ? 'border-rose-300 bg-rose-50 text-rose-700'
                                          : 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                                      }`}
                                    >
                                      {L('确认删除', 'Confirm')}
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteKeyId(k.id)}
                                      aria-label="Delete key"
                                      className={`rounded p-1 cursor-pointer ${
                                        isLight
                                          ? 'text-slate-400 hover:bg-rose-50 hover:text-rose-700'
                                          : 'text-slate-400 hover:bg-rose-500/15 hover:text-rose-300'
                                      }`}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ============================================================ */}
            {/* 3. USERS & ACTIVE SESSIONS                                   */}
            {/* ============================================================ */}
            {section === 'users' && (
              <div className="space-y-6">
                <div className={t.sectionDivider}>
                  <h1 className={`text-xl font-semibold tracking-tight ${t.heading}`}>
                    {L('成员账号与会话治理', 'Users & Session Governance')}
                  </h1>
                  <p className={`mt-1 text-xs ${t.muted}`}>
                    {L('管理全部普通成员与 Boss 主账号，支持即时限制/停用、配额升级及强退在线会话。', 'Inspect member accounts, toggle status, upgrade AI tiers, and terminate active sessions.')}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="relative w-full max-w-sm">
                    <Search className={`pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${t.muted}`} />
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder={L('搜索昵称 / Earth ID / 钥匙码…', 'Search display name, Earth ID, key…')}
                      className={`h-10 w-full rounded-lg border pl-9 pr-3 text-xs outline-none ${t.searchInput}`}
                    />
                  </div>

                  <div className={`inline-flex items-center gap-1 rounded-lg border p-1 text-xs ${t.filterGroup}`}>
                    {[
                      { id: 'all', label: L('全部', 'All') },
                      { id: 'online', label: L('在线', 'Online') },
                      { id: 'restricted', label: L('受限', 'Restricted') },
                      { id: 'suspended', label: L('已封禁', 'Suspended') },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setUserFilter(f.id as any)}
                        className={`rounded-md px-3 py-1.5 font-medium cursor-pointer whitespace-nowrap ${
                          userFilter === f.id ? t.filterActive : t.filterIdle
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className={`overflow-x-auto ${t.card}`}>
                  <table className="w-full text-left text-xs">
                    <thead className={t.thead}>
                      <tr>
                        <th className="px-4 py-3 font-medium">{L('成员信息', 'Member')}</th>
                        <th className="px-4 py-3 font-medium">{L('身份 / 钥匙码', 'Role / Key')}</th>
                        <th className="px-4 py-3 font-medium">{L('会话状态', 'Sessions')}</th>
                        <th className="px-4 py-3 font-medium">{L('AI 配额等级', 'AI Tier')}</th>
                        <th className="px-4 py-3 font-medium">{L('账号状态', 'Status')}</th>
                        <th className="px-4 py-3 text-right font-medium">{L('操作', 'Controls')}</th>
                      </tr>
                    </thead>
                    <tbody className={t.tbody}>
                      {filteredUsers.length === 0 ? (
                        <tr>
                          <td colSpan={6} className={`px-4 py-10 text-center ${t.muted}`}>
                            {L('未找到匹配的成员账号。', 'No accounts match the current filter.')}
                          </td>
                        </tr>
                      ) : (
                        filteredUsers.map((u) => {
                          const busy = busyUserId === u.id;
                          return (
                            <tr key={u.id} className={t.rowHover}>
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-2">
                                  <span className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${u.isBoss ? (isLight ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-amber-400/40 bg-amber-500/15 text-amber-200') : (isLight ? 'border-slate-200 bg-slate-100 text-slate-700' : 'border-slate-700 bg-slate-800 text-slate-200')}`}>
                                    {u.memberNumber || u.earthId || (u.isBoss ? 'BOSS' : '—')}
                                  </span>
                                  <span className={`font-medium ${t.heading}`}>{u.displayName || u.username}</span>
                                </div>
                                <div className={`mt-0.5 text-[11px] font-mono tabular-nums ${t.muted}`}>
                                  {u.isBoss ? 'BOSS' : `NO. ${u.memberNumber || u.earthId || u.id}`}
                                  {!u.isBoss && u.email ? ` · ${u.email}` : ''}
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                {u.isBoss ? (
                                  <span className={`font-semibold ${t.accentText}`}>{L('Boss 主账号', 'Boss')}</span>
                                ) : (
                                  <div className={`font-mono text-[11px] tabular-nums ${t.subtext}`}>
                                    {u.accessKeyCode || u.role || 'member'}
                                  </div>
                                )}
                                {u.accessExpiresAt && (
                                  <div className={`text-[11px] tabular-nums ${t.muted}`}>
                                    {new Date(u.accessExpiresAt).getFullYear() >= 9999
                                      ? L('永久账号', 'Permanent')
                                      : `${L('到期 ', 'Exp ')}${formatDateTime(u.accessExpiresAt)}`}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3 font-mono tabular-nums">
                                <span className={u.isOnline ? t.emeraldText : t.muted}>
                                  {u.isOnline ? L('在线', 'Online') : L('离线', 'Offline')}
                                </span>
                                <span className={t.muted}> · {u.activeSessions || 0}</span>
                              </td>
                              <td className="px-4 py-3">
                                {u.isBoss ? (
                                  <span className={`font-mono ${t.accentText}`}>admin</span>
                                ) : (
                                  <select
                                    disabled={busy}
                                    value={u.aiTier || 'free'}
                                    onChange={(e) =>
                                      void handleUpdateUser(u.id, { aiTier: e.target.value as 'free' | 'pro' })
                                    }
                                    className={`rounded border px-2 py-1 text-[11px] outline-none ${t.selectCompact}`}
                                  >
                                    <option value="free">free</option>
                                    <option value="pro">pro</option>
                                  </select>
                                )}
                              </td>
                              <td className="px-4 py-3">
                                {u.isBoss ? (
                                  <span className={`font-medium ${t.emeraldText}`}>{L('正常 (受保护)', 'Active (Protected)')}</span>
                                ) : (
                                  <select
                                    disabled={busy}
                                    value={u.accountStatus || 'active'}
                                    onChange={(e) =>
                                      void handleUpdateUser(u.id, {
                                        accountStatus: e.target.value as AccountStatus,
                                      })
                                    }
                                    className={`rounded border px-2 py-1 text-[11px] outline-none ${t.selectCompact}`}
                                  >
                                    <option value="active">{L('正常 (active)', 'active')}</option>
                                    <option value="restricted">{L('受限 (restricted)', 'restricted')}</option>
                                    <option value="suspended">{L('封禁 (suspended)', 'suspended')}</option>
                                  </select>
                                )}
                              </td>
                              <td className="px-4 py-3 text-right">
                                {!u.isBoss && (
                                  <button
                                    type="button"
                                    disabled={busy || (u.activeSessions || 0) === 0}
                                    onClick={() => void handleTerminateSessions(u.id)}
                                    className={`rounded border px-2.5 py-1 text-[11px] disabled:opacity-40 cursor-pointer whitespace-nowrap transition ${t.dangerRowBtn}`}
                                  >
                                    {L('强退会话', 'Kick Sessions')}
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ============================================================ */}
            {/* 4. AI GOVERNANCE & SELF-EVOLUTION STUDIO                     */}
            {/* ============================================================ */}
            {section === 'ai' && (
              <div className="space-y-6">
                <div className={t.sectionDivider}>
                  <h1 className={`text-xl font-semibold tracking-tight ${t.heading}`}>
                    {L('Boss AI 全域中控与自我进化', 'Boss AI Control Plane & Self-Evolution')}
                  </h1>
                  <p className={`mt-1 text-xs ${t.muted}`}>
                    {L('精准掌控图书馆 AI、语言中心 AI、悬浮 AI 与全域真情实感语音引擎，以及多模型路由密钥库与 AI 自主代码进化。', 'Control Library AI, Language Center AI, Floating Companion AI, Expressive Human Voice, routing policies, and self-development.')}
                  </p>
                </div>
                <BossAiModulesPanel
                  isZh={isZh}
                  isLight={isLight}
                  onNotice={(kind, text) => flashBanner(kind, text)}
                />
                <OneAiAdminConsole isZh={isZh} embedded initialTab="overview" />
              </div>
            )}

            {section === 'interpreter' && (
              <BossInterpreterObservabilityPanel isZh={isZh} isLight={isLight} />
            )}

            {/* ============================================================ */}
            {/* 5. COMMUNICATIONS & SYSTEM BROADCAST                         */}
            {/* ============================================================ */}
            {section === 'comms' && (
              <div className="space-y-6">
                <div className={t.sectionDivider}>
                  <h1 className={`text-xl font-semibold tracking-tight ${t.heading}`}>
                    {L('通讯监测与全域系统广播', 'Communications & System Broadcast')}
                  </h1>
                  <p className={`mt-1 text-xs ${t.muted}`}>
                    {L('实时查看 WebSocket 消息总线、音视频通道能力，并向全体活跃成员下发系统通知。', 'Inspect real-time WebSocket metrics, call capabilities, and broadcast system announcements.')}
                  </p>
                </div>

                {/* Live WS & Call Summary */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className={`${t.card} p-4`}>
                    <div className={`text-xs ${t.muted}`}>{L('在线 Socket / 用户', 'Online WS Clients')}</div>
                    <div className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${t.heading}`}>
                      {commsOverview?.onlineUserIds?.length ?? 0}
                    </div>
                  </div>
                  <div className={`${t.card} p-4`}>
                    <div className={`text-xs ${t.muted}`}>{L('累计消息数 / 会话数', 'Messages / Conversations')}</div>
                    <div className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${t.heading}`}>
                      {commsOverview?.totalMessages ?? 0}
                      <span className={`ml-2 text-sm font-normal ${t.muted}`}>
                        / {commsOverview?.totalConversations ?? 0}
                      </span>
                    </div>
                  </div>
                  <div className={`${t.card} p-4`}>
                    <div className={`text-xs ${t.muted}`}>{L('HD 通话媒体引擎', 'Call Media Engine')}</div>
                    <div className={`mt-2 font-mono text-sm font-medium ${t.emeraldText}`}>
                      {commsOverview?.callCapabilities?.provider || 'webrtc-mesh / livekit'}
                    </div>
                  </div>
                </div>

                {/* Global Broadcast Form */}
                <form
                  onSubmit={handleSendBroadcast}
                  className={`space-y-4 ${t.card} p-5`}
                >
                  <h2 className={`text-sm font-semibold ${t.heading}`}>{L('发布全域系统广播', 'Send Global System Broadcast')}</h2>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('公告标题', 'Announcement Title')}</span>
                      <input
                        type="text"
                        maxLength={80}
                        value={broadcastTitle}
                        onChange={(e) => setBroadcastTitle(e.target.value)}
                        className={`h-10 w-full rounded-lg border px-3 text-xs outline-none ${t.input}`}
                      />
                    </label>
                    <label className={`flex items-center gap-2.5 pt-6 text-xs cursor-pointer ${t.subtext}`}>
                      <input
                        type="checkbox"
                        checked={broadcastGlobal}
                        onChange={(e) => setBroadcastGlobal(e.target.checked)}
                        className="h-4 w-4 rounded accent-amber-500"
                      />
                      <span>{L('同时实时推送消息至 Global Lounge 公共频道', 'Also post in Global Lounge real-time channel')}</span>
                    </label>
                  </div>

                  <label className="block space-y-1.5">
                    <span className={`text-xs font-medium ${t.subtext}`}>{L('公告正文', 'Message Content')}</span>
                    <textarea
                      rows={3}
                      maxLength={500}
                      value={broadcastBody}
                      onChange={(e) => setBroadcastBody(e.target.value)}
                      placeholder={L('输入将要推送到全体成员端内通知栏与通讯中心的正文内容…', 'Enter announcement message to broadcast…')}
                      className={`w-full rounded-lg border p-3 text-xs outline-none ${t.input}`}
                    />
                  </label>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={sendingBroadcast || !broadcastBody.trim()}
                      className={`inline-flex h-10 items-center gap-2 rounded-lg px-4 text-xs font-semibold transition cursor-pointer disabled:opacity-45 ${t.primaryBtn}`}
                    >
                      {sendingBroadcast ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                      <span>{L('立即推送广播', 'Send Broadcast')}</span>
                    </button>
                  </div>
                </form>

                {/* Conversation Channels Directory */}
                <div className={`overflow-x-auto ${t.card}`}>
                  <table className="w-full text-left text-xs">
                    <thead className={t.thead}>
                      <tr>
                        <th className="px-4 py-3 font-medium">{L('会话名称', 'Conversation')}</th>
                        <th className="px-4 py-3 font-medium">{L('类型', 'Type')}</th>
                        <th className="px-4 py-3 font-medium text-right">{L('参与人数', 'Participants')}</th>
                        <th className="px-4 py-3 font-medium text-right">{L('消息数', 'Messages')}</th>
                        <th className="px-4 py-3 font-medium text-right">{L('最近活跃', 'Last Activity')}</th>
                      </tr>
                    </thead>
                    <tbody className={t.tbody}>
                      {(commsOverview?.conversations || []).map((c: any) => (
                        <tr key={c.id} className={t.rowHover}>
                          <td className={`px-4 py-3 font-medium ${t.heading}`}>{c.name || c.id}</td>
                          <td className={`px-4 py-3 font-mono ${t.muted}`}>{c.type}</td>
                          <td className={`px-4 py-3 text-right font-mono tabular-nums ${t.subtext}`}>{c.participantsCount}</td>
                          <td className={`px-4 py-3 text-right font-mono tabular-nums ${t.subtext}`}>{c.messagesCount}</td>
                          <td className={`px-4 py-3 text-right font-mono tabular-nums ${t.muted}`}>{formatDateTime(c.lastMessageAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ============================================================ */}
            {/* 6. CONTENT & LIBRARY GOVERNANCE                              */}
            {/* ============================================================ */}
            {section === 'content' && (
              <div className="space-y-6">
                <div className={t.sectionDivider}>
                  <h1 className={`text-xl font-semibold tracking-tight ${t.heading}`}>
                    {L('书库藏书与广场内容治理', 'Library & Community Moderation')}
                  </h1>
                  <p className={`mt-1 text-xs ${t.muted}`}>
                    {L('检索、审核并清理用户导入的书籍文档及广场发布内容。', 'Inspect and moderate uploaded books, catalog entries, and community posts.')}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className={`inline-flex items-center gap-1 rounded-lg border p-1 text-xs ${t.filterGroup}`}>
                    <button
                      type="button"
                      onClick={() => setContentTab('books')}
                      className={`rounded-md px-3 py-1.5 font-medium cursor-pointer ${
                        contentTab === 'books' ? t.filterActive : t.filterIdle
                      }`}
                    >
                      {L(`图书馆藏书 (${libraryData?.books.length ?? 0})`, `Books (${libraryData?.books.length ?? 0})`)}
                    </button>
                    <button
                      type="button"
                      onClick={() => setContentTab('posts')}
                      className={`rounded-md px-3 py-1.5 font-medium cursor-pointer ${
                        contentTab === 'posts' ? t.filterActive : t.filterIdle
                      }`}
                    >
                      {L(`动态内容 (${libraryData?.posts.length ?? 0})`, `Posts (${libraryData?.posts.length ?? 0})`)}
                    </button>
                  </div>

                  <div className="relative w-full max-w-xs">
                    <Search className={`pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${t.muted}`} />
                    <input
                      type="text"
                      value={contentSearch}
                      onChange={(e) => setContentSearch(e.target.value)}
                      placeholder={L('过滤书名、作者或关键词…', 'Filter title, author, or text…')}
                      className={`h-9 w-full rounded-lg border pl-9 pr-3 text-xs outline-none ${t.searchInput}`}
                    />
                  </div>
                </div>

                {contentTab === 'books' ? (
                  <div className={`overflow-x-auto ${t.card}`}>
                    <table className="w-full text-left text-xs">
                      <thead className={t.thead}>
                        <tr>
                          <th className="px-4 py-3 font-medium">{L('书名 / 分类', 'Book Title')}</th>
                          <th className="px-4 py-3 font-medium">{L('作者', 'Author')}</th>
                          <th className="px-4 py-3 font-medium">{L('格式 / 来源', 'Format / Source')}</th>
                          <th className="px-4 py-3 font-medium text-right">{L('操作', 'Action')}</th>
                        </tr>
                      </thead>
                      <tbody className={t.tbody}>
                        {filteredBooks.length === 0 ? (
                          <tr>
                            <td colSpan={4} className={`px-4 py-10 text-center ${t.muted}`}>
                              {L('暂无匹配图书记录。', 'No matching books.')}
                            </td>
                          </tr>
                        ) : (
                          filteredBooks.map((b) => (
                            <tr key={b.id} className={t.rowHover}>
                              <td className="px-4 py-3">
                                <div className={`font-medium ${t.heading}`}>{b.title}</div>
                                <div className={`text-[11px] ${t.muted}`}>{b.category} · {b.language}</div>
                              </td>
                              <td className={`px-4 py-3 ${t.subtext}`}>{b.author}</td>
                              <td className={`px-4 py-3 font-mono text-[11px] ${t.muted}`}>
                                {b.formatType || 'text'} · {b.source || 'catalog'}
                              </td>
                              <td className="px-4 py-3 text-right">
                                {confirmDeleteContent === `book:${b.id}` ? (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteContent('book', b.id)}
                                    className={`rounded border px-2.5 py-1 text-[11px] cursor-pointer ${
                                      isLight
                                        ? 'border-rose-300 bg-rose-50 text-rose-700'
                                        : 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                                    }`}
                                  >
                                    {L('确认移除', 'Confirm Remove')}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteContent(`book:${b.id}`)}
                                    className={`rounded border px-2.5 py-1 text-[11px] cursor-pointer transition ${t.dangerRowBtn}`}
                                  >
                                    {L('移除', 'Remove')}
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className={`overflow-x-auto ${t.card}`}>
                    <table className="w-full text-left text-xs">
                      <thead className={t.thead}>
                        <tr>
                          <th className="px-4 py-3 font-medium">{L('发布者', 'Author')}</th>
                          <th className="px-4 py-3 font-medium">{L('内容摘要', 'Excerpt')}</th>
                          <th className="px-4 py-3 font-medium">{L('发布时间', 'Created')}</th>
                          <th className="px-4 py-3 font-medium text-right">{L('操作', 'Action')}</th>
                        </tr>
                      </thead>
                      <tbody className={t.tbody}>
                        {filteredPosts.length === 0 ? (
                          <tr>
                            <td colSpan={4} className={`px-4 py-10 text-center ${t.muted}`}>
                              {L('暂无匹配动态记录。', 'No matching posts.')}
                            </td>
                          </tr>
                        ) : (
                          filteredPosts.map((p) => (
                            <tr key={p.id} className={t.rowHover}>
                              <td className={`px-4 py-3 font-medium whitespace-nowrap ${t.heading}`}>
                                {p.authorName || p.userId}
                              </td>
                              <td className={`px-4 py-3 max-w-md truncate ${t.subtext}`}>{p.content}</td>
                              <td className={`px-4 py-3 font-mono tabular-nums whitespace-nowrap ${t.muted}`}>
                                {formatDateTime(p.createdAt)}
                              </td>
                              <td className="px-4 py-3 text-right">
                                {confirmDeleteContent === `post:${p.id}` ? (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteContent('post', p.id)}
                                    className={`rounded border px-2.5 py-1 text-[11px] cursor-pointer ${
                                      isLight
                                        ? 'border-rose-300 bg-rose-50 text-rose-700'
                                        : 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                                    }`}
                                  >
                                    {L('确认删除', 'Confirm')}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteContent(`post:${p.id}`)}
                                    className={`rounded border px-2.5 py-1 text-[11px] cursor-pointer transition ${t.dangerRowBtn}`}
                                  >
                                    {L('删除', 'Delete')}
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* ============================================================ */}
            {/* 7. SECURITY AUDIT LOGS & BOSS PASSWORD SETTINGS              */}
            {/* ============================================================ */}
            {section === 'security' && (
              <div className="space-y-6">
                <div className={`flex flex-wrap items-end justify-between gap-4 ${t.sectionDivider}`}>
                  <div>
                    <h1 className={`text-xl font-semibold tracking-tight ${t.heading}`}>
                      {L('密码设置与安全审计', 'Password & Security Audit')}
                    </h1>
                    <p className={`mt-1 text-xs ${t.muted}`}>
                      {L('修改 Boss 主账号登录密码，并查看认证、制码与高危操作审计链路。', 'Update Boss console password and review security audit events.')}
                    </p>
                  </div>
                </div>

                {/* Boss Password Change Form */}
                <form
                  onSubmit={handleChangeBossPassword}
                  className={`${t.card} p-5 space-y-4`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Lock className={`h-4 w-4 ${t.accentText}`} />
                      <h2 className={`text-sm font-semibold ${t.heading}`}>
                        {L('重设 Boss 管理密码', 'Update Boss Console Password')}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowPwdFields((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition ${t.rowBtn}`}
                    >
                      {showPwdFields ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      <span>{showPwdFields ? L('隐藏密码', 'Hide') : L('显示密码', 'Show')}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                    <label className="block space-y-1.5 sm:col-span-3">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('当前密码', 'Current Password')}</span>
                      <input
                        type={showPwdFields ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={currentPwd}
                        onChange={(e) => setCurrentPwd(e.target.value)}
                        placeholder={L('输入当前管理密码', 'Current password')}
                        className={`h-10 w-full rounded-lg border px-3 text-xs outline-none ${t.input}`}
                      />
                    </label>
                    <label className="block space-y-1.5 sm:col-span-3">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('新密码（至少 6 位）', 'New Password (min 6)')}</span>
                      <input
                        type={showPwdFields ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={newPwd}
                        onChange={(e) => setNewPwd(e.target.value)}
                        placeholder={L('输入新密码', 'New password')}
                        className={`h-10 w-full rounded-lg border px-3 text-xs outline-none ${t.input}`}
                      />
                    </label>
                    <label className="block space-y-1.5 sm:col-span-3">
                      <span className={`text-xs font-medium ${t.subtext}`}>{L('确认新密码', 'Confirm Password')}</span>
                      <input
                        type={showPwdFields ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmNewPwd}
                        onChange={(e) => setConfirmNewPwd(e.target.value)}
                        placeholder={L('再次输入新密码', 'Confirm new password')}
                        className={`h-10 w-full rounded-lg border px-3 text-xs outline-none ${t.input}`}
                      />
                    </label>
                    <div className="sm:col-span-3">
                      <button
                        type="submit"
                        disabled={changingPwd || !currentPwd || newPwd.length < 6 || newPwd !== confirmNewPwd}
                        className={`inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg px-4 text-xs font-semibold transition cursor-pointer disabled:opacity-45 whitespace-nowrap ${t.primaryBtn}`}
                      >
                        {changingPwd && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        <span>{L('保存新密码', 'Save Password')}</span>
                      </button>
                    </div>
                  </div>
                </form>

                {/* Boss Recovery Key Card (for login-screen forgot password reset) */}
                <section className={`${t.card} p-5 space-y-3`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <KeyRound className={`h-4 w-4 ${t.accentText}`} />
                        <h2 className={`text-sm font-semibold ${t.heading}`}>
                          {L('Boss 恢复密钥（登录页「忘记密码」专用）', 'Boss Recovery Key (For Login Reset)')}
                        </h2>
                      </div>
                      <p className={`mt-1 text-xs ${t.muted}`}>
                        {L(
                          '若遗忘密码且暂未配置邮件发信，可在登录页点击「忘记密码？重新设置」并输入此恢复密钥直接重设新密码。',
                          'Use this key on the login screen under "Forgot password?" to verify ownership and set a new Boss password.'
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRotateRecoveryKey()}
                      disabled={rotatingRecoveryKey}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-50 ${t.rowBtn}`}
                    >
                      {rotatingRecoveryKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                      <span>{recoveryStatus?.configured ? L('重新生成恢复密钥', 'Regenerate Recovery Key') : L('生成恢复密钥', 'Generate Recovery Key')}</span>
                    </button>
                  </div>

                  {issuedRecoveryKey ? (
                    <div
                      className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 ${
                        isLight ? 'border-amber-300 bg-amber-50' : 'border-amber-500/40 bg-amber-500/10'
                      }`}
                    >
                      <div>
                        <div className={`text-[11px] font-medium ${t.accentText}`}>
                          {L('请立即复制并妥善保存此恢复密钥（关闭或刷新页面后将仅显示尾号）：', 'Copy and store safely (shown once):')}
                        </div>
                        <code className={`mt-1 block font-mono text-sm font-semibold select-all ${t.heading}`}>
                          {issuedRecoveryKey}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyText(issuedRecoveryKey, 'boss-recovery')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${t.primaryBtn}`}
                      >
                        {copiedId === 'boss-recovery' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedId === 'boss-recovery' ? L('已复制', 'Copied') : L('复制密钥', 'Copy Key')}</span>
                      </button>
                    </div>
                  ) : (
                    <div className={`text-xs ${t.subtext}`}>
                      {recoveryStatus?.configured
                        ? `${L('当前恢复密钥状态：已激活', 'Status: Active')} (${L('尾号', 'Hint')}: ${recoveryStatus.hint || '****'}${
                            recoveryStatus.updatedAt ? ` · ${formatDateTime(recoveryStatus.updatedAt)}` : ''
                          })`
                        : L('尚未生成恢复密钥，点击右上角即可生成。', 'No recovery key generated yet.')}
                    </div>
                  )}
                </section>

                {/* Audit Filter Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className={`text-sm font-semibold ${t.heading}`}>{L('安全审计轨迹', 'Audit Event Log')}</h2>
                  <div className="relative w-full max-w-xs">
                    <Search className={`pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${t.muted}`} />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder={L('过滤事件类型、操作者或 IP…', 'Filter event, actor, or IP…')}
                      className={`h-9 w-full rounded-lg border pl-9 pr-3 text-xs outline-none ${t.searchInput}`}
                    />
                  </div>
                </div>

                <div className={`overflow-x-auto ${t.card}`}>
                  <table className="w-full text-left text-xs">
                    <thead className={t.thead}>
                      <tr>
                        <th className="px-4 py-3 font-medium">{L('时间', 'Timestamp')}</th>
                        <th className="px-4 py-3 font-medium">{L('操作事件', 'Event Action')}</th>
                        <th className="px-4 py-3 font-medium">{L('操作账号', 'Actor')}</th>
                        <th className="px-4 py-3 font-medium">{L('详情', 'Detail')}</th>
                        <th className="px-4 py-3 font-medium">{L('来源 IP', 'IP')}</th>
                      </tr>
                    </thead>
                    <tbody className={t.tbody}>
                      {filteredAudit.length === 0 ? (
                        <tr>
                          <td colSpan={5} className={`px-4 py-10 text-center ${t.muted}`}>
                            {L('暂无审计事件记录。', 'No audit logs found.')}
                          </td>
                        </tr>
                      ) : (
                        filteredAudit.map((log) => (
                          <tr key={log.id} className={t.rowHover}>
                            <td className={`px-4 py-3 font-mono tabular-nums whitespace-nowrap ${t.muted}`}>
                              {formatDateTime(log.createdAt)}
                            </td>
                            <td className={`px-4 py-3 font-mono font-medium ${t.accentText}`}>{log.action}</td>
                            <td className={`px-4 py-3 font-mono ${t.subtext}`}>{log.userId || 'anonymous'}</td>
                            <td className={`px-4 py-3 ${t.subtext}`}>{log.detail || '—'}</td>
                            <td className={`px-4 py-3 font-mono tabular-nums ${t.muted}`}>{log.ip || '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
};

export default BossAdminPortal;
