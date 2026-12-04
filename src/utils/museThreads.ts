/**
 * ONE AI Center · Muse Multi-Thread & Generative Spaces Store
 *
 * Persists:
 * 1) Multi-thread conversation history (auto-titled, pinned, searchable, quota-safe)
 * 2) Persistent Muse Spaces — both interactive Generative UI Mini-Apps (self-contained HTML)
 *    and quick Routine Workflows that users can pin to the sidebar and launch on demand.
 */

export type MuseMode = 'general' | 'deep' | 'research' | 'code' | 'translate' | 'browser';

export type MuseSurface = 'chat' | 'feed' | 'goals' | 'spaces' | 'vm';

export interface MuseSubtaskInfo {
  id: string;
  role: string;
  title: string;
  status: string;
  summary?: string;
  error?: string;
}

export interface MuseStoredMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
  files?: Array<{ name: string; size: number }>;
  model?: string;
  mode?: MuseMode;
  timestamp: string;
  tokens?: number;
  recalledMemories?: any[];
  sources?: any[];
  createdFile?: { name: string; downloadUrl: string; size?: number };
  savedCount?: number;
  movies?: any[];
  timeline?: any[];
  timelinePlan?: any[];
  orchestratorSubtasks?: MuseSubtaskInfo[];
}

export interface MuseThread {
  id: string;
  title: string;
  pinned?: boolean;
  mode: MuseMode;
  updatedAt: number;
  createdAt: number;
  preview: string;
  messageCount: number;
  messages: MuseStoredMessage[];
}

export interface MusePersonalSpace {
  id: string;
  title: string;
  subtitle: string;
  prompt: string;
  mode: MuseMode;
  /** 'app' = persistent runnable Generative UI mini-app; 'routine' = chat workflow launcher */
  kind?: 'app' | 'routine';
  /** Self-contained HTML document for live sandboxed execution */
  html?: string;
  pinned?: boolean;
  updatedAt?: number;
  builtIn?: boolean;
}

const THREADS_STORAGE_KEY = 'earth-one-muse-threads:v1';
const SPACES_STORAGE_KEY = 'earth-one-muse-spaces:v2';
const LEGACY_SPACES_STORAGE_KEY = 'earth-one-muse-spaces:v1';
const MAX_THREADS = 28;
const MAX_MESSAGES_PER_THREAD = 36;

const LANGUAGE_FLASHCARDS_STARTER_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  :root { --bg:#faf9f7; --card:#fff; --ink:#171717; --muted:#737373; --line:#e8e5df; --brand:#b8402e; }
  * { box-sizing:border-box; }
  body { margin:0; padding:24px; background:var(--bg); color:var(--ink); font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Segoe UI',sans-serif; }
  .wrap { max-width:680px; margin:0 auto; display:grid; gap:16px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:20px; padding:22px; }
  .top { display:flex; align-items:center; justify-content:space-between; gap:10px; }
  h1 { margin:0; font-size:15px; font-weight:600; }
  .sub { font-size:12px; color:var(--muted); margin-top:3px; }
  .stage { margin-top:18px; min-height:190px; border:1px solid var(--line); border-radius:18px; background:#fcfbf9; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; padding:24px; cursor:pointer; user-select:none; transition:border-color .15s; }
  .stage:hover { border-color:#171717; }
  .front { font-size:34px; font-weight:600; line-height:1.4; }
  .translit { font-size:13px; color:var(--muted); margin-top:6px; font-family:ui-monospace,monospace; }
  .back { font-size:18px; font-weight:500; color:var(--brand); margin-top:14px; }
  .hint { font-size:11.5px; color:var(--muted); margin-top:10px; }
  .actions { display:flex; gap:8px; justify-content:center; margin-top:16px; flex-wrap:wrap; }
  button { font:inherit; cursor:pointer; border:1px solid var(--line); background:#fff; color:var(--ink); border-radius:12px; padding:8px 14px; font-size:13px; font-weight:500; }
  button.primary { background:var(--ink); color:#fff; border-color:var(--ink); }
  button.good { background:#15803d; color:#fff; border-color:#15803d; }
  form { display:grid; grid-template-columns:1fr 1fr auto; gap:8px; margin-top:12px; }
  @media(max-width:520px){ form { grid-template-columns:1fr; } }
  input { border:1px solid var(--line); border-radius:12px; padding:8px 11px; font:inherit; font-size:13px; outline:none; }
  .stats { font-variant-numeric:tabular-nums; font-size:12px; color:var(--muted); }
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <div class="top">
      <div>
        <h1>阿语 / 外语词卡记忆空间</h1>
        <div class="sub">点击词卡翻转查看释义 · 掌握进度自动保存</div>
      </div>
      <div class="stats" id="stats">0 / 0</div>
    </div>
    <div class="stage" id="stage"></div>
    <div class="actions">
      <button id="prev">上一张</button>
      <button id="flip">翻转释义</button>
      <button class="good" id="master">记住了 ✓</button>
      <button class="primary" id="next">下一张</button>
    </div>
  </div>
  <div class="card">
    <h1>添加新词卡</h1>
    <form id="addForm">
      <input id="wFront" placeholder="原词，如：مَكتَبَة / serendipity" />
      <input id="wBack" placeholder="释义与读音，如：图书馆 (maktaba)" />
      <button class="primary" type="submit">加入词库</button>
    </form>
  </div>
</div>
<script>
  const KEY = 'one_muse_flashcards_v1';
  let cards = [
    { id:1, front:'مَكْتَبَة', translit:'maktabah', back:'图书馆 · Library', mastered:false },
    { id:2, front:'تَعَلُّم', translit:'taʿallum', back:'学习 · Learning', mastered:false },
    { id:3, front:'نُور', translit:'nūr', back:'光亮、灯火 · Light', mastered:false },
    { id:4, front:'اِسْتِكْشَاف', translit:'istikshāf', back:'探索、发现 · Exploration', mastered:false }
  ];
  try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (Array.isArray(s) && s.length) cards = s; } catch {}
  let idx = 0, flipped = false;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cards)); } catch {} };
  const render = () => {
    if (idx >= cards.length) idx = 0;
    const c = cards[idx];
    const masteredCount = cards.filter(x => x.mastered).length;
    document.getElementById('stats').textContent = '已掌握 ' + masteredCount + ' / ' + cards.length + ' · 第 ' + (idx + 1) + ' 张';
    const st = document.getElementById('stage');
    st.innerHTML = '';
    const f = document.createElement('div'); f.className = 'front'; f.textContent = c.front; st.append(f);
    if (c.translit) { const tr = document.createElement('div'); tr.className = 'translit'; tr.textContent = c.translit; st.append(tr); }
    if (flipped) {
      const b = document.createElement('div'); b.className = 'back'; b.textContent = c.back; st.append(b);
    } else {
      const h = document.createElement('div'); h.className = 'hint'; h.textContent = c.mastered ? '已掌握 · 点击翻转复习' : '点击词卡翻转查看释义'; st.append(h);
    }
    document.getElementById('master').textContent = c.mastered ? '已掌握 ✓' : '记住了 ✓';
  };
  document.getElementById('stage').onclick = () => { flipped = !flipped; render(); };
  document.getElementById('flip').onclick = () => { flipped = !flipped; render(); };
  document.getElementById('next').onclick = () => { idx = (idx + 1) % cards.length; flipped = false; render(); };
  document.getElementById('prev').onclick = () => { idx = (idx - 1 + cards.length) % cards.length; flipped = false; render(); };
  document.getElementById('master').onclick = () => { cards[idx].mastered = !cards[idx].mastered; save(); render(); };
  document.getElementById('addForm').onsubmit = (e) => {
    e.preventDefault();
    const f = document.getElementById('wFront').value.trim();
    const b = document.getElementById('wBack').value.trim();
    if (!f || !b) return;
    cards.push({ id: Date.now(), front: f, translit: '', back: b, mastered: false });
    idx = cards.length - 1; flipped = false;
    document.getElementById('wFront').value = ''; document.getElementById('wBack').value = '';
    save(); render();
  };
  render();
</script>
</body>
</html>`;

const FOCUS_HABIT_STARTER_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  :root { --bg:#faf9f7; --card:#ffffff; --ink:#171717; --muted:#737373; --line:#e8e5df; --accent:#b8402e; }
  * { box-sizing:border-box; }
  body { margin:0; padding:24px; background:var(--bg); color:var(--ink); font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','PingFang SC',sans-serif; }
  .wrap { max-width:680px; margin:0 auto; display:grid; gap:18px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:20px; padding:22px; }
  .row { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; }
  .title { font-size:15px; font-weight:600; letter-spacing:-0.01em; margin:0; }
  .sub { font-size:12px; color:var(--muted); margin-top:4px; }
  .timer { font-size:54px; font-weight:600; font-variant-numeric:tabular-nums; letter-spacing:-0.03em; margin:14px 0 18px; }
  .btns { display:flex; gap:8px; flex-wrap:wrap; }
  button { font:inherit; cursor:pointer; border:1px solid var(--line); background:#fff; color:var(--ink); border-radius:12px; padding:9px 16px; font-size:13px; font-weight:500; transition:all .15s; }
  button.primary { background:var(--ink); color:#fff; border-color:var(--ink); }
  button.accent { background:var(--accent); color:#fff; border-color:var(--accent); }
  button:hover { opacity:.88; }
  .pills { display:flex; gap:6px; }
  .pills button { padding:5px 11px; font-size:12px; border-radius:999px; }
  .pills button.active { background:#171717; color:#fff; border-color:#171717; }
  .habit-form { display:flex; gap:8px; margin-top:12px; }
  input { flex:1; border:1px solid var(--line); border-radius:12px; padding:9px 12px; font:inherit; font-size:13px; outline:none; }
  input:focus { border-color:#171717; }
  .list { margin-top:14px; display:grid; gap:8px; }
  .item { display:flex; align-items:center; justify-content:space-between; padding:11px 13px; border:1px solid var(--line); border-radius:14px; }
  .item label { display:flex; align-items:center; gap:10px; font-size:13.5px; cursor:pointer; flex:1; }
  .item.done span { text-decoration:line-through; color:var(--muted); }
  .del { border:none; background:transparent; color:var(--muted); padding:4px 8px; font-size:12px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <div class="row">
      <div>
        <h1 class="title">专注与节奏 · Focus Studio</h1>
        <div class="sub">ONE AI 专属微应用 · 自动保存在本地</div>
      </div>
      <div class="pills">
        <button data-min="25" class="active">25m</button>
        <button data-min="45">45m</button>
        <button data-min="15">15m</button>
      </div>
    </div>
    <div class="timer" id="display">25:00</div>
    <div class="btns">
      <button class="primary" id="toggle">开始专注</button>
      <button id="reset">重置</button>
      <span class="sub" id="sessions" style="margin-left:auto;align-self:center;"></span>
    </div>
  </div>
  <div class="card">
    <h2 class="title">今日习惯与目标打卡</h2>
    <form class="habit-form" id="form">
      <input id="habitInput" placeholder="添加一件今天要完成的事…" />
      <button class="primary" type="submit">添加</button>
    </form>
    <div class="list" id="list"></div>
  </div>
</div>
<script>
  const STORE = 'one_muse_focus_space_v1';
  let state = { minutes:25, completedSessions:0, items:[{id:1,text:'深度学习 / 阅读 30 分钟',done:false},{id:2,text:'整理今日最重要的三件事',done:false}] };
  try { const s = JSON.parse(localStorage.getItem(STORE) || 'null'); if (s && Array.isArray(s.items)) state = { ...state, ...s }; } catch {}
  let remaining = state.minutes * 60, timerId = null;
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch {} };
  const fmt = (sec) => String(Math.floor(sec/60)).padStart(2,'0') + ':' + String(sec%60).padStart(2,'0');
  const display = document.getElementById('display');
  const toggleBtn = document.getElementById('toggle');
  const sessionsEl = document.getElementById('sessions');
  const renderTimer = () => { display.textContent = fmt(remaining); sessionsEl.textContent = '已完成 ' + state.completedSessions + ' 轮专注'; };
  document.querySelectorAll('.pills button').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.pills button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      if (timerId) { clearInterval(timerId); timerId = null; toggleBtn.textContent = '开始专注'; }
      state.minutes = Number(btn.dataset.min); remaining = state.minutes * 60; save(); renderTimer();
    };
  });
  toggleBtn.onclick = () => {
    if (timerId) { clearInterval(timerId); timerId = null; toggleBtn.textContent = '继续专注'; return; }
    toggleBtn.textContent = '暂停';
    timerId = setInterval(() => {
      remaining--;
      if (remaining <= 0) { clearInterval(timerId); timerId = null; state.completedSessions++; remaining = state.minutes * 60; toggleBtn.textContent = '再来一轮'; save(); }
      renderTimer();
    }, 1000);
  };
  document.getElementById('reset').onclick = () => { if (timerId) { clearInterval(timerId); timerId = null; } toggleBtn.textContent = '开始专注'; remaining = state.minutes * 60; renderTimer(); };
  const listEl = document.getElementById('list');
  const renderList = () => {
    listEl.innerHTML = '';
    state.items.forEach(it => {
      const div = document.createElement('div');
      div.className = 'item' + (it.done ? ' done' : '');
      const label = document.createElement('label');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!it.done;
      cb.onchange = () => { it.done = cb.checked; save(); renderList(); };
      const span = document.createElement('span'); span.textContent = it.text;
      label.append(cb, span);
      const del = document.createElement('button'); del.className = 'del'; del.textContent = '删除';
      del.onclick = () => { state.items = state.items.filter(x => x.id !== it.id); save(); renderList(); };
      div.append(label, del); listEl.append(div);
    });
  };
  document.getElementById('form').onsubmit = (e) => {
    e.preventDefault();
    const inp = document.getElementById('habitInput');
    const v = inp.value.trim(); if (!v) return;
    state.items.unshift({ id: Date.now(), text: v, done: false });
    inp.value = ''; save(); renderList();
  };
  renderTimer(); renderList();
</script>
</body>
</html>`;

const DECISION_BUDGET_STARTER_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  :root { --bg:#faf9f7; --card:#fff; --ink:#171717; --muted:#737373; --line:#e8e5df; }
  * { box-sizing:border-box; }
  body { margin:0; padding:24px; background:var(--bg); color:var(--ink); font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif; }
  .wrap { max-width:720px; margin:0 auto; display:grid; gap:16px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:20px; padding:20px; }
  h1 { margin:0; font-size:15px; font-weight:600; }
  .sub { font-size:12px; color:var(--muted); margin-top:4px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(140px,1fr)); gap:10px; margin-top:14px; }
  .stat { border:1px solid var(--line); border-radius:14px; padding:12px; }
  .stat .k { font-size:11px; color:var(--muted); }
  .stat .v { font-size:22px; font-weight:600; font-variant-numeric:tabular-nums; margin-top:4px; }
  form { display:flex; gap:8px; flex-wrap:wrap; margin-top:14px; }
  input, select { border:1px solid var(--line); border-radius:12px; padding:8px 11px; font:inherit; font-size:13px; background:#fff; }
  button { cursor:pointer; border:none; border-radius:12px; padding:8px 14px; background:var(--ink); color:#fff; font:inherit; font-size:13px; font-weight:500; }
  table { width:100%; border-collapse:collapse; margin-top:14px; font-size:13px; }
  th, td { text-align:left; padding:9px 8px; border-bottom:1px solid var(--line); }
  th { font-size:11px; color:var(--muted); font-weight:500; }
  .num { font-variant-numeric:tabular-nums; text-align:right; }
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1>账单与订阅省钱台 · Budget & Subscriptions</h1>
    <div class="sub">记录周期性订阅或大额支出，自动统计月度与年度成本</div>
    <div class="grid">
      <div class="stat"><div class="k">月度总计</div><div class="v" id="monthly">¥0</div></div>
      <div class="stat"><div class="k">年度预计</div><div class="v" id="yearly">¥0</div></div>
      <div class="stat"><div class="k">订阅项数</div><div class="v" id="count">0</div></div>
    </div>
    <form id="f">
      <input id="name" placeholder="项目名，如：云盘 / 健身房" style="flex:2;min-width:140px;" />
      <input id="amt" type="number" step="0.01" placeholder="金额" style="width:100px;" />
      <select id="cycle"><option value="monthly">每月</option><option value="yearly">每年</option></select>
      <button type="submit">记一笔</button>
    </form>
    <table><thead><tr><th>项目</th><th>周期</th><th class="num">折合每月</th><th></th></tr></thead><tbody id="tb"></tbody></table>
  </div>
</div>
<script>
  const KEY = 'one_muse_budget_space_v1';
  let rows = [{id:1,name:'云端存储订阅',amount:25,cycle:'monthly'},{id:2,name:'音乐与影音会员',amount:198,cycle:'yearly'}];
  try { const r = JSON.parse(localStorage.getItem(KEY) || 'null'); if (Array.isArray(r)) rows = r; } catch {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(rows)); } catch {} };
  const render = () => {
    const tb = document.getElementById('tb'); tb.innerHTML = '';
    let monthlyTotal = 0;
    rows.forEach(r => {
      const m = r.cycle === 'yearly' ? r.amount / 12 : r.amount;
      monthlyTotal += m;
      const tr = document.createElement('tr');
      const td1 = document.createElement('td'); td1.textContent = r.name;
      const td2 = document.createElement('td'); td2.textContent = r.cycle === 'yearly' ? '按年 (¥' + r.amount + ')' : '按月';
      const td3 = document.createElement('td'); td3.className = 'num'; td3.textContent = '¥' + m.toFixed(1);
      const td4 = document.createElement('td'); td4.style.textAlign = 'right';
      const del = document.createElement('button'); del.textContent = '移除'; del.style.cssText = 'background:transparent;color:#737373;padding:4px 6px;font-size:12px;';
      del.onclick = () => { rows = rows.filter(x => x.id !== r.id); save(); render(); };
      td4.append(del); tr.append(td1, td2, td3, td4); tb.append(tr);
    });
    document.getElementById('monthly').textContent = '¥' + monthlyTotal.toFixed(1);
    document.getElementById('yearly').textContent = '¥' + (monthlyTotal * 12).toFixed(0);
    document.getElementById('count').textContent = String(rows.length);
  };
  document.getElementById('f').onsubmit = (e) => {
    e.preventDefault();
    const n = document.getElementById('name').value.trim();
    const a = Number(document.getElementById('amt').value);
    const c = document.getElementById('cycle').value;
    if (!n || !Number.isFinite(a) || a <= 0) return;
    rows.unshift({ id: Date.now(), name: n, amount: a, cycle: c });
    document.getElementById('name').value = ''; document.getElementById('amt').value = '';
    save(); render();
  };
  render();
</script>
</body>
</html>`;

export function getDefaultPersonalSpaces(isZh: boolean): MusePersonalSpace[] {
  return [
    {
      id: 'space_focus_studio',
      title: isZh ? '专注与习惯空间' : 'Focus & Habits Space',
      subtitle: isZh ? '可交互番茄钟 + 今日习惯打卡（即时可用）' : 'Interactive focus timer & daily checklist mini-app',
      prompt: isZh
        ? '做一个极简高级的专注番茄钟与今日习惯打卡微应用，带本地保存。'
        : 'Build a clean interactive focus timer & daily habit tracker mini-app with local persistence.',
      mode: 'code',
      kind: 'app',
      html: FOCUS_HABIT_STARTER_HTML,
      pinned: true,
      builtIn: true,
    },
    {
      id: 'space_budget_hub',
      title: isZh ? '账单与订阅省钱台' : 'Subscriptions & Budget Hub',
      subtitle: isZh ? '追踪月度与年度周期订阅成本' : 'Track recurring monthly & yearly costs',
      prompt: isZh
        ? '做一个订阅与周期账单追踪省钱看板，自动折合月度与年度成本。'
        : 'Build a subscription & recurring bill tracker calculating monthly and annual spend.',
      mode: 'code',
      kind: 'app',
      html: DECISION_BUDGET_STARTER_HTML,
      pinned: true,
      builtIn: true,
    },
    {
      id: 'space_language_flashcards',
      title: isZh ? '阿语 / 外语词卡空间' : 'Language Flashcards Space',
      subtitle: isZh ? '互动词卡翻转、掌握度统计与自定义词库' : 'Interactive flip cards with mastery progress & custom deck',
      prompt: isZh
        ? '做一个支持阿语与外语的互动词卡记忆空间，支持翻转查看释义、标记已掌握与自由添加新词卡。'
        : 'Build an interactive language flashcard study Space with card flip, mastery tracking, and custom word entry.',
      mode: 'code',
      kind: 'app',
      html: LANGUAGE_FLASHCARDS_STARTER_HTML,
      pinned: true,
      builtIn: true,
    },
    {
      id: 'space_daily_brief',
      title: isZh ? '今日实时简报' : 'Daily Live Brief',
      subtitle: isZh ? '联网汇总天气、要闻与行动建议' : 'Live weather, headlines & focus priorities',
      prompt: isZh
        ? '帮我整理一份简洁清晰的今日简报：查一下实时天气趋势、全球重要科技与世界要闻，并给我 3 条今天最值得关注的建议。'
        : 'Give me a crisp daily brief with live weather, top global & tech headlines, and 3 focused recommendations for today.',
      mode: 'research',
      kind: 'routine',
      builtIn: true,
    },
  ];
}

function deriveThreadTitle(messages: MuseStoredMessage[], fallbackTitle = '新对话'): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.content.trim().length > 0);
  if (!firstUser) return fallbackTitle;
  const cleaned = firstUser.content
    .replace(/\s+/g, ' ')
    .replace(/^\[已附文档[^\]]*\]\s*/g, '')
    .trim();
  if (!cleaned) return fallbackTitle;
  return cleaned.length > 26 ? `${cleaned.slice(0, 26)}…` : cleaned;
}

function deriveThreadPreview(messages: MuseStoredMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const c = (messages[i]?.content || '').replace(/```[\s\S]*?```/g, '[代码]').replace(/\s+/g, ' ').trim();
    if (c) return c.length > 64 ? `${c.slice(0, 64)}…` : c;
  }
  return '';
}

function compactMessagesForStorage(messages: MuseStoredMessage[]): MuseStoredMessage[] {
  return messages.slice(-MAX_MESSAGES_PER_THREAD).map((m) => {
    const safeImages = Array.isArray(m.images)
      ? m.images.filter((src) => typeof src === 'string' && !src.startsWith('data:image/') && src.length < 2048)
      : undefined;
    return {
      ...m,
      images: safeImages && safeImages.length > 0 ? safeImages : undefined,
    };
  });
}

export function loadMuseThreads(): MuseThread[] {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(THREADS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t): t is MuseThread => Boolean(t && typeof t.id === 'string' && Array.isArray(t.messages)))
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      })
      .slice(0, MAX_THREADS);
  } catch {
    return [];
  }
}

export function saveMuseThreads(threads: MuseThread[]): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  const sorted = [...threads]
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    })
    .slice(0, MAX_THREADS);
  try {
    localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(sorted));
  } catch {
    try {
      const trimmed = sorted.slice(0, 12).map((t) => ({
        ...t,
        messages: t.messages.slice(-16),
      }));
      localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {}
  }
}

export function upsertMuseThread(
  threads: MuseThread[],
  sessionId: string,
  messages: MuseStoredMessage[],
  mode: MuseMode,
  isZh: boolean
): MuseThread[] {
  if (!sessionId || messages.length === 0) return threads;
  const existing = threads.find((t) => t.id === sessionId);
  const now = Date.now();
  const compacted = compactMessagesForStorage(messages);
  const nextThread: MuseThread = {
    id: sessionId,
    title:
      existing?.title && existing.title !== '新对话' && existing.title !== 'New chat'
        ? existing.title
        : deriveThreadTitle(compacted, isZh ? '新对话' : 'New chat'),
    pinned: existing?.pinned ?? false,
    mode,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    preview: deriveThreadPreview(compacted),
    messageCount: compacted.length,
    messages: compacted,
  };
  const rest = threads.filter((t) => t.id !== sessionId);
  const next = [nextThread, ...rest].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  saveMuseThreads(next);
  return next.slice(0, MAX_THREADS);
}

export function loadPersonalSpaces(isZh: boolean): MusePersonalSpace[] {
  const defaults = getDefaultPersonalSpaces(isZh);
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return defaults;
  }
  try {
    const raw = localStorage.getItem(SPACES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter((s): s is MusePersonalSpace => Boolean(s && typeof s.id === 'string' && typeof s.title === 'string'));
      }
    }
    // Migrate any custom spaces saved under v1
    const legacyRaw = localStorage.getItem(LEGACY_SPACES_STORAGE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      if (Array.isArray(legacy)) {
        const customLegacy = legacy.filter((s: any) => s && !s.builtIn && typeof s.title === 'string');
        const merged = [...customLegacy.map((s: any) => ({ ...s, kind: s.html ? 'app' : 'routine' })), ...defaults];
        savePersonalSpaces(merged);
        return merged;
      }
    }
    return defaults;
  } catch {
    return defaults;
  }
}

export function savePersonalSpaces(spaces: MusePersonalSpace[]): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SPACES_STORAGE_KEY, JSON.stringify(spaces.slice(0, 20)));
  } catch {}
}

/** Extract the first complete HTML or SVG code block from an AI reply for turning into a live Muse Space. */
export function extractHtmlArtifactFromReply(reply: string): string | null {
  const text = String(reply || '');
  const fenced = text.match(/```(?:html|htm|svg)?\s*\n([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    const body = fenced[1].trim();
    if (body.length > 32) {
      if (/<!doctype|<html/i.test(body)) return body;
      if (body.startsWith('<svg')) {
        return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:24px;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#faf9f7;}</style></head><body>${body}</body></html>`;
      }
      return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;padding:20px;box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;background:#faf9f7;color:#171717;}</style></head><body>${body}</body></html>`;
    }
  }
  const rawHtml = text.match(/(<!doctype html[\s\S]*<\/html>|<html[\s\S]*<\/html>)/i);
  if (rawHtml && rawHtml[1]) return rawHtml[1].trim();
  return null;
}
