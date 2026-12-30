import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Bookmark,
  Check,
  Code2,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  Gamepad2,
  History,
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
import { highlightCodeBody, renderLatexInlineNodes } from './richTextHelpers.tsx';
import { saveArtifactCreation } from './creationsStore.ts';

export type ArtifactKind = 'html' | 'svg' | 'react' | 'mermaid' | 'code' | 'markdown';

export interface ArtifactItem {
  id: string;
  title: string;
  kind: ArtifactKind;
  language: string;
  content: string;
  isStreaming?: boolean;
}

interface ArtifactVersionSnapshot {
  version: number;
  content: string;
  savedAt: string;
  label?: string;
}

interface ArtifactCanvasProps {
  lang: Language;
  artifacts: ArtifactItem[];
  activeId: string | null;
  onSelectArtifact: (id: string) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onClose?: () => void;
  isStreaming?: boolean;
  onIterateArtifact?: (instruction: string, artifact: ArtifactItem, currentCode: string) => void;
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
  try { window.localStorage.getItem('__t'); } catch(e) {
    var __mem = Object.create(null);
    var __store = {
      getItem: function(k){ return Object.prototype.hasOwnProperty.call(__mem, k) ? __mem[k] : null; },
      setItem: function(k, v){ __mem[String(k)] = String(v); },
      removeItem: function(k){ delete __mem[String(k)]; },
      clear: function(){ __mem = Object.create(null); },
      key: function(i){ return Object.keys(__mem)[i] || null; },
      get length(){ return Object.keys(__mem).length; }
    };
    try { Object.defineProperty(window, 'localStorage', { value: __store, configurable: true }); } catch(_) {}
    try { Object.defineProperty(window, 'sessionStorage', { value: __store, configurable: true }); } catch(_) {}
  }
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
  html, body { margin: 0; padding: 0; background: #0C0B0A; color: #F0EAE0; font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; min-height: 100%; }
  #__err { display:none; margin:16px; padding:12px 14px; border:1px solid rgba(200,75,49,0.4); background:rgba(200,75,49,0.12); color:#E68A73; font-family:ui-monospace,monospace; font-size:12px; white-space:pre-wrap; }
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
  html, body { margin:0; padding:24px; background:#0C0B0A; color:#F0EAE0; font-family:"Plus Jakarta Sans",-apple-system,"PingFang SC",sans-serif; min-height:100vh; display:flex; align-items:center; justify-content:center; }
  #diagram { max-width:100%; overflow:auto; }
  #diagram svg { max-width:100%; height:auto; }
  #err { display:none; padding:12px 14px; border:1px solid rgba(200,75,49,0.4); background:rgba(200,75,49,0.12); color:#E68A73; font-family:ui-monospace,monospace; font-size:12px; white-space:pre-wrap; }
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
      primaryColor: '#1B1815',
      primaryTextColor: '#F0EAE0',
      primaryBorderColor: '#C9A46B',
      lineColor: '#A1988C',
      secondaryColor: '#141210',
      tertiaryColor: '#0C0B0A',
      background: '#0C0B0A',
      mainBkg: '#141210',
      nodeBorder: '#C9A46B',
      clusterBkg: '#1B1815',
      clusterBorder: 'rgba(201,164,107,0.35)',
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
  html, body { margin:0; padding:20px; background:#0C0B0A; color:#F0EAE0; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:13px; line-height:1.65; }
  .hd { font-size:11px; letter-spacing:0.14em; text-transform:uppercase; color:#A1988C; border-bottom:1px solid rgba(240,234,224,0.12); padding-bottom:8px; margin-bottom:14px; }
  .line { padding:4px 0; border-bottom:1px solid rgba(240,234,224,0.06); white-space:pre-wrap; word-break:break-word; }
  .warn { color:#C9A46B; }
  .err { color:#C84B31; }
  .empty { color:#6D665D; font-style:italic; }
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
  body { margin:0; padding:28px; background:#0C0B0A; color:#F0EAE0; font-family:"Plus Jakarta Sans",-apple-system,"PingFang SC",sans-serif; }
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
  html,body { margin:0; padding:24px; background:#0C0B0A; display:flex; align-items:center; justify-content:center; min-height:100vh; box-sizing:border-box; }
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
  body { margin: 0; padding: 20px; font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; color: #F0EAE0; background: #0C0B0A; }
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
  body { max-width: 780px; margin: 48px auto; padding: 0 24px; font-family: "Noto Serif SC", Georgia, serif; line-height: 1.85; color: #F0EAE0; background: #0C0B0A; }
  h1, h2, h3, h4 { color: #F0EAE0; font-weight: 500; margin-top: 1.5em; }
  pre { background: #141210; color: #EDE7DC; padding: 14px 16px; overflow: auto; font-size: 13px; border: 1px solid rgba(240,234,224,0.12); }
  blockquote { border-left: 2px solid #C9A46B; margin: 16px 0; padding: 6px 14px; color: #A1988C; }
</style>
</head>
<body>${htmlParts.join('\n')}</body>
</html>`;
}

function renderArtifactInline(line: string, keyPrefix: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex =
    /(`[^`\n]+`)|(\$(?!\s)([^$\n]+?)(?<!\s)\$|\\\((.+?)\\\))|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\*[^*\s\n][^*\n]*\*)|(\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))|(https?:\/\/[^\s<>()]+(?<![.,!?;:)\]]))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let partIdx = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }
    const [
      full,
      inlineCode,
      mathWrap,
      dollarMath,
      parenMath,
      boldText,
      strikeText,
      italicText,
      mdLink,
      linkLabel,
      linkUrl,
      bareUrl,
    ] = match;
    const k = `${keyPrefix}-${partIdx++}`;

    if (inlineCode) {
      tokens.push(
        <code
          key={k}
          className="rounded border border-[var(--hairline)] bg-[var(--bg-console)] px-1.5 py-0.5 font-mono text-[0.86em] text-[var(--ink-primary)]"
        >
          {inlineCode.slice(1, -1)}
        </code>
      );
    } else if (mathWrap) {
      const expr = dollarMath || parenMath || '';
      tokens.push(
        <span key={k} className="mx-0.5 inline-block font-serif italic text-[1.03em] text-[var(--ink-primary)]">
          {renderLatexInlineNodes(expr, k)}
        </span>
      );
    } else if (boldText) {
      tokens.push(
        <strong key={k} className="font-semibold text-[var(--ink-primary)]">
          {renderArtifactInline(boldText.slice(2, -2), `${k}-b`)}
        </strong>
      );
    } else if (strikeText) {
      tokens.push(
        <del key={k} className="opacity-65">
          {strikeText.slice(2, -2)}
        </del>
      );
    } else if (italicText) {
      tokens.push(
        <em key={k} className="italic">
          {italicText.slice(1, -1)}
        </em>
      );
    } else if (mdLink && linkUrl) {
      tokens.push(
        <a
          key={k}
          href={linkUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-baseline gap-0.5 font-medium text-[var(--accent-brass)] underline decoration-[var(--accent-brass)]/40 underline-offset-2 hover:decoration-[var(--accent-brass)]"
        >
          <span>{linkLabel}</span>
          <ExternalLink className="inline h-3 w-3 shrink-0 translate-y-[1px] opacity-70" />
        </a>
      );
    } else if (bareUrl) {
      tokens.push(
        <a
          key={k}
          href={bareUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all text-[var(--accent-brass)] underline decoration-[var(--accent-brass)]/40 underline-offset-2 hover:decoration-[var(--accent-brass)]"
        >
          {bareUrl}
        </a>
      );
    } else {
      tokens.push(full);
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push(line.slice(lastIndex));
  }
  return tokens;
}

function isMdTableSep(line: string): boolean {
  const s = line.trim();
  return s.includes('|') && s.includes('-') && /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(s);
}

function splitMdTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

const MarkdownArtifactRenderer: React.FC<{ content: string }> = ({ content }) => {
  const blocks = useMemo(() => {
    const normalized = content.replace(/\r\n/g, '\n');
    const segments: Array<{ type: 'text' | 'code'; content: string; lang?: string }> = [];
    const fenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)(```|$)/g;
    let cursor = 0;
    let match: RegExpExecArray | null;
    while ((match = fenceRe.exec(normalized)) !== null) {
      if (match.index > cursor) {
        segments.push({ type: 'text', content: normalized.slice(cursor, match.index) });
      }
      segments.push({ type: 'code', lang: match[1] || 'text', content: match[2] });
      cursor = fenceRe.lastIndex;
    }
    if (cursor < normalized.length) {
      segments.push({ type: 'text', content: normalized.slice(cursor) });
    }
    return segments;
  }, [content]);

  const renderTextChunk = (raw: string, chunkIdx: number) => {
    const lines = raw.split('\n');
    const nodes: React.ReactNode[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) {
        i += 1;
        continue;
      }

      // Display math block: $$...$$ or \[...\]
      if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
        const isBracket = trimmed.startsWith('\\[');
        const endTok = isBracket ? '\\]' : '$$';
        let expr = trimmed.slice(2);
        if (expr.endsWith(endTok) && expr.length >= 2) {
          expr = expr.slice(0, -2).trim();
          i += 1;
        } else {
          const mathLines: string[] = [expr];
          i += 1;
          while (i < lines.length) {
            const cur = lines[i].trim();
            if (cur.endsWith(endTok)) {
              mathLines.push(cur.slice(0, -2));
              i += 1;
              break;
            }
            mathLines.push(lines[i]);
            i += 1;
          }
          expr = mathLines.join(' ').trim();
        }
        nodes.push(
          <div
            key={`m-${chunkIdx}-${i}`}
            className="my-3 overflow-x-auto rounded-[10px] border border-[var(--hairline)] bg-[var(--bg-elevated)] px-4 py-3 text-center font-serif italic text-[16px] text-[var(--ink-primary)]"
          >
            {renderLatexInlineNodes(expr, `am-${chunkIdx}-${i}`)}
          </div>
        );
        continue;
      }

      // Horizontal rule
      if (/^([-*_])\1{2,}$/.test(trimmed)) {
        nodes.push(<hr key={`hr-${chunkIdx}-${i}`} className="my-4 border-[var(--hairline)]" />);
        i += 1;
        continue;
      }

      // GFM Table
      if (trimmed.includes('|') && i + 1 < lines.length && isMdTableSep(lines[i + 1])) {
        const headers = splitMdTableRow(trimmed);
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
          rows.push(splitMdTableRow(lines[i]));
          i += 1;
        }
        nodes.push(
          <div
            key={`tbl-${chunkIdx}-${i}`}
            className="my-3 overflow-x-auto rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]"
          >
            <table className="w-full border-collapse text-left text-[13px] leading-relaxed">
              <thead className="border-b border-[var(--hairline)] bg-[var(--bg-console)]">
                <tr>
                  {headers.map((h, hIdx) => (
                    <th key={hIdx} className="px-3.5 py-2 font-medium text-[var(--ink-primary)] whitespace-nowrap">
                      {renderArtifactInline(h, `ath-${chunkIdx}-${i}-${hIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--hairline)]">
                {rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-[var(--bg-console)]/60">
                    {headers.map((_, cIdx) => (
                      <td key={cIdx} className="px-3.5 py-2 text-[var(--ink-primary)]/90 align-top">
                        {renderArtifactInline(row[cIdx] || '', `atd-${chunkIdx}-${i}-${rIdx}-${cIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }

      // Headings
      const heading = trimmed.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        const level = heading[1].length;
        nodes.push(
          <h3
            key={`h-${chunkIdx}-${i}`}
            className={`atelier-serif-zh font-semibold text-[var(--ink-primary)] ${
              level === 1
                ? 'border-b border-[var(--hairline)] pb-2 pt-2 text-[20px]'
                : level === 2
                  ? 'pt-3 text-[17px]'
                  : 'pt-2 text-[15px]'
            }`}
          >
            {renderArtifactInline(heading[2], `ah-${chunkIdx}-${i}`)}
          </h3>
        );
        i += 1;
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(trimmed)) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        nodes.push(
          <blockquote
            key={`bq-${chunkIdx}-${i}`}
            className="my-2.5 border-l-2 border-[var(--accent-brass)]/75 bg-[var(--bg-elevated)] px-3.5 py-2 text-[13.5px] text-[var(--ink-stone)]"
          >
            {quoteLines.map((ql, qi) => (
              <p key={qi} className={qi > 0 ? 'mt-1' : ''}>
                {renderArtifactInline(ql, `abq-${chunkIdx}-${i}-${qi}`)}
              </p>
            ))}
          </blockquote>
        );
        continue;
      }

      // Unordered list
      if (/^[-*+•]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*+•]\s+/.test(lines[i])) {
          items.push(lines[i].trim().replace(/^[-*+•]\s+/, ''));
          i += 1;
        }
        nodes.push(
          <ul key={`ul-${chunkIdx}-${i}`} className="my-2 space-y-1.5 pl-1">
            {items.map((it, ii) => (
              <li key={ii} className="flex gap-2.5">
                <span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-brass)]" />
                <span className="min-w-0 flex-1">{renderArtifactInline(it, `aul-${chunkIdx}-${i}-${ii}`)}</span>
              </li>
            ))}
          </ul>
        );
        continue;
      }

      // Ordered list
      if (/^\d+[.)]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
          i += 1;
        }
        nodes.push(
          <ol key={`ol-${chunkIdx}-${i}`} className="my-2 space-y-1.5 pl-0.5">
            {items.map((it, ii) => (
              <li key={ii} className="flex gap-2.5">
                <span className="atelier-mono mt-[3px] shrink-0 text-[11px] text-[var(--accent-brass)]">
                  {String(ii + 1).padStart(2, '0')}
                </span>
                <span className="min-w-0 flex-1">{renderArtifactInline(it, `aol-${chunkIdx}-${i}-${ii}`)}</span>
              </li>
            ))}
          </ol>
        );
        continue;
      }

      // Paragraph
      nodes.push(
        <p key={`p-${chunkIdx}-${i}`} className="whitespace-pre-wrap break-words">
          {renderArtifactInline(line, `ap-${chunkIdx}-${i}`)}
        </p>
      );
      i += 1;
    }
    return nodes;
  };

  return (
    <div className="space-y-3 p-6 text-[14.5px] leading-[1.85] text-[var(--ink-primary)]">
      {blocks.map((seg, idx) =>
        seg.type === 'code' ? (
          <div key={idx} className="my-3 overflow-hidden rounded-[10px] border border-[var(--hairline-strong)] bg-[#141210]">
            <div className="border-b border-[rgba(240,234,224,0.09)] bg-[#1B1815] px-3.5 py-1.5 atelier-mono text-[10px] uppercase tracking-[0.12em] text-[#A1988C]">
              {seg.lang || 'code'}
            </div>
            <pre className="overflow-x-auto p-3.5 font-mono text-[12px] leading-[1.65] text-[#EDE7DC]">
              <code>{highlightCodeBody(seg.content, seg.lang || '')}</code>
            </pre>
          </div>
        ) : (
          <React.Fragment key={idx}>{renderTextChunk(seg.content, idx)}</React.Fragment>
        )
      )}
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
  isStreaming: externalStreaming = false,
  onIterateArtifact,
}) => {
  const isZh = lang === 'zh';
  const active = artifacts.find((a) => a.id === activeId) || artifacts[0] || null;
  const canVisualPreview = canPreviewArtifact(active);
  const isFrameArtifact = Boolean(active && canVisualPreview && active.kind !== 'markdown');
  const activeIsStreaming = Boolean(active?.isStreaming || externalStreaming);

  const [tab, setTab] = useState<'preview' | 'split' | 'code'>(canVisualPreview ? 'preview' : 'code');
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [reloadTick, setReloadTick] = useState(0);
  const [copied, setCopied] = useState(false);
  const [draftCode, setDraftCode] = useState<string>(active?.content || '');
  const [liveCode, setLiveCode] = useState<string>(active?.content || '');
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [savedToArcade, setSavedToArcade] = useState(false);
  const previewIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [healing, setHealing] = useState(false);
  const [healDiagnosis, setHealDiagnosis] = useState<string | null>(null);
  const [versionHistory, setVersionHistory] = useState<Record<string, ArtifactVersionSnapshot[]>>({});
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [iterateInput, setIterateInput] = useState('');

  const prevArtifactIdRef = useRef<string | null>(null);
  const wasStreamingRef = useRef<boolean>(false);
  const lastLiveSyncAtRef = useRef<number>(0);

  // Sync draftCode immediately, but THROTTLE/DEBOUNCE iframe liveCode (~850ms) during streaming
  // to completely eliminate CDN/iframe reload thrashing on every token!
  useEffect(() => {
    if (!active) return;
    const isNewArtifact = prevArtifactIdRef.current !== active.id;
    const justSettled = wasStreamingRef.current && !activeIsStreaming;
    prevArtifactIdRef.current = active.id;
    wasStreamingRef.current = activeIsStreaming;

    setDraftCode(active.content);

    if (isNewArtifact) {
      setLiveCode(active.content);
      setConsoleLogs([]);
      setSelectedVersion(null);
      lastLiveSyncAtRef.current = Date.now();
      return;
    }

    if (!activeIsStreaming || justSettled) {
      setLiveCode(active.content);
      lastLiveSyncAtRef.current = Date.now();
      return;
    }

    // While actively streaming: throttle/debounce iframe srcDoc updates to ~850ms
    const elapsed = Date.now() - lastLiveSyncAtRef.current;
    const delay = elapsed >= 850 ? 120 : 850 - elapsed;
    const timer = window.setTimeout(() => {
      setLiveCode(active.content);
      lastLiveSyncAtRef.current = Date.now();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [active?.id, active?.content, activeIsStreaming]);

  // Record version snapshots automatically whenever settled artifact content changes
  useEffect(() => {
    if (!active || activeIsStreaming || !active.content.trim()) return;
    setVersionHistory((prev) => {
      const list = prev[active.id] || [];
      if (list.length > 0 && list[list.length - 1].content === active.content) {
        return prev;
      }
      const nextVer = list.length + 1;
      const snap: ArtifactVersionSnapshot = {
        version: nextVer,
        content: active.content,
        savedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      return {
        ...prev,
        [active.id]: [...list, snap].slice(-12),
      };
    });
  }, [active?.id, active?.content, activeIsStreaming]);

  // Fix stale tab bug: auto-switch to preview when selecting a previewable artifact
  useEffect(() => {
    if (!active) return;
    setTab(canPreviewArtifact(active) ? 'preview' : 'code');
  }, [active?.id, active?.kind, active?.language]);

  // Debounced hot-preview when user edits source code directly inside ArtifactCanvas (only when not streaming)
  useEffect(() => {
    if (!active || activeIsStreaming || draftCode === liveCode) return;
    const timer = window.setTimeout(() => {
      setLiveCode(draftCode);
      setConsoleLogs([]);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [draftCode, liveCode, active, activeIsStreaming]);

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
        const fixed = data.fixedCode;
        setDraftCode(fixed);
        setLiveCode(fixed);
        setConsoleLogs([]);
        setReloadTick((n) => n + 1);
        setVersionHistory((prev) => {
          const list = prev[active.id] || [];
          const nextVer = list.length + 1;
          return {
            ...prev,
            [active.id]: [
              ...list,
              {
                version: nextVer,
                content: fixed,
                savedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                label: isZh ? '自愈' : 'Healed',
              },
            ].slice(-12),
          };
        });
        setSelectedVersion(null);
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
          ? 'h-[680px] max-h-full w-[390px] max-w-full border border-[var(--hairline-strong)] bg-[var(--bg-paper)] shadow-[0_14px_38px_rgba(0,0,0,0.32)]'
          : viewport === 'tablet'
            ? 'h-[760px] max-h-full w-[768px] max-w-full border border-[var(--hairline-strong)] bg-[var(--bg-paper)] shadow-[0_14px_38px_rgba(0,0,0,0.32)]'
            : 'h-full min-h-[420px] w-full border-0 bg-[var(--bg-paper)]';

      return (
        <div
          className={`h-full w-full overflow-auto ${
            viewport !== 'desktop' ? 'flex items-start justify-center p-5 bg-[var(--bg-console)]' : ''
          }`}
        >
          <iframe
            ref={previewIframeRef}
            key={`${active.id}_${reloadTick}`}
            srcDoc={srcDoc}
            title={active.title}
            sandbox="allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock"
            onLoad={() => {
              try {
                previewIframeRef.current?.contentWindow?.focus();
              } catch {}
            }}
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
    <div className="flex h-full flex-col bg-[#141210] text-[#EDE7DC]">
      <div className="flex items-center justify-between border-b border-[rgba(240,234,224,0.09)] bg-[#1B1815] px-3.5 py-1.5 text-[10.5px] text-[#A1988C]">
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
            className="inline-flex items-center gap-1 text-[#C9A46B] hover:text-[#DFBE8A] cursor-pointer"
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
        className="min-h-0 flex-1 w-full resize-none bg-transparent p-4 font-mono text-[12.5px] leading-[1.68] text-[#EDE7DC] focus:outline-none"
      />
    </div>
  );

  return (
    <div className="flex h-full flex-col bg-[var(--bg-paper)] text-[var(--ink-primary)]">
      {/* Archival Hairline Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[var(--bg-elevated)] px-3.5 py-2.5">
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
            <div className="mr-1 flex items-center rounded-full border border-[var(--hairline-strong)] bg-[var(--bg-paper)] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setTab('preview')}
                className={`inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] whitespace-nowrap transition-colors cursor-pointer ${
                  effectiveTab === 'preview'
                    ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] font-medium'
                    : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Eye className="h-3 w-3 shrink-0" />
                <span>{isZh ? '游玩' : 'Play'}</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('split')}
                className={`hidden sm:inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] whitespace-nowrap transition-colors cursor-pointer ${
                  effectiveTab === 'split'
                    ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] font-medium'
                    : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                }`}
                title={isZh ? '左编右看' : 'Split view'}
              >
                <Columns2 className="h-3 w-3 shrink-0" />
                <span>{isZh ? '分屏' : 'Split'}</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('code')}
                className={`inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] whitespace-nowrap transition-colors cursor-pointer ${
                  effectiveTab === 'code'
                    ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] font-medium'
                    : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Code2 className="h-3 w-3 shrink-0" />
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
                    ? 'bg-[var(--bg-console)] text-[var(--ink-primary)]'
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
                    ? 'bg-[var(--bg-console)] text-[var(--ink-primary)]'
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
                    ? 'bg-[var(--bg-console)] text-[var(--ink-primary)]'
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
              onClick={() => {
                saveArtifactCreation({ ...active, content: draftCode }, 'game');
                setSavedToArcade(true);
                window.setTimeout(() => setSavedToArcade(false), 1800);
              }}
              className={`inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                savedToArcade
                  ? 'border-[var(--accent-brass)] bg-[var(--accent-brass)] text-[var(--i2-on-brand)]'
                  : 'border-[var(--accent-brass)]/45 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] hover:bg-[var(--accent-brass)] hover:text-[var(--i2-on-brand)]'
              }`}
              title={isZh ? '永久保存到我的造物游乐场，随时打开玩' : 'Save to My Playable Arcade'}
            >
              {savedToArcade ? <Check className="h-3 w-3 shrink-0" /> : <Bookmark className="h-3 w-3 shrink-0" />}
              <span>{savedToArcade ? (isZh ? '已收藏' : 'Saved') : isZh ? '收藏' : 'Save'}</span>
            </button>
          )}

          {isFrameArtifact && (
            <button
              type="button"
              onClick={() => {
                try {
                  previewIframeRef.current?.focus();
                  previewIframeRef.current?.contentWindow?.focus();
                } catch {}
              }}
              className="hidden sm:inline-flex h-7 items-center gap-1 rounded-full border border-[var(--hairline-strong)] px-2.5 text-[11px] whitespace-nowrap shrink-0 text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
              title={isZh ? '聚焦键盘操控游戏' : 'Focus keyboard controls'}
            >
              <Gamepad2 className="h-3.5 w-3.5 shrink-0" />
              <span>{isZh ? '聚焦' : 'Focus'}</span>
            </button>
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
                setLiveCode(draftCode);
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

      {/* Multi-Artifact Tab Strip + Version History Switcher */}
      {(artifacts.length > 1 || (versionHistory[active.id]?.length || 0) > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[var(--bg-paper)] px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
            {artifacts.length > 1 &&
              artifacts.map((art) => (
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

          {(() => {
            const versions = versionHistory[active.id] || [];
            if (versions.length === 0) return null;
            const currentVer = selectedVersion ?? versions[versions.length - 1].version;
            return (
              <div className="flex shrink-0 items-center gap-1 text-[10.5px]">
                <History className="h-3 w-3 text-[var(--ink-archive)]" />
                {versions.map((snap) => {
                  const isCurrent = snap.version === currentVer;
                  return (
                    <button
                      key={snap.version}
                      type="button"
                      onClick={() => {
                        setSelectedVersion(snap.version);
                        setDraftCode(snap.content);
                        setLiveCode(snap.content);
                        setConsoleLogs([]);
                        setReloadTick((n) => n + 1);
                      }}
                      title={`${isZh ? '版本' : 'Version'} v${snap.version} · ${snap.savedAt}${snap.label ? ` (${snap.label})` : ''}`}
                      className={`atelier-mono rounded px-1.5 py-0.5 transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] font-medium'
                          : 'border border-[var(--hairline)] text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      v{snap.version}
                    </button>
                  );
                })}
                {isModified && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextVer = versions.length + 1;
                      setVersionHistory((prev) => ({
                        ...prev,
                        [active.id]: [
                          ...(prev[active.id] || []),
                          {
                            version: nextVer,
                            content: draftCode,
                            savedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                            label: isZh ? '手动快照' : 'Snapshot',
                          },
                        ].slice(-12),
                      }));
                      setSelectedVersion(nextVer);
                    }}
                    className="ml-0.5 rounded border border-[var(--hairline-strong)] px-1.5 py-0.5 text-[10px] text-[var(--ink-primary)] hover:bg-[var(--bg-console)] cursor-pointer"
                    title={isZh ? '保存当前修改为新版本' : 'Save current edit as new version'}
                  >
                    + v{versions.length + 1}
                  </button>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Streaming Throttle Indicator */}
      {activeIsStreaming && isFrameArtifact && (
        <div className="flex items-center justify-between border-b border-[var(--hairline)] bg-[var(--bg-elevated)] px-3.5 py-1 text-[10.5px] text-[var(--ink-stone)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="atelier-vermilion-dot is-active" />
            <span>
              {isZh
                ? '正在流式生成代码 · 预览已启用平滑防抖刷新'
                : 'Streaming code · Smooth throttled live preview active'}
            </span>
          </span>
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
        <div className="flex items-center justify-between gap-2 border-t border-[var(--hairline)] bg-[var(--bg-elevated)] px-3.5 py-1.5 text-[11px] text-[var(--ink-primary)]">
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
        <div className="max-h-40 overflow-y-auto border-t border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-[11.5px] font-mono">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] text-[var(--ink-archive)] uppercase tracking-[0.12em]">
            <span>{isZh ? '运行控制台' : 'RUNTIME CONSOLE'}</span>
            <div className="flex items-center gap-2">
              {errorCount > 0 && (
                <button
                  type="button"
                  disabled={healing}
                  onClick={() => void handleSelfHeal()}
                  className="inline-flex items-center gap-1 border border-[var(--accent-vermilion)] bg-[var(--accent-vermilion)] px-2 py-0.5 text-[10.5px] font-sans font-medium normal-case tracking-normal text-[var(--ink-primary)] hover:opacity-90 disabled:opacity-60 cursor-pointer"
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
                        ? 'text-[var(--accent-brass)]'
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

      {/* Ask AI to Iterate Bar */}
      {onIterateArtifact && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const q = iterateInput.trim();
            if (!q || activeIsStreaming) return;
            setIterateInput('');
            onIterateArtifact(q, active, draftCode);
          }}
          className="flex shrink-0 items-center gap-2 border-t border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-3 py-2"
        >
          <Code2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brass)]" />
          <input
            type="text"
            value={iterateInput}
            onChange={(e) => setIterateInput(e.target.value)}
            disabled={activeIsStreaming}
            placeholder={
              isZh
                ? '让 AI 继续优化此作品…（如：增加交互、优化配色或修复细节）'
                : 'Ask AI to iterate on this artifact…'
            }
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!iterateInput.trim() || activeIsStreaming}
            aria-label={isZh ? '发送优化指令' : 'Send iteration instruction'}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-brass)] text-[var(--i2-on-brand)] transition hover:bg-[var(--accent-brass-hover)] disabled:opacity-25 cursor-pointer"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
        </form>
      )}
    </div>
  );
};
