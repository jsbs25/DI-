# ONE LANGUAGE INTELLIGENCE · 接线说明（apply 阶段照做）

本文件是 C 路（服务端集成）交付的接线清单。代码暂存于
`~/workspace/one-language-intelligence/code/`（镜像仓库路径），
应用时把 `code/server/languageIntel/` 整体拷入仓库 `server/languageIntel/`
（含 A/B 路的 db/srs/profile/placement/learningPath/assessment/teacher/
speaking/pronunciation/listening/reading/writing/grammar/vocabulary），
再按下述 5 处改现有文件。**新开关默认关，合并后线上行为零变化；
Boss 说开（env `ONE_LANGUAGE_INTEL=1`）后才生效。费用防线保持关，付费 0。**

---

## 1. `server/ai/oneAiSwitches.ts` — 加开关

在 `SWITCH_DEFAULTS` 对象里加一行（放在 `ONE_AGENT_EMERGENCY_STOP` 之前或之后均可）：

```ts
  // ONE LANGUAGE INTELLIGENCE（2026-11-29 批次）：语言智能新系统，默认关。
  // env ONE_LANGUAGE_INTEL=1 开、=0 关回滚；开关关时 languageIntel 不挂载任何路由。
  ONE_LANGUAGE_INTEL: false,
```

同时 A 路 `server/languageIntel/db.ts` 的 `isLanguageIntelEnabled()` 应走
`isOneAiSwitchOn('ONE_LANGUAGE_INTEL')`（与其它模块同口径），不要另写 env 判断。

## 2. `server.ts` — 挂载（必须在 vite 中间件之前）

在顶部 import 区（紧挨 `registerLanguageExamRoutes` 的 import 附近）加：

```ts
import { mountLanguageIntel } from './server/languageIntel/index.ts';
```

在 `registerLanguageExamRoutes(app, { getSessionUser, verifyMutationOrigin });`
（现约 9891 行）之后加：

```ts
// ONE LANGUAGE INTELLIGENCE：开关关时直接 return、不挂载任何路由（零行为变化）；
// 挂载位置必须在 vite 中间件之前（沿用图书馆教训）。
const langIntel = await mountLanguageIntel(app, { getSessionUser, verifyMutationOrigin });
```

注意：`mountLanguageIntel` 是 async。若该处不在 async 上下文，改用：

```ts
const langIntelPromise = mountLanguageIntel(app, { getSessionUser, verifyMutationOrigin });
```

并在 toolExecutor 需要 `langIntel.tools` 的地方 await 该 promise（见第 4 处）。

## 3. `server/ai/toolRegistry.ts` — 注册 7 个工具定义

在文件顶部 import 区加：

```ts
import { LANGUAGE_INTEL_TOOL_DEFS } from '../languageIntel/tools.ts';
```

在 `TEXT_ONLY_TOOL_DEFS` 数组末尾（`download_file` 条目之后、`];` 之前）加：

```ts
  // ONE LANGUAGE INTELLIGENCE（开关 ONE_LANGUAGE_INTEL 默认关；清单侧在
  // reasoningEngine.listTextAgentTools 按开关过滤，关时与改动前一致）
  ...LANGUAGE_INTEL_TOOL_DEFS,
```

**必须在 `textOnlyToolMap` 构建之前**（数组字面量内展开即满足）。

## 4. `server/ai/toolExecutor.ts` — 注册 7 个工具 handler

在文件顶部 import 区加：

```ts
import {
  LANGUAGE_INTEL_TOOL_NAMES,
  isLanguageIntelToolName,
} from '../languageIntel/tools.ts';
```

工具实例需要 `mountLanguageIntel` 返回的 `tools`。两种接法二选一：

**接法 A（推荐，与图书馆同款）**：server.ts 把 `langIntel` 存入模块级变量，
toolExecutor 通过一个 setter 注入：

```ts
// toolExecutor.ts 新增
import type { LanguageIntelTools } from '../languageIntel/tools.ts';
let languageIntelTools: LanguageIntelTools | null = null;
export function setLanguageIntelTools(t: LanguageIntelTools | null): void {
  languageIntelTools = t;
}
```

server.ts 挂载后调用：`setLanguageIntelTools(langIntel.tools ?? null);`

**接法 B**：toolExecutor 动态 import `../languageIntel/index.ts` 的
`createLanguageIntelServices` 自行组装（会重复开 DB 连接，不推荐）。

在 `handlers` 对象里加 7 个条目（统一转发，`ctx.userId` 取 `ctx.authUserId`，
无登录由 execute 内部拒绝）：

```ts
  language_learning_status: async (args, ctx) =>
    languageIntelTools
      ? languageIntelTools.executeLanguageIntelTool('language_learning_status', args, { userId: ctx.authUserId, lang: ctx.lang })
      : { ok: false, error: '语言智能功能还没开启（ONE_LANGUAGE_INTEL 开关未打开）。' },
  language_arrange_review: async (args, ctx) =>
    languageIntelTools
      ? languageIntelTools.executeLanguageIntelTool('language_arrange_review', args, { userId: ctx.authUserId, lang: ctx.lang })
      : { ok: false, error: '语言智能功能还没开启（ONE_LANGUAGE_INTEL 开关未打开）。' },
  language_analyze_writing: async (args, ctx) =>
    languageIntelTools
      ? languageIntelTools.executeLanguageIntelTool('language_analyze_writing', args, { userId: ctx.authUserId, lang: ctx.lang })
      : { ok: false, error: '语言智能功能还没开启（ONE_LANGUAGE_INTEL 开关未打开）。' },
  language_explain_grammar: async (args, ctx) =>
    languageIntelTools
      ? languageIntelTools.executeLanguageIntelTool('language_explain_grammar', args, { userId: ctx.authUserId, lang: ctx.lang })
      : { ok: false, error: '语言智能功能还没开启（ONE_LANGUAGE_INTEL 开关未打开）。' },
  language_create_study_task: async (args, ctx) =>
    languageIntelTools
      ? languageIntelTools.executeLanguageIntelTool('language_create_study_task', args, { userId: ctx.authUserId, lang: ctx.lang })
      : { ok: false, error: '语言智能功能还没开启（ONE_LANGUAGE_INTEL 开关未打开）。' },
  language_progress_report: async (args, ctx) =>
    languageIntelTools
      ? languageIntelTools.executeLanguageIntelTool('language_progress_report', args, { userId: ctx.authUserId, lang: ctx.lang })
      : { ok: false, error: '语言智能功能还没开启（ONE_LANGUAGE_INTEL 开关未打开）。' },
  language_from_book: async (args, ctx) =>
    languageIntelTools
      ? languageIntelTools.executeLanguageIntelTool('language_from_book', args, { userId: ctx.authUserId, lang: ctx.lang })
      : { ok: false, error: '语言智能功能还没开启（ONE_LANGUAGE_INTEL 开关未打开）。' },
```

（`executeLanguageIntelTool` 返回 `Record<string, unknown> | null`；
handlers 期望非 null——非语言工具名不会走到这里，恒非 null；
若 TS 报错，加 `?? { ok: false, error: '未知工具。' }`。）

## 5. `server/ai/reasoningEngine.ts` — 文字侧工具清单

在 `TEXT_AGENT_TOOL_NAMES` 数组里追加 7 个名字：

```ts
  // ONE LANGUAGE INTELLIGENCE（开关 ONE_LANGUAGE_INTEL 默认关，listTextAgentTools 按开关过滤）
  'language_learning_status',
  'language_arrange_review',
  'language_analyze_writing',
  'language_explain_grammar',
  'language_create_study_task',
  'language_progress_report',
  'language_from_book',
```

在 `listTextAgentTools` 里加开关过滤（与 `TEACHER_DISTILL_TOOL_NAMES` 同款）：

```ts
// 文件顶部 import
import { isLanguageIntelEnabled } from '../languageIntel/db.ts';
import { LANGUAGE_INTEL_TOOL_NAMES } from '../languageIntel/tools.ts';

// listTextAgentTools 内，toolboxOn 旁加一行
const languageIntelOn = isLanguageIntelEnabled();

// filter 链里加一行（toolboxOn 那行之后）
.filter((d) => languageIntelOn || !(LANGUAGE_INTEL_TOOL_NAMES as readonly string[]).includes(d.name))
```

## 6. `src/components/learning/ArabicLearningHub.tsx` — 前端入口

D 路前端代码在 `src/components/learning/intel/`（api.ts + 10 个组件）。
Hub 侧改法：

1. import intel 入口组件与 api 客户端：

```tsx
import { fetchLanguageIntelStatus } from './intel/api';
import LanguageIntelHome from './intel/LanguageIntelHome';
```

2. 组件内查开关状态（404/失败 = 未开启，界面与现状完全一致）：

```tsx
const [intelEnabled, setIntelEnabled] = useState(false);
useEffect(() => {
  let alive = true;
  fetchLanguageIntelStatus()
    .then((s) => { if (alive) setIntelEnabled(Boolean(s?.enabled)); })
    .catch(() => { if (alive) setIntelEnabled(false); });
  return () => { alive = false; };
}, []);
```

3. 页签区：`intelEnabled` 为 true 时才渲染新入口（如「学习智能」），
   点击切到 `LanguageIntelHome` 子视图（子视图内含学习首页/听力/写作/
   语法/档案切换，功能页无底部导航、带返回按钮，沿用站长定版）；
   为 false 时不渲染任何新元素。

4. `src/components/learning/intel/api.ts` 的 `fetchLanguageIntelStatus`
   须把 404 当作 `{ enabled: false }` 处理（开关关时服务端不挂载路由）。

> Hub 现有 9 个页签（世界语言实时对话/真实考试/权威词典/记忆卡片/
> 精听跟读/实景口语/英语精研/多语课程/阿语字母）**不动**；
> 新入口与它们并存。页签的具体 JSX 位置以 D 路交付与 Hub 现结构为准。

## 7. A/B 路接口对齐（index.ts 适配层）

**已核对（A 路落盘代码，2026-11-29）**：A 路是**纯函数式**（非工厂），
函数自带 db 单例，返回裸数据或 `XxxOk | AiFail`
（AiFail = `{ ok:false, reason, messageZh }`，见 aiJson.ts）。
index.ts 已直接 import 以下具名函数并适配成 routes 的服务结构接口：

| 文件 | 具名函数（已核对） | 适配去向 |
|---|---|---|
| db.ts | `getLanguageDb()`（同步）、`isLanguageIntelEnabled()` | index / routes / tools |
| profile.ts | `getProfile` / `updateProfile` / `logStudyEvent` / `listStudyEvents` | profile 服务 + bridge 流水 + 工具事件查询 |
| placement.ts | `startPlacement(userId, lang)` / `submitPlacement(userId, paperId, answers)` | placement 服务（routes 的 sessionId/paperId 均认） |
| teacher.ts | `explainConcept(userId, lang, topic, opts?)` | teacher.explain |
| speaking.ts | `analyzeSpeakingSession(userId, lang, scenario, transcript)` | speaking.createReport |
| pronunciation.ts | `checkPronunciation(userId, lang, targetText, recognizedText)` | pronunciation.check |

**已核对（B 路落盘 4/7，2026-11-29）**：learningPath / assessment /
listening / reading 已直接 import 适配（index.ts）：
- learningPath：`generatePath(userId, lang, goal)` / `getActivePath` /
  `getTodayTasks` / `completeTask`（抛错→适配成 404）。无 createDailyTask，
  工具 `language_create_study_task` 无 Runtime 时如实报错（不假降级）。
- assessment：`getSkillOverview(userId, lang)` / `getProgressReport(userId, lang, days)`。
- listening：`generateListeningMaterial(userId, lang, level, kind)`（无 topic
  参数，routes 的 topic 被忽略）/ `listMaterials` /
  `scoreDictation(userId, materialId, answers[])`（适配层把前端 dictation
  归一化成 string[]）。无 saveMaterial：libraryBridge 听力材料不落库、
  只回句子并注明 persisted=false。
- reading：`generateReadingMaterial(userId, lang, level, topic)` /
  `analyzeSelection(userId, lang, text, mode)`（routes 透传 mode，默认 explain）。

- writing：`checkWriting(userId, lang, kind, text)`（kind 在 text 之前，
  适配层已按此顺序调用，kind 缺省 'paragraph'）/ `listWritingRecords(userId, lang)`。

**待核对（B 路剩余 2 个）**：grammar / vocabulary 尚未落盘，
index.ts 用动态 import + pickFn 名字兜底加载纯函数（名单见 index.ts 各服务
组装处，如 `saveWord`/`listDueCards`/`listGrammarTopics` 等按 A 路命名风格推定）。
某个函数缺失时对应接口回 501「还没接通」，不中断挂载。落盘后逐一核对
函数名与参数顺序，只改 index.ts 的 pickFn 名单与调用参数，不要改 routes/tools。

**不确定点**：
1. grammar/vocabulary 两个文件的纯函数名与参数顺序（落盘后核对）；
2. toolExecutor 注入方式选 A 还是 B（见第 4 处）；
3. Hub 页签 JSX 的确切插入位置（见第 6 处，依赖 D 路交付）。

## 8. 验证清单（apply 后、开开关前）

- [ ] `tsc` + build 通过（本模块零新依赖）。
- [ ] 开关关：`/api/language-intel/*` 全部 404；文字侧工具清单与改动前一致；
      ArabicLearningHub 无新入口。
- [ ] env `ONE_LANGUAGE_INTEL=1` 重启：未登录访问任意接口 → 401「请先登录。」；
      登录后 `/status` 返回 `{enabled:true}`。
- [ ] 双用户隔离：A 用户的档案/生词/任务，B 用户查不到（服务层 user_id 过滤）。
- [ ] `language_create_study_task`：Runtime 在线时建 kind='custom' 任务；
      Runtime 关时降级 daily_task 且结果注明降级。
- [ ] `language_from_book`：用一本已入库的书转练习，生词进词汇系统；
      不存在的 docId → 404「这本书不存在或你无权查看。」
- [ ] 付费调用 0（费用防线保持关）。
