import React, { useEffect, useState } from 'react';
import type { CompanionEdition } from './companionEditions.ts';
import type { CompanionActivity, CompanionOutfitKey } from './companionLife.ts';

// 活体伴侣：不是图片，是用 SVG 画出来、能动的角色。
// 会眨眼、眼珠转、呼吸、说话时嘴动、走路时摆腿摆手、吃饭嚼、睡觉闭眼冒 Zzz，
// 还会偶尔调皮地眨一只眼吐舌头。换装 = 换衣服颜色与配件（雨伞/围巾/耳罩/睡衣）。

interface LiveCompanionProps {
  edition: CompanionEdition;
  size?: number;
  phase?: string;
  activity?: CompanionActivity;
  outfitKey?: CompanionOutfitKey;
  walking?: boolean;
}

interface Palette {
  torso: string;
  torsoDark: string;
  sleeve: string;
  pants: string;
}

const PALETTES: Record<string, Partial<Record<CompanionOutfitKey, Palette>>> = {
  xiaoxiao: {
    base: { torso: '#F6C453', torsoDark: '#E3A93B', sleeve: '#F6C453', pants: '#7A6AA8' },
    alt: { torso: '#9FD8C9', torsoDark: '#7BC4B1', sleeve: '#9FD8C9', pants: '#5B7FA6' },
    rain: { torso: '#F6A8C1', torsoDark: '#E88CA9', sleeve: '#F6A8C1', pants: '#7A6AA8' },
    cold: { torso: '#F3E5C8', torsoDark: '#E2CD9E', sleeve: '#F3E5C8', pants: '#6B5B95' },
    eating: { torso: '#F6C453', torsoDark: '#E3A93B', sleeve: '#F6C453', pants: '#7A6AA8' },
    sleep: { torso: '#F9C6D8', torsoDark: '#F0A8C0', sleeve: '#F9C6D8', pants: '#F9C6D8' },
  },
  chengcheng: {
    base: { torso: '#F28C28', torsoDark: '#D97706', sleeve: '#F28C28', pants: '#3E5C82' },
    alt: { torso: '#7FB069', torsoDark: '#63914F', sleeve: '#7FB069', pants: '#4A6FA5' },
    rain: { torso: '#5B8DEF', torsoDark: '#3F74D6', sleeve: '#5B8DEF', pants: '#3E5C82' },
    cold: { torso: '#2E4A6B', torsoDark: '#223A56', sleeve: '#2E4A6B', pants: '#33415C' },
    eating: { torso: '#F28C28', torsoDark: '#D97706', sleeve: '#F28C28', pants: '#3E5C82' },
    sleep: { torso: '#7FA8D9', torsoDark: '#6390C4', sleeve: '#7FA8D9', pants: '#7FA8D9' },
  },
};

export const LiveCompanion: React.FC<LiveCompanionProps> = ({
  edition,
  size = 40,
  phase = 'idle',
  activity = 'study',
  outfitKey = 'base',
  walking = false,
}) => {
  const isXiaoxiao = edition.id === 'xiaoxiao';
  const speaking = phase === 'speaking';
  const thinking = phase === 'thinking';
  const sleeping = activity === 'sleep' && !speaking;
  const eating = (activity === 'breakfast' || activity === 'lunch' || activity === 'dinner') && !speaking;
  const palette = (PALETTES[edition.id] ?? PALETTES.xiaoxiao)[outfitKey] ?? (PALETTES[edition.id] ?? PALETTES.xiaoxiao).base!;

  // 调皮时刻：每 8-14 秒眨一只眼吐一下舌头
  const [playful, setPlayful] = useState(false);
  useEffect(() => {
    if (sleeping) return;
    let onTimer = 0;
    let offTimer = 0;
    const cycle = () => {
      onTimer = window.setTimeout(() => {
        setPlayful(true);
        offTimer = window.setTimeout(() => { setPlayful(false); cycle(); }, 1400);
      }, 8000 + Math.random() * 6000);
    };
    cycle();
    return () => { window.clearTimeout(onTimer); window.clearTimeout(offTimer); };
  }, [sleeping]);

  const skin = isXiaoxiao ? '#F6C9A0' : '#F8D2AE';
  const eyeColor = isXiaoxiao ? '#6B4226' : '#3B2F2F';
  const hijab = '#E8C88A';
  const hijabDark = '#D9B26E';
  const capColor = outfitKey === 'alt' ? '#F2C14E' : '#2E4A6B';

  const rootClass = [
    'eo-live',
    walking ? 'eo-live-walking' : '',
    sleeping ? 'eo-live-sleeping' : '',
    eating ? 'eo-live-eating' : '',
    speaking ? 'eo-live-speaking' : '',
  ].join(' ');

  return (
    <svg
      viewBox="0 0 200 230"
      width={size}
      height={Math.round(size * 1.15)}
      className={rootClass}
      role="img"
      aria-label={edition.name}
      style={{ display: 'block', overflow: 'visible' }}
    >
      <style>{`
        .eo-live .eo-body { transform-origin: 100px 205px; animation: eo-breathe 3.2s ease-in-out infinite; }
        .eo-live-sleeping .eo-body { animation-duration: 4.6s; }
        @keyframes eo-breathe { 0%,100% { transform: scale(1,1); } 50% { transform: scale(1.015,1.03); } }
        .eo-live .eo-head { transform-origin: 100px 105px; animation: eo-headbob 4.4s ease-in-out infinite; }
        @keyframes eo-headbob { 0%,100% { transform: rotate(-2deg) translateY(0); } 50% { transform: rotate(2deg) translateY(1.5px); } }
        .eo-live .eo-eyelid { transform-origin: center top; transform-box: fill-box; animation: eo-blink 4.3s ease-in-out infinite; }
        @keyframes eo-blink { 0%,92%,100% { transform: scaleY(0); } 95% { transform: scaleY(1); } }
        .eo-live .eo-pupils { animation: eo-look 7s ease-in-out infinite; }
        @keyframes eo-look { 0%,100% { transform: translate(0,0); } 20% { transform: translate(-2.4px,0.4px); } 45% { transform: translate(2.4px,0.4px); } 70% { transform: translate(0,-1.4px); } }
        .eo-live-speaking .eo-mouth-open { transform-origin: center; transform-box: fill-box; animation: eo-talk 0.22s ease-in-out infinite alternate; }
        @keyframes eo-talk { from { transform: scaleY(0.25); } to { transform: scaleY(1.15); } }
        .eo-live-eating .eo-mouth-open { transform-origin: center; transform-box: fill-box; animation: eo-chew 0.45s ease-in-out infinite alternate; }
        @keyframes eo-chew { from { transform: scaleY(0.4); } to { transform: scaleY(0.95); } }
        .eo-live .eo-arm-r { transform-origin: 138px 138px; }
        .eo-live .eo-arm-l { transform-origin: 62px 138px; }
        .eo-live-walking .eo-leg-l { transform-origin: 84px 196px; animation: eo-step 0.55s ease-in-out infinite alternate; }
        .eo-live-walking .eo-leg-r { transform-origin: 116px 196px; animation: eo-step 0.55s ease-in-out infinite alternate-reverse; }
        @keyframes eo-step { from { transform: rotate(-17deg); } to { transform: rotate(17deg); } }
        .eo-live-walking .eo-arm-l { animation: eo-swing 0.55s ease-in-out infinite alternate-reverse; }
        .eo-live-walking .eo-arm-r { animation: eo-swing 0.55s ease-in-out infinite alternate; }
        @keyframes eo-swing { from { transform: rotate(-14deg); } to { transform: rotate(14deg); } }
        .eo-live-walking .eo-body { animation: eo-breathe 3.2s ease-in-out infinite, eo-bob 0.55s ease-in-out infinite alternate; }
        @keyframes eo-bob { from { transform: translateY(0); } to { transform: translateY(-3px); } }
        .eo-live .eo-arm-wave { transform-origin: 138px 138px; animation: eo-wave 9s ease-in-out infinite; }
        @keyframes eo-wave { 0%,86%,100% { transform: rotate(0deg); } 89% { transform: rotate(-38deg); } 92% { transform: rotate(-24deg); } 95% { transform: rotate(-38deg); } 98% { transform: rotate(-24deg); } }
        .eo-live-eating .eo-spoon-arm { transform-origin: 138px 138px; animation: eo-spoon 1.1s ease-in-out infinite; }
        @keyframes eo-spoon { 0%,100% { transform: rotate(0deg); } 45% { transform: rotate(-26deg); } 70% { transform: rotate(-30deg); } }
        .eo-live .eo-steam { animation: eo-steam 1.8s ease-out infinite; }
        @keyframes eo-steam { 0% { opacity: 0; transform: translateY(3px); } 35% { opacity: 0.75; } 100% { opacity: 0; transform: translateY(-7px); } }
        .eo-live .eo-zzz { animation: eo-zzzfloat 2.8s ease-out infinite; }
        @keyframes eo-zzzfloat { 0% { opacity: 0; transform: translate(0,0) scale(0.7); } 30% { opacity: 0.95; } 100% { opacity: 0; transform: translate(10px,-22px) scale(1.2); } }
        @media (prefers-reduced-motion: reduce) { .eo-live * { animation: none !important; } }
      `}</style>

      {/* 雨伞（雨天） */}
      {outfitKey === 'rain' && (
        <g>
          <path d="M100 8 Q150 8 162 44 Q150 36 140 44 Q128 34 116 44 Q104 34 92 44 Q80 34 68 44 Q56 36 38 44 Q50 8 100 8 Z" fill={isXiaoxiao ? '#F6A8C1' : '#5B8DEF'} stroke="rgba(0,0,0,0.12)" />
          <line x1="100" y1="8" x2="100" y2="4" stroke="#8A6D3B" strokeWidth="3" strokeLinecap="round" />
          <path d="M100 44 L100 92 q0 8 8 8" fill="none" stroke="#8A6D3B" strokeWidth="3.5" strokeLinecap="round" />
        </g>
      )}

      <g className="eo-body">
        {/* 腿 */}
        <g className="eo-leg-l">
          <rect x="72" y="192" width="20" height="30" rx="9" fill={palette.pants} />
          <ellipse cx="82" cy="223" rx="13" ry="6" fill="#FFFFFF" stroke="rgba(0,0,0,0.12)" />
        </g>
        <g className="eo-leg-r">
          <rect x="108" y="192" width="20" height="30" rx="9" fill={palette.pants} />
          <ellipse cx="118" cy="223" rx="13" ry="6" fill="#FFFFFF" stroke="rgba(0,0,0,0.12)" />
        </g>

        {/* 左臂 */}
        <g className="eo-arm-l">
          <path d="M64 140 Q44 156 46 182 Q47 192 56 191 Q64 190 66 176 L70 148 Z" fill={palette.sleeve} />
          <circle cx="55" cy="189" r="8" fill={skin} />
        </g>

        {/* 躯干 */}
        <path d="M62 132 Q100 120 138 132 L144 196 Q100 208 56 196 Z" fill={palette.torso} />
        <path d="M62 132 Q100 120 138 132 L140 152 Q100 142 60 152 Z" fill={palette.torsoDark} opacity="0.55" />
        {outfitKey === 'sleep' ? (
          <g fill="#FFFFFF" opacity="0.85">
            <path d="M84 164 l3 6 6 1 -4.5 4 1 6.5 -5.5 -3 -5.5 3 1 -6.5 -4.5 -4 6 -1 Z" />
            <path d="M116 176 l2.4 4.8 5 .8 -3.6 3.2 .8 5.2 -4.6 -2.4 -4.6 2.4 .8 -5.2 -3.6 -3.2 5 -.8 Z" />
          </g>
        ) : (
          <g>
            <rect x="84" y="172" width="32" height="20" rx="5" fill="none" stroke={palette.torsoDark} strokeWidth="2.5" />
            {isXiaoxiao ? (
              <path d="M124 152 l2.6 5.2 5.6 .8 -4 3.9 1 5.6 -5.2 -2.7 -5.2 2.7 1 -5.6 -4 -3.9 5.6 -.8 Z" fill="#FFF3C4" stroke="#E3A93B" strokeWidth="1.2" />
            ) : (
              <circle cx="124" cy="160" r="7" fill="#FFD93B" stroke="#E3A93B" strokeWidth="1.4" />
            )}
          </g>
        )}

        {/* 右臂（吃饭时拿勺子，其余偶尔挥手） */}
        <g className={eating ? 'eo-spoon-arm' : 'eo-arm-r eo-arm-wave'}>
          <path d="M136 140 Q156 156 154 182 Q153 192 144 191 Q136 190 134 176 L130 148 Z" fill={palette.sleeve} />
          <circle cx="145" cy="189" r="8" fill={skin} />
          {eating && (
            <g>
              <line x1="145" y1="189" x2="128" y2="168" stroke="#9AA5B1" strokeWidth="3" strokeLinecap="round" />
              <ellipse cx="126" cy="165" rx="7" ry="5" fill="#C7D0DA" transform="rotate(-38 126 165)" />
            </g>
          )}
        </g>

        {/* 吃饭的碗 */}
        {eating && (
          <g>
            <path d="M74 182 Q100 196 126 182 L120 200 Q100 208 80 200 Z" fill="#FFFFFF" stroke="rgba(0,0,0,0.14)" />
            <ellipse cx="100" cy="182" rx="26" ry="6" fill={isXiaoxiao ? '#F7D774' : '#FFFFFF'} stroke="rgba(0,0,0,0.1)" />
            <path className="eo-steam" d="M90 172 q3 -6 0 -11" fill="none" stroke="#B8C4CE" strokeWidth="2.4" strokeLinecap="round" />
            <path className="eo-steam" style={{ animationDelay: '0.6s' }} d="M102 172 q3 -6 0 -11" fill="none" stroke="#B8C4CE" strokeWidth="2.4" strokeLinecap="round" />
            <path className="eo-steam" style={{ animationDelay: '1.2s' }} d="M112 172 q3 -6 0 -11" fill="none" stroke="#B8C4CE" strokeWidth="2.4" strokeLinecap="round" />
          </g>
        )}

        {/* 头 */}
        <g className="eo-head">
          {isXiaoxiao ? (
            <g>
              <path d="M100 18 C58 18 42 52 44 88 C45 118 58 140 100 142 C142 140 155 118 156 88 C158 52 142 18 100 18 Z" fill={hijab} />
              <path d="M100 30 C68 30 55 56 56 86 C57 110 68 128 100 130 C132 128 143 110 144 86 C145 56 132 30 100 30 Z" fill={hijabDark} opacity="0.5" />
              <circle cx="100" cy="84" r="40" fill={skin} />
              <path d="M138 58 q7 6 2 13 q-6 -2 -7 -8 q0 -4 5 -5 Z" fill="#FFF3C4" stroke="#E3A93B" strokeWidth="1" />
            </g>
          ) : (
            <g>
              <circle cx="100" cy="82" r="42" fill={skin} />
              <path d="M62 66 Q66 38 100 36 Q134 38 138 66 Q120 52 100 54 Q80 52 62 66 Z" fill="#3B2F2F" />
              <path d="M100 30 q4 -10 12 -11 q-2 8 -8 12 Z" fill="#3B2F2F" />
              <path d="M58 62 Q60 34 100 32 Q140 34 142 62 L128 58 Q100 48 72 58 Z" fill={capColor} />
              <path d="M142 58 Q162 54 168 62 Q156 70 140 66 Z" fill={capColor} />
              <circle cx="100" cy="33" r="4.5" fill={capColor} />
            </g>
          )}

          {/* 冷天耳罩 */}
          {outfitKey === 'cold' && (
            <g>
              <path d="M56 74 Q100 30 144 74" fill="none" stroke={isXiaoxiao ? '#E88CA9' : '#C0392B'} strokeWidth="5" />
              <circle cx="56" cy="80" r="11" fill={isXiaoxiao ? '#F6A8C1' : '#E74C3C'} />
              <circle cx="144" cy="80" r="11" fill={isXiaoxiao ? '#F6A8C1' : '#E74C3C'} />
            </g>
          )}

          {/* 眉毛 */}
          <path d="M72 76 Q80 71 88 75" fill="none" stroke="#5B4232" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M112 75 Q120 71 128 76" fill="none" stroke="#5B4232" strokeWidth="2.6" strokeLinecap="round" />

          {/* 眼睛 */}
          {sleeping ? (
            <g stroke="#5B4232" strokeWidth="3" strokeLinecap="round" fill="none">
              <path d="M72 88 Q80 93 88 88" />
              <path d="M112 88 Q120 93 128 88" />
            </g>
          ) : (
            <g>
              <g>
                <ellipse cx="80" cy="88" rx="9" ry="11" fill="#FFFFFF" />
                <g className="eo-pupils">
                  <circle cx="80" cy={thinking ? 84 : 89} r="5.6" fill={eyeColor} />
                  <circle cx="82" cy={thinking ? 82 : 87} r="1.9" fill="#FFFFFF" />
                </g>
                <rect className="eo-eyelid" x="70" y="76" width="20" height="24" rx="9" fill={skin} />
                <path d="M71 84 Q80 76 89 84" fill="none" stroke="#3B2F2F" strokeWidth="2.2" strokeLinecap="round" />
              </g>
              <g>
                <ellipse cx="120" cy="88" rx="9" ry="11" fill="#FFFFFF" />
                <g className="eo-pupils">
                  <circle cx="120" cy={thinking ? 84 : 89} r="5.6" fill={eyeColor} />
                  <circle cx="122" cy={thinking ? 82 : 87} r="1.9" fill="#FFFFFF" />
                </g>
                {playful ? (
                  <path d="M111 88 Q120 93 129 88" fill="none" stroke="#5B4232" strokeWidth="3" strokeLinecap="round" />
                ) : (
                  <>
                    <rect className="eo-eyelid" x="110" y="76" width="20" height="24" rx="9" fill={skin} />
                    <path d="M111 84 Q120 76 129 84" fill="none" stroke="#3B2F2F" strokeWidth="2.2" strokeLinecap="round" />
                  </>
                )}
              </g>
            </g>
          )}

          {/* 鼻子 / 脸颊 / 雀斑 */}
          <ellipse cx="100" cy="99" rx="3.4" ry="2.4" fill="#E8A87C" />
          <ellipse cx="70" cy="102" rx="8" ry="5" fill="#F6A8A8" opacity="0.65" />
          <ellipse cx="130" cy="102" rx="8" ry="5" fill="#F6A8A8" opacity="0.65" />
          {isXiaoxiao && (
            <g fill="#D99A6C">
              <circle cx="88" cy="98" r="1.3" /><circle cx="94" cy="100" r="1.3" /><circle cx="106" cy="100" r="1.3" /><circle cx="112" cy="98" r="1.3" />
            </g>
          )}

          {/* 嘴 */}
          {speaking || eating ? (
            <ellipse className="eo-mouth-open" cx="100" cy="110" rx="7" ry="6" fill="#8C4A3A" />
          ) : sleeping ? (
            <ellipse cx="100" cy="110" rx="3.4" ry="2.6" fill="#B06A52" />
          ) : (
            <path d="M90 107 Q100 116 110 107" fill="none" stroke="#8C4A3A" strokeWidth="3" strokeLinecap="round" />
          )}
          {playful && !speaking && !sleeping && (
            <path d="M102 112 q6 2 5 9 q-1 6 -7 5 q-4 -1 -3 -7 q1 -5 5 -7 Z" fill="#F28BA8" stroke="#D96C8C" strokeWidth="1" />
          )}
        </g>

        {/* 冷天围巾 */}
        {outfitKey === 'cold' && (
          <g>
            <rect x="66" y="124" width="68" height="16" rx="8" fill={isXiaoxiao ? '#F6A8C1' : '#C0392B'} />
            <rect x="112" y="136" width="14" height="26" rx="6" fill={isXiaoxiao ? '#F6A8C1' : '#C0392B'} />
            <line x1="114" y1="162" x2="114" y2="168" stroke={isXiaoxiao ? '#F6A8C1' : '#C0392B'} strokeWidth="2.4" />
            <line x1="119" y1="162" x2="119" y2="168" stroke={isXiaoxiao ? '#F6A8C1' : '#C0392B'} strokeWidth="2.4" />
            <line x1="124" y1="162" x2="124" y2="168" stroke={isXiaoxiao ? '#F6A8C1' : '#C0392B'} strokeWidth="2.4" />
          </g>
        )}

        {/* 睡觉 Zzz */}
        {sleeping && (
          <g fill={isXiaoxiao ? '#B98A2E' : '#5B8DEF'} fontWeight="bold" fontFamily="sans-serif">
            <text className="eo-zzz" x="140" y="52" fontSize="17">Z</text>
            <text className="eo-zzz" style={{ animationDelay: '0.9s' }} x="150" y="40" fontSize="13">Z</text>
            <text className="eo-zzz" style={{ animationDelay: '1.8s' }} x="158" y="30" fontSize="10">Z</text>
          </g>
        )}
      </g>
    </svg>
  );
};
