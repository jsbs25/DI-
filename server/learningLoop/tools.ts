/**
 * ONE LEARNING LOOP · AI 中心真实工具执行器（文字 + 实时语音双通道）
 *
 * 让用户直接在 AI 中心对话或语音里说：
 * - 「看看我最近在图书馆读了什么、语言中心有多少到期生词」 -> get_learning_loop_status
 * - 「帮我出 3 套复习卷 / 考考我最近学的」 -> generate_review_papers
 * - 「把图书馆里看到的这个词加到语言中心复习」 -> send_library_word_to_language
 * - 「以后每天晚上 8 点给我发 2 套复习卷」 -> configure_review_schedule
 */
import { saveWord } from '../languageIntel/vocabulary.ts';
import { getUserLearningSnapshot } from './context.ts';
import {
  getQuizSchedule,
  listReviewPapers,
  recordReadingEvent,
  upsertQuizSchedule,
  type ReviewCadence,
} from './db.ts';
import { detectWordStudyLang } from './index.ts';
import { generateReviewPaperBatch } from './quizEngine.ts';

export interface LearningLoopToolCtx {
  authUserId?: string;
  lang?: string;
}

type ToolResult = Record<string, unknown> & { ok: boolean; summary?: string; error?: string };

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

export async function getLearningLoopStatusTool(
  _args: Record<string, unknown>,
  ctx: LearningLoopToolCtx,
): Promise<ToolResult> {
  if (!ctx.authUserId) {
    return { ok: false, error: '需要先登录才能查看你的图书馆阅读记录、语言中心生词与复习卷状态。' };
  }
  try {
    const snap = getUserLearningSnapshot(ctx.authUserId);
    const schedule = getQuizSchedule(ctx.authUserId);
    const papers = listReviewPapers(ctx.authUserId, 8);

    const parts: string[] = [];
    if (snap.recentBooks.length > 0) {
      parts.push(
        `图书馆近期在读 ${snap.recentBooks.length} 本：${snap.recentBooks
          .slice(0, 4)
          .map((b) => `《${b.bookTitle}》${b.percent != null ? `(${Math.round(b.percent)}%)` : ''}`)
          .join('、')}`,
      );
    } else {
      parts.push('图书馆暂未记录近期阅读书目');
    }

    parts.push(
      `语言中心生词共 ${snap.vocabStats.total} 词，到期需复习 ${snap.vocabStats.dueNow} 词，待巩固薄弱词 ${snap.vocabStats.weakCount} 词`,
    );

    if (snap.unreadPaperCount > 0) {
      parts.push(`当前有 ${snap.unreadPaperCount} 套待完成复习卷`);
    } else if (snap.totalPaperCount > 0) {
      parts.push(`已完成全部 ${snap.totalPaperCount} 套复习卷`);
    } else {
      parts.push('尚未生成复习卷');
    }

    const cadenceLabel =
      schedule.cadence === 'daily'
        ? '每天'
        : schedule.cadence === 'every_2_days'
          ? '每 2 天'
          : schedule.cadence === 'weekly'
            ? '每周'
            : '每 3 天';
    parts.push(
      schedule.enabled
        ? `定时出卷已开启（${cadenceLabel} ${String(schedule.hourOfDay).padStart(2, '0')}:00，每次 ${schedule.papersPerBatch} 套）`
        : '定时出卷当前已暂停',
    );

    return {
      ok: true,
      summary: parts.join('；') + '。',
      recentBooks: snap.recentBooks.slice(0, 5),
      recentHighlights: snap.recentHighlights.slice(0, 5),
      vocabStats: snap.vocabStats,
      focusVocab: snap.focusVocab.slice(0, 8),
      recentErrors: snap.recentErrors.slice(0, 5),
      unreadPaperCount: snap.unreadPaperCount,
      papers: papers.slice(0, 6).map((p) => ({
        id: p.id,
        title: p.title,
        paperType: p.paperType,
        status: p.status,
        score: p.score,
        maxScore: p.maxScore,
        questionCount: p.questions.length,
      })),
      schedule,
    };
  } catch (err) {
    return {
      ok: false,
      error: `读取学习闭环状态失败：${err instanceof Error ? err.message : '稍后再试'}`,
    };
  }
}

export async function generateReviewPapersTool(
  args: Record<string, unknown>,
  ctx: LearningLoopToolCtx,
): Promise<ToolResult> {
  if (!ctx.authUserId) {
    return { ok: false, error: '需要先登录才能为你生成并保存复习卷。' };
  }
  const rawCount = Number(args.count ?? args.paperCount ?? 3);
  const paperCount = Number.isFinite(rawCount) ? Math.max(1, Math.min(3, Math.trunc(rawCount))) : 3;
  const lang = ctx.lang === 'en' ? 'en' : 'zh';
  try {
    const result = await generateReviewPaperBatch(ctx.authUserId, {
      paperCount,
      triggerKind: 'manual',
      lang,
      notify: true,
    });
    const titles = result.papers.map((p, i) => `${i + 1}.《${p.title}》（${p.questions.length}题）`).join('；');
    return {
      ok: true,
      summary: `已根据你的图书馆阅读记录和语言中心生词/错题生成 ${result.papers.length} 套复习卷并推送到「复习卷」面板：${titles}。打开 AI 中心「动态与复习卷」即可在线作答并自动批改回流语言中心。`,
      batchId: result.batchId,
      papers: result.papers.map((p) => ({
        id: p.id,
        title: p.title,
        subtitle: p.subtitle,
        paperType: p.paperType,
        questionCount: p.questions.length,
        sourceSummary: p.sourceSummary,
      })),
    };
  } catch (err) {
    return {
      ok: false,
      error: `生成复习卷失败：${err instanceof Error ? err.message : '稍后再试'}`,
    };
  }
}

export async function sendLibraryWordToLanguageTool(
  args: Record<string, unknown>,
  ctx: LearningLoopToolCtx,
): Promise<ToolResult> {
  if (!ctx.authUserId) {
    return { ok: false, error: '需要先登录才能将生词加入语言中心。' };
  }
  const word = str(args.word || args.text).slice(0, 120);
  if (!word) {
    return { ok: false, error: '请提供要加入语言中心的单词或短语。' };
  }
  const targetLang = detectWordStudyLang(word, str(args.lang || args.targetLang));
  const bookTitle = str(args.bookTitle).slice(0, 240);
  const chapterTitle = str(args.chapterTitle).slice(0, 240);
  const excerpt = str(args.context || args.excerpt).slice(0, 500);
  const definition = str(args.definition).slice(0, 1000);
  const pronunciation = str(args.pronunciation).slice(0, 200);
  const contextSummary = [bookTitle ? `《${bookTitle}》` : '', chapterTitle, excerpt]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 500);

  try {
    const saved = await saveWord(ctx.authUserId, targetLang, word, {
      context: contextSummary || undefined,
      definition: definition || undefined,
      pronunciation: pronunciation || undefined,
      example: excerpt || undefined,
    });
    if (!saved.ok) {
      return { ok: false, error: saved.messageZh || '加入语言中心生词本失败。' };
    }
    recordReadingEvent({
      userId: ctx.authUserId,
      bookTitle: bookTitle || '图书馆阅读',
      chapterTitle,
      excerpt: excerpt || definition,
      word,
      targetLang,
      eventKind: 'vocab_sent',
    });
    return {
      ok: true,
      summary: saved.existed
        ? `「${word}」已在语言中心生词本中，已关联${bookTitle ? `《${bookTitle}》` : '当前'}语境并进入后续复习卷素材。`
        : `已将「${word}」(${targetLang}) 加入语言中心 FSRS 间隔复习队列，并已同步到 AI 中心学习闭环。`,
      word,
      targetLang,
      existed: saved.existed,
      cardId: saved.card?.id || null,
    };
  } catch (err) {
    return {
      ok: false,
      error: `同步生词失败：${err instanceof Error ? err.message : '稍后再试'}`,
    };
  }
}

export async function configureReviewScheduleTool(
  args: Record<string, unknown>,
  ctx: LearningLoopToolCtx,
): Promise<ToolResult> {
  if (!ctx.authUserId) {
    return { ok: false, error: '需要先登录才能设置定时复习卷计划。' };
  }
  const validCadences: ReviewCadence[] = ['daily', 'every_2_days', 'every_3_days', 'weekly'];
  const rawCadence = str(args.cadence) as ReviewCadence;
  const cadence = validCadences.includes(rawCadence) ? rawCadence : undefined;
  const enabled = typeof args.enabled === 'boolean' ? args.enabled : undefined;
  const hourOfDay =
    args.hourOfDay != null && Number.isFinite(Number(args.hourOfDay))
      ? Math.max(0, Math.min(23, Math.trunc(Number(args.hourOfDay))))
      : undefined;
  const papersPerBatch =
    args.papersPerBatch != null && Number.isFinite(Number(args.papersPerBatch))
      ? Math.max(1, Math.min(3, Math.trunc(Number(args.papersPerBatch))))
      : undefined;

  try {
    const schedule = upsertQuizSchedule({
      userId: ctx.authUserId,
      enabled,
      cadence,
      hourOfDay,
      papersPerBatch,
    });
    const cadenceLabel =
      schedule.cadence === 'daily'
        ? '每天'
        : schedule.cadence === 'every_2_days'
          ? '每 2 天'
          : schedule.cadence === 'weekly'
            ? '每周'
            : '每 3 天';
    return {
      ok: true,
      summary: schedule.enabled
        ? `已更新服务端定时出卷计划：${cadenceLabel} ${String(schedule.hourOfDay).padStart(2, '0')}:00 自动生成并推送 ${schedule.papersPerBatch} 套综合复习卷。`
        : '已暂停服务端定时出卷推送，你随时可以手动出卷或重新开启。',
      schedule,
    };
  } catch (err) {
    return {
      ok: false,
      error: `更新定时出卷计划失败：${err instanceof Error ? err.message : '稍后再试'}`,
    };
  }
}
