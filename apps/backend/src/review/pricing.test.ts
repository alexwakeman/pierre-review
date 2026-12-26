// The LIVE cost estimate's price table (the persisted cost is the SDK's own figure). 
import type { ClaudeReviewModel } from '@pierre-review/shared';
import { describe, expect, it } from 'vitest';
import { estimateCostUsd } from './pricing.js';

const M = 1_000_000;
const zero = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };

describe('estimateCostUsd', () => {
  it('prices Opus 5.6 at $4 in / $20 out / $0.20 cache read / $5 cache write per MTok', () => {
    expect(estimateCostUsd('claude-opus-5-6', { ...zero, inputTokens: M })).toBeCloseTo(4, 10);
    expect(estimateCostUsd('claude-opus-5-6', { ...zero, outputTokens: M })).toBeCloseTo(20, 10);
    expect(estimateCostUsd('claude-opus-5-6', { ...zero, cacheReadTokens: M })).toBeCloseTo(0.2, 10);
    expect(estimateCostUsd('claude-opus-5-6', { ...zero, cacheCreationTokens: M })).toBeCloseTo(5, 10);
  });

  it('prices Sonnet 5.6 at $2 in / $10 out / $0.10 cache read / $2.50 cache write per MTok', () => {
    expect(estimateCostUsd('claude-sonnet-5-6', { ...zero, inputTokens: M })).toBeCloseTo(2, 10);
    expect(estimateCostUsd('claude-sonnet-5-6', { ...zero, outputTokens: M })).toBeCloseTo(10, 10);
    expect(estimateCostUsd('claude-sonnet-5-6', { ...zero, cacheReadTokens: M })).toBeCloseTo(0.1, 10);
    expect(estimateCostUsd('claude-sonnet-5-6', { ...zero, cacheCreationTokens: M })).toBeCloseTo(2.5, 10);
  });

  it('prices an id outside the table at Sonnet 5.6 rates rather than throwing', () => {
    // coding/agent.ts casts its `model: string` to ClaudeReviewModel, so an id with no row (a
    // retired model) can reach this at runtime. The live estimate must not NaN or throw.
    const unknown = 'claude-not-in-the-table' as ClaudeReviewModel;
    const u = { ...zero, inputTokens: M, outputTokens: M };
    const got = estimateCostUsd(unknown, u);
    expect(Number.isFinite(got)).toBe(true);
    expect(got).toBe(estimateCostUsd('claude-sonnet-5-6', u));
  });
});
