import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  Maximize2,
  Minimize2,
  Monitor,
  RotateCcw,
  RotateCw,
  Smartphone,
  Tablet,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { apiUrl } from '../../apiBase.ts';

export type ArtifactKind = 'html' | 'svg' | 'react' | 'mermaid' | 'code' | 'markdown';

export interface ArtifactItem {
  id: string;
  title: string;
  kind: ArtifactKind;
  language: string;
  content: string;
  isStreaming?: boolean;
}

interface ArtifactCanvasProps {
  lang: Language;
  artifacts: ArtifactItem[];
  activeId: string | null;
  onSelectArtifact: (id: string) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onClose?: () => void;
}

interface ConsoleEntry {
  level: 'log' | 'warn' | 'error';
  text: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const RUNTIME_BRIDGE_SCRIPT = `<script>
(function(){
  function send(level, args) {
    try {
      var text = Array.prototype.slice.call(args).map(function(a){
        if (a instanceof Error) return a.message || String(a);
        if (typeof a === 'object' && a !== null) {
          try { return JSON.stringify(a); } catch(e) { return String(a); }
        }
        return String(a);
      }).join(' ');
      window.parent.postMessage({ __onePreviewLog: true, level: level, text: text.slice(0, 600) }, '*');
    } catch(e) {}
  }
  var origLog = console.log, origWarn = console.warn, origErr = console.error;
  console.log = function(){ send('log', arguments); return origLog.apply(console, arguments); };
  console.warn = function(){ send('warn', arguments); return origWarn.apply(console, arguments); };
  console.error = function(){ send('error', arguments); return origErr.apply(console, arguments); };
  window.addEventListener('error', function(ev){
    send('error', [ev.message || 'Runtime error', ev.lineno ? '(line ' + ev.lineno + ')' : '']);
  });
  window.addEventListener('unhandledrejection', function(ev){
    var reason = ev.reason && ev.reason.message ? ev.reason.message : String(ev.reason || 'Unhandled promise rejection');
    send('error', [reason]);
  });
})();
</script>`;

function isRunnableJs(lang: string): boolean {
  const l = (lang || '').toLowerCase();
  return l === 'js' || l === 'javascript' || l === 'ts' || l === 'typescript';
}

function isCssLang(lang: string): boolean {
  return (lang || '').toLowerCase() === 'css';
}

export function canPreviewArtifact(art: ArtifactItem | null): boolean {
  if (!art) return false;
  if (
    art.kind === 'html' ||
    art.kind === 'svg' ||
    art.kind === 'react' ||
    art.kind === 'mermaid' ||
    art.kind === 'markdown'
  ) {
    return true;
  }
  return isRunnableJs(art.language) || isCssLang(art.language);
}

function buildReactPreviewDoc(rawCode: string): string {
  // Strip ESM imports/exports cleanly so Babel UMD React runtime mounts seamlessly
  let transformed = rawCode
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"];?\s*$/gm, '');

  let defaultCompName = '';
  const defaultFnMatch = transformed.match(/export\s+default\s+function\s+([A-Z][A-Za-z0-9_]*)/);
  if (defaultFnMatch?.[1]) {
    defaultCompName = defaultFnMatch[1];
    transformed = transformed.replace(/export\s+default\s+function\s+/, 'function ');
  } else if (/export\s+default\s+function\s*\(/.test(transformed)) {
    defaultCompName = '__OneDefaultApp';
    transformed = transformed.replace(/export\s+default\s+function\s*\(/, 'function __OneDefaultApp(');
  } else {
    const defaultIdMatch = transformed.match(/export\s+default\s+([A-Z][A-Za-z0-9_]*)\s*;?/);
    if (defaultIdMatch?.[1]) {
      defaultCompName = defaultIdMatch[1];
      transformed = transformed.replace(/export\s+default\s+[A-Z][A-Za-z0-9_]*\s*;?/, '');
    } else if (/export\s+default\s+/.test(transformed)) {
      defaultCompName = '__OneDefaultApp';
      transformed = transformed.replace(/export\s+default\s+/, 'const __OneDefaultApp = ');
    }
  }
  transformed = transformed.replace(/^\s*export\s+(?=(?:const|let|var|function|class|type|interface)\s)/gm, '');

  if (!defaultCompName) {
    const anyComp = transformed.match(/(?:function|const)\s+(App|[A-Z][A-Za-z0-9_]*)\s*(?:=|\()/);
    defaultCompName = anyComp?.[1] || 'App';
  }

  const safeCodeJson = JSON.stringify(transformed);

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<script src="https://cdn.tailwindcss.com"></script>
<script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
<script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
<script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #F4F3EE; color: #141413; font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; min-height: 100%; }
  #__err { display:none; margin:16px; padding:12px 14px; border:1px solid rgba(184,50,39,0.35); background:rgba(184,50,39,0.06); color:#B83227; font-family:ui-monospace,monospace; font-size:12px; white-space:pre-wrap; }
</style>
${RUNTIME_BRIDGE_SCRIPT}
</head>
<body>
<div id="root"></div>
<pre id="__err"></pre>
<script>
(function(){
  try {
    var React = window.React;
    var ReactDOM = window.ReactDOM;
    var useState = React.useState, useEffect = React.useEffect, useMemo = React.useMemo,
        useCallback = React.useCallback, useRef = React.useRef, useReducer = React.useReducer,
        useContext = React.useContext, createContext = React.createContext, Fragment = React.Fragment;
    var src = ${safeCodeJson};
    var compiled = window.Babel.transform(src, {
      presets: ['react', 'typescript'],
      filename: 'Preview.tsx'
    }).code;
    var factory = new Function(
      'React','ReactDOM','useState','useEffect','useMemo','useCallback','useRef','useReducer','useContext','createContext','Fragment',
      compiled + '\\nreturn typeof ${defaultCompName} !== "undefined" ? ${defaultCompName} : (typeof App !== "undefined" ? App : null);'
    );
    var Comp = factory(React,ReactDOM,useState,useEffect,useMemo,useCallback,useRef,useReducer,useContext,createContext,Fragment);
    if (!Comp) throw new Error('未找到可渲染的 React 组件（请导出默认组件或定义 App 组件）。');
    var root = ReactDOM.createRoot(document.getElementById('root'));
    root.render(React.createElement(Comp));
  } catch (err) {
    var box = document.getElementById('__err');
    box.style.display = 'block';
    box.textContent = (err && err.message) ? err.message : String(err);
    console.error(err);
  }
})();
</script>
</body>
</html>`;
}

function buildMermaidPreviewDoc(rawCode: string): string {
  const safeDiagram = JSON.stringify(rawCode);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  html, body { margin:0; padding:24px; background:#F4F3EE; color:#141413; font-family:"Plus Jakarta Sans",-apple-system,"PingFang SC",sans-serif; min-height:100vh; display:flex; align-items:center; justify-content:center; }
  #diagram { max-width:100%; overflow:auto; }
  #diagram svg { max-width:100%; height:auto; }
  #err { display:none; padding:12px 14px; border:1px solid rgba(184,50,39,0.35); background:rgba(184,50,39,0.06); color:#B83227; font-family:ui-monospace,monospace; font-size:12px; white-space:pre-wrap; }
</style>
${RUNTIME_BRIDGE_SCRIPT}
</head>
<body>
<div id="diagram"></div>
<pre id="err"></pre>
<script type="module">
  import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';
  mermaid.initialize({
    startOnLoad: false,
    theme: 'base',
    themeVariables: {
      primaryColor: '#EAE8E1',
      primaryTextColor: '#141413',
      primaryBorderColor: '#141413',
      lineColor: '#5E5C56',
      secondaryColor: '#F8F7F3',
      tertiaryColor: '#F4F3EE',
      background: '#F4F3EE',
      mainBkg: '#F8F7F3',
      nodeBorder: '#141413',
      clusterBkg: '#EAE8E1',
      clusterBorder: 'rgba(20,20,19,0.28)',
      fontFamily: '"Plus Jakarta Sans","PingFang SC",sans-serif'
    }
  });
  try {
    const code = ${safeDiagram};
    const { svg } = await mermaid.render('one-mermaid-svg', code);
    document.getElementById('diagram').innerHTML = svg;
  } catch (err) {
    const el = document.getElementById('err');
    el.style.display = 'block';
    el.textContent = err?.message || String(err);
    console.error(err);
  }
</script>
</body>
</html>`;
}

function buildJsSandboxDoc(rawCode: string): string {
  const safeCode = JSON.stringify(rawCode);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  html, body { margin:0; padding:20px; background:#F4F3EE; color:#141413; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:13px; line-height:1.65; }
  .hd { font-size:11px; letter-spacing:0.14em; text-transform:uppercase; color:#9B988F; border-bottom:1px solid rgba(20,20,19,0.12); padding-bottom:8px; margin-bottom:14px; }
  .line { padding:4px 0; border-bottom:1px solid rgba(20,20,19,0.06); white-space:pre-wrap; word-break:break-word; }
  .warn { color:#8C6D3F; }
  .err { color:#B83227; }
  .empty { color:#9B988F; font-style:italic; }
</style>
${RUNTIME_BRIDGE_SCRIPT}
</head>
<body>
<div class="hd">LIVE SCRIPT SANDBOX OUTPUT</div>
<div id="out"></div>
<script>
(function(){
  var out = document.getElementById('out');
  function append(cls, txt) {
    var d = document.createElement('div');
    d.className = 'line ' + cls;
    d.textContent = txt;
    out.appendChild(d);
  }
  var origLog = console.log, origWarn = console.warn, origErr = console.error;
  function fmt(args) {
    return Array.prototype.slice.call(args).map(function(v){
      if (typeof v === 'object' && v !== null) { try { return JSON.stringify(v, null, 2); } catch(e) { return String(v); } }
      return String(v);
    }).join(' ');
  }
  console.log = function(){ append('', fmt(arguments)); origLog.apply(console, arguments); };
  console.warn = function(){ append('warn', '⚠ ' + fmt(arguments)); origWarn.apply(console, arguments); };
  console.error = function(){ append('err', '✕ ' + fmt(arguments)); origErr.apply(console, arguments); };
  try {
    var res = (new Function(${safeCode}))();
    if (res !== undefined) append('', '→ ' + fmt([res]));
    if (!out.childNodes.length) append('empty', '执行完成（无 console 输出）');
  } catch (e) {
    append('err', '✕ ' + (e && e.message ? e.message : String(e)));
    console.error(e);
  }
})();
</script>
</body>
</html>`;
}

function buildCssPreviewDoc(rawCss: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  body { margin:0; padding:28px; background:#F4F3EE; color:#141413; font-family:"Plus Jakarta Sans",-apple-system,"PingFang SC",sans-serif; }
  .stage { max-width:560px; margin:0 auto; display:grid; gap:16px; }
  ${rawCss}
</style>
${RUNTIME_BRIDGE_SCRIPT}
</head>
<body>
<div class="stage">
  <div class="card container box panel">
    <h1>CSS 样式实时预览</h1>
    <p>编辑左侧代码即可实时查看排印、配色、阴影与动效变化。</p>
    <button class="btn button primary">交互按钮</button>
  </div>
</div>
</body>
</html>`;
}

function buildPreviewSrcDoc(artifact: ArtifactItem, code: string): string {
  if (artifact.kind === 'react') {
    return buildReactPreviewDoc(code);
  }
  if (artifact.kind === 'mermaid') {
    return buildMermaidPreviewDoc(code);
  }
  if (artifact.kind === 'svg') {
    return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html,body { margin:0; padding:24px; background:#F4F3EE; display:flex; align-items:center; justify-content:center; min-height:100vh; box-sizing:border-box; }
  svg { max-width:100%; max-height:86vh; height:auto; }
</style>
${RUNTIME_BRIDGE_SCRIPT}
</head>
<body>${code}</body>
</html>`;
  }
  if (artifact.kind === 'html') {
    if (/<html[\s>]/i.test(code) || /<!doctype\s+html/i.test(code)) {
      if (/<head[^>]*>/i.test(code)) {
        return code.replace(/<head([^>]*)>/i, `<head$1>${RUNTIME_BRIDGE_SCRIPT}`);
      }
      return `${RUNTIME_BRIDGE_SCRIPT}${code}`;
    }
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 20px; font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; color: #141413; background: #F4F3EE; }
</style>
${RUNTIME_BRIDGE_SCRIPT}
</head>
<body>${code}</body>
</html>`;
  }
  if (isCssLang(artifact.language)) {
    return buildCssPreviewDoc(code);
  }
  if (isRunnableJs(artifact.language)) {
    return buildJsSandboxDoc(code);
  }
  return '';
}

function markdownToStandaloneHtml(title: string, md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const htmlParts: string[] = [];
  let inCode = false;
  let codeBuf: string[] = [];

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      if (!inCode) {
        inCode = true;
        codeBuf = [];
      } else {
        inCode = false;
        htmlParts.push(`<pre><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`);
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const lvl = h[1].length;
      htmlParts.push(`<h${lvl}>${escapeHtml(h[2])}</h${lvl}>`);
    } else if (/^[-*+]\s+/.test(line.trim())) {
      htmlParts.push(`<li>${escapeHtml(line.trim().replace(/^[-*+]\s+/, ''))}</li>`);
    } else if (/^>\s+/.test(line.trim())) {
      htmlParts.push(`<blockquote>${escapeHtml(line.trim().replace(/^>\s+/, ''))}</blockquote>`);
    } else if (!line.trim()) {
      htmlParts.push('');
    } else {
      htmlParts.push(`<p>${escapeHtml(line)}</p>`);
    }
  }

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body { max-width: 780px; margin: 48px auto; padding: 0 24px; font-family: "Noto Serif SC", Georgia, serif; line-height: 1.85; color: #141413; background: #F4F3EE; }
  h1, h2, h3, h4 { color: #141413; font-weight: 500; margin-top: 1.5em; }
  pre { background: #141413; color: #F4F3EE; padding: 14px 16px; overflow: auto; font-size: 13px; }
  blockquote { border-left: 2px solid #B83227; margin: 16px 0; padding: 6px 14px; color: #5E5C56; }
</style>
</head>
<body>${htmlParts.join('\n')}</body>
</html>`;
}

const MarkdownArtifactRenderer: React.FC<{ content: string }> = ({ content }) => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  return (
    <div className="space-y-2.5 p-6 text-[14.5px] leading-[1.85] text-[var(--ink-primary)]">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1.5" />;
        const heading = trimmed.match(/^(#{1,4})\s+(.*)$/);
        if (heading) {
          const level = heading[1].length;
          return (
            <h3
              key={i}
              className={`atelier-serif-zh font-medium text-[var(--ink-primary)] ${
                level === 1 ? 'text-xl pt-2' : level === 2 ? 'text-lg pt-1.5' : 'text-[15px] pt-1'
              }`}
            >
              {heading[2]}
            </h3>
          );
        }
        if (/^[-*+]\s+/.test(trimmed)) {
          return (
            <div key={i} className="flex gap-2.5 pl-1">
              <span className="mt-2.5 h-1 w-1 shrink-0 rounded-full bg-[var(--ink-stone)]" />
              <span className="min-w-0 flex-1">{trimmed.replace(/^[-*+]\s+/, '')}</span>
            </div>
          );
        }
        if (/^>\s+/.test(trimmed)) {
          return (
            <blockquote
              key={i}
              className="border-l-2 border-[var(--accent-vermilion)]/60 bg-[#EAE8E1]/45 px-3.5 py-1.5 text-[13.5px] text-[var(--ink-stone)]"
            >
              {trimmed.replace(/^>\s+/, '')}
            </blockquote>
          );
        }
        return (
          <p key={i} className="whitespace-pre-wrap break-words">
            {line}
          </p>
        );
      })}
    </div>
  );
};

export const ArtifactCanvas: React.FC<ArtifactCanvasProps> = ({
  lang,
  artifacts,
  activeId,
  onSelectArtifact,
  isFullscreen = false,
  onToggleFullscreen,
  onClose,
}) => {
  const isZh = lang === 'zh';
  const active = artifacts.find((a) => a.id === activeId) || artifacts[0] || null;
  const canVisualPreview = canPreviewArtifact(active);
  const isFrameArtifact = Boolean(active && canVisualPreview && active.kind !== 'markdown');

  const [tab, setTab] = useState<'preview' | 'split' | 'code'>(canVisualPreview ? 'preview' : 'code');
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [reloadTick, setReloadTick] = useState(0);
  const [copied, setCopied] = useState(false);
  const [draftCode, setDraftCode] = useState<string>(active?.content || '');
  const [liveCode, setLiveCode] = useState<string>(active?.content || '');
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [healing, setHealing] = useState(false);
  const [healDiagnosis, setHealDiagnosis] = useState<string | null>(null);

  // Sync draftCode and default tab whenever active artifact changes or streams new code
  useEffect(() => {
    if (!active) return;
    setDraftCode(active.content);
    setLiveCode(active.content);
    setConsoleLogs([]);
  }, [active?.id, active?.content]);

  // Fix stale tab bug: auto-switch to preview when selecting a previewable artifact
  useEffect(() => {
    if (!active) return;
    setTab(canPreviewArtifact(active) ? 'preview' : 'code');
  }, [active?.id, active?.kind, active?.language]);

  // Debounced hot-preview when user edits source code directly inside ArtifactCanvas
  useEffect(() => {
    if (!active || draftCode === liveCode) return;
    const timer = window.setTimeout(() => {
      setLiveCode(draftCode);
      setConsoleLogs([]);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [draftCode, liveCode, active]);

  // Listen to runtime console/error postMessages from preview iframe
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || !data.__onePreviewLog) return;
      const level: ConsoleEntry['level'] =
        data.level === 'error' || data.level === 'warn' ? data.level : 'log';
      const text = String(data.text || '').trim();
      if (!text) return;
      setConsoleLogs((prev) => [...prev.slice(-24), { level, text }]);
      if (level === 'error') setConsoleOpen(true);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const effectiveTab = canVisualPreview ? tab : 'code';

  const srcDoc = useMemo(() => {
    if (!active || !isFrameArtifact) return '';
    return buildPreviewSrcDoc(active, liveCode);
  }, [active, isFrameArtifact, liveCode]);

  const externalBlobUrl = useMemo(() => {
    if (!srcDoc) return '';
    const blob = new Blob([srcDoc], { type: 'text/html;charset=utf-8' });
    return URL.createObjectURL(blob);
  }, [srcDoc]);

  useEffect(() => {
    return () => {
      if (externalBlobUrl) {
        try {
          URL.revokeObjectURL(externalBlobUrl);
        } catch {}
      }
    };
  }, [externalBlobUrl]);

  if (!active) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--bg-paper)] p-8 text-xs text-[var(--ink-archive)]">
        {isZh
          ? '当 AI 中心编写 HTML、React、SVG、Mermaid 图表或代码时，将在此实时渲染预览。'
          : 'HTML, React, SVG, Mermaid diagrams, and code render live here.'}
      </div>
    );
  }

  const isModified = draftCode !== active.content;
  const errorLogs = consoleLogs.filter((l) => l.level === 'error');
  const errorCount = errorLogs.length;

  const handleSelfHeal = async () => {
    if (!active || healing || errorCount === 0) return;
    setHealing(true);
    setHealDiagnosis(null);
    try {
      const res = await fetch(apiUrl('/api/ai/artifact/heal'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: active.title,
          kind: active.kind,
          language: active.language,
          code: draftCode,
          runtimeError: errorLogs.map((e) => e.text).join('\n'),
          lang: isZh ? 'zh' : 'en',
        }),
      });
      const data = await res.json();
      if (res.ok && data?.ok && typeof data.fixedCode === 'string') {
        setDraftCode(data.fixedCode);
        setLiveCode(data.fixedCode);
        setConsoleLogs([]);
        setReloadTick((n) => n + 1);
        setHealDiagnosis(
          `${data.healerZh ? `[${data.healerZh}] ` : ''}${String(data.diagnosis || (isZh ? '已自动热修复。' : 'Patched.'))}`,
        );
      } else {
        setHealDiagnosis(String(data?.error || (isZh ? '自愈失败，请重试。' : 'Auto-heal failed.')));
      }
    } catch {
      setHealDiagnosis(isZh ? '自愈通道繁忙，请重试。' : 'Auto-heal unavailable.');
    } finally {
      setHealing(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(draftCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const handleDownload = () => {
    const ext =
      active.kind === 'html'
        ? 'html'
        : active.kind === 'svg'
          ? 'svg'
          : active.kind === 'react'
            ? 'tsx'
            : active.kind === 'mermaid'
              ? 'mmd'
              : active.kind === 'markdown'
                ? 'md'
                : active.language || 'txt';
    const mime =
      ext === 'html'
        ? 'text/html;charset=utf-8'
        : ext === 'svg'
          ? 'image/svg+xml;charset=utf-8'
          : ext === 'md'
            ? 'text/markdown;charset=utf-8'
            : 'text/plain;charset=utf-8';
    const blob = new Blob([draftCode], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${active.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportHtml = () => {
    const html =
      active.kind === 'markdown'
        ? markdownToStandaloneHtml(active.title, draftCode)
        : buildPreviewSrcDoc(active, draftCode);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${active.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const kindBadge =
    active.kind === 'react'
      ? 'REACT LIVE'
      : active.kind === 'mermaid'
        ? 'MERMAID'
        : active.kind === 'html'
          ? 'HTML LIVE'
          : active.kind === 'svg'
            ? 'SVG'
            : active.kind === 'markdown'
              ? 'MARKDOWN'
              : (active.language || 'CODE').toUpperCase();

  const renderPreviewSurface = () => {
    if (isFrameArtifact) {
      const frameBoxClass =
        viewport === 'mobile'
          ? 'h-[680px] max-h-full w-[390px] max-w-full border border-[var(--hairline-strong)] bg-white shadow-[0_12px_32px_rgba(20,20,19,0.08)]'
          : viewport === 'tablet'
            ? 'h-[760px] max-h-full w-[768px] max-w-full border border-[var(--hairline-strong)] bg-white shadow-[0_12px_32px_rgba(20,20,19,0.08)]'
            : 'h-full min-h-[420px] w-full border-0 bg-[#F4F3EE]';

      return (
        <div
          className={`h-full w-full overflow-auto ${
            viewport !== 'desktop' ? 'flex items-start justify-center p-5 bg-[#EAE8E1]/65' : ''
          }`}
        >
          <iframe
            key={`${active.id}_${reloadTick}`}
            srcDoc={srcDoc}
            title={active.title}
            sandbox="allow-scripts allow-forms allow-modals allow-popups"
            className={frameBoxClass}
          />
        </div>
      );
    }
    if (active.kind === 'markdown') {
      return (
        <div className="min-h-full bg-[var(--bg-paper)]">
          <MarkdownArtifactRenderer content={liveCode} />
        </div>
      );
    }
    return null;
  };

  const renderCodeEditor = () => (
    <div className="flex h-full flex-col bg-[#161615] text-[#ECEAE3]">
      <div className="flex items-center justify-between border-b border-white/10 px-3.5 py-1.5 text-[10.5px] text-[#9B988F]">
        <span className="atelier-mono uppercase tracking-[0.1em]">
          {active.language || active.kind} · {draftCode.split('\n').length} {isZh ? '行' : 'lines'}
          {isModified ? (isZh ? ' · 已编辑（实时热预览）' : ' · Edited (Live)') : ''}
        </span>
        {isModified && (
          <button
            type="button"
            onClick={() => {
              setDraftCode(active.content);
              setLiveCode(active.content);
            }}
            className="inline-flex items-center gap-1 text-[#ECEAE3] hover:text-white cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{isZh ? '恢复原代码' : 'Reset'}</span>
          </button>
        )}
      </div>
      <textarea
        value={draftCode}
        onChange={(e) => setDraftCode(e.target.value)}
        spellCheck={false}
        aria-label={isZh ? '实时代码编辑器' : 'Live code editor'}
        className="min-h-0 flex-1 w-full resize-none bg-transparent p-4 font-mono text-[12.5px] leading-[1.68] text-[#ECEAE3] focus:outline-none"
      />
    </div>
  );

  return (
    <div className="flex h-full flex-col bg-[var(--bg-paper)] text-[var(--ink-primary)]">
      {/* Archival Hairline Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[#F8F7F3] px-3.5 py-2.5">
        <div className="min-w-0 flex items-center gap-2.5">
          {active.isStreaming && <span className="atelier-vermilion-dot is-active" />}
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-[var(--ink-primary)]">{active.title}</p>
            <p className="atelier-mono text-[10px] tracking-[0.1em] text-[var(--ink-archive)]">
              {kindBadge} · {draftCode.split('\n').length} {isZh ? '行' : 'LINES'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          {canVisualPreview && (
            <div className="mr-1 flex items-center border border-[var(--hairline-strong)] bg-[var(--bg-paper)] p-0.5">
              <button
                type="button"
                onClick={() => setTab('preview')}
                className={`inline-flex h-6 items-center gap-1 px-2 text-[11px] transition-colors cursor-pointer ${
                  effectiveTab === 'preview'
                    ? 'bg-[var(--ink-primary)] text-[var(--bg-paper)] font-medium'
                    : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Eye className="h-3 w-3" />
                <span>{isZh ? '实时预览' : 'Preview'}</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('split')}
                className={`hidden sm:inline-flex h-6 items-center gap-1 px-2 text-[11px] transition-colors cursor-pointer ${
                  effectiveTab === 'split'
                    ? 'bg-[var(--ink-primary)] text-[var(--bg-paper)] font-medium'
                    : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                }`}
                title={isZh ? '左编右看' : 'Split view'}
              >
                <Columns2 className="h-3 w-3" />
                <span>{isZh ? '分屏' : 'Split'}</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('code')}
                className={`inline-flex h-6 items-center gap-1 px-2 text-[11px] transition-colors cursor-pointer ${
                  effectiveTab === 'code'
                    ? 'bg-[var(--ink-primary)] text-[var(--bg-paper)] font-medium'
                    : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Code2 className="h-3 w-3" />
                <span>{isZh ? '代码' : 'Code'}</span>
              </button>
            </div>
          )}

          {(effectiveTab === 'preview' || effectiveTab === 'split') && isFrameArtifact && (
            <div className="mr-1 hidden items-center border border-[var(--hairline)] bg-[var(--bg-paper)] p-0.5 md:flex">
              <button
                type="button"
                onClick={() => setViewport('desktop')}
                className={`flex h-6 w-6 items-center justify-center transition-colors cursor-pointer ${
                  viewport === 'desktop'
                    ? 'bg-[#EAE8E1] text-[var(--ink-primary)]'
                    : 'text-[var(--ink-archive)] hover:text-[var(--ink-primary)]'
                }`}
                title={isZh ? '桌面视口' : 'Desktop'}
              >
                <Monitor className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewport('tablet')}
                className={`flex h-6 w-6 items-center justify-center transition-colors cursor-pointer ${
                  viewport === 'tablet'
                    ? 'bg-[#EAE8E1] text-[var(--ink-primary)]'
                    : 'text-[var(--ink-archive)] hover:text-[var(--ink-primary)]'
                }`}
                title={isZh ? '平板视口 (768px)' : 'Tablet (768px)'}
              >
                <Tablet className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewport('mobile')}
                className={`flex h-6 w-6 items-center justify-center transition-colors cursor-pointer ${
                  viewport === 'mobile'
                    ? 'bg-[#EAE8E1] text-[var(--ink-primary)]'
                    : 'text-[var(--ink-archive)] hover:text-[var(--ink-primary)]'
                }`}
                title={isZh ? '手机视口 (390px)' : 'Mobile (390px)'}
              >
                <Smartphone className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {isFrameArtifact && (
            <button
              type="button"
              onClick={() => setConsoleOpen((v) => !v)}
              className={`relative flex h-7 items-center gap-1 px-2 text-[11px] border transition-colors cursor-pointer ${
                errorCount > 0
                  ? 'border-[var(--accent-vermilion)]/40 text-[var(--accent-vermilion)] bg-[var(--accent-vermilion-soft)]'
                  : consoleOpen
                    ? 'border-[var(--ink-primary)] text-[var(--ink-primary)]'
                    : 'border-transparent text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
              }`}
              title={isZh ? '运行控制台' : 'Runtime console'}
            >
              {errorCount > 0 ? <AlertTriangle className="h-3.5 w-3.5" /> : <Terminal className="h-3.5 w-3.5" />}
              {consoleLogs.length > 0 && <span className="atelier-mono text-[10px]">{consoleLogs.length}</span>}
            </button>
          )}

          {(effectiveTab === 'preview' || effectiveTab === 'split') && isFrameArtifact && (
            <button
              type="button"
              onClick={() => {
                setConsoleLogs([]);
                setReloadTick((n) => n + 1);
              }}
              className="flex h-7 w-7 items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
              title={isZh ? '重新运行预览' : 'Reload preview'}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          )}

          {isFrameArtifact && externalBlobUrl && (
            <a
              href={externalBlobUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-7 w-7 items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)]"
              title={isZh ? '在新标签页全屏打开' : 'Open in new tab'}
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex h-7 w-7 items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
            title={isZh ? '复制源码' : 'Copy'}
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[var(--ink-primary)]" /> : <Copy className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="flex h-7 w-7 items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
            title={isZh ? '下载文件' : 'Download'}
          >
            <Download className="h-3.5 w-3.5" />
          </button>

          {(active.kind === 'markdown' || active.kind === 'react' || active.kind === 'mermaid') && (
            <button
              type="button"
              onClick={handleExportHtml}
              className="flex h-7 w-7 items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
              title={isZh ? '导出为独立 HTML 网页' : 'Export standalone HTML'}
            >
              <FileCode2 className="h-3.5 w-3.5" />
            </button>
          )}

          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className="flex h-7 w-7 items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
              title={isFullscreen ? (isZh ? '退出全屏' : 'Exit fullscreen') : (isZh ? '全屏' : 'Fullscreen')}
            >
              {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
              title={isZh ? '收起画布' : 'Close'}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Multi-Artifact Tab Strip */}
      {artifacts.length > 1 && (
        <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--hairline)] bg-[var(--bg-paper)] px-3 py-1.5">
          {artifacts.map((art) => (
            <button
              key={art.id}
              type="button"
              onClick={() => onSelectArtifact(art.id)}
              className={`shrink-0 px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                art.id === active.id
                  ? 'border-b border-[var(--ink-primary)] font-medium text-[var(--ink-primary)]'
                  : 'text-[var(--ink-archive)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {art.title}
            </button>
          ))}
        </div>
      )}

      {/* Main Live Preview / Split / Editor Body */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {effectiveTab === 'split' ? (
          <div className="grid h-full grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--hairline)]">
            <div className="min-h-0 h-full overflow-hidden">{renderCodeEditor()}</div>
            <div className="min-h-0 h-full overflow-auto">{renderPreviewSurface()}</div>
          </div>
        ) : effectiveTab === 'preview' ? (
          <div className="h-full overflow-auto">{renderPreviewSurface()}</div>
        ) : (
          renderCodeEditor()
        )}
      </div>

      {/* Self-Healing Diagnosis Toast */}
      {healDiagnosis && (
        <div className="flex items-center justify-between gap-2 border-t border-[var(--hairline)] bg-[#F8F7F3] px-3.5 py-1.5 text-[11px] text-[var(--ink-primary)]">
          <span className="truncate">{healDiagnosis}</span>
          <button
            type="button"
            onClick={() => setHealDiagnosis(null)}
            className="text-[var(--ink-archive)] hover:text-[var(--ink-primary)] cursor-pointer shrink-0"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Collapsible Runtime Console / Error Drawer */}
      {consoleOpen && isFrameArtifact && (
        <div className="max-h-40 overflow-y-auto border-t border-[var(--hairline-strong)] bg-[#F8F7F3] px-3.5 py-2 text-[11.5px] font-mono">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] text-[var(--ink-archive)] uppercase tracking-[0.12em]">
            <span>{isZh ? '运行控制台' : 'RUNTIME CONSOLE'}</span>
            <div className="flex items-center gap-2">
              {errorCount > 0 && (
                <button
                  type="button"
                  disabled={healing}
                  onClick={() => void handleSelfHeal()}
                  className="inline-flex items-center gap-1 border border-[#B83B2A] bg-[#B83B2A] px-2 py-0.5 text-[10.5px] font-sans font-medium normal-case tracking-normal text-[#F4F3EE] hover:bg-[#9E3021] disabled:opacity-60 cursor-pointer"
                >
                  <Wrench className={`h-3 w-3 ${healing ? 'animate-spin' : ''}`} />
                  <span>{healing ? (isZh ? '玄工正在热修复…' : 'Healing…') : isZh ? '玄工一键自愈修复' : 'Auto-Heal Code'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setConsoleLogs([])}
                className="hover:text-[var(--ink-primary)] cursor-pointer"
              >
                {isZh ? '清空' : 'Clear'}
              </button>
            </div>
          </div>
          {consoleLogs.length === 0 ? (
            <p className="text-[var(--ink-archive)]">{isZh ? '运行正常，暂无日志或报错。' : 'No console logs or runtime errors.'}</p>
          ) : (
            <div className="space-y-1">
              {consoleLogs.map((entry, idx) => (
                <div
                  key={idx}
                  className={
                    entry.level === 'error'
                      ? 'text-[var(--accent-vermilion)]'
                      : entry.level === 'warn'
                        ? 'text-[#8C6D3F]'
                        : 'text-[var(--ink-primary)]'
                  }
                >
                  [{entry.level}] {entry.text}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
