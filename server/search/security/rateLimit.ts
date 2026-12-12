// 限流复核（M10）：公开端点内存滑动窗口限流。
// 搜索会触发真实抓取、probe 会触发真实请求、存书库写真实书库，
// 三者都必须限流防滥用放大。窗口状态在内存（重启清零，如实标注）；
// frontier/索引等持久状态不在此处。键上限防内存膨胀。
export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(private maxKeys = 10_000) {}

  /** 返回 true=放行；false=超限。limit 为每 windowMs 次数。 */
  allow(key: string, limit: number, windowMs = 60_000): boolean {
    const now = Date.now();
    const arr = (this.hits.get(key) || []).filter((t) => now - t < windowMs);
    if (arr.length >= limit) {
      this.hits.set(key, arr);
      return false;
    }
    arr.push(now);
    if (this.hits.size >= this.maxKeys && !this.hits.has(key)) {
      // 键数封顶：清掉最旧的一批，防止攻击者用海量 IP 撑爆内存
      const oldest = [...this.hits.keys()].slice(0, 1000);
      for (const k of oldest) this.hits.delete(k);
    }
    this.hits.set(key, arr);
    return true;
  }

  retryAfterSeconds(key: string, windowMs = 60_000): number {
    const arr = this.hits.get(key) || [];
    if (!arr.length) return 0;
    return Math.max(1, Math.ceil((windowMs - (Date.now() - arr[0])) / 1000));
  }
}
