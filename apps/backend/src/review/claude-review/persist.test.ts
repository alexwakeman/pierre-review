// CLAUDE REVIEW PERSISTENCE — the ticket, the follow-up and the re-raise link, over the REAL core
// client and migrations (the benchmark-roi-agreement.test.ts precedent).
//
// ⚠ WHY NOT STUB TABLES: drizzle silently DROPS an unknown key in `.values()` / `.set()`. With stub
// tables, a plugin↔core column-name mismatch (`cr.followUp` vs a differently named core property)
// would pass every test here and never write the column. Over the real schema it cannot.
//
// ⚠ DATABASE_URL IS SET BEFORE THE FIRST IMPORT of the host's config/client, which open the
// connection at module load.
//
//   pnpm --filter @pierre-review/backend test claude-review-persist
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type {
  ClaudeReviewFollowUpRecord,
  ClaudeReviewModel,
  ClaudeReviewTicket,
  ClaudeTicketAssessment,
} from '@pierre-review/shared';
import type { ReviewFinding } from '../../platform/contract.js';
import type { AgentContext as ProContext } from '../agent-context.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

const DB_PATH = `${process.env.LIMN_TEST_RUN_DIR ?? '/tmp'}/pierre-claude-review-persist.sqlite`;
process.env.DATABASE_URL = DB_PATH;
process.env.DISABLE_SCHEDULER = 'true';

let db: any;
let schema: any;
let closeDb: (() => void) | undefined;
let ctx: ProContext;
let persist: typeof import('./persist.js');
let prId = 0;
let otherPrId = 0;
let foreignPrId = 0;
let chainPrId = 0;

const finding = (
  over: Partial<ReviewFinding> & { priorFindingId?: number | null } = {},
): ReviewFinding & { priorFindingId?: number | null } => ({
  path: 'src/a.ts',
  line: 3,
  side: 'RIGHT',
  severity: 'warning',
  title: 't',
  body: 'b',
  suggestion: null,
  diffHunk: null,
  anchored: true,
  fileInDiff: true,
  ...over,
});

const success = (
  findings: Array<ReviewFinding & { priorFindingId?: number | null; included?: boolean }>,
  extra: object = {},
) => ({
  scope: 'diff_only' as const,
  summary: 's',
  verdict: 'COMMENT' as const,
  costUsd: null,
  inputTokens: null,
  outputTokens: null,
  numTurns: 1,
  excludedFiles: [],
  findings,
  ...extra,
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
  } as any as ProContext;
  persist = await import('./persist.js');

  const { accounts, repos, pullRequests } = schema;
  await db
    .insert(accounts)
    .values({ id: 2, githubUserId: 'U_persist_other', githubLogin: 'other', isLocal: false })
    .execute();
  const repo = async (accountId: number, key: string) =>
    (
      await db
        .insert(repos)
        .values({ accountId, owner: 'acme', name: key, githubNodeId: `R_${key}` })
        .returning()
        .execute()
    )[0].id as number;
  const pr = async (accountId: number, repoId: number, key: string) =>
    (
      await db
        .insert(pullRequests)
        .values({
          githubNodeId: `PR_${key}`,
          accountId,
          repoId,
          number: 1,
          title: key,
          state: 'open',
          isDraft: false,
          openedAt: new Date(),
          updatedAt: new Date(),
          headSha: 'h'.repeat(40),
        })
        .returning()
        .execute()
    )[0].id as number;
  const r1 = await repo(1, 'persist-a');
  prId = await pr(1, r1, 'persist-a');
  const r2 = await repo(1, 'persist-b');
  otherPrId = await pr(1, r2, 'persist-b');
  const r3 = await repo(2, 'persist-foreign');
  foreignPrId = await pr(2, r3, 'persist-foreign');
  const r4 = await repo(1, 'persist-chain');
  chainPrId = await pr(1, r4, 'persist-chain');
});

afterAll(async () => {
  closeDb?.();
  for (const s of ['', '-shm', '-wal']) rmSync(DB_PATH + s, { force: true });
});

const ticket: ClaudeReviewTicket = {
  title: 'Reset password',
  description: null,
  acceptanceCriteria: '- a\n- b',
  criteria: ['a', 'b'],
};

describe('ticket + follow-up persistence', () => {
  it('insertQueuedReview stores the ticket at queue time', async () => {
    const id = await persist.insertQueuedReview(ctx, otherPrId, 'q'.repeat(40), 'claude-opus-5-6', 1, [ticket]);
    const latest = await persist.getLatestClaudeReview(ctx, otherPrId, 1);
    expect(latest?.id).toBe(id);
    expect(latest?.ticket).toEqual(ticket);
    expect(latest?.model).toBe('claude-opus-5-6');
    expect(latest?.followUp).toBeNull();
    expect(latest?.ticketAssessment).toBeNull();
  });

  it('saveReviewSuccess writes followUp and priorFindingId (never a story); reraisedFindingId is derived', async () => {
    const first = await persist.insertQueuedReview(ctx, prId, 'a'.repeat(40), 'claude-sonnet-5-6', 1);
    await persist.markReviewRouted(ctx, first, 'diff_only', {} as any);
    await persist.saveReviewSuccess(
      ctx,
      first,
      success([
        finding({ title: 'kept' }),
        finding({ title: 'praise', severity: 'praise' }),
        finding({ title: 'to ignore' }),
        finding({ title: 'ignored but posted' }),
      ]),
    );
    const firstReview = (await persist.getClaudeReviewById(ctx, first, 1))!;
    // The stored praise row (an older run's) is HIDDEN on read, never deleted.
    expect(firstReview.findings.map((f) => f.title)).toEqual(['kept', 'to ignore', 'ignored but posted']);
    const [kept, toIgnore, posted] = firstReview.findings;
    await persist.updateFinding(ctx, toIgnore!.id, { included: false, editedBody: 'unused' });
    await persist.updateFinding(ctx, posted!.id, { included: false, editedBody: 'My wording.' });
    await persist.markFindingPosted(ctx, posted!.id, 'c1', 'inline');
    // `kept` reaches GitHub as an inline comment of a posted REVIEW (no per-comment id).
    await persist.markReviewPosted(ctx, first, 'rv1', [kept!.id]);

    const second = await persist.insertQueuedReview(ctx, prId, 'b'.repeat(40), 'claude-opus-5-6', 1);
    const followUp: ClaudeReviewFollowUpRecord = {
      priorReviewId: first,
      priorHeadSha: 'a'.repeat(40),
      headMoved: true,
      changesSinceShown: false,
      items: [
        { ref: 'P1', priorFindingId: kept!.id, sent: true, carried: false, status: 'not_addressed', explanation: 'x', path: 'src/a.ts', line: 3, side: 'RIGHT', severity: 'warning', title: 'kept' },
        { ref: 'P2', priorFindingId: posted!.id, sent: true, carried: false, status: 'not_checked', explanation: null, path: 'src/a.ts', line: 3, side: 'RIGHT', severity: 'warning', title: 'ignored but posted' },
      ],
    };
    await persist.saveReviewSuccess(
      ctx,
      second,
      success(
        [finding({ title: 'ordinary' }), finding({ title: 're-raise', priorFindingId: kept!.id })],
        { followUp },
      ),
    );
    const r = (await persist.getClaudeReviewById(ctx, second, 1))!;
    expect(r.ticket).toBeNull();
    expect(r.ticketAssessment).toBeNull();
    expect(r.findings.map((f) => [f.title, f.priorFindingId])).toEqual([
      ['ordinary', null],
      ['re-raise', kept!.id],
    ]);
    const reraise = r.findings[1]!;
    // Only the re-raise of the second review is posted; 'ordinary' never leaves the app.
    await persist.markReviewPosted(ctx, second, 'rv2', [reraise.id]);
    expect(r.followUp?.items.map((i) => [i.ref, i.reraisedFindingId])).toEqual([
      ['P1', reraise.id],
      ['P2', null],
    ]);
    expect(r.followUp?.priorReviewId).toBe(first);

    // ---- loadPriorReviewForFollowUp, as the NEXT run would call it ----
    const third = await persist.insertQueuedReview(ctx, prId, 'c'.repeat(40), 'claude-opus-5-6', 1);
    // A later SKIP run between them never read code and must be passed over.
    const skip = await persist.insertQueuedReview(ctx, prId, 'c'.repeat(40), 'claude-opus-5-6', 1);
    await persist.markReviewRouted(ctx, skip, 'skip', {} as any);
    await persist.saveReviewSuccess(ctx, skip, success([finding({ title: 'never' })]));
    // A later FAILED run is passed over too.
    const failed = await persist.insertQueuedReview(ctx, prId, 'c'.repeat(40), 'claude-opus-5-6', 1);
    await persist.markReviewFailed(ctx, failed, 'boom');
    const current = await persist.insertQueuedReview(ctx, prId, 'c'.repeat(40), 'claude-opus-5-6', 1);

    const prior = await persist.loadPriorReviewForFollowUp(ctx, prId, 1, current);
    expect(prior?.reviewId).toBe(second);
    expect(prior?.headSha).toBe('b'.repeat(40));
    // Its own findings: 'ordinary' was never posted but is still included (waiting to be posted),
    // and the POSTED re-raise; then the CARRIED not_checked one from the first review (ignored but
    // posted, so still eligible — with the user's wording). `kept` is followed up THROUGH its
    // posted re-raise, never twice.
    expect(prior?.findings.map((f) => [f.title, f.carried])).toEqual([
      ['ordinary', false],
      ['re-raise', false],
      ['ignored but posted', true],
    ]);
    expect(prior?.findings[2]!.body).toBe('My wording.');
    // Each finding carries the head of the review that RAISED it — the carried one keeps the
    // first review's, older head — and whether it was posted.
    expect(prior?.findings.map((f) => [f.title, f.headSha, f.posted])).toEqual([
      ['ordinary', 'b'.repeat(40), false],
      ['re-raise', 'b'.repeat(40), true],
      ['ignored but posted', 'a'.repeat(40), true],
    ]);
    expect(prior?.leftOut).toEqual([]);

    // The run's own id is excluded: asking "before `second`" lands on `first`, whose eligible set
    // is its two POSTED findings — praise and the ignored-unposted one drop out.
    const beforeSecond = await persist.loadPriorReviewForFollowUp(ctx, prId, 1, second);
    expect(beforeSecond?.reviewId).toBe(first);
    expect(beforeSecond?.findings.map((f) => f.title)).toEqual(['kept', 'ignored but posted']);
    // …and the one left out is NAMED, with why (praise is not a shown finding, so it is not listed).
    expect(beforeSecond?.leftOut?.map((l) => [l.title, l.reason])).toEqual([['to ignore', 'ignored']]);
    expect(beforeSecond?.findings[1]!.body).toBe('My wording.');
    expect(third).toBeLessThan(current);
  });

  it('a pre-routing run (review_mode NULL) under a retired model id counts as a previous review', async () => {
    // A stored row may name a model that is no longer offered (the old Opus 4.8). The cast says so:
    // the id is outside ClaudeReviewModel on purpose, because the column is plain text.
    const retired = 'claude-opus-4-8' as ClaudeReviewModel;
    const legacy = await persist.insertQueuedReview(ctx, otherPrId, 'l'.repeat(40), retired, 1);
    await persist.saveReviewSuccess(ctx, legacy, success([finding({ title: 'legacy' })]));
    const legacyFinding = (await persist.getClaudeReviewById(ctx, legacy, 1))!.findings[0]!;
    await persist.markFindingPosted(ctx, legacyFinding.id, 'c-legacy', 'pr_comment');
    const next = await persist.insertQueuedReview(ctx, otherPrId, 'm'.repeat(40), 'claude-opus-5-6', 1);
    const prior = await persist.loadPriorReviewForFollowUp(ctx, otherPrId, 1, next);
    expect(prior?.reviewId).toBe(legacy);
    expect(prior?.findings.map((f) => f.title)).toEqual(['legacy']);
  });

  it('with a provider named, anchors on that provider’s latest earlier run and carries the other’s open findings', async () => {
    const claudeRun = await persist.insertQueuedReview(ctx, otherPrId, 'p'.repeat(40), 'claude-opus-5-6', 1);
    await persist.saveReviewSuccess(ctx, claudeRun, success([finding({ title: 'from claude' })]));
    await persist.markFindingPosted(ctx, (await persist.getClaudeReviewById(ctx, claudeRun, 1))!.findings[0]!.id, 'c-cl', 'pr_comment');
    const codexRun = await persist.insertQueuedReview(ctx, otherPrId, 'p'.repeat(40), 'claude-opus-5-6', 1);
    await persist.markReviewRanOn(ctx, codexRun, { provider: 'codex', model: 'gpt-6-astra' });
    await persist.saveReviewSuccess(ctx, codexRun, success([finding({ title: 'from codex' })]));
    await persist.markFindingPosted(ctx, (await persist.getClaudeReviewById(ctx, codexRun, 1))!.findings[0]!.id, 'c-cx', 'pr_comment');
    const next = await persist.insertQueuedReview(ctx, otherPrId, 'p'.repeat(40), 'claude-opus-5-6', 1);
    // Unnamed: the latest run, whichever provider ran it.
    expect((await persist.loadPriorReviewForFollowUp(ctx, otherPrId, 1, next))?.reviewId).toBe(codexRun);
    expect((await persist.loadPriorReviewForFollowUp(ctx, otherPrId, 1, next, new Set(), 'codex'))?.reviewId).toBe(codexRun);
    // A Claude run passes over the Codex one (an old NULL-provider row on a Claude model reads as Claude).
    const forClaude = await persist.loadPriorReviewForFollowUp(ctx, otherPrId, 1, next, new Set(), 'claude');
    expect(forClaude?.reviewId).toBe(claudeRun);
    // The Codex finding is still open: it is checked too, as Codex's, after Claude's own.
    expect(forClaude?.findings.map((f) => [f.title, f.carried, f.raisedBy ?? null])).toEqual([
      ['from claude', false, null],
      ['from codex', true, 'codex'],
    ]);
    // A PAIR HALF never carries the other provider's findings (one judge per thread).
    const half = await persist.loadPriorReviewForFollowUp(ctx, otherPrId, 1, next, new Set(), 'claude', true);
    expect(half?.findings.map((f) => f.title)).toEqual(['from claude']);
    // The Codex chain carries Claude's open finding the same way.
    const forCodex = await persist.loadPriorReviewForFollowUp(ctx, otherPrId, 1, next, new Set(), 'codex');
    expect(forCodex?.findings.map((f) => [f.title, f.raisedBy ?? null])).toEqual([
      ['from codex', null],
      ['from claude', 'claude'],
    ]);
  });

  it("another account's PR ⇒ null", async () => {
    const foreign = await persist.insertQueuedReview(ctx, foreignPrId, 'f'.repeat(40), 'claude-sonnet-5-6', 2);
    await persist.saveReviewSuccess(ctx, foreign, success([finding({ title: 'foreign' })]));
    expect(await persist.loadPriorReviewForFollowUp(ctx, foreignPrId, 1, foreign + 100)).toBeNull();
    expect((await persist.loadPriorReviewForFollowUp(ctx, foreignPrId, 2, foreign + 100))?.reviewId).toBe(foreign);
  });

  it('a carried id from another PR is NOT loaded (re-scoped by the query)', async () => {
    const other = await persist.insertQueuedReview(ctx, otherPrId, 'o'.repeat(40), 'claude-sonnet-5-6', 1);
    await persist.saveReviewSuccess(ctx, other, success([finding({ title: 'other-pr finding' })]));
    const otherFinding = (await persist.getClaudeReviewById(ctx, other, 1))!.findings[0]!;
    const run = await persist.insertQueuedReview(ctx, prId, 'p'.repeat(40), 'claude-sonnet-5-6', 1);
    await persist.saveReviewSuccess(
      ctx,
      run,
      success([], {
        followUp: {
          priorReviewId: 1,
          priorHeadSha: 'x',
          headMoved: true,
          changesSinceShown: false,
          items: [
            { ref: null, priorFindingId: otherFinding.id, sent: false, carried: false, status: 'not_checked', explanation: null, path: 'x', line: null, side: 'RIGHT', severity: 'nit', title: 'x' },
          ],
        } satisfies ClaudeReviewFollowUpRecord,
      }),
    );
    const next = await persist.insertQueuedReview(ctx, prId, 'q'.repeat(40), 'claude-sonnet-5-6', 1);
    const prior = await persist.loadPriorReviewForFollowUp(ctx, prId, 1, next);
    expect(prior?.reviewId).toBe(run);
    expect(prior?.findings).toEqual([]);
  });

  it('a re-raise left out because its comment is already on this commit keeps the original in the chain', async () => {
    const HEAD_A = 'a'.repeat(40);
    // R1 at A: F is posted; G is never posted.
    const r1 = await persist.insertQueuedReview(ctx, chainPrId, HEAD_A, 'claude-opus-5-6', 1);
    await persist.saveReviewSuccess(ctx, r1, success([finding({ title: 'F' }), finding({ title: 'G' })]));
    const [F, G] = (await persist.getClaudeReviewById(ctx, r1, 1))!.findings;
    await persist.markFindingPosted(ctx, F!.id, 'c-f', 'inline');

    // R2, a same-head re-run: both still open. F's re-raise arrives left out (already on this
    // commit); G's is included, and the reader then ignores it.
    const r2 = await persist.insertQueuedReview(ctx, chainPrId, HEAD_A, 'claude-opus-5-6', 1);
    const item = (id: number, title: string, priorPosted: boolean) => ({
      ref: 'P1', priorFindingId: id, sent: true, carried: false, status: 'not_addressed' as const,
      explanation: 'x', path: 'src/a.ts', line: 3, side: 'RIGHT' as const, severity: 'warning' as const,
      title, headMoved: false, priorPosted,
    });
    await persist.saveReviewSuccess(
      ctx,
      r2,
      success(
        [
          { ...finding({ title: "F'" }), priorFindingId: F!.id, included: false },
          { ...finding({ title: "G'" }), priorFindingId: G!.id },
        ],
        {
          followUp: {
            priorReviewId: r1,
            priorHeadSha: HEAD_A,
            headMoved: false,
            changesSinceShown: false,
            items: [item(F!.id, 'F', true), { ...item(G!.id, 'G', false), ref: 'P2' }],
          } satisfies ClaudeReviewFollowUpRecord,
        },
      ),
    );
    const second = (await persist.getClaudeReviewById(ctx, r2, 1))!;
    const [Fre, Gre] = second.findings;
    // Round trip: the left-out re-raise is stored ignored; the ordinary one is included.
    expect([Fre!.title, Fre!.included]).toEqual(["F'", false]);
    expect([Gre!.title, Gre!.included]).toEqual(["G'", true]);
    expect(second.followUp?.items.map((i) => [i.title, i.headMoved, i.priorPosted])).toEqual([
      ['F', false, true],
      ['G', false, false],
    ]);
    await persist.updateFinding(ctx, Gre!.id, { included: false });

    // R3 after a push: F' is not eligible, but F is ON the pull request, so F is carried (with
    // its own head). G was never posted and the reader ignored its reminder: it drops out.
    const r3 = await persist.insertQueuedReview(ctx, chainPrId, 'b'.repeat(40), 'claude-opus-5-6', 1);
    const prior = await persist.loadPriorReviewForFollowUp(ctx, chainPrId, 1, r3);
    expect(prior?.reviewId).toBe(r2);
    expect(prior?.findings.map((f) => [f.id, f.carried, f.headSha, f.posted])).toEqual([
      [F!.id, true, HEAD_A, true],
    ]);

    // Including F' is not posting it: F is still followed up, not the unposted re-raise.
    await persist.updateFinding(ctx, Fre!.id, { included: true });
    const ticked = await persist.loadPriorReviewForFollowUp(ctx, chainPrId, 1, r3);
    expect(ticked?.findings.map((f) => [f.id, f.carried])).toEqual([[F!.id, true]]);

    // Once F' is actually POSTED, R3 follows up THROUGH it — never F twice.
    await persist.markFindingPosted(ctx, Fre!.id, 'c-fre', 'inline');
    const again = await persist.loadPriorReviewForFollowUp(ctx, chainPrId, 1, r3);
    expect(again?.findings.map((f) => [f.id, f.carried])).toEqual([[Fre!.id, false]]);
  });
});

// WHICH FINDINGS ARE FOLLOWED UP (follow-up.ts `isFollowUpEligible`): every POSTED one, and every
// one NOT POSTED YET that is still included (waiting to be posted). One the reader IGNORED before
// posting is left out — and named on the record (`leftOut`), never dropped silently.
describe('posted findings, and unposted ones still waiting to be posted, are followed up', () => {
  let n = 0;
  const freshPr = async (): Promise<number> => {
    const { repos, pullRequests } = schema;
    const key = `persist-posted-${n++}`;
    const repoId = (
      await db.insert(repos).values({ accountId: 1, owner: 'acme', name: key, githubNodeId: `R_${key}` }).returning().execute()
    )[0].id as number;
    return (
      await db
        .insert(pullRequests)
        .values({
          githubNodeId: `PR_${key}`, accountId: 1, repoId, number: 1, title: key, state: 'open',
          isDraft: false, openedAt: new Date(), updatedAt: new Date(), headSha: 'h'.repeat(40),
        })
        .returning()
        .execute()
    )[0].id as number;
  };

  it('mixed: posted (in a review, or one by one) and included-unposted are in; ignored-unposted is out and named', async () => {
    const pr = await freshPr();
    const r1 = await persist.insertQueuedReview(ctx, pr, 'a'.repeat(40), 'claude-opus-5-6', 1);
    await persist.saveReviewSuccess(
      ctx,
      r1,
      success([
        finding({ title: 'in posted review' }),
        finding({ title: 'posted alone' }),
        finding({ title: 'included, never posted' }),
        finding({ title: 'ignored, never posted' }),
      ]),
    );
    const [inReview, alone, unposted, ignored] = (await persist.getClaudeReviewById(ctx, r1, 1))!.findings;
    expect(unposted!.included).toBe(true);
    await persist.updateFinding(ctx, ignored!.id, { included: false });
    await persist.markReviewPosted(ctx, r1, 'rv', [inReview!.id]);
    await persist.markFindingPosted(ctx, alone!.id, 'c-alone', 'pr_comment');

    const r2 = await persist.insertQueuedReview(ctx, pr, 'b'.repeat(40), 'claude-opus-5-6', 1);
    const prior = (await persist.loadPriorReviewForFollowUp(ctx, pr, 1, r2))!;
    expect(prior.findings.map((f) => [f.title, f.posted])).toEqual([
      ['in posted review', true],
      ['posted alone', true],
      ['included, never posted', false],
    ]);
    expect(prior.leftOut?.map((l) => [l.priorFindingId, l.reason])).toEqual([[ignored!.id, 'ignored']]);

    // Everything downstream is built from this list, so the stored record and its counts agree.
    const { selectPriorFindings, reconcileFollowUp } = await import('./follow-up.js');
    const plan = selectPriorFindings(prior, 'b'.repeat(40));
    expect(plan.sent.map((s) => s.finding.id)).toEqual([inReview!.id, alone!.id, unposted!.id]);
    const items = reconcileFollowUp(plan, []);
    expect(items.map((i) => [i.priorFindingId, i.priorPosted])).toEqual([
      [inReview!.id, true],
      [alone!.id, true],
      [unposted!.id, false],
    ]);
  });

  it('an unposted not_checked finding from an older review is carried while included, not once ignored', async () => {
    const pr = await freshPr();
    const r1 = await persist.insertQueuedReview(ctx, pr, 'a'.repeat(40), 'claude-opus-5-6', 1);
    await persist.saveReviewSuccess(ctx, r1, success([finding({ title: 'posted' }), finding({ title: 'copied only' })]));
    const [posted, copied] = (await persist.getClaudeReviewById(ctx, r1, 1))!.findings;
    await persist.markFindingPosted(ctx, posted!.id, 'c-p', 'inline');
    const item = (id: number, title: string) => ({
      ref: null, priorFindingId: id, sent: false, carried: false, status: 'not_checked' as const,
      explanation: null, path: 'src/a.ts', line: 3, side: 'RIGHT' as const, severity: 'warning' as const, title,
    });
    // An older follow-up record that (from before this rule) names both.
    const r2 = await persist.insertQueuedReview(ctx, pr, 'b'.repeat(40), 'claude-opus-5-6', 1);
    await persist.saveReviewSuccess(
      ctx,
      r2,
      success([], {
        followUp: {
          priorReviewId: r1, priorHeadSha: 'a'.repeat(40), headMoved: true, changesSinceShown: false,
          items: [item(posted!.id, 'posted'), item(copied!.id, 'copied only')],
        } satisfies ClaudeReviewFollowUpRecord,
      }),
    );
    const r3 = await persist.insertQueuedReview(ctx, pr, 'c'.repeat(40), 'claude-opus-5-6', 1);
    const prior = await persist.loadPriorReviewForFollowUp(ctx, pr, 1, r3);
    // 'copied only' was never posted but is still included: it is still waiting to be posted.
    expect(prior?.findings.map((f) => [f.id, f.carried, f.posted])).toEqual([
      [posted!.id, true, true],
      [copied!.id, true, false],
    ]);
    // Once the reader ignores it, it drops out.
    await persist.updateFinding(ctx, copied!.id, { included: false });
    const after = await persist.loadPriorReviewForFollowUp(ctx, pr, 1, r3);
    expect(after?.findings.map((f) => [f.id, f.carried])).toEqual([[posted!.id, true]]);
  });

  it('none posted and every one ignored: the previous review yields no findings, so the run is an ordinary review', async () => {
    const pr = await freshPr();
    const r1 = await persist.insertQueuedReview(ctx, pr, 'a'.repeat(40), 'claude-opus-5-6', 1);
    await persist.saveReviewSuccess(ctx, r1, success([finding({ title: 'never posted' }), finding({ title: 'ignored' })]));
    for (const f of (await persist.getClaudeReviewById(ctx, r1, 1))!.findings) {
      await persist.updateFinding(ctx, f.id, { included: false });
    }
    const r2 = await persist.insertQueuedReview(ctx, pr, 'b'.repeat(40), 'claude-opus-5-6', 1);
    const prior = await persist.loadPriorReviewForFollowUp(ctx, pr, 1, r2);
    expect(prior?.reviewId).toBe(r1);
    // manager.ts builds a plan only when `prior.findings.length > 0`: no plan ⇒ no "Previous
    // review" prompt section, no `followUp` record, no follow-up sentence in the SPA.
    expect(prior?.findings).toEqual([]);
  });
});

describe('several tickets, story findings, and the outdated read', () => {
  let n = 0;
  const newPr = async (headSha: string): Promise<number> => {
    const { repos, pullRequests } = schema;
    const key = `persist-tickets-${n++}`;
    const repoId = (
      await db.insert(repos).values({ accountId: 1, owner: 'acme', name: key, githubNodeId: `R_${key}` }).returning().execute()
    )[0].id as number;
    return (
      await db
        .insert(pullRequests)
        .values({
          githubNodeId: `PR_${key}`, accountId: 1, repoId, number: 1, title: key, state: 'open',
          isDraft: false, openedAt: new Date(), updatedAt: new Date(), headSha,
        })
        .returning()
        .execute()
    )[0].id as number;
  };
  const t1: ClaudeReviewTicket = { title: 'One', description: 'd', acceptanceCriteria: null, source: 'jira', key: 'ENG-1', url: null, fetchedAt: null };
  const t2: ClaudeReviewTicket = { title: 'Two', description: null, acceptanceCriteria: null, source: 'manual' };
  const assess = (summary: string): ClaudeTicketAssessment => ({
    alignment: 'aligned', summary, criteria: [], missing: [], notRequested: [],
  });

  it('HISTORY: a stored run with N tickets + N assessments reads one entry per ticket', async () => {
    const pr = await newPr('h1');
    const id = await persist.insertQueuedReview(ctx, pr, 'h1', 'claude-opus-5-6', 1, [t1, t2]);
    await persist.saveReviewSuccess(ctx, id, success([]));
    // A run from before the ticket review wrote its assessments itself; seed them as it did.
    await db
      .update(schema.claudeReviews)
      .set({ ticketAssessment: [assess('a'), assess('b')] })
      .where(eq(schema.claudeReviews.id, id))
      .execute();
    const r = (await persist.getClaudeReviewById(ctx, id, 1))!;
    expect(r.tickets?.map((e) => [e.index, e.ref, e.ticket.title, e.assessment?.summary])).toEqual([
      [0, 'T1', 'One', 'a'],
      [1, 'T2', 'Two', 'b'],
    ]);
    expect(r.ticket).toEqual(t1); // deprecated: the first
    expect(await persist.hasReviewAtHead(ctx, pr, 1, 'h1')).toBe(true);
    expect(await persist.hasReviewAtHead(ctx, pr, 1, 'h2')).toBe(false);
  });

  it('a LEGACY run (one ticket object, one assessment object) reads as a one-element list', async () => {
    const pr = await newPr('h1');
    const id = await persist.insertQueuedReview(ctx, pr, 'h1', 'claude-opus-5-6', 1);
    await db
      .update(schema.claudeReviews)
      .set({ ticket: t2, ticketAssessment: assess('legacy'), status: 'succeeded' })
      .where(eq(schema.claudeReviews.id, id))
      .execute();
    const r = (await persist.getClaudeReviewById(ctx, id, 1))!;
    expect(r.tickets).toEqual([{ index: 0, ref: 'T1', ticket: t2, assessment: assess('legacy') }]);
  });

  it('an OLD row carrying the retired per-ticket `posted` record still reads; the record is ignored', async () => {
    const pr = await newPr('h1');
    const id = await persist.insertQueuedReview(ctx, pr, 'h1', 'claude-opus-5-6', 1, [t1]);
    const posted = { githubCommentId: '5', url: null, postedAt: '2026-10-01T00:00:00.000Z' };
    await db
      .update(schema.claudeReviews)
      .set({ ticketAssessment: [{ ...assess('old'), posted }], status: 'succeeded' })
      .where(eq(schema.claudeReviews.id, id))
      .execute();
    const r = (await persist.getClaudeReviewById(ctx, id, 1))!;
    expect(r.tickets).toEqual([{ index: 0, ref: 'T1', ticket: t1, assessment: assess('old') }]);
    expect(r.ticketAssessment).toEqual(assess('old'));
  });

  it('a NEW run writes no story: no ticket, no assessment, no story origin on its findings', async () => {
    const pr = await newPr('h1');
    const id = await persist.insertQueuedReview(ctx, pr, 'h1', 'claude-opus-5-6', 1);
    await persist.saveReviewSuccess(
      ctx,
      id,
      // A stray `ticketAssessment` from an old caller is not a field any more and is not written.
      success([], { ticketAssessment: [assess('stray')] }),
    );
    const row = (await db
      .select({ ticket: schema.claudeReviews.ticket, ticketAssessment: schema.claudeReviews.ticketAssessment })
      .from(schema.claudeReviews)
      .where(eq(schema.claudeReviews.id, id))
      .execute()) as Array<{ ticket: unknown; ticketAssessment: unknown }>;
    expect(row[0]).toEqual({ ticket: null, ticketAssessment: null });
    expect((await persist.getClaudeReviewById(ctx, id, 1))!.tickets).toEqual([]);
  });

  it('HISTORY: a legacy story finding round-trips its origin; an ordinary one reads story: null', async () => {
    const pr = await newPr('h1');
    const id = await persist.insertQueuedReview(ctx, pr, 'h1', 'claude-opus-5-6', 1, [t1]);
    const base = {
      path: '', line: null, side: 'RIGHT' as const, title: 'Rate limit', body: 'ENG-1 · Not done: Rate limit',
      suggestion: null, diffHunk: null, anchored: false, fileInDiff: false,
    };
    await persist.saveReviewSuccess(
      ctx,
      id,
      success([
        { ...base, severity: 'warning', title: 'plain', body: 'plain' },
        { ...base, severity: 'warning' },
      ]),
    );
    // Story findings were written by runs before the ticket review; seed the origin as they did.
    await db
      .update(schema.claudeReviewFindings)
      .set({ storyIndex: 0, storyRef: 'M1' })
      .where(and(eq(schema.claudeReviewFindings.reviewId, id), eq(schema.claudeReviewFindings.title, 'Rate limit')))
      .execute();
    const r = (await persist.getClaudeReviewById(ctx, id, 1))!;
    expect(r.findings.map((f) => [f.title, f.story, f.included])).toEqual([
      ['plain', null, true],
      ['Rate limit', { index: 0, ref: 'M1' }, true],
    ]);
  });

  it('head: current ⇒ not outdated; moved ⇒ outdated with the commits since; unknown commit ⇒ null count', async () => {
    const pr = await newPr('c3');
    const t = (s: number) => new Date(Date.UTC(2026, 9, 1, 0, s));
    await db
      .insert(schema.commits)
      .values([
        { sha: 'c1', prId: pr, committedAt: t(1) },
        { sha: 'c2', prId: pr, committedAt: t(2) },
        { sha: 'c3', prId: pr, committedAt: t(3) },
      ])
      .execute();
    const atC1 = await persist.insertQueuedReview(ctx, pr, 'c1', 'claude-opus-5-6', 1);
    expect((await persist.getClaudeReviewById(ctx, atC1, 1))!.head).toEqual({
      currentHeadSha: 'c3', outdated: true, commitsSince: 2,
    });
    const atC3 = await persist.insertQueuedReview(ctx, pr, 'c3', 'claude-opus-5-6', 1);
    expect((await persist.getClaudeReviewById(ctx, atC3, 1))!.head).toEqual({
      currentHeadSha: 'c3', outdated: false, commitsSince: 0,
    });
    const gone = await persist.insertQueuedReview(ctx, pr, 'force-pushed-away', 'claude-opus-5-6', 1);
    expect((await persist.getClaudeReviewById(ctx, gone, 1))!.head).toEqual({
      currentHeadSha: 'c3', outdated: true, commitsSince: null,
    });
  });

  it('a rebase keeps the old commit rows: its rewritten copy is not counted as a newer commit', async () => {
    const pr = await newPr('r1b');
    const t = (s: number) => new Date(Date.UTC(2026, 9, 1, 0, s));
    await db
      .insert(schema.commits)
      .values([
        { sha: 'r1', prId: pr, committedAt: t(1), messageHeadline: 'Add reset' },
        // After a rebase: r1's copy, newer committer time, same headline.
        { sha: 'r1b', prId: pr, committedAt: t(5), messageHeadline: 'Add reset' },
      ])
      .execute();
    const atR1 = await persist.insertQueuedReview(ctx, pr, 'r1', 'claude-opus-5-6', 1);
    expect((await persist.getClaudeReviewById(ctx, atR1, 1))!.head).toEqual({
      currentHeadSha: 'r1b', outdated: true, commitsSince: null,
    });
  });
});

describe('heldPostedVerdictOf (PR 250816)', () => {
  const rec = (verdict: Record<string, unknown> | null, status = 'posted') => ({ status, at: '2026-11-30T17:39:47Z', verdict }) as never;
  it('the run said Approve; an open earlier point held it to a Comment (wanted already lowered)', () => {
    const held = rec({ wanted: 'COMMENT', submitted: 'COMMENT', heldReason: 'open_findings', reasonText: 'Not approved: 1 earlier Codex point is still open.' });
    expect(persist.heldPostedVerdictOf('APPROVE', held)).toEqual({ postedVerdict: 'COMMENT' });
  });
  it('nothing held, nothing posted, or the same verdict: absent', () => {
    expect(persist.heldPostedVerdictOf('APPROVE', rec({ wanted: 'APPROVE', submitted: 'APPROVE', heldReason: null }))).toEqual({});
    expect(persist.heldPostedVerdictOf('COMMENT', rec({ wanted: 'COMMENT', submitted: 'COMMENT', heldReason: 'open_findings' }))).toEqual({});
    expect(persist.heldPostedVerdictOf('APPROVE', rec({ wanted: 'APPROVE', submitted: 'COMMENT', heldReason: 'impact' }, 'failed'))).toEqual({});
    expect(persist.heldPostedVerdictOf('APPROVE', null)).toEqual({});
  });
});

// SAME ISSUE (migration 0224; docs/CLAUDE-REVIEW.md § Same issue): a finding's server-checked keys round-trip;
// a finding naming none, and a stored value of the wrong shape, read as NO key (never a false "none").
describe('same issue persistence', () => {
  it('stores the keys, reads them back, and reads none for none or junk', async () => {
    const { repos, pullRequests, claudeReviewFindings } = schema;
    const repoId = (
      await db.insert(repos).values({ accountId: 1, owner: 'acme', name: 'persist-same', githubNodeId: 'R_persist-same' }).returning().execute()
    )[0].id as number;
    const samePrId = (
      await db
        .insert(pullRequests)
        .values({
          githubNodeId: 'PR_persist-same',
          accountId: 1,
          repoId,
          number: 1,
          title: 'same',
          state: 'open',
          isDraft: false,
          openedAt: new Date(),
          updatedAt: new Date(),
          headSha: 'h'.repeat(40),
        })
        .returning()
        .execute()
    )[0].id as number;
    const run = await persist.insertQueuedReview(ctx, samePrId, 's'.repeat(40), 'claude-opus-5-6', 1);
    await persist.markReviewRouted(ctx, run, 'diff_only', {} as any);
    await persist.saveReviewSuccess(
      ctx,
      run,
      success([
        { ...finding({ title: 'linked' }), sameIssue: ['thread:7', 'finding:3'] } as any,
        { ...finding({ title: 'empty' }), sameIssue: [] } as any,
        finding({ title: 'plain' }),
      ]),
    );
    const r = (await persist.getClaudeReviewById(ctx, run, 1))!;
    const byTitle = new Map(r.findings.map((f) => [f.title, f]));
    expect(byTitle.get('linked')?.sameIssue).toEqual(['thread:7', 'finding:3']);
    expect('sameIssue' in byTitle.get('empty')!).toBe(false);
    expect('sameIssue' in byTitle.get('plain')!).toBe(false);
    // A stored value of the wrong shape is never served as a link.
    await db
      .update(claudeReviewFindings)
      .set({ sameIssue: ['bogus', 42, 'thread:x'] as any })
      .where(eq(claudeReviewFindings.id, byTitle.get('plain')!.id))
      .execute();
    const again = (await persist.getClaudeReviewById(ctx, run, 1))!;
    expect('sameIssue' in again.findings.find((f) => f.title === 'plain')!).toBe(false);
    // Another account's read of the run is null (id-addressed, account-scoped).
    expect(await persist.getClaudeReviewById(ctx, run, 2)).toBeNull();
  });
});
