import React, { useEffect, useRef } from 'react';
import type { CompanionEdition, TeethMeshRig } from './companionEditions.ts';
import type { CompanionActivity, CompanionOutfitKey } from './companionLife.ts';
import type { VisemeState } from './visemeMotion.ts';
import type { LiveLipSyncFrame } from './webAudioLipSyncAnalyzer.ts';
import { OneLiveForm } from './OneLiveForm.tsx';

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
  // 无框模式：庭院散步/漫游/陪读时只显示活体形态本身，不带圆形头像框
  frameless?: boolean;
  behavior?: CompanionBehavior;
  // 真在干活（查资料/打开网页/工具执行中）：活体形态展环扫描 + 可视化小框联动
  working?: boolean;
  // 实时语音输出能量 0~1：说话时笔触随声波起伏——有声张、无声闭
  mouthLevel?: number;
  // 实时电平读取函数（优先于 mouthLevel）：每帧直读真实播放音频电平。
  // 返回 NaN 表示这条路径没有真实电平，活体形态内部用音节感合成电平兜底。
  mouthLevelSource?: () => number;
  // 逐音口型读取函数（活体形态为非人形笔触，不再逐音，保留接口兼容）
  visemeSource?: () => VisemeState | null;
  // Web Audio API 实时音频流分析源（保留接口兼容）
  lipSyncSource?: () => LiveLipSyncFrame | null;
  // 实时情绪与强度：驱动开心点头与朱砂核亮度
  emotion?: string;
  emotionIntensity?: number;
  // 用户实时说话能量（0~1）：聆听时笔触随用户声音微颤
  inputLevelSource?: () => number;
  // 用户实时语调情绪源（保留接口兼容）
  prosodyEmotionSource?: () => { emotion: string; intensity: number } | null;
  // 兼容旧调用：活体形态始终实时绘制，不再区分静态/活体两条路径
  livePortrait?: boolean;
  // 兼容旧调用（3D 口腔牙齿网格，活体形态不使用）
  teethRig?: TeethMeshRig;
}

// ONE AI 活体形态头像（Boss 2026-11-30 定版全换，旧卡通形态不再保留）：
// 白笔书法笔触凝成的活体、环心朱砂点为核，Canvas 实时逐帧绘制，
// 状态由真实事件驱动（呼吸/聆听电平/思考旋转/说话振幅/查资料展环/开心点头）。
// Boss 2026-12-01：旧伙伴名已删，界面只称 ONE AI；edition 仍在内部决定谷歌声音与主题色。
// 头像框保持安静稳定（单层圆圈清透玻璃），动的是框里的活体笔触本身。
export const CompanionAvatar: React.FC<CompanionAvatarProps> = ({
  edition,
  size = 40,
  phase = 'idle',
  activity = 'study',
  behavior = 'normal',
  working = false,
  mouthLevel,
  mouthLevelSource,
  emotion,
  emotionIntensity,
  inputLevelSource,
  frameless = false,
}) => {
  // 降耗（2026-11-29 手机发烫深查）：不在视口或页面隐藏时暂停逐帧绘制，
  // 恢复可见自动续跑；与全站头像同一口径。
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

  // 页面切回前台时若已暂停则由 OneLiveForm 的 rAF 守卫自动续跑；此处仅同步一次可见状态
  useEffect(() => {
    const onVisibility = () => {
      if (!avatarPaused()) avatarInViewRef.current = avatarInViewRef.current || true;
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const speaking = phase === 'speaking';
  const sleeping = activity === 'sleep' && !speaking;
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
              // 单层圆圈清透玻璃底：只留一层极淡中性描边和柔和投影，安静稳定。
              boxShadow: '0 0 0 2px var(--i2-glass-highlight), var(--i2-shadow-md), inset 0 0 0 1px var(--i2-border)',
              background: 'var(--i2-glass-bg-strong)',
            }
          : {}),
      }}
      aria-label="ONE AI"
      role="img"
    >
      {sleeping && !avatarPaused() && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-[10%] top-[8%] z-10 font-bold leading-none"
          style={{ color: edition.theme.text, fontSize: Math.round(size * 0.3), textShadow: '0 1px 4px rgba(255,255,255,0.75)' }}
        >
          Z
        </span>
      )}
      {frameless && behavior === 'dancing' && !sleeping && !avatarPaused() && (
        <>
          {[
            { note: '♪', left: '10%', bottom: '18%', scale: 0.3 },
            { note: '♫', left: '74%', bottom: '26%', scale: 0.36 },
            { note: '♩', left: '30%', bottom: '12%', scale: 0.26 },
            { note: '♪', left: '58%', bottom: '34%', scale: 0.3 },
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
      <OneLiveForm
        size={size}
        phase={phase}
        working={working}
        behavior={behavior}
        activity={activity}
        outputLevel={mouthLevel}
        outputLevelSource={mouthLevelSource}
        inputLevelSource={inputLevelSource}
        emotion={emotion}
        emotionIntensity={emotionIntensity}
        pausedSource={() => avatarPaused()}
        frameless={frameless}
      />
    </span>
  );
};
