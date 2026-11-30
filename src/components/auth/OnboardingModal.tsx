import React, { useState } from 'react';
import { User, Language } from '../../types/index.ts';
import { WORLD_COUNTRIES, PRESET_AVATARS, resolveCoordinates } from '../../utils/geoData.ts';
import {
  Check,
  ArrowRight,
  ArrowLeft,
  Eye,
  EyeOff,
  CheckCircle2,
  MapPin,
} from 'lucide-react';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';

interface OnboardingModalProps {
  isOpen: boolean;
  user: User;
  onComplete: (updatedUser: User) => void;
  lang: Language;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  isOpen,
  user,
  onComplete,
  lang
}) => {
  const isZh = lang === 'zh';
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  const [username, setUsername] = useState(user.username || '');
  const [displayName, setDisplayName] = useState(user.displayName || '');
  const [avatar, setAvatar] = useState(user.avatar || PRESET_AVATARS[0]);
  const [customAvatarUrl, setCustomAvatarUrl] = useState('');
  const [showCustomAvatarInput, setShowCustomAvatarInput] = useState(false);

  const [countryCode, setCountryCode] = useState(user.location?.countryCode || 'CN');
  const [cityName, setCityName] = useState(user.location?.cityName || 'Beijing');
  const [isPublic, setIsPublic] = useState(user.location?.isPublic ?? true);

  const [bio, setBio] = useState(user.bio || 'Exploring connections across humanity.');
  const [selectedInterests, setSelectedInterests] = useState<string[]>(
    user.interests && user.interests.length > 0
      ? user.interests
      : ['Architecture', 'Languages', 'Music']
  );

  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const currentCountry = WORLD_COUNTRIES.find(c => c.code === countryCode) || WORLD_COUNTRIES[0];

  const availableInterests = [
    'Architecture',
    'Botany & Nature',
    'AI Hub',
    'Languages',
    'Tea & Coffee Culture',
    'Literature',
    'Philosophy',
    'Chess',
    'Renewable Energy',
    'Photography',
    'Digital Art',
    'Music',
    'Global Travel'
  ];

  const toggleInterest = (item: string) => {
    setSelectedInterests(prev =>
      prev.includes(item) ? prev.filter(i => i !== item) : [...prev, item]
    );
  };

  const handleCountryChange = (code: string) => {
    setCountryCode(code);
    const country = WORLD_COUNTRIES.find(c => c.code === code);
    if (country && country.cities.length > 0) {
      setCityName(country.cities[0].name);
    }
  };

  const handleFinalSubmit = async () => {
    setIsLoading(true);
    setErrorMsg(null);

    const countryName = currentCountry.name;

    try {
      const res = await fetch('/api/auth/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          displayName,
          avatar,
          countryCode,
          countryName,
          cityName,
          isPublic,
          bio,
          interests: selectedInterests
        })
      });

      const data = await res.json();
      if (data.success && data.user) {
        onComplete(data.user);
      } else {
        setErrorMsg(data.error || 'Failed to complete profile setup.');
      }
    } catch {
      setErrorMsg('Network error saving profile.');
    } finally {
      setIsLoading(false);
    }
  };

  const fieldCls =
    'w-full px-3.5 py-2.5 rounded-xl bg-white/65 dark:bg-slate-900/60 backdrop-blur-md border border-sky-900/15 dark:border-sky-300/18 text-slate-900 dark:text-sky-50 focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 transition-colors';

  return (
    <div className="fixed inset-0 z-50 bg-[#030916]/72 backdrop-blur-xl flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain">
      <div className="w-full max-w-xl max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain bg-[#f4f9ff]/84 dark:bg-[#081326]/82 backdrop-blur-2xl border border-sky-900/15 dark:border-sky-300/22 rounded-[28px] shadow-[0_24px_80px_rgba(2,8,23,0.52)] space-y-5 sm:space-y-6 p-5 sm:p-8 animate-in fade-in duration-300">
        {/* Top Progress Indicator */}
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-sky-600 dark:text-sky-300">
            <span className="flex items-center gap-2.5">
              <span className="dark:hidden">
                <ParadiseBrandEmblem variant="medallion" size={28} surface="light" />
              </span>
              <span className="hidden dark:inline-flex">
                <ParadiseBrandEmblem variant="medallion" size={28} surface="dark" />
              </span>
              <span className="font-medium tracking-[0.16em] uppercase">
                {isZh ? 'ONE · 初始档案' : 'ONE · PROFILE'}
              </span>
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {isZh ? `第 ${step} / 3 步` : `Step ${step} of 3`}
            </span>
          </div>
          <div className="w-full h-1.5 bg-sky-950/10 dark:bg-sky-200/10 rounded-full overflow-hidden">
            <div
              className="h-full w-full origin-left bg-gradient-to-r from-sky-500 to-cyan-400 transition-transform duration-300"
              style={{ transform: `scaleX(${step / 3})` }}
            />
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50/90 dark:bg-rose-950/75 border border-rose-300/50 dark:border-rose-500/35 text-rose-700 dark:text-rose-300 text-xs">
            {errorMsg}
          </div>
        )}

        {/* STEP 1: IDENTITY & AVATAR */}
        {step === 1 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-sky-50 tracking-tight">
                {isZh ? '建立你的数字身份' : 'Shape Your Identity'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {isZh ? '选择头像与称呼，让世界上的伙伴认出你。' : 'Choose how you appear to fellow guests across ONE.'}
              </p>
            </div>

            <div className="space-y-3">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {isZh ? '选择头像' : 'Choose an Avatar'}
              </label>

              <div className="flex items-center space-x-4">
                <img
                  src={avatar}
                  alt="Selected avatar"
                  className="w-16 h-16 rounded-2xl object-cover border-2 border-sky-500 dark:border-sky-400 shadow-md shrink-0"
                />
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 flex-1">
                  {PRESET_AVATARS.map((av, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setAvatar(av)}
                      className={`relative rounded-xl overflow-hidden aspect-square border cursor-pointer transition-[border-color,box-shadow,transform] ${
                        avatar === av
                          ? 'border-sky-500 dark:border-sky-400 ring-2 ring-sky-500/35 dark:ring-sky-400/40 scale-105'
                          : 'border-sky-900/15 dark:border-white/12 hover:border-sky-400/60'
                      }`}
                    >
                      <img src={av} alt="Preset" className="w-full h-full object-cover" />
                      {avatar === av && (
                        <div className="absolute inset-0 bg-sky-950/45 flex items-center justify-center">
                          <Check className="w-3.5 h-3.5 text-white" />
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowCustomAvatarInput(!showCustomAvatarInput)}
                  className="text-[11px] text-sky-600 dark:text-sky-300 hover:underline cursor-pointer"
                >
                  {showCustomAvatarInput
                    ? (isZh ? '使用预设头像' : 'Use Presets')
                    : (isZh ? '或输入自定义头像图片链接' : 'Or enter custom avatar image URL')}
                </button>
                {showCustomAvatarInput && (
                  <div className="mt-2 flex items-center space-x-2">
                    <input
                      type="url"
                      value={customAvatarUrl}
                      onChange={e => setCustomAvatarUrl(e.target.value)}
                      placeholder="https://..."
                      className={`flex-1 py-1.5 text-xs ${fieldCls}`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (customAvatarUrl.trim()) setAvatar(customAvatarUrl.trim());
                      }}
                      className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer"
                    >
                      {isZh ? '应用' : 'Apply'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1">{isZh ? '显示昵称' : 'Display Name'}</label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                  placeholder={isZh ? '例如：林栖 / Sarah' : 'e.g. Li Wei or Sarah'}
                  className={fieldCls}
                />
              </div>

              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1">{isZh ? '用户名 (@)' : 'Username (@)'}</label>
                <input
                  type="text"
                  required
                  maxLength={40}
                  value={username}
                  onChange={e => setUsername(e.target.value.replace(/[\r\n\t\u0000-\u001F\u007F]/g, ''))}
                  placeholder="Username"
                  className={fieldCls}
                />
              </div>
            </div>

            <div className="flex justify-end pt-3">
              <button
                type="button"
                disabled={!displayName.trim() || !username.trim()}
                onClick={() => setStep(2)}
                className="flex items-center space-x-1.5 px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 hover:brightness-110 disabled:opacity-40 text-slate-950 font-semibold text-xs shadow-md shadow-sky-500/20 transition-[filter,opacity,scale] duration-150 ease-out enabled:active:scale-[0.96] cursor-pointer"
              >
                <span>{isZh ? '下一步：所在城市' : 'Continue to Location'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: LOCATION */}
        {step === 2 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-sky-50 tracking-tight">
                {isZh ? '设置你的所在时区与城市' : 'Set Your Home Sanctuary'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {isZh ? '用于同步当地昼夜节律，以及在社交与社区中展示你的坐标。' : 'Aligns your local daylight rhythm and optional public presence.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1">{isZh ? '国家 / 地区' : 'Country'}</label>
                <select
                  value={countryCode}
                  onChange={e => handleCountryChange(e.target.value)}
                  className={fieldCls}
                >
                  {WORLD_COUNTRIES.map(c => (
                    <option key={c.code} value={c.code}>
                      {c.flag} {c.nativeName} ({c.name})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1">{isZh ? '城市' : 'City'}</label>
                {currentCountry.cities.length > 0 ? (
                  <select
                    value={cityName}
                    onChange={e => setCityName(e.target.value)}
                    className={fieldCls}
                  >
                    {currentCountry.cities.map(ct => (
                      <option key={ct.name} value={ct.name}>
                        {ct.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={cityName}
                    onChange={e => setCityName(e.target.value)}
                    placeholder={isZh ? '输入城市名称' : 'Enter your city name'}
                    className={fieldCls}
                  />
                )}
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-white/55 dark:bg-slate-900/55 backdrop-blur-md border border-sky-900/12 dark:border-sky-300/16 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center space-x-2.5">
                  {isPublic ? (
                    <Eye className="w-5 h-5 text-sky-500 dark:text-sky-300" />
                  ) : (
                    <EyeOff className="w-5 h-5 text-slate-500 dark:text-slate-400" />
                  )}
                  <div>
                    <span className="block text-xs font-semibold text-slate-900 dark:text-sky-50">
                      {isZh ? '公开所在城市坐标' : 'Share City Location'}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isPublic
                        ? (isZh ? '其他成员可以看到你的城市并交流。' : 'Your city will appear on your public profile.')
                        : (isZh ? '你的位置将保持私密，不会对外展示。' : 'Your coordinates remain private and hidden.')}
                    </span>
                  </div>
                </div>

                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={isPublic}
                    onChange={e => setIsPublic(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-slate-300/80 dark:bg-white/15 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-transform peer-checked:bg-sky-500 dark:peer-checked:bg-sky-400"></div>
                </label>
              </div>

              {isPublic && (
                <div className="p-2.5 rounded-xl bg-sky-500/10 dark:bg-sky-400/12 border border-sky-500/25 dark:border-sky-300/22 flex items-center space-x-2.5 text-xs text-sky-800 dark:text-sky-200 tabular-nums">
                  <MapPin className="w-4 h-4 shrink-0" />
                  <span>
                    <span className="font-semibold">
                      {cityName}, {currentCountry.name}
                    </span>{' '}
                    ({resolveCoordinates(countryCode, cityName).lat.toFixed(2)}°,{' '}
                    {resolveCoordinates(countryCode, cityName).lng.toFixed(2)}°)
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-3">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="flex items-center space-x-1.5 px-4 py-2 rounded-xl bg-white/60 dark:bg-white/[0.06] border border-sky-900/12 dark:border-sky-300/15 text-slate-700 dark:text-slate-300 text-xs font-medium cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{isZh ? '上一步' : 'Back'}</span>
              </button>

              <button
                type="button"
                onClick={() => setStep(3)}
                className="flex items-center space-x-1.5 px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 hover:brightness-110 text-slate-950 font-semibold text-xs shadow-md shadow-sky-500/20 transition-[filter,scale] duration-150 ease-out active:scale-[0.96] cursor-pointer"
              >
                <span>{isZh ? '下一步：兴趣与简介' : 'Continue to Bio'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: PERSPECTIVE & INTERESTS */}
        {step === 3 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-sky-50 tracking-tight">
                {isZh ? '分享你的兴趣与灵感' : 'Share Your Voice & Interests'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {isZh ? '帮助同好与智能向导更懂你的探索方向。' : 'Helps fellow explorers and your guide personalize your space.'}
              </p>
            </div>

            <div className="text-xs">
              <label className="block text-slate-600 dark:text-slate-400 mb-1">{isZh ? '个人简介' : 'Bio / Personal Perspective'}</label>
              <textarea
                rows={3}
                value={bio}
                onChange={e => setBio(e.target.value)}
                placeholder={isZh ? '写下你的好奇、热爱或生活理念…' : 'What is your philosophy, craft, or curiosity?...'}
                className={`${fieldCls} resize-none`}
              />
            </div>

            <div className="space-y-2 text-xs">
              <label className="block text-slate-600 dark:text-slate-400">{isZh ? '选择感兴趣的话题' : 'Select Cultural & Intellectual Interests'}</label>
              <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-1">
                {availableInterests.map(item => {
                  const isSelected = selectedInterests.includes(item);
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => toggleInterest(item)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium border cursor-pointer transition-[background-color,border-color,color,box-shadow] ${
                        isSelected
                          ? 'bg-gradient-to-r from-sky-500 to-cyan-400 text-slate-950 border-sky-400 font-semibold shadow-sm'
                          : 'bg-white/55 dark:bg-slate-900/55 text-slate-700 dark:text-slate-300 border-sky-900/12 dark:border-sky-300/15 hover:border-sky-400/50'
                      }`}
                    >
                      #{item}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-sky-900/12 dark:border-sky-300/15">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="flex items-center space-x-1.5 px-4 py-2 rounded-xl bg-white/60 dark:bg-white/[0.06] border border-sky-900/12 dark:border-sky-300/15 text-slate-700 dark:text-slate-300 text-xs font-medium cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{isZh ? '上一步' : 'Back'}</span>
              </button>

              <button
                type="button"
                disabled={isLoading}
                onClick={handleFinalSubmit}
                className="flex items-center space-x-1.5 px-6 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 hover:brightness-110 text-slate-950 font-semibold text-xs shadow-lg shadow-sky-500/25 transition-[filter,scale] duration-150 ease-out active:scale-[0.96] cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{isLoading ? (isZh ? '正在进入…' : 'Entering…') : (isZh ? '步入 ONE' : 'Enter ONE')}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

