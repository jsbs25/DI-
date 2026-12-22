/**
 * ONE 独一 · Local Browser Acoustic Voiceprint Engine (0 cost, 100% private)
 *
 * Extracts a 32-dimensional L2-normalized vocal fingerprint directly from Web Audio
 * frequency/time-domain frames (24 log-spaced Mel-like energy bands + spectral centroid,
 * bandwidth, rolloff, flatness, formant-band ratios, and zero-crossing rate) across
 * voiced frames only (energy-gated VAD).
 *
 * Stored purely in localStorage (`one_jarvis_voiceprint_v1`) so owner voiceprint data
 * never leaves the browser.
 */

const STORAGE_KEY = 'one_jarvis_voiceprint_v1';
const VECTOR_DIM = 32;
const VERIFY_THRESHOLD = 0.84;

export interface StoredOwnerVoiceprint {
  version: 1;
  ownerName: string;
  samplesCount: number;
  updatedAt: string;
  centroidVector: number[];
}

export interface VoiceprintCheckResult {
  enrolled: boolean;
  verified: boolean;
  score: number; // 0..100
  ownerName: string;
}

export function loadOwnerVoiceprint(): StoredOwnerVoiceprint | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredOwnerVoiceprint;
    if (
      parsed &&
      parsed.version === 1 &&
      Array.isArray(parsed.centroidVector) &&
      parsed.centroidVector.length === VECTOR_DIM
    ) {
      return parsed;
    }
  } catch {
    // ignore corrupt storage
  }
  return null;
}

export function saveOwnerVoiceprint(profile: StoredOwnerVoiceprint): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore quota errors
  }
}

export function clearOwnerVoiceprint(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq) || 1;
  return vec.map((v) => v / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? Math.max(0, Math.min(1, dot / denom)) : 0;
}

/**
 * Extracts a single 32-dim acoustic feature vector from an AnalyserNode snapshot.
 * Returns null if the frame is silence/background noise (below voiced RMS threshold).
 */
export function extractFrameFeatureVector(
  analyser: AnalyserNode,
  sampleRate: number,
): { vector: number[]; rms: number } | null {
  const freqBins = analyser.frequencyBinCount;
  const freqData = new Float32Array(freqBins);
  const timeData = new Float32Array(analyser.fftSize);
  analyser.getFloatFrequencyData(freqData);
  analyser.getFloatTimeDomainData(timeData);

  // 1. RMS energy gate + Zero-Crossing Rate (ZCR)
  let sumSq = 0;
  let zcrCount = 0;
  for (let i = 0; i < timeData.length; i++) {
    const s = timeData[i];
    sumSq += s * s;
    if (i > 0 && ((timeData[i - 1] >= 0 && s < 0) || (timeData[i - 1] < 0 && s >= 0))) {
      zcrCount += 1;
    }
  }
  const rms = Math.sqrt(sumSq / Math.max(1, timeData.length));
  if (rms < 0.015) return null; // unvoiced / silence

  const zcr = zcrCount / Math.max(1, timeData.length);
  const nyquist = sampleRate / 2;
  const binHz = nyquist / freqBins;

  // 2. 24 log-spaced Mel-like vocal frequency bands (85 Hz .. 6800 Hz)
  const minMel = 2595 * Math.log10(1 + 85 / 700);
  const maxMel = 2595 * Math.log10(1 + Math.min(6800, nyquist - 50) / 700);
  const bandEnergies: number[] = new Array(24).fill(0);

  for (let b = 0; b < 24; b++) {
    const melLo = minMel + ((maxMel - minMel) * b) / 24;
    const melHi = minMel + ((maxMel - minMel) * (b + 1)) / 24;
    const hzLo = 700 * (Math.pow(10, melLo / 2595) - 1);
    const hzHi = 700 * (Math.pow(10, melHi / 2595) - 1);
    const iLo = Math.max(1, Math.floor(hzLo / binHz));
    const iHi = Math.min(freqBins - 1, Math.max(iLo, Math.ceil(hzHi / binHz)));

    let sumDb = 0;
    let cnt = 0;
    for (let i = iLo; i <= iHi; i++) {
      const db = Number.isFinite(freqData[i]) ? Math.max(-110, freqData[i]) : -110;
      sumDb += (db + 110) / 110; // normalized 0..1
      cnt += 1;
    }
    bandEnergies[b] = cnt > 0 ? sumDb / cnt : 0;
  }

  // 3. Spectral descriptors across speech range (85 Hz .. 6800 Hz)
  let totalMag = 0;
  let weightedFreq = 0;
  const maxBin = Math.min(freqBins - 1, Math.floor(6800 / binHz));
  const minBin = Math.max(1, Math.floor(85 / binHz));
  const linMags: number[] = [];

  for (let i = minBin; i <= maxBin; i++) {
    const db = Number.isFinite(freqData[i]) ? Math.max(-100, freqData[i]) : -100;
    const mag = Math.pow(10, db / 20);
    linMags.push(mag);
    totalMag += mag;
    weightedFreq += mag * (i * binHz);
  }

  const centroidHz = totalMag > 0 ? weightedFreq / totalMag : 500;
  let cumMag = 0;
  let rolloffHz = centroidHz;
  const rolloffTarget = totalMag * 0.85;
  for (let idx = 0; idx < linMags.length; idx++) {
    cumMag += linMags[idx];
    if (cumMag >= rolloffTarget) {
      rolloffHz = (minBin + idx) * binHz;
      break;
    }
  }

  // Sub-band vocal formant energy ratios (F0 chest 85-300Hz, F1 300-1000Hz, F2 1000-2600Hz, F3 2600-5000Hz)
  const avgRange = (loIdx: number, hiIdx: number) => {
    let s = 0;
    let c = 0;
    for (let i = loIdx; i <= hiIdx && i < 24; i++) {
      s += bandEnergies[i];
      c += 1;
    }
    return c > 0 ? s / c : 0;
  };
  const f0 = avgRange(0, 4);
  const f1 = avgRange(5, 10);
  const f2 = avgRange(11, 17);
  const f3 = avgRange(18, 23);
  const eps = 1e-4;

  // 32-dim combined vector
  const rawVec = [
    ...bandEnergies,
    Math.min(1, centroidHz / 4500),
    Math.min(1, rolloffHz / 6500),
    Math.min(1, zcr * 5),
    f0 / (f1 + eps) * 0.4,
    f1 / (f2 + eps) * 0.4,
    f2 / (f3 + eps) * 0.4,
    Math.min(1, rms * 6),
    Math.abs(f1 - f2),
  ];

  return { vector: l2Normalize(rawVec), rms };
}

/**
 * Averages multiple voiced frame feature vectors into one normalized speaker embedding.
 */
export function aggregateVoiceVectors(vectors: number[][]): number[] | null {
  if (vectors.length === 0) return null;
  const acc = new Array(VECTOR_DIM).fill(0);
  for (const v of vectors) {
    for (let i = 0; i < VECTOR_DIM; i++) {
      acc[i] += v[i] || 0;
    }
  }
  for (let i = 0; i < VECTOR_DIM; i++) {
    acc[i] /= vectors.length;
  }
  return l2Normalize(acc);
}

/**
 * Records a short calibration utterance (~2.2s) from the user's microphone and returns
 * an aggregated vocal fingerprint vector plus live amplitude callback for UI meters.
 */
export async function recordVoiceprintSample(opts: {
  durationMs?: number;
  onLevel?: (level: number) => void;
}): Promise<number[]> {
  const durationMs = opts.durationMs ?? 2400;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  });

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.35;
  source.connect(analyser);

  const vectors: number[][] = [];
  const started = Date.now();

  try {
    await new Promise<void>((resolve) => {
      const tick = () => {
        const elapsed = Date.now() - started;
        const frame = extractFrameFeatureVector(analyser, ctx.sampleRate);
        if (frame) {
          vectors.push(frame.vector);
          opts.onLevel?.(Math.min(1, frame.rms * 7));
        } else {
          opts.onLevel?.(0.03);
        }
        if (elapsed >= durationMs) {
          resolve();
          return;
        }
        window.setTimeout(tick, 55);
      };
      tick();
    });
  } finally {
    try {
      source.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      await ctx.close();
    } catch {}
  }

  const aggregated = aggregateVoiceVectors(vectors);
  if (!aggregated || vectors.length < 4) {
    throw new Error('未检测到清晰人声，请靠近麦克风重试。');
  }
  return aggregated;
}

/**
 * Computes speaker verification result given a live batch of voiced frame vectors.
 */
export function verifyLiveVoiceVectors(vectors: number[][]): VoiceprintCheckResult {
  const stored = loadOwnerVoiceprint();
  if (!stored) {
    return { enrolled: false, verified: false, score: 0, ownerName: '' };
  }
  const liveVec = aggregateVoiceVectors(vectors);
  if (!liveVec) {
    return { enrolled: true, verified: false, score: 0, ownerName: stored.ownerName };
  }
  const sim = cosineSimilarity(stored.centroidVector, liveVec);
  const score = Math.round(sim * 100);
  return {
    enrolled: true,
    verified: sim >= VERIFY_THRESHOLD,
    score,
    ownerName: stored.ownerName,
  };
}
