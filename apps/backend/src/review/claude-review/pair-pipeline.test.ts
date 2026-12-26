// CLAUDE + CODEX, end to end through the review manager over the REAL core client and migrations,
// with a fake prepare and a fake model (no model runs, nothing reaches GitHub). What is pinned:
//   1. THE HALVES RUN AT THE SAME TIME (2026-11-01): Codex starts as Claude launches, may end first,
//      and the pair ends when the LAST half ends; stopping the pair stops both;
//   2. neither prompt carries the other's findings;
//   3. the code dedupe, at the pair's END, merges Codex's repeat of a Claude finding into it;
//   4. two ordinary rows, each labelled by its own provider, linked as a pair (wire + history);
//   5. one provider signed in ⇒ just that one runs, no pair;
//   6. an AUTO pair (workspace "Claude + Codex"): ONE auto-post call for both halves, and ONE Slack
//      signal, at the pair's end;
//   7. THE CONSOLIDATION runs at the pair's end, BEFORE the auto hooks: the merge pass (a fake
//      completion on the context) when both succeeded — stored, and the latest review reads as ONE —
//      and the code consolidation naming the failed half otherwise.
//
//   pnpm --filter @pierre-review/backend test claude-review/pair-pipeline
import { clearUsageLockout } from '../../ai/usage-lockout.js';
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeReview } from '@pierre-review/shared';
import type { RunReviewArgs, RunReviewResult } from '../../platform/contract.js';
import type { AgentContext } from '../agent-context.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

const DB_PATH = `${process.env.LIMN_TEST_RUN_DIR ?? '/tmp'}/pierre-claude-review-pair-pipeline.sqlite`;
process.env.DATABASE_URL = DB_PATH;
process.env.DISABLE_SCHEDULER = 'true';
delete process.env.LIMN_AI_DISABLED;
process.env.LIMN_AI_PROVIDER = 'claude';

// The auto hooks are recorded, never run (auto-post has its own tests: pair-auto-post.test.ts).
const autoPostCalls: Array<Record<string, unknown>> = [];
vi.mock('./auto-post.js', () => ({
  maybeAutoPostReview: async (_ctx: unknown, a: Record<string, unknown>) => {
    autoPostCalls.push(a);
    return { kind: 'off' };
  },
}));
const signals: Array<{ reviewId: number; trigger: string }> = [];
vi.mock('../../platform/event-hooks.js', () => ({
  emitClaudeReviewCompleted: (e: { reviewId: number; trigger: string }) => signals.push(e),
}));
vi.mock('../../sonar/post.js', () => ({ maybeAutoPostSonar: async () => {} }));
vi.mock('../../coding/ai-fix/auto-fix.js', () => ({ maybeStartAutoFix: async () => ({ status: 'not_own' }) }));
vi.mock('../diagrams/trigger.js', () => ({ maybeDrawDiagramsAfterReview: async () => {} }));
vi.mock('./ai-ready.js', async (orig) => ({ ...(await orig<typeof import('./ai-ready.js')>()), agenticRunReady: () => true }));
// THE COVER PASS's agent (replies-check-agent.ts): scripted, and records how many auto posts had
// happened when it ran (the post must wait for it).
const coverCalls: Array<{ provider: string; autoPostsSoFar: number }> = [];
let coverAnswer: 'not_addressed' | 'fails' = 'not_addressed';
vi.mock('./replies-check-agent.js', () => ({
  runRepliesCheckAgent: async (args: any) => {
    coverCalls.push({ provider: args.provider, autoPostsSoFar: autoPostCalls.length });
    const base = { ranOn: { provider: args.provider, model: 'claude-sonnet-5-6', effort: 'medium' }, aborted: false, costUsd: null, inputTokens: 1, outputTokens: 1, numTurns: 1 };
    if (coverAnswer === 'fails') return { ...base, submitted: false, failureReason: 'The check failed.' };
    return { ...base, submitted: true, replies: [{ ref: 'P1', status: 'not_addressed', explanation: 'Still unbounded.', how: 'Bound it.' }] };
  },
}));
vi.mock('../ticket-review/prepare.js', async (orig) => ({
  ...(await orig<typeof import('../ticket-review/prepare.js')>()),
  prepareMemberWorktrees: async () => {
    throw new Error('no clone in tests');
  },
}));

const HEAD = 'e'.repeat(40);
const DIFF = ['diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -0,0 +1,2 @@', '+a', '+b'].join('\n');

let db: any;
let schema: any;
let closeDb: (() => void) | undefined;
let ctx: AgentContext;
let manager: typeof import('./manager.js');
let persist: typeof import('./persist.js');
let settings: typeof import('./auto-settings.js');
let repoId = 0;
let wsId = 0;
let prSeq = 0;
const signedIn = { claude: true, codex: true };

// Each runReview call, in order; the Claude run can be held open by a gate.
const calls: Array<{ provider: string; prompt: string; startedAt: number }> = [];
const ended: Array<{ provider: string; endedAt: number }> = [];
let clock = 0;
let claudeGate: Promise<void> | null = null;
let claudeFails = false;
const mergeCalls: Array<{ prompt: string; autoPostsSoFar: number }> = [];

const finding = (title: string, line: number) => ({
  path: 'src/a.ts', line, side: 'RIGHT', severity: 'warning', title, body: `${title}.`, suggestion: null, diffHunk: null,
  anchored: true, fileInDiff: true,
});

beforeAll(async () => {
  for (const s of ['', '-shm', '-wal']) rmSync(DB_PATH + s, { force: true });
  const { runMigrations } = await import('../../db/run-migrations.js');
  const client = await import('../../db/client.js');
  db = client.db;
  schema = client.schema;
  closeDb = client.closeDb;
  await runMigrations();
  ctx = {
    db,
    schema,
    runTransaction: client.runTransaction,
    log: { warn: () => {}, info: () => {}, error: () => {} },
    recordAiUsage: async () => {},
    llm: {
      // The merge pass's one-shot (a fake: no model runs). Records when it ran, for the ordering check.
      complete: async (o: { prompt: string }) => {
        mergeCalls.push({ prompt: o.prompt, autoPostsSoFar: autoPostCalls.length });
        return { text: JSON.stringify({ duplicateGroups: [], summary: 'Merged summary.' }) };
      },
      detectAuth: () => ({ status: 'ok' }),
      detectProviderAuth: (p: 'claude' | 'codex') => (signedIn[p] ? { status: 'ok' } : { status: 'none', message: 'no' }),
    },
    review: {
      prepareReview: async () => ({
        strippedDiff: DIFF,
        promptDiff: DIFF,
        changedFiles: ['src/a.ts'],
        excludedFiles: [],
        omittedFiles: [],
        fileMetrics: [{ path: 'src/a.ts', additions: 2, deletions: 0, isNew: true, apiTouch: false }],
        diffBytes: DIFF.length,
        diffCapped: false,
      }),
      runReview: async (args: RunReviewArgs): Promise<RunReviewResult> => {
        const provider = args.provider ?? 'claude';
        calls.push({ provider, prompt: args.prompt, startedAt: (clock += 1) });
        if (provider === 'claude' && claudeGate) await claudeGate;
        const done = (r: any): RunReviewResult => {
          ended.push({ provider, endedAt: (clock += 1) });
          return r as RunReviewResult;
        };
        if (provider === 'claude' && claudeFails) {
          return done({
            submitted: false, failureReason: 'usage limit', ranOn: { provider, model: args.model }, costUsd: null,
            inputTokens: null, outputTokens: null, numTurns: 1, aborted: false,
          });
        }
        return done({
          submitted: true,
          ranOn: { provider, model: provider === 'codex' ? 'gpt-6.1-sol' : args.model },
          scope: 'diff_only',
          summary: `${provider} summary`,
          verdict: 'COMMENT',
          findings:
            provider === 'claude'
              ? [finding('Null check missing on the user lookup', 10)]
              : [finding('Missing null check on user lookup', 11), finding('Off-by-one in the page count', 30)],
          costUsd: null,
          inputTokens: null,
          outputTokens: null,
          numTurns: 1,
          aborted: false,
        });
      },
    },
    github: { fetchCompareDiff: async () => ({ ok: false }) },
    queries: {},
  } as any as AgentContext;
  manager = await import('./manager.js');
  persist = await import('./persist.js');
  settings = await import('./auto-settings.js');
  const q = await import('../../db/queries.js');
  await db.insert(schema.accounts).values({ id: 1, githubUserId: 'U_me', githubLogin: 'me', isLocal: true }).onConflictDoNothing().execute();
  repoId = (
    await db.insert(schema.repos).values({ accountId: 1, owner: 'acme', name: 'pair', githubNodeId: 'R_pair' }).returning().execute()
  )[0].id as number;
  wsId = await q.ensureDefaultWorkspace(1);
  await q.ensureRepoMemberships(1);
});

afterAll(async () => {
  closeDb?.();
  for (const s of ['', '-shm', '-wal']) rmSync(DB_PATH + s, { force: true });
});

beforeEach(() => {
  // A Codex "usage limit" in one test locks Codex out of automatic runs (ai/usage-lockout.ts).
  clearUsageLockout();
  calls.length = 0;
  ended.length = 0;
  autoPostCalls.length = 0;
  signals.length = 0;
  claudeGate = null;
  claudeFails = false;
  mergeCalls.length = 0;
  signedIn.claude = true;
  signedIn.codex = true;
});

async function newPr(): Promise<number> {
  prSeq += 1;
  return (
    await db
      .insert(schema.pullRequests)
      .values({
        githubNodeId: `PR_pair_${prSeq}`, accountId: 1, repoId, number: prSeq, title: `pair ${prSeq}`, state: 'open', isDraft: false,
        openedAt: new Date(), updatedAt: new Date(), headSha: HEAD, files: [{ path: 'src/a.ts', additions: 2, deletions: 0 }],
      })
      .returning()
      .execute()
  )[0].id as number;
}

/** Wait until the PR has no run in flight and `rows` rows exist; answer them oldest first. */
async function settled(prId: number, rows: number): Promise<ClaudeReview[]> {
  for (let i = 0; i < 300; i++) {
    const history = await persist.listClaudeReviewHistory(ctx, prId, 1);
    const status = await manager.getReviewStatus(ctx, 1, prId);
    if (history.length >= rows && status.status !== 'running' && status.status !== 'queued') {
      await new Promise((r) => setTimeout(r, 30));
      const out: ClaudeReview[] = [];
      for (const h of [...history].reverse()) out.push((await persist.getClaudeReviewById(ctx, h.id, 1))!);
      return out;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('the pair did not finish');
}

describe('a manual pair', () => {
  it('runs Claude and Codex AT THE SAME TIME, neither shown the other; the repeat is merged at the end', async () => {
    const prId = await newPr();
    let open!: () => void;
    claudeGate = new Promise((r) => (open = r));
    const started = await manager.startReview(ctx, 1, prId, 'claude-opus-5-6', 'codex', { pair: true });
    expect(started.ok).toBe(true);
    for (let i = 0; i < 300 && calls.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
    // Both started; Codex ENDED while Claude is still held open.
    expect(calls.map((c) => c.provider).sort()).toEqual(['claude', 'codex']);
    for (let i = 0; i < 300 && ended.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    expect(ended.map((e) => e.provider)).toEqual(['codex']);
    const status = await manager.getReviewStatus(ctx, 1, prId);
    expect(status.status).toBe('running');
    expect(status.pair).toMatchObject({ role: 'first', provider: 'claude' });
    open();
    const [first, second] = await settled(prId, 2);
    // Neither prompt carries the other's findings.
    for (const c of calls) expect(c.prompt).not.toContain('Already raised');
    // Two ordinary rows, each its own provider, linked.
    expect(first).toMatchObject({ provider: 'claude', status: 'succeeded', pair: { role: 'first', pairId: first!.id, otherReviewId: second!.id } });
    expect(second).toMatchObject({
      provider: 'codex',
      model: 'gpt-6.1-sol',
      status: 'succeeded',
      pair: { role: 'second', pairId: first!.id, otherReviewId: first!.id },
    });
    const history = await persist.listClaudeReviewHistory(ctx, prId, 1);
    expect(history.map((h) => h.pair?.role)).toEqual(['second', 'first']);
    // A manual pair reaches no auto hook.
    expect(autoPostCalls).toEqual([]);
    // THE CONSOLIDATION: one merge pass at the pair's end; the code dedupe merged Codex's repeat into
    // Claude's finding (the fake pass grouped nothing), so the latest review reads as ONE.
    expect(mergeCalls).toHaveLength(1);
    const latest = await persist.getLatestClaudeReview(ctx, prId, 1);
    expect(latest).toMatchObject({ id: second!.id, status: 'succeeded', summary: 'Merged summary.', pair: { how: 'pass' } });
    expect(latest!.findings.map((f) => [f.title, f.source])).toEqual([
      ['Null check missing on the user lookup', 'both'],
      ['Off-by-one in the page count', 'codex'],
    ]);
    expect((await manager.getReviewStatus(ctx, 1, prId)).status).toBe('succeeded');
  });

  it('Codex failing WHILE Claude still runs: Claude\u2019s findings are the review, Codex named', async () => {
    const prId = await newPr();
    let open!: () => void;
    claudeGate = new Promise((r) => (open = r));
    const orig = ctx.review.runReview;
    (ctx.review as any).runReview = async (args: RunReviewArgs) => {
      if (args.provider === 'codex') {
        return { submitted: false, failureReason: "You've hit your usage limit", ranOn: { provider: 'codex', model: 'gpt-6.1-sol' }, costUsd: null, inputTokens: null, outputTokens: null, numTurns: 1, aborted: false } as any;
      }
      return orig(args);
    };
    try {
      await manager.startReview(ctx, 1, prId, 'claude-opus-5-6', 'claude', { pair: true });
      for (let i = 0; i < 300 && (await persist.listClaudeReviewHistory(ctx, prId, 1)).filter((h) => h.status === 'failed').length === 0; i++) {
        await new Promise((r) => setTimeout(r, 10));
      }
      // Codex already failed; the pair still runs (Claude).
      expect((await manager.getReviewStatus(ctx, 1, prId)).status).toBe('running');
      open();
      const [first, second] = await settled(prId, 2);
      expect(first).toMatchObject({ provider: 'claude', status: 'succeeded' });
      expect(second).toMatchObject({ provider: 'codex', status: 'failed' });
      const latest = await persist.getLatestClaudeReview(ctx, prId, 1);
      expect(latest).toMatchObject({ status: 'succeeded', summary: 'claude summary', pair: { how: 'single', failedHalf: { provider: 'codex' } } });
      expect(latest!.findings.map((f) => f.title)).toEqual(['Null check missing on the user lookup']);
    } finally {
      (ctx.review as any).runReview = orig;
    }
  });

  it('stopping a pair stops both halves', async () => {
    const prId = await newPr();
    let open!: () => void;
    claudeGate = new Promise((r) => (open = r));
    const orig = ctx.review.runReview;
    let codexAborted = false;
    (ctx.review as any).runReview = async (args: RunReviewArgs) => {
      if (args.provider === 'codex') {
        const signal = args.abortController.signal;
        await new Promise<void>((r) => (signal.aborted ? r() : signal.addEventListener('abort', () => r())));
        codexAborted = signal.aborted;
        return { submitted: false, failureReason: 'stopped', ranOn: { provider: 'codex', model: 'gpt-6.1-sol' }, costUsd: null, inputTokens: null, outputTokens: null, numTurns: 1, aborted: true } as any;
      }
      return orig(args);
    };
    try {
      await manager.startReview(ctx, 1, prId, 'claude-opus-5-6', 'claude', { pair: true });
      for (let i = 0; i < 300 && calls.length < 1; i++) await new Promise((r) => setTimeout(r, 10));
      for (let i = 0; i < 100 && (await persist.listClaudeReviewHistory(ctx, prId, 1)).length < 2; i++) await new Promise((r) => setTimeout(r, 10));
      expect(manager.requestReviewCancel(prId, 1)).toBe(true);
      open();
      await settled(prId, 2);
      expect(codexAborted).toBe(true);
    } finally {
      (ctx.review as any).runReview = orig;
    }
  });

  it('a failed first half: the second still succeeds alone', async () => {
    const prId = await newPr();
    claudeFails = true;
    await manager.startReview(ctx, 1, prId, 'claude-opus-5-6', 'claude', { pair: true });
    const [first, second] = await settled(prId, 2);
    expect(first).toMatchObject({ status: 'failed', provider: 'claude' });
    expect(second!.error ?? null).toBeNull();
    expect(second).toMatchObject({ status: 'succeeded', provider: 'codex' });
    expect(calls[1]!.prompt).not.toContain('Already raised');
    expect(second!.findings).toHaveLength(2);
    // One half ⇒ no pass; that half IS the review, the other named.
    expect(mergeCalls).toHaveLength(0);
    const latest = await persist.getLatestClaudeReview(ctx, prId, 1);
    expect(latest).toMatchObject({ status: 'succeeded', summary: 'codex summary', pair: { how: 'single', failedHalf: { provider: 'claude', reason: 'usage limit' } } });
  });

  it('one provider signed in ⇒ that one alone, no pair', async () => {
    const prId = await newPr();
    signedIn.claude = false;
    await manager.startReview(ctx, 1, prId, 'claude-opus-5-6', 'claude', { pair: true });
    const runs = await settled(prId, 1);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ provider: 'codex', status: 'succeeded' });
    expect(runs[0]!.pair ?? null).toBeNull();
    expect(calls.map((c) => c.provider)).toEqual(['codex']);
  });
});

describe('an auto pair', () => {
  it('the workspace setting runs a pair; ONE auto post (both halves) and ONE Slack signal at its end', async () => {
    await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoReviewProviders: 'both' });
    expect((await settings.readWorkspaceAutoReview(ctx, 1, wsId))!.autoReviewProviders).toBe('both');
    const prId = await newPr();
    expect(manager.enqueueAutoReview(ctx, 1, prId, wsId)).toBe('queued');
    const [first, second] = await settled(prId, 2);
    await new Promise((r) => setTimeout(r, 50));
    expect(first).toMatchObject({ trigger: 'auto', provider: 'claude', pair: { role: 'first' } });
    expect(second).toMatchObject({ trigger: 'auto', provider: 'codex', pair: { role: 'second' } });
    expect(autoPostCalls).toEqual([{ accountId: 1, prId, reviewId: second!.id, pairFirstReviewId: first!.id }]);
    expect(signals.map((s) => s.reviewId)).toEqual([second!.id]);
    // The merge ran BEFORE the auto post.
    expect(mergeCalls.map((m) => m.autoPostsSoFar)).toEqual([0]);
    await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoReviewProviders: 'default' });
  });

  it('a failed second half: the first half posts alone', async () => {
    await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoReviewProviders: 'both' });
    const prId = await newPr();
    const orig = ctx.review.runReview;
    (ctx.review as any).runReview = async (args: RunReviewArgs) => {
      if (args.provider === 'codex') {
        return { submitted: false, failureReason: 'usage limit', ranOn: { provider: 'codex', model: 'gpt-6.1-sol' }, costUsd: null, inputTokens: null, outputTokens: null, numTurns: 1, aborted: false } as any;
      }
      return orig(args);
    };
    try {
      manager.enqueueAutoReview(ctx, 1, prId, wsId);
      const [first, second] = await settled(prId, 2);
      await new Promise((r) => setTimeout(r, 50));
      expect(second).toMatchObject({ status: 'failed' });
      expect(autoPostCalls).toEqual([{ accountId: 1, prId, reviewId: first!.id }]);
      expect(signals.map((s) => s.reviewId)).toEqual([first!.id]);
    } finally {
      (ctx.review as any).runReview = orig;
      await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoReviewProviders: 'default' });
    }
  });
});

// ⚠ A FAILED HALF IS COVERED BEFORE THE POST (2026-11-09): Codex raised a warning on an earlier head
// (posted); the auto pair's Codex half fails; Claude checks that warning FIRST, and the one auto post
// carries what it left (`cover`), so the verdict cannot approve over it.
describe('an auto pair whose Codex half fails, with an earlier Codex warning open', () => {
  async function earlierCodexWarning(prId: number): Promise<void> {
    const id = await persist.insertQueuedReview(ctx, prId, 'd'.repeat(40), 'claude-opus-5-6', 1, [], 'auto', 'codex');
    await persist.saveReviewSuccess(ctx, id, {
      scope: 'diff_only', summary: 's', verdict: 'COMMENT', costUsd: null, inputTokens: null, outputTokens: null, numTurns: 1,
      excludedFiles: [], findings: [finding('Retry loop never stops', 5)],
    } as any);
    const f = (await persist.getClaudeReviewById(ctx, id, 1))!.findings[0]!;
    await persist.markFindingPosted(ctx, f.id, String(9000 + f.id));
  }
  async function runPair(prId: number): Promise<{ first: ClaudeReview }> {
    const orig = ctx.review.runReview;
    (ctx.review as any).runReview = async (args: RunReviewArgs) => {
      if (args.provider === 'codex') {
        return { submitted: false, failureReason: 'usage limit', ranOn: { provider: 'codex', model: 'gpt-6.1-sol' }, costUsd: null, inputTokens: null, outputTokens: null, numTurns: 1, aborted: false } as any;
      }
      return orig(args);
    };
    try {
      manager.enqueueAutoReview(ctx, 1, prId, wsId);
      const runs = await settled(prId, 3);
      for (let i = 0; i < 300 && autoPostCalls.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
      return { first: runs.find((r) => r.pair?.role === 'first')! };
    } finally {
      (ctx.review as any).runReview = orig;
    }
  }
  beforeEach(async () => {
    coverCalls.length = 0;
    coverAnswer = 'not_addressed';
    await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoReviewProviders: 'both' });
  });

  it('Claude checks it BEFORE the one post; still open ⇒ the post carries it as an open Codex point', async () => {
    const prId = await newPr();
    await earlierCodexWarning(prId);
    try {
      const { first } = await runPair(prId);
      expect(coverCalls).toEqual([{ provider: 'claude', autoPostsSoFar: 0 }]);
      expect(autoPostCalls).toEqual([
        { accountId: 1, prId, reviewId: first.id, cover: { by: 'Codex', open: { blockers: 0, warnings: 1 }, unchecked: { blockers: 0, warnings: 0 } } },
      ]);
      // The cover row is a replies-pass row: the latest review is still the pair.
      expect((await persist.getLatestClaudeReview(ctx, prId, 1))!.kind ?? null).toBeNull();
    } finally {
      await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoReviewProviders: 'default' });
    }
  });

  it('the cover itself fails ⇒ the pair still posts, the warning UNCHECKED (no approval)', async () => {
    const prId = await newPr();
    await earlierCodexWarning(prId);
    coverAnswer = 'fails';
    try {
      const { first } = await runPair(prId);
      expect(coverCalls).toHaveLength(1);
      expect(autoPostCalls).toEqual([
        { accountId: 1, prId, reviewId: first.id, cover: { by: 'Codex', open: { blockers: 0, warnings: 0 }, unchecked: { blockers: 0, warnings: 1 } } },
      ]);
    } finally {
      await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoReviewProviders: 'default' });
    }
  });
});

describe('a usage limit is a lockout (ai/usage-lockout.ts)', () => {
  it('Codex locked out ⇒ an auto pair runs Claude alone (one row, no pair); nothing is retried', async () => {
    await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoReviewProviders: 'both' });
    const { noteProviderFailure } = await import('../../ai/usage-lockout.js');
    noteProviderFailure('codex', 'Codex could not finish: You’ve hit your usage limit. Try again in 40 minutes.', Date.now());
    try {
      const prId = await newPr();
      expect(manager.enqueueAutoReview(ctx, 1, prId, wsId)).toBe('queued');
      const runs = await settled(prId, 1);
      await new Promise((r) => setTimeout(r, 50));
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ trigger: 'auto', provider: 'claude', status: 'succeeded' });
      expect(runs[0]!.pair ?? null).toBeNull();
      expect(calls.map((c) => c.provider)).toEqual(['claude']);
    } finally {
      await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoReviewProviders: 'default' });
    }
  });

  it('a PRESSED auto pair with Codex locked out still runs Claude alone (never a doomed Codex half)', async () => {
    await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoReviewProviders: 'both' });
    const { noteProviderFailure } = await import('../../ai/usage-lockout.js');
    noteProviderFailure('codex', 'Codex could not finish: You’ve hit your usage limit. Try again in 40 minutes.', Date.now());
    try {
      const prId = await newPr();
      expect(manager.enqueueAutoReview(ctx, 1, prId, wsId, null, { pressed: true })).toBe('queued');
      const runs = await settled(prId, 1);
      await new Promise((r) => setTimeout(r, 50));
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ trigger: 'auto', provider: 'claude', status: 'succeeded' });
      expect(calls.map((c) => c.provider)).toEqual(['claude']);
    } finally {
      await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoReviewProviders: 'default' });
    }
  });

  it('a MANUAL press of Codex is never blocked', async () => {
    const { noteProviderFailure } = await import('../../ai/usage-lockout.js');
    noteProviderFailure('codex', 'You’ve hit your usage limit. Try again in 40 minutes.', Date.now());
    const prId = await newPr();
    const r = await manager.startReview(ctx, 1, prId, 'claude-opus-5-6' as any, 'codex');
    expect(r.ok).toBe(true);
    const runs = await settled(prId, 1);
    expect(runs[0]).toMatchObject({ provider: 'codex', trigger: 'manual' });
  });
});

describe('the run watchdog (run-watchdog.ts)', () => {
  it('a run cut off by a sleep is FAILED with a transient reason (never cancelled) and its seat released', async () => {
    const { INTERRUPTED_SLEPT, WAKE_GRACE_MS } = await import('./run-watchdog.js');
    const { classifyAutoReviewFailure } = await import('./auto-retry.js');
    const orig = ctx.review.runReview;
    // A run that hangs until it is aborted (a dead connection after the lid opened).
    (ctx.review as any).runReview = (args: RunReviewArgs) =>
      new Promise((resolve) => {
        args.abortController?.signal.addEventListener('abort', () =>
          resolve({ submitted: false, aborted: true, costUsd: null, inputTokens: null, outputTokens: null, numTurns: 0 } as any),
        );
      });
    try {
      const prId = await newPr();
      expect(manager.enqueueAutoReview(ctx, 1, prId, wsId)).toBe('queued');
      for (let i = 0; i < 200 && manager._watchdogRunsForTest().length === 0; i++) await new Promise((r) => setTimeout(r, 10));
      // Let the run reach the agent (its last progress is then before the wake).
      await new Promise((r) => setTimeout(r, 100));
      const now = Date.now() + 60_000;
      manager._setWatchdogLastTickForTest(now - 30 * 60_000); // the timer did not fire for 30 minutes
      await manager.watchdogTick(now);
      expect(manager._watchdogRunsForTest()[0]).toMatchObject({ wokeAtMs: now, interrupted: null });
      await manager.watchdogTick(now + WAKE_GRACE_MS);
      const [run] = await settled(prId, 1);
      expect(run).toMatchObject({ status: 'failed', error: INTERRUPTED_SLEPT, trigger: 'auto' });
      expect(classifyAutoReviewFailure(run!.error)).toBe('transient');
      expect(manager._watchdogRunsForTest()).toEqual([]);
    } finally {
      (ctx.review as any).runReview = orig;
    }
  });

  it('a run that ignores its abort is released anyway (FORCE_RELEASE_MS), so the queue moves', async () => {
    const { INTERRUPTED_STALLED, STALL_MS, FORCE_RELEASE_MS } = await import('./run-watchdog.js');
    const orig = ctx.review.runReview;
    (ctx.review as any).runReview = () => new Promise(() => {}); // never ends, ignores the abort
    try {
      const prId = await newPr();
      manager.enqueueAutoReview(ctx, 1, prId, wsId);
      for (let i = 0; i < 200 && manager._watchdogRunsForTest().length === 0; i++) await new Promise((r) => setTimeout(r, 10));
      await new Promise((r) => setTimeout(r, 100));
      const t = Date.now() + STALL_MS + 1000;
      manager._setWatchdogLastTickForTest(t - 30_000);
      await manager.watchdogTick(t);
      expect(manager._watchdogRunsForTest()[0]).toMatchObject({ interrupted: INTERRUPTED_STALLED });
      manager._setWatchdogLastTickForTest(t + FORCE_RELEASE_MS - 30_000);
      await manager.watchdogTick(t + FORCE_RELEASE_MS);
      const [run] = await settled(prId, 1);
      expect(run).toMatchObject({ status: 'failed', error: INTERRUPTED_STALLED });
      expect(manager._watchdogRunsForTest()).toEqual([]);
    } finally {
      (ctx.review as any).runReview = orig;
    }
  });
});
