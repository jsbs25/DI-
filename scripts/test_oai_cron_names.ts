/**
 * ONE AUTONOMOUS INTELLIGENCE · cron 英文名与别名验收脚本（接续轮次，缺口⑫）
 * 运行：npx tsx scripts/test_oai_cron_names.ts
 * 覆盖：月份名/星期名（含范围、大小写、步长）、@别名展开、computeNextRun 正确性、
 * 数字表达式回归不变、非法名报错。纯本地计算，付费调用 0。
 */
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';

const testDir = fs.mkdtempSync(path.join(tmpdir(), 'oai-cron-test-'));
process.env.EARTH_ONE_AI_DB_FILE = path.join(testDir, 'one_ai.db');

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function main() {
  const { parseCron, computeNextRun, expandCronAlias, normalizeSpec } = await import(
    '../server/agentRuntime/scheduler.ts'
  );

  // ---------- 星期名 ----------
  const monFri = parseCron('0 9 * * MON-FRI');
  check(
    'MON-FRI 范围 = 1..5',
    JSON.stringify([...monFri.dow.values].sort()) === JSON.stringify([1, 2, 3, 4, 5]),
    [...monFri.dow.values].join(',')
  );
  const numeric = parseCron('0 9 * * 1-5');
  check(
    '数字 1-5 与 MON-FRI 等价（回归）',
    JSON.stringify([...numeric.dow.values].sort()) === JSON.stringify([...monFri.dow.values].sort())
  );
  const lower = parseCron('0 9 * * mon,wed,fri');
  check(
    '小写星期名列表',
    JSON.stringify([...lower.dow.values].sort()) === JSON.stringify([1, 3, 5]),
    [...lower.dow.values].join(',')
  );
  const sun = parseCron('0 0 * * SUN');
  check('SUN = 0', sun.dow.values.has(0) && sun.dow.values.size === 1);

  // ---------- 月份名 ----------
  const jan = parseCron('0 0 1 JAN *');
  check('JAN = 1 月', jan.month.values.has(1) && jan.month.values.size === 1);
  const q = parseCron('0 0 1 JAN,MAR,DEC *');
  check(
    '月份名列表',
    JSON.stringify([...q.month.values].sort((a, b) => a - b)) === JSON.stringify([1, 3, 12]),
    [...q.month.values].join(',')
  );
  const step = parseCron('0 0 1 JAN/3 *');
  check(
    '月份名步长 JAN/3 = 1,4,7,10',
    JSON.stringify([...step.month.values].sort((a, b) => a - b)) === JSON.stringify([1, 4, 7, 10]),
    [...step.month.values].join(',')
  );

  // ---------- @别名 ----------
  check('@daily 展开', expandCronAlias('@daily') === '0 0 * * *');
  check('@midnight = @daily', expandCronAlias('@midnight') === expandCronAlias('@daily'));
  check('@hourly 展开', expandCronAlias('@hourly') === '0 * * * *');
  check('@weekly 展开', expandCronAlias('@weekly') === '0 0 * * 0');
  check('@monthly 展开', expandCronAlias('@monthly') === '0 0 1 * *');
  check('@yearly 展开', expandCronAlias('@yearly') === '0 0 1 1 *');
  check('@annually = @yearly', expandCronAlias('@annually') === expandCronAlias('@yearly'));
  check('别名大小写不敏感', expandCronAlias('@DAILY') === '0 0 * * *');
  check('普通表达式原样返回', expandCronAlias('*/15 * * * *') === '*/15 * * * *');
  const daily = parseCron('@daily');
  check('@daily 可直接 parseCron', daily.minute.values.has(0) && daily.hour.values.has(0));
  const norm = normalizeSpec('cron', { expr: '@hourly' });
  check('normalizeSpec 存展开后的表达式', norm.type === 'cron' && norm.expr === '0 * * * *', JSON.stringify(norm));

  // ---------- computeNextRun ----------
  // 2026-11-28 是周六（本地时间构造，避免时区歧义：用 Date 构造后按本地字段断言）
  const sat = new Date(2026, 10, 28, 10, 0, 0); // 本地 2026-11-28 10:00
  check('测试基准日确为周六', sat.getDay() === 6, `day=${sat.getDay()}`);
  const nextWeekday = computeNextRun({ type: 'cron', expr: '0 9 * * MON-FRI' }, sat.getTime());
  const nd = nextWeekday ? new Date(nextWeekday) : null;
  check(
    'MON-FRI 下一次 = 下周一 09:00',
    Boolean(nd && nd.getDay() === 1 && nd.getHours() === 9 && nd.getMinutes() === 0 && nd.getDate() === 30),
    nd ? nd.toString() : 'null'
  );
  const nextDaily = computeNextRun({ type: 'cron', expr: '@daily' }, sat.getTime());
  const dd = nextDaily ? new Date(nextDaily) : null;
  check(
    '@daily 下一次 = 次日 00:00',
    Boolean(dd && dd.getDate() === 29 && dd.getHours() === 0 && dd.getMinutes() === 0),
    dd ? dd.toString() : 'null'
  );
  const nextJan = computeNextRun({ type: 'cron', expr: '0 0 1 JAN *' }, sat.getTime());
  const jd = nextJan ? new Date(nextJan) : null;
  check(
    'JAN 下一次 = 次年 1 月 1 日',
    Boolean(jd && jd.getFullYear() === 2027 && jd.getMonth() === 0 && jd.getDate() === 1),
    jd ? jd.toString() : 'null'
  );

  // ---------- 非法输入 ----------
  let threw = false;
  try { parseCron('0 9 * * FUNDAY'); } catch { threw = true; }
  check('非法星期名报错', threw);
  threw = false;
  try { parseCron('0 9 * FOO *'); } catch { threw = true; }
  check('非法月份名报错', threw);
  threw = false;
  try { parseCron('0 9 * * FRI-MON'); } catch { threw = true; }
  check('反向范围报错', threw);
  threw = false;
  try { parseCron('@reboot'); } catch { threw = true; }
  check('不支持的 @reboot 报错（不假装支持）', threw);

  console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('TEST CRASH', err);
  process.exit(1);
});
