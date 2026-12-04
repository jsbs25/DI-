/**
 * TTS 语音磁盘缓存（2026-12-04 免费提速②）。
 *
 * 背景：POST /api/ai/tts 只有内存缓存（geminiTtsWavCache，上限 96 条），
 * 每次部署/重启就冷掉，每天 20 词、字母发音、例句每次都要重新合成（约 3 秒出声）。
 * 本模块在内存缓存后面加一层磁盘缓存：合成好的 WAV 按缓存键哈希落盘，
 * 重启不冷、重复点读瞬间出声。
 *
 * 规矩：
 * - 只缓存短文本（词表/字母/例句类，调用方按 TTS_DISK_CACHE_MAX_TEXT_LEN 把关），
 *   长对话回复不落盘，避免把用户隐私文本存进磁盘缓存；
 * - 文件名只用缓存键的 sha256，元数据不存原文；
 * - 上限 3000 条 / 300MB、TTL 30 天，超限按最久未用清理；
 * - 开关 ONE_TTS_DISK_CACHE（默认开，env=0 回滚为纯内存缓存，行为与改动前一致）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isOneAiSwitchOn } from './ai/oneAiSwitches.ts';

const CACHE_DIR = path.resolve(
  process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'),
  'tts-cache',
);
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 3000;
const MAX_BYTES = 300 * 1024 * 1024;
const PRUNE_INTERVAL_MS = 60_000;

/** 只缓存短文本：词表/字母/例句类。长文本（对话回复等）不落盘。 */
export const TTS_DISK_CACHE_MAX_TEXT_LEN = 200;

export interface TtsDiskCacheEntry {
  audioBase64: string;
  model: string;
  voice: string;
}

let lastPruneAt = 0;

function filesFor(key: string): { wav: string; meta: string } {
  const hash = crypto.createHash('sha256').update(key).digest('hex');
  return {
    wav: path.join(CACHE_DIR, `${hash}.wav`),
    meta: path.join(CACHE_DIR, `${hash}.json`),
  };
}

export function ttsDiskCacheEnabled(): boolean {
  return isOneAiSwitchOn('ONE_TTS_DISK_CACHE');
}

export function getTtsDiskCache(key: string): TtsDiskCacheEntry | null {
  if (!ttsDiskCacheEnabled()) return null;
  try {
    const { wav, meta } = filesFor(key);
    if (!fs.existsSync(wav) || !fs.existsSync(meta)) return null;
    const parsed = JSON.parse(fs.readFileSync(meta, 'utf-8'));
    const createdAt = Number(parsed?.createdAt || 0);
    if (!createdAt || Date.now() - createdAt > TTL_MS) {
      try {
        fs.unlinkSync(wav);
        fs.unlinkSync(meta);
      } catch {}
      return null;
    }
    const buf = fs.readFileSync(wav);
    if (buf.length <= 44) return null;
    // 命中刷新 mtime，作为 LRU 清理依据
    try {
      const now = new Date();
      fs.utimesSync(wav, now, now);
      fs.utimesSync(meta, now, now);
    } catch {}
    return {
      audioBase64: buf.toString('base64'),
      model: String(parsed?.model || ''),
      voice: String(parsed?.voice || ''),
    };
  } catch {
    return null;
  }
}

export function setTtsDiskCache(key: string, entry: TtsDiskCacheEntry): void {
  if (!ttsDiskCacheEnabled()) return;
  // 异步落盘，不阻塞响应
  setImmediate(() => {
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      const { wav, meta } = filesFor(key);
      fs.writeFileSync(wav, Buffer.from(entry.audioBase64, 'base64'));
      fs.writeFileSync(
        meta,
        JSON.stringify({ model: entry.model, voice: entry.voice, createdAt: Date.now() }),
        'utf-8',
      );
      pruneTtsDiskCache();
    } catch (err) {
      console.warn('[TTS] disk cache write failed:', err);
    }
  });
}

function pruneTtsDiskCache(): void {
  const now = Date.now();
  if (now - lastPruneAt < PRUNE_INTERVAL_MS) return;
  lastPruneAt = now;
  try {
    const names = fs.readdirSync(CACHE_DIR).filter((f) => f.endsWith('.wav'));
    if (names.length <= MAX_ENTRIES) {
      // 条数没超仍可能超字节：只在条数过半时才全量 stat，避免每次写入都扫盘
      if (names.length <= MAX_ENTRIES / 2) return;
    }
    const stats = names
      .map((f) => {
        const p = path.join(CACHE_DIR, f);
        const s = fs.statSync(p);
        return { p, mtimeMs: s.mtimeMs, size: s.size };
      })
      .sort((a, b) => a.mtimeMs - b.mtimeMs);
    let totalBytes = stats.reduce((sum, s) => sum + s.size, 0);
    let count = stats.length;
    for (const s of stats) {
      if (count <= MAX_ENTRIES && totalBytes <= MAX_BYTES) break;
      try {
        fs.unlinkSync(s.p);
        fs.unlinkSync(s.p.replace(/\.wav$/, '.json'));
      } catch {}
      totalBytes -= s.size;
      count -= 1;
    }
  } catch {
    // 清理失败不影响主链路，下次写入再试
  }
}
