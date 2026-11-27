import React, { useEffect, useRef, useState } from 'react';
import type { CompanionEdition } from './companionEditions.ts';
import type { CompanionActivity, CompanionOutfitKey } from './companionLife.ts';

export type CompanionAvatarPhase = 'idle' | 'listening' | 'thinking' | 'speaking' | string;

export type CompanionBehavior = 'normal' | 'walking' | 'studying' | 'dancing';

interface CompanionAvatarProps {
  edition: CompanionEdition;
  size?: number;
  phase?: CompanionAvatarPhase;
  activity?: CompanionActivity;
  outfitKey?: CompanionOutfitKey;
  walking?: boolean;
  srcOverride?: string;
  // 无框模式：庭院散步/漫游/陪读时只显示角色本身，不带圆形头像框
  frameless?: boolean;
  // 像真人一样的行为：真走路（迈步帧）、坐着用笔记本电脑学习、听歌跳舞
  behavior?: CompanionBehavior;
  // 实时语音输出能量 0~1：说话时口型跟着声音走——有声张嘴、无声闭嘴，一个字一个字对
  mouthLevel?: number;
}

type FaceFrame = 'neutral' | 'blink' | 'talk' | 'wave' | 'playful' | 'lookLeft' | 'lookRight' | 'lookUp';

// 真活体伴侣：角色本身在动，不是整张图片晃。
// 基础装扮时用分层表情帧动画：常态脸、定时眨眼、说话时嘴巴开合、
// 偶尔挥手、偶尔调皮眨眼吐舌；身体有呼吸/摇摆/走路摇晃。
// 换装（雨天/冷天/吃饭/睡觉）时用对应形象图 + 身体动画。
export const CompanionAvatar: React.FC<CompanionAvatarProps> = ({
  edition,
  size = 40,
  phase = 'idle',
  activity = 'study',
  outfitKey,
  walking = false,
  srcOverride,
  frameless = false,
  behavior = 'normal',
  mouthLevel,
}) => {
  const mouthLevelRef = useRef(0);
  mouthLevelRef.current = mouthLevel ?? 0;
  const [imgFailed, setImgFailed] = useState(false);
  const [face, setFace] = useState<FaceFrame>('neutral');
  const [actFrame, setActFrame] = useState(0);
  const [hopping, setHopping] = useState(false);
  const [tilt, setTilt] = useState(0);
  const speaking = phase === 'speaking';
  const thinking = phase === 'thinking';
  const sleeping = activity === 'sleep' && !speaking;
  const eating = (activity === 'breakfast' || activity === 'lunch' || activity === 'dinner') && !speaking;
  const baseOutfit = outfitKey === undefined || outfitKey === 'base';
  // 说话时无论穿哪套衣服都要有口型帧（嘴必须动）；平时基础装才走表情帧，换装时显示衣服图
  const layered = !sleeping && !eating && (baseOutfit || speaking);

  // 像真人一样：每隔一会儿自己蹦一下、转个身，永远不会死气沉沉
  useEffect(() => {
    if (sleeping || eating || speaking) return;
    let alive = true;
    let t1 = 0;
    let t2 = 0;
    const loop = () => {
      t1 = window.setTimeout(() => {
        if (!alive) return;
        setHopping(true);
        t2 = window.setTimeout(() => { if (alive) setHopping(false); }, 920);
        loop();
      }, 8000 + Math.random() * 8000);
    };
    loop();
    return () => { alive = false; window.clearTimeout(t1); window.clearTimeout(t2); };
  }, [sleeping, eating, speaking]);
  // 真人行为帧：走路/跳舞双帧交替，学习单帧；睡觉吃饭说话时不触发
  const behaviorActive = behavior !== 'normal' && !sleeping && !eating && !speaking;
  // 工作时才坐桌前用笔记本电脑（study 图）；不工作时面对用户聊天，不一直拿着电脑
  const deskMode = !frameless && !speaking && !sleeping && !eating && behavior === 'studying' && !walking;

  useEffect(() => {
    if (!behaviorActive || behavior === 'studying') return;
    // 走路四步循环（左脚-并拢-右脚-并拢）像真人迈步；跳舞双帧
    const ms = behavior === 'walking' ? 220 : 380;
    const total = behavior === 'walking' ? 4 : 2;
    const t = window.setInterval(() => setActFrame((f) => (f + 1) % total), ms);
    return () => window.clearInterval(t);
  }, [behaviorActive, behavior]);

  // 空闲小动作：偶尔歪一下头，像活人一样有小动作（CSS transition 平滑，不每帧 setState）
  useEffect(() => {
    if (sleeping || eating || speaking || behaviorActive) {
      setTilt(0);
      return;
    }
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let alive = true;
    let t1 = 0;
    let t2 = 0;
    const loop = () => {
      t1 = window.setTimeout(() => {
        if (!alive) return;
        setTilt((Math.random() < 0.5 ? -1 : 1) * (3 + Math.random() * 2));
        t2 = window.setTimeout(() => { if (alive) setTilt(0); }, 1400 + Math.random() * 1000);
        loop();
      }, 9000 + Math.random() * 9000);
    };
    loop();
    return () => {
      alive = false;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      setTilt(0);
    };
  }, [sleeping, eating, speaking, behaviorActive]);
  const faceRef = useRef<FaceFrame>('neutral');
  faceRef.current = face;

  // 分层表情状态机
  useEffect(() => {
    if (!layered) return;
    let alive = true;
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => { if (alive) fn(); }, ms);
      timers.push(id);
    };
    const rand = (min: number, max: number) => min + Math.random() * (max - min);

    if (speaking) {
      // 说话口型：有实时声音能量时跟着声音走（有声张嘴、无声闭嘴，一个字一个字对）；
      // 没有能量数据时（朗读等）用自然开合节奏兜底。眨眼放慢，像真人。
      let open = false;
      let blinking = false;
      let smoothLvl = 0;
      const tick = () => {
        if (blinking) {
          setFace('blink');
        } else if (mouthLevel !== undefined) {
          // 口型跟声音对齐（像 Pip 头像那样）：声音能量先平滑（起音快、收音稍慢），
          // 再按平滑后的大小开合，迟滞防抖，一个字一个字对，不乱动
          const raw = mouthLevelRef.current;
          smoothLvl = raw > smoothLvl ? smoothLvl * 0.35 + raw * 0.65 : smoothLvl * 0.55 + raw * 0.45;
          if (smoothLvl > 0.05) open = true;
          else if (smoothLvl < 0.026) open = false;
          setFace(open ? 'talk' : 'neutral');
        } else {
          open = !open;
          setFace(open ? 'talk' : 'neutral');
        }
        const pause = mouthLevel === undefined && !open && Math.random() < 0.14;
        later(tick, mouthLevel !== undefined ? 60 : pause ? rand(320, 560) : rand(95, 240));
      };
      tick();
      const speakBlink = () => {
        later(() => {
          blinking = true;
          setFace('blink');
          later(() => { blinking = false; }, 150);
          speakBlink();
        }, rand(3600, 7200));
      };
      speakBlink();
    } else {
      setFace('neutral');
      // 眨眼（偶尔连眨两次，更像真人）
      const blinkOnce = (done?: () => void) => {
        setFace('blink');
        later(() => {
          if (faceRef.current === 'blink') setFace('neutral');
          done?.();
        }, 140);
      };
      const blinkLoop = () => {
        later(() => {
          if (faceRef.current === 'neutral') {
            blinkOnce(() => {
              if (Math.random() < 0.12) {
                later(() => { if (faceRef.current === 'neutral') blinkOnce(); }, 130);
              }
            });
          }
          blinkLoop();
        }, rand(3600, 7200));
      };
      blinkLoop();
      // 调皮眨眼吐舌
      const playfulLoop = () => {
        later(() => {
          if (faceRef.current === 'neutral') {
            setFace('playful');
            later(() => { if (faceRef.current === 'playful') setFace('neutral'); }, 1100);
          }
          playfulLoop();
        }, rand(8000, 15000));
      };
      playfulLoop();
      // 挥手打招呼（出现时先挥一次，之后偶尔挥）
      later(() => {
        setFace('wave');
        later(() => { if (faceRef.current === 'wave') setFace('neutral'); }, 1800);
      }, 600);
      const waveLoop = () => {
        later(() => {
          if (faceRef.current === 'neutral') {
            setFace('wave');
            later(() => { if (faceRef.current === 'wave') setFace('neutral'); }, 1800);
          }
          waveLoop();
        }, rand(26000, 42000));
      };
      waveLoop();
      // 目光自由游走：他是自由自在的人，不用一直盯着屏幕；偶尔连着看两个方向
      const gazeLoop = () => {
        later(() => {
          if (faceRef.current === 'neutral') {
            const dirs: FaceFrame[] = ['lookLeft', 'lookRight', 'lookUp'];
            const dir = dirs[Math.floor(Math.random() * dirs.length)];
            setFace(dir);
            later(() => {
              if (faceRef.current !== dir) return;
              if (Math.random() < 0.3) {
                const rest = dirs.filter((d) => d !== dir);
                const dir2 = rest[Math.floor(Math.random() * rest.length)];
                setFace(dir2);
                later(() => { if (faceRef.current === dir2) setFace('neutral'); }, rand(1000, 2200));
              } else {
                setFace('neutral');
              }
            }, rand(1200, 2600));
          }
          gazeLoop();
        }, rand(3500, 8000));
      };
      gazeLoop();
    }
    return () => {
      alive = false;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [layered, speaking, edition.id, mouthLevel !== undefined]);

  const animClass = behaviorActive
    ? behavior === 'dancing'
      ? 'eo-alive-dance'
      : behavior === 'studying'
        ? 'eo-alive-study'
        : 'eo-alive-walk'
    : speaking
      ? 'eo-alive-talk'
      : walking
        ? 'eo-alive-walk'
        : sleeping
          ? 'eo-alive-sleep'
          : eating
            ? 'eo-alive-eat'
            : behavior === 'dancing'
              ? 'eo-alive-dance'
              : behavior === 'studying'
                ? 'eo-alive-study'
                : 'eo-alive-idle';
  const activityFrames: string[] =
    behavior === 'walking'
      ? [edition.activitySrcs.walkA, edition.activitySrcs.walkMid, edition.activitySrcs.walkB, edition.activitySrcs.walkMid]
      : behavior === 'dancing'
        ? [edition.activitySrcs.danceA, edition.activitySrcs.danceB]
        : [edition.activitySrcs.study];
  const imgSrc = srcOverride || edition.avatarSrc;
  const faceSrc: Record<FaceFrame, string> = {
    neutral: edition.faceSrcs.neutral,
    blink: edition.faceSrcs.blink,
    talk: edition.faceSrcs.talk,
    wave: edition.faceSrcs.wave,
    playful: edition.avatarSrc,
    lookLeft: edition.faceSrcs.lookLeft,
    lookRight: edition.faceSrcs.lookRight,
    lookUp: edition.faceSrcs.lookUp,
  };

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center ${frameless ? '' : 'overflow-hidden rounded-full'}`}
      style={{
        width: size,
        height: size,
        ...(frameless
          ? {}
          : {
              // 单层红白圆圈（白底带一点红，不要双层边框），只有一层柔和投影
              boxShadow: '0 4px 14px rgba(0,0,0,0.22), inset 0 0 0 2px rgba(214,69,69,0.28)',
              background: 'linear-gradient(180deg, #ffffff 55%, #ffecec 100%)',
            }),
      }}
      aria-label={edition.name}
      role="img"
    >
      <style>{`
        @keyframes eo-alive-idle-kf {
          0%, 100% { transform: translateY(0) rotate(-1.1deg); }
          25% { transform: translateY(-2.2%) rotate(0.7deg); }
          50% { transform: translateY(-0.6%) rotate(1.2deg); }
          75% { transform: translateY(-2.8%) rotate(-0.5deg); }
        }
        @keyframes eo-alive-breath-kf {
          0%, 100% { transform: scale(1, 1); }
          50% { transform: scale(1.014, 0.99); }
        }
        @keyframes eo-alive-talk-kf {
          0%, 100% { transform: translateY(0) scale(1, 1); }
          35% { transform: translateY(-1.2%) scale(1.008, 0.995); }
          65% { transform: translateY(0.3%) scale(0.996, 1.005); }
        }
        @keyframes eo-alive-hop-kf {
          0% { transform: translateY(0) rotate(0deg) scale(1, 1); }
          22% { transform: translateY(3%) rotate(-3deg) scale(0.94, 1.06); }
          48% { transform: translateY(-16%) rotate(7deg) scale(1.05, 0.94); }
          72% { transform: translateY(0) rotate(-4deg) scale(0.96, 1.04); }
          100% { transform: translateY(0) rotate(0deg) scale(1, 1); }
        }
        @keyframes eo-alive-walk-kf {
          0%, 100% { transform: translateY(0) rotate(-0.8deg); }
          50% { transform: translateY(-2.5%) rotate(0.8deg); }
        }
        @keyframes eo-alive-sleep-kf {
          0%, 100% { transform: scale(1, 1); }
          50% { transform: scale(1.025, 0.98); }
        }
        @keyframes eo-alive-eat-kf {
          0%, 100% { transform: translateY(0) rotate(-1deg); }
          35% { transform: translateY(3%) rotate(1.2deg); }
          65% { transform: translateY(-2%) rotate(-1deg); }
        }
        @keyframes eo-alive-ring-kf {
          0%, 100% { opacity: 0.25; transform: scale(0.92); }
          50% { opacity: 0.7; transform: scale(1.08); }
        }
        @keyframes eo-alive-zzz-kf {
          0% { opacity: 0; transform: translate(0, 0) scale(0.7); }
          30% { opacity: 0.95; }
          100% { opacity: 0; transform: translate(38%, -110%) scale(1.2); }
        }
        @keyframes eo-alive-dance-kf {
          0%, 100% { transform: translateY(0) rotate(-2.5deg); }
          25% { transform: translateY(-7%) rotate(2.5deg); }
          50% { transform: translateY(0) rotate(-2.5deg); }
          75% { transform: translateY(-7%) rotate(2.5deg); }
        }
        @keyframes eo-alive-study-kf {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-1.6%); }
        }
        @keyframes eo-note-float-kf {
          0% { opacity: 0; transform: translate(0, 10%) rotate(-8deg) scale(0.8); }
          18% { opacity: 0.95; }
          50% { transform: translate(6px, -55%) rotate(8deg) scale(1); }
          82% { opacity: 0.9; }
          100% { opacity: 0; transform: translate(-4px, -120%) rotate(-6deg) scale(1.1); }
        }
        .eo-alive-idle { animation: eo-alive-idle-kf 5.2s ease-in-out infinite; }
        .eo-alive-breath { animation: eo-alive-breath-kf 3.8s ease-in-out infinite; transform-origin: 50% 88%; }
        .eo-alive-tilt { transition: transform 0.7s cubic-bezier(0.34, 1.2, 0.64, 1); transform-origin: 50% 28%; }
        .eo-alive-talk { animation: eo-alive-talk-kf 0.62s ease-in-out infinite; }
        .eo-alive-hop { animation: eo-alive-hop-kf 0.9s ease-in-out 1; }
        .eo-alive-walk { animation: eo-alive-walk-kf 0.88s ease-in-out infinite; }
        .eo-alive-sleep { animation: eo-alive-sleep-kf 3.8s ease-in-out infinite; }
        .eo-alive-eat { animation: eo-alive-eat-kf 1.1s ease-in-out infinite; }
        .eo-alive-dance { animation: eo-alive-dance-kf 0.76s ease-in-out infinite; }
        .eo-alive-study { animation: eo-alive-study-kf 2.4s ease-in-out infinite; }
        .eo-alive-ring { animation: eo-alive-ring-kf 1.6s ease-in-out infinite; }
        .eo-alive-zzz { animation: eo-alive-zzz-kf 2.8s ease-out infinite; }
        .eo-alive-note { animation: eo-note-float-kf 2.2s ease-in-out infinite; }
        .eo-alive-face { transition: opacity 0.07s linear; }
        @media (prefers-reduced-motion: reduce) {
          .eo-alive-idle, .eo-alive-talk, .eo-alive-walk, .eo-alive-sleep, .eo-alive-eat, .eo-alive-dance, .eo-alive-study, .eo-alive-ring, .eo-alive-zzz, .eo-alive-note, .eo-alive-breath { animation: none; }
          .eo-alive-tilt { transition: none; }
        }
      `}</style>
      {/* 思考状态不再套第二层圈（只要一层白圆圈） */}
      {sleeping && (
        <span
          aria-hidden="true"
          className="eo-alive-zzz pointer-events-none absolute right-[10%] top-[8%] z-10 font-bold leading-none"
          style={{ color: edition.theme.text, fontSize: Math.round(size * 0.3), textShadow: '0 1px 4px rgba(255,255,255,0.75)' }}
        >
          Z
        </span>
      )}
      {behavior === 'dancing' && !sleeping && !eating && (
        <>
          {[
            { note: '♪', left: '10%', bottom: '18%', delay: '0s', scale: 0.3 },
            { note: '♫', left: '74%', bottom: '26%', delay: '0.55s', scale: 0.36 },
            { note: '♩', left: '30%', bottom: '12%', delay: '1.1s', scale: 0.26 },
            { note: '♪', left: '58%', bottom: '34%', delay: '1.65s', scale: 0.3 },
          ].map((n, i) => (
            <span
              key={i}
              aria-hidden="true"
              className="eo-alive-note pointer-events-none absolute z-10 font-bold leading-none"
              style={{
                left: n.left,
                bottom: n.bottom,
                animationDelay: n.delay,
                color: edition.theme.text,
                fontSize: Math.round(size * n.scale),
                textShadow: '0 1px 4px rgba(255,255,255,0.75)',
              }}
            >
              {n.note}
            </span>
          ))}
        </>
      )}
      <span className="eo-alive-tilt block h-full w-full" style={{ transform: `rotate(${tilt}deg)` }}>
      <span className="eo-alive-breath relative block h-full w-full">
      {!imgFailed ? (
        deskMode ? (
          <span className="eo-alive-study relative block h-full w-full">
            <img
              src={edition.activitySrcs.study}
              alt={edition.name}
              draggable={false}
              onError={() => setImgFailed(true)}
              className="eo-alive-face absolute inset-0 h-full w-full object-cover"
              style={{ transform: 'scale(1.28)', transformOrigin: '50% 8%' }}
            />
          </span>
        ) : behaviorActive ? (
          <span className={`${animClass} relative block h-full w-full`}>
            {activityFrames.map((src, i) => (
              <img
                key={i}
                src={src}
                alt={i === 0 ? edition.name : ''}
                aria-hidden={i !== 0}
                draggable={false}
                onError={() => setImgFailed(true)}
                className={`eo-alive-face absolute inset-0 h-full w-full ${frameless ? 'object-contain' : 'object-cover'}`}
                style={{ opacity: actFrame === i ? 1 : 0, ...(frameless ? {} : { transform: 'scale(1.32)', transformOrigin: '50% 6%' }) }}
              />
            ))}
          </span>
        ) : layered ? (
          <span className={`${animClass} relative block h-full w-full`}>
            {(Object.keys(faceSrc) as FaceFrame[]).map((key) => (
              <img
                key={key}
                src={faceSrc[key]}
                alt={key === 'neutral' ? edition.name : ''}
                aria-hidden={key !== 'neutral'}
                draggable={false}
                onError={() => setImgFailed(true)}
                className={`eo-alive-face absolute inset-0 h-full w-full ${frameless ? 'object-contain' : 'object-cover'}`}
                style={{ opacity: face === key ? 1 : 0, ...(frameless ? {} : { transform: 'scale(1.5)', transformOrigin: '50% 6%' }) }}
              />
            ))}
          </span>
        ) : (
          <img
            key={imgSrc.slice(0, 64)}
            src={imgSrc}
            alt={edition.name}
            draggable={false}
            onError={() => setImgFailed(true)}
            className={`${animClass} h-full w-full ${frameless ? 'object-contain' : 'object-cover'}`}
            style={frameless ? undefined : { transform: 'scale(1.5)', transformOrigin: '50% 6%' }}
          />
        )
      ) : (
        <span
          aria-hidden="true"
          className={`${animClass} font-bold leading-none`}
          style={{ color: edition.theme.text, fontSize: Math.round(size * 0.42) }}
        >
          {edition.name.slice(0, 1)}
        </span>
      )}
      </span>
      </span>
      {/* 可爱小耳机（圆圈框模式）：细头梁 + 小耳罩 + 星星点缀，颜色跟伙伴主题走，不遮脸 */}
      {!frameless && !sleeping && !imgFailed && (
        <svg
          aria-hidden="true"
          viewBox="0 0 100 100"
          className="pointer-events-none absolute inset-0 h-full w-full"
          style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.18))' }}
        >
          <defs>
            <linearGradient id={`eo-hp-${edition.id}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={edition.theme.from} />
              <stop offset="100%" stopColor={edition.theme.to} />
            </linearGradient>
          </defs>
          <path d="M24 42 C24 22 35 12 50 12 C65 12 76 22 76 42" fill="none" stroke={`url(#eo-hp-${edition.id})`} strokeWidth="3.6" strokeLinecap="round" />
          <rect x="17.5" y="38" width="11" height="19" rx="5.5" fill={`url(#eo-hp-${edition.id})`} stroke="rgba(255,255,255,0.75)" strokeWidth="1.2" />
          <rect x="71.5" y="38" width="11" height="19" rx="5.5" fill={`url(#eo-hp-${edition.id})`} stroke="rgba(255,255,255,0.75)" strokeWidth="1.2" />
          <rect x="20.6" y="42.5" width="4.8" height="10" rx="2.4" fill="rgba(255,255,255,0.55)" />
          <rect x="74.6" y="42.5" width="4.8" height="10" rx="2.4" fill="rgba(255,255,255,0.55)" />
          <path d="M23 30.5 l1.1 2.3 2.5.35 -1.8 1.75.45 2.5 -2.25-1.2 -2.25 1.2.45-2.5 -1.8-1.75 2.5-.35z" fill="#ffd93d" stroke="rgba(255,255,255,0.8)" strokeWidth="0.5" />
          <path d="M77 30.5 l1.1 2.3 2.5.35 -1.8 1.75.45 2.5 -2.25-1.2 -2.25 1.2.45-2.5 -1.8-1.75 2.5-.35z" fill="#ffd93d" stroke="rgba(255,255,255,0.8)" strokeWidth="0.5" />
        </svg>
      )}
    </span>
  );
};
