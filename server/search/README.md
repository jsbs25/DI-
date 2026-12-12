# ONE SEARCH 后端（B 路，Milestone 2/3/4/5/6/7/8 后端部分）

规格：`~/workspace/one-search/spec-2026-12-12.md`；契约：`plan-2026-12-12.md`。
按 2026-12-12 已批准的代码默认值启用：`ONE_SEARCH_ENABLED` 默认开，`=0` 可强制关闭（关时路由 503 明示、不建库、零影响）；
自主持续发现仍需 `ONE_SEARCH_CRAWLER_AUTONOMOUS=1`（默认关）。本仓库代码变更仍走 PR 审查；生产部署/重启不由此自动执行。

## 架构（1核1G 现实选型）
- OpenSearch(JVM 堆≥512MB)+Redis+PostgreSQL+pgvector 在 1G 与主应用共存不可行，
  如实不用。替代：`node:sqlite` WAL 单文件（独立于现有数据）+ FTS5 BM25 独立索引，
  frontier/文档/版本/指标同库分表。语义路为 256 维哈希 TF 词面向量余弦
  （非神经嵌入；sqlite-vec 无嵌入模型时无增益，未加载原生扩展）。
- 抓取：Node fetch 轻量 HTTP；动态渲染（Playwright）未接（1G 不常驻，默认关口径，
  JS 重页面抽取质量受限，如实标注）。
- 并发/预算：同一进程内所有搜索触发、手动调度与自主调度共享全局 worker 上限；
  每批次先预留滚动 24 小时请求预算（成功、304、失败、死信、robots 拒绝均计入），避免并发批次重复消费。
  多进程部署仍需数据库级租约/预算预留，robots.txt 检查请求暂不计入页面预算。
- 域名并发：领取一批 URL 时就按域名累计已选项目，并结合当前 in-flight 数限制数量；
  不再仅用批次开始前的 busyDomains 快照，避免同一批次挑出同一主机的多个请求。
  当唯一可运行的队列项仍在主机冷却窗口内，批次会按短间隔等待至可运行或 deadline；
  退避时间尚未到的重试项不会让批次无意义地等待。
- 自主调度：单轮 in-flight 锁，运行中重叠 tick 会跳过并计数；health/Boss status 返回启用、
  运行中、计划时间、上次运行时间/统计/错误与跳过 tick 数。调度器依旧默认关闭，必须显式配置环境变量才会启动。
- 当前自由文本搜索已接入免费免钥匙发现源：Wikipedia / OpenAlex / Crossref / arXiv /
  Open Library；结果标注 `external:<name>`，绝不冒充 ONE 自有索引。
  Common Crawl CDX helper 已存在，可按明确 URL 模式发现候选，但尚未接入自由文本搜索编排，
  不能宣传为已启用的通用搜索来源；候选仍须经 ONE CRAWLER 抓取核验后才进入自有索引。
- 分类：ALL/IMAGES(自有索引图片引用)/ACADEMIC/BOOKS/KNOWLEDGE/ONE_INDEX 真支持；
  VIDEOS/NEWS/PLACES 无合规免费管线，如实 `supported:false`。

## 模块
```
config.ts            限额（硬上限+env 可调）、开关、UA 身份
types.ts             API 契约类型、Part V 文档 schema
security/ssrf.ts     复用仓库 urlSafety（私网/元数据封锁、重定向逐跳、DNS 校验）
discovery/           URL 规范化/链接抽取、sitemap 解析、外部发现源
crawling/            robots RFC9309、ONE CRAWLER 管线（限速/并发/预算/内链）
frontier/            持久优先级队列 P0-P4、退避重试、死信、背压
fetching/            条件请求/超时/大小/MIME/字符集；401/403 不绕过
extraction/          自研正文+元数据抽取（去导航/广告）
deduplication/       SHA-256 + SimHash-64 近重复
indexing/            增量索引、版本历史、FTS5 检索、新鲜度复爬估算
ranking/             ONE RANK（BM25/精确/语义/新鲜/质量/语言/重复惩罚/意图）+ RRF
multilingual/        阿语规范化、中文分词(Segmenter+bigram)、英文词干、跨语言词典扩展
orchestration/       OneSearchOrchestrator：索引即时结果→发现→激活爬虫→重排→SSE 事件
research/            抽取式研究综合（原句+引用，绝不编引用；非 LLM 改写）
monitoring/          爬虫/索引/搜索/资源指标（真实计数）
api/router.ts        plan 契约全部端点；内部端点 Boss 认证（getSessionUser+isBossUser）
storage/db.ts        SQLite schema
tests/               node:test 套件 + 真爬实测脚本
```

## 运行
```bash
./node_modules/.bin/tsx --test server/search/tests/search.test.ts   # 单元+集成
./node_modules/.bin/tsx server/search/tests/live-crawl.ts [dbPath]  # 真爬实测（临时库）
ONE_SEARCH_ENABLED=1 npm run dev                                    # 启用 API
```

## 已知边界（如实）
- 沙箱 fake-IP DNS（198.18/15）会触发 SSRF 守卫拦截公网域名；生产真实 DNS 下
  走 safePublicFetch。若部署在 fake-IP 代理后，需另行批准 proxy-aware 模式。
- DNS rebinding 残余 TOCTOU：连接前校验全部解析记录 + 60s 缓存收窄，
  fetch 层无法钉 IP，未完全消除。
- 跨语言扩展为内置三语小词典（~50 词），非机翻；未覆盖词不扩展。
- SimHash 对短文本区分度低；近重复阈值汉明距离 ≤3。
- 搜索会话状态在内存（30 分钟 TTL、上限 200）；frontier/索引持久化。
- AI 研究为抽取式原句综合，未接 LLM（不换 AI 供应商口径）。

## ONE ORIGIN 后端补做（E 路，工程规格 M5/M8/M9/M10 后端部分）

六系统独立可维护，登记在 `systems.ts`（边界/API/事件/开关/停用后果），
`GET /api/search/v1/systems` 公开只读。总开关 `ONE_SEARCH_ENABLED` 默认关；
子开关 `ONE_ORIGIN_SEARCH/CRAWLER/INDEX/WEB/READER/INTELLIGENCE` 设 `0`
单停一个系统（端点回 503 明示），不拖垮其余与现有 ONE，不删数据。

- **存书库** `POST /api/search/v1/save-to-library`（READER，需登录，游客 401
  明示）：现有 Library 无任意网页入口（ingest 仅白名单书源+权利核验，
  shelf 只上架已有书），故最小适配层 `library/saveToLibrary.ts` 组装同形
  Book（ownerId 隔离、原 URL/标题/作者/日期/来源全保留、权利不冒充公版），
  经 `store.addBook()+addToBookShelf()` 写真实存储，不建第二个书库。
  kind: website|article|pdf|research|bookmark|translation|ai-note。
- **ONE ADAPTIVE WEB ENGINE** `adaptive/registry.ts`：适配器注册表
  （版本/测试/成功率/限制/安全/回滚），通用管线先行按内容类型分发。
  真实现 static-html/rss/pdf（元数据+未压缩文本，压缩流如实标受限）/
  structured-data（JSON）/document（纯文本）；js-rendered/react/vue/
  news/academic 未实现如实标注（走 static-html）。兼容库
  `adapter_attempts` 记失败分类与诊断。**AI 生成代码不进生产执行**：
  适配器只能仓库内静态注册（codeRef 必须 `server/search/**`，注册表校验
  把关），新增须评审+测试+批准随仓库发布，运行时不接受外部代码。
  Boss 查 `GET /api/internal/crawler/adapters`。
- **知识图谱** `intelligence/knowledgeGraph.ts`：`kg_entities/kg_relations`
  关系型先行；关系带证据 URL/原文段落/时间/置信度/验证状态，无证据
  拒绝入表。规则抽取 published_on/authored/links_to/about，抓取后自动
  派生；`GET /api/search/v1/knowledge/entities|relations`，
  Boss `POST /api/internal/intelligence/kg/rebuild`。
- **来源智能** `intelligence/sourceProfiles.ts`：`source_profiles` 每域名
  档案（抓取次数/成功率/robots 排除与状态/新鲜度/质量信号/最后核验）。
  流行≠可靠：reliability 只由成功率+元数据完整度+新鲜度构成，尝试<3
  证据不足回 null。Boss `GET /api/internal/intelligence/sources`；
  普通用户 `GET /api/search/v1/source?domain=` 只见结果级可靠性。
- **ONE WEB 后端** `web/probe.ts`：`GET /api/search/v1/web/probe?url=`
  真实请求读 CSP frame-ancestors/X-Frame-Options 判定可否内嵌，嵌不了
  如实给原因与原站路径；SSRF 全套（逐跳校验、不转发 cookie/令牌）。
  `GET /api/search/v1/web/assessment` 为安全浏览服务评估：现有
  agentBrowser 真浏览器池是 AI 代理面，不可直接开放为用户浏览服务；
  会话/cookie 隔离、绝不暴露 ONE 令牌、默认 ORIGINAL 绝不自动切阅读
  模式的设计写在该文件头。用户浏览会话服务本身未实现（需原生端/隔离
  容器单独批准），不做开放代理。
- **安全加固 M10**：takedown（Boss only，`POST /api/internal/crawler/takedown`
  按 url/domain 删索引+frontier+KG 证据关系，`takedown_log` 审计）；
  保留期 `ONE_SEARCH_RETENTION_DAYS`（默认 365，0 不自动过期）+
  `POST /api/internal/crawler/retention/run` 手动触发；爬虫/probe 绝不
  访问 ONE 内部服务（私网封锁 + `/api/internal/`、`/api/admin/` 路径
  封锁 + `ONE_SEARCH_INTERNAL_HOSTS` 追加）；公开查询/probe/存书库
  内存滑动窗口限流（429+Retry-After，重启清零）。
- 负载小测 `tests/load-check.ts`（临时库，本机数字；1G VPS 另测）。
