/**
 * ONE LEARNING LOOP · 智能复习卷生成与闭环批改引擎
 *
 * 1. 基于用户在「图书馆」读过的真实书目/段落/笔记 + 「语言中心」收藏的生词与错题，
 *    一次生成 1–3 套结构化、互不重复的复习卷（默认 3 套：词汇精测卷、书库阅读理解卷、综合实战卷）。
 * 2. 所有 AI 出题与主观题批改走 ONE 现有免费统一模型路由（runUnifiedAiTurn），
 *    模型繁忙时自动使用基于真实生词与书摘的确定性出题兜底，绝不返回空卷或假内容。
 * 3. 交卷批改后自动回流语言中心 FSRS（答错提前复习、答对推进间隔）并写入 AI 中心记忆，形成完整闭环。
 */
import { runUnifiedAiTurn } from '../ai/unifiedAiCore.ts';
import { aiMemoryStore } from '../ai/memoryStore.ts';
import { createNotification } from '../agentRuntime/taskQueue.ts';
import { sendWebPushToUser } from '../pushNotificationService.ts';
import { reviewCard } from '../languageIntel/vocabulary.ts';
import { getLanguageDb, newLangId, nowIso } from '../languageIntel/db.ts';
import {
  getReviewPaper,
  newLoopId,
  saveReviewPaper,
  updateReviewPaperSubmission,
  type LearningReviewPaper,
  type ReviewPaperType,
  type ReviewQuestion,
  type ReviewQuestionFeedback,
} from './db.ts';
import { getUserLearningSnapshot, type UserLearningSnapshot } from './context.ts';

function parseJsonObjectLoose(raw: string): Record<string, any> | null {
  try {
    const cleaned = String(raw || '').replace(/```(?:json)?/gi, '').trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normalizeQuestionList(
  rawList: unknown,
  fallbackSourceLabel: string,
  vocabLookup: Map<string, { id: string; word: string; lang: string }>,
): ReviewQuestion[] {
  if (!Array.isArray(rawList)) return [];
  const out: ReviewQuestion[] = [];
  for (let i = 0; i < rawList.length && out.length < 6; i++) {
    const item = rawList[i] as Record<string, any> | null;
    if (!item || typeof item !== 'object') continue;
    const prompt = String(item.prompt || item.question || '').trim();
    const answer = String(item.answer || '').trim();
    if (!prompt || !answer) continue;
    const rawType = String(item.type || 'choice').toLowerCase();
    const options = Array.isArray(item.options)
      ? item.options.map((o: any) => String(o ?? '').trim()).filter(Boolean).slice(0, 4)
      : undefined;
    const type: ReviewQuestion['type'] =
      rawType === 'choice' && options && options.length >= 2
        ? 'choice'
        : rawType === 'fill'
          ? 'fill'
          : 'short';

    const rawWord = String(item.vocabWord || item.word || '').trim();
    const matchedVocab = rawWord ? vocabLookup.get(rawWord.toLowerCase()) : undefined;

    out.push({
      id: `q_${i + 1}`,
      type,
      prompt: prompt.slice(0, 600),
      context: item.context ? String(item.context).trim().slice(0, 450) : undefined,
      options: type === 'choice' ? options : undefined,
      answer: answer.slice(0, 320),
      explanation: String(item.explanation || '请结合上下文与词义再次核对。').trim().slice(0, 500),
      sourceLabel: String(item.sourceLabel || fallbackSourceLabel).trim().slice(0, 120),
      vocabCardId: matchedVocab?.id,
      vocabWord: matchedVocab?.word || (rawWord || undefined),
      vocabLang: matchedVocab?.lang,
      points: 20,
    });
  }
  return out;
}

function buildDeterministicFallbackPaper(
  paperType: ReviewPaperType,
  paperIndex: number,
  snap: UserLearningSnapshot,
  isZh: boolean,
): { title: string; subtitle: string; sourceSummary: string; questions: ReviewQuestion[] } {
  const questions: ReviewQuestion[] = [];
  const vocab = snap.focusVocab;
  const books = snap.recentBooks;
  const highlights = snap.recentHighlights;
  const errors = snap.recentErrors;

  if (paperType === 'vocab' && vocab.length > 0) {
    const picked = vocab.slice(0, 5);
    picked.forEach((v, idx) => {
      const distractors = vocab
        .filter((o) => o.id !== v.id && o.definition)
        .map((o) => o.definition)
        .slice(0, 3);
      if (v.definition && distractors.length >= 2) {
        const opts = [...distractors.slice(0, 3), v.definition].sort(() => Math.random() - 0.5);
        questions.push({
          id: `q_${idx + 1}`,
          type: 'choice',
          prompt: isZh
            ? `下列哪一项最符合生词「${v.word}」的释义？`
            : `Which definition best matches "${v.word}"?`,
          context: v.context || (v.sourceBook ? `来源书目：《${v.sourceBook}》` : undefined),
          options: opts,
          answer: v.definition,
          explanation: isZh
            ? `「${v.word}」${v.pronunciation ? `（${v.pronunciation}）` : ''}释义为：${v.definition}。`
            : `"${v.word}" means: ${v.definition}.`,
          sourceLabel: v.sourceBook ? `图书馆 · 《${v.sourceBook}》` : `语言中心 · ${v.lang.toUpperCase()}`,
          vocabCardId: v.id,
          vocabWord: v.word,
          vocabLang: v.lang,
          points: 20,
        });
      } else {
        questions.push({
          id: `q_${idx + 1}`,
          type: 'short',
          prompt: isZh
            ? `请写出单词「${v.word}」的中文含义，并尝试用它造一个简单句子：`
            : `Write the meaning of "${v.word}" and use it in a short sentence:`,
          context: v.context || (v.sourceBook ? `来源书目：《${v.sourceBook}》` : undefined),
          answer: v.definition || v.word,
          explanation: v.definition
            ? `参考释义：${v.definition}${v.pronunciation ? `（读音：${v.pronunciation}）` : ''}。`
            : `该词已收录在你的语言中心生词本中，建议结合例句巩固记忆。`,
          sourceLabel: v.sourceBook ? `图书馆 · 《${v.sourceBook}》` : `语言中心 · ${v.lang.toUpperCase()}`,
          vocabCardId: v.id,
          vocabWord: v.word,
          vocabLang: v.lang,
          points: 20,
        });
      }
    });
  } else if (paperType === 'reading' && (books.length > 0 || highlights.length > 0)) {
    const items = books.slice(0, 3);
    items.forEach((b, idx) => {
      const exc = b.lastExcerpt || b.highlights[0] || '';
      questions.push({
        id: `q_${idx + 1}`,
        type: 'short',
        prompt: isZh
          ? `结合你在《${b.bookTitle}》${b.chapterTitle ? `（${b.chapterTitle}）` : ''}中读到的内容，用 2–3 句话概括核心观点或情节：`
          : `Summarize the core idea from "${b.bookTitle}" (${b.chapterTitle || 'recent section'}) in 2–3 sentences:`,
        context: exc ? exc.slice(0, 320) : undefined,
        answer: exc ? exc.slice(0, 140) : `准确回顾《${b.bookTitle}》核心内容并有清晰个人理解。`,
        explanation: isZh
          ? `回顾原书《${b.bookTitle}》关键段落有助于把被动阅读转化为长期记忆。`
          : `Active recall of "${b.bookTitle}" turns passive reading into durable memory.`,
        sourceLabel: `图书馆 · 《${b.bookTitle}》`,
        points: 25,
      });
    });
    highlights.slice(0, 2).forEach((h, idx) => {
      questions.push({
        id: `q_${questions.length + idx + 1}`,
        type: 'short',
        prompt: isZh
          ? `你在《${h.bookTitle}》中标注了下面这段话，请写出它对你的启发或换一种说法复述它：`
          : `You highlighted this excerpt in "${h.bookTitle}". Paraphrase or explain its takeaway:`,
        context: h.quote || h.note,
        answer: h.note || h.quote.slice(0, 120),
        explanation: isZh
          ? '能够用自己的语言重新表述摘录内容，是深度理解的最好检验。'
          : 'Restating a highlight in your own words verifies true comprehension.',
        sourceLabel: `图书馆摘录 · 《${h.bookTitle}》`,
        points: 25,
      });
    });
  }

  // Mixed or starter fallback when user has errors or minimal history
  if (questions.length === 0) {
    errors.slice(0, 3).forEach((e, idx) => {
      questions.push({
        id: `q_${idx + 1}`,
        type: 'fill',
        prompt: isZh
          ? `错题回炉：请将下面这句原表达改为正确写法：\n原句：${e.original}`
          : `Fix this previous mistake:\nOriginal: ${e.original}`,
        answer: e.corrected,
        explanation: e.explanation || `正确表达应为：${e.corrected}`,
        sourceLabel: `语言中心错题 · ${e.lang.toUpperCase()}`,
        points: 25,
      });
    });
    vocab.slice(0, Math.max(0, 4 - questions.length)).forEach((v) => {
      questions.push({
        id: `q_${questions.length + 1}`,
        type: 'short',
        prompt: isZh
          ? `请用你自己的话解释「${v.word}」并写出一个实用例句：`
          : `Explain "${v.word}" and write a practical example sentence:`,
        context: v.context || (v.sourceBook ? `来自《${v.sourceBook}》` : undefined),
        answer: v.definition || v.word,
        explanation: v.definition ? `参考释义：${v.definition}` : '结合上下文多读两遍可显著提高留存率。',
        sourceLabel: v.sourceBook ? `图书馆 · 《${v.sourceBook}》` : '语言中心生词',
        vocabCardId: v.id,
        vocabWord: v.word,
        vocabLang: v.lang,
        points: 25,
      });
    });
  }

  // Absolute floor for brand-new users with zero books & zero words yet
  if (questions.length === 0) {
    questions.push(
      {
        id: 'q_1',
        type: 'choice',
        prompt: isZh
          ? '在图书馆阅读外文书遇到不认识的生词时，最高效的记忆闭环步骤是什么？'
          : 'When encountering an unfamiliar word while reading, what builds the strongest retention loop?',
        options: isZh
          ? [
              '查词后一键加入语言中心生词本，并结合原书语境按 FSRS 间隔复习',
              '只看一眼中文翻译就跳过，从不回看',
              '把整页全部死记硬背但不做任何复习',
              '等一个月后再回忆',
            ]
          : [
              'Save the word with book context into Language Center and review via FSRS spacing',
              'Glance at the translation once and skip',
              'Memorize the whole page once without spaced review',
              'Wait a month before recalling it',
            ],
        answer: isZh
          ? '查词后一键加入语言中心生词本，并结合原书语境按 FSRS 间隔复习'
          : 'Save the word with book context into Language Center and review via FSRS spacing',
        explanation: isZh
          ? '结合原书语境入词 + FSRS 间隔重复 + AI 中心定期综合测验，可大幅提升长期留存率。'
          : 'Contextual capture + FSRS spaced repetition + periodic testing maximizes long-term recall.',
        sourceLabel: 'ONE 学习闭环热身',
        points: 50,
      },
      {
        id: 'q_2',
        type: 'short',
        prompt: isZh
          ? '写下你近期最想读完的一本书，或最想攻克的一类词汇主题，AI 中心会在接下来的复习卷中为你定制内容：'
          : 'Write down a book you want to finish or vocabulary topic you want to master next:',
        answer: '制定明确阅读与词汇目标',
        explanation: isZh
          ? '现在去图书馆翻几页书、或把遇到的生词点「加入语言中心」，下一批复习卷就会全部基于你的真实阅读与生词自动出题。'
          : 'Read a few pages in the Library or send unfamiliar words to Language Center, and future papers will tailor directly to them.',
        sourceLabel: 'ONE 学习闭环热身',
        points: 50,
      },
    );
  }

  const labelMap: Record<ReviewPaperType, { zh: string; en: string; subZh: string; subEn: string }> = {
    vocab: {
      zh: `复习卷 ${paperIndex} · 词汇精测卷`,
      en: `Review Paper ${paperIndex} · Vocabulary Drill`,
      subZh: '聚焦图书馆新收生词与语言中心高频薄弱词',
      subEn: 'Focused on Library-captured words & Language Center weak spots',
    },
    reading: {
      zh: `复习卷 ${paperIndex} · 书库阅读理解卷`,
      en: `Review Paper ${paperIndex} · Library Reading Check`,
      subZh: '基于你在图书馆近期读过的书目、章节与高亮摘录出题',
      subEn: 'Based on your recent Library books, chapters & highlights',
    },
    mixed: {
      zh: `复习卷 ${paperIndex} · 综合实战与错题卷`,
      en: `Review Paper ${paperIndex} · Mixed Mastery & Mistakes`,
      subZh: '融合图书馆语境、语言中心生词与错题回炉综合测验',
      subEn: 'Combining Library passages, Language Center vocab & error review',
    },
  };

  const meta = labelMap[paperType];
  const bookNames = books.slice(0, 2).map((b) => `《${b.bookTitle}》`).join('、');
  const wordPreview = vocab.slice(0, 4).map((v) => v.word).join(' / ');
  const sourceSummary = [
    bookNames ? `书库：${bookNames}` : '',
    wordPreview ? `生词：${wordPreview}` : '',
  ]
    .filter(Boolean)
    .join(' · ') || (isZh ? '学习闭环热身卷' : 'Learning Loop Starter');

  return {
    title: isZh ? meta.zh : meta.en,
    subtitle: isZh ? meta.subZh : meta.subEn,
    sourceSummary,
    questions,
  };
}

function buildSnapshotContextForPrompt(snap: UserLearningSnapshot): string {
  const parts: string[] = [];
  if (snap.recentBooks.length > 0) {
    parts.push(
      '【图书馆近期阅读】\n' +
        snap.recentBooks
          .slice(0, 5)
          .map(
            (b) =>
              `- 《${b.bookTitle}》${b.chapterTitle ? `（${b.chapterTitle}）` : ''}${b.percent != null ? ` 进度${Math.round(b.percent)}%` : ''}` +
              (b.lastExcerpt ? `\n  正文片段：${b.lastExcerpt.slice(0, 320)}` : '') +
              (b.highlights.length > 0 ? `\n  高亮笔记：${b.highlights.join(' | ').slice(0, 260)}` : ''),
          )
          .join('\n'),
    );
  }
  if (snap.focusVocab.length > 0) {
    parts.push(
      '【语言中心重点生词（含图书馆收入）】\n' +
        snap.focusVocab
          .slice(0, 15)
          .map(
            (v) =>
              `- ${v.word} [${v.lang}] 释义:${v.definition || '待补'} 状态:${v.masteryState} 错次:${v.wrongCount}` +
              (v.sourceBook ? ` 来源:《${v.sourceBook}》` : '') +
              (v.context ? ` 例句:${v.context.slice(0, 120)}` : ''),
          )
          .join('\n'),
    );
  }
  if (snap.recentErrors.length > 0) {
    parts.push(
      '【语言中心待攻克错题】\n' +
        snap.recentErrors
          .slice(0, 6)
          .map((e) => `- 原句:${e.original} → 改正:${e.corrected}（${e.explanation}）`)
          .join('\n'),
    );
  }
  return parts.join('\n\n');
}

async function generateSinglePaperWithAi(
  paperType: ReviewPaperType,
  paperIndex: number,
  snap: UserLearningSnapshot,
  isZh: boolean,
): Promise<{ title: string; subtitle: string; sourceSummary: string; questions: ReviewQuestion[] }> {
  const material = buildSnapshotContextForPrompt(snap);
  const vocabLookup = new Map<string, { id: string; word: string; lang: string }>();
  for (const v of snap.focusVocab) {
    vocabLookup.set(v.word.toLowerCase(), { id: v.id, word: v.word, lang: v.lang });
  }

  // If user has no books AND no words yet, skip wasteful AI call and return honest starter paper
  if (!material.trim()) {
    return buildDeterministicFallbackPaper(paperType, paperIndex, snap, isZh);
  }

  const focusInstruction: Record<ReviewPaperType, string> = {
    vocab:
      '本套为【词汇精测卷】：重点考查语言中心生词与从图书馆收入的陌生词。优先出 3 道四选一选择题（type="choice"）+ 2 道语境填空或造句题（type="fill" 或 "short"）。每道涉及生词的题务必在 vocabWord 字段填入原词。',
    reading:
      '本套为【书库阅读理解卷】：重点围绕用户近期在图书馆读过的书目、章节片段与高亮摘录出题。出 2 道理解选择题（type="choice"）+ 2–3 道核心观点复述/应用简答题（type="short"）。绝不编造素材里没有的书中情节。',
    mixed:
      '本套为【综合实战与错题拔高卷】：将图书馆阅读语境与语言中心生词、待攻克错题结合出题。出 2 道辨析选择题（type="choice"）+ 1 道改错/填空题（type="fill"）+ 2 道语境翻译或表达应用题（type="short"）。涉及生词的题务必填写 vocabWord。',
  };

  const prompt = [
    '你是 ONE AI 的个人学习督导老师。请严格依据下方用户的真实【图书馆阅读素材】和【语言中心学习素材】，出一套高质量、可直接在线作答和自动批改的复习卷。',
    focusInstruction[paperType],
    '输出严格 JSON，不要任何 Markdown 代码块或多余文字，结构如下：',
    '{"title":"简短有力的试卷标题","subtitle":"一句话说明本卷重点","sourceSummary":"本卷覆盖的书名与生词概览","questions":[{"type":"choice|fill|short","prompt":"题干","context":"可选原文语境","options":["选项A","选项B","选项C","选项D"],"answer":"标准答案（选择题必须与 options 中某一项完全一致）","explanation":"清晰解析","sourceLabel":"来源如 图书馆·《书名》 或 语言中心生词","vocabWord":"若考某个生词则填原词，否则留空"}]}',
    '要求：出 4 到 5 道题；题干清晰自然；只自称 ONE AI；严禁编造素材中不存在的书名或词条。',
    '',
    material,
  ].join('\n');

  try {
    const res = await runUnifiedAiTurn({
      prompt,
      systemInstruction: '你是 ONE AI 资深学科与语言教师。只输出合法 JSON 对象，禁止输出任何模型厂商名称。',
      mode: 'language',
      speed: 'fast',
      maxTokens: 2400,
      temperature: 0.35,
      responseMimeType: 'application/json',
    });
    const parsed = res.success && res.content ? parseJsonObjectLoose(res.content) : null;
    if (parsed) {
      const questions = normalizeQuestionList(
        parsed.questions,
        paperType === 'reading' ? '图书馆阅读' : '语言中心复习',
        vocabLookup,
      );
      if (questions.length >= 2) {
        return {
          title: String(parsed.title || `复习卷 ${paperIndex}`).trim().slice(0, 120),
          subtitle: String(parsed.subtitle || '').trim().slice(0, 220),
          sourceSummary: String(parsed.sourceSummary || '').trim().slice(0, 240),
          questions,
        };
      }
    }
  } catch {
    // fallback below
  }

  return buildDeterministicFallbackPaper(paperType, paperIndex, snap, isZh);
}

/**
 * 为用户生成一批（默认 3 套）个性化复习卷，并自动推送站内通知 + Web Push。
 */
export async function generateReviewPaperBatch(
  userId: string,
  opts?: {
    paperCount?: number;
    triggerKind?: 'scheduled' | 'manual';
    lang?: 'zh' | 'en';
    notify?: boolean;
  },
): Promise<{ batchId: string; papers: LearningReviewPaper[] }> {
  const uid = String(userId || '').trim();
  const count = Math.max(1, Math.min(3, Math.trunc(opts?.paperCount ?? 3)));
  const triggerKind = opts?.triggerKind ?? 'manual';
  const isZh = (opts?.lang || 'zh') !== 'en';
  const snap = getUserLearningSnapshot(uid);

  const planTypes: ReviewPaperType[] =
    count === 1 ? ['mixed'] : count === 2 ? ['vocab', 'reading'] : ['vocab', 'reading', 'mixed'];

  const batchId = newLoopId('batch');
  const now = Date.now();
  const generated = await Promise.all(
    planTypes.map((pt, idx) => generateSinglePaperWithAi(pt, idx + 1, snap, isZh)),
  );

  const savedPapers: LearningReviewPaper[] = generated.map((g, idx) => {
    const maxScore = g.questions.reduce((acc, q) => acc + (q.points || 20), 0) || 100;
    return saveReviewPaper({
      userId: uid,
      batchId,
      paperIndex: idx + 1,
      paperType: planTypes[idx],
      title: g.title,
      subtitle: g.subtitle,
      sourceSummary: g.sourceSummary,
      questions: g.questions,
      answers: {},
      feedback: [],
      score: null,
      maxScore,
      status: 'unread',
      triggerKind,
      createdAt: now + idx,
      completedAt: null,
    });
  });

  if (opts?.notify !== false && savedPapers.length > 0) {
    const title = isZh
      ? `ONE AI ${triggerKind === 'scheduled' ? '定时' : ''}复习卷已送达（${savedPapers.length} 套）`
      : `ONE AI Review Papers Ready (${savedPapers.length} sets)`;
    const titlesPreview = savedPapers.map((p) => `「${p.title}」`).join('、');
    const body = isZh
      ? `已结合你近期在图书馆阅读的内容与语言中心生词，为你出好 ${savedPapers.length} 套复习卷：${titlesPreview}。点开 AI 中心「动态与灵感」即可在线作答与自动批改。`
      : `Generated ${savedPapers.length} tailored review papers from your Library reading & Language Center words: ${titlesPreview}.`;
    try {
      createNotification({
        userId: uid,
        taskId: null,
        title,
        body,
      });
    } catch {}
    void sendWebPushToUser(uid, {
      type: 'notification',
      title,
      body,
      tag: `learning-loop-${batchId}`,
      url: '/ai-center',
    }).catch(() => {});
  }

  return { batchId, papers: savedPapers };
}

function normalizeAnswerText(s: string): string {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/[\s.,;:!?。，、！？"'`·\-_/()（）【】《》]+/g, '');
}

async function gradeShortQuestionWithAi(
  q: ReviewQuestion,
  userAnswer: string,
): Promise<{ correct: boolean; ratio: number; feedback: string } | null> {
  try {
    const prompt = [
      '请客观批改这道学习复习题，只输出 JSON：{"correct":true|false,"ratio":0到1之间的得分比例,"feedback":"一句中文点评与改进建议"}',
      `题目：${q.prompt}`,
      q.context ? `语境：${q.context}` : '',
      `参考答案：${q.answer}`,
      `学生作答：${userAnswer}`,
    ]
      .filter(Boolean)
      .join('\n');
    const res = await runUnifiedAiTurn({
      prompt,
      systemInstruction: '你是 ONE AI 批改老师，严谨友善，只输出合法 JSON。',
      mode: 'language',
      speed: 'fast',
      maxTokens: 300,
      temperature: 0.1,
      responseMimeType: 'application/json',
    });
    const parsed = res.success && res.content ? parseJsonObjectLoose(res.content) : null;
    if (!parsed) return null;
    const ratio = Math.max(0, Math.min(1, Number(parsed.ratio) || (parsed.correct ? 1 : 0)));
    return {
      correct: Boolean(parsed.correct) || ratio >= 0.65,
      ratio,
      feedback: String(parsed.feedback || '').trim() || (ratio >= 0.65 ? '回答抓住了要点。' : '建议对照解析再巩固一次。'),
    };
  } catch {
    return null;
  }
}

/**
 * 批改一套复习卷，并将词汇掌握情况自动回流语言中心 FSRS + AI 中心长期记忆！
 */
export async function submitAndGradeReviewPaper(
  userId: string,
  paperId: string,
  rawAnswers: Record<string, string>,
): Promise<{ ok: true; paper: LearningReviewPaper; syncedVocabCount: number } | { ok: false; error: string }> {
  const paper = getReviewPaper(userId, paperId);
  if (!paper) return { ok: false, error: '找不到这套复习卷或无权访问。' };

  const answers: Record<string, string> = {};
  for (const q of paper.questions) {
    answers[q.id] = String(rawAnswers?.[q.id] ?? '').trim().slice(0, 1200);
  }

  const feedbackList: ReviewQuestionFeedback[] = [];
  let totalScore = 0;
  let maxScore = 0;
  const wrongSummaries: string[] = [];
  let syncedVocabCount = 0;

  for (const q of paper.questions) {
    const pts = q.points || 20;
    maxScore += pts;
    const ua = answers[q.id] || '';
    let correct = false;
    let earned = 0;
    let fb = '';

    if (!ua) {
      correct = false;
      earned = 0;
      fb = '本题未作答，已标记为待巩固。';
    } else if (q.type === 'choice' || q.type === 'fill') {
      const nUser = normalizeAnswerText(ua);
      const nAns = normalizeAnswerText(q.answer);
      correct = Boolean(nUser && nAns && (nUser === nAns || (nAns.length >= 3 && nUser.includes(nAns))));
      earned = correct ? pts : 0;
      fb = correct ? '回答正确！' : `参考答案为：${q.answer}`;
    } else {
      // Short / open-ended: try fast AI grading with deterministic fallback
      const aiGrade = await gradeShortQuestionWithAi(q, ua);
      if (aiGrade) {
        correct = aiGrade.correct;
        earned = Math.round(pts * aiGrade.ratio);
        fb = aiGrade.feedback;
      } else {
        const nUser = normalizeAnswerText(ua);
        const nAns = normalizeAnswerText(q.answer);
        const partialMatch =
          nUser.length >= 4 &&
          (nUser.includes(nAns.slice(0, 6)) || nAns.includes(nUser.slice(0, 6)) || nUser.length >= 12);
        correct = partialMatch;
        earned = partialMatch ? Math.round(pts * 0.8) : Math.round(pts * 0.3);
        fb = partialMatch ? '表达较完整，可再对照参考答案精炼细节。' : '建议结合原书段落与解析重新梳理一遍。';
      }
    }

    totalScore += earned;
    feedbackList.push({
      questionId: q.id,
      userAnswer: ua,
      correct,
      earnedPoints: earned,
      maxPoints: pts,
      correctAnswer: q.answer,
      explanation: q.explanation,
      feedback: fb,
    });

    if (!correct) {
      wrongSummaries.push(q.vocabWord ? `生词「${q.vocabWord}」` : q.prompt.slice(0, 32));
    }

    // Close the loop back into Language Center FSRS & error log!
    if (q.vocabCardId) {
      try {
        await reviewCard(userId, q.vocabCardId, correct ? 4 : 1);
        syncedVocabCount++;
      } catch {}
    }
    if (!correct && q.vocabWord) {
      try {
        const ldb = getLanguageDb();
        ldb
          .prepare(
            `INSERT INTO lang_error_log
             (id, user_id, target_lang, skill, original, corrected, explanation, category, occurred_at, resolved, due_at)
             VALUES (?, ?, ?, 'vocabulary', ?, ?, ?, 'review_paper', ?, 0, ?)`,
          )
          .run(
            newLangId('err'),
            userId,
            q.vocabLang || 'en',
            ua || `（未答：${q.vocabWord}）`,
            `${q.vocabWord} = ${q.answer}`.slice(0, 260),
            q.explanation.slice(0, 360),
            nowIso(),
            nowIso(),
          );
      } catch {}
    }
  }

  const updated = updateReviewPaperSubmission({
    userId,
    paperId,
    answers,
    feedback: feedbackList,
    score: totalScore,
    maxScore: maxScore || 100,
  });
  if (!updated) return { ok: false, error: '保存批改结果失败。' };

  // Close the loop into AI Center long-term memory!
  try {
    const weakNote = wrongSummaries.length > 0 ? `，待加强点：${wrongSummaries.slice(0, 4).join('、')}` : '，全部掌握良好';
    aiMemoryStore.upsertMemory({
      userId,
      category: 'fact',
      canonicalKey: 'learning_loop:latest_review',
      summary: `刚完成复习卷《${updated.title}》（得分 ${totalScore}/${maxScore}）${weakNote}`,
      keywords: `复习卷 测验 学习闭环 ${wrongSummaries.join(' ')}`.slice(0, 180),
      confidence: 0.95,
      importance: 7,
      sourceSessionId: 'learning-loop',
      sourceQuote: updated.title,
      replacesConflictingKey: true,
    });
  } catch {}

  return { ok: true, paper: updated, syncedVocabCount };
}
