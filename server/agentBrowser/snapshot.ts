/**
 * One Browser · 页面精简快照（ONE AUTONOMOUS INTELLIGENCE 任务 D）
 *
 * 借鉴 CDP / Playwright MCP 的 snapshot 思想：把一页 HTML 提炼成 AI 看得懂的
 * 精简结构——标题、正文摘要、链接/表单/按钮/图片清单，每个可交互元素带稳定
 * 编号引用（e1、e2…），AI 按编号操作，不用自己写 CSS 选择器。
 *
 * 实现说明：项目依赖里没有 jsdom / cheerio，这里用最小正则解析器（零新依赖）。
 * 限制：不执行 JS、不处理畸形嵌套的极端情况、shadow DOM / 动态渲染内容看不到；
 * 需要真渲染时走 headless.ts（可用时）。密码字段只报存在、绝不报值。
 */

export interface SnapshotLink {
  ref: string;
  text: string;
  href: string;
}

export interface SnapshotField {
  ref: string;
  name: string;
  type: string;
  label: string;
  required: boolean;
  /** 仅密码字段为 true；快照里不含任何字段值 */
  isPassword?: boolean;
}

export interface SnapshotForm {
  ref: string;
  action: string;
  method: string;
  fields: SnapshotField[];
  hasPassword: boolean;
}

export interface SnapshotButton {
  ref: string;
  text: string;
}

export interface SnapshotImage {
  ref: string;
  alt: string;
  src: string;
}

export interface PageSnapshot {
  title: string;
  url: string;
  textSummary: string;
  links: SnapshotLink[];
  forms: SnapshotForm[];
  buttons: SnapshotButton[];
  images: SnapshotImage[];
  meta: {
    status?: number;
    /** 命中拦截/验证页特征时的中文提示；正常页面为空 */
    blockedHint?: string;
    /** 解析器说明（诚实标注能力边界） */
    parser: 'regex-minimal';
  };
}

const LIMITS = {
  textSummary: 2000,
  links: 100,
  forms: 20,
  fieldsPerForm: 50,
  buttons: 50,
  images: 50,
  textLen: 200,
};

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    });
}

function stripTags(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\r]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function attr(tag: string, name: string): string {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  if (!m) return '';
  return decodeEntities(m[1] ?? m[2] ?? m[3] ?? '');
}

function hasAttr(tag: string, name: string): boolean {
  return new RegExp(`\\b${name}(\\s*=|\\s|>|/)`, 'i').test(tag);
}

function resolveUrl(raw: string, baseUrl: string): string {
  const v = (raw || '').trim();
  if (!v) return '';
  try {
    return new URL(v, baseUrl).toString();
  } catch {
    return v;
  }
}

function cleanText(s: string, max = LIMITS.textLen): string {
  const t = decodeEntities(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** 拦截/验证页特征检测：命中返回中文提示，否则 undefined。 */
export function detectBlockedHint(html: string, status?: number): string | undefined {
  const lower = html.toLowerCase();
  if (status === 403) return '对方服务器返回 403，拒绝访问（可能是地区/风控限制）';
  if (status === 401) return '对方要求先登录（401），未登录状态看不到内容';
  if (status === 429) return '对方限流（429），请求太频繁，稍后再试';
  const checks: Array<[RegExp, string]> = [
    [/captcha|人机验证|验证码|verify you are (a )?human|are you a robot|请完成验证|滑动验证|点击.*验证/, '页面要求完成人机验证（验证码），自动打开过不了，需要用户自己在系统浏览器里完成'],
    [/cloudflare|attention required|checking your browser|just a moment|cf-challenge|turnstile/, '页面被 Cloudflare 等防护拦截，正在做浏览器检查，自动打开过不了'],
    [/access denied|访问被拒绝|禁止访问|403 forbidden|request blocked|被拦截/, '对方拒绝了这次访问（可能按地区或设备拦截）'],
    [/x-frame-options|frame-ancestors|refused to (display|connect)|无法在框架中|不能在.*中打开/, '对方禁止页面被嵌入框架打开，只能用系统浏览器打开'],
    [/请登录后|登录后查看|sign in to continue|log in to continue|请先登录/, '页面要求先登录才能看内容'],
    [/unusual traffic|异常流量|检测到异常|security check|安全验证/, '对方触发了安全检查（异常流量），自动打开过不了'],
  ];
  for (const [re, hint] of checks) {
    if (re.test(lower)) return hint;
  }
  return undefined;
}

interface PendingItem {
  index: number;
  kind: 'link' | 'form' | 'button' | 'image';
  link?: Omit<SnapshotLink, 'ref'>;
  form?: Omit<SnapshotForm, 'ref' | 'fields'> & { rawFields: Array<Omit<SnapshotField, 'ref'> & { index: number }> };
  button?: Omit<SnapshotButton, 'ref'>;
  image?: Omit<SnapshotImage, 'ref'>;
}

/**
 * 把 HTML 提炼成精简快照。纯函数，不发网络请求。
 * ref 编号按元素在文档中出现的先后顺序统一分配（e1、e2…），表单字段也占编号。
 */
export function extractPageSnapshot(
  html: string,
  baseUrl: string,
  opts: { status?: number } = {},
): PageSnapshot {
  const src = typeof html === 'string' ? html : '';
  const titleMatch = src.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? cleanText(titleMatch[1], 300) : '';

  // label for=id 映射，供字段取标签
  const labelByFor = new Map<string, string>();
  for (const m of src.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/gi)) {
    const forId = attr(m[1], 'for');
    if (forId) labelByFor.set(forId, cleanText(m[2], 80));
  }

  const items: PendingItem[] = [];

  // 链接
  for (const m of src.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const hrefRaw = attr(m[1], 'href');
    if (!hrefRaw || /^(javascript:|mailto:|tel:|#)/i.test(hrefRaw.trim())) continue;
    const href = resolveUrl(hrefRaw, baseUrl);
    if (!/^https?:\/\//i.test(href)) continue;
    const text = cleanText(m[2]) || cleanText(attr(m[1], 'aria-label')) || href;
    items.push({ index: m.index ?? 0, kind: 'link', link: { text, href } });
  }

  // 表单（含字段）
  for (const m of src.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const formAttrs = m[1];
    const inner = m[2];
    const formIndex = m.index ?? 0;
    const rawFields: Array<Omit<SnapshotField, 'ref'> & { index: number }> = [];
    let hasPassword = false;

    const fieldTags: Array<{ index: number; tag: string; kind: 'input' | 'select' | 'textarea' }> = [];
    for (const fm of inner.matchAll(/<input\b[^>]*>/gi)) fieldTags.push({ index: formIndex + (fm.index ?? 0), tag: fm[0], kind: 'input' });
    for (const fm of inner.matchAll(/<select\b[^>]*>/gi)) fieldTags.push({ index: formIndex + (fm.index ?? 0), tag: fm[0], kind: 'select' });
    for (const fm of inner.matchAll(/<textarea\b[^>]*>/gi)) fieldTags.push({ index: formIndex + (fm.index ?? 0), tag: fm[0], kind: 'textarea' });
    fieldTags.sort((a, b) => a.index - b.index);

    for (const ft of fieldTags) {
      const type = ft.kind === 'input' ? (attr(ft.tag, 'type') || 'text').toLowerCase() : ft.kind;
      if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'image' || type === 'reset') continue;
      const name = attr(ft.tag, 'name') || attr(ft.tag, 'id') || '';
      const id = attr(ft.tag, 'id');
      const label =
        (id ? labelByFor.get(id) || '' : '') ||
        cleanText(attr(ft.tag, 'aria-label'), 80) ||
        cleanText(attr(ft.tag, 'placeholder'), 80) ||
        name;
      const isPassword = type === 'password';
      if (isPassword) hasPassword = true;
      rawFields.push({
        index: ft.index,
        name,
        type,
        label,
        required: hasAttr(ft.tag, 'required'),
        ...(isPassword ? { isPassword: true } : {}),
      });
      if (rawFields.length >= LIMITS.fieldsPerForm) break;
    }

    items.push({
      index: formIndex,
      kind: 'form',
      form: {
        action: resolveUrl(attr(formAttrs, 'action') || baseUrl, baseUrl),
        method: (attr(formAttrs, 'method') || 'get').toLowerCase(),
        hasPassword,
        rawFields,
      },
    });
  }

  // 按钮：<button> 与 submit/button 型 input
  for (const m of src.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const text = cleanText(m[2]) || cleanText(attr(m[1], 'aria-label')) || '按钮';
    items.push({ index: m.index ?? 0, kind: 'button', button: { text } });
  }
  for (const m of src.matchAll(/<input\b[^>]*>/gi)) {
    const type = (attr(m[0], 'type') || '').toLowerCase();
    if (type !== 'submit' && type !== 'button') continue;
    const text = cleanText(attr(m[0], 'value')) || (type === 'submit' ? '提交' : '按钮');
    items.push({ index: m.index ?? 0, kind: 'button', button: { text } });
  }

  // 图片
  for (const m of src.matchAll(/<img\b([^>]*)>/gi)) {
    const srcRaw = attr(m[1], 'src') || attr(m[1], 'data-src');
    if (!srcRaw || /^data:/i.test(srcRaw)) continue;
    const resolved = resolveUrl(srcRaw, baseUrl);
    if (!/^https?:\/\//i.test(resolved)) continue;
    items.push({ index: m.index ?? 0, kind: 'image', image: { alt: cleanText(attr(m[1], 'alt'), 120), src: resolved } });
  }

  // 按文档顺序统一编号
  items.sort((a, b) => a.index - b.index);
  let counter = 0;
  const nextRef = () => `e${++counter}`;

  const links: SnapshotLink[] = [];
  const forms: SnapshotForm[] = [];
  const buttons: SnapshotButton[] = [];
  const images: SnapshotImage[] = [];

  for (const item of items) {
    if (item.kind === 'link' && item.link && links.length < LIMITS.links) {
      links.push({ ref: nextRef(), ...item.link });
    } else if (item.kind === 'form' && item.form && forms.length < LIMITS.forms) {
      const formRef = nextRef();
      const fields: SnapshotField[] = item.form.rawFields.map((f) => {
        const { index: _idx, ...rest } = f;
        return { ref: nextRef(), ...rest };
      });
      forms.push({
        ref: formRef,
        action: item.form.action,
        method: item.form.method,
        hasPassword: item.form.hasPassword,
        fields,
      });
    } else if (item.kind === 'button' && item.button && buttons.length < LIMITS.buttons) {
      buttons.push({ ref: nextRef(), ...item.button });
    } else if (item.kind === 'image' && item.image && images.length < LIMITS.images) {
      images.push({ ref: nextRef(), ...item.image });
    }
  }

  const textSummaryRaw = stripTags(src);
  const textSummary = textSummaryRaw.length > LIMITS.textSummary
    ? `${textSummaryRaw.slice(0, LIMITS.textSummary)}…`
    : textSummaryRaw;

  const blockedHint = detectBlockedHint(src, opts.status);

  return {
    title,
    url: baseUrl,
    textSummary,
    links,
    forms,
    buttons,
    images,
    meta: {
      ...(typeof opts.status === 'number' ? { status: opts.status } : {}),
      ...(blockedHint ? { blockedHint } : {}),
      parser: 'regex-minimal',
    },
  };
}
