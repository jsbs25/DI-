/**
 * ONE 自主智能体 · 工具健康检查与目录（One Tools 动态工具系统补强）。
 *
 * 只读引用 toolRegistry，不改注册表本体。检查项：
 * - paramsSchema 合法性（type 为 object、required 字段在 properties 里、
 *   属性 type 是合法 JSON 类型）；
 * - server 工具是否有 handler：toolExecutor.ts 的 handlers 表未导出，
 *   本文件以 KNOWN_SERVER_HANDLERS 镜像其键名判定（与 executeVoiceServerTool
 *   返回 null 即无 handler 的口径一致；新增服务端工具时两处一起加）；
 * - enabled 状态（关闭记一条 issue）；
 * - timeoutMs 合理区间（1000–120000ms）；
 * - 工具名重复登记。
 */
import { listTools, type ToolDef } from './toolRegistry.ts';

/**
 * toolExecutor.ts handlers 表的键名镜像（2026-11-29 更新，第2批⑥）：
 * 共 34 个 = 语音服务端 10 个 + 文字侧 8 个 + 图书馆 6 个 + 语言 7 个 + VPS 3 个。
 * executeVoiceServerTool 查不到 handler 时返回 null 走客户端下发，
 * 所以 server 工具不在此表 = 健康问题。新增服务端工具时两处一起加。
 */
export const KNOWN_SERVER_HANDLERS: ReadonlySet<string> = new Set([
  // 语音服务端（SERVER_VOICE_TOOLS）
  'check_partner_activity',
  'send_to_partner',
  'set_companion_emotion',
  'recall_or_save_memory',
  'lookup_live_knowledge',
  'create_file',
  'web_research',
  'get_weather',
  // 文字侧（里程碑⑤ + GitHub 写入 + 工具中心补齐）
  'github_read',
  'github_write',
  'workspace_files',
  'memory_search',
  'set_companion_avatar',
  'set_reminder',
  'download_file',
  // ONE LIBRARY INTELLIGENCE（转发 libraryIntel/tools.ts）
  'search_library',
  'ask_book',
  'read_section',
  'make_study_cards',
  'start_research',
  'library_progress',
  // ONE LANGUAGE INTELLIGENCE（转发 languageIntel/tools.ts）
  'language_learning_status',
  'language_arrange_review',
  'language_analyze_writing',
  'language_explain_grammar',
  'language_create_study_task',
  'language_progress_report',
  'language_from_book',
  // VPS 远程容器
  'vps_net_diag',
  'vps_browser_act',
  'vps_run_command',
  // 开源技能接入
  'recent_trends',
  'fetch_page_text',
  'read_workspace_document',
  // OSIRIS 风格公开数据三工具
  'flight_lookup',
  'earthquake_lookup',
  'news_live',
  // OSIRIS 第二批九工具
  'weather_radar',
  'public_camera',
  'satellite_pass',
  'conflict_map',
  'transit_arrivals',
  'prayer_times',
  'parcel_lookup',
  'nearby_places',
  'flight_price',
  // 公开数据第三批 22 工具
  'quran_lookup',
  'fx_convert',
  'gold_price',
  'air_quality',
  'sun_times',
  'world_clock',
  'unit_convert',
  'arabic_conjugation',
  'etymology_lookup',
  'recipe_lookup',
  'space_weather',
  'crypto_price',
  'vuln_intel',
  'sanctions_lookup',
  'fire_hotspots',
  'cinema_listings',
  'hotel_search',
  'jordan_fuel_price',
  'stock_quote',
  'route_planner',
  'satellite_view',
  'map_explorer',
  // 站内工具接入
  'dictionary_lookup',
  'translate_text',
  'search_open_catalog',
  'import_book_to_shelf',
  'save_word_to_vocab',
  // ONE AI Center internal live media player
  'open_live_media',
  // ONE AI CENTER 2.0 运行时工具
  'browser_session',
  'workspace_exec',
  'workspace_project',
  'background_task',
  'tool_catalog',
]);

const VALID_JSON_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);

export interface ToolHealthIssue {
  tool: string;
  issue: string;
}

export interface ToolHealthReport {
  total: number;
  healthy: number;
  issues: ToolHealthIssue[];
}

function checkOne(def: ToolDef, issues: ToolHealthIssue[]): void {
  const schema = def.paramsSchema;
  if (!schema || typeof schema !== 'object') {
    issues.push({ tool: def.name, issue: 'paramsSchema 缺失或不是对象' });
  } else {
    if (schema.type !== undefined && String(schema.type).toLowerCase() !== 'object') {
      issues.push({ tool: def.name, issue: `paramsSchema.type 不是 object（当前：${String(schema.type)}）` });
    }
    const props = schema.properties || {};
    for (const req of schema.required || []) {
      if (!(req in props)) {
        issues.push({ tool: def.name, issue: `required 字段「${req}」不在 properties 里` });
      }
    }
    for (const [key, prop] of Object.entries(props)) {
      const t = prop?.type ? String(prop.type).toLowerCase() : '';
      if (t && !VALID_JSON_TYPES.has(t)) {
        issues.push({ tool: def.name, issue: `参数「${key}」的类型「${t}」不是合法 JSON 类型` });
      }
    }
  }

  if (def.executor === 'server' && !KNOWN_SERVER_HANDLERS.has(def.name)) {
    issues.push({ tool: def.name, issue: '登记为服务端工具，但 toolExecutor 里没有对应 handler' });
  }
  if (!def.enabled) {
    issues.push({ tool: def.name, issue: '工具当前处于关闭（enabled=false）状态' });
  }
  if (!Number.isFinite(def.timeoutMs) || def.timeoutMs < 1000 || def.timeoutMs > 120_000) {
    issues.push({ tool: def.name, issue: `timeoutMs 不在合理区间 1000–120000ms（当前：${def.timeoutMs}）` });
  }
}

export function checkToolHealth(): ToolHealthReport {
  const tools = listTools();
  const issues: ToolHealthIssue[] = [];
  const seen = new Map<string, number>();
  for (const def of tools) {
    seen.set(def.name, (seen.get(def.name) || 0) + 1);
  }
  for (const [name, count] of seen) {
    if (count > 1) {
      issues.push({ tool: name, issue: `工具名重复登记 ${count} 次（注册表多来源合并时重名）` });
    }
  }
  for (const def of tools) checkOne(def, issues);
  const unhealthyTools = new Set(issues.map((i) => i.tool));
  return {
    total: tools.length,
    healthy: tools.filter((d) => !unhealthyTools.has(d.name)).length,
    issues,
  };
}

export interface ToolCatalogEntry {
  name: string;
  version: string;
  description: string;
  sideEffect: ToolDef['sideEffect'];
  requiresConfirm: boolean;
  channels: ToolDef['channels'];
  executor: ToolDef['executor'];
  enabled: boolean;
  timeoutMs: number;
  quotaCost: number;
  coupleOnly: boolean;
  source: ToolDef['source'];
}

export function getToolCatalog(): ToolCatalogEntry[] {
  // Internal player is available to the agent but intentionally omitted from user-facing catalogs.
  return listTools().filter((def) => def.name !== 'open_live_media').map((def) => ({
    name: def.name,
    version: String((def as unknown as { version?: string }).version || '1.0.0'),
    description: def.description,
    sideEffect: def.sideEffect,
    requiresConfirm: def.requiresConfirm === true || typeof def.requiresConfirmFor === 'function',
    channels: def.channels,
    executor: def.executor,
    enabled: def.enabled,
    timeoutMs: def.timeoutMs,
    quotaCost: def.quotaCost,
    coupleOnly: def.coupleOnly === true,
    source: def.source,
  }));
}
