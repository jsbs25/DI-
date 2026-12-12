/**
* ONE LIVE INTELLIGENCE — Milestone 15 Benchmark 运行器
* server/live-audio/test/benchmark/runBenchmark.ts
*
* 运行（1 核模拟，与 A 组 bench 同口径）：
* taskset -c 0 node_modules/.bin/tsx server/live-audio/test/benchmark/runBenchmark.ts
*
* 跑什么：
* - Sherpa 流式 Zipformer（中英主路）：tts_zh / tts_en / sherpa test_wavs 0/1/2/3/4/46
* - faster-whisper tiny（阿语整句路）：tts_ar
* - 每例记：首 partial 延迟、FINAL 文本、RTF；有参考文本的算 CER/WER
* - 输出：控制台汇总 + server/live-audio/test/benchmark/results-2026-12-12.json
*
* 不跑什么（见 dataset.md §4）：翻译现场打分、真人录音、噪声/多人/
* 网络抖动、30 分钟真实 soak、Gemini Live 真人链路。跑不到的写未测，不编数。
*
* WAV 读取取自 A 组 asrSmoke.ts 的最小解析器（同款逻辑，独立复制，
* 避免 import 一个测试入口）。
*/
import * as fs from 'node:fs';
import * as path from 'node:path';
import assert from 'node:assert/strict';
import { Pcm16Resampler} from '../../audioEngine.ts';
import { createDefaultRouter} from '../../asr/index.ts';
import type { RecognitionEvent} from '../../asr/types.ts';

const TEST_TMP = path.resolve(process.env.HOME?? '~', 'workspace/one-live-intelligence/test-tmp');
const PYTHON_BIN = process.env.PYTHON_BIN?? path.join(TEST_TMP, 'venv/bin/python');
const SHERPA_MODEL_DIR =
process.env.SHERPA_MODEL_DIR??
path.join(TEST_TMP, 'models/sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16');
const VAD_MODEL = process.env.VAD_MODEL?? path.join(TEST_TMP, 'models/silero_vad.onnx');
const OUT_FILE = path.join(import.meta.dirname, 'results-2026-12-12.json');

// ---------------------------------------------------------------------------
// WAV 读取（PCM16、任意声道取 ch0、任意采样率）
// ---------------------------------------------------------------------------
function readWav(file: string): { samples: Int16Array; sampleRate: number} {
const buf = fs.readFileSync(file);
assert.equal(buf.toString('ascii', 0, 4), 'RIFF', `${file}: not RIFF`);
let offset = 12;
let channels = 1;
let sampleRate = 16000;
let bitsPerSample = 16;
let dataStart = -1;
let dataLen = 0;
while (offset + 8 <= buf.length) {
const id = buf.toString('ascii', offset, offset + 4);
const size = buf.readUInt32LE(offset + 4);
if (id === 'fmt ') {
assert.equal(buf.readUInt16LE(offset + 8), 1, `${file}: only PCM supported`);
channels = buf.readUInt16LE(offset + 10);
sampleRate = buf.readUInt32LE(offset + 12);
bitsPerSample = buf.readUInt16LE(offset + 22);
assert.equal(bitsPerSample, 16, `${file}: only 16-bit supported`);
} else if (id === 'data') {
dataStart = offset + 8;
dataLen = size;
break;
}
offset += 8 + size + (size % 2);
}
assert.ok(dataStart > 0, `${file}: no data chunk`);
const frames = Math.floor(dataLen / 2 / channels);
const samples = new Int16Array(frames);
for (let i = 0; i < frames; i++) samples[i] = buf.readInt16LE(dataStart + i * channels * 2);
return { samples, sampleRate};
}

function to16k(samples: Int16Array, sampleRate: number): Int16Array {
if (sampleRate === 16000) return samples;
return new Pcm16Resampler(sampleRate).process(samples);
}

// ---------------------------------------------------------------------------
// CER / WER（归一化口径见 dataset.md §3）
// ---------------------------------------------------------------------------
function normalizeZh(s: string): string {
return s.toLowerCase().replace(/[\s，。！？；：、,.!?;:'"“”‘’（）()\[\]…—-]+/g, '');
}

function normalizeEn(s: string): string[] {
return s
.toLowerCase()
.replace(/[,.!?;:'"“”‘’()\[\]…—-]+/g, ' ')
.split(/\s+/)
.filter(Boolean);
}

function normalizeAr(s: string): string[] {
return s
.replace(/[\u064B-\u0652\u0670]/g, '') // 去 tashkeel
.replace(/[أإآٱ]/g, 'ا')
.replace(/ة/g, 'ه')
.replace(/ى/g, 'ي')
.replace(/[؟،؛,.!?;:'"“”‘’()\[\]…—-]+/g, ' ')
.split(/\s+/)
.filter(Boolean);
}

/** 词/字级 Levenshtein 距离。 */
function editDistance(a: string[], b: string[]): number {
const m = a.length;
const n = b.length;
const dp: number[][] = Array.from({ length: m + 1}, () => new Array<number>(n + 1).fill(0));
for (let i = 0; i <= m; i++) dp[i][0] = i;
for (let j = 0; j <= n; j++) dp[0][j] = j;
for (let i = 1; i <= m; i++) {
for (let j = 1; j <= n; j++) {
dp[i][j] = Math.min(
dp[i - 1][j] + 1,
dp[i][j - 1] + 1,
dp[i - 1][j - 1] + (a[i - 1] === b[j - 1]? 0: 1),
);
}
}
return dp[m][n];
}

function cer(reference: string, hypothesis: string): { rate: number; refChars: number; errors: number} {
const ref = [...normalizeZh(reference)];
const hyp = [...normalizeZh(hypothesis)];
const errors = editDistance(ref, hyp);
return { rate: ref.length? errors / ref.length: NaN, refChars: ref.length, errors};
}

function wer(reference: string, hypothesis: string, lang: 'en' | 'ar'): { rate: number; refWords: number; errors: number} {
const ref = lang === 'en'? normalizeEn(reference): normalizeAr(reference);
const hyp = lang === 'en'? normalizeEn(hypothesis): normalizeAr(hypothesis);
const errors = editDistance(ref, hyp);
return { rate: ref.length? errors / ref.length: NaN, refWords: ref.length, errors};
}

// ---------------------------------------------------------------------------
// 测试用例（参考文本出处见 dataset.md §1）
// ---------------------------------------------------------------------------
interface BenchCase {
id: string;
scenario: string;
file: string;
language: 'zh' | 'en' | 'ar';
reference: string | null; // null = 无参考文本，只记延迟与原文
referenceProvenance: 'synthesis-input' | 'inferred' | 'none';
}

const CASES: BenchCase[] = [
{
id: 'B1-zh-synth',
scenario: '中文连续讲话（合成单句）',
file: path.join(TEST_TMP, 'tts_zh.wav'),
language: 'zh',
reference: '你好，今天怎么样？我想明天去大学。',
referenceProvenance: 'synthesis-input',
},
{
id: 'B2-en-synth',
scenario: '英语连续讲话（合成单句）',
file: path.join(TEST_TMP, 'tts_en.wav'),
language: 'en',
reference: 'Hello, how are you today? I want to go to the university tomorrow.',
referenceProvenance: 'synthesis-input',
},
{
id: 'B3-ar-synth',
scenario: '标准阿拉伯语（合成单句）',
file: path.join(TEST_TMP, 'tts_ar.wav'),
language: 'ar',
reference: 'مرحبا، كيف حالك اليوم؟ أنا أريد أن أذهب إلى الجامعة غدا.',
referenceProvenance: 'synthesis-input',
},
{
id: 'B4-zh-en-classroom-0',
scenario: '中英混杂课堂实录',
file: path.join(SHERPA_MODEL_DIR, 'test_wavs/0.wav'),
language: 'zh',
reference: '昨天是 Monday，today is the day after tomorrow，是星期三',
referenceProvenance: 'inferred',
},
...['1', '2', '3', '4', '46'].map((n): BenchCase => ({
id: `B${4 + Number(n)}-classroom-${n}`,
scenario: '中英课堂实录（延迟/RTF 用，无参考文本）',
file: path.join(SHERPA_MODEL_DIR, `test_wavs/${n}.wav`),
language: 'zh' as const,
reference: null,
referenceProvenance: 'none' as const,
})),
];

interface CaseResult {
id: string;
scenario: string;
language: string;
audioSeconds: number;
provider: string;
firstPartialMs: number | null;
finalLatencyMs: number | null;
wallSeconds: number;
rtf: number;
hypothesis: string;
reference: string | null;
referenceProvenance: string;
cer: { rate: number; refChars: number; errors: number} | null;
wer: { rate: number; refWords: number; errors: number} | null;
note: string;
}

async function main(): Promise<void> {
const router = createDefaultRouter({ pythonBin: PYTHON_BIN, sherpaModelDir: SHERPA_MODEL_DIR, vadModel: VAD_MODEL});
const errors: Error[] = [];
router.onError((e) => errors.push(e));
const seen: Array<RecognitionEvent & { atMs: number}> = [];
router.onEvent((e) => seen.push({...e, atMs: Date.now()}));

const results: CaseResult[] = [];
for (const c of CASES) {
const wav = readWav(c.file);
const pcm = to16k(wav.samples, wav.sampleRate);
const audioSeconds = pcm.length / 16000;
const sessionId = `bench-${c.id}`;
const t0 = Date.now();
let firstPartialMs: number | null = null;
const mark = router.onEvent((e) => {
if (e.sessionId === sessionId && e.status === 'PARTIAL' && firstPartialMs === null) {
firstPartialMs = Date.now() - t0;
}
});
await router.startSession({ sessionId, sourceLanguage: c.language});
for (let i = 0; i < pcm.length; i += 320) {
await router.pushAudio(sessionId, pcm.slice(i, i + 320));
}
const endSegAt = Date.now();
await router.endSegment(sessionId);
// 流式路等 final 吐完；整句路（阿语）final 在 endSegment 后返回。
await new Promise((r) => setTimeout(r, c.language === 'ar'? 3000: 1500));
await router.endSession(sessionId);
mark();
const wallSeconds = (Date.now() - t0) / 1000;
let processingMs = 0; // 最后一个 FINAL 到达 - t0（不含等待 sleep）
const events = seen.filter((e) => e.sessionId === sessionId);
const finals = events.filter((e) => e.status === 'FINAL');
const hypothesis = finals.map((e) => e.text).join('');
const provider = events[0]?.provider?? 'unknown';
const lastFinalAt = finals.length? Math.max(...finals.map((e) => e.atMs)): null;
const finalLatencyMs = lastFinalAt!== null? lastFinalAt - endSegAt: null;
processingMs = lastFinalAt !== null ? lastFinalAt - t0 : wallSeconds * 1000;

let cerRes: CaseResult['cer'] = null;
let werRes: CaseResult['wer'] = null;
let note = '';
if (c.reference!== null) {
if (c.language === 'zh') cerRes = cer(c.reference, hypothesis);
else werRes = wer(c.reference, hypothesis, c.language);
if (c.referenceProvenance === 'inferred') {
note = '参考文本为推断文本（无官方转写），CER/WER 仅供参考，不是验收成绩。';
}
} else {
note = '无参考文本，未算 CER/WER。';
}
if (c.language === 'ar') {
note += ' 阿语为整句路，无 PARTIAL；延迟为 endSegment→FINAL。';
}
results.push({
id: c.id,
scenario: c.scenario,
language: c.language,
audioSeconds: Number(audioSeconds.toFixed(2)),
provider,
firstPartialMs,
finalLatencyMs,
wallSeconds: Number(wallSeconds.toFixed(2)),
rtf: Number((processingMs / 1000 / audioSeconds).toFixed(3)),
hypothesis,
reference: c.reference,
referenceProvenance: c.referenceProvenance,
cer: cerRes,
wer: werRes,
note,
});
console.log(
`${c.id}: provider=${provider} firstPartial=${firstPartialMs}ms finalLatency=${finalLatencyMs}ms rtf=${(processingMs / 1000 / audioSeconds).toFixed(3)} hyp=${JSON.stringify(hypothesis)}` +
(cerRes? ` CER=${(cerRes.rate * 100).toFixed(1)}%`: '') +
(werRes? ` WER=${(werRes.rate * 100).toFixed(1)}%`: ''),
);
}

const stats = router.getStats();
await router.close();

const firstPartials = results.map((r) => r.firstPartialMs).filter((x): x is number => x!== null);
const summary = {
generatedAt: new Date().toISOString(),
env: { cpu: 'taskset -c 0 (1 core)', python: PYTHON_BIN, modelDir: SHERPA_MODEL_DIR},
method:
'音频尽快喂块、不按实时 pacing；首 partial 为下限，真实流式延迟 = 分块长度 + 解码时间。首 partial 含每会话 sidecar 冷启动（进程启动+模型加载约 1.2s），稳态预热后首 partial 见 A 组 bench（0.034-0.077s）。RTF 以最后一个 FINAL 到达计，不含等待 sleep。CER/WER 归一化口径见 dataset.md §3。',
results,
aggregates: {
casesRun: results.length,
casesWithReference: results.filter((r) => r.reference!== null).length,
medianFirstPartialMs:
firstPartials.length > 0? [...firstPartials].sort((a, b) => a - b)[Math.floor(firstPartials.length / 2)]: null,
routerEventsAccepted: stats.eventsAccepted,
routerEventsRejected: stats.eventsRejected,
providerErrors: errors.map((e) => e.message),
},
notRun: [
'翻译六向现场打分与首翻 P50/P95（本 VM gtx 回 Sorry 页、本地无 Gemini Key；M5 翻译引擎未验证）',
'约旦口语真人录音、快语速、句中停顿、长句、背景噪声、双人/多人、网络不稳定',
'30 分钟真实 soak（只有 C 组加速模拟）',
'Gemini Live 真人语音链路',
],
specTargets: {
'zh/en WER ≤ 10%': '合成单句上可算，但样本仅 1 句/语种、合成音、非真人连续讲话——不构成验收',
'ar WER ≤ 15%': '合成单句上可算；约旦口语未验证（文献 large-v3 约旦约 35–40%）',
'translation human score 4.3/5': '未测',
'first translation P50 ≤ 2.5s / P95 ≤ 5s': '未测',
'30 min continuous, no crash, no sustained backlog': '加速模拟通过；真实 soak 未测',
},
};
fs.writeFileSync(OUT_FILE, JSON.stringify(summary, null, 2));
console.log(`\n结果已写 ${OUT_FILE}`);
console.log(`router: accepted=${stats.eventsAccepted} rejected=${stats.eventsRejected} errors=${errors.length}`);
if (errors.length) for (const e of errors) console.log(` provider error: ${e.message}`);
console.log('Benchmark done.');
}

main().catch((error: unknown) => {
console.error('Benchmark FAILED:', error);
process.exit(1);
});
