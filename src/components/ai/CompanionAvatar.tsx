import React, { useEffect, useRef, useState } from 'react';
import type { CompanionEdition } from './companionEditions.ts';
import type { CompanionActivity, CompanionOutfitKey } from './companionLife.ts';
import { createSyntheticLevelSource, levelToOpenness, mouthFrameWeights, smoothOpenness } from './mouthMotion.ts';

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
  // 实时电平读取函数（优先于 mouthLevel）：每帧直读真实播放音频电平，
  // 口型像真人一样随每个音节连续开合，不经 React 状态中转、不跳变。
  // 返回 NaN 表示这条路径没有真实电平，头像内部用音节感合成电平兜底。
  mouthLevelSource?: () => number;
}

type FaceFrame = 'neutral' | 'blink' | 'talk' | 'talkSmall' | 'talkWide' | 'wave' | 'playful' | 'lookLeft' | 'lookRight' | 'lookUp';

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
  mouthLevelSource,
}) => {
  const mouthLevelRef = useRef(0);
  mouthLevelRef.current = mouthLevel ?? 0;
  const mouthLevelSourceRef = useRef(mouthLevelSource);
  mouthLevelSourceRef.current = mouthLevelSource;
  // 说话口型帧的 DOM 直控（每帧改 opacity，不走 React 状态，避免跳变与重渲染）
  const faceImgRefs = useRef(new Map<FaceFrame, HTMLImageElement>());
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
      // 说话口型（用户定版 2026-11-28）：像真人说话一样，嘴随每个音节连续开合——
      // 真实播放电平 → 连续开合度（起音快、收音稍慢）→ 四张嘴型帧按比例交叉淡化，
      // 不是开/关两档、不是机械一开一闭；停顿自然闭合，无声绝不残留张嘴。
      // 每帧直读电平、直写 opacity，不经 React 状态中转，帧间平滑无跳变。
      // 没有真实电平的路径（朗读等）用音节感合成电平兜底，同样连续插值。
      const MOUTH_FRAMES: FaceFrame[] = ['neutral', 'talkSmall', 'talk', 'talkWide'];
      const synthetic = createSyntheticLevelSource();
      let openness = 0;
      let blinking = false;
      let raf = 0;
      let lastTs = 0;
      const applyMouth = (weights: [number, number, number, number]) => {
        MOUTH_FRAMES.forEach((key, i) => {
          const el = faceImgRefs.current.get(key);
          if (el) el.style.opacity = String(blinking ? 0 : weights[i]);
        });
        const blinkEl = faceImgRefs.current.get('blink');
        if (blinkEl) blinkEl.style.opacity = blinking ? '1' : '0';
      };
      const frame = (ts: number) => {
        if (!alive) return;
        const dt = lastTs ? ts - lastTs : 16;
        lastTs = ts;
        const src = mouthLevelSourceRef.current;
        const rawLevel = src ? src() : mouthLevel !== undefined ? mouthLevelRef.current : NaN;
        // NaN = 这条路径没有真实电平（如陪练兜底朗读）：用音节感合成电平，照样连续动
        const level = Number.isNaN(rawLevel) ? synthetic(ts) : rawLevel;
        openness = smoothOpenness(openness, levelToOpenness(level), dt);
        applyMouth(mouthFrameWeights(openness));
        raf = window.requestAnimationFrame(frame);
      };
      raf = window.requestAnimationFrame(frame);
      const speakBlink = () => {
        later(() => {
          blinking = true;
          later(() => { blinking = false; }, 150);
          speakBlink();
        }, rand(3600, 7200));
      };
      speakBlink();
      return () => {
        alive = false;
        window.cancelAnimationFrame(raf);
        timers.forEach((id) => window.clearTimeout(id));
      };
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
      // 用户定版（2026-11-27）：不说话时一律闭嘴——闲置随机小动作只用闭嘴帧
      // （眨眼、目光游走），不再切到吐舌（playful）/张嘴挥手（wave）帧，
      // 嘴只在真正说话、由声音能量驱动时才开。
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
  }, [layered, speaking, edition.id, mouthLevel !== undefined, mouthLevelSource !== undefined]);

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
  // 无覆盖图时默认用闭嘴常态帧（avatarSrc 是吐舌设计图，不能当静止图用）
  const imgSrc = srcOverride || edition.faceSrcs.neutral;
  const faceSrc: Record<FaceFrame, string> = {
    neutral: edition.faceSrcs.neutral,
    blink: edition.faceSrcs.blink,
    talk: edition.faceSrcs.talk,
    talkSmall: edition.faceSrcs.talkSmall || edition.faceSrcs.talk,
    talkWide: edition.faceSrcs.talkWide || edition.faceSrcs.talk,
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
              // 单层红白圆圈（纯白底，用户定版 2026-11-27：不要彩色/渐变背景），只有一层柔和投影
              boxShadow: '0 4px 14px rgba(0,0,0,0.22), inset 0 0 0 2px rgba(214,69,69,0.28)',
              background: '#ffffff',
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
                ref={(el) => {
                  if (el) faceImgRefs.current.set(key, el);
                  else faceImgRefs.current.delete(key);
                }}
                src={faceSrc[key]}
                alt={key === 'neutral' ? edition.name : ''}
                aria-hidden={key !== 'neutral'}
                draggable={false}
                onError={() => setImgFailed(true)}
                className={`eo-alive-face absolute inset-0 h-full w-full ${frameless ? 'object-contain' : 'object-cover'}`}
                style={{ opacity: face === key ? 1 : 0, ...(speaking ? { transition: 'none' } : {}), ...(frameless ? {} : { transform: `scale(${edition.frameScale ?? 1.5})`, transformOrigin: `50% ${edition.frameOriginY ?? '6%'}` }) }}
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
            style={frameless ? undefined : { transform: `scale(${edition.frameScale ?? 1.5})`, transformOrigin: `50% ${edition.frameOriginY ?? '6%'}` }}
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
    </span>
  );
};
