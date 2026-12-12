import React, { useRef } from 'react';
import { Camera, Mic, Search, Square, X } from 'lucide-react';

export interface SearchBoxProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  placeholder: string;
  submitLabel: string;
  disabled?: boolean;
  /** 阿语等 RTL 输入时由父级传入 */
  dir?: 'ltr' | 'rtl' | 'auto';
  voiceSupported: boolean;
  listening: boolean;
  onVoiceToggle: () => void;
  onImagePick: (file: File) => void;
  voiceLabel: string;
  imageLabel: string;
  clearLabel: string;
}

export function SearchBox(props: SearchBoxProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const {
    value, onChange, onSubmit, placeholder, submitLabel, disabled,
    dir = 'auto', voiceSupported, listening, onVoiceToggle, onImagePick,
    voiceLabel, imageLabel, clearLabel,
  } = props;

  return (
    <form
      className="os-searchbox"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <Search size={20} strokeWidth={1.8} aria-hidden="true" style={{ flex: 'none', color: 'var(--os-text-3)' }} />
      <input
        type="search"
        value={value}
        dir={dir}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        enterKeyHint="search"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
      />
      {value && (
        <button
          type="button"
          className="os-icon-btn"
          aria-label={clearLabel}
          onClick={() => onChange('')}
        >
          <X size={18} strokeWidth={1.8} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        className="os-icon-btn"
        aria-label={imageLabel}
        title={imageLabel}
        onClick={() => fileRef.current?.click()}
      >
        <Camera size={19} strokeWidth={1.8} aria-hidden="true" />
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onImagePick(file);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        className="os-icon-btn"
        aria-label={voiceLabel}
        title={voiceLabel}
        aria-pressed={listening}
        disabled={!voiceSupported}
        onClick={onVoiceToggle}
      >
        {listening
          ? <Square size={17} strokeWidth={1.8} aria-hidden="true" />
          : <Mic size={19} strokeWidth={1.8} aria-hidden="true" />}
      </button>
      <button type="submit" className="os-submit" disabled={disabled || !value.trim()}>
        {submitLabel}
      </button>
    </form>
  );
}
