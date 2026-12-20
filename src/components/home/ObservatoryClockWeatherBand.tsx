import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  Droplets,
  LocateFixed,
  MapPin,
  Moon,
  RefreshCw,
  Search,
  Sun,
  Wind,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { apiUrl } from '../../apiBase.ts';

interface ClockPrefs {
  showSeconds: boolean;
  hour24: boolean;
}

interface SavedCity {
  name: string;
  country?: string;
  lat: number;
  lon: number;
  isManual?: boolean;
}

interface WeatherSnapshot {
  lat: number;
  lon: number;
  timezone: string;
  city: string;
  country: string;
  temperature: number;
  apparentTemperature: number | null;
  humidity: number;
  windSpeed: number;
  weatherCode: number;
  isDay: boolean;
  max: number | null;
  min: number | null;
  conditionZh: string;
  conditionEn: string;
  fetchedAt: number;
}

interface CitySearchResult {
  name: string;
  admin1?: string;
  country?: string;
  lat: number;
  lon: number;
}

const CLOCK_PREFS_KEY = 'one_home_clock_prefs_v1';
const WEATHER_CITY_KEY = 'one_home_weather_city_v1';
const WEATHER_CACHE_KEY = 'one_home_weather_cache_v1';
const AUTO_REFRESH_MS = 20 * 60 * 1000;

const DEFAULT_CITY: SavedCity = {
  name: '安曼',
  country: 'Jordan',
  lat: 31.95,
  lon: 35.91,
};

const PRESET_CITIES: { zh: string; en: string; ar: string; country: string; lat: number; lon: number }[] = [
  { zh: '北京', en: 'Beijing', ar: 'بكين', country: 'CN', lat: 39.9042, lon: 116.4074 },
  { zh: '上海', en: 'Shanghai', ar: 'شنغهاي', country: 'CN', lat: 31.2304, lon: 121.4737 },
  { zh: '安曼', en: 'Amman', ar: 'عمّان', country: 'JO', lat: 31.95, lon: 35.91 },
  { zh: '迪拜', en: 'Dubai', ar: 'دبي', country: 'AE', lat: 25.2048, lon: 55.2708 },
  { zh: '利雅得', en: 'Riyadh', ar: 'الرياض', country: 'SA', lat: 24.7136, lon: 46.6753 },
  { zh: '伦敦', en: 'London', ar: 'لندن', country: 'GB', lat: 51.5074, lon: -0.1278 },
  { zh: '东京', en: 'Tokyo', ar: 'طوكيو', country: 'JP', lat: 35.6762, lon: 139.6503 },
  { zh: '纽约', en: 'New York', ar: 'نيويورك', country: 'US', lat: 40.7128, lon: -74.006 },
];

function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

function mapWmoCondition(code: number): { zh: string; en: string; ar: string } {
  if (code === 0) return { zh: '晴朗', en: 'Clear', ar: 'صافٍ' };
  if (code === 1 || code === 2) return { zh: '局部多云', en: 'Partly cloudy', ar: 'غائم جزئياً' };
  if (code === 3) return { zh: '阴天', en: 'Overcast', ar: 'غائم' };
  if (code === 45 || code === 48) return { zh: '雾', en: 'Fog', ar: 'ضباب' };
  if (code >= 51 && code <= 57) return { zh: '毛毛雨', en: 'Drizzle', ar: 'رذاذ' };
  if (code >= 61 && code <= 67) return { zh: '雨', en: 'Rain', ar: 'مطر' };
  if (code >= 71 && code <= 77) return { zh: '雪', en: 'Snow', ar: 'ثلج' };
  if (code >= 80 && code <= 82) return { zh: '阵雨', en: 'Showers', ar: 'زخات مطر' };
  if (code >= 85 && code <= 86) return { zh: '阵雪', en: 'Snow showers', ar: 'زخات ثلج' };
  if (code >= 95) return { zh: '雷暴', en: 'Thunderstorm', ar: 'عاصفة رعدية' };
  return { zh: '多云', en: 'Cloudy', ar: 'غائم' };
}

function renderWeatherIcon(code: number, isDay: boolean) {
  const cls = 'h-7 w-7 stroke-[1.5] text-[#E5C07B]';
  if (code === 0 || code === 1) return isDay ? <Sun className={cls} /> : <Moon className={cls} />;
  if (code === 45 || code === 48) return <CloudFog className={cls} />;
  if (code >= 95) return <CloudLightning className={cls} />;
  if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return <CloudSnow className={cls} />;
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return <CloudRain className={cls} />;
  if (code === 2 || code === 3) return <Cloud className={cls} />;
  return isDay ? <Sun className={cls} /> : <Moon className={cls} />;
}

function formatUtcOffset(timeZone: string, date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(date);
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value || '';
    if (tzPart) return tzPart.replace('GMT', 'UTC');
  } catch {
    // ignore
  }
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absH = Math.floor(Math.abs(offsetMin) / 60);
  return `UTC${sign}${absH}`;
}

export const ObservatoryClockWeatherBand: React.FC<{ lang: Language }> = ({ lang }) => {
  const isEn = lang === 'en';
  const isAr = lang === 'ar';
  const locale = isAr ? 'ar' : isEn ? 'en-US' : 'zh-CN';

  const [now, setNow] = useState<Date>(() => new Date());
  const [prefs, setPrefs] = useState<ClockPrefs>(() => {
    const saved = readJson<ClockPrefs>(CLOCK_PREFS_KEY);
    return {
      showSeconds: saved?.showSeconds ?? true,
      hour24: saved?.hour24 ?? true,
    };
  });

  const [selectedCity, setSelectedCity] = useState<SavedCity>(() => {
    const saved = readJson<SavedCity>(WEATHER_CITY_KEY);
    if (saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lon)) return saved;
    return DEFAULT_CITY;
  });

  const [weather, setWeather] = useState<WeatherSnapshot | null>(() => {
    const cached = readJson<WeatherSnapshot>(WEATHER_CACHE_KEY);
    if (cached && Number.isFinite(cached.temperature)) return cached;
    return null;
  });
  const [loading, setLoading] = useState(false);
  const [locating, setLocating] = useState(false);
  const [usingCache, setUsingCache] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<CitySearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const initGeoRef = useRef(false);

  // Tick every second when seconds are visible, or aligned to minute otherwise
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), prefs.showSeconds ? 1000 : 15000);
    return () => window.clearInterval(id);
  }, [prefs.showSeconds]);

  const updatePrefs = (patch: Partial<ClockPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      writeJson(CLOCK_PREFS_KEY, next);
      return next;
    });
  };

  const fetchWeather = useCallback(
    async (target: SavedCity, resolveName = false) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        let snap: WeatherSnapshot | null = null;

        // Primary: existing backend /api/environment/weather proxy (Open-Meteo + caching)
        try {
          const qs = new URLSearchParams({
            lat: String(target.lat),
            lon: String(target.lon),
            lang: isAr ? 'ar' : isEn ? 'en' : 'zh',
          });
          const res = await fetch(apiUrl(`/api/environment/weather?${qs.toString()}`), {
            credentials: 'include',
          });
          if (res.ok) {
            const d = await res.json();
            if (d?.success && Number.isFinite(Number(d.temperatureC))) {
              const firstDay = Array.isArray(d.daily) && d.daily.length > 0 ? d.daily[0] : null;
              const locLabel = String(d.locationName || target.name || DEFAULT_CITY.name)
                .split('·')
                .pop()!
                .trim();
              snap = {
                lat: Number(d.latitude ?? target.lat),
                lon: Number(d.longitude ?? target.lon),
                timezone: String(d.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
                city: resolveName && locLabel ? locLabel : target.name || locLabel,
                country: target.country || '',
                temperature: Math.round(Number(d.temperatureC)),
                apparentTemperature:
                  typeof d.apparentTemperatureC === 'number' && Number.isFinite(d.apparentTemperatureC)
                    ? Math.round(d.apparentTemperatureC)
                    : null,
                humidity: Math.round(Number(d.humidityPct ?? 0)),
                windSpeed: Math.round(Number(d.windSpeedKmh ?? 0)),
                weatherCode: Number(d.weatherCode ?? 0),
                isDay: Boolean(d.isDay ?? true),
                max: firstDay && Number.isFinite(Number(firstDay.tempMaxC)) ? Math.round(Number(firstDay.tempMaxC)) : null,
                min: firstDay && Number.isFinite(Number(firstDay.tempMinC)) ? Math.round(Number(firstDay.tempMinC)) : null,
                conditionZh: String(d.conditionZh || mapWmoCondition(Number(d.weatherCode ?? 0)).zh),
                conditionEn: String(d.conditionEn || mapWmoCondition(Number(d.weatherCode ?? 0)).en),
                fetchedAt: Date.now(),
              };
            }
          }
        } catch {
          // fallback below
        }

        // Direct Open-Meteo fallback so live weather works even without backend proxy
        if (!snap) {
          const directUrl =
            `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(String(target.lat))}` +
            `&longitude=${encodeURIComponent(String(target.lon))}` +
            `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day` +
            `&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto`;
          const directRes = await fetch(directUrl, { signal: AbortSignal.timeout(7000) });
          if (!directRes.ok) throw new Error(`HTTP ${directRes.status}`);
          const dj = await directRes.json();
          const cur = dj?.current;
          if (!cur || !Number.isFinite(Number(cur.temperature_2m))) {
            throw new Error('empty_weather');
          }
          const code = Number(cur.weather_code ?? 0);
          const cond = mapWmoCondition(code);
          snap = {
            lat: Number(dj.latitude ?? target.lat),
            lon: Number(dj.longitude ?? target.lon),
            timezone: String(dj.timezone || 'UTC'),
            city: target.name,
            country: target.country || '',
            temperature: Math.round(Number(cur.temperature_2m)),
            apparentTemperature:
              typeof cur.apparent_temperature === 'number' ? Math.round(cur.apparent_temperature) : null,
            humidity: Math.round(Number(cur.relative_humidity_2m ?? 0)),
            windSpeed: Math.round(Number(cur.wind_speed_10m ?? 0)),
            weatherCode: code,
            isDay: Number(cur.is_day ?? 1) === 1,
            max: Array.isArray(dj?.daily?.temperature_2m_max)
              ? Math.round(Number(dj.daily.temperature_2m_max[0]))
              : null,
            min: Array.isArray(dj?.daily?.temperature_2m_min)
              ? Math.round(Number(dj.daily.temperature_2m_min[0]))
              : null,
            conditionZh: cond.zh,
            conditionEn: cond.en,
            fetchedAt: Date.now(),
          };
        }

        setWeather(snap);
        setUsingCache(false);
        writeJson(WEATHER_CACHE_KEY, snap);
        if (resolveName && snap.city) {
          setSelectedCity((prev) => {
            if (prev.isManual) return prev;
            const next = { ...prev, name: snap!.city, lat: snap!.lat, lon: snap!.lon };
            writeJson(WEATHER_CITY_KEY, next);
            return next;
          });
        }
      } catch {
        setUsingCache(true);
        setErrorMsg(isEn ? 'Unable to refresh weather' : isAr ? 'تعذّر تحديث الطقس' : '天气暂时无法刷新');
      } finally {
        setLoading(false);
      }
    },
    [isAr, isEn],
  );

  // Initial load + silent geolocation if user hasn't manually chosen a city
  useEffect(() => {
    void fetchWeather(selectedCity, false);
    if (initGeoRef.current) return;
    initGeoRef.current = true;
    const saved = readJson<SavedCity>(WEATHER_CITY_KEY);
    if (saved?.isManual) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const gpsCity: SavedCity = {
          name: selectedCity.name,
          lat: Number(pos.coords.latitude.toFixed(3)),
          lon: Number(pos.coords.longitude.toFixed(3)),
          isManual: false,
        };
        setSelectedCity(gpsCity);
        writeJson(WEATHER_CITY_KEY, gpsCity);
        void fetchWeather(gpsCity, true);
      },
      () => {
        // gracefully keep current default/saved city
      },
      { timeout: 6000, maximumAge: 10 * 60 * 1000 },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Periodic refresh every 20 minutes
  useEffect(() => {
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void fetchWeather(selectedCity, false);
      }
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [fetchWeather, selectedCity]);

  const handleUseCurrentLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      void fetchWeather(selectedCity, false);
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const gpsCity: SavedCity = {
          name: isEn ? 'Current location' : isAr ? 'الموقع الحالي' : '当前位置',
          lat: Number(pos.coords.latitude.toFixed(3)),
          lon: Number(pos.coords.longitude.toFixed(3)),
          isManual: false,
        };
        setSelectedCity(gpsCity);
        writeJson(WEATHER_CITY_KEY, gpsCity);
        setPickerOpen(false);
        void fetchWeather(gpsCity, true).finally(() => setLocating(false));
      },
      () => {
        setLocating(false);
        setErrorMsg(isEn ? 'Location permission denied' : isAr ? 'تم رفض إذن الموقع' : '未获得定位权限');
      },
      { timeout: 8000 },
    );
  }, [fetchWeather, isAr, isEn, selectedCity]);

  const handlePickCity = (city: SavedCity) => {
    const manualCity: SavedCity = { ...city, isManual: true };
    setSelectedCity(manualCity);
    writeJson(WEATHER_CITY_KEY, manualCity);
    setPickerOpen(false);
    setQuery('');
    setSearchResults([]);
    void fetchWeather(manualCity, false);
  };

  // Focus input & Escape handler when city picker modal opens
  useEffect(() => {
    if (!pickerOpen) return;
    window.setTimeout(() => inputRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPickerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pickerOpen]);

  // Debounced live city search
  useEffect(() => {
    if (!pickerOpen) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const codeLang = isAr ? 'ar' : isEn ? 'en' : 'zh';
        let results: CitySearchResult[] = [];
        try {
          const res = await fetch(
            apiUrl(`/api/environment/weather/search?q=${encodeURIComponent(trimmed)}&lang=${codeLang}`),
          );
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data?.results)) results = data.results;
          }
        } catch {
          // fallback below
        }
        if (results.length === 0) {
          const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(trimmed)}&count=8&language=${codeLang}&format=json`;
          const geoRes = await fetch(geoUrl, { signal: AbortSignal.timeout(6000) });
          if (geoRes.ok) {
            const gj = await geoRes.json();
            if (Array.isArray(gj?.results)) {
              results = gj.results.slice(0, 8).map((r: any) => ({
                name: String(r.name || ''),
                admin1: r.admin1 ? String(r.admin1) : '',
                country: r.country ? String(r.country) : '',
                lat: Number(r.latitude),
                lon: Number(r.longitude),
              }));
            }
          }
        }
        if (!cancelled) setSearchResults(results);
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 260);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pickerOpen, query, isAr, isEn]);

  const activeTz = weather?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  const clockParts = useMemo(() => {
    try {
      const formatter = new Intl.DateTimeFormat(locale, {
        timeZone: activeTz,
        hour: '2-digit',
        minute: '2-digit',
        second: prefs.showSeconds ? '2-digit' : undefined,
        hour12: !prefs.hour24,
      });
      const parts = formatter.formatToParts(now);
      const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
      const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
      const ss = parts.find((p) => p.type === 'second')?.value ?? '';
      const period = parts.find((p) => p.type === 'dayPeriod')?.value ?? '';
      return { hh, mm, ss, period };
    } catch {
      const h = now.getHours();
      const displayH = prefs.hour24 ? h : h % 12 || 12;
      return {
        hh: String(displayH).padStart(2, '0'),
        mm: String(now.getMinutes()).padStart(2, '0'),
        ss: prefs.showSeconds ? String(now.getSeconds()).padStart(2, '0') : '',
        period: prefs.hour24 ? '' : h >= 12 ? 'PM' : 'AM',
      };
    }
  }, [now, activeTz, locale, prefs.hour24, prefs.showSeconds]);

  const dateLine = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(locale, {
        timeZone: activeTz,
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        weekday: 'long',
      }).format(now);
    } catch {
      return now.toDateString();
    }
  }, [now, activeTz, locale]);

  const utcLabel = useMemo(() => formatUtcOffset(activeTz, now), [activeTz, now]);

  const displayCondition = weather
    ? isAr
      ? mapWmoCondition(weather.weatherCode).ar
      : isEn
        ? weather.conditionEn
        : weather.conditionZh
    : isEn
      ? 'Loading…'
      : isAr
        ? 'جارٍ التحميل…'
        : '获取中…';

  const updatedTimeStr = useMemo(() => {
    if (!weather?.fetchedAt) return '';
    try {
      return new Intl.DateTimeFormat(locale, {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(weather.fetchedAt));
    } catch {
      return '';
    }
  }, [weather?.fetchedAt, locale]);

  const cityLabel = selectedCity.name || weather?.city || DEFAULT_CITY.name;

  return (
    <section
      aria-label={isEn ? 'Live clock and weather' : isAr ? 'الساعة والطقس المباشر' : '实时时钟与天气'}
      className="relative z-10 border-y border-[rgba(229,192,123,0.16)] py-6 sm:py-7"
    >
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 md:gap-0 items-center">
        {/* Left: Calm Large Tabular-Nums Clock */}
        <div className="md:col-span-7 md:pe-8 flex flex-col justify-center">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <div
              dir="ltr"
              className="tabular-nums font-light tracking-[-0.04em] leading-none text-[#F7F4EC] text-[52px] sm:text-[66px] lg:text-[74px]"
            >
              <span>
                {clockParts.hh}:{clockParts.mm}
              </span>
              {prefs.showSeconds && clockParts.ss && (
                <span className="text-[28px] sm:text-[36px] font-light text-[#E5C07B]/80 ms-1.5">
                  :{clockParts.ss}
                </span>
              )}
              {!prefs.hour24 && clockParts.period && (
                <span className="text-[16px] sm:text-[18px] font-normal tracking-normal text-[#A1A8B8] ms-2">
                  {clockParts.period}
                </span>
              )}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-[#A1A8B8]">
            <span className="text-[#E6E3DB]">{dateLine}</span>
            <span className="nh-mono text-[11px] tracking-[0.08em] text-[#7E8799]">
              {activeTz.split('/').pop()?.replace(/_/g, ' ')} · {utcLabel}
            </span>
            <span className="flex items-center gap-3 text-[11.5px] nh-mono text-[#7E8799]">
              <button
                type="button"
                onClick={() => updatePrefs({ showSeconds: !prefs.showSeconds })}
                className={`transition-colors cursor-pointer hover:text-[#F3D9A4] ${
                  prefs.showSeconds ? 'text-[#E5C07B]' : 'text-[#7E8799]'
                }`}
              >
                {isEn ? (prefs.showSeconds ? 'SEC ON' : 'SEC OFF') : isAr ? (prefs.showSeconds ? 'إخفاء الثواني' : 'إظهار الثواني') : prefs.showSeconds ? '显示秒数' : '隐藏秒数'}
              </button>
              <button
                type="button"
                onClick={() => updatePrefs({ hour24: !prefs.hour24 })}
                className="transition-colors cursor-pointer text-[#A1A8B8] hover:text-[#F3D9A4]"
              >
                {prefs.hour24 ? '24h' : '12h'}
              </button>
            </span>
          </div>
        </div>

        {/* Right: Hairline-Split Real-Time Weather */}
        <div className="md:col-span-5 md:ps-8 pt-5 md:pt-0 border-t md:border-t-0 md:border-s border-[rgba(229,192,123,0.16)] flex flex-col justify-center gap-3.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="group inline-flex items-center gap-1.5 text-[14px] font-medium text-[#F3D9A4] hover:text-[#FFF0C8] transition-colors cursor-pointer truncate"
              title={isEn ? 'Switch city' : isAr ? 'تغيير المدينة' : '切换城市'}
            >
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[#E5C07B]" />
              <span className="truncate">{cityLabel}</span>
              <span className="text-[11px] text-[#7E8799] group-hover:text-[#E5C07B] transition-colors">
                {isEn ? 'Change' : isAr ? 'تغيير' : '切换'}
              </span>
            </button>

            <div className="flex items-center gap-2 shrink-0 text-[#8E96A8]">
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                disabled={locating}
                className="p-1 hover:text-[#F3D9A4] transition-colors cursor-pointer disabled:opacity-40"
                title={isEn ? 'Use current location' : isAr ? 'استخدام الموقع الحالي' : '使用当前位置'}
              >
                <LocateFixed className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void fetchWeather(selectedCity, false)}
                disabled={loading}
                className="p-1 hover:text-[#F3D9A4] transition-colors cursor-pointer disabled:opacity-40"
                title={isEn ? 'Refresh weather' : isAr ? 'تحديث الطقس' : '刷新天气'}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="shrink-0">
              {renderWeatherIcon(weather?.weatherCode ?? 0, weather?.isDay ?? true)}
            </div>
            <div className="flex items-baseline gap-2.5 min-w-0">
              <span
                dir="ltr"
                className="tabular-nums text-[40px] sm:text-[46px] font-light leading-none tracking-[-0.03em] text-[#F7F4EC]"
              >
                {weather ? `${weather.temperature}°` : '--°'}
              </span>
              <div className="min-w-0">
                <div className="text-[14px] text-[#E6E3DB] truncate">{displayCondition}</div>
                {weather && weather.max !== null && weather.min !== null && (
                  <div className="nh-mono text-[11px] tabular-nums text-[#8E96A8]">
                    {isEn ? `H ${weather.max}° · L ${weather.min}°` : isAr ? `عظمى ${weather.max}° · صغرى ${weather.min}°` : `最高 ${weather.max}° · 最低 ${weather.min}°`}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] nh-mono tabular-nums text-[#8E96A8]">
            {weather && weather.apparentTemperature !== null && (
              <span>
                {isEn ? `Feels ${weather.apparentTemperature}°` : isAr ? `الإحساس ${weather.apparentTemperature}°` : `体感 ${weather.apparentTemperature}°`}
              </span>
            )}
            {weather && (
              <span className="inline-flex items-center gap-1">
                <Droplets className="h-3 w-3 text-[#E5C07B]/75" />
                {weather.humidity}%
              </span>
            )}
            {weather && (
              <span className="inline-flex items-center gap-1">
                <Wind className="h-3 w-3 text-[#E5C07B]/75" />
                {weather.windSpeed} km/h
              </span>
            )}
            {updatedTimeStr && (
              <span className="text-[#6F7889]">
                {usingCache
                  ? isEn
                    ? `Cached ${updatedTimeStr}`
                    : isAr
                      ? `مخزّن ${updatedTimeStr}`
                      : `缓存 ${updatedTimeStr}`
                  : isEn
                    ? `Updated ${updatedTimeStr}`
                    : isAr
                      ? `تحديث ${updatedTimeStr}`
                      : `更新 ${updatedTimeStr}`}
              </span>
            )}
          </div>

          {errorMsg && <div className="text-[11.5px] text-[#E5C07B]/85">{errorMsg}</div>}
        </div>
      </div>

      {/* Flat Hairline City Picker Modal */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setPickerOpen(false)}
        >
          <div
            className="w-full max-w-md border border-[rgba(229,192,123,0.28)] bg-[#0E1016] text-[#F3F4F6] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-medium text-[#F7F4EC]">
                {isEn ? 'Select weather city' : isAr ? 'اختيار مدينة الطقس' : '选择天气城市'}
              </h3>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="p-1 text-[#8E96A8] hover:text-[#F3F4F6] cursor-pointer"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-2 border-b border-[rgba(229,192,123,0.24)] pb-2">
              <Search className="h-4 w-4 shrink-0 text-[#E5C07B]" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchResults.length > 0) {
                    const first = searchResults[0];
                    handlePickCity({ name: first.name, country: first.country, lat: first.lat, lon: first.lon });
                  }
                }}
                placeholder={isEn ? 'Search city name…' : isAr ? 'ابحث عن اسم المدينة…' : '输入城市名搜索…'}
                className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[#F3F4F6] placeholder:text-[#6F7889] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={handleUseCurrentLocation}
              disabled={locating}
              className="flex w-full items-center gap-2 border-b border-[rgba(229,192,123,0.12)] pb-3 text-[13px] text-[#E5C07B] hover:text-[#FFF0C8] cursor-pointer disabled:opacity-50"
            >
              <LocateFixed className="h-3.5 w-3.5" />
              <span>
                {isEn ? 'Use my current location' : isAr ? 'استخدام موقعي الحالي' : '使用当前位置定位'}
              </span>
            </button>

            {query.trim() ? (
              <div className="max-h-56 overflow-y-auto divide-y divide-[rgba(229,192,123,0.10)]">
                {searching && (
                  <div className="py-4 text-center text-[12.5px] text-[#8E96A8]">
                    {isEn ? 'Searching…' : isAr ? 'جارٍ البحث…' : '搜索中…'}
                  </div>
                )}
                {!searching && searchResults.length === 0 && (
                  <div className="py-4 text-center text-[12.5px] text-[#8E96A8]">
                    {isEn ? 'No matching cities' : isAr ? 'لا توجد نتائج مطابقة' : '未找到匹配城市'}
                  </div>
                )}
                {!searching &&
                  searchResults.map((item, idx) => (
                    <button
                      key={`${item.lat}-${item.lon}-${idx}`}
                      type="button"
                      onClick={() =>
                        handlePickCity({
                          name: item.name,
                          country: item.country,
                          lat: item.lat,
                          lon: item.lon,
                        })
                      }
                      className="flex w-full items-center justify-between py-2.5 text-left text-[13px] hover:text-[#F3D9A4] cursor-pointer"
                    >
                      <span>
                        {item.name}
                        {item.admin1 ? ` · ${item.admin1}` : ''}
                      </span>
                      <span className="text-[11px] nh-mono text-[#7E8799]">{item.country}</span>
                    </button>
                  ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                {PRESET_CITIES.map((c) => {
                  const label = isAr ? c.ar : isEn ? c.en : c.zh;
                  return (
                    <button
                      key={c.en}
                      type="button"
                      onClick={() => handlePickCity({ name: label, country: c.country, lat: c.lat, lon: c.lon })}
                      className="border border-[rgba(229,192,123,0.18)] px-2.5 py-2 text-[12.5px] text-[#E6E3DB] hover:border-[#E5C07B] hover:text-[#F3D9A4] transition-colors cursor-pointer"
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
