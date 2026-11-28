// 逐音口型验收（用户定版 2026-11-28）：
// ① 朗读路径逐字对齐抽查：啊→大张、哦→圆唇、妈→先闭唇后大张、你→扁嘴、标点→闭嘴
// ② 实时语音路径逐音跟随：模拟频谱 → 口型分类；无声闭嘴
// 运行：npx tsx scripts/test_viseme_motion.ts
import {
  buildVisemeTimeline,
  classifyVisemeFromSpectrum,
  spectrumFeaturesFromFreqData,
  visemeAtProgress,
  visemeFrameWeights,
} from '../src/components/ai/visemeMotion.ts';

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) { pass += 1; console.log(`  ✓ ${name}`); }
  else { fail += 1; console.log(`  ✗ ${name} ${extra}`); }
};

const mainVisemeOf = (text: string) => {
  const tl = buildVisemeTimeline(text);
  // 取韵母段（第二个段，若有）作为这个字的口型
  const seg = tl.segments.find((s) => s.viseme !== 'closed' && s.viseme !== 'small') ?? tl.segments[tl.segments.length - 1];
  return seg?.viseme;
};

console.log('① 朗读逐字对齐');
check('啊 → 大张 wide', mainVisemeOf('啊') === 'wide', mainVisemeOf('啊'));
check('哦 → 圆唇 round', mainVisemeOf('哦') === 'round', mainVisemeOf('哦'));
check('呜 → 圆唇 round', mainVisemeOf('呜') === 'round', mainVisemeOf('呜'));
check('你 → 扁嘴 flat', mainVisemeOf('你') === 'flat', mainVisemeOf('你'));
check('衣 → 扁嘴 flat', mainVisemeOf('衣') === 'flat', mainVisemeOf('衣'));
check('饿 → 张嘴 open', mainVisemeOf('饿') === 'open', mainVisemeOf('饿'));
{
  const tl = buildVisemeTimeline('妈');
  check('妈 → 起头闭唇 closed', tl.segments[0]?.viseme === 'closed', JSON.stringify(tl.segments));
  check('妈 → 韵母大张 wide', tl.segments[1]?.viseme === 'wide', JSON.stringify(tl.segments));
}
{
  const tl = buildVisemeTimeline('你好，世界。');
  const atPause = visemeAtProgress(tl, (tl.segments[4].start + 0.01) / tl.totalWeight);
  check('逗号处闭嘴', atPause.viseme === 'closed', JSON.stringify(atPause));
  const end = visemeAtProgress(tl, 0.999);
  check('句号处闭嘴', end.viseme === 'closed', JSON.stringify(end));
  check('进度 0 前闭嘴', visemeAtProgress(tl, -0.1).viseme === 'closed');
  check('进度 1 后闭嘴', visemeAtProgress(tl, 1).viseme === 'closed');
  // 逐字走一遍：每个字的韵母段口型应与该字一致
  const expected: Array<[string, string]> = [['你', 'flat'], ['好', 'wide'], ['世', 'flat'], ['界', 'open']];
  for (const [ch, v] of expected) {
    const seg = tl.segments.find((s) => s.char === ch && s.viseme !== 'small' && s.viseme !== 'closed');
    check(`「${ch}」口型 ${v}`, seg?.viseme === v, JSON.stringify(seg));
  }
}
{
  const w = visemeFrameWeights({ viseme: 'round', openness: 0.8 });
  check('圆唇帧权重主导', w.talkRound >= 0.8 && w.talkWide === 0 && w.talkFlat === 0, JSON.stringify(w));
  const wf = visemeFrameWeights({ viseme: 'flat', openness: 0.5 });
  check('扁嘴帧权重主导', wf.talkFlat >= 0.5 && wf.talkRound === 0, JSON.stringify(wf));
  const wc = visemeFrameWeights({ viseme: 'closed', openness: 0 });
  check('闭嘴全零', Object.values(wc).every((x) => x === 0), JSON.stringify(wc));
}

console.log('② 实时语音频谱逐音判定');
const makeFreq = (shape: (hz: number) => number, sampleRate = 24000, bins = 128) => {
  const arr = new Float32Array(bins);
  const binHz = sampleRate / 2 / bins;
  for (let i = 0; i < bins; i++) arr[i] = shape(i * binHz);
  return arr;
};
// 圆唇「哦」：能量压在 200~450Hz
const roundFreq = makeFreq((hz) => (hz >= 150 && hz <= 500 ? -20 : hz <= 1200 ? -55 : -90));
check('低频主导 → 圆唇', classifyVisemeFromSpectrum(spectrumFeaturesFromFreqData(roundFreq, 24000, 0.5)).viseme === 'round');
// 扁嘴「衣」：能量在 2000~3500Hz
const flatFreq = makeFreq((hz) => (hz >= 1800 && hz <= 3600 ? -22 : hz >= 300 && hz <= 900 ? -50 : -90));
check('高频主导 → 扁嘴', classifyVisemeFromSpectrum(spectrumFeaturesFromFreqData(flatFreq, 24000, 0.5)).viseme === 'flat');
// 大张「啊」：低中频都强 + 电平大
const wideFreq = makeFreq((hz) => (hz >= 200 && hz <= 1400 ? -18 : -80));
check('低中频饱满+大电平 → 大张', classifyVisemeFromSpectrum(spectrumFeaturesFromFreqData(wideFreq, 24000, 0.8)).viseme === 'wide');
// 无声闭嘴
check('无声 → 闭嘴', classifyVisemeFromSpectrum(spectrumFeaturesFromFreqData(wideFreq, 24000, 0.01)).viseme === 'closed');
// 擦音微张
const fricFreq = makeFreq((hz) => (hz >= 3500 ? -25 : -85));
check('擦音 → 微张', classifyVisemeFromSpectrum(spectrumFeaturesFromFreqData(fricFreq, 24000, 0.2)).viseme === 'small');

console.log(`\n结果：${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
