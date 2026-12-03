import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Minus, Plus, RefreshCw, X } from 'lucide-react';

/**
 * OSIRIS 第二批小框卡片（2026-12-03 Boss 点名九功能）
 * 服务端工具 done 事件带 osirisCard 载荷（语音走 tool_activity、文字走 /api/one-ai/osiris/card），
 * 这里按 kind 渲染：radar 天气雷达动画 / markers 地图标记（卫星/冲突/附近）/
 * cameras 公开摄像头画面 / list 列表（到站/礼拜/附近）/ links 官方入口（快递/机票）。
 * 地图自己渲染 OSM 免费瓦片（与 FlightLiveMap 同路线，零新依赖）；样式走站内 --i2-* 变量，
 * 朱砂红只落在选中/强调。只显示服务端真返回的数据。
 */

export interface OsirisCardMarker {
  lat: number;
  lon: number;
  label: string;
  kind?: string;
}

export interface OsirisCard {
  kind: 'radar' | 'markers' | 'cameras' | 'list' | 'links' | 'route' | 'satellite' | 'text';
  title: string;
  center?: { lat: number; lon: number };
  zoom?: number;
  frames?: Array<{ tileTemplate: string; timeUtc: string; forecast?: boolean }>;
  markers?: OsirisCardMarker[];
  cameras?: Array<{ name: string; imageUrl: string; source: string }>;
  rows?: Array<{ main: string; sub?: string }>;
  links?: Array<{ name: string; url: string }>;
  route?: Array<{ lat: number; lon: number }>;
  baseTemplate?: string;
  paragraphs?: string[];
  audioUrl?: string;
  sourceNote?: string;
}

const TILE = 256;

function project(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const size = TILE * Math.pow(2, zoom);
  const x = ((lon + 180) / 360) * size;
  const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size;
  return { x, y };
}

function unproject(x: number, y: number, zoom: number): { lat: number; lon: number } {
  const size = TILE * Math.pow(2, zoom);
  const lon = (x / size) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / size;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lon };
}

const MiniMap: React.FC<{
  isZh: boolean;
  center: { lat: number; lon: number };
  zoom: number;
  markers?: OsirisCardMarker[];
  overlayTemplate?: string;
  baseTemplate?: string;
  route?: Array<{ lat: number; lon: number }>;
  onCenterChange?: (c: { lat: number; lon: number }) => void;
  onZoomChange?: (z: number) => void;
}> = ({ isZh, center, zoom, markers = [], overlayTemplate, baseTemplate, route, onCenterChange, onZoomChange }) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState({ w: 560, h: 280 });
  const [selected, setSelected] = useState<OsirisCardMarker | null>(null);
  const centerRef = useRef(center);
  centerRef.current = center;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width > 0) setBoxSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const tiles = useMemo(() => {
    const c = project(center.lat, center.lon, zoom);
    const minX = c.x - boxSize.w / 2;
    const minY = c.y - boxSize.h / 2;
    const maxTile = Math.pow(2, zoom);
    const x0 = Math.floor(minX / TILE);
    const y0 = Math.floor(minY / TILE);
    const x1 = Math.floor((minX + boxSize.w) / TILE);
    const y1 = Math.floor((minY + boxSize.h) / TILE);
    const list: Array<{ key: string; base: string; overlay?: string; left: number; top: number }> = [];
    for (let tx = x0; tx <= x1; tx++) {
      for (let ty = y0; ty <= y1; ty++) {
        if (ty < 0 || ty >= maxTile) continue;
        const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
        list.push({
          key: `${tx}-${ty}`,
          base: baseTemplate
            ? baseTemplate.replace('{z}', String(zoom)).replace('{x}', String(wrappedX)).replace('{y}', String(ty))
            : `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`,
          overlay: overlayTemplate
            ? overlayTemplate.replace('{z}', String(zoom)).replace('{x}', String(wrappedX)).replace('{y}', String(ty))
            : undefined,
          left: tx * TILE - minX,
          top: ty * TILE - minY,
        });
      }
    }
    return { list, minX, minY };
  }, [center, zoom, boxSize, overlayTemplate, baseTemplate]);

  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    dragRef.current = { x: e.clientX, y: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || !onCenterChange) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) < 3) return;
    const c = project(centerRef.current.lat, centerRef.current.lon, zoomRef.current);
    onCenterChange(unproject(c.x - dx, c.y - dy, zoomRef.current));
    dragRef.current = { x: e.clientX, y: e.clientY };
  };

  const markerColor = (m: OsirisCardMarker) =>
    m.kind === 'conflict' || m.kind === 'fire' ? '#B8381F' : m.kind === 'satellite' ? '#7a5c00' : m.kind === 'place' ? '#2f3a45' : '#8a6d1f';

  return (
    <div
      ref={boxRef}
      className="relative h-[280px] w-full touch-none select-none overflow-hidden bg-[#e8eef2]"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => (dragRef.current = null)}
      onPointerCancel={() => (dragRef.current = null)}
      onDoubleClick={() => onZoomChange?.(Math.min(18, zoom + 1))}
    >
      {tiles.list.map((t) => (
        <React.Fragment key={t.key}>
          <img src={t.base} alt="" draggable={false} className="pointer-events-none absolute h-[256px] w-[256px]" style={{ left: t.left, top: t.top }} />
          {t.overlay && (
            <img src={t.overlay} alt="" draggable={false} className="pointer-events-none absolute h-[256px] w-[256px] opacity-80" style={{ left: t.left, top: t.top }} />
          )}
        </React.Fragment>
      ))}
      {markers.map((m, i) => {
        const p = project(m.lat, m.lon, zoom);
        const left = p.x - tiles.minX;
        const top = p.y - tiles.minY;
        if (left < -40 || top < -40 || left > boxSize.w + 40 || top > boxSize.h + 40) return null;
        const isSel = selected === m;
        return (
          <button
            key={`${m.label}-${i}`}
            type="button"
            aria-label={m.label}
            onClick={(e) => {
              e.stopPropagation();
              setSelected(isSel ? null : m);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute z-10 flex -translate-x-1/2 -translate-y-full flex-col items-center cursor-pointer"
            style={{ left, top }}
          >
            <span
              className="flex h-5 w-5 items-center justify-center rounded-full border border-white shadow"
              style={{ background: isSel ? '#B8381F' : markerColor(m) }}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-white" />
            </span>
          </button>
        );
      })}
      {selected && (
        <div className="absolute left-2 top-2 z-20 max-w-[260px] rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)]/95 px-3 py-2 text-[12px] leading-relaxed text-[var(--i2-text)] shadow-[var(--i2-shadow-sm)]">
          {selected.label}
        </div>
      )}
      {onZoomChange && (
        <div className="absolute bottom-2 right-2 z-20 flex flex-col overflow-hidden rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)]/95 shadow-[var(--i2-shadow-sm)]">
          <button type="button" aria-label={isZh ? '放大地图' : 'Zoom in'} onClick={() => onZoomChange(Math.min(18, zoom + 1))} className="flex h-8 w-8 items-center justify-center text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer">
            <Plus className="h-4 w-4" />
          </button>
          <button type="button" aria-label={isZh ? '缩小地图' : 'Zoom out'} onClick={() => onZoomChange(Math.max(2, zoom - 1))} className="flex h-8 w-8 items-center justify-center border-t border-[var(--i2-border)] text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer">
            <Minus className="h-4 w-4" />
          </button>
        </div>
      )}
      {route && route.length > 1 && (
        <svg className="pointer-events-none absolute inset-0 z-[5] h-full w-full">
          <polyline
            fill="none"
            stroke="#B8381F"
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity={0.85}
            points={route
              .map((pt) => {
                const p = project(pt.lat, pt.lon, zoom);
                return `${p.x - tiles.minX},${p.y - tiles.minY}`;
              })
              .join(' ')}
          />
        </svg>
      )}
      <div className="pointer-events-none absolute bottom-1 left-2 z-10 text-[10px] text-[#4a5a68]/80">
        {baseTemplate ? 'Esri, Maxar, Earthstar Geographics' : '© OpenStreetMap contributors'}
      </div>
    </div>
  );
};

export const OsirisLiveCard: React.FC<{
  isZh: boolean;
  card: OsirisCard;
  onClose: () => void;
}> = ({ isZh, card, onClose }) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const [center, setCenter] = useState(card.center || { lat: 31.95, lon: 35.93 });
  const [zoom, setZoom] = useState(card.zoom || 7);
  const [frameIdx, setFrameIdx] = useState(0);
  const [camTick, setCamTick] = useState(0);

  useEffect(() => {
    setCenter(card.center || { lat: 31.95, lon: 35.93 });
    setZoom(card.zoom || 7);
    setFrameIdx(0);
  }, [card]);

  useEffect(() => {
    try {
      boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch {}
  }, [card]);

  // 雷达帧动画
  useEffect(() => {
    if (card.kind !== 'radar' || !card.frames?.length) return;
    const t = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setFrameIdx((i) => (i + 1) % (card.frames?.length || 1));
    }, 900);
    return () => window.clearInterval(t);
  }, [card.kind, card.frames]);

  // 摄像头画面 30 秒刷新
  useEffect(() => {
    if (card.kind !== 'cameras') return;
    const t = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setCamTick((n) => n + 1);
    }, 30_000);
    return () => window.clearInterval(t);
  }, [card.kind]);

  const frame = card.frames?.[frameIdx % Math.max(1, card.frames.length)];

  return (
    <div ref={boxRef} className="w-full max-w-[560px] shrink-0 overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-bg)] shadow-[var(--i2-shadow-sm)]">
      <div className="flex items-center gap-2 border-b border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--i2-text)]">{card.title}</span>
        {card.kind === 'radar' && frame && (
          <span className="shrink-0 text-[11px] text-[var(--i2-text-secondary)]">
            {new Date(frame.timeUtc).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            {frame.forecast ? (isZh ? ' · 预报' : ' · forecast') : ''}
          </span>
        )}
        {card.kind === 'cameras' && (
          <button type="button" aria-label={isZh ? '刷新画面' : 'Refresh'} onClick={() => setCamTick((n) => n + 1)} className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer">
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        )}
        <button type="button" aria-label={isZh ? '关闭卡片' : 'Close card'} onClick={onClose} className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {(card.kind === 'radar' || card.kind === 'markers' || card.kind === 'route' || card.kind === 'satellite') && (
        <MiniMap
          isZh={isZh}
          center={center}
          zoom={zoom}
          markers={card.markers}
          overlayTemplate={card.kind === 'radar' ? frame?.tileTemplate : undefined}
          baseTemplate={card.kind === 'satellite' ? card.baseTemplate : undefined}
          route={card.kind === 'route' ? card.route : undefined}
          onCenterChange={setCenter}
          onZoomChange={setZoom}
        />
      )}

      {card.kind === 'cameras' && (
        <div className="grid max-h-[320px] grid-cols-2 gap-1.5 overflow-y-auto p-1.5">
          {(card.cameras || []).map((c, i) => (
            <figure key={`${c.name}-${i}`} className="overflow-hidden rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)]">
              <img src={`${c.imageUrl}${c.imageUrl.includes('?') ? '&' : '?'}t=${camTick}`} alt={c.name} className="h-[110px] w-full object-cover" loading="lazy" />
              <figcaption className="truncate px-2 py-1 text-[11px] text-[var(--i2-text-secondary)]">{c.name}</figcaption>
            </figure>
          ))}
        </div>
      )}

      {card.kind === 'text' && (
        <div className="max-h-[320px] space-y-2 overflow-y-auto px-3 py-2.5">
          {(card.paragraphs || []).map((p, i) => (
            <p key={i} className="whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--i2-text)]">{p}</p>
          ))}
          {card.audioUrl && (
            <audio controls preload="none" src={card.audioUrl} className="h-9 w-full" />
          )}
        </div>
      )}

      {(card.kind === 'list' || ((card.kind === 'markers' || card.kind === 'route') && card.rows?.length)) && (
        <ul className="max-h-[260px] divide-y divide-[var(--i2-border)] overflow-y-auto">
          {(card.rows || []).map((r, i) => (
            <li key={i} className="flex items-baseline justify-between gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--i2-text)]">{r.main}</span>
              {r.sub && <span className="shrink-0 text-[12px] text-[var(--i2-text-secondary)]">{r.sub}</span>}
            </li>
          ))}
        </ul>
      )}

      {(card.kind === 'links' || (card.links?.length && card.kind !== 'text')) && (
        <div className="flex flex-col gap-1.5 p-2">
          {(card.links || []).map((l, i) => (
            <a
              key={i}
              href={l.url}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-2 text-[13px] text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)]"
            >
              <span className="truncate">{l.name}</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--i2-text-secondary)]" />
            </a>
          ))}
        </div>
      )}

      {card.sourceNote && (
        <div className="border-t border-[var(--i2-border)] px-3 py-1.5 text-[10px] text-[var(--i2-text-secondary)]">{card.sourceNote}</div>
      )}
    </div>
  );
};
