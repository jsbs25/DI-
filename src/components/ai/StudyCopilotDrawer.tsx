import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  ClipboardPaste,
  Columns2,
  Copy,
  ExternalLink,
  FileEdit,
  GraduationCap,
  Image as ImageIcon,
  Layers,
  Mic,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  getCapturedVocabBuffer,
  oneCoreBus,
  type CapturedVocabEntry,
} from '../../core/unifiedCore.ts';

export interface StudyPortalLink {
  id: string;
  title: string;
  subtitle: string;
  url: string;
  pinned?: boolean;
}

const STUDY_PORTALS_KEY = 'one_ai_study_portals_v1';

const DEFAULT_STUDY_PORTALS: StudyPortalLink[] = [
  {
    id: 'portal_cambridge_one_class',
    title: 'Cambridge One · 班级作业',
    subtitle: 'cambridgeone.org · 登录分屏伴学',
    url: 'https://www.cambridgeone.org/login?rurl=/class/learner/org_cup_MFLvU1wiur6GpOPt/class/ee73b30e-f01d-46fb-903e-9535a59d27e8/assignments',
    pinned: true,
  },
  {
    id: 'portal_cambridge_dict',
    title: 'Cambridge Dictionary',
    subtitle: '权威英汉 / 英英释义与音标',
    url: 'https://dictionary.cambridge.org/',
  },
  {
    id: 'portal_oxford_dict',
    title: "Oxford Learner's Dictionary",
    subtitle: 'CEFR 分级词汇与地道搭配',
    url: 'https://www.oxfordlearnersdictionaries.com/',
  },
];

function loadStudyPortals(): StudyPortalLink[] {
  if (typeof window === 'undefined') return DEFAULT_STUDY_PORTALS;
  try {
    const raw = window.localStorage.getItem(STUDY_PORTALS_KEY);
    if (!raw) return DEFAULT_STUDY_PORTALS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch {}
  return DEFAULT_STUDY_PORTALS;
}

function saveStudyPortals(list: StudyPortalLink[]): void {
  try {
    window.localStorage.setItem(STUDY_PORTALS_KEY, JSON.stringify(list));
  } catch {}
}

type TutorModeId = 'explain_question' | 'syntax_breakdown' | 'writing_feedback' | 'speaking_prep';

const TUTOR_MODES: Array<{
  id: TutorModeId;
  icon: React.ComponentType<{ className?: string }>;
  zhTitle: string;
  enTitle: string;
  zhSub: string;
  enSub: string;
  promptPrefixZh: string;
  promptPrefixEn: string;
}> = [
  {
    id: 'explain_question',
    icon: BookOpen,
    zhTitle: '题目思路精讲',
    enTitle: 'Step-by-Step Hint',
    zhSub: '拆解考点、定位线索与干扰项分析',
    enSub: 'Grammar clues & distractor breakdown',
    promptPrefixZh:
      '【剑桥英语伴学辅导 · 题目思路精讲】请作为资深剑桥英语导师，针对我提供的题目或截图：1) 指出考查的核心语法点/词汇搭配；2) 逐步拆解解题线索与干扰项为什么不对；3) 引导我自己理解并得出答案，并补充 2 个同类型例句巩固。',
    promptPrefixEn:
      '[Cambridge English Coach · Step-by-Step Explanation] Please act as a senior Cambridge English tutor for the exercise/screenshot I provide: 1) Identify the core grammar/vocabulary target; 2) Walk through the context clues and why distractors fail; 3) Guide me to understand the reasoning and add 2 reinforcement examples.',
  },
  {
    id: 'syntax_breakdown',
    icon: Layers,
    zhTitle: '长难句语法拆解',
    enTitle: 'Syntax Breakdown',
    zhSub: '主干从句、时态语态与高频搭配',
    enSub: 'Clauses, tenses & C1 collocations',
    promptPrefixZh:
      '【剑桥英语伴学辅导 · 长难句拆解】请帮我逐层拆解下面句段或截图中的句子结构：标出主干与从句、核心动词时态与固定搭配，给出自然中文意译，并提炼 3–5 个值得背诵的 CEFR B2/C1 核心词块。',
    promptPrefixEn:
      '[Cambridge English Coach · Syntax Breakdown] Please dissect the sentence structure in the text/screenshot below: highlight main/subordinate clauses, tense/aspect choices, key collocations, and extract 3–5 reusable CEFR B2/C1 chunks.',
  },
  {
    id: 'writing_feedback',
    icon: FileEdit,
    zhTitle: '作文精批与 C1 润色',
    enTitle: 'Writing Rubric Review',
    zhSub: '按剑桥四维评分纠错并升级表达',
    enSub: 'Cambridge rubric feedback & C1 upgrade',
    promptPrefixZh:
      '【剑桥英语伴学辅导 · 作文批改与升级】以下是我自己写的英语段落/作文（或截图）。请按剑桥英语写作四维标准（Content / Communicative Achievement / Organisation / Language）点评：1) 逐条标出语法、拼写与中式表达问题并说明原因；2) 给出保留我原意的 B2+/C1 进阶润色参考；3) 列出 3 条最关键的提分建议。',
    promptPrefixEn:
      '[Cambridge English Coach · Writing Review] Below is my own English writing draft. Please evaluate it using Cambridge Writing criteria (Content, Communicative Achievement, Organisation, Language), explain errors clearly, suggest C1-level upgrades while keeping my ideas, and give 3 actionable improvements.',
  },
  {
    id: 'speaking_prep',
    icon: Mic,
    zhTitle: '口语与听力思路陪练',
    enTitle: 'Speaking & Listening Prep',
    zhSub: '搭建回答框架、连接词与地道表达',
    enSub: 'Structured outline & linking phrases',
    promptPrefixZh:
      '【剑桥英语伴学辅导 · 口语/听力思路陪练】请针对我提供的主题或题目：1) 帮我搭建清晰的 3 段式口语回答框架（观点—展开—例子）；2) 提供 6 个高分连接词与地道短语；3) 提出 2 个追问问题，等我用英文作答后再帮我点评。',
    promptPrefixEn:
      '[Cambridge English Coach · Speaking Prep] For the topic/prompt below: 1) Build a clear 3-part speaking outline (point, elaboration, example); 2) Provide 6 high-band linking phrases; 3) Ask me 2 follow-up questions so I can practice answering in English.',
  },
];

export interface StudyCopilotDrawerProps {
  isZh: boolean;
  attachedImageCount: number;
  onDispatchTutorPrompt: (prompt: string) => void;
  onTriggerImageUpload: () => void;
  onNavigateLanguageCenter?: () => void;
  onClose: () => void;
}

export const StudyCopilotDrawer: React.FC<StudyCopilotDrawerProps> = ({
  isZh,
  attachedImageCount,
  onDispatchTutorPrompt,
  onTriggerImageUpload,
  onNavigateLanguageCenter,
  onClose,
}) => {
  const [portals, setPortals] = useState<StudyPortalLink[]>(() => loadStudyPortals());
  const [addingPortal, setAddingPortal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [selectedTutorMode, setSelectedTutorMode] = useState<TutorModeId>('explain_question');
  const [questionDraft, setQuestionDraft] = useState('');

  const [vocabWord, setVocabWord] = useState('');
  const [vocabMeaning, setVocabMeaning] = useState('');
  const [recentVocab, setRecentVocab] = useState<CapturedVocabEntry[]>(() =>
    getCapturedVocabBuffer().slice(0, 6),
  );
  const [vocabSavedFlash, setVocabSavedFlash] = useState(false);

  useEffect(() => {
    const refresh = () => setRecentVocab(getCapturedVocabBuffer().slice(0, 6));
    window.addEventListener('earthone-srs-updated', refresh);
    return () => window.removeEventListener('earthone-srs-updated', refresh);
  }, []);

  const handleOpenSplitWindow = useCallback((url: string) => {
    try {
      const sw = window.screen?.availWidth || 1440;
      const sh = window.screen?.availHeight || 900;
      const width = Math.max(540, Math.round(sw * 0.48));
      const height = Math.max(680, Math.round(sh * 0.92));
      const left = Math.max(0, sw - width);
      const top = Math.max(0, Math.round((sh - height) / 2));
      const win = window.open(
        url,
        'one_study_portal_split',
        `popup=yes,noopener,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`,
      );
      if (!win) {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    } catch {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }, []);

  const handleCopyUrl = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {}
  };

  const handleAddPortal = (e: React.FormEvent) => {
    e.preventDefault();
    const rawUrl = newUrl.trim();
    if (!rawUrl) return;
    const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    let hostLabel = normalizedUrl;
    try {
      hostLabel = new URL(normalizedUrl).hostname.replace(/^www\./, '');
    } catch {}
    const entry: StudyPortalLink = {
      id: `portal_${Date.now().toString(36)}`,
      title: newTitle.trim() || hostLabel,
      subtitle: hostLabel,
      url: normalizedUrl,
    };
    const next = [entry, ...portals];
    setPortals(next);
    saveStudyPortals(next);
    setNewTitle('');
    setNewUrl('');
    setAddingPortal(false);
  };

  const handleRemovePortal = (id: string) => {
    const next = portals.filter((p) => p.id !== id);
    setPortals(next);
    saveStudyPortals(next);
  };

  const handleSendStudyQuestion = (modeOverride?: TutorModeId) => {
    const activeMode = TUTOR_MODES.find((m) => m.id === (modeOverride || selectedTutorMode)) || TUTOR_MODES[0];
    const prefix = isZh ? activeMode.promptPrefixZh : activeMode.promptPrefixEn;
    const body = questionDraft.trim();
    if (!body && attachedImageCount === 0) {
      // Prompt user gently by filling the composer with the ready prefix
      onDispatchTutorPrompt(prefix);
      return;
    }
    const fullPrompt = body ? `${prefix}\n\n${body}` : prefix;
    setQuestionDraft('');
    onDispatchTutorPrompt(fullPrompt);
  };

  const handleSaveVocab = (e: React.FormEvent) => {
    e.preventDefault();
    const w = vocabWord.trim();
    if (!w) return;
    oneCoreBus.emit('one:vocab:captured', {
      word: w,
      meaning: vocabMeaning.trim() || undefined,
      sourceModule: 'aihub',
      sourceId: 'study-copilot',
    });
    setVocabWord('');
    setVocabMeaning('');
    setRecentVocab(getCapturedVocabBuffer().slice(0, 6));
    setVocabSavedFlash(true);
    window.setTimeout(() => setVocabSavedFlash(false), 1600);
  };

  return (
    <div className="flex h-full w-full flex-col bg-[var(--bg-paper)] text-[var(--ink-primary)]">
      {/* Header */}
      <div className="flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[var(--bg-elevated)]/90 px-4">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-[var(--accent-brass)]/40 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]">
            <GraduationCap className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="atelier-serif-zh text-[14px] font-medium text-[var(--ink-primary)] truncate">
              {isZh ? '剑桥英语伴学工作台' : 'AI Study Copilot'}
            </div>
            <div className="atelier-mono text-[9.5px] uppercase tracking-[0.14em] text-[var(--accent-brass)] truncate">
              SPLIT PORTAL · ⌘V SCREENSHOT TUTOR · FSRS
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={isZh ? '关闭伴学工作台' : 'Close Study Copilot'}
          className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {/* SECTION 1: Learning Portals (Cambridge One & Custom Bookmarks) */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="atelier-mono text-[10px] uppercase tracking-[0.16em] text-[var(--accent-brass)]">
              {isZh ? '01 · 学习网站分屏传送门' : '01 · STUDY PORTALS (SPLIT WINDOW)'}
            </span>
            <button
              type="button"
              onClick={() => setAddingPortal((v) => !v)}
              className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--hairline-strong)] px-2 py-0.5 text-[11px] text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              <span>{isZh ? '添加网址' : 'Add'}</span>
            </button>
          </div>

          {addingPortal && (
            <form
              onSubmit={handleAddPortal}
              className="rounded-[10px] border border-[var(--accent-brass)]/35 bg-[var(--bg-elevated)] p-3 space-y-2"
            >
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder={isZh ? '名称（如：英语听力练习）' : 'Portal name'}
                className="w-full rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-2.5 py-1.5 text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:border-[var(--accent-brass)] outline-none"
              />
              <input
                type="text"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                placeholder="https://..."
                className="w-full rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-2.5 py-1.5 text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:border-[var(--accent-brass)] outline-none"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setAddingPortal(false)}
                  className="px-2.5 py-1 text-[11px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  {isZh ? '取消' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="rounded-[5px] bg-[var(--accent-brass)] px-3 py-1 text-[11px] font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] cursor-pointer"
                >
                  {isZh ? '保存入口' : 'Save'}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2">
            {portals.map((portal) => (
              <div
                key={portal.id}
                className={`rounded-[10px] border p-3 transition-all ${
                  portal.pinned
                    ? 'border-[var(--accent-brass)]/45 bg-[var(--bg-elevated)]'
                    : 'border-[var(--hairline)] bg-[var(--bg-elevated)]/70 hover:border-[var(--hairline-strong)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="atelier-serif-zh text-[13.5px] font-medium text-[var(--ink-primary)] truncate">
                        {portal.title}
                      </span>
                      {portal.pinned && (
                        <span className="rounded bg-[var(--accent-brass-soft)] px-1.5 py-0.5 atelier-mono text-[9px] text-[var(--accent-brass)]">
                          常用
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--ink-archive)] truncate">{portal.subtitle}</div>
                  </div>
                  {!portal.pinned && (
                    <button
                      type="button"
                      onClick={() => handleRemovePortal(portal.id)}
                      aria-label="删除"
                      className="p-1 text-[var(--ink-archive)] hover:text-[var(--accent-vermilion)] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="mt-2.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleOpenSplitWindow(portal.url)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-[var(--accent-brass)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] transition-colors cursor-pointer"
                  >
                    <Columns2 className="h-3.5 w-3.5" />
                    <span>{isZh ? '分屏打开伴学' : 'Open Side-by-Side'}</span>
                  </button>
                  <a
                    href={portal.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={isZh ? '新标签页打开' : 'Open in new tab'}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--hairline-strong)] text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl(portal.id, portal.url)}
                    title={isZh ? '复制链接' : 'Copy URL'}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--hairline-strong)] text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] cursor-pointer"
                  >
                    {copiedId === portal.id ? <Check className="h-3.5 w-3.5 text-[var(--accent-brass)]" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-start gap-2 rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-console)]/60 px-2.5 py-2 text-[11px] leading-relaxed text-[var(--ink-stone)]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brass)] mt-0.5" />
            <span>
              {isZh
                ? '教学平台需由你在分屏窗口亲自登录作答；遇到卡壳题目直接截图（⌘+Ctrl+Shift+4）并在左侧按 ⌘V 粘贴，AI 即刻逐层精讲考点。'
                : 'Log in safely inside the side window; take a screenshot of any tough question and press ⌘V in AI Center for step-by-step tutoring.'}
            </span>
          </div>
        </section>

        {/* SECTION 2: 4 Cambridge English AI Tutor Modes + Instant Question Paste */}
        <section className="space-y-2.5 pt-2 border-t border-[var(--hairline)]">
          <div className="flex items-center justify-between">
            <span className="atelier-mono text-[10px] uppercase tracking-[0.16em] text-[var(--accent-brass)]">
              {isZh ? '02 · 剑桥英语 AI 精讲助教' : '02 · AI ENGLISH TUTOR MODES'}
            </span>
            {attachedImageCount > 0 && (
              <span className="rounded-full bg-[var(--accent-brass-soft)] border border-[var(--accent-brass)]/40 px-2 py-0.5 atelier-mono text-[10px] text-[var(--accent-brass)]">
                已附 {attachedImageCount} 张题目截图
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            {TUTOR_MODES.map((m) => {
              const Icon = m.icon;
              const active = selectedTutorMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedTutorMode(m.id)}
                  className={`rounded-[9px] border p-2.5 text-left transition-all cursor-pointer ${
                    active
                      ? 'border-[var(--accent-brass)] bg-[var(--accent-brass-soft)]'
                      : 'border-[var(--hairline)] bg-[var(--bg-elevated)]/75 hover:border-[var(--accent-brass)]/45'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[var(--accent-brass)]' : 'text-[var(--ink-stone)]'}`} />
                    <span className="text-[12px] font-medium text-[var(--ink-primary)] truncate">
                      {isZh ? m.zhTitle : m.enTitle}
                    </span>
                  </div>
                  <p className="mt-1 text-[10.5px] leading-snug text-[var(--ink-stone)] line-clamp-2">
                    {isZh ? m.zhSub : m.enSub}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] p-2.5 space-y-2">
            <textarea
              rows={3}
              value={questionDraft}
              onChange={(e) => setQuestionDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSendStudyQuestion();
                }
              }}
              placeholder={
                isZh
                  ? '粘贴题目原文、你写好的英语段落，或直接按 ⌘V 粘贴截图后点击「开始精讲」…'
                  : 'Paste exercise text, your writing draft, or press ⌘V to paste a screenshot…'
              }
              className="w-full resize-none bg-transparent text-[12.5px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--hairline)]">
              <button
                type="button"
                onClick={onTriggerImageUpload}
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--hairline-strong)] px-2.5 py-1 text-[11px] text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] cursor-pointer"
              >
                <ImageIcon className="h-3.5 w-3.5" />
                <span>{isZh ? '传题目截图 / ⌘V' : 'Upload / ⌘V'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleSendStudyQuestion()}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-brass)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] cursor-pointer"
              >
                <Send className="h-3 w-3" />
                <span>{isZh ? '开始精讲' : 'Start Coaching'}</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--ink-archive)]">
            <ClipboardPaste className="h-3 w-3 text-[var(--accent-brass)]" />
            <span>{isZh ? '支持全屏任意位置直接 ⌘V 粘贴截屏图片到 AI 输入框' : 'Press ⌘V anywhere in AI Center to attach screenshots'}</span>
          </div>
        </section>

        {/* SECTION 3: 1-Click Vocab Capture -> Language Center FSRS */}
        <section className="space-y-2.5 pt-2 border-t border-[var(--hairline)]">
          <div className="flex items-center justify-between">
            <span className="atelier-mono text-[10px] uppercase tracking-[0.16em] text-[var(--accent-brass)]">
              {isZh ? '03 · 生词一键入 FSRS 闪卡' : '03 · QUICK VOCAB → FSRS'}
            </span>
            {onNavigateLanguageCenter && (
              <button
                type="button"
                onClick={onNavigateLanguageCenter}
                className="text-[11px] text-[var(--accent-brass)] hover:underline cursor-pointer"
              >
                {isZh ? '去语言中心复习 →' : 'Review in Language →'}
              </button>
            )}
          </div>

          <form onSubmit={handleSaveVocab} className="space-y-2 rounded-[10px] border border-[var(--hairline)] bg-[var(--bg-elevated)]/80 p-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={vocabWord}
                onChange={(e) => setVocabWord(e.target.value)}
                placeholder={isZh ? '英文单词 / 短语（如：mitigate）' : 'Word or collocation'}
                className="rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-2.5 py-1.5 text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:border-[var(--accent-brass)] outline-none"
              />
              <input
                type="text"
                value={vocabMeaning}
                onChange={(e) => setVocabMeaning(e.target.value)}
                placeholder={isZh ? '中文释义 / 例句笔记' : 'Meaning / note'}
                className="rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-2.5 py-1.5 text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:border-[var(--accent-brass)] outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={!vocabWord.trim()}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-[6px] border border-[var(--accent-brass)]/50 bg-[var(--accent-brass-soft)] py-1.5 text-[11.5px] font-medium text-[var(--accent-brass)] hover:bg-[var(--accent-brass)] hover:text-[var(--i2-on-brand)] transition-colors cursor-pointer disabled:opacity-45"
            >
              {vocabSavedFlash ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              <span>{vocabSavedFlash ? (isZh ? '已存入 FSRS 词库！' : 'Saved to FSRS!') : isZh ? '存入语言中心闪卡' : 'Save to Flashcards'}</span>
            </button>
          </form>

          {recentVocab.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {recentVocab.map((v) => (
                <span
                  key={v.id}
                  title={v.meaning || v.word}
                  className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--hairline)] bg-[var(--bg-console)] px-2 py-0.5 text-[11px] text-[var(--ink-primary)]"
                >
                  <span className="font-medium text-[var(--accent-brass)]">{v.word}</span>
                  {v.meaning && <span className="text-[var(--ink-stone)] max-w-[110px] truncate">· {v.meaning}</span>}
                </span>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
