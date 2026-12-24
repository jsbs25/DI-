import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Compass, RefreshCw } from 'lucide-react';
import { apiUrl } from '../../apiBase.ts';

interface GraphNode {
  id: string;
  category: string;
  summary: string;
  importance: number;
  confidence: number;
  degree: number;
}

interface GraphEdge {
  source: string;
  target: string;
  weight: number;
  relation: 'shared_concept' | 'conflict';
  reason?: string;
}

interface GraphConflict {
  id: string;
  nodeAId: string;
  nodeBId: string;
  summaryA: string;
  summaryB: string;
  reasonZh: string;
}

interface CognitiveMemoryGraphProps {
  isZh: boolean;
  profileKey: string;
  refreshTick?: number;
  onAskAboutMemory?: (prompt: string) => void;
}

const CAT_LABELS_ZH: Record<string, string> = {
  preference: '偏好',
  project: '项目',
  goal: '目标',
  decision: '决策',
  fact: '事实',
  habit: '习惯',
};

const CAT_COLORS: Record<string, string> = {
  preference: '#141413',
  project: '#B83B2A',
  goal: '#2F4858',
  decision: '#6E4C2E',
  fact: '#5C5A54',
  habit: '#3D5A45',
};

export const CognitiveMemoryGraph: React.FC<CognitiveMemoryGraphProps> = ({
  isZh,
  profileKey,
  refreshTick = 0,
  onAskAboutMemory,
}) => {
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [conflicts, setConflicts] = useState<GraphConflict[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const loadGraph = useCallback(async () => {
    setLoading(true);
    try {
      const token = typeof window !== 'undefined' ? window.localStorage.getItem('earth_one_token') : null;
      const res = await fetch(apiUrl(`/api/ai/memory/graph?profileKey=${encodeURIComponent(profileKey)}`), {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok) {
        setNodes(Array.isArray(data.nodes) ? data.nodes : []);
        setEdges(Array.isArray(data.edges) ? data.edges : []);
        setConflicts(Array.isArray(data.conflicts) ? data.conflicts : []);
      }
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false);
    }
  }, [profileKey]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph, refreshTick]);

  // Deterministic archival circular-orbital layout grouped by category (zero jitter, crisp SVG)
  const positioned = useMemo(() => {
    const W = 540;
    const H = 380;
    const cx = W / 2;
    const cy = H / 2;
    const cats = Array.from(new Set(nodes.map((n) => n.category)));
    const map = new Map<string, { x: number; y: number; r: number; node: GraphNode }>();

    nodes.forEach((node, idx) => {
      const catIdx = Math.max(0, cats.indexOf(node.category));
      const sameCat = nodes.filter((n) => n.category === node.category);
      const localIdx = sameCat.findIndex((n) => n.id === node.id);
      const sectorSpan = (Math.PI * 2) / Math.max(1, cats.length);
      const baseAngle = catIdx * sectorSpan - Math.PI / 2;
      const jitterAngle =
        sameCat.length <= 1 ? 0 : ((localIdx / Math.max(1, sameCat.length - 1)) - 0.5) * Math.min(0.85, sectorSpan * 0.72);
      const angle = baseAngle + jitterAngle;
      const ring = 74 + ((idx % 3) * 34) + Math.min(28, (10 - node.importance) * 3);
      const x = Math.max(36, Math.min(W - 36, cx + Math.cos(angle) * ring * 1.18));
      const y = Math.max(36, Math.min(H - 36, cy + Math.sin(angle) * ring * 0.88));
      const r = 6 + Math.min(7, Math.round(node.importance * 0.55) + Math.min(3, node.degree));
      map.set(node.id, { x, y, r, node });
    });

    return { W, H, map };
  }, [nodes]);

  const selectedNode = useMemo(
    () => (selectedId ? nodes.find((n) => n.id === selectedId) || null : null),
    [nodes, selectedId],
  );

  return (
    <div className="flex h-full flex-col bg-[#F4F3EE] text-[#141413]">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#DCD9CF] bg-[#F8F7F3] px-4 py-2.5">
        <div>
          <div className="flex items-center gap-1.5 text-[12.5px] font-medium">
            <Compass className="h-3.5 w-3.5 text-[#B83B2A]" />
            <span>{isZh ? '水墨认知记忆星图' : 'Cognitive Memory Star-Map'}</span>
          </div>
          <p className="mt-0.5 text-[10.5px] text-[#8A867E]">
            {isZh
              ? `${nodes.length} 个记忆节点 · ${edges.length} 条语义联想 · ${conflicts.length} 处冲突提醒`
              : `${nodes.length} memory nodes · ${edges.length} semantic links · ${conflicts.length} conflicts`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadGraph()}
          className="flex items-center gap-1 border border-[#DCD9CF] px-2.5 py-1 text-[11px] text-[#5C5A54] hover:border-[#141413] hover:text-[#141413] cursor-pointer"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          <span>{isZh ? '刷新' : 'Sync'}</span>
        </button>
      </div>

      {/* Conflict Alert Strip */}
      {conflicts.length > 0 && (
        <div className="border-b border-[#B83B2A]/30 bg-[#B83B2A]/6 px-4 py-2.5">
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#B83B2A]">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>{isZh ? `检测到 ${conflicts.length} 处潜在目标/决策冲突` : `${conflicts.length} potential goal/decision conflicts`}</span>
          </div>
          <div className="mt-1.5 space-y-1.5">
            {conflicts.slice(0, 2).map((cf) => (
              <div key={cf.id} className="border border-[#B83B2A]/25 bg-[#F8F7F3] p-2 text-[11px] text-[#141413]">
                <p className="text-[#5C5A54]">{cf.reasonZh}</p>
                <p className="mt-1 truncate">① {cf.summaryA}</p>
                <p className="truncate">② {cf.summaryB}</p>
                {onAskAboutMemory && (
                  <button
                    type="button"
                    onClick={() =>
                      onAskAboutMemory(
                        isZh
                          ? `请帮我审视这两条记忆的冲突并给出取舍建议：① ${cf.summaryA}；② ${cf.summaryB}`
                          : `Help me resolve the conflict between: (1) ${cf.summaryA}; (2) ${cf.summaryB}`,
                      )
                    }
                    className="mt-1.5 text-[10.5px] font-medium text-[#B83B2A] underline underline-offset-2 cursor-pointer"
                  >
                    {isZh ? '交由智核群落裁决 →' : 'Resolve with Sovereign Society →'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Interactive SVG Star-Map Canvas */}
      <div className="relative flex-1 overflow-hidden p-3">
        {nodes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <span className="h-2.5 w-2.5 rounded-full bg-[#B83B2A]/60" />
            <p className="mt-3 text-[13px] font-medium text-[#141413]">
              {isZh ? '认知星图正在等待你的第一批记忆沉淀' : 'Cognitive graph awaits your first memories'}
            </p>
            <p className="mt-1.5 max-w-[280px] text-[11.5px] leading-relaxed text-[#8A867E]">
              {isZh
                ? '在对话里告诉 AI 你的长期项目、目标、习惯或偏好（例如「记住我正在打造一个独立 AI 网站」），这里会自动编织你的专属认知网络。'
                : 'Share your ongoing projects, preferences, or goals in chat and ONE will weave your private knowledge star-map here.'}
            </p>
          </div>
        ) : (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${positioned.W} ${positioned.H}`}
            className="h-full w-full border border-[#DCD9CF] bg-[#F8F7F3]"
          >
            {/* Subtle orbital compass rings */}
            <circle cx={positioned.W / 2} cy={positioned.H / 2} r={82} fill="none" stroke="rgba(20,20,19,0.06)" strokeDasharray="2 4" />
            <circle cx={positioned.W / 2} cy={positioned.H / 2} r={142} fill="none" stroke="rgba(20,20,19,0.06)" strokeDasharray="2 4" />

            {/* Edges */}
            {edges.map((e, i) => {
              const a = positioned.map.get(e.source);
              const b = positioned.map.get(e.target);
              if (!a || !b) return null;
              const isConflict = e.relation === 'conflict';
              const highlighted = selectedId && (e.source === selectedId || e.target === selectedId);
              return (
                <line
                  key={`${e.source}_${e.target}_${i}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={isConflict ? '#B83B2A' : highlighted ? '#141413' : 'rgba(20,20,19,0.16)'}
                  strokeWidth={isConflict ? 1.5 : highlighted ? 1.3 : 0.8}
                  strokeDasharray={isConflict ? '4 3' : undefined}
                />
              );
            })}

            {/* Nodes */}
            {Array.from(positioned.map.values()).map(({ x, y, r, node }) => {
              const isSelected = selectedId === node.id;
              const color = CAT_COLORS[node.category] || '#141413';
              return (
                <g
                  key={node.id}
                  onClick={() => setSelectedId(isSelected ? null : node.id)}
                  className="cursor-pointer"
                >
                  {isSelected && (
                    <circle cx={x} cy={y} r={r + 5} fill="none" stroke="#B83B2A" strokeWidth={1.2} />
                  )}
                  <circle cx={x} cy={y} r={r} fill={color} fillOpacity={isSelected ? 0.95 : 0.78} />
                  <text
                    x={x}
                    y={y + r + 11}
                    textAnchor="middle"
                    fontSize="9.5"
                    fill="#5C5A54"
                  >
                    {node.summary.slice(0, 10)}
                    {node.summary.length > 10 ? '…' : ''}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>

      {/* Selected Node Inspector */}
      {selectedNode && (
        <div className="border-t border-[#DCD9CF] bg-[#F8F7F3] px-4 py-3 text-[12px]">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#B83B2A]">
              {isZh ? CAT_LABELS_ZH[selectedNode.category] || selectedNode.category : selectedNode.category}
            </span>
            <span className="font-mono text-[10px] text-[#8A867E]">
              {isZh ? `关联 ${selectedNode.degree} · 权重 ${selectedNode.importance}/10` : `Links ${selectedNode.degree} · Weight ${selectedNode.importance}/10`}
            </span>
          </div>
          <p className="mt-1.5 leading-relaxed text-[#141413]">{selectedNode.summary}</p>
          {onAskAboutMemory && (
            <button
              type="button"
              onClick={() =>
                onAskAboutMemory(
                  isZh ? `围绕我的这条记忆做一次深度延展和批判性反思：「${selectedNode.summary}」` : `Critically analyze and expand on my memory: "${selectedNode.summary}"`,
                )
              }
              className="mt-2 border border-[#141413] px-2.5 py-1 text-[11px] text-[#141413] hover:bg-[#141413] hover:text-[#F4F3EE] cursor-pointer"
            >
              {isZh ? '基于此节点发问 →' : 'Explore in AI Center →'}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
