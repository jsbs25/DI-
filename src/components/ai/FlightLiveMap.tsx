import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, RefreshCw, X } from 'lucide-react';
import { apiUrl } from '../../apiBase.ts';

/**
 * 实时航班地图（2026-12-03 Boss 拍板「加上实时地图」）
 * AI 中心查航班时在聊天小框里出现：真实 ADS-B 飞机位置在地图上实时移动。
 * 实现选最轻路线：不加新依赖，自己渲染 OpenStreetMap 免费瓦片 + 飞机标记
 * （拖动平移、按钮缩放、点飞机看呼号/高度/速度），每 12 秒轮询
 * /api/one-ai/flights/live（服务端 30s 缓存，不打爆免费源），页面不可见时暂停。
 * 只显示服务端真返回的飞机；查不到/源挂了如实显示，不编飞机。
 */

export interface FlightMapSeed {
  lat?: number;
  lon?: number;
  radiusNm?: number;
  callsign?: string;
  airport?: string;
  label?: string;
}

interface LiveFlight {
  callsign?: string;
  registration?: string;
  aircraftType?: string;
  altitudeFt?: number;
  onGround: boolean;
  groundSpeedKt?: number;
  headingDeg?: number;
  lat: number;
  lon: number;
}

interface LiveResponse {
  ok: boolean;
  error?: string;
  center: { lat: number; lon: number };
  radiusNm: number;
  callsign?: string;
  label: string;
  flights: LiveFlight[];
  fetchedAt: string;
}

const TILE = 256;
const POLL_MS = 12_000;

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

function radiusForZoom(zoom: number): number {
  // 粗略：zoom 8 ≈ 60 海里视野半径，随缩放反比变化，钳在服务端允许范围
  return Math.min(250, Math.max(15, Math.round(60 * Math.pow(2, 8 - zoom))));
}

export const FlightLiveMap: React.FC<{
  isZh: boolean;
  seed?: FlightMapSeed | null;
  onClose: () => void;
}> = ({ isZh, seed, onClose }) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState({ w: 560, h: 300 });
  const [center, setCenter] = useState<{ lat: number; lon: number }>({
    lat: typeof seed?.lat === 'number' ? seed.lat : 31.72,
    lon: typeof seed?.lon === 'number' ? seed.lon : 35.99,
  });
  const [zoom, setZoom] = useState(8);
  const [flights, setFlights] = useState<LiveFlight[]>([]);
  const [label, setLabel] = useState<string>(seed?.label || (isZh ? '安曼周边' : 'Near Amman'));
  const [selected, setSelected] = useState<LiveFlight | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState('');
  const centerRef = useRef(center);
  centerRef.current = center;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const userPannedRef = useRef(false);
  const seedCallsign = seed?.callsign || '';
  const seedAirport = seed?.airport || '';

  // 新种子进来（新一轮查航班）时重新定位
  useEffect(() => {
    if (typeof seed?.lat === 'number' && typeof seed?.lon === 'number') {
      userPannedRef.current = false;
      setCenter({ lat: seed.lat, lon: seed.lon });
    }
    if (seed?.label) setLabel(seed.label);
    setSelected(null);
  }, [seed?.lat, seed?.lon, seed?.label, seed?.callsign, seed?.airport]);

  useEffect(() => {
    try {
      boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch {}
  }, []);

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

  const fetchFlights = useCallback(async () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    const c = centerRef.current;
    const params = new URLSearchParams();
    if (seedCallsign && !userPannedRef.current) {
      params.set('callsign', seedCallsign);
    } else {
      params.set('lat', String(c.lat));
      params.set('lon', String(c.lon));
      params.set('radius', String(radiusForZoom(zoomRef.current)));
      if (seedAirport && !userPannedRef.current) params.set('airport', seedAirport);
    }
    try {
      const res = await fetch(apiUrl(`/api/one-ai/flights/live?${params.toString()}`), { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as LiveResponse & { success?: boolean };
      if (data.ok === false) {
        setError(data.error || (isZh ? '这次没查到飞机数据' : 'No flight data this time'));
        setFlights([]);
      } else {
        setError('');
        setFlights(Array.isArray(data.flights) ? data.flights : []);
        if (data.label) setLabel(data.label);
        // 跟随单架航班：用户没手动拖过就把地图中心跟到飞机位置
        if (seedCallsign && !userPannedRef.current && data.flights?.[0]) {
          setCenter({ lat: data.flights[0].lat, lon: data.flights[0].lon });
        } else if (!userPannedRef.current && data.center && typeof seed?.lat !== 'number') {
          setCenter(data.center);
        }
        setSelected((prev) => {
          if (!prev) return prev;
          const key = prev.callsign || prev.registration;
          return data.flights?.find((f) => (f.callsign || f.registration) === key) || prev;
        });
      }
      setUpdatedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    } catch {
      setError(isZh ? '地图数据没拉到，稍后再试' : 'Could not load flight data');
    } finally {
      setLoading(false);
    }
  }, [seedCallsign, seedAirport, seed?.lat, isZh]);

  useEffect(() => {
    void fetchFlights();
    const t = window.setInterval(() => void fetchFlights(), POLL_MS);
    const onVis = () => {
      if (!document.hidden) void fetchFlights();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [fetchFlights]);

  // 手动平移后防抖重查
  useEffect(() => {
    if (!userPannedRef.current) return;
    const t = window.setTimeout(() => void fetchFlights(), 600);
    return () => window.clearTimeout(t);
  }, [center, zoom, fetchFlights]);

  const tiles = useMemo(() => {
    const c = project(center.lat, center.lon, zoom);
    const minX = c.x - boxSize.w / 2;
    const minY = c.y - boxSize.h / 2;
    const maxTile = Math.pow(2, zoom);
    const x0 = Math.floor(minX / TILE);
    const y0 = Math.floor(minY / TILE);
    const x1 = Math.floor((minX + boxSize.w) / TILE);
    const y1 = Math.floor((minY + boxSize.h) / TILE);
    const list: Array<{ key: string; url: string; left: number; top: number }> = [];
    for (let tx = x0; tx <= x1; tx++) {
      for (let ty = y0; ty <= y1; ty++) {
        if (ty < 0 || ty >= maxTile) continue;
        const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
        list.push({
          key: `${tx}-${ty}`,
          url: `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`,
          left: tx * TILE - minX,
          top: ty * TILE - minY,
        });
      }
    }
    return { list, minX, minY };
  }, [center, zoom, boxSize]);

  const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    dragRef.current = { x: e.clientX, y: e.clientY, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) < 3) return;
    d.moved = true;
    userPannedRef.current = true;
    const c = project(centerRef.current.lat, centerRef.current.lon, zoomRef.current);
    setCenter(unproject(c.x - dx, c.y - dy, zoomRef.current));
    dragRef.current = { x: e.clientX, y: e.clientY, moved: true };
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  const planePos = (f: LiveFlight) => {
    const p = project(f.lat, f.lon, zoom);
    return { left: p.x - tiles.minX, top: p.y - tiles.minY };
  };

  return (
    <div className="w-full max-w-[560px] shrink-0 overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-bg)] shadow-[var(--i2-shadow-sm)]">
      <div className="flex items-center gap-2 border-b border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--i2-text)]">
          {isZh ? '实时航班地图' : 'Live flight map'} · {label}
        </span>
        <span className="shrink-0 text-[11px] text-[var(--i2-text-secondary)]">
          {loading
            ? isZh
              ? '正在查…'
              : 'Loading…'
            : isZh
              ? `${flights.length} 架飞机${updatedAt ? ` · ${updatedAt} 更新` : ''}`
              : `${flights.length} aircraft${updatedAt ? ` · ${updatedAt}` : ''}`}
        </span>
        <button
          type="button"
          aria-label={isZh ? '刷新航班' : 'Refresh flights'}
          onClick={() => void fetchFlights()}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label={isZh ? '关闭航班地图' : 'Close flight map'}
          onClick={onClose}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div
        ref={boxRef}
        className="relative h-[300px] w-full touch-none select-none overflow-hidden bg-[#e8eef2]"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => setZoom((z) => Math.min(12, z + 1))}
      >
        {tiles.list.map((t) => (
          <img
            key={t.key}
            src={t.url}
            alt=""
            draggable={false}
            className="pointer-events-none absolute h-[256px] w-[256px]"
            style={{ left: t.left, top: t.top }}
          />
        ))}
        {flights.map((f, i) => {
          const pos = planePos(f);
          if (pos.left < -30 || pos.top < -30 || pos.left > boxSize.w + 30 || pos.top > boxSize.h + 30) return null;
          const isSel = selected && (selected.callsign || selected.registration) === (f.callsign || f.registration);
          return (
            <button
              key={`${f.callsign || f.registration || 'ac'}-${i}`}
              type="button"
              aria-label={f.callsign || f.registration || 'aircraft'}
              onClick={(e) => {
                e.stopPropagation();
                setSelected(f);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute z-10 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center cursor-pointer"
              style={{ left: pos.left, top: pos.top }}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5 drop-shadow"
                style={{ transform: `rotate(${typeof f.headingDeg === 'number' ? f.headingDeg : 0}deg)` }}
                fill={isSel ? '#B8381F' : '#2f3a45'}
              >
                <path d="M12 1.5 L13.8 9.2 L21.5 13.4 L21.5 15.4 L13.8 13.4 L13.8 19.2 L16.8 21.2 L16.8 22.5 L12 21.6 L7.2 22.5 L7.2 21.2 L10.2 19.2 L10.2 13.4 L2.5 15.4 L2.5 13.4 L10.2 9.2 Z" />
              </svg>
            </button>
          );
        })}

        {selected && (
          <div className="absolute left-2 top-2 z-20 max-w-[240px] rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)]/95 px-3 py-2 text-[12px] leading-relaxed text-[var(--i2-text)] shadow-[var(--i2-shadow-sm)]">
            <div className="font-semibold">{selected.callsign || selected.registration || (isZh ? '飞机' : 'Aircraft')}</div>
            {selected.aircraftType && <div>{isZh ? '机型' : 'Type'}：{selected.aircraftType}</div>}
            <div>
              {isZh ? '高度' : 'Altitude'}：
              {selected.onGround
                ? isZh
                  ? '地面'
                  : 'On ground'
                : typeof selected.altitudeFt === 'number'
                  ? `${selected.altitudeFt.toLocaleString()} ${isZh ? '英尺' : 'ft'}`
                  : '—'}
            </div>
            <div>
              {isZh ? '速度' : 'Speed'}：
              {typeof selected.groundSpeedKt === 'number' ? `${selected.groundSpeedKt} ${isZh ? '节' : 'kt'}` : '—'}
            </div>
            {typeof selected.headingDeg === 'number' && (
              <div>
                {isZh ? '航向' : 'Heading'}：{selected.headingDeg}°
              </div>
            )}
          </div>
        )}

        <div className="absolute bottom-2 right-2 z-20 flex flex-col overflow-hidden rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)]/95 shadow-[var(--i2-shadow-sm)]">
          <button
            type="button"
            aria-label={isZh ? '放大地图' : 'Zoom in'}
            onClick={() => setZoom((z) => Math.min(12, z + 1))}
            className="flex h-8 w-8 items-center justify-center text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label={isZh ? '缩小地图' : 'Zoom out'}
            onClick={() => setZoom((z) => Math.max(3, z - 1))}
            className="flex h-8 w-8 items-center justify-center border-t border-[var(--i2-border)] text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
          >
            <Minus className="h-4 w-4" />
          </button>
        </div>

        <div className="pointer-events-none absolute bottom-1 left-2 z-10 text-[10px] text-[#4a5a68]/80">
          © OpenStreetMap contributors · {isZh ? '数据：adsb.lol 公开 ADS-B' : 'Data: adsb.lol public ADS-B'}
        </div>

        {!loading && flights.length === 0 && (
          <div className="absolute inset-x-0 top-1/2 z-10 -translate-y-1/2 px-4 text-center text-[12px] text-[#40505e]">
            {error || (isZh ? '这一带现在没有正在广播位置的飞机，拖动地图换个地方看看' : 'No aircraft broadcasting here right now — drag the map to look elsewhere')}
          </div>
        )}
      </div>
    </div>
  );
};
