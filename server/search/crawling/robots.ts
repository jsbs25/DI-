// robots.txt RFC 9309 合规：分组匹配（最具体 UA 组优先）、Allow/Disallow
// 最长匹配优先、同长 Allow 胜、* 通配与 $ 锚、Crawl-delay、Sitemap 声明。
// 取不到 robots（404）= 全允许；5xx/网络错 = 保守视为暂不可抓（RFC 9309 §2.3 精神）。

export interface RobotsRule { allow: boolean; pattern: string }
export interface RobotsGroup { agents: string[]; rules: RobotsRule[]; crawlDelaySec: number | null }
export interface RobotsTxt {
  groups: RobotsGroup[];
  sitemaps: string[];
  /** unavailable: 5xx/网络错误，保守拒绝；missing: 404，全允许 */
  status: 'ok' | 'missing' | 'unavailable';
  fetchedAt: number;
}

export function parseRobotsTxt(text: string): RobotsTxt {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === 'sitemap') { if (value) sitemaps.push(value); continue; }
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawlDelaySec: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (field === 'allow' || field === 'disallow') {
      if (value) current.rules.push({ allow: field === 'allow', pattern: value });
    } else if (field === 'crawl-delay') {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) current.crawlDelaySec = n;
    }
  }
  return { groups, sitemaps, status: 'ok', fetchedAt: Date.now() };
}

function patternToRegExp(pattern: string): RegExp {
  let p = pattern;
  const anchored = p.endsWith('$');
  if (anchored) p = p.slice(0, -1);
  const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp('^' + escaped + (anchored ? '$' : ''));
}

/** 选适用组：UA token 精确/前缀匹配的最具体组；无则 * 组 */
function selectGroups(robots: RobotsTxt, uaToken: string): RobotsGroup[] {
  const token = uaToken.toLowerCase();
  let bestLen = -1;
  let best: RobotsGroup[] = [];
  for (const g of robots.groups) {
    for (const agent of g.agents) {
      if (agent === '*') continue;
      if (token.startsWith(agent) || agent.startsWith(token)) {
        if (agent.length > bestLen) { bestLen = agent.length; best = [g]; }
        else if (agent.length === bestLen && !best.includes(g)) best.push(g);
      }
    }
  }
  if (best.length) return best;
  return robots.groups.filter((g) => g.agents.includes('*'));
}

export function robotsAllows(robots: RobotsTxt, url: string, uaToken = 'ONE-Crawler'): boolean {
  if (robots.status === 'missing') return true;
  if (robots.status === 'unavailable') return false;
  let path: string;
  try {
    const u = new URL(url);
    path = u.pathname + (u.search || '');
  } catch {
    return false;
  }
  let bestLen = -1;
  let allowed = true;
  for (const g of selectGroups(robots, uaToken)) {
    for (const rule of g.rules) {
      if (patternToRegExp(rule.pattern).test(path)) {
        const len = rule.pattern.length;
        if (len > bestLen || (len === bestLen && rule.allow)) {
          bestLen = len;
          allowed = rule.allow;
        }
      }
    }
  }
  return allowed;
}

export function robotsCrawlDelayMs(robots: RobotsTxt, uaToken = 'ONE-Crawler'): number | null {
  let max: number | null = null;
  for (const g of selectGroups(robots, uaToken)) {
    if (g.crawlDelaySec !== null) max = Math.max(max ?? 0, g.crawlDelaySec * 1000);
  }
  return max;
}
