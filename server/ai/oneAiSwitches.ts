/**
 * ONE 自主智能体执行核心 · 开关集中默认值（2026-11-28 用户下令「全部开了」）
 *
 * 背景：里程碑①–⑤+第二阶段的开关原为纯环境变量（=== '1' 才开、默认关），
 * 生产环境变量在服务器面板里，部署流程不碰 .env，助手侧无法直接改生产 env。
 * 故把「打开」落成代码侧集中默认值，环境变量仍可双向覆盖，随时可回滚：
 * - 环境变量 === '1' → 开（覆盖默认值）
 * - 环境变量 === '0' → 关（覆盖默认值；回滚演练/紧急关闭走这条）
 * - 环境变量未设 → 用下方默认值
 *
 * 打开记录（打开前 → 打开后，2026-11-28）：
 * - ONE_AI_TOOL_REGISTRY   关 → 开
 * - ONE_AI_TEXT_TOOLS      关 → 开（任务持久化③随此开关）
 * - ONE_AI_PLANNER         关 → 开
 * - ONE_AI_ERROR_RECOVERY  关 → 开
 * - ONE_AI_VERIFIER        关 → 开
 * - ONE_AI_TEACHER_DISTILL 关 → 开
 * - ONE_AI_TOOLBOX         关 → 开
 * - ONE_AI_PERSONA_STATE   关 → 开
 * - ONE_AI_SEMANTIC_MEMORY 关 → 开（2026-11-28 23:34 Boss 下令「都开了，
 *   你现在都开」；匿名旧记忆迁移走签发时认领旧编号，见 server.ts
 *   /api/ai/memory-identity 与 src/utils/aiProfile.ts，记录见
 *   docs/one-agent/semantic-memory-on-2026-11-28.md）
 *
 * 2026-11-28 22:42 Boss 再次下令「开关全开」：ONE AUTONOMOUS INTELLIGENCE
 * 新模块开关（ONE_AGENT_*）默认打开（见下表），各模块改走 isOneAiSwitchOn；
 * ONE_AGENT_WORKSPACE_BACKEND 默认优先容器（Docker 未就绪诚实回退进程围栏，
 * env=process 可强制回滚）。ONE_AI_SEMANTIC_MEMORY 已于 2026-11-28 23:34 经
 * Boss 下令打开（迁移方式见 docs/one-agent/semantic-memory-on-2026-11-28.md，
 * env=0 可回滚）；ONE_AGENT_EMERGENCY_STOP 是刹车，默认关=不刹车。
 *
 * 费用防线不在此列：ONE_AI_ALLOW_PAID 仍为纯环境变量、默认关
 * （quotaAndSecurity.isBossPaidEndpointsEnabled），付费调用必须为 0。
 * 权限边界不变：开开关不授予删除/部署等高风险权限（工具确认门照旧）。
 */

const SWITCH_DEFAULTS: Record<string, boolean> = {
  ONE_AI_TOOL_REGISTRY: true,
  ONE_AI_TEXT_TOOLS: true,
  ONE_AI_PLANNER: true,
  ONE_AI_ERROR_RECOVERY: true,
  ONE_AI_VERIFIER: true,
  ONE_AI_TEACHER_DISTILL: true,
  ONE_AI_TOOLBOX: true,
  ONE_AI_PERSONA_STATE: true,
  // 2026-11-28 23:34 Boss 下令「都开了，你现在都开」：语义记忆默认开。
  // 匿名旧记忆迁移走签发时认领旧编号（见 server.ts /api/ai/memory-identity
  // 与 src/utils/aiProfile.ts），env ONE_AI_SEMANTIC_MEMORY=0 可回滚。
  ONE_AI_SEMANTIC_MEMORY: true,
  // ONE AUTONOMOUS INTELLIGENCE（2026-11-28 批次）：Boss 2026-11-28 22:42 下令
  // 「把开关全开了」——新模块开关默认打开，各模块内部改走 isOneAiSwitchOn
  // 统一判定（env '1' 强开、'0' 强关回滚、未设用下表）。架构见
  // docs/one-agent/autonomous-intelligence-architecture.md
  ONE_AGENT_RUNTIME: true,
  ONE_AGENT_ORCHESTRATOR: true,
  ONE_AGENT_WORKSPACE: true,
  ONE_AGENT_WORKSPACE_EXEC: true,
  ONE_AGENT_BROWSER: true,
  ONE_AGENT_BROWSER_HEADLESS: true,
  ONE_AGENT_BROWSER_PLAYWRIGHT: true,
  ONE_AGENT_SENTINEL: true,
  ONE_AGENT_MEMORY_ADMIN: true,
  // GitHub 写流程仍有四重门（Boss 身份 + confirm:true + 已配 token），
  // 且代码层不存在 merge/推 main/部署路径，开开关不等于无人值守写仓库。
  ONE_AGENT_DEVELOPER_GITHUB_WRITE: true,
  // AI 工具 github_write（2026-11-29 Boss 下令「现在就弄上吧」）：文字侧 AI
  // 可建分支/提交文件/开 PR。仍有四重门（Boss 级会话 + 确认门 + 白名单仓库
  // + 已配写权限 token），代码层不存在 merge/推 main 路径。env=0 可单独关
  // 工具（不影响 agentDeveloper 路由的 ONE_AGENT_DEVELOPER_GITHUB_WRITE）。
  ONE_GITHUB_WRITE: true,
  // ONE LIBRARY INTELLIGENCE 图书馆智能默认开；env ONE_LIBRARY_INTEL=0 可关回滚。
  ONE_LIBRARY_INTEL: true,
  // ONE LANGUAGE INTELLIGENCE（2026-11-29 批次，Boss「全部提交上去/都开了」）：
  // 语言智能新系统默认开；env ONE_LANGUAGE_INTEL=0 关回滚（关时 languageIntel 不挂载路由）。
  ONE_LANGUAGE_INTEL: true,
  // Official, broadcaster-owned inline live video in ONE AI Center; env=0 disables it.
  ONE_AI_LIVE_MEDIA: true,
  // Inline VOD adapter for the four user-approved sources; set ONE_AI_VOD=0 to disable.
  ONE_AI_VOD: true,
  // 语言基础（2026-11-30 Boss 下达）：每种语言的基础课程入口默认开；
  // env ONE_LANGUAGE_BASICS=0 关回滚（关时 /api/learning/basics/* 返回 404）。
  ONE_LANGUAGE_BASICS: true,
  // ONE READING ENGINE（2026-11-29 批次，Boss「上线」+「开始」批准合并部署并开开关）：
  // 统一 AI 阅读核心默认开；env ONE_READING_ENGINE=0 强关回滚（关时 /api/reading-engine/* 全 404、
  // 前端保持现行选区菜单，零行为变化）。
  ONE_READING_ENGINE: true,
  // ONE SEARCH（2026-12-12 Boss 批准上线）：自主爬虫/独立索引/实时发现默认开；
  // env ONE_SEARCH_ENABLED=0 强关回滚（关时 /api/search/v1/* 全 503 明示）。
  // 自主持续爬虫 ONE_SEARCH_CRAWLER_AUTONOMOUS 不在此列，仍纯 env 默认关。
  ONE_SEARCH_ENABLED: true,
  // Round 1B（2026-11-30 后台自主研发）：FSRS 间隔重复调度（ts-fsrs）默认开；
  // env ONE_FSRS_SCHEDULER=0 回滚 SM-2（旧列同步写回，回滚不丢数据）。
  ONE_FSRS_SCHEDULER: true,
  // FSRS 影子调度观测：每次复习同时算 SM-2/FSRS 差异并记日志+指标，
  // 不改任何排期与顺序；env ONE_FSRS_SHADOW=0 完全停用。
  ONE_FSRS_SHADOW: true,
  // 提速（Boss 2026-11-30）：单工具直达回答。vps_run_command/vps_browser_act
  // 这类「取回来原样报」的任务，工具成功后不再走一轮模型决策组织措辞，
  // 直接用工具原始结果组装最终回答（诚实：只转述工具输出，不添油加醋）。
  // env ONE_AI_FAST_CLOSE=0 回滚为多轮决策。
  ONE_AI_FAST_CLOSE: true,
  // Round 1B：书内问答引用守卫（逐句引用 + 引文 verbatim 校验 + 覆盖率门禁）默认开；
  // env ONE_CITATION_GUARD=0 回滚为旧的仅编号组装行为。
  ONE_CITATION_GUARD: true,
  // 工具路由（2026-11-30 token 降耗）：按问句意图只下发工具子集，
  // 不确定/多领域回退全量，模型点名子集外工具时下一轮自动放宽。
  // env ONE_AI_TOOL_ROUTER=0 回滚为每轮全量（与改动前一致）。
  ONE_AI_TOOL_ROUTER: true,
  // 开源技能接入（2026-12-01 Boss 下令「装上的工具全部连上 AI 中心，文字和语音都要接上」）：
  // recent_trends（近30天动态调研）/ fetch_page_text（抓网页转纯文本）/
  // read_workspace_document（读工作区 PDF/DOCX/TXT/MD/HTML 转文本）三工具默认开，
  // 文字侧 reasoningEngine、语音侧 toolRegistry 同口径过滤；env ONE_AI_OSS_TOOLS=0 回滚。
  ONE_AI_OSS_TOOLS: true,
  // 事实门（2026-12-01 驯服，Boss「你在后面去驯服它吧」）：事实类问题必须先调工具
  // 真查、查完才开口，无背书的事实断言交付前整段换诚实收尾。默认开；
  // env ONE_AI_FACT_GATE=0 回滚（关时快道/拦截/交付门全部直通，与改动前一致）。
  ONE_AI_FACT_GATE: true,
  // markitdown 文档转换兜底（2026-12-01 Boss 批准接入，沙箱实测通过）：书库导入与
  // read_workspace_document 遇到原生解析器覆盖不了的格式（xlsx/pptx/csv/json/xml 等）
  // 时调 VPS one-markitdown 小服务（:8793）转 Markdown；失败/超时静默回落原报错，
  // 不替换现有解析路径。env ONE_AI_MARKITDOWN=0 回滚（与改动前一致）。
  ONE_AI_MARKITDOWN: true,
  // mem0 真向量语义记忆（2026-12-01 Boss 批准接入，沙箱实测通过）：upsert 成功后
  // 异步同步到 VPS one-mem0 小服务（:8794，本地 fastembed 嵌入、infer:false），
  // 异步召回链合并 mem0 语义命中与现有词面分；提取仍走现有链，mem0 只做嵌入+
  // 存储+语义召回。env ONE_AI_MEM0=0 回落纯词面（与改动前一致）。
  ONE_AI_MEM0: true,
  // 开源像真人声音（2026-12-01 Boss 拍板「接入吧，要像真人」，阿语用他点名的
  // Piper kareem；此前「全站只用谷歌声音」规矩已由 Boss 本人撤掉）：/api/ai/tts
  // 阿/中/英优先走 VPS Piper 小服务，失败/超时自动回落谷歌；语言中心用户显式
  // 选了谷歌声音时不覆盖。env ONE_OPENSOURCE_TTS=0 回滚为纯谷歌（与改动前一致）。
  // 2026-12-01 23:59 Boss 决定：声音换回谷歌（全站谷歌低沉男声 Charon 那套），
  // 默认关；Piper 代码与 VPS 服务保留，env ONE_OPENSOURCE_TTS=1 可再开。
  ONE_OPENSOURCE_TTS: false,
  // TTS 语音磁盘缓存（2026-12-04 免费提速②）：/api/ai/tts 合成音频在内存缓存后
  // 再加一层磁盘缓存（server_data/tts-cache，上限 3000 条/300MB、TTL 30 天），
  // 只缓存短文本（词表/字母/例句 ≤200 字），重启不冷、重复点读瞬间出声；
  // env ONE_TTS_DISK_CACHE=0 回滚为纯内存缓存（与改动前一致）。
  ONE_TTS_DISK_CACHE: true,
  // AI 中心实时语音换开源声音（2026-12-01 23:40 Boss 拍板「把实时语音换成我的
  // 开源声音，能打断」）：伙伴模式实时语音不再直转谷歌原生音频，改为模型转写
  // 文字按句送 Piper 流式合成（/synthesize-stream），PCM 走原 audio 消息下发；
  // 工具调用/打断/招呼链路不变；Piper 不可达或单句失败自动回落谷歌原声。
  // 语言中心陪练（tutor 模式）不走此路，保持谷歌原生音频。
  // env ONE_LIVE_PIPER_VOICE=0 回滚为纯谷歌实时语音（与改动前一致）。
  // 2026-12-01 23:59 Boss 决定：声音换回谷歌，实时语音以谷歌原声为准，默认关；
  // Piper 流式代码保留，env ONE_LIVE_PIPER_VOICE=1 可再开。
  ONE_LIVE_PIPER_VOICE: false,
  // 站内工具接入 AI 中心（2026-12-01 Boss 定版「站里所有工具接入 AI 中心」）：
  // 查词/翻译/开放馆藏搜索/导入书架/存生词/搜歌六工具默认开，文字+语音双通道；
  // env ONE_AI_SITE_TOOLS=0 回滚（工具从注册表消失，行为与改动前一致）。
  ONE_AI_SITE_TOOLS: true,
  // 后台持续运行 + 主动汇报（2026-12-01 Boss 定版）：用户关页/断线后任务在服务器
  // 继续跑完，跑完主动发站内通知+推送汇报。默认开；env ONE_AI_PROACTIVE_REPORT=0
  // 回滚为断线即停（与改动前一致）。
  ONE_AI_PROACTIVE_REPORT: true,
  // OSIRIS 风格公开数据三工具（2026-12-03 Boss 拍板「就装这三个」）：查航班
  // （adsb.lol 公开 ADS-B）/ 查地震（USGS 公开数据）/ 新闻直播（官方公开流）
  // 默认开，文字+语音双通道；env ONE_AI_OSIRIS_TOOLS=0 回滚（工具从注册表消失，
  // 行为与改动前一致）。实现见 server/ai/osirisTools.ts。
  ONE_AI_OSIRIS_TOOLS: true,
  // OSIRIS 风格公开数据第二批九工具（2026-12-03 Boss 点名）：天气雷达（RainViewer）/
  // 公开摄像头（TfL+Caltrans）/ 卫星过境（CelesTrak TLE）/ 冲突区地图（GDELT+维基百科）/
  // 火车公交到站（TfL+BVG）/ 礼拜时间（Aladhan）/ 快递查询（公开端点+官方入口）/
  // 附近查找（OSM Overpass）/ 机票比价（Google Flights 只查不订）。每工具一个开关，
  // 默认开，文字+语音双通道；env=0 单独回滚。实现见 server/ai/osirisTools2.ts。
  // 礼拜时间计算方法默认穆斯林世界联盟法（Aladhan method=3），可用环境变量
  // ONE_AI_PRAYER_METHOD 切换（如 4=麦加、13=土耳其、23=约旦），开关层只留参数不做 UI。
  ONE_AI_WEATHER_RADAR: true,
  ONE_AI_PUBLIC_CAMERA: true,
  ONE_AI_SATELLITE_PASS: true,
  ONE_AI_CONFLICT_MAP: true,
  ONE_AI_TRANSIT_ARRIVALS: true,
  ONE_AI_PRAYER_TIMES: true,
  ONE_AI_PARCEL_LOOKUP: true,
  ONE_AI_NEARBY_PLACES: true,
  ONE_AI_FLIGHT_PRICE: true,
  // 公开数据第三批 22 工具（2026-12-03 Boss 说「都要」）：古兰经经文/汇率/金价/空气质量/
  // 日出日落/世界时钟/单位换算/阿语变位/词源/菜谱/太空天气/加密货币/漏洞情报/制裁名单/
  // 火灾热点（需 FIRMS 免费钥匙，后台表单填）/电影排片/酒店/约旦油价/股票行情（入口组）/
  // 查路线/卫星图/地图找地方。每工具一个开关，默认开，文字+语音双通道；env=0 单独回滚。
  // 实现见 server/ai/osirisTools3.ts。
  ONE_AI_QURAN_LOOKUP: true,
  ONE_AI_FX_CONVERT: true,
  ONE_AI_GOLD_PRICE: true,
  ONE_AI_AIR_QUALITY: true,
  ONE_AI_SUN_TIMES: true,
  ONE_AI_WORLD_CLOCK: true,
  ONE_AI_UNIT_CONVERT: true,
  ONE_AI_ARABIC_CONJUGATION: true,
  ONE_AI_ETYMOLOGY: true,
  ONE_AI_RECIPE: true,
  ONE_AI_SPACE_WEATHER: true,
  ONE_AI_CRYPTO_PRICE: true,
  ONE_AI_VULN_INTEL: true,
  ONE_AI_SANCTIONS_LOOKUP: true,
  ONE_AI_FIRE_HOTSPOTS: true,
  ONE_AI_CINEMA_LISTINGS: true,
  ONE_AI_HOTEL_SEARCH: true,
  ONE_AI_JORDAN_FUEL_PRICE: true,
  ONE_AI_STOCK_QUOTE: true,
  ONE_AI_ROUTE_PLANNER: true,
  ONE_AI_SATELLITE_VIEW: true,
  ONE_AI_MAP_EXPLORER: true,
  // 最快优先（2026-12-03 Boss 改口「把刚刚弄进去的给我换成最快的」，取代
  // 2026-12-02「每句话都要谷歌优先」对普通聊天轮的口径）：AI 中心普通聊天轮
  // （快档、无图、非书库/语言）首选最快车道——Groq（配了钥匙时）→ 谷歌
  // flash-lite → Cerebras → 其余按速度序；对冲保留。工具轮/查事实轮仍谷歌
  // 优先（reasoningEngine 不受此开关影响）。没配 Groq 钥匙自动谷歌打头。
  // env ONE_AI_FASTEST_FIRST_CHAT=0 回滚为谷歌优先（与改动前一致）。
  ONE_AI_FASTEST_FIRST_CHAT: true,
  // 文字快道放宽（2026-12-03 Boss 反馈「语音秒回，打字回得很慢」）：日常聊天句
  // （介绍自己/讲笑话/闲聊/生成类小任务/纯日期时间问句/讨论续聊）直接走快档单轮，
  // 不再进执行引擎多步。事实门不放松：天气/价格/新闻/书库/网页/用户数据与
  // 航班/地震/直播等实时数据仍必须进引擎真查。env ONE_AI_FASTLANE_WIDEN=0 回滚。
  ONE_AI_FASTLANE_WIDEN: true,
  // 执行引擎首轮决策最快序（2026-12-03 同批）：decideNextStep 第一轮（还没调过工具、
  // 只决定要不要调工具）改 preferFastest（Groq 打头），工具执行后的总结轮保持谷歌
  // 优先不变。env ONE_AI_FASTEST_FIRST_DECIDE=0 回滚为全程谷歌优先。
  ONE_AI_FASTEST_FIRST_DECIDE: true,
  // 续跑任务不再吞普通聊天（2026-12-03 打字慢根治）：未完成任务（paused/failed 等）
  // 存在时，纯聊天句照走快道，只有 waiting_confirm 或用户明确说「继续」才回引擎续跑；
  // 任务本体保留可续。env ONE_AI_FASTLANE_RESUMABLE_OK=0 回滚为「有任务全进引擎」。
  ONE_AI_FASTLANE_RESUMABLE_OK: true,
  // 免费服务商通道开关（2026-12-03 Boss 下令把 Groq/Cerebras/OpenRouter/NVIDIA NIM/
  // Mistral/Cloudflare Workers AI 都加进 Boss 后台）：默认开，但仍受「配了钥匙才启用」
  // 约束——没配钥匙的通道路由器直接跳过，不报错不占位。env=0 可单独关掉某一家回滚。
  // 工具轮谷歌优先定版不变：这些通道在工具轮只进兜底/竞速池。
  ONE_AI_PROVIDER_GROQ: true,
  ONE_AI_PROVIDER_CEREBRAS: true,
  ONE_AI_PROVIDER_OPENROUTER: true,
  ONE_AI_PROVIDER_NVIDIA: true,
  ONE_AI_PROVIDER_MISTRAL: true,
  ONE_AI_PROVIDER_WORKERS_AI: true,
  // 紧急停止是刹车不是功能：true=全停，故默认必须为 false（不刹车）。
  // 真要全停：env ONE_AGENT_EMERGENCY_STOP=1 或 Boss 后台 DB flag。
  // ONE Next-Generation Autonomous Intelligence (2026-12-15 M1-M4 incremental switches; env=0 rolls back cleanly)
  ONE_COMPUTER_USE_LOOP: true,
  ONE_REALTIME_PERCEPTION: true,
  ONE_UNIFIED_RUNTIME_MCP: true,
  ONE_PERSISTENT_MEMORY_VEC: true,
  // Phase 1 observability additions. Incremental disk writes and reply capture are opt-in.
  ONE_AI_TRACE_INCREMENTAL: false,
  ONE_AI_TRACE_ROUTE_DECISIONS: true,
  ONE_AI_TRACE_CAPTURE_FINAL_REPLY: false,
  // Phase 2: single active fact ledger facade (bridges legacy and vector stores; sessions stay legacy).
  ONE_AI_MEMORY_SERVICE_V2: false,
  // Phase 2: verified procedural playbooks. No plan is auto-trusted without verifier evidence.
  ONE_AI_PLAYBOOKS: false,
  ONE_AI_EVAL_TRACE_EXPORT: true,
  ONE_AGENT_EMERGENCY_STOP: false,
};

export function isOneAiSwitchOn(name: string): boolean {
  const v = process.env[name];
  if (v === '1') return true;
  if (v === '0') return false;
  return SWITCH_DEFAULTS[name] === true;
}
