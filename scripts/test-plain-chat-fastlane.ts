/**
 * 纯聊天快速通道判定测试（2026-11-29 速度修复）。
 * 纯对话 → true（走真流式快路）；动作/资料/深度/长输入 → false（走执行引擎，行为不变）。
 */
import { isPlainConversationalTurn } from '../server/ai/plainChatFastLane.ts';

let passed = 0;
let failed = 0;
function check(name: string, actual: boolean, expected: boolean) {
  if (actual === expected) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`FAIL ${name}: expected ${expected}, got ${actual}`);
  }
}

const fast = (prompt: string, extra?: Partial<{ intentKind: string; complexity: string }>) =>
  isPlainConversationalTurn({ prompt, intentKind: 'casual_greeting', complexity: 'simple', ...extra });

// ---- 应走快速通道（纯对话）----
check('greeting', fast('你好'), true);
check('greeting2', fast('在吗'), true);
check('thanks', fast('谢谢你'), true);
check('smalltalk', fast('今天好累啊'), true);
check('simple-fact', fast('约旦的首都是哪里'), true);
check('opinion', fast('你觉得冬天好还是夏天好'), true);
check('joke', fast('讲个笑话听听'), true);
check('translate-short', fast('把「你好」翻译成阿拉伯语'), true);
check('continue', fast('然后呢'), true);
check('medium-explain', fast('为什么月亮有时候圆有时候弯', { complexity: 'medium' }), true);

// ---- 不应走快速通道（动作/资料/深度/长输入）----
check('search', fast('帮我查一下约旦最新新闻'), false);
check('weather', fast('今天天气怎么样'), false);
check('music', fast('放首歌听听'), false);
check('image', fast('帮我画一张小熊猫看书的图'), false);
check('vps-cmd', fast('在云端电脑运行 date 命令'), false);
check('vps-browser', fast('用你的真浏览器打开 https://api.ipify.org'), false);
check('url', fast('看看这个链接 https://example.com'), false);
check('remember', fast('记住我喜欢蓝色'), false);
check('partner-call', fast('帮我叫一下我老婆'), false);
check('partner-activity', fast('我老婆在干嘛'), false);
check('phone', fast('给我老婆打电话'), false);
check('open-site', fast('打开 GitHub'), false);
check('github-write', fast('在仓库里新建一个文件并开 PR'), false);
check('file', fast('把这段存成文件'), false);
check('nav', fast('去语言中心'), false);
check('movie', fast('帮我找一部电影'), false);
check('deep', fast('你好', { complexity: 'deep' }), false);
check('deep-kind', fast('你好', { intentKind: 'deep_analysis_request' }), false);
check('memory-kind', fast('你好', { intentKind: 'memory_management' }), false);
check('long', fast('好'.repeat(401)), false);
check('empty', fast(''), false);
check('news', fast('今天有什么新闻'), false);
check('multistep', fast('先查一下天气再放首歌最后记住结果'), false);
// 2026-11-30 每小时检查（工具链/防编造）补：口语天气问法与删除请求此前漏进快速通道，
// 直答无天气工具、无删除执行，温度/删除声称只能靠模型发挥——必须走执行引擎。
check('weather-degrees', fast('安曼多少度'), false);
check('weather-hot', fast('安曼热吗'), false);
check('weather-cold', fast('今天安曼冷不冷'), false);
check('delete-file', fast('帮我删掉那个文件'), false);
check('movie-ge', fast('看个电影'), false);

console.log(`plain-chat-fastlane: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
