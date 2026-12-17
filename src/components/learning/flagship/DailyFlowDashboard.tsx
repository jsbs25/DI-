import React from 'react';
import {
  ArrowRight,
  BookMarked,
  Check,
  Flame,
  Layers,
  Mic,
  RotateCcw,
  Waves,
} from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import type { CefrLevel, FlagshipLang, FlagshipOverviewResponse } from '../flagshipApi.ts';

export type DailyFlowStepId = 'fsrs' | 'acoustic' | 'morphology' | 'speaking_studio';

interface DailyFlowDashboardProps {
  lang: Language;
  overview: FlagshipOverviewResponse;
  onChangeStudyLang: (next: FlagshipLang) => void;
  onChangeCefr: (next: CefrLevel) => void;
  onJumpStep: (step: DailyFlowStepId) => void;
}

const STUDY_LANG_OPTIONS: Array<{ id: FlagshipLang; labelZh: string; labelEn: string }> = [
  { id: 'ar', labelZh: '阿拉伯语 · العربية', labelEn: 'Arabic (MSA)' },
  { id: 'en', labelZh: '英语 · English', labelEn: 'English' },
  { id: 'es', labelZh: '西班牙语 · Español', labelEn: 'Spanish' },
  { id: 'fr', labelZh: '法语 · Français', labelEn: 'French' },
  { id: 'ja', labelZh: '日语 · 日本語', labelEn: 'Japanese' },
  { id: 'zh', labelZh: '汉语 · 中文', labelEn: 'Mandarin' },
];

const CEFR_OPTIONS: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1'];

export const DailyFlowDashboard: React.FC<DailyFlowDashboardProps> = ({
  lang,
  overview,
  onChangeStudyLang,
  onChangeCefr,
  onJumpStep,
}) => {
  const isZh = lang === 'zh';
  const { profile, fsrs, acousticHistory } = overview;
  const dailyPct = Math.min(100, Math.round((profile.todayCompleted / Math.max(1, profile.dailyGoal)) * 100));

  const lastAttempt = acousticHistory[0] || null;
  const stepDone = {
    fsrs: fsrs.dueCount === 0 && fsrs.totalForLang > 0,
    acoustic: acousticHistory.length > 0 && lastAttempt && !lastAttempt.heardNothing,
    morphology: fsrs.librarySyncedCount > 0,
    speaking_studio: profile.todayCompleted >= profile.dailyGoal,
  };

  const flowSteps: Array<{
    id: DailyFlowStepId;
    num: string;
    title: string;
    subtitle: string;
    metric: string;
    done: boolean;
    icon: React.ReactNode;
  }> = [
    {
      id: 'fsrs',
      num: '01',
      title: isZh ? 'FSRS 5.0 抗遗忘复习 & 图书馆闭环' : 'FSRS-5 Recall & Library Loop',
      subtitle: isZh
        ? '动态稳定性与难度排期，自动汇入阅读中划选的原著生词'
        : 'Server-scheduled FSRS-5 recall synced with Digital Library highlights',
      metric: isZh ? `待复习 ${fsrs.dueCount} 张` : `${fsrs.dueCount} due`,
      done: stepDone.fsrs,
      icon: <RotateCcw className="h-4 w-4" />,
    },
    {
      id: 'acoustic',
      num: '02',
      title: isZh ? '声学波形对比 & 逐词跟读实验室' : 'Acoustic Pitch Wave & Shadowing',
      subtitle: isZh
        ? '24kHz 原声逐词时间轴、实时 YIN 基频 (Hz) 对比与音素口腔纠音'
        : '24kHz native WAV karaoke alignment + real-time YIN F0 pitch & phoneme coach',
      metric: lastAttempt
        ? isZh
          ? `最近声学分 ${lastAttempt.overallScore}`
          : `Last ${lastAttempt.overallScore}`
        : isZh
          ? '待测试音高韵律'
          : 'Ready for mic test',
      done: Boolean(stepDone.acoustic),
      icon: <Waves className="h-4 w-4" />,
    },
    {
      id: 'morphology',
      num: '03',
      title: isZh ? '词根标音精析 & i+1 分级输入' : 'Arabic Root / Tashkeel & i+1 Input',
      subtitle: isZh
        ? '全音符开关、三辅音词根与格位剖析，图书馆原著 90% 已知率分级改编'
        : 'Toggleable Tashkeel, triconsonantal roots & CEFR i+1 dual-speaker podcasts',
      metric: isZh ? `已关联原著 ${fsrs.librarySyncedCount} 词` : `${fsrs.librarySyncedCount} book cards`,
      done: stepDone.morphology,
      icon: <Layers className="h-4 w-4" />,
    },
    {
      id: 'speaking_studio',
      num: '04',
      title: isZh ? '实战语境对话 & 语音导师闭环' : 'Live Context Roleplay & Tutor',
      subtitle: isZh
        ? '携带今日薄弱词进入真实情景对话，实时获得地道改写与语法复盘'
        : 'Practice today’s target vocabulary in interactive voice roleplay scenarios',
      metric: isZh ? `今日输出 ${profile.todayCompleted}/${profile.dailyGoal}` : `${profile.todayCompleted}/${profile.dailyGoal} today`,
      done: stepDone.speaking_studio,
      icon: <Mic className="h-4 w-4" />,
    },
  ];

  const skillAxes = [
    { key: 'listening', labelZh: '听力理解', labelEn: 'Listening', val: profile.skills.listening },
    { key: 'speaking', labelZh: '口语表达', labelEn: 'Speaking', val: profile.skills.speaking },
    { key: 'pronunciation', labelZh: '声学发音', labelEn: 'Pronunciation', val: profile.skills.pronunciation },
    { key: 'vocabulary', labelZh: '词汇保持', labelEn: 'Vocabulary', val: profile.skills.vocabulary },
    { key: 'grammar', labelZh: '词法句法', labelEn: 'Grammar', val: profile.skills.grammar },
    { key: 'reading', labelZh: '原典精读', labelEn: 'Reading', val: profile.skills.reading },
    { key: 'writing', labelZh: '书面建构', labelEn: 'Writing', val: profile.skills.writing },
  ];

  return (
    <div className="space-y-6">
      <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E6E4DF] dark:border-white/10 pb-5">
          <div>
            <div className="text-xs text-[#736C62] dark:text-[#A39E93] font-tabular">
              {isZh ? 'DAILY LEARNING FLOW · 每日心流闭环控制台' : 'DAILY LEARNING FLOW · STUDIO ORCHESTRATOR'}
            </div>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight text-[#1C1917] dark:text-[#EAEAEA]">
              {isZh ? '今日四步语言精进路线' : "Today's Four-Step Mastery Flow"}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={profile.targetLang}
              onChange={(e) => onChangeStudyLang(e.target.value as FlagshipLang)}
              aria-label="Target study language"
              className="min-h-[44px] border border-[#E6E4DF] dark:border-white/15 bg-[#FBF9F5] dark:bg-[#0F0F10] px-3 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA] focus:outline-none focus:border-[#FF4F00]"
            >
              {STUDY_LANG_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {isZh ? opt.labelZh : opt.labelEn}
                </option>
              ))}
            </select>

            <div className="flex items-center border border-[#E6E4DF] dark:border-white/15">
              {CEFR_OPTIONS.map((lv) => (
                <button
                  key={lv}
                  type="button"
                  onClick={() => onChangeCefr(lv)}
                  className={`min-h-[44px] px-3 text-xs font-semibold font-tabular cursor-pointer transition-colors ${
                    profile.cefrLevel === lv
                      ? 'bg-[#FF4F00] text-white'
                      : 'bg-[#FBF9F5] dark:bg-[#0F0F10] text-[#736C62] dark:text-[#A39E93] hover:text-[#1C1917] dark:hover:text-[#EAEAEA]'
                  }`}
                >
                  {lv}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="border border-[#E6E4DF] dark:border-white/10 bg-[#FBF9F5] dark:bg-[#0F0F10] p-4">
            <div className="flex items-center gap-1.5 text-[11px] text-[#736C62] dark:text-[#A39E93]">
              <RotateCcw className="h-3.5 w-3.5 text-[#FF4F00]" />
              <span>{isZh ? 'FSRS 今日待复习' : 'FSRS Due Today'}</span>
            </div>
            <div className="mt-1.5 text-2xl font-semibold font-tabular text-[#1C1917] dark:text-[#EAEAEA]">
              {fsrs.dueCount}
            </div>
            <div className="mt-0.5 text-[11px] text-[#736C62] dark:text-[#A39E93] font-tabular">
              {isZh ? `本语种共 ${fsrs.totalForLang} 词` : `${fsrs.totalForLang} total cards`}
            </div>
          </div>

          <div className="border border-[#E6E4DF] dark:border-white/10 bg-[#FBF9F5] dark:bg-[#0F0F10] p-4">
            <div className="flex items-center gap-1.5 text-[11px] text-[#736C62] dark:text-[#A39E93]">
              <Flame className="h-3.5 w-3.5 text-[#FF4F00]" />
              <span>{isZh ? '连续学习天数' : 'Active Streak'}</span>
            </div>
            <div className="mt-1.5 text-2xl font-semibold font-tabular text-[#1C1917] dark:text-[#EAEAEA]">
              {profile.streakDays}d
            </div>
            <div className="mt-0.5 text-[11px] text-[#736C62] dark:text-[#A39E93] font-tabular">
              {isZh ? `今日完成 ${profile.todayCompleted}/${profile.dailyGoal}` : `${profile.todayCompleted}/${profile.dailyGoal} goal`}
            </div>
          </div>

          <div className="border border-[#E6E4DF] dark:border-white/10 bg-[#FBF9F5] dark:bg-[#0F0F10] p-4">
            <div className="flex items-center gap-1.5 text-[11px] text-[#736C62] dark:text-[#A39E93]">
              <BookMarked className="h-3.5 w-3.5 text-[#0284C7]" />
              <span>{isZh ? '图书馆联动生词' : 'Library Linked'}</span>
            </div>
            <div className="mt-1.5 text-2xl font-semibold font-tabular text-[#1C1917] dark:text-[#EAEAEA]">
              {fsrs.librarySyncedCount}
            </div>
            <div className="mt-0.5 text-[11px] text-[#736C62] dark:text-[#A39E93] font-tabular">
              {isZh ? `已巩固 ${fsrs.masteredCount} 词` : `${fsrs.masteredCount} mastered`}
            </div>
          </div>

          <div className="border border-[#E6E4DF] dark:border-white/10 bg-[#FBF9F5] dark:bg-[#0F0F10] p-4">
            <div className="flex items-center gap-1.5 text-[11px] text-[#736C62] dark:text-[#A39E93]">
              <Waves className="h-3.5 w-3.5 text-[#059669]" />
              <span>{isZh ? '声学均分' : 'Acoustic Clarity'}</span>
            </div>
            <div className="mt-1.5 text-2xl font-semibold font-tabular text-[#1C1917] dark:text-[#EAEAEA]">
              {profile.skills.pronunciation}
            </div>
            <div className="mt-0.5 text-[11px] text-[#736C62] dark:text-[#A39E93] font-tabular">
              {isZh ? `CEFR ${profile.cefrLevel} 目标` : `Target ${profile.cefrLevel}`}
            </div>
          </div>
        </div>

        <div className="mt-5">
          <div className="mb-1.5 flex items-center justify-between text-xs font-tabular text-[#736C62] dark:text-[#A39E93]">
            <span>{isZh ? '今日学习闭环进度' : 'Daily Loop Progress'}</span>
            <span>{dailyPct}%</span>
          </div>
          <div className="h-1.5 w-full bg-[#E6E4DF] dark:bg-white/10">
            <div className="h-full bg-[#FF4F00] transition-all" style={{ width: `${dailyPct}%` }} />
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.35fr_0.65fr]">
        <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] divide-y divide-[#E6E4DF] dark:divide-white/10">
          {flowSteps.map((step) => (
            <button
              key={step.id}
              type="button"
              onClick={() => onJumpStep(step.id)}
              className="group w-full flex items-center justify-between gap-4 p-5 text-left hover:bg-[#F3EFE7]/50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer"
            >
              <div className="flex items-start gap-4 min-w-0">
                <div
                  className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center border font-tabular text-xs font-semibold ${
                    step.done
                      ? 'border-[#059669] bg-[#059669]/10 text-[#059669]'
                      : 'border-[#E6E4DF] dark:border-white/15 bg-[#FBF9F5] dark:bg-[#0F0F10] text-[#1C1917] dark:text-[#EAEAEA] group-hover:border-[#FF4F00] group-hover:text-[#FF4F00]'
                  }`}
                >
                  {step.done ? <Check className="h-4 w-4" /> : step.num}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[#736C62] dark:text-[#A39E93]">{step.icon}</span>
                    <h3 className="text-sm font-semibold text-[#1C1917] dark:text-[#EAEAEA]">{step.title}</h3>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-[#736C62] dark:text-[#A39E93]">{step.subtitle}</p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-3">
                <span className="hidden sm:inline text-xs font-tabular text-[#736C62] dark:text-[#A39E93]">
                  {step.metric}
                </span>
                <ArrowRight className="h-4 w-4 text-[#736C62] group-hover:text-[#FF4F00] transition-colors" />
              </div>
            </button>
          ))}
        </div>

        <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-5 flex flex-col justify-between space-y-5">
          <div>
            <div className="border-b border-[#E6E4DF] dark:border-white/10 pb-3">
              <div className="text-xs font-medium text-[#736C62] dark:text-[#A39E93]">
                {isZh ? '7 维能力动态追踪' : '7-Axis Capability Matrix'}
              </div>
              <div className="mt-0.5 text-[11px] text-[#736C62] dark:text-[#A39E93]">
                {isZh ? '随 FSRS 复习与声学评分实时演进' : 'Updated continuously from FSRS & acoustic telemetry'}
              </div>
            </div>

            <div className="mt-4 space-y-3">
              {skillAxes.map((axis) => (
                <div key={axis.key}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="text-[#1C1917] dark:text-[#EAEAEA]">{isZh ? axis.labelZh : axis.labelEn}</span>
                    <span className="font-tabular text-[#736C62] dark:text-[#A39E93]">{axis.val} / 100</span>
                  </div>
                  <div className="h-1.5 w-full bg-[#E6E4DF] dark:bg-white/10">
                    <div
                      className="h-full bg-[#1C1917] dark:bg-[#EAEAEA] transition-all"
                      style={{ width: `${Math.min(100, Math.max(0, axis.val))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onJumpStep(fsrs.dueCount > 0 ? 'fsrs' : 'acoustic')}
            className="min-h-[46px] w-full bg-[#FF4F00] px-4 py-2.5 text-xs font-semibold text-white hover:opacity-90 transition-opacity cursor-pointer"
          >
            {fsrs.dueCount > 0
              ? isZh
                ? `立即开始今日闭环 (${fsrs.dueCount} 张待复习) →`
                : `Start Daily Loop (${fsrs.dueCount} due) →`
              : isZh
                ? '进入 Step 02 · 声学波形对比训练 →'
                : 'Enter Step 02 · Acoustic Wave Lab →'}
          </button>
        </div>
      </div>
    </div>
  );
};
