// Gemini model health: error classification + per-model cooldown registry.
//
// Why this exists: model names in this codebase are swapped by hand and by
// external pushes. A name that does not exist (or that the account cannot
// call) must fail LOUDLY once and then be skipped, instead of silently
// erroring on every turn while other lanes mask the failure. Quota (429)
// and transient (503/504) handling predates this module and is preserved
// exactly; the new coverage is model-unavailable errors that Google
// returns as 400 INVALID_ARGUMENT or 403 PERMISSION_DENIED, which the old
// classifier treated as "other" and therefore retried forever.
//
// This module has no imports on purpose: it is unit-testable in isolation
// and safe to import from any lane (AI centre, interpreter, language
// coach, voice) without pulling the whole AI stack.

export type GeminiModelFailureKind =
  | 'daily_quota'
  | 'rpm_quota'
  | 'model_unavailable'
  | 'transient'
  | 'other';

export interface GeminiModelFailure {
  kind: GeminiModelFailureKind;
  isQuotaError: boolean;
  isDailyQuota: boolean;
  /** Back-compat: true when the model itself is unusable (404-class). */
  isNotFound: boolean;
  /** Model name does not exist, is unsupported, or account cannot call it. */
  isModelUnavailable: boolean;
  isTransient: boolean;
  cooldownSec: number;
}

interface GeminiCooldownEntry {
  until: number;
  reason: Exclude<GeminiModelFailureKind, 'other'>;
}

const modelCooldownUntil = new Map<string, GeminiCooldownEntry>();

const MODEL_UNAVAILABLE_COOLDOWN_MS = 12 * 60 * 60 * 1000;

// Patterns that mean "this model cannot be called", as opposed to a bad
// request. A generic 400 (prompt too long, bad image, safety block) must
// NOT cool the model down, so every pattern names the model explicitly.
const MODEL_UNAVAILABLE_PATTERNS: RegExp[] = [
  /models\/[\w.-]+ is not found/i,
  /model [\w./-]+ (?:is )?not found/i,
  /model [\w./-]+ does not exist/i,
  /unknown model/i,
  /invalid model/i,
  /not supported for generatecontent/i,
  /is no longer available/i,
  /model [\w./-]+ is not (?:available|enabled|accessible)/i,
];

function errorText(err: any): string {
  return String(err?.message || err || '');
}

function errorStatus(err: any): number {
  const direct = Number(err?.status || err?.code || 0);
  if (direct) return direct;
  const m = errorText(err).match(/"code"\s*:\s*(\d{3})/);
  return m ? Number(m[1]) : 0;
}

export function classifyGeminiModelError(err: any): GeminiModelFailure {
  const msg = errorText(err);
  const lower = msg.toLowerCase();
  const status = errorStatus(err);

  const isQuotaError =
    status === 429 ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    lower.includes('quota exceeded');

  const isModelUnavailable =
    status === 404 ||
    msg.includes('NOT_FOUND') ||
    MODEL_UNAVAILABLE_PATTERNS.some((re) => re.test(msg)) ||
    // 403 only counts when it is about the model, not the API key/project.
    (status === 403 &&
      /model/i.test(msg) &&
      /(permission|not enabled|access|denied)/i.test(msg));

  const isTransient =
    status === 503 ||
    status === 504 ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('Gemini timeout');

  const retryMatch = msg.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  const parsedSec = retryMatch ? Math.ceil(Number(retryMatch[1])) : 0;
  const isDailyQuota =
    isQuotaError &&
    (msg.includes('PerDay') ||
      lower.includes('per day') ||
      (msg.includes('Please retry in ') && /\d+h\d+m/i.test(msg)) ||
      parsedSec > 600);

  let kind: GeminiModelFailureKind = 'other';
  let cooldownMs = 0;
  if (isDailyQuota) {
    kind = 'daily_quota';
    cooldownMs = Math.min(6 * 60 * 60 * 1000, Math.max(30 * 60 * 1000, (parsedSec || 3600) * 1000));
  } else if (isQuotaError) {
    kind = 'rpm_quota';
    cooldownMs = Math.min(3 * 60 * 1000, Math.max(30 * 1000, (parsedSec || 45) * 1000));
  } else if (isModelUnavailable) {
    kind = 'model_unavailable';
    cooldownMs = MODEL_UNAVAILABLE_COOLDOWN_MS;
  } else if (isTransient) {
    kind = 'transient';
    cooldownMs = 90 * 1000;
  }

  return {
    kind,
    isQuotaError,
    isDailyQuota,
    isNotFound: isModelUnavailable,
    isModelUnavailable,
    isTransient,
    cooldownSec: Math.round(cooldownMs / 1000),
  };
}

export function isGeminiModelInCooldown(model: string): boolean {
  const entry = modelCooldownUntil.get(model);
  if (!entry) return false;
  if (Date.now() >= entry.until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

export function isGeminiModelDailyExhausted(model: string): boolean {
  const entry = modelCooldownUntil.get(model);
  if (!entry) return false;
  if (Date.now() >= entry.until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return entry.reason === 'daily_quota' || entry.reason === 'model_unavailable';
}

export function recordGeminiModelFailure(model: string, err: any): GeminiModelFailure {
  const failure = classifyGeminiModelError(err);
  if (failure.kind !== 'other' && failure.cooldownSec > 0) {
    modelCooldownUntil.set(model, {
      until: Date.now() + failure.cooldownSec * 1000,
      reason: failure.kind,
    });
    if (failure.isModelUnavailable) {
      // Loud, once per cooldown window, with no prompt/key content: a dead
      // model name must be visible in logs instead of masked by fallbacks.
      console.error(
        `[GeminiModelHealth] model "${model}" is unavailable (not found / unsupported / no access); ` +
          `cooling down ${failure.cooldownSec}s and failing over. Check the model name and account access.`
      );
    }
  }
  return failure;
}

/** Diagnostics snapshot: model names, reasons, remaining cooldown. No secrets. */
export function getGeminiModelHealthSnapshot(): Array<{
  model: string;
  reason: GeminiCooldownEntry['reason'];
  cooldownRemainingSec: number;
}> {
  const now = Date.now();
  const out: Array<{ model: string; reason: GeminiCooldownEntry['reason']; cooldownRemainingSec: number }> = [];
  for (const [model, entry] of modelCooldownUntil) {
    if (now >= entry.until) {
      modelCooldownUntil.delete(model);
      continue;
    }
    out.push({
      model,
      reason: entry.reason,
      cooldownRemainingSec: Math.round((entry.until - now) / 1000),
    });
  }
  return out;
}

/** Test-only: clear cooldown state between cases. */
export function __resetGeminiModelHealthForTests(): void {
  modelCooldownUntil.clear();
}
