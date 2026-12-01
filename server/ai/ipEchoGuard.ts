/**
 * IP 回显类站点守卫（2026-12-01 ipify 假 IP 事件，Boss 已放行修复）
 *
 * 这类站点返回「请求方出口 IP」。web_research 是网站服务器直连抓取，
 * 抓到的只会是网站服务器的出口，冒充云端真浏览器结果是错环境——整条路径封死：
 * web_research 命中这类 URL 直接拒绝并指路 vps_browser_act，
 * 查 IP 一律由云端真 Chromium 打开页面读真实返回。
 */

const IP_ECHO_HOSTS = new Set([
  'api.ipify.org',
  'api64.ipify.org',
  'ipify.org',
  'www.ipify.org',
  'ifconfig.me',
  'icanhazip.com',
  'checkip.amazonaws.com',
]);

/** 主机名是否 IP 回显类站点（ipify 子域一律算） */
export function isIpEchoHost(hostname: string): boolean {
  const h = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  if (!h) return false;
  if (IP_ECHO_HOSTS.has(h)) return true;
  return h.endsWith('.ipify.org');
}

/** URL 是否指向 IP 回显类站点（解析失败按不是处理，不误伤普通抓取） */
export function isIpEchoUrl(rawUrl: string): boolean {
  try {
    return isIpEchoHost(new URL(String(rawUrl || '')).hostname);
  } catch {
    return false;
  }
}
