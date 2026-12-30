/**
 * ONE AI Creations & Playable Arcade Store
 * Persists user-saved AI-generated playable HTML5 games, interactive apps, and visualizations
 * in localStorage so any game/app AI builds can be replayed anytime inside ONE.
 */
import type { ArtifactItem } from './ArtifactCanvas.tsx';

export interface SavedCreation extends ArtifactItem {
  savedAt: string;
  category: 'game' | 'app' | 'visual';
  builtin?: boolean;
}

const STORAGE_KEY = 'one_ai_saved_creations_v1';

const BUILTIN_CYBER_SNAKE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>ONE · 霓虹黑金贪吃蛇</title>
<style>
  * { box-sizing: border-box; user-select: none; }
  html, body { margin: 0; height: 100%; background: #08080a; color: #f5f5f7; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: center; overflow: hidden; }
  .hud { display: flex; align-items: center; justify-content: space-between; width: min(440px, 92vw); margin-bottom: 12px; padding: 10px 16px; border-radius: 14px; background: rgba(24,24,27,0.82); border: 1px solid rgba(255,255,255,0.09); backdrop-filter: blur(20px); }
  .title { font-size: 13px; letter-spacing: 0.14em; color: #d4b07a; font-weight: 600; }
  .scores { display: flex; gap: 16px; font-variant-numeric: tabular-nums; font-size: 13px; }
  .scores b { color: #d4b07a; }
  .stage { position: relative; border-radius: 18px; overflow: hidden; border: 1px solid rgba(212,176,122,0.32); box-shadow: 0 24px 60px rgba(0,0,0,0.6), 0 0 36px rgba(212,176,122,0.09); }
  canvas { display: block; background: radial-gradient(circle at 50% 30%, #151419 0%, #09090b 100%); }
  .overlay { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; background: rgba(8,8,10,0.72); backdrop-filter: blur(10px); transition: opacity .2s; }
  .overlay.hidden { opacity: 0; pointer-events: none; }
  .overlay h2 { margin: 0; font-size: 22px; font-weight: 600; letter-spacing: 0.06em; }
  .overlay p { margin: 0; font-size: 12.5px; color: #98989d; }
  button { cursor: pointer; border: none; border-radius: 999px; background: #d4b07a; color: #0b0b0c; padding: 10px 26px; font-size: 13.5px; font-weight: 600; transition: transform .15s, opacity .15s; }
  button:active { transform: scale(0.96); }
  .pad { margin-top: 14px; display: flex; gap: 8px; }
  .pad button { padding: 8px 16px; background: rgba(255,255,255,0.08); color: #f5f5f7; border: 1px solid rgba(255,255,255,0.1); font-size: 14px; }
</style>
</head>
<body>
  <div class="hud">
    <span class="title">ONE ARCADE · SNAKE</span>
    <div class="scores"><span>得分 <b id="sc">0</b></span><span>最高 <b id="hi">0</b></span></div>
  </div>
  <div class="stage">
    <canvas id="c" width="420" height="420"></canvas>
    <div class="overlay" id="ov">
      <h2 id="ovTitle">黑金贪吃蛇</h2>
      <p id="ovSub">方向键 / WASD 或下方按钮操控</p>
      <button id="playBtn">开始游戏</button>
    </div>
  </div>
  <div class="pad">
    <button onclick="setDir(-1,0)">◀</button>
    <button onclick="setDir(0,-1)">▲</button>
    <button onclick="setDir(0,1)">▼</button>
    <button onclick="setDir(1,0)">▶</button>
  </div>
<script>
  const c = document.getElementById('c'), ctx = c.getContext('2d');
  const N = 21, S = c.width / N;
  let snake, dir, nextDir, food, score, best = 0, loop, alive = false, particles = [];
  try { best = Number(localStorage.getItem('one_snake_hi') || 0); } catch {}
  document.getElementById('hi').textContent = best;
  function spawnFood() {
    while (true) {
      const f = { x: Math.floor(Math.random()*N), y: Math.floor(Math.random()*N) };
      if (!snake.some(s => s.x === f.x && s.y === f.y)) return f;
    }
  }
  function burst(x, y) {
    for (let i = 0; i < 14; i++) {
      const a = Math.random()*Math.PI*2, sp = 1 + Math.random()*3.2;
      particles.push({ x: (x+0.5)*S, y: (y+0.5)*S, vx: Math.cos(a)*sp, vy: Math.sin(a)*sp, life: 1 });
    }
  }
  function start() {
    snake = [{x:10,y:10},{x:9,y:10},{x:8,y:10}];
    dir = {x:1,y:0}; nextDir = {x:1,y:0};
    score = 0; particles = []; food = spawnFood(); alive = true;
    document.getElementById('sc').textContent = '0';
    document.getElementById('ov').classList.add('hidden');
    clearInterval(loop); loop = setInterval(tick, 105);
  }
  function setDir(x, y) {
    if (!alive) start();
    if (dir.x + x === 0 && dir.y + y === 0) return;
    nextDir = { x, y };
  }
  window.setDir = setDir;
  window.addEventListener('keydown', e => {
    if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(e.key)) e.preventDefault();
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') setDir(0,-1);
    else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') setDir(0,1);
    else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') setDir(-1,0);
    else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') setDir(1,0);
    else if (e.key === ' ' && !alive) start();
  });
  function tick() {
    dir = nextDir;
    const head = { x: (snake[0].x + dir.x + N) % N, y: (snake[0].y + dir.y + N) % N };
    if (snake.some(s => s.x === head.x && s.y === head.y)) {
      alive = false; clearInterval(loop);
      document.getElementById('ovTitle').textContent = '本局得分 ' + score;
      document.getElementById('ovSub').textContent = '按空格或点击按钮再来一局';
      document.getElementById('playBtn').textContent = '重新开始';
      document.getElementById('ov').classList.remove('hidden');
      return;
    }
    snake.unshift(head);
    if (head.x === food.x && head.y === food.y) {
      score += 10; document.getElementById('sc').textContent = score;
      if (score > best) { best = score; localStorage.setItem('one_snake_hi', best); document.getElementById('hi').textContent = best; }
      burst(food.x, food.y); food = spawnFood();
    } else snake.pop();
  }
  function render() {
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.strokeStyle = 'rgba(255,255,255,0.03)';
    for (let i = 1; i < N; i++) {
      ctx.beginPath(); ctx.moveTo(i*S, 0); ctx.lineTo(i*S, c.height); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i*S); ctx.lineTo(c.width, i*S); ctx.stroke();
    }
    if (food) {
      ctx.save(); ctx.shadowColor = '#e05a3f'; ctx.shadowBlur = 16;
      ctx.fillStyle = '#e05a3f';
      ctx.beginPath(); ctx.arc((food.x+0.5)*S, (food.y+0.5)*S, S*0.34, 0, Math.PI*2); ctx.fill();
      ctx.restore();
    }
    if (snake) {
      snake.forEach((s, i) => {
        const ratio = 1 - i / Math.max(snake.length + 2, 1);
        ctx.fillStyle = i === 0 ? '#f5e1be' : 'rgba(212,176,122,' + (0.35 + ratio*0.65).toFixed(2) + ')';
        ctx.beginPath(); ctx.roundRect(s.x*S + 2, s.y*S + 2, S - 4, S - 4, 6); ctx.fill();
      });
    }
    particles = particles.filter(p => p.life > 0.03);
    particles.forEach(p => {
      p.x += p.vx; p.y += p.vy; p.life *= 0.92;
      ctx.fillStyle = 'rgba(212,176,122,' + p.life.toFixed(2) + ')';
      ctx.fillRect(p.x, p.y, 3, 3);
    });
    requestAnimationFrame(render);
  }
  document.getElementById('playBtn').onclick = start;
  render();
</script>
</body>
</html>`;

export const BUILTIN_SHOWCASE_CREATIONS: SavedCreation[] = [
  {
    id: 'builtin_cyber_snake',
    title: '黑金贪吃蛇 · Cyber Snake',
    kind: 'html',
    language: 'html',
    content: BUILTIN_CYBER_SNAKE_HTML,
    savedAt: '内置示例',
    category: 'game',
    builtin: true,
  },
];

export function loadSavedCreations(): SavedCreation[] {
  if (typeof window === 'undefined') return BUILTIN_SHOWCASE_CREATIONS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    const userItems: SavedCreation[] = Array.isArray(parsed) ? parsed : [];
    const ids = new Set(userItems.map((x) => x.id));
    return [...userItems, ...BUILTIN_SHOWCASE_CREATIONS.filter((b) => !ids.has(b.id))];
  } catch {
    return BUILTIN_SHOWCASE_CREATIONS;
  }
}

export function saveArtifactCreation(artifact: ArtifactItem, category: 'game' | 'app' | 'visual' = 'game'): SavedCreation[] {
  const existing = loadSavedCreations().filter((x) => !x.builtin && x.id !== artifact.id);
  const entry: SavedCreation = {
    ...artifact,
    isStreaming: false,
    savedAt: new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
    category,
  };
  const nextUser = [entry, ...existing].slice(0, 24);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextUser));
    window.dispatchEvent(new CustomEvent('one-creations-updated'));
  } catch {}
  return loadSavedCreations();
}

export function removeSavedCreation(id: string): SavedCreation[] {
  const nextUser = loadSavedCreations().filter((x) => !x.builtin && x.id !== id);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextUser));
    window.dispatchEvent(new CustomEvent('one-creations-updated'));
  } catch {}
  return loadSavedCreations();
}
