import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CompanionEdition, TeethMeshRig } from './companionEditions.ts';
import type { CompanionActivity, CompanionOutfitKey } from './companionLife.ts';
import { createSyntheticLevelSource, levelToOpenness, mouthFrameWeights, smoothOpenness } from './mouthMotion.ts';
import { levelMouthParams, visemeFrameWeights, visemeMouthParams, type MouthParams, type VisemeFrameWeights, type VisemeState } from './visemeMotion.ts';
import { LivePortraitCanvas } from './LivePortraitCanvas.tsx';
import { faceEmotionParams, mapAnyEmotionToFace, NEUTRAL_FACE_PARAMS, type FaceEmotionParams } from './companionEmotions.ts';
import { createCompanionLipSyncSource } from './visemeSource.ts';
import type { LiveLipSyncFrame } from './webAudioLipSyncAnalyzer.ts';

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
  // 逐音口型读取函数（用户定版 2026-11-28）：实时系统一帧一帧算，念什么音/字
  // 就是什么口型。返回 null 表示当前没有逐音信息，退回电平开合驱动。
  visemeSource?: () => VisemeState | null;
  // Web Audio API 实时音频流口型分析源（2048点 FFT 共振峰 + AGC 电平）
  lipSyncSource?: () => LiveLipSyncFrame | null;
  // 实时情绪与强度：驱动面部微表情（笑眼、眉形、苹果肌、腮红、嘴角上扬、点头活力）
  emotion?: string;
  emotionIntensity?: number;
  // 用户实时说话能量（0~1）：聆听时随用户说话轻轻点头互动
  inputLevelSource?: () => number;
  // 用户实时语调情绪源（自动听出说话语气，驱动实时微表情，无需手动选择）
  prosodyEmotionSource?: () => { emotion: string; intensity: number } | null;
  // 强制启用实时活体人像引擎（AI 中心与语言中心实时对话始终保持活体微表情与实时口型，不退回静态贴纸）
  livePortrait?: boolean;
  // 3D 口腔牙齿网格与骨骼绑定配置（说话动画时清晰可见）
  teethRig?: TeethMeshRig;
}

type FaceFrame = 'neutral' | 'blink' | 'talk' | 'talkSmall' | 'talkWide' | 'talkRound' | 'talkFlat' | 'wave' | 'playful' | 'lookLeft' | 'lookRight' | 'lookUp';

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
  visemeSource,
  lipSyncSource,
  emotion,
  emotionIntensity,
  inputLevelSource,
  prosodyEmotionSource,
  livePortrait = false,
  teethRig,
}) => {
  const mouthLevelRef = useRef(0);
  mouthLevelRef.current = mouthLevel ?? 0;
  const mouthLevelSourceRef = useRef(mouthLevelSource);
  mouthLevelSourceRef.current = mouthLevelSource;
  const visemeSourceRef = useRef(visemeSource);
  visemeSourceRef.current = visemeSource;
  const defaultLipSyncRef = useRef<(() => LiveLipSyncFrame) | null>(null);
  if (!defaultLipSyncRef.current) {
    defaultLipSyncRef.current = createCompanionLipSyncSource();
  }
  const effectiveLipSyncSource = lipSyncSource ?? defaultLipSyncRef.current;
  // 分层回退路径的面部情绪参数（用户定版 2026-11-28）：画布路径有自己的
  // 情绪解析，小头像分层回退用同一份 emotion 输入驱动头部/眨眼/嘴宽微调，
  // 参数逐帧平滑跟上（~350ms），整脸一起自然过渡，不跳变、不闪。
  const emotionRef = useRef(emotion);
  emotionRef.current = emotion;
  const emotionIntensityRef = useRef(emotionIntensity);
  emotionIntensityRef.current = emotionIntensity;
  const emoParamsRef = useRef<FaceEmotionParams>({ ...NEUTRAL_FACE_PARAMS });
  const emoStepTsRef = useRef(0);
  const stepEmoParams = useCallback((ts: number) => {
    const last = emoStepTsRef.current;
    if (last === ts) return emoParamsRef.current;
    emoStepTsRef.current = ts;
    const dt = last ? Math.max(1, Math.min(100, ts - last)) : 16;
    const target = faceEmotionParams(mapAnyEmotionToFace(emotionRef.current), emotionIntensityRef.current ?? 0.8);
    const k = 1 - Math.exp(-dt / 350);
    const cur = emoParamsRef.current;
    (Object.keys(cur) as Array<keyof FaceEmotionParams>).forEach((key) => {
      cur[key] += (target[key] - cur[key]) * k;
    });
    return cur;
  }, []);
  // 说话口型帧的 DOM 直控（每帧改 opacity，不走 React 状态，避免跳变与重渲染）
  const faceImgRefs = useRef(new Map<FaceFrame, HTMLImageElement>());
  // 稳定 ref 回调（用户定版 2026-11-28：不许闪）：旧版内联 ref 每次渲染都
  // 卸载/重挂，语音界面一重渲染就把说话口型 opacity 重置成闭嘴，rAF 下一帧
  // 再写回——嘴部以渲染频率闪烁。稳定回调只在挂载/卸载时跑，不再重置。
  const setFaceImgRef = useCallback((el: HTMLImageElement | null) => {
    if (!el) return;
    const key = el.dataset.face as FaceFrame;
    faceImgRefs.current.set(key, el);
    return () => { faceImgRefs.current.delete(key); };
  }, []);
  // 头部小动作层（用户定版 2026-11-28）：空闲时头像可以像 Pip 一样稍微动一动——
  // 只动角色的头（小幅歪头/轻摆），框与容器本身不动、不跳、不闪。
  const headRef = useRef<HTMLSpanElement | null>(null);
  // 嘴部连续形变层（用户定版 2026-11-28 17:06）：大张帧只露嘴部一小块
  // （椭圆羽化遮罩），每帧按口型参数连续缩放，不再整帧叠加淡入淡出。
  const mouthLayerRef = useRef<HTMLImageElement | null>(null);
  // 降耗（2026-11-29 手机发烫深查）：AI 中心切走后本组件仍挂载（display:none），
  // 此前三条 rAF 循环照常空转算口型/头部；与 LivePortraitCanvas 同口径——不在
  // 视口或页面隐藏时跳过逐帧计算与 DOM 写入，恢复可见自动续跑，画面不变。
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const avatarInViewRef = useRef(true);
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => { avatarInViewRef.current = entries.some((e) => e.isIntersecting); },
      { threshold: 0.01 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const avatarPaused = () => document.hidden || !avatarInViewRef.current;
  const [imgFailed, setImgFailed] = useState(false);
  const [face, setFace] = useState<FaceFrame>('neutral');
  const [actFrame, setActFrame] = useState(0);
  useEffect(() => {
    setImgFailed(false);
  }, [edition.id]);
  const activeFaceRig = edition.faceRig;
  const activeEmotion = emotion;
  const activeEmotionIntensity = emotionIntensity;

  const speaking = phase === 'speaking';
  const speakingRef = useRef(speaking);
  speakingRef.current = speaking;
  const thinking = phase === 'thinking';
  const connecting = phase === 'connecting';
  const sleeping = !livePortrait && activity === 'sleep' && !speaking;
  const eating = !livePortrait && (activity === 'breakfast' || activity === 'lunch' || activity === 'dinner') && !speaking;
  const baseOutfit = outfitKey === undefined || outfitKey === 'base';
  // 有框头像统一保持当前固定卡通伙伴的实时活体形象
  const layered = !sleeping && !eating && (!frameless || livePortrait || baseOutfit || speaking);
  // 实时活体人像引擎（60fps 3D 网格形变 + 自动微表情 + 低延迟 3D Morph Target 实时口型）
  const useLivePortraitCanvas = !frameless && layered && !!activeFaceRig && (livePortrait || size >= 52);
  // 连续形变口型只走兜底路径
  const continuousMouth = !frameless && !useLivePortraitCanvas && !!edition.mouthBox;

  // 仅当真正触发搜索/查资料工具（working=true）且未开口说话时才短时转身看电脑；
  // 普通聊天、连接、思考、聆听、说话一律正面对着用户，绝不一直低头看电脑。
  const deskMode = !frameless && !speaking && !sleeping && !eating && !walking && Boolean(working);
  const hasLaptopPose = Boolean(edition.activitySrcs.study && edition.activitySrcs.study !== edition.faceSrcs.neutral);
  const showLaptopPose = deskMode && hasLaptopPose;
  // 单图固定伴侣（无多帧旧图）在兜底小尺寸时只渲染一张干净底图，绝不叠加多张 <img>
  const isSingleFrameEdition = edition.faceSrcs.talk === edition.faceSrcs.neutral;
  const behaviorActive = !sleeping && !eating && !speaking && phase !== 'listening'
    && (frameless ? behavior !== 'normal' && (behavior !== 'studying' || working) : showLaptopPose);

  useEffect(() => {
    if (!behaviorActive || behavior === 'studying') return;
    // 走路四步循环（左脚-并拢-右脚-并拢）像真人迈步；跳舞双帧
    const ms = behavior === 'walking' ? 220 : 380;
    const total = behavior === 'walking' ? 4 : 2;
    const t = window.setInterval(() => { if (!avatarPaused()) setActFrame((f) => (f + 1) % total); }, ms);
    return () => window.clearInterval(t);
  }, [behaviorActive, behavior]);

  const faceRef = useRef<FaceFrame>('neutral');
  faceRef.current = face;

  // 说话开始瞬间先摆好初始透明度（绘制前执行）：说话时 style 里不再带
  // opacity，React 会把旧 opacity 摘掉，十帧全不透明叠一帧（最上层是
  // lookUp 帧）——每次开口闪一下整脸。layout 阶段先写好，杜绝这一帧。
  useLayoutEffect(() => {
    if (!speaking) return;
    faceImgRefs.current.forEach((el, key) => {
      el.style.opacity = key === 'neutral' ? '1' : '0';
    });
    if (mouthLayerRef.current) {
      mouthLayerRef.current.style.opacity = '0';
      mouthLayerRef.current.style.transform = '';
    }
  }, [speaking]);

  // 帧图预解码：提前预加载侧身看电脑图，查资料转身时零闪烁秒切
  useEffect(() => {
    faceImgRefs.current.forEach((el) => { el.decode?.().catch(() => {}); });
    mouthLayerRef.current?.decode?.().catch(() => {});
    if (hasLaptopPose && typeof Image !== 'undefined') {
      const preload = new Image();
      preload.src = edition.activitySrcs.study;
      preload.decode?.().catch(() => {});
    }
  }, [edition.id, edition.activitySrcs.study, hasLaptopPose, layered]);

  // 分层表情状态机（LivePortraitCanvas 启用时由 60fps 引擎接管，避免双循环）
  useEffect(() => {
    if (!layered || useLivePortraitCanvas) return;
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
      const MOUTH_FRAMES: FaceFrame[] = ['neutral', 'talkSmall', 'talk', 'talkWide', 'talkRound', 'talkFlat'];
      const synthetic = createSyntheticLevelSource();
      let openness = 0;
      // 眨眼也走平滑权重（用户定版 2026-11-28：说话时只有嘴动、不许闪）：
      // 旧版眨眼是整脸硬切（四帧全 0、眨眼帧 1），说话中每几秒闪一下整脸；
      // 现在眨眼权重 ~70ms 淡入、~90ms 淡出，嘴帧按 (1-眨眼权重) 同步让位。
      let blinkTarget = 0;
      let blinkWeight = 0;
      let raf = 0;
      let pauseTimer = 0;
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
        writeOpacity('talkRound', 0);
        writeOpacity('talkFlat', 0);
        writeOpacity('blink', blinkWeight);
      };
      // 逐音口型（用户定版 2026-11-28）：有逐音信息时按口型帧权重驱动——
      // 圆唇/扁嘴/大张各走各的帧，权重逐帧平滑（~45ms），帧间不跳变；
      // 闭嘴底图锚定不变，只有嘴部在变，其余像素稳住。
      const visemeCur: VisemeFrameWeights = { talkSmall: 0, talk: 0, talkWide: 0, talkRound: 0, talkFlat: 0 };
      const applyViseme = (target: VisemeFrameWeights, dt: number) => {
        // 开快收慢（像真人）：张嘴跟上音节起音（30ms），闭嘴稍缓（60ms），
        // 避免口型比声音慢半拍、又不会在停顿处猛地合上显得机械
        const step = Math.max(1, Math.min(100, dt));
        const kUp = 1 - Math.exp(-step / 30);
        const kDown = 1 - Math.exp(-step / 60);
        const mouth = 1 - blinkWeight;
        (Object.keys(visemeCur) as Array<keyof VisemeFrameWeights>).forEach((key) => {
          const k = target[key] > visemeCur[key] ? kUp : kDown;
          visemeCur[key] += (target[key] - visemeCur[key]) * k;
          if (target[key] === 0 && visemeCur[key] < 0.01) visemeCur[key] = 0;
        });
        writeOpacity('neutral', 1);
        writeOpacity('talkSmall', visemeCur.talkSmall * mouth);
        writeOpacity('talk', visemeCur.talk * mouth);
        writeOpacity('talkWide', visemeCur.talkWide * mouth);
        writeOpacity('talkRound', visemeCur.talkRound * mouth);
        writeOpacity('talkFlat', visemeCur.talkFlat * mouth);
        writeOpacity('blink', blinkWeight);
      };
      // 连续形变口型（用户定版 2026-11-28 17:06：不要几张静态帧叠加淡入淡出，
      // 要按 Pip 的原理实时逐帧算）：底图永远是闭嘴常态脸，嘴部贴图（大张帧的
      // 嘴一小块，羽化遮罩）按逐帧口型参数连续缩放——纵向张合跟开合度走，
      // 横向宽窄跟口型走（圆唇收窄、扁嘴拉宽）。参数开快收慢平滑，无声归零
      // 淡出、只露常态脸本身的闭嘴；其余脸部像素一动不动，不闪。
      const mouthCur: MouthParams = { openness: 0, width: 1 };
      let lastMouthTransform = '';
      let lastMouthOpacity = -1;
      const applyMouthParams = (target: MouthParams, dt: number, ts: number) => {
        // 情绪修正（用户定版 2026-11-28）：开心嘴角更宽、生气收窄、难过开合收一点，
        // 嘴型逐帧对音不变，情绪只做连续微调
        const emo = stepEmoParams(ts);
        const tOpen = Math.max(0, Math.min(1, target.openness * emo.opennessMul));
        const tWidth = Math.max(0.5, Math.min(1.5, target.width + emo.mouthWidthAdd));
        const step = Math.max(1, Math.min(100, dt));
        const kUp = 1 - Math.exp(-step / 30);
        const kDown = 1 - Math.exp(-step / 60);
        const kW = 1 - Math.exp(-step / 45);
        mouthCur.openness += (tOpen - mouthCur.openness) * (tOpen > mouthCur.openness ? kUp : kDown);
        if (tOpen === 0 && mouthCur.openness < 0.01) mouthCur.openness = 0;
        mouthCur.width += (tWidth - mouthCur.width) * kW;
        writeOpacity('neutral', 1);
        writeOpacity('blink', blinkWeight);
        const el = mouthLayerRef.current;
        if (!el) return;
        const o = mouthCur.openness;
        // 可见度（2026-11-28 深查）：旧版 sy=0.1+0.9o 在小开合时把嘴贴图压到
        // 两成高、透明度又慢爬，小头像上几乎看不出动。抬高下限并放大开合，
        // 小音节也看得出张嘴，大音节张满；无声仍归零只露常态闭嘴。
        const oVis = Math.min(1, o * 1.2);
        const sy = 0.32 + 0.68 * oVis;
        const tr = `scale(${mouthCur.width.toFixed(3)}, ${sy.toFixed(3)})`;
        if (tr !== lastMouthTransform) { lastMouthTransform = tr; el.style.transform = tr; }
        const op = Math.round(Math.max(0, Math.min(1, (o - 0.02) / 0.08)) * (1 - blinkWeight) * 1000) / 1000;
        if (Math.abs(op - lastMouthOpacity) >= 0.003) { lastMouthOpacity = op; el.style.opacity = String(op); }
      };
      const frame = (ts: number) => {
        if (!alive) return;
        // 降耗：暂停（切后台/不在视口）时改 200ms 慢轮询，不再逐帧空转 rAF
        if (avatarPaused()) { lastTs = 0; pauseTimer = window.setTimeout(() => { raf = window.requestAnimationFrame(frame); }, 200); return; }
        // 降耗（Boss 2026-11-29 手机发烫）：说话口型封顶 ~60fps，120Hz 屏不跑满；
        // dt 按真绘制帧间隔算，平滑时间语义不变，口型不降档
        if (lastTs && ts - lastTs < 15) {
          raf = window.requestAnimationFrame(frame);
          return;
        }
        const dt = lastTs ? ts - lastTs : 16;
        lastTs = ts;
        // 逐音口型优先：朗读按文字时间轴逐字对、实时语音按频谱逐音判
        const vs = visemeSourceRef.current?.() ?? null;
        if (vs) {
          const bTauV = blinkTarget > blinkWeight ? 70 : 90;
          blinkWeight += (blinkTarget - blinkWeight) * (1 - Math.exp(-Math.max(1, Math.min(100, dt)) / bTauV));
          if (blinkTarget === 0 && blinkWeight < 0.01) blinkWeight = 0;
          if (continuousMouth) applyMouthParams(visemeMouthParams(vs), dt, ts);
          else {
            const weights = visemeFrameWeights(vs);
            const emoMul = stepEmoParams(ts).opennessMul;
            if (emoMul !== 1) {
              (['talkSmall', 'talk', 'talkWide', 'talkRound', 'talkFlat'] as const).forEach((f) => { weights[f] *= emoMul; });
            }
            applyViseme(weights, dt);
          }
          raf = window.requestAnimationFrame(frame);
          return;
        }
        const src = mouthLevelSourceRef.current;
        const rawLevel = src ? src() : mouthLevel !== undefined ? mouthLevelRef.current : NaN;
        // NaN = 这条路径没有真实电平（如陪练兜底朗读）：用音节感合成电平，照样连续动
        const level = Number.isNaN(rawLevel) ? synthetic(ts) : rawLevel;
        openness = smoothOpenness(openness, levelToOpenness(level), dt);
        const bTau = blinkTarget > blinkWeight ? 70 : 90;
        blinkWeight += (blinkTarget - blinkWeight) * (1 - Math.exp(-Math.max(1, Math.min(100, dt)) / bTau));
        if (blinkTarget === 0 && blinkWeight < 0.01) blinkWeight = 0;
        if (continuousMouth) applyMouthParams(levelMouthParams(levelToOpenness(level)), dt, ts);
        else applyMouth(mouthFrameWeights(Math.min(1, openness * stepEmoParams(ts).opennessMul)));
        raf = window.requestAnimationFrame(frame);
      };
      raf = window.requestAnimationFrame(frame);
      const speakBlink = () => {
        // 眨眼频率随情绪：开心/生气眨得勤，难过/专注眨得慢
        const mul = Math.max(0.4, Math.min(2, emoParamsRef.current.blinkMul));
        later(() => {
          blinkTarget = 1;
          later(() => { blinkTarget = 0; }, 160);
          speakBlink();
        }, Math.max(1800, rand(3600, 7200) / mul));
      };
      speakBlink();
      return () => {
        alive = false;
        window.cancelAnimationFrame(raf);
        window.clearTimeout(pauseTimer);
        timers.forEach((id) => window.clearTimeout(id));
        // 退出说话：把直写的 opacity 复位成闭嘴常态，避免残留半透明帧
        writeOpacity('neutral', 1);
        writeOpacity('talkSmall', 0);
        writeOpacity('talk', 0);
        writeOpacity('talkWide', 0);
        writeOpacity('talkRound', 0);
        writeOpacity('talkFlat', 0);
        writeOpacity('blink', 0);
        if (mouthLayerRef.current) {
          mouthLayerRef.current.style.opacity = '0';
          mouthLayerRef.current.style.transform = '';
        }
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
        const mul = Math.max(0.4, Math.min(2, emoParamsRef.current.blinkMul));
        later(() => {
          if (faceRef.current === 'neutral') {
            blinkOnce(() => {
              if (Math.random() < 0.12) {
                later(() => { if (faceRef.current === 'neutral') blinkOnce(); }, 130);
              }
            });
          }
          blinkLoop();
        }, Math.max(1800, rand(3600, 7200) / mul));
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
  }, [layered, useLivePortraitCanvas, speaking, edition.id, frameless, continuousMouth, mouthLevel !== undefined, mouthLevelSource !== undefined]);

  // 头部小动作（LivePortraitCanvas 启用时由 2.5D 实时人像网格接管，避免双 rAF）
  useEffect(() => {
    if (!layered || sleeping || useLivePortraitCanvas) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    let pauseTimer = 0;
    let alive = true;
    const t0 = performance.now();
    const phaseA = Math.random() * Math.PI * 2;
    const phaseB = Math.random() * Math.PI * 2;
    let lastRot = 0;
    let lastTy = 0;
    let lastDrawTs = 0;
    const frame = (ts: number) => {
      if (!alive) return;
      // 降耗：暂停时改 200ms 慢轮询，不逐帧空转 rAF
      if (avatarPaused()) { pauseTimer = window.setTimeout(() => { raf = window.requestAnimationFrame(frame); }, 200); return; }
      // 降耗：头部小动作说话 ~60fps / 空闲 ~25fps（慢正弦摆动，时间基计算跳帧无感）
      const minInterval = speaking ? 15 : 40;
      if (lastDrawTs && ts - lastDrawTs < minInterval) {
        raf = window.requestAnimationFrame(frame);
        return;
      }
      lastDrawTs = ts;
      const el = headRef.current;
      if (el) {
        const t = (ts - t0) / 1000;
        // 前 1.5 秒渐入，避免挂载瞬间头跳一下
        const ramp = Math.min(1, t / 1.5);
        // 面部情绪驱动头部（用户定版 2026-11-28）：说话时头也要自然地动、
        // 跟嘴协调，不能只有嘴在动；高兴点头、撒娇/好奇歪头、生气间歇摇头、
        // 难过垂头。说话幅度从 0.45 抬到 0.8 再叠说话点头，明显看得出在动。
        const emo = stepEmoParams(ts);
        const amp = (deskMode ? 0 : speaking ? 0.8 : 1) * emo.headAmp * ramp;
        let rot = (Math.sin(t * 0.55 + phaseA) * 1.5 + Math.sin(t * 0.23 + phaseB) * 0.6) * amp;
        let ty = Math.sin(t * 0.42 + phaseB) * 0.7 * amp;
        if (!deskMode) {
          if (speaking) ty += Math.sin(t * 2.1 + phaseA) * 0.35 * (0.5 + emo.nod) * ramp;
          else ty += Math.sin(t * 0.8 + phaseA) * 0.2 * emo.nod * ramp;
          rot += Math.sin(t * 0.5 + phaseB) * 1.8 * emo.tilt * ramp;
          const burst = Math.sin(t * 0.7 + phaseA * 1.3);
          if (emo.shake > 0.02 && burst > 0.55) {
            rot += Math.sin(t * 13) * 0.6 * emo.shake * ((burst - 0.55) / 0.45) * ramp;
          }
          ty += emo.droop * 0.9 * ramp;
        }
        // 量化写入：变化太小时不重写 transform，避免缩放图每帧重采样发虚/闪
        if (Math.abs(rot - lastRot) > 0.02 || Math.abs(ty - lastTy) > 0.02) {
          lastRot = rot;
          lastTy = ty;
          el.style.transform = `rotate(${rot.toFixed(3)}deg) translateY(${ty.toFixed(3)}%)`;
        }
      }
      raf = window.requestAnimationFrame(frame);
    };
    raf = window.requestAnimationFrame(frame);
    return () => {
      alive = false;
      window.cancelAnimationFrame(raf);
      window.clearTimeout(pauseTimer);
      if (headRef.current) headRef.current.style.transform = '';
    };
  }, [layered, useLivePortraitCanvas, sleeping, speaking, deskMode, edition.id]);

  // 不说话时的微笑（用户定版 2026-11-28，分层回退路径）：高兴/撒娇/俏皮时
  // 脸上要有微笑——嘴部贴图压扁加宽成微笑弧度、平滑淡入，情绪退了淡出；
  // 说话时由口型循环接管，画布路径由 LivePortraitCanvas 自己处理。
  useEffect(() => {
    if (!layered || !continuousMouth || speaking || sleeping || useLivePortraitCanvas) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    let pauseTimer = 0;
    let alive = true;
    let lastTs = 0;
    let cur = 0;
    let lastTr = '';
    let lastOp = -1;
    const frame = (ts: number) => {
      if (!alive) return;
      // 降耗：暂停时改 200ms 慢轮询，不逐帧空转 rAF
      if (avatarPaused()) { lastTs = 0; pauseTimer = window.setTimeout(() => { raf = window.requestAnimationFrame(frame); }, 200); return; }
      // 降耗：空闲微笑 ~20fps 足够（300ms 平滑时间常数，dt 按真绘制帧算）
      if (lastTs && ts - lastTs < 50) {
        raf = window.requestAnimationFrame(frame);
        return;
      }
      const dt = lastTs ? Math.max(1, Math.min(100, ts - lastTs)) : 16;
      lastTs = ts;
      const emo = stepEmoParams(ts);
      cur += (emo.smile - cur) * (1 - Math.exp(-dt / 300));
      const el = mouthLayerRef.current;
      if (el) {
        const blinkDim = faceRef.current === 'blink' ? 0.3 : 1;
        const op = Math.round(0.9 * cur * blinkDim * 1000) / 1000;
        const tr = `scale(${(1 + 0.14 * cur).toFixed(3)}, 0.300)`;
        if (tr !== lastTr) { lastTr = tr; el.style.transform = tr; }
        if (Math.abs(op - lastOp) >= 0.003) { lastOp = op; el.style.opacity = String(op); }
      }
      raf = window.requestAnimationFrame(frame);
    };
    raf = window.requestAnimationFrame(frame);
    return () => {
      alive = false;
      window.cancelAnimationFrame(raf);
      window.clearTimeout(pauseTimer);
      if (mouthLayerRef.current) {
        mouthLayerRef.current.style.opacity = '0';
        mouthLayerRef.current.style.transform = '';
      }
    };
  }, [layered, continuousMouth, speaking, sleeping, useLivePortraitCanvas, edition.id]);

  // 整图动画一律去掉（用户定版 2026-11-28）：有框无框都安静稳定，
  // 走路/跳舞只靠人物帧交替，眨眼/口型/目光照常，不再叠加晃动/弹跳/呼吸缩放。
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
    talkRound: edition.faceSrcs.talkRound || edition.faceSrcs.talk,
    talkFlat: edition.faceSrcs.talkFlat || edition.faceSrcs.talk,
    wave: edition.faceSrcs.wave,
    playful: edition.avatarSrc,
    lookLeft: edition.faceSrcs.lookLeft,
    lookRight: edition.faceSrcs.lookRight,
    lookUp: edition.faceSrcs.lookUp,
  };

  const showCircularFrame = !frameless;

  return (
    <span
      ref={rootRef}
      className={`relative inline-flex shrink-0 items-center justify-center ${showCircularFrame ? 'overflow-hidden rounded-full' : ''}`}
      style={{
        width: size,
        height: size,
        ...(showCircularFrame
          ? {
              // 单层圆圈清透玻璃底（Quiet Heritage 外壳改造）：不要彩色状态圈、不要渐变，
              // 只留一层极淡中性描边和柔和投影，安静稳定。
              boxShadow: '0 0 0 2px var(--i2-glass-highlight), var(--i2-shadow-md), inset 0 0 0 1px var(--i2-border)',
              background: 'var(--i2-glass-bg-strong)',
            }
          : {}),
      }}
      aria-label={edition.name}
      role="img"
    >
      {/* 干净单层渲染：绝不叠多张图导致重影。头像框静止定版（第 3 批）：看电脑形态
          不再有 scale 脉冲/位移呼吸，框安静不动，动的是角色本身（眨眼/口型/头部小动作）。 */}
      <style>{`
        .eo-alive-face { transition: opacity 0.18s ease; }
        .eo-laptop-pose {
          animation: none;
          transform: scale(1.08);
          transform-origin: 54% 48%;
        }
      `}</style>
      {/* 思考状态不再套第二层圈（只要一层白圆圈） */}
      {sleeping && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-[10%] top-[8%] z-10 font-bold leading-none"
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
              className="pointer-events-none absolute z-10 font-bold leading-none"
              style={{
                left: n.left,
                bottom: n.bottom,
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
      <span className="relative block h-full w-full">
      {!imgFailed ? (
        showLaptopPose ? (
          useLivePortraitCanvas && activeFaceRig ? (
            /* 干活形态：侧身看电脑图走活体画布，手在键盘上自然打字、头随节奏轻动，
               整个人连贯活着（用户 2026-11-28 20:57 定版），不再是静止图片 */
            <span className="relative block h-full w-full bg-[var(--i2-glass-bg-strong)]">
              <LivePortraitCanvas
                edition={edition}
                faceRig={activeFaceRig}
                size={size}
                phase={phase}
                speaking={false}
                deskMode={true}
                typing={true}
                emotion={activeEmotion}
                emotionIntensity={activeEmotionIntensity}
                imageSrcOverride={edition.activitySrcs.study}
                blinkSrcOverride={null}
                frameScaleOverride={1}
                frameOriginYOverride="50%"
                onError={() => setImgFailed(true)}
              />
            </span>
          ) : (
            /* 小尺寸兜底：一张干净的侧身看电脑图，绝不与正面图叠影 */
            <span className="relative block h-full w-full overflow-hidden bg-[var(--i2-glass-bg-strong)]">
              <img
                src={edition.activitySrcs.study}
                alt={edition.name}
                draggable={false}
                onError={() => setImgFailed(true)}
                className="eo-laptop-pose absolute inset-0 h-full w-full object-cover"
              />
            </span>
          )
        ) : behaviorActive && frameless ? (
          <span className="relative block h-full w-full">
            {activityFrames.map((src, i) => (
              <img
                key={i}
                src={src}
                alt={i === 0 ? edition.name : ''}
                aria-hidden={i !== 0}
                draggable={false}
                onError={() => setImgFailed(true)}
                className="eo-alive-face absolute inset-0 h-full w-full object-contain"
                style={{ opacity: actFrame === i ? 1 : 0 }}
              />
            ))}
          </span>
        ) : useLivePortraitCanvas && activeFaceRig ? (
          /* 正面聊天/聆听/说话：单一 3D 活体画布，零多图叠加 */
          <span className="relative block h-full w-full bg-[var(--i2-glass-bg-strong)]">
            <LivePortraitCanvas
              edition={edition}
              faceRig={activeFaceRig}
              size={size}
              phase={phase}
              speaking={speaking}
              deskMode={false}
              emotion={activeEmotion}
              emotionIntensity={activeEmotionIntensity}
              mouthLevel={mouthLevel}
              mouthLevelSource={mouthLevelSource}
              visemeSource={visemeSource}
              lipSyncSource={effectiveLipSyncSource}
              inputLevelSource={inputLevelSource}
              prosodyEmotionSource={prosodyEmotionSource}
              teethRig={teethRig ?? activeFaceRig.teethRig}
              onError={() => setImgFailed(true)}
            />
          </span>
        ) : layered && !isSingleFrameEdition ? (
          <span className="relative block h-full w-full">
            <span ref={headRef} className="relative block h-full w-full" style={{ transformOrigin: '50% 72%', willChange: 'transform' }}>
            {(Object.keys(faceSrc) as FaceFrame[])
              .filter((key) => !continuousMouth || !key.startsWith('talk'))
              .map((key) => (
              <img
                key={key}
                ref={setFaceImgRef}
                data-face={key}
                src={faceSrc[key]}
                alt={key === 'neutral' ? edition.name : ''}
                aria-hidden={key !== 'neutral'}
                draggable={false}
                onError={() => setImgFailed(true)}
                className={`eo-alive-face absolute inset-0 h-full w-full ${frameless ? 'object-contain' : 'object-cover'}`}
                style={{ ...(speaking ? { transition: 'none' } : { opacity: face === key ? 1 : 0 }), ...(frameless ? {} : { transform: `scale(${edition.frameScale ?? 1.5})`, transformOrigin: `50% ${edition.frameOriginY ?? '6%'}` }) }}
              />
            ))}
            {continuousMouth && edition.mouthBox && (
              <span
                aria-hidden="true"
                className="absolute inset-0 block"
                style={{ transform: `scale(${edition.frameScale ?? 1.5})`, transformOrigin: `50% ${edition.frameOriginY ?? '6%'}` }}
              >
                <img
                  ref={mouthLayerRef}
                  src={edition.faceSrcs.talkWide || edition.faceSrcs.talk}
                  alt=""
                  draggable={false}
                  onError={() => setImgFailed(true)}
                  className="absolute inset-0 h-full w-full object-cover"
                  style={{
                    opacity: 0,
                    transformOrigin: `${edition.mouthBox.cx}% ${edition.mouthBox.cy}%`,
                    maskImage: `radial-gradient(ellipse ${edition.mouthBox.rx}% ${edition.mouthBox.ry}% at ${edition.mouthBox.cx}% ${edition.mouthBox.cy}%, black 55%, transparent 78%)`,
                    WebkitMaskImage: `radial-gradient(ellipse ${edition.mouthBox.rx}% ${edition.mouthBox.ry}% at ${edition.mouthBox.cx}% ${edition.mouthBox.cy}%, black 55%, transparent 78%)`,
                    willChange: 'transform, opacity',
                  }}
                />
              </span>
            )}
            </span>
          </span>
        ) : (
          /* 小尺寸/单帧头像：严格只渲染一张干净图片，绝不叠加 */
          <img
            key={imgSrc.slice(0, 64)}
            src={imgSrc}
            alt={edition.name}
            draggable={false}
            onError={() => setImgFailed(true)}
            className={`h-full w-full ${frameless ? 'object-contain' : 'object-cover'}`}
            style={frameless ? undefined : { transform: `scale(${edition.frameScale ?? 1.38})`, transformOrigin: `50% ${edition.frameOriginY ?? '26%'}` }}
          />
        )
      ) : (
        <span
          aria-hidden="true"
          className="font-bold leading-none"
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
