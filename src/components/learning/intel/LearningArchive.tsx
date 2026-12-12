// ONE LANGUAGE INTELLIGENCE —— 学习档案
// 七项技能分 / 进步曲线（纯 div 条形图，不引新库）/ 评估历史 / 常犯错误 Top 列表。
// 数据全部来自服务端 assessment/overview（评估聚合）与学习档案；内部分级明示为学习参考、非官方成绩。

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, GraduationCap, History, Loader2, TrendingUp, XCircle } from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import {
  SKILL_KEYS,
  SKILL_LABEL_ZH,
  errorMessage,
  formatDateTime,
  languageIntelApi,
  targetLangLabelZh,
  targetTextProps,
  type AssessmentOverview,
  type LearnerProfile,
  type SkillKey,
  type SavedLibraryPracticePack,
} from './api.ts';

export interface LearningArchiveProps {
  lang: Language;
  targetLang?: string;
}

const KIND_LABEL_ZH: Record<string, string> = {
  placement: '入学测试',
  stage: '阶段评估',
  single: '单项评估',
  comprehensive: '综合评估',
  mock: '模拟考',
};

function SkillBar({ label, value }: { label: string; value?: number }) {
  const pct = Math.max(0, Math.min(100, Math.round(value ?? 0)));
  return (
    <div className="flex items-center gap-3">
      <span className="w-10 shrink-0 text-xs text-[color:var(--color-one-text-muted)]">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--color-one-border)]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="h-full w-full origin-left rounded-full bg-[var(--i2-brand)] transition-transform duration-300" style={{ transform: `scaleX(${pct / 100})` }} />
      </div>
      <span className="w-8 shrink-0 text-right text-xs tabular-nums text-[color:var(--color-one-text-dim)]">{value === undefined ? '—' : pct}</span>
    </div>
  );
}

/** 进步曲线：每次评估的平均分做成 div 条形（按时间升序），不引图表库 */
function ProgressChart({ points, zh }: { points: { label: string; value: number }[]; zh: boolean }) {
  if (points.length === 0) {
    return (
      <p className="text-sm text-[color:var(--color-one-text-muted)]">
        {zh ? '还没有评估记录。做完入学测试或阶段评估后，这里会出现进步曲线。' : 'No assessments yet. Finish a placement or stage test to see your curve.'}
      </p>
    );
  }
  const max = Math.max(100, ...points.map((p) => p.value));
  return (
    <div>
      <div className="flex h-32 items-end gap-1.5" role="img" aria-label={zh ? '进步曲线' : 'Progress chart'}>
        {points.map((p, i) => {
          const h = Math.max(4, Math.round((p.value / max) * 100));
          const isLast = i === points.length - 1;
          return (
            <div key={i} className="flex min-w-0 flex-1 flex-col items-center gap-1.5" title={`${p.label} · ${p.value}`}>
              <span className={`text-[10px] tabular-nums ${isLast ? 'font-semibold text-[var(--i2-brand)]' : 'text-[color:var(--color-one-text-dim)]'}`}>
                {p.value}
              </span>
              <div
                className={`w-full rounded-t-md ${isLast ? 'bg-[var(--i2-brand)]' : 'bg-[var(--i2-brand-soft)]'}`}
                style={{ height: `${h}%` }}
              />
              <span className="w-full truncate text-center text-[10px] text-[color:var(--color-one-text-dim)]">{p.label}</span>
            </div>
          );
        })}
      </div>
      {points.length >= 2 && (
        <p className="mt-3 text-xs text-[color:var(--color-one-text-muted)]">
          {zh
            ? `从第一次 ${points[0].value} 分到最近 ${points[points.length - 1].value} 分（七项平均）。`
            : `From ${points[0].value} to ${points[points.length - 1].value} (average of seven skills).`}
        </p>
      )}
    </div>
  );
}

export const LearningArchive: React.FC<LearningArchiveProps> = ({ lang, targetLang = 'ar' }) => {
  const zh = lang === 'zh';
  const [profile, setProfile] = useState<LearnerProfile | null>(null);
  const [overview, setOverview] = useState<AssessmentOverview | null>(null);
  const [libraryPacks, setLibraryPacks] = useState<SavedLibraryPracticePack[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [p, ov, packs] = await Promise.all([
        languageIntelApi.getProfile(targetLang).catch(() => null),
        languageIntelApi.getAssessmentOverview(targetLang).catch(() => null),
        languageIntelApi.listLibraryPracticePacks(targetLang, 30).catch(() => []),
      ]);
      setProfile(p);
      setOverview(ov);
      setLibraryPacks(packs);
      if (!p && !ov) setError(zh ? '学习档案还没建立，先去做入学测试。' : 'No profile yet. Take the placement test first.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [targetLang, zh]);

  useEffect(() => {
    void load();
  }, [load]);

  const skillScores = profile?.skillScores ?? overview?.skillScores ?? {};
  const internalLevel = profile?.internalLevel ?? overview?.internalLevel;

  const sortedHistory = useMemo(
    () => [...(overview?.history ?? [])].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))),
    [overview]
  );

  const chartPoints = useMemo(
    () =>
      sortedHistory.map((h) => {
        const vals = SKILL_KEYS.map((k) => h.skillScores?.[k]).filter((v): v is number => typeof v === 'number');
        const avg = vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
        const d = h.createdAt ? new Date(h.createdAt) : null;
        const label = d && !Number.isNaN(d.getTime()) ? `${d.getMonth() + 1}/${d.getDate()}` : (KIND_LABEL_ZH[h.kind] || h.kind);
        return { label, value: avg };
      }),
    [sortedHistory]
  );

  const tp = targetTextProps(targetLang);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[color:var(--color-one-text-muted)]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        {zh ? '正在加载学习档案…' : 'Loading your archive…'}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="border-b border-[var(--color-one-border)] pb-5">
        <div className="flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
          <span>{zh ? '智能学习' : 'Smart Learning'}</span>
          <span aria-hidden="true">·</span>
          <span>{targetLangLabelZh(targetLang)}</span>
        </div>
        <h2 className="qh-serif mt-1 text-xl font-semibold tracking-tight text-[color:var(--color-one-text)]">
          {zh ? '学习档案' : 'Learning Archive'}
        </h2>
        {internalLevel && (
          <p className="mt-2 text-sm text-[color:var(--color-one-text-muted)]">
            {zh ? '当前阶段：' : 'Current level: '}
            <span className="font-semibold text-[color:var(--color-one-text)]">{internalLevel}</span>
            <span className="ml-2 text-xs text-[color:var(--color-one-text-dim)]">
              {zh ? '（ONE 内部学习分级，非官方成绩）' : '(ONE internal level, not an official score)'}
            </span>
          </p>
        )}
        {(overview?.studyDays !== undefined || overview?.totalEvents !== undefined) && (
          <p className="mt-1 text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
            {overview.studyDays !== undefined ? (zh ? `已学习 ${overview.studyDays} 天` : `${overview.studyDays} study days`) : ''}
            {overview.studyDays !== undefined && overview.totalEvents !== undefined ? ' · ' : ''}
            {overview.totalEvents !== undefined ? (zh ? `学习记录 ${overview.totalEvents} 条` : `${overview.totalEvents} records`) : ''}
          </p>
        )}
      </header>

      {error && <p className="text-sm text-[var(--i2-danger)]">{error}</p>}

      {/* 七项技能分 */}
      <section className="i2-card p-5" aria-label={zh ? '七项技能' : 'Skills'}>
        <h3 className="qh-serif mb-4 flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
          <GraduationCap className="h-4 w-4 text-[var(--i2-brand)]" />
          {zh ? '七项技能分' : 'Seven skills'}
        </h3>
        <div className="space-y-2.5">
          {SKILL_KEYS.map((k: SkillKey) => (
            <SkillBar key={k} label={SKILL_LABEL_ZH[k]} value={skillScores[k]} />
          ))}
        </div>
        {(profile?.mastered?.length ?? 0) > 0 && (
          <p className="mt-4 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
            <span className="text-[color:var(--color-one-text-dim)]">{zh ? '已掌握：' : 'Mastered: '}</span>
            {profile!.mastered!.join('、')}
          </p>
        )}
        {(profile?.weakPoints?.length ?? 0) > 0 && (
          <p className="mt-1.5 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
            <span className="text-[color:var(--color-one-text-dim)]">{zh ? '待加强：' : 'To improve: '}</span>
            {profile!.weakPoints!.join('、')}
          </p>
        )}
      </section>

      {/* 进步曲线 */}
      <section className="i2-card p-5" aria-label={zh ? '进步曲线' : 'Progress'}>
        <h3 className="qh-serif mb-4 flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
          <TrendingUp className="h-4 w-4 text-[var(--i2-brand)]" />
          {zh ? '进步曲线' : 'Progress'}
        </h3>
        <ProgressChart points={chartPoints} zh={zh} />
      </section>

      {/* 评估历史 */}
      <section aria-label={zh ? '评估历史' : 'Assessment history'}>
        <h3 className="qh-serif mb-3 flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
          <History className="h-4 w-4 text-[var(--i2-brand)]" />
          {zh ? '评估历史' : 'Assessment history'}
          <span className="text-xs font-normal tabular-nums text-[color:var(--color-one-text-dim)]">{sortedHistory.length}</span>
        </h3>
        {sortedHistory.length === 0 ? (
          <p className="i2-card p-5 text-sm text-[color:var(--color-one-text-muted)]">
            {zh ? '还没有评估记录。' : 'No assessments yet.'}
          </p>
        ) : (
          <ul className="divide-y divide-[var(--i2-separator)] i2-card px-5">
            {[...sortedHistory].reverse().slice(0, 10).map((h) => {
              const vals = SKILL_KEYS.map((k) => h.skillScores?.[k]).filter((v): v is number => typeof v === 'number');
              const avg = vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : undefined;
              return (
                <li key={h.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <span className="text-[color:var(--color-one-text)]">{KIND_LABEL_ZH[h.kind] || h.kind}</span>
                  <span className="text-xs tabular-nums text-[color:var(--color-one-text-dim)]">{formatDateTime(h.createdAt)}</span>
                  <span className="font-semibold tabular-nums text-[color:var(--color-one-text)]">{avg ?? '—'}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 从图书馆生成并保存的语言学习包 */}
      <section aria-label={zh ? '图书馆学习包' : 'Library study packs'}>
        <h3 className="qh-serif mb-3 flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
          <History className="h-4 w-4 text-[var(--i2-brand)]" />
          {zh ? '来自图书馆的学习材料' : 'Study packs from Library'}
          <span className="text-xs font-normal tabular-nums text-[color:var(--color-one-text-dim)]">{libraryPacks.length}</span>
        </h3>
        {libraryPacks.length === 0 ? (
          <p className="i2-card p-5 text-sm text-[color:var(--color-one-text-muted)]">
            {zh ? '还没有保存的图书学习包。打开图书馆中的一本书，选择“生成学习材料”，之后会自动出现在这里。' : 'No saved book study packs yet. Generate study material from a book in Library and it will appear here.'}
          </p>
        ) : (
          <div className="space-y-2.5">
            {libraryPacks.map((entry) => {
              const pack = entry.pack;
              const savedWords = Array.isArray(pack.savedWords) ? pack.savedWords : [];
              const grammarPoints = Array.isArray(pack.grammarPoints) ? pack.grammarPoints : [];
              const speakingPrompts = Array.isArray(pack.speakingPrompts) ? pack.speakingPrompts : [];
              const readingQuestions = Array.isArray(pack.readingQuestions) ? pack.readingQuestions : [];
              const listening = pack.listening && typeof pack.listening === 'object'
                ? pack.listening as { sentences?: string[]; persisted?: boolean }
                : {};
              const writingTask = pack.writingTask && typeof pack.writingTask === 'object'
                ? pack.writingTask as { title?: string; instruction?: string }
                : {};
              return (
                <details key={entry.id} className="i2-card group p-4">
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-[color:var(--color-one-text)]">{entry.bookTitle}</span>
                      <span className="mt-1 block text-xs text-[color:var(--color-one-text-dim)]">
                        {entry.chapterTitle || (zh ? '全书精选' : 'Selected book content')} · {formatDateTime(entry.updatedAt)}
                      </span>
                      <span className="mt-2 flex flex-wrap gap-1.5 text-[10px] text-[color:var(--color-one-text-muted)]">
                        <span className="rounded-full bg-[var(--i2-brand-soft)] px-2 py-0.5">{savedWords.length} {zh ? '词汇卡' : 'words'}</span>
                        <span className="rounded-full bg-[var(--i2-brand-soft)] px-2 py-0.5">{grammarPoints.length} {zh ? '语法点' : 'grammar'}</span>
                        <span className="rounded-full bg-[var(--i2-brand-soft)] px-2 py-0.5">{speakingPrompts.length} {zh ? '口语题' : 'speaking'}</span>
                      </span>
                    </span>
                    <span className="shrink-0 pt-1 text-xs text-[var(--i2-brand)]">{zh ? '展开' : 'Open'} ⌄</span>
                  </summary>
                  <div className="mt-4 space-y-3 border-t border-[var(--i2-separator)] pt-3">
                    {typeof pack.notice === 'string' && <p className="text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">{pack.notice}</p>}
                    {savedWords.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-xs font-semibold">{zh ? '已保存的词汇卡' : 'Saved vocabulary'}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {savedWords.slice(0, 20).map((word, i) => <span key={i} className="rounded-lg border border-[var(--i2-border)] px-2 py-1 text-xs">{word}</span>)}
                        </div>
                      </div>
                    )}
                    {grammarPoints.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-xs font-semibold">{zh ? '语法要点' : 'Grammar points'}</p>
                        <div className="space-y-1.5">
                          {grammarPoints.slice(0, 6).map((item, i) => <div key={i} className="rounded-xl bg-[var(--i2-fill-secondary)] p-3 text-xs"><p className="font-semibold">{String(item.title || '')}</p><p className="mt-1 leading-relaxed text-[color:var(--color-one-text-muted)]">{String(item.explanation || '')}</p>{item.example && <p className="mt-1">{String(item.example)}</p>}</div>)}
                        </div>
                      </div>
                    )}
                    {Array.isArray(listening.sentences) && listening.sentences.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-xs font-semibold">{zh ? '听力素材' : 'Listening material'}{listening.persisted ? (zh ? ' · 已保存' : ' · Saved') : ''}</p>
                        {listening.sentences.slice(0, 5).map((sentence, i) => <p key={i} className="mb-1 rounded-lg bg-[var(--i2-fill-secondary)] p-2 text-xs leading-relaxed">{sentence}</p>)}
                      </div>
                    )}
                    {speakingPrompts.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-xs font-semibold">{zh ? '口语练习' : 'Speaking practice'}</p>
                        {speakingPrompts.slice(0, 5).map((prompt, i) => <p key={i} className="mb-1 rounded-lg bg-[var(--i2-fill-secondary)] p-2 text-xs">{prompt}</p>)}
                      </div>
                    )}
                    {readingQuestions.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-xs font-semibold">{zh ? '阅读理解' : 'Reading comprehension'}</p>
                        {readingQuestions.slice(0, 5).map((item, i) => <div key={i} className="mb-1 rounded-lg bg-[var(--i2-fill-secondary)] p-2 text-xs"><p>{String(item.question || '')}</p>{item.answer && <p className="mt-1 text-[color:var(--color-one-text-muted)]">{zh ? '参考答案：' : 'Suggested answer: '}{String(item.answer)}</p>}</div>)}
                      </div>
                    )}
                    {writingTask.instruction && <div className="rounded-xl bg-[var(--i2-fill-secondary)] p-3 text-xs"><p className="font-semibold">{String(writingTask.title || (zh ? '写作任务' : 'Writing task'))}</p><p className="mt-1 leading-relaxed">{String(writingTask.instruction)}</p></div>}
                    {pack.source === 'fallback' && <p className="text-[11px] text-[color:var(--color-one-text-dim)]">{zh ? '此学习包使用规则降级素材生成，并非模型提取。' : 'This pack uses rule-based fallback material, not model extraction.'}</p>}
                  </div>
                </details>
              );
            })}
          </div>
        )}
      </section>

      {/* 常犯错误 Top */}
      <section aria-label={zh ? '常犯错误' : 'Common errors'}>
        <h3 className="qh-serif mb-3 flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
          <AlertTriangle className="h-4 w-4 text-[var(--i2-brand)]" />
          {zh ? '常犯错误' : 'Common errors'}
        </h3>
        {(overview?.topErrors?.length ?? 0) === 0 ? (
          <p className="i2-card p-5 text-sm text-[color:var(--color-one-text-muted)]">
            {zh ? '还没有记录到常犯错误。多练几次，ONE AI 会把反复错的地方记下来帮你补。' : 'No recurring errors recorded yet. Practice more and ONE AI will track them for you.'}
          </p>
        ) : (
          <div className="space-y-2.5">
            {overview!.topErrors.slice(0, 10).map((e, i) => (
              <div key={e.id || i} className="i2-card p-4">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
                  <span className="font-semibold tabular-nums text-[color:var(--color-one-text-muted)]">#{i + 1}</span>
                  {e.category && (
                    <span className="rounded-full bg-[var(--i2-brand-soft)] px-2 py-0.5 font-medium text-[var(--i2-brand)]">{e.category}</span>
                  )}
                  {e.skill && <span>{SKILL_LABEL_ZH[e.skill as SkillKey] || e.skill}</span>}
                  {e.count !== undefined && <span className="tabular-nums">{zh ? `错了 ${e.count} 次` : `${e.count} times`}</span>}
                  {e.resolved && (
                    <span className="flex items-center gap-1 text-[var(--i2-success)]">
                      <CheckCircle2 className="h-3 w-3" />
                      {zh ? '已解决' : 'Resolved'}
                    </span>
                  )}
                </div>
                <p className="mt-2 flex items-start gap-1.5 text-sm text-[var(--i2-danger)]">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span dir={tp.dir} lang={tp.lang} className={tp.className} style={tp.style}>{e.original}</span>
                </p>
                {e.corrected && (
                  <p className="mt-1 flex items-start gap-1.5 text-sm text-[var(--i2-success)]">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    <span dir={tp.dir} lang={tp.lang} className={tp.className} style={tp.style}>{e.corrected}</span>
                  </p>
                )}
                {e.explanation && <p className="mt-1.5 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">{e.explanation}</p>}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

export default LearningArchive;
