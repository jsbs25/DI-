/**
 * ONE 独一智声 · 三路并行后台认知引擎 (L2a 实时文档编辑 + L2b 动态知识导图 + L3 自主引用溯源)
 *
 * Non-blocking cognitive architecture:
 *  - L2a Live Document Editor: Strips spoken fillers/hesitations and builds H1/H2 structured notes,
 *    key arguments, definition cards, and keywords bound to exact paragraphId & timestampMs.
 *  - L2b Dynamic Knowledge Mind Map: Incrementally evolves central topic -> branch arguments ->
 *    key terms / etymological roots / citations, with every node bound to paragraphId & timestampMs
 *    for one-click jump-back in the Continuous Dual-Track Stage.
 *  - L3 Autonomous Citation & Source Verification: Silently detects classical books, scholars,
 *    verses/chapters, historical events, papers, and theorems; concurrently queries the user's
 *    Local Digital Library + Live Web Search, then synthesizes verified footnote cards without
 *    ever interrupting L1 real-time translation.
 */
import { getGeminiClient } from '../../geminiClient.ts';
import { invokeUserOwnAiJson } from './voiceEngine.ts';

export interface StitchedParagraphInput {
  id: string;
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  startMs: number;
  endMs: number;
}

export interface LiveDocSection {
  id: string;
  level: 1 | 2;
  heading: string;
  summary: string;
  keyPoints: string[];
  paragraphId: string;
  timestampMs: number;
}

export interface LiveDefinitionCard {
  id: string;
  term: string;
  translation: string;
  rootOrEtymology?: string;
  explanation: string;
  paragraphId: string;
  timestampMs: number;
}

export interface LiveKeywordItem {
  word: string;
  paragraphId: string;
  timestampMs: number;
}

export interface DynamicMindMapLeaf {
  id: string;
  label: string;
  kind: 'argument' | 'term' | 'root' | 'citation';
  detail?: string;
  paragraphId: string;
  timestampMs: number;
}

export interface DynamicMindMapBranch {
  id: string;
  title: string;
  emphasis?: string;
  paragraphId: string;
  timestampMs: number;
  nodes: DynamicMindMapLeaf[];
}

export interface DynamicKnowledgeMindMap {
  centralTopic: string;
  branches: DynamicMindMapBranch[];
}

export interface LiveCognitiveCompileResult {
  ok: boolean;
  topicTitle: string;
  rollingSummary: string;
  sections: LiveDocSection[];
  definitions: LiveDefinitionCard[];
  keywords: LiveKeywordItem[];
  mindMap: DynamicKnowledgeMindMap;
  cleanedMap: Record<string, { source: string; translation: string }>;
  provider: string;
}

export interface LocalLibraryBookHit {
  bookId: string;
  title: string;
  author?: string;
  category?: string;
  chapterTitle?: string;
  pageHint?: string;
  excerpt: string;
}

export interface WebCitationSearchHit {
  title: string;
  url?: string;
  snippet: string;
  source?: string;
}

export interface VerifiedCitationEntry {
  id: string;
  paragraphId: string;
  timestampMs: number;
  matchedPhrase: string;
  signalText: string;
  sourceKind: 'local_library' | 'web' | 'classical_knowledge';
  bookTitle: string;
  author?: string;
  locationDetail: string;
  originalExcerpt: string;
  bilingualExplanation: string;
  sourceUrl?: string;
  localBookId?: string;
}

export interface CitationVerificationResult {
  ok: boolean;
  hasCitations: boolean;
  citations: VerifiedCitationEntry[];
  searchedLocalCount: number;
  searchedWebCount: number;
  provider: string;
}

const FILLER_PATTERNS: RegExp[] = [
  /(?:^|[\s，,。！？!?.])(?:那个+|这个+|也就是说|就是说|怎么说呢|然后的话|嗯+|啊+|呃+|额+)(?=[\s，,。！？!?.]|$)/g,
  /\b(?:um+|uh+|er+|hmm+|you know|I mean|sort of|kind of)\b/gi,
  /(?:^|[\s،,.])(?:يعني|آه+|إيه|طيب|المهم)(?=[\s،,.]|$)/g,
];

export function stripVerbalFillers(text: string): string {
  let out = String(text || '').trim();
  if (!out) return '';
  for (const pat of FILLER_PATTERNS) {
    out = out.replace(pat, ' ');
  }
  out = out
    .replace(/\s{2,}/g, ' ')
    .replace(/([，,。；;])\1+/g, '$1')
    .replace(/^\s*[，,、；;]+\s*/, '')
    .trim();
  return out || String(text || '').trim();
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out (${ms}ms)`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

function extractJsonObject(raw: string): any | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    const match = s.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callGeminiStructuredJson(
  systemInstruction: string,
  userPrompt: string,
  schema: Record<string, unknown>,
  timeoutMs = 15000,
): Promise<{ data: any; provider: string } | null> {
  const ai = getGeminiClient();
  if (ai) {
    for (const model of ['gemini-helium', 'gemini-3.5-flash-lite'] as const) {
      try {
        const interaction = await withTimeout(
          ai.interactions.create({
            model,
            input: userPrompt,
            system_instruction: systemInstruction,
            store: false,
            generation_config: {
              thinking_level: model === 'gemini-helium' ? 'low' : 'minimal',
            },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema,
            },
          }),
          timeoutMs,
          `cognitive:${model}`,
        );
        const parsed = extractJsonObject(interaction.output_text || '');
        if (parsed) return { data: parsed, provider: `Gemini · ${model}` };
      } catch {
        // try next canonical model
      }
    }
  }

  const own = await invokeUserOwnAiJson(systemInstruction, userPrompt, timeoutMs);
  if (own?.parsed) {
    return { data: own.parsed, provider: own.provider };
  }
  return null;
}

/**
 * L2a + L2b: Compile Real-Time Structured Document + Timestamp-Bound Dynamic Knowledge Mind Map
 */
export async function compileLiveCognitiveNotes(params: {
  mode: 'realtime' | 'classroom' | 'meeting';
  topicHint?: string;
  targetLanguage: string;
  paragraphs: StitchedParagraphInput[];
  existingMindMap?: DynamicKnowledgeMindMap | null;
  existingCitations?: Array<{ id: string; bookTitle: string; paragraphId: string; timestampMs: number }>;
}): Promise<LiveCognitiveCompileResult> {
  const paragraphs = (params.paragraphs || []).filter((p) => (p.sourceText || p.translatedText).trim()).slice(-28);
  const cleanedMap: Record<string, { source: string; translation: string }> = {};
  for (const p of paragraphs) {
    cleanedMap[p.id] = {
      source: stripVerbalFillers(p.sourceText),
      translation: stripVerbalFillers(p.translatedText),
    };
  }

  if (paragraphs.length === 0) {
    return {
      ok: true,
      topicTitle: params.topicHint || '实时同传认知工作台',
      rollingSummary: '',
      sections: [],
      definitions: [],
      keywords: [],
      mindMap: { centralTopic: params.topicHint || '等待演讲展开', branches: [] },
      cleanedMap,
      provider: 'empty',
    };
  }

  const paraMap = new Map(paragraphs.map((p) => [p.id, p]));
  const latestPara = paragraphs[paragraphs.length - 1];

  const transcriptBlock = paragraphs
    .map(
      (p, idx) =>
        `[P#${idx + 1} | id=${p.id} | t=${p.startMs}ms | ${p.speakerLabel}] 原文: ${cleanedMap[p.id].source.slice(0, 320)} || 译文: ${cleanedMap[p.id].translation.slice(0, 320)}`,
    )
    .join('\n');

  const citationsHint =
    params.existingCitations && params.existingCitations.length > 0
      ? `\n已查证引用: ${params.existingCitations
          .slice(0, 8)
          .map((c) => `${c.bookTitle} (id=${c.paragraphId}, t=${c.timestampMs}ms)`)
          .join('；')}`
      : '';

  const systemInstruction = `You are ONE 独一智声's real-time parallel cognitive compiler (L2a Document Editor + L2b Dynamic Mind Map Engine).
Transform the stitched lecture/conversation paragraphs into a clean, filler-free structured academic document AND a timestamp-bound dynamic knowledge mind map.
Rules:
1. Write all headings, summaries, keyPoints, and mind map labels in clear Simplified Chinese (preserving key Arabic/English original terms alongside Chinese where helpful).
2. Remove all spoken fillers, repetitions, and stutters.
3. EVERY section, definition, keyword, mind map branch, and leaf node MUST include the exact "paragraphId" (from the provided id=...) and "timestampMs" (integer milliseconds from t=...ms) that it originates from so users can click any node to jump back!
4. Keep sections concise (2 to 6 H1/H2 sections), definitions high-value (include Arabic triliteral root or etymology in rootOrEtymology when relevant), and mindMap 2 to 6 branches each with 2 to 4 crisp leaf nodes (kind: "argument" | "term" | "root" | "citation").
5. Return strictly valid JSON matching the schema.`;

  const userPrompt = `场景: ${params.mode === 'classroom' ? '大学课堂/学术讲座' : params.mode === 'meeting' ? '专业会议' : '实时同传对话'}
主题提示: ${params.topicHint || '自动从内容提炼'}
目标输出语言: ${params.targetLanguage || 'zh'}${citationsHint}

当前连续缝合段落:
${transcriptBlock}`;

  const schema: Record<string, unknown> = {
    type: 'object',
    properties: {
      topicTitle: { type: 'string' },
      rollingSummary: { type: 'string' },
      sections: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            level: { type: 'integer' },
            heading: { type: 'string' },
            summary: { type: 'string' },
            keyPoints: { type: 'array', items: { type: 'string' } },
            paragraphId: { type: 'string' },
            timestampMs: { type: 'integer' },
          },
          required: ['level', 'heading', 'summary', 'keyPoints', 'paragraphId', 'timestampMs'],
        },
      },
      definitions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            term: { type: 'string' },
            translation: { type: 'string' },
            rootOrEtymology: { type: 'string' },
            explanation: { type: 'string' },
            paragraphId: { type: 'string' },
            timestampMs: { type: 'integer' },
          },
          required: ['term', 'translation', 'explanation', 'paragraphId', 'timestampMs'],
        },
      },
      keywords: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            word: { type: 'string' },
            paragraphId: { type: 'string' },
            timestampMs: { type: 'integer' },
          },
          required: ['word', 'paragraphId', 'timestampMs'],
        },
      },
      mindMap: {
        type: 'object',
        properties: {
          centralTopic: { type: 'string' },
          branches: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                emphasis: { type: 'string' },
                paragraphId: { type: 'string' },
                timestampMs: { type: 'integer' },
                nodes: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string' },
                      kind: { type: 'string' },
                      detail: { type: 'string' },
                      paragraphId: { type: 'string' },
                      timestampMs: { type: 'integer' },
                    },
                    required: ['label', 'kind', 'paragraphId', 'timestampMs'],
                  },
                },
              },
              required: ['title', 'paragraphId', 'timestampMs', 'nodes'],
            },
          },
        },
        required: ['centralTopic', 'branches'],
      },
    },
    required: ['topicTitle', 'rollingSummary', 'sections', 'definitions', 'keywords', 'mindMap'],
  };

  const resolveBind = (rawPid: unknown, rawTs: unknown): { paragraphId: string; timestampMs: number } => {
    const pid = String(rawPid || '').trim();
    const matched = paraMap.get(pid);
    if (matched) return { paragraphId: matched.id, timestampMs: matched.startMs };
    const tsNum = Number(rawTs);
    if (Number.isFinite(tsNum) && tsNum >= 0) {
      let best = latestPara;
      let bestDiff = Infinity;
      for (const p of paragraphs) {
        const d = Math.abs(p.startMs - tsNum);
        if (d < bestDiff) {
          bestDiff = d;
          best = p;
        }
      }
      return { paragraphId: best.id, timestampMs: best.startMs };
    }
    return { paragraphId: latestPara.id, timestampMs: latestPara.startMs };
  };

  const aiResp = await callGeminiStructuredJson(systemInstruction, userPrompt, schema, 16000);
  if (aiResp?.data) {
    const d = aiResp.data;
    const topicTitle = String(d.topicTitle || params.topicHint || '实时同传结构化笔记').trim().slice(0, 80);
    const rollingSummary = String(d.rollingSummary || '').trim().slice(0, 420);

    const sections: LiveDocSection[] = (Array.isArray(d.sections) ? d.sections : [])
      .slice(0, 8)
      .map((s: any, idx: number) => {
        const bind = resolveBind(s?.paragraphId, s?.timestampMs);
        return {
          id: `sec_${idx + 1}_${bind.paragraphId}`,
          level: Number(s?.level) === 2 ? 2 : 1,
          heading: String(s?.heading || `核心论点 ${idx + 1}`).trim().slice(0, 72),
          summary: String(s?.summary || '').trim().slice(0, 260),
          keyPoints: (Array.isArray(s?.keyPoints) ? s.keyPoints : [])
            .map((k: any) => String(k || '').trim())
            .filter(Boolean)
            .slice(0, 5),
          paragraphId: bind.paragraphId,
          timestampMs: bind.timestampMs,
        };
      });

    const definitions: LiveDefinitionCard[] = (Array.isArray(d.definitions) ? d.definitions : [])
      .slice(0, 10)
      .map((def: any, idx: number) => {
        const bind = resolveBind(def?.paragraphId, def?.timestampMs);
        return {
          id: `def_${idx + 1}_${bind.paragraphId}`,
          term: String(def?.term || '').trim().slice(0, 64),
          translation: String(def?.translation || '').trim().slice(0, 64),
          rootOrEtymology: def?.rootOrEtymology ? String(def.rootOrEtymology).trim().slice(0, 64) : undefined,
          explanation: String(def?.explanation || '').trim().slice(0, 200),
          paragraphId: bind.paragraphId,
          timestampMs: bind.timestampMs,
        };
      })
      .filter((x: LiveDefinitionCard) => x.term && x.translation);

    const keywords: LiveKeywordItem[] = (Array.isArray(d.keywords) ? d.keywords : [])
      .slice(0, 16)
      .map((kw: any) => {
        const bind = resolveBind(kw?.paragraphId, kw?.timestampMs);
        return {
          word: String(kw?.word || '').trim().slice(0, 32),
          paragraphId: bind.paragraphId,
          timestampMs: bind.timestampMs,
        };
      })
      .filter((x: LiveKeywordItem) => x.word);

    const rawBranches = Array.isArray(d.mindMap?.branches) ? d.mindMap.branches : [];
    const branches: DynamicMindMapBranch[] = rawBranches.slice(0, 6).map((b: any, bIdx: number) => {
      const bBind = resolveBind(b?.paragraphId, b?.timestampMs);
      const rawNodes = Array.isArray(b?.nodes) ? b.nodes : [];
      const nodes: DynamicMindMapLeaf[] = rawNodes
        .slice(0, 4)
        .map((n: any, nIdx: number) => {
          const nBind = resolveBind(n?.paragraphId || b?.paragraphId, n?.timestampMs ?? b?.timestampMs);
          const rawKind = String(n?.kind || 'argument');
          const kind: DynamicMindMapLeaf['kind'] =
            rawKind === 'term' || rawKind === 'root' || rawKind === 'citation' ? rawKind : 'argument';
          return {
            id: `mm_${bIdx + 1}_${nIdx + 1}`,
            label: String(n?.label || '').trim().slice(0, 48),
            kind,
            detail: n?.detail ? String(n.detail).trim().slice(0, 120) : undefined,
            paragraphId: nBind.paragraphId,
            timestampMs: nBind.timestampMs,
          };
        })
        .filter((x: DynamicMindMapLeaf) => x.label);

      return {
        id: `mm_br_${bIdx + 1}`,
        title: String(b?.title || `分支 ${bIdx + 1}`).trim().slice(0, 42),
        emphasis: b?.emphasis ? String(b.emphasis).trim().slice(0, 80) : undefined,
        paragraphId: bBind.paragraphId,
        timestampMs: bBind.timestampMs,
        nodes,
      };
    });

    return {
      ok: true,
      topicTitle,
      rollingSummary,
      sections,
      definitions,
      keywords,
      mindMap: {
        centralTopic: String(d.mindMap?.centralTopic || topicTitle).trim().slice(0, 48),
        branches,
      },
      cleanedMap,
      provider: aiResp.provider,
    };
  }

  // Deterministic structural fallback if LLM is momentarily busy
  const fallbackTopic = params.topicHint || cleanedMap[paragraphs[0].id].translation.slice(0, 26) || '实时同传纪要';
  const sections: LiveDocSection[] = paragraphs.slice(-6).map((p, idx) => ({
    id: `sec_fb_${idx + 1}_${p.id}`,
    level: idx === 0 ? 1 : 2,
    heading: cleanedMap[p.id].translation.slice(0, 28) || `第 ${idx + 1} 段要点`,
    summary: cleanedMap[p.id].translation.slice(0, 180),
    keyPoints: [cleanedMap[p.id].translation.slice(0, 120)],
    paragraphId: p.id,
    timestampMs: p.startMs,
  }));

  return {
    ok: true,
    topicTitle: fallbackTopic,
    rollingSummary: sections.map((s) => s.summary).join(' ').slice(0, 320),
    sections,
    definitions: [],
    keywords: [],
    mindMap: {
      centralTopic: fallbackTopic,
      branches: sections.slice(0, 5).map((s, idx) => ({
        id: `mm_fb_${idx + 1}`,
        title: s.heading.slice(0, 24),
        paragraphId: s.paragraphId,
        timestampMs: s.timestampMs,
        nodes: [
          {
            id: `mm_fb_${idx + 1}_1`,
            label: s.summary.slice(0, 30),
            kind: 'argument',
            paragraphId: s.paragraphId,
            timestampMs: s.timestampMs,
          },
        ],
      })),
    },
    cleanedMap,
    provider: 'deterministic-fallback',
  };
}

/**
 * L3: Autonomous Citation Signal Detection + Concurrent Local Library & Web Verification
 */
export async function verifyParagraphCitations(params: {
  paragraph: StitchedParagraphInput;
  existingKeys?: string[];
  searchLocalBooks?: (query: string, limit?: number) => LocalLibraryBookHit[];
  searchWeb?: (query: string, limit?: number, lang?: string) => Promise<WebCitationSearchHit[]>;
}): Promise<CitationVerificationResult> {
  const { paragraph } = params;
  const combinedText = `${paragraph.sourceText || ''}\n${paragraph.translatedText || ''}`.trim();
  if (combinedText.length < 6) {
    return { ok: true, hasCitations: false, citations: [], searchedLocalCount: 0, searchedWebCount: 0, provider: 'skip-short' };
  }

  // Step 1: Fast Citation Signal Detection (people, classical books, chapters, verses, historical events, papers, theorems)
  const detectSys = `You detect explicit or implicit scholarly/literary/historical citation signals in a live lecture or conversation paragraph.
Look for: named books or classical texts (e.g., 《论语》《史记》《古兰经》《圣训》《道德经》, Muqaddimah, Sahih al-Bukhari, Critique of Pure Reason), named scholars/authors/historical figures (e.g., Ibn Khaldun, Al-Ghazali, Aristotle, 孔子, 司马迁, Kant), chapters/verses/articles, historical events, academic papers, or named scientific/philosophical theorems.
If the paragraph is purely casual daily small talk with NO book, scholar, verse, historical event, paper, or named theorem, set hasCitation=false and candidates=[].
Return strictly valid JSON.`;

  const detectPrompt = `原文 (${paragraph.sourceLanguage}): ${paragraph.sourceText}
译文 (${paragraph.targetLanguage}): ${paragraph.translatedText}
已查证忽略列表: ${(params.existingKeys || []).slice(-12).join(' | ') || '无'}

提取最多 2 个最值得溯源查证的引用信号。matchedPhraseInTranslation 必须是译文中真实出现的短语，用于在其右上角挂载脚注角标。`;

  const detectSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      hasCitation: { type: 'boolean' },
      candidates: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            signalText: { type: 'string' },
            matchedPhraseInTranslation: { type: 'string' },
            authorOrWork: { type: 'string' },
            searchQuery: { type: 'string' },
          },
          required: ['signalText', 'matchedPhraseInTranslation', 'authorOrWork', 'searchQuery'],
        },
      },
    },
    required: ['hasCitation', 'candidates'],
  };

  const detected = await callGeminiStructuredJson(detectSys, detectPrompt, detectSchema, 10000);
  const candidates: Array<{
    signalText: string;
    matchedPhraseInTranslation: string;
    authorOrWork: string;
    searchQuery: string;
  }> =
    detected?.data?.hasCitation && Array.isArray(detected.data.candidates)
      ? detected.data.candidates
          .filter((c: any) => String(c?.authorOrWork || c?.signalText || '').trim())
          .slice(0, 2)
      : [];

  if (candidates.length === 0) {
    return {
      ok: true,
      hasCitations: false,
      citations: [],
      searchedLocalCount: 0,
      searchedWebCount: 0,
      provider: detected?.provider || 'no-signal',
    };
  }

  // Step 2: Concurrent background search in Local Digital Library + Live Web Search
  let searchedLocalCount = 0;
  let searchedWebCount = 0;

  const evidenceBlocks = await Promise.all(
    candidates.map(async (cand) => {
      const q = String(cand.searchQuery || cand.authorOrWork || cand.signalText).trim();
      const [localHits, webHits] = await Promise.all([
        Promise.resolve().then(() => {
          try {
            return params.searchLocalBooks ? params.searchLocalBooks(q, 3) : [];
          } catch {
            return [];
          }
        }),
        params.searchWeb
          ? withTimeout(params.searchWeb(q, 3, 'zh'), 6500, 'web-citation-search').catch(() => [])
          : Promise.resolve([]),
      ]);
      searchedLocalCount += localHits.length;
      searchedWebCount += webHits.length;
      return { cand, localHits, webHits };
    }),
  );

  // Step 3: Synthesize accurate Verified Citation Footnotes
  const verifySys = `You are ONE 独一智声's Autonomous Citation & Source Verification Engine (L3).
Given a citation signal from a lecture and concurrent search evidence from the user's Local Digital Library and the Web, produce a crisp, publication-grade footnote verification entry.
Rules:
1. If Local Digital Library evidence matches the cited work/author, prioritize sourceKind="local_library", include localBookId, exact title, author, chapter/page hint, and excerpt.
2. Else if Web Search evidence matches, use sourceKind="web", include sourceUrl, bookTitle/article title, locationDetail, and verified excerpt.
3. Else if it is a well-established classical work/verse/scholar/theorem (e.g. Quran, Hadith, Analects, Ibn Khaldun, Kant) that you know accurately, use sourceKind="classical_knowledge" and give accurate standard bookTitle, chapter/verse locationDetail, originalExcerpt (in Arabic/classical Chinese/original language if applicable), and bilingualExplanation. Never fabricate page numbers if uncertain — state the verified chapter/section/treatise cleanly.
4. Keep bilingualExplanation concise (2-3 clear sentences in Chinese, including Arabic/English original key phrase if relevant).
5. Return strictly valid JSON.`;

  const evidenceText = evidenceBlocks
    .map((eb, idx) => {
      const locStr =
        eb.localHits.length > 0
          ? eb.localHits
              .map(
                (h) =>
                  `[本地图书馆 bookId=${h.bookId}] 书名: ${h.title} | 作者: ${h.author || '未知'} | 章节: ${h.chapterTitle || '馆藏全文'} ${h.pageHint || ''} | 摘录: ${h.excerpt.slice(0, 260)}`,
              )
              .join('\n')
          : '（本地数字图书馆未直接命中）';
      const webStr =
        eb.webHits.length > 0
          ? eb.webHits
              .map((w) => `[网络查证] 标题: ${w.title} | URL: ${w.url || ''} | 摘要: ${String(w.snippet || '').slice(0, 240)}`)
              .join('\n')
          : '（网络实时检索无返回或超时）';
      return `=== 候选引用 #${idx + 1} ===
信号文本: ${eb.cand.signalText}
译文锚点短语: ${eb.cand.matchedPhraseInTranslation}
作品/人物: ${eb.cand.authorOrWork}
本地馆藏命中:
${locStr}
网络检索命中:
${webStr}`;
    })
    .join('\n\n');

  const verifySchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      citations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            matchedPhrase: { type: 'string' },
            signalText: { type: 'string' },
            sourceKind: { type: 'string' },
            bookTitle: { type: 'string' },
            author: { type: 'string' },
            locationDetail: { type: 'string' },
            originalExcerpt: { type: 'string' },
            bilingualExplanation: { type: 'string' },
            sourceUrl: { type: 'string' },
            localBookId: { type: 'string' },
          },
          required: ['matchedPhrase', 'signalText', 'sourceKind', 'bookTitle', 'locationDetail', 'originalExcerpt', 'bilingualExplanation'],
        },
      },
    },
    required: ['citations'],
  };

  const verified = await callGeminiStructuredJson(
    verifySys,
    `原始语段原文: ${paragraph.sourceText}\n原始语段译文: ${paragraph.translatedText}\n\n${evidenceText}`,
    verifySchema,
    14000,
  );

  const rawCitations = Array.isArray(verified?.data?.citations) ? verified.data.citations : [];
  const citations: VerifiedCitationEntry[] = rawCitations
    .slice(0, 2)
    .map((c: any, idx: number) => {
      const kindRaw = String(c?.sourceKind || '');
      const sourceKind: VerifiedCitationEntry['sourceKind'] =
        kindRaw === 'local_library' || kindRaw === 'web' ? kindRaw : 'classical_knowledge';
      const fallbackEvidence = evidenceBlocks[idx];
      const matchedLocal = fallbackEvidence?.localHits?.[0];
      const matchedWeb = fallbackEvidence?.webHits?.[0];
      return {
        id: `cit_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
        paragraphId: paragraph.id,
        timestampMs: paragraph.startMs,
        matchedPhrase: String(c?.matchedPhrase || fallbackEvidence?.cand?.matchedPhraseInTranslation || '').trim().slice(0, 60),
        signalText: String(c?.signalText || fallbackEvidence?.cand?.signalText || '').trim().slice(0, 80),
        sourceKind,
        bookTitle: String(c?.bookTitle || matchedLocal?.title || fallbackEvidence?.cand?.authorOrWork || '参考出处').trim().slice(0, 120),
        author: c?.author ? String(c.author).trim().slice(0, 80) : matchedLocal?.author,
        locationDetail: String(c?.locationDetail || matchedLocal?.chapterTitle || '典籍文献定位').trim().slice(0, 120),
        originalExcerpt: String(c?.originalExcerpt || matchedLocal?.excerpt || matchedWeb?.snippet || '').trim().slice(0, 380),
        bilingualExplanation: String(c?.bilingualExplanation || '').trim().slice(0, 380),
        sourceUrl:
          typeof c?.sourceUrl === 'string' && /^https?:\/\//i.test(c.sourceUrl)
            ? c.sourceUrl
            : matchedWeb?.url && /^https?:\/\//i.test(matchedWeb.url)
              ? matchedWeb.url
              : undefined,
        localBookId: c?.localBookId ? String(c.localBookId).trim() : sourceKind === 'local_library' ? matchedLocal?.bookId : undefined,
      };
    })
    .filter((c: VerifiedCitationEntry) => c.bookTitle && (c.originalExcerpt || c.bilingualExplanation));

  return {
    ok: true,
    hasCitations: citations.length > 0,
    citations,
    searchedLocalCount,
    searchedWebCount,
    provider: verified?.provider || detected?.provider || 'verified',
  };
}
