// ONE SEARCH 配置：全部限额硬编码上限 + env 可调（只能调小方向由上限钳制）。
// 开关：2026-12-12 Boss 批准上线后代码侧默认开（oneAiSwitches 集中默认值，
// env ONE_SEARCH_ENABLED=0 强关回滚、=1 强开）；关时路由 503 明示、零副作用。
// 自主持续爬虫 ONE_SEARCH_CRAWLER_AUTONOMOUS 仍纯 env、默认关。

import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import { loadSystems, type OneOriginSystems } from './systems.ts';

export interface OneSearchConfig {
  enabled: boolean;
  /** 六系统独立开关（见 systems.ts 登记；默认随总开关，env 设 '0' 单停） */
  systems: OneOriginSystems;
  /** 索引文档保留期（天）；0=不自动过期。retention/run 按此删过期文档与日志 */
  retentionDays: number;
  /** 公开查询限流（次/分钟/IP，内存滑动窗口，重启清零） */
  queryRatePerMinute: number;
  /** web probe 限流（次/分钟/IP） */
  probeRatePerMinute: number;
  /** 存书库限流（次/分钟/用户） */
  saveRatePerMinute: number;
  autonomous: boolean;
  dbPath: string;
  userAgent: string;
  /** 单主机最小抓取间隔 ms（robots crawl-delay 更大时取更大） */
  hostDelayMs: number;
  /** 单主机并发 */
  hostConcurrency: number;
  /** 全局抓取并发（1G 现实：小） */
  globalConcurrency: number;
  fetchTimeoutMs: number;
  maxResponseBytes: number;
  maxRedirects: number;
  /** frontier 队列上限（背压） */
  maxQueue: number;
  /** 单次爬取运行页数预算 */
  maxPagesPerRun: number;
  /** 搜索激活爬虫单次最多抓页数 */
  maxLiveFetchPerSearch: number;
  /** 链接跟随最大深度 */
  maxDepth: number;
  maxRetries: number;
  /** 自主发现间隔 ms */
  autonomousIntervalMs: number;
  /** 每日抓取预算（页） */
  dailyFetchBudget: number;
  /** 仅测试构造注入：允许抓 localhost 测试站。路由层永不设置，env 无此开关。 */
  allowPrivateForTests?: boolean;
}

function envInt(name: string, def: number, min: number, max: number): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw) || raw < 0) return def;
  return Math.min(max, Math.max(min, Math.floor(raw)));
}

export function loadConfig(overrides: Partial<OneSearchConfig> = {}): OneSearchConfig {
  const base: OneSearchConfig = {
    enabled: isOneAiSwitchOn('ONE_SEARCH_ENABLED'),
    systems: loadSystems(),
    retentionDays: envInt('ONE_SEARCH_RETENTION_DAYS', 365, 0, 3650),
    queryRatePerMinute: envInt('ONE_SEARCH_QUERY_RATE_PER_MINUTE', 30, 1, 600),
    probeRatePerMinute: envInt('ONE_SEARCH_PROBE_RATE_PER_MINUTE', 30, 1, 600),
    saveRatePerMinute: envInt('ONE_SEARCH_SAVE_RATE_PER_MINUTE', 20, 1, 600),
    autonomous: process.env.ONE_SEARCH_CRAWLER_AUTONOMOUS === '1',
    dbPath:
      process.env.ONE_SEARCH_DB_PATH ||
      `${process.cwd()}/server_data/one-search/one-search.db`,
    userAgent:
      process.env.ONE_SEARCH_USER_AGENT ||
      'ONE-Crawler/1.0 (+https://www.xn--dqry4os3s3gb.com/crawler)',
    hostDelayMs: envInt('ONE_SEARCH_HOST_DELAY_MS', 1000, 200, 60_000),
    hostConcurrency: envInt('ONE_SEARCH_HOST_CONCURRENCY', 1, 1, 4),
    globalConcurrency: envInt('ONE_SEARCH_GLOBAL_CONCURRENCY', 3, 1, 8),
    fetchTimeoutMs: envInt('ONE_SEARCH_FETCH_TIMEOUT_MS', 10_000, 1000, 30_000),
    maxResponseBytes: envInt('ONE_SEARCH_MAX_RESPONSE_BYTES', 2_000_000, 50_000, 10_000_000),
    maxRedirects: 5,
    maxQueue: envInt('ONE_SEARCH_MAX_QUEUE', 50_000, 100, 500_000),
    maxPagesPerRun: envInt('ONE_SEARCH_MAX_PAGES_PER_RUN', 200, 1, 5000),
    maxLiveFetchPerSearch: envInt('ONE_SEARCH_MAX_LIVE_FETCH', 8, 0, 30),
    maxDepth: envInt('ONE_SEARCH_MAX_DEPTH', 3, 0, 6),
    maxRetries: envInt('ONE_SEARCH_MAX_RETRIES', 3, 0, 6),
    autonomousIntervalMs: envInt('ONE_SEARCH_AUTONOMOUS_INTERVAL_MS', 15 * 60_000, 60_000, 24 * 3600_000),
    dailyFetchBudget: envInt('ONE_SEARCH_DAILY_FETCH_BUDGET', 5000, 10, 100_000),
  };
  return { ...base, ...overrides, systems: { ...base.systems, ...(overrides.systems || {}) } };
}

export const ONE_SEARCH_VERSION = '1.0.0';
