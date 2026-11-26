import React, { useEffect, useState } from 'react';
import type { CompanionEdition } from './companionEditions.ts';
import type { CompanionActivity, CompanionOutfitKey } from './companionLife.ts';

// 活体伴侣：按设计图的样子用 SVG 画出来、能动的角色（不是图片）。
// 晓晓：沙金色头巾（月牙别针）、黄色连帽衫（星星贴）、大眼睛长睫毛、雀斑、调皮眨眼吐舌。
// 成成：胖胖圆脸、反戴鸭舌帽、橙色连帽衫、调皮眨眼吐舌。
// 会眨眼、眼珠转、呼吸、说话嘴动、走路摆腿、吃饭嚼、睡觉闭眼冒 Zzz；换装换色+配件。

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

const OUTLINE = 'rgba(96,64,32,0.28)';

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
  const uid = edition.id;

  const [playful, setPlayful] = useState(false);
  useEffect(() => {
    if (sleeping) return;
    let onTimer = 0;
    let offTimer = 0;
    const cycle = () => {
      onTimer = window.setTimeout(() => {
        setPlayful(true);
        offTimer = window.setTimeout(() => { setPlayful(false); cycle(); }, 1500);
      }, 7000 + Math.random() * 6000);
    };
    cycle();
    return () => { window.clearTimeout(onTimer); window.clearTimeout(offTimer); };
  }, [sleeping]);

  const skin = isXiaoxiao ? '#F7CD9F' : '#F9D5B0';
  const skinShade = isXiaoxiao ? '#EFB98A' : '#F2C294';
  const eyeColor = isXiaoxiao ? '#7A4A21' : '#43302B';
  const capColor = outfitKey === 'alt' ? '#F2C14E' : '#2E4A6B';
  const capDark = outfitKey === 'alt' ? '#D9A62E' : '#223A56';

  const rootClass = [
    'eo-live',
    walking ? 'eo-live-walking' : '',
    sleeping ? 'eo-live-sleeping' : '',
    eating ? 'eo-live-eating' : '',
    speaking ? 'eo-live-speaking' : '',
  ].join(' ');

  // 头像里用肖像取景（头+肩膀，和设计图一样），走路时才全身
  const viewBox = walking ? '0 0 200 232' : '12 -2 176 196';
  const height = walking ? Math.round(size * 1.16) : Math.round(size * 1.11);

  return (
    <svg
      viewBox={viewBox}
      width={size}
      height={height}
      className={rootClass}
      role="img"
      aria-label={edition.name}
      style={{ display: 'block', overflow: 'visible' }}
    >
      <defs>
        <radialGradient id={`skin-${uid}`} cx="50%" cy="38%" r="72%">
          <stop offset="0%" stopColor="#FFE3C2" />
          <stop offset="70%" stopColor={skin} />
          <stop offset="100%" stopColor={skinShade} />
        </radialGradient>
        <linearGradient id={`hijab-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#F2D492" />
          <stop offset="55%" stopColor="#E8C88A" />
          <stop offset="100%" stopColor="#D9B26E" />
        </linearGradient>
        <linearGradient id={`torso-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={palette.torso} />
          <stop offset="100%" stopColor={palette.torsoDark} />
        </linearGradient>
        <radialGradient id={`cheek-${uid}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#F79D9D" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#F79D9D" stopOpacity="0" />
        </radialGradient>
      </defs>
      <style>{`
        .eo-live .eo-body { transform-origin: 100px 205px; animation: eo-breathe 3.2s ease-in-out infinite; }
        .eo-live-sleeping .eo-body { animation-duration: 4.6s; }
        @keyframes eo-breathe { 0%,100% { transform: scale(1,1); } 50% { transform: scale(1.015,1.03); } }
        .eo-live .eo-head { transform-origin: 100px 108px; animation: eo-headbob 4.4s ease-in-out infinite; }
        @keyframes eo-headbob { 0%,100% { transform: rotate(-2deg) translateY(0); } 50% { transform: rotate(2deg) translateY(1.5px); } }
        .eo-live .eo-eyelid { transform-origin: center top; transform-box: fill-box; animation: eo-blink 4.3s ease-in-out infinite; }
        @keyframes eo-blink { 0%,92%,100% { transform: scaleY(0); } 95% { transform: scaleY(1); } }
        .eo-live .eo-pupils { animation: eo-look 7s ease-in-out infinite; }
        @keyframes eo-look { 0%,100% { transform: translate(0,0); } 20% { transform: translate(-2.6px,0.4px); } 45% { transform: translate(2.6px,0.4px); } 70% { transform: translate(0,-1.6px); } }
        .eo-live-speaking .eo-mouth-open { transform-origin: center; transform-box: fill-box; animation: eo-talk 0.22s ease-in-out infinite alternate; }
        @keyframes eo-talk { from { transform: scaleY(0.25); } to { transform: scaleY(1.15); } }
        .eo-live-eating .eo-mouth-open { transform-origin: center; transform-box: fill-box; animation: eo-chew 0.45s ease-in-out infinite alternate; }
        @keyframes eo-chew { from { transform: scaleY(0.4); } to { transform: scaleY(0.95); } }
        .eo-live .eo-arm-r { transform-origin: 140px 140px; }
        .eo-live .eo-arm-l { transform-origin: 60px 140px; }
        .eo-live-walking .eo-leg-l { transform-origin: 84px 196px; animation: eo-step 0.55s ease-in-out infinite alternate; }
        .eo-live-walking .eo-leg-r { transform-origin: 116px 196px; animation: eo-step 0.55s ease-in-out infinite alternate-reverse; }
        @keyframes eo-step { from { transform: rotate(-17deg); } to { transform: rotate(17deg); } }
        .eo-live-walking .eo-arm-l { animation: eo-swing 0.55s ease-in-out infinite alternate-reverse; }
        .eo-live-walking .eo-arm-r { animation: eo-swing 0.55s ease-in-out infinite alternate; }
        @keyframes eo-swing { from { transform: rotate(-14deg); } to { transform: rotate(14deg); } }
        .eo-live-walking .eo-body { animation: eo-breathe 3.2s ease-in-out infinite, eo-bob 0.55s ease-in-out infinite alternate; }
        @keyframes eo-bob { from { transform: translateY(0); } to { transform: translateY(-3px); } }
        .eo-live .eo-arm-wave { transform-origin: 140px 140px; animation: eo-wave 9s ease-in-out infinite; }
        @keyframes eo-wave { 0%,86%,100% { transform: rotate(0deg); } 89% { transform: rotate(-38deg); } 92% { transform: rotate(-24deg); } 95% { transform: rotate(-38deg); } 98% { transform: rotate(-24deg); } }
        .eo-live-eating .eo-spoon-arm { transform-origin: 140px 140px; animation: eo-spoon 1.1s ease-in-out infinite; }
        @keyframes eo-spoon { 0%,100% { transform: rotate(0deg); } 45% { transform: rotate(-26deg); } 70% { transform: rotate(-30deg); } }
        .eo-live .eo-steam { animation: eo-steam 1.8s ease-out infinite; }
        @keyframes eo-steam { 0% { opacity: 0; transform: translateY(3px); } 35% { opacity: 0.75; } 100% { opacity: 0; transform: translateY(-7px); } }
        .eo-live .eo-zzz { animation: eo-zzzfloat 2.8s ease-out infinite; }
        @keyframes eo-zzzfloat { 0% { opacity: 0; transform: translate(0,0) scale(0.7); } 30% { opacity: 0.95; } 100% { opacity: 0; transform: translate(10px,-22px) scale(1.2); } }
        @media (prefers-reduced-motion: reduce) { .eo-live * { animation: none !important; } }
      `}</style>

      {outfitKey === 'rain' && (
        <g>
          <path d="M100 6 Q152 6 164 44 Q152 35 141 44 Q129 33 117 44 Q105 33 93 44 Q81 33 69 44 Q57 35 36 44 Q48 6 100 6 Z" fill={isXiaoxiao ? '#F6A8C1' : '#5B8DEF'} stroke={OUTLINE} strokeWidth="1.5" />
          <line x1="100" y1="6" x2="100" y2="1" stroke="#8A6D3B" strokeWidth="3" strokeLinecap="round" />
          <path d="M100 44 L100 94 q0 8 8 8" fill="none" stroke="#8A6D3B" strokeWidth="3.5" strokeLinecap="round" />
        </g>
      )}

      <g className="eo-body">
        {/* 腿 */}
        <g className="eo-leg-l">
          <rect x="72" y="192" width="20" height="30" rx="9" fill={palette.pants} stroke={OUTLINE} />
          <ellipse cx="82" cy="224" rx="13" ry="6" fill="#FFFFFF" stroke={OUTLINE} />
        </g>
        <g className="eo-leg-r">
          <rect x="108" y="192" width="20" height="30" rx="9" fill={palette.pants} stroke={OUTLINE} />
          <ellipse cx="118" cy="224" rx="13" ry="6" fill="#FFFFFF" stroke={OUTLINE} />
        </g>

        {/* 连帽衫的帽子（脑后） */}
        <path d="M64 138 Q100 118 136 138 Q128 152 100 150 Q72 152 64 138 Z" fill={palette.torsoDark} />

        {/* 左臂 */}
        <g className="eo-arm-l">
          <path d="M62 140 Q40 158 43 184 Q45 194 55 193 Q64 192 66 178 L70 148 Z" fill={`url(#torso-${uid})`} stroke={OUTLINE} />
          <circle cx="54" cy="191" r="8.5" fill={skin} stroke={OUTLINE} />
        </g>

        {/* 躯干 */}
        <path d="M60 132 Q100 119 140 132 L146 197 Q100 210 54 197 Z" fill={`url(#torso-${uid})`} stroke={OUTLINE} strokeWidth="1.5" />
        <path d="M92 140 l-3 14 M108 140 l3 14" stroke={palette.torsoDark} strokeWidth="2.6" strokeLinecap="round" />
        <circle cx="89" cy="156" r="2.6" fill="#FFFFFF" />
        <circle cx="111" cy="156" r="2.6" fill="#FFFFFF" />
        {outfitKey === 'sleep' ? (
          <g fill="#FFFFFF" opacity="0.9">
            <path d="M84 166 l3 6 6 1 -4.5 4 1 6.5 -5.5 -3 -5.5 3 1 -6.5 -4.5 -4 6 -1 Z" />
            <path d="M117 178 l2.4 4.8 5 .8 -3.6 3.2 .8 5.2 -4.6 -2.4 -4.6 2.4 .8 -5.2 -3.6 -3.2 5 -.8 Z" />
          </g>
        ) : (
          <g>
            <path d="M82 174 L118 174 L114 196 Q100 200 86 196 Z" fill="none" stroke={palette.torsoDark} strokeWidth="2.6" />
            {isXiaoxiao ? (
              <g>
                <path d="M126 154 l3 6.2 6.6 1 -4.8 4.6 1.2 6.6 -6 -3.2 -6 3.2 1.2 -6.6 -4.8 -4.6 6.6 -1 Z" fill="#FFF3C4" stroke="#E3A93B" strokeWidth="1.4" />
                <circle cx="123.6" cy="162" r="1" fill="#8C6A1E" /><circle cx="128.4" cy="162" r="1" fill="#8C6A1E" />
                <path d="M123.8 165 Q126 167 128.2 165" fill="none" stroke="#8C6A1E" strokeWidth="1.1" strokeLinecap="round" />
              </g>
            ) : (
              <g>
                <circle cx="126" cy="163" r="7.5" fill="#FFD93B" stroke="#E3A93B" strokeWidth="1.5" />
                <circle cx="123.8" cy="162" r="1" fill="#8C6A1E" /><circle cx="128.2" cy="162" r="1" fill="#8C6A1E" />
                <path d="M123.8 165.4 Q126 167.4 128.2 165.4" fill="none" stroke="#8C6A1E" strokeWidth="1.1" strokeLinecap="round" />
              </g>
            )}
          </g>
        )}

        {/* 右臂 */}
        <g className={eating ? 'eo-spoon-arm' : 'eo-arm-r eo-arm-wave'}>
          <path d="M138 140 Q160 158 157 184 Q155 194 145 193 Q136 192 134 178 L130 148 Z" fill={`url(#torso-${uid})`} stroke={OUTLINE} />
          <circle cx="146" cy="191" r="8.5" fill={skin} stroke={OUTLINE} />
          {eating && (
            <g>
              <line x1="146" y1="191" x2="128" y2="168" stroke="#9AA5B1" strokeWidth="3" strokeLinecap="round" />
              <ellipse cx="126" cy="165" rx="7" ry="5" fill="#C7D0DA" transform="rotate(-38 126 165)" />
            </g>
          )}
        </g>

        {eating && (
          <g>
            <path d="M72 184 Q100 199 128 184 L121 203 Q100 211 79 203 Z" fill="#FFFFFF" stroke={OUTLINE} />
            <ellipse cx="100" cy="184" rx="28" ry="6.5" fill={isXiaoxiao ? '#F7D774' : '#FFFFFF'} stroke={OUTLINE} />
            <path className="eo-steam" d="M89 174 q3 -6 0 -11" fill="none" stroke="#B8C4CE" strokeWidth="2.4" strokeLinecap="round" />
            <path className="eo-steam" style={{ animationDelay: '0.6s' }} d="M101 174 q3 -6 0 -11" fill="none" stroke="#B8C4CE" strokeWidth="2.4" strokeLinecap="round" />
            <path className="eo-steam" style={{ animationDelay: '1.2s' }} d="M112 174 q3 -6 0 -11" fill="none" stroke="#B8C4CE" strokeWidth="2.4" strokeLinecap="round" />
          </g>
        )}

        {/* 头 */}
        <g className="eo-head">
          {isXiaoxiao ? (
            <g>
              <path d="M100 12 C54 12 38 50 40 90 C41 124 56 148 100 150 C144 148 159 124 160 90 C162 50 146 12 100 12 Z" fill={`url(#hijab-${uid})`} stroke={OUTLINE} strokeWidth="1.5" />
              <path d="M100 24 C64 24 51 54 52 88 C53 116 66 136 100 138 C134 136 147 116 148 88 C149 54 136 24 100 24 Z" fill="#D9B26E" opacity="0.45" />
              <path d="M52 74 Q58 44 84 30 M148 74 Q142 44 116 30" fill="none" stroke="#C9A254" strokeWidth="2.2" opacity="0.6" strokeLinecap="round" />
              <circle cx="100" cy="86" r="43" fill={`url(#skin-${uid})`} />
              <path d="M100 43 C76 43 61 60 58 84 C64 62 80 52 100 52 C120 52 136 62 142 84 C139 60 124 43 100 43 Z" fill="#E8C88A" />
              <path d="M141 60 q8 7 2 15 q-7 -2 -8 -9 q0 -5 6 -6 Z" fill="#FFF3C4" stroke="#D9A62E" strokeWidth="1.2" />
            </g>
          ) : (
            <g>
              <ellipse cx="100" cy="86" rx="46" ry="44" fill={`url(#skin-${uid})`} />
              <path d="M58 72 Q62 40 100 38 Q138 40 142 72 Q122 56 100 58 Q78 56 58 72 Z" fill="#3B2F2F" />
              <path d="M100 32 q4 -11 13 -12 q-2 9 -9 13 Z" fill="#3B2F2F" />
              <path d="M56 66 Q58 34 100 32 Q142 34 144 66 L129 61 Q100 50 71 61 Z" fill={capColor} stroke={OUTLINE} strokeWidth="1.5" />
              <path d="M144 61 Q166 56 173 65 Q160 74 142 69 Z" fill={capDark} stroke={OUTLINE} strokeWidth="1.5" />
              <circle cx="100" cy="33" r="5" fill={capDark} />
              <path d="M100 34 L100 56 M74 38 Q86 48 88 58 M126 38 Q114 48 112 58" stroke={capDark} strokeWidth="1.8" fill="none" opacity="0.7" />
            </g>
          )}

          {outfitKey === 'cold' && (
            <g>
              <path d="M54 76 Q100 28 146 76" fill="none" stroke={isXiaoxiao ? '#E88CA9' : '#C0392B'} strokeWidth="5" />
              <circle cx="54" cy="83" r="12" fill={isXiaoxiao ? '#F6A8C1' : '#E74C3C'} stroke={OUTLINE} />
              <circle cx="146" cy="83" r="12" fill={isXiaoxiao ? '#F6A8C1' : '#E74C3C'} stroke={OUTLINE} />
            </g>
          )}

          <path d="M69 78 Q79 72 89 77" fill="none" stroke="#5B4232" strokeWidth="3" strokeLinecap="round" />
          <path d="M111 77 Q121 72 131 78" fill="none" stroke="#5B4232" strokeWidth="3" strokeLinecap="round" />

          {sleeping ? (
            <g stroke="#5B4232" strokeWidth="3.4" strokeLinecap="round" fill="none">
              <path d="M69 91 Q79 97 89 91" />
              <path d="M111 91 Q121 97 131 91" />
            </g>
          ) : (
            <g>
              <g>
                <ellipse cx="79" cy="91" rx="10.5" ry="13" fill="#FFFFFF" />
                <g className="eo-pupils">
                  <circle cx="79" cy={thinking ? 86 : 92} r="6.8" fill={eyeColor} />
                  <circle cx="79" cy={thinking ? 86 : 92} r="3.2" fill="#2B1C12" />
                  <circle cx="81.6" cy={thinking ? 83.4 : 89.4} r="2.2" fill="#FFFFFF" />
                  <circle cx="76.8" cy={thinking ? 89 : 95} r="1.2" fill="#FFFFFF" opacity="0.9" />
                </g>
                <rect className="eo-eyelid" x="67" y="77" width="24" height="28" rx="11" fill={skin} />
                <path d="M68 87 Q79 77 90 87" fill="none" stroke="#3B2F2F" strokeWidth="2.8" strokeLinecap="round" />
                <path d="M68 87 l-4 -3 M70 82 l-4 -4" stroke="#3B2F2F" strokeWidth="2.2" strokeLinecap="round" />
              </g>
              <g>
                <ellipse cx="121" cy="91" rx="10.5" ry="13" fill="#FFFFFF" />
                <g className="eo-pupils">
                  <circle cx="121" cy={thinking ? 86 : 92} r="6.8" fill={eyeColor} />
                  <circle cx="121" cy={thinking ? 86 : 92} r="3.2" fill="#2B1C12" />
                  <circle cx="123.6" cy={thinking ? 83.4 : 89.4} r="2.2" fill="#FFFFFF" />
                  <circle cx="118.8" cy={thinking ? 89 : 95} r="1.2" fill="#FFFFFF" opacity="0.9" />
                </g>
                {playful ? (
                  <path d="M110 91 Q121 97 132 91" fill="none" stroke="#5B4232" strokeWidth="3.4" strokeLinecap="round" />
                ) : (
                  <>
                    <rect className="eo-eyelid" x="109" y="77" width="24" height="28" rx="11" fill={skin} />
                    <path d="M110 87 Q121 77 132 87" fill="none" stroke="#3B2F2F" strokeWidth="2.8" strokeLinecap="round" />
                    <path d="M132 87 l4 -3 M130 82 l4 -4" stroke="#3B2F2F" strokeWidth="2.2" strokeLinecap="round" />
                  </>
                )}
              </g>
            </g>
          )}

          <ellipse cx="100" cy="103" rx="3.6" ry="2.6" fill="#E8A87C" />
          <ellipse cx="66" cy="106" rx="11" ry="7" fill={`url(#cheek-${uid})`} />
          <ellipse cx="134" cy="106" rx="11" ry="7" fill={`url(#cheek-${uid})`} />
          {isXiaoxiao && (
            <g fill="#D99A6C">
              <circle cx="86" cy="101" r="1.4" /><circle cx="92" cy="103" r="1.4" /><circle cx="108" cy="103" r="1.4" /><circle cx="114" cy="101" r="1.4" /><circle cx="100" cy="99" r="1.2" />
            </g>
          )}

          {speaking || eating ? (
            <ellipse className="eo-mouth-open" cx="100" cy="114" rx="7.5" ry="6.5" fill="#8C4A3A" />
          ) : sleeping ? (
            <ellipse cx="100" cy="114" rx="3.6" ry="2.8" fill="#B06A52" />
          ) : (
            <path d="M89 111 Q100 121 111 111" fill="none" stroke="#8C4A3A" strokeWidth="3.2" strokeLinecap="round" />
          )}
          {playful && !speaking && !sleeping && (
            <path d="M102 116 q7 2 6 10 q-1 7 -8 6 q-5 -1 -4 -8 q1 -6 6 -8 Z" fill="#F28BA8" stroke="#D96C8C" strokeWidth="1.2" />
          )}
        </g>

        {outfitKey === 'cold' && (
          <g>
            <rect x="64" y="126" width="72" height="17" rx="8.5" fill={isXiaoxiao ? '#F6A8C1' : '#C0392B'} stroke={OUTLINE} />
            <rect x="113" y="139" width="15" height="27" rx="6" fill={isXiaoxiao ? '#F6A8C1' : '#C0392B'} stroke={OUTLINE} />
            <line x1="116" y1="166" x2="116" y2="172" stroke={isXiaoxiao ? '#F6A8C1' : '#C0392B'} strokeWidth="2.6" />
            <line x1="121" y1="166" x2="121" y2="172" stroke={isXiaoxiao ? '#F6A8C1' : '#C0392B'} strokeWidth="2.6" />
            <line x1="126" y1="166" x2="126" y2="172" stroke={isXiaoxiao ? '#F6A8C1' : '#C0392B'} strokeWidth="2.6" />
          </g>
        )}

        {sleeping && (
          <g fill={isXiaoxiao ? '#B98A2E' : '#5B8DEF'} fontWeight="bold" fontFamily="sans-serif">
            <text className="eo-zzz" x="142" y="54" fontSize="18">Z</text>
            <text className="eo-zzz" style={{ animationDelay: '0.9s' }} x="152" y="42" fontSize="14">Z</text>
            <text className="eo-zzz" style={{ animationDelay: '1.8s' }} x="160" y="32" fontSize="11">Z</text>
          </g>
        )}
      </g>
    </svg>
  );
};
