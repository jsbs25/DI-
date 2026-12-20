import type {
  Room,
  ConnectionState,
  RemoteParticipant,
  RemoteTrack,
  RemoteTrackPublication,
  Participant,
  LocalTrack,
} from 'livekit-client';

// 首屏降载（2026-11-29 前端性能深查）：livekit-client 约 540KB，此前经
// GlobalMessenger→本文件静态导入被 Vite 预加载到每个访客的首屏；改为通话
// 真正建立时才动态加载，首页不再下载通话库。类型仍静态引用（编译期擦除，
// 不产生运行时 chunk）。Track.Source / ConnectionState 是字符串枚举，连接
// 建立后的同步路径直接用字面量（与枚举值一致），不为读枚举提前加载整库。
type LiveKitModule = typeof import('livekit-client');
let liveKitModulePromise: Promise<LiveKitModule> | null = null;
function loadLiveKit(): Promise<LiveKitModule> {
  if (!liveKitModulePromise) liveKitModulePromise = import('livekit-client');
  return liveKitModulePromise;
}

// Krisp 前端降噪（2026-12-03 通话清晰度升级）：LiveKit Cloud 免费包含的 NC 模型，
// 在浏览器里对麦克风轨做 AI 降噪（风扇/街道/音乐等环境噪），比浏览器自带
// noiseSuppression 强一档；模型运行时从 LiveKit 下载，不进首屏包、不需要任何钥匙。
// Safari < 17.4 等不支持的浏览器自动跳过，继续用浏览器自带降噪，不影响通话。
let krispModulePromise: Promise<any> | null = null;
const krispAttachedTracks = new WeakSet<object>();
async function attachKrispNoiseFilter(track: any): Promise<void> {
  try {
    if (!track || typeof track.setProcessor !== 'function' || krispAttachedTracks.has(track)) return;
    if (!krispModulePromise) krispModulePromise = import('@livekit/krisp-noise-filter');
    const mod: any = await krispModulePromise;
    if (typeof mod.isKrispNoiseFilterSupported === 'function' && !mod.isKrispNoiseFilterSupported()) return;
    const processor = mod.KrispNoiseFilter();
    await track.setProcessor(processor);
    try { await processor.setEnabled?.(true); } catch {}
    krispAttachedTracks.add(track);
  } catch {
    // Krisp 加载/挂载失败（模型下载被挡、浏览器不支持等）：静默回落浏览器自带降噪
  }
}
const LK_SOURCE = { Microphone: 'microphone', Camera: 'camera', ScreenShare: 'screen_share' } as const;

export type CallMediaPhase = 'idle' | 'acquiring' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'failed' | 'blocked';
export type CallVideoQuality = 'uhd4k' | 'uhd2k' | 'hd1080' | 'hd720' | 'sd480';
export type CallClarityMode = 'clarity' | 'balanced';

export interface VideoQualityPresetConfig {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
  fps: number;
  maxBitrate: number;
  sdpMinKbps: number;
  sdpStartKbps: number;
  sdpMaxKbps: number;
  label: string;
  shortLabel: string;
}

export const VIDEO_QUALITY_PRESETS: Record<CallVideoQuality, VideoQualityPresetConfig> = {
  // 4K 顶档（2026-12-01 用户定版：通话画质拉满、目标 4K）。
  // 诚实边界：真 4K 受手机摄像头、浏览器采集上限、网络带宽、LiveKit 免费额度限制；
  // 采集用 ideal 约束 + 阶梯回退，拿不到 4K 时自动降到设备能给的最高档，不虚报。
  uhd4k: {
    width: 3840,
    height: 2160,
    minWidth: 1920,
    minHeight: 1080,
    fps: 30,
    maxBitrate: 10_000_000,
    sdpMinKbps: 600,
    sdpStartKbps: 1500,
    sdpMaxKbps: 11000,
    label: '4K 至臻超清',
    shortLabel: '4K 2160p',
  },
  uhd2k: {
    width: 2560,
    height: 1440,
    minWidth: 1280,
    minHeight: 720,
    fps: 30,
    maxBitrate: 6_000_000,
    sdpMinKbps: 450,
    sdpStartKbps: 1200,
    sdpMaxKbps: 6500,
    label: '2K 至臻超清',
    shortLabel: '2K 1440p',
  },
  hd1080: {
    width: 1920,
    height: 1080,
    minWidth: 640,
    minHeight: 360,
    fps: 30,
    maxBitrate: 3_500_000,
    sdpMinKbps: 250,
    sdpStartKbps: 900,
    sdpMaxKbps: 3800,
    label: '1080p 全高清',
    shortLabel: '1080p HD',
  },
  hd720: {
    width: 1280,
    height: 720,
    minWidth: 480,
    minHeight: 360,
    fps: 30,
    maxBitrate: 1_650_000,
    sdpMinKbps: 180,
    sdpStartKbps: 600,
    sdpMaxKbps: 1800,
    label: '720p 流畅高清',
    shortLabel: '720p 流畅',
  },
  sd480: {
    width: 854,
    height: 480,
    minWidth: 320,
    minHeight: 240,
    fps: 24,
    maxBitrate: 750_000,
    sdpMinKbps: 120,
    sdpStartKbps: 300,
    sdpMaxKbps: 850,
    label: '480p 极速省流',
    shortLabel: '480p 极速',
  },
};

// v4（2026-12-03 通话质量修复）：默认档从 4K 降为 720p 自适应起步，旧 key 里存的
// 4K 默认值一并作废，避免老用户继续被 4K 高码率拖卡；手动选档仍可再选高档。
const PREF_QUALITY_KEY = 'earth_one_call_video_quality_v4';
const PREF_FPS_KEY = 'earth_one_call_fps';
const PREF_CLARITY_KEY = 'earth_one_call_clarity_mode_v2';

export function getPreferredVideoQuality(): CallVideoQuality {
  try {
    const raw = localStorage.getItem(PREF_QUALITY_KEY) as CallVideoQuality | null;
    if (raw && raw in VIDEO_QUALITY_PRESETS) return raw;
  } catch {}
  // 默认 720p 自适应起步（2026-12-03 通话质量修复，取代 2026-12-01 的 4K 默认）：
  // 手机网络下 4K/10Mbps 默认档是卡顿与杂音的主因（视频抢带宽、五层编码压 CPU）。
  // 720p 起步 + simulcast 分层 + adaptiveStream 按元素尺寸/带宽自动升降层，
  // 好网络自动升到 1080p 层，弱网自动降层保流畅；高档仍可在通话设置里手动选。
  return 'hd720';
}

export function setPreferredVideoQuality(q: CallVideoQuality): void {
  try {
    if (q in VIDEO_QUALITY_PRESETS) localStorage.setItem(PREF_QUALITY_KEY, q);
  } catch {}
}

export function getPreferredCallFps(): 30 | 60 {
  try {
    const raw = localStorage.getItem(PREF_FPS_KEY);
    if (raw === '60') return 60;
  } catch {}
  return 30;
}

export function setPreferredCallFps(fps: 30 | 60): void {
  try {
    localStorage.setItem(PREF_FPS_KEY, String(fps));
  } catch {}
}

export function getPreferredClarityMode(): CallClarityMode {
  try {
    const raw = localStorage.getItem(PREF_CLARITY_KEY);
    if (raw === 'balanced' || raw === 'clarity') return raw;
  } catch {}
  return 'balanced';
}

export function setPreferredClarityMode(mode: CallClarityMode): void {
  try {
    localStorage.setItem(PREF_CLARITY_KEY, mode);
  } catch {}
}

function buildHdAudioConstraints(deviceId?: string): MediaTrackConstraints {
  const constraints: MediaTrackConstraints = {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 16 },
    channelCount: { ideal: 1 },
  };
  // voiceIsolation：Chrome 桌面端更强的语音隔离降噪（治通话杂音），不支持的浏览器自动忽略
  (constraints as any).voiceIsolation = true;
  return constraints;
}

/**
 * 采集后校验回声消除/降噪/自动增益是否真的生效（部分浏览器/设备会静默忽略约束，
 * 表面开了、实际没开 → 通话杂音重）。没生效的用 applyConstraints 重申一次。
 * 返回实际生效值摘要，供诊断展示。
 */
function verifyAndRepairAudioTrack(track: MediaStreamTrack | null): { echoCancellation?: boolean; noiseSuppression?: boolean; autoGainControl?: boolean; sampleRate?: number } | null {
  if (!track || typeof track.getSettings !== 'function') return null;
  try {
    const s: any = track.getSettings();
    const needsRepair = s.echoCancellation === false || s.noiseSuppression === false || s.autoGainControl === false;
    if (needsRepair && typeof track.applyConstraints === 'function') {
      void track.applyConstraints(buildHdAudioConstraints(typeof s.deviceId === 'string' ? s.deviceId : undefined)).catch(() => {});
    }
    return {
      echoCancellation: typeof s.echoCancellation === 'boolean' ? s.echoCancellation : undefined,
      noiseSuppression: typeof s.noiseSuppression === 'boolean' ? s.noiseSuppression : undefined,
      autoGainControl: typeof s.autoGainControl === 'boolean' ? s.autoGainControl : undefined,
      sampleRate: typeof s.sampleRate === 'number' ? s.sampleRate : undefined,
    };
  } catch {
    return null;
  }
}

/** 弱网时把接收端抖动缓冲调大（200–300ms），减少断续/杂音感；正常时恢复默认（null）。 */
function applyJitterBufferTarget(receiver: any, weakNetwork: boolean) {
  if (!receiver || !('jitterBufferTarget' in receiver)) return;
  try {
    const target = weakNetwork ? 250 : null;
    if (receiver.jitterBufferTarget !== target) receiver.jitterBufferTarget = target;
  } catch {}
}

function buildHdVideoConstraints(
  facingMode: 'user' | 'environment',
  quality: CallVideoQuality,
  targetFps: 30 | 60 = 30,
  deviceId?: string,
  strictMin = true
): MediaTrackConstraints {
  const p = VIDEO_QUALITY_PRESETS[quality] || VIDEO_QUALITY_PRESETS.hd720;
  const effectiveFps = quality === 'sd480' ? 24 : Math.max(p.fps, targetFps);
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode }),
    width: strictMin ? { ideal: p.width, min: p.minWidth } : { ideal: p.width },
    height: strictMin ? { ideal: p.height, min: p.minHeight } : { ideal: p.height },
    frameRate: { ideal: effectiveFps, min: 15 },
  };
}

function applyVideoTrackDetailHint(track: MediaStreamTrack | null, hint: 'detail' | 'motion' = 'motion') {
  if (!track) return;
  try {
    if ('contentHint' in track) {
      (track as any).contentHint = hint;
    }
  } catch {}
}

function applyAudioTrackSpeechHint(track: MediaStreamTrack | null) {
  if (!track) return;
  try {
    if ('contentHint' in track) {
      (track as any).contentHint = 'speech';
    }
  } catch {}
}

function enhanceSdpForHdCalls(sdp: string | undefined, quality: CallVideoQuality): string | undefined {
  if (!sdp) return sdp;
  const p = VIDEO_QUALITY_PRESETS[quality] || VIDEO_QUALITY_PRESETS.hd720;
  const lines = sdp.split('\r\n');
  let section: 'none' | 'audio' | 'video' = 'none';
  let opusPt: string | null = null;
  const videoPts = new Set<string>();
  const ptCodecMap = new Map<string, string>();
  const aptMap = new Map<string, string>(); // apt -> rtx pt

  for (const line of lines) {
    if (line.startsWith('m=audio')) section = 'audio';
    else if (line.startsWith('m=video')) section = 'video';
    else if (line.startsWith('m=')) section = 'none';
    else if (section === 'audio' && line.startsWith('a=rtpmap:') && /opus\/48000/i.test(line)) {
      opusPt = line.slice(9).split(' ')[0];
    } else if (section === 'video' && line.startsWith('a=rtpmap:')) {
      const rest = line.slice(9);
      const sp = rest.indexOf(' ');
      if (sp > 0) {
        const pt = rest.slice(0, sp);
        const codec = rest.slice(sp + 1).toLowerCase();
        ptCodecMap.set(pt, codec);
        if (/^(vp8|vp9|h264|av1)\/90000/.test(codec)) {
          videoPts.add(pt);
        }
      }
    } else if (section === 'video' && line.startsWith('a=fmtp:')) {
      const m = /a=fmtp:(\d+)\s+.*apt=(\d+)/i.exec(line);
      if (m) aptMap.set(m[2], m[1]);
    }
  }

  // Prioritize hardware-accelerated H.264 and low-CPU VP8 over software-heavy VP9/AV1
  const codecRank = (codec = ''): number => {
    if (codec.startsWith('h264/')) return 1;
    if (codec.startsWith('vp8/')) return 2;
    if (codec.startsWith('vp9/')) return 3;
    if (codec.startsWith('av1/')) return 4;
    return 5;
  };

  const out: string[] = [];
  section = 'none';
  let addedVideoBw = false;
  const seenVideoFmtp = new Set<string>();

  for (let idx = 0; idx < lines.length; idx++) {
    let line = lines[idx];
    if (line.startsWith('m=audio')) {
      section = 'audio';
      out.push(line);
      continue;
    }
    if (line.startsWith('m=video ')) {
      section = 'video';
      addedVideoBw = false;
      const parts = line.split(' ');
      if (parts.length > 3) {
        const header = parts.slice(0, 3);
        const pts = parts.slice(3);
        const mediaPts = pts.filter((pt) => videoPts.has(pt));
        const otherPts = pts.filter((pt) => !videoPts.has(pt));
        mediaPts.sort((a, b) => codecRank(ptCodecMap.get(a)) - codecRank(ptCodecMap.get(b)));
        const orderedPts: string[] = [];
        const pushed = new Set<string>();
        for (const pt of mediaPts) {
          if (!pushed.has(pt)) {
            orderedPts.push(pt);
            pushed.add(pt);
          }
          const rtxPt = aptMap.get(pt);
          if (rtxPt && otherPts.includes(rtxPt) && !pushed.has(rtxPt)) {
            orderedPts.push(rtxPt);
            pushed.add(rtxPt);
          }
        }
        for (const pt of otherPts) {
          if (!pushed.has(pt)) {
            orderedPts.push(pt);
            pushed.add(pt);
          }
        }
        line = [...header, ...orderedPts].join(' ');
      }
      out.push(line);
      continue;
    }
    if (line.startsWith('m=')) {
      section = 'none';
      out.push(line);
      continue;
    }
    if (section === 'video' && line.startsWith('c=IN ') && !addedVideoBw) {
      out.push(line);
      out.push(`b=AS:${p.sdpMaxKbps}`);
      out.push(`b=TIAS:${p.sdpMaxKbps * 1000}`);
      addedVideoBw = true;
      continue;
    }
    if (section === 'video' && (line.startsWith('b=AS:') || line.startsWith('b=TIAS:'))) {
      if (!addedVideoBw) {
        addedVideoBw = true;
        out.push(`b=AS:${p.sdpMaxKbps}`);
        out.push(`b=TIAS:${p.sdpMaxKbps * 1000}`);
      }
      continue;
    }
    if (section === 'audio' && opusPt && line.startsWith(`a=fmtp:${opusPt} `)) {
      // Crystal-clear voice Opus with In-Band FEC packet-loss recovery & DTX bandwidth saving
      if (!/maxaveragebitrate=/i.test(line)) line += ';maxaveragebitrate=64000';
      if (!/useinbandfec=/i.test(line)) line += ';useinbandfec=1';
      // DTX 关（2026-12-03 通话质量修复）：静音期舒适噪声与语音切换的咔哒/嘶声
      // 是「有杂音」体感来源之一，关掉后语音连续、杂音明显减少，带宽代价很小。
      if (!/usedtx=/i.test(line)) line += ';usedtx=0';
      if (!/minptime=/i.test(line)) line += ';minptime=10';
      if (!/stereo=/i.test(line)) line += ';stereo=0';
      if (!/sprop-stereo=/i.test(line)) line += ';sprop-stereo=0';
      out.push(line);
      continue;
    }
    if (section === 'video' && line.startsWith('a=fmtp:')) {
      const pt = line.slice(7).split(' ')[0];
      if (videoPts.has(pt)) {
        seenVideoFmtp.add(pt);
        if (!/x-google-max-bitrate=/i.test(line)) {
          line += `;x-google-min-bitrate=${p.sdpMinKbps};x-google-start-bitrate=${p.sdpStartKbps};x-google-max-bitrate=${p.sdpMaxKbps}`;
        }
      }
      out.push(line);
      continue;
    }
    if (section === 'video' && line.startsWith('a=rtpmap:')) {
      out.push(line);
      const pt = line.slice(9).split(' ')[0];
      const nextLine = lines[idx + 1] || '';
      if (videoPts.has(pt) && !seenVideoFmtp.has(pt) && !nextLine.startsWith(`a=fmtp:${pt} `)) {
        seenVideoFmtp.add(pt);
        out.push(`a=fmtp:${pt} x-google-min-bitrate=${p.sdpMinKbps};x-google-start-bitrate=${p.sdpStartKbps};x-google-max-bitrate=${p.sdpMaxKbps}`);
      }
      continue;
    }
    out.push(line);
  }
  return out.join('\r\n');
}

function applyPreferredVideoCodec(pc: RTCPeerConnection) {
  try {
    if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpSender.getCapabilities !== 'function') return;
    const caps = RTCRtpSender.getCapabilities('video');
    if (!caps?.codecs?.length) return;
    // Prefer GPU hardware-accelerated H.264 & low-CPU VP8 for smooth real-time video calls
    const rank = (mimeType: string) => {
      const m = mimeType.toLowerCase();
      if (m === 'video/h264') return 1;
      if (m === 'video/vp8') return 2;
      if (m === 'video/vp9') return 3;
      if (m === 'video/av1') return 4;
      if (m === 'video/rtx') return 5;
      if (m === 'video/red' || m === 'video/ulpfec') return 6;
      return 7;
    };
    const sorted = [...caps.codecs].sort((a, b) => rank(a.mimeType) - rank(b.mimeType));
    for (const tr of pc.getTransceivers()) {
      if (
        (tr.sender?.track?.kind === 'video' || tr.receiver?.track?.kind === 'video') &&
        typeof (tr as any).setCodecPreferences === 'function'
      ) {
        try {
          (tr as any).setCodecPreferences(sorted);
        } catch {}
      }
    }
  } catch {}
}

export interface CallMediaParticipantView {
  identity: string;
  name?: string;
  isLocal: boolean;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenShareEnabled: boolean;
  speaking: boolean;
  connectionQuality?: string;
  audioTrack?: MediaStreamTrack | null;
  videoTrack?: MediaStreamTrack | null;
  screenTrack?: MediaStreamTrack | null;
  // LiveKit 轨对象（仅 LiveKit 会话有值，P2P 会话为空）。UI 渲染 LiveKit 远端视频
  // 必须走 track.attach()：adaptiveStream 靠 attach 注册的元素做可见性/尺寸判断，
  // 只塞 srcObject 时 SDK 认为轨不可见会暂停上行，表现为「对方视频黑屏/看不到」
  // （livekit-client 源码原话：use remoteVideoTrack.attach() ... otherwise your
  // video tracks might never start）。2026-12-03 通话质量修复。
  audioLkTrack?: any | null;
  videoLkTrack?: any | null;
  screenLkTrack?: any | null;
}

export interface MediaDeviceOption {
  deviceId: string;
  label: string;
}

export type AudioOutputOption = MediaDeviceOption;

export interface CallAudioDiagnostics {
  localLevel: number;
  iceState: string;
  bytesSent: number;
  bytesReceived: number;
  usingRelay: boolean;
  hasLocalAudio: boolean;
  remoteAudioFrames: number;
  rttMs?: number;
  packetLossPct?: number;
  jitterMs?: number;
  weakNetwork?: boolean;
  transportProtocol?: string;
  iceCandidateType?: string;
  videoWidth?: number;
  videoHeight?: number;
  videoFps?: number;
  videoBitrateKbps?: number;
  videoOutboundKbps?: number;
  videoInboundKbps?: number;
  videoSendWidth?: number;
  videoSendHeight?: number;
  videoSendFps?: number;
  videoRecvWidth?: number;
  videoRecvHeight?: number;
  videoRecvFps?: number;
  videoCodec?: string;
  audioCodec?: string;
  qualityLimitationReason?: string;
  bitrateTier?: 'ultra' | 'high' | 'medium' | 'low';
  iceTransportPolicy?: RTCIceTransportPolicy;
  // 本地音频轨实际生效的语音处理（getSettings 校验结果），用于诊断杂音问题
  audioProcessing?: { echoCancellation?: boolean; noiseSuppression?: boolean; autoGainControl?: boolean; sampleRate?: number };
}

export interface CallMediaState {
  phase: CallMediaPhase;
  roomName?: string;
  error?: string;
  // 麦克风采集失败原因（权限被拒/无设备/被占用）。与通用 error 分开，界面据此显示
  // 「只能收听，请允许麦克风权限」的明确提示，且不被「重连中」横幅盖住。
  micError?: string;
  reason?: string;
  canPlaybackAudio: boolean;
  connectionQuality?: string;
  weakNetwork?: boolean;
  videoQuality?: CallVideoQuality;
  targetFps?: 30 | 60;
  clarityMode?: CallClarityMode;
  audioOutputDevices?: AudioOutputOption[];
  selectedAudioOutputId?: string;
  videoInputDevices?: MediaDeviceOption[];
  selectedVideoInputId?: string;
  audioInputDevices?: MediaDeviceOption[];
  selectedAudioInputId?: string;
  supportsOutputSelection?: boolean;
  audioStats?: CallAudioDiagnostics;
  participants: Record<string, CallMediaParticipantView>;
}

export interface CallMediaOptions {
  url?: string;
  token?: string;
  /** LiveKit token 有效期（秒）；到期前客户端主动刷新（审查第 5 批⑥） */
  tokenExpiresInSec?: number;
  /** 向服务端重新签发 LiveKit token；意外断开重连与到期刷新共用 */
  refreshToken?: () => Promise<{ token?: string; url?: string; expiresInSec?: number } | null>;
  roomName?: string;
  callId?: string;
  selfUserId?: string;
  selfName?: string;
  participantIds?: string[];
  iceServers?: RTCIceServer[];
  iceTransportPolicy?: RTCIceTransportPolicy;
  kind: 'audio' | 'video';
  initialMicEnabled?: boolean;
  initialCameraEnabled?: boolean;
  initialVideoQuality?: CallVideoQuality;
  initialTargetFps?: 30 | 60;
  initialClarityMode?: CallClarityMode;
  reconnect?: boolean;
  sendSignal?: (toUserId: string | undefined, signal: any) => Promise<void> | void;
  pollSignals?: (afterSeq: number) => Promise<{ signals: any[]; lastSeq: number }>;
  sendAudioFrame?: (pcmBase64: string, sampleRate: number) => void;
  onState: (state: CallMediaState) => void;
}

export interface ICallMediaSession {
  getState(): CallMediaState;
  connect(opts: CallMediaOptions): Promise<void>;
  setMicrophoneEnabled(enabled: boolean): Promise<void>;
  setCameraEnabled(enabled: boolean): Promise<void>;
  switchCamera(): Promise<void>;
  setScreenShareEnabled(enabled: boolean): Promise<void>;
  setVideoQuality?(quality: CallVideoQuality): Promise<void>;
  setTargetFps?(fps: 30 | 60): Promise<void>;
  setClarityMode?(mode: CallClarityMode): Promise<void>;
  setVideoInputDevice?(deviceId: string): Promise<void>;
  setAudioInputDevice?(deviceId: string): Promise<void>;
  setAudioOutputDevice?(deviceId: string): Promise<void>;
  setIceTransportPolicy?(policy: RTCIceTransportPolicy): Promise<void>;
  startAudioPlayback(): Promise<void>;
  disconnect(reason?: string): Promise<void>;
  handleRemoteSignal?(fromUserId: string, signal: any, seq?: number): Promise<void>;
  handleRemoteAudioFrame?(fromUserId: string, pcmBase64: string, sampleRate: number): void;
}

export interface IceProbeResult {
  ok: boolean;
  hasHost: boolean;
  hasSrflx: boolean;
  hasRelay: boolean;
  hasRelayTcp: boolean;
  candidateCount: number;
  protocols: string[];
  elapsedMs: number;
  summary: string;
}

// 服务器未下发 iceServers 时的本地兜底：STUN + 公开免费 TURN（Metered Open Relay 公开演示凭据，
// 非私密密钥），保证严格 NAT / 运营商网络下也能中继接通。服务器下发了列表时以服务器为准。
const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turns:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
];

export async function probeIceConnectivity(
  iceServers?: RTCIceServer[],
  opts?: { relayOnly?: boolean; timeoutMs?: number }
): Promise<IceProbeResult> {
  const started = Date.now();
  if (typeof RTCPeerConnection === 'undefined') {
    return {
      ok: false,
      hasHost: false,
      hasSrflx: false,
      hasRelay: false,
      hasRelayTcp: false,
      candidateCount: 0,
      protocols: [],
      elapsedMs: 0,
      summary: '当前环境不支持 RTCPeerConnection ICE 探测',
    };
  }
  const servers: RTCIceServer[] = iceServers?.length ? iceServers : DEFAULT_STUN_SERVERS;
  let pc: RTCPeerConnection | null = null;
  try {
    pc = new RTCPeerConnection({
      iceServers: servers,
      iceTransportPolicy: opts?.relayOnly ? 'relay' : 'all',
    });
    pc.createDataChannel('one-ice-probe');
    let hasHost = false;
    let hasSrflx = false;
    let hasRelay = false;
    let hasRelayTcp = false;
    let candidateCount = 0;
    const protocols = new Set<string>();

    const done = new Promise<void>((resolve) => {
      const timeoutMs = opts?.timeoutMs ?? 3500;
      const timer = setTimeout(resolve, timeoutMs);
      if (!pc) {
        clearTimeout(timer);
        resolve();
        return;
      }
      pc.onicecandidate = (ev) => {
        if (!ev.candidate) {
          clearTimeout(timer);
          resolve();
          return;
        }
        const candStr = ev.candidate.candidate || '';
        const type = ev.candidate.type || (/\btyp\s+(host|srflx|prflx|relay)\b/i.exec(candStr)?.[1] || '').toLowerCase();
        const proto = (ev.candidate.protocol || (/\b(udp|tcp)\b/i.exec(candStr)?.[1] || '')).toLowerCase();
        candidateCount += 1;
        if (proto) protocols.add(proto);
        if (type === 'host') hasHost = true;
        if (type === 'srflx') hasSrflx = true;
        if (type === 'relay') {
          hasRelay = true;
          if (proto === 'tcp' || proto === 'tls') hasRelayTcp = true;
        }
      };
      pc.onicegatheringstatechange = () => {
        if (pc?.iceGatheringState === 'complete') {
          clearTimeout(timer);
          resolve();
        }
      };
    });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await done;

    const elapsedMs = Date.now() - started;
    const parts: string[] = [];
    if (hasHost) parts.push('本地主机(host)');
    if (hasSrflx) parts.push('STUN 公网穿透(srflx)');
    if (hasRelay) parts.push(hasRelayTcp ? 'TURN 中继(含 TCP/TLS)' : 'TURN 中继(UDP)');
    const summary = parts.length
      ? `探测完成 (${elapsedMs}ms): ${parts.join(' + ')}`
      : `未收集到可用候选地址 (${elapsedMs}ms)，可能受防火墙限制`;
    return {
      ok: hasHost || hasSrflx || hasRelay,
      hasHost,
      hasSrflx,
      hasRelay,
      hasRelayTcp,
      candidateCount,
      protocols: Array.from(protocols),
      elapsedMs,
      summary,
    };
  } catch (err: any) {
    return {
      ok: false,
      hasHost: false,
      hasSrflx: false,
      hasRelay: false,
      hasRelayTcp: false,
      candidateCount: 0,
      protocols: [],
      elapsedMs: Date.now() - started,
      summary: err?.message || 'ICE 探测失败',
    };
  } finally {
    try { pc?.close(); } catch {}
  }
}

function supportsSinkIdSelection(): boolean {
  try {
    return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
  } catch {
    return false;
  }
}

async function listAllMediaDeviceOptions(): Promise<{
  audioOutputs: MediaDeviceOption[];
  audioInputs: MediaDeviceOption[];
  videoInputs: MediaDeviceOption[];
}> {
  try {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return { audioOutputs: [], audioInputs: [], videoInputs: [] };
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioOutputs = devices
      .filter((d) => d.kind === 'audiooutput' && d.deviceId)
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || (d.deviceId === 'default' ? '系统默认输出' : `扬声器 ${idx + 1}`),
      }));
    const audioInputs = devices
      .filter((d) => d.kind === 'audioinput' && d.deviceId)
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || (d.deviceId === 'default' ? '默认麦克风' : `麦克风 ${idx + 1}`),
      }));
    const videoInputs = devices
      .filter((d) => d.kind === 'videoinput' && d.deviceId)
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `摄像头 ${idx + 1}`,
      }));
    return { audioOutputs, audioInputs, videoInputs };
  } catch {
    return { audioOutputs: [], audioInputs: [], videoInputs: [] };
  }
}

async function acquireCameraTrackWithLadder(
  quality: CallVideoQuality,
  facingMode: 'user' | 'environment',
  targetFps: 30 | 60,
  deviceId?: string
): Promise<MediaStreamTrack | null> {
  const attempts: MediaTrackConstraints[] = [
    buildHdVideoConstraints(facingMode, quality, targetFps, deviceId, true),
    buildHdVideoConstraints(facingMode, quality, targetFps, deviceId, false),
  ];
  if (quality === 'uhd4k') {
    attempts.push(buildHdVideoConstraints(facingMode, 'uhd2k', targetFps, deviceId, false));
    attempts.push(buildHdVideoConstraints(facingMode, 'hd1080', targetFps, deviceId, false));
  }
  if (quality === 'uhd2k') {
    attempts.push(buildHdVideoConstraints(facingMode, 'hd1080', targetFps, deviceId, false));
  }
  attempts.push(buildHdVideoConstraints(facingMode, 'hd720', 30, deviceId, false));
  attempts.push(deviceId ? { deviceId: { exact: deviceId } } : { facingMode });

  let lastErr: any = null;
  for (const video of attempts) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video });
      const t = s.getVideoTracks()[0] || null;
      if (t) {
        applyVideoTrackDetailHint(t, 'motion');
        return t;
      }
    } catch (e) {
      lastErr = e;
    }
  }
  if (lastErr) throw lastErr;
  return null;
}

function trackToMedia(t: any): MediaStreamTrack | null {
  try { return t?.mediaStreamTrack || t?.track?.mediaStreamTrack || null; } catch { return null; }
}

function mapLiveKitPresetResolution(quality: CallVideoQuality) {
  // 与 LiveKit VideoPresets 同值（h2160/h1440/h1080/h720），写字面量避免为读预设提前加载整库
  if (quality === 'uhd4k') return { width: 3840, height: 2160 };
  if (quality === 'uhd2k') return { width: 2560, height: 1440 };
  if (quality === 'hd1080') return { width: 1920, height: 1080 };
  if (quality === 'sd480') return { width: 854, height: 480, frameRate: 24 };
  return { width: 1280, height: 720 };
}

export class LiveKitCallSession implements ICallMediaSession {
  private room: Room | null = null;
  private opts: CallMediaOptions | null = null;
  private state: CallMediaState = { phase: 'idle', canPlaybackAudio: false, participants: {} };
  private disposed = false;
  private videoQuality: CallVideoQuality = getPreferredVideoQuality();
  private targetFps: 30 | 60 = getPreferredCallFps();
  private clarityMode: CallClarityMode = getPreferredClarityMode();
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private tokenRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private tokenReconnectAttempts = 0;
  private prevOutVideoBytes = 0;
  private prevInVideoBytes = 0;
  private prevStatsAt = 0;
  private deviceChangeHandler: (() => void) | null = null;
  // 弱网自动暂停视频发布（保音频）标记；网络恢复后自动恢复，不动用户手动开关状态
  private autoPausedVideo = false;
  private audioProcessing: { echoCancellation?: boolean; noiseSuppression?: boolean; autoGainControl?: boolean; sampleRate?: number } | null = null;

  getState() { return this.state; }
  getRoom() { return this.room; }

  private emit(patch?: Partial<CallMediaState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...(patch || {}) };
    try { this.opts?.onState(this.state); } catch {}
  }

  private async refreshDeviceLists() {
    const devs = await listAllMediaDeviceOptions();
    this.emit({
      audioOutputDevices: devs.audioOutputs,
      audioInputDevices: devs.audioInputs,
      videoInputDevices: devs.videoInputs,
      selectedAudioOutputId: this.state.selectedAudioOutputId || devs.audioOutputs[0]?.deviceId || 'default',
    });
  }

  private upsertParticipant(p: Participant, isLocal: boolean) {
    const id = p.identity || (isLocal ? 'local' : 'remote');
    const prev = this.state.participants[id] || { identity: id, isLocal, audioEnabled: false, videoEnabled: false, screenShareEnabled: false, speaking: false };
    const pubs: any[] = Array.from((p as any).trackPublications?.values?.() || (p as any).tracks?.values?.() || []);
    let audioTrack: MediaStreamTrack | null = prev.audioTrack || null;
    let videoTrack: MediaStreamTrack | null = prev.videoTrack || null;
    let screenTrack: MediaStreamTrack | null = prev.screenTrack || null;
    let audioLkTrack: any | null = prev.audioLkTrack || null;
    let videoLkTrack: any | null = prev.videoLkTrack || null;
    let screenLkTrack: any | null = prev.screenLkTrack || null;
    let audioEnabled = !!prev.audioEnabled;
    let videoEnabled = !!prev.videoEnabled;
    let screenShareEnabled = !!prev.screenShareEnabled;
    for (const pub of pubs) {
      const src = pub.source || pub.trackSource;
      const subscribed = pub.isSubscribed !== false;
      const muted = !!pub.isMuted;
      const mt = trackToMedia(pub.track || pub);
      const lk = pub.track && typeof pub.track.attach === 'function' ? pub.track : null;
      if (src === LK_SOURCE.Microphone) {
        audioEnabled = subscribed && !muted && !!(mt || pub.track);
        if (mt) audioTrack = mt;
        if (lk) audioLkTrack = lk;
      } else if (src === LK_SOURCE.Camera) {
        videoEnabled = subscribed && !muted && !!(mt || pub.track);
        if (mt) videoTrack = mt;
        if (lk) videoLkTrack = lk;
      } else if (src === LK_SOURCE.ScreenShare || src === 'screenShare') {
        screenShareEnabled = subscribed && !muted && !!(mt || pub.track);
        if (mt) screenTrack = mt;
        if (lk) screenLkTrack = lk;
      }
    }
    this.state.participants[id] = {
      ...prev,
      identity: id,
      name: (p as any).name || prev.name,
      isLocal,
      audioEnabled,
      videoEnabled,
      screenShareEnabled,
      speaking: !!(p as any).isSpeaking,
      connectionQuality: String((p as any).connectionQuality || prev.connectionQuality || ''),
      audioTrack,
      videoTrack,
      screenTrack,
      audioLkTrack,
      videoLkTrack,
      screenLkTrack,
    };
  }

  private refreshParticipants() {
    const room = this.room; if (!room) return;
    const next: Record<string, CallMediaParticipantView> = {};
    const keep = this.state.participants;
    this.state.participants = next;
    try { this.upsertParticipant(room.localParticipant, true); } catch {}
    try {
      const remotes: RemoteParticipant[] = Array.from(room.remoteParticipants?.values?.() || []);
      for (const rp of remotes) {
        this.upsertParticipant(rp, false);
        // 不再手动把订阅质量钉死 HIGH（2026-12-03 通话质量修复）：此前每次刷新都
        // setVideoQuality(2) 强拉最高层（4K 档即 2160p/约 10Mbps），手机网络必卡；
        // 且手动质量与 adaptiveStream 的元素尺寸自适应互相打架。改为完全交给
        // adaptiveStream：按视频元素实际尺寸 + 带宽自动选层，弱网自动降层。
      }
    } catch {}
    for (const [id, v] of Object.entries(keep)) {
      if (this.state.participants[id]) {
        const cur = this.state.participants[id];
        if (!cur.audioTrack && v.audioTrack) cur.audioTrack = v.audioTrack;
        if (!cur.videoTrack && v.videoTrack) cur.videoTrack = v.videoTrack;
        if (!cur.screenTrack && v.screenTrack) cur.screenTrack = v.screenTrack;
        if (!cur.audioLkTrack && v.audioLkTrack) cur.audioLkTrack = v.audioLkTrack;
        if (!cur.videoLkTrack && v.videoLkTrack) cur.videoLkTrack = v.videoLkTrack;
        if (!cur.screenLkTrack && v.screenLkTrack) cur.screenLkTrack = v.screenLkTrack;
      }
    }
    this.emit({ participants: { ...this.state.participants } });
  }

  private async pollLiveKitDiagnostics() {
    const room: any = this.room;
    if (!room || this.disposed) return;
    let bytesSent = 0;
    let bytesReceived = 0;
    let outVideoBytes = 0;
    let inVideoBytes = 0;
    let videoSendWidth: number | undefined;
    let videoSendHeight: number | undefined;
    let videoSendFps: number | undefined;
    let videoRecvWidth: number | undefined;
    let videoRecvHeight: number | undefined;
    let videoRecvFps: number | undefined;
    let rttMs: number | undefined;
    let packetsReceived = 0;
    let packetsLost = 0;
    let videoCodec: string | undefined;
    let qualityLimitationReason: string | undefined;
    let hasLocalAudio = false;

    try {
      const camPub = room.localParticipant?.getTrackPublication?.(LK_SOURCE.Camera as any);
      const micPub = room.localParticipant?.getTrackPublication?.(LK_SOURCE.Microphone as any);
      hasLocalAudio = !!micPub?.track && !micPub?.isMuted;

      // 弱网时调大远端音频抖动缓冲，减少断续感；正常时恢复默认
      const weakNow = !!this.state.weakNetwork;
      const remotes: any[] = Array.from(room.remoteParticipants?.values?.() || []);
      for (const rp of remotes) {
        const audioPubs: any[] = Array.from(rp.audioTrackPublications?.values?.() || []);
        for (const pub of audioPubs) {
          applyJitterBufferTarget(pub?.track?.receiver, weakNow);
        }
      }
      // 本地音频轨降噪生效状态（采集时已校验；轨被替换/重申请时这里兜底刷新一次）
      if (!this.audioProcessing && micPub?.track?.mediaStreamTrack) {
        this.audioProcessing = verifyAndRepairAudioTrack(micPub.track.mediaStreamTrack);
      }

      const pcs: RTCPeerConnection[] = [];
      const engine = room.engine;
      if (engine?.pcManager?.publisher?.pc) pcs.push(engine.pcManager.publisher.pc);
      if (engine?.pcManager?.subscriber?.pc) pcs.push(engine.pcManager.subscriber.pc);

      for (const pc of pcs) {
        if (typeof pc?.getStats !== 'function') continue;
        const stats = await pc.getStats();
        const codecs = new Map<string, string>();
        stats.forEach((rep: any) => {
          if (rep.type === 'codec' && rep.mimeType) {
            codecs.set(rep.id, String(rep.mimeType).replace(/^(video|audio)\//i, '').toUpperCase());
          }
        });
        stats.forEach((rep: any) => {
          if (rep.type === 'outbound-rtp' && (rep.kind === 'audio' || rep.mediaType === 'audio')) {
            bytesSent += Number(rep.bytesSent || 0);
          }
          if (rep.type === 'outbound-rtp' && (rep.kind === 'video' || rep.mediaType === 'video')) {
            bytesSent += Number(rep.bytesSent || 0);
            outVideoBytes += Number(rep.bytesSent || 0);
            if (typeof rep.frameWidth === 'number' && rep.frameWidth > (videoSendWidth || 0)) {
              videoSendWidth = rep.frameWidth;
              videoSendHeight = rep.frameHeight;
            }
            if (typeof rep.framesPerSecond === 'number' && rep.framesPerSecond > (videoSendFps || 0)) {
              videoSendFps = Math.round(rep.framesPerSecond);
            }
            if (!videoCodec && rep.codecId && codecs.has(rep.codecId)) videoCodec = codecs.get(rep.codecId);
            if (rep.qualityLimitationReason && rep.qualityLimitationReason !== 'none') {
              qualityLimitationReason = rep.qualityLimitationReason;
            }
          }
          if (rep.type === 'inbound-rtp' && (rep.kind === 'audio' || rep.mediaType === 'audio')) {
            bytesReceived += Number(rep.bytesReceived || 0);
            packetsReceived += Number(rep.packetsReceived || 0);
            packetsLost += Math.max(0, Number(rep.packetsLost || 0));
          }
          if (rep.type === 'inbound-rtp' && (rep.kind === 'video' || rep.mediaType === 'video')) {
            bytesReceived += Number(rep.bytesReceived || 0);
            inVideoBytes += Number(rep.bytesReceived || 0);
            packetsReceived += Number(rep.packetsReceived || 0);
            packetsLost += Math.max(0, Number(rep.packetsLost || 0));
            if (typeof rep.frameWidth === 'number' && rep.frameWidth > (videoRecvWidth || 0)) {
              videoRecvWidth = rep.frameWidth;
              videoRecvHeight = rep.frameHeight;
            }
            if (typeof rep.framesPerSecond === 'number' && rep.framesPerSecond > (videoRecvFps || 0)) {
              videoRecvFps = Math.round(rep.framesPerSecond);
            }
            if (!videoCodec && rep.codecId && codecs.has(rep.codecId)) videoCodec = codecs.get(rep.codecId);
          }
          if (rep.type === 'candidate-pair' && (rep.selected || rep.nominated) && typeof rep.currentRoundTripTime === 'number') {
            const ms = Math.round(rep.currentRoundTripTime * 1000);
            rttMs = rttMs === undefined ? ms : Math.max(rttMs, ms);
          }
        });
      }

      if (!videoSendWidth && camPub?.track?.mediaStreamTrack?.getSettings) {
        const st = camPub.track.mediaStreamTrack.getSettings();
        if (st.width) videoSendWidth = st.width;
        if (st.height) videoSendHeight = st.height;
        if (st.frameRate) videoSendFps = Math.round(st.frameRate);
      }
    } catch {}

    const nowMs = Date.now();
    let videoOutboundKbps: number | undefined;
    let videoInboundKbps: number | undefined;
    if (this.prevStatsAt > 0) {
      const dtSec = Math.max(0.25, (nowMs - this.prevStatsAt) / 1000);
      if (outVideoBytes >= this.prevOutVideoBytes) {
        videoOutboundKbps = Math.round(((outVideoBytes - this.prevOutVideoBytes) * 8) / dtSec / 1000);
      }
      if (inVideoBytes >= this.prevInVideoBytes) {
        videoInboundKbps = Math.round(((inVideoBytes - this.prevInVideoBytes) * 8) / dtSec / 1000);
      }
    }
    this.prevOutVideoBytes = outVideoBytes;
    this.prevInVideoBytes = inVideoBytes;
    this.prevStatsAt = nowMs;

    const totalPkts = packetsReceived + packetsLost;
    const packetLossPct = totalPkts > 20 ? Number(((packetsLost / totalPkts) * 100).toFixed(1)) : 0;
    const videoBitrateKbps = (videoInboundKbps || 0) > 0 ? videoInboundKbps : videoOutboundKbps;

    this.emit({
      audioStats: {
        localLevel: hasLocalAudio ? 18 : 0,
        iceState: (room.state as string) === 'connected' ? 'connected' : 'connecting',
        bytesSent,
        bytesReceived,
        usingRelay: false,
        hasLocalAudio,
        remoteAudioFrames: 0,
        rttMs,
        packetLossPct,
        weakNetwork: this.state.weakNetwork,
        transportProtocol: 'SFU',
        iceCandidateType: 'livekit',
        videoWidth: videoRecvWidth || videoSendWidth,
        videoHeight: videoRecvHeight || videoSendHeight,
        videoFps: videoRecvFps ?? videoSendFps,
        videoBitrateKbps,
        videoOutboundKbps,
        videoInboundKbps,
        videoSendWidth,
        videoSendHeight,
        videoSendFps,
        videoRecvWidth,
        videoRecvHeight,
        videoRecvFps,
        videoCodec: videoCodec || 'H264',
        qualityLimitationReason: qualityLimitationReason || 'none',
        audioProcessing: this.audioProcessing || undefined,
      },
    });
  }

  async connect(opts: CallMediaOptions): Promise<void> {
    if (this.room) await this.disconnect('replace');
    this.disposed = false;
    this.opts = opts;
    this.videoQuality = opts.initialVideoQuality || getPreferredVideoQuality();
    this.targetFps = opts.initialTargetFps || getPreferredCallFps();
    this.clarityMode = opts.initialClarityMode || getPreferredClarityMode();
    this.prevOutVideoBytes = 0;
    this.prevInVideoBytes = 0;
    this.prevStatsAt = 0;

    const devs = await listAllMediaDeviceOptions();
    const preset = VIDEO_QUALITY_PRESETS[this.videoQuality] || VIDEO_QUALITY_PRESETS.hd720;

    this.state = {
      phase: 'acquiring',
      canPlaybackAudio: false,
      participants: {},
      roomName: opts.roomName,
      videoQuality: this.videoQuality,
      targetFps: this.targetFps,
      clarityMode: this.clarityMode,
      supportsOutputSelection: supportsSinkIdSelection(),
      audioOutputDevices: devs.audioOutputs,
      selectedAudioOutputId: devs.audioOutputs[0]?.deviceId || 'default',
      audioInputDevices: devs.audioInputs,
      videoInputDevices: devs.videoInputs,
    };
    this.emit();

    // 通话库按需加载（见文件头）：首次建连才下载 livekit-client，之后走缓存
    const { Room, RoomEvent, ConnectionState, createLocalAudioTrack, createLocalVideoTrack, VideoPresets } = await loadLiveKit();
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: 48000,
        channelCount: 1,
        // Chrome 桌面端语音隔离降噪（治杂音），不支持的浏览器自动忽略
        ...({ voiceIsolation: true } as any),
      },
      videoCaptureDefaults: {
        resolution: mapLiveKitPresetResolution(this.videoQuality),
      },
      publishDefaults: {
        simulcast: true,
        videoCodec: 'h264',
        backupCodec: { codec: 'vp8' },
        degradationPreference: this.clarityMode === 'clarity' ? 'balanced' : 'maintain-framerate',
        // 分层编码按所选画质补齐高层：选 1080p/2K 时 SFU 能给好网络的接收端发满层，
        // 弱网接收端自动拿低层保流畅（此前顶层写死 720p，选高画质也发不出高层）
        videoSimulcastLayers:
          this.videoQuality === 'uhd4k'
            ? [VideoPresets.h360, VideoPresets.h720, VideoPresets.h1080, VideoPresets.h2160]
            : this.videoQuality === 'uhd2k'
              ? [VideoPresets.h360, VideoPresets.h720, VideoPresets.h1080, VideoPresets.h1440]
              : this.videoQuality === 'hd1080'
                ? [VideoPresets.h180, VideoPresets.h360, VideoPresets.h720, VideoPresets.h1080]
                : [VideoPresets.h180, VideoPresets.h360, VideoPresets.h720],
        videoEncoding: {
          maxBitrate: preset.maxBitrate,
          maxFramerate: this.targetFps,
        },
        screenShareEncoding: {
          maxBitrate: 3_200_000,
          maxFramerate: 24,
        },
        // DTX 关（2026-12-03 通话质量修复）：治静音期舒适噪声/切换咔哒声；RED 保留抗丢包。
        dtx: false,
        red: true,
        // 语音最高质量档：Opus 64kbps 单声道（48kHz 采样，降噪/回声消除/自动增益保持开启）
        audioPreset: { maxBitrate: 64_000 },
      },
    });
    this.room = room;

    room
      .on(RoomEvent.ParticipantConnected, () => this.refreshParticipants())
      .on(RoomEvent.ParticipantDisconnected, () => this.refreshParticipants())
      .on(RoomEvent.TrackSubscribed, (_t: RemoteTrack, _pub: RemoteTrackPublication, _p: RemoteParticipant) => this.refreshParticipants())
      .on(RoomEvent.TrackUnsubscribed, () => this.refreshParticipants())
      .on(RoomEvent.TrackMuted, () => this.refreshParticipants())
      .on(RoomEvent.TrackUnmuted, () => this.refreshParticipants())
      .on(RoomEvent.LocalTrackPublished, (pub: any) => {
        this.refreshParticipants();
        // 本地麦克风轨一发布就挂 Krisp 降噪（初次发布与静音后重开麦克风都会走到这里）
        try {
          if (pub?.source === LK_SOURCE.Microphone && pub?.track) void attachKrispNoiseFilter(pub.track);
        } catch {}
      })
      .on(RoomEvent.LocalTrackUnpublished, () => this.refreshParticipants())
      .on(RoomEvent.ActiveSpeakersChanged, () => this.refreshParticipants())
      .on(RoomEvent.ConnectionQualityChanged, (quality: any, participant: any) => {
        if (participant?.isLocal || participant?.identity === room.localParticipant?.identity) {
          const q = String(quality || '').toLowerCase();
          const weak = q === 'poor' || q === 'lost';
          this.emit({
            connectionQuality: q || 'good',
            weakNetwork: weak,
          });
          // 弱网音频优先：连接质量 poor/lost 时自动暂停摄像头视频发布保语音，恢复后自动续上
          void this.applyWeakNetworkVideoPolicy(room, weak);
        }
        this.refreshParticipants();
      })
      .on(RoomEvent.Reconnecting, () => this.emit({ phase: 'reconnecting', weakNetwork: true, connectionQuality: 'poor' }))
      .on(RoomEvent.Reconnected, () => this.emit({ phase: 'connected', weakNetwork: false, connectionQuality: 'good' }))
      .on(RoomEvent.AudioPlaybackStatusChanged, () => this.emit({ canPlaybackAudio: room.canPlaybackAudio }))
      .on(RoomEvent.ConnectionStateChanged, (st: ConnectionState) => {
        if (st === ConnectionState.Connecting) this.emit({ phase: 'connecting' });
        else if (st === ConnectionState.Connected) this.emit({ phase: 'connected', weakNetwork: false });
        else if (st === ConnectionState.Reconnecting) this.emit({ phase: 'reconnecting', weakNetwork: true });
        else if (st === ConnectionState.Disconnected) this.emit({ phase: 'disconnected' });
      })
      .on(RoomEvent.Disconnected, () => {
        // 审查第 5 批⑥：意外断开（非主动挂断）时，若能换到新 token 就自动重连一次，
        // 避免 token 过期后 SDK 重连被拒、通话直接掉线。主动 disconnect() 会先置 disposed，不会走到这里。
        if (!this.disposed && this.opts?.refreshToken && this.tokenReconnectAttempts < 2) {
          this.tokenReconnectAttempts += 1;
          this.emit({ phase: 'reconnecting', weakNetwork: true });
          void (async () => {
            try {
              const fresh = await this.opts?.refreshToken?.();
              if (!fresh?.token || this.disposed || !this.opts) {
                this.emit({ phase: 'disconnected' });
                return;
              }
              await this.connect({ ...this.opts, token: fresh.token, url: fresh.url || this.opts.url, tokenExpiresInSec: fresh.expiresInSec });
            } catch {
              this.emit({ phase: 'disconnected' });
            }
          })();
          return;
        }
        this.emit({ phase: 'disconnected' });
      });

    if (typeof navigator !== 'undefined' && navigator.mediaDevices) {
      this.deviceChangeHandler = () => { void this.refreshDeviceLists(); };
      navigator.mediaDevices.addEventListener?.('devicechange', this.deviceChangeHandler);
    }

    try {
      this.emit({ phase: 'connecting' });
      // 带上服务端下发的 ICE 列表（含免费 TURN）作中继兜底：SFU 内置 TURN 未开或 UDP 被挡时，
      // 媒体通道仍可走 TURN 中继建连，不再无限「媒体重连中」
      await room.connect(opts.url || '', opts.token || '', {
        autoSubscribe: true,
        rtcConfig: { iceServers: opts.iceServers?.length ? opts.iceServers : DEFAULT_STUN_SERVERS },
      });
      this.emit({ phase: room.state === ConnectionState.Connected ? 'connected' : 'connecting', canPlaybackAudio: room.canPlaybackAudio });
      this.tokenReconnectAttempts = 0;
      this.scheduleTokenRefresh(opts.tokenExpiresInSec);

      const wantAudio = opts.initialMicEnabled !== false;
      const wantVideo = opts.kind === 'video' ? (opts.initialCameraEnabled !== false) : false;
      // 音频/视频分开采集：麦克风被拒不再拖垮视频和入会，失败只记 micError 继续（有视频发视频，都没有就只收听）
      if (wantAudio) {
        try {
          const audioTrack = await createLocalAudioTrack({
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            sampleRate: 48000,
            channelCount: 1,
            ...({ voiceIsolation: true } as any),
          });
          applyAudioTrackSpeechHint(audioTrack.mediaStreamTrack);
          this.audioProcessing = verifyAndRepairAudioTrack(audioTrack.mediaStreamTrack);
          await room.localParticipant.publishTrack(audioTrack);
        } catch (e: any) {
          this.emit({ micError: friendlyMediaError(e) });
        }
      }
      if (wantVideo) {
        try {
          let videoTrack: LocalTrack;
          // 采集阶梯回退：先要所选最高档（默认 4K），设备/浏览器给不了就逐档往下，
          // 拿到设备能给的最高分辨率为止；不因要 4K 失败就直接掉到 720p。
          const captureLadder = [
            mapLiveKitPresetResolution(this.videoQuality),
            VideoPresets.h1440.resolution,
            VideoPresets.h1080.resolution,
            VideoPresets.h720.resolution,
          ].filter((r, i, arr) => arr.findIndex((x) => x.width === r.width && x.height === r.height) === i);
          let lastCaptureError: unknown = null;
          videoTrack = undefined as unknown as LocalTrack;
          for (const resolution of captureLadder) {
            try {
              videoTrack = await createLocalVideoTrack({ facingMode: 'user' as const, resolution });
              lastCaptureError = null;
              break;
            } catch (e) {
              lastCaptureError = e;
            }
          }
          if (!videoTrack) throw lastCaptureError || new Error('camera capture failed');
          applyVideoTrackDetailHint(videoTrack.mediaStreamTrack, 'motion');
          await room.localParticipant.publishTrack(videoTrack);
        } catch (e: any) {
          this.emit({ error: friendlyMediaError(e) });
        }
      }
      try { await room.startAudio(); } catch {}
      await this.refreshDeviceLists();
      this.refreshParticipants();
      await this.applyLiveKitVideoParams();
      this.statsTimer = setInterval(() => { void this.pollLiveKitDiagnostics(); }, 2000);
    } catch (e: any) {
      this.emit({ phase: 'failed', error: friendlyMediaError(e) });
      throw e;
    }
  }

  /**
   * 弱网音频优先（LiveKit 路径）：连接质量 poor/lost 时暂停摄像头轨发布（mute，不卸载），
   * 把带宽让给音频；质量恢复 good/excellent 后自动恢复。屏幕共享不暂停。
   * 只在用户原本开着摄像头时动作，用户手动关的不会被自动打开。
   */
  private async applyWeakNetworkVideoPolicy(room: Room, weak: boolean) {
    try {
      const lp: any = room.localParticipant;
      const pub = lp.getTrackPublication ? lp.getTrackPublication(LK_SOURCE.Camera) : null;
      const track: any = pub?.track;
      if (!track) return;
      if (weak && !this.autoPausedVideo && !track.isMuted) {
        this.autoPausedVideo = true;
        await track.mute();
        this.refreshParticipants();
      } else if (!weak && this.autoPausedVideo) {
        this.autoPausedVideo = false;
        await track.unmute();
        this.refreshParticipants();
      }
    } catch {}
  }

  private async applyLiveKitVideoParams() {
    const room: any = this.room;
    if (!room) return;
    try {
      const p = VIDEO_QUALITY_PRESETS[this.videoQuality] || VIDEO_QUALITY_PRESETS.hd720;
      const effectiveFps = this.videoQuality === 'sd480' ? 24 : Math.max(p.fps, this.targetFps);
      const pubs = Array.from(room.localParticipant.videoTrackPublications?.values?.() || []) as any[];
      for (const pub of pubs) {
        const mediaTrack: MediaStreamTrack | undefined = pub?.track?.mediaStreamTrack;
        const isScreen = pub?.source === LK_SOURCE.ScreenShare;
        if (mediaTrack && typeof mediaTrack.applyConstraints === 'function' && !isScreen) {
          await mediaTrack.applyConstraints({
            width: { ideal: p.width },
            height: { ideal: p.height },
            frameRate: { ideal: effectiveFps },
          }).catch(() => {});
          applyVideoTrackDetailHint(mediaTrack, 'motion');
        }
        const sender: RTCRtpSender | undefined = pub?.track?.sender;
        if (sender && typeof sender.getParameters === 'function' && typeof sender.setParameters === 'function') {
          try {
            const params: any = sender.getParameters();
            if (params?.encodings?.length) {
              params.degradationPreference = isScreen ? 'maintain-resolution' : this.clarityMode === 'clarity' ? 'balanced' : 'maintain-framerate';
              // 只调帧率、不再手动改 encodings[0].maxBitrate（2026-12-03 通话质量修复）：
              // simulcast 下 encodings 与分层一一对应，只改 [0] 会把低层码率上限顶到
              // 顶层数值、打乱 LiveKit 按层分配的码率（h360/h720/h1080 各有预设），
              // 是卡顿来源之一。各层码率完全交给 publishDefaults 的分层预设。
              for (const enc of params.encodings) {
                enc.maxFramerate = isScreen ? 24 : effectiveFps;
              }
              await sender.setParameters(params);
            }
          } catch {}
        }
      }
    } catch {}
  }

  async setMicrophoneEnabled(enabled: boolean) {
    const room = this.room; if (!room) return;
    try {
      await room.localParticipant.setMicrophoneEnabled(enabled);
      if (enabled) {
        // 重新申请成功：清掉权限错误，并校验降噪/回声消除是否真生效
        const pub: any = room.localParticipant.getTrackPublication?.(LK_SOURCE.Microphone as any);
        const mt: MediaStreamTrack | undefined = pub?.track?.mediaStreamTrack;
        if (mt) {
          applyAudioTrackSpeechHint(mt);
          this.audioProcessing = verifyAndRepairAudioTrack(mt);
        }
        this.emit({ micError: undefined });
      }
    } catch (e: any) {
      this.emit(enabled ? { micError: friendlyMediaError(e) } : { error: friendlyMediaError(e) });
    }
    this.refreshParticipants();
  }

  async setCameraEnabled(enabled: boolean) {
    const room = this.room; if (!room) return;
    try {
      await room.localParticipant.setCameraEnabled(enabled, enabled ? {
        resolution: mapLiveKitPresetResolution(this.videoQuality),
      } : undefined);
      if (enabled) await this.applyLiveKitVideoParams();
    } catch (e: any) { this.emit({ error: friendlyMediaError(e) }); }
    this.refreshParticipants();
  }

  async switchCamera() {
    const room = this.room; if (!room) return;
    try {
      const lp: any = room.localParticipant;
      const pub = lp.getTrackPublication ? lp.getTrackPublication(LK_SOURCE.Camera) : null;
      const track: any = pub?.track;
      if (track?.switchCamera) {
        const facing = track.getSettings?.().facingMode === 'environment' ? 'user' : 'environment';
        await track.switchCamera(facing);
      } else if (track?.restartTrack) {
        const facing = track.getSettings?.().facingMode === 'environment' ? 'user' : 'environment';
        await track.restartTrack({ facingMode: facing });
      } else if (typeof lp.switchActiveDevice === 'function') {
        const { Room } = await loadLiveKit();
        const devices = await Room.getLocalDevices('videoinput');
        if (devices && devices.length > 1) {
          const current = pub?.track?.mediaStreamTrack?.getSettings?.().deviceId;
          const idx = Math.max(0, devices.findIndex((d) => d.deviceId === current));
          const next = devices[(idx + 1) % devices.length];
          await lp.switchActiveDevice('videoinput', next.deviceId);
          this.emit({ selectedVideoInputId: next.deviceId });
        }
      }
      await this.applyLiveKitVideoParams();
    } catch (e: any) { this.emit({ error: friendlyMediaError(e) }); }
    this.refreshParticipants();
  }

  async setScreenShareEnabled(enabled: boolean) {
    const room = this.room; if (!room) return;
    try {
      await room.localParticipant.setScreenShareEnabled(enabled, enabled ? {
        audio: true,
        resolution: { width: 1920, height: 1080, frameRate: 30 },
        contentHint: 'detail',
      } as any : undefined);
      if (enabled) await this.applyLiveKitVideoParams();
    } catch (e: any) { this.emit({ error: friendlyMediaError(e) }); }
    this.refreshParticipants();
  }

  async setVideoQuality(quality: CallVideoQuality) {
    this.videoQuality = quality;
    setPreferredVideoQuality(quality);
    this.emit({ videoQuality: quality });
    await this.applyLiveKitVideoParams();
  }

  async setTargetFps(fps: 30 | 60) {
    this.targetFps = fps;
    setPreferredCallFps(fps);
    this.emit({ targetFps: fps });
    await this.applyLiveKitVideoParams();
  }

  async setClarityMode(mode: CallClarityMode) {
    this.clarityMode = mode;
    setPreferredClarityMode(mode);
    this.emit({ clarityMode: mode });
    await this.applyLiveKitVideoParams();
  }

  async setVideoInputDevice(deviceId: string) {
    const room: any = this.room;
    this.emit({ selectedVideoInputId: deviceId });
    if (!room || !deviceId) return;
    try {
      if (typeof room.switchActiveDevice === 'function') {
        await room.switchActiveDevice('videoinput', deviceId);
      }
      await this.applyLiveKitVideoParams();
    } catch (e: any) {
      this.emit({ error: friendlyMediaError(e) });
    }
    this.refreshParticipants();
  }

  async setAudioInputDevice(deviceId: string) {
    const room: any = this.room;
    this.emit({ selectedAudioInputId: deviceId });
    if (!room || !deviceId) return;
    try {
      if (typeof room.switchActiveDevice === 'function') {
        await room.switchActiveDevice('audioinput', deviceId);
      }
    } catch (e: any) {
      this.emit({ error: friendlyMediaError(e) });
    }
  }

  async setAudioOutputDevice(deviceId: string) {
    const room: any = this.room;
    this.emit({ selectedAudioOutputId: deviceId });
    if (!room || !deviceId) return;
    try {
      if (typeof room.switchActiveDevice === 'function') {
        await room.switchActiveDevice('audiooutput', deviceId);
      }
    } catch (e: any) {
      this.emit({ error: friendlyMediaError(e) });
    }
  }

  async startAudioPlayback() {
    try { await this.room?.startAudio(); this.emit({ canPlaybackAudio: !!this.room?.canPlaybackAudio }); } catch {}
  }

  // 审查第 5 批⑥：token 到期前 3 分钟主动向服务端换新 token 并存好，
  // 这样弱网重连/意外断开时手里永远有未过期的 token（连接中 LiveKit 服务端也会自动续发）。
  private scheduleTokenRefresh(expiresInSec?: number) {
    if (this.tokenRefreshTimer) {
      clearTimeout(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }
    if (!this.opts?.refreshToken) return;
    const ttlSec = typeof expiresInSec === 'number' && expiresInSec > 0 ? expiresInSec : 7200;
    const delayMs = Math.max(30_000, (ttlSec - 180) * 1000);
    this.tokenRefreshTimer = setTimeout(() => {
      this.tokenRefreshTimer = null;
      void (async () => {
        try {
          const fresh = await this.opts?.refreshToken?.();
          if (fresh?.token && this.opts) {
            this.opts = { ...this.opts, token: fresh.token, url: fresh.url || this.opts.url, tokenExpiresInSec: fresh.expiresInSec };
            this.scheduleTokenRefresh(fresh.expiresInSec);
          }
        } catch {}
      })();
    }, delayMs);
  }

  async disconnect(reason = 'leave') {
    this.disposed = reason !== 'replace';
    if (this.tokenRefreshTimer) {
      clearTimeout(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.deviceChangeHandler && typeof navigator !== 'undefined' && navigator.mediaDevices) {
      navigator.mediaDevices.removeEventListener?.('devicechange', this.deviceChangeHandler);
      this.deviceChangeHandler = null;
    }
    const room = this.room;
    this.room = null;
    try {
      if (room) {
        try { await room.localParticipant.setMicrophoneEnabled(false); } catch {}
        try { await room.localParticipant.setCameraEnabled(false); } catch {}
        try { await room.localParticipant.setScreenShareEnabled(false); } catch {}
        try { room.localParticipant.trackPublications?.forEach((pub: any) => { try { pub.track?.stop?.(); } catch {} }); } catch {}
        try { await room.disconnect(true); } catch { try { room.disconnect(); } catch {} }
      }
    } finally {
      if (reason !== 'replace') this.emit({ phase: 'disconnected' });
      this.state.participants = {};
    }
  }
}

type PeerEntry = {
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  pendingIce: RTCIceCandidateInit[];
  signalChain: Promise<void>;
  lastOfferAt: number;
  remoteStream: MediaStream;
  audioTrack: MediaStreamTrack | null;
  videoTrack: MediaStreamTrack | null;
};

let sharedCallAudioCtx: AudioContext | null = null;

function getSharedAudioContext(): AudioContext | null {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedCallAudioCtx || sharedCallAudioCtx.state === 'closed') {
      sharedCallAudioCtx = new Ctx();
    }
    return sharedCallAudioCtx;
  } catch {
    return null;
  }
}

export async function unlockCallAudioContext(): Promise<boolean> {
  const ctx = getSharedAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const buf = ctx.createBuffer(1, 1, ctx.sampleRate || 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
    return ctx.state === 'running';
  } catch {
    return ctx.state === 'running';
  }
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToFloat32(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32768;
  return out;
}

export function hasLocalMediaSupport(): boolean {
  try {
    return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
  } catch {
    return false;
  }
}

type BitrateTier = 'ultra' | 'high' | 'medium' | 'low';

export class WebRTCCallSession implements ICallMediaSession {
  private opts: CallMediaOptions | null = null;
  private state: CallMediaState = { phase: 'idle', canPlaybackAudio: true, participants: {} };
  private disposed = false;
  private mediaReady = false;
  private preMediaSignals: Array<{ fromUserId: string; signal: any; seq?: number }> = [];
  private peers = new Map<string, PeerEntry>();
  private localAudioTrack: MediaStreamTrack | null = null;
  private localVideoTrack: MediaStreamTrack | null = null;
  private localScreenTrack: MediaStreamTrack | null = null;
  private facingMode: 'user' | 'environment' = 'user';
  private selectedVideoDeviceId: string | undefined = undefined;
  private selectedAudioDeviceId: string | undefined = undefined;
  private micEnabled = true;
  private cameraEnabled = false;
  private screenShareEnabled = false;
  private pollAfterSeq = 0;
  private seenSeqs = new Set<number>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private relayFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private pollingInFlight = false;
  private usingRelay = false;
  private localAudioLevel = 0;
  private remoteAudioFrames = 0;
  private webrtcBytesReceived = 0;
  private captureNode: ScriptProcessorNode | null = null;
  private captureSrc: MediaStreamAudioSourceNode | null = null;
  private captureGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserData: Uint8Array<ArrayBuffer> | null = null;
  private nextRelayPlayTime = 0;
  private iceTransportPolicy: RTCIceTransportPolicy = 'all';
  private iceRestartTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private lastIceRestartAt = new Map<string, number>();
  // 起步用 high 而非 ultra：弱网下避免开局满码率卡顿，网络好时由 goodNetStreak 自动升回 ultra
  private bitrateTier: BitrateTier = 'high';
  private badNetStreak = 0;
  private goodNetStreak = 0;
  private videoQuality: CallVideoQuality = getPreferredVideoQuality();
  private targetFps: 30 | 60 = getPreferredCallFps();
  private clarityMode: CallClarityMode = getPreferredClarityMode();
  private prevOutVideoBytes = 0;
  private prevInVideoBytes = 0;
  private prevVideoAt = 0;
  private prevPacketsReceived = 0;
  private prevPacketsLost = 0;
  private lastConnectedPollAt = 0;
  private deviceChangeHandler: (() => void) | null = null;
  private onlineHandler: (() => void) | null = null;
  // 极端弱网自动暂停摄像头保音频标记；网络恢复后自动恢复
  private autoPausedVideo = false;
  private audioProcessing: { echoCancellation?: boolean; noiseSuppression?: boolean; autoGainControl?: boolean; sampleRate?: number } | null = null;

  getState() { return this.state; }

  private emit(patch?: Partial<CallMediaState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...(patch || {}) };
    try { this.opts?.onState(this.state); } catch {}
  }

  private async refreshDeviceLists() {
    const devs = await listAllMediaDeviceOptions();
    const curCamId = this.localVideoTrack?.getSettings?.().deviceId || this.selectedVideoDeviceId;
    const curMicId = this.localAudioTrack?.getSettings?.().deviceId || this.selectedAudioDeviceId;
    this.emit({
      audioOutputDevices: devs.audioOutputs,
      audioInputDevices: devs.audioInputs,
      videoInputDevices: devs.videoInputs,
      selectedAudioOutputId: this.state.selectedAudioOutputId || devs.audioOutputs[0]?.deviceId || 'default',
      selectedVideoInputId: curCamId || devs.videoInputs[0]?.deviceId,
      selectedAudioInputId: curMicId || devs.audioInputs[0]?.deviceId,
    });
  }

  private findSender(pc: RTCPeerConnection, kind: 'audio' | 'video'): RTCRtpSender | undefined {
    const direct = pc.getSenders().find((s) => s.track?.kind === kind);
    if (direct) return direct;
    const tr = pc.getTransceivers().find(
      (t) => t.receiver?.track?.kind === kind || t.sender?.track?.kind === kind
    );
    return tr?.sender;
  }

  private rebuildParticipants(error?: string) {
    const selfId = this.opts?.selfUserId || 'local';
    const next: Record<string, CallMediaParticipantView> = {
      [selfId]: {
        identity: selfId,
        name: this.opts?.selfName || 'Me',
        isLocal: true,
        audioEnabled: !!this.localAudioTrack && this.localAudioTrack.enabled && this.micEnabled,
        videoEnabled: !!this.localVideoTrack && this.localVideoTrack.enabled && this.cameraEnabled,
        screenShareEnabled: !!this.localScreenTrack && this.screenShareEnabled,
        speaking: false,
        connectionQuality: 'good',
        audioTrack: this.localAudioTrack,
        videoTrack: this.localVideoTrack,
        screenTrack: this.localScreenTrack,
      },
    };
    for (const [peerId, entry] of this.peers.entries()) {
      const pcState = entry.pc.connectionState;
      const quality =
        pcState === 'connected' ? 'excellent' :
        pcState === 'connecting' ? 'good' :
        pcState === 'disconnected' ? 'poor' : 'good';
      next[peerId] = {
        identity: peerId,
        isLocal: false,
        audioEnabled: !!entry.audioTrack && entry.audioTrack.readyState === 'live',
        videoEnabled: !!entry.videoTrack && entry.videoTrack.readyState === 'live',
        screenShareEnabled: false,
        speaking: false,
        connectionQuality: quality,
        audioTrack: entry.audioTrack,
        videoTrack: entry.videoTrack,
        screenTrack: null,
      };
    }
    this.emit({ participants: next, ...(error !== undefined ? { error } : {}) });
  }

  private async acquireInitialMedia(opts: CallMediaOptions) {
    const wantAudio = opts.initialMicEnabled !== false;
    const wantVideo = opts.kind === 'video' && opts.initialCameraEnabled !== false;
    this.micEnabled = wantAudio;
    this.cameraEnabled = wantVideo;

    if (!hasLocalMediaSupport()) {
      const insecure = typeof window !== 'undefined' && window.isSecureContext === false;
      this.emit({
        error: insecure
          ? '当前网站通过 HTTP 访问，浏览器安全策略已禁止调用麦克风与摄像头；请使用 HTTPS 或 localhost 打开以启用实时音视频（信令已正常连接）。'
          : '当前浏览器不支持麦克风/摄像头采集，将以只收听模式连接。',
      });
      return;
    }

    if (!wantAudio && !wantVideo) return;

    try {
      if (wantAudio) {
        try {
          const aStream = await navigator.mediaDevices.getUserMedia({
            audio: buildHdAudioConstraints(this.selectedAudioDeviceId),
            video: false,
          });
          this.localAudioTrack = aStream.getAudioTracks()[0] || null;
          if (this.localAudioTrack) {
            this.localAudioTrack.enabled = this.micEnabled;
            applyAudioTrackSpeechHint(this.localAudioTrack);
            this.audioProcessing = verifyAndRepairAudioTrack(this.localAudioTrack);
          }
        } catch (audioErr: any) {
          this.emit({ micError: friendlyMediaError(audioErr) });
          if (!wantVideo) throw audioErr;
        }
      }
      if (wantVideo) {
        try {
          this.localVideoTrack = await acquireCameraTrackWithLadder(
            this.videoQuality,
            this.facingMode,
            this.targetFps,
            this.selectedVideoDeviceId
          );
          if (this.localVideoTrack) this.localVideoTrack.enabled = this.cameraEnabled;
        } catch (videoErr: any) {
          this.cameraEnabled = false;
          if (this.localAudioTrack) {
            this.emit({ error: '未检测到可用摄像头或权限受限，已自动保持高清语音通话。' });
            return;
          }
          throw videoErr;
        }
      }
    } catch (err: any) {
      this.emit({ error: friendlyMediaError(err) });
    }
  }

  private async createAndSendOffer(peerId: string, entry: PeerEntry, iceRestart = false) {
    const pc = entry.pc;
    if (this.disposed || entry.makingOffer) return;
    if (!iceRestart && pc.signalingState !== 'stable') return;
    try {
      entry.makingOffer = true;
      entry.lastOfferAt = Date.now();
      applyPreferredVideoCodec(pc);
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      if (this.disposed) return;
      try {
        const enhancedSdp = enhanceSdpForHdCalls(offer.sdp, this.videoQuality);
        await pc.setLocalDescription({ type: offer.type, sdp: enhancedSdp });
      } catch {
        await pc.setLocalDescription(offer);
      }
      void this.applySenderEncodingParams(pc);
      if (pc.localDescription) {
        await this.opts?.sendSignal?.(peerId, { type: 'offer', sdp: pc.localDescription.toJSON() });
      }
    } catch {
    } finally {
      entry.makingOffer = false;
    }
  }

  private getOrCreatePeer(peerId: string): PeerEntry {
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({
      iceServers: this.opts?.iceServers?.length ? this.opts.iceServers : DEFAULT_STUN_SERVERS,
      iceTransportPolicy: this.iceTransportPolicy,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
      iceCandidatePoolSize: 4,
    });
    const entry: PeerEntry = {
      pc,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      pendingIce: [],
      signalChain: Promise.resolve(),
      lastOfferAt: 0,
      remoteStream: new MediaStream(),
      audioTrack: null,
      videoTrack: null,
    };
    this.peers.set(peerId, entry);

    const selfId = this.opts?.selfUserId || '';
    const polite = selfId < peerId;

    if (this.localAudioTrack) {
      applyAudioTrackSpeechHint(this.localAudioTrack);
      pc.addTrack(this.localAudioTrack, new MediaStream([this.localAudioTrack]));
    } else {
      try { pc.addTransceiver('audio', { direction: 'recvonly' }); } catch {}
    }
    const activeVideo = this.localScreenTrack || this.localVideoTrack;
    if (activeVideo) {
      applyVideoTrackDetailHint(activeVideo, this.localScreenTrack ? 'detail' : 'motion');
      pc.addTrack(activeVideo, new MediaStream([activeVideo]));
    } else {
      try { pc.addTransceiver('video', { direction: 'recvonly' }); } catch {}
    }
    applyPreferredVideoCodec(pc);
    void this.applySenderEncodingParams(pc);

    pc.onicecandidate = (ev) => {
      if (this.disposed || !ev.candidate) return;
      void this.opts?.sendSignal?.(peerId, { type: 'candidate', candidate: ev.candidate.toJSON() });
    };

    pc.onnegotiationneeded = async () => {
      if (this.disposed) return;
      if (polite && !pc.remoteDescription) return;
      await this.createAndSendOffer(peerId, entry, false);
    };

    pc.ontrack = (ev) => {
      const track = ev.track;
      if (track.kind === 'audio') {
        entry.audioTrack = track;
      } else if (track.kind === 'video') {
        entry.videoTrack = track;
      }
      track.onended = () => {
        if (entry.audioTrack === track) entry.audioTrack = null;
        if (entry.videoTrack === track) entry.videoTrack = null;
        this.rebuildParticipants();
      };
      track.onunmute = () => this.rebuildParticipants();
      this.rebuildParticipants();
    };

    const clearRestartTimer = () => {
      const existingTimer = this.iceRestartTimers.get(peerId);
      if (existingTimer) {
        clearTimeout(existingTimer);
        this.iceRestartTimers.delete(peerId);
      }
    };

    const scheduleIceRestart = (delayMs: number) => {
      if (this.disposed || this.iceRestartTimers.has(peerId)) return;
      const last = this.lastIceRestartAt.get(peerId) || 0;
      if (Date.now() - last < 5000) return;
      const t = setTimeout(async () => {
        this.iceRestartTimers.delete(peerId);
        if (this.disposed) return;
        const st = pc.iceConnectionState;
        if (st === 'connected' || st === 'completed') return;
        this.lastIceRestartAt.set(peerId, Date.now());
        if (!polite) {
          await this.createAndSendOffer(peerId, entry, true);
        } else {
          try { await this.opts?.sendSignal?.(peerId, { type: 'ready', reset: true }); } catch {}
        }
      }, delayMs);
      this.iceRestartTimers.set(peerId, t);
    };

    const isAnyPeerConnected = () =>
      Array.from(this.peers.values()).some(
        (p) => p.pc.connectionState === 'connected' || p.pc.iceConnectionState === 'connected' || p.pc.iceConnectionState === 'completed'
      );

    const syncConnectionPhase = () => {
      if (this.disposed) return;
      const states = Array.from(this.peers.values()).map((p) => p.pc.connectionState);
      const iceStates = Array.from(this.peers.values()).map((p) => p.pc.iceConnectionState);
      if (states.some((s) => s === 'connected') || iceStates.some((s) => s === 'connected' || s === 'completed')) {
        clearRestartTimer();
        if (this.usingRelay && this.webrtcBytesReceived > 0) {
          this.usingRelay = false;
          this.stopRelayAudioCapture();
        }
        void this.applySenderEncodingParams(pc);
        this.emit({ phase: 'connected', connectionQuality: 'excellent' });
      } else if (this.usingRelay) {
        this.emit({ phase: 'connected', connectionQuality: 'good' });
      } else if (states.some((s) => s === 'disconnected') || iceStates.some((s) => s === 'disconnected')) {
        this.emit({ phase: 'reconnecting', connectionQuality: 'poor' });
        scheduleIceRestart(1500);
      } else if (states.length && (states.every((s) => s === 'failed') || iceStates.every((s) => s === 'failed'))) {
        scheduleIceRestart(350);
        if (this.opts?.sendAudioFrame) {
          this.activateAudioRelay();
        } else {
          this.emit({ phase: 'failed', error: 'P2P 音视频连接失败，请检查网络、防火墙或尝试重连。' });
        }
      }
      this.rebuildParticipants();
    };

    pc.onconnectionstatechange = syncConnectionPhase;
    pc.oniceconnectionstatechange = () => {
      if (this.disposed) return;
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        clearRestartTimer();
      } else if (pc.iceConnectionState === 'disconnected') {
        scheduleIceRestart(1500);
      } else if (pc.iceConnectionState === 'failed') {
        scheduleIceRestart(350);
        if (!isAnyPeerConnected() && this.opts?.sendAudioFrame) {
          this.activateAudioRelay();
        }
      }
      syncConnectionPhase();
    };

    if (!polite) {
      setTimeout(() => {
        if (!this.disposed && pc.signalingState === 'stable' && !pc.remoteDescription && !entry.makingOffer) {
          void this.createAndSendOffer(peerId, entry, false);
        }
      }, 60);
    }

    return entry;
  }

  private startAudioCaptureAndMonitor() {
    this.stopAudioCapture();
    if (!this.localAudioTrack) return;
    try {
      const ctx = getSharedAudioContext();
      if (!ctx) return;
      const src = ctx.createMediaStreamSource(new MediaStream([this.localAudioTrack]));
      this.captureSrc = src;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      this.analyser = analyser;
      this.analyserData = new Uint8Array(analyser.frequencyBinCount);

      // Only wire ScriptProcessorNode if WS audio relay is actively engaged
      if (this.usingRelay) {
        this.startRelayAudioCapture();
      }
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    } catch {}
  }

  private startRelayAudioCapture() {
    if (this.captureNode || !this.captureSrc || !this.opts?.sendAudioFrame) return;
    try {
      const ctx = getSharedAudioContext();
      if (!ctx || typeof ctx.createScriptProcessor !== 'function') return;
      const proc = ctx.createScriptProcessor(2048, 1, 1);
      const zeroGain = ctx.createGain();
      zeroGain.gain.value = 0;
      this.captureSrc.connect(proc);
      proc.connect(zeroGain);
      zeroGain.connect(ctx.destination);
      this.captureNode = proc;
      this.captureGain = zeroGain;

      const inRate = ctx.sampleRate || 48000;
      const outRate = 16000;
      const ratio = inRate / outRate;
      const carry: number[] = [];

      proc.onaudioprocess = (ev) => {
        if (this.disposed || !this.usingRelay || !this.micEnabled || !this.localAudioTrack?.enabled) return;
        const isP2pFlowing = this.webrtcBytesReceived > 0 && Array.from(this.peers.values()).some(
          (p) => p.pc.connectionState === 'connected' || p.pc.iceConnectionState === 'connected' || p.pc.iceConnectionState === 'completed'
        );
        if (isP2pFlowing) {
          this.usingRelay = false;
          this.stopRelayAudioCapture();
          return;
        }
        const input = ev.inputBuffer.getChannelData(0);
        for (let i = 0; i < input.length; i++) carry.push(input[i]);
        const neededIn = Math.floor(640 * ratio);
        while (carry.length >= neededIn) {
          const slice = carry.splice(0, neededIn);
          const pcm = new Int16Array(640);
          for (let j = 0; j < 640; j++) {
            const idx = Math.min(slice.length - 1, Math.floor(j * ratio));
            const sample = Math.max(-1, Math.min(1, slice[idx]));
            pcm[j] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
          }
          try { this.opts?.sendAudioFrame?.(int16ToBase64(pcm), outRate); } catch {}
        }
      };
    } catch {}
  }

  private stopRelayAudioCapture() {
    try { this.captureNode?.disconnect(); } catch {}
    try { this.captureGain?.disconnect(); } catch {}
    this.captureNode = null;
    this.captureGain = null;
  }

  private stopAudioCapture() {
    this.stopRelayAudioCapture();
    try { this.captureSrc?.disconnect(); } catch {}
    try { this.analyser?.disconnect(); } catch {}
    this.captureSrc = null;
    this.analyser = null;
    this.analyserData = null;
  }

  private activateAudioRelay() {
    if (this.disposed) return;
    if (this.usingRelay) {
      this.startRelayAudioCapture();
      if (this.state.phase !== 'connected') {
        this.emit({ phase: 'connected', connectionQuality: 'good' });
      }
      return;
    }
    this.usingRelay = true;
    this.startRelayAudioCapture();
    const ctx = getSharedAudioContext();
    if (ctx?.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    this.emit({ phase: 'connected', connectionQuality: 'good' });
  }

  handleRemoteAudioFrame(fromUserId: string, pcmBase64: string, sampleRate: number): void {
    if (this.disposed || !fromUserId || fromUserId === this.opts?.selfUserId || !pcmBase64) return;
    const peer = this.peers.get(fromUserId);
    const peerConnected = !!(peer && (peer.pc.connectionState === 'connected' || peer.pc.iceConnectionState === 'connected' || peer.pc.iceConnectionState === 'completed'));
    if (peerConnected && this.webrtcBytesReceived > 0) {
      return;
    }
    if (!this.usingRelay) {
      this.activateAudioRelay();
    }
    this.remoteAudioFrames += 1;
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
      if (ctx.state === 'suspended') {
        this.emit({ canPlaybackAudio: false });
        return;
      }
    }
    try {
      const floatData = base64ToFloat32(pcmBase64);
      if (!floatData.length) return;
      const sr = Math.max(8000, Math.min(48000, sampleRate || 16000));
      const buf = ctx.createBuffer(1, floatData.length, sr);
      buf.getChannelData(0).set(floatData);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      const now = ctx.currentTime;
      if (this.nextRelayPlayTime < now || this.nextRelayPlayTime > now + 0.32) {
        this.nextRelayPlayTime = now + 0.04;
      }
      src.start(this.nextRelayPlayTime);
      this.nextRelayPlayTime += buf.duration;
      if (!this.state.canPlaybackAudio) this.emit({ canPlaybackAudio: true });
    } catch {}
  }

  private async refreshAudioDiagnostics() {
    if (this.disposed) return;
    let level = 0;
    if (this.analyser && this.analyserData && this.micEnabled && this.localAudioTrack?.enabled) {
      try {
        this.analyser.getByteTimeDomainData(this.analyserData);
        let peak = 0;
        for (let i = 0; i < this.analyserData.length; i++) {
          const v = Math.abs(this.analyserData[i] - 128) / 128;
          if (v > peak) peak = v;
        }
        level = Math.min(100, Math.round(peak * 220));
      } catch {}
    }
    this.localAudioLevel = level;

    let bytesSent = 0;
    let bytesReceived = 0;
    let outVideoBytesTotal = 0;
    let inVideoBytesTotal = 0;
    let iceState = 'new';
    let rttMs: number | undefined;
    let jitterMs: number | undefined;
    let packetsReceived = 0;
    let packetsLost = 0;
    let transportProtocol: string | undefined;
    let iceCandidateType: string | undefined;
    let videoSendWidth: number | undefined;
    let videoSendHeight: number | undefined;
    let videoSendFps: number | undefined;
    let videoRecvWidth: number | undefined;
    let videoRecvHeight: number | undefined;
    let videoRecvFps: number | undefined;
    let videoCodec: string | undefined;
    let audioCodec: string | undefined;
    let qualityLimitationReason: string | undefined;

    for (const [, entry] of this.peers.entries()) {
      iceState = entry.pc.iceConnectionState || entry.pc.connectionState || iceState;
      try {
        const stats = await entry.pc.getStats();
        let selectedPairId: string | null = null;
        const localCandidates = new Map<string, any>();
        const codecs = new Map<string, string>();
        stats.forEach((rep: any) => {
          if (rep.type === 'codec' && rep.mimeType) {
            codecs.set(rep.id, String(rep.mimeType).replace(/^(video|audio)\//i, '').toUpperCase());
          }
          if (rep.type === 'transport' && rep.selectedCandidatePairId) {
            selectedPairId = rep.selectedCandidatePairId;
          }
          if (rep.type === 'local-candidate') {
            localCandidates.set(rep.id, rep);
          }
        });
        stats.forEach((rep: any) => {
          if (rep.type === 'outbound-rtp' && (rep.kind === 'audio' || rep.mediaType === 'audio')) {
            bytesSent += Number(rep.bytesSent || 0);
            if (!audioCodec && rep.codecId && codecs.has(rep.codecId)) audioCodec = codecs.get(rep.codecId);
          }
          if (rep.type === 'outbound-rtp' && (rep.kind === 'video' || rep.mediaType === 'video')) {
            bytesSent += Number(rep.bytesSent || 0);
            outVideoBytesTotal += Number(rep.bytesSent || 0);
            if (typeof rep.frameWidth === 'number' && rep.frameWidth > 0) videoSendWidth = rep.frameWidth;
            if (typeof rep.frameHeight === 'number' && rep.frameHeight > 0) videoSendHeight = rep.frameHeight;
            if (typeof rep.framesPerSecond === 'number') videoSendFps = Math.round(rep.framesPerSecond);
            if (!videoCodec && rep.codecId && codecs.has(rep.codecId)) videoCodec = codecs.get(rep.codecId);
            if (rep.qualityLimitationReason && rep.qualityLimitationReason !== 'none') {
              qualityLimitationReason = rep.qualityLimitationReason;
            }
          }
          if (rep.type === 'inbound-rtp' && (rep.kind === 'audio' || rep.mediaType === 'audio')) {
            bytesReceived += Number(rep.bytesReceived || 0);
            packetsReceived += Number(rep.packetsReceived || 0);
            packetsLost += Math.max(0, Number(rep.packetsLost || 0));
            if (!audioCodec && rep.codecId && codecs.has(rep.codecId)) audioCodec = codecs.get(rep.codecId);
            if (typeof rep.jitter === 'number') {
              const jMs = Math.round(rep.jitter * 1000);
              jitterMs = jitterMs === undefined ? jMs : Math.max(jitterMs, jMs);
            }
          }
          if (rep.type === 'inbound-rtp' && (rep.kind === 'video' || rep.mediaType === 'video')) {
            bytesReceived += Number(rep.bytesReceived || 0);
            inVideoBytesTotal += Number(rep.bytesReceived || 0);
            packetsReceived += Number(rep.packetsReceived || 0);
            packetsLost += Math.max(0, Number(rep.packetsLost || 0));
            if (typeof rep.frameWidth === 'number' && rep.frameWidth > 0) videoRecvWidth = rep.frameWidth;
            if (typeof rep.frameHeight === 'number' && rep.frameHeight > 0) videoRecvHeight = rep.frameHeight;
            if (typeof rep.framesPerSecond === 'number') videoRecvFps = Math.round(rep.framesPerSecond);
            if (!videoCodec && rep.codecId && codecs.has(rep.codecId)) videoCodec = codecs.get(rep.codecId);
            if (typeof rep.jitter === 'number') {
              const jMs = Math.round(rep.jitter * 1000);
              jitterMs = jitterMs === undefined ? jMs : Math.max(jitterMs, jMs);
            }
          }
          if (rep.type === 'remote-inbound-rtp' && typeof rep.roundTripTime === 'number') {
            const ms = Math.round(rep.roundTripTime * 1000);
            rttMs = rttMs === undefined ? ms : Math.max(rttMs, ms);
          }
          if (rep.type === 'candidate-pair' && (rep.selected || rep.nominated || rep.id === selectedPairId)) {
            if (typeof rep.currentRoundTripTime === 'number') {
              const ms = Math.round(rep.currentRoundTripTime * 1000);
              rttMs = rttMs === undefined ? ms : Math.max(rttMs, ms);
            }
            const lc = localCandidates.get(rep.localCandidateId);
            if (lc) {
              transportProtocol = lc.protocol || transportProtocol;
              iceCandidateType = lc.candidateType || iceCandidateType;
            }
          }
        });
      } catch {}
    }

    const nowMs = Date.now();
    let videoOutboundKbps: number | undefined;
    let videoInboundKbps: number | undefined;
    if (this.prevVideoAt > 0) {
      const dtSec = Math.max(0.25, (nowMs - this.prevVideoAt) / 1000);
      if (outVideoBytesTotal >= this.prevOutVideoBytes) {
        videoOutboundKbps = Math.round(((outVideoBytesTotal - this.prevOutVideoBytes) * 8) / dtSec / 1000);
      }
      if (inVideoBytesTotal >= this.prevInVideoBytes) {
        videoInboundKbps = Math.round(((inVideoBytesTotal - this.prevInVideoBytes) * 8) / dtSec / 1000);
      }
    }
    this.prevOutVideoBytes = outVideoBytesTotal;
    this.prevInVideoBytes = inVideoBytesTotal;
    this.prevVideoAt = nowMs;

    // Use windowed delta packet loss so sudden network bursts trigger instant protection and recovery
    const deltaRecv = Math.max(0, packetsReceived - this.prevPacketsReceived);
    const deltaLost = Math.max(0, packetsLost - this.prevPacketsLost);
    this.prevPacketsReceived = packetsReceived;
    this.prevPacketsLost = packetsLost;
    const deltaTotal = deltaRecv + deltaLost;
    const packetLossPct = deltaTotal >= 8 ? Number(((deltaLost / deltaTotal) * 100).toFixed(1)) : 0;

    const cpuOrBwLimited =
      (qualityLimitationReason === 'cpu' || qualityLimitationReason === 'bandwidth') &&
      typeof videoSendFps === 'number' &&
      videoSendFps > 0 &&
      videoSendFps < 16;
    const severeLoss =
      packetLossPct > 5.5 ||
      (typeof rttMs === 'number' && rttMs > 360) ||
      iceState === 'disconnected';
    const moderateLoss =
      packetLossPct > 2.2 ||
      (typeof rttMs === 'number' && rttMs > 210) ||
      cpuOrBwLimited;
    const weakNetwork = severeLoss || moderateLoss;

    // 弱网时调大远端音频抖动缓冲，减少断续/杂音感；正常时恢复默认
    for (const entry of this.peers.values()) {
      try {
        for (const receiver of entry.pc.getReceivers()) {
          if (receiver.track?.kind === 'audio') applyJitterBufferTarget(receiver, weakNetwork);
        }
      } catch {}
    }
    // 极端弱网（持续严重丢包）自动暂停摄像头保音频；网络恢复后自动恢复（屏幕共享不动）
    if (this.localVideoTrack && !this.screenShareEnabled) {
      if (severeLoss && this.badNetStreak >= 2 && !this.autoPausedVideo && this.cameraEnabled) {
        this.autoPausedVideo = true;
        this.localVideoTrack.enabled = false;
      } else if (!weakNetwork && this.autoPausedVideo) {
        this.autoPausedVideo = false;
        this.localVideoTrack.enabled = this.cameraEnabled;
      }
    }

    if (this.cameraEnabled || this.screenShareEnabled || this.opts?.kind === 'video') {
      if (severeLoss) {
        this.badNetStreak += 1;
        this.goodNetStreak = 0;
        if (this.badNetStreak >= 1 && this.bitrateTier !== 'low') {
          this.bitrateTier = 'low';
          void this.applyVideoBitrateCap(this.bitrateTier);
        }
      } else if (moderateLoss) {
        this.badNetStreak += 1;
        this.goodNetStreak = 0;
        // 持续中度丢包时逐档下调（ultra→high→medium→low），避免停在 medium 档继续卡顿；
        // 每降一档清零计数，丢包不止就继续降，网络恢复后由 goodNetStreak 逐档升回
        if (this.badNetStreak >= 2 && this.bitrateTier !== 'low') {
          this.bitrateTier = this.bitrateTier === 'ultra' ? 'high' : this.bitrateTier === 'high' ? 'medium' : 'low';
          this.badNetStreak = 0;
          void this.applyVideoBitrateCap(this.bitrateTier);
        }
      } else {
        this.badNetStreak = 0;
        this.goodNetStreak += 1;
        if (this.goodNetStreak >= 4 && this.bitrateTier !== 'ultra') {
          this.bitrateTier = this.bitrateTier === 'low' ? 'medium' : this.bitrateTier === 'medium' ? 'high' : 'ultra';
          this.goodNetStreak = 0;
          void this.applyVideoBitrateCap(this.bitrateTier);
        }
      }
    }

    this.webrtcBytesReceived = bytesReceived;
    const p2pConnected = Array.from(this.peers.values()).some(
      (p) => p.pc.connectionState === 'connected' || p.pc.iceConnectionState === 'connected' || p.pc.iceConnectionState === 'completed'
    );
    if (this.usingRelay && p2pConnected && bytesReceived > 0) {
      this.usingRelay = false;
      this.stopRelayAudioCapture();
    }
    const nextConnectionQuality = severeLoss
      ? 'poor'
      : this.usingRelay || moderateLoss
        ? 'good'
        : p2pConnected
          ? 'excellent'
          : this.state.connectionQuality;
    const nextPhasePatch: Partial<CallMediaState> =
      this.usingRelay && this.state.phase !== 'connected'
        ? { phase: 'connected', connectionQuality: nextConnectionQuality }
        : { connectionQuality: nextConnectionQuality };

    const displayWidth = videoRecvWidth || videoSendWidth;
    const displayHeight = videoRecvHeight || videoSendHeight;
    const displayFps = videoRecvFps ?? videoSendFps;
    const videoBitrateKbps = (videoInboundKbps || 0) > 0 ? videoInboundKbps : videoOutboundKbps;

    this.emit({
      ...nextPhasePatch,
      weakNetwork,
      audioStats: {
        localLevel: this.localAudioLevel,
        iceState,
        bytesSent,
        bytesReceived,
        usingRelay: this.usingRelay,
        hasLocalAudio: !!this.localAudioTrack,
        remoteAudioFrames: this.remoteAudioFrames,
        rttMs,
        packetLossPct,
        jitterMs,
        weakNetwork,
        transportProtocol,
        iceCandidateType,
        videoWidth: displayWidth,
        videoHeight: displayHeight,
        videoFps: displayFps,
        videoBitrateKbps,
        videoOutboundKbps,
        videoInboundKbps,
        videoSendWidth,
        videoSendHeight,
        videoSendFps,
        videoRecvWidth,
        videoRecvHeight,
        videoRecvFps,
        videoCodec,
        audioCodec,
        qualityLimitationReason: qualityLimitationReason || 'none',
        bitrateTier: this.bitrateTier,
        iceTransportPolicy: this.iceTransportPolicy,
        audioProcessing: this.audioProcessing || undefined,
      },
    });
  }

  private async applySenderEncodingParams(pc: RTCPeerConnection, tier: BitrateTier = this.bitrateTier) {
    const preset = VIDEO_QUALITY_PRESETS[this.videoQuality] || VIDEO_QUALITY_PRESETS.hd720;
    const baseMaxBitrate = this.screenShareEnabled ? Math.max(3_200_000, preset.maxBitrate) : preset.maxBitrate;
    const baseFps = this.screenShareEnabled ? 24 : this.videoQuality === 'sd480' ? 24 : Math.max(preset.fps, this.targetFps);

    const tierScale = tier === 'ultra' ? 1 : tier === 'high' ? 0.72 : tier === 'medium' ? 0.46 : 0.24;
    // low 档把视频码率下限再压低，给音频留足带宽，弱网下先保声音不断、画面降清不卡
    const videoBitrate = Math.max(tier === 'low' ? 150_000 : 220_000, Math.round(baseMaxBitrate * tierScale));
    const videoFps = tier === 'low' ? 18 : tier === 'medium' ? Math.min(24, baseFps) : tier === 'high' ? Math.min(28, baseFps) : baseFps;
    const scaleDown = this.screenShareEnabled
      ? (tier === 'low' ? 1.5 : 1)
      : tier === 'low'
        ? 2
        : tier === 'medium'
          ? 1.5
          : 1;

    const videoSender = this.findSender(pc, 'video');
    if (videoSender && typeof videoSender.getParameters === 'function' && typeof videoSender.setParameters === 'function') {
      try {
        const params: any = videoSender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        // Maintain smooth framerate by default so calls never turn into frozen slideshows
        params.degradationPreference = this.screenShareEnabled
          ? 'maintain-resolution'
          : this.clarityMode === 'clarity'
            ? 'balanced'
            : 'maintain-framerate';
        params.encodings[0].maxBitrate = videoBitrate;
        params.encodings[0].maxFramerate = videoFps;
        params.encodings[0].scaleResolutionDownBy = scaleDown;
        // Keep video below audio QoS priority so voice stays crystal-clear under congestion
        params.encodings[0].priority = tier === 'low' ? 'low' : 'medium';
        params.encodings[0].networkPriority = tier === 'low' ? 'low' : 'medium';
        await videoSender.setParameters(params);
      } catch {}
    }

    const audioSender = this.findSender(pc, 'audio');
    if (audioSender && typeof audioSender.getParameters === 'function' && typeof audioSender.setParameters === 'function') {
      try {
        const params: any = audioSender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = 48_000;
        params.encodings[0].priority = 'high';
        params.encodings[0].networkPriority = 'high';
        await audioSender.setParameters(params);
      } catch {}
    }
  }

  private async applyVideoBitrateCap(tier: BitrateTier) {
    for (const [, entry] of this.peers.entries()) {
      await this.applySenderEncodingParams(entry.pc, tier);
    }
  }

  async setVideoQuality(quality: CallVideoQuality) {
    this.videoQuality = quality;
    this.bitrateTier = 'high';
    this.badNetStreak = 0;
    this.goodNetStreak = 0;
    setPreferredVideoQuality(quality);
    this.emit({ videoQuality: quality });
    const preset = VIDEO_QUALITY_PRESETS[quality] || VIDEO_QUALITY_PRESETS.hd720;
    const effectiveFps = quality === 'sd480' ? 24 : Math.max(preset.fps, this.targetFps);
    if (this.localVideoTrack && typeof this.localVideoTrack.applyConstraints === 'function') {
      try {
        await this.localVideoTrack.applyConstraints({
          width: { ideal: preset.width },
          height: { ideal: preset.height },
          frameRate: { ideal: effectiveFps },
        });
      } catch {}
      applyVideoTrackDetailHint(this.localVideoTrack, 'motion');
    }
    await this.applyVideoBitrateCap(this.bitrateTier);
  }

  async setTargetFps(fps: 30 | 60) {
    this.targetFps = fps;
    setPreferredCallFps(fps);
    this.emit({ targetFps: fps });
    if (this.localVideoTrack && typeof this.localVideoTrack.applyConstraints === 'function') {
      const preset = VIDEO_QUALITY_PRESETS[this.videoQuality] || VIDEO_QUALITY_PRESETS.hd720;
      const effectiveFps = this.videoQuality === 'sd480' ? 24 : Math.max(preset.fps, fps);
      try {
        await this.localVideoTrack.applyConstraints({
          width: { ideal: preset.width },
          height: { ideal: preset.height },
          frameRate: { ideal: effectiveFps },
        });
      } catch {}
      applyVideoTrackDetailHint(this.localVideoTrack, 'motion');
    }
    await this.applyVideoBitrateCap(this.bitrateTier);
  }

  async setClarityMode(mode: CallClarityMode) {
    this.clarityMode = mode;
    setPreferredClarityMode(mode);
    this.emit({ clarityMode: mode });
    await this.applyVideoBitrateCap(this.bitrateTier);
  }

  async connect(opts: CallMediaOptions): Promise<void> {
    if (this.peers.size > 0 || this.localAudioTrack || this.localVideoTrack || this.localScreenTrack) {
      await this.disconnect('replace');
    }
    this.disposed = false;
    this.mediaReady = false;
    this.preMediaSignals = [];
    this.opts = opts;
    this.pollAfterSeq = 0;
    this.seenSeqs.clear();
    this.usingRelay = false;
    this.remoteAudioFrames = 0;
    this.webrtcBytesReceived = 0;
    this.nextRelayPlayTime = 0;
    this.iceTransportPolicy = opts.iceTransportPolicy || 'all';
    this.bitrateTier = 'high';
    this.badNetStreak = 0;
    this.goodNetStreak = 0;
    this.videoQuality = opts.initialVideoQuality || getPreferredVideoQuality();
    this.targetFps = opts.initialTargetFps || getPreferredCallFps();
    this.clarityMode = opts.initialClarityMode || getPreferredClarityMode();
    this.prevOutVideoBytes = 0;
    this.prevInVideoBytes = 0;
    this.prevVideoAt = 0;
    this.prevPacketsReceived = 0;
    this.prevPacketsLost = 0;
    this.lastConnectedPollAt = 0;

    const devs = await listAllMediaDeviceOptions();
    this.state = {
      phase: 'acquiring',
      canPlaybackAudio: true,
      videoQuality: this.videoQuality,
      targetFps: this.targetFps,
      clarityMode: this.clarityMode,
      participants: {},
      roomName: opts.roomName,
      supportsOutputSelection: supportsSinkIdSelection(),
      audioOutputDevices: devs.audioOutputs,
      selectedAudioOutputId: devs.audioOutputs[0]?.deviceId || 'default',
      audioInputDevices: devs.audioInputs,
      videoInputDevices: devs.videoInputs,
    };
    this.emit();

    await this.acquireInitialMedia(opts);
    if (this.disposed) return;

    await this.refreshDeviceLists();
    this.startAudioCaptureAndMonitor();

    if (typeof navigator !== 'undefined' && navigator.mediaDevices) {
      this.deviceChangeHandler = () => { void this.refreshDeviceLists(); };
      navigator.mediaDevices.addEventListener?.('devicechange', this.deviceChangeHandler);
    }

    // 网络切换（WiFi↔流量）恢复时立刻对未连通的 peer 做 ICE restart，
    // 不等 disconnected 状态慢慢触发，尽量缩短断线重连的空窗
    this.onlineHandler = () => {
      if (this.disposed) return;
      const selfId = this.opts?.selfUserId || '';
      for (const [peerId, entry] of this.peers.entries()) {
        const st = entry.pc.iceConnectionState;
        if (st === 'connected' || st === 'completed') continue;
        const last = this.lastIceRestartAt.get(peerId) || 0;
        if (Date.now() - last < 5000) continue;
        this.lastIceRestartAt.set(peerId, Date.now());
        if (!(selfId < peerId)) {
          void this.createAndSendOffer(peerId, entry, true);
        } else {
          try { void this.opts?.sendSignal?.(peerId, { type: 'ready', reset: true }); } catch {}
        }
      }
    };
    if (typeof window !== 'undefined') window.addEventListener('online', this.onlineHandler);

    this.mediaReady = true;
    this.emit({ phase: this.usingRelay ? 'connected' : 'connecting' });
    if (opts.reconnect && opts.pollSignals) {
      try {
        const cur = await opts.pollSignals(Number.MAX_SAFE_INTEGER);
        if (typeof cur?.lastSeq === 'number' && cur.lastSeq > this.pollAfterSeq) {
          this.pollAfterSeq = cur.lastSeq;
        }
      } catch {}
    }
    const others = (opts.participantIds || []).filter((id) => id && id !== opts.selfUserId);
    for (const peerId of others) {
      this.getOrCreatePeer(peerId);
    }
    this.rebuildParticipants();

    if (this.preMediaSignals.length > 0) {
      const queued = [...this.preMediaSignals];
      this.preMediaSignals = [];
      for (const item of queued) {
        await this.handleRemoteSignal(item.fromUserId, item.signal, item.seq);
      }
    }

    try { await opts.sendSignal?.(undefined, { type: 'ready', ...(opts.reconnect ? { reset: true } : {}) }); } catch {}

    if (opts.sendAudioFrame) {
      this.relayFallbackTimer = setTimeout(() => {
        if (this.disposed) return;
        const connected = Array.from(this.peers.values()).some(
          (p) => p.pc.connectionState === 'connected' || p.pc.iceConnectionState === 'connected' || p.pc.iceConnectionState === 'completed'
        );
        if (!connected) {
          this.activateAudioRelay();
        }
      }, 4200);
    }

    // Balanced 1.8s diagnostics interval avoids React re-render storms while keeping adaptive QoS responsive
    this.statsTimer = setInterval(() => {
      void this.refreshAudioDiagnostics();
    }, 1800);

    if (opts.pollSignals) {
      const pull = async () => {
        if (this.disposed || this.pollingInFlight || !opts.pollSignals) return;
        // Once WebRTC P2P is stably connected, throttle HTTP fallback polling to every 5s
        const allConnected =
          this.peers.size > 0 &&
          Array.from(this.peers.values()).every(
            (p) => p.pc.connectionState === 'connected' || p.pc.iceConnectionState === 'connected' || p.pc.iceConnectionState === 'completed'
          );
        const now = Date.now();
        if (allConnected && now - this.lastConnectedPollAt < 5000) {
          return;
        }
        this.lastConnectedPollAt = now;
        this.pollingInFlight = true;
        try {
          const d = await opts.pollSignals(this.pollAfterSeq);
          for (const item of d?.signals || []) {
            if (item?.fromUserId && item?.signal) {
              await this.handleRemoteSignal(item.fromUserId, item.signal, item.seq);
            }
          }
          if (typeof d?.lastSeq === 'number' && d.lastSeq > this.pollAfterSeq) {
            this.pollAfterSeq = d.lastSeq;
          }
        } catch {
        } finally {
          this.pollingInFlight = false;
        }
      };
      void pull();
      this.pollTimer = setInterval(() => { void pull(); }, 950);
    }
  }

  async handleRemoteSignal(fromUserId: string, signal: any, seq?: number): Promise<void> {
    if (this.disposed || !fromUserId || fromUserId === this.opts?.selfUserId || !signal) return;
    if (!this.mediaReady) {
      if (typeof seq === 'number' && this.preMediaSignals.some((x) => x.seq === seq)) return;
      this.preMediaSignals.push({ fromUserId, signal, seq });
      return;
    }
    if (typeof seq === 'number') {
      if (this.seenSeqs.has(seq)) return;
      this.seenSeqs.add(seq);
    }

    const entry = this.getOrCreatePeer(fromUserId);
    entry.signalChain = entry.signalChain
      .then(() => this.processPeerSignal(fromUserId, entry, signal))
      .catch(() => {});
    await entry.signalChain;
  }

  private async processPeerSignal(fromUserId: string, entry: PeerEntry, signal: any): Promise<void> {
    if (this.disposed) return;
    const pc = entry.pc;
    const selfId = this.opts?.selfUserId || '';
    const polite = selfId < fromUserId;

    if (signal.type === 'ready') {
      if (signal.reset) entry.pendingIce = [];
      if (!polite && (signal.reset || pc.connectionState !== 'connected') && !entry.makingOffer) {
        const recentlyOffered = Date.now() - entry.lastOfferAt < 350;
        if (signal.reset || !recentlyOffered || pc.remoteDescription) {
          await this.createAndSendOffer(fromUserId, entry, !!pc.remoteDescription || !!signal.reset);
        }
      }
      return;
    }

    if (signal.type === 'offer' || signal.type === 'answer') {
      const desc = signal.sdp;
      if (!desc) return;
      const offerCollision =
        desc.type === 'offer' &&
        (entry.makingOffer || pc.signalingState !== 'stable');
      entry.ignoreOffer = !polite && offerCollision;
      if (entry.ignoreOffer) return;

      if (desc.type === 'answer' && pc.signalingState !== 'have-local-offer') {
        return;
      }

      if (offerCollision && polite && pc.signalingState === 'have-local-offer') {
        try {
          await pc.setLocalDescription({ type: 'rollback' });
        } catch {}
      }

      entry.isSettingRemoteAnswerPending = desc.type === 'answer';
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(desc));
      } finally {
        entry.isSettingRemoteAnswerPending = false;
      }

      while (entry.pendingIce.length > 0) {
        const cand = entry.pendingIce.shift()!;
        try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {}
      }

      if (desc.type === 'offer') {
        applyPreferredVideoCodec(pc);
        const answer = await pc.createAnswer();
        try {
          const enhancedSdp = enhanceSdpForHdCalls(answer.sdp, this.videoQuality);
          await pc.setLocalDescription({ type: answer.type, sdp: enhancedSdp });
        } catch {
          await pc.setLocalDescription(answer);
        }
        void this.applySenderEncodingParams(pc);
        if (pc.localDescription) {
          await this.opts?.sendSignal?.(fromUserId, { type: 'answer', sdp: pc.localDescription.toJSON() });
        }
      }
      return;
    }

    if (signal.type === 'candidate' && signal.candidate) {
      try {
        if (!pc.remoteDescription) {
          entry.pendingIce.push(signal.candidate);
        } else {
          await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
        }
      } catch {
      }
    }
  }

  private async replaceAudioTrackOnPeers(newTrack: MediaStreamTrack | null) {
    for (const [peerId, entry] of this.peers.entries()) {
      const sender = this.findSender(entry.pc, 'audio');
      if (sender) {
        await sender.replaceTrack(newTrack);
        const tr = entry.pc.getTransceivers().find((x) => x.sender === sender);
        if (tr && newTrack && tr.direction === 'recvonly') {
          try { tr.direction = 'sendrecv'; } catch {}
          await this.createAndSendOffer(peerId, entry, false);
        }
      } else if (newTrack) {
        entry.pc.addTrack(newTrack, new MediaStream([newTrack]));
        await this.createAndSendOffer(peerId, entry, false);
      }
      void this.applySenderEncodingParams(entry.pc);
    }
  }

  private async replaceVideoTrackOnPeers(newTrack: MediaStreamTrack | null) {
    applyVideoTrackDetailHint(newTrack, this.localScreenTrack ? 'detail' : 'motion');
    for (const [peerId, entry] of this.peers.entries()) {
      const sender = this.findSender(entry.pc, 'video');
      if (sender) {
        await sender.replaceTrack(newTrack);
        const tr = entry.pc.getTransceivers().find((t) => t.sender === sender);
        if (tr && newTrack && tr.direction === 'recvonly') {
          try { tr.direction = 'sendrecv'; } catch {}
          await this.createAndSendOffer(peerId, entry, false);
        }
      } else if (newTrack) {
        entry.pc.addTrack(newTrack, new MediaStream([newTrack]));
        await this.createAndSendOffer(peerId, entry, false);
      }
      void this.applySenderEncodingParams(entry.pc);
    }
  }

  async setMicrophoneEnabled(enabled: boolean) {
    this.micEnabled = enabled;
    if (enabled && !this.localAudioTrack && hasLocalMediaSupport()) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: buildHdAudioConstraints(this.selectedAudioDeviceId),
          video: false,
        });
        const t = s.getAudioTracks()[0] || null;
        if (t) {
          this.localAudioTrack = t;
          applyAudioTrackSpeechHint(t);
          this.audioProcessing = verifyAndRepairAudioTrack(t);
          this.emit({ micError: undefined });
          this.startAudioCaptureAndMonitor();
          await this.replaceAudioTrackOnPeers(t);
        }
      } catch (e: any) {
        this.emit({ micError: friendlyMediaError(e) });
      }
    }
    if (this.localAudioTrack) this.localAudioTrack.enabled = enabled;
    await this.refreshDeviceLists();
    this.rebuildParticipants();
  }

  async setCameraEnabled(enabled: boolean) {
    this.cameraEnabled = enabled;
    if (enabled && !this.localVideoTrack && hasLocalMediaSupport()) {
      try {
        const t = await acquireCameraTrackWithLadder(
          this.videoQuality,
          this.facingMode,
          this.targetFps,
          this.selectedVideoDeviceId
        );
        if (t) {
          this.localVideoTrack = t;
          if (!this.screenShareEnabled) await this.replaceVideoTrackOnPeers(t);
        }
      } catch (e: any) {
        this.cameraEnabled = false;
        this.emit({ error: friendlyMediaError(e) });
      }
    }
    if (this.localVideoTrack) this.localVideoTrack.enabled = enabled;
    await this.refreshDeviceLists();
    this.rebuildParticipants();
  }

  async switchCamera() {
    if (!hasLocalMediaSupport()) return;
    const devs = this.state.videoInputDevices || [];
    if (devs.length > 1 && this.selectedVideoDeviceId) {
      const idx = Math.max(0, devs.findIndex((d) => d.deviceId === this.selectedVideoDeviceId));
      const nextDev = devs[(idx + 1) % devs.length];
      await this.setVideoInputDevice(nextDev.deviceId);
      return;
    }
    this.facingMode = this.facingMode === 'user' ? 'environment' : 'user';
    this.selectedVideoDeviceId = undefined;
    try {
      const old = this.localVideoTrack;
      try { old?.stop(); } catch {}
      const next = await acquireCameraTrackWithLadder(this.videoQuality, this.facingMode, this.targetFps, undefined);
      if (next) {
        next.enabled = this.cameraEnabled;
        this.localVideoTrack = next;
        if (!this.screenShareEnabled) await this.replaceVideoTrackOnPeers(next);
      }
    } catch (e: any) {
      this.emit({ error: friendlyMediaError(e) });
    }
    await this.refreshDeviceLists();
    this.rebuildParticipants();
  }

  async setVideoInputDevice(deviceId: string) {
    if (!hasLocalMediaSupport() || !deviceId) return;
    this.selectedVideoDeviceId = deviceId;
    this.emit({ selectedVideoInputId: deviceId });
    try {
      const old = this.localVideoTrack;
      try { old?.stop(); } catch {}
      const next = await acquireCameraTrackWithLadder(this.videoQuality, this.facingMode, this.targetFps, deviceId);
      if (next) {
        next.enabled = this.cameraEnabled;
        this.localVideoTrack = next;
        if (!this.screenShareEnabled) await this.replaceVideoTrackOnPeers(next);
      }
    } catch (e: any) {
      this.emit({ error: friendlyMediaError(e) });
    }
    await this.refreshDeviceLists();
    this.rebuildParticipants();
  }

  async setAudioInputDevice(deviceId: string) {
    if (!hasLocalMediaSupport() || !deviceId) return;
    this.selectedAudioDeviceId = deviceId;
    this.emit({ selectedAudioInputId: deviceId });
    try {
      const old = this.localAudioTrack;
      const s = await navigator.mediaDevices.getUserMedia({
        audio: buildHdAudioConstraints(deviceId),
        video: false,
      });
      const next = s.getAudioTracks()[0] || null;
      if (next) {
        next.enabled = this.micEnabled;
        this.localAudioTrack = next;
        this.startAudioCaptureAndMonitor();
        await this.replaceAudioTrackOnPeers(next);
        try { old?.stop(); } catch {}
      }
    } catch (e: any) {
      this.emit({ error: friendlyMediaError(e) });
    }
    await this.refreshDeviceLists();
    this.rebuildParticipants();
  }

  async setScreenShareEnabled(enabled: boolean) {
    if (enabled) {
      if (!(navigator.mediaDevices as any)?.getDisplayMedia) {
        this.emit({ error: '当前设备浏览器不支持屏幕共享。' });
        return;
      }
      try {
        let s: MediaStream;
        try {
          s = await (navigator.mediaDevices as any).getDisplayMedia({
            video: {
              width: { ideal: 1920, max: 2560 },
              height: { ideal: 1080, max: 1440 },
              frameRate: { ideal: 30, max: 60 },
            },
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          });
        } catch {
          s = await (navigator.mediaDevices as any).getDisplayMedia({ video: true, audio: false });
        }
        const t = s.getVideoTracks()[0] || null;
        if (!t) return;
        applyVideoTrackDetailHint(t, 'detail');
        this.localScreenTrack = t;
        this.screenShareEnabled = true;
        t.onended = () => { void this.setScreenShareEnabled(false); };
        await this.replaceVideoTrackOnPeers(t);
      } catch (e: any) {
        this.emit({ error: friendlyMediaError(e) });
      }
    } else {
      const old = this.localScreenTrack;
      this.localScreenTrack = null;
      this.screenShareEnabled = false;
      try { old?.stop(); } catch {}
      await this.replaceVideoTrackOnPeers(this.cameraEnabled ? this.localVideoTrack : null);
    }
    this.rebuildParticipants();
  }

  async setAudioOutputDevice(deviceId: string) {
    this.emit({ selectedAudioOutputId: deviceId || 'default' });
  }

  async setIceTransportPolicy(policy: RTCIceTransportPolicy) {
    this.iceTransportPolicy = policy;
    for (const [peerId, entry] of this.peers.entries()) {
      try {
        if (typeof entry.pc.setConfiguration === 'function') {
          entry.pc.setConfiguration({
            iceServers: this.opts?.iceServers?.length ? this.opts.iceServers : DEFAULT_STUN_SERVERS,
            iceTransportPolicy: policy,
          });
        }
        await this.createAndSendOffer(peerId, entry, true);
      } catch {}
    }
    this.emit({ phase: 'reconnecting' });
  }

  async startAudioPlayback() {
    const unlocked = await unlockCallAudioContext();
    this.emit({ canPlaybackAudio: unlocked || true });
  }

  async disconnect(reason = 'leave') {
    this.disposed = reason !== 'replace';
    this.mediaReady = false;
    this.preMediaSignals = [];
    this.usingRelay = false;
    this.seenSeqs.clear();
    if (this.deviceChangeHandler && typeof navigator !== 'undefined' && navigator.mediaDevices) {
      navigator.mediaDevices.removeEventListener?.('devicechange', this.deviceChangeHandler);
      this.deviceChangeHandler = null;
    }
    if (this.onlineHandler && typeof window !== 'undefined') {
      window.removeEventListener('online', this.onlineHandler);
      this.onlineHandler = null;
    }
    for (const t of this.iceRestartTimers.values()) clearTimeout(t);
    this.iceRestartTimers.clear();
    this.lastIceRestartAt.clear();
    if (this.relayFallbackTimer) {
      clearTimeout(this.relayFallbackTimer);
      this.relayFallbackTimer = null;
    }
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.stopAudioCapture();
    for (const [, entry] of this.peers.entries()) {
      try { entry.pc.close(); } catch {}
    }
    this.peers.clear();
    for (const t of [this.localAudioTrack, this.localVideoTrack, this.localScreenTrack]) {
      try { t?.stop(); } catch {}
    }
    this.localAudioTrack = null;
    this.localVideoTrack = null;
    this.localScreenTrack = null;
    this.screenShareEnabled = false;
    if (reason !== 'replace') this.emit({ phase: 'disconnected', participants: {} });
    else this.state.participants = {};
  }
}

export function createCallMediaSession(provider?: string): ICallMediaSession {
  if (provider === 'livekit') return new LiveKitCallSession();
  return new WebRTCCallSession();
}

export function friendlyMediaError(e: any): string {
  const name = String(e?.name || '');
  const msg = String(e?.message || e || '');
  if (name === 'NotAllowedError' || /Permission denied|not allowed/i.test(msg)) return '麦克风/摄像头权限被拒绝，请在浏览器地址栏允许访问。';
  if (name === 'NotFoundError' || /Requested device not found/i.test(msg)) return '未检测到可用的麦克风或摄像头设备。';
  if (name === 'NotReadableError' || /Could not start|Device in use/i.test(msg)) return '麦克风/摄像头正被其他应用占用。';
  if (name === 'OverconstrainedError') return '当前设备不支持所请求的摄像头分辨率或模式。';
  if (/MEDIA_NOT_CONFIGURED/i.test(msg)) return '媒体服务未配置。';
  if (/MEDIA_SDK_UNAVAILABLE/i.test(msg)) return '服务端媒体 SDK 不可用。';
  return msg || '音视频媒体连接异常';
}
