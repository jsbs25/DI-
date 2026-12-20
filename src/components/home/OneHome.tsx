import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  Cpu,
  GraduationCap,
  Languages,
  MapPin,
  RefreshCw,
  Search,
  Send,
  Volume2,
} from 'lucide-react';
import type {
  Conversation,
  CreatorArticle,
  GlobeCountryStat,
  GlobeUserNode,
  Language,
  Post,
  User,
} from '../../types/index.ts';
import type {
  AiTaskRecord,
  UnifiedContextSnapshot,
  UnifiedHistoryItem,
  UnifiedSearchResultItem,
} from '../../core/unifiedCore.ts';
import { oneCoreBus } from '../../core/unifiedCore.ts';
import { apiUrl } from '../../apiBase.ts';

const HOME_PROVERBS: { ar: string; zh: string; en: string }[] = [
  { ar: 'الْحِكْمَةُ تَنْبُعُ مِنْ تَأَمُّلِ الْكَلِمَاتِ', zh: '智慧源于对文字的深思。', en: 'Wisdom flows from the contemplation of words.' },
  { ar: 'مَنْ جَدَّ وَجَدَ، وَمَنْ زَرَعَ حَصَدَ', zh: '谁努力，谁就有收获；谁播种，谁就有收成。', en: 'Whoever strives will find, and whoever sows will reap.' },
  { ar: 'الْعِلْمُ نُورٌ، وَالْجَهْلُ ظُلْمَةٌ', zh: '知识是光，无知是黑暗。', en: 'Knowledge is light, and ignorance is darkness.' },
  { ar: 'الصَّبْرُ مِفْتَاحُ الْفَرَجِ', zh: '忍耐是打开困境的钥匙。', en: 'Patience is the key to relief.' },
  { ar: 'لَا تُؤَجِّلْ عَمَلَ الْيَوْمِ إِلَى الْغَدِ', zh: '今天的事，不要拖到明天。', en: 'Do not postpone today\u2019s work until tomorrow.' },
  { ar: 'الْوَقْتُ كَالسَّيْفِ، إِنْ لَمْ تَقْطَعْهُ قَطَعَكَ', zh: '时间像一把剑，你不驾驭它，它就会伤到你。', en: 'Time is like a sword: if you do not cut with it, it will cut you.' },
  { ar: 'خَيْرُ الْكَلَامِ مَا قَلَّ وَدَلَّ', zh: '最好的话，简短而有分量。', en: 'The best speech is brief and meaningful.' },
  { ar: 'الْكِتَابُ خَيْرُ جَلِيسٍ', zh: '书是最好的伙伴。', en: 'A book is the best companion.' },
  { ar: 'الْعَقْلُ السَّلِيمُ فِي الْجِسْمِ السَّلِيمِ', zh: '健全的头脑，寓于健康的身体。', en: 'A sound mind in a sound body.' },
  { ar: 'قَلِيلٌ دَائِمٌ خَيْرٌ مِنْ كَثِيرٍ مُنْقَطِعٍ', zh: '一点一点坚持下去，胜过一下子很多、很快断掉。', en: 'A little that continues is better than a lot that stops.' },
];

interface GeoSnapshot {
  locationName: string;
  timezone: string;
  temperatureC: number;
  humidityPct: number;
  conditionZh: string;
  conditionEn: string;
  loading: boolean;
  gpsPending: boolean;
}

interface ContinueBookItem {
  id: string;
  title: string;
  author?: string;
  category?: string;
  coverUrl?: string;
  progressPct?: number;
}

interface VocabSnapshot {
  total: number;
  due: number;
  today: number;
  mastered: number;
}

type ObservatoryCardId = 'library' | 'aihub' | 'arabic-learning' | 'interpreter';

type Props = {
  lang: Language;
  currentUser: User | null;
  nodes: GlobeUserNode[];
  countries: GlobeCountryStat[];
  posts: Post[];
  articles: CreatorArticle[];
  conversations: Conversation[];
  focusCoordinates: { lat: number; lng: number; timestamp?: number } | null;
  onSelectCountry: (countryCode: string | null) => void;
  onSelectUser: (user: GlobeUserNode) => void;
  onSelectTab: (tab: string) => void;
  onOpenBook?: (bookId: string) => void;
  onQuickCall?: (kind: 'audio' | 'video', target: { targetUserId?: string; conversationId?: string }) => void;
  onOpenConversation?: (conversationId: string) => void;
  onOpenCallCenter?: () => void;
  immersive?: boolean;
  onImmersiveChange?: (v: boolean) => void;
  unreadCommCount?: number;
  onSelectLang?: (lang: Language) => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
};

const DEFAULT_GEO: GeoSnapshot = {
  locationName: '北京',
  timezone: 'Asia/Shanghai',
  temperatureC: 16,
  humidityPct: 45,
  conditionZh: '晴朗',
  conditionEn: 'Clear',
  loading: true,
  gpsPending: false,
};

const RETIRED_TABS = new Set(['research', 'media', 'venus', 'saturn']);

const WAVEFORM_BARS = [
  14, 22, 18, 34, 28, 46, 22, 64, 42, 86, 56, 36, 72, 92, 54, 40,
  78, 100, 62, 48, 84, 58, 38, 90, 66, 44, 70, 34, 52, 26, 38, 20, 16,
];

const MINI_WAVEFORM_BARS = [
  16, 28, 22, 48, 34, 68, 44, 88, 56, 100, 72, 48, 92, 60, 40, 74, 38, 26, 18,
];

function readContinueBooksFromStorage(): ContinueBookItem[] {
  try {
    const raw = window.localStorage.getItem('one_library_recent_books_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed
          .slice(0, 4)
          .map((b: any) => ({
            id: String(b.id || ''),
            title: String(b.title || 'Untitled'),
            author: b.author ? String(b.author) : undefined,
            category: b.category ? String(b.category) : undefined,
            coverUrl: b.coverUrl ? String(b.coverUrl) : undefined,
            progressPct:
              typeof b.progressPct === 'number'
                ? Math.max(0, Math.min(100, Math.round(b.progressPct)))
                : undefined,
          }))
          .filter((b) => b.id);
      }
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

function formatClockTime(date: Date, timeZone?: string): { hhmmss: string; dateStr: string } {
  try {
    const hhmmss = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: timeZone || undefined,
    }).format(date);
    const dateStr = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: timeZone || undefined,
    }).format(date);
    return { hhmmss, dateStr };
  } catch {
    return {
      hhmmss: date.toTimeString().slice(0, 8),
      dateStr: date.toISOString().slice(0, 10),
    };
  }
}

function formatIsoClock(iso?: string | null): string {
  if (!iso) return '--:--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toTimeString().slice(0, 8);
}

function mapModuleLabel(mod: string, isEn: boolean): { code: string; name: string } {
  switch (mod) {
    case 'library':
      return { code: '01', name: isEn ? 'LIBRARY' : '图书馆' };
    case 'aihub':
      return { code: '02', name: isEn ? 'AI CORE' : 'AI 中心' };
    case 'arabic-learning':
      return { code: '03', name: isEn ? 'LANGUAGE' : '语言中心' };
    case 'interpreter':
      return { code: '04', name: isEn ? 'TRANSLATE' : '实时翻译' };
    case 'chat':
      return { code: '05', name: isEn ? 'COMM' : '通讯中心' };
    case 'personal-os':
      return { code: '06', name: isEn ? 'SCHEDULE' : '个人日程' };
    default:
      return { code: '00', name: isEn ? 'ONE OS' : '观测中枢' };
  }
}

function resolvePipelineStageIndex(task: AiTaskRecord | null): number {
  if (!task) return -1;
  switch (task.status) {
    case 'planned':
      return 0;
    case 'executing': {
      const stepsLen = Array.isArray(task.steps) ? task.steps.length : 0;
      if (stepsLen <= 1) return 1;
      if (stepsLen === 2) return 2;
      return 3;
    }
    case 'verifying':
      return 3;
    case 'succeeded':
      return 4;
    case 'failed':
      return 3;
    default:
      return 1;
  }
}

/* ── Illuminated Arabic Manuscript Folio SVG (Card 01) ────────────────────── */
const ManuscriptFolioGraphic: React.FC<{ coverUrl?: string; broken?: boolean; onError?: () => void; title?: string }> = ({
  coverUrl,
  broken,
  onError,
  title,
}) => {
  if (coverUrl && !broken) {
    return (
      <div className="relative h-[86px] w-[66px] shrink-0 overflow-hidden rounded-[6px] border border-[rgba(229,192,123,0.34)] bg-[#14120E] shadow-[0_8px_20px_rgba(0,0,0,0.55)]">
        <img
          src={coverUrl}
          alt={title || 'Folio'}
          onError={onError}
          className="h-full w-full object-cover opacity-90"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#08090C]/60 via-transparent to-transparent" />
      </div>
    );
  }
  return (
    <div
      className="relative h-[86px] w-[66px] shrink-0 overflow-hidden rounded-[6px] border border-[rgba(229,192,123,0.36)] bg-gradient-to-br from-[#DCC69E] via-[#C9AF82] to-[#9B8258] p-1.5 shadow-[0_8px_20px_rgba(0,0,0,0.55)]"
      aria-hidden="true"
    >
      <div className="h-full w-full rounded-[3px] border border-[#6C5430]/55 px-1.5 py-1 flex flex-col justify-between">
        <div className="h-[3px] w-7 mx-auto rounded-full bg-[#5A4221]/65" />
        <div className="space-y-[3.5px]">
          <div className="h-[1.8px] w-full rounded-full bg-[#4B3619]/65" />
          <div className="h-[1.8px] w-[88%] ml-auto rounded-full bg-[#4B3619]/55" />
          <div className="h-[1.8px] w-full rounded-full bg-[#4B3619]/60" />
          <div className="h-[1.8px] w-[76%] ml-auto rounded-full bg-[#4B3619]/50" />
          <div className="h-[1.8px] w-full rounded-full bg-[#4B3619]/65" />
          <div className="h-[1.8px] w-[92%] ml-auto rounded-full bg-[#4B3619]/55" />
          <div className="h-[1.8px] w-[80%] ml-auto rounded-full bg-[#4B3619]/45" />
        </div>
        <div className="flex items-center justify-center gap-1">
          <span className="h-[2.5px] w-[2.5px] rounded-full bg-[#5A4221]/70" />
          <span className="h-[2.5px] w-4 rounded-full bg-[#5A4221]/50" />
          <span className="h-[2.5px] w-[2.5px] rounded-full bg-[#5A4221]/70" />
        </div>
      </div>
    </div>
  );
};

/* ── 3-Layer Golden Neural Network SVG (Card 02) ──────────────────────────── */
const NeuralNetworkGraphic: React.FC<{ active?: boolean }> = ({ active }) => {
  const layers = [
    [22, 46, 70, 94],
    [14, 36, 58, 80, 102],
    [22, 46, 70, 94],
    [34, 58, 82],
  ];
  const xs = [18, 58, 98, 134];

  return (
    <svg viewBox="0 0 152 116" className="h-[88px] w-[124px] shrink-0" aria-hidden="true">
      {/* Synaptic Edges */}
      {layers.slice(0, -1).map((col, ci) =>
        col.map((y1, i) =>
          layers[ci + 1].map((y2, j) => (
            <line
              key={`e-${ci}-${i}-${j}`}
              x1={xs[ci]}
              y1={y1}
              x2={xs[ci + 1]}
              y2={y2}
              stroke={active ? '#F3D9A4' : '#E5C07B'}
              strokeOpacity={active ? 0.42 : 0.24}
              strokeWidth={0.85}
            />
          )),
        ),
      )}
      {/* Outgoing Arrows */}
      {[34, 58, 82].map((y, idx) => (
        <line
          key={`out-${idx}`}
          x1={138}
          y1={y}
          x2={149}
          y2={y}
          stroke="#E5C07B"
          strokeOpacity={active ? 0.8 : 0.42}
          strokeWidth={0.9}
        />
      ))}
      {/* Neural Nodes */}
      {layers.map((col, ci) =>
        col.map((y, i) => (
          <g key={`n-${ci}-${i}`}>
            <circle
              cx={xs[ci]}
              cy={y}
              r={active && (ci + i) % 3 === 0 ? 4.4 : 3.2}
              fill="#E5C07B"
              fillOpacity={active ? 0.22 : 0.12}
            />
            <circle
              cx={xs[ci]}
              cy={y}
              r={2.2}
              fill={active ? '#F6DFB0' : '#E5C07B'}
              fillOpacity={active ? 0.95 : 0.78}
            />
          </g>
        )),
      )}
    </svg>
  );
};

/* ── FSRS Retention Area Curve SVG (Card 03) ─────────────────────────────── */
const FsrsCurveGraphic: React.FC = () => (
  <svg viewBox="0 0 120 44" className="h-[40px] w-[112px] shrink-0" aria-hidden="true">
    <defs>
      <linearGradient id="obs-fsrs-fill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#E5C07B" stopOpacity="0.32" />
        <stop offset="100%" stopColor="#E5C07B" stopOpacity="0.01" />
      </linearGradient>
    </defs>
    <line x1="0" y1="12" x2="120" y2="12" stroke="#E5C07B" strokeOpacity="0.09" strokeDasharray="2 3" />
    <line x1="0" y1="26" x2="120" y2="26" stroke="#E5C07B" strokeOpacity="0.09" strokeDasharray="2 3" />
    <path
      d="M 4 38 L 24 26 L 44 30 L 66 18 L 86 21 L 106 11 L 116 6 L 116 42 L 4 42 Z"
      fill="url(#obs-fsrs-fill)"
    />
    <polyline
      points="4,38 24,26 44,30 66,18 86,21 106,11 116,6"
      fill="none"
      stroke="#E5C07B"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {[
      [24, 26],
      [66, 18],
      [106, 11],
      [116, 6],
    ].map(([cx, cy], idx) => (
      <circle key={idx} cx={cx} cy={cy} r="2.2" fill="#F3D9A4" />
    ))}
  </svg>
);

/* ── Luminous Golden Particle Orb (Centerpiece) ───────────────────────────── */
const GoldenParticleOrb: React.FC<{
  activeLabel?: string | null;
  onClick?: () => void;
  ariaLabel: string;
}> = ({ activeLabel, onClick, ariaLabel }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const size = 200;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    // Deterministic spherical golden dust cloud (~210 particles)
    const particles = Array.from({ length: 210 }, (_, idx) => {
      const phi = Math.acos(1 - (2 * (idx + 0.5)) / 210);
      const theta = Math.PI * (1 + Math.sqrt(5)) * idx;
      const radiusFactor = 0.72 + ((idx * 37) % 100) / 360;
      return {
        phi,
        theta,
        radiusFactor,
        size: 0.7 + ((idx * 17) % 10) / 9,
        alpha: 0.25 + ((idx * 29) % 10) / 15,
      };
    });

    let rafId = 0;
    let angle = 0.4;

    const renderFrame = () => {
      ctx.clearRect(0, 0, size, size);
      const cx = size / 2;
      const cy = size / 2;
      const sphereR = 56;

      // Ambient warm golden core nebula
      const outerGlow = ctx.createRadialGradient(cx, cy, 8, cx, cy, 86);
      outerGlow.addColorStop(0, 'rgba(243, 217, 164, 0.36)');
      outerGlow.addColorStop(0.42, 'rgba(229, 192, 123, 0.16)');
      outerGlow.addColorStop(0.75, 'rgba(181, 139, 71, 0.05)');
      outerGlow.addColorStop(1, 'rgba(8, 9, 12, 0)');
      ctx.fillStyle = outerGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, 86, 0, Math.PI * 2);
      ctx.fill();

      // Subtle inner rim
      const rimGrad = ctx.createRadialGradient(cx - 10, cy - 12, 6, cx, cy, sphereR);
      rimGrad.addColorStop(0, 'rgba(255, 240, 200, 0.22)');
      rimGrad.addColorStop(0.65, 'rgba(229, 192, 123, 0.10)');
      rimGrad.addColorStop(0.95, 'rgba(243, 217, 164, 0.34)');
      rimGrad.addColorStop(1, 'rgba(229, 192, 123, 0)');
      ctx.fillStyle = rimGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, sphereR, 0, Math.PI * 2);
      ctx.fill();

      // Project particles
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const r = sphereR * p.radiusFactor;
        const t = p.theta + angle;
        const x3d = r * Math.sin(p.phi) * Math.cos(t);
        const y3d = r * Math.cos(p.phi);
        const z3d = r * Math.sin(p.phi) * Math.sin(t);
        const depth = (z3d + sphereR) / (2 * sphereR);
        const px = cx + x3d;
        const py = cy + y3d * 0.96;
        const rad = p.size * (0.55 + depth * 0.85);
        const alpha = Math.min(0.95, p.alpha * (0.35 + depth * 0.85));

        ctx.fillStyle = depth > 0.68 ? `rgba(252, 238, 204, ${alpha})` : `rgba(229, 192, 123, ${alpha * 0.85})`;
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!prefersReduced) {
        angle += 0.0045;
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className="group relative flex h-[206px] w-[206px] items-center justify-center rounded-full focus:outline-none cursor-pointer"
    >
      {/* Concentric Precision Orbital Rings SVG */}
      <svg
        viewBox="0 0 220 220"
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden="true"
      >
        {/* Outer fine hairline */}
        <circle
          cx="110"
          cy="110"
          r="104"
          fill="none"
          stroke="rgba(229,192,123,0.16)"
          strokeWidth="0.9"
        />
        {/* Rotating graduated tick ring */}
        <g className="obs-ring-slow">
          <circle
            cx="110"
            cy="110"
            r="92"
            fill="none"
            stroke="rgba(229,192,123,0.28)"
            strokeWidth="1"
            strokeDasharray="2 7"
          />
          <path
            d="M 110 14 A 96 96 0 0 1 178 42"
            fill="none"
            stroke="#E5C07B"
            strokeOpacity="0.65"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path
            d="M 110 206 A 96 96 0 0 1 42 178"
            fill="none"
            stroke="#E5C07B"
            strokeOpacity="0.55"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </g>
        {/* Inner reverse orbit */}
        <g className="obs-ring-reverse">
          <circle
            cx="110"
            cy="110"
            r="76"
            fill="none"
            stroke="rgba(229,192,123,0.22)"
            strokeWidth="0.9"
            strokeDasharray="16 10 4 10"
          />
        </g>
        {/* Cardinal precision ticks */}
        <line x1="110" y1="2" x2="110" y2="12" stroke="#E5C07B" strokeOpacity="0.55" strokeWidth="1" />
        <line x1="110" y1="208" x2="110" y2="218" stroke="#E5C07B" strokeOpacity="0.55" strokeWidth="1" />
        <line x1="2" y1="110" x2="12" y2="110" stroke="#E5C07B" strokeOpacity="0.55" strokeWidth="1" />
        <line x1="208" y1="110" x2="218" y2="110" stroke="#E5C07B" strokeOpacity="0.55" strokeWidth="1" />
      </svg>

      {/* Canvas Golden Particle Sphere */}
      <canvas
        ref={canvasRef}
        className="h-[200px] w-[200px] rounded-full transition-transform duration-500 group-hover:scale-[1.03]"
      />

      {/* Crisp Centered ONE Wordmark */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[24px] font-bold tracking-[0.18em] text-[#FFFDF7] drop-shadow-[0_0_16px_rgba(229,192,123,0.75)] pl-[0.18em]">
          ONE
        </span>
        {activeLabel && (
          <span className="mt-1 nh-mono text-[9.5px] tracking-[0.14em] uppercase text-[#F3D9A4]/90">
            {activeLabel}
          </span>
        )}
      </div>
    </button>
  );
};

export const OneHome: React.FC<Props> = ({
  lang,
  currentUser,
  onSelectTab,
  onOpenBook,
}) => {
  const isEn = lang === 'en';
  const isAr = lang === 'ar';

  const [now, setNow] = useState<Date>(() => new Date());
  const [geo, setGeo] = useState<GeoSnapshot>(DEFAULT_GEO);
  const [hoveredCard, setHoveredCard] = useState<ObservatoryCardId | null>(null);
  const [proverbIdx, setProverbIdx] = useState<number>(0);
  const [copiedProverb, setCopiedProverb] = useState(false);

  const [contextSnap, setContextSnap] = useState<UnifiedContextSnapshot | null>(null);
  const [vocabStats, setVocabStats] = useState<VocabSnapshot>({ total: 0, due: 0, today: 0, mastered: 0 });
  const [books, setBooks] = useState<ContinueBookItem[]>(() => readContinueBooksFromStorage());
  const [brokenCover, setBrokenCover] = useState(false);

  // Unified Top Command & Search Bar state
  const [commandInput, setCommandInput] = useState('');
  const [commandFocused, setCommandFocused] = useState(false);
  const [searchResults, setSearchResults] = useState<UnifiedSearchResultItem[]>([]);
  const [searchElapsedMs, setSearchElapsedMs] = useState<number | null>(null);
  const [searching, setSearching] = useState(false);

  const audioSpeechRef = useRef<SpeechSynthesisUtterance | null>(null);
  const commandBoxRef = useRef<HTMLDivElement | null>(null);
  const commandInputRef = useRef<HTMLInputElement | null>(null);

  // Live 1-second clock
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Close command dropdown on outside click
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (commandBoxRef.current && !commandBoxRef.current.contains(e.target as Node)) {
        setCommandFocused(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  // Fetch live Unified Observatory Context (strictly user-scoped)
  const loadUnifiedContext = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/unified/context'), { credentials: 'include' });
      if (!res.ok) return;
      const raw = await res.json();
      const snap = (raw?.context || raw) as UnifiedContextSnapshot;
      if (snap && typeof snap === 'object') {
        setContextSnap(snap);
      }
    } catch {
      // keep previous snapshot silently
    }
  }, []);

  useEffect(() => {
    void loadUnifiedContext();
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void loadUnifiedContext();
      }
    }, 20000);
    const offAi = oneCoreBus.on('one:ai:task-state', () => void loadUnifiedContext());
    const offRead = oneCoreBus.on('one:reading:progress', () => void loadUnifiedContext());
    const offVocab = oneCoreBus.on('one:vocab:captured', () => void loadUnifiedContext());
    const offTrans = oneCoreBus.on('one:translation:segment', () => void loadUnifiedContext());
    return () => {
      window.clearInterval(timer);
      offAi();
      offRead();
      offVocab();
      offTrans();
    };
  }, [currentUser?.id, loadUnifiedContext]);

  // Debounced cross-module live search
  useEffect(() => {
    const q = commandInput.trim();
    if (!q) {
      setSearchResults([]);
      setSearchElapsedMs(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(apiUrl(`/api/unified/search?q=${encodeURIComponent(q)}&limit=6`), {
          credentials: 'include',
        });
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (cancelled) return;
        const raw = Array.isArray(data?.results) ? data.results : [];
        setSearchResults(raw.filter((item: UnifiedSearchResultItem) => !RETIRED_TABS.has(item.module)));
        setSearchElapsedMs(typeof data?.elapsedMs === 'number' ? data.elapsedMs : null);
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [commandInput]);

  // Weather & timezone calibration
  const fetchWeatherSnapshot = useCallback(async (coords?: { lat: number; lon: number }) => {
    try {
      const qs = new URLSearchParams();
      if (coords) {
        qs.set('lat', String(coords.lat));
        qs.set('lon', String(coords.lon));
      } else {
        try {
          const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          if (browserTz) qs.set('tz', browserTz);
        } catch {
          // ignore
        }
      }
      const res = await fetch(apiUrl(`/api/environment/weather${qs.toString() ? `?${qs.toString()}` : ''}`), {
        credentials: 'include',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      if (!d?.success) throw new Error('weather_failed');
      setGeo({
        locationName: String(d.locationName || '北京'),
        timezone: String(d.timezone || 'Asia/Shanghai'),
        temperatureC: Number(d.temperatureC ?? 16),
        humidityPct: Number(d.humidityPct ?? 45),
        conditionZh: String(d.conditionZh || '晴朗'),
        conditionEn: String(d.conditionEn || 'Clear'),
        loading: false,
        gpsPending: false,
      });
    } catch {
      setGeo((prev) => ({ ...prev, loading: false, gpsPending: false }));
    }
  }, []);

  useEffect(() => {
    void fetchWeatherSnapshot();
  }, [fetchWeatherSnapshot]);

  const handleRequestGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      void fetchWeatherSnapshot();
      return;
    }
    setGeo((prev) => ({ ...prev, gpsPending: true }));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void fetchWeatherSnapshot({
          lat: Number(pos.coords.latitude.toFixed(4)),
          lon: Number(pos.coords.longitude.toFixed(4)),
        });
      },
      () => {
        setGeo((prev) => ({ ...prev, gpsPending: false }));
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 5 * 60 * 1000 },
    );
  }, [fetchWeatherSnapshot]);

  // Rotate Arabic proverb every 5 minutes
  useEffect(() => {
    const id = window.setInterval(() => {
      setProverbIdx((i) => (i + 1) % HOME_PROVERBS.length);
    }, 5 * 60 * 1000);
    return () => window.clearInterval(id);
  }, []);

  // Fetch live FSRS vocabulary summary
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [dueRes, listRes] = await Promise.all([
          fetch(apiUrl('/api/language-intel/vocabulary/due'), { credentials: 'include' }),
          fetch(apiUrl('/api/language-intel/vocabulary/list'), { credentials: 'include' }),
        ]);
        if (cancelled) return;
        const dueData = dueRes.ok ? await dueRes.json().catch(() => null) : null;
        const listData = listRes.ok ? await listRes.json().catch(() => null) : null;
        const dueArr = Array.isArray(dueData?.cards) ? dueData.cards : Array.isArray(dueData?.items) ? dueData.items : [];
        const allArr = Array.isArray(listData?.cards) ? listData.cards : Array.isArray(listData?.items) ? listData.items : [];
        const todayIso = new Date().toISOString().slice(0, 10);
        const todayCount = allArr.filter((c: any) => String(c?.createdAt || c?.updatedAt || '').startsWith(todayIso)).length;
        const masteredCount = allArr.filter((c: any) => Number(c?.reps || 0) >= 3 || Number(c?.stability || 0) >= 7).length;
        setVocabStats({
          total: allArr.length,
          due: dueArr.length,
          today: todayCount,
          mastered: masteredCount,
        });
      } catch {
        // leave defaults gracefully
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  // Hydrate recent book metadata if localStorage is empty
  useEffect(() => {
    if (books.length > 0) return;
    let cancelled = false;
    fetch(apiUrl('/api/library/books'), { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !Array.isArray(d?.books) || d.books.length === 0) return;
        const picked: ContinueBookItem[] = d.books.slice(0, 4).map((b: any) => ({
          id: String(b.id),
          title: String(b.title || 'Untitled'),
          author: b.author ? String(b.author) : undefined,
          category: b.category ? String(b.category) : undefined,
          coverUrl: b.coverUrl ? String(b.coverUrl) : undefined,
          progressPct: typeof b.progressPct === 'number' ? Math.round(b.progressPct) : undefined,
        }));
        setBooks(picked);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [books.length]);

  const activeProverb = HOME_PROVERBS[proverbIdx % HOME_PROVERBS.length];

  const handleSpeakProverb = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(activeProverb.ar);
      utter.lang = 'ar-SA';
      utter.rate = 0.88;
      audioSpeechRef.current = utter;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore
    }
  }, [activeProverb.ar]);

  const handleCopyProverb = useCallback(() => {
    const text = `${activeProverb.ar}\n${isEn ? activeProverb.en : activeProverb.zh}`;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopiedProverb(true);
        window.setTimeout(() => setCopiedProverb(false), 1800);
      });
    }
  }, [activeProverb, isEn]);

  const shortCityLabel = useMemo(() => {
    const raw = (geo.locationName || '').trim();
    if (!raw) return isEn ? 'BEIJING' : '北京';
    if (raw.includes('东城') || raw.includes('西城') || raw.includes('朝阳') || raw.includes('海淀')) {
      return isEn ? 'BEIJING' : '北京';
    }
    return raw.split('·')[0].trim().slice(0, 12);
  }, [geo.locationName, isEn]);

  const clockReadout = useMemo(() => formatClockTime(now, geo.timezone), [now, geo.timezone]);

  const dispatchPromptToAi = useCallback(
    (promptText: string) => {
      const trimmed = promptText.trim();
      if (!trimmed) {
        onSelectTab('aihub');
        return;
      }
      try {
        window.sessionStorage.setItem('one_ai_pending_prompt', trimmed);
      } catch {
        // ignore
      }
      window.dispatchEvent(new CustomEvent('one-ai-dispatch', { detail: { prompt: trimmed } }));
      setCommandInput('');
      setCommandFocused(false);
      onSelectTab('aihub');
    },
    [onSelectTab],
  );

  const handleCommandSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    dispatchPromptToAi(commandInput);
  };

  const handleSelectSearchHit = (hit: UnifiedSearchResultItem) => {
    setCommandInput('');
    setCommandFocused(false);
    if (hit.module === 'library' && hit.targetId && onOpenBook) {
      onOpenBook(hit.targetId);
      return;
    }
    if (hit.module === 'personal-os') {
      window.dispatchEvent(new Event('one:open-personal-os'));
      return;
    }
    if (RETIRED_TABS.has(hit.module)) {
      onSelectTab('globe');
      return;
    }
    onSelectTab(hit.module);
  };

  const handleHistoryNavigate = (item: UnifiedHistoryItem) => {
    if (item.module === 'library' && item.targetId && onOpenBook) {
      onOpenBook(item.targetId);
      return;
    }
    if (item.module === 'personal-os') {
      window.dispatchEvent(new Event('one:open-personal-os'));
      return;
    }
    if (RETIRED_TABS.has(item.module)) {
      onSelectTab('globe');
      return;
    }
    onSelectTab(item.module);
  };

  // Real observatory metrics (zero fabricated values)
  const obs = contextSnap?.observatory;
  const totalBooks = obs?.library.totalBooks ?? contextSnap?.counts.books ?? books.length;
  const featuredBook = books[0] || (obs?.library.latestBook
    ? {
        id: obs.library.latestBook.id,
        title: obs.library.latestBook.title,
        author: obs.library.latestBook.author,
        category: obs.library.latestBook.category,
      }
    : null);

  const activeModels = obs?.ai.activeModels ?? 0;
  const totalModels = obs?.ai.totalModels ?? 0;
  const avgLatencyMs = obs?.ai.avgLatencyMs ?? 0;
  const primaryModel = obs?.ai.primaryModel || 'ONE CORE';
  const activeAiTask = contextSnap?.activeAiTask || null;
  const recentAiTasks: AiTaskRecord[] = obs?.ai.recentTasks || [];

  const totalVocabCards = Math.max(vocabStats.total, obs?.language.totalCards ?? 0);
  const dueVocabCards = Math.max(vocabStats.due, obs?.language.dueCards ?? 0);

  const recentHumanHistory: UnifiedHistoryItem[] = useMemo(() => {
    const raw = contextSnap?.recentHistory || [];
    return raw.filter((h) => !RETIRED_TABS.has(h.module)).slice(0, 4);
  }, [contextSnap?.recentHistory]);

  const activePipelineIdx = resolvePipelineStageIndex(activeAiTask);
  const pipelineStages = isEn
    ? ['Capture', 'Extract', 'Cross-Ref', 'Reason', 'Sync']
    : ['采集', '提炼', '关联', '推理', '同步'];

  const hoveredCaption = useMemo(() => {
    switch (hoveredCard) {
      case 'library':
        return isEn ? 'ARCHIVE' : '图书馆';
      case 'aihub':
        return isEn ? 'AI CORE' : 'AI 中心';
      case 'arabic-learning':
        return isEn ? 'LEXICON' : '语言中心';
      case 'interpreter':
        return isEn ? 'ACOUSTIC' : '实时翻译';
      default:
        return null;
    }
  }, [hoveredCard, isEn]);

  const isAiRunning = Boolean(
    activeAiTask && (activeAiTask.status === 'planned' || activeAiTask.status === 'executing' || activeAiTask.status === 'verifying'),
  );

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="obs-canvas relative min-h-[calc(100vh-56px)] w-full text-[var(--nh-ink)]"
    >
      <div className="mx-auto w-full max-w-[1380px] px-4 sm:px-6 lg:px-8 pt-4 sm:pt-5 pb-12 space-y-5">
        {/* ══════════════════════════════════════════════════════════════════
            TOP OBSERVATORY HEADER: Brand · Direct AI/Search Axis · Live Clock
           ══════════════════════════════════════════════════════════════════ */}
        <header className="grid grid-cols-1 lg:grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3.5 lg:gap-5">
          {/* Left: ONE [•] Brand Identity */}
          <div className="flex items-center justify-between lg:justify-start gap-3">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="text-[24px] sm:text-[26px] font-bold tracking-[0.06em] text-[#F7F4EC] leading-none">
                  ONE
                </span>
                <span
                  className="inline-flex items-center gap-1 nh-mono text-[15px] font-medium text-[#E5C07B]/85 leading-none"
                  aria-hidden="true"
                >
                  <span>[</span>
                  <span
                    className={`h-2 w-2 rounded-full ${
                      isAiRunning
                        ? 'bg-[#E05252] shadow-[0_0_8px_rgba(224,82,82,0.85)]'
                        : 'bg-[#E5C07B] shadow-[0_0_8px_rgba(229,192,123,0.75)]'
                    }`}
                  />
                  <span>]</span>
                </span>
              </div>
              <p className="mt-1 nh-mono text-[10px] tracking-[0.14em] uppercase text-[#8E96A8]">
                {isEn
                  ? 'NEURAL OBSERVATORY OS // HUMAN-AI LIVE HUB'
                  : 'NEURAL OBSERVATORY OS // 独一 · 实时人机观测中枢'}
              </p>
            </div>

            {/* Mobile compact clock */}
            <div className="text-right lg:hidden">
              <div className="nh-mono text-[14px] font-semibold text-[#F3F4F6] tracking-wider">
                {clockReadout.hhmmss}
              </div>
              <div className="nh-mono text-[10px] text-[#E5C07B]/80">
                {shortCityLabel} · {Math.round(geo.temperatureC)}°C
              </div>
            </div>
          </div>

          {/* Center: Compact Direct AI Dispatch + Cross-Module Search Axis */}
          <div ref={commandBoxRef} className="relative w-full max-w-[540px] mx-auto">
            <form
              onSubmit={handleCommandSubmit}
              className="flex items-center gap-2 rounded-[10px] border border-[rgba(229,192,123,0.22)] bg-[#0F1117]/92 px-3 py-1.5 transition-all focus-within:border-[rgba(229,192,123,0.62)] focus-within:shadow-[0_0_24px_rgba(229,192,123,0.12)]"
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-[#E5C07B]" />
              <input
                ref={commandInputRef}
                type="text"
                value={commandInput}
                onFocus={() => setCommandFocused(true)}
                onChange={(e) => setCommandInput(e.target.value)}
                placeholder={
                  isEn
                    ? 'Ask ONE AI directly, or search library, vocab & notes…'
                    : '直接向 ONE AI 下发指令，或检索书库、词卡与记录…'
                }
                className="min-w-0 flex-1 bg-transparent py-1 text-[13px] text-[#F3F4F6] placeholder:text-[#6F7889] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event('one-open-command-palette'))}
                className="hidden sm:inline-flex h-6 items-center rounded-[5px] border border-[rgba(229,192,123,0.18)] bg-[#161922] px-1.5 nh-mono text-[10px] text-[#A1A8B8] hover:text-[#F3D9A4] cursor-pointer"
                title={isEn ? 'Command Palette (Cmd/Ctrl+K)' : '命令面板 (⌘K)'}
              >
                ⌘K
              </button>
              <button
                type="submit"
                className="inline-flex h-7 items-center gap-1 rounded-[7px] bg-[#E5C07B] px-2.5 text-[11.5px] font-semibold text-[#08090C] transition-colors hover:bg-[#F3D9A4] cursor-pointer whitespace-nowrap"
              >
                <Send className="h-3 w-3" />
                <span>{isEn ? 'Run' : '对话'}</span>
              </button>
            </form>

            {commandFocused && commandInput.trim() && (
              <div className="absolute inset-x-0 top-[46px] z-40 rounded-[10px] border border-[rgba(229,192,123,0.34)] bg-[#111319]/98 p-2 shadow-[0_20px_50px_rgba(0,0,0,0.72)] backdrop-blur-md space-y-1">
                <button
                  type="button"
                  onClick={() => dispatchPromptToAi(commandInput)}
                  className="flex w-full items-center justify-between gap-2 rounded-[7px] border border-[rgba(229,192,123,0.28)] bg-[rgba(229,192,123,0.12)] px-3 py-2 text-left text-xs text-[#F3D9A4] hover:bg-[rgba(229,192,123,0.18)] cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0 font-medium">
                    <Cpu className="h-3.5 w-3.5 shrink-0 text-[#E5C07B]" />
                    <span className="truncate">
                      {isEn ? `Send to ONE AI: "${commandInput.trim()}"` : `发送给 ONE AI 处理：「${commandInput.trim()}」`}
                    </span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </button>

                <div className="flex items-center justify-between px-2.5 pt-1 pb-0.5 nh-mono text-[10.5px] text-[#8E96A8]">
                  <span>
                    {searching
                      ? isEn
                        ? 'SEARCHING INDEX…'
                        : '正在检索全站索引…'
                      : isEn
                        ? `${searchResults.length} WORKSPACE MATCHES`
                        : `${searchResults.length} 条全站索引命中`}
                  </span>
                  {searchElapsedMs !== null && <span>{searchElapsedMs}ms</span>}
                </div>

                {searchResults.length > 0 && (
                  <div className="divide-y divide-[rgba(229,192,123,0.10)]">
                    {searchResults.map((hit) => (
                      <button
                        key={hit.id}
                        type="button"
                        onClick={() => handleSelectSearchHit(hit)}
                        className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-2 text-left text-xs hover:bg-[#171B24] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[#F3F4F6] truncate">{hit.title}</div>
                          {(hit.subtitle || hit.snippet) && (
                            <div className="text-[11px] text-[#8E96A8] truncate">
                              {hit.subtitle || hit.snippet}
                            </div>
                          )}
                        </div>
                        <span className="shrink-0 nh-mono text-[10px] uppercase text-[#E5C07B]">{hit.type}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Live Tabular Clock & Real Observatory Status */}
          <div className="hidden lg:flex flex-col items-end text-right shrink-0">
            <div className="flex items-center gap-2 nh-mono text-[16px] font-medium tracking-[0.08em] text-[#F3F4F6] leading-none">
              <span>{clockReadout.hhmmss}</span>
              <span className="text-[#E5C07B]/55">//</span>
              <button
                type="button"
                onClick={handleRequestGps}
                disabled={geo.gpsPending}
                title={isEn ? 'Calibrate GPS location & weather' : '校准当前城市与实时气象'}
                className="inline-flex items-center gap-1 uppercase text-[#F3D9A4] hover:text-[#FFF1CE] transition-colors cursor-pointer disabled:opacity-50"
              >
                <MapPin className="h-3 w-3 text-[#E5C07B]" />
                <span>{shortCityLabel}</span>
                <span className="text-[12px] text-[#A1A8B8]">{Math.round(geo.temperatureC)}°C</span>
              </button>
            </div>
            <div className="mt-1.5 nh-mono text-[10px] tracking-[0.12em] uppercase text-[#8E96A8] space-y-0.5">
              <div>
                SYS:{' '}
                <span className={isAiRunning ? 'text-[#E05252]' : 'text-[#E5C07B]'}>
                  {isAiRunning
                    ? isEn
                      ? 'AI_ACTIVE'
                      : 'AI 推理运行中'
                    : isEn
                      ? 'OBSERVING_LIVE'
                      : '在线观测'}
                </span>
              </div>
              <div>
                {currentUser?.memberNumber ? `ID: ${currentUser.memberNumber}` : 'ID: GUEST'}
                <span className="mx-1.5 text-[#E5C07B]/40">//</span>
                {avgLatencyMs > 0 ? `LATENCY: ${avgLatencyMs}ms` : activeModels > 0 ? `NODES: ${activeModels} ONLINE` : 'LINK: READY'}
              </div>
            </div>
          </div>
        </header>

        {/* ══════════════════════════════════════════════════════════════════
            TOP ROW — 4 OBSERVATORY MODULE CARDS
           ══════════════════════════════════════════════════════════════════ */}
        <section
          aria-label={isEn ? 'Core Observatory Modules' : '四大核心观测模块'}
          className="relative z-10 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
        >
          {/* 01 · 图书馆 / LIBRARY & ARCHIVE */}
          <button
            type="button"
            onClick={() => (featuredBook && onOpenBook ? onOpenBook(featuredBook.id) : onSelectTab('library'))}
            onMouseEnter={() => setHoveredCard('library')}
            onMouseLeave={() => setHoveredCard((c) => (c === 'library' ? null : c))}
            className={`obs-card group relative flex flex-col justify-between p-4 text-left cursor-pointer min-h-[188px] ${
              hoveredCard === 'library' ? 'obs-card-active' : ''
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[rgba(229,192,123,0.12)]">
                <span className="text-[12.5px] font-semibold tracking-[0.04em] text-[#F3D9A4]">
                  01 · {isEn ? 'LIBRARY & ARCHIVE' : '图书馆 / LIBRARY'}
                </span>
                <BookOpen className="h-3.5 w-3.5 text-[#E5C07B]/75 group-hover:text-[#F3D9A4] transition-colors" />
              </div>

              <div className="mt-2.5 nh-mono text-[10px] tracking-[0.08em] uppercase text-[#8E96A8] truncate">
                {featuredBook
                  ? `${featuredBook.category || (isEn ? 'ACTIVE FOLIO' : '在读书目')} // ${featuredBook.title}`
                  : isEn
                    ? 'DIGITAL FOLIO ARCHIVE // STANDBY'
                    : '数字书库归档 // 就绪'}
              </div>
            </div>

            <div className="mt-3 flex items-end justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-2">
                <div className="text-[11.5px] text-[#A1A8B8] leading-snug line-clamp-2">
                  {featuredBook ? (
                    <>
                      <span className="text-[#F3F4F6] font-medium">{featuredBook.title}</span>
                      {featuredBook.author ? ` · ${featuredBook.author}` : ''}
                    </>
                  ) : (
                    <span dir="rtl" className="font-arabic text-[#E5C07B]/90">
                      ك - ت - ب · {isEn ? 'Open Digital Archive' : '进入数字书库阅读'}
                    </span>
                  )}
                </div>

                <div>
                  <div className="nh-mono text-[24px] font-semibold tracking-tight text-[#F7F4EC] leading-none">
                    {totalBooks.toLocaleString()}
                  </div>
                  <div className="mt-1 nh-mono text-[9.5px] tracking-[0.12em] uppercase text-[#7E8799]">
                    {isEn ? 'VOLUMES INDEXED' : '馆藏索引书目'}
                  </div>
                </div>
              </div>

              <ManuscriptFolioGraphic
                coverUrl={featuredBook && 'coverUrl' in featuredBook ? featuredBook.coverUrl : undefined}
                broken={brokenCover}
                onError={() => setBrokenCover(true)}
                title={featuredBook?.title}
              />
            </div>

            {/* Bottom golden conduit anchor */}
            <span
              aria-hidden="true"
              className={`hidden xl:block absolute left-1/2 -bottom-[5px] -translate-x-1/2 h-2.5 w-2.5 rounded-full border border-[#08090C] transition-all ${
                hoveredCard === 'library'
                  ? 'bg-[#FFF0C8] shadow-[0_0_12px_rgba(243,217,164,0.95)] scale-125'
                  : 'bg-[#E5C07B] shadow-[0_0_8px_rgba(229,192,123,0.65)]'
              }`}
            />
          </button>

          {/* 02 · AI中心 / AI CENTER */}
          <button
            type="button"
            onClick={() => onSelectTab('aihub')}
            onMouseEnter={() => setHoveredCard('aihub')}
            onMouseLeave={() => setHoveredCard((c) => (c === 'aihub' ? null : c))}
            className={`obs-card group relative flex flex-col justify-between p-4 text-left cursor-pointer min-h-[188px] ${
              hoveredCard === 'aihub' || isAiRunning ? 'obs-card-active' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[rgba(229,192,123,0.12)]">
              <span className="text-[12.5px] font-semibold tracking-[0.04em] text-[#F3D9A4]">
                02 · {isEn ? 'AI CENTER' : 'AI中心 / AI CENTER'}
              </span>
              <Cpu className="h-3.5 w-3.5 text-[#E5C07B]/75 group-hover:text-[#F3D9A4] transition-colors" />
            </div>

            <div className="mt-3 flex items-center justify-between gap-2 flex-1">
              <NeuralNetworkGraphic active={hoveredCard === 'aihub' || isAiRunning} />

              <div className="min-w-0 flex-1 text-right space-y-2">
                <div>
                  <div className="nh-mono text-[22px] font-semibold text-[#F7F4EC] leading-none">
                    {activeModels > 0 ? `${activeModels}/${Math.max(activeModels, totalModels)}` : 'ONE'}
                  </div>
                  <div className="mt-1 nh-mono text-[9.5px] tracking-[0.11em] uppercase text-[#7E8799]">
                    {isEn ? 'MODELS ONLINE' : '在线推理引擎'}
                  </div>
                </div>

                <div className="pt-1 border-t border-[rgba(229,192,123,0.10)] space-y-0.5">
                  <div className="nh-mono text-[10px] text-[#E5C07B] truncate" title={primaryModel}>
                    {primaryModel}
                  </div>
                  <div className="nh-mono text-[10px] text-[#8E96A8]">
                    {avgLatencyMs > 0
                      ? `${avgLatencyMs} ms · ${isEn ? 'AVG' : '均延'}`
                      : isAiRunning
                        ? isEn
                          ? 'EXECUTING…'
                          : '正在执行任务…'
                        : isEn
                          ? 'READY FOR PROMPT'
                          : '待命 · 随时推理'}
                  </div>
                </div>
              </div>
            </div>

            <span
              aria-hidden="true"
              className={`hidden xl:block absolute left-1/2 -bottom-[5px] -translate-x-1/2 h-2.5 w-2.5 rounded-full border border-[#08090C] transition-all ${
                hoveredCard === 'aihub' || isAiRunning
                  ? 'bg-[#FFF0C8] shadow-[0_0_12px_rgba(243,217,164,0.95)] scale-125'
                  : 'bg-[#E5C07B] shadow-[0_0_8px_rgba(229,192,123,0.65)]'
              }`}
            />
          </button>

          {/* 03 · 语言中心 / LANGUAGE CENTER */}
          <button
            type="button"
            onClick={() => onSelectTab('arabic-learning')}
            onMouseEnter={() => setHoveredCard('arabic-learning')}
            onMouseLeave={() => setHoveredCard((c) => (c === 'arabic-learning' ? null : c))}
            className={`obs-card group relative flex flex-col justify-between p-4 text-left cursor-pointer min-h-[188px] ${
              hoveredCard === 'arabic-learning' ? 'obs-card-active' : ''
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[rgba(229,192,123,0.12)]">
                <span className="text-[12.5px] font-semibold tracking-[0.04em] text-[#F3D9A4]">
                  03 · {isEn ? 'LANGUAGE CENTER' : '语言中心 / LANGUAGE'}
                </span>
                <GraduationCap className="h-3.5 w-3.5 text-[#E5C07B]/75 group-hover:text-[#F3D9A4] transition-colors" />
              </div>

              <div className="mt-2.5 flex items-start justify-between gap-2">
                <span className="nh-mono text-[9.5px] tracking-[0.11em] uppercase text-[#8E96A8] pt-1">
                  FSRS MATRIX
                </span>
                {/* Stacked Root Card Slot */}
                <div className="obs-slot px-2.5 py-1.5 text-right border-[rgba(229,192,123,0.22)]">
                  <div
                    dir="rtl"
                    className="font-arabic text-[12.5px] text-[#F3D9A4] leading-snug"
                    style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
                  >
                    ك - ت - ب <span className="nh-mono text-[10px] text-[#8E96A8]">(k-t-b)</span>
                  </div>
                  <div
                    dir="rtl"
                    className="font-arabic text-[11px] text-[#A1A8B8] leading-snug"
                    style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
                  >
                    كاتب · كتاب · مكتبة
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-2.5 flex items-end justify-between gap-2">
              <div>
                <div className="nh-mono text-[24px] font-semibold tracking-tight text-[#F7F4EC] leading-none">
                  {totalVocabCards.toLocaleString()}
                </div>
                <div className="mt-1 nh-mono text-[9.5px] tracking-[0.1em] uppercase text-[#7E8799]">
                  {isEn
                    ? `CARDS · ${dueVocabCards} DUE`
                    : `词卡总数 · ${dueVocabCards} 待复习`}
                </div>
              </div>
              <FsrsCurveGraphic />
            </div>

            <span
              aria-hidden="true"
              className={`hidden xl:block absolute left-1/2 -bottom-[5px] -translate-x-1/2 h-2.5 w-2.5 rounded-full border border-[#08090C] transition-all ${
                hoveredCard === 'arabic-learning'
                  ? 'bg-[#FFF0C8] shadow-[0_0_12px_rgba(243,217,164,0.95)] scale-125'
                  : 'bg-[#E5C07B] shadow-[0_0_8px_rgba(229,192,123,0.65)]'
              }`}
            />
          </button>

          {/* 04 · 实时翻译 / REAL-TIME TRANSLATION */}
          <button
            type="button"
            onClick={() => onSelectTab('interpreter')}
            onMouseEnter={() => setHoveredCard('interpreter')}
            onMouseLeave={() => setHoveredCard((c) => (c === 'interpreter' ? null : c))}
            className={`obs-card group relative flex flex-col justify-between p-4 text-left cursor-pointer min-h-[188px] ${
              hoveredCard === 'interpreter' ? 'obs-card-active' : ''
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[rgba(229,192,123,0.12)]">
                <span className="text-[12.5px] font-semibold tracking-[0.04em] text-[#F3D9A4]">
                  04 · {isEn ? 'REAL-TIME TRANSLATION' : '实时翻译 / TRANSLATION'}
                </span>
                <Languages className="h-3.5 w-3.5 text-[#E5C07B]/75 group-hover:text-[#F3D9A4] transition-colors" />
              </div>

              <div className="mt-2.5 flex items-center justify-between nh-mono text-[9.5px] tracking-[0.11em] uppercase text-[#8E96A8]">
                <span>{isEn ? 'VOICE INTERPRET RELAY' : '实时同声声学链路'}</span>
                <span className="text-[#E5C07B]">
                  {obs?.translation.latestTimestamp ? formatIsoClock(obs.translation.latestTimestamp) : 'READY'}
                </span>
              </div>
            </div>

            {/* Symmetric Champagne-Gold Acoustic Waveform */}
            <div className="my-2.5 flex h-[32px] items-center justify-between gap-[2px] px-0.5" aria-hidden="true">
              {WAVEFORM_BARS.map((pct, i) => (
                <span
                  key={i}
                  className="w-[2px] rounded-full transition-all duration-300"
                  style={{
                    height: `${Math.max(18, pct)}%`,
                    backgroundColor: hoveredCard === 'interpreter' ? '#F6DFB0' : '#E5C07B',
                    opacity: hoveredCard === 'interpreter' ? 0.92 : 0.48 + (pct / 220),
                  }}
                />
              ))}
            </div>

            {/* Live Transcript / Bilingual Slot */}
            <div className="obs-slot px-3 py-2 border-[rgba(229,192,123,0.16)]">
              {obs?.translation.latestTitle ? (
                <div className="space-y-0.5">
                  <div className="text-[11.5px] text-[#F3F4F6] truncate">{obs.translation.latestTitle}</div>
                  <div className="nh-mono text-[10px] text-[#8E96A8]">
                    {isEn ? 'Click to resume live translation' : '点击进入同声传译工作台'}
                  </div>
                </div>
              ) : (
                <div className="space-y-0.5">
                  <div
                    dir="rtl"
                    className="font-arabic text-[12px] text-[#F3D9A4] truncate text-right"
                    style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
                  >
                    {activeProverb.ar}
                  </div>
                  <div className="text-[11px] text-[#A1A8B8] truncate">
                    {isEn ? activeProverb.en : activeProverb.zh}
                  </div>
                </div>
              )}
            </div>

            <span
              aria-hidden="true"
              className={`hidden xl:block absolute left-1/2 -bottom-[5px] -translate-x-1/2 h-2.5 w-2.5 rounded-full border border-[#08090C] transition-all ${
                hoveredCard === 'interpreter'
                  ? 'bg-[#FFF0C8] shadow-[0_0_12px_rgba(243,217,164,0.95)] scale-125'
                  : 'bg-[#E5C07B] shadow-[0_0_8px_rgba(229,192,123,0.65)]'
              }`}
            />
          </button>
        </section>

        {/* ══════════════════════════════════════════════════════════════════
            CENTERPIECE: CURVED GOLDEN SYNAPTIC CONDUITS + ONE ORB + FLANKING LIVE TRACKS
           ══════════════════════════════════════════════════════════════════ */}
        <section
          aria-label={isEn ? 'Central Neural Transmission Hub' : '中央传送中枢与人机实时状态'}
          className="relative pt-1 xl:pt-12"
        >
          {/* Desktop Curved Luminous Bezier Conduits connecting the 4 top cards into the center ONE orb */}
          <svg
            viewBox="0 0 1200 290"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="pointer-events-none hidden xl:block absolute -top-5 left-0 right-0 h-[290px] w-full z-0"
          >
            <defs>
              <linearGradient id="obs-gold-left" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#E5C07B" stopOpacity="0.95" />
                <stop offset="55%" stopColor="#F3D9A4" stopOpacity="0.65" />
                <stop offset="100%" stopColor="#E5C07B" stopOpacity="0.92" />
              </linearGradient>
              <linearGradient id="obs-gold-right" x1="100%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#E5C07B" stopOpacity="0.95" />
                <stop offset="55%" stopColor="#F3D9A4" stopOpacity="0.65" />
                <stop offset="100%" stopColor="#E5C07B" stopOpacity="0.92" />
              </linearGradient>
              <filter id="obs-conduit-glow" x="-10%" y="-10%" width="120%" height="120%">
                <feGaussianBlur stdDeviation="2.6" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Conduit 01: Library (x=150) -> Center Orb Left (x=512, y=188) */}
            <path
              d="M 150 4 C 150 142, 345 102, 412 152 C 454 184, 480 188, 512 188"
              fill="none"
              stroke="url(#obs-gold-left)"
              strokeWidth={hoveredCard === 'library' ? 2.4 : 1.35}
              strokeOpacity={hoveredCard === 'library' ? 0.98 : 0.55}
              filter="url(#obs-conduit-glow)"
              className={hoveredCard === 'library' ? 'nh-signal-line-active' : undefined}
            />
            <path
              d="M 150 4 C 150 148, 355 112, 416 158 C 456 188, 482 193, 512 193"
              fill="none"
              stroke="#E5C07B"
              strokeWidth="0.7"
              strokeOpacity={hoveredCard === 'library' ? 0.55 : 0.22}
            />

            {/* Conduit 02: AI Center (x=450) -> Center Orb Upper-Left (x=548, y=132) */}
            <path
              d="M 450 4 C 450 86, 495 104, 548 134"
              fill="none"
              stroke="url(#obs-gold-left)"
              strokeWidth={hoveredCard === 'aihub' || isAiRunning ? 2.4 : 1.35}
              strokeOpacity={hoveredCard === 'aihub' || isAiRunning ? 0.98 : 0.58}
              filter="url(#obs-conduit-glow)"
              className={hoveredCard === 'aihub' || isAiRunning ? 'nh-signal-line-active' : undefined}
            />

            {/* Conduit 03: Language Center (x=750) -> Center Orb Upper-Right (x=652, y=132) */}
            <path
              d="M 750 4 C 750 86, 705 104, 652 134"
              fill="none"
              stroke="url(#obs-gold-right)"
              strokeWidth={hoveredCard === 'arabic-learning' ? 2.4 : 1.35}
              strokeOpacity={hoveredCard === 'arabic-learning' ? 0.98 : 0.58}
              filter="url(#obs-conduit-glow)"
              className={hoveredCard === 'arabic-learning' ? 'nh-signal-line-active' : undefined}
            />

            {/* Conduit 04: Live Translation (x=1050) -> Center Orb Right (x=688, y=188) */}
            <path
              d="M 1050 4 C 1050 142, 855 102, 788 152 C 746 184, 720 188, 688 188"
              fill="none"
              stroke="url(#obs-gold-right)"
              strokeWidth={hoveredCard === 'interpreter' ? 2.4 : 1.35}
              strokeOpacity={hoveredCard === 'interpreter' ? 0.98 : 0.55}
              filter="url(#obs-conduit-glow)"
              className={hoveredCard === 'interpreter' ? 'nh-signal-line-active' : undefined}
            />
            <path
              d="M 1050 4 C 1050 148, 845 112, 784 158 C 744 188, 718 193, 688 193"
              fill="none"
              stroke="#E5C07B"
              strokeWidth="0.7"
              strokeOpacity={hoveredCard === 'interpreter' ? 0.55 : 0.22}
            />

            {/* Subtle Conduit Labels */}
            <text x="380" y="64" textAnchor="middle" fill="#D8C294" fillOpacity="0.72" fontSize="10.5" fontFamily="monospace">
              [ {isEn ? 'REASONING SYNAPSE →' : '认知流 →'} ]
            </text>
            <text x="820" y="64" textAnchor="middle" fill="#D8C294" fillOpacity="0.72" fontSize="10.5" fontFamily="monospace">
              [ {isEn ? 'LEXICON SYNC →' : '词根同步 →'} ]
            </text>
            <text x="278" y="138" textAnchor="middle" fill="#D8C294" fillOpacity="0.7" fontSize="10.5" fontFamily="monospace">
              [ {isEn ? 'MANUSCRIPT STREAM →' : '文档流 →'} ]
            </text>
            <text x="922" y="138" textAnchor="middle" fill="#D8C294" fillOpacity="0.7" fontSize="10.5" fontFamily="monospace">
              [ {isEn ? 'ACOUSTIC WAVE →' : '语音流 →'} ]
            </text>

            {/* Floating Arabic Root Glyphs along the golden paths */}
            <text x="415" y="138" fill="#F3D9A4" fillOpacity="0.78" fontSize="15" fontFamily="'Amiri', serif">ك</text>
            <text x="382" y="170" fill="#E5C07B" fillOpacity="0.7" fontSize="15" fontFamily="'Amiri', serif">ت</text>
            <text x="464" y="96" fill="#E5C07B" fillOpacity="0.65" fontSize="14" fontFamily="'Amiri', serif">ب</text>
            <text x="728" y="96" fill="#F3D9A4" fillOpacity="0.72" fontSize="14" fontFamily="'Amiri', serif">ب</text>
            <text x="795" y="168" fill="#E5C07B" fillOpacity="0.78" fontSize="15" fontFamily="'Amiri', serif">ك</text>
            <text x="936" y="102" fill="#E5C07B" fillOpacity="0.62" fontSize="14" fontFamily="'Amiri', serif">ك</text>
          </svg>

          {/* 3-Column Stage: Human Live State | Center ONE Orb & Axiom | AI Live Cognition */}
          <div className="relative z-10 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(340px,1.18fr)_minmax(0,1fr)] gap-5 items-end">
            {/* LEFT FLANKING CARD: HUMAN LIVE STATE // 我在干什么 */}
            <div className="obs-card order-2 xl:order-1 p-4 space-y-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-[#E5C07B] shadow-[0_0_8px_rgba(229,192,123,0.75)]" />
                  <h2 className="text-[13px] font-semibold tracking-[0.04em] text-[#F3D9A4]">
                    {isEn ? 'HUMAN LIVE STATE' : 'HUMAN LIVE STATE // 我在干什么'}
                  </h2>
                </div>
                <p className="mt-0.5 text-[11px] text-[#7E8799]">
                  {isEn ? 'User Real-Time Activity Stream' : '用户实时活动轨道'}
                </p>
              </div>

              <div className="space-y-2">
                {/* Slot 1: Latest Real Action or Live Translation */}
                <button
                  type="button"
                  onClick={() =>
                    recentHumanHistory[0]
                      ? handleHistoryNavigate(recentHumanHistory[0])
                      : onSelectTab('interpreter')
                  }
                  className="obs-slot w-full px-3 py-2 text-left transition-colors hover:border-[rgba(229,192,123,0.42)] cursor-pointer flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex items-center gap-2 text-[12px]">
                    <span className="nh-mono text-[10.5px] font-semibold text-[#E5C07B] shrink-0">
                      {recentHumanHistory[0] ? mapModuleLabel(recentHumanHistory[0].module, isEn).code : '04'}
                    </span>
                    <span className="nh-mono text-[10.5px] text-[#A1A8B8] shrink-0">
                      {recentHumanHistory[0]
                        ? `${mapModuleLabel(recentHumanHistory[0].module, isEn).name} //`
                        : isEn
                          ? 'TRANSLATE //'
                          : '实时翻译 //'}
                    </span>
                    <span className="text-[#F3F4F6] truncate">
                      {recentHumanHistory[0]
                        ? recentHumanHistory[0].title
                        : obs?.translation.latestTitle
                          ? obs.translation.latestTitle
                          : isEn
                            ? 'Ready for live voice session'
                            : '点击开启同声传译会话'}
                    </span>
                  </div>
                </button>

                {/* Slot 2: Library Reading */}
                <button
                  type="button"
                  onClick={() => (featuredBook && onOpenBook ? onOpenBook(featuredBook.id) : onSelectTab('library'))}
                  className="obs-slot w-full px-3 py-2 text-left transition-colors hover:border-[rgba(229,192,123,0.42)] cursor-pointer flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex items-center gap-2 text-[12px]">
                    <span className="nh-mono text-[10.5px] font-semibold text-[#E5C07B] shrink-0">01</span>
                    <span className="nh-mono text-[10.5px] text-[#A1A8B8] shrink-0">
                      {isEn ? 'LIBRARY //' : '图书馆 //'}
                    </span>
                    <span className="text-[#F3F4F6] truncate">
                      {featuredBook
                        ? featuredBook.title
                        : isEn
                          ? `${totalBooks} volumes ready`
                          : `馆藏 ${totalBooks} 本可阅读`}
                    </span>
                  </div>
                  {featuredBook && 'progressPct' in featuredBook && typeof featuredBook.progressPct === 'number' && (
                    <span className="nh-mono text-[10px] text-[#E5C07B] shrink-0">{featuredBook.progressPct}%</span>
                  )}
                </button>

                {/* Slot 3: Language Learning */}
                <button
                  type="button"
                  onClick={() => onSelectTab('arabic-learning')}
                  className="obs-slot w-full px-3 py-2 text-left transition-colors hover:border-[rgba(229,192,123,0.42)] cursor-pointer flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex items-center gap-2 text-[12px]">
                    <span className="nh-mono text-[10.5px] font-semibold text-[#E5C07B] shrink-0">03</span>
                    <span className="nh-mono text-[10.5px] text-[#A1A8B8] shrink-0">
                      {isEn ? 'LANGUAGE //' : '语言中心 //'}
                    </span>
                    <span className="text-[#F3F4F6] truncate">
                      {dueVocabCards > 0
                        ? isEn
                          ? `${dueVocabCards} cards due for FSRS review`
                          : `${dueVocabCards} 张词卡待 FSRS 复习`
                        : totalVocabCards > 0
                          ? isEn
                            ? `${totalVocabCards} cards synced (${vocabStats.mastered} mastered)`
                            : `已同步 ${totalVocabCards} 张词卡（已掌握 ${vocabStats.mastered}）`
                          : isEn
                            ? 'Start Arabic root & FSRS practice'
                            : '开始阿拉伯语词根与 FSRS 精练'}
                    </span>
                  </div>
                </button>
              </div>
            </div>

            {/* CENTER COLUMN: GOLDEN PARTICLE ORB + LIVE TRANSMISSION AXIOM CARD */}
            <div className="order-1 xl:order-2 flex flex-col items-center">
              <div className="mb-1 nh-mono text-[11px] tracking-[0.18em] text-[#E5C07B]/85">
                {isEn ? 'CENTRAL TRANSMISSION HUB' : '中央传送中枢'}
              </div>

              <GoldenParticleOrb
                activeLabel={hoveredCaption}
                onClick={() => {
                  commandInputRef.current?.focus();
                  setCommandFocused(true);
                }}
                ariaLabel={isEn ? 'Focus ONE AI command bar' : '聚焦 ONE AI 顶部指令输入栏'}
              />

              {/* Below-Orb Live Bilingual Axiom & Relay Card */}
              <div className="obs-card -mt-3 w-full max-w-[430px] px-4 py-3.5 text-center space-y-2.5 border-[rgba(229,192,123,0.28)] shadow-[0_18px_42px_rgba(0,0,0,0.65)]">
                <div className="relative">
                  <p
                    dir="rtl"
                    lang="ar"
                    className="font-arabic text-[19px] sm:text-[21px] leading-[1.5] text-[#F7F4EC]"
                    style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
                  >
                    {activeProverb.ar}
                  </p>
                  <p className="mt-0.5 text-[12px] text-[#A1A8B8] leading-relaxed">
                    {isEn ? activeProverb.en : activeProverb.zh}
                  </p>
                </div>

                {/* Mini Champagne-Gold Waveform + Controls */}
                <div className="flex items-center justify-center gap-3">
                  <div className="flex h-[20px] items-center gap-[2px]" aria-hidden="true">
                    {MINI_WAVEFORM_BARS.map((pct, idx) => (
                      <span
                        key={idx}
                        className="w-[2px] rounded-full bg-[#E5C07B]"
                        style={{ height: `${Math.max(22, pct)}%`, opacity: 0.4 + pct / 180 }}
                      />
                    ))}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setProverbIdx((i) => (i + 1) % HOME_PROVERBS.length)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] border border-[rgba(229,192,123,0.16)] bg-[#0C0E13] text-[#A1A8B8] hover:border-[rgba(229,192,123,0.45)] hover:text-[#F3D9A4] cursor-pointer"
                      title={isEn ? 'Next proverb' : '换一句'}
                    >
                      <RefreshCw className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={handleSpeakProverb}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] border border-[rgba(229,192,123,0.16)] bg-[#0C0E13] text-[#A1A8B8] hover:border-[rgba(229,192,123,0.45)] hover:text-[#F3D9A4] cursor-pointer"
                      title={isEn ? 'Speak Arabic' : '朗读阿拉伯语'}
                    >
                      <Volume2 className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyProverb}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] border border-[rgba(229,192,123,0.16)] bg-[#0C0E13] text-[#A1A8B8] hover:border-[rgba(229,192,123,0.45)] hover:text-[#F3D9A4] cursor-pointer"
                      title={isEn ? 'Copy proverb' : '复制'}
                    >
                      {copiedProverb ? <Check className="h-3 w-3 text-[#E5C07B]" /> : <Copy className="h-3 w-3" />}
                    </button>
                  </div>
                </div>

                {/* Status line */}
                <div className="flex items-center justify-center gap-1.5 nh-mono text-[10px] tracking-[0.12em] uppercase">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isAiRunning ? 'bg-[#E05252]' : 'bg-[#E5C07B]'
                    }`}
                  />
                  <span className={isAiRunning ? 'text-[#E05252]' : 'text-[#E5C07B]'}>
                    {isAiRunning
                      ? isEn
                        ? 'LIVE TRANSMITTING // AI RUNNING'
                        : '数据实时传送中 // AI 正在协同'
                      : isEn
                        ? 'OBSERVATORY SYNCED // READY'
                        : '中枢链路就绪 // 实时同步'}
                  </span>
                </div>

                {/* Clickable 4-Module Relay Strip */}
                <div className="pt-2 border-t border-[rgba(229,192,123,0.12)] flex items-center justify-center flex-wrap gap-1.5 nh-mono text-[10px] tracking-[0.08em] text-[#9AA3B5]">
                  <button type="button" onClick={() => onSelectTab('library')} className="hover:text-[#F3D9A4] cursor-pointer">
                    {isEn ? 'LIBRARY' : '图书馆'}
                  </button>
                  <span className="text-[#E5C07B]/50">⇄</span>
                  <button type="button" onClick={() => onSelectTab('aihub')} className="hover:text-[#F3D9A4] cursor-pointer">
                    AI
                  </button>
                  <span className="text-[#E5C07B]/50">⇄</span>
                  <button type="button" onClick={() => onSelectTab('interpreter')} className="hover:text-[#F3D9A4] cursor-pointer">
                    {isEn ? 'TRANSLATION' : '翻译'}
                  </button>
                  <span className="text-[#E5C07B]/50">⇄</span>
                  <button type="button" onClick={() => onSelectTab('arabic-learning')} className="hover:text-[#F3D9A4] cursor-pointer">
                    {isEn ? 'LEXICON' : '词库'}
                  </button>
                </div>
              </div>
            </div>

            {/* RIGHT FLANKING CARD: AI LIVE COGNITION // AI 正在干什么 */}
            <button
              type="button"
              onClick={() => onSelectTab('aihub')}
              className="obs-card order-3 p-4 text-left space-y-3 cursor-pointer hover:border-[rgba(229,192,123,0.42)]"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        isAiRunning
                          ? 'bg-[#E05252] shadow-[0_0_8px_rgba(224,82,82,0.85)]'
                          : 'bg-[#E5C07B] shadow-[0_0_8px_rgba(229,192,123,0.75)]'
                      }`}
                    />
                    <h2 className="text-[13px] font-semibold tracking-[0.04em] text-[#F3D9A4]">
                      {isEn ? 'AI LIVE COGNITION' : 'AI LIVE COGNITION // AI 正在干什么'}
                    </h2>
                  </div>
                  <span className="nh-mono text-[10px] text-[#8E96A8]">
                    {isAiRunning ? 'LIVE' : 'IDLE'}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-[#7E8799]">
                  {isEn ? 'AI Real-Time Cognitive Pipeline' : 'AI 实时认知推理管线'}
                </p>
              </div>

              {/* 5-Stage Horizontal Cognitive Pipeline */}
              <div className="grid grid-cols-5 gap-1.5">
                {pipelineStages.map((stage, idx) => {
                  const isCurrent = activePipelineIdx === idx;
                  const isPassed = activePipelineIdx > idx;
                  const isStandbyEnd = activePipelineIdx === -1 && idx === 4;
                  return (
                    <div
                      key={stage}
                      className={`rounded-[7px] border px-1.5 py-2 text-center transition-all ${
                        isCurrent
                          ? 'border-[#E5C07B] bg-[rgba(229,192,123,0.16)] shadow-[0_0_16px_rgba(229,192,123,0.18)]'
                          : isStandbyEnd
                            ? 'border-[rgba(229,192,123,0.34)] bg-[rgba(229,192,123,0.08)]'
                            : isPassed
                              ? 'border-[rgba(229,192,123,0.24)] bg-[#141720]'
                              : 'border-[rgba(229,192,123,0.10)] bg-[#0C0E13]'
                      }`}
                    >
                      <div className="nh-mono text-[9px] text-[#7E8799]">0{idx + 1}</div>
                      <div
                        className={`mt-1 text-[10.5px] font-medium truncate ${
                          isCurrent || isStandbyEnd ? 'text-[#F3D9A4]' : isPassed ? 'text-[#D6DCE8]' : 'text-[#8E96A8]'
                        }`}
                      >
                        {stage}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Real Active Task or Calm Standby Readout */}
              <div className="obs-slot px-3 py-2 border-[rgba(229,192,123,0.14)] space-y-0.5">
                <div className="nh-mono text-[10px] uppercase tracking-[0.08em] text-[#8E96A8]">
                  {activeAiTask
                    ? `${activeAiTask.model} · ${activeAiTask.status.toUpperCase()}`
                    : recentAiTasks[0]
                      ? `${isEn ? 'LAST RUN' : '最近任务'} · ${recentAiTasks[0].model}`
                      : isEn
                        ? 'STANDBY · ONE CORE'
                        : '待命 · ONE AI 引擎'}
                </div>
                <div className="text-[12px] text-[#F3F4F6] truncate">
                  {activeAiTask
                    ? activeAiTask.goal
                    : recentAiTasks[0]
                      ? recentAiTasks[0].goal
                      : isEn
                        ? 'Ready — type an instruction above to wake ONE AI'
                        : '就绪 — 在顶栏输入指令即可唤醒 ONE AI 执行推理'}
                </div>
              </div>
            </button>
          </div>
        </section>

        {/* ══════════════════════════════════════════════════════════════════
            BOTTOM STRIP: LIVE DUAL-TRACK TIMELINE // 人机双轨实时活动流
           ══════════════════════════════════════════════════════════════════ */}
        <section
          aria-label={isEn ? 'Live Dual-Track Timeline' : '人机双轨实时活动流'}
          className="pt-2 space-y-3"
        >
          <div className="flex items-center justify-between gap-2 px-0.5">
            <h2 className="nh-mono text-[11.5px] font-semibold tracking-[0.12em] uppercase text-[#E5C07B]">
              {isEn
                ? 'LIVE DUAL-TRACK TIMELINE'
                : 'LIVE DUAL-TRACK TIMELINE // 人机双轨实时活动流'}
            </h2>
            <span className="nh-mono text-[10px] text-[#7E8799]">
              {contextSnap?.authenticated
                ? isEn
                  ? 'PRIVATE USER-SCOPED STREAM'
                  : '个人隔离真实活动流'
                : isEn
                  ? 'SIGN IN TO PERSIST TIMELINE'
                  : '登录后同步个人活动轨迹'}
            </span>
          </div>

          <div className="obs-card grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[rgba(229,192,123,0.14)]">
            {/* LEFT TRACK: HUMAN ACTIVITY TIMELINE · 我在干什么 */}
            <div className="p-4 space-y-3">
              <div className="flex items-center gap-2 nh-mono text-[10.5px] tracking-[0.1em] uppercase text-[#F3D9A4]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#E5C07B]" />
                <span>
                  {isEn ? '[ HUMAN ACTIVITY TIMELINE ]' : '[ HUMAN ACTIVITY TIMELINE · 我在干什么 ]'}
                </span>
              </div>

              {recentHumanHistory.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 pt-1 border-t border-[rgba(229,192,123,0.10)]">
                  {recentHumanHistory.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleHistoryNavigate(item)}
                      className="group text-left space-y-1 rounded-[6px] p-1.5 -m-1.5 hover:bg-[#171B24] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 nh-mono text-[11px] font-semibold text-[#E5C07B]">
                        <span>{formatIsoClock(item.timestamp)}</span>
                        <span className="text-[9.5px] text-[#7E8799]">
                          {mapModuleLabel(item.module, isEn).code}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-[#D6DCE8] group-hover:text-[#F7F4EC] line-clamp-2 leading-snug">
                        {item.title}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="pt-2 border-t border-[rgba(229,192,123,0.10)] text-[12px] text-[#7E8799]">
                  {isEn
                    ? 'No recent human activity recorded yet. Open Library, Language, or Live Translation to start your timeline.'
                    : '暂无近期操作记录。进入图书馆、语言中心或实时翻译后，您的真实活动轨迹将实时呈现于此。'}
                </div>
              )}
            </div>

            {/* RIGHT TRACK: AI COGNITION TIMELINE · AI 正在干什么 */}
            <div className="p-4 space-y-3">
              <div className="flex items-center gap-2 nh-mono text-[10.5px] tracking-[0.1em] uppercase text-[#F3D9A4]">
                <span className={`h-1.5 w-1.5 rounded-full ${isAiRunning ? 'bg-[#E05252]' : 'bg-[#E5C07B]'}`} />
                <span>
                  {isEn ? '[ AI COGNITION TIMELINE ]' : '[ AI COGNITION TIMELINE · AI 正在干什么 ]'}
                </span>
              </div>

              {recentAiTasks.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 pt-1 border-t border-[rgba(229,192,123,0.10)]">
                  {recentAiTasks.slice(0, 4).map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => onSelectTab('aihub')}
                      className="group text-left space-y-1 rounded-[6px] p-1.5 -m-1.5 hover:bg-[#171B24] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 nh-mono text-[11px] font-semibold text-[#E5C07B]">
                        <span>{formatIsoClock(task.updatedAt || task.createdAt)}</span>
                        <span className="text-[9.5px] uppercase text-[#7E8799] truncate">
                          {task.status}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-[#D6DCE8] group-hover:text-[#F7F4EC] line-clamp-2 leading-snug">
                        {task.goal}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="pt-2 border-t border-[rgba(229,192,123,0.10)] text-[12px] text-[#7E8799]">
                  {isEn
                    ? 'AI Cognition Track is standing by. Issue a prompt above or in AI Center to observe real-time reasoning steps.'
                    : 'AI 认知轨道待命中。在顶部指令栏或 AI 中心发起对话后，推理步骤与结果将在此实时留痕。'}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
