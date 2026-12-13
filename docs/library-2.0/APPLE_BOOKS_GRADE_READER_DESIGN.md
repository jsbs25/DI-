# ONE Library — Apple Books 级沉浸式阅读器设计方案

**日期：** 2026-12-13  
**基线：** `main` @ `5ddc028f21c782ebf98c5abb9c5b43c027a692a4`  
**状态：** 设计基线，进入分阶段实现；纸张翻页引擎必须先完成兼容性验证，不因研究结果而盲目引入依赖。

---

## 0. 产品目标

ONE Library 不复制 Apple Books 的外观，而是建立一个比普通电子书阅读器更完整的阅读环境：

1. **真实的书页体验**：纸张应有弯折、背面、折痕、落影和跟手拖动。点击翻页和拖动翻页应使用同一套状态机，不能只把整页平面旋转 180 度。
2. **真正的全屏阅读**：手机、平板、桌面阅读时，阅读舞台占满当前可用视口。屏幕边缘不出现无意义的外层空白、固定留白或 letterbox。纸张内部仍保留经过排版设计的书口、天头、地脚和文字版心，不能为了“铺满屏幕”把文字拉成超长行。
3. **真实排版分页**：分页必须依据浏览器实际完成的字体加载、字形度量和 DOM 行高，不再以平均字符宽度估算。字体、字号、行距、版心或窗口尺寸变化后，页面应重新排版，并回到同一段文字位置。
4. **多文字系统融合**：中文、英文、阿拉伯语及混合文本都用合适的字体回退、字形塑形、双向文本规则与行距。阿拉伯语不得被字距拉开，不得破坏连写、元音符号和标点方向。
5. **AI 是阅读能力，不是另一个聊天窗口**：ONE AI 由选词、选段、当前页和章节上下文触发。解释、翻译、语法、背景、摘要、测验、笔记和语言中心词汇同步沿用已有功能；默认不遮挡正文。
6. **尊重内容原貌**：可重排 EPUB 与纯文字书使用真实重排；固定版式 EPUB 与 PDF 保留原页面结构。扫描 PDF 没有真实文字层时，不得伪装成可重排文本。

### 成功体验

打开一本书后，阅读器像一本真正摊开的书一样占据屏幕；手指从页边拖动时，纸张随着手势弯曲，松手后自然落页或弹回。松开后文字没有跳动或丢失，字体保持清晰。点中一个单词，ONE 能在不离开当前页的情况下解释它；选中一段话，AI 能围绕这段真实内容工作。屏幕旋转、分屏、浏览器工具栏收放或字体变化，都不会留下错误空白或丢失阅读位置。

---

## 1. 竞品与开源研究

Apple Books 的内部排版和翻页实现并未作为完整开源引擎公开。本方案不声称取得了 Apple 的私有源码，也不仿造无法证实的内部实现；我们以 Apple 官方公开的 EPUB 规范与内容制作指南为产品基准，再采用成熟的开放实现和浏览器原生排版能力。

### 1.1 Apple 的公开产品原则

| 参考 | 对 ONE 的可执行结论 |
|---|---|
| [Apple — Designing great book layouts and interiors](https://authors.apple.com/support/3975-designing-great-book-layouts-interiors) | 依照书籍类型决定字体与页面结构，文字版重排、图文版保留结构，不把所有书套入同一模板。 |
| [Apple — Publish your book with Pages](https://support.apple.com/en-ie/108365) | Reflowable 适合读者调整字体和屏幕方向；Fixed Layout 用于版面、图像、表格或页面位置必须保持的内容。 |
| [Apple Books Asset Guide — Flowing books](https://help.apple.com/itc/booksassetguide/en.lproj/static.html) | 使用语义化章节与标题，建立清楚的阅读顺序；不要把标题仅仅做成视觉上放大的普通段落。 |
| [Apple Books Asset Guide](https://help.apple.com/itc/booksassetguide/en.lproj/itcff6dc14a2.html) | 明确区分 reflowable 与 fixed-layout 出版物；读者端不能把固定版式误认为流式正文。 |

### 1.2 开源引擎比较

| 项目 | 许可 / 成熟度 | 值得采用的能力 | 对 ONE 的限制与决策 |
|---|---|---|---|
| [OpenPageFlip](https://github.com/benhonda/openpageflip) | MIT；当前 0.7.0，pre-1.0，积极开发中 | React 19；soft-page curl 与 hard cover；拖动、点击、swipe；移动阴影；RTL binding；响应式 stretch；逐帧 flipProgress 事件；React 子页面动态更新。 | **首选 POC，不立即作为生产唯一依赖。** 版本仍为 0.x，需验证 iOS Safari、文字选取、链接点击、动态页池、长书内存与 Vite 构建。提供可拔除适配层。 |
| [StPageFlip](https://github.com/Nodlik/StPageFlip) | MIT；老牌实现，核心最后一次明显维护早于 OpenPageFlip | HTML 页面软翻、硬封面、触屏和鼠标操作、移动与桌面方向切换。 | 可作成熟后备与视觉对照；需验证 React 19、RTL 和文字选取边缘行为。 |
| [Readium CSS](https://github.com/readium/css) / [Docs](https://readium.org/css/docs/) | BSD-3-Clause | reflowable EPUB 的分页/滚动样式、主题、用户设置、断行、无障碍和国际化基线。 | 不是翻页物理引擎，也不应套到 fixed-layout EPUB 或原生 PDF 上。采用排版规则与 tokens，不强行引入整套 Readium Toolkit。 |
| [Foliate JS](https://github.com/johnfactotum/foliate-js) | MIT；项目中已有 vendored 版本 | 基于 Range 与实际 DOM rect 的分页测量、RTL/CJK、视口重排和相邻内容处理。 | 当前用于 fixed-layout/image-heavy EPUB fallback 的实现可为真实测量分页提供参考；应避免同一内容同时运行两套翻页动画。 |
| [epub.js](https://github.com/futurepress/epub.js) | BSD-2-Clause；0.3.93 | EPUB 2/3 spine、导航、CFI、iframe 安全隔离、reflow 和 fixed-layout 支持。 | 作为兼容性 fallback；不把它的 iframe 多栏分页当成 ONE 的唯一排版系统。 |
| [Mozilla PDF.js](https://github.com/mozilla/pdf.js) | Apache-2.0 | 原始 PDF 页渲染、文本层、搜索、书签和高 DPI canvas。 | 继续保留真实 PDF 页；不要把扫描件自动转成假文字版。 |

### 1.3 关键研究结论

- **把“文字如何分页”和“纸张如何翻动”拆成两层。** 排版系统负责准确、可选取、可搜索、可重排的页面；翻页层只接收已经排好的页面和当前页进度。
- **翻页层必须由一个状态源驱动。** 手指拖动、鼠标边缘拖动、点击和键盘触发都进入同一状态机；不能先让浏览器翻一次，再叠一张独立动画纸片。
- **页面列表必须可管理。** 不能为一本几百页的书长期创建几百个重型 React 子树或 canvas。翻页引擎必须测试按章节或视口窗口提供页面、更新页面内容和跳页能力。
- **OpenPageFlip 值得验证，但 0.x 版本必须设适配层和回退方案。** 若实际环境有文字选取、iOS、RTL、动态页或内存问题，则评估 StPageFlip 或将验证过的折页几何移植为 ONE 内部轻量引擎，不把产品押在未稳定接口上。
- **每种文件格式有自己的真实呈现方式。** EPUB reflow 使用 ONE 页面排版；固定版式 EPUB 使用原生布局；PDF 继续 PDF.js 原页绘制。只复用一致的阅读交互、主题和 AI，不把格式差异抹掉。

---

## 2. 当前代码基线与问题诊断

当前主阅读器位于：

- `src/components/library/one/OneBookReader.tsx` — 主文字阅读器和格式分流。
- `src/components/library/one/PaperFlip.tsx` — 当前共享的翻页覆盖层。
- `src/components/library/one/FoliateReader.tsx` — 固定版式 / 图像型 EPUB 的 Foliate 渲染路径。
- `src/components/library/one/PdfReader2.tsx` — PDF.js 原页阅读器。
- `src/components/library/one/readerCore.ts` — 分段、分页纯逻辑。
- `src/utils/readerPreferences.ts` — 阅读字体、主题、字号、版心与阅读进度偏好。
- `src/components/library/one/AiReadingAssistant.tsx` — 已存在的 ONE AI 阅读助手。

### 必须修正的真实问题

1. **翻页不够像纸。** 现有 `PaperFlip.tsx` 用单张平面 DOM 纸片做 `rotateY`，加正反面渐变和投影；它不是连续弯曲的纸张模型，也没有把 pointer progress 作为纸张几何的实时输入。
2. **主阅读器分页是近似值。** `OneBookReader.tsx` 当前用平均字符宽度估算每行字符数、以字号和行距推算块高度。中英混排、字体回退、实际字重、阿拉伯连写、系统字体加载差异都会让估算与屏幕上真实行高偏离。
3. **容器尺寸侦测不完整。** 主阅读器当前主要依赖 window resize；它没有完整覆盖父容器尺寸变化、iPad 分屏变化、iPhone Safari 工具栏和 Visual Viewport 的变化。
4. **阅读舞台有额外外边距。** 当前 paged stage 使用外层垂直 padding 和 inline padding。新的阅读舞台应全幅铺开，控制条浮层化，纸张内部版心和安全边距单独计算。
5. **EPUB 原生路径可能重复动画。** Foliate paginator 已设置 animated，同时外层又叠加纸张覆盖层；新架构必须指定唯一动画所有者。
6. **混合文字排版需要更精细。** 当前按书籍级 RTL 信息挑选一套字体并强制套用，容易让一本中英阿混合的书在字体回退上不够自然。要按文本语言/字形回退，不可用全书单一方向或单一字体强行覆盖内容内部的双向文字。
7. **已有优势必须保留。** ONE AI 的上下文解释、翻译、语法、文化背景、选词卡、笔记和语言中心同步；PDF.js 的真实页面、文字层和搜索；EPUB 的章节、CFI 和离线缓存；按账号隔离的阅读进度、私人藏书和注释，均不得因视觉升级而退化。

---

## 3. 统一阅读舞台：真正全屏，而不是把文字无限拉宽

### 3.1 全屏规则

- Reader root 使用动态视口高度，兼容 `100dvh`、`100svh` 与浏览器退化路径。
- 顶部状态栏 / 刘海和底部 Home Indicator 用 safe-area inset 处理；阅读正文舞台本身不再因为预留控制条而被压矮。
- 顶栏、底栏、进度条与快捷 AI 入口悬浮在阅读表面上，阅读时可以自动淡出；点击中间区域显示 / 隐藏控制。
- 阅读容器用 `ResizeObserver` 作为尺寸事实来源，并监听 Visual Viewport 的 resize / scroll 与屏幕方向变化；每次真正的可用区域变化都触发排版校正。
- 浏览器窗口 / iPad 分屏 / 设备方向 / 字体加载完成 / 字号变化都走同一 reflow 流程。
- 不在阅读舞台外侧画一个窄书本，再留下大块背景空洞；页面和书脊应根据可用尺寸自适应。
- **全屏不等于超长行。** 桌面宽屏通过双页展开、合理的每页版心和书脊使用整个空间；手机单页铺满屏幕，但保留适合拇指阅读的页内文字边距。

### 3.2 设备布局矩阵

| 设备与尺寸 | 页面形式 | 舞台规则 | 操作规则 |
|---|---|---|---|
| 手机窄屏 320–767px | 单页 | 100% 可用宽高；单页不留外侧 letterbox；页内左右边距按宽度自适应 | 边缘拖页、横向 swipe；工具栏浮层；控件至少 44px 触控面积；安全区处理。 |
| 平板竖屏 768–1023px | 单页优先 | 使用全幅高度与宽度，正文按阅读宽度居中但纸张不缩成远处小卡片 | 手势翻页；目录和 AI 用抽屉 / sheet，不压缩正文。 |
| 平板横屏 768–1023px | 条件双页 | 只有当两页各自可读宽度达到设计下限时才开启 spread，否则单页 | 书脊居中；工具栏盖在外层，不把页面压扁。 |
| 桌面 1024px 以上 | 双页 | 两页铺满舞台可用面积，书脊、页边阴影和页内版心体现书本感；窗口缩小立即切回单页 | 鼠标边缘 hover / drag、键盘方向键、点击翻页区；正文中央保留文字选取。 |
| 桌面窄窗口 / 分屏 | 自动单页 | 容器尺寸决定而不是只看 window.innerWidth | 保持当前阅读位置不跳页。 |

**“没有空隙”的验收定义：** 阅读舞台外部没有设计不当的固定边距和黑边；背景/纸页自然延伸到屏幕可用边缘。页内版心仍有出版级留白，这是阅读排版的一部分，不属于浪费空间。

### 3.3 版心与行长

- 宽屏使用双页而不是把一页文字强行拉宽；每页文字版心按语言字形度量控制。
- 中文版心按汉字列数、字号与行距实测；拉丁文字以字符度量和适当断词为准；阿拉伯语按连写后的行宽与字形塑形测量。
- margin 模式 compact / standard / generous 继续可选，但变成页内版心设置，不再作为整个阅读容器外层的 padding。
- 主题色、纸面纹理、夜间模式保留；动画必须尊重 `prefers-reduced-motion`。

---

## 4. 真实字体融合与实际排版

### 4.1 字体策略

- **中文**：保留 Noto Serif SC / Songti / Source Han Serif / LXGW WenKai 等已存在字体族；ONE 专属字体仅在资源真实可用时显示。
- **英文**：保留系统 SF、Georgia、Playfair 等阅读字体；正文与控制 UI 分开字体栈。
- **阿拉伯语**：保留 Amiri、Noto Naskh Arabic、Scheherazade New、IBM Plex Arabic 等选择；按书籍语言与文本片段回退，不让阿拉伯字符掉入拉丁字体造成混排差异。
- **混排**：内容保留 `lang` / `dir` 语义；局部双向片段使用 `bdi` 或 isolate；整个段落使用安全的 Unicode bidi 处理。
- 阿拉伯语强制 `letter-spacing: 0`；使用适当的 shaping / ligature 特性，确保 `liga`、`calt`、`kern`、`mark`、`mkmk` 不被全局样式破坏。
- 字体选择器显示真实可用字体；自定义字体名经过清洗，不把无效字体误报为已加载。
- 在测量之前等待所需字重的 `document.fonts.load()` / `document.fonts.ready`；字体加载后必须重新分页。

### 4.2 从估算分页升级为真实分页

新的分页系统使用真实浏览器排版结果，而不是 `avgCharWidth`。

**设计路径：**
1. 把书籍内容变成稳定的语义块和 text slices：每个切片保留 `segmentId`、`startOffset`、`endOffset`、章节 ID。
2. 在正确的字体、字号、方向、可用宽度与行距下，用真实 DOM 测量文本的行 rect（`Range.getClientRects()`），或采用经过验证的 Foliate / Readium paginator 规则。
3. 当段落超过单页高度时，以单词 / 字素安全边界拆分；中文和阿拉伯语不可在组合字形、代理对或 grapheme cluster 中间截断。
4. 每页都有稳定的 source locator；翻页只是显示另一段 text slice，不得复制或丢失字符。
5. 字号、字体、方向、窗口或模式变化后，以最近的 segment + character offset 还原阅读点并重排。
6. 只挂载当前页和相邻预取页的重型渲染；大书按章节或滑动窗口加载，不为全书每一页常驻高开销 DOM / canvas。
7. 页面快照 / 翻页预览不能被用于搜索或 AI 上下文；AI 一律使用原始语义片段和明确 locator。

**关键不变量：**
- 页面切片顺序拼接必须与原始文本完全一致。
- 不得出现重复文字、丢失文字、空白页或意外截断。
- 字体加载和容器变化只影响分页，不改变原文和定位数据。
- 书签、批注、选中范围和 AI 引用使用 source locator，而不是单纯的当前屏幕页码。

---

## 5. 真实纸张翻页架构

### 5.1 页面翻动状态机

所有入口共用同一个 turn controller：

`idle → edge-hover / dragging → settling → landed | cancelled`

- 鼠标只从页面外侧边缘开始拖动，避免与正文选字、链接点击冲突。
- 手指 / 触控笔可从自然的页边区域抓住纸张；开始拖动后采用 Pointer Capture。
- 拖动进度由指针到书脊的距离、方向、起始角度与速度共同计算；折痕和阴影跟随手势逐帧更新。
- 松手后根据跨页中线比例、速度和方向决定完成翻页或弹回。
- 点击 / 键盘翻页调用相同的 `flipNext` / `flipPrev` 状态机并播放自动翻页。
- 动画完成后只提交一次新的阅读 locator 和阅读进度。
- 任何时候只能有一个动画引擎拥有纸张翻转；禁止 Foliate 自己翻一次、ONE overlay 再翻一次的双动画叠加。
- 动效应有软纸页、纸背透印、硬封面 / 章节分隔页、动态阴影、书脊、折痕反光；不能只旋转一张平面矩形就宣布“真实翻页”。

### 5.2 翻页引擎 POC 与决策门

**首选验证对象：** `@openpageflip/core` + `@openpageflip/react`，MIT 许可，React 19 原生接口；它公开提供 soft curl、hard page、drag/click/swipe、移动阴影、RTL binding、responsive stretch 和逐帧进度事件。

它当前是 0.x / pre-1.0，因此先建立 `ReaderPageFlipAdapter`，不让核心阅读器组件直接依赖供应商 API。POC 通过以下检查才可以接入：

- React 19 + Vite + 当前 Tailwind/CSS 不冲突；
- 手机 Safari / Chrome Android / iPad 分屏 / 桌面浏览器尺寸重排正确；
- 软纸弯折与页背内容方向正确，LTR 和 RTL 都正确；
- 鼠标正文选字、链接点击、按钮操作不会被错误识别成翻页；
- 拖动、松手弹回、快速翻页、跳到目录指定页和跨章节均有明确 Promise / 事件完成语义；
- 动态替换页面时不丢当前页、不产生重复 DOM；
- 真实书籍长章节只保留有限活动页面，内存和滚动性能可接受；
- `prefers-reduced-motion` 时不会强制播放长动画；
- 引擎失败可即时降级为 ONE 内置分页与普通翻页，不影响读书本身。

若 OpenPageFlip 的 0.x 接口或 DOM 生命周期不能满足这些条件，再比较 StPageFlip 或基于已验证折页几何实现 ONE 内部小型适配器。不要因为“真实感”而引入不稳定依赖或牺牲正文可选取性。

### 5.3 各格式处理

| 类型 | 页面内容来源 | 翻页策略 |
|---|---|---|
| Reflowable EPUB / 纯文本书 | 已测量的语义分页 DOM | 软纸页翻动；文字选取与 AI 使用原文定位。 |
| Fixed-layout / image-heavy EPUB | EPUB 原版面 / 页面图像 | 保留出版物原布局；只在引擎支持稳定 DOM 图片页时启用软页动画，否则使用原生轻量过渡。 |
| 原生 PDF | PDF.js 页面 canvas / text layer | 保留真实 PDF 页；翻页可以使用当前页 canvas 快照和目标页 canvas，但禁止改变原 PDF 排版。 |
| Scanned PDF | PDF 页面图像 | 与原生 PDF 相同；无真实文字层时诚实提示不可搜索 / 选词，除非 OCR 明确生成并标记为派生层。 |

---

## 6. ONE AI：从工具面板变成阅读能力

AI 默认安静隐藏，不盖住正文，不在每页堆满 AI 按钮。

### 6.1 触发入口

- 点单词：显示轻量词卡；提供词义、发音、词形变化、词根（支持阿语）、保存到词汇本。
- 选中句子 / 段落：浮出一个短操作条，包含“解释、翻译、语法、保存笔记、更多”。
- 当前页 / 当前章：在阅读工具条中提供一个 AI 图标，打开时携带真实的章节、页码、选区与上下文。
- 长按移动设备选区时不抢占系统选取手柄；AI 入口放在选区后的浮层或 bottom sheet。

### 6.2 各设备呈现

- 桌面：右侧轻量抽屉，正文仍保持完整宽度；允许缩小 / 收起。
- 平板：右侧浮层 / sheet；竖屏不把阅读页压成狭窄栏。
- 手机：底部 sheet，保持当前段落可见；拖动下拉即可关闭。
- AI 加载、失败和离线状态都不阻塞翻页或阅读；回答必须注明所依据的段落，不能假称已读完整本书。
- 保留已有 10 项 Reading Assistant 能力与 Language Center vocabulary bridge，不新建另一套 AI 账本或重复计费链路。

---

## 7. PDF、EPUB、阅读进度与数据安全

- PDF 默认继续走 PDF.js 原始页面；扫描 PDF 不能伪装成 reflowable text。
- EPUB 正文语义、OPF spine、TOC、CFI 和 fixed-layout 元数据需要保留；出版社布局不被随意覆盖。
- 阅读进度以 segment / CFI / page locator 作为事实依据；翻页完成后才提交新位置，拖动中不频繁写库。
- 用户账号切换后，私人书籍、阅读进度、注释和离线重试始终按 owner 隔离。
- 字体、主题和版心偏好保留现有 readerPreferences 的持久化兼容。
- 不更改生产 `server_data`、数据库文件或现有上传内容作为这次 UI 升级的前置条件。

---

## 8. 验收测试与质量门槛

### 8.1 视口与自适应测试矩阵

至少覆盖以下宽度和方向：

- Phone：320、360、375、390、430 px；竖屏和横屏。
- Tablet：768、820、834、1024 px；竖屏、横屏、系统分屏。
- Desktop：1280、1366、1440、1728 px；浏览器窗口持续拖动缩放。
- 安全区：刘海 / Dynamic Island / Home Indicator、Safari 地址栏展开与收起。
- 浏览器缩放：100%、125%、150%；系统大字体 / 字体加载延迟。

**验收：** 阅读 root 覆盖全部可用视口；不出现意外 1px 横向滚动、固定黑边、舞台外白边或底部控件挤压正文。内页版心可以留白，但必须是设计过的、随屏幕合理变化的版心边距。

### 8.2 真实翻页验收

- 软纸页正反面显示内容方向正确，折痕、阴影与页角同步。
- 拖动 progress 单调且与指针同步；快速甩动、慢速拖动、反向拖回、松手弹回均有明确结果。
- LTR 和 RTL 的前进方向、书脊和封面位置正确。
- 正文选择、复制、链接点击不被翻页层吞掉。
- 动画完成只产生一次 locator 更新和一次进度更新。
- reduced motion 下直接落页，无卡住的动画遮罩。
- 在低内存手机上相邻页预取有限，不常驻全书画布。

### 8.3 排版与内容完整性验收

- 中英文混排、中文标点、阿拉伯带/不带 tashkeel、阿语与拉丁词混合、数字与括号方向。
- Amiri / Noto Naskh / Scheherazade 等阿语字体加载前后重排。
- 更换字体、字号、行距、版心、主题和设备方向后，当前位置保持在同一段 / 同一字附近。
- 将所有页面 slices 按顺序拼接，必须与原始文本完全相等。
- 不丢段、不重复段、不把 combining marks / grapheme cluster 拆断。
- 搜索、选词、批注、高亮、笔记与 AI 引用在重排后仍指向原文本。

### 8.4 性能门槛

- 动画在支持设备上以浏览器刷新节奏运行；避免 React 每帧大范围重渲染，逐帧进度应直接驱动引擎 / DOM style。
- 大书按章节与邻页窗口化；PDF canvas 保持现有 DPR / 清理策略。
- 字体加载、测量与分页在主线程的长任务必须受到控制；必要时增量测量。
- 所有自动化测试不调用付费模型；CI 的类型检查、构建、阅读器回归和版权 / 隐私检查全部通过。

---

## 9. 实施路线

| 阶段 | 内容 | 交付物 / 通过条件 |
|---|---|---|
| P0 — Design Baseline | 固化本文件；记录当前截图与关键阅读行为；验证 OpenPageFlip 的许可、API、容器伸缩和触控事件。 | 设计文档、基线测试与可撤销的引擎 POC。 |
| P1 — Full-bleed & Typography | 改造 OneBookReader 舞台、ResizeObserver / VisualViewport、字体加载同步和实际 DOM 分页；建立稳定 text-slice locator。 | 屏幕自适应、字体不跳、分页不丢字，测试矩阵过关。 |
| P2 — Physical Page Turn | 建立 ReaderPageFlipAdapter；接入经 POC 验证的物理翻页引擎；同步旧阅读器状态和进度。 | 软纸 / 硬封面、跟手拖动、回弹、RTL、无重复动画。 |
| P3 — ONE AI Reading Flow | 在选词和选区流程中打通当前 locator、AI sheet、笔记和词汇同步；缩减常驻 AI chrome。 | AI 不遮挡正文，所有现有 AI 能力和权限测试通过。 |
| P4 — Cross-device QA | 手机 / 平板 / 桌面截图回归、长书压力、PDF / fixed-layout 回归、可访问性与离线检查。 | 全部 CI 通过并建立正式验收报告。 |

### 发布约束

- 每阶段采用独立 PR 或明确范围的提交；不把未验证的 0.x 翻页库直接升级为全站唯一阅读引擎。
- 先合并代码，后由独立部署 / 验收流程发布；本次设计与开发不自动重启生产站点。
- 不删旧 EPUB / PDF fallback，直到新路径通过同一套回归测试。

---

## 10. 本阶段参考链接

- Apple Books layout: https://authors.apple.com/support/3975-designing-great-book-layouts-interiors
- Apple Pages reflowable / fixed layout: https://support.apple.com/en-ie/108365
- Apple Books flowing books: https://help.apple.com/itc/booksassetguide/en.lproj/static.html
- Apple Books Asset Guide: https://help.apple.com/itc/booksassetguide/en.lproj/itcff6dc14a2.html
- Readium CSS: https://github.com/readium/css
- Readium CSS documentation: https://readium.org/css/docs/
- OpenPageFlip (MIT, React 19, pre-1.0): https://github.com/benhonda/openpageflip
- StPageFlip (MIT): https://github.com/Nodlik/StPageFlip
- epub.js (BSD-2-Clause): https://github.com/futurepress/epub.js
- Foliate JS (MIT): https://github.com/johnfactotum/foliate-js
- Mozilla PDF.js (Apache-2.0): https://github.com/mozilla/pdf.js

**最终原则：** 页面应像书，文字应像字，屏幕应像一个完整的阅读空间，AI 应像随手可用的理解能力。不能为了一个漂亮的折页动画牺牲真实文字、阅读定位、跨设备布局或图书数据安全。
