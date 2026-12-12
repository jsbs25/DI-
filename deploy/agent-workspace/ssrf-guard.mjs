import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const IPV4_BLOCKED = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
];

function ipv4ToInt(address) {
  return address.split('.').reduce((n, part) => ((n << 8) | Number(part)) >>> 0, 0);
}
function inV4Range(address, network, prefix) {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipv4ToInt(address) & mask) === (ipv4ToInt(network) & mask);
}

export function isPublicIpAddress(address) {
  const version = isIP(String(address || '').replace(/^\[|\]$/g, ''));
  if (version === 4) return !IPV4_BLOCKED.some(([network, prefix]) => inV4Range(address, network, prefix));
  if (version !== 6) return false;
  const ip = address.toLowerCase().replace(/^\[|\]$/g, '');
  // IPv4-mapped addresses are denied to avoid alternate encodings of private IPv4 targets.
  if (ip.startsWith('::ffff:')) return false;
  // Only global-unicast 2000::/3 is accepted; deny documentation, benchmarking,
  // ORCHID, 6to4 and other special-purpose ranges conservatively.
  if (!/^2[0-9a-f]{3}:/.test(ip)) return false;
  if (ip.startsWith('2001:db8:') || ip.startsWith('2001:0db8:') ||
      ip.startsWith('2001:0000:') || ip.startsWith('2001::') ||
      ip.startsWith('2001:0002:') || ip.startsWith('2001:2:') ||
      ip.startsWith('2001:0010:') || ip.startsWith('2001:10:') ||
      ip.startsWith('2001:0020:') || ip.startsWith('2001:20:') ||
      ip.startsWith('2002:') || ip.startsWith('3fff:')) return false;
  return true;
}

export async function assertPublicHttpUrl(rawUrl, lookupFn = lookup) {
  let url;
  try { url = new URL(String(rawUrl || '').trim()); }
  catch { throw new Error('网址格式无效，已拒绝浏览器请求。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('浏览器只允许不含凭据的公网 HTTP/HTTPS 地址。');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') || hostname.endsWith('.internal') ||
      hostname.endsWith('.test') || hostname.endsWith('.invalid') ||
      hostname.endsWith('.example')) {
    throw new Error('浏览器目标主机属于本机或保留域名，已按 SSRF 策略拒绝。');
  }
  const version = isIP(hostname);
  let records;
  try {
    records = version ? [{ address: hostname }] : await lookupFn(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('浏览器目标域名无法解析，已拒绝请求。');
  }
  if (!Array.isArray(records) || records.length === 0 ||
      records.some((record) => !isPublicIpAddress(record.address))) {
    throw new Error('浏览器目标解析到非公网或保留 IP，已按 SSRF 策略拒绝。');
  }
  return url;
}
