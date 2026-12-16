// AUTO-POSTING A PR REVIEW, over the REAL core client and a FAKE GitHub (nothing reaches GitHub —
// `ctx.review.postReview` / `postFinding` and the live-PR read are recorded stubs). What is pinned:
//
//   1. OFF ⇒ nothing posted and nothing recorded; a MANUAL run is never auto-posted — unless the
//      reader started it with "Review and post" (posted under the same rules, switch or no switch).
//   2. WHICH PRs: scope 'mine' posts on your own PR and on one you are (or were — request history)
//      asked to review, and skips someone else's; scope 'all' posts there; merged, closed, draft and
//      bot-authored PRs are never posted on (synced AND live).
//   3. WHICH KINDS: blockers, warnings AND questions in ONE review, event COMMENT (the seam anchors
//      each question inline, else falls back); nits off by default; praise never; an ignored (not
//      included) finding never.
//   4. NEVER TWICE: a finding posted by an earlier run — linked by `prior_finding_id` or matching by
//      path + title — is not posted again; nothing new ⇒ no GitHub call, and when the dedupe alone
//      emptied it the skip says 'already_posted' with the ids; a run is claimed once. An earlier
//      run cut off mid-post counts as possibly posted.
//   7. 'mine' also covers a PR the reader reviewed or commented on.
//   8. AUTO VERDICT (stricter than Claude): any blocker ⇒ REQUEST_CHANGES, APPROVE only with
//      Claude's approval and no blocker/warning; sent only off the reader's own PR and over no
//      standing APPROVED / CHANGES_REQUESTED of theirs, read LIVE.
//   5. FAILURES are recorded (failed / partial + the error), never retried; after a 201 the
//      findings are stamped `posted_auto`, the review settles, and the wire says "auto".
//   6. The posted bodies end with the footer and carry the marker `isLimnPostedComment` reads, so
//      our own comments never re-trigger an auto review.
//
//   pnpm --filter @pierre-review/backend test claude-review/auto-post
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_POST_DEFAULT_KINDS, AUTO_POST_FOOTER, autoPostFooter, hasAutoPostFooter, type ClaudeFindingSeverity } from '@pierre-review/shared';
import type { AgentContext } from '../agent-context.js';

const DB_PATH = `${process.env.LIMN_TEST_RUN_DIR ?? '/tmp'}/pierre-claude-auto-post.sqlite`;
process.env.DATABASE_URL = DB_PATH;
process.env.DISABLE_SCHEDULER = 'true';

/* eslint-disable @typescript-eslint/no-explicit-any */
let db: any;
let schema: any;
let closeDb: (() => Promise<void> | void) | undefined;
let ctx: AgentContext;
let ap: typeof import('./auto-post.js');
let persist: typeof import('./persist.js');
let settings: typeof import('./auto-settings.js');
let wsId = 0;
let repoId = 0;
const users: Record<string, number> = {};
let prSeq = 0;

const postReview = vi.fn();
const postFinding = vi.fn();
const settle = vi.fn(async () => ({ visible: true }));
let live: { headSha: string; state: 'open' | 'closed'; draft: boolean; merged: boolean } | null = null;
let liveReviewList: Array<{ login: string | null; state: string }> | Error = [];
const liveReviews = vi.fn(async () => {
  if (liveReviewList instanceof Error) throw liveReviewList;
  return liveReviewList;
});
const deps = () => ({
  ...ap.defaultAutoPostDeps,
  // Low impact: auto-approvable by default, so the other gates decide. The impact tests pass their own level.
  impactLevel: vi.fn(async (): Promise<'high' | 'medium' | 'low' | null> => 'low'),
  livePr: vi.fn(async () => live ?? { headSha: 'HEAD', state: 'open' as const, draft: false, merged: false }),
  liveReviews,
  settle,
});

async function makePr(o: { author: string; state?: 'open' | 'merged' | 'closed'; draft?: boolean } = { author: 'me' }): Promise<number> {
  prSeq += 1;
  const [p] = await db
    .insert(schema.pullRequests)
    .values({
      githubNodeId: `PR_${prSeq}`,
      accountId: 1,
      repoId,
      number: prSeq,
      title: `pr ${prSeq}`,
      state: o.state ?? 'open',
      isDraft: o.draft ?? false,
      headSha: 'HEAD',
      authorId: users[o.author],
      openedAt: new Date(),
      updatedAt: new Date(),
    })
    .returning()
    .execute();
  return p.id;
}

interface F {
  severity: ClaudeFindingSeverity;
  title: string;
  path?: string;
  included?: boolean;
  priorFindingId?: number | null;
}
async function run(
  prId: number,
  findings: F[],
  // 'pressed' = a MANUAL run started with "Review and post" (`post_on_finish`).
  trigger: 'auto' | 'manual' | 'pressed' = 'auto',
  verdict: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES' = 'COMMENT',
  followUp: any = null,
): Promise<number> {
  const id = await persist.insertQueuedReview(
    ctx, prId, 'HEAD', 'claude-opus-5-5' as any, 1, [], trigger === 'pressed' ? 'manual' : trigger,
    undefined, false, null, null, trigger === 'pressed',
  );
  await persist.saveReviewSuccess(ctx, id, {
    scope: 'diff_only',
    summary: 'Two problems in the parser.\n\n- a null check\n- a race',
    verdict,
    costUsd: null,
    inputTokens: null,
    outputTokens: null,
    numTurns: 1,
    excludedFiles: [],
    ...(followUp ? { followUp } : {}),
    findings: findings.map((f, i) => ({
      path: f.path ?? 'src/a.ts',
      line: 10 + i,
      side: 'RIGHT' as const,
      severity: f.severity,
      title: f.title,
      body: `${f.title} — body`,
      suggestion: null,
      diffHunk: null,
      anchored: true,
      fileInDiff: true,
      included: f.included,
      priorFindingId: f.priorFindingId ?? null,
    })),
  });
  return id;
}

const findingsOf = async (reviewId: number) =>
  (await db.select().from(schema.claudeReviewFindings).where((await import('drizzle-orm')).eq(schema.claudeReviewFindings.reviewId, reviewId)).execute()) as any[];

/** Answer every postReview with a GitHub review that took every finding inline. */
function githubTakesAll(): void {
  postReview.mockImplementation(async (a: any) => ({
    postedReviewId: 'R1',
    inlineFindingIds: a.includedFindings.map((f: any) => f.id),
    prComments: [],
    commentCount: a.includedFindings.length,
    prCommentCount: 0,
  }));
  let n = 0;
  postFinding.mockImplementation(async () => ({ commentId: `C${(n += 1)}`, postedCommentKind: 'pr_comment' }));
}

async function setPost(on: boolean, extra: Record<string, unknown> = {}): Promise<void> {
  await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoPost: { enabled: on, ...extra } as any });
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
  for (const login of ['me', 'alice', 'renovate[bot]']) {
    const [u] = await db
      .insert(schema.users)
      .values({ githubLogin: login, githubNodeId: `U_${login}`, isBot: login.endsWith('[bot]') })
      .returning()
      .execute();
    users[login] = u.id;
  }
  const [r] = await db.insert(schema.repos).values({ accountId: 1, owner: 'acme', name: 'api', githubNodeId: 'R_api' }).returning().execute();
  repoId = r.id;
  wsId = await q.ensureDefaultWorkspace(1);
  await q.ensureRepoMemberships(1);
  ap = await import('./auto-post.js');
  persist = await import('./persist.js');
  settings = await import('./auto-settings.js');
  ctx = {
    db,
    schema,
    runTransaction: client.runTransaction,
    recordAiUsage: async () => {},
    accountIdOf: () => 1,
    review: { postReview, postFinding },
    log: { info: () => {}, warn: () => {}, error: () => {} },
  } as any as AgentContext;
});

afterAll(async () => {
  await closeDb?.();
  for (const x of ['', '-shm', '-wal']) rmSync(DB_PATH + x, { force: true });
});

beforeEach(async () => {
  postReview.mockReset();
  postFinding.mockReset();
  settle.mockClear();
  live = null;
  liveReviewList = [];
  liveReviews.mockClear();
  githubTakesAll();
  // "Resolve my Limn threads when addressed" (ON by default) is switched on only by the tests of it.
  await setPost(true, { scope: 'mine', kinds: { ...AUTO_POST_DEFAULT_KINDS }, resolveOwnPrs: false });
});

describe('the pure rules', () => {
  const base = { state: 'open' as const, isDraft: false, authorIsBot: false, authorIsMe: false, requestedOfMe: false };
  it('eligibility: open, not draft, not a bot, and yours under "mine"', () => {
    expect(ap.autoPostEligibility({ ...base, authorIsMe: true }, 'mine')).toBeNull();
    expect(ap.autoPostEligibility({ ...base, requestedOfMe: true }, 'mine')).toBeNull();
    expect(ap.autoPostEligibility(base, 'mine')).toBe('not_yours');
    expect(ap.autoPostEligibility(base, 'all')).toBeNull();
    expect(ap.autoPostEligibility({ ...base, state: 'merged', authorIsMe: true }, 'all')).toBe('not_open');
    expect(ap.autoPostEligibility({ ...base, state: 'closed' }, 'all')).toBe('not_open');
    expect(ap.autoPostEligibility({ ...base, isDraft: true }, 'all')).toBe('draft');
    expect(ap.autoPostEligibility({ ...base, authorIsBot: true }, 'all')).toBe('bot_author');
  });
  it("eligibility: under 'mine', a PR whose author's own Limn review is at the head is the reader's to answer", () => {
    expect(ap.autoPostEligibility({ ...base, authorLimnAtHead: true }, 'mine')).toBeNull();
    expect(ap.autoPostEligibility({ ...base, authorLimnAtHead: true, isDraft: true }, 'mine')).toBe('draft');
  });
  it("eligibility: under 'mine', a head that moved past teammates' Limn reviews with no verdict is the reader's to answer", () => {
    expect(ap.autoPostEligibility({ ...base, limnMovedNoVerdict: true }, 'mine')).toBeNull();
    expect(ap.autoPostEligibility({ ...base, limnMovedNoVerdict: true, authorIsBot: true }, 'mine')).toBe('bot_author');
  });
  it("the author's own-PR verdict (ov=) follows the auto-verdict switch and the impact gate", () => {
    const allowed = { high: false, medium: true, low: true };
    // "Approve or request changes for me" off: `wanted` is null, so nothing rides the marker.
    expect(ap.ownPrVerdictOf(null, { level: 'low', allowed })).toBeNull();
    expect(ap.ownPrVerdictOf('COMMENT', null)).toBeNull();
    expect(ap.ownPrVerdictOf('REQUEST_CHANGES', null)).toBe('REQUEST_CHANGES');
    expect(ap.ownPrVerdictOf('APPROVE', { level: 'low', allowed })).toBe('APPROVE');
    expect(ap.ownPrVerdictOf('APPROVE', { level: 'high', allowed })).toBeNull();
    // Unknown impact is judged as high.
    expect(ap.ownPrVerdictOf('APPROVE', { level: 'unknown', allowed })).toBeNull();
    expect(ap.ownPrVerdictOf('APPROVE', null)).toBeNull();
  });
  it('kinds: praise is never a kind', () => {
    expect(ap.kindOfSeverity('praise')).toBeNull();
    expect(ap.kindOfSeverity('question')).toBe('questions');
  });
  it('the body leads with the summary sentence, then the footer', () => {
    expect(ap.autoReviewBody('One sentence.\n\n- a\n- b', 2)).toBe(`One sentence.\n\n${AUTO_POST_FOOTER}`);
    expect(ap.autoReviewBody('- only bullets', 3)).toBe(`3 comments from Claude.\n\n${AUTO_POST_FOOTER}`);
  });
  it('a long first paragraph is posted whole, never cut mid-sentence', () => {
    const para = `${'Switching the resync to join by parentFeatureId lines up with the template path. '.repeat(8)}However, the shared lookup now also applies to trees.`;
    expect(para.length).toBeGreaterThan(400);
    expect(ap.autoReviewBodyLead(para, 2)).toBe(para);
    // Past the ceiling: cut at the last sentence end that fits.
    expect(ap.clipAtSentence('One. Two words here. Three', 22)).toBe('One. Two words here.');
    // No sentence end in range: cut at a space, marked.
    expect(ap.clipAtSentence('alpha beta gamma delta', 12)).toBe('alpha beta…');
  });
  it('a run Codex made names Codex in the posted body and the lift; Claude’s words are unchanged', () => {
    expect(ap.autoReviewBodyLead('- only bullets', 0)).toBe('Reviewed by Claude.');
    expect(ap.autoReviewBodyLead('- only bullets', 0, 'Codex')).toBe('Reviewed by Codex.');
    expect(ap.autoReviewBodyLead('- only bullets', 1, 'Codex')).toBe('One comment from Codex.');
    expect(ap.autoReviewBody('- only bullets', 3, 'Codex')).toBe(
      '3 comments from Codex.\n\n_Posted automatically by Ensemble’s Codex review._',
    );
    expect(autoPostFooter('Claude')).toBe(AUTO_POST_FOOTER);
    expect(autoPostFooter()).toBe(AUTO_POST_FOOTER);
    // Either provider's footer reads as an automatic post.
    expect(hasAutoPostFooter(ap.autoReviewBody('x', 1, 'Codex'))).toBe(true);
    expect(hasAutoPostFooter(ap.autoReviewBody('x', 1))).toBe(true);
    expect(hasAutoPostFooter('a person wrote this')).toBe(false);
    expect(ap.liftBlockMessage()).toBe(ap.LIFT_BLOCK_MESSAGE);
    expect(ap.liftBlockMessage('Codex')).toBe("Codex's blocking findings are fixed.");
  });
});

describe('off, manual, and which PRs', () => {
  it('OFF: nothing is posted and nothing is recorded', async () => {
    await setPost(false);
    const pr = await makePr({ author: 'me' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Null deref' }]);
    expect((await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps())).kind).toBe('off');
    expect(postReview).not.toHaveBeenCalled();
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.autoPost).toBeNull();
  });

  it('a MANUAL run is never auto-posted', async () => {
    const pr = await makePr({ author: 'me' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Null deref' }], 'manual');
    expect((await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps())).kind).toBe('off');
    expect(postReview).not.toHaveBeenCalled();
  });

  it("'mine': your own PR posts; someone else's is skipped unless you are or were asked", async () => {
    const own = await makePr({ author: 'me' });
    const ownRun = await run(own, [{ severity: 'blocker', title: 'Own bug' }]);
    expect((await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: own, reviewId: ownRun }, deps())).kind).toBe('done');

    const theirs = await makePr({ author: 'alice' });
    const theirsRun = await run(theirs, [{ severity: 'blocker', title: 'Their bug' }]);
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: theirs, reviewId: theirsRun }, deps())).toEqual({
      kind: 'skipped',
      reason: 'not_yours',
    });

    const asked = await makePr({ author: 'alice' });
    await db.insert(schema.reviewRequests).values({ prId: asked, userId: users.me }).execute();
    const askedRun = await run(asked, [{ severity: 'blocker', title: 'Asked bug' }]);
    expect((await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: asked, reviewId: askedRun }, deps())).kind).toBe('done');

    // GitHub dropped the request once a review landed: the HISTORY still makes it yours.
    const wasAsked = await makePr({ author: 'alice' });
    await db
      .insert(schema.reviewRequestEvents)
      .values({ prId: wasAsked, githubNodeId: `RRE_${wasAsked}`, kind: 'requested', occurredAt: new Date(), reviewerKind: 'user', reviewerUserId: users.me })
      .execute();
    const wasRun = await run(wasAsked, [{ severity: 'blocker', title: 'History bug' }]);
    expect((await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: wasAsked, reviewId: wasRun }, deps())).kind).toBe('done');
    expect(postReview).toHaveBeenCalledTimes(3);
  });

  it("'all' posts on anyone's human PR", async () => {
    await setPost(true, { scope: 'all' });
    const pr = await makePr({ author: 'alice' });
    const id = await run(pr, [{ severity: 'warning', title: 'Slow loop' }]);
    expect((await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps())).kind).toBe('done');
  });

  it('never on merged, closed, draft or bot-authored PRs — synced or live', async () => {
    await setPost(true, { scope: 'all' });
    const cases: Array<[Parameters<typeof makePr>[0], string]> = [
      [{ author: 'me', state: 'merged' }, 'not_open'],
      [{ author: 'me', state: 'closed' }, 'not_open'],
      [{ author: 'me', draft: true }, 'draft'],
      [{ author: 'renovate[bot]' }, 'bot_author'],
    ];
    for (const [o, reason] of cases) {
      const pr = await makePr(o);
      const id = await run(pr, [{ severity: 'blocker', title: 'x' }]);
      expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps())).toEqual({ kind: 'skipped', reason });
    }
    // Synced open, but GitHub says it merged / went back to draft.
    for (const [l, reason] of [
      [{ headSha: 'HEAD', state: 'closed', draft: false, merged: true }, 'not_open'],
      [{ headSha: 'HEAD', state: 'open', draft: true, merged: false }, 'draft'],
    ] as const) {
      live = { ...l };
      const pr = await makePr({ author: 'me' });
      const id = await run(pr, [{ severity: 'blocker', title: 'y' }]);
      expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps())).toEqual({ kind: 'skipped', reason });
    }
    expect(postReview).not.toHaveBeenCalled();
    expect(postFinding).not.toHaveBeenCalled();
  });
});

// "REVIEW AND POST": a MANUAL run the reader started with the split button's post choice posts under
// the same rules (one review, the workspace's kinds and verdict rules, the claim) — the press is the
// consent, so the switch need not be on and the scope does not apply. "Review only" never posts.
describe('a manual "Review and post" run', () => {
  it('posts ONCE through the claim, with the switch OFF and on a PR outside the scope', async () => {
    // The auto verdict is ON by default; switched off here so the review only comments.
    await setPost(false, { scope: 'mine', autoVerdict: false });
    const pr = await makePr({ author: 'alice' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Null deref' }, { severity: 'nit', title: 'Name' }], 'pressed');
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.postOnFinish).toBe(true);
    const out = await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(out.kind).toBe('done');
    expect(postReview).toHaveBeenCalledTimes(1);
    const sent = postReview.mock.calls[0]![0];
    expect(sent.verdict).toBe('COMMENT');
    // The workspace's kinds: nits stay off.
    expect(sent.includedFindings.map((f: any) => f.severity)).toEqual(['blocker']);
    // How it ran, in the hidden marker: a manual run.
    expect(sent.limnMeta).toMatchObject({ run: 'manual' });
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.autoPost?.status).toBe('posted');
    // NEVER TWICE: the record is claimed.
    expect((await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps())).kind).toBe('already_claimed');
    expect(postReview).toHaveBeenCalledTimes(1);
  });

  it("follows the workspace's verdict rules: REQUEST_CHANGES on a blocker with the auto verdict on", async () => {
    await setPost(false, { scope: 'mine', autoVerdict: true });
    const pr = await makePr({ author: 'alice' });
    try {
      const id = await run(pr, [{ severity: 'blocker', title: 'Race' }], 'pressed', 'REQUEST_CHANGES');
      await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
      expect(postReview.mock.calls[0]![0].verdict).toBe('REQUEST_CHANGES');
    } finally {
      await setPost(true, { autoVerdict: false });
    }
  });

  it('still never posts on a draft or closed PR', async () => {
    for (const [o, reason] of [
      [{ author: 'alice', draft: true }, 'draft'],
      [{ author: 'alice', state: 'closed' }, 'not_open'],
    ] as const) {
      const pr = await makePr(o);
      const id = await run(pr, [{ severity: 'blocker', title: 'x' }], 'pressed');
      expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps())).toEqual({ kind: 'skipped', reason });
    }
    expect(postReview).not.toHaveBeenCalled();
  });

  it('"Review only" never posts, with the switch on or off', async () => {
    for (const on of [true, false]) {
      await setPost(on, { scope: 'all' });
      const pr = await makePr({ author: 'me' });
      const id = await run(pr, [{ severity: 'blocker', title: 'Kept' }], 'manual');
      expect((await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps())).kind).toBe('off');
      expect((await persist.getClaudeReviewById(ctx, id, 1))?.autoPost).toBeNull();
    }
    expect(postReview).not.toHaveBeenCalled();
  });

  it('only a manual run is stored as "Review and post"', async () => {
    const pr = await makePr({ author: 'me' });
    const id = await persist.insertQueuedReview(ctx, pr, 'HEAD', 'claude-opus-5-5' as any, 1, [], 'auto', undefined, false, null, null, true);
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.postOnFinish).toBeUndefined();
  });
});

describe('kinds, the one review, and what gets stamped', () => {
  it('blockers, warnings and questions in ONE COMMENT review; nits/praise/ignored never', async () => {
    const pr = await makePr({ author: 'me' });
    const id = await run(pr, [
      { severity: 'blocker', title: 'Null deref' },
      { severity: 'warning', title: 'Slow loop' },
      { severity: 'nit', title: 'Rename x' },
      { severity: 'praise', title: 'Nice' },
      { severity: 'question', title: 'Why retry twice?' },
      { severity: 'question', title: 'Is this async?' },
      { severity: 'blocker', title: 'Ignored one', included: false },
    ]);
    const out = await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(out.kind).toBe('done');
    expect(postReview).toHaveBeenCalledTimes(1);
    const args = postReview.mock.calls[0]![0];
    expect(args.verdict).toBe('COMMENT');
    expect(args.dryRun).toBe(false);
    expect(args.body).toBe(`Two problems in the parser.\n\n${AUTO_POST_FOOTER}`);
    expect(args.includedFindings.map((f: any) => f.body)).toEqual([
      'Null deref — body',
      'Slow loop — body',
      'Why retry twice? — body',
      'Is this async? — body',
    ]);
    expect(args.includedFindings.every((f: any) => f.footer === AUTO_POST_FOOTER)).toBe(true);
    // Questions keep their anchor: the seam puts them inline.
    expect(args.includedFindings.find((f: any) => f.body.startsWith('Why'))).toMatchObject({ anchored: true, line: 14 });
    expect(postFinding).not.toHaveBeenCalled();

    const review = (await persist.getClaudeReviewById(ctx, id, 1))!;
    expect(review.autoPost).toMatchObject({ status: 'posted', error: null, postedCount: 4 });
    const posted = review.findings.filter((f) => f.postedAt != null).map((f) => f.title).sort();
    expect(posted).toEqual(['Is this async?', 'Null deref', 'Slow loop', 'Why retry twice?']);
    expect(review.findings.filter((f) => f.postedAt != null).every((f) => f.postedAuto === true)).toBe(true);
    expect(review.findings.filter((f) => f.postedAt == null).every((f) => f.postedAuto === false)).toBe(true);
    expect(review.postedReviewId).toBe('R1');
    expect(settle).toHaveBeenCalledWith(expect.objectContaining({ accountId: 1, prId: pr }));
  });

  it('nits post once switched on; questions stay off when switched off', async () => {
    await setPost(true, { kinds: { nits: true, questions: false } });
    const pr = await makePr({ author: 'me' });
    const id = await run(pr, [
      { severity: 'nit', title: 'Rename x' },
      { severity: 'question', title: 'Why?' },
    ]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(postReview.mock.calls[0]![0].includedFindings.map((f: any) => f.body)).toEqual(['Rename x — body']);
    expect(postFinding).not.toHaveBeenCalled();
  });

  it('only questions ⇒ one COMMENT review carrying them', async () => {
    const pr = await makePr({ author: 'me' });
    const id = await run(pr, [{ severity: 'question', title: 'Why?' }]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(postReview).toHaveBeenCalledTimes(1);
    expect(postReview.mock.calls[0]![0].verdict).toBe('COMMENT');
    expect(postReview.mock.calls[0]![0].includedFindings.map((f: any) => f.body)).toEqual(['Why? — body']);
    expect(postFinding).not.toHaveBeenCalled();
  });
});

describe('never twice', () => {
  it('a run is claimed once: a second call posts nothing', async () => {
    const pr = await makePr({ author: 'me' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Null deref' }]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect((await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps())).kind).toBe('already_claimed');
    expect(postReview).toHaveBeenCalledTimes(1);
  });

  it('an earlier run’s posted finding is not re-posted — by link or by fingerprint — and nothing new ⇒ no call', async () => {
    const pr = await makePr({ author: 'me' });
    const first = await run(pr, [
      { severity: 'blocker', title: 'Null deref in parse' },
      { severity: 'question', title: 'Why retry twice?' },
    ]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: first }, deps());
    const [blocker, question] = await findingsOf(first);
    postReview.mockClear();
    postFinding.mockClear();
    // A later (moved-head) run re-raises both: one linked, one only by its title.
    const second = await run(pr, [
      { severity: 'blocker', title: 'Null deref in parse', priorFindingId: blocker.id },
      { severity: 'question', title: 'Why do we retry twice?' },
      { severity: 'warning', title: 'A brand new problem' },
    ]);
    expect(question.postedAt).not.toBeNull();
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: second }, deps());
    expect(postReview.mock.calls[0]![0].includedFindings.map((f: any) => f.body)).toEqual(['A brand new problem — body']);
    expect(postFinding).not.toHaveBeenCalled();

    postReview.mockClear();
    const third = await run(pr, [{ severity: 'blocker', title: 'Null deref in parse' }]);
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: third }, deps())).toEqual({
      kind: 'skipped',
      reason: 'already_posted',
    });
    expect(postReview).not.toHaveBeenCalled();
    const [thirdFinding] = await findingsOf(third);
    const rec = (await db.select().from(schema.claudeReviews).where((await import('drizzle-orm')).eq(schema.claudeReviews.id, third)).execute())[0].autoPost;
    expect(rec).toMatchObject({ status: 'skipped', reason: 'already_posted', alreadyPostedFindingIds: [thirdFinding.id] });
    expect((await persist.getClaudeReviewById(ctx, third, 1))?.autoPost).toMatchObject({ reason: 'already_posted', alreadyPostedCount: 1 });

    // The server's own left-out re-raise (`included: false` + a prior: the comment is already on
    // this commit) is a dedupe too — 'already_posted' with its id, never 'nothing_new'.
    const sameCommit = await run(pr, [{ severity: 'blocker', title: 'Null deref in parse', included: false, priorFindingId: blocker.id }]);
    const [left] = await findingsOf(sameCommit);
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: sameCommit }, deps())).toEqual({
      kind: 'skipped',
      reason: 'already_posted',
    });
    const rec2 = (await db.select().from(schema.claudeReviews).where((await import('drizzle-orm')).eq(schema.claudeReviews.id, sameCommit)).execute())[0].autoPost;
    expect(rec2).toMatchObject({ reason: 'already_posted', alreadyPostedFindingIds: [left.id] });

    // Truly nothing to post (only a nit, nits off) stays 'nothing_new'.
    const fourth = await run(pr, [{ severity: 'nit', title: 'Rename' }]);
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: fourth }, deps())).toEqual({
      kind: 'skipped',
      reason: 'nothing_new',
    });
  });

  it('a finding a PERSON posted earlier is not auto-posted again either', async () => {
    const pr = await makePr({ author: 'me' });
    const first = await run(pr, [{ severity: 'warning', title: 'Leaks a handle' }], 'manual');
    const [f] = await findingsOf(first);
    await persist.markFindingPosted(ctx, f.id, 'GH9', 'inline');
    const second = await run(pr, [{ severity: 'warning', title: 'Leaks a handle', priorFindingId: f.id }]);
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: second }, deps())).toEqual({
      kind: 'skipped',
      reason: 'already_posted',
    });
    expect(postReview).not.toHaveBeenCalled();
  });

  it('an earlier run cut off mid-post counts as possibly posted (never retried)', async () => {
    const pr = await makePr({ author: 'me' });
    const first = await run(pr, [{ severity: 'blocker', title: 'Half posted' }]);
    const [f] = await findingsOf(first);
    await db
      .update(schema.claudeReviews)
      .set({ autoPost: { status: 'posting', at: new Date().toISOString(), reason: null, error: null, findingIds: [f.id], postedFindingIds: [], githubReviewId: null } })
      .where((await import('drizzle-orm')).eq(schema.claudeReviews.id, first))
      .execute();
    const second = await run(pr, [{ severity: 'blocker', title: 'Half posted' }]);
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: second }, deps())).toEqual({
      kind: 'skipped',
      reason: 'already_posted',
    });
    // …and the manual Post buttons wait while it is fresh.
    expect(await ap.isAutoPostingNow(ctx, first)).toBe(true);
    expect(await ap.isAutoPostingNow(ctx, first, Date.now() + ap.AUTO_POST_LOCK_MS + 1)).toBe(false);
  });
});

describe('failures are recorded, never retried', () => {
  it('a GitHub error ⇒ failed + the error; nothing stamped; a second call does not retry', async () => {
    postReview.mockImplementation(async () => {
      throw new Error('GitHub REST POST -> 422: Unprocessable');
    });
    const pr = await makePr({ author: 'me' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Null deref' }]);
    const out = await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(out).toMatchObject({ kind: 'done', record: { status: 'failed', error: 'GitHub REST POST -> 422: Unprocessable' } });
    const review = (await persist.getClaudeReviewById(ctx, id, 1))!;
    expect(review.autoPost).toMatchObject({ status: 'failed', postedCount: 0 });
    expect(review.findings.every((f) => f.postedAt == null)).toBe(true);
    expect(settle).not.toHaveBeenCalled();
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(postReview).toHaveBeenCalledTimes(1);
  });

  it('the review lands but a question does not ⇒ partial; the landed part stays stamped', async () => {
    // The seam's PR-level fallback is best-effort: a comment it could not post is simply absent.
    postReview.mockImplementation(async (a: any) => ({
      postedReviewId: 'R1',
      inlineFindingIds: a.includedFindings.filter((f: any) => !f.body.startsWith('Why')).map((f: any) => f.id),
      prComments: [],
      commentCount: 1,
      prCommentCount: 0,
    }));
    const pr = await makePr({ author: 'me' });
    const id = await run(pr, [
      { severity: 'blocker', title: 'Null deref' },
      { severity: 'question', title: 'Why?' },
    ]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    const review = (await persist.getClaudeReviewById(ctx, id, 1))!;
    expect(review.autoPost).toMatchObject({ status: 'partial', error: 'Some comments could not be posted.', postedCount: 1 });
    expect(review.findings.find((f) => f.title === 'Null deref')?.postedAuto).toBe(true);
    expect(review.findings.find((f) => f.title === 'Why?')?.postedAt).toBeNull();
  });

  it('a head that moved since the review ⇒ failed, nothing posted', async () => {
    live = { headSha: 'NEWER', state: 'open', draft: false, merged: false };
    const pr = await makePr({ author: 'me' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Null deref' }]);
    const out = await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(out).toMatchObject({ kind: 'done', record: { status: 'failed', error: 'The PR changed since this review.' } });
    expect(postReview).not.toHaveBeenCalled();
  });
});

describe('our own bodies are recognised as ours', () => {
  it('footer + marker on inline and PR-level bodies; isLimnPostedComment says ours only for our login', async () => {
    const { findingCommentBody, prLevelFindingBody, FINDING_COMMENT_MARKER, THREAD_REPLY_NOTE } = await import('../post-review.js');
    const { isLimnPostedComment } = await import('../../db/review-threads-for-review.js');
    const inline = findingCommentBody({ body: 'b', editedBody: null, suggestion: 'x()' }, { footer: AUTO_POST_FOOTER });
    const question = prLevelFindingBody(
      { path: 'src/a.ts', line: 3, body: 'Why?', editedBody: null, suggestion: null },
      { outsideDiffNote: false, footer: AUTO_POST_FOOTER },
    );
    // The inline comment opens a thread, so the reply note sits between the footer and the marker.
    expect(inline.endsWith(`${AUTO_POST_FOOTER}\n\n${THREAD_REPLY_NOTE}\n\n${FINDING_COMMENT_MARKER}`)).toBe(true);
    expect(question.endsWith(`${AUTO_POST_FOOTER}\n\n${FINDING_COMMENT_MARKER}`)).toBe(true);
    for (const body of [inline, question]) {
      expect(isLimnPostedComment({ body, databaseId: '1', authorLogin: 'Me' }, undefined, 'me')).toBe(true);
      expect(isLimnPostedComment({ body, databaseId: '1', authorLogin: 'alice' }, undefined, 'me')).toBe(false);
    }
    expect(question).not.toContain('isn’t part of this PR’s diff');
  });

  it('an auto-posted comment never counts as a new comment for an auto re-review', async () => {
    const { newestReviewCommentAt } = await import('../../db/review-threads-for-review.js');
    const { findingCommentBody } = await import('../post-review.js');
    const pr = await makePr({ author: 'alice' });
    const [th] = await db
      .insert(schema.reviewThreads)
      .values({ prId: pr, githubNodeId: `RT_${pr}`, path: 'src/a.ts', isResolved: false, derivedState: 'untouched', createdAt: new Date() })
      .returning()
      .execute();
    await db
      .insert(schema.reviewComments)
      .values({
        prId: pr,
        threadId: th.id,
        githubNodeId: `RC_${pr}`,
        databaseId: '77',
        authorId: users.me,
        body: findingCommentBody({ body: 'b', editedBody: null, suggestion: null }, { footer: AUTO_POST_FOOTER }),
        createdAt: new Date(),
      })
      .execute();
    expect((await newestReviewCommentAt(1, [pr], new Date(0))).has(pr)).toBe(false);
    // Not vacuous: a teammate's reply in the same thread DOES count.
    await db
      .insert(schema.reviewComments)
      .values({ prId: pr, threadId: th.id, githubNodeId: `RC2_${pr}`, databaseId: '78', authorId: users.alice, body: 'Fixed?', createdAt: new Date() })
      .execute();
    expect((await newestReviewCommentAt(1, [pr], new Date(0))).has(pr)).toBe(true);
  });
});

describe("'mine' also counts a PR you reviewed or commented on", () => {
  it('pure: participation makes it yours', () => {
    const base = { state: 'open' as const, isDraft: false, authorIsBot: false, authorIsMe: false, requestedOfMe: false };
    expect(ap.autoPostEligibility({ ...base, participatedByMe: true }, 'mine')).toBeNull();
    expect(ap.autoPostEligibility({ ...base, participatedByMe: false }, 'mine')).toBe('not_yours');
  });

  it('a review, a review comment or a PR comment by you each count; a teammate’s does not', async () => {
    const make = async () => {
      const pr = await makePr({ author: 'alice' });
      return { pr, id: await run(pr, [{ severity: 'blocker', title: `Bug ${pr}` }]) };
    };
    // A teammate's comment does not make it yours.
    const other = await make();
    await db.insert(schema.prComments).values({ prId: other.pr, githubNodeId: `IC_o${other.pr}`, authorId: users.alice, body: 'hi', createdAt: new Date() }).execute();
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: other.pr, reviewId: other.id }, deps())).toEqual({ kind: 'skipped', reason: 'not_yours' });

    const reviewed = await make();
    await db
      .insert(schema.reviews)
      .values({ prId: reviewed.pr, githubNodeId: `RV_${reviewed.pr}`, authorId: users.me, state: 'commented', submittedAt: new Date() })
      .execute();
    const commented = await make();
    await db.insert(schema.prComments).values({ prId: commented.pr, githubNodeId: `IC_${commented.pr}`, authorId: users.me, body: 'hm', createdAt: new Date() }).execute();
    const threaded = await make();
    const [th] = await db
      .insert(schema.reviewThreads)
      .values({ prId: threaded.pr, githubNodeId: `RT_m${threaded.pr}`, path: 'src/a.ts', isResolved: false, derivedState: 'untouched', createdAt: new Date() })
      .returning()
      .execute();
    await db
      .insert(schema.reviewComments)
      .values({ prId: threaded.pr, threadId: th.id, githubNodeId: `RC_m${threaded.pr}`, authorId: users.me, body: 'why?', createdAt: new Date() })
      .execute();
    for (const x of [reviewed, commented, threaded]) {
      expect((await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: x.pr, reviewId: x.id }, deps())).kind).toBe('done');
    }
    expect(postReview).toHaveBeenCalledTimes(3);
  });
});

describe('auto verdict', () => {
  const f = (severity: ClaudeFindingSeverity, o: { included?: boolean; story?: boolean } = {}) => ({
    severity,
    included: o.included ?? true,
    story: o.story ? { index: 0, ref: 'AC1' } : null,
  });

  it('is stricter than Claude: blocker ⇒ REQUEST_CHANGES; APPROVE only with no blocker or warning', () => {
    expect(ap.autoVerdictFor('APPROVE', [])).toBe('APPROVE');
    expect(ap.autoVerdictFor('APPROVE', [f('nit'), f('question')])).toBe('APPROVE');
    expect(ap.autoVerdictFor('APPROVE', [f('warning')])).toBe('COMMENT');
    expect(ap.autoVerdictFor('APPROVE', [f('blocker')])).toBe('REQUEST_CHANGES');
    expect(ap.autoVerdictFor('COMMENT', [f('blocker')])).toBe('REQUEST_CHANGES');
    expect(ap.autoVerdictFor('COMMENT', [])).toBe('COMMENT');
    expect(ap.autoVerdictFor('REQUEST_CHANGES', [f('warning')])).toBe('COMMENT');
    expect(ap.autoVerdictFor(null, [])).toBe('COMMENT');
    // Ignored and story findings do not count.
    expect(ap.autoVerdictFor('APPROVE', [f('blocker', { included: false }), f('warning', { story: true })])).toBe('APPROVE');
    // …but the server's own left-out RE-RAISE (`included: false` with a prior, never posted) is an
    // open issue, not an ignore: it still counts.
    expect(ap.autoVerdictFor('APPROVE', [{ ...f('blocker', { included: false }), postedAt: null, priorFindingId: 7 }])).toBe('REQUEST_CHANGES');
  });

  it('the gate: own PR and a standing verdict hold it to COMMENT; unreadable never guesses', () => {
    expect(ap.verdictGate('APPROVE', { authorIsMe: true, ownLatest: 'none' })).toEqual({ wanted: 'APPROVE', submitted: 'COMMENT', heldReason: 'own_pr' });
    expect(ap.verdictGate('APPROVE', { authorIsMe: false, ownLatest: 'none' })).toEqual({ wanted: 'APPROVE', submitted: 'APPROVE', heldReason: null });
    for (const s of ['APPROVED', 'CHANGES_REQUESTED'] as const) {
      expect(ap.verdictGate('APPROVE', { authorIsMe: false, ownLatest: s })).toEqual({ wanted: 'APPROVE', submitted: 'COMMENT', heldReason: 'prior_review' });
      expect(ap.verdictGate('REQUEST_CHANGES', { authorIsMe: false, ownLatest: s }).heldReason).toBe('prior_review');
    }
    expect(ap.verdictGate('APPROVE', { authorIsMe: false, ownLatest: 'unreadable' }).heldReason).toBe('reviews_unreadable');
    // Limn's OWN automatic request for changes is not the reader's: an APPROVE goes over it, a second
    // request for changes is held.
    expect(ap.verdictGate('APPROVE', { authorIsMe: false, ownLatest: 'LIMN_AUTO_CHANGES_REQUESTED' })).toEqual({
      wanted: 'APPROVE',
      submitted: 'APPROVE',
      heldReason: null,
    });
    expect(ap.verdictGate('REQUEST_CHANGES', { authorIsMe: false, ownLatest: 'LIMN_AUTO_CHANGES_REQUESTED' })).toEqual({
      wanted: 'REQUEST_CHANGES',
      submitted: 'COMMENT',
      heldReason: 'already_requested',
    });
  });

  it('the standing verdict is your latest DECISIVE review: a COMMENTED reply never supersedes it, DISMISSED stands for nothing', () => {
    const list = [
      { login: 'Me', state: 'APPROVED' },
      { login: 'alice', state: 'CHANGES_REQUESTED' },
      { login: 'me', state: 'COMMENTED' },
      { login: 'me', state: 'PENDING' },
    ];
    expect(ap.ownLatestReview(list, 'me')).toBe('APPROVED');
    expect(ap.ownLatestReview(list.slice(0, 2), 'me')).toBe('APPROVED');
    expect(ap.ownLatestReview([{ login: 'me', state: 'CHANGES_REQUESTED' }, { login: 'me', state: 'COMMENTED' }], 'me')).toBe(
      'CHANGES_REQUESTED',
    );
    expect(ap.ownLatestReview([{ login: 'me', state: 'APPROVED' }, { login: 'me', state: 'DISMISSED' }, { login: 'me', state: 'COMMENTED' }], 'me')).toBe('none');
    expect(ap.ownLatestReview([{ login: 'me', state: 'COMMENTED' }], 'me')).toBe('none');
    expect(ap.ownLatestReview([], 'me')).toBe('none');
    expect(ap.ownLatestReview(list, null)).toBe('unreadable');
    // Limn's own automatic block is matched by its stored review id only.
    const block = [{ id: 41, login: 'me', state: 'CHANGES_REQUESTED' }, { id: 42, login: 'me', state: 'COMMENTED' }];
    expect(ap.ownStandingReview(block, 'me', new Set(['41']))).toEqual({ state: 'LIMN_AUTO_CHANGES_REQUESTED', reviewId: '41' });
    expect(ap.ownStandingReview(block, 'me', new Set(['7']))).toEqual({ state: 'CHANGES_REQUESTED', reviewId: '41' });
  });

  it('off ⇒ always COMMENT, and no live review read', async () => {
    await setPost(true, { scope: 'all' });
    const pr = await makePr({ author: 'alice' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Bug' }]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(postReview.mock.calls[0]![0].verdict).toBe('COMMENT');
    expect(liveReviews).not.toHaveBeenCalled();
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.autoPost?.verdict).toBeUndefined();
  });

  it('a blocker on a teammate’s PR ⇒ REQUEST_CHANGES, recorded', async () => {
    await setPost(true, { scope: 'all', autoVerdict: true });
    const pr = await makePr({ author: 'alice' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Bug' }]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(postReview.mock.calls[0]![0].verdict).toBe('REQUEST_CHANGES');
    expect(liveReviews).toHaveBeenCalledTimes(1);
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.autoPost).toMatchObject({
      status: 'posted',
      verdict: { wanted: 'REQUEST_CHANGES', submitted: 'REQUEST_CHANGES', heldReason: null },
    });
  });

  it('a COMMENT with NOTHING open is promoted to an approve candidate; the gates still hold it', async () => {
    await setPost(true, { scope: 'all', autoVerdict: true });
    // Someone else's PR: the promoted APPROVE goes out.
    const theirs = await makePr({ author: 'alice' });
    const a = await run(theirs, [], 'auto', 'COMMENT');
    expect((await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: theirs, reviewId: a }, deps())).kind).toBe('done');
    expect(postReview.mock.calls[0]![0].verdict).toBe('APPROVE');
    expect((await persist.getClaudeReviewById(ctx, a, 1))?.autoPost?.verdict).toMatchObject({ wanted: 'APPROVE', submitted: 'APPROVE' });
    // The reader's own PR: held by the own-PR gate, with that reason (kept in Limn).
    postReview.mockClear();
    const own = await makePr({ author: 'me' });
    const b = await run(own, [], 'auto', 'COMMENT');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: own, reviewId: b }, deps());
    expect(postReview).not.toHaveBeenCalled();
    expect((await persist.getClaudeReviewById(ctx, b, 1))?.autoPost?.verdict).toMatchObject({
      wanted: 'APPROVE',
      submitted: 'COMMENT',
      heldReason: 'own_pr',
      reasonText: 'Not approved: your own pull request.',
    });
    // A nit open keeps the model's COMMENT, and the reason never calls the verdict "a comment".
    const nit = await makePr({ author: 'alice' });
    const c = await run(nit, [{ severity: 'nit', title: 'Rename' }], 'auto', 'COMMENT');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: nit, reviewId: c }, deps());
    expect((await persist.getClaudeReviewById(ctx, c, 1))?.autoPost?.verdict).toMatchObject({
      wanted: 'COMMENT',
      reasonText: 'Not approved: Claude did not approve. A nit is still open.',
    });
  });

  it('a clean approved run APPROVES even with nothing to post', async () => {
    await setPost(true, { scope: 'all', autoVerdict: true });
    const pr = await makePr({ author: 'alice' });
    const id = await run(pr, [{ severity: 'nit', title: 'Rename' }], 'auto', 'APPROVE');
    const out = await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(out.kind).toBe('done');
    const args = postReview.mock.calls[0]![0];
    expect(args.verdict).toBe('APPROVE');
    expect(args.includedFindings).toEqual([]);
    expect(args.body.endsWith(AUTO_POST_FOOTER)).toBe(true);
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.autoPost).toMatchObject({ status: 'posted', postedCount: 0 });
    expect(settle).toHaveBeenCalled();
  });

  it('your own PR: never approves or requests changes, and does not read reviews', async () => {
    await setPost(true, { autoVerdict: true });
    const pr = await makePr({ author: 'me' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Own bug' }]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(postReview.mock.calls[0]![0].verdict).toBe('COMMENT');
    expect(liveReviews).not.toHaveBeenCalled();
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.autoPost?.verdict).toEqual({
      wanted: 'REQUEST_CHANGES',
      submitted: 'COMMENT',
      heldReason: 'own_pr',
      reasonText: 'Not approved: a blocker is still open.',
    });
    // Nothing else to post on your own clean PR ⇒ the reason stays IN LIMN: GitHub never lets an
    // author approve their own PR, so "your own pull request" is never posted (it would go out on
    // every head and never be actionable).
    postReview.mockClear();
    const clean = await makePr({ author: 'me' });
    const cleanRun = await run(clean, [], 'auto', 'APPROVE');
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: clean, reviewId: cleanRun }, deps())).toEqual({
      kind: 'skipped',
      reason: 'nothing_new',
    });
    expect(postReview).not.toHaveBeenCalled();
    const rec = (await persist.getClaudeReviewById(ctx, cleanRun, 1))?.autoPost;
    expect(rec?.verdict).toMatchObject({ heldReason: 'own_pr', reasonText: 'Not approved: your own pull request.' });
    expect(rec?.reasonPosted).toBeUndefined();
  });

  it('your standing APPROVED (read live, even when the synced table says nothing) holds it to COMMENT', async () => {
    await setPost(true, { scope: 'all', autoVerdict: true });
    liveReviewList = [
      { login: 'me', state: 'COMMENTED' },
      { login: 'ME', state: 'APPROVED' },
    ];
    const pr = await makePr({ author: 'alice' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Late bug' }]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(postReview.mock.calls[0]![0].verdict).toBe('COMMENT');
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.autoPost?.verdict?.heldReason).toBe('prior_review');

    // With nothing else to post, the held APPROVE's reason stays IN LIMN: the reader's own review is
    // already the PR's standing verdict, so "not approved" would only confuse the team.
    postReview.mockClear();
    const pr2 = await makePr({ author: 'alice' });
    const id2 = await run(pr2, [], 'auto', 'APPROVE');
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr2, reviewId: id2 }, deps())).toEqual({ kind: 'skipped', reason: 'nothing_new' });
    expect(postReview).not.toHaveBeenCalled();
    expect((await persist.getClaudeReviewById(ctx, id2, 1))?.autoPost?.verdict).toMatchObject({
      heldReason: 'prior_review',
      reasonText: 'Not approved: your own review on GitHub still stands.',
    });
    // A second run at the same head says nothing either.
    postReview.mockClear();
    const id3 = await run(pr2, [], 'auto', 'APPROVE');
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr2, reviewId: id3 }, deps())).toEqual({ kind: 'skipped', reason: 'nothing_new' });
    expect(postReview).not.toHaveBeenCalled();
  });

  it('the live read fails ⇒ COMMENT, recorded as unreadable', async () => {
    await setPost(true, { scope: 'all', autoVerdict: true });
    liveReviewList = new Error('GitHub 502');
    const pr = await makePr({ author: 'alice' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Bug' }]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(postReview.mock.calls[0]![0].verdict).toBe('COMMENT');
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.autoPost?.verdict?.heldReason).toBe('reviews_unreadable');

    // Nothing else to post: a failed read is not news for the team — the reason stays in Limn, and
    // does not use up the head's one reason post.
    postReview.mockClear();
    const pr2 = await makePr({ author: 'alice' });
    const id2 = await run(pr2, [], 'auto', 'APPROVE');
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr2, reviewId: id2 }, deps())).toEqual({
      kind: 'skipped',
      reason: 'nothing_new',
    });
    expect(postReview).not.toHaveBeenCalled();
    const rec = (await persist.getClaudeReviewById(ctx, id2, 1))?.autoPost;
    expect(rec?.verdict).toMatchObject({ heldReason: 'reviews_unreadable', reasonText: 'Not approved: couldn’t read the earlier reviews on GitHub.' });
    expect(rec?.reasonPosted).toBeUndefined();
  });

  it('a review request of the reader is OPEN: the reason-only review is never sent (it would answer the request)', async () => {
    await setPost(true, { scope: 'all', autoVerdict: true });
    liveReviewList = [{ login: 'me', state: 'APPROVED' }];
    const pr = await makePr({ author: 'alice' });
    await db.insert(schema.reviewRequests).values({ prId: pr, userId: users.me }).execute();
    const id = await run(pr, [], 'auto', 'APPROVE');
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps())).toEqual({
      kind: 'skipped',
      reason: 'nothing_new',
    });
    expect(postReview).not.toHaveBeenCalled();
    const rec = (await persist.getClaudeReviewById(ctx, id, 1))?.autoPost;
    expect(rec?.verdict).toMatchObject({ heldReason: 'prior_review', reasonText: 'Not approved: your own review on GitHub still stands.' });
    expect(rec?.reasonPosted).toBeUndefined();
  });
  const refusal = () => Object.assign(new Error('GitHub REST POST /reviews -> 422: Review cannot be submitted'), { status: 422 });

  it('GitHub refuses the verdict ⇒ the same review goes once more as a COMMENT, recorded as refused', async () => {
    await setPost(true, { scope: 'all', autoVerdict: true });
    const pr = await makePr({ author: 'alice' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Bug' }]);
    const fallback = postReview.getMockImplementation()!;
    postReview.mockImplementationOnce(async () => {
      throw refusal();
    });
    postReview.mockImplementation(fallback);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(postReview).toHaveBeenCalledTimes(2);
    expect(postReview.mock.calls.map((c) => c[0].verdict)).toEqual(['REQUEST_CHANGES', 'COMMENT']);
    expect(postReview.mock.calls[1]![0].includedFindings).toEqual(postReview.mock.calls[0]![0].includedFindings);
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.autoPost).toMatchObject({
      status: 'posted',
      verdict: { wanted: 'REQUEST_CHANGES', submitted: 'COMMENT', heldReason: 'refused' },
    });
  });

  it('an ambiguous failure (5xx) is never retried', async () => {
    await setPost(true, { scope: 'all', autoVerdict: true });
    const pr = await makePr({ author: 'alice' });
    const id = await run(pr, [{ severity: 'blocker', title: 'Bug' }]);
    postReview.mockImplementationOnce(async () => {
      throw Object.assign(new Error('GitHub REST POST -> 502'), { status: 502 });
    });
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(postReview).toHaveBeenCalledTimes(1);
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.autoPost?.status).toBe('failed');
  });

  it('a refused bare APPROVE with nothing to post posts nothing more', async () => {
    await setPost(true, { scope: 'all', autoVerdict: true });
    const pr = await makePr({ author: 'alice' });
    const id = await run(pr, [], 'auto', 'APPROVE');
    postReview.mockImplementationOnce(async () => {
      throw refusal();
    });
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps());
    expect(postReview).toHaveBeenCalledTimes(1);
    expect((await persist.getClaudeReviewById(ctx, id, 1))?.autoPost).toMatchObject({
      status: 'failed',
      verdict: { submitted: 'COMMENT', heldReason: 'refused' },
    });
  });

  it('the impact gate (pure): a disallowed level holds an APPROVE; unknown is judged as high', () => {
    const allowed = { high: false, medium: true, low: true };
    const g = (level: 'high' | 'medium' | 'low' | 'unknown') =>
      ap.verdictGate('APPROVE', { authorIsMe: false, ownLatest: 'none', impact: { level, allowed } });
    expect(g('high')).toEqual({ wanted: 'APPROVE', submitted: 'COMMENT', heldReason: 'impact', impact: 'high' });
    expect(g('unknown')).toEqual({ wanted: 'APPROVE', submitted: 'COMMENT', heldReason: 'impact', impact: 'unknown' });
    expect(g('medium')).toEqual({ wanted: 'APPROVE', submitted: 'APPROVE', heldReason: null, impact: 'medium' });
    expect(g('low')).toEqual({ wanted: 'APPROVE', submitted: 'APPROVE', heldReason: null, impact: 'low' });
    const noLow = { high: true, medium: true, low: false };
    expect(ap.impactAllowsApprove('low', noLow)).toBe(false);
    expect(ap.impactAllowsApprove('unknown', noLow)).toBe(true);
    expect(ap.impactAllowsApprove('medium', { high: true, medium: false, low: true })).toBe(false);
    // An allowed level still answers to the other holds.
    expect(
      ap.verdictGate('APPROVE', { authorIsMe: false, ownLatest: 'APPROVED', impact: { level: 'low', allowed } }),
    ).toEqual({ wanted: 'APPROVE', submitted: 'COMMENT', heldReason: 'prior_review', impact: 'low' });
    // REQUEST_CHANGES is never held by impact, and your own PR stays own_pr.
    expect(
      ap.verdictGate('REQUEST_CHANGES', { authorIsMe: false, ownLatest: 'none', impact: { level: 'high', allowed } }).submitted,
    ).toBe('REQUEST_CHANGES');
    expect(ap.verdictGate('APPROVE', { authorIsMe: true, ownLatest: 'none', impact: { level: 'high', allowed } }).heldReason).toBe('own_pr');
  });

  it('the impact gate (end to end): per level, unknown as high, blockers still request changes', async () => {
    const impactDeps = (level: 'high' | 'medium' | 'low' | null | Error) => ({
      ...deps(),
      impactLevel: vi.fn(async () => {
        if (level instanceof Error) throw level;
        return level;
      }),
    });
    try {
      await setPost(true, { scope: 'all', autoVerdict: true, approveImpact: { high: false, medium: true, low: false } });
      for (const [level, sent, impact] of [
        ['high', 'COMMENT', 'high'],
        [null, 'COMMENT', 'unknown'],
        [new Error('db down'), 'COMMENT', 'unknown'],
        ['low', 'COMMENT', 'low'],
        ['medium', 'APPROVE', 'medium'],
      ] as const) {
        postReview.mockClear();
        liveReviews.mockClear();
        const pr = await makePr({ author: 'alice' });
        // A question posts by default, so a held approve still leaves a COMMENT review to send.
        const id = await run(pr, [{ severity: 'question', title: 'Why this?' }], 'auto', 'APPROVE');
        await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, impactDeps(level));
        expect(postReview.mock.calls[0]![0].verdict, String(level)).toBe(sent);
        const v = (await persist.getClaudeReviewById(ctx, id, 1))?.autoPost?.verdict;
        expect(v, String(level)).toMatchObject({ wanted: 'APPROVE', submitted: sent, impact });
        if (sent === 'COMMENT') {
          expect(v?.heldReason).toBe('impact');
          // A held approve costs no live review read.
          expect(liveReviews).not.toHaveBeenCalled();
        }
      }
      // A held approve with nothing else to post: the reason alone, never an empty COMMENT review.
      postReview.mockClear();
      const bare = await makePr({ author: 'alice' });
      const bareRun = await run(bare, [], 'auto', 'APPROVE');
      expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: bare, reviewId: bareRun }, impactDeps('high'))).toMatchObject({
        kind: 'done',
        record: { reasonOnly: true, reasonPosted: 'Not approved: High impact.' },
      });
      expect(postReview.mock.calls[0]![0]).toMatchObject({ verdict: 'COMMENT', body: `Not approved: High impact.\n\n${AUTO_POST_FOOTER}` });
      // Every level off: a blocker still requests changes, and impact is never read for it.
      postReview.mockClear();
      await setPost(true, { approveImpact: { medium: false } });
      const blocked = await makePr({ author: 'alice' });
      const blockedRun = await run(blocked, [{ severity: 'blocker', title: 'Bug' }]);
      const d = impactDeps('high');
      await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: blocked, reviewId: blockedRun }, d);
      expect(postReview.mock.calls[0]![0].verdict).toBe('REQUEST_CHANGES');
      expect(d.impactLevel).not.toHaveBeenCalled();
    } finally {
      await setPost(true, { approveImpact: { high: false, medium: false, low: true } });
    }
  });

  it('isVerdictRefusal: a 4xx refusal only', () => {
    expect(ap.isVerdictRefusal(refusal())).toBe(true);
    expect(ap.isVerdictRefusal(Object.assign(new Error('x'), { status: 403 }))).toBe(true);
    for (const status of [401, 429, 500, 502]) expect(ap.isVerdictRefusal(Object.assign(new Error('x'), { status }))).toBe(false);
    expect(ap.isVerdictRefusal(new Error('network'))).toBe(false);
  });
});

describe("lifting Limn's own automatic request for changes", () => {
  const dismissReview = vi.fn(async (..._a: unknown[]): Promise<{ ok: true } | { ok: false; message: string }> => ({ ok: true }));
  const liftDeps = (impact: 'high' | 'medium' | 'low' | null = 'low') => ({ ...deps(), dismissReview, impactLevel: vi.fn(async () => impact) });

  /** Run A: a blocker on alice's PR, auto-posted as REQUEST_CHANGES (GitHub review 'R1'). */
  async function blockedPr(): Promise<number> {
    await setPost(true, { scope: 'all', autoVerdict: true });
    const pr = await makePr({ author: 'alice' });
    const a = await run(pr, [{ severity: 'blocker', title: 'Null deref' }]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: a }, liftDeps());
    expect(await rec(a)).toMatchObject({
      githubReviewId: 'R1',
      verdict: { submitted: 'REQUEST_CHANGES' },
    } as any);
    postReview.mockClear();
    liveReviews.mockClear();
    settle.mockClear();
    // On GitHub: Limn's block, then a thread reply (a COMMENTED review) — the reply never supersedes it.
    liveReviewList = [
      { id: 'R1', login: 'me', state: 'CHANGES_REQUESTED' } as any,
      { id: 'R2', login: 'me', state: 'COMMENTED' } as any,
    ];
    return pr;
  }
  const rec = async (id: number) => (await db.select().from(schema.claudeReviews).where((await import('drizzle-orm')).eq(schema.claudeReviews.id, id)).execute())[0].autoPost;

  beforeEach(() => {
    dismissReview.mockReset();
    dismissReview.mockImplementation(async () => ({ ok: true }));
  });
  afterAll(async () => {
    await setPost(true, { autoVerdict: false, approveImpact: { high: false, medium: false, low: true } });
  });

  it('a later clean run APPROVES over it (the regression): superseded, nothing dismissed', async () => {
    const pr = await blockedPr();
    const b = await run(pr, [], 'auto', 'APPROVE');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, liftDeps('low'));
    expect(postReview.mock.calls[0]![0].verdict).toBe('APPROVE');
    expect(dismissReview).not.toHaveBeenCalled();
    const r = await rec(b);
    expect(r).toMatchObject({ status: 'posted', verdict: { submitted: 'APPROVE', heldReason: null }, liftedBlock: { reviewId: 'R1', how: 'superseded' } });
    expect((await persist.getClaudeReviewById(ctx, b, 1))?.autoPost?.liftedBlock?.how).toBe('superseded');
  });

  it('an APPROVE held by impact DISMISSES it instead — once, stamped, settled', async () => {
    const pr = await blockedPr();
    await setPost(true, { approveImpact: { high: false } });
    await db
      .insert(schema.reviews)
      .values({ githubNodeId: 'PRR_R1', prId: pr, authorId: users.me, state: 'changes_requested', databaseId: 'R1', submittedAt: new Date() })
      .execute();
    const b = await run(pr, [], 'auto', 'APPROVE');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, liftDeps('high'));
    expect(postReview).not.toHaveBeenCalled();
    expect(dismissReview).toHaveBeenCalledTimes(1);
    expect(dismissReview.mock.calls[0]!.slice(1)).toEqual(['acme', 'api', expect.any(Number), 'R1', ap.LIFT_BLOCK_MESSAGE]);
    expect(ap.LIFT_BLOCK_MESSAGE).toBe("Claude's blocking findings are fixed.");
    expect(await rec(b)).toMatchObject({
      status: 'posted',
      error: null,
      verdict: { wanted: 'APPROVE', submitted: 'COMMENT', heldReason: 'impact' },
      liftedBlock: { reviewId: 'R1', how: 'dismissed', error: null },
    });
    const { eq } = await import('drizzle-orm');
    expect((await db.select().from(schema.reviews).where(eq(schema.reviews.prId, pr)).execute())[0].state).toBe('dismissed');
    expect(settle).toHaveBeenCalledTimes(1);
    // Never twice.
    expect((await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, liftDeps('high'))).kind).toBe('already_claimed');
    expect(dismissReview).toHaveBeenCalledTimes(1);
    await setPost(true, { approveImpact: { high: true } });
  });

  it('auto verdict since switched OFF, warnings left: the comments post, then the block is dismissed', async () => {
    const pr = await blockedPr();
    await setPost(true, { autoVerdict: false });
    const b = await run(pr, [{ severity: 'warning', title: 'Slow loop' }], 'auto', 'COMMENT');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, liftDeps());
    expect(postReview.mock.calls[0]![0].verdict).toBe('COMMENT');
    expect(dismissReview).toHaveBeenCalledTimes(1);
    expect(await rec(b)).toMatchObject({ status: 'posted', liftedBlock: { how: 'dismissed' } });
  });

  it('a run that still has a blocker never lifts it, and holds a second request as already_requested', async () => {
    const pr = await blockedPr();
    const b = await run(pr, [{ severity: 'blocker', title: 'Another bug' }]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, liftDeps());
    expect(postReview.mock.calls[0]![0].verdict).toBe('COMMENT');
    expect(dismissReview).not.toHaveBeenCalled();
    const r = await rec(b);
    expect(r.verdict).toMatchObject({ wanted: 'REQUEST_CHANGES', heldReason: 'already_requested' });
    expect(r.liftedBlock).toBeUndefined();
  });

  it("a request for changes the READER posted (even with Limn's marker) is never lifted", async () => {
    await setPost(true, { scope: 'all', autoVerdict: true });
    const pr = await makePr({ author: 'alice' });
    // No earlier AUTO run sent it: it is the reader's own (e.g. the manual Post button).
    liveReviewList = [{ id: 'R7', login: 'me', state: 'CHANGES_REQUESTED' } as any];
    const b = await run(pr, [], 'auto', 'APPROVE');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, liftDeps());
    // Nothing goes out (the reason stays in Limn); the reader's request for changes is never touched.
    expect(postReview).not.toHaveBeenCalled();
    expect(dismissReview).not.toHaveBeenCalled();
    expect((await rec(b)).verdict.heldReason).toBe('prior_review');
  });

  it('a refused dismissal is recorded in GitHub’s words and never retried', async () => {
    const pr = await blockedPr();
    await setPost(true, { autoVerdict: false });
    dismissReview.mockImplementation(async () => ({ ok: false, message: 'Dismissing reviews is restricted.' }));
    const b = await run(pr, [], 'auto', 'APPROVE');
    const out = await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, liftDeps());
    expect(out.kind).toBe('done');
    expect(await rec(b)).toMatchObject({
      status: 'failed',
      error: 'Dismissing reviews is restricted.',
      liftedBlock: { how: 'dismiss_failed', error: 'Dismissing reviews is restricted.' },
    });
    expect(settle).not.toHaveBeenCalled();
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, liftDeps());
    expect(dismissReview).toHaveBeenCalledTimes(1);
  });

  it('once someone else’s verdict (or a dismissal) stands, there is nothing to lift', async () => {
    const pr = await blockedPr();
    await setPost(true, { autoVerdict: false });
    liveReviewList = [
      { id: 'R1', login: 'me', state: 'DISMISSED' } as any,
      { id: 'R3', login: 'me', state: 'COMMENTED' } as any,
    ];
    const b = await run(pr, [], 'auto', 'APPROVE');
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, liftDeps())).toEqual({ kind: 'skipped', reason: 'nothing_new' });
    expect(dismissReview).not.toHaveBeenCalled();
  });

  /** A follow-up record judging earlier findings (blockers) with the given statuses. */
  const followUpOf = (items: Array<{ id: number; status: string }>) => ({
    priorReviewId: 0,
    priorHeadSha: 'HEAD',
    headMoved: false,
    changesSinceShown: false,
    items: items.map((it, i) => ({
      ref: it.status === 'not_checked' ? null : `P${i + 1}`,
      priorFindingId: it.id,
      sent: it.status !== 'not_checked',
      carried: false,
      status: it.status,
      explanation: null,
      path: 'src/a.ts',
      line: 10,
      side: 'RIGHT',
      severity: 'blocker',
      title: 'Null deref',
    })),
  });

  it('an earlier blocker left NOT CHECKED holds the lift: no dismissal, no APPROVE over it', async () => {
    const pr = await blockedPr();
    const [blocker] = await findingsOf((await db.select().from(schema.claudeReviews).where((await import('drizzle-orm')).eq(schema.claudeReviews.prId, pr)).execute())[0].id);
    // Verdict switched off: a clean run would dismiss — but the blocker was never judged.
    await setPost(true, { autoVerdict: false });
    const b = await run(pr, [{ severity: 'warning', title: 'Slow loop' }], 'auto', 'COMMENT', followUpOf([{ id: blocker.id, status: 'not_checked' }]));
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, liftDeps());
    expect(postReview.mock.calls[0]![0].verdict).toBe('COMMENT');
    expect(dismissReview).not.toHaveBeenCalled();
    expect((await rec(b)).liftedBlock).toBeUndefined();
    // Verdict on, Claude approves: the APPROVE would supersede the block, so it is held too.
    await setPost(true, { autoVerdict: true });
    const c = await run(pr, [], 'auto', 'APPROVE', followUpOf([{ id: blocker.id, status: 'not_checked' }]));
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: c }, liftDeps());
    expect(postReview.mock.calls.filter((call) => call[0].verdict === 'APPROVE')).toHaveLength(0);
    expect(dismissReview).not.toHaveBeenCalled();
    const r = await rec(c);
    expect(r.verdict).toMatchObject({ wanted: 'APPROVE', submitted: 'COMMENT', heldReason: 'already_requested' });
    expect(r.liftedBlock).toBeUndefined();
    // Once a later run judges it addressed, the block lifts.
    const d = await run(pr, [], 'auto', 'APPROVE', followUpOf([{ id: blocker.id, status: 'addressed' }]));
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: d }, liftDeps());
    expect(await rec(d)).toMatchObject({ verdict: { submitted: 'APPROVE' }, liftedBlock: { how: 'superseded' } });
  });

  it('a blocker of the blocking run that never reached GitHub holds the lift', async () => {
    await setPost(true, { scope: 'all', autoVerdict: true });
    const pr = await makePr({ author: 'alice' });
    // GitHub takes only the FIRST finding: the second blocker is never posted, so never followed up.
    postReview.mockImplementation(async (a: any) => ({
      postedReviewId: 'R1',
      inlineFindingIds: [a.includedFindings[0].id],
      prComments: [],
      commentCount: 1,
      prCommentCount: 0,
    }));
    const a = await run(pr, [
      { severity: 'blocker', title: 'Null deref' },
      { severity: 'blocker', title: 'Race in the cache', path: 'src/cache.ts' },
    ]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: a }, liftDeps());
    expect(await rec(a)).toMatchObject({ githubReviewId: 'R1', status: 'partial', verdict: { submitted: 'REQUEST_CHANGES' } });
    const [posted] = (await findingsOf(a)).filter((f: any) => f.postedAt != null);
    githubTakesAll();
    postReview.mockClear();
    liveReviewList = [{ id: 'R1', login: 'me', state: 'CHANGES_REQUESTED' } as any];
    // The posted blocker is judged addressed; the unposted one was never judged.
    await setPost(true, { autoVerdict: false });
    const b = await run(pr, [], 'auto', 'APPROVE', followUpOf([{ id: posted.id, status: 'addressed' }]));
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, liftDeps());
    expect(dismissReview).not.toHaveBeenCalled();
    await setPost(true, { autoVerdict: true });
    const c = await run(pr, [], 'auto', 'APPROVE', followUpOf([{ id: posted.id, status: 'addressed' }]));
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: c }, liftDeps());
    expect(postReview.mock.calls.filter((call) => call[0].verdict === 'APPROVE')).toHaveLength(0);
    expect(dismissReview).not.toHaveBeenCalled();
    expect((await rec(c)).verdict).toMatchObject({ wanted: 'APPROVE', heldReason: 'already_requested' });
  });

  it('with no automatic block on record, a clean run reads no reviews at all', async () => {
    await setPost(true, { scope: 'all', autoVerdict: false });
    const pr = await makePr({ author: 'alice' });
    const b = await run(pr, [], 'auto', 'APPROVE');
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: b }, liftDeps())).toEqual({ kind: 'skipped', reason: 'nothing_new' });
    expect(liveReviews).not.toHaveBeenCalled();
  });
});

describe('auto resolve', () => {
  const reply = vi.fn(async (_a: number, _node: string, _body: string) => ({ commentId: 'RPL1' as string | null }));
  const resolve = vi.fn(async () => {});
  const stamp = vi.fn(async () => {});
  const notePrChanged = vi.fn(async () => {});
  const rdeps = () => ({ reply, resolve, stamp, notePrChanged });

  beforeEach(() => {
    for (const m of [reply, resolve, stamp, notePrChanged]) m.mockClear();
    reply.mockImplementation(async () => ({ commentId: 'RPL1' }));
    resolve.mockImplementation(async () => {});
  });

  /** A first auto run whose blocker is posted inline (inside a review: no comment id kept), + its synced thread. */
  async function postedFinding(o: { threadAuthor?: string; marker?: boolean; prAuthor?: string } = {}) {
    const { findingCommentBody } = await import('../post-review.js');
    const pr = await makePr({ author: o.prAuthor ?? 'me' });
    const first = await run(pr, [{ severity: 'blocker', title: 'Null deref', path: 'src/p.ts' }]);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: first }, deps(), rdeps());
    const [f] = await findingsOf(first);
    expect(f.postedAt).not.toBeNull();
    const [th] = await db
      .insert(schema.reviewThreads)
      .values({ prId: pr, githubNodeId: `RT_r${pr}`, path: 'src/p.ts', isResolved: false, derivedState: 'likely_addressed', createdAt: new Date() })
      .returning()
      .execute();
    const body = findingCommentBody({ body: f.body, editedBody: null, suggestion: null }, { footer: AUTO_POST_FOOTER });
    await db
      .insert(schema.reviewComments)
      .values({
        prId: pr,
        threadId: th.id,
        githubNodeId: `RC_r${pr}`,
        databaseId: `9${pr}`,
        authorId: users[o.threadAuthor ?? 'me'],
        body: o.marker === false ? f.body : body,
        createdAt: new Date(),
      })
      .execute();
    return { pr, first, finding: f, thread: th };
  }

  async function followUpRun(
    pr: number,
    first: number,
    priorFindingId: number,
    status: 'addressed' | 'no_longer_applies' | 'not_addressed',
    trigger: 'auto' | 'manual' = 'auto',
    how: string | null = null,
  ) {
    const id = await persist.insertQueuedReview(ctx, pr, 'abcdef1234567', 'claude-opus-5-5' as any, 1, [], trigger);
    await persist.saveReviewSuccess(ctx, id, {
      scope: 'diff_only',
      summary: 'Looks fixed.',
      verdict: 'COMMENT',
      costUsd: null,
      inputTokens: null,
      outputTokens: null,
      numTurns: 1,
      excludedFiles: [],
      findings: [],
      followUp: {
        priorReviewId: first,
        priorHeadSha: 'HEAD',
        headMoved: true,
        changesSinceShown: true,
        items: [
          { ref: 'P1', priorFindingId, sent: true, carried: false, status, explanation: null, ...(how ? { how } : {}), path: 'src/p.ts', line: 10, side: 'RIGHT', severity: 'blocker', title: 'Null deref' },
        ],
      },
    } as any);
    return id;
  }

  it('pure: the reply says HOW after the short sha, made safe', async () => {
    const ar = await import('./auto-resolve.js');
    expect(ar.autoResolveReplyBody('addressed', 'abcdef1234567', null, 'Claude', undefined, 'rowSelect now reads rowid')).toMatch(
      /^Addressed in abcdef1: rowSelect now reads rowid\n/,
    );
    expect(ar.addressedLead('no_longer_applies', 'abcdef1234567', 'The helper is gone @robin')).toBe(
      'No longer applies as of abcdef1: The helper is gone @\u200brobin',
    );
    expect(ar.addressedLead('addressed', 'abcdef1234567', null)).toBe('Addressed in abcdef1.');
  });

  it('pure: a Limn reply after the person\'s last comment', async () => {
    const ar = await import('./auto-resolve.js');
    const root = { body: 'finding <!-- pierre:claude-review-finding v=1 -->', authorIsAutomation: true, authorLogin: 'limn:me' };
    const person = { body: 'Fixed in 5e8e6ff', authorIsAutomation: false, authorLogin: 'me' };
    const limn = { body: 'Addressed. <!-- pierre:claude-review-finding v=1 -->', authorIsAutomation: true, authorLogin: 'limn:me' };
    expect(ar.limnRepliedAfterLastPerson([root])).toBe(false);
    expect(ar.limnRepliedAfterLastPerson([root, person])).toBe(false);
    expect(ar.limnRepliedAfterLastPerson([root, person, limn])).toBe(true);
    expect(ar.limnRepliedAfterLastPerson([root, limn, person])).toBe(false);
    expect(ar.limnRepliedAfterLastPerson([root, limn])).toBe(true);
  });

  it('pure: the reply names the short sha and carries the footer + marker', async () => {
    const ar = await import('./auto-resolve.js');
    const { isLimnPostedComment } = await import('../../db/review-threads-for-review.js');
    const b = ar.autoResolveReplyBody('addressed', 'abcdef1234567');
    expect(b.startsWith('Addressed in abcdef1.')).toBe(true);
    expect(ar.autoResolveReplyBody('no_longer_applies', 'abcdef1234567').startsWith('No longer applies as of abcdef1.')).toBe(true);
    expect(b).toContain(AUTO_POST_FOOTER);
    expect(isLimnPostedComment({ body: b, databaseId: null, authorLogin: 'me' }, undefined, 'me')).toBe(true);
    expect(ar.resolvableStatus('partly_addressed')).toBeNull();
  });

  it('no switch of its own: with auto-posting off, nothing is replied or resolved', async () => {
    const { pr, first, finding } = await postedFinding();
    await setPost(false);
    const id = await followUpRun(pr, first, finding.id, 'addressed');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(reply).not.toHaveBeenCalled();
    await setPost(true);
  });

  it('replies, THEN resolves, stamps, records — once only', async () => {
    await setPost(true);
    const { pr, first, finding, thread } = await postedFinding();
    const order: string[] = [];
    reply.mockImplementation(async () => {
      order.push('reply');
      return { commentId: 'RPL1' };
    });
    resolve.mockImplementation(async () => {
      order.push('resolve');
    });
    const id = await followUpRun(pr, first, finding.id, 'addressed');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(order).toEqual(['reply', 'resolve']);
    expect(reply.mock.calls[0]![1]).toBe(thread.githubNodeId);
    expect(String(reply.mock.calls[0]![2])).toMatch(/^Addressed in abcdef1\./);
    expect(stamp).toHaveBeenCalledWith(thread.id, 1);
    expect(notePrChanged).toHaveBeenCalledWith(1, [pr]);
    const [row] = (await findingsOf(first)).filter((r: any) => r.id === finding.id);
    expect(row.autoResolvedAt).not.toBeNull();
    expect(row.autoResolve).toMatchObject({ status: 'resolved', outcome: 'addressed', byReviewId: id, replyCommentId: 'RPL1', error: null });
    expect((await persist.getClaudeReviewById(ctx, first, 1))?.findings[0]?.autoResolve?.status).toBe('resolved');

    // A later run judging it again (even with the local thread still unresolved) never repeats it.
    const again = await followUpRun(pr, id, finding.id, 'addressed');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: again }, deps(), rdeps());
    expect(reply).toHaveBeenCalledTimes(1);
  });

  it('follows an unposted re-raise back to the inline-posted ancestor and resolves ITS thread', async () => {
    await setPost(true);
    const { pr, first, finding, thread } = await postedFinding();
    // Run 2 raises it again; the dedupe never posts the re-raise (no auto post is run for it).
    const mid = await run(pr, [{ severity: 'blocker', title: 'Null deref', path: 'src/p.ts', priorFindingId: finding.id }]);
    const [reraise] = await findingsOf(mid);
    expect(reraise.postedAt).toBeNull();
    // Run 3's follow-up names the RE-RAISE, not the posted original.
    const id = await followUpRun(pr, mid, reraise.id, 'addressed');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(reply).toHaveBeenCalledTimes(1);
    expect(reply.mock.calls[0]![1]).toBe(thread.githubNodeId);
    const [row] = (await findingsOf(first)).filter((r: any) => r.id === finding.id);
    expect(row.autoResolve).toMatchObject({ status: 'resolved', byReviewId: id });
  });

  it('a failed resolve is recorded with the reply id and never retried', async () => {
    await setPost(true);
    const { pr, first, finding } = await postedFinding();
    resolve.mockImplementation(async () => {
      throw new Error('Resource not accessible by integration');
    });
    const id = await followUpRun(pr, first, finding.id, 'no_longer_applies');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(String(reply.mock.calls[0]![2])).toMatch(/^No longer applies as of abcdef1\./);
    const [row] = (await findingsOf(first)).filter((r: any) => r.id === finding.id);
    expect(row.autoResolvedAt).toBeNull();
    expect(row.autoResolve).toMatchObject({ status: 'failed', replyCommentId: 'RPL1', error: 'Resource not accessible by integration' });
    expect(stamp).not.toHaveBeenCalled();
    const again = await followUpRun(pr, id, finding.id, 'no_longer_applies');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: again }, deps(), rdeps());
    expect(reply).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('a failed reply is recorded and the thread is not resolved', async () => {
    await setPost(true);
    const { pr, first, finding } = await postedFinding();
    reply.mockImplementation(async () => {
      throw new Error('403');
    });
    const id = await followUpRun(pr, first, finding.id, 'addressed');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(resolve).not.toHaveBeenCalled();
    const [row] = (await findingsOf(first)).filter((r: any) => r.id === finding.id);
    expect(row.autoResolve).toMatchObject({ status: 'failed', replyCommentId: null, error: '403' });
  });

  it('only Limn’s own threads, only addressed / no longer applies', async () => {
    await setPost(true);
    // Not addressed ⇒ nothing.
    const a = await postedFinding();
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: a.pr, reviewId: await followUpRun(a.pr, a.first, a.finding.id, 'not_addressed') }, deps(), rdeps());
    // A thread someone else started with the same words ⇒ not ours.
    const b = await postedFinding({ threadAuthor: 'alice' });
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: b.pr, reviewId: await followUpRun(b.pr, b.first, b.finding.id, 'addressed') }, deps(), rdeps());
    // Our login but no Limn marker ⇒ not ours either.
    const c = await postedFinding({ marker: false });
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: c.pr, reviewId: await followUpRun(c.pr, c.first, c.finding.id, 'addressed') }, deps(), rdeps());
    expect(reply).not.toHaveBeenCalled();
    for (const x of [a, b, c]) {
      const [row] = (await findingsOf(x.first)).filter((r: any) => r.id === x.finding.id);
      expect(row.autoResolve).toBeNull();
    }
  });

  // ---- replies to Limn's findings: accepted ⇒ acknowledge + resolve; disputed ⇒ ONE pushback ----

  async function replyRun(
    pr: number,
    first: number,
    priorFindingId: number,
    status: 'reply_accepted' | 'reply_disputed',
    o: { response?: string; acceptKind?: 'not_valid' | 'deferred'; trigger?: 'auto' | 'manual'; threadId?: number } = {},
  ) {
    const id = await persist.insertQueuedReview(ctx, pr, 'abcdef1234567', 'claude-opus-5-5' as any, 1, [], o.trigger ?? 'auto');
    await persist.saveReviewSuccess(ctx, id, {
      scope: 'diff_only', summary: 'ok', verdict: 'COMMENT', costUsd: null, inputTokens: null, outputTokens: null,
      numTurns: 1, excludedFiles: [], findings: [],
      followUp: {
        priorReviewId: first, priorHeadSha: 'HEAD', headMoved: true, changesSinceShown: true,
        items: [
          {
            ref: 'P1', priorFindingId, sent: true, carried: false, status, explanation: null, path: 'src/p.ts', line: 10,
            side: 'RIGHT', severity: 'warning', title: 'Null deref',
            response: o.response ?? (status === 'reply_accepted' ? 'Fair, a follow-up PR works.' : 'This still drops the error on line 10.'),
            ...(status === 'reply_accepted' ? { acceptKind: o.acceptKind ?? 'deferred' } : {}),
            reply: { author: 'alice', excerpt: 'Will do it in a follow-up.' },
            ...(o.threadId != null ? { threadId: o.threadId, threadFindingId: priorFindingId } : {}),
          },
        ],
      },
    } as any);
    return id;
  }

  it('reply accepted: posts the acknowledgement, THEN resolves — once only', async () => {
    await setPost(true);
    const { pr, first, finding, thread } = await postedFinding();
    const order: string[] = [];
    reply.mockImplementation(async () => {
      order.push('reply');
      return { commentId: 'RPL1' };
    });
    resolve.mockImplementation(async () => {
      order.push('resolve');
    });
    const id = await replyRun(pr, first, finding.id, 'reply_accepted', { threadId: thread.id });
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(order).toEqual(['reply', 'resolve']);
    const body = String(reply.mock.calls[0]![2]);
    expect(body.startsWith('Fair, a follow-up PR works.')).toBe(true);
    expect(body).toContain(AUTO_POST_FOOTER);
    const [row] = (await findingsOf(first)).filter((r: any) => r.id === finding.id);
    expect(row.autoResolve).toMatchObject({ status: 'resolved', outcome: 'reply_accepted', acceptKind: 'deferred', byReviewId: id });
    // The pane reads the owner's record through the item.
    const item = (await persist.getClaudeReviewById(ctx, id, 1))!.followUp!.items[0]!;
    expect(item.autoResolve?.status).toBe('resolved');
    expect(item.threadResolved).toBe(false); // the stub resolve does not touch the local row
    const again = await replyRun(pr, id, finding.id, 'reply_accepted');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: again }, deps(), rdeps());
    expect(reply).toHaveBeenCalledTimes(1);
  });

  it('reply accepted on an already-resolved thread: nothing posted', async () => {
    await setPost(true);
    const { pr, first, finding, thread } = await postedFinding();
    const { eq } = await import('drizzle-orm');
    await db.update(schema.reviewThreads).set({ isResolved: true }).where((await import('drizzle-orm')).eq(schema.reviewThreads.id, thread.id)).execute();
    const id = await replyRun(pr, first, finding.id, 'reply_accepted');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(reply).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
  });

  it('addressed on a thread the person ALREADY RESOLVED: ONE reply with the how, no resolve, once', async () => {
    await setPost(true);
    const { pr, first, finding, thread } = await postedFinding();
    const { eq } = await import('drizzle-orm');
    await db.update(schema.reviewThreads).set({ isResolved: true }).where(eq(schema.reviewThreads.id, thread.id)).execute();
    // No how ⇒ nothing to say: nothing posted.
    const bare = await followUpRun(pr, first, finding.id, 'addressed');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: bare }, deps(), rdeps());
    expect(reply).not.toHaveBeenCalled();
    const id = await followUpRun(pr, first, finding.id, 'addressed', 'auto', 'rowSelect now reads rowid');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(reply).toHaveBeenCalledTimes(1);
    expect(String(reply.mock.calls[0]![2])).toMatch(/^Addressed in abcdef1: rowSelect now reads rowid/);
    expect(resolve).not.toHaveBeenCalled();
    const [row] = (await findingsOf(first)).filter((r: any) => r.id === finding.id);
    expect(row.autoResolve).toMatchObject({ status: 'resolved', alreadyResolved: true, replyCommentId: 'RPL1' });
    const again = await followUpRun(pr, id, finding.id, 'addressed', 'auto', 'still fine');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: again }, deps(), rdeps());
    expect(reply).toHaveBeenCalledTimes(1);
  });

  it('a resolved thread whose last word is already a Limn reply gets nothing', async () => {
    await setPost(true);
    const { pr, first, finding, thread } = await postedFinding();
    const { eq } = await import('drizzle-orm');
    await db.update(schema.reviewThreads).set({ isResolved: true }).where(eq(schema.reviewThreads.id, thread.id)).execute();
    await db
      .insert(schema.reviewComments)
      .values({
        prId: pr,
        threadId: thread.id,
        githubNodeId: `RC_limn${pr}`,
        databaseId: `8${pr}`,
        authorId: users['me'],
        body: 'Addressed in abc1234 (checked by Robin’s Limn).\n\n<!-- pierre:claude-review-finding v=1 -->',
        createdAt: new Date(Date.now() + 1000),
      })
      .execute();
    const id = await followUpRun(pr, first, finding.id, 'addressed', 'auto', 'rowSelect now reads rowid');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(reply).not.toHaveBeenCalled();
  });

  it('reply disputed: ONE pushback per thread, ever — never resolved, auto-post switch alone', async () => {
    await setPost(true);
    const { pr, first, finding, thread } = await postedFinding();
    reply.mockImplementation(async () => ({ commentId: 'PB1' }));
    const id = await replyRun(pr, first, finding.id, 'reply_disputed', { threadId: thread.id });
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(reply).toHaveBeenCalledTimes(1);
    expect(resolve).not.toHaveBeenCalled();
    const body = String(reply.mock.calls[0]![2]);
    expect(body.startsWith('This still drops the error on line 10.')).toBe(true);
    expect(body).toContain('<!-- pierre:claude-review-pushback v=1 -->');
    const { isLimnPostedComment } = await import('../../db/review-threads-for-review.js');
    expect(isLimnPostedComment({ body, databaseId: null, authorLogin: 'me' }, undefined, 'me')).toBe(true);
    const [row] = (await findingsOf(first)).filter((r: any) => r.id === finding.id);
    expect(row.pushback).toMatchObject({ status: 'posted', byReviewId: id, commentId: 'PB1', error: null });
    expect((await persist.getClaudeReviewById(ctx, id, 1))!.followUp!.items[0]!.pushback?.status).toBe('posted');
    // A later run disputing it again never posts a second one.
    const again = await replyRun(pr, id, finding.id, 'reply_disputed', { response: 'Still wrong.' });
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: again }, deps(), rdeps());
    expect(reply).toHaveBeenCalledTimes(1);
  });

  it('a pushback already on the thread (posted by hand) blocks the automatic one', async () => {
    const { pr, first, finding, thread } = await postedFinding();
    await db
      .insert(schema.reviewComments)
      .values({
        prId: pr, threadId: thread.id, githubNodeId: `RC_pb${pr}`, databaseId: `8${pr}`, authorId: users.me,
        body: 'I still think so.\n\n<!-- pierre:claude-review-pushback v=1 -->', createdAt: new Date(),
      })
      .execute();
    const id = await replyRun(pr, first, finding.id, 'reply_disputed');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(reply).not.toHaveBeenCalled();
  });

  it('a RESOLVED thread gets no automatic pushback, and nothing is claimed', async () => {
    const { pr, first, finding, thread } = await postedFinding();
    await db.update(schema.reviewThreads).set({ isResolved: true }).where((await import('drizzle-orm')).eq(schema.reviewThreads.id, thread.id)).execute();
    const id = await replyRun(pr, first, finding.id, 'reply_disputed');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(reply).not.toHaveBeenCalled();
    const [row] = (await findingsOf(first)).filter((r: any) => r.id === finding.id);
    expect(row.pushback ?? null).toBeNull();
  });

  // ---- "Post reply" from the tab (manual-reply.ts): the same record, claimed first ----

  function mdeps() {
    return {
      reply: vi.fn(async (_a: number, _t: { id: number; nodeId: string; prId: number }, _b: string) => ({ commentId: 'MAN1' as string | null })),
      resolve: vi.fn(async () => {}),
      stamp: vi.fn(async () => {}),
      notePrChanged: vi.fn(async () => {}),
    };
  }

  it('Post still open: a not-addressed item on a thread the reader resolved posts its how ONCE per commit', async () => {
    const { postFollowUpReply } = await import('./manual-reply.js');
    const { pr, first, finding, thread } = await postedFinding();
    await db.update(schema.reviewThreads).set({ isResolved: true }).where((await import('drizzle-orm')).eq(schema.reviewThreads.id, thread.id)).execute();
    const id = await followUpRun(pr, first, finding.id, 'not_addressed', 'manual', 'Check the id before the insert');
    const m = mdeps();
    const out = await postFollowUpReply(ctx, { accountId: 1, reviewId: id, priorFindingId: finding.id }, m);
    expect(out).toMatchObject({ kind: 'done', result: { status: 'posted', commentId: 'MAN1' } });
    expect(String(m.reply.mock.calls[0]![2])).toMatch(/^\*\*Still open:\*\* Check the id before the insert\n/);
    expect(m.resolve).not.toHaveBeenCalled();
    const again = await postFollowUpReply(ctx, { accountId: 1, reviewId: id, priorFindingId: finding.id }, m);
    expect(again).toMatchObject({ kind: 'conflict', code: 'AlreadyPosted' });
    expect(m.reply).toHaveBeenCalledTimes(1);
  });

  it('Post reply (disputed) on a RESOLVED thread still posts by hand (only the automatic pushback skips it)', async () => {
    const { postFollowUpReply } = await import('./manual-reply.js');
    const { pr, first, finding, thread } = await postedFinding();
    await db.update(schema.reviewThreads).set({ isResolved: true }).where((await import('drizzle-orm')).eq(schema.reviewThreads.id, thread.id)).execute();
    const id = await replyRun(pr, first, finding.id, 'reply_disputed', { trigger: 'manual' });
    const m = mdeps();
    const out = await postFollowUpReply(ctx, { accountId: 1, reviewId: id, priorFindingId: finding.id }, m);
    expect(out).toMatchObject({ kind: 'done', result: { status: 'posted' } });
    expect(m.reply).toHaveBeenCalledTimes(1);
    expect(m.resolve).not.toHaveBeenCalled();
  });

  it('Post reply (disputed) claims the pushback record: a second click, a remount or a later run never posts again', async () => {
    const { postFollowUpReply } = await import('./manual-reply.js');
    const { pr, first, finding } = await postedFinding();
    const id = await replyRun(pr, first, finding.id, 'reply_disputed', { trigger: 'manual' });
    const m = mdeps();
    const out = await postFollowUpReply(ctx, { accountId: 1, reviewId: id, priorFindingId: finding.id }, m);
    expect(out).toMatchObject({ kind: 'done', result: { status: 'posted', commentId: 'MAN1' } });
    expect(String(m.reply.mock.calls[0]![2])).toBe('This still drops the error on line 10.\n\n<!-- pierre:claude-review-pushback v=1 -->');
    const [row] = (await findingsOf(first)).filter((r: any) => r.id === finding.id);
    expect(row.pushback).toMatchObject({ status: 'posted', byReviewId: id, manual: true });
    // A second click (the button came back after a remount): refused, nothing posted.
    expect(await postFollowUpReply(ctx, { accountId: 1, reviewId: id, priorFindingId: finding.id }, m)).toMatchObject({ kind: 'conflict', code: 'AlreadyPosted' });
    // A LATER run disputing the same thread: still one pushback ever.
    const again = await replyRun(pr, id, finding.id, 'reply_disputed', { trigger: 'manual', response: 'Still wrong.' });
    expect(await postFollowUpReply(ctx, { accountId: 1, reviewId: again, priorFindingId: finding.id }, m)).toMatchObject({ kind: 'conflict' });
    // And the auto run sees the record and skips.
    await setPost(true);
    const auto = await replyRun(pr, id, finding.id, 'reply_disputed');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: auto }, deps(), rdeps());
    expect(m.reply).toHaveBeenCalledTimes(1);
    expect(reply).not.toHaveBeenCalled();
  });

  it('two clicks at once post one reply', async () => {
    const { postFollowUpReply } = await import('./manual-reply.js');
    const { pr, first, finding } = await postedFinding();
    const id = await replyRun(pr, first, finding.id, 'reply_disputed', { trigger: 'manual' });
    const m = mdeps();
    const [a, b] = await Promise.all([
      postFollowUpReply(ctx, { accountId: 1, reviewId: id, priorFindingId: finding.id }, m),
      postFollowUpReply(ctx, { accountId: 1, reviewId: id, priorFindingId: finding.id }, m),
    ]);
    expect([a.kind, b.kind].sort()).toEqual(['conflict', 'done']);
    expect(m.reply).toHaveBeenCalledTimes(1);
  });

  it('after an auto pushback claimed the thread, Post reply is refused', async () => {
    const { postFollowUpReply } = await import('./manual-reply.js');
    await setPost(true);
    const { pr, first, finding } = await postedFinding();
    reply.mockImplementation(async () => ({ commentId: 'PB1' }));
    const id = await replyRun(pr, first, finding.id, 'reply_disputed');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps(), rdeps());
    expect(reply).toHaveBeenCalledTimes(1);
    const m = mdeps();
    expect(await postFollowUpReply(ctx, { accountId: 1, reviewId: id, priorFindingId: finding.id }, m)).toMatchObject({ kind: 'conflict', code: 'AlreadyPosted' });
    expect(m.reply).not.toHaveBeenCalled();
  });

  it('an UNCLEAR failure is never offered again; a clear refusal may be retried by hand (never by the auto run)', async () => {
    const { postFollowUpReply } = await import('./manual-reply.js');
    await setPost(true);
    // Unclear (a 502): the reply may be on GitHub.
    const a = await postedFinding();
    reply.mockImplementation(async () => {
      throw Object.assign(new Error('Bad gateway'), { status: 502 });
    });
    const ida = await replyRun(a.pr, a.first, a.finding.id, 'reply_disputed');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: a.pr, reviewId: ida }, deps(), rdeps());
    const [rowA] = (await findingsOf(a.first)).filter((r: any) => r.id === a.finding.id);
    expect(rowA.pushback).toMatchObject({ status: 'failed', refused: false });
    expect(await postFollowUpReply(ctx, { accountId: 1, reviewId: ida, priorFindingId: a.finding.id }, mdeps())).toMatchObject({ kind: 'conflict' });
    // Clear (a GraphQL refusal): nothing was created, so the reader may try again.
    const b = await postedFinding();
    reply.mockImplementation(async () => {
      throw Object.assign(new Error('Resource not accessible'), { name: 'GraphqlResponseError', errors: [{ type: 'FORBIDDEN' }] });
    });
    const idb = await replyRun(b.pr, b.first, b.finding.id, 'reply_disputed');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: b.pr, reviewId: idb }, deps(), rdeps());
    const [rowB] = (await findingsOf(b.first)).filter((r: any) => r.id === b.finding.id);
    expect(rowB.pushback).toMatchObject({ status: 'failed', refused: true });
    const m = mdeps();
    expect(await postFollowUpReply(ctx, { accountId: 1, reviewId: idb, priorFindingId: b.finding.id }, m)).toMatchObject({ kind: 'done', result: { status: 'posted' } });
    expect(m.reply).toHaveBeenCalledTimes(1);
  });

  it('Post reply (accepted) answers AND resolves, and blocks auto resolve', async () => {
    const { postFollowUpReply } = await import('./manual-reply.js');
    const { pr, first, finding } = await postedFinding();
    const id = await replyRun(pr, first, finding.id, 'reply_accepted', { trigger: 'manual' });
    const m = mdeps();
    const order: string[] = [];
    m.reply.mockImplementation(async () => (order.push('reply'), { commentId: 'MAN2' }));
    m.resolve.mockImplementation(async () => void order.push('resolve'));
    const out = await postFollowUpReply(ctx, { accountId: 1, reviewId: id, priorFindingId: finding.id }, m);
    expect(out).toMatchObject({ kind: 'done', result: { status: 'resolved', commentId: 'MAN2' } });
    expect(order).toEqual(['reply', 'resolve']);
    expect(String(m.reply.mock.calls[0]![2])).toBe('Fair, a follow-up PR works.\n\n<!-- pierre:claude-review-finding v=1 -->');
    const [row] = (await findingsOf(first)).filter((r: any) => r.id === finding.id);
    expect(row.autoResolve).toMatchObject({ status: 'resolved', outcome: 'reply_accepted', manual: true, byReviewId: id });
    expect(await postFollowUpReply(ctx, { accountId: 1, reviewId: id, priorFindingId: finding.id }, m)).toMatchObject({ kind: 'conflict' });
    await setPost(true);
    const auto = await replyRun(pr, id, finding.id, 'reply_accepted');
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: auto }, deps(), rdeps());
    expect(reply).not.toHaveBeenCalled();
    expect(m.reply).toHaveBeenCalledTimes(1);
  });

  it('Post reply needs a reply status of this account\'s review', async () => {
    const { postFollowUpReply } = await import('./manual-reply.js');
    const { pr, first, finding } = await postedFinding();
    const id = await followUpRun(pr, first, finding.id, 'not_addressed');
    expect(await postFollowUpReply(ctx, { accountId: 1, reviewId: id, priorFindingId: finding.id }, mdeps())).toEqual({ kind: 'not_found' });
    const id2 = await replyRun(pr, first, finding.id, 'reply_disputed', { trigger: 'manual' });
    expect(await postFollowUpReply(ctx, { accountId: 2, reviewId: id2, priorFindingId: finding.id }, mdeps())).toEqual({ kind: 'not_found' });
  });

  it('manual runs and the switch off write nothing', async () => {
    await setPost(true);
    const a = await postedFinding();
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: a.pr, reviewId: await replyRun(a.pr, a.first, a.finding.id, 'reply_accepted', { trigger: 'manual' }) }, deps(), rdeps());
    const b = await postedFinding();
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: b.pr, reviewId: await replyRun(b.pr, b.first, b.finding.id, 'reply_disputed', { trigger: 'manual' }) }, deps(), rdeps());
    const c = await postedFinding();
    await setPost(false);
    await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: c.pr, reviewId: await replyRun(c.pr, c.first, c.finding.id, 'reply_disputed') }, deps(), rdeps());
    expect(reply).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
  });

  // ---- "Resolve my Limn threads when addressed" (path B): the reader's own PR, any run ----

  describe('own PRs ("Resolve my Limn threads when addressed")', () => {
    const ar = () => import('./auto-resolve.js');
    const rowOf = async (x: { first: number; finding: any }) =>
      (await findingsOf(x.first)).find((r: any) => r.id === x.finding.id);

    it('is ON by default: a MANUAL run on my own PR replies, THEN resolves, with posting and auto resolve off', async () => {
      await settings.setWorkspaceAutoReview(ctx, 1, wsId, { autoPost: { resolveOwnPrs: true } });
      const x = await postedFinding();
      await setPost(false);
      // The claim is written BEFORE the GitHub reply.
      let seenAtReply: any = 'unset';
      reply.mockImplementation(async () => {
        seenAtReply = (await rowOf(x)).autoResolve;
        return { commentId: 'RPL9' };
      });
      const id = await followUpRun(x.pr, x.first, x.finding.id, 'addressed', 'manual');
      const out = await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: x.pr, reviewId: id }, deps(), rdeps());
      expect(out).toEqual({ resolved: [x.finding.id], failed: [] });
      expect(seenAtReply).toMatchObject({ status: 'resolving', why: 'own_pr', byReviewId: id });
      expect(resolve).toHaveBeenCalledWith(1, x.thread.githubNodeId);
      const body = String(reply.mock.calls[0]![2]);
      expect(body.startsWith('Addressed in abcdef1.')).toBe(true);
      expect(body).toContain('Resolved by Ensemble’s Claude review.');
      expect(body).not.toContain(AUTO_POST_FOOTER);
      const { isLimnPostedComment } = await import('../../db/review-threads-for-review.js');
      expect(isLimnPostedComment({ body, databaseId: null, authorLogin: 'me' }, undefined, 'me')).toBe(true);
      expect(await rowOf(x)).toMatchObject({ autoResolve: { status: 'resolved', why: 'own_pr', replyCommentId: 'RPL9' } });
      expect(settle).toHaveBeenCalled();
      expect(notePrChanged).toHaveBeenCalledWith(1, [x.pr]);
      // Never twice: a second call (a pair's other half, a later run) writes nothing.
      const again = await followUpRun(x.pr, id, x.finding.id, 'addressed', 'manual');
      await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: x.pr, reviewId: again }, deps(), rdeps());
      await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: x.pr, reviewId: id }, deps(), rdeps());
      expect(reply).toHaveBeenCalledTimes(1);
    });

    it('a draft of my own counts too; a closed one does not', async () => {
      await setPost(true, { resolveOwnPrs: true });
      const d = await postedFinding();
      await db.update(schema.pullRequests).set({ isDraft: true }).where((await import('drizzle-orm')).eq(schema.pullRequests.id, d.pr)).execute();
      await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: d.pr, reviewId: await followUpRun(d.pr, d.first, d.finding.id, 'addressed', 'manual') }, deps(), rdeps());
      expect(reply).toHaveBeenCalledTimes(1);
      const c = await postedFinding();
      await db.update(schema.pullRequests).set({ state: 'closed' }).where((await import('drizzle-orm')).eq(schema.pullRequests.id, c.pr)).execute();
      await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: c.pr, reviewId: await followUpRun(c.pr, c.first, c.finding.id, 'addressed', 'manual') }, deps(), rdeps());
      expect(reply).toHaveBeenCalledTimes(1);
      expect((await rowOf(c)).autoResolve).toBeNull();
    });

    // Paths A/B only: these fixtures' findings carry no synced comment link, so the team fold (path C,
    // below) cannot place them on a thread either.
    it("paths A/B: a teammate's PR, the switch off, or a thread that is not my Limn's: nothing", async () => {
      await setPost(true, { resolveOwnPrs: true, scope: 'all' });
      // A teammate's PR (my Limn posted there): a manual run never resolves.
      const t = await postedFinding({ prAuthor: 'alice' });
      await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: t.pr, reviewId: await followUpRun(t.pr, t.first, t.finding.id, 'addressed', 'manual') }, deps(), rdeps());
      // My PR, but the thread was started by someone else (a teammate's Limn, same words + marker).
      const o = await postedFinding({ threadAuthor: 'alice' });
      await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: o.pr, reviewId: await followUpRun(o.pr, o.first, o.finding.id, 'addressed', 'manual') }, deps(), rdeps());
      // My PR, the switch off.
      const f = await postedFinding();
      await setPost(true, { resolveOwnPrs: false });
      await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: f.pr, reviewId: await followUpRun(f.pr, f.first, f.finding.id, 'addressed', 'manual') }, deps(), rdeps());
      expect(reply).not.toHaveBeenCalled();
      expect(resolve).not.toHaveBeenCalled();
      for (const x of [t, o, f]) expect((await rowOf(x)).autoResolve).toBeNull();
    });

    it('rides every run: an auto run with posting off, and "Review and post" via the post path', async () => {
      await setPost(false, { resolveOwnPrs: true });
      // Posting off: seed the inline post by hand-claiming it through a pressed run.
      const x = await postedFindingPressed();
      await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: x.pr, reviewId: await followUpRun(x.pr, x.first, x.finding.id, 'no_longer_applies') }, deps(), rdeps());
      expect(reply).toHaveBeenCalledTimes(1);
      expect(String(reply.mock.calls[0]![2])).toMatch(/^No longer applies as of abcdef1\./);
      expect((await rowOf(x)).autoResolve).toMatchObject({ status: 'resolved', why: 'own_pr' });
    });

    it('a failure is recorded and never retried', async () => {
      await setPost(true, { resolveOwnPrs: true });
      const x = await postedFinding();
      reply.mockImplementation(async () => {
        throw new Error('Resource not accessible by integration');
      });
      const id = await followUpRun(x.pr, x.first, x.finding.id, 'addressed', 'manual');
      await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: x.pr, reviewId: id }, deps(), rdeps());
      expect((await rowOf(x)).autoResolve).toMatchObject({ status: 'failed', why: 'own_pr', error: 'Resource not accessible by integration' });
      await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: x.pr, reviewId: await followUpRun(x.pr, id, x.finding.id, 'addressed', 'manual') }, deps(), rdeps());
      expect(reply).toHaveBeenCalledTimes(1);
      expect(resolve).not.toHaveBeenCalled();
    });

    it("PATH C: on ANY open PR, an Ensemble thread the team fold holds addressed is resolved — never a thread without the marker", async () => {
      await setPost(true, { resolveOwnPrs: true, scope: 'all' });
      // A teammate's PR: my Ensemble's finding, its thread matched by its posted comment id (as sync stores it).
      const t = await postedFinding({ prAuthor: 'alice' });
      const { eq } = await import('drizzle-orm');
      await db.update(schema.claudeReviewFindings).set({ githubCommentId: `9${t.pr}` }).where(eq(schema.claudeReviewFindings.id, t.finding.id)).execute();
      const id = await followUpRun(t.pr, t.first, t.finding.id, 'addressed', 'manual');
      const out = await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: t.pr, reviewId: id }, deps(), rdeps());
      expect(out?.resolved).toEqual([t.finding.id]);
      expect(resolve).toHaveBeenCalledWith(1, t.thread.githubNodeId);
      expect(String(reply.mock.calls[0]![2])).toContain('Resolved by Ensemble’s Claude review.');
      expect((await rowOf(t)).autoResolve).toMatchObject({ status: 'resolved', why: 'team', byReviewId: id });
      // Never twice.
      await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: t.pr, reviewId: id }, deps(), rdeps());
      expect(reply).toHaveBeenCalledTimes(1);
      // A thread whose root carries no Ensemble marker (a person's words): never touched.
      const n = await postedFinding({ prAuthor: 'alice', marker: false });
      await db.update(schema.claudeReviewFindings).set({ githubCommentId: `9${n.pr}` }).where(eq(schema.claudeReviewFindings.id, n.finding.id)).execute();
      await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: n.pr, reviewId: await followUpRun(n.pr, n.first, n.finding.id, 'addressed', 'manual') }, deps(), rdeps());
      expect(reply).toHaveBeenCalledTimes(1);
      expect((await rowOf(n)).autoResolve).toBeNull();
      // The switch off: nothing.
      const f = await postedFinding({ prAuthor: 'alice' });
      await db.update(schema.claudeReviewFindings).set({ githubCommentId: `9${f.pr}` }).where(eq(schema.claudeReviewFindings.id, f.finding.id)).execute();
      await setPost(true, { resolveOwnPrs: false, scope: 'all' });
      await (await ar()).maybeAutoResolveFindings(ctx, { accountId: 1, prId: f.pr, reviewId: await followUpRun(f.pr, f.first, f.finding.id, 'addressed', 'manual') }, deps(), rdeps());
      expect(reply).toHaveBeenCalledTimes(1);
    });

    it('rootIsEnsemble reads the OLDEST comment only', async () => {
      const { rootIsEnsemble } = await ar();
      expect(rootIsEnsemble([{ body: 'x <!-- pierre:claude-review-finding v=1 -->', createdAt: 1 }, { body: 'reply', createdAt: 2 }])).toBe(true);
      expect(rootIsEnsemble([{ body: 'reply <!-- pierre:claude-review v=1 -->', createdAt: 2 }, { body: 'a person', createdAt: 1 }])).toBe(false);
      expect(rootIsEnsemble([])).toBe(false);
    });

    /** postedFinding, posted by a "Review and post" press (works with auto-posting off). */
    async function postedFindingPressed() {
      const { findingCommentBody } = await import('../post-review.js');
      const pr = await makePr({ author: 'me' });
      const first = await run(pr, [{ severity: 'blocker', title: 'Null deref', path: 'src/p.ts' }], 'pressed');
      await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: first }, deps(), rdeps());
      const [f] = await findingsOf(first);
      expect(f.postedAt).not.toBeNull();
      const [th] = await db
        .insert(schema.reviewThreads)
        .values({ prId: pr, githubNodeId: `RT_r${pr}`, path: 'src/p.ts', isResolved: false, derivedState: 'likely_addressed', createdAt: new Date() })
        .returning()
        .execute();
      await db
        .insert(schema.reviewComments)
        .values({
          prId: pr,
          threadId: th.id,
          githubNodeId: `RC_r${pr}`,
          databaseId: `9${pr}`,
          authorId: users.me,
          body: findingCommentBody({ body: f.body, editedBody: null, suggestion: null }, { footer: AUTO_POST_FOOTER }),
          createdAt: new Date(),
        })
        .execute();
      return { pr, first, finding: f, thread: th };
    }
  });
});

describe("a teammate's verdict owed: posting under 'mine' (docs/TEAM-REVIEW.md § 4)", () => {
  const teammateReview = async (prId: number, headSha: string, by: string) =>
    db
      .insert(schema.claudeReviews)
      .values({
        accountId: 1,
        prId,
        headSha,
        status: 'succeeded',
        model: 'claude-opus-5-5',
        kind: 'teammate',
        sourceUserId: users[by],
        sourceReviewNodeId: `PRR_${prId}_${headSha}_${by}`,
        postedAt: new Date(),
        verdict: 'COMMENT',
      })
      .execute();
  const facts = (prId: number) => ap.readAutoPostPrFacts(ctx, deps(), 1, wsId, prId);

  beforeAll(async () => {
    const [u] = await db.insert(schema.users).values({ githubLogin: 'sam', githubNodeId: 'U_sam', isBot: false }).returning().execute();
    users.sam = u.id;
  });

  it("a 'moved' pick-up (a teammate's Limn reviewed an older head) posts for a reader not asked and not taking part", async () => {
    const pr = await makePr({ author: 'alice' });
    await teammateReview(pr, 'OLD', 'sam');
    expect(await facts(pr)).toMatchObject({ limnMovedNoVerdict: true });
    const id = await run(pr, [{ severity: 'blocker', title: 'Moved bug' }]);
    expect(await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, deps())).toMatchObject({ kind: 'done' });
    expect(postReview).toHaveBeenCalledTimes(1);
  });

  it("the author's own Limn review at the head makes it the reader's too", async () => {
    const pr = await makePr({ author: 'alice' });
    await teammateReview(pr, 'HEAD', 'alice');
    expect(await facts(pr)).toMatchObject({ authorLimnAtHead: true });
    expect((await facts(pr))?.limnMovedNoVerdict).toBeUndefined();
  });

  it("not owed: a non-author teammate's Limn review is already at the head, or no Limn review at all", async () => {
    const given = await makePr({ author: 'alice' });
    await teammateReview(given, 'OLD', 'sam');
    await teammateReview(given, 'HEAD', 'sam');
    const f = await facts(given);
    expect(f?.limnMovedNoVerdict).toBeUndefined();
    expect(f?.authorLimnAtHead).toBeUndefined();
    expect(ap.autoPostEligibility(f!, 'mine')).toBe('not_yours');
    const none = await makePr({ author: 'alice' });
    expect(ap.autoPostEligibility((await facts(none))!, 'mine')).toBe('not_yours');
  });
});

describe("the author's own-PR verdict on the marker (ov=)", () => {
  const withImpact = (level: 'high' | 'low') => ({ ...deps(), impactLevel: vi.fn(async () => level) });
  const sentOv = () => postReview.mock.calls[0]![0].limnMeta?.ownPrVerdict;

  it('rides the post only under the auto-verdict switch and an impact level the workspace approves', async () => {
    try {
      for (const [autoVerdict, level, high, expected] of [
        [true, 'low', false, 'APPROVE'],
        [false, 'low', false, undefined],
        [true, 'high', false, undefined],
        [true, 'high', true, 'APPROVE'],
      ] as const) {
        await setPost(true, { autoVerdict, approveImpact: { high, medium: true, low: true } });
        postReview.mockClear();
        const pr = await makePr({ author: 'me' });
        const id = await run(pr, [{ severity: 'question', title: `Why ${pr}?` }], 'auto', 'APPROVE');
        await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: pr, reviewId: id }, withImpact(level));
        expect(postReview.mock.calls[0]![0].verdict).toBe('COMMENT');
        expect(sentOv(), `${autoVerdict} ${level} ${high}`).toBe(expected);
      }
      // A blocker asks for changes whatever the impact.
      await setPost(true, { autoVerdict: true, approveImpact: { high: false, medium: false, low: false } });
      postReview.mockClear();
      const blocked = await makePr({ author: 'me' });
      const id = await run(blocked, [{ severity: 'blocker', title: 'Own bug' }]);
      await ap.maybeAutoPostReview(ctx, { accountId: 1, prId: blocked, reviewId: id }, withImpact('high'));
      expect(sentOv()).toBe('REQUEST_CHANGES');
    } finally {
      await setPost(true, { autoVerdict: true, approveImpact: { high: true, medium: true, low: true } });
    }
  });
});
