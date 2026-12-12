// ONE ORIGIN 六系统边界（工程规格：独立可维护、经 API+事件通信、任一可独立停用）。
// 本文件是六系统的唯一登记处：边界、开关、停用后果、对外 API 与事件都在此写清，
// 路由层按此登记做门禁，避免开关散落各处、停了一个拖垮其余。
//
// 总开关 ONE_SEARCH_ENABLED 由 oneAiSwitches 控制（目前代码默认开）；设为 0 时全部 503、零副作用。
// 子开关默认随总开关开启，显式设为 '0' 才停用单个系统：
//   ONE_ORIGIN_SEARCH=0        停搜索编排（query/stream/results 503；其余系统照常）
//   ONE_ORIGIN_CRAWLER=0       停抓取（搜索只回自有索引+外部候选，不激活爬虫；
//                              内部 discover/schedule 503，自主发现不启动）
//   ONE_ORIGIN_INDEX=0         停索引读写（搜索不查自有索引、抓到的文档不入库；
//                              document 端点 503。注意：停用期间抓取成果不保留）
//   ONE_ORIGIN_WEB=0           停 ONE WEB 后端评估/probe（web/* 503）
//   ONE_ORIGIN_READER=0        停 READER 后端（save-to-library 503；书库本身不受影响）
//   ONE_ORIGIN_INTELLIGENCE=0  停知识图谱/来源智能（knowledge/*、source、内部
//                              intelligence/* 503；抓取后不再抽 KG/刷新来源档案）
// 停用任一系统不删数据、不影响现有 ONE（书库/语言/AI 中心/同传），重新去掉
// '=0' 即恢复。适配器注册表属 CRAWLER 系统（抽取管线），其清单端点随 CRAWLER 门禁。

export type OneOriginSystemId =
  | 'SEARCH' | 'CRAWLER' | 'INDEX' | 'WEB' | 'READER' | 'INTELLIGENCE';

export interface OneOriginSystems {
  search: boolean;
  crawler: boolean;
  index: boolean;
  web: boolean;
  reader: boolean;
  intelligence: boolean;
}

export interface SystemDefinition {
  id: OneOriginSystemId;
  name: string;
  /** 模块边界：代码位置与职责，不越界 */
  boundary: string;
  /** 独立停用开关（env） */
  switchEnv: string;
  /** 停用后的确切后果（其余系统与现有 ONE 不受影响） */
  disableEffect: string;
  /** 对外/内部 API（本系统拥有的端点） */
  api: string[];
  /** 本系统发出或消费的事件 */
  events: string[];
}

export const SYSTEM_DEFINITIONS: SystemDefinition[] = [
  {
    id: 'SEARCH',
    name: 'ONE SEARCH',
    boundary: 'server/search/orchestration + ranking + multilingual + research：查询理解、编排、ONE RANK、结果流。只经 Crawler/Indexer 的公开方法取数，不直接写索引表。',
    switchEnv: 'ONE_ORIGIN_SEARCH',
    disableEffect: 'query/stream/results/cancel 回 503 system_disabled；爬虫/索引/存书库/probe 照常。',
    api: ['POST /api/search/v1/query', 'GET /api/search/v1/stream/:searchId',
      'GET /api/search/v1/results/:searchId', 'POST /api/search/v1/cancel/:searchId',
      'GET /api/search/v1/categories', 'GET /api/search/v1/health', 'GET /api/search/v1/systems'],
    events: ['search.started', 'discovery.started', 'discovery.candidates_found',
      'results.partial', 'results.final', 'search.completed', 'search.failed'],
  },
  {
    id: 'CRAWLER',
    name: 'ONE CRAWLER',
    boundary: 'server/search/crawling + frontier + fetching + discovery + extraction + adaptive：URL 发现、持久 frontier、robots、限速抓取、适配器抽取。只把抽取结果交给 INDEX，不直接服务用户查询。',
    switchEnv: 'ONE_ORIGIN_CRAWLER',
    disableEffect: '搜索不激活实时抓取（只回索引+外部候选并在 stats 明示 crawlerDisabled）；内部 discover/schedule/adapters 503；自主发现不启动；已索引内容照常可搜。',
    api: ['POST /api/internal/crawler/discover', 'POST /api/internal/crawler/schedule',
      'GET /api/internal/crawler/status', 'GET /api/internal/crawler/metrics',
      'POST /api/internal/crawler/pause', 'POST /api/internal/crawler/resume',
      'GET /api/internal/crawler/adapters', 'GET /api/search/v1/crawler'],
    events: ['crawler.started', 'fetch.started', 'fetch.completed', 'fetch.failed',
      'extraction.completed', 'robots.blocked'],
  },
  {
    id: 'INDEX',
    name: 'ONE INDEX',
    boundary: 'server/search/indexing + deduplication + storage：FTS5 独立索引、去重、版本、新鲜度复爬计划。只接受 CRAWLER 交来的抽取文档与 SEARCH 的检索请求。',
    switchEnv: 'ONE_ORIGIN_INDEX',
    disableEffect: '搜索跳过自有索引（stats 明示 indexDisabled）；抓取不入库；document 端点 503；takedown/retention 仍可执行（删数据不因停用被堵）。',
    api: ['GET /api/search/v1/document/:documentId',
      'POST /api/internal/crawler/takedown', 'POST /api/internal/crawler/retention/run'],
    events: ['index.updated'],
  },
  {
    id: 'WEB',
    name: 'ONE WEB',
    boundary: 'server/search/web：网页版安全浏览的后端评估与内嵌探测（CSP/X-Frame-Options 真实响应头判定）。不做开放代理、不转发 cookie/令牌、不渲染页面。',
    switchEnv: 'ONE_ORIGIN_WEB',
    disableEffect: 'web/probe 与 web/assessment 回 503；搜索/阅读/存书库不受影响，前端应回落打开原站。',
    api: ['GET /api/search/v1/web/probe?url=', 'GET /api/search/v1/web/assessment'],
    events: [],
  },
  {
    id: 'READER',
    name: 'ONE READER',
    boundary: 'server/search/library：把搜索/浏览/阅读成果存入现有 Library 的适配层。不建第二个书库、不自有书表；阅读模式本身在前端，默认 ORIGINAL、绝不自动切阅读模式。',
    switchEnv: 'ONE_ORIGIN_READER',
    disableEffect: 'save-to-library 回 503；现有 Library 的书架/导入/阅读完全不受影响。',
    api: ['POST /api/search/v1/save-to-library'],
    events: [],
  },
  {
    id: 'INTELLIGENCE',
    name: 'ONE INTELLIGENCE',
    boundary: 'server/search/intelligence：知识图谱（证据关系）与来源智能（域名档案）。只读 INDEX 的文档与 CRAWLER 的抓取日志做派生，不反写索引、不编造无证据关系。',
    switchEnv: 'ONE_ORIGIN_INTELLIGENCE',
    disableEffect: 'knowledge/*、source、内部 intelligence/* 回 503；抓取后不再抽 KG/刷新来源档案；搜索排序不依赖本系统，照常。',
    api: ['GET /api/search/v1/knowledge/entities', 'GET /api/search/v1/knowledge/relations',
      'GET /api/search/v1/source?domain=',
      'GET /api/internal/intelligence/sources', 'POST /api/internal/intelligence/kg/rebuild'],
    events: [],
  },
];

export function loadSystems(overrides: Partial<OneOriginSystems> = {}): OneOriginSystems {
  const on = (env: string) => process.env[env] !== '0';
  return {
    search: on('ONE_ORIGIN_SEARCH'),
    crawler: on('ONE_ORIGIN_CRAWLER'),
    index: on('ONE_ORIGIN_INDEX'),
    web: on('ONE_ORIGIN_WEB'),
    reader: on('ONE_ORIGIN_READER'),
    intelligence: on('ONE_ORIGIN_INTELLIGENCE'),
    ...overrides,
  };
}

export function systemStatus(systems: OneOriginSystems): Array<SystemDefinition & { enabled: boolean }> {
  const flag: Record<OneOriginSystemId, boolean> = {
    SEARCH: systems.search, CRAWLER: systems.crawler, INDEX: systems.index,
    WEB: systems.web, READER: systems.reader, INTELLIGENCE: systems.intelligence,
  };
  return SYSTEM_DEFINITIONS.map((d) => ({ ...d, enabled: flag[d.id] }));
}
