/**
 * Live Glossary & Domain Presets Quick Drawer
 *
 * Accessible right from the main Floating Studio Control Bar:
 *  - 1-click domain packs (Medical / Tech & AI / Islamic & Academic / Business & Legal)
 *  - Add / delete custom terms synced to /api/interpreter/sovereign/glossary and live audioEngine
 *  - Highlights live glossary hits reported by audioEngine
 */
import React, { useMemo, useState } from 'react';
import { BookMarked, Check, Plus, Sparkles, Trash2, X } from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import type { InterpreterGlossaryEntry } from '../../../services/interpreter/types.ts';
import { getInterpreterCopy, resolveInterpreterLocale } from './i18n.ts';
import type { UserGlossaryItem } from './types.ts';

export interface GlossaryDomainPack {
  id: string;
  label: { zh: string; en: string; ar: string };
  terms: Array<{ source: string; target: string; domainTag: string }>;
}

export const GLOSSARY_DOMAIN_PACKS: GlossaryDomainPack[] = [
  {
    id: 'medical',
    label: { zh: '医疗临床', en: 'Medical', ar: 'طبي وسريري' },
    terms: [
      { source: 'Hypertension', target: '高血压', domainTag: 'medical' },
      { source: 'Triage', target: '急诊分诊', domainTag: 'medical' },
      { source: 'Dosage', target: '用药剂量', domainTag: 'medical' },
      { source: 'MRI', target: '核磁共振 (MRI)', domainTag: 'medical' },
      { source: 'ضغط الدم', target: '血压', domainTag: 'medical' },
      { source: 'وصفة طبية', target: '医生处方', domainTag: 'medical' },
    ],
  },
  {
    id: 'tech_ai',
    label: { zh: '科技与 AI', en: 'Tech & AI', ar: 'التقنية والذكاء الاصطناعي' },
    terms: [
      { source: 'Transformer', target: 'Transformer 架构', domainTag: 'tech_ai' },
      { source: 'Fine-tuning', target: '模型微调', domainTag: 'tech_ai' },
      { source: 'Inference Latency', target: '推理延迟', domainTag: 'tech_ai' },
      { source: 'RAG', target: '检索增强生成 (RAG)', domainTag: 'tech_ai' },
      { source: 'الذكاء الاصطناعي', target: '人工智能', domainTag: 'tech_ai' },
      { source: 'نموذج لغوي كبير', target: '大语言模型 (LLM)', domainTag: 'tech_ai' },
    ],
  },
  {
    id: 'islamic_academic',
    label: { zh: '伊斯兰与学术', en: 'Islamic & Academic', ar: 'إسلامي وأكاديمي' },
    terms: [
      { source: 'العمران', target: '文明与社会建构', domainTag: 'islamic_academic' },
      { source: 'الجذر الثلاثي', target: '三母词根', domainTag: 'islamic_academic' },
      { source: 'الفقه', target: '法理学 (Fiqh)', domainTag: 'islamic_academic' },
      { source: 'الاجتهاد', target: '创制演绎 (Ijtihad)', domainTag: 'islamic_academic' },
      { source: 'المقدمة', target: '《历史绪论》', domainTag: 'islamic_academic' },
      { source: 'Epistemology', target: '认识论', domainTag: 'islamic_academic' },
    ],
  },
  {
    id: 'business_legal',
    label: { zh: '商务与法律', en: 'Business & Legal', ar: 'أعمال وقانون' },
    terms: [
      { source: 'Term Sheet', target: '投资条款清单', domainTag: 'business_legal' },
      { source: 'Due Diligence', target: '尽职调查', domainTag: 'business_legal' },
      { source: 'Force Majeure', target: '不可抗力条款', domainTag: 'business_legal' },
      { source: 'NDA', target: '保密协议 (NDA)', domainTag: 'business_legal' },
      { source: 'التحكيم التجاري', target: '商事仲裁', domainTag: 'business_legal' },
      { source: 'ملكية فكرية', target: '知识产权', domainTag: 'business_legal' },
    ],
  },
];

interface LiveGlossaryDrawerProps {
  open: boolean;
  lang?: Language;
  glossary: UserGlossaryItem[];
  activeHits?: InterpreterGlossaryEntry[];
  onClose: () => void;
  onAddTerm: (source: string, target: string, domainTag?: string) => void;
  onApplyPack: (pack: GlossaryDomainPack) => void;
  onDeleteTerm: (item: UserGlossaryItem) => void;
}

export const LiveGlossaryDrawer: React.FC<LiveGlossaryDrawerProps> = ({
  open,
  lang = 'zh',
  glossary,
  activeHits = [],
  onClose,
  onAddTerm,
  onApplyPack,
  onDeleteTerm,
}) => {
  const copy = getInterpreterCopy(lang);
  const locale = resolveInterpreterLocale(lang);
  const [sourceInput, setSourceInput] = useState('');
  const [targetInput, setTargetInput] = useState('');

  const hitSourceSet = useMemo(
    () => new Set(activeHits.map((h) => h.source.trim().toLowerCase())),
    [activeHits],
  );
  const existingSourceSet = useMemo(
    () => new Set(glossary.map((g) => g.source.trim().toLowerCase())),
    [glossary],
  );

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const s = sourceInput.trim();
    const t = targetInput.trim();
    if (!s || !t) return;
    onAddTerm(s, t, 'custom');
    setSourceInput('');
    setTargetInput('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-[2px] sm:items-stretch sm:justify-end"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={copy.glossaryTitle}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[84dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-[var(--nh-border,#DDD9CE)] bg-[var(--nh-surface,#FAF9F5)]/98 shadow-2xl backdrop-blur-xl sm:h-full sm:max-h-full sm:max-w-[400px] sm:rounded-none sm:border-y-0 sm:border-r-0 sm:border-l"
      >
        <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
          <span className="h-1 w-10 rounded-full bg-[var(--nh-ink-subtle)]/40" />
        </div>

        <div className="flex shrink-0 items-center justify-between border-b border-[var(--nh-border,#E4E1D8)] px-5 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <BookMarked className="w-4 h-4 text-[var(--accent-vermilion,#C04A38)] shrink-0" />
            <h2 className="text-[14.5px] font-semibold text-[var(--nh-ink,#141413)] truncate">
              {copy.glossaryTitle}
            </h2>
            <span className="px-1.5 py-0.5 rounded-full bg-[var(--nh-surface-muted,#EFECE5)] text-[11px] font-mono tabular-nums text-[var(--nh-ink-muted,#5E5C56)]">
              {glossary.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--nh-ink-muted,#6B6860)] hover:bg-[var(--nh-surface-muted,#EFECE5)] hover:text-[var(--nh-ink,#141413)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* 1-Click Domain Presets */}
          <section className="space-y-2.5">
            <h3 className="text-[11.5px] font-medium text-[var(--nh-ink-muted,#6B6860)] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent-vermilion,#C04A38)]" />
              <span>{copy.glossaryPacksTitle}</span>
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {GLOSSARY_DOMAIN_PACKS.map((pack) => {
                const loadedCount = pack.terms.filter((t) =>
                  existingSourceSet.has(t.source.trim().toLowerCase()),
                ).length;
                const allLoaded = loadedCount === pack.terms.length;
                return (
                  <button
                    key={pack.id}
                    type="button"
                    onClick={() => onApplyPack(pack)}
                    className={`rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                      allLoaded
                        ? 'border-emerald-500/35 bg-emerald-500/[0.08] text-emerald-800 dark:text-emerald-300'
                        : 'border-[var(--nh-border,#DDD9CE)] bg-[var(--nh-surface-muted,#F2F0EA)]/70 hover:border-[var(--accent-vermilion,#C04A38)] text-[var(--nh-ink,#141413)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[12.5px] font-semibold truncate">{pack.label[locale]}</span>
                      {allLoaded && <Check className="w-3.5 h-3.5 shrink-0 text-emerald-600" />}
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-[var(--nh-ink-muted,#6B6860)] tabular-nums">
                      {loadedCount}/{pack.terms.length}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Add Custom Term */}
          <section className="space-y-2">
            <h3 className="text-[11.5px] font-medium text-[var(--nh-ink-muted,#6B6860)]">
              {copy.glossaryCustomTitle}
            </h3>
            <form onSubmit={handleSubmit} className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={sourceInput}
                  onChange={(e) => setSourceInput(e.target.value)}
                  placeholder={copy.glossarySourcePlaceholder}
                  className="h-9 rounded-xl border border-[var(--nh-border,#DDD9CE)] bg-[var(--nh-surface-muted,#F2F0EA)] px-3 text-[12px] text-[var(--nh-ink,#141413)] placeholder:text-[var(--nh-ink-subtle,#8A867C)] outline-none focus:border-[var(--accent-vermilion,#C04A38)]"
                />
                <input
                  type="text"
                  value={targetInput}
                  onChange={(e) => setTargetInput(e.target.value)}
                  placeholder={copy.glossaryTargetPlaceholder}
                  className="h-9 rounded-xl border border-[var(--nh-border,#DDD9CE)] bg-[var(--nh-surface-muted,#F2F0EA)] px-3 text-[12px] text-[var(--nh-ink,#141413)] placeholder:text-[var(--nh-ink-subtle,#8A867C)] outline-none focus:border-[var(--accent-vermilion,#C04A38)]"
                />
              </div>
              <button
                type="submit"
                disabled={!sourceInput.trim() || !targetInput.trim()}
                className="w-full h-9 rounded-xl bg-[#141413] text-[#FAF9F5] hover:opacity-90 disabled:opacity-40 text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-opacity"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{copy.glossaryAdd}</span>
              </button>
            </form>
          </section>

          {/* Active Terms List */}
          <section className="space-y-2">
            {glossary.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--nh-border,#DDD9CE)] p-5 text-center text-[12px] text-[var(--nh-ink-muted,#6B6860)]">
                {copy.glossaryEmpty}
              </div>
            ) : (
              <div className="divide-y divide-[var(--nh-border,#E4E1D8)] rounded-xl border border-[var(--nh-border,#DDD9CE)] bg-[var(--nh-surface,#FAF9F5)]">
                {glossary.map((item) => {
                  const isHit = hitSourceSet.has(item.source.trim().toLowerCase());
                  return (
                    <div
                      key={item.id || `${item.source}-${item.target}`}
                      className={`px-3 py-2.5 flex items-center justify-between gap-2 text-[12.5px] ${
                        isHit ? 'bg-emerald-500/[0.06]' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-medium text-[var(--nh-ink,#141413)]">{item.source}</span>
                          <span className="text-[var(--nh-ink-subtle,#8A867C)]">→</span>
                          <span className="text-[var(--accent-vermilion,#C04A38)] font-medium">{item.target}</span>
                          {isHit && (
                            <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                              {copy.glossaryHitBadge}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteTerm(item)}
                        aria-label={`Delete ${item.source}`}
                        className="h-7 w-7 rounded-lg inline-flex items-center justify-center text-[var(--nh-ink-subtle,#8A867C)] hover:text-red-600 hover:bg-red-500/10 cursor-pointer shrink-0 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
};
