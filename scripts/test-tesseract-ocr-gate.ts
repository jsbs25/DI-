/**
 * Tesseract OCR 闸门 + URL 推导测试（2026-12-01 接入）。
 * 闸门定版（实测报告）：平均词置信 ≥85 且低置信(<60)词占比 ≤10% 才采用。
 */
import { resolveTesseractLanguage, tesseractGatePasses, tesseractOcrUrl, type TesseractOcrResult } from '../server/ai/tesseractOcr.ts';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    pass += 1;
    console.log(`PASS ${name}`);
  } else {
    fail += 1;
    console.log(`FAIL ${name}`);
  }
}

const good: TesseractOcrResult = {
  text: 'الحمد لله رب العالمين والصلاة والسلام على سيدنا محمد وعلى آله وصحبه أجمعين أما بعد',
  avgConf: 90.3,
  lowConfRatio: 0.018,
  wordCount: 447,
  ms: 2300,
};

check('实测第8页口径通过闸门', tesseractGatePasses(good) === true);
check('null 不通过', tesseractGatePasses(null) === false);
check('平均置信 84 不通过', tesseractGatePasses({ ...good, avgConf: 84 }) === false);
check('平均置信 85 边界通过', tesseractGatePasses({ ...good, avgConf: 85 }) === true);
check('低置信占比 11% 不通过', tesseractGatePasses({ ...good, lowConfRatio: 0.11 }) === false);
check('低置信占比 10% 边界通过', tesseractGatePasses({ ...good, lowConfRatio: 0.1 }) === true);
check('词数 9 不通过', tesseractGatePasses({ ...good, wordCount: 9 }) === false);
check('短文本不通过', tesseractGatePasses({ ...good, text: 'قصير' }) === false);
check('空文本不通过', tesseractGatePasses({ ...good, text: '   ' }) === false);

check(
  'URL 推导换端口 8795',
  tesseractOcrUrl('http://153.75.84.29:8791') === 'http://153.75.84.29:8795'
);
check('URL 推导空输入回空', tesseractOcrUrl('') === '');
check('URL 推导非法输入回空', tesseractOcrUrl('not a url') === '');
check('阿拉伯语映射 ara', resolveTesseractLanguage('ar') === 'ara');
check('英语映射 eng', resolveTesseractLanguage('en') === 'eng');
check('简体中文映射 chi_sim', resolveTesseractLanguage('zh') === 'chi_sim');
check('中文地区标签映射 chi_sim', resolveTesseractLanguage('zh-CN') === 'chi_sim');
check('English Chinese label maps to chi_sim', resolveTesseractLanguage('Chinese') === 'chi_sim');
check('中文名称映射 chi_sim', resolveTesseractLanguage('中文') === 'chi_sim');
check('自动语言保持双语回退', resolveTesseractLanguage('auto') === 'ara+eng');
check('未知语言不猜测', resolveTesseractLanguage('fr') === null);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
