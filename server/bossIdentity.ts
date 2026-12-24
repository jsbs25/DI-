// Boss 登录标识持有者（第 0 批安全急修，2026-11-29）
// 标识值只来自服务器数据文件（Boss 后台表单）或环境变量，绝不写进源码/仓库。
// store 在加载数据文件后调用 setBossIdentity 注入解析结果；
// 在此之前仅环境变量生效（EARTH_ONE_BOSS_ACCOUNT_ID / EARTH_ONE_BOSS_EMAIL）。

let currentAccountId = String(process.env.EARTH_ONE_BOSS_ACCOUNT_ID || '').trim();
let currentEmail = String(process.env.EARTH_ONE_BOSS_EMAIL || '').trim().toLowerCase();

export function setBossIdentity(accountId: string, email: string): void {
  currentAccountId = String(accountId || '').replace(/\s+/g, '').trim();
  currentEmail = String(email || '').replace(/\s+/g, '').trim().toLowerCase();
}

export function bossAccountId(): string {
  return currentAccountId;
}

export function bossEmail(): string {
  return currentEmail;
}

export function legacyBossUserId(): string {
  return currentAccountId ? `user_boss_${currentAccountId}` : '';
}

export function isBossIdentifierValue(raw: string | undefined | null): boolean {
  // 去掉所有空白：手机输入长账号时容易带空格，之前会被直接拒绝。
  const clean = String(raw || '').replace(/\s+/g, '').trim().toLowerCase();
  if (!clean) return false;
  // 公开编号也可作登录账号（密码仍必填，编号本身不是秘密）。
  if (clean === '001' || clean === '00001' || clean === 'boss') return true;
  const account = currentAccountId.replace(/\s+/g, '').toLowerCase();
  if (account && clean === account) return true;
  if (currentEmail && clean === currentEmail) return true;
  if (account && (clean === `${account}@qq.com` || clean === `${account}qq.com`)) return true;
  return false;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Scrub any accidental appearance of Boss's private login identifier from public text fields.
 * 值未知（未配置）时不做任何处理。
 */
export function scrubBossSecretText(value: string | undefined | null, fallback = ''): string {
  const s = String(value || '').trim();
  if (!s) return fallback;
  const secrets = [currentEmail, currentAccountId].filter(Boolean);
  if (secrets.length === 0) return s;
  let cleaned = s;
  for (const secret of secrets) {
    cleaned = cleaned.replace(new RegExp(escapeRegExp(secret), 'gi'), '');
  }
  cleaned = cleaned.replace(/^[·\-\s|]+|[·\-\s|]+$/g, '').trim();
  return cleaned || fallback;
}

export function maskBossIdentifier(value: string | undefined | null): string {
  const s = String(value || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '****';
  return `${s.slice(0, 2)}****${s.slice(-2)}`;
}
