import { useEffect, useSyncExternalStore } from 'react';
import { apiUrl } from '../../apiBase.ts';

// 夫妻语音/视频通话引擎（全局单例）：通话状态不绑在 AI 中心面板上，
// 悬浮伙伴的全局弹框和 AI 中心的夫妻聊天面板共用同一份状态，
// 所以在任何页面都能原地接听、显示通话中、直接挂断。
// 信令走服务器状态式通道（/api/partner/call/*）：offer/answer/ICE 候选
// 存在服务器可重复读，不再走「取走即清」的传话队列，来电不会丢。
// 视频：建连时预协商一条视频通道，开/关摄像头只换轨道不重新协商；
// 本地声音绝不在本机播放（只播对方的），麦克风开回声消除/降噪，防回声。

export type CoupleCallPhase = 'idle' | 'calling' | 'ringing' | 'connecting' | 'connected';

export interface CoupleCallSnapshot {
  phase: CoupleCallPhase;
  isCaller: boolean;
  muted: boolean;
  seconds: number;
  note: string;
  partnerLabel: string;
  videoOn: boolean;
  remoteVideoOn: boolean;
  /** 来电是视频电话（主叫拨视频时为 true），被叫接听时自动打开自己的摄像头。 */
  incomingVideo: boolean;
  mediaVersion: number;
}

const FALLBACK_ICE: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.qq.com:3478' },
];

// 回声消除/降噪/自动增益必须用 { ideal: true } 形式：iOS Safari/PWA 对裸布尔 true
// 有时会忽略（尤其音视频一起取流时），ideal 形式才能稳定生效。
const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: { ideal: true },
  noiseSuppression: { ideal: true },
  autoGainControl: { ideal: true },
  channelCount: { ideal: 1 },
};

// 超高清：优先 1080p（iPhone 前置支持），设备不支持时浏览器按 ideal 自动降档；
// 绝不用 exact，避免 OverconstrainedError 让取流整体失败。取流失败再退 720p，最后退纯语音。
const VIDEO_CONSTRAINTS_HD: MediaTrackConstraints = {
  facingMode: 'user',
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 30 },
};
const VIDEO_CONSTRAINTS_SD: MediaTrackConstraints = {
  facingMode: 'user',
  width: { ideal: 1280 },
  height: { ideal: 720 },
  frameRate: { ideal: 30 },
};

/** 拿到麦克风轨道后校验回声消除是否真的开了，没开就用 applyConstraints 补强一次。 */
function hardenAudioTrack(track: MediaStreamTrack | undefined): void {
  if (!track) return;
  try {
    const s = track.getSettings() as MediaTrackSettings & { echoCancellation?: boolean };
    if (s.echoCancellation !== true) {
      void track.applyConstraints(AUDIO_CONSTRAINTS).catch(() => {});
    }
  } catch {}
}

/** 视频发送端调优：码率拉满约 4Mbps、保分辨率不降画质（弱网先降帧率）。 */
function tuneVideoSender(sender: RTCRtpSender | null): void {
  if (!sender) return;
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
    params.encodings[0].maxBitrate = 4_000_000;
    params.encodings[0].maxFramerate = 30;
    (params as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference =
      'maintain-resolution';
    void sender.setParameters(params).catch(() => {});
  } catch {}
}

/** 编码优先 H.264（iPhone 硬编、画质稳）；浏览器不支持时静默跳过。 */
function preferH264(transceiver: RTCRtpTransceiver | null | undefined): void {
  if (!transceiver) return;
  try {
    const caps = (RTCRtpSender as unknown as {
      getCapabilities?: (kind: string) => RTCRtpCapabilities | null;
    }).getCapabilities?.('video');
    if (!caps?.codecs?.length) return;
    const h264 = caps.codecs.filter((c) => /h264/i.test(c.mimeType));
    if (!h264.length) return;
    const rest = caps.codecs.filter((c) => !/h264/i.test(c.mimeType));
    transceiver.setCodecPreferences([...h264, ...rest]);
  } catch {}
}

/** 通知全站：夫妻通话已激活，AI 实时语音会话应让出麦克风/扬声器（防回声、防 AI 抢话）。 */
function announceCallActive(): void {
  try {
    window.dispatchEvent(new CustomEvent('one-couple-call-active'));
  } catch {}
}

let snapshot: CoupleCallSnapshot = {
  phase: 'idle', isCaller: false, muted: false, seconds: 0, note: '', partnerLabel: '',
  videoOn: false, remoteVideoOn: false, incomingVideo: false, mediaVersion: 0,
};
const listeners = new Set<() => void>();

function emit(patch: Partial<CoupleCallSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function getSnapshot(): CoupleCallSnapshot {
  return snapshot;
}

// ── 引擎内部状态 ──────────────────────────────────────────────────────────────
let mn = '';
let partnerLabel = '';
let started = false;
let pc: RTCPeerConnection | null = null;
let localStream: MediaStream | null = null;
let localVideoTrack: MediaStreamTrack | null = null;
let localPreviewStream: MediaStream | null = null;
let remoteMediaStream: MediaStream | null = null;
let videoSender: RTCRtpSender | null = null;
let videoTransceiver: RTCRtpTransceiver | null = null;
let remoteAudio: HTMLAudioElement | null = null;
let callId = '';
let isCaller = false;
let incomingOffer: RTCSessionDescriptionInit | null = null;
let offerVersionSeen = 0;
let answerVersionSeen = 0;
let lastSeq = 0;
let remoteDescSet = false;
let pendingCandidates: RTCIceCandidateInit[] = [];
let restartAttempted = false;
let iceServersCache: RTCIceServer[] = FALLBACK_ICE;
let pollTimer = 0;
let ringTimeoutTimer = 0;
let chimeTimer = 0;
let secondsTimer = 0;
let noteTimer = 0;

/** 给 UI 挂 <video> 用：本地预览流（只有画面）和对方媒体流（音视频都在里面）。 */
export function getCoupleLocalPreviewStream(): MediaStream | null {
  return localPreviewStream;
}
export function getCoupleRemoteStream(): MediaStream | null {
  return remoteMediaStream;
}

function setNote(note: string): void {
  emit({ note });
  window.clearTimeout(noteTimer);
  if (note) {
    noteTimer = window.setTimeout(() => {
      if (snapshot.phase === 'idle') emit({ note: '' });
    }, 7000);
  }
}

function post(path: string, body: Record<string, unknown>): Promise<any> {
  return fetch(apiUrl(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ memberNumber: mn, ...body }),
  })
    .then((r) => r.json().catch(() => ({})))
    .catch(() => ({}));
}

/** 对方声音的播放元素：只挂一个在 body 上。不能用 display:none（iOS 上可能不出声），用 1px 透明。
 *  注意：这里只播对方的流，本地麦克风流绝不接进来 —— 本机听不到自己的声音。 */
function ensureRemoteAudio(): HTMLAudioElement {
  if (remoteAudio) return remoteAudio;
  const el = document.createElement('audio');
  el.autoplay = true;
  // 播放音量略降：扬声器能量小一点，漏进麦克风的回声就弱一点（回声消除之外的兜底）
  el.volume = 0.85;
  el.setAttribute('playsinline', '');
  el.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:0;bottom:0;';
  document.body.appendChild(el);
  remoteAudio = el;
  return el;
}

/** 在点击手势里先「解锁」音频播放，iOS 上之后 ontrack 的 play() 才不会被拦。 */
function unlockAudio(): void {
  try {
    const el = ensureRemoteAudio();
    void el.play().catch(() => {});
  } catch {}
}

function playChime(): void {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.09, ctx.currentTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.6);
    gain.connect(ctx.destination);
    [880, 1174.66].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.connect(gain);
      osc.start(ctx.currentTime + i * 0.16);
      osc.stop(ctx.currentTime + i * 0.16 + 0.3);
    });
    window.setTimeout(() => void ctx.close().catch(() => {}), 900);
  } catch {}
}

function startRingAlert(): void {
  stopRingAlert();
  try { navigator.vibrate?.([250, 120, 250, 120, 250]); } catch {}
  playChime();
  chimeTimer = window.setInterval(() => {
    playChime();
    try { navigator.vibrate?.([250, 120, 250]); } catch {}
  }, 3000);
}

function stopRingAlert(): void {
  window.clearInterval(chimeTimer);
  chimeTimer = 0;
  try { navigator.vibrate?.(0); } catch {}
}

function cleanupCall(): void {
  stopRingAlert();
  window.clearTimeout(ringTimeoutTimer);
  window.clearInterval(secondsTimer);
  try { pc?.close(); } catch {}
  pc = null;
  try { localStream?.getTracks().forEach((t) => t.stop()); } catch {}
  localStream = null;
  try { localVideoTrack?.stop(); } catch {}
  localVideoTrack = null;
  localPreviewStream = null;
  remoteMediaStream = null;
  videoSender = null;
  videoTransceiver = null;
  if (remoteAudio) remoteAudio.srcObject = null;
  callId = '';
  isCaller = false;
  incomingOffer = null;
  offerVersionSeen = 0;
  answerVersionSeen = 0;
  lastSeq = 0;
  remoteDescSet = false;
  pendingCandidates = [];
  restartAttempted = false;
  emit({ phase: 'idle', isCaller: false, muted: false, seconds: 0, videoOn: false, remoteVideoOn: false, incomingVideo: false, mediaVersion: snapshot.mediaVersion + 1 });
}

function micErrorNote(err: unknown): string {
  const name = (err as { name?: string })?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return '麦克风没打开，去浏览器设置里允许麦克风再试。';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '没找到麦克风，检查一下设备再试。';
  return '麦克风打不开，再试一次。';
}

function cameraErrorNote(err: unknown): string {
  const name = (err as { name?: string })?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return '摄像头没打开，去浏览器设置里允许摄像头，先语音聊着。';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '没找到摄像头，先语音聊着。';
  return '摄像头打不开，先语音聊着。';
}

/** 取麦克风（可带摄像头）。视频先试 1080p，失败退 720p，再失败退纯语音并提示，不让通话失败。 */
async function getMicAndMaybeCamera(withVideo: boolean): Promise<{ stream: MediaStream; videoTrack: MediaStreamTrack | null }> {
  if (withVideo) {
    for (const video of [VIDEO_CONSTRAINTS_HD, VIDEO_CONSTRAINTS_SD]) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: AUDIO_CONSTRAINTS,
          video,
        });
        hardenAudioTrack(stream.getAudioTracks()[0]);
        return { stream, videoTrack: stream.getVideoTracks()[0] || null };
      } catch (err) {
        const name = (err as { name?: string })?.name || '';
        // 权限被拒就不用再试更低档位了，直接退纯语音
        if (name === 'NotAllowedError' || name === 'SecurityError') break;
      }
    }
    // 摄像头被拒/不可用：退回纯语音（若麦克风也失败，下面的调用会抛错由外层提示）
    const stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS, video: false });
    hardenAudioTrack(stream.getAudioTracks()[0]);
    setNote('摄像头没打开，先语音聊着。');
    return { stream, videoTrack: null };
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS, video: false });
  hardenAudioTrack(stream.getAudioTracks()[0]);
  return { stream, videoTrack: null };
}

function attachLocalVideoTrack(track: MediaStreamTrack): void {
  localVideoTrack = track;
  localPreviewStream = new MediaStream([track]);
  track.onended = () => {
    if (localVideoTrack === track) {
      localVideoTrack = null;
      localPreviewStream = null;
      emit({ videoOn: false, mediaVersion: snapshot.mediaVersion + 1 });
    }
  };
  emit({ videoOn: true, mediaVersion: snapshot.mediaVersion + 1 });
}

function createPeer(asCaller: boolean): RTCPeerConnection {
  const peer = new RTCPeerConnection({ iceServers: iceServersCache });
  pc = peer;
  remoteMediaStream = new MediaStream();
  peer.onicecandidate = (ev) => {
    if (ev.candidate) {
      void post('/api/partner/call/candidate', { candidate: JSON.stringify(ev.candidate.toJSON()) });
    }
  };
  peer.ontrack = (ev) => {
    const track = ev.track;
    if (remoteMediaStream && !remoteMediaStream.getTracks().includes(track)) {
      remoteMediaStream.addTrack(track);
    }
    const el = ensureRemoteAudio();
    if (el.srcObject !== remoteMediaStream) el.srcObject = remoteMediaStream;
    void el.play().catch(() => {});
    if (track.kind === 'video') {
      const sync = () => emit({ remoteVideoOn: !track.muted && track.readyState === 'live', mediaVersion: snapshot.mediaVersion + 1 });
      track.onunmute = sync;
      track.onmute = sync;
      track.onended = sync;
      sync();
    } else {
      emit({ mediaVersion: snapshot.mediaVersion + 1 });
    }
  };
  const onConnected = () => {
    // 协商完成后 setParameters 才稳定生效，连接建立时再调一次视频码率
    tuneVideoSender(videoSender);
    if (snapshot.phase === 'connecting' || snapshot.phase === 'calling') {
      emit({ phase: 'connected', seconds: 0 });
      setNote('');
      window.clearInterval(secondsTimer);
      secondsTimer = window.setInterval(() => emit({ seconds: snapshot.seconds + 1 }), 1000);
    }
  };
  const onFailed = () => {
    if (snapshot.phase === 'idle') return;
    if (isCaller && !restartAttempted && pc) {
      // 主叫尝试 ICE 重启：换一条网络路径重新协商
      restartAttempted = true;
      setNote('网络有点不稳，正在重新接通…');
      void (async () => {
        try {
          const offer = await pc!.createOffer({ iceRestart: true });
          await pc!.setLocalDescription(offer);
          await post('/api/partner/call/offer', { offer: JSON.stringify(pc!.localDescription) });
        } catch {
          void post('/api/partner/call/end', { reason: 'failed' });
          cleanupCall();
          setNote('没接通，网络不太行，换个网络再试试。');
        }
      })();
      return;
    }
    void post('/api/partner/call/end', { reason: 'failed' });
    cleanupCall();
    setNote('没接通，网络不太行，换个网络再试试。');
  };
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === 'connected') onConnected();
    if (peer.connectionState === 'disconnected') setNote('网络有点不稳，正在重连…');
    if (peer.connectionState === 'failed') onFailed();
  };
  peer.oniceconnectionstatechange = () => {
    if (peer.iceConnectionState === 'connected' || peer.iceConnectionState === 'completed') onConnected();
    if (peer.iceConnectionState === 'failed') onFailed();
  };
  if (asCaller) {
    // 预协商视频通道：之后开/关摄像头只换轨道，不用重新协商
    const vt = peer.addTransceiver('video', { direction: 'sendrecv' });
    preferH264(vt);
    videoTransceiver = vt;
    videoSender = vt.sender;
    if (localVideoTrack) {
      void videoSender.replaceTrack(localVideoTrack).then(() => tuneVideoSender(videoSender)).catch(() => {});
    }
  }
  return peer;
}

/** 被叫：从远端 offer 建立的 transceiver 里找到视频发送端，之后开摄像头直接换轨道。
 *  关键：远端 offer 建出的 transceiver 方向默认是 recvonly，replaceTrack 不会改方向，
 *  不显式改成 sendrecv 的话 answer 会把视频协商成 recvonly —— 被叫永远发不出画面，
 *  主叫那边只能看到「等对方开摄像头」。所以必须先改方向、再等换轨道完成，最后才能 createAnswer。 */
async function captureVideoSender(peer: RTCPeerConnection): Promise<void> {
  const vt = peer.getTransceivers().find((t) => t.receiver.track?.kind === 'video');
  preferH264(vt);
  videoTransceiver = vt || null;
  videoSender = vt?.sender || null;
  if (vt) {
    try { vt.direction = 'sendrecv'; } catch {}
  }
  if (videoSender && localVideoTrack) {
    try {
      await videoSender.replaceTrack(localVideoTrack);
      tuneVideoSender(videoSender);
    } catch {}
  }
}

async function flushCandidates(): Promise<void> {
  if (!pc || !remoteDescSet) return;
  const queued = pendingCandidates;
  pendingCandidates = [];
  for (const c of queued) {
    try { await pc.addIceCandidate(c); } catch {}
  }
}

async function applyRemoteAnswer(answerJson: string): Promise<void> {
  if (!pc) return;
  try {
    await pc.setRemoteDescription(JSON.parse(answerJson) as RTCSessionDescriptionInit);
    remoteDescSet = true;
    await flushCandidates();
    if (snapshot.phase === 'calling') emit({ phase: 'connecting' });
  } catch {}
}

async function applyReOffer(offerJson: string): Promise<void> {
  // 被叫收到主叫 ICE 重启的新 offer：重新应答
  if (!pc) return;
  try {
    await pc.setRemoteDescription(JSON.parse(offerJson) as RTCSessionDescriptionInit);
    remoteDescSet = true;
    await captureVideoSender(pc);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await post('/api/partner/call/answer', { answer: JSON.stringify(pc.localDescription) });
    await flushCandidates();
  } catch {}
}

interface CallStateView {
  callId: string;
  caller: string;
  withVideo?: boolean;
  status: string;
  offer: string | null;
  offerVersion: number;
  answer: string | null;
  answerVersion: number;
  candidates: Array<{ seq: number; from: string; candidate: string }>;
  lastSeq: number;
  endedBy: string;
  endReason: string;
}

function endNoteFor(view: CallStateView): string {
  if (view.status === 'rejected') return isCaller ? `${partnerLabel}拒绝了通话。` : '已拒绝通话。';
  if (view.status === 'missed') return isCaller ? `${partnerLabel}没接听，可能不在手机边。` : '未接来电。';
  if (view.status === 'canceled') return isCaller ? '已取消呼叫。' : `${partnerLabel}取消了呼叫。`;
  return view.endedBy && view.endedBy !== mn ? `${partnerLabel}挂断了。` : '通话结束啦。';
}

async function pollOnce(): Promise<void> {
  if (!mn) return;
  let data: any;
  try {
    const res = await fetch(apiUrl(`/api/partner/call/state?memberNumber=${mn}&afterSeq=${lastSeq}`));
    data = await res.json();
  } catch {
    return;
  }
  if (Array.isArray(data?.iceServers) && data.iceServers.length) {
    iceServersCache = data.iceServers as RTCIceServer[];
  }
  const view = (data?.call || null) as CallStateView | null;
  const phase = snapshot.phase;

  if (!view) {
    // 服务器上没有通话了（结束且已清理/服务器重启）：本地若还在通话中就收尾
    if (phase !== 'idle') {
      cleanupCall();
      setNote('通话结束啦。');
    }
    return;
  }

  // 新来电：我是被叫、还没在通话中
  if (phase === 'idle' && view.caller !== mn && view.status === 'ringing' && view.offer) {
    callId = view.callId;
    isCaller = false;
    try { incomingOffer = JSON.parse(view.offer) as RTCSessionDescriptionInit; } catch { incomingOffer = null; }
    offerVersionSeen = view.offerVersion;
    pendingCandidates = (view.candidates || [])
      .map((c) => { try { return JSON.parse(c.candidate) as RTCIceCandidateInit; } catch { return null; } })
      .filter(Boolean) as RTCIceCandidateInit[];
    lastSeq = view.lastSeq;
    if (incomingOffer) {
      emit({ phase: 'ringing', isCaller: false, incomingVideo: view.withVideo === true });
      setNote('');
      startRingAlert();
    }
    return;
  }

  if (view.callId !== callId) return; // 不是我这通（比如自己另一台设备的呼叫），忽略

  // 对方结束了这通电话
  if (view.status === 'ended' || view.status === 'rejected' || view.status === 'missed' || view.status === 'canceled') {
    const note = endNoteFor(view);
    cleanupCall();
    setNote(note);
    return;
  }

  // 主叫：收到 answer
  if (isCaller && view.answer && view.answerVersion > answerVersionSeen) {
    answerVersionSeen = view.answerVersion;
    void applyRemoteAnswer(view.answer);
  }
  // 被叫：主叫 ICE 重启的新 offer
  if (!isCaller && view.offer && view.offerVersion > offerVersionSeen && (phase === 'connecting' || phase === 'connected')) {
    offerVersionSeen = view.offerVersion;
    void applyReOffer(view.offer);
  }
  // ICE 候选增量
  for (const c of view.candidates || []) {
    try {
      const cand = JSON.parse(c.candidate) as RTCIceCandidateInit;
      if (pc && remoteDescSet) void pc.addIceCandidate(cand).catch(() => {});
      else pendingCandidates.push(cand);
    } catch {}
  }
  if (view.lastSeq > lastSeq) lastSeq = view.lastSeq;
}

function schedulePoll(): void {
  window.clearTimeout(pollTimer);
  pollTimer = window.setTimeout(() => {
    void pollOnce().finally(schedulePoll);
  }, snapshot.phase === 'idle' ? 2000 : 1000);
}

function ensureEngine(memberNumber: string): void {
  const next = (memberNumber || '').trim();
  if (next !== '00001' && next !== '00002') return;
  if (started && mn === next) return;
  if (started && mn !== next) cleanupCall();
  mn = next;
  partnerLabel = mn === '00001' ? '老婆' : '老公';
  emit({ partnerLabel });
  if (started) return;
  started = true;
  void pollOnce().finally(schedulePoll);
  window.addEventListener('pagehide', () => {
    if (snapshot.phase === 'calling' || snapshot.phase === 'connecting' || snapshot.phase === 'connected') {
      try {
        const blob = new Blob([JSON.stringify({ memberNumber: mn, reason: 'hangup' })], { type: 'application/json' });
        navigator.sendBeacon(apiUrl('/api/partner/call/end'), blob);
      } catch {}
    }
  });
}

// ── 对外动作 ──────────────────────────────────────────────────────────────────

export async function startCoupleVoiceCall(withVideo = false): Promise<void> {
  if (snapshot.phase !== 'idle' || !mn) return;
  unlockAudio();
  setNote('');
  let stream: MediaStream;
  let videoTrack: MediaStreamTrack | null;
  try {
    ({ stream, videoTrack } = await getMicAndMaybeCamera(withVideo));
  } catch (err) {
    setNote(micErrorNote(err));
    return;
  }
  localStream = stream;
  if (videoTrack) attachLocalVideoTrack(videoTrack);
  const peer = createPeer(true);
  stream.getAudioTracks().forEach((t) => peer.addTrack(t, stream));
  isCaller = true;
  emit({ phase: 'calling', isCaller: true });
  announceCallActive();
  try {
    // 等摄像头轨道真正挂到发送端再生成 offer，避免竞态下 offer 里视频方向不对
    if (videoSender && localVideoTrack) {
      try { await videoSender.replaceTrack(localVideoTrack); } catch {}
    }
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    const res = await post('/api/partner/call/start', { offer: JSON.stringify(peer.localDescription), withVideo });
    if (Array.isArray(res?.iceServers) && res.iceServers.length) iceServersCache = res.iceServers as RTCIceServer[];
    if (!res?.success) {
      cleanupCall();
      if (res?.error === 'glare') {
        // 对方也正在呼叫我：转成被叫，等轮询到来电
        setNote(`${partnerLabel}也正想跟你通话，马上就能接啦。`);
        void pollOnce();
      } else if (res?.error === 'busy') {
        setNote('正在通话中，先挂断再打。');
      } else {
        setNote('没拨出去，再试一次。');
      }
      return;
    }
    callId = String(res.callId || '');
    lastSeq = 0;
    setNote(`正在呼叫${partnerLabel}…`);
    window.clearTimeout(ringTimeoutTimer);
    ringTimeoutTimer = window.setTimeout(() => {
      if (snapshot.phase === 'calling') {
        void post('/api/partner/call/end', { reason: 'timeout' });
        cleanupCall();
        setNote(`${partnerLabel}没接听，可能不在手机边。`);
      }
    }, 60_000);
  } catch {
    cleanupCall();
    setNote('没拨出去，再试一次。');
  }
}

export async function answerCoupleVoiceCall(): Promise<void> {
  if (snapshot.phase !== 'ringing' || !incomingOffer) return;
  unlockAudio();
  stopRingAlert();
  let stream: MediaStream;
  let videoTrack: MediaStreamTrack | null;
  try {
    // 对方拨的是视频电话就连摄像头一起开，接通后两边都能看到对方；摄像头被拒自动退纯语音
    ({ stream, videoTrack } = await getMicAndMaybeCamera(snapshot.incomingVideo));
  } catch (err) {
    setNote(micErrorNote(err));
    startRingAlert();
    return;
  }
  localStream = stream;
  if (videoTrack) attachLocalVideoTrack(videoTrack);
  const peer = createPeer(false);
  stream.getAudioTracks().forEach((t) => peer.addTrack(t, stream));
  emit({ phase: 'connecting' });
  announceCallActive();
  setNote('');
  try {
    await peer.setRemoteDescription(incomingOffer);
    remoteDescSet = true;
    await captureVideoSender(peer);
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    await post('/api/partner/call/answer', { answer: JSON.stringify(peer.localDescription) });
    await flushCandidates();
  } catch {
    void post('/api/partner/call/end', { reason: 'failed' });
    cleanupCall();
    setNote('接听没成功，再试一次。');
  }
}

export function declineCoupleVoiceCall(): void {
  if (snapshot.phase !== 'ringing') return;
  void post('/api/partner/call/end', { reason: 'rejected' });
  cleanupCall();
  setNote('已拒绝通话。');
}

export function hangupCoupleVoiceCall(): void {
  const phase = snapshot.phase;
  if (phase === 'idle') return;
  if (phase === 'ringing') {
    declineCoupleVoiceCall();
    return;
  }
  void post('/api/partner/call/end', { reason: phase === 'calling' ? 'canceled' : 'hangup' });
  cleanupCall();
  setNote('通话结束啦。');
}

export function toggleCoupleCallMute(): void {
  const next = !snapshot.muted;
  localStream?.getAudioTracks().forEach((t) => (t.enabled = !next));
  emit({ muted: next });
}

/** 开/关摄像头：只换轨道不重新协商；摄像头被拒时提示并保持语音。 */
export async function toggleCoupleCamera(): Promise<void> {
  if (!pc || snapshot.phase === 'idle' || snapshot.phase === 'ringing') return;
  if (snapshot.videoOn) {
    try { await videoSender?.replaceTrack(null); } catch {}
    try { localVideoTrack?.stop(); } catch {}
    localVideoTrack = null;
    localPreviewStream = null;
    emit({ videoOn: false, mediaVersion: snapshot.mediaVersion + 1 });
    return;
  }
  if (!videoSender) {
    setNote('这通电话暂时开不了摄像头，先语音聊着。');
    return;
  }
  try {
    let track: MediaStreamTrack | undefined;
    for (const video of [VIDEO_CONSTRAINTS_HD, VIDEO_CONSTRAINTS_SD]) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
        track = stream.getVideoTracks()[0];
        if (track) break;
      } catch (err) {
        const name = (err as { name?: string })?.name || '';
        if (name === 'NotAllowedError' || name === 'SecurityError') throw err;
      }
    }
    if (!track) throw new Error('no-video-track');
    // 保险：确保视频通道方向是双向的（被叫侧默认 recvonly 时只换轨道发不出画面）
    if (videoTransceiver) {
      try { videoTransceiver.direction = 'sendrecv'; } catch {}
    }
    await videoSender.replaceTrack(track);
    tuneVideoSender(videoSender);
    attachLocalVideoTrack(track);
  } catch (err) {
    setNote(cameraErrorNote(err));
  }
}

/** React 钩子：悬浮伙伴全局弹框与 AI 中心面板共用同一份通话状态。 */
export function useCoupleVoiceCall(memberNumber?: string) {
  const id = (memberNumber || '').trim();
  const isCouple = id === '00001' || id === '00002';
  useEffect(() => {
    if (isCouple) ensureEngine(id);
  }, [id, isCouple]);
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    isCouple,
    ...snap,
    startCall: startCoupleVoiceCall,
    answerCall: answerCoupleVoiceCall,
    declineCall: declineCoupleVoiceCall,
    hangup: hangupCoupleVoiceCall,
    toggleMute: toggleCoupleCallMute,
    toggleCamera: toggleCoupleCamera,
  };
}
