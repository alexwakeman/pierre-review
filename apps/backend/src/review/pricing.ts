/**
 * Per-model token pricing — used ONLY for the LIVE cost ESTIMATE shown while a
 * review runs (accumulated from each turn's usage). The PERSISTED cost of a
 * finished run comes from the SDK's authoritative `total_cost_usd`, not this table,
 * so a price drift here only nudges the running estimate, never the recorded number.
 *
 * Rates are USD per MILLION tokens. Cache write is
 * the 5-minute rate (1.25× input); cache read is 0.05× input on both models. Keep in sync with
 * https://docs.anthropic.com/en/docs/about-claude/pricing if a model is re-priced.
 */
import type { ClaudeReviewModel } from '@pierre-review/shared';
import type { UsageTokens } from './usage.js';

interface Rate {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

const RATES: Record<ClaudeReviewModel, Rate> = {
  // Opus 5.6 — the Claude Review AND AI Fix default. $4 in / $20 out; cache write $5 (1.25×),
  // read $0.20.
  'claude-opus-5-6': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  // Sonnet 5.6 — $2 in / $10 out; cache write $2.50, read $0.10.
  'claude-sonnet-5-6': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
};

/** A running USD estimate from accumulated turn usage. Falls back to Sonnet rates. */
export function estimateCostUsd(
  model: ClaudeReviewModel,
  u: UsageTokens,
): number {
  const r = RATES[model] ?? RATES['claude-sonnet-5-6'];
  return (
    (u.inputTokens * r.input +
      u.outputTokens * r.output +
      u.cacheReadTokens * r.cacheRead +
      u.cacheCreationTokens * r.cacheWrite) /
    1_000_000
  );
}
