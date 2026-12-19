import React, { useEffect, useMemo, useState } from 'react';
import { Compass, LocateFixed } from 'lucide-react';
import type { Language } from '../../types/index.ts';

export interface UnifiedGeoWeather {
  locationName: string;
  locationSource: 'gps' | 'ip' | 'timezone' | 'city' | 'default';
  latitude: number;
  longitude: number;
  elevationM: number | null;
  timezone: string;
  utcOffsetSeconds: number | null;
  temperatureC: number;
  humidityPct: number;
  windSpeedKmh: number;
  conditionZh: string;
  conditionEn: string;
  dailyMinC: number | null;
  dailyMaxC: number | null;
  loading: boolean;
  gpsPending: boolean;
}

interface CeramicInstrumentDialsProps {
  lang: Language;
  geo: UnifiedGeoWeather;
  onRequestGps: () => void;
}

function formatUtcOffset(offsetSeconds: number | null, tz: string, now: Date): string {
  if (typeof offsetSeconds === 'number' && Number.isFinite(offsetSeconds)) {
    const sign = offsetSeconds >= 0 ? '+' : '-';
    const absMin = Math.round(Math.abs(offsetSeconds) / 60);
    const hrs = Math.floor(absMin / 60);
    const mins = absMin % 60;
    return mins === 0 ? `UTC${sign}${hrs}` : `UTC${sign}${hrs}:${String(mins).padStart(2, '0')}`;
  }
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'shortOffset',
    }).formatToParts(now);
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value || '';
    if (tzPart) return tzPart.replace('GMT', 'UTC');
  } catch {
    // fallback
  }
  const localMin = -now.getTimezoneOffset();
  const sign = localMin >= 0 ? '+' : '-';
  const hrs = Math.floor(Math.abs(localMin) / 60);
  return `UTC${sign}${hrs}`;
}

function formatLatDms(lat: number): string {
  if (!Number.isFinite(lat)) return '--';
  const hemi = lat >= 0 ? 'N' : 'S';
  const abs = Math.abs(lat);
  const deg = Math.floor(abs);
  const min = Math.round((abs - deg) * 60);
  if (min === 60) return `${deg + 1}°00′${hemi}`;
  return `${deg}°${String(min).padStart(2, '0')}′${hemi}`;
}

function formatTimeParts(now: Date, timeZone: string, lang: Language) {
  const safeTz = timeZone || 'Asia/Shanghai';
  try {
    const timeParts = new Intl.DateTimeFormat('en-GB', {
      timeZone: safeTz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const hh = timeParts.find((p) => p.type === 'hour')?.value || '00';
    const mm = timeParts.find((p) => p.type === 'minute')?.value || '00';
    const ss = timeParts.find((p) => p.type === 'second')?.value || '00';
    const secNum = Number(ss) || 0;

    const locale = lang === 'en' ? 'en-US' : lang === 'ar' ? 'ar-EG' : 'zh-CN';
    const dateLabel = new Intl.DateTimeFormat(locale, {
      timeZone: safeTz,
      month: lang === 'en' ? 'short' : 'numeric',
      day: 'numeric',
      weekday: 'short',
    }).format(now);

    return { hh, mm, ss, secNum, dateLabel };
  } catch {
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    return {
      hh,
      mm,
      ss,
      secNum: now.getSeconds(),
      dateLabel: `${now.getMonth() + 1}月${now.getDate()}日`,
    };
  }
}

function toF(c: number): number {
  return Math.round((c * 9) / 5 + 32);
}

export const CeramicInstrumentDials: React.FC<CeramicInstrumentDialsProps> = ({
  lang,
  geo,
  onRequestGps,
}) => {
  const [now, setNow] = useState<Date>(() => new Date());
  const [unit, setUnit] = useState<'C' | 'F'>('C');
  const [headingDeg, setHeadingDeg] = useState<number | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Optional real device compass only when hardware emits real orientation readings
  useEffect(() => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return;
    const onOrient = (ev: DeviceOrientationEvent) => {
      const webkitHeading = (ev as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      if (typeof webkitHeading === 'number' && Number.isFinite(webkitHeading)) {
        setHeadingDeg(Math.round(webkitHeading));
      } else if (ev.absolute && typeof ev.alpha === 'number' && Number.isFinite(ev.alpha)) {
        setHeadingDeg(Math.round((360 - ev.alpha) % 360));
      }
    };
    window.addEventListener('deviceorientation', onOrient, true);
    return () => window.removeEventListener('deviceorientation', onOrient, true);
  }, []);

  const { hh, mm, ss, secNum, dateLabel } = useMemo(
    () => formatTimeParts(now, geo.timezone, lang),
    [now, geo.timezone, lang],
  );
  const utcLabel = useMemo(
    () => formatUtcOffset(geo.utcOffsetSeconds, geo.timezone, now),
    [geo.utcOffsetSeconds, geo.timezone, now],
  );

  const shortCity = useMemo(() => {
    const raw = (geo.locationName || '').trim();
    if (!raw) return lang === 'en' ? 'Beijing' : '北京';
    if (raw.includes('东城') || raw.includes('西城') || raw.includes('朝阳') || raw.includes('海淀')) {
      return lang === 'en' ? 'Beijing' : '北京';
    }
    return raw.split('·')[0].trim().slice(0, 14);
  }, [geo.locationName, lang]);

  const displayTemp = geo.loading
    ? '--'
    : unit === 'C'
      ? `${Math.round(geo.temperatureC)}°`
      : `${toF(geo.temperatureC)}°`;

  const rangeLabel = useMemo(() => {
    if (geo.dailyMinC === null || geo.dailyMaxC === null) return '';
    if (unit === 'C') return `${Math.round(geo.dailyMinC)}°–${Math.round(geo.dailyMaxC)}°`;
    return `${toF(geo.dailyMinC)}°–${toF(geo.dailyMaxC)}°`;
  }, [geo.dailyMinC, geo.dailyMaxC, unit]);

  const conditionText = lang === 'en' ? geo.conditionEn : geo.conditionZh;
  const latText = formatLatDms(geo.latitude);
  const altLabel =
    geo.elevationM !== null ? `ALT ${geo.elevationM}m` : `HUM ${Math.round(geo.humidityPct)}%`;

  // Precompute 60 radial ticks for CHRONO dial
  const chronoTicks = useMemo(() => {
    return Array.from({ length: 60 }, (_, i) => {
      const deg = i * 6;
      const major = i % 5 === 0;
      const rad = ((deg - 90) * Math.PI) / 180;
      const rOuter = 94;
      const rInner = major ? 83 : 88;
      return {
        x1: 110 + rInner * Math.cos(rad),
        y1: 110 + rInner * Math.sin(rad),
        x2: 110 + rOuter * Math.cos(rad),
        y2: 110 + rOuter * Math.sin(rad),
        major,
      };
    });
  }, []);

  // Precompute 36 radial ticks for ATMOS compass dial
  const atmosTicks = useMemo(() => {
    return Array.from({ length: 36 }, (_, i) => {
      const deg = i * 10;
      const cardinal = deg % 90 === 0;
      const rad = ((deg - 90) * Math.PI) / 180;
      const rOuter = 94;
      const rInner = cardinal ? 80 : i % 3 === 0 ? 85 : 89;
      return {
        x1: 110 + rInner * Math.cos(rad),
        y1: 110 + rInner * Math.sin(rad),
        x2: 110 + rOuter * Math.cos(rad),
        y2: 110 + rOuter * Math.sin(rad),
        cardinal,
      };
    });
  }, []);

  // Arc path for active second sweep on CHRONO dial
  const secSweepPath = useMemo(() => {
    const startDeg = -90;
    const spanDeg = Math.max(8, (secNum / 60) * 360);
    const endDeg = startDeg + Math.min(spanDeg, 54);
    const r = 79;
    const rad1 = (startDeg * Math.PI) / 180;
    const rad2 = (endDeg * Math.PI) / 180;
    const x1 = 110 + r * Math.cos(rad1);
    const y1 = 110 + r * Math.sin(rad1);
    const x2 = 110 + r * Math.cos(rad2);
    const y2 = 110 + r * Math.sin(rad2);
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }, [secNum]);

  // Temp progress arc on ATMOS dial (mapped from -15°C..40°C)
  const atmosArcPath = useMemo(() => {
    const ratio = Math.max(0.08, Math.min(0.92, (geo.temperatureC + 15) / 55));
    const startDeg = 128;
    const endDeg = startDeg + ratio * 42;
    const r = 79;
    const rad1 = ((startDeg - 90) * Math.PI) / 180;
    const rad2 = ((endDeg - 90) * Math.PI) / 180;
    const x1 = 110 + r * Math.cos(rad1);
    const y1 = 110 + r * Math.sin(rad1);
    const x2 = 110 + r * Math.cos(rad2);
    const y2 = 110 + r * Math.sin(rad2);
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }, [geo.temperatureC]);

  return (
    <section
      aria-label={lang === 'en' ? 'Chronograph and Atmospheric Instruments' : '时计与气象双表盘'}
      className="ceramic-dials-grid ceramic-crosshair relative border border-[var(--cer-border)] bg-[var(--cer-surface)]"
    >
      <span className="ceramic-crosshair-tl" aria-hidden="true">+</span>
      <span className="ceramic-crosshair-tr" aria-hidden="true">+</span>
      <span className="ceramic-crosshair-bl" aria-hidden="true">+</span>
      <span className="ceramic-crosshair-br" aria-hidden="true">+</span>

      <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--cer-border)]">
        {/* LEFT DIAL: CHRONO */}
        <div className="flex flex-col justify-between min-h-[280px] lg:h-[328px] px-5 py-4">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--cer-border)]">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--cer-accent)]">
              CHRONO
            </span>
            <span className="font-mono text-[10px] font-medium tracking-[0.14em] tabular-nums text-[var(--cer-muted)]">
              {utcLabel}
            </span>
          </div>

          <div className="flex-1 flex items-center justify-center py-2">
            <div className="relative w-[212px] h-[212px] sm:w-[224px] sm:h-[224px] flex items-center justify-center">
              <svg
                viewBox="0 0 220 220"
                className="absolute inset-0 w-full h-full"
                aria-hidden="true"
              >
                {chronoTicks.map((tk, idx) => (
                  <line
                    key={idx}
                    x1={tk.x1}
                    y1={tk.y1}
                    x2={tk.x2}
                    y2={tk.y2}
                    stroke="currentColor"
                    strokeOpacity={tk.major ? 0.36 : 0.14}
                    strokeWidth={tk.major ? 1.3 : 0.85}
                  />
                ))}
                <circle
                  cx="110"
                  cy="110"
                  r="79"
                  fill="none"
                  stroke="currentColor"
                  strokeOpacity="0.14"
                  strokeWidth="1"
                />
                <ellipse
                  cx="110"
                  cy="110"
                  rx="56"
                  ry="28"
                  transform="rotate(24 110 110)"
                  fill="none"
                  stroke="currentColor"
                  strokeOpacity="0.18"
                  strokeWidth="0.9"
                />
                <ellipse
                  cx="110"
                  cy="110"
                  rx="56"
                  ry="28"
                  transform="rotate(-24 110 110)"
                  fill="none"
                  stroke="currentColor"
                  strokeOpacity="0.14"
                  strokeWidth="0.9"
                  strokeDasharray="2 3"
                />
                <path
                  d={secSweepPath}
                  fill="none"
                  stroke="var(--cer-accent)"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
                <circle cx="137" cy="147" r="3" fill="var(--cer-accent)" />
              </svg>

              <div className="relative z-10 flex flex-col items-center text-center select-none">
                <div className="font-mono text-[32px] sm:text-[34px] font-bold tracking-[0.04em] leading-none tabular-nums text-[var(--cer-ink)]">
                  {hh}
                  <span className="mx-0.5 text-[var(--cer-muted)]">:</span>
                  {mm}
                </div>
                <div className="mt-2 font-sans text-[11px] font-medium tracking-[0.04em] text-[var(--cer-muted)]">
                  {dateLabel}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[var(--cer-border)] font-mono text-[10px] tracking-[0.08em] text-[var(--cer-muted)]">
            <span className="truncate">{geo.timezone}</span>
            <span className="tabular-nums shrink-0">:{ss}</span>
          </div>
        </div>

        {/* RIGHT DIAL: ATMOS */}
        <div className="flex flex-col justify-between min-h-[280px] lg:h-[328px] px-5 py-4">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--cer-border)]">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--cer-accent)]">
              ATMOS
            </span>
            <button
              type="button"
              onClick={onRequestGps}
              disabled={geo.gpsPending}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--cer-border)] bg-[var(--cer-surface-elev)] px-2 py-0.5 font-mono text-[10px] font-medium tracking-[0.06em] text-[var(--cer-muted)] transition-colors hover:border-[var(--cer-border-strong)] hover:text-[var(--cer-ink)] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              title={lang === 'en' ? 'Sync precise browser location' : '使用浏览器精准定位'}
            >
              <LocateFixed className={`h-3 w-3 text-[var(--cer-accent)] ${geo.gpsPending ? 'animate-spin' : ''}`} />
              <span>
                {geo.gpsPending
                  ? lang === 'en' ? 'LOCATING…' : '定位中…'
                  : geo.locationSource === 'gps'
                    ? lang === 'en' ? 'GPS SYNCED' : '精准定位'
                    : lang === 'en' ? 'SYNC GPS' : '同步定位'}
              </span>
            </button>
          </div>

          <div className="flex-1 flex items-center justify-center py-2">
            <div className="relative w-[212px] h-[212px] sm:w-[224px] sm:h-[224px] flex items-center justify-center">
              <svg
                viewBox="0 0 220 220"
                className="absolute inset-0 w-full h-full"
                aria-hidden="true"
              >
                {atmosTicks.map((tk, idx) => (
                  <line
                    key={idx}
                    x1={tk.x1}
                    y1={tk.y1}
                    x2={tk.x2}
                    y2={tk.y2}
                    stroke="currentColor"
                    strokeOpacity={tk.cardinal ? 0.42 : 0.14}
                    strokeWidth={tk.cardinal ? 1.4 : 0.85}
                  />
                ))}
                <circle
                  cx="110"
                  cy="110"
                  r="64"
                  fill="none"
                  stroke="currentColor"
                  strokeOpacity="0.16"
                  strokeWidth="1"
                />
                {/* North compass triangle (rotates only if real hardware compass heading exists) */}
                <g transform={headingDeg !== null ? `rotate(${-headingDeg} 110 110)` : undefined}>
                  <polygon points="110,41 106.5,49 113.5,49" fill="var(--cer-accent)" />
                  <text
                    x="110"
                    y="60"
                    textAnchor="middle"
                    className="fill-[var(--cer-accent)] font-mono text-[8px] font-bold"
                  >
                    N
                  </text>
                  <text
                    x="166"
                    y="113"
                    textAnchor="middle"
                    className="fill-[var(--cer-muted)] font-mono text-[8px]"
                  >
                    E
                  </text>
                  <text
                    x="110"
                    y="167"
                    textAnchor="middle"
                    className="fill-[var(--cer-muted)] font-mono text-[8px]"
                  >
                    S
                  </text>
                  <text
                    x="54"
                    y="113"
                    textAnchor="middle"
                    className="fill-[var(--cer-muted)] font-mono text-[8px]"
                  >
                    W
                  </text>
                </g>
                <path
                  d={atmosArcPath}
                  fill="none"
                  stroke="var(--cer-accent)"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
              </svg>

              <div className="relative z-10 flex flex-col items-center text-center select-none px-4">
                <div className="font-mono text-[32px] sm:text-[34px] font-bold leading-none tabular-nums text-[var(--cer-ink)]">
                  {displayTemp}
                </div>
                <div className="mt-1.5 font-sans text-[11px] font-medium text-[var(--cer-muted)] truncate max-w-[116px]">
                  {geo.loading ? (lang === 'en' ? 'Syncing…' : '同步中…') : conditionText}
                </div>
                <div className="mt-0.5 font-mono text-[10px] font-medium tracking-[0.06em] text-[var(--cer-accent)] truncate max-w-[120px]">
                  {shortCity} · °{unit}
                </div>
                {rangeLabel && (
                  <div className="mt-0.5 font-mono text-[9.5px] tabular-nums text-[var(--cer-muted)]">
                    {rangeLabel}
                  </div>
                )}
                {geo.locationSource !== 'gps' && (
                  <button
                    type="button"
                    onClick={onRequestGps}
                    className="mt-1 font-sans text-[9.5px] text-[var(--cer-muted)] underline decoration-dotted underline-offset-2 hover:text-[var(--cer-ink)] cursor-pointer"
                  >
                    {lang === 'en' ? 'Enable GPS' : '授权精准定位'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[var(--cer-border)] font-mono text-[10px] tracking-[0.08em] text-[var(--cer-muted)]">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="rounded-[3px] border border-[var(--cer-border)] px-1.5 py-0.5 tabular-nums whitespace-nowrap">
                {altLabel}
              </span>
              {headingDeg !== null && (
                <span className="inline-flex items-center gap-1 rounded-[3px] border border-[var(--cer-border)] px-1.5 py-0.5 tabular-nums whitespace-nowrap">
                  <Compass className="h-2.5 w-2.5 text-[var(--cer-accent)]" />
                  {headingDeg}°
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setUnit((u) => (u === 'C' ? 'F' : 'C'))}
                className="rounded-[3px] border border-[var(--cer-border)] px-1.5 py-0.5 tabular-nums text-[var(--cer-ink)] hover:border-[var(--cer-border-strong)] cursor-pointer transition-colors"
                aria-label="Toggle Celsius or Fahrenheit"
              >
                °C/°F
              </button>
              <span className="rounded-[3px] border border-[var(--cer-border)] px-1.5 py-0.5 tabular-nums whitespace-nowrap">
                LAT {latText}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
