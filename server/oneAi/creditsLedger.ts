import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CreditAccountRecord,
  CreditPolicyRecord,
  CreditTransactionRecord,
  CreditTxType,
} from './factoryTypes.ts';

const DEFAULT_POLICY: Omit<CreditPolicyRecord, 'updatedAt'> = {
  policyVersion: 'v1.0.0',
  inputPer1kTokens: 1.0,
  outputPer1kTokens: 2.5,
  cachedPer1kTokens: 0.25,
  toolCallFlatCredits: 0.5,
  freeTierMultiplier: 1.0,
  defaultGrantCredits: 1000,
  allowNegativeBalance: false,
  updatedBy: 'system-seed',
};

function roundCredits(val: number): number {
  return Math.round(val * 10000) / 10000;
}

export class OneCreditsLedger {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS one_credit_policies (
        policy_version TEXT PRIMARY KEY,
        input_per_1k_tokens REAL NOT NULL,
        output_per_1k_tokens REAL NOT NULL,
        cached_per_1k_tokens REAL NOT NULL,
        tool_call_flat_credits REAL NOT NULL,
        free_tier_multiplier REAL NOT NULL,
        default_grant_credits REAL NOT NULL,
        allow_negative_balance INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 0,
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS one_credit_accounts (
        user_id TEXT PRIMARY KEY,
        user_tier TEXT NOT NULL DEFAULT 'free',
        balance_credits REAL NOT NULL DEFAULT 0,
        lifetime_granted REAL NOT NULL DEFAULT 0,
        lifetime_spent REAL NOT NULL DEFAULT 0,
        lifetime_refunded REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS one_credit_transactions (
        tx_id TEXT PRIMARY KEY,
        idempotency_key TEXT UNIQUE,
        request_id TEXT,
        user_id TEXT NOT NULL,
        tx_type TEXT NOT NULL,
        credits_delta REAL NOT NULL,
        balance_after REAL NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cached_tokens INTEGER NOT NULL DEFAULT 0,
        upstream_cost_usd REAL NOT NULL DEFAULT 0,
        policy_version TEXT NOT NULL,
        task_type TEXT,
        provider_id TEXT,
        endpoint_id TEXT,
        ref_tx_id TEXT,
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'settled',
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES one_credit_accounts(user_id)
      );

      CREATE INDEX IF NOT EXISTS idx_credit_tx_user_time ON one_credit_transactions(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_credit_tx_request ON one_credit_transactions(request_id);
      CREATE INDEX IF NOT EXISTS idx_credit_tx_provider ON one_credit_transactions(provider_id, created_at DESC);
    `);

    const existing = this.db.prepare('SELECT policy_version FROM one_credit_policies WHERE is_active = 1 LIMIT 1').get();
    if (!existing) {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT OR IGNORE INTO one_credit_policies (
            policy_version, input_per_1k_tokens, output_per_1k_tokens, cached_per_1k_tokens,
            tool_call_flat_credits, free_tier_multiplier, default_grant_credits,
            allow_negative_balance, is_active, updated_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          DEFAULT_POLICY.policyVersion,
          DEFAULT_POLICY.inputPer1kTokens,
          DEFAULT_POLICY.outputPer1kTokens,
          DEFAULT_POLICY.cachedPer1kTokens,
          DEFAULT_POLICY.toolCallFlatCredits,
          DEFAULT_POLICY.freeTierMultiplier,
          DEFAULT_POLICY.defaultGrantCredits,
          DEFAULT_POLICY.allowNegativeBalance ? 1 : 0,
          DEFAULT_POLICY.updatedBy,
          now
        );
    }
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {}
      throw err;
    }
  }

  private mapPolicy(r: any): CreditPolicyRecord {
    return {
      policyVersion: String(r.policy_version),
      inputPer1kTokens: Number(r.input_per_1k_tokens),
      outputPer1kTokens: Number(r.output_per_1k_tokens),
      cachedPer1kTokens: Number(r.cached_per_1k_tokens),
      toolCallFlatCredits: Number(r.tool_call_flat_credits),
      freeTierMultiplier: Number(r.free_tier_multiplier),
      defaultGrantCredits: Number(r.default_grant_credits),
      allowNegativeBalance: Boolean(r.allow_negative_balance),
      updatedBy: String(r.updated_by),
      updatedAt: String(r.updated_at),
    };
  }

  private mapAccount(r: any): CreditAccountRecord {
    return {
      userId: String(r.user_id),
      userTier: String(r.user_tier),
      balanceCredits: roundCredits(Number(r.balance_credits)),
      lifetimeGranted: roundCredits(Number(r.lifetime_granted)),
      lifetimeSpent: roundCredits(Number(r.lifetime_spent)),
      lifetimeRefunded: roundCredits(Number(r.lifetime_refunded)),
      updatedAt: String(r.updated_at),
    };
  }

  private mapTx(r: any): CreditTransactionRecord {
    return {
      txId: String(r.tx_id),
      idempotencyKey: r.idempotency_key ? String(r.idempotency_key) : null,
      requestId: r.request_id ? String(r.request_id) : null,
      userId: String(r.user_id),
      txType: String(r.tx_type) as CreditTxType,
      creditsDelta: roundCredits(Number(r.credits_delta)),
      balanceAfter: roundCredits(Number(r.balance_after)),
      inputTokens: Number(r.input_tokens || 0),
      outputTokens: Number(r.output_tokens || 0),
      cachedTokens: Number(r.cached_tokens || 0),
      upstreamCostUsd: Number(r.upstream_cost_usd || 0),
      policyVersion: String(r.policy_version),
      taskType: r.task_type ? String(r.task_type) : null,
      providerId: r.provider_id ? String(r.provider_id) : null,
      endpointId: r.endpoint_id ? String(r.endpoint_id) : null,
      refTxId: r.ref_tx_id ? String(r.ref_tx_id) : null,
      note: String(r.note || ''),
      status: String(r.status || 'settled') as 'settled' | 'refunded',
      createdAt: String(r.created_at),
    };
  }

  public getActivePolicy(): CreditPolicyRecord {
    const row = this.db.prepare('SELECT * FROM one_credit_policies WHERE is_active = 1 LIMIT 1').get();
    if (row) return this.mapPolicy(row);
    return { ...DEFAULT_POLICY, updatedAt: new Date().toISOString() };
  }

  public updatePolicy(input: {
    policyVersion: string;
    inputPer1kTokens: number;
    outputPer1kTokens: number;
    cachedPer1kTokens: number;
    toolCallFlatCredits: number;
    freeTierMultiplier: number;
    defaultGrantCredits: number;
    allowNegativeBalance: boolean;
    updatedBy: string;
  }): CreditPolicyRecord {
    const cleanVersion = String(input.policyVersion || '').trim();
    if (!cleanVersion || cleanVersion.length > 40) {
      throw new Error('policyVersion must be 1-40 characters.');
    }
    const nums = [
      input.inputPer1kTokens,
      input.outputPer1kTokens,
      input.cachedPer1kTokens,
      input.toolCallFlatCredits,
      input.freeTierMultiplier,
      input.defaultGrantCredits,
    ];
    if (nums.some((n) => !Number.isFinite(n) || n < 0)) {
      throw new Error('All credit policy rates must be non-negative finite numbers.');
    }
    const now = new Date().toISOString();
    return this.runInTransaction(() => {
      this.db.prepare('UPDATE one_credit_policies SET is_active = 0 WHERE is_active = 1').run();
      this.db
        .prepare(
          `INSERT INTO one_credit_policies (
            policy_version, input_per_1k_tokens, output_per_1k_tokens, cached_per_1k_tokens,
            tool_call_flat_credits, free_tier_multiplier, default_grant_credits,
            allow_negative_balance, is_active, updated_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(policy_version) DO UPDATE SET
            input_per_1k_tokens = excluded.input_per_1k_tokens,
            output_per_1k_tokens = excluded.output_per_1k_tokens,
            cached_per_1k_tokens = excluded.cached_per_1k_tokens,
            tool_call_flat_credits = excluded.tool_call_flat_credits,
            free_tier_multiplier = excluded.free_tier_multiplier,
            default_grant_credits = excluded.default_grant_credits,
            allow_negative_balance = excluded.allow_negative_balance,
            is_active = 1,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        )
        .run(
          cleanVersion,
          input.inputPer1kTokens,
          input.outputPer1kTokens,
          input.cachedPer1kTokens,
          input.toolCallFlatCredits,
          input.freeTierMultiplier,
          input.defaultGrantCredits,
          input.allowNegativeBalance ? 1 : 0,
          input.updatedBy,
          now
        );
      const saved = this.db.prepare('SELECT * FROM one_credit_policies WHERE policy_version = ?').get(cleanVersion);
      return this.mapPolicy(saved);
    });
  }

  public calculateCredits(input: {
    inputTokens: number;
    outputTokens: number;
    cachedTokens?: number;
    toolCalls?: number;
    isFreeTier?: boolean;
    policy?: CreditPolicyRecord;
  }): number {
    const policy = input.policy || this.getActivePolicy();
    const inTok = Math.max(0, Math.floor(input.inputTokens || 0));
    const outTok = Math.max(0, Math.floor(input.outputTokens || 0));
    const cachedTok = Math.max(0, Math.min(inTok, Math.floor(input.cachedTokens || 0)));
    const billableIn = Math.max(0, inTok - cachedTok);
    const tools = Math.max(0, Math.floor(input.toolCalls || 0));
    const raw =
      (billableIn / 1000) * policy.inputPer1kTokens +
      (cachedTok / 1000) * policy.cachedPer1kTokens +
      (outTok / 1000) * policy.outputPer1kTokens +
      tools * policy.toolCallFlatCredits;
    const multiplier = input.isFreeTier ? policy.freeTierMultiplier : 1;
    return roundCredits(Math.max(0, raw * multiplier));
  }

  private ensureAccountInTx(userId: string, userTier: string): any {
    const cleanUser = String(userId || '').trim();
    if (!cleanUser) throw new Error('userId is required for ONE Credits ledger.');
    let row = this.db.prepare('SELECT * FROM one_credit_accounts WHERE user_id = ?').get(cleanUser);
    if (!row) {
      const policy = this.getActivePolicy();
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO one_credit_accounts (
            user_id, user_tier, balance_credits, lifetime_granted, lifetime_spent, lifetime_refunded, updated_at
          ) VALUES (?, ?, ?, ?, 0, 0, ?)`
        )
        .run(cleanUser, userTier || 'free', policy.defaultGrantCredits, policy.defaultGrantCredits, now);
      row = this.db.prepare('SELECT * FROM one_credit_accounts WHERE user_id = ?').get(cleanUser);
    }
    return row;
  }

  public getAccount(userId: string, userTier = 'free'): CreditAccountRecord {
    return this.runInTransaction(() => this.mapAccount(this.ensureAccountInTx(userId, userTier)));
  }

  public chargeCreditsAtomic(input: {
    userId: string;
    userTier?: string;
    requestId: string;
    idempotencyKey?: string;
    inputTokens: number;
    outputTokens: number;
    cachedTokens?: number;
    toolCalls?: number;
    isFreeTier?: boolean;
    upstreamCostUsd?: number;
    taskType?: string;
    providerId?: string;
    endpointId?: string;
    note?: string;
    explicitCredits?: number;
  }): { ok: boolean; duplicate?: boolean; error?: string; tx?: CreditTransactionRecord; account?: CreditAccountRecord } {
    const idemKey = input.idempotencyKey ? String(input.idempotencyKey).trim() : null;
    return this.runInTransaction(() => {
      if (idemKey) {
        const dup = this.db.prepare('SELECT * FROM one_credit_transactions WHERE idempotency_key = ?').get(idemKey);
        if (dup) {
          const acct = this.db.prepare('SELECT * FROM one_credit_accounts WHERE user_id = ?').get(String(dup.user_id));
          return {
            ok: true,
            duplicate: true,
            tx: this.mapTx(dup),
            account: acct ? this.mapAccount(acct) : undefined,
          };
        }
      }

      const policy = this.getActivePolicy();
      const acctRow = this.ensureAccountInTx(input.userId, input.userTier || 'free');
      const charge =
        typeof input.explicitCredits === 'number' && Number.isFinite(input.explicitCredits) && input.explicitCredits >= 0
          ? roundCredits(input.explicitCredits)
          : this.calculateCredits({
              inputTokens: input.inputTokens,
              outputTokens: input.outputTokens,
              cachedTokens: input.cachedTokens,
              toolCalls: input.toolCalls,
              isFreeTier: input.isFreeTier,
              policy,
            });

      const currentBalance = Number(acctRow.balance_credits);
      const nextBalance = roundCredits(currentBalance - charge);
      if (!policy.allowNegativeBalance && nextBalance < 0) {
        return {
          ok: false,
          error: 'insufficient_internal_credits',
          account: this.mapAccount(acctRow),
        };
      }

      const now = new Date().toISOString();
      const txId = `ctx_${crypto.randomBytes(8).toString('hex')}`;
      this.db
        .prepare(
          `UPDATE one_credit_accounts
           SET balance_credits = ?, lifetime_spent = ?, user_tier = ?, updated_at = ?
           WHERE user_id = ?`
        )
        .run(nextBalance, roundCredits(Number(acctRow.lifetime_spent) + charge), input.userTier || acctRow.user_tier, now, input.userId);

      this.db
        .prepare(
          `INSERT INTO one_credit_transactions (
            tx_id, idempotency_key, request_id, user_id, tx_type, credits_delta, balance_after,
            input_tokens, output_tokens, cached_tokens, upstream_cost_usd, policy_version,
            task_type, provider_id, endpoint_id, ref_tx_id, note, status, created_at
          ) VALUES (?, ?, ?, ?, 'charge', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'settled', ?)`
        )
        .run(
          txId,
          idemKey,
          input.requestId || null,
          input.userId,
          roundCredits(-charge),
          nextBalance,
          Math.max(0, Math.floor(input.inputTokens || 0)),
          Math.max(0, Math.floor(input.outputTokens || 0)),
          Math.max(0, Math.floor(input.cachedTokens || 0)),
          Number(input.upstreamCostUsd || 0),
          policy.policyVersion,
          input.taskType || null,
          input.providerId || null,
          input.endpointId || null,
          String(input.note || '').slice(0, 240),
          now
        );

      const txRow = this.db.prepare('SELECT * FROM one_credit_transactions WHERE tx_id = ?').get(txId);
      const updatedAcct = this.db.prepare('SELECT * FROM one_credit_accounts WHERE user_id = ?').get(input.userId);
      return { ok: true, duplicate: false, tx: this.mapTx(txRow), account: this.mapAccount(updatedAcct) };
    });
  }

  public refundCreditsAtomic(input: {
    refTxId: string;
    note?: string;
    idempotencyKey?: string;
  }): { ok: boolean; duplicate?: boolean; error?: string; tx?: CreditTransactionRecord; account?: CreditAccountRecord } {
    return this.runInTransaction(() => {
      const orig = this.db.prepare('SELECT * FROM one_credit_transactions WHERE tx_id = ?').get(input.refTxId);
      if (!orig) return { ok: false, error: 'transaction_not_found' };
      if (orig.tx_type !== 'charge') return { ok: false, error: 'only_charge_can_be_refunded' };
      if (orig.status === 'refunded') {
        const existingRefund = this.db.prepare('SELECT * FROM one_credit_transactions WHERE ref_tx_id = ? LIMIT 1').get(input.refTxId);
        const acct = this.db.prepare('SELECT * FROM one_credit_accounts WHERE user_id = ?').get(String(orig.user_id));
        return {
          ok: true,
          duplicate: true,
          tx: existingRefund ? this.mapTx(existingRefund) : undefined,
          account: acct ? this.mapAccount(acct) : undefined,
        };
      }

      const refundAmount = roundCredits(Math.abs(Number(orig.credits_delta)));
      const acctRow = this.ensureAccountInTx(String(orig.user_id), 'free');
      const nextBalance = roundCredits(Number(acctRow.balance_credits) + refundAmount);
      const now = new Date().toISOString();
      const txId = `rtx_${crypto.randomBytes(8).toString('hex')}`;
      const idemKey = input.idempotencyKey ? String(input.idempotencyKey).trim() : `refund:${input.refTxId}`;

      this.db
        .prepare("UPDATE one_credit_transactions SET status = 'refunded' WHERE tx_id = ?")
        .run(input.refTxId);
      this.db
        .prepare(
          'UPDATE one_credit_accounts SET balance_credits = ?, lifetime_refunded = ?, updated_at = ? WHERE user_id = ?'
        )
        .run(nextBalance, roundCredits(Number(acctRow.lifetime_refunded) + refundAmount), now, String(orig.user_id));

      this.db
        .prepare(
          `INSERT INTO one_credit_transactions (
            tx_id, idempotency_key, request_id, user_id, tx_type, credits_delta, balance_after,
            input_tokens, output_tokens, cached_tokens, upstream_cost_usd, policy_version,
            task_type, provider_id, endpoint_id, ref_tx_id, note, status, created_at
          ) VALUES (?, ?, ?, ?, 'refund', ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?, 'settled', ?)`
        )
        .run(
          txId,
          idemKey,
          orig.request_id || null,
          String(orig.user_id),
          refundAmount,
          nextBalance,
          String(orig.policy_version),
          orig.task_type || null,
          orig.provider_id || null,
          orig.endpoint_id || null,
          input.refTxId,
          String(input.note || `Refund for ${input.refTxId}`).slice(0, 240),
          now
        );

      const txRow = this.db.prepare('SELECT * FROM one_credit_transactions WHERE tx_id = ?').get(txId);
      const updatedAcct = this.db.prepare('SELECT * FROM one_credit_accounts WHERE user_id = ?').get(String(orig.user_id));
      return { ok: true, duplicate: false, tx: this.mapTx(txRow), account: this.mapAccount(updatedAcct) };
    });
  }

  public adjustCreditsAtomic(input: {
    userId: string;
    txType: 'grant' | 'adjust';
    creditsDelta: number;
    note: string;
    idempotencyKey?: string;
    userTier?: string;
  }): { ok: boolean; duplicate?: boolean; error?: string; tx?: CreditTransactionRecord; account?: CreditAccountRecord } {
    const delta = roundCredits(Number(input.creditsDelta));
    if (!Number.isFinite(delta) || delta === 0) {
      return { ok: false, error: 'creditsDelta must be a non-zero number.' };
    }
    if (input.txType === 'grant' && delta < 0) {
      return { ok: false, error: 'grant must be positive.' };
    }
    const idemKey = input.idempotencyKey ? String(input.idempotencyKey).trim() : null;
    return this.runInTransaction(() => {
      if (idemKey) {
        const dup = this.db.prepare('SELECT * FROM one_credit_transactions WHERE idempotency_key = ?').get(idemKey);
        if (dup) {
          const acct = this.db.prepare('SELECT * FROM one_credit_accounts WHERE user_id = ?').get(String(dup.user_id));
          return { ok: true, duplicate: true, tx: this.mapTx(dup), account: acct ? this.mapAccount(acct) : undefined };
        }
      }
      const policy = this.getActivePolicy();
      const acctRow = this.ensureAccountInTx(input.userId, input.userTier || 'free');
      const nextBalance = roundCredits(Number(acctRow.balance_credits) + delta);
      if (nextBalance < 0 && !policy.allowNegativeBalance) {
        return { ok: false, error: 'adjustment_would_make_balance_negative', account: this.mapAccount(acctRow) };
      }
      const now = new Date().toISOString();
      const txId = `atx_${crypto.randomBytes(8).toString('hex')}`;
      const grantedInc = delta > 0 ? delta : 0;

      this.db
        .prepare(
          'UPDATE one_credit_accounts SET balance_credits = ?, lifetime_granted = ?, updated_at = ? WHERE user_id = ?'
        )
        .run(nextBalance, roundCredits(Number(acctRow.lifetime_granted) + grantedInc), now, input.userId);

      this.db
        .prepare(
          `INSERT INTO one_credit_transactions (
            tx_id, idempotency_key, request_id, user_id, tx_type, credits_delta, balance_after,
            input_tokens, output_tokens, cached_tokens, upstream_cost_usd, policy_version,
            task_type, provider_id, endpoint_id, ref_tx_id, note, status, created_at
          ) VALUES (?, ?, NULL, ?, ?, ?, ?, 0, 0, 0, 0, ?, NULL, NULL, NULL, NULL, ?, 'settled', ?)`
        )
        .run(
          txId,
          idemKey,
          input.userId,
          input.txType,
          delta,
          nextBalance,
          policy.policyVersion,
          String(input.note || '').slice(0, 240),
          now
        );

      const txRow = this.db.prepare('SELECT * FROM one_credit_transactions WHERE tx_id = ?').get(txId);
      const updatedAcct = this.db.prepare('SELECT * FROM one_credit_accounts WHERE user_id = ?').get(input.userId);
      return { ok: true, duplicate: false, tx: this.mapTx(txRow), account: this.mapAccount(updatedAcct) };
    });
  }

  public listTransactions(opts: { userId?: string; limit?: number } = {}): CreditTransactionRecord[] {
    const limit = Math.max(1, Math.min(200, opts.limit ?? 50));
    if (opts.userId) {
      const rows = this.db
        .prepare('SELECT * FROM one_credit_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(opts.userId, limit);
      return rows.map((r) => this.mapTx(r));
    }
    const rows = this.db
      .prepare('SELECT * FROM one_credit_transactions ORDER BY created_at DESC LIMIT ?')
      .all(limit);
    return rows.map((r) => this.mapTx(r));
  }

  public getAdminOverview(): {
    policy: CreditPolicyRecord;
    totals: {
      accounts: number;
      totalBalanceCredits: number;
      totalCreditsSpent: number;
      totalCreditsRefunded: number;
      totalInputTokens: number;
      totalOutputTokens: number;
      totalCachedTokens: number;
      totalUpstreamCostUsd: number;
    };
    byProvider: Array<{ providerId: string; txCount: number; creditsSpent: number; totalTokens: number; upstreamCostUsd: number }>;
    byTask: Array<{ taskType: string; txCount: number; creditsSpent: number; totalTokens: number }>;
    topUsers: CreditAccountRecord[];
  } {
    const policy = this.getActivePolicy();
    const acctAgg: any = this.db
      .prepare(
        `SELECT COUNT(*) AS accounts,
                COALESCE(SUM(balance_credits), 0) AS bal,
                COALESCE(SUM(lifetime_spent), 0) AS spent,
                COALESCE(SUM(lifetime_refunded), 0) AS refunded
         FROM one_credit_accounts`
      )
      .get();
    const tokAgg: any = this.db
      .prepare(
        `SELECT COALESCE(SUM(input_tokens), 0) AS in_tok,
                COALESCE(SUM(output_tokens), 0) AS out_tok,
                COALESCE(SUM(cached_tokens), 0) AS cached_tok,
                COALESCE(SUM(upstream_cost_usd), 0) AS cost_usd
         FROM one_credit_transactions
         WHERE tx_type = 'charge'`
      )
      .get();

    const byProvider = (
      this.db
        .prepare(
          `SELECT COALESCE(provider_id, 'unknown') AS provider_id,
                  COUNT(*) AS tx_count,
                  COALESCE(SUM(ABS(credits_delta)), 0) AS credits_spent,
                  COALESCE(SUM(input_tokens + output_tokens), 0) AS total_tokens,
                  COALESCE(SUM(upstream_cost_usd), 0) AS upstream_cost_usd
           FROM one_credit_transactions
           WHERE tx_type = 'charge' AND status = 'settled'
           GROUP BY COALESCE(provider_id, 'unknown')
           ORDER BY credits_spent DESC LIMIT 15`
        )
        .all() as any[]
    ).map((r) => ({
      providerId: String(r.provider_id),
      txCount: Number(r.tx_count),
      creditsSpent: roundCredits(Number(r.credits_spent)),
      totalTokens: Number(r.total_tokens),
      upstreamCostUsd: Number(Number(r.upstream_cost_usd).toFixed(6)),
    }));

    const byTask = (
      this.db
        .prepare(
          `SELECT COALESCE(task_type, 'unclassified') AS task_type,
                  COUNT(*) AS tx_count,
                  COALESCE(SUM(ABS(credits_delta)), 0) AS credits_spent,
                  COALESCE(SUM(input_tokens + output_tokens), 0) AS total_tokens
           FROM one_credit_transactions
           WHERE tx_type = 'charge' AND status = 'settled'
           GROUP BY COALESCE(task_type, 'unclassified')
           ORDER BY credits_spent DESC LIMIT 15`
        )
        .all() as any[]
    ).map((r) => ({
      taskType: String(r.task_type),
      txCount: Number(r.tx_count),
      creditsSpent: roundCredits(Number(r.credits_spent)),
      totalTokens: Number(r.total_tokens),
    }));

    const topUsers = (
      this.db
        .prepare('SELECT * FROM one_credit_accounts ORDER BY lifetime_spent DESC LIMIT 20')
        .all() as any[]
    ).map((r) => this.mapAccount(r));

    return {
      policy,
      totals: {
        accounts: Number(acctAgg?.accounts || 0),
        totalBalanceCredits: roundCredits(Number(acctAgg?.bal || 0)),
        totalCreditsSpent: roundCredits(Number(acctAgg?.spent || 0)),
        totalCreditsRefunded: roundCredits(Number(acctAgg?.refunded || 0)),
        totalInputTokens: Number(tokAgg?.in_tok || 0),
        totalOutputTokens: Number(tokAgg?.out_tok || 0),
        totalCachedTokens: Number(tokAgg?.cached_tok || 0),
        totalUpstreamCostUsd: Number(Number(tokAgg?.cost_usd || 0).toFixed(6)),
      },
      byProvider,
      byTask,
      topUsers,
    };
  }
}
