import React from 'react';
import { BookOpen, BrainCircuit, FileText, Languages, Network, Radio, Search, Sparkles } from 'lucide-react';
import type { LiveKnowledgeRelation, LiveOutlinePoint } from './types.ts';

interface Props {
  isRecording: boolean;
  isPaused: boolean;
  elapsedSec: number;
  audioLevel: number;
  sourceLanguage: string;
  targetLanguage: string;
  outlinePoints: LiveOutlinePoint[];
  relations: LiveKnowledgeRelation[];
  summary: string;
  documentTitle?: string;
  documentSummary?: string;
  referenceCount: number;
  onOpenKnowledge: () => void;
  onOpenReferences: () => void;
  onOpenDossier: () => void;
}

const fmt = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`;

const nodes = [
  { id: '01', label: 'AUDIO INPUT', sub: '声学采集', icon: Radio, x: 14, y: 22 },
  { id: '02', label: 'ASR ENGINE', sub: '语音识别', icon: Languages, x: 50, y: 8 },
  { id: '03', label: 'SEMANTIC CORE', sub: '语义缝合', icon: BrainCircuit, x: 86, y: 22 },
  { id: '04', label: 'KNOWLEDGE MAP', sub: '知识关系', icon: Network, x: 14, y: 78 },
  { id: '05', label: 'SOURCE TRACE', sub: '资料查证', icon: Search, x: 50, y: 92 },
  { id: '06', label: 'BILINGUAL PRESS', sub: '双语出版', icon: FileText, x: 86, y: 78 },
];

export const SovereignLinguaOverview: React.FC<Props> = ({
  isRecording, isPaused, elapsedSec, audioLevel, sourceLanguage, targetLanguage,
  outlinePoints, relations, summary, documentTitle, documentSummary, referenceCount,
  onOpenKnowledge, onOpenReferences, onOpenDossier,
}) => {
  const active = isRecording && !isPaused;
  const topic = outlinePoints[0]?.heading || '语义主题正在形成';
  return (
    <section className="shrink-0 border-b border-white/[0.08] bg-[#080A0E] text-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3 sm:px-6">
        <div>
          <div className="font-mono text-[11px] font-semibold tracking-[0.22em] text-white/85">ONE · LINGUA</div>
          <div className="mt-1 font-mono text-[8px] tracking-[0.16em] text-white/30">LIVE KNOWLEDGE MAP / BILINGUAL DOCUMENT SYSTEM</div>
        </div>
        <nav className="flex flex-wrap items-center gap-1.5">
          {[
            { label: 'LIBRARY', code: '01', icon: BookOpen, action: onOpenReferences },
            { label: 'AI CORE', code: '02', icon: Sparkles, action: onOpenKnowledge },
            { label: 'LANGUAGE', code: '03', icon: Languages, action: onOpenKnowledge },
            { label: 'TRANSLATE', code: '04', icon: Radio, action: onOpenKnowledge },
          ].map((item) => (
            <button key={item.code} type="button" onClick={item.action} className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.13] bg-white/[0.035] px-3 py-1.5 font-mono text-[8px] tracking-[0.08em] text-white/55 transition hover:border-[#FF6A46]/50 hover:text-white">
              <item.icon className="h-3 w-3" /> {item.label} <span className="text-white/25">{item.code}</span>
            </button>
          ))}
        </nav>
        <div className="flex items-center gap-2 font-mono text-[8px] tracking-[0.12em] text-white/35">
          <span className={`h-1.5 w-1.5 rounded-full ${active ? 'animate-pulse bg-[#FF6947]' : 'bg-white/25'}`} />
          {active ? 'SYSTEM LIVE' : isPaused ? 'SYSTEM PAUSED' : 'SYSTEM STANDBY'} · {fmt(elapsedSec)}
        </div>
      </header>

      <div className="grid gap-3 p-3 sm:p-4 lg:grid-cols-[1.08fr_0.92fr]">
        <section className="relative min-h-[270px] overflow-hidden border border-white/[0.09] bg-[radial-gradient(ellipse_at_center,rgba(255,255,255,0.055),transparent_65%)] p-3 sm:min-h-[320px] sm:p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="font-mono text-[8px] tracking-[0.16em] text-white/40">LIVE VECTOR KNOWLEDGE MAP // 动态知识图谱</div>
            <span className="font-mono text-[8px] text-[#FF704D]">{active ? '● LIVE GRAPH' : '○ GRAPH READY'}</span>
          </div>
          <div className="relative mx-auto mt-3 h-[225px] max-w-[650px] sm:h-[265px]">
            <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <defs><filter id="lingua-glow"><feGaussianBlur stdDeviation="1.2" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
              {nodes.map((node, i) => <line key={node.id} x1={node.x} y1={node.y} x2="50" y2="50" stroke={active ? 'rgba(255,105,71,.42)' : 'rgba(255,255,255,.18)'} strokeWidth=".28" strokeDasharray={active ? '1.5 1.1' : '1 2'} />)}
              <circle cx="50" cy="50" r="20" fill="none" stroke="rgba(255,255,255,.12)" strokeWidth=".25"/>
              <circle cx="50" cy="50" r="29" fill="none" stroke="rgba(255,255,255,.07)" strokeWidth=".2" strokeDasharray="1 2"/>
              <circle cx="50" cy="50" r="2.2" fill="#FF704D" filter="url(#lingua-glow)"/>
              {active && <circle cx="50" cy="50" r="5" fill="none" stroke="#FF704D" strokeWidth=".35" opacity=".7"><animate attributeName="r" values="3;8;3" dur="2.6s" repeatCount="indefinite"/><animate attributeName="opacity" values=".7;0;.7" dur="2.6s" repeatCount="indefinite"/></circle>}
            </svg>
            {nodes.map((node) => {
              const Icon = node.icon;
              const nodeActive = active && (node.id === '01' || node.id === '02' || node.id === '03');
              return (
                <div key={node.id} className="absolute z-[1] w-[112px] -translate-x-1/2 -translate-y-1/2 sm:w-[132px]" style={{ left: `${node.x}%`, top: `${node.y}%` }}>
                  <div className={`border px-2 py-2 text-center backdrop-blur-sm ${nodeActive ? 'border-[#FF704D]/50 bg-[#1B1412]/95 shadow-[0_0_22px_rgba(255,96,56,.10)]' : 'border-white/[0.12] bg-[#11151B]/95'}`}>
                    <div className="flex items-center justify-center gap-1.5">
                      <Icon className={`h-3 w-3 ${nodeActive ? 'text-[#FF704D]' : 'text-white/50'}`} />
                      <span className="font-mono text-[7px] tracking-[0.08em] text-white/65">{node.label}</span>
                    </div>
                    <div className="mt-1 text-[9px] text-white/40">{node.sub}</div>
                  </div>
                </div>
              );
            })}
            <div className="absolute left-1/2 top-1/2 z-[2] w-[120px] -translate-x-1/2 -translate-y-1/2 text-center sm:w-[150px]">
              <div className="border border-white/20 bg-[#171B21]/95 px-2 py-3 shadow-[0_0_35px_rgba(255,255,255,.06)]">
                <div className="font-mono text-[9px] tracking-[0.15em] text-white/85">ONE CORE</div>
                <div className="mt-1 text-[10px] font-semibold text-white/75">语言中枢</div>
                <div className="mt-1 font-mono text-[7px] text-[#FF704D]">{active ? 'ORCHESTRATING' : 'READY TO ORCHESTRATE'}</div>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between border-t border-white/[0.07] pt-2 font-mono text-[8px] text-white/30">
            <span>{outlinePoints.length} NODES · {relations.length} RELATIONS</span>
            <span>{sourceLanguage.toUpperCase()} → {targetLanguage.toUpperCase()}</span>
          </div>
        </section>

        <section className="flex min-h-[270px] flex-col border border-white/[0.09] bg-[#F0EEE8] text-[#242521] sm:min-h-[320px]">
          <div className="flex items-center justify-between gap-2 border-b border-black/[0.09] px-3 py-3">
            <div>
              <div className="font-mono text-[8px] tracking-[0.15em] text-black/45">BILINGUAL PDF COMPILER // 双语编译文档</div>
              <div className="mt-1 text-[9px] text-black/35">ONE · LINGUA / DOCUMENTATION</div>
            </div>
            <button type="button" onClick={onOpenDossier} className="shrink-0 border border-black/20 px-2.5 py-1.5 font-mono text-[8px] text-black/65 transition hover:bg-black hover:text-white">↗ EXPORT PDF</button>
          </div>
          <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between font-mono text-[7px] text-black/35"><span>ONE · LINGUA // PARALLEL EDITION</span><span>RTL / LTR</span></div>
            <div className="grid grid-cols-2 gap-3 border border-black/[0.09] bg-white/45 p-3">
              <div dir="rtl" className="text-right">
                <div className="mb-2 h-1 w-12 bg-black/15 ml-auto"/>
                <div className="text-[12px] font-semibold leading-6 text-black/75">العمران البشري يقوم على التعاون والتكامل</div>
                <div className="mt-1 text-[8px] leading-4 text-black/45">تتصل المعاني في سياق واحد وتنتظم الأفكار.</div>
              </div>
              <div className="border-l border-black/[0.08] pl-3">
                <div className="mb-2 h-1 w-12 bg-black/15"/>
                <div className="text-[11px] font-semibold leading-6 text-black/75">人类文明建立在协作与互补之上</div>
                <div className="mt-1 text-[8px] leading-4 text-black/45">语义连续整理，保留原始论述脉络。</div>
              </div>
            </div>
            <div className="mt-3">
              <div className="text-[12px] font-semibold leading-5 text-black/80">{documentTitle || topic}</div>
              <p className="mt-1 line-clamp-3 text-[9px] leading-5 text-black/55">{documentSummary || summary || '课堂内容将在识别与语义整理后自动汇入双语文档。'}</p>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-black/[0.1] pt-2 font-mono text-[7px] text-black/35">
              <span>{referenceCount} SOURCES LINKED</span><span>LIVE EDITION · {fmt(elapsedSec)}</span>
            </div>
          </div>
        </section>
      </div>
    </section>
  );
};
