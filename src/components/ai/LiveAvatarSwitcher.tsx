import React, { useRef, useState } from 'react';
import { Camera, Loader2, X } from 'lucide-react';
import {
  clearCustomAvatar,
  uploadAndCalibratePortrait,
  useLiveAvatarConfig,
} from './customAvatarStore.ts';

interface LiveAvatarSwitcherProps {
  isZh?: boolean;
  companionName?: string;
}

/**
 * Direct one-click image replacement button on the avatar:
 * - Click camera icon -> opens file picker directly (no redundant preset/expression menus).
 * - Dropping any image immediately replaces the default companion everywhere with a living 3D realistic AI avatar.
 * - Optional discrete × icon clears the custom photo if the user wants to revert.
 */
export const LiveAvatarSwitcher: React.FC<LiveAvatarSwitcherProps> = ({
  isZh = true,
}) => {
  const config = useLiveAvatarConfig();
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      await uploadAndCalibratePortrait(file);
    } finally {
      setBusy(false);
    }
  };

  const hasCustom = config.mode === 'custom-photo' && Boolean(config.imageUrl);

  return (
    <div
      className="relative flex items-center gap-1"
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
        onClick={() => fileRef.current?.click()}
        disabled={busy}
        aria-label={isZh ? '更换形象' : 'Change avatar'}
        title={isZh ? '更换形象' : 'Change avatar'}
        className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#374151] shadow-[0_3px_10px_rgba(15,23,42,0.16)] ring-1 ring-black/[0.08] transition-transform hover:scale-105 active:scale-[0.96] cursor-pointer disabled:opacity-60"
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" />
        ) : (
          <Camera className="h-3.5 w-3.5" strokeWidth={2} />
        )}
      </button>

      {hasCustom && !busy && (
        <button
          type="button"
          onClick={() => clearCustomAvatar()}
          aria-label={isZh ? '恢复默认形象' : 'Restore default avatar'}
          title={isZh ? '恢复默认' : 'Restore default'}
          className="flex h-5 w-5 items-center justify-center rounded-full bg-white/95 text-[#6b7280] shadow-[0_2px_6px_rgba(15,23,42,0.14)] ring-1 ring-black/[0.08] transition-transform hover:scale-105 hover:text-[#111827] active:scale-[0.96] cursor-pointer"
        >
          <X className="h-3 w-3" strokeWidth={2.2} />
        </button>
      )}
    </div>
  );
};
