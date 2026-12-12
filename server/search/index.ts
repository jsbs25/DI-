// ONE SEARCH 后端入口（模块边界清晰，可独立部署：仅依赖 express + node:sqlite
// + 仓库 urlSafety；独立部署时替换 urlSafety 即可）。
export { createOneSearch, createOneSearchRouter, type OneSearchDeps, type OneSearchHandle } from './api/router.ts';
export { loadConfig, ONE_SEARCH_VERSION, type OneSearchConfig } from './config.ts';
export { OneSearchOrchestrator, CATEGORY_INFO } from './orchestration/orchestrator.ts';
export { OneCrawler } from './crawling/crawler.ts';
export * from './types.ts';
export { SYSTEM_DEFINITIONS, systemStatus, loadSystems, type OneOriginSystems } from './systems.ts';
export { ADAPTER_REGISTRY, validateAdapterRegistry, adaptContent } from './adaptive/registry.ts';
export { validateSaveInput, buildLibraryBook, SAVE_KINDS, type LibrarySaver } from './library/saveToLibrary.ts';
export { probeWebEmbed, judgeEmbeddable, webAssessment } from './web/probe.ts';
