import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, Loader2, Sparkles, Upload, User, Smile } from 'lucide-react';
import {
  setLiveAvatarMode,
  setLiveExpressionOverride,
  uploadAndCalibratePortrait,
  useLiveAvatarConfig,
  type ExpressionPreviewMode,
} from './customAvatarStore.ts';

interface LiveAvatarSwitcherProps {
  isZh?: boolean;
  companionName?: string;
}

const EXPRESSION_OPTIONS: Array<{ id: ExpressionPreviewMode; labelZh: string; labelEn: string }> = [
  { id: 'auto', labelZh: '自动情绪', labelEn: 'Auto' },
  { id: 'happy', labelZh: '高兴笑眼', labelEn: 'Happy' },
  { id: 'coquettish', labelZh: '撒娇卖萌', labelEn: 'Coy' },
  { id: 'playful', labelZh: '俏皮眨眼', labelEn: 'Playful' },
  { id: 'curious', labelZh: '好奇歪头', labelEn: 'Curious' },
  { id: 'empathetic', labelZh: '温柔共情', labelEn: 'Warm' },
];

export const LiveAvatarSwitcher: React.FC<LiveAvatarSwitcherProps> = ({
  isZh = true,
  companionName = '原伙伴',
}) => {
  const config = useLiveAvatarConfig();
  const [open, setOpen] = useState(false);
  const [busyMsg, setBusyMsg] = useState<string>('');
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await uploadAndCalibratePortrait(file, (st, msg) => {
      if (st === 'processing' || st === 'calibrating') {
        setBusyMsg(msg || '处理中…');
      } else if (st === 'ready') {
        setBusyMsg('');
      } else {
        setBusyMsg(msg || '上传失败');
        window.setTimeout(() => setBusyMsg(''), 2200);
      }
    });
  };

  return (
    <div
      ref={wrapRef}
      className="relative"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
      />

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={isZh ? '更换形象照片或调整表情' : 'Change portrait photo or expression'}
        title={isZh ? '换照片 / 真人形象 / 表情预览' : 'Change photo / Real human / Expressions'}
        className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#374151] shadow-[0_3px_10px_rgba(15,23,42,0.16)] ring-1 ring-black/[0.08] transition-transform hover:scale-105 active:scale-95 cursor-pointer"
      >
        {busyMsg ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" />
        ) : (
          <Camera className="h-3.5 w-3.5" strokeWidth={2} />
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-9 z-50 w-64 rounded-2xl bg-white p-3 text-left shadow-[0_18px_48px_rgba(15,23,42,0.18)] ring-1 ring-black/[0.08]">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-[12px] font-semibold text-[#111827]">
              {isZh ? '实时活体形象' : 'Live Portrait'}
            </span>
            {busyMsg && (
              <span className="inline-flex items-center gap-1 text-[11px] text-sky-600">
                <Loader2 className="h-3 w-3 animate-spin" />
                {busyMsg}
              </span>
            )}
          </div>

          <div className="space-y-1">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex w-full items-center justify-between rounded-xl bg-[#f4f7fb] px-3 py-2 text-[12.5px] font-medium text-[#0369a1] transition-colors hover:bg-[#e8f2fc] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Upload className="h-3.5 w-3.5" />
                <span>{isZh ? '上传任意照片（自动实时驱动）' : 'Upload Any Photo (Auto Live)'}</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => setLiveAvatarMode('human-preset')}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[12.5px] transition-colors cursor-pointer ${
                config.mode === 'human-preset'
                  ? 'bg-[#eff6ff] font-medium text-[#0284c7]'
                  : 'text-[#374151] hover:bg-[#f4f4f6]'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <User className="h-3.5 w-3.5" />
                <span>{isZh ? '真人形象（默认体验）' : 'Realistic Human'}</span>
              </span>
              {config.mode === 'human-preset' && <Check className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => setLiveAvatarMode('companion')}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[12.5px] transition-colors cursor-pointer ${
                config.mode === 'companion'
                  ? 'bg-[#eff6ff] font-medium text-[#0284c7]'
                  : 'text-[#374151] hover:bg-[#f4f4f6]'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Smile className="h-3.5 w-3.5" />
                <span>{isZh ? `原伙伴形象（${companionName}）` : `Companion (${companionName})`}</span>
              </span>
              {config.mode === 'companion' && <Check className="h-3.5 w-3.5" />}
            </button>
          </div>

          <div className="mt-3 border-t border-black/[0.06] pt-2.5">
            <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] font-medium text-[#6b7280]">
              <Sparkles className="h-3 w-3 text-amber-500" />
              <span>{isZh ? '实时微表情体验' : 'Live Expression'}</span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {EXPRESSION_OPTIONS.map((item) => {
                const active = (config.expressionOverride || 'auto') === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setLiveExpressionOverride(item.id)}
                    className={`rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#111827] text-white'
                        : 'bg-[#f4f4f6] text-[#374151] hover:bg-[#e5e7eb]'
                    }`}
                  >
                    {isZh ? item.labelZh : item.labelEn}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
