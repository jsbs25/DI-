/**
 * markitdown 文档转换客户端 — 2026-12-01 Boss 批准接入（沙箱实测通过，
 * 报告 ~/workspace/one-oss-eval/50-repos-report-2026-12-01.md 附五）。
 *
 * 架构：VPS（与真浏览器同机）常驻小服务 one-markitdown（:8793，服务文件在
 * deploy/markitdown/），微软 markitdown（MIT）把原生解析器覆盖不了的格式
 * （xlsx/xls/pptx/csv/json/xml 等）转成 Markdown 文本。本模块只做签名调用；
 * 任何失败/超时/服务不可达都返回 null，调用方回落原有报错，绝不冒充转换成功。
 * 只作兜底，不替换现有 epub/pdf/docx/md/txt/html 原生解析路径。
 *
 * 鉴权与 VPS agent / Piper 服务同口径：HMAC-SHA256（X-One-Timestamp +
 * X-One-Signature，签名内容 `${timestamp}.` + 原始文件字节），密钥复用
 * remoteContainerConfig（Boss 后台表单优先、env 兜底），不进仓库、不下发前端。
 * 开关 ONE_AI_MARKITDOWN 默认开，env=0 回滚（与改动前一致）。
 */
import { createHmac } from 'node:crypto';
import { remoteContainerConfig } from '../agentWorkspace/remoteContainerRunner.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';

/** VPS 服务单文件上限（与 md_service.py MAX_BODY 同口径） */
export const MARKITDOWN_MAX_BYTES = 64 * 1024 * 1024;

/** markitdown 能转、本站原生解析器覆盖不了的扩展名（兜底范围） */
export const MARKITDOWN_EXTENSIONS = new Set([
  '.xlsx',
  '.xls',
  '.pptx',
  '.csv',
  '.json',
  '.xml',
]);

export function isMarkitdownEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AI_MARKITDOWN');
}

/** 由 VPS agent 地址推导 markitdown 服务地址（同主机 :8793）；env 可整体覆盖。 */
export function markitdownServiceUrl(): string {
  const override = String(process.env.ONE_MARKITDOWN_URL || '').trim().replace(/\/+$/, '');
  if (override) return override;
  const cfg = remoteContainerConfig();
  if (!cfg.url) return '';
  try {
    const u = new URL(cfg.url);
    u.port = '8793';
    u.pathname = '';
    u.search = '';
    u.hash = '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/** HMAC 签名（原始字节版）：签名内容 `${timestamp}.` + 文件字节，与 md_service.py 同口径。 */
export function signMarkitdownRequest(
  secret: string,
  body: Buffer,
  tsSeconds?: number,
): { timestamp: string; signature: string } {
  const timestamp = String(tsSeconds ?? Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex');
  return { timestamp, signature };
}

/**
 * 调 VPS one-markitdown 服务把文件字节转成 Markdown 纯文本。
 * 成功返回 markdown 字符串；开关关/未配置/超时/服务报错/空结果一律返回 null。
 * timeoutMs：导入路径可给 100s（VPS 子进程上限 90s），工具路径建议 45s。
 */
export async function convertWithMarkitdown(opts: {
  buffer: Buffer;
  fileName: string;
  timeoutMs?: number;
}): Promise<string | null> {
  if (!isMarkitdownEnabled()) return null;
  const buffer = opts.buffer;
  if (!buffer || buffer.length === 0 || buffer.length > MARKITDOWN_MAX_BYTES) return null;
  const base = markitdownServiceUrl();
  const secret = remoteContainerConfig().secret;
  if (!base || !secret) return null;

  const { timestamp, signature } = signMarkitdownRequest(secret, buffer);
  const timeoutMs = Math.max(5000, Math.min(120000, opts.timeoutMs ?? 100000));
  try {
    const res = await fetch(`${base}/convert`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-One-Timestamp': timestamp,
        'X-One-Signature': signature,
        'X-One-Filename': encodeURIComponent(String(opts.fileName || 'upload').slice(0, 200)),
      },
      body: new Uint8Array(buffer),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data: any = await res.json().catch(() => null);
    const markdown = typeof data?.markdown === 'string' ? data.markdown : '';
    return markdown.trim() ? markdown : null;
  } catch {
    return null;
  }
}
