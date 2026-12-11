/**
 * ONE INTERPRETER — 声纹说话人识别（2026-12-12 追加定版）
 *
 * 目标：声音到底是谁在说话，必须分得清。同一只麦克风里两个人轮流说话时，
 * 不能只按 A/B 通道贴“我/对方”标签，要按声音本身分出说话人。
 *
 * 实现（免费、无钥匙、纯本机计算，不调任何付费声纹服务）：
 * - 每 ~0.5 秒音频提一组声学特征：基频 F0（自相关）、频谱质心、过零率、
 *   8 段对数梅尔能量。同一人的音高/音色在短时内稳定，不同人拉得开。
 * - 每个会话一个 VoiceprintRegistry（只放内存，随 socket 关闭即清；
 *   游客不写任何档案，声纹模板不落库、不落盘），用欧氏距离聚类：
 *   与已有模板足够近 → 同一个人（模板 EMA 更新）；否则新开一个说话人
 *   （最多 4 人，超出后归最近者）；连续两窗一致才切换标签，防抖。
 * - 标签稳定：说话人 A/B/C/D，按首次出现顺序，speakerId 为 vp_a/vp_b…，
 *   同一个人前后一致，不同人不再并成一个。
 *
 * 诚实边界（见报告）：这是声学特征聚类，不是神经网络声纹嵌入
 * （pyannote / wespeaker / ECAPA-TDNN 那类）。音高音色差别大的两个人
 * 分得稳；音高音色很接近的两个人可能并成一个；同一人感冒、换距离、
 * 换麦克风时可能被当成新人。真声纹级分离需付费路（例如 LecSync 的
 * 说话人分离，$0.006/分钟），需用户另行拍板，未擅自接。
 */

export interface VoiceFeatures {
  /** 11 维向量：[logF0×1.5, 频谱质心归一, 过零率, 8 段归一化对数梅尔能量] */
  vector: number[];
  /** 有声帧数（越多越可信） */
  voicedFrames: number;
  /** 基频中位数 Hz（-1 表示未检出） */
  f0MedianHz: number;
}

export interface VoiceprintSpeaker {
  id: string;
  label: string;
  confidence: number;
  method: 'voiceprint-acoustic';
  /** 是否为本窗新确认的说话人 */
  changed: boolean;
  /** 会话内累计确认窗数 */
  windows: number;
}

const SAMPLE_RATE = 16000;
const FRAME = 512;
const HOP = 256;
const MIN_RMS = 180; // 有声帧门限（16-bit 幅值）
const MATCH_DISTANCE = 0.55; // 欧氏距离 < 该值视为同一人
const MAX_SPEAKERS = 4;
const LABELS = ['说话人 A', '说话人 B', '说话人 C', '说话人 D'];
const IDS = ['vp_a', 'vp_b', 'vp_c', 'vp_d'];

/** 迭代基 2 FFT（512 点），返回各频点幅值。 */
function fftMagnitudes(frame: Float32Array): Float32Array {
  const n = frame.length;
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  re.set(frame);
  // 位反转
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + len / 2] * cwr - im[i + k + len / 2] * cwi;
        const vi = re[i + k + len / 2] * cwi + im[i + k + len / 2] * cwr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
  const mags = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) mags[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
  return mags;
}

/** 自相关求基频：lag 40–400 样本对应 40–400 Hz。 */
function estimateF0(frame: Float32Array): number {
  let bestLag = -1;
  let bestVal = 0;
  const energy0 = frame.reduce((s, v) => s + v * v, 0) || 1;
  for (let lag = 40; lag <= 400; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < frame.length; i++) sum += frame[i] * frame[i + lag];
    const norm = sum / energy0;
    if (norm > bestVal) {
      bestVal = norm;
      bestLag = lag;
    }
  }
  if (bestLag < 0 || bestVal < 0.3) return -1;
  return SAMPLE_RATE / bestLag;
}

function melBandEdges(bands: number): Array<[number, number]> {
  // 8 段梅尔带，0–8000 Hz，三角窗近似：用重叠矩形带取平均能量即可区分音色。
  const edges: Array<[number, number]> = [];
  const hzToMel = (hz: number) => 2595 * Math.log10(1 + hz / 700);
  const melToHz = (mel: number) => 700 * (Math.pow(10, mel / 2595) - 1);
  const melMin = hzToMel(80);
  const melMax = hzToMel(8000);
  const pts: number[] = [];
  for (let i = 0; i <= bands + 1; i++) pts.push(melToHz(melMin + ((melMax - melMin) * i) / (bands + 1)));
  for (let i = 0; i < bands; i++) edges.push([pts[i], pts[i + 2]]);
  return edges;
}

/**
 * 从一段 PCM16（16kHz 单声道）提声学特征。音频太短或全是静音返回 null。
 */
export function extractVoiceFeatures(pcm: Buffer): VoiceFeatures | null {
  const totalSamples = Math.floor(pcm.length / 2);
  if (totalSamples < FRAME * 2) return null;
  const samples = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) samples[i] = pcm.readInt16LE(i * 2);

  const melEdges = melBandEdges(8);
  const f0s: number[] = [];
  let centroidSum = 0;
  let zcrSum = 0;
  const melSums = new Array(8).fill(0);
  let voiced = 0;

  for (let start = 0; start + FRAME <= totalSamples; start += HOP) {
    const frame = new Float32Array(FRAME);
    let rms = 0;
    for (let i = 0; i < FRAME; i++) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FRAME - 1))); // Hann 窗
      frame[i] = samples[start + i] * w;
      rms += samples[start + i] * samples[start + i];
    }
    rms = Math.sqrt(rms / FRAME);
    if (rms < MIN_RMS) continue;
    voiced++;

    // 过零率
    let zc = 0;
    for (let i = 1; i < FRAME; i++) {
      if ((frame[i - 1] >= 0) !== (frame[i] >= 0)) zc++;
    }
    zcrSum += zc / FRAME;

    const f0 = estimateF0(frame);
    if (f0 > 0) f0s.push(f0);

    const mags = fftMagnitudes(frame);
    let magSum = 0;
    let weighted = 0;
    for (let k = 1; k < mags.length; k++) {
      const hz = (k * SAMPLE_RATE) / FRAME;
      magSum += mags[k];
      weighted += hz * mags[k];
    }
    if (magSum > 0) centroidSum += weighted / magSum / 8000;
    for (let b = 0; b < 8; b++) {
      const [lo, hi] = melEdges[b];
      const kLo = Math.max(1, Math.floor((lo * FRAME) / SAMPLE_RATE));
      const kHi = Math.min(mags.length - 1, Math.ceil((hi * FRAME) / SAMPLE_RATE));
      let e = 0;
      for (let k = kLo; k <= kHi; k++) e += mags[k] * mags[k];
      melSums[b] += Math.log1p(e / (kHi - kLo + 1));
    }
  }

  if (voiced < 3) return null;
  f0s.sort((a, b) => a - b);
  const f0Median = f0s.length ? f0s[Math.floor(f0s.length / 2)] : -1;
  const melMean = melSums.map((s) => s / voiced);
  const melMax = Math.max(...melMean, 1e-6);
  const melNorm = melMean.map((v) => v / melMax);
  const vector = [
    (f0Median > 0 ? Math.log2(f0Median / 55) : 2.4) * 1.5,
    centroidSum / voiced,
    zcrSum / voiced,
    ...melNorm,
  ];
  return { vector, voicedFrames: voiced, f0MedianHz: f0Median };
}

function euclidean(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}

interface Profile {
  id: string;
  label: string;
  centroid: number[];
  windows: number;
  lastSeenAt: number;
}

/**
 * 每个会话一个注册表（只放内存，socket 关闭即清，不落库不落盘）。
 * 连续两窗一致才切换，避免一句话里标签来回跳。
 */
export class VoiceprintRegistry {
  private profiles: Profile[] = [];
  private current: Profile | null = null;
  private pending: { profile: Profile; count: number } | null = null;

  identify(features: VoiceFeatures): VoiceprintSpeaker {
    let best: Profile | null = null;
    let bestDist = Infinity;
    for (const p of this.profiles) {
      const d = euclidean(features.vector, p.centroid);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }

    let candidate: Profile;
    let isNew = false;
    if (best && bestDist < MATCH_DISTANCE) {
      candidate = best;
      // EMA 更新模板，跟上同一个人音色轻微漂移
      for (let i = 0; i < candidate.centroid.length; i++) {
        candidate.centroid[i] = candidate.centroid[i] * 0.8 + features.vector[i] * 0.2;
      }
      candidate.windows++;
      candidate.lastSeenAt = Date.now();
    } else if (this.profiles.length < MAX_SPEAKERS) {
      const idx = this.profiles.length;
      candidate = {
        id: IDS[idx],
        label: LABELS[idx],
        centroid: [...features.vector],
        windows: 1,
        lastSeenAt: Date.now(),
      };
      this.profiles.push(candidate);
      isNew = true;
    } else {
      candidate = best!;
      candidate.windows++;
      candidate.lastSeenAt = Date.now();
    }

    // 防抖：首次直接认；切换需连续两窗一致
    if (!this.current) {
      this.current = candidate;
      this.pending = null;
      return this.toResult(candidate, true, features);
    }
    if (candidate.id === this.current.id) {
      this.pending = null;
      return this.toResult(candidate, false, features);
    }
    if (this.pending && this.pending.profile.id === candidate.id) {
      this.pending.count++;
      if (this.pending.count >= 2) {
        const changed = true;
        this.current = candidate;
        this.pending = null;
        return this.toResult(candidate, changed, features);
      }
      return this.toResult(this.current, false, features);
    }
    this.pending = { profile: candidate, count: 1 };
    return this.toResult(this.current, false, features);
  }

  private toResult(p: Profile, changed: boolean, features: VoiceFeatures): VoiceprintSpeaker {
    return {
      id: p.id,
      label: p.label,
      confidence: Math.min(0.99, 0.55 + Math.min(features.voicedFrames, 20) * 0.02),
      method: 'voiceprint-acoustic',
      changed,
      windows: p.windows,
    };
  }

  get speakerCount(): number {
    return this.profiles.length;
  }

  get currentSpeaker(): VoiceprintSpeaker | null {
    if (!this.current) return null;
    return {
      id: this.current.id,
      label: this.current.label,
      confidence: 0.8,
      method: 'voiceprint-acoustic',
      changed: false,
      windows: this.current.windows,
    };
  }

  dispose(): void {
    this.profiles = [];
    this.current = null;
    this.pending = null;
  }
}
