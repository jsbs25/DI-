import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Cloud, CloudMoon, CloudRain, CloudSnow, CloudSun, MoonStar, Sun, Zap } from 'lucide-react';

// 主页天气动态宽卡（2026-12-15 定版）：放在原名言名句位置，谚语在天气框里出来。
// 苹果式克制真实：晴夜星空薄云 / 微雨细雨丝水珠 / 雷暴乌云雨丝、闪电只照亮云层 /
// 晴天光晕 / 多云云漂 / 雪花飘落。数据真实（/api/environment/weather Open-Meteo），取不到不显示。
export type WeatherData = {
  city: string; tempC: number; conditionZh: string; conditionEn: string;
  weatherCode: number; isDay: boolean; cloudCoverPct: number;
  hourly: { time: string; weatherCode: number; tempC: number; precipProbPct: number | null; isDay: boolean }[];
  daily: { date: string; weatherCode: number; conditionZh: string; conditionEn: string; tempMaxC: number; tempMinC: number; precipProbMaxPct: number | null }[];
};

type Sky = 'clear-night' | 'clear-day' | 'cloudy' | 'rain' | 'thunder' | 'snow' | 'fog';
function skyOf(code: number, isDay: boolean): Sky {
  if (code === 95 || code === 96 || code === 99) return 'thunder';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if (code === 45 || code === 48) return 'fog';
  if (code === 3) return 'cloudy';
  return isDay ? 'clear-day' : 'clear-night';
}
const SKY_BG: Record<Sky, string> = {
  'clear-night': 'linear-gradient(170deg,#232a47,#1b2138 55%,#2a3352)',
  'clear-day': 'linear-gradient(170deg,#3a7bd5,#5b9bd5 55%,#8fc1e9)',
  cloudy: 'linear-gradient(170deg,#4a5568,#39424f 55%,#525d6b)',
  rain: 'linear-gradient(175deg,#2b3242,#1e2431 55%,#2a3140)',
  thunder: 'linear-gradient(175deg,#232838,#171c29 45%,#1d2434)',
  snow: 'linear-gradient(170deg,#5b6b82,#46536a 55%,#66788f)',
  fog: 'linear-gradient(170deg,#565e66,#434a51 55%,#5d656d)',
};
function Icon({ code, isDay, size = 18 }: { code: number; isDay: boolean; size?: number }) {
  const s = skyOf(code, isDay);
  const P = { width: size, height: size, strokeWidth: 1.8 } as const;
  if (s === 'thunder') return <Zap {...P} />;
  if (s === 'snow') return <CloudSnow {...P} />;
  if (s === 'rain') return <CloudRain {...P} />;
  if (s === 'cloudy' || s === 'fog') return isDay ? <Cloud {...P} /> : <CloudMoon {...P} />;
  if (code === 1 || code === 2) return isDay ? <CloudSun {...P} /> : <CloudMoon {...P} />;
  return isDay ? <Sun {...P} /> : <MoonStar {...P} />;
}

export const HomeWeatherCard: React.FC<{
  data: WeatherData; lang: string; proverbAr: string; proverbSub: string; proverbFading?: boolean;
}> = ({ data, lang, proverbAr, proverbSub, proverbFading }) => {
  const isZh = lang !== 'en' && lang !== 'ar';
  const sky = skyOf(data.weatherCode, data.isDay);
  const [open, setOpen] = useState(false);
  const [flash, setFlash] = useState(0);
  const reduced = useMemo(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, []);

  useEffect(() => {
    if (sky !== 'thunder' || reduced) return;
    let alive = true; let t: ReturnType<typeof setTimeout>;
    const strike = () => {
      if (!alive) return;
      const seq = [0.5, 0.08, 0.38, 0.05, 0.22, 0]; let k = 0;
      const iv = setInterval(() => { setFlash(seq[k]); k++; if (k >= seq.length) { clearInterval(iv); setFlash(0); t = setTimeout(strike, 3500 + Math.random() * 5000); } }, 80);
    };
    t = setTimeout(strike, 1400);
    return () => { alive = false; clearTimeout(t); };
  }, [sky, reduced]);

  const stars = useMemo(() => Array.from({ length: 46 }, (_, i) => ({
    left: (i * 37.7 + 13) % 100, top: (i * 23.3 + 7) % 72, s: i % 6 === 0 ? 2.4 : 1.4, d: (i % 9) * 0.37,
  })), []);
  const drops = useMemo(() => Array.from({ length: sky === 'thunder' ? 70 : 44 }, (_, i) => ({
    left: (i * 29.3 + 5) % 112, h: i % 3 === 0 ? 20 : 12, dur: 0.65 + (i % 7) * 0.09, delay: -(i % 11) * 0.17, o: i % 3 === 0 ? 0.5 : 0.28,
  })), [sky]);
  const flakes = useMemo(() => Array.from({ length: 40 }, (_, i) => ({
    left: (i * 31.7 + 3) % 100, s: 2 + (i % 4), dur: 5 + (i % 6), delay: -(i % 10) * 0.8,
  })), []);
  const today = data.daily[0];
  const weekMin = Math.min(...data.daily.map((d) => d.tempMinC));
  const weekMax = Math.max(...data.daily.map((d) => d.tempMaxC));
  const span = Math.max(weekMax - weekMin, 1);

  return (
    <div className="one-weather-card" data-one-weather-card="1" style={{ background: SKY_BG[sky] }}>
      <style>{`
        .one-weather-card{position:relative;overflow:hidden;border-radius:28px;color:#fff;padding:18px 20px 16px;box-shadow:0 18px 40px rgba(10,16,32,.35);isolation:isolate}
        .owc-star{position:absolute;background:#fff;border-radius:50%;animation:owcTw 2.8s ease-in-out infinite;z-index:0}
        @keyframes owcTw{0%,100%{opacity:.2}50%{opacity:.95}}
        .owc-cloud{position:absolute;width:240px;height:46px;border-radius:50%;background:radial-gradient(ellipse,rgba(255,255,255,.13),transparent 70%);filter:blur(7px);animation:owcDrift 28s linear infinite;z-index:0}
        .owc-cloudbank{position:absolute;left:-10%;right:-10%;top:-36px;height:100px;filter:blur(10px);z-index:0;animation:owcDrift2 24s ease-in-out infinite alternate;
          background:radial-gradient(38% 90% at 22% 60%,rgba(14,18,30,.92),transparent 70%),radial-gradient(42% 95% at 55% 55%,rgba(20,26,42,.92),transparent 70%),radial-gradient(36% 90% at 85% 60%,rgba(12,16,28,.92),transparent 70%)}
        @keyframes owcDrift{from{transform:translateX(-70px)}to{transform:translateX(190px)}}
        @keyframes owcDrift2{from{transform:translateX(-14px)}to{transform:translateX(14px)}}
        .owc-drop{position:absolute;top:-24px;width:1px;border-radius:2px;background:linear-gradient(rgba(190,212,255,0),rgba(190,212,255,.8));animation:owcFall linear infinite;z-index:0}
        @keyframes owcFall{from{transform:translate3d(0,-30px,0) rotate(10deg)}to{transform:translate3d(-38px,300px,0) rotate(10deg)}}
        .owc-flake{position:absolute;top:-8px;background:#fff;border-radius:50%;opacity:.85;animation:owcSnow linear infinite;z-index:0}
        @keyframes owcSnow{from{transform:translate3d(0,-10px,0)}to{transform:translate3d(-26px,300px,0)}}
        .owc-sun{position:absolute;right:-34px;top:-44px;width:150px;height:150px;border-radius:50%;z-index:0;
          background:radial-gradient(circle,rgba(255,236,170,.95),rgba(255,214,110,.35) 45%,transparent 70%);animation:owcBreathe 6s ease-in-out infinite}
        @keyframes owcBreathe{0%,100%{transform:scale(1);opacity:.9}50%{transform:scale(1.07);opacity:1}}
        .owc-flash{position:absolute;inset:0;z-index:0;pointer-events:none;background:radial-gradient(120% 75% at 72% 0%,rgba(196,214,255,.8),transparent 62%)}
        .owc-z{position:relative;z-index:1}
        @media (prefers-reduced-motion: reduce){.owc-star,.owc-cloud,.owc-cloudbank,.owc-drop,.owc-flake,.owc-sun{animation:none!important}}
      `}</style>
      {!reduced && sky === 'clear-night' && stars.map((s, i) => (
        <span key={i} className="owc-star" style={{ left: `${s.left}%`, top: `${s.top}%`, width: s.s, height: s.s, animationDelay: `${s.d}s` }} />
      ))}
      {!reduced && (sky === 'clear-night' || sky === 'cloudy' || sky === 'fog') && [4, 26, 48].map((top, i) => (
        <span key={i} className="owc-cloud" style={{ top: `${top}%`, left: -50, animationDelay: `${-i * 9}s`, opacity: sky === 'cloudy' ? 1.6 : 1 }} />
      ))}
      {(sky === 'thunder' || sky === 'rain') && <span className="owc-cloudbank" />}
      {!reduced && (sky === 'rain' || sky === 'thunder') && drops.map((d, i) => (
        <span key={i} className="owc-drop" style={{ left: `${d.left}%`, height: d.h, opacity: d.o, animationDuration: `${d.dur}s`, animationDelay: `${d.delay}s` }} />
      ))}
      {!reduced && sky === 'snow' && flakes.map((f, i) => (
        <span key={i} className="owc-flake" style={{ left: `${f.left}%`, width: f.s, height: f.s, animationDuration: `${f.dur}s`, animationDelay: `${f.delay}s` }} />
      ))}
      {sky === 'clear-day' && <span className="owc-sun" />}
      {sky === 'thunder' && <span className="owc-flash" style={{ opacity: flash }} />}

      <div className="owc-z flex items-start justify-between gap-3">
        <div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>{data.city} ↗</div>
          <div style={{ fontSize: 52, fontWeight: 300, lineHeight: 1.08, fontVariantNumeric: 'tabular-nums' }}>{Math.round(data.tempC)}°</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="flex justify-end"><Icon code={data.weatherCode} isDay={data.isDay} size={20} /></div>
          <div style={{ fontSize: 14.5, marginTop: 6 }}>{isZh ? data.conditionZh : data.conditionEn}</div>
          {today && <div style={{ fontSize: 14.5, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
            <small style={{ fontSize: 10, verticalAlign: 3 }}>{isZh ? '最高' : 'H'}</small>{Math.round(today.tempMaxC)}°{' '}
            <small style={{ fontSize: 10, verticalAlign: 3 }}>{isZh ? '最低' : 'L'}</small>{Math.round(today.tempMinC)}°
          </div>}
        </div>
      </div>

      {/* 名言名句在天气框里出来 */}
      <div className="owc-z" style={{ marginTop: 6, opacity: proverbFading ? 0 : 1, transition: 'opacity 400ms ease' }}>
        <p dir="rtl" lang="ar" style={{ fontFamily: 'var(--i2-font-arabic)', fontSize: '1.28rem', lineHeight: 1.9, textAlign: 'right', textShadow: '0 1px 10px rgba(0,0,0,.35)' }}>{proverbAr}</p>
        {proverbSub && <p style={{ fontSize: 12.5, color: 'rgba(255,255,255,.82)', textAlign: 'right', marginTop: 1 }}>{proverbSub}</p>}
      </div>

      {data.hourly.length > 0 && (
        <div className="owc-z flex justify-between" style={{ marginTop: 12, textAlign: 'center' }}>
          {data.hourly.slice(0, 7).map((h, i) => (
            <div key={h.time} style={{ fontSize: 12.5, minWidth: 34 }}>
              <div style={{ color: 'rgba(255,255,255,.85)' }}>{i === 0 ? (isZh ? '现在' : 'Now') : `${Number(h.time.slice(11, 13))}${isZh ? '时' : ''}`}</div>
              <div className="flex justify-center" style={{ margin: '4px 0' }}><Icon code={h.weatherCode} isDay={h.isDay} /></div>
              <div style={{ fontVariantNumeric: 'tabular-nums' }}>{Math.round(h.tempC)}°</div>
            </div>
          ))}
        </div>
      )}

      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="owc-z flex w-full items-center justify-center gap-1"
        style={{ marginTop: 10, fontSize: 12.5, color: 'rgba(255,255,255,.85)', cursor: 'pointer', background: 'none', border: 'none' }}>
        {isZh ? '未来一周' : '7-day forecast'}
        <ChevronDown size={15} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 260ms cubic-bezier(.2,0,0,1)' }} />
      </button>
      {open && (
        <div className="owc-z" style={{ marginTop: 6 }}>
          {data.daily.map((d, i) => {
            const dt = new Date(`${d.date}T12:00:00`);
            const wd = isZh ? ['周日','周一','周二','周三','周四','周五','周六'][dt.getDay()] : ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][dt.getDay()];
            const left = ((d.tempMinC - weekMin) / span) * 100;
            const width = Math.max(((d.tempMaxC - d.tempMinC) / span) * 100, 6);
            return (
              <div key={d.date} className="flex items-center gap-2.5" style={{ padding: '6px 0', borderTop: i ? '1px solid rgba(255,255,255,.14)' : 'none', fontSize: 13.5 }}>
                <span style={{ width: 38 }}>{i === 0 ? (isZh ? '今天' : 'Today') : wd}</span>
                <Icon code={d.weatherCode} isDay size={16} />
                <span style={{ width: 30, textAlign: 'right', color: 'rgba(255,255,255,.75)', fontVariantNumeric: 'tabular-nums' }}>{Math.round(d.tempMinC)}°</span>
                <span style={{ flex: 1, height: 5, borderRadius: 99, background: 'rgba(255,255,255,.18)', position: 'relative' }}>
                  <span style={{ position: 'absolute', left: `${left}%`, width: `${width}%`, top: 0, bottom: 0, borderRadius: 99, background: '#5ac8d8' }} />
                </span>
                <span style={{ width: 30, fontVariantNumeric: 'tabular-nums' }}>{Math.round(d.tempMaxC)}°</span>
                <span style={{ width: 38, textAlign: 'right', color: '#8fd8ff', fontSize: 12 }}>{d.precipProbMaxPct ? `${d.precipProbMaxPct}%` : ''}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
