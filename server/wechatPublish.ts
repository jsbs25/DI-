// 微信服务号定时发布：北京时间 07:00 / 20:00 各一篇。
// AppID/AppSecret 只从 Boss 后台设置（store）或环境变量读，绝不写死进代码。
// 流程：access_token → 草稿 draft/add → 发布 freepublish/submit。
// 前置：公众号后台「设置与开发 → 基本配置 → IP白名单」须加入本服务器出口IP，
// 否则微信返回 40164 invalid ip。封面 thumb_media_id 可在 Boss 后台填，
// 留空则自动把站内品牌图上传为永久素材后回填保存。
import fs from 'node:fs';
import path from 'node:path';

export interface WechatPublishConfig {
  appId: string;
  appSecret: string;
  enabled: boolean;
  thumbMediaId: string;
}

const THEMES = [
  { title: '守信的人，路越走越宽', body: ['答应的事做到，做不到的事提前说清。', '信用不是一次大事攒下的，是每天小事不落空。', '今天答应别人的那件小事，先把它做完。'] },
  { title: '克制，是另一种力量', body: ['话到嘴边停三秒，气到心头走十步。', '能管住自己的人，才管得住局面。', '少一次冲动，多一次回旋。'] },
  { title: '感恩让日子发亮', body: ['谢谢说出口，关系就近一分。', '记得别人的好，忘记自己的功。', '今天对一个帮过你的人说声谢谢。'] },
  { title: '求知的人不怕慢', body: ['每天学一点，一年就是一大步。', '不懂就问，不会就练，不丢人。', '把手机放下二十分钟，读几页书。'] },
  { title: '待人如待己', body: ['你希望别人怎样对你，就先怎样对别人。', '一句好话暖三冬，恶语伤人六月寒。', '宽容不是软弱，是格局。'] },
  { title: '清晨的自律，晚上的安宁', body: ['早起一小时，赢下一整天。', '计划写下来，焦虑就少一半。', '睡前放下手机，心就静了。'] },
  { title: '诚实是最短的路', body: ['谎话要圆一百次，真话说一次就够。', '对人坦荡，夜里睡得踏实。', '做买卖讲良心，路才长久。'] },
  { title: '耐心等花开', body: ['种子埋下不会明天开花，但每天都在生长。', '急于求成，往往一事无成。', '把一件事坚持做满一百天再说。'] },
];

export function beijingSlot(now = new Date()): { key: string; hour: number } | null {
  const bj = new Date(now.getTime() + 8 * 3600_000);
  const hour = bj.getUTCHours();
  if (hour !== 7 && hour !== 20) return null;
  const date = bj.toISOString().slice(0, 10);
  return { key: `${date}-${hour}`, hour };
}

export function buildArticle(slotKey: string) {
  const day = Math.floor(Date.parse(slotKey.slice(0, 10)) / 86400_000);
  const idx = ((day * 2 + (slotKey.endsWith('-20') ? 1 : 0)) % THEMES.length + THEMES.length) % THEMES.length;
  const t = THEMES[idx];
  const content = t.body.map((p) => `<p style="font-size:16px;line-height:1.9;color:#333;">${p}</p>`).join('')
    + '<p style="font-size:14px;color:#888;margin-top:24px;">—— ONE 独一 · 燃灯同学学习庭院</p>';
  return { title: t.title, digest: t.body[0], content, author: 'ONE 独一' };
}

let tokenCache = { token: '', exp: 0 };
async function accessToken(cfg: WechatPublishConfig): Promise<string> {
  if (tokenCache.token && Date.now() < tokenCache.exp) return tokenCache.token;
  const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(cfg.appId)}&secret=${encodeURIComponent(cfg.appSecret)}`;
  const r = await fetch(url);
  const j: any = await r.json().catch(() => ({}));
  if (!j.access_token) throw new Error(`微信取token失败 ${j.errcode || ''} ${j.errmsg || ''}`.trim());
  tokenCache = { token: j.access_token, exp: Date.now() + Math.max(60, (j.expires_in || 7200) - 300) * 1000 };
  return tokenCache.token;
}

async function wxPost(token: string, apiPath: string, body: unknown): Promise<any> {
  const r = await fetch(`https://api.weixin.qq.com/cgi-bin/${apiPath}?access_token=${token}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j: any = await r.json().catch(() => ({}));
  if (j.errcode) throw new Error(`微信${apiPath}失败 ${j.errcode} ${j.errmsg || ''}`.trim());
  return j;
}

async function ensureThumb(token: string, cfg: WechatPublishConfig, saveThumb: (id: string) => void): Promise<string> {
  if (cfg.thumbMediaId) return cfg.thumbMediaId;
  const candidates = ['public/earth-one-cover.jpg', 'public/pwa-512x512.png', 'public/apple-touch-icon.png'];
  for (const rel of candidates) {
    const abs = path.resolve(process.cwd(), rel);
    if (!fs.existsSync(abs)) continue;
    const form = new FormData();
    form.append('media', new Blob([fs.readFileSync(abs)]), path.basename(abs));
    const r = await fetch(`https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${token}&type=image`, { method: 'POST', body: form });
    const j: any = await r.json().catch(() => ({}));
    if (j.media_id) { saveThumb(j.media_id); return j.media_id; }
  }
  throw new Error('缺封面图：请在Boss后台填 thumb_media_id，或放一张 public/earth-one-cover.jpg');
}

export async function publishWechatArticle(
  cfg: WechatPublishConfig,
  slotKey: string,
  saveThumb: (id: string) => void,
): Promise<{ mediaId: string; publishId: string; title: string }> {
  if (!cfg.appId || !cfg.appSecret) throw new Error('未配置公众号 AppID/AppSecret（Boss后台填写）');
  const token = await accessToken(cfg);
  const thumb = await ensureThumb(token, cfg, saveThumb);
  const a = buildArticle(slotKey);
  const draft = await wxPost(token, 'draft/add', {
    articles: [{ title: a.title, author: a.author, digest: a.digest, content: a.content, thumb_media_id: thumb, need_open_comment: 0 }],
  });
  const pub = await wxPost(token, 'freepublish/submit', { media_id: draft.media_id });
  return { mediaId: draft.media_id, publishId: String(pub.publish_id || ''), title: a.title };
}

export function startWechatPublishScheduler(opts: {
  getConfig: () => WechatPublishConfig;
  getLastSlot: () => string;
  setLastSlot: (slot: string) => void;
  saveThumb: (id: string) => void;
}) {
  const tick = async () => {
    try {
      const cfg = opts.getConfig();
      if (!cfg.enabled || !cfg.appId || !cfg.appSecret) return;
      const slot = beijingSlot();
      if (!slot || opts.getLastSlot() === slot.key) return;
      const res = await publishWechatArticle(cfg, slot.key, opts.saveThumb);
      opts.setLastSlot(slot.key);
      console.log('[wechat-publish]', slot.key, res.title, res.publishId);
    } catch (e: any) {
      console.warn('[wechat-publish] failed:', e?.message || e);
    }
  };
  const timer = setInterval(tick, 60_000);
  timer.unref?.();
  void tick();
  return timer;
}
