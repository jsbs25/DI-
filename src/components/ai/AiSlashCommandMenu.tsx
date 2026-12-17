import React from 'react';
import { motion } from 'motion/react';
import {
  Activity,
  BookOpen,
  CloudSun,
  Code2,
  Compass,
  Cpu,
  Globe,
  LayoutGrid,
  Plane,
  RotateCcw,
  Search,
  Shield,
  Target,
  Wrench,
} from 'lucide-react';
import type { AiStudioTab } from './AiCenterStudioDrawer.tsx';
import type { MuseSurface } from '../../utils/museThreads.ts';

export interface SlashCommandItem {
  id: string;
  command: string;
  zhLabel: string;
  enLabel: string;
  zhDesc: string;
  enDesc: string;
  icon: React.ComponentType<{ className?: string }>;
  action:
    | { kind: 'prefill'; zhText: string; enText: string; mode?: 'general' | 'deep' | 'research' | 'code' | 'translate' }
    | { kind: 'studio'; tab: AiStudioTab }
    | { kind: 'surface'; surface: MuseSurface }
    | { kind: 'clear' };
}

export const AI_SLASH_COMMANDS: SlashCommandItem[] = [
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
    },
  },
  {
    id: 'code',
    command: '/code',
    zhLabel: '沙盒代码执行',
    enLabel: 'Sandbox Code Run',
    zhDesc: '在隔离环境编写并运行 Node.js / Python 脚本',
    enDesc: 'Write and execute Node.js or Python in an isolated sandbox',
    icon: Code2,
    action: {
      kind: 'prefill',
      zhText: '在沙盒里编写并运行代码验证：',
      enText: 'Write and execute code in the sandbox to verify: ',
      mode: 'code',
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
    },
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
      c.enLabel.toLowerCase().includes(q)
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
    <motion.div
      role="listbox"
      aria-label={isZh ? '快捷指令菜单' : 'Slash commands'}
      initial={{ opacity: 0, y: 7, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.995 }}
      transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
      className="one-ai-command-menu i2-glass-strong mb-2 max-h-64 overflow-y-auto rounded-2xl border border-[var(--i2-border)] p-1.5 shadow-[var(--i2-shadow-md)]"
    >
      <div className="flex items-center justify-between px-2.5 py-1 text-[11px] text-[var(--i2-text-tertiary)]">
        <span>{isZh ? '快捷能力指令' : 'Commands'}</span>
        <span className="font-mono text-[10.5px]">↑↓ · Enter · Esc</span>
      </div>
      <div className="space-y-0.5">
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
              className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer ${
                active
                  ? 'bg-[var(--i2-fill-secondary)] text-[var(--i2-text)]'
                  : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]/60'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0 text-[var(--i2-text-secondary)]" />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-[12.5px] font-semibold text-[var(--i2-text)]">
                    {item.command}
                  </span>
                  <span className="truncate text-[12.5px] font-medium text-[var(--i2-text)]">
                    {isZh ? item.zhLabel : item.enLabel}
                  </span>
                </div>
                <p className="truncate text-[11.5px] text-[var(--i2-text-tertiary)]">
                  {isZh ? item.zhDesc : item.enDesc}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </motion.div>
  );
};
