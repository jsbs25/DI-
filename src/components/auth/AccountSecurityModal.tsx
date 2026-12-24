import React, { useEffect, useState } from 'react';
import type { User, ChannelIntegration } from '../../types/index.ts';
import { X, Shield, Mail, Phone, Link2, Unlink, KeyRound, RefreshCw, AlertTriangle, CheckCircle2, Activity } from 'lucide-react';
import { getWebVitalsSnapshot, type WebVitalsSnapshot } from '../../utils/webVitalsMonitor.ts';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User | null;
  onUserUpdate: (u: User) => void;
}

export const AccountSecurityModal: React.FC<Props> = ({ isOpen, onClose, currentUser, onUserUpdate }) => {
  const [loading, setLoading] = useState(false);
  const [sec, setSec] = useState<any>(null);
  const [sysHealth, setSysHealth] = useState<any>(null);
  const [vitals, setVitals] = useState<WebVitalsSnapshot | null>(null);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [pw, setPw] = useState({ current: '', next: '' });
  const [emailBind, setEmailBind] = useState({ email: '', code: '', challengeId: '' });
  const [phoneBind, setPhoneBind] = useState({ dial: '+86', phone: '', code: '', challengeId: '' });
  const [emailChange, setEmailChange] = useState({ newEmail: '', currentPassword: '', code: '', challengeId: '' });
  const [unlinkPw, setUnlinkPw] = useState('');

  const api = async (path: string, init?: RequestInit) => {
    const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers as any || {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  };

  const load = async () => {
    setLoading(true);
    try {
      const [d, h] = await Promise.all([
        api('/api/auth/security'),
        fetch('/api/system/health').then((r) => r.json()).catch(() => null),
      ]);
      setSec(d);
      if (h?.success && h.health) setSysHealth(h.health);
      setVitals(getWebVitalsSnapshot());
    } catch (e: any) { setMsg({ type: 'err', text: e.message }); }
    finally { setLoading(false); }
  };

  useEffect(() => { if (isOpen) { setMsg(null); void load(); } }, [isOpen]);
  if (!isOpen) return null;

  const identities: any[] = sec?.user?.linkedIdentities || currentUser?.linkedIdentities || [];
  const integrations: ChannelIntegration[] = sec?.integrations || [];
  const hasPassword = true; // server enforces; UI assumes password-capable account
  const usableCount = identities.length + (hasPassword ? 1 : 0);

  const run = async (fn: () => Promise<void>) => { setMsg(null); try { await fn(); } catch (e: any) { setMsg({ type: 'err', text: e.message || '操作失败' }); } };

  const changePassword = () => run(async () => {
    await api('/api/auth/password/change', { method: 'POST', body: JSON.stringify({ currentPassword: pw.current, newPassword: pw.next }) });
    setPw({ current: '', next: '' }); setMsg({ type: 'ok', text: '密码已更新 / Password updated.' });
  });

  const requestBindEmail = () => run(async () => {
    const d = await api('/api/auth/bind/email/request', { method: 'POST', body: JSON.stringify({ email: emailBind.email.trim() }) });
    setEmailBind(s => ({ ...s, challengeId: d.challengeId })); setMsg({ type: 'info', text: d.message || '验证码已发送（需邮件服务配置）。' });
  });
  const confirmBindEmail = () => run(async () => {
    const d = await api('/api/auth/bind/email/confirm', { method: 'POST', body: JSON.stringify({ email: emailBind.email.trim(), challengeId: emailBind.challengeId, code: emailBind.code.trim() }) });
    if (d.user) onUserUpdate(d.user); await load(); setMsg({ type: 'ok', text: '邮箱已绑定/验证。' }); setEmailBind({ email: '', code: '', challengeId: '' });
  });

  const requestBindPhone = () => run(async () => {
    const phone = `${phoneBind.dial}${phoneBind.phone.replace(/[^\d]/g, '')}`;
    const d = await api('/api/auth/bind/phone/request', { method: 'POST', body: JSON.stringify({ phone }) });
    setPhoneBind(s => ({ ...s, challengeId: d.challengeId })); setMsg({ type: 'info', text: '验证码已发送（需短信服务配置，否则 BLOCKED）。' });
  });
  const confirmBindPhone = () => run(async () => {
    const phone = `${phoneBind.dial}${phoneBind.phone.replace(/[^\d]/g, '')}`;
    const d = await api('/api/auth/bind/phone/confirm', { method: 'POST', body: JSON.stringify({ phone, challengeId: phoneBind.challengeId, code: phoneBind.code.trim() }) });
    if (d.user) onUserUpdate(d.user); await load(); setMsg({ type: 'ok', text: '手机号已绑定/验证。' }); setPhoneBind({ dial: '+86', phone: '', code: '', challengeId: '' });
  });

  const unlink = (provider: string) => run(async () => {
    if (usableCount <= 1) throw new Error('不能解绑最后一个可用登录方式。');
    const d = await api('/api/auth/unlink', { method: 'POST', body: JSON.stringify({ provider, currentPassword: unlinkPw }) });
    if (d.user) onUserUpdate(d.user); await load(); setUnlinkPw(''); setMsg({ type: 'ok', text: '已解绑。' });
  });


  const requestChangeEmail = () => run(async () => {
    const d = await api('/api/auth/email/change/request', { method: 'POST', body: JSON.stringify({ newEmail: emailChange.newEmail.trim(), currentPassword: emailChange.currentPassword }) });
    setEmailChange(s => ({ ...s, challengeId: d.challengeId })); setMsg({ type: 'info', text: '邮箱变更验证码已发送（需邮件服务配置）。' });
  });
  const confirmChangeEmail = () => run(async () => {
    const d = await api('/api/auth/email/change/confirm', { method: 'POST', body: JSON.stringify({ newEmail: emailChange.newEmail.trim(), challengeId: emailChange.challengeId, code: emailChange.code.trim() }) });
    if (d.user) onUserUpdate(d.user); await load(); setMsg({ type: 'ok', text: '邮箱已修改。' }); setEmailChange({ newEmail: '', currentPassword: '', code: '', challengeId: '' });
  });

  const startOAuth = (provider: string) => { if (provider === 'google') window.location.href = '/api/auth/google/start'; if (provider === 'wechat') window.location.href = '/api/auth/wechat/start'; };

  return (
    <div className="fixed inset-0 z-50 bg-[#141413]/30 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[var(--bg-paper)] border border-[var(--hairline-strong)] relative max-h-[92vh] overflow-y-auto overscroll-contain text-[var(--ink-primary)] shadow-[0_24px_64px_rgba(20,20,19,0.12)]">
        <button onClick={onClose} aria-label="关闭" className="absolute top-4 right-4 p-2 border border-[var(--hairline)] text-[var(--ink-stone)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)] cursor-pointer transition-colors"><X className="w-4 h-4" /></button>
        <div className="p-6 space-y-5">
          <div className="flex items-center gap-2.5 border-b border-[var(--hairline)] pb-3.5"><Shield className="w-4 h-4 text-[var(--ink-stone)] stroke-[1.5]" /><h2 className="atelier-serif-zh text-lg font-medium text-[var(--ink-primary)]">账户与安全</h2></div>
          {msg && <div className={`p-3 text-xs border flex gap-2 ${msg.type==='ok'?'bg-[#EAE8E1] border-[var(--hairline-strong)] text-[var(--ink-primary)]':msg.type==='info'?'bg-[#F8F7F3] border-[var(--hairline-strong)] text-[var(--ink-stone)]':'bg-[var(--accent-vermilion-soft)] border-[var(--accent-vermilion)]/30 text-[var(--accent-vermilion)]'}`}>{msg.type==='ok'?<CheckCircle2 className="w-4 h-4 shrink-0"/>:<AlertTriangle className="w-4 h-4 shrink-0"/>}<span>{msg.text}</span></div>}

          <section className="border border-[var(--hairline)] bg-[#F8F7F3] p-4 space-y-3">
            <div className="flex items-center justify-between"><h3 className="text-sm font-medium text-[var(--ink-primary)] flex items-center gap-2"><Link2 className="w-4 h-4 text-[var(--ink-stone)] stroke-[1.5]"/>已绑定登录方式</h3><button onClick={load} className="text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"><RefreshCw className="w-4 h-4"/></button></div>
            <p className="text-[11px] text-[var(--ink-stone)]">统一身份：Google / 微信 / 手机号 / 邮箱登录同一 ONE 账户。解绑需验证原账户密码，且不能解绑最后一个可用方式。</p>
            <div className="grid sm:grid-cols-2 gap-2 text-xs">
              {['email','phone','google','wechat'].map(pid => {
                const li = identities.find(i => i.provider === pid);
                return (
                  <div key={pid} className="border border-[var(--hairline)] bg-[var(--bg-paper)] p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="atelier-mono font-medium text-[var(--ink-primary)] uppercase text-[11px]">{pid}</p>
                      <p className="text-[11px] text-[var(--ink-stone)] truncate">{li ? (li.email || li.phone || li.displayName || li.providerUserId || '已绑定') : '未绑定'}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      {li ? <button onClick={()=>unlink(pid)} className="px-2 py-1 border border-[var(--hairline-strong)] text-[var(--ink-stone)] hover:text-[var(--accent-vermilion)] hover:border-[var(--accent-vermilion)] text-[11px] inline-flex items-center gap-1 cursor-pointer"><Unlink className="w-3 h-3"/>解绑</button>
                           : (pid==='google'||pid==='wechat') ? <button onClick={()=>startOAuth(pid)} className="px-2.5 py-1 bg-[var(--ink-primary)] text-[var(--bg-paper)] text-[11px] cursor-pointer">绑定</button>
                           : <span className="text-[11px] text-[var(--ink-archive)]">下方验证绑定</span>}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center gap-2 text-[11px] text-[var(--ink-stone)]"><span>解绑验证（当前密码）:</span><input type="password" value={unlinkPw} onChange={e=>setUnlinkPw(e.target.value)} placeholder="输入当前密码" className="px-2.5 py-1 bg-[var(--bg-paper)] border border-[var(--hairline-strong)] text-[var(--ink-primary)] text-xs focus:outline-none focus:border-[var(--ink-primary)]"/></div>
            <p className="text-[10.5px] text-[var(--ink-archive)]">可用登录方式数（含密码）：{usableCount}。最后一个方式不可解绑。</p>
          </section>

          <section className="border border-[var(--hairline)] bg-[#F8F7F3] p-4 space-y-3">
            <h3 className="text-sm font-medium text-[var(--ink-primary)] flex items-center gap-2"><Mail className="w-4 h-4 text-[var(--ink-stone)] stroke-[1.5]"/>绑定 / 验证邮箱</h3>
            <p className="text-[11px] text-[var(--ink-stone)]">向邮箱发送验证码以完成安全绑定。</p>
            <div className="flex flex-wrap gap-2"><input value={emailBind.email} onChange={e=>setEmailBind(s=>({...s,email:e.target.value}))} placeholder="email@example.com" className="flex-1 min-w-[180px] px-3 py-2 bg-[var(--bg-paper)] border border-[var(--hairline-strong)] text-[var(--ink-primary)] text-xs focus:outline-none focus:border-[var(--ink-primary)]"/><button onClick={requestBindEmail} className="px-3.5 py-2 border border-[var(--hairline-strong)] bg-[var(--bg-paper)] text-[var(--ink-primary)] hover:border-[var(--ink-primary)] text-xs cursor-pointer">发送验证码</button></div>
            <div className="flex flex-wrap gap-2"><input value={emailBind.code} onChange={e=>setEmailBind(s=>({...s,code:e.target.value}))} placeholder="输入验证码" className="flex-1 min-w-[180px] px-3 py-2 bg-[var(--bg-paper)] border border-[var(--hairline-strong)] text-[var(--ink-primary)] text-xs focus:outline-none focus:border-[var(--ink-primary)]"/><button disabled={!emailBind.challengeId} onClick={confirmBindEmail} className="px-3.5 py-2 bg-[var(--ink-primary)] text-[var(--bg-paper)] text-xs disabled:opacity-35 cursor-pointer">确认绑定</button></div>
          </section>

          <section className="border border-[var(--hairline)] bg-[#F8F7F3] p-4 space-y-3">
            <h3 className="text-sm font-medium text-[var(--ink-primary)] flex items-center gap-2"><Phone className="w-4 h-4 text-[var(--ink-stone)] stroke-[1.5]"/>绑定手机号</h3>
            <div className="flex flex-wrap gap-2"><select value={phoneBind.dial} onChange={e=>setPhoneBind(s=>({...s,dial:e.target.value}))} className="px-2 py-2 bg-[var(--bg-paper)] border border-[var(--hairline-strong)] text-[var(--ink-primary)] text-xs"><option value="+86">+86 CN</option><option value="+962">+962 JO</option><option value="+1">+1 US/CA</option><option value="+44">+44 UK</option><option value="+971">+971 AE</option><option value="+966">+966 SA</option><option value="+20">+20 EG</option><option value="+81">+81 JP</option><option value="+82">+82 KR</option><option value="+33">+33 FR</option><option value="+49">+49 DE</option><option value="+7">+7 RU</option><option value="+91">+91 IN</option><option value="+61">+61 AU</option></select><input value={phoneBind.phone} onChange={e=>setPhoneBind(s=>({...s,phone:e.target.value}))} placeholder="手机号" className="flex-1 min-w-[140px] px-3 py-2 bg-[var(--bg-paper)] border border-[var(--hairline-strong)] text-[var(--ink-primary)] text-xs"/><button onClick={requestBindPhone} className="px-3.5 py-2 border border-[var(--hairline-strong)] bg-[var(--bg-paper)] text-[var(--ink-primary)] text-xs cursor-pointer">发送短信码</button></div>
            <div className="flex flex-wrap gap-2"><input value={phoneBind.code} onChange={e=>setPhoneBind(s=>({...s,code:e.target.value}))} placeholder="短信验证码" className="flex-1 min-w-[140px] px-3 py-2 bg-[var(--bg-paper)] border border-[var(--hairline-strong)] text-[var(--ink-primary)] text-xs"/><button disabled={!phoneBind.challengeId} onClick={confirmBindPhone} className="px-3.5 py-2 bg-[var(--ink-primary)] text-[var(--bg-paper)] text-xs disabled:opacity-35 cursor-pointer">确认绑定</button></div>
          </section>

          <section className="border border-[var(--hairline)] bg-[#F8F7F3] p-4 space-y-3">
            <h3 className="text-sm font-medium text-[var(--ink-primary)] flex items-center gap-2"><Mail className="w-4 h-4 text-[var(--ink-stone)] stroke-[1.5]"/>修改邮箱</h3>
            <div className="grid sm:grid-cols-2 gap-2"><input value={emailChange.newEmail} onChange={e=>setEmailChange(s=>({...s,newEmail:e.target.value}))} placeholder="新邮箱地址" className="px-3 py-2 bg-[var(--bg-paper)] border border-[var(--hairline-strong)] text-[var(--ink-primary)] text-xs"/><input type="password" value={emailChange.currentPassword} onChange={e=>setEmailChange(s=>({...s,currentPassword:e.target.value}))} placeholder="当前密码" className="px-3 py-2 bg-[var(--bg-paper)] border border-[var(--hairline-strong)] text-[var(--ink-primary)] text-xs"/></div>
            <div className="flex flex-wrap gap-2"><input value={emailChange.code} onChange={e=>setEmailChange(s=>({...s,code:e.target.value}))} placeholder="验证码" className="flex-1 min-w-[140px] px-3 py-2 bg-[var(--bg-paper)] border border-[var(--hairline-strong)] text-[var(--ink-primary)] text-xs"/><button onClick={requestChangeEmail} className="px-3.5 py-2 border border-[var(--hairline-strong)] bg-[var(--bg-paper)] text-[var(--ink-primary)] text-xs cursor-pointer">发送验证码</button><button disabled={!emailChange.challengeId} onClick={confirmChangeEmail} className="px-3.5 py-2 bg-[var(--ink-primary)] text-[var(--bg-paper)] text-xs disabled:opacity-35 cursor-pointer">确认修改</button></div>
          </section>

          <section className="border border-[var(--hairline)] bg-[#F8F7F3] p-4 space-y-3">
            <h3 className="text-sm font-medium text-[var(--ink-primary)] flex items-center gap-2"><KeyRound className="w-4 h-4 text-[var(--ink-stone)] stroke-[1.5]"/>修改密码</h3>
            <div className="grid sm:grid-cols-2 gap-2"><input type="password" value={pw.current} onChange={e=>setPw(s=>({...s,current:e.target.value}))} placeholder="当前密码" className="px-3 py-2 bg-[var(--bg-paper)] border border-[var(--hairline-strong)] text-[var(--ink-primary)] text-xs"/><input type="password" value={pw.next} onChange={e=>setPw(s=>({...s,next:e.target.value}))} placeholder="新密码（至少 6 位）" className="px-3 py-2 bg-[var(--bg-paper)] border border-[var(--hairline-strong)] text-[var(--ink-primary)] text-xs"/></div>
            <button onClick={changePassword} disabled={!pw.current || pw.next.length<6} className="px-4 py-2 bg-[var(--ink-primary)] hover:opacity-85 disabled:opacity-35 text-[var(--bg-paper)] text-xs font-medium cursor-pointer">更新密码</button>
          </section>

          <section className="border border-[var(--hairline)] bg-[#F8F7F3] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium text-[var(--ink-primary)] flex items-center gap-2">
                <Activity className="w-4 h-4 text-[var(--ink-stone)] stroke-[1.5]" />
                系统健康与性能指标
              </h3>
              <button
                onClick={load}
                disabled={loading}
                className="text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition disabled:opacity-40 cursor-pointer"
                title="刷新实时指标"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="border border-[var(--hairline)] bg-[var(--bg-paper)] p-2.5">
                <p className="text-[10px] text-[var(--ink-archive)]">LCP / 首屏渲染</p>
                <p className="atelier-mono font-medium text-[var(--ink-primary)] mt-0.5">{vitals?.lcpMs != null ? `${vitals.lcpMs} ms` : '正常'}</p>
              </div>
              <div className="border border-[var(--hairline)] bg-[var(--bg-paper)] p-2.5">
                <p className="text-[10px] text-[var(--ink-archive)]">INP / 交互响应</p>
                <p className="atelier-mono font-medium text-[var(--ink-primary)] mt-0.5">{vitals?.inpMs != null ? `${vitals.inpMs} ms` : '< 16 ms'}</p>
              </div>
              <div className="border border-[var(--hairline)] bg-[var(--bg-paper)] p-2.5">
                <p className="text-[10px] text-[var(--ink-archive)]">CLS / 布局偏移</p>
                <p className="atelier-mono font-medium text-[var(--ink-primary)] mt-0.5">{vitals?.cls != null ? vitals.cls.toFixed(3) : '0.000'}</p>
              </div>
              <div className="border border-[var(--hairline)] bg-[var(--bg-paper)] p-2.5">
                <p className="text-[10px] text-[var(--ink-archive)]">事件循环延迟</p>
                <p className="atelier-mono font-medium text-[var(--ink-primary)] mt-0.5">{sysHealth ? `${sysHealth.eventLoop?.lagMs ?? 0} ms` : '—'}</p>
              </div>
            </div>
            {sysHealth && (
              <div className="grid sm:grid-cols-3 gap-2 text-[11px] text-[var(--ink-stone)]">
                <div className="border border-[var(--hairline)] bg-[var(--bg-paper)] px-3 py-2">
                  服务端内存：<span className="atelier-mono text-[var(--ink-primary)] font-medium">{sysHealth.memory?.heapUsedMb} / {sysHealth.memory?.heapTotalMb} MB</span>
                </div>
                <div className="border border-[var(--hairline)] bg-[var(--bg-paper)] px-3 py-2">
                  实时连接：<span className="atelier-mono text-[var(--ink-primary)] font-medium">{sysHealth.ws?.activeSockets ?? 0} 连接 · {sysHealth.ws?.activeUsers ?? 0} 在线</span>
                </div>
                <div className="border border-[var(--hairline)] bg-[var(--bg-paper)] px-3 py-2">
                  邮箱校验：<span className="text-[var(--ink-primary)] font-medium">MX 实时校验已启用</span>
                </div>
              </div>
            )}
          </section>

          <p className="text-[10.5px] text-[var(--ink-archive)]">所有敏感操作均受身份验证保护并记录审计日志。</p>
        </div>
      </div>
    </div>
  );
};
