// WITHDRAWING LIMN'S OWN AUTOMATIC APPROVAL, over the REAL core client and a FAKE GitHub. Pinned:
//
//   1. A later run at a NEW head that does not approve dismisses Limn's own automatic approval FIRST
//      (COMMENT and REQUEST_CHANGES alike), then posts; the REQUEST_CHANGES goes out.
//   2. A hand approval, or one posted with the Post button (no auto_post record), is never touched.
//   3. THE CLAIM: an approval is dismissed at most once (an old stored claim — e.g. a `why: 'push'`
//      record of the removed push path — stops a run); a refusal (403) is recorded in GitHub's words
//      and never retried.
//   4. THERE IS NO PUSH PATH (removed 2026-11-05): nothing withdraws on a moved head alone, and the
//      setting is gone from the route.
//   5. "KEEP IT IN LIMN" STILL WITHDRAWS (gap 7): with auto-posting off, a later AUTO run at a new
//      head that does not approve dismisses Limn's own automatic approval — once, claimed first, the
//      same message, nothing else posted. A manual "Review only" run never writes; a hand approval
//      is never touched.
//   6. EARLIER POINTS HOLD THE VERDICT (decision D1): an earlier warning still open (a teammate's Limn
//      finding judged valid and not addressed) stops an APPROVE ("Not approved: 1 earlier warning is
//      still open."); an earlier blocker requests changes; a person's point (no severity) does not.
//
//   pnpm --filter @pierre-review/backend test claude-review/approval-withdraw
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeFindingSeverity } from '@pierre-review/shared';
import { dismissalReasonText, isLimnDismissalMessage } from '@pierre-review/shared';
import type { AgentContext } from '../agent-context.js';

const DB_PATH = `${process.env.LIMN_TEST_RUN_DIR ?? '/tmp'}/pierre-claude-approval-withdraw.sqlite`;
process.env.DATABASE_URL = DB_PATH;
process.env.DISABLE_SCHEDULER = 'true';

/* eslint-disable @typescript-eslint/no-explicit-any */
let db: any;
let schema: any;
let closeDb: (() => Promise<void> | void) | undefined;
let ctx: AgentContext;
let ap: typeof import('./auto-post.js');
let aw: typeof import('./approval-withdraw.js');
let persist: typeof import('./persist.js');
let settings: typeof import('./auto-settings.js');
let wsId = 0;
let repoId = 0;
const users: Record<string, number> = {};
let prSeq = 0;

const H1 = 'aaaaaaa1111111111111111111111111111111111';
const H2 = '91482c8222222222222222222222222222222222';

const postReview = vi.fn();
const settle = vi.fn(async () => ({ visible: true }));
const dismissReview = vi.fn(async (..._a: unknown[]): Promise<{ ok: true } | { ok: false; message: string }> => ({ ok: true }));
let liveHead = H1;
let liveReviewList: Array<{ id?: string; login: string | null; state: string }> = [];
const liveReviews = vi.fn(async () => liveReviewList);
const deps = () => ({
  ...ap.defaultAutoPostDeps,
  livePr: vi.fn(async () => ({ headSha: liveHead, state: 'open' as const, draft: false, merged: false })),
  liveReviews,
  settle,
  dismissReview,
  prImpact: vi.fn(async () => ({ level: 'low' as const, reasons: [] as string[] })),
});

async function makePr(author = 'alice'): Promise<number> {
  prSeq += 1;
  const [p] = await db
    .insert(schema.pullRequests)
    .values({
      githubNodeId: `PR_${prSeq}`,
      accountId: 1,
      repoId,
      number: prSeq,
      title: `pr ${prSeq}`,
      state: 'open',
      isDraft: false,
      headSha: H1,
      authorId: users[author],
      openedAt: new Date(),
      updatedAt: new Date(),
    })
    .returning()
    .execute();
  return p.id;
}

async function run(
  prId: number,
  headSha: string,
  findings: Array<{ severity: ClaudeFindingSeverity; title: string }>,
  verdict: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES',
  trigger: 'auto' | 'manual' = 'auto',
  extra: { threadAssessments?: any[] } = {},
): Promise<number> {
  const id = await persist.insertQueuedReview(ctx, prId, headSha, 'claude-opus-5-5' as any, 1, [], trigger);
  await persist.saveReviewSuccess(ctx, id, {
    ...extra,
    scope: 'diff_only',
    summary: 'A summary.',
    verdict,
    costUsd: null,
    inputTokens: null,
    outputTokens: null,
    numTurns: 1,
    excludedFiles: [],
    findings: findings.map((f, i) => ({
      path: 'src/a.ts',
      line: 10 + i,
      side: 'RIGHT' as const,
      severity: f.severity,
      title: f.title,
      body: `${f.title} — body`,
      suggestion: null,
      diffHunk: null,
      anchored: true,
      fileInDiff: true,
      priorFindingId: null,
    })),
  });
  return id;
}

const rec = async (id: number) =>
  (await db.select().from(schema.claudeReviews).where((await import('drizzle-orm')).eq(schema.claudeReviews.id, id)).execute())[0].autoPost;

/** Run A: a clean run at H1 on alice's PR, auto-posted as APPROVE (GitHub review 'R1'). */
async function approvedPr(author = 'alice'): Promise<{ pr: number; a: number }> {
  const pr = await makePr(author);
  liveHead = H1;
  liveReviewList = [];
  const a = await run(pr, H1, [], 'APPROVE');
  await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: a }, deps());
  expect(await rec(a)).toMatchObject({ githubReviewId: 'R1', verdict: { submitted: 'APPROVE' } });
  postReview.mockClear();
  settle.mockClear();
  liveReviews.mockClear();
  // GitHub: the approval stands; the PR moved to H2.
  liveReviewList = [{ id: 'R1', login: 'me', state: 'APPROVED' }];
  liveHead = H2;
  return { pr, a };
}

beforeAll(async () => {
  for (const x of ['', '-shm', '-wal']) rmSync(DB_PATH + x, { force: true });
  const { runMigrations } = await import('../../db/run-migrations.js');
  const client = await import('../../db/client.js');
  db = client.db;
  schema = client.schema;
  closeDb = client.closeDb;
  await runMigrations();
  const q = await import('../../db/queries.js');
  await db.insert(schema.accounts).values({ id: 1, githubUserId: 'U_me', githubLogin: 'me', isLocal: true }).onConflictDoNothing().execute();
  await db.update(schema.accounts).set({ githubLogin: 'me' }).execute();
  for (const login of ['me', 'alice']) {
    const [u] = await db.insert(schema.users).values({ githubLogin: login, githubNodeId: `U_${login}`, isBot: false }).returning().execute();
    users[login] = u.id;
  }
  await db.update(schema.accounts).set({ githubUserId: 'U_me' }).execute();
  const [r] = await db.insert(schema.repos).values({ accountId: 1, owner: 'acme', name: 'api', githubNodeId: 'R_api' }).returning().execute();
  repoId = r.id;
  wsId = await q.ensureDefaultWorkspace(1);
  await q.ensureRepoMemberships(1);
  ap = await import('./auto-post.js');
  aw = await import('./approval-withdraw.js');
  persist = await import('./persist.js');
  settings = await import('./auto-settings.js');
  ctx = {
    db,
    schema,
    runTransaction: client.runTransaction,
    recordAiUsage: async () => {},
    accountIdOf: () => 1,
    review: { postReview, postFinding: vi.fn() },
    log: { info: () => {}, warn: () => {}, error: () => {} },
  } as any as AgentContext;
});

afterAll(async () => {
  await closeDb?.();
  for (const x of ['', '-shm', '-wal']) rmSync(DB_PATH + x, { force: true });
});

beforeEach(async () => {
  postReview.mockReset();
  postReview.mockImplementation(async (a: any) => ({
    postedReviewId: 'R1',
    inlineFindingIds: a.includedFindings.map((f: any) => f.id),
    prComments: [],
    commentCount: a.includedFindings.length,
    prCommentCount: 0,
  }));
  settle.mockClear();
  dismissReview.mockReset();
  dismissReview.mockImplementation(async () => ({ ok: true }));
  liveReviews.mockClear();
  await settings.setWorkspaceAutoReview(ctx, 1, wsId, {
    enabled: true,
    autoPost: { enabled: true, scope: 'all', autoVerdict: true },
  });
});

describe('the pure pieces', () => {
  it('the messages count by severity and name the short head', () => {
    expect(aw.withdrawMessageForRun({ blockers: 0, warnings: 3 }, H2)).toBe('Ensemble withdrew its approval: 3 warnings found at 91482c8.');
    expect(aw.withdrawMessageForRun({ blockers: 1, warnings: 1 }, H2)).toBe(
      'Ensemble withdrew its approval: 1 blocker and 1 warning found at 91482c8.',
    );
    expect(aw.withdrawMessageForRun({ blockers: 0, warnings: 0 }, H2)).toBe('Ensemble withdrew its approval: not approved at 91482c8.');
    // Read back as our dismissal, in the new wording and an older Limn's.
    const m = aw.withdrawMessageForRun({ blockers: 0, warnings: 3 }, H2);
    expect(isLimnDismissalMessage(m)).toBe(true);
    expect(dismissalReasonText(m)).toBe('3 warnings found at 91482c8');
    expect(isLimnDismissalMessage('Limn withdrew its approval: 3 warnings found at 91482c8.')).toBe(true);
    expect(dismissalReasonText('Limn withdrew its approval: 3 warnings found at 91482c8.')).toBe('3 warnings found at 91482c8');
  });

  it("the standing review is Limn's only by a stored id; the gate lets a request for changes out over it", () => {
    const list = [{ id: 'R1', login: 'me', state: 'APPROVED' }];
    expect(ap.ownStandingReview(list, 'me', new Set(), new Set(['R1']))).toEqual({ state: 'LIMN_AUTO_APPROVED', reviewId: 'R1' });
    expect(ap.ownStandingReview(list, 'me', new Set(), new Set(['R9']))).toEqual({ state: 'APPROVED', reviewId: 'R1' });
    expect(ap.verdictGate('REQUEST_CHANGES', { authorIsMe: false, ownLatest: 'LIMN_AUTO_APPROVED' })).toEqual({
      wanted: 'REQUEST_CHANGES',
      submitted: 'REQUEST_CHANGES',
      heldReason: null,
    });
    expect(ap.verdictGate('REQUEST_CHANGES', { authorIsMe: false, ownLatest: 'APPROVED' }).heldReason).toBe('prior_review');
  });
});

describe('a later run withdraws it', () => {
  it('COMMENT run with warnings at a new head: dismissed FIRST, then posted; recorded on both runs', async () => {
    const { pr, a } = await approvedPr();
    const b = await run(
      pr,
      H2,
      [
        { severity: 'warning', title: 'W1' },
        { severity: 'warning', title: 'W2' },
        { severity: 'warning', title: 'W3' },
      ],
      'COMMENT',
    );
    postReview.mockImplementation(async (x: any) => ({
      postedReviewId: 'R2',
      inlineFindingIds: x.includedFindings.map((f: any) => f.id),
      prComments: [],
      commentCount: x.includedFindings.length,
      prCommentCount: 0,
    }));
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, deps());
    expect(dismissReview).toHaveBeenCalledTimes(1);
    expect(dismissReview.mock.calls[0]!.slice(1)).toEqual([
      'acme',
      'api',
      expect.any(Number),
      'R1',
      'Ensemble withdrew its approval: 3 warnings found at 91482c8.',
    ]);
    expect(postReview).toHaveBeenCalledTimes(1);
    expect(dismissReview.mock.invocationCallOrder[0]!).toBeLessThan(postReview.mock.invocationCallOrder[0]!);
    expect(postReview.mock.calls[0]![0].verdict).toBe('COMMENT');
    expect(await rec(b)).toMatchObject({
      status: 'posted',
      withdrewApproval: { reviewId: 'R1', how: 'withdrawn', error: null },
    });
    expect((await rec(a)).approvalWithdrawal).toMatchObject({ status: 'withdrawn', why: 'run', byReviewId: b, headSha: H2 });
    expect(settle).toHaveBeenCalled();
    // The wire carries both.
    expect(persist.autoPostWireOf(await rec(a))?.approvalWithdrawal?.status).toBe('withdrawn');
    expect(persist.autoPostWireOf(await rec(b))?.withdrewApproval?.how).toBe('withdrawn');
  });

  it('REQUEST_CHANGES run: dismissed first, and the request goes out', async () => {
    const { pr } = await approvedPr();
    const b = await run(pr, H2, [{ severity: 'blocker', title: 'Null deref' }], 'REQUEST_CHANGES');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, deps());
    expect(dismissReview).toHaveBeenCalledTimes(1);
    expect(dismissReview.mock.calls[0]![5]).toBe('Ensemble withdrew its approval: 1 blocker found at 91482c8.');
    expect(postReview.mock.calls[0]![0].verdict).toBe('REQUEST_CHANGES');
    expect(await rec(b)).toMatchObject({ verdict: { submitted: 'REQUEST_CHANGES', heldReason: null }, withdrewApproval: { how: 'withdrawn' } });
  });

  it('a later run that approves again leaves it (and a run at the same head never withdraws)', async () => {
    const { pr } = await approvedPr();
    const b = await run(pr, H2, [], 'APPROVE');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, deps());
    expect(dismissReview).not.toHaveBeenCalled();
    expect(postReview.mock.calls[0]![0].verdict).toBe('APPROVE');
    const { pr: pr2 } = await approvedPr();
    liveHead = H1;
    const c = await run(pr2, H1, [{ severity: 'warning', title: 'W' }], 'COMMENT');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr2, reviewId: c }, deps());
    expect(dismissReview).not.toHaveBeenCalled();
  });

  it('a hand approval, or one posted with the Post button, is never touched', async () => {
    const pr = await makePr();
    // A manual run the reader posted with the Post button: no auto_post record.
    const a = await run(pr, H1, [], 'APPROVE', 'manual');
    expect(await rec(a)).toBeNull();
    liveHead = H2;
    liveReviewList = [{ id: 'R7', login: 'me', state: 'APPROVED' }];
    const b = await run(pr, H2, [{ severity: 'blocker', title: 'Null deref' }], 'REQUEST_CHANGES');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, deps());
    expect(dismissReview).not.toHaveBeenCalled();
    expect(await rec(b)).toMatchObject({ verdict: { submitted: 'COMMENT', heldReason: 'prior_review' } });
    expect((await rec(b)).withdrewApproval).toBeUndefined();
  });

  it('a 403 is recorded in GitHub’s words on both runs and never retried; the review still posts', async () => {
    const { pr, a } = await approvedPr();
    dismissReview.mockImplementation(async () => ({ ok: false, message: 'Must have admin rights to Repository.' }));
    const b = await run(pr, H2, [{ severity: 'warning', title: 'W' }], 'COMMENT');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, deps());
    expect(postReview).toHaveBeenCalledTimes(1);
    expect(await rec(b)).toMatchObject({
      status: 'posted',
      withdrewApproval: { how: 'withdraw_failed', error: 'Must have admin rights to Repository.' },
    });
    expect((await rec(a)).approvalWithdrawal).toMatchObject({ status: 'failed', error: 'Must have admin rights to Repository.' });
    // Never again, not by a later run.
    const c = await run(pr, '3333333333333333333333333333333333333333', [{ severity: 'warning', title: 'W2' }], 'COMMENT');
    liveHead = '3333333333333333333333333333333333333333';
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: c }, deps());
    expect(dismissReview).toHaveBeenCalledTimes(1);
  });

  it('a withdrawal that was the only write: no review is sent, and the record says posted', async () => {
    const { pr } = await approvedPr();
    // Every finding already on GitHub (none here) and auto verdict off: nothing but the withdrawal.
    await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoPost: { autoVerdict: false } });
    // (The model asked for changes but raised nothing: no blocker, so not a block; not an approval.)
    const b = await run(pr, H2, [], 'REQUEST_CHANGES');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, deps());
    expect(postReview).not.toHaveBeenCalled();
    expect(dismissReview).toHaveBeenCalledTimes(1);
    expect(dismissReview.mock.calls[0]![5]).toBe('Ensemble withdrew its approval: not approved at 91482c8.');
    expect(await rec(b)).toMatchObject({ status: 'posted', error: null, withdrewApproval: { how: 'withdrawn' } });
  });

  it('a COMMENT with NOTHING open is an approve candidate: it never withdraws the approval', async () => {
    const { pr } = await approvedPr();
    await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoPost: { autoVerdict: false } });
    const b = await run(pr, H2, [], 'COMMENT');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, deps());
    expect(dismissReview).not.toHaveBeenCalled();
  });
});

describe('the claim', () => {
  it("an old push-path claim (why: 'push') stops the run: no second dismissal, and it still reads", async () => {
    const { pr, a } = await approvedPr();
    // A record the removed push path wrote before 2026-11-05.
    expect(await aw.claimApprovalWithdrawal(ctx, 1, a, { why: 'push', headSha: H2, message: 'old' })).toBe(true);
    await aw.settleApprovalWithdrawal(ctx, 1, a, {
      why: 'push',
      headSha: H2,
      message: 'Ensemble withdrew its approval: new commits since it approved (91482c8).',
      status: 'withdrawn',
      at: new Date().toISOString(),
      error: null,
    });
    expect(persist.autoPostWireOf(await rec(a))?.approvalWithdrawal).toMatchObject({ status: 'withdrawn', why: 'push' });
    // GitHub still shows it (a stale read): the run must not dismiss it again.
    const b = await run(pr, H2, [{ severity: 'warning', title: 'W' }], 'COMMENT');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, deps());
    expect(dismissReview).not.toHaveBeenCalled();
    expect(postReview).toHaveBeenCalledTimes(1);
    expect((await rec(b)).withdrewApproval).toBeUndefined();
  });

  it('the run claims once: a second claim on the same approval is refused', async () => {
    const { pr, a } = await approvedPr();
    const b = await run(pr, H2, [{ severity: 'warning', title: 'W' }], 'COMMENT');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, deps());
    expect(dismissReview).toHaveBeenCalledTimes(1);
    expect(await aw.claimApprovalWithdrawal(ctx, 1, a, { why: 'run', headSha: H2, message: 'x' })).toBe(false);
  });
});

describe('no push path (removed 2026-11-05)', () => {
  it('nothing withdraws on a moved head alone, and the setting left the route', async () => {
    expect('maybeWithdrawApprovalOnPush' in aw).toBe(false);
    expect('withdrawMessageForPush' in aw).toBe(false);
    const { readFileSync } = await import('node:fs');
    const upsert = readFileSync(new URL('../../sync/upsert.ts', import.meta.url), 'utf8');
    expect(upsert).not.toContain('approval-withdraw');
    expect('withdrawApprovalOnPush' in settings.autoReviewOf(null)).toBe(false);
  });
});

describe('"keep it in Limn" still withdraws (gap 7)', () => {
  it('an AUTO run at a new head that does not approve dismisses the approval; nothing else posts', async () => {
    const { pr, a } = await approvedPr();
    await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoPost: { enabled: false } });
    const b = await run(pr, H2, [{ severity: 'warning', title: 'W1' }, { severity: 'warning', title: 'W2' }], 'COMMENT');
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, deps())).toEqual({ kind: 'off' });
    expect(dismissReview).toHaveBeenCalledTimes(1);
    expect(dismissReview.mock.calls[0]!.slice(4)).toEqual(['R1', 'Ensemble withdrew its approval: 2 warnings found at 91482c8.']);
    expect(postReview).not.toHaveBeenCalled();
    // Kept in Limn: the run itself has no auto-post record; the approving run records the withdrawal.
    expect(await rec(b)).toBeNull();
    expect((await rec(a)).approvalWithdrawal).toMatchObject({ status: 'withdrawn', why: 'run', byReviewId: b, headSha: H2 });
    expect(settle).toHaveBeenCalled();
    // Once: a later run finds the claim and does nothing.
    const c = await run(pr, H2, [{ severity: 'warning', title: 'W3' }], 'COMMENT');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: c }, deps());
    expect(dismissReview).toHaveBeenCalledTimes(1);
  });

  it('a refusal is recorded in GitHub’s words and never retried', async () => {
    const { pr, a } = await approvedPr();
    await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoPost: { enabled: false } });
    dismissReview.mockImplementation(async () => ({ ok: false, message: 'Must have admin rights to Repository.' }));
    const b = await run(pr, H2, [{ severity: 'blocker', title: 'B' }], 'REQUEST_CHANGES');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, deps());
    expect((await rec(a)).approvalWithdrawal).toMatchObject({ status: 'failed', error: 'Must have admin rights to Repository.' });
    const c = await run(pr, H2, [{ severity: 'blocker', title: 'B2' }], 'REQUEST_CHANGES');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: c }, deps());
    expect(dismissReview).toHaveBeenCalledTimes(1);
    expect(postReview).not.toHaveBeenCalled();
  });

  it('nothing is withdrawn: a run that approves, a run at the same head, a MANUAL "Review only" run, a hand approval', async () => {
    const { pr } = await approvedPr();
    await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoPost: { enabled: false } });
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: await run(pr, H2, [], 'APPROVE') }, deps());
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: await run(pr, H2, [{ severity: 'warning', title: 'W' }], 'COMMENT', 'manual') }, deps());
    liveHead = H1;
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: await run(pr, H1, [{ severity: 'warning', title: 'W' }], 'COMMENT') }, deps());
    expect(dismissReview).not.toHaveBeenCalled();
    // A hand approval (no auto_post record behind it) standing on GitHub.
    const pr2 = await makePr();
    liveHead = H2;
    liveReviewList = [{ id: 'R7', login: 'me', state: 'APPROVED' }];
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr2, reviewId: await run(pr2, H2, [{ severity: 'blocker', title: 'B' }], 'REQUEST_CHANGES') }, deps());
    expect(dismissReview).not.toHaveBeenCalled();
    expect(postReview).not.toHaveBeenCalled();
  });

  it('the PR moved past the reviewed head: nothing (a later run decides)', async () => {
    const { pr } = await approvedPr();
    await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoPost: { enabled: false } });
    liveHead = '4444444444444444444444444444444444444444';
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: await run(pr, H2, [{ severity: 'warning', title: 'W' }], 'COMMENT') }, deps());
    expect(dismissReview).not.toHaveBeenCalled();
  });
});

describe('earlier points hold the verdict (decision D1)', () => {
  let seq = 0;
  async function thread(prId: number, rootBody: string): Promise<number> {
    seq += 1;
    const [t] = await db
      .insert(schema.reviewThreads)
      .values({ githubNodeId: `T_d1_${seq}`, prId, path: 'src/a.ts', line: 4, isResolved: false, derivedState: 'untouched', createdAt: new Date() })
      .returning()
      .execute();
    await db
      .insert(schema.reviewComments)
      .values({ githubNodeId: `C_d1_${seq}`, threadId: t.id, prId, authorId: users.alice, body: rootBody, databaseId: `9${seq}`, createdAt: new Date() })
      .execute();
    return t.id;
  }
  const judged = (threadId: number) => ({
    ref: 'R1',
    threadId,
    sent: true,
    carried: false,
    authorLogin: 'alice',
    authorIsBot: false,
    path: 'src/a.ts',
    line: 4,
    excerpt: 'x',
    commentCount: 1,
    lastCommentAt: null,
    url: null,
    validity: 'valid',
    addressed: 'not_addressed',
    explanation: 'Still null.',
    reason: 'Still null.',
    draftReply: null,
    assessedAtHead: H1,
  });
  const limnRoot = (word: string) => `**${word}**\n\nThis can be null.\n\n<!-- pierre:claude-review-finding v=1 -->`;

  it("a teammate's Limn WARNING still open: no APPROVE, and the line names it", async () => {
    const pr = await makePr();
    liveHead = H1;
    liveReviewList = [];
    const t = await thread(pr, limnRoot('Warning'));
    const id = await run(pr, H1, [], 'APPROVE', 'auto', { threadAssessments: [judged(t)] });
    const out = await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(out.kind).toBe('done');
    expect(await rec(id)).toMatchObject({
      verdict: { wanted: 'COMMENT', submitted: 'COMMENT', reasonText: 'Not approved: 1 earlier warning is still open.' },
    });
    expect(postReview.mock.calls[0]![0].verdict).toBe('COMMENT');
  });

  it('an earlier BLOCKER still open requests changes, through the same gates', async () => {
    const pr = await makePr();
    liveHead = H1;
    liveReviewList = [];
    const t = await thread(pr, limnRoot('Blocker'));
    const id = await run(pr, H1, [], 'APPROVE', 'auto', { threadAssessments: [judged(t)] });
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(await rec(id)).toMatchObject({ verdict: { wanted: 'REQUEST_CHANGES', submitted: 'REQUEST_CHANGES' } });
    expect(postReview.mock.calls[0]![0].verdict).toBe('REQUEST_CHANGES');
  });

  it("a person's point (no known severity) does not hold the approval", async () => {
    const pr = await makePr();
    liveHead = H1;
    liveReviewList = [];
    const t = await thread(pr, 'Could this be null?');
    const id = await run(pr, H1, [], 'APPROVE', 'auto', { threadAssessments: [judged(t)] });
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(await rec(id)).toMatchObject({ verdict: { submitted: 'APPROVE' } });
  });

  it('an approval withdrawn by an earlier warning says so in the message', async () => {
    const { pr } = await approvedPr();
    const t = await thread(pr, limnRoot('Warning'));
    const b = await run(pr, H2, [], 'APPROVE', 'auto', { threadAssessments: [judged(t)] });
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, deps());
    expect(dismissReview.mock.calls[0]![5]).toBe('Ensemble withdrew its approval: 1 warning found at 91482c8.');
  });
});
