# EARTH ONE 世界图书馆 2.0 · 第一阶段审查报告

范围：Library / Moon 现有架构审查与“书籍拉取后文字变形”根因定位。本阶段 **不修改任何运行代码**。
复现脚本：`npx tsx scripts/audit_library_text_fidelity.ts`（仅合成字符串，不联网、不读用户数据）。

## 1. 现有架构（保留并复用）

| 层 | 文件 | 作用 |
| --- | --- | --- |
| 书库 UI / 路由 | `src/components/library/DigitalLibrary.tsx` | 搜索、书架、导入、按格式分发阅读器 |
| 文本阅读器 | `src/components/library/AppleBookReader.tsx` | 章节文本分段虚拟滚动、主题/字体/行距、RTL |
| PDF 阅读器 | `src/components/browser/PdfDocumentViewer.tsx` | 已有 `reflow` / `original` 双模式、OCR、AI 抽屉 |
| EPUB 阅读器 | `src/components/library/EpubReader.tsx` | epub.js + `/api/library/epub-proxy` |
| PDF 提取 | `src/utils/pdfEbookExtractor.ts` | pdf.js 几何分行、标题/脚注/表格、整本转电子书 |
| 阿语处理 | `src/utils/arabicTextNormalize.ts` | 反向连字检测、视觉反序修复、NFKC |
| 通用清洗 | `src/utils/bookTextCleaner.ts` | `sanitizeImportedBookText`（536dc52 新增） |
| 导入/拉取 | `server.ts` `/api/library/ingest`、`server/webFetcher.ts`、`server/integrations/libraries/index.ts`、`server/noorIslamicPdfService.ts` | 各来源全文拉取、上传、整本转换保存 |
| 存储 | `server/store.ts`（`server_data.json` + 每本书单独 content 文件） | 书籍、书架、进度 |
| AI | `server/noorIslamicPdfService.ts` `/api/library/ai/*`、`/api/library/books/:id/ai-reading`、`server/libraryReadingAi.ts` | 统一 `runUnifiedAiTurn` / `oneAiRouter` / `aiGateway` |

基线：`npm run lint`（tsc）通过；`test_library_epub_security / reading_ai / search_filters / connector_isolation` 全部通过。

## 2. 文字变形的真正原因（按影响排序）

### R1. `sanitizeImportedBookText` 用正则改写原文（主因）
536dc52 起，它被套在 **所有** 入口上：PDF 每一行（`extractStructuredPdfPage`）、整本 PDF 转换、TXT/MD 上传、Gutenberg/Archive/Wikisource 拉取、`/ingest`、`/ebook-chapters` 外的上传接口。结果直接写入存储，**不可追溯、不可恢复**。实测改写：

| 原文 | 输出 | 问题 |
| --- | --- | --- |
| `E=mc² in paper(3) and §2.` | `E=mc in paper and 2.` | 删上标、删括号编号、删 `§` |
| `See note [12] and {3}` | `See note and` | 删引文编号 |
| `1998` / `٣` / `mix` / `第12页`（整行） | 整行删除 | 年份、经文节号、罗马数字形单词被当页码 |
| `• 第一点 → 第二点 ★ 重点` | `第一点 第二点 重点` | 删项目符号、箭头、符号 |
| `我爱读书📚 ❤` | `我爱读书` | 删表情 |
| `Wow!!! Really???` | `Wow! Really?` | 改标点 |
| `Chapter 1 .......... 14` | `Chapter 1` | 删目录页码 |
| `قال \u200Fالنبي\u200F: "Hello" \u2067ABC\u2069` | 方向控制符被删 | **RTL/LTR 混排顺序错乱** |
| `\uFFFD\uFFFD中文` | `中文` | **把编码错误静默隐藏** |

### R2. 无编码识别：所有文本一律按 UTF-8 解码
`DigitalLibrary` 本地导入用 `new TextDecoder('utf-8')`，服务端上传用 `buf.toString('utf8')`，拉取用 `res.text()`。GBK/GB18030 中文、Windows-1256 阿语 TXT 会变成 `\uFFFD`，再被 R1 删除：
- GBK `中文书籍` → `鼮`（3 个字丢失、1 个错字）
- CP1256 `الكتاب` → 空字符串（整段消失）
用户看到的是“缺字/乱码/内容变短”，且无任何提示。

### R3. 对阿语文本整段做 NFKC
`normalizeArabicProse` 对整行 `normalize('NFKC')`，不仅转换阿语表现形式（合理），还改写了：
- `ﷺ` → `صلى الله عليه وسلم`，`ﷲ` → `الله`（原书字形被展开）
- 中阿混排行的全角标点 `：（），！` → `:(),!`
- 上标脚注 `¹` → `1`（`العلم¹` → `العلم1`），`①` → `1`

### R4. 视觉反序检测误判 → 整页阿语被倒序
`REVERSED_ARABIC_WORDS` 含真实常用词（`لك`、`عم`、`ال` 等）。实测正常句 `هذا لك يا عم ما لك ال نا` 被判为“反序”，`لك عم نم ال يف ام هذه` 被整体翻转为 `هذه ما في لا من مع كل`。判定按页生效（`forceReverse`），一次误判会让整页文字顺序颠倒。

### R5. 连字损坏检测误报 → 正常页面被当成扫描页
`detectBrokenArabicEncoding` 把 `وال`/`فال` 等真实词列为可疑，两次命中即判整页“损坏”。实测 `قال الوالي فال تخف وال تحزن…` 被判损坏，该页文字层被丢弃，只能看图片或走 OCR。

### R6. 页码过滤过宽
`extractStructuredPdfPage` 删除页面 **任何位置** 的纯数字行（原来只删页眉页脚区），表格数字、年份、节号被删。

### R7. 整本 PDF 转换覆盖原记录、失去原版入口
`/api/library/books/:id/ebook-chapters` 直接覆盖 `book.chapters` 并把 `formatType` 改为 `text`；`openReader` 之后只进入 `AppleBookReader`，无法再切回原始 PDF 页面（原 PDF 文件仍在 vault，但阅读入口丢失）。无提取版本记录、无质量报告。

## 3. 其他发现（后续阶段处理）
- `PdfDocumentViewer` 已有双模式与 OCR（Gemini 视觉），但 OCR 结果只在内存，不持久；转换后的文本书无“原版对照”。
- EPUB 未经清洗链路（epub.js 直接渲染），基本不受 R1–R3 影响。
- 已有 AI 接口（解释/查词/翻译/问答/总结）分散在 `noorIslamicPdfService.ts` 与 `server.ts`，但都走统一 `runUnifiedAiTurn`/`oneAiRouter`/`aiGateway`，可复用，无需新建服务。
- `Book` 类型已有大部分元数据字段；缺 `fileSize / pageCount / toc / quality / textEncoding` 等，可作为 **可选字段** 追加（不改数据库表结构，JSON 存储向后兼容）。

## 4. 第二阶段修复方案（待确认后实施）
1. 新增独立模块 `src/utils/bookText/`（前后端共用）：
   - `detectEncoding`：BOM → UTF-8 严格解码 → GB18030 / Windows-1256 / Windows-1252 候选，按替换字符率与脚本一致性评分；返回编码与置信度。
   - `normalizeForReading`：只做 **无损** 处理（换行统一、去 NUL/控制符、阿语表现形式 → 基本字母的逐字符映射），**保留** 方向控制符、上标、全角标点、`ﷺ` 等。
   - `assessTextQuality`：检测 `\uFFFD`、PUA、缺字、重复段、乱码比例，输出报告而不是删除。
2. `sanitizeImportedBookText` 改为仅移除真正的提取噪声（`(cid:N)`、NUL/控制符、Markdown/Wiki 标记），不再删数字行、上标、引文编号、符号、表情、方向控制符；页码行只在 PDF 页眉页脚区域按几何位置删除。
3. 阿语：NFKC 仅作用于阿语表现形式字符；收紧反序/损坏检测（移除真实常用词，提高阈值）。
4. 导入保留原始文本/原始文件，处理结果附带 `textPipeline`（编码、修改项、质量报告），满足可追溯。
5. 用真实中文/阿语/英语/扫描 PDF、EPUB 做回归，并新增 `scripts/test_library_text_fidelity.ts`。
