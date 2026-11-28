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
  // 真在干活（查资料/打开网页/工具执行中）：只有这时才允许切到看电脑帧；
  // 空闲/聆听/说话一律面对用户，不许因为 loading/thinking 误切电脑帧。
  working?: boolean;
  // 实时语音输出能量 0~1：说话时口型跟着声音走——有声张嘴、无声闭嘴，一个字一个字对
  mouthLevel?: number;
  // 实时电平读取函数（优先于 mouthLevel）：每帧直读真实播放音频电平，
  // 口型像真人一样随每个音节连续开合，不经 React 状态中转、不跳变。
  // 返回 NaN 表示这条路径没有真实电平，头像内部用音节感合成电平兜底。
  mouthLevelSource?: () => number;
}

type FaceFrame = 'neutral' | 'blink' | 'talk' | 'talkSmall' | 'talkWide' | 'wave' | 'playful' | 'lookLeft' | 'lookRight' | 'lookUp';

// 真活体伴侣：角色本身在动，不是整张图片晃。
// 基础装扮时用分层表情帧动画：常态脸、定时眨眼、说话时嘴巴开合。
// 有框头像整体静止（不弹跳/不摇晃/不闪），无框庭院漫游才保留身体动画。
// 换装（雨天/冷天/吃饭/睡觉）时用对应形象图。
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
  working = false,
  mouthLevel,
  mouthLevelSource,
}) => {
  const mouthLevelRef = useRef(0);
  mouthLevelRef.current = mouthLevel ?? 0;
  const mouthLevelSourceRef = useRef(mouthLevelSource);
  mouthLevelSourceRef.current = mouthLevelSource;
  // 说话口型帧的 DOM 直控（每帧改 opacity，不走 React 状态，避免跳变与重渲染）
  const faceImgRefs = useRef(new Map<FaceFrame, HTMLImageElement>());
  // 头部小动作层（用户定版 2026-11-28）：空闲时头像可以像 Pip 一样稍微动一动——
  // 只动角色的头（小幅歪头/轻摆），框与容器本身不动、不跳、不闪。
  const headRef = useRef<HTMLSpanElement | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [face, setFace] = useState<FaceFrame>('neutral');
  const [actFrame, setActFrame] = useState(0);
  const speaking = phase === 'speaking';
  const speakingRef = useRef(speaking);
  speakingRef.current = speaking;
  const thinking = phase === 'thinking';
  const connecting = phase === 'connecting';
  const sleeping = activity === 'sleep' && !speaking;
  const eating = (activity === 'breakfast' || activity === 'lunch' || activity === 'dinner') && !speaking;
  const baseOutfit = outfitKey === undefined || outfitKey === 'base';
  // 说话时无论穿哪套衣服都要有口型帧（嘴必须动）；平时基础装才走表情帧，换装时显示衣服图
  const layered = !sleeping && !eating && (baseOutfit || speaking);

  // 头像整体安静定版（2026-11-28）：圆框/容器不弹跳、不晃动、不闪烁；
  // 角色本身只保留眨眼、说话口型等小动作。无框庭院漫游才保留走路/跳舞帧。
  // 朝向定版：空闲/聆听/说话一律面对用户；只有真在干活（working，
  // 或旧调用方 studying 且处于 thinking/connecting）才切看电脑帧，
  // 干完（working 变 false）立刻切回面对用户。
  const deskPhase = thinking || connecting;
  const workingNow = working || (behavior === 'studying' && deskPhase);
  const deskMode = !frameless && workingNow && deskPhase && !sleeping && !eating && !walking;
  // 真人行为帧：无框时走路/跳舞双帧交替、学习单帧；有框时只允许干活看电脑，
  // 聆听/说话/空闲不切活动帧，睡觉吃饭说话时不触发。
  const behaviorActive = !sleeping && !eating && !speaking && phase !== 'listening'
    && (frameless ? behavior !== 'normal' && (behavior !== 'studying' || workingNow) : deskMode);

  useEffect(() => {
    if (!behaviorActive || behavior === 'studying') return;
    // 走路四步循环（左脚-并拢-右脚-并拢）像真人迈步；跳舞双帧
    const ms = behavior === 'walking' ? 220 : 380;
    const total = behavior === 'walking' ? 4 : 2;
    const t = window.setInterval(() => setActFrame((f) => (f + 1) % total), ms);
    return () => window.clearInterval(t);
  }, [behaviorActive, behavior]);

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
      // 眨眼也走平滑权重（用户定版 2026-11-28：说话时只有嘴动、不许闪）：
      // 旧版眨眼是整脸硬切（四帧全 0、眨眼帧 1），说话中每几秒闪一下整脸；
      // 现在眨眼权重 ~70ms 淡入、~90ms 淡出，嘴帧按 (1-眨眼权重) 同步让位。
      let blinkTarget = 0;
      let blinkWeight = 0;
      let raf = 0;
      let lastTs = 0;
      const lastWritten = new Map<FaceFrame, number>();
      const writeOpacity = (key: FaceFrame, value: number) => {
        const el = faceImgRefs.current.get(key);
        if (!el) return;
        const v = Math.round(Math.max(0, Math.min(1, value)) * 1000) / 1000;
        if (Math.abs((lastWritten.get(key) ?? -1) - v) < 0.003) return;
        lastWritten.set(key, v);
        el.style.opacity = String(v);
      };
      const applyMouth = (weights: [number, number, number, number]) => {
        // 闭嘴帧恒为不透明底图，张嘴帧只在它上面淡入淡出：旧版四帧权重和为 1、
        // 全是半透明整脸图叠在白底上，权重一晃边缘就透白闪烁；锚定底图后
        // 只有嘴部区域在变，其余像素完全静止。
        const mouth = 1 - blinkWeight;
        writeOpacity('neutral', 1);
        writeOpacity('talkSmall', weights[1] * mouth);
        writeOpacity('talk', weights[2] * mouth);
        writeOpacity('talkWide', weights[3] * mouth);
        writeOpacity('blink', blinkWeight);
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
        const bTau = blinkTarget > blinkWeight ? 70 : 90;
        blinkWeight += (blinkTarget - blinkWeight) * (1 - Math.exp(-Math.max(1, Math.min(100, dt)) / bTau));
        if (blinkTarget === 0 && blinkWeight < 0.01) blinkWeight = 0;
        applyMouth(mouthFrameWeights(openness));
        raf = window.requestAnimationFrame(frame);
      };
      raf = window.requestAnimationFrame(frame);
      const speakBlink = () => {
        later(() => {
          blinkTarget = 1;
          later(() => { blinkTarget = 0; }, 160);
          speakBlink();
        }, rand(3600, 7200));
      };
      speakBlink();
      return () => {
        alive = false;
        window.cancelAnimationFrame(raf);
        timers.forEach((id) => window.clearTimeout(id));
        // 退出说话：把直写的 opacity 复位成闭嘴常态，避免残留半透明帧
        writeOpacity('neutral', 1);
        writeOpacity('talkSmall', 0);
        writeOpacity('talk', 0);
        writeOpacity('talkWide', 0);
        writeOpacity('blink', 0);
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
      // 目光游走只许无框庭院漫游时出现；有框头像（AI 中心/悬浮/陪练）
      // 空闲/聆听/说话都面对用户，不许眼睛飘开。偶尔连着看两个方向。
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
      if (frameless) gazeLoop();
    }
    return () => {
      alive = false;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [layered, speaking, edition.id, frameless, mouthLevel !== undefined, mouthLevelSource !== undefined]);

  // 头部小动作（用户定版 2026-11-28）：没聊天时头可以像 Pip 头像一样稍微动一动，
  // 可爱待机——小幅歪头/轻摆，慢速平滑；说话时幅度减半、自然带一点；
  // 干活看电脑（deskMode）时停住不晃。框与容器不动、不跳、不闪，只动角色的头。
  // 每帧直写 transform，不经 React 状态，避免重渲染打架。
  useEffect(() => {
    if (!layered || sleeping) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    let alive = true;
    const t0 = performance.now();
    const phaseA = Math.random() * Math.PI * 2;
    const phaseB = Math.random() * Math.PI * 2;
    const frame = (ts: number) => {
      if (!alive) return;
      const el = headRef.current;
      if (el) {
        const t = (ts - t0) / 1000;
        // 前 1.5 秒渐入，避免挂载瞬间头跳一下
        const ramp = Math.min(1, t / 1.5);
        const amp = (deskMode ? 0 : speaking ? 0.45 : 1) * ramp;
        const rot = (Math.sin(t * 0.55 + phaseA) * 1.5 + Math.sin(t * 0.23 + phaseB) * 0.6) * amp;
        const ty = Math.sin(t * 0.42 + phaseB) * 0.7 * amp;
        el.style.transform = `rotate(${rot.toFixed(3)}deg) translateY(${ty.toFixed(3)}%)`;
      }
      raf = window.requestAnimationFrame(frame);
    };
    raf = window.requestAnimationFrame(frame);
    return () => {
      alive = false;
      window.cancelAnimationFrame(raf);
      if (headRef.current) headRef.current.style.transform = '';
    };
  }, [layered, sleeping, speaking, deskMode, edition.id]);

  // 有框头像整体静止：不套任何整图弹跳/摇晃动画（角色只动眨眼与口型）；
  // 无框庭院漫游才保留走路/跳舞等身体动画。
  const animClass = !frameless
    ? ''
    : behaviorActive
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
              // 单层圆圈纯白底（用户定版 2026-11-28）：不要彩色状态圈、不要渐变，
              // 只留一层极淡中性描边和柔和投影，安静稳定。
              boxShadow: '0 4px 14px rgba(0,0,0,0.16), inset 0 0 0 1px rgba(15,23,42,0.08)',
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
        .eo-alive-face { transition: opacity 0.18s ease; }
        @media (prefers-reduced-motion: reduce) {
          .eo-alive-idle, .eo-alive-talk, .eo-alive-walk, .eo-alive-sleep, .eo-alive-eat, .eo-alive-dance, .eo-alive-study, .eo-alive-ring, .eo-alive-zzz, .eo-alive-note, .eo-alive-breath { animation: none; }
          .eo-alive-tilt { transition: none; }
        }
      `}</style>
      {/* 思考状态不再套第二层圈（只要一层白圆圈） */}
      {sleeping && (
        <span
          aria-hidden="true"
          className={`${frameless ? 'eo-alive-zzz ' : ''}pointer-events-none absolute right-[10%] top-[8%] z-10 font-bold leading-none`}
          style={{ color: edition.theme.text, fontSize: Math.round(size * 0.3), textShadow: '0 1px 4px rgba(255,255,255,0.75)' }}
        >
          Z
        </span>
      )}
      {frameless && behavior === 'dancing' && !sleeping && !eating && (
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
      <span className="block h-full w-full">
      <span className={`${frameless ? 'eo-alive-breath ' : ''}relative block h-full w-full`}>
      {!imgFailed ? (
        deskMode && !layered ? (
          <span className="relative block h-full w-full">
            <img
              src={edition.activitySrcs.study}
              alt={edition.name}
              draggable={false}
              onError={() => setImgFailed(true)}
              className="eo-alive-face absolute inset-0 h-full w-full object-cover"
              style={{ transform: 'scale(1.28)', transformOrigin: '50% 8%' }}
            />
          </span>
        ) : behaviorActive && !(deskMode && layered) ? (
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
            <span ref={headRef} className="relative block h-full w-full" style={{ transformOrigin: '50% 72%', willChange: 'transform' }}>
            {(Object.keys(faceSrc) as FaceFrame[]).map((key) => (
              <img
                key={key}
                ref={(el) => {
                  if (el) {
                    faceImgRefs.current.set(key, el);
                    // 说话中挂载时先摆好初始透明度，避免四帧全不透明叠一帧闪烁
                    if (speakingRef.current) el.style.opacity = key === 'neutral' ? '1' : '0';
                  } else faceImgRefs.current.delete(key);
                }}
                src={faceSrc[key]}
                alt={key === 'neutral' ? edition.name : ''}
                aria-hidden={key !== 'neutral'}
                draggable={false}
                onError={() => setImgFailed(true)}
                className={`eo-alive-face absolute inset-0 h-full w-full ${frameless ? 'object-contain' : 'object-cover'}`}
                // 说话时 opacity 只归每帧直写管（用户定版 2026-11-28：不许闪）：
                // 旧版 React 每次重渲染都把 opacity 刷回 face 值、与直写打架，
                // 语音界面频繁重渲染 → 帧被打回一帧再恢复，整脸闪烁。
                style={{ ...(speaking ? { transition: 'none' } : { opacity: face === key ? 1 : 0 }), ...(frameless ? {} : { transform: `scale(${edition.frameScale ?? 1.5})`, transformOrigin: `50% ${edition.frameOriginY ?? '6%'}` }) }}
              />
            ))}
            {/* 干活看电脑帧：与面对用户帧交叉淡化切换，不闪、不跳 */}
            {!frameless && (
              <img
                src={edition.activitySrcs.study}
                alt=""
                aria-hidden="true"
                draggable={false}
                onError={() => setImgFailed(true)}
                className="eo-alive-face absolute inset-0 h-full w-full object-cover"
                style={{ opacity: deskMode ? 1 : 0, transition: 'opacity 0.3s ease', transform: 'scale(1.28)', transformOrigin: '50% 8%' }}
              />
            )}
            </span>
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
