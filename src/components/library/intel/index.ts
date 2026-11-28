// ONE LIBRARY INTELLIGENCE —— 前端智能界面导出与挂载说明
// ============================================================================
// 本目录全部为新增文件，不改动现有 DigitalLibrary / AppleBookReader / EpubReader。
// 开关：ONE_LIBRARY_INTEL（默认关）。将来接入时，上层先判断开关，再挂载下列组件。
//
// 挂载点（将来接入方式，Boss 授权合并时执行）：
// 1) LibraryIntelHome —— 在 DigitalLibrary.tsx 顶部新增「智能书库」页签，渲染本组件；
//    onOpenDoc(docId, locator) 回调到现有阅读器：EPUB 走 EpubReader，文本走 AppleBookReader，
//    PDF 走 PdfDocumentViewer，并把 locator 交给 readerPreferences 恢复进度。
// 2) SelectionAiBar —— 在 AppleBookReader.tsx / EpubReader.tsx 的选区事件中把
//    { text, docId, chapterId, locator, anchor } 传给本组件，渲染在阅读器顶层（fixed）；
//    onSpeak 注入现有 expressiveSpeech.speakExpressively（全站谷歌声音链路）；
//    onHighlight 可注入阅读器已有高亮体系，不注入则走 /api/library-intel 批注接口。
// 3) KnowledgePanel —— LibraryIntelHome.onOpenKnowledge 或 DigitalLibrary「知识」入口打开；
//    onOpenDoc 回到原书定位（Citation.docId）。
// 4) StudyPanel —— LibraryIntelHome.onOpenStudy 或图书馆「学习」页签；docId 可选（整本书学习）。
// 5) ResearchRoom —— LibraryIntelHome.onOpenResearch(researchId?) 直达；任务在服务端后台运行，
//    本面板仅轮询呈现进度，关页面不影响。
//
// 设计定版（Quiet Futurism）：高级简洁安静沉浸；移动端优先（单列、横滑、底部抽屉）；
// AI 按需出现不常驻占屏（无选区不渲染工具条、抽屉点开才出现、推荐仅一行）；
// 阿拉伯语 RTL 正确（dir + Noto Naskh Arabic + 行高 1.9）；界面中文；不引入新 UI 库，
// 复用项目 Tailwind 与 lucide-react 图标，主题走 theme prop（light/dark）与现有 token 口径。
// 引用纪律：所有引用只展示服务端 Citation；无依据时原样呈现服务端诚实提示，前端不编造。
// ============================================================================

export { libraryIntelApi, LibraryIntelApiError, isRtlText, isRtlLanguageCode, formatCitationLine, formatDateTime, errorMessage, ARABIC_TEXT_CLASS } from './api.ts';
export type {
  LibDocument,
  LibChapter,
  Citation,
  SearchHit,
  AskAnswer,
  LibProgress,
  LibAnnotation,
  LibKnowledge,
  LibEdge,
  KnowledgeGraph,
  LibCard,
  CardGrade,
  QuizQuestion,
  LibQuiz,
  MasterySummary,
  ReadingPlan,
  LibResearch,
  ResearchReport,
  ResearchReportSection,
  LibJob,
  HomeOverview,
  ListDocsQuery,
  DocFormat,
  DocVisibility,
  DocStatus,
  ReadingStatus,
  KnowledgeKind,
  ResearchStatus,
} from './api.ts';

export { LibraryIntelHome } from './LibraryIntelHome.tsx';
export type { LibraryIntelHomeProps } from './LibraryIntelHome.tsx';

export { SelectionAiBar } from './SelectionAiBar.tsx';
export type { SelectionAiBarProps, SelectionInfo } from './SelectionAiBar.tsx';

export { KnowledgePanel } from './KnowledgePanel.tsx';
export type { KnowledgePanelProps } from './KnowledgePanel.tsx';

export { StudyPanel } from './StudyPanel.tsx';
export type { StudyPanelProps } from './StudyPanel.tsx';

export { ResearchRoom } from './ResearchRoom.tsx';
export type { ResearchRoomProps } from './ResearchRoom.tsx';
