import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Code2, Copy, Eye, Maximize2, Network, Sparkles, X } from 'lucide-react';

interface MindMapNode {
  label: string;
  children: MindMapNode[];
}

function cleanNodeLabel(raw: string): string {
  return raw
    .replace(/^root\s*/i, '')
    .replace(/^\(\((.+)\)\)$/, '$1')
    .replace(/^\((.+)\)$/, '$1')
    .replace(/^\[(.+)\]$/, '$1')
    .replace(/^\{(.+)\}$/, '$1')
    .replace(/^["'`]|["'`]$/g, '')
    .replace(/^[-*•]\s*/, '')
    .trim();
}

/**
 * Parses indented ```mindmap trees, ```mermaid mindmap blocks, or ```mermaid flowchart/graph blocks
 * into a clean hierarchical MindMapNode tree for crisp museum-grade vector SVG rendering.
 */
export function parseMindMapTree(code: string): MindMapNode | null {
  const rawLines = String(code || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0 && !l.trim().startsWith('%%'));

  if (rawLines.length === 0) return null;

  // Detect mermaid flowchart / graph syntax (`A[Foo] --> B[Bar]`)
  const firstTrim = rawLines[0].trim();
  if (/^(?:flowchart|graph)\s+/i.test(firstTrim)) {
    const labelMap = new Map<string, string>();
    const childrenMap = new Map<string, string[]>();
    const targets = new Set<string>();
    const order: string[] = [];

    const registerNode = (token: string): string => {
      const m = token.trim().match(/^([A-Za-z0-9_]+)\s*(?:\(\(([^)]+)\)\)|\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})?/);
      if (!m) {
        const key = token.trim().slice(0, 32);
        if (!labelMap.has(key)) {
          labelMap.set(key, cleanNodeLabel(token));
          order.push(key);
        }
        return key;
      }
      const id = m[1];
      const lbl = cleanNodeLabel(m[2] || m[3] || m[4] || m[5] || id);
      if (!labelMap.has(id)) order.push(id);
      if (lbl && (lbl !== id || !labelMap.has(id))) {
        labelMap.set(id, lbl);
      }
      return id;
    };

    for (const line of rawLines.slice(1)) {
      const edge = line.match(/(.+?)\s*(?:-->|==>|-.->|---)\s*(?:\|[^|]*\|\s*)?(.+)/);
      if (!edge) continue;
      const fromId = registerNode(edge[1]);
      const toId = registerNode(edge[2]);
      if (!fromId || !toId || fromId === toId) continue;
      targets.add(toId);
      const list = childrenMap.get(fromId) || [];
      if (!list.includes(toId)) list.push(toId);
      childrenMap.set(fromId, list);
    }

    if (order.length === 0) return null;
    const roots = order.filter((id) => !targets.has(id));
    const rootId = roots[0] || order[0];
    const visited = new Set<string>();

    const buildFlowNode = (id: string, depth: number): MindMapNode => {
      visited.add(id);
      const kids = depth >= 3 ? [] : (childrenMap.get(id) || []).filter((c) => !visited.has(c));
      return {
        label: labelMap.get(id) || id,
        children: kids.map((c) => buildFlowNode(c, depth + 1)),
      };
    };

    return buildFlowNode(rootId, 0);
  }

  // Standard indented mindmap (supports both ```mindmap and ```mermaid\nmindmap)
  const lines = /^mindmap\b/i.test(firstTrim) ? rawLines.slice(1) : rawLines;
  if (lines.length === 0) return null;

  const items = lines.map((line) => {
    const expanded = line.replace(/\t/g, '  ');
    const indent = expanded.length - expanded.trimStart().length;
    return { indent, label: cleanNodeLabel(expanded.trim()) };
  }).filter((it) => it.label.length > 0);

  if (items.length === 0) return null;

  const root: MindMapNode = { label: items[0].label, children: [] };
  const stack: Array<{ indent: number; node: MindMapNode }> = [{ indent: items[0].indent, node: root }];

  for (let i = 1; i < items.length; i++) {
    const { indent, label } = items[i];
    const node: MindMapNode = { label, children: [] };
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }
    stack[stack.length - 1].node.children.push(node);
    stack.push({ indent, node });
  }

  // If the user wrote multiple top-level items without a single root, wrap them cleanly
  if (root.children.length === 0 && items.length > 1) {
    return {
      label: items[0].label,
      children: items.slice(1).map((it) => ({ label: it.label, children: [] })),
    };
  }

  return root;
}

function measureTextWidth(text: string, fontSize: number): number {
  let units = 0;
  for (const ch of text) {
    units += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 1.02 : 0.58;
  }
  return Math.max(64, Math.min(240, Math.round(units * fontSize + 28)));
}

function truncateLabel(text: string, maxChars = 18): string {
  const clean = text.trim();
  return clean.length > maxChars ? `${clean.slice(0, maxChars - 1)}…` : clean;
}

interface PlacedNode {
  id: string;
  label: string;
  fullLabel: string;
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  parentX?: number;
  parentY?: number;
  branchIndex: number;
}

function layoutMindMap(root: MindMapNode): { nodes: PlacedNode[]; width: number; height: number } {
  const nodes: PlacedNode[] = [];
  const leafGap = 42;
  const colGap = 54;

  // Flatten deeper than depth 2 gracefully into depth 2 so SVG stays crisp and legible
  const branches = root.children.slice(0, 8).map((b) => {
    const leaves: MindMapNode[] = [];
    for (const c of b.children.slice(0, 8)) {
      leaves.push(c);
      for (const gc of c.children.slice(0, 3)) {
        leaves.push({ label: `${c.label} · ${gc.label}`, children: [] });
      }
    }
    return { label: b.label, leaves: leaves.slice(0, 8) };
  });

  const rootLabel = truncateLabel(root.label, 16);
  const rootW = measureTextWidth(rootLabel, 13.5) + 12;
  const rootH = 40;
  const rootX = 24;

  let maxB1W = 110;
  let maxB2W = 120;
  for (const b of branches) {
    maxB1W = Math.max(maxB1W, measureTextWidth(truncateLabel(b.label, 16), 12.5));
    for (const leaf of b.leaves) {
      maxB2W = Math.max(maxB2W, measureTextWidth(truncateLabel(leaf.label, 20), 11.5));
    }
  }

  const col1X = rootX + rootW + colGap;
  const col2X = col1X + maxB1W + colGap;

  let curY = 28;
  const branchCenters: number[] = [];

  branches.forEach((b, bIdx) => {
    const b1Label = truncateLabel(b.label, 16);
    const b1W = measureTextWidth(b1Label, 12.5);
    const b1H = 34;

    if (b.leaves.length === 0) {
      const cy = curY + b1H / 2;
      branchCenters.push(cy);
      nodes.push({
        id: `b1_${bIdx}`,
        label: b1Label,
        fullLabel: b.label,
        depth: 1,
        x: col1X,
        y: cy - b1H / 2,
        w: b1W,
        h: b1H,
        branchIndex: bIdx,
      });
      curY += b1H + 22;
      return;
    }

    const startY = curY;
    const leafPlaced: PlacedNode[] = [];
    b.leaves.forEach((leaf, lIdx) => {
      const lLabel = truncateLabel(leaf.label, 20);
      const lW = measureTextWidth(lLabel, 11.5);
      const lH = 30;
      const ly = curY;
      leafPlaced.push({
        id: `b2_${bIdx}_${lIdx}`,
        label: lLabel,
        fullLabel: leaf.label,
        depth: 2,
        x: col2X,
        y: ly,
        w: lW,
        h: lH,
        branchIndex: bIdx,
      });
      curY += leafGap;
    });
    const endY = curY - (leafGap - 30);
    const branchCy = (startY + endY) / 2;
    branchCenters.push(branchCy);

    nodes.push({
      id: `b1_${bIdx}`,
      label: b1Label,
      fullLabel: b.label,
      depth: 1,
      x: col1X,
      y: branchCy - b1H / 2,
      w: b1W,
      h: b1H,
      branchIndex: bIdx,
    });

    for (const lp of leafPlaced) {
      lp.parentX = col1X + b1W;
      lp.parentY = branchCy;
      nodes.push(lp);
    }

    curY += 14;
  });

  const totalHeight = Math.max(180, curY + 18);
  const rootCy =
    branchCenters.length > 0
      ? (branchCenters[0] + branchCenters[branchCenters.length - 1]) / 2
      : totalHeight / 2;

  const rootNode: PlacedNode = {
    id: 'root',
    label: rootLabel,
    fullLabel: root.label,
    depth: 0,
    x: rootX,
    y: rootCy - rootH / 2,
    w: rootW,
    h: rootH,
    branchIndex: 0,
  };

  for (const n of nodes) {
    if (n.depth === 1) {
      n.parentX = rootX + rootW;
      n.parentY = rootCy;
    }
  }

  const hasLeaves = branches.some((b) => b.leaves.length > 0);
  const totalWidth = hasLeaves ? col2X + maxB2W + 28 : col1X + maxB1W + 28;

  return { nodes: [rootNode, ...nodes], width: totalWidth, height: totalHeight };
}

const BRANCH_ACCENTS = ['#B83227', '#9A7850', '#4A5D52', '#5A554C', '#8C5B3E', '#62564A'];

export const AtelierMindMapCard: React.FC<{
  code: string;
  unclosed?: boolean;
}> = ({ code, unclosed }) => {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const tree = useMemo(() => parseMindMapTree(code), [code]);
  const layout = useMemo(() => (tree ? layoutMindMap(tree) : null), [tree]);

  if (!tree || !layout) {
    return (
      <div className="atelier-ink-reveal my-4 rounded-2xl border border-[var(--hairline-strong)] bg-[#FAF9F5] p-5 text-[13px] text-[var(--ink-stone)] flex items-center gap-2.5">
        <span className="atelier-vermilion-dot is-active" />
        <span>正在绘制结构导图…</span>
      </div>
    );
  }

  const renderSvg = (isModal = false) => (
    <svg
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      className={isModal ? 'w-full h-auto max-h-[80vh]' : 'w-full h-auto min-w-[520px]'}
      role="img"
      aria-label={tree.label}
    >
      {/* Smooth Cubic Bézier Branches */}
      {layout.nodes
        .filter((n) => n.parentX !== undefined && n.parentY !== undefined)
        .map((n) => {
          const sx = n.parentX!;
          const sy = n.parentY!;
          const tx = n.x;
          const ty = n.y + n.h / 2;
          const midX = (sx + tx) / 2;
          const accent = BRANCH_ACCENTS[n.branchIndex % BRANCH_ACCENTS.length];
          return (
            <path
              key={`edge_${n.id}`}
              d={`M ${sx} ${sy} C ${midX} ${sy}, ${midX} ${ty}, ${tx} ${ty}`}
              fill="none"
              stroke={n.depth === 1 ? accent : 'rgba(20, 20, 19, 0.22)'}
              strokeOpacity={n.depth === 1 ? 0.55 : 0.7}
              strokeWidth={n.depth === 1 ? 1.6 : 1.1}
            />
          );
        })}

      {/* Nodes */}
      {layout.nodes.map((n) => {
        const accent = BRANCH_ACCENTS[n.branchIndex % BRANCH_ACCENTS.length];
        if (n.depth === 0) {
          return (
            <g key={n.id}>
              <title>{n.fullLabel}</title>
              <rect
                x={n.x}
                y={n.y}
                width={n.w}
                height={n.h}
                rx={20}
                fill="#141413"
              />
              <circle cx={n.x + 15} cy={n.y + n.h / 2} r={3.2} fill="#B83227" />
              <text
                x={n.x + n.w / 2 + 5}
                y={n.y + n.h / 2 + 4.5}
                textAnchor="middle"
                fill="#F4F3EE"
                fontSize="13"
                fontWeight="500"
              >
                {n.label}
              </text>
            </g>
          );
        }

        if (n.depth === 1) {
          return (
            <g key={n.id}>
              <title>{n.fullLabel}</title>
              <rect
                x={n.x}
                y={n.y}
                width={n.w}
                height={n.h}
                rx={10}
                fill="#F4F3EE"
                stroke={accent}
                strokeOpacity={0.55}
                strokeWidth={1.1}
              />
              <rect x={n.x} y={n.y + 8} width={3} height={n.h - 16} rx={1.5} fill={accent} />
              <text
                x={n.x + n.w / 2 + 2}
                y={n.y + n.h / 2 + 4}
                textAnchor="middle"
                fill="#141413"
                fontSize="12.5"
                fontWeight="500"
              >
                {n.label}
              </text>
            </g>
          );
        }

        return (
          <g key={n.id}>
            <title>{n.fullLabel}</title>
            <rect
              x={n.x}
              y={n.y}
              width={n.w}
              height={n.h}
              rx={8}
              fill="#FFFFFF"
              stroke="rgba(20, 20, 19, 0.12)"
              strokeWidth={0.9}
            />
            <text
              x={n.x + n.w / 2}
              y={n.y + n.h / 2 + 4}
              textAnchor="middle"
              fill="#44423C"
              fontSize="11.5"
            >
              {n.label}
            </text>
          </g>
        );
      })}
    </svg>
  );

  return (
    <>
      <div className="atelier-ink-reveal my-5 overflow-hidden rounded-2xl border border-[var(--hairline-strong)] bg-[#FAF9F5] shadow-[0_4px_20px_rgba(20,20,19,0.04)]">
        <div className="flex items-center justify-between border-b border-[var(--hairline)] px-4 py-2.5 text-[11.5px]">
          <div className="flex items-center gap-2 text-[var(--ink-primary)] font-medium">
            <Network className="h-3.5 w-3.5 text-[var(--accent-vermilion)]" />
            <span>{tree.label} · 思维导图</span>
            {unclosed && <span className="atelier-vermilion-dot is-active" />}
          </div>
          <div className="flex items-center gap-2 text-[var(--ink-stone)]">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(code);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              }}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[#141413]/[0.05] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              {copied ? <Check className="h-3 w-3 text-[var(--accent-vermilion)]" /> : <Copy className="h-3 w-3" />}
              <span>{copied ? '已复制' : '复制'}</span>
            </button>
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[#141413]/[0.05] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              <Maximize2 className="h-3 w-3" />
              <span>放大</span>
            </button>
          </div>
        </div>
        <div className="overflow-x-auto px-3 py-4">{renderSvg(false)}</div>
      </div>

      {expanded &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[9995] flex items-center justify-center bg-[#141413]/75 p-4 backdrop-blur-sm"
            onClick={() => setExpanded(false)}
          >
            <div
              className="relative w-full max-w-[1040px] max-h-[90vh] overflow-auto rounded-2xl border border-[var(--hairline-strong)] bg-[#FAF9F5] p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-3 flex items-center justify-between border-b border-[var(--hairline)] pb-3">
                <div className="flex items-center gap-2 text-[14px] font-medium text-[#141413]">
                  <Network className="h-4 w-4 text-[#B83227]" />
                  <span>{tree.label} · 结构导图</span>
                </div>
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[#141413]/[0.06] text-[#141413] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {renderSvg(true)}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};

function extractHtmlTitle(code: string, kind: 'html' | 'svg'): string {
  if (kind === 'html') {
    const m = code.match(/<title[^>]*>([^<]{1,48})<\/title>/i);
    if (m && m[1]?.trim()) return m[1].trim();
  }
  return kind === 'svg' ? '矢量视觉封面' : '视觉设计 · 实时交互呈现';
}

/**
 * Renders HTML/SVG visual designs, promotional storyboards, and UI covers DIRECTLY LIVE INLINE
 * instead of dumping a scary wall of raw HTML code in the user's face.
 */
export const InlineVisualShowcaseCard: React.FC<{
  code: string;
  kind: 'html' | 'svg';
  unclosed?: boolean;
  onExpandDrawer: () => void;
}> = ({ code, kind, unclosed, onExpandDrawer }) => {
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);
  const title = useMemo(() => extractHtmlTitle(code, kind), [code, kind]);

  const srcDoc = useMemo(() => {
    if (kind === 'svg') {
      return `<!DOCTYPE html><html><body style="margin:0;background:#F4F3EE;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:16px;box-sizing:border-box;">${code}</body></html>`;
    }
    return code;
  }, [code, kind]);

  // While streaming raw HTML, show an ultra-clean breathing design card instead of flashing broken tags
  if (unclosed) {
    return (
      <div className="atelier-ink-reveal my-5 overflow-hidden rounded-2xl border border-[var(--hairline-strong)] bg-[#FAF9F5] p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5 text-[13.5px] font-medium text-[var(--ink-primary)]">
            <span className="atelier-vermilion-dot is-active" />
            <span>正在设计并渲染视觉封面与交互呈现…</span>
          </div>
          <Sparkles className="h-4 w-4 text-[#B7926A] animate-pulse" />
        </div>
        <div className="mt-4 h-1 w-full overflow-hidden rounded-full bg-[#141413]/[0.06]">
          <div className="h-full w-2/3 rounded-full bg-[#141413]/35 animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="atelier-ink-reveal my-5 overflow-hidden rounded-2xl border border-[var(--hairline-strong)] bg-[#FAF9F5] shadow-[0_8px_28px_rgba(20,20,19,0.06)]">
      <div className="flex items-center justify-between border-b border-[var(--hairline)] px-4 py-2.5 text-[11.5px]">
        <div className="flex items-center gap-2 min-w-0 font-medium text-[var(--ink-primary)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-vermilion)] shrink-0" />
          <span className="truncate">{title}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 text-[var(--ink-stone)]">
          <button
            type="button"
            onClick={() => setShowSource((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[#141413]/[0.05] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          >
            {showSource ? <Eye className="h-3 w-3" /> : <Code2 className="h-3 w-3" />}
            <span>{showSource ? '看画面' : '源码'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(code);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            }}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[#141413]/[0.05] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          >
            {copied ? <Check className="h-3 w-3 text-[var(--accent-vermilion)]" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
          <button
            type="button"
            onClick={onExpandDrawer}
            className="inline-flex items-center gap-1 rounded-md bg-[#141413] px-2.5 py-1 text-[#F4F3EE] hover:bg-[#2A2926] transition-colors cursor-pointer"
          >
            <Maximize2 className="h-3 w-3" />
            <span>全屏展开</span>
          </button>
        </div>
      </div>

      {showSource ? (
        <pre className="max-h-[420px] overflow-auto bg-[#161615] p-4 font-mono text-[12px] leading-6 text-[#EAE8E1]">
          <code>{code}</code>
        </pre>
      ) : (
        <iframe
          title={title}
          srcDoc={srcDoc}
          sandbox="allow-scripts allow-forms allow-modals"
          className="block w-full h-[420px] sm:h-[460px] bg-[#FAF9F5] border-0"
        />
      )}
    </div>
  );
};
