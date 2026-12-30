import React from 'react';
import {
  Activity,
  BookOpen,
  Brain,
  CloudSun,
  Code2,
  Compass,
  Cpu,
  GitBranch,
  Globe,
  Languages,
  LayoutGrid,
  Palette,
  Plane,
  RotateCcw,
  Search,
  Shield,
  Target,
  Users,
  Wrench,
} from 'lucide-react';
import type { AiStudioTab } from './AiCenterStudioDrawer.tsx';
import type { MuseSurface } from '../../utils/museThreads.ts';

export type SlashHubEngineMode =
  | 'auto'
  | 'fast'
  | 'think'
  | 'research'
  | 'build'
  | 'writing'
  | 'draw'
  | 'council'
  | 'futures';

export interface SlashCommandItem {
  id: string;
  command: string;
  zhLabel: string;
  enLabel: string;
  zhDesc: string;
  enDesc: string;
  icon: React.ComponentType<{ className?: string }>;
  action:
    | {
        kind: 'prefill';
        zhText: string;
        enText: string;
        mode?: 'general' | 'deep' | 'research' | 'code' | 'translate';
        hubMode?: SlashHubEngineMode;
      }
    | { kind: 'studio'; tab: AiStudioTab }
    | { kind: 'surface'; surface: MuseSurface }
    | { kind: 'clear' };
}

export const AI_SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: 'research',
    command: '/research',
    zhLabel: '深度联网调研',
    enLabel: 'Deep Web Research',
    zhDesc: '多源检索、交叉核验并附带原始来源链接',
    enDesc: 'Multi-source web research with verified citations',
    icon: Search,
    action: {
      kind: 'prefill',
      zhText: '深度调研并给出可靠来源链接：',
      enText: 'Deep research with verified sources: ',
      mode: 'research',
      hubMode: 'research',
    },
  },
  {
    id: 'think',
    command: '/think',
    zhLabel: '深度思考推演',
    enLabel: 'Deep Think Reasoning',
    zhDesc: '启用 System-2 深度链式推理、数学证明与严密拆解',
    enDesc: 'Enable System-2 deep chain-of-thought reasoning & formal analysis',
    icon: Brain,
    action: {
      kind: 'prefill',
      zhText: '请深度思考并逐步推导：',
      enText: 'Think deeply step by step about: ',
      mode: 'deep',
      hubMode: 'think',
    },
  },
  {
    id: 'code',
    command: '/code',
    zhLabel: '代码画布与实时预览',
    enLabel: 'Code Canvas & Live Preview',
    zhDesc: '编写 React / HTML / SVG / Python 并在右侧实时运行预览',
    enDesc: 'Build interactive React, HTML, SVG, or Python with live canvas preview',
    icon: Code2,
    action: {
      kind: 'prefill',
      zhText: '帮我编写并实时预览：',
      enText: 'Build with live preview: ',
      mode: 'code',
      hubMode: 'build',
    },
  },
  {
    id: 'council',
    command: '/council',
    zhLabel: '智核议会圆桌辩论',
    enLabel: 'Sovereign Council Debate',
    zhDesc: '召唤多视角智核围绕复杂决策进行两轮交锋辩论',
    enDesc: 'Convene multi-perspective council debate on complex decisions',
    icon: Users,
    action: {
      kind: 'prefill',
      zhText: '召开智核议会多角度辩论：',
      enText: 'Convene a multi-perspective council debate on: ',
      mode: 'deep',
      hubMode: 'council',
    },
  },
  {
    id: 'futures',
    command: '/futures',
    zhLabel: '量子未来分叉推演',
    enLabel: 'Quantum Futures Simulation',
    zhDesc: '生成激进 / 最优 / 逆向三条 1 年与 5 年平行推演路径',
    enDesc: 'Simulate 3 parallel 1Y/5Y future timelines with tipping points',
    icon: GitBranch,
    action: {
      kind: 'prefill',
      zhText: '进行量子未来分叉推演：',
      enText: 'Simulate 3 branching future scenarios for: ',
      mode: 'deep',
      hubMode: 'futures',
    },
  },
  {
    id: 'draw',
    command: '/draw',
    zhLabel: '高清艺术绘图',
    enLabel: 'Generate Artwork',
    zhDesc: '以水墨、建筑、编辑摄影或海报风格生成高清图像',
    enDesc: 'Generate high-resolution artwork in editorial, sumi, or photo style',
    icon: Palette,
    action: {
      kind: 'prefill',
      zhText: '',
      enText: '',
      mode: 'general',
      hubMode: 'draw',
    },
  },
  {
    id: 'translate',
    command: '/translate',
    zhLabel: '双语专业精译',
    enLabel: 'Bilingual Precision Translate',
    zhDesc: '中 / 英 / 阿法律、学术、商务级信达雅双语对照翻译',
    enDesc: 'Precision bilingual translation with terminology notes (ZH / EN / AR)',
    icon: Languages,
    action: {
      kind: 'prefill',
      zhText: '请专业双语对照翻译并标注关键术语：',
      enText: 'Translate with bilingual precision and terminology notes: ',
      mode: 'translate',
      hubMode: 'writing',
    },
  },
  {
    id: 'browser',
    command: '/browser',
    zhLabel: '驱动真实浏览器',
    enLabel: 'Automate Browser',
    zhDesc: '访问任意网址、提取内容或交互操作网页',
    enDesc: 'Open any URL, extract structured content, or interact live',
    icon: Globe,
    action: {
      kind: 'prefill',
      zhText: '用浏览器打开并提取核心内容：https://',
      enText: 'Open in browser and extract key content: https://',
      mode: 'research',
      hubMode: 'research',
    },
  },
  {
    id: 'library',
    command: '/library',
    zhLabel: '检索图书馆精读',
    enLabel: 'Search Library',
    zhDesc: '检索 ONE 图书馆藏书、章节与要点总结',
    enDesc: 'Search ONE Library books, chapters, and summaries',
    icon: BookOpen,
    action: {
      kind: 'prefill',
      zhText: '在 ONE 图书馆中检索并总结：',
      enText: 'Search the ONE Library and summarize: ',
      mode: 'general',
      hubMode: 'auto',
    },
  },
  {
    id: 'flight',
    command: '/flight',
    zhLabel: '全球实时航班',
    enLabel: 'Live Flight Radar',
    zhDesc: '查询任意航班号或机场周边空域实时动态地图',
    enDesc: 'Track live flights by callsign or airport on map',
    icon: Plane,
    action: {
      kind: 'prefill',
      zhText: '查看实时航班动态与地图：',
      enText: 'Show live flights and airspace map for: ',
      mode: 'general',
      hubMode: 'auto',
    },
  },
  {
    id: 'weather',
    command: '/weather',
    zhLabel: '天气与气象雷达',
    enLabel: 'Weather & Radar',
    zhDesc: '实时气温、降水雷达图与未来趋势',
    enDesc: 'Live conditions, precipitation radar, and forecast',
    icon: CloudSun,
    action: {
      kind: 'prefill',
      zhText: '查看实时天气和气象雷达：',
      enText: 'Show live weather and radar for: ',
      mode: 'general',
      hubMode: 'auto',
    },
  },
  {
    id: 'space',
    command: '/space',
    zhLabel: '定制专属空间微应用',
    enLabel: 'Design a Space Mini-App',
    zhDesc: '一句话生成可交互微应用并固定到侧栏随时使用',
    enDesc: 'Generate a persistent interactive mini-app pinned to your sidebar',
    icon: LayoutGrid,
    action: { kind: 'surface', surface: 'spaces' },
  },
  {
    id: 'goals',
    command: '/goals',
    zhLabel: '后台目标与多智能体协作',
    enLabel: 'Goals & Multi-Agent',
    zhDesc: '下达离线后台任务、定时托管或启动 7 角色并行编排',
    enDesc: 'Launch cloud background goals, schedules, or parallel sub-agents',
    icon: Target,
    action: { kind: 'surface', surface: 'goals' },
  },
  {
    id: 'feed',
    command: '/feed',
    zhLabel: '动态流与行动灵感',
    enLabel: 'Feed & Ideas',
    zhDesc: '查看后台汇报、主动灵感与记忆驱动建议',
    enDesc: 'View proactive reports, schedules, and personalized ideas',
    icon: Compass,
    action: { kind: 'surface', surface: 'feed' },
  },
  {
    id: 'vm',
    command: '/vm',
    zhLabel: '云端电脑、哨兵与记忆',
    enLabel: 'Cloud VM & Sentinel',
    zhDesc: '检查云端隔离工作区文件、Sentinel 审计日志与主动记忆',
    enDesc: 'Inspect isolated cloud workspace, Sentinel audit logs, and memory',
    icon: Shield,
    action: { kind: 'surface', surface: 'vm' },
  },
  {
    id: 'tools',
    command: '/tools',
    zhLabel: '打开全域能力目录',
    enLabel: 'Open Tool Catalog',
    zhDesc: '浏览全部已注册工具、参数结构与实时可用性',
    enDesc: 'Inspect all registered tools, schemas, and live availability',
    icon: Wrench,
    action: { kind: 'studio', tab: 'tools' },
  },
  {
    id: 'traces',
    command: '/traces',
    zhLabel: '查看执行追踪回放',
    enLabel: 'Execution Traces',
    zhDesc: '查看每一步工具调用、并行批次与耗时分布',
    enDesc: 'Inspect tool steps, parallel batches, and latency waterfall',
    icon: Activity,
    action: { kind: 'studio', tab: 'traces' },
  },
  {
    id: 'health',
    command: '/health',
    zhLabel: '引擎与浏览器池健康',
    enLabel: 'Runtime Health',
    zhDesc: '实时检查常驻浏览器池、沙盒与 P50/P95 延迟',
    enDesc: 'Inspect warm browser pool, sandbox runner, and P50/P95 latency',
    icon: Cpu,
    action: { kind: 'studio', tab: 'health' },
  },
  {
    id: 'clear',
    command: '/clear',
    zhLabel: '开启新对话',
    enLabel: 'New Conversation',
    zhDesc: '清空当前上下文并开启全新对话',
    enDesc: 'Clear context and start a fresh session',
    icon: RotateCcw,
    action: { kind: 'clear' },
  },
];

export function filterSlashCommands(rawInput: string): SlashCommandItem[] {
  const trimmed = rawInput.trimStart();
  if (!trimmed.startsWith('/') || trimmed.includes('\n') || trimmed.includes(' ')) {
    return [];
  }
  const q = trimmed.slice(1).toLowerCase();
  if (!q) return AI_SLASH_COMMANDS;
  return AI_SLASH_COMMANDS.filter(
    (c) =>
      c.command.slice(1).includes(q) ||
      c.zhLabel.toLowerCase().includes(q) ||
      c.enLabel.toLowerCase().includes(q) ||
      c.zhDesc.toLowerCase().includes(q) ||
      c.enDesc.toLowerCase().includes(q)
  );
}

export const AiSlashCommandMenu: React.FC<{
  items: SlashCommandItem[];
  selectedIndex: number;
  isZh: boolean;
  onSelect: (item: SlashCommandItem) => void;
  onHover: (idx: number) => void;
}> = ({ items, selectedIndex, isZh, onSelect, onHover }) => {
  if (items.length === 0) return null;

  return (
    <div
      role="listbox"
      aria-label={isZh ? '快捷指令菜单' : 'Slash commands'}
      className="mb-2 max-h-64 overflow-y-auto rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] shadow-[0_16px_44px_rgba(0,0,0,0.34)]"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--hairline)] bg-[var(--bg-console)] px-3 py-1.5 text-[10.5px] uppercase tracking-[0.14em] text-[var(--ink-stone)]">
        <span>{isZh ? '快捷能力指令' : 'Slash Commands'}</span>
        <span className="font-mono text-[10px] tracking-normal tabular-nums text-[var(--ink-archive)]">
          ↑↓ · Enter · Esc
        </span>
      </div>
      <div className="divide-y divide-[var(--hairline)]">
        {items.map((item, idx) => {
          const Icon = item.icon;
          const active = idx === selectedIndex;
          return (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={active}
              onMouseEnter={() => onHover(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item);
              }}
              className={`flex w-full items-center gap-3 px-3 py-2 text-left transition-colors cursor-pointer ${
                active
                  ? 'bg-[var(--accent-brass-soft)] text-[var(--ink-primary)]'
                  : 'bg-transparent text-[var(--ink-stone)] hover:bg-[var(--bg-console)]'
              }`}
            >
              <Icon
                className={`h-3.5 w-3.5 shrink-0 ${
                  active ? 'text-[var(--accent-brass)]' : 'text-[var(--ink-stone)]'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2.5">
                  <span
                    className={`font-mono text-[12px] font-semibold ${
                      active ? 'text-[var(--accent-brass)]' : 'text-[var(--ink-primary)]'
                    }`}
                  >
                    {item.command}
                  </span>
                  <span className="truncate text-[12.5px] font-medium text-[var(--ink-primary)]">
                    {isZh ? item.zhLabel : item.enLabel}
                  </span>
                </div>
                <p className="truncate text-[11.5px] text-[var(--ink-stone)]">
                  {isZh ? item.zhDesc : item.enDesc}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
