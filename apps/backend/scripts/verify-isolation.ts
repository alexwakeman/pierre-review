// Cross-account IDOR isolation check (query-layer; no HTTP needed).
//
// Seeds TWO accounts each owning a repo + PR + event, then asserts every
// account-scoped reader only returns the caller's data and every id-addressed
// getter returns null/false for another account's resources. The app runs one local
// account now, but every table still carries accountId and every query still scopes
// by it; this keeps that scoping honest for a database with more than one account.
//
// Run against a throwaway sqlite DB (never your real one):
//   DATABASE_URL=/tmp/pierre-iso.sqlite DISABLE_SCHEDULER=true \
//     pnpm --filter @pierre-review/backend exec tsx scripts/verify-isolation.ts
import { rmSync } from 'node:fs';
import { config } from '../src/config.js';

if (!config.dbPath || config.dbPath.includes('pierre-review.sqlite')) {
  console.error(
    'Refusing to run: set DATABASE_URL to a throwaway path (not the real DB).',
  );
  process.exit(1);
}
// Delete any stale DB BEFORE importing client.ts — it opens the connection at
// module load, so importing it first would leave us deleting an open file.
for (const suffix of ['', '-shm', '-wal']) {
  rmSync(config.dbPath + suffix, { force: true });
}

const { runMigrations } = await import('../src/db/run-migrations.js');
const { closeDb, db, schema } = await import('../src/db/client.js');
const q = await import('../src/db/queries.js');
const { and, eq, inArray } = await import('drizzle-orm');

await runMigrations();

const now = new Date();
const { accounts, repos, pullRequests, events } = schema;

// account 1 is seeded by migration 0008 (placeholder local account); add #2.
await db
  .insert(accounts)
  .values({ id: 2, githubUserId: 'U_b', githubLogin: 'bob', isLocal: false })
  .execute();

async function seed(accountId: number, tag: string) {
  const [repo] = await db
    .insert(repos)
    .values({ accountId, owner: `org${tag}`, name: `repo${tag}`, githubNodeId: `R_${tag}` })
    .returning()
    .execute();
  const [pr] = await db
    .insert(pullRequests)
    .values({
      githubNodeId: `PR_${tag}`,
      accountId,
      repoId: repo!.id,
      number: 1,
      title: `PR for ${tag}`,
      state: 'open',
      isDraft: false,
      openedAt: now,
      updatedAt: now,
    })
    .returning()
    .execute();
  await db
    .insert(events)
    .values({
      accountId,
      repoId: repo!.id,
      prId: pr!.id,
      type: 'pr_opened',
      occurredAt: now,
      dedupeKey: `pr_opened:PR_${tag}`,
    })
    .execute();
  return { repoId: repo!.id, prId: pr!.id, nodeId: `R_${tag}` };
}

const A = await seed(1, 'A');
const B = await seed(2, 'B');

// ── WORKSPACES MUST EXIST BEFORE ANYTHING SCOPED RUNS ───────────────────────────
// ⚠ THE SCRIPT INSERTS ITS ACCOUNTS DIRECTLY, AFTER MIGRATING AN EMPTY DB, so migration 0044's
// Default backfill (which walks the accounts that existed at migration time) never sees them and
// neither account gets a Default workspace. Without this call half the assertions below would be
// asserting over an account with NO workspace at all — every listing empty, every write a no-op,
// every negative check passing for the wrong reason. It is the single largest vacuity risk in
// this file.
const defaultA = await q.ensureDefaultWorkspace(1);
const defaultB = await q.ensureDefaultWorkspace(2);
// The membership repair is what puts the seeded repos INTO those workspaces (they were inserted
// straight into `repos`, bypassing upsertRepo's in-transaction membership insert). Every scoped
// read below resolves through it, so run it once up front rather than relying on a side effect.
await q.ensureRepoMemberships(1);
await q.ensureRepoMemberships(2);
// The scope object every bot getter now takes: `workspaceId` decides who counts as a bot,
// `repoIds` narrows which data is measured.
const scopeA = await q.resolveWorkspaceScope(1, defaultA);
const scopeB = await q.resolveWorkspaceScope(2, defaultB);

const from = new Date(now.getTime() - 30 * 86_400_000);
const to = new Date(now.getTime() + 86_400_000);
const win = {
  from,
  to,
  repoIds: null,
  userIds: null,
  types: null,
  statuses: null,
  reviewStates: null,
  excludeBots: false,
  excludeStale: false,
};

let pass = 0;
let fail = 0;
const check = (label: string, cond: boolean): void => {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.log(`  ✗ FAIL: ${label}`);
  }
};

const tlA = await q.getTimeline({ accountId: 1, workspaceId: scopeA.workspaceId, ...win });
const tlB = await q.getTimeline({ accountId: 2, workspaceId: scopeB.workspaceId, ...win });
check("getTimeline(A) returns only A's PR", tlA.prs.length === 1 && tlA.prs[0]!.id === A.prId);
check("getTimeline(A) returns only A's events", tlA.events.every((e) => e.prId === A.prId));
check("getTimeline(B) returns only B's PR", tlB.prs.length === 1 && tlB.prs[0]!.id === B.prId);
check("getTimeline(A) excludes B's PR", !tlA.prs.some((p) => p.id === B.prId));

// pr-focus tab path: prIds returns exactly the requested PR (+ its events) for the owner,
// and leaks nothing when the id belongs to another account (the accountId scope still binds).
const tlAown = await q.getTimeline({
  accountId: 1,
  workspaceId: scopeA.workspaceId,
  ...win,
  prIds: [A.prId],
});
check(
  'getTimeline(A, prIds=[A.pr]) returns exactly A.pr',
  tlAown.prs.length === 1 && tlAown.prs[0]!.id === A.prId,
);
const tlAcross = await q.getTimeline({
  accountId: 1,
  workspaceId: scopeA.workspaceId,
  ...win,
  prIds: [B.prId],
});
check(
  'getTimeline(A, prIds=[B.pr]) leaks nothing (IDOR blocked)',
  tlAcross.prs.length === 0 && tlAcross.events.length === 0,
);

const opA = await q.getOpenPrs({ accountId: 1, repoIds: null, userIds: null });
check("getOpenPrs(A) returns only A's open PR", opA.length === 1 && opA[0]!.id === A.prId);
const opCross = await q.getOpenPrs({ accountId: 1, repoIds: [B.repoId], userIds: null });
check('getOpenPrs(A, repoIds=[B.repo]) leaks nothing', opCross.length === 0);

const reposA = await q.listRepos(1);
check("listRepos(A) returns only A's repo", reposA.length === 1 && reposA[0]!.id === A.repoId);
const nodesA = await q.getAddedRepoNodeIds(1);
check("getAddedRepoNodeIds(A) excludes B's node", nodesA.has(A.nodeId) && !nodesA.has(B.nodeId));

check('getPrDetail(A.pr, A) returns the PR', (await q.getPrDetail(A.prId, 1))?.id === A.prId);
check('getPrDetail(B.pr, A) returns null (IDOR blocked)', (await q.getPrDetail(B.prId, 1)) === null);
// The repo's panel in Repos & workspaces (GET /api/repos/:id/overview) and its Bot scoring switch.
{
  const { getRepoOverview } = await import('../src/db/repo-overview.js');
  const { setRepoBotScoring } = await import('../src/db/repo-bot-scoring.js');
  check('getRepoOverview(A.repo, A) returns the overview', (await getRepoOverview(1, A.repoId))?.repoId === A.repoId);
  check('getRepoOverview(B.repo, A) returns null (IDOR blocked)', (await getRepoOverview(1, B.repoId)) === null);
  check('setRepoBotScoring(B.repo) as A is refused', (await setRepoBotScoring(1, B.repoId, true)) === false);
}
// A repo's Code tab (GET /api/repos/:id/code/tree|file): the repo row is the only ownership gate
// before git is touched.
{
  const { getBrowseRepo } = await import('../src/db/repo-code.js');
  check('getBrowseRepo(A.repo, A) returns the repo', (await getBrowseRepo(A.repoId, 1))?.id === A.repoId);
  check('getBrowseRepo(B.repo, A) returns null (IDOR blocked)', (await getBrowseRepo(B.repoId, 1)) === null);
}

check(
  'getMentionCandidates(A.pr, A) returns candidates',
  Array.isArray(await q.getMentionCandidates(A.prId, 1)),
);
check(
  'getMentionCandidates(B.pr, A) returns null (IDOR blocked)',
  (await q.getMentionCandidates(B.prId, 1)) === null,
);

// The PR pane's review waits (GET /api/prs/:id/review-waits) — id-addressed, so ownership → null → 404.
const { getPrTabSummaries } = await import('../src/db/pr-tab-summaries.js');
const tabSumA = await getPrTabSummaries(1, [A.prId, B.prId]);
check("getPrTabSummaries(A, [A.pr, B.pr]) returns only A's PR", tabSumA.length === 1 && tabSumA[0]!.id === A.prId);
check('getPrTabSummaries(A, [B.pr]) returns nothing (IDOR blocked)', (await getPrTabSummaries(1, [B.prId])).length === 0);
check('getPrReviewWaits(A.pr, A) returns the waits', (await q.getPrReviewWaits(A.prId, 1)) != null);
check('getPrReviewWaits(B.pr, A) returns null (IDOR blocked)', (await q.getPrReviewWaits(B.prId, 1)) === null);
// "Ask someone else" (GET /api/prs/:id/reviewer-candidate) — the ownership half only: the own-PR
// call reaches CODEOWNERS over the network, which this script does not.
check(
  'getReviewerCandidate(B.pr, A) returns null (IDOR blocked)',
  (await q.getReviewerCandidate(B.prId, 1)) === null,
);
// "Someone else" (GET /api/prs/:id/askable-people) — DB only, so both halves.
const { getAskablePeople } = await import('../src/db/askable-people.js');
check('getAskablePeople(A.pr, A) returns the people', (await getAskablePeople(A.prId, 1, null)) != null);
check('getAskablePeople(B.pr, A) returns null (IDOR blocked)', (await getAskablePeople(B.prId, 1, null)) === null);
check(
  "getAskablePeople(A.pr, A, B's workspace) falls back to A's Default",
  (await getAskablePeople(A.prId, 1, defaultB))?.workspaceId === defaultA,
);

check('markPrViewed(A.pr, A) succeeds', (await q.markPrViewed(A.prId, 1)) === true);
check('markPrViewed(B.pr, A) returns false (IDOR blocked)', (await q.markPrViewed(B.prId, 1)) === false);

check(
  'getRepoAnalytics(A.repo, A) returns the repo',
  (await q.getRepoAnalytics(1, A.repoId))?.repoId === A.repoId,
);
check(
  'getRepoAnalytics(B.repo, A) returns null (IDOR blocked)',
  (await q.getRepoAnalytics(1, B.repoId)) === null,
);

const mergersA = await q.getMergers(1);
check("getMergers(A) excludes B's repo", !mergersA.some((m) => m.repoId === B.repoId));

// Activity Feed: each account's feed must contain only its own events (cross-account IDOR).
//
// This used to flip `inboxWatch: true` on BOTH repos first, because `getFeed` took a
// `watchedOnly` flag and would otherwise have returned nothing — which would have made the
// "excludes B's events" check pass VACUOUSLY, for the wrong reason. That axis is gone: every
// repo of an account is live, so both repos' events are in scope by construction and the only
// thing that can be excluding B's row here is the accountId predicate.
const feedA = await q.getFeed(1, { daysBefore: 14 });
check(
  "getFeed(A) returns only A's events",
  feedA.events.length === 1 && feedA.events[0]!.prId === A.prId,
);
check("getFeed(A) excludes B's events", !feedA.events.some((e) => e.repoId === B.repoId));

// Activity aggregate: each account's activity console must contain only its own repos.
const activityB = await q.getActivity(2, scopeB);
check(
  "getActivity(B) returns only B's repo",
  activityB.repos.length === 1 && activityB.repos[0]!.repoId === B.repoId,
);
check(
  "getActivity(B) excludes A's repo",
  !activityB.repos.some((r) => r.repoId === A.repoId),
);
// The transposed scope again: B's own workspace, narrowed to A's repo id off the wire.
const activityCross = await q.getActivity(2, { workspaceId: defaultB, repoIds: [A.repoId] });
check(
  "getActivity(B, repoIds=[A.repo]) leaks nothing",
  !activityCross.repos.some((r) => r.repoId === A.repoId),
);

// Consolidated Feed: A's stream must reference only A's repos/PRs (it composes
// getMyTurn + getFeed + the unresolved-threads reader, all accountId-scoped).
const cfA = await q.getConsolidatedFeed(1, { workspaceId: defaultA });
check(
  "getConsolidatedFeed(A) references only A's repos",
  !cfA.items.some((i) => i.repoId === B.repoId || i.prId === B.prId),
);

// Repo-scoped Claude reviews: B cannot read A's repo's reviews (IDOR blocked).
const crCross = await q.listClaudeReviewsByRepo(A.repoId, 2);
check('listClaudeReviewsByRepo(A.repo, B) leaks no PRs', crCross.prs.length === 0);

check('deleteRepo(B.repo, A) returns false (IDOR blocked)', (await q.deleteRepo(B.repoId, 1)) === false);
check("B's repo survives A's delete attempt", (await q.listRepos(2)).length === 1);

// Bulk-resolve bot threads (Phase 3 write path): a review-bot thread on A's PR is resolvable
// by A but INVISIBLE to B — getResolvableBotThreads scopes via the PR→account join.
const [botUser] = await db
  .insert(schema.users)
  .values({ githubLogin: 'coderabbitai', githubNodeId: 'U_cr', isBot: true })
  .returning()
  .execute();
await db
  .insert(schema.reviewThreads)
  .values({
    githubNodeId: 'RT_iso_A',
    prId: A.prId,
    path: 'x.ts',
    line: 1,
    isResolved: false,
    isOutdated: false,
    derivedState: 'likely_addressed',
    originalCommenterId: botUser!.id,
    createdAt: now,
  })
  .execute();
const rbtOwn = await q.getResolvableBotThreads(A.prId, 1);
check(
  'getResolvableBotThreads(A.pr, A) returns the addressed bot thread',
  rbtOwn.length === 1 && rbtOwn[0]!.threadNodeId === 'RT_iso_A',
);
const rbtCross = await q.getResolvableBotThreads(A.prId, 2);
check('getResolvableBotThreads(A.pr, B) leaks nothing (IDOR blocked)', rbtCross.length === 0);

// Scope-wide variant (item 3 "clear the stale-bot backlog"): getResolvableBotThreadsForScope
// generalizes the per-PR getter to a whole workspace. Same PR→account ownership join, so A sees
// its seeded thread and B sees nothing even when handed A's repo ids. The threadIds=[] "resolve
// nothing" landmine is preserved across the scope variant too.
const scopeOwn = await q.getResolvableBotThreadsForScope(1, scopeA);
check(
  'getResolvableBotThreadsForScope(A, A’s workspace) includes A’s seeded bot thread',
  scopeOwn.threads.some((t) => t.threadNodeId === 'RT_iso_A') && scopeOwn.totalEligible >= 1,
);
// The transposed scope: account B's OWN workspace, narrowed to A's repo id. `repoIds` arrives off
// the wire, so this is exactly the shape a hand-edited URL produces.
const scopeCross = await q.getResolvableBotThreadsForScope(2, {
  workspaceId: defaultB,
  repoIds: [A.repoId],
});
check(
  'getResolvableBotThreadsForScope(B, A.repo) leaks nothing (IDOR blocked)',
  scopeCross.threads.length === 0 && scopeCross.totalEligible === 0,
);
const scopeEmptySel = await q.getResolvableBotThreadsForScope(1, scopeA, []);
check(
  'getResolvableBotThreadsForScope(A, threadIds=[]) resolves nothing (landmine preserved)',
  scopeEmptySel.threads.length === 0 && scopeEmptySel.totalEligible === 0,
);

// ── THE BOT OBJECT: `workspace_reviewers`, ONE row per (account, workspace, actor) ───────────
// The 0042/0043 two-table split is GONE: judgement, vendor identity and price now share a row.
// That removes a table boundary which used to make "a judgement write cannot touch identity" a
// database fact, so everything below tests it as CODE DISCIPLINE instead — which is precisely why
// each pair is written out rather than assumed.
//
// `workspaceId` arrives in a REQUEST BODY, so it is a first-class attack surface: every write is
// probed in BOTH directions (a foreign workspace id, and a foreign actor).

// Read a stored row directly. Reading the RETURN VALUE of the write under test would prove only
// that the function returns what it says it wrote; the row scan is what proves what landed.
async function reviewerRow(
  accountId: number,
  workspaceId: number,
  userId: number,
): Promise<Record<string, unknown> | undefined> {
  const rows = await db.select().from(schema.workspaceReviewers).execute();
  return (rows as Record<string, unknown>[]).find(
    (r) =>
      r.accountId === accountId && r.workspaceId === workspaceId && r.authorUserId === userId,
  );
}

// A manual judgement on account 1 for the bot reviewer (originator of RT_iso_A).
const ovA = await q.setWorkspaceReviewer(1, botUser!.id, {
  workspaceId: defaultA,
  automated: true,
});
check(
  'setWorkspaceReviewer(A, A’s workspace, botUser) writes a manual judgement',
  ovA?.source === 'manual' && ovA?.automated === true,
);
// A judgement-only patch must NOT stamp the identity provenance flag. With one table this is the
// only thing left separating "not a bot here" from "un-name the vendor".
check(
  'the judgement write left identity provenance on auto',
  ovA?.identitySource === 'auto',
);
const idA = await q.setWorkspaceReviewer(1, botUser!.id, {
  workspaceId: defaultA,
  kind: 'coderabbit',
  label: 'CodeRabbit',
});
check(
  'setWorkspaceReviewer(A, kind/label) writes the identity and stamps identitySource manual',
  idA?.kind === 'coderabbit' && idA?.identitySource === 'manual',
);
check(
  'the identity write left the judgement provenance manual and automated true',
  idA?.source === 'manual' && idA?.automated === true,
);

// listDetectedReviewers is workspace-scoped: A sees the bot (it originated a thread), B doesn't.
const drA = await q.listDetectedReviewers(1, scopeA);
check(
  'listDetectedReviewers(A) includes A’s bot reviewer and echoes the resolved workspace',
  drA.reviewers.some((r: { userId: number }) => r.userId === botUser!.id) &&
    drA.workspaceId === defaultA,
);
const drB = await q.listDetectedReviewers(2, scopeB);
check(
  "listDetectedReviewers(B) excludes A's reviewer (IDOR blocked)",
  !drB.reviewers.some((r: { userId: number }) => r.userId === botUser!.id),
);
// …including when B explicitly NAMES A's repo id. `repoIds` arrives off the wire, so the scope is
// intersected with the WORKSPACE's membership. Without that intersection this is a straight
// cross-tenant read of another account's bot rows — and, because `author_user_id` points at the
// GLOBAL `users` table, of its contributors' logins, display names and avatars.
const drCross = await q.listDetectedReviewers(2, {
  workspaceId: defaultB,
  repoIds: [A.repoId],
});
check(
  'listDetectedReviewers(B, repoIds=[A.repo]) leaks nothing (IDOR blocked)',
  drCross.reviewers.length === 0 && drCross.repoIds.length === 0,
);
check(
  'listDetectedReviewers(A, repoIds=[A.repo]) DOES return A’s reviewer (the scan above is not vacuous)',
  (
    await q.listDetectedReviewers(1, { workspaceId: defaultA, repoIds: [A.repoId] })
  ).reviewers.some((r: { userId: number }) => r.userId === botUser!.id),
);

// ── THE TWO PROVENANCE FLAGS MUST NOT REACH EACH OTHER ──────────────────────────
// A "not a bot" must not null the vendor kind. That WAS the shipped bug behind the old two-table
// split, and the merged row can no longer prevent it with a constraint — only the narrowed `set:`
// object can, so it is asserted on the stored row.
await q.setWorkspaceReviewer(1, botUser!.id, { workspaceId: defaultA, automated: false });
const afterNotBot = await reviewerRow(1, defaultA, botUser!.id);
check(
  'a "not a bot" judgement leaves kind, label AND identitySource untouched',
  afterNotBot?.automated === false &&
    afterNotBot?.kind === 'coderabbit' &&
    afterNotBot?.label === 'CodeRabbit' &&
    afterNotBot?.identitySource === 'manual',
);
// …and the mirror: an identity edit must not restate the judgement.
await q.setWorkspaceReviewer(1, botUser!.id, {
  workspaceId: defaultA,
  label: 'CodeRabbit (renamed)',
});
const afterRename = await reviewerRow(1, defaultA, botUser!.id);
check(
  'an identity edit leaves automated/role/source untouched',
  afterRename?.automated === false &&
    afterRename?.source === 'manual' &&
    afterRename?.label === 'CodeRabbit (renamed)',
);
// Restore the automated verdict for the analytics checks below.
await q.setWorkspaceReviewer(1, botUser!.id, { workspaceId: defaultA, automated: true });

// A write naming ANOTHER tenant's WORKSPACE must 404 rather than land. The composite FK
// `(workspace_id, account_id) → workspaces(id, account_id)` would also reject it, but a constraint
// violation is a 500 — the query layer's own ownership check is what makes it a 404, and this pair
// is what proves the check exists rather than the FK carrying it.
check(
  'setWorkspaceReviewer(A, B’s workspace) returns null (foreign workspace → 404)',
  (await q.setWorkspaceReviewer(1, botUser!.id, {
    workspaceId: defaultB,
    automated: false,
  })) === null,
);
check(
  'setWorkspaceReviewer(B, A’s workspace) returns null (foreign workspace → 404)',
  (await q.setWorkspaceReviewer(2, botUser!.id, {
    workspaceId: defaultA,
    automated: false,
  })) === null,
);
check(
  "account 2's attempted write left account 1's judgement intact",
  (await reviewerRow(1, defaultA, botUser!.id))?.automated === true,
);
// Direct row scan: no workspace_reviewers row may exist under account 2 at all yet.
check(
  'no workspace_reviewers row was written for account 2',
  !((await db.select().from(schema.workspaceReviewers).execute()) as { accountId: number }[]).some(
    (r) => r.accountId === 2,
  ),
);

// ⚠ THE CROSS-ACCOUNT CHECKS ABOVE ARE COVERED SEVERAL TIMES OVER (the workspace-ownership check,
// the footprint gate, and the composite FK), which makes each one individually unfalsifiable — a
// mutation run removing any single guard still passes. The two SAME-ACCOUNT rules below are the
// ones nothing else can stand in for.
//
// 1. ANTI-FABRICATION. An actor with no review, thread or comment anywhere in the workspace must
//    not get a row. It matters because a row IS the bot object and the listing is row-driven — a
//    fabricated pair would render a stranger's login, display name and avatar (from the GLOBAL
//    `users` table) inside this account's settings.
const [ghostUser] = await db
  .insert(schema.users)
  .values({ githubLogin: 'never-touched-this-workspace', githubNodeId: 'U_ghost', isBot: false })
  .returning()
  .execute();
check(
  'setWorkspaceReviewer(A, an actor with NO footprint in the workspace) returns null',
  (await q.setWorkspaceReviewer(1, ghostUser!.id, {
    workspaceId: defaultA,
    automated: true,
  })) === null,
);
check(
  'no workspace_reviewers row was fabricated for that actor (the return value alone proves nothing)',
  (await reviewerRow(1, defaultA, ghostUser!.id)) === undefined,
);

// 2. MISMATCHED SCOPE — new under the workspace model, and a wider surface than before.
//    `listDetectedReviewers` is the ONE function that WRITES rows keyed to `workspaceId` off a
//    footprint derived from `repoIds`, so a transposed pair does not merely read the wrong repos:
//    it fabricates bot objects in a workspace the actor has never touched. A's second workspace is
//    EMPTY, so a row keyed to it can only have come from A.repoId leaking through the narrowing.
// ⚠ THE SECOND WORKSPACE MUST OWN A REPO OF ITS OWN, or this whole sub-block is VACUOUS. With an
// EMPTY second workspace, "the narrowing was bounded by the membership" and "the narrowing was
// ignored entirely" produce the SAME answer — the empty set — so a mutation dropping the
// intersection passes. MEASURED: it did. The other repo is what makes the two outcomes different
// ([] vs [otherRepo]).
const wsOtherA = await q.createWorkspace(1, 'Other A');
const [otherRepoA] = await db
  .insert(repos)
  .values({ accountId: 1, owner: 'orgA', name: 'repoA2', githubNodeId: 'R_A2' })
  .returning()
  .execute();
await q.assignReposToWorkspace(wsOtherA.id, 1, [otherRepoA!.id]);
const beforeMismatch = (
  (await db.select().from(schema.workspaceReviewers).execute()) as { workspaceId: number }[]
).length;
const mismatched = await q.listDetectedReviewers(1, {
  workspaceId: wsOtherA.id,
  repoIds: [A.repoId], // a repo of A's DEFAULT workspace, not of wsOtherA
});
check(
  'listDetectedReviewers(A, wsOther, repoIds=[a repo of another workspace]) returns nothing',
  mismatched.reviewers.length === 0 && mismatched.repoIds.length === 0,
);
check(
  'and it wrote NO row keyed to the other workspace (anti-fabrication under a transposed scope)',
  (await reviewerRow(1, wsOtherA.id, botUser!.id)) === undefined &&
    ((await db.select().from(schema.workspaceReviewers).execute()) as unknown[]).length ===
      beforeMismatch,
);
// The same transposition through the RESOLVER must bound itself the same way — that is where the
// intersection is contractual; the check above is the defence in depth behind it. The assertion is
// deliberately on BOTH sides: not merely "empty", but "empty AND not the workspace's own repo",
// which is what a dropped intersection would return.
const boundedScope = await q.resolveWorkspaceScope(1, wsOtherA.id, [A.repoId]);
check(
  'resolveWorkspaceScope(A, wsOther, narrow=[a repo of another workspace]) yields NO repos',
  boundedScope.workspaceId === wsOtherA.id &&
    boundedScope.repoIds.length === 0 &&
    !boundedScope.repoIds.includes(otherRepoA!.id),
);
// The positive control: the SAME resolver call with the workspace's OWN repo does return it, so
// the check above is not passing because narrowing always yields nothing.
const boundedOwn = await q.resolveWorkspaceScope(1, wsOtherA.id, [otherRepoA!.id]);
check(
  'resolveWorkspaceScope(A, wsOther, narrow=[its own repo]) DOES return it (positive control)',
  boundedOwn.repoIds.length === 1 && boundedOwn.repoIds[0] === otherRepoA!.id,
);

// ── THE RESETS ARE WRITES TOO ───────────────────────────────────────────────────
// DELETE /api/bot-reviewers/:userId/{judgement,identity}?workspaceId= are the way back to auto.
// Unscoped they would rewrite another tenant's row AND report success; `accountId` is in the
// predicate, so B matches nothing — and the row scan, not the return value, is what proves it.
check(
  'resetWorkspaceReviewerJudgement(B, A’s workspace) returns null (foreign workspace → 404)',
  (await q.resetWorkspaceReviewerJudgement(2, botUser!.id, defaultA)) === null,
);
check(
  "account 1's row SURVIVED account 2's reset attempt, still manual",
  (await reviewerRow(1, defaultA, botUser!.id))?.source === 'manual',
);
// ⚠ DIRTY THE ROW TO A NON-MANUAL, NON-DERIVED STATE BEFORE THE IDENTITY RESET, or the "left the
// judgement untouched" check below is vacuous twice over: a `source: 'manual'` row is skipped by
// the classifier anyway, and an identical rewrite is invisible because sqlite stores `updated_at`
// at one-second granularity.
await db
  .update(schema.workspaceReviewers)
  .set({ automated: false, role: 'quality_check', source: 'behavioral' })
  .where(
    and(
      eq(schema.workspaceReviewers.accountId, 1),
      eq(schema.workspaceReviewers.workspaceId, defaultA),
      eq(schema.workspaceReviewers.authorUserId, botUser!.id),
    ),
  )
  .execute();
check(
  'resetWorkspaceReviewerIdentity(B, A’s workspace) returns null (foreign workspace → 404)',
  (await q.resetWorkspaceReviewerIdentity(2, botUser!.id, defaultA)) === null,
);
// Positive control — and it must come back AUTO-DERIVED, not merely blanked: the reset re-runs the
// classifier identity-half-only in the same request, so the vendor's own label returns in place of
// the human's 'CodeRabbit (renamed)'. A clear-only reset would leave kind null forever and read as
// "delete the vendor".
const resetIdA = await q.resetWorkspaceReviewerIdentity(1, botUser!.id, defaultA);
check(
  'resetWorkspaceReviewerIdentity(A) re-derives the vendor and hands provenance back to auto',
  resetIdA?.identitySource === 'auto' &&
    resetIdA?.kind === 'coderabbit' &&
    resetIdA?.label === 'CodeRabbit',
);
// …and it touched NEITHER half of the judgement. The row must still carry the DIRTIED values
// above — a judgement re-derivation would have put them back to automated/review, which is exactly
// what makes this falsifiable.
const afterIdReset = await reviewerRow(1, defaultA, botUser!.id);
check(
  'the identity reset left the judgement columns untouched',
  afterIdReset?.automated === false &&
    afterIdReset?.role === 'quality_check' &&
    afterIdReset?.source === 'behavioral',
);
// The judgement reset is the mirror: it re-derives automated/role and must not disturb the
// identity it now shares a row with.
const resetJA = await q.resetWorkspaceReviewerJudgement(1, botUser!.id, defaultA);
check(
  'resetWorkspaceReviewerJudgement(A) re-derives the judgement from the vendor login',
  resetJA?.automated === true && resetJA?.source !== 'manual',
);
check(
  'a judgement reset leaves the vendor identity (kind AND label) intact',
  resetJA?.kind === 'coderabbit' && resetJA?.label === 'CodeRabbit',
);
// Restore the manual automated verdict for the analytics checks below.
await q.setWorkspaceReviewer(1, botUser!.id, { workspaceId: defaultA, automated: true });

// ── COST: THE ONE COLUMN NOTHING DERIVES ────────────────────────────────────────
// A price is money the user typed, so it takes the same ownership gate as everything else on the
// row AND one more rule the others do not have: it is PER WORKSPACE, so a write must name exactly
// one row and leave the same actor's rows in other workspaces byte-identical.
check(
  'setReviewerCost(B, A’s workspace) returns null (foreign workspace → 404)',
  (await q.setReviewerCost(2, botUser!.id, defaultA, 99)) === null,
);
check(
  'setReviewerCost(A, A’s workspace) succeeds (positive control)',
  (await q.setReviewerCost(1, botUser!.id, defaultA, 99)) !== null,
);
const costRows = (await db.select().from(schema.workspaceReviewers).execute()) as {
  accountId: number;
  workspaceId: number;
  authorUserId: number;
  monthlyCents: number | null;
}[];
check(
  'the price landed on A’s own row and nothing was written under account 2',
  costRows.some(
    (r) =>
      r.accountId === 1 &&
      r.workspaceId === defaultA &&
      r.authorUserId === botUser!.id &&
      r.monthlyCents === 9900,
  ) && !costRows.some((r) => r.accountId === 2),
);
// The int4 CLAMP. Unbounded, Postgres RAISES `integer out of range` (a 500) while SQLite's 64-bit
// integers accept the value happily — the same request succeeding locally and 500ing in cloud is
// the divergence class this is here to keep closed.
check(
  'setReviewerCost clamps to the int4 cents ceiling (no dialect divergence)',
  (await q.setReviewerCost(1, botUser!.id, defaultA, 99_999_999_999))?.costMonthlyUsd ===
    21474836.47,
);
check(
  'setReviewerCost(null) clears the price without deleting the row or its identity',
  (await q.setReviewerCost(1, botUser!.id, defaultA, null))?.costMonthlyUsd === null &&
    (await reviewerRow(1, defaultA, botUser!.id))?.kind === 'coderabbit',
);
// 0 is a REAL price ("we pay nothing"), not "unset" — a `||` anywhere on this path collapses it.
check(
  'setReviewerCost(0) stores a real zero, distinct from null',
  (await q.setReviewerCost(1, botUser!.id, defaultA, 0))?.costMonthlyUsd === 0,
);
// `cost_model` shares the price's writer and its ownership gate — a foreign workspace can set
// neither the number nor its reading rule.
check(
  'setReviewerCost(B, A’s workspace, per_seat) returns null (foreign workspace → 404)',
  (await q.setReviewerCost(2, botUser!.id, defaultA, 29, 'per_seat')) === null &&
    (await reviewerRow(1, defaultA, botUser!.id))?.costModel === 'flat',
);
check(
  'setReviewerCost(A, per_seat) stores the reading rule beside the unit',
  (await q.setReviewerCost(1, botUser!.id, defaultA, 29, 'per_seat'))?.costModel === 'per_seat',
);
check(
  'setReviewerCost(null) resets the reading rule to flat in the same write',
  (await q.setReviewerCost(1, botUser!.id, defaultA, null)) !== null &&
    (await reviewerRow(1, defaultA, botUser!.id))?.costModel === 'flat',
);
// Restore the pre-existing state for the checks below (a real zero, flat).
await q.setReviewerCost(1, botUser!.id, defaultA, 0);

// ── SEAT COUNT: the read-time input to every per-seat price ─────────────────────
// `workspaceHumanSeatCount` reaches the GLOBAL `users` table through `pull_requests.author_id`,
// so its tenancy rests entirely on the accountId predicate + the `workspace_repos
// (repo_id, account_id)` join. A human PR author is seeded for A; B computing over A's workspace
// id must see ZERO — never A's headcount, and never a 404-shaped existence oracle.
const [seatHuman] = await db
  .insert(schema.users)
  .values({ githubLogin: 'seat-human', githubNodeId: 'U_seat', isBot: false })
  .returning()
  .execute();
await db
  .insert(schema.pullRequests)
  .values({
    githubNodeId: 'PR_seat_A',
    accountId: 1,
    repoId: A.repoId,
    number: 2,
    title: 'seat fixture',
    state: 'open',
    isDraft: false,
    authorId: seatHuman!.id,
    openedAt: now,
    updatedAt: now,
  })
  .execute();
check(
  'workspaceHumanSeatCount(A) counts A’s human PR author (positive control — not vacuous)',
  (await q.workspaceHumanSeatCount(1, defaultA)) === 1,
);
check(
  'workspaceHumanSeatCount(B, A’s workspace id) is 0 (foreign workspace yields nothing)',
  (await q.workspaceHumanSeatCount(2, defaultA)) === 0,
);
check(
  "workspaceHumanSeatCount(B, B's own workspace) does not count A's author",
  (await q.workspaceHumanSeatCount(2, defaultB)) === 0,
);
// The exclusion routes through the WORKSPACE verdict: botUser is automated in defaultA (restored
// above), so a PR it authors adds no seat.
await db
  .insert(schema.pullRequests)
  .values({
    githubNodeId: 'PR_seat_bot',
    accountId: 1,
    repoId: A.repoId,
    number: 3,
    title: 'bot-authored',
    state: 'open',
    isDraft: false,
    authorId: botUser!.id,
    openedAt: now,
    updatedAt: now,
  })
  .execute();
check(
  'workspaceHumanSeatCount(A) excludes the workspace-classified bot author',
  (await q.workspaceHumanSeatCount(1, defaultA)) === 1,
);

// ── WORKSPACE CRUD (CORE) ───────────────────────────────────────────────────────
// `workspaces` + `workspace_repos` are account-scoped; every getter/writer filters accountId and
// every id-addressed mutator verifies ownership → false/empty/'not_found' for a foreign workspace.
const wsA = await q.createWorkspace(1, 'Workspace A');
await q.assignReposToWorkspace(wsA.id, 1, [A.repoId]);
const wsB = await q.createWorkspace(2, 'Workspace B');
await q.assignReposToWorkspace(wsB.id, 2, [B.repoId]);

const listA = await q.listWorkspaces(1);
check(
  "listWorkspaces(A) returns A's own workspaces with the Default first",
  listA.length >= 2 && listA[0]!.isDefault === true && listA.some((w) => w.id === wsA.id),
);
check(
  "listWorkspaces(A) excludes B's workspaces",
  !listA.some((w) => w.id === wsB.id || w.id === defaultB),
);
check(
  "listWorkspaces(A) never surfaces B's repo in any membership",
  !listA.some((w) => w.repoIds.includes(B.repoId)),
);
check(
  'getWorkspaceRepoIds(wsA, A) returns A.repo',
  (await q.getWorkspaceRepoIds(wsA.id, 1)).length === 1,
);
check(
  'getWorkspaceRepoIds(wsA, B) leaks nothing (IDOR blocked)',
  (await q.getWorkspaceRepoIds(wsA.id, 2)).length === 0,
);

// B cannot rename / delete / assign into A's workspace.
check(
  'renameWorkspace(wsA, B) returns false (IDOR blocked)',
  (await q.renameWorkspace(wsA.id, 2, 'hacked')) === false,
);
check(
  "A's workspace name survives B's rename attempt",
  (await q.listWorkspaces(1)).find((w) => w.id === wsA.id)!.name === 'Workspace A',
);
await q.assignReposToWorkspace(wsA.id, 2, [B.repoId]);
check(
  "B's assign into A's workspace is a no-op",
  (await q.getWorkspaceRepoIds(wsA.id, 1)).length === 1 &&
    (await q.getWorkspaceRepoIds(wsA.id, 1))[0] === A.repoId,
);
// …and A naming B's REPO is a no-op too — the repo-ownership filter, not the FK, is what keeps
// this a silent drop rather than a 500.
await q.assignReposToWorkspace(wsA.id, 1, [B.repoId]);
check(
  "A's assign of B's repo is dropped (repo ownership filter)",
  !(await q.getWorkspaceRepoIds(wsA.id, 1)).includes(B.repoId) &&
    (await q.getWorkspaceRepoIds(wsB.id, 2)).includes(B.repoId),
);
check(
  "deleteWorkspace(wsA, B) returns 'not_found' (IDOR blocked)",
  (await q.deleteWorkspace(wsA.id, 2)) === 'not_found',
);
check(
  "A's workspace survives B's delete attempt",
  (await q.listWorkspaces(1)).some((w) => w.id === wsA.id),
);
// The Default is NOT deletable — a distinct state from "not yours", because the route must render
// a 409 rather than a 404.
check(
  "deleteWorkspace(A's default, A) returns 'is_default'",
  (await q.deleteWorkspace(defaultA, 1)) === 'is_default',
);

// THE MISMATCHED-SCOPE CASE. A stale bookmark, a shared URL, or a hand-edited `?workspace=` can
// name another tenant's id. It must resolve to the CALLER's own Default — never 404 (an existence
// oracle over another tenant's workspace ids) and never to B's repos.
const mismatchedScope = await q.resolveWorkspaceScope(1, defaultB);
check(
  "resolveWorkspaceScope(A, B's workspace id) resolves to A's OWN default",
  mismatchedScope.workspaceId === defaultA,
);
check(
  "resolveWorkspaceScope(A, B's workspace id) yields NONE of B's repos",
  !mismatchedScope.repoIds.includes(B.repoId),
);
const mismatchedScopeB = await q.resolveWorkspaceScope(2, wsA.id);
check(
  "resolveWorkspaceScope(B, A's workspace id) resolves to B's OWN default (blocked both ways)",
  mismatchedScopeB.workspaceId === defaultB && !mismatchedScopeB.repoIds.includes(A.repoId),
);
check(
  'resolveWorkspaceScope(A, garbage) also resolves to the default rather than throwing',
  (await q.resolveWorkspaceScope(1, 'not-a-number')).workspaceId === defaultA,
);
// The repo → workspace direction is ownership-bound too: a foreign repo yields null, never
// another tenant's workspace id.
check(
  'workspaceScopeForRepo(A, A.repo) resolves A’s own workspace',
  (await q.workspaceScopeForRepo(1, A.repoId))?.repoIds[0] === A.repoId,
);
check(
  'workspaceScopeForRepo(A, B.repo) returns null (IDOR blocked)',
  (await q.workspaceScopeForRepo(1, B.repoId)) === null,
);

// ── THE DELETE CASCADE MUST NOT EAT PRICES ──────────────────────────────────────
// `workspace_reviewers` cascades from `workspaces`, so a bare DELETE would destroy every manual
// judgement, every manual vendor name and every `monthly_cents` in the workspace — money the user
// typed — while the repos survive. deleteWorkspace re-homes both first. Seed a priced reviewer row
// in wsA (the actor has a footprint via A.repo, which is a member of wsA right now) and delete it.
await q.setWorkspaceReviewer(1, botUser!.id, { workspaceId: wsA.id, automated: true });
await q.setReviewerCost(1, botUser!.id, wsA.id, 42);
check(
  'the doomed workspace really holds a priced reviewer row (the check below is not vacuous)',
  (await reviewerRow(1, wsA.id, botUser!.id))?.monthlyCents === 4200,
);
// Default already holds a row for this actor, at price 0 — so this is also the COLLISION case, and
// the rule is that Default's existing row WINS and is left untouched.
check(
  "Default's own row for that actor is the collision foil",
  (await reviewerRow(1, defaultA, botUser!.id))?.monthlyCents === 0,
);
// ⚠ THE COLLISION CASE ALONE CANNOT PROVE THE RE-HOME HAPPENED. When Default already holds a row,
// "re-homed then skipped on conflict" and "never re-homed at all" leave identical state, so a
// mutation deleting the whole re-home loop passes. A SECOND actor, priced in wsA and ABSENT from
// Default, is the only thing that distinguishes them: after the delete its price must be sitting
// in Default. Without this, the money-loss failure mode §1.2 exists to close is untested.
const [bot2] = await db
  .insert(schema.users)
  .values({ githubLogin: 'greptileai', githubNodeId: 'U_gr', isBot: true })
  .returning()
  .execute();
await db
  .insert(schema.reviewThreads)
  .values({
    githubNodeId: 'RT_iso_A2',
    prId: A.prId,
    path: 'y.ts',
    line: 2,
    isResolved: false,
    isOutdated: false,
    derivedState: 'untouched',
    originalCommenterId: bot2!.id,
    createdAt: now,
  })
  .execute();
await q.setWorkspaceReviewer(1, bot2!.id, { workspaceId: wsA.id, automated: true, });
await q.setWorkspaceReviewer(1, bot2!.id, { workspaceId: wsA.id, label: 'Greptile (ours)' });
await q.setReviewerCost(1, bot2!.id, wsA.id, 7);
check(
  'the second actor is priced in wsA and ABSENT from Default (the re-home check is falsifiable)',
  (await reviewerRow(1, wsA.id, bot2!.id))?.monthlyCents === 700 &&
    (await reviewerRow(1, defaultA, bot2!.id)) === undefined,
);
check("deleteWorkspace(wsA, A) returns 'deleted'", (await q.deleteWorkspace(wsA.id, 1)) === 'deleted');
check(
  "wsA's repo was re-homed to Default rather than orphaned",
  (await q.getWorkspaceRepoIds(defaultA, 1)).includes(A.repoId),
);
check(
  "Default's pre-existing reviewer row survived the re-home unchanged (collision: Default wins)",
  (await reviewerRow(1, defaultA, botUser!.id))?.monthlyCents === 0,
);
check(
  "the NON-colliding actor's manual label AND price were re-homed into Default, not cascaded away",
  (await reviewerRow(1, defaultA, bot2!.id))?.monthlyCents === 700 &&
    (await reviewerRow(1, defaultA, bot2!.id))?.label === 'Greptile (ours)',
);
check(
  'no reviewer row is left keyed to the deleted workspace',
  (await reviewerRow(1, wsA.id, botUser!.id)) === undefined &&
    (await reviewerRow(1, wsA.id, bot2!.id)) === undefined,
);
check(
  'no membership row is left keyed to the deleted workspace',
  (await q.getWorkspaceRepoIds(wsA.id, 1)).length === 0,
);

// ── Bot analytics, all taking a BotScope ────────────────────────────────────────
// `workspaceId` decides who counts as a bot, `repoIds` narrows what is measured. The single object
// is what stops a caller measuring one workspace's data through another's verdicts.
const scopeANow = await q.resolveWorkspaceScope(1, defaultA);
const anA = await q.getBotAnalytics(1, 'rolling_30', scopeANow);
check(
  'getBotAnalytics(A) surfaces the account-1 bot thread',
  anA.vendors.some((v) => v.kind === 'coderabbit'),
);
const anB = await q.getBotAnalytics(2, 'rolling_30', scopeB);
check('getBotAnalytics(B) surfaces no vendors (IDOR blocked)', anB.vendors.length === 0);
// The transposed scope: B's own workspace narrowed to A's repo.
const anCross = await q.getBotAnalytics(2, 'rolling_30', {
  workspaceId: defaultB,
  repoIds: [A.repoId],
});
check(
  'getBotAnalytics(B, repoIds=[A.repo]) leaks nothing (IDOR blocked)',
  anCross.vendors.length === 0,
);

// getBotDedupClusters: A resolves its PR; B gets null (ownership → 404).
check(
  'getBotDedupClusters(A.pr, A) returns a response',
  (await q.getBotDedupClusters(A.prId, 1)) !== null,
);
check(
  'getBotDedupClusters(A.pr, B) returns null (IDOR blocked)',
  (await q.getBotDedupClusters(A.prId, 2)) === null,
);

// ── Cross-team text search (search_index is accountId-denormalized) ─────────────
// Seed a search row for each account's PR sharing a common token; searchPrs must return only the
// caller's rows and leak nothing even when B is handed A's repo id.
const { searchPrs } = await import('../src/db/search.js');
await db
  .insert(schema.searchIndex)
  .values([
    { accountId: 1, repoId: A.repoId, prId: A.prId, kind: 'pr', refId: A.prId, body: 'isolationsearchtoken alpha payload', createdAt: now },
    { accountId: 2, repoId: B.repoId, prId: B.prId, kind: 'pr', refId: B.prId, body: 'isolationsearchtoken beta payload', createdAt: now },
  ])
  .execute();
const searchOwn = await searchPrs(1, {
  query: 'isolationsearchtoken',
  repoIds: scopeA.repoIds,
  limit: 50,
  offset: 0,
});
check(
  'searchPrs(A) returns only A’s hits',
  searchOwn.total === 1 && searchOwn.hits.every((h) => h.repoId === A.repoId && h.prId === A.prId),
);
check('searchPrs(A) excludes B’s hits', !searchOwn.hits.some((h) => h.repoId === B.repoId));
const searchCross = await searchPrs(2, { query: 'isolationsearchtoken', repoIds: [A.repoId], limit: 50, offset: 0 });
check(
  'searchPrs(B, repoIds=[A.repo]) leaks nothing (IDOR blocked)',
  searchCross.total === 0 && searchCross.hits.length === 0,
);

// ── Per-user contribution stats (getUserStats) ─────────────────────────────────
// `users` is a GLOBAL table, so the user id alone must grant nothing: every count binds
// pullRequests.accountId (PRs directly; reviews/comments through their parent PR). Seed a
// contributor who authored A's PR and reviewed it, then assert B asking about the SAME
// user id gets all zeros — the cross-account IDOR this route would otherwise open.
// A minute in the past: getUserStats windows on a HALF-OPEN `[from, to)` with `to = Date.now()`, and
// SQLite stores whole seconds, so a row seeded in the same second as the read is excluded.
const statsSeedAt = new Date(now.getTime() - 60_000);
const [contributor] = await db
  .insert(schema.users)
  .values({ githubLogin: 'contrib-iso', githubNodeId: 'U_contrib', isBot: false })
  .returning()
  .execute();
await db
  .update(pullRequests)
  .set({ authorId: contributor!.id })
  .where(eq(pullRequests.id, A.prId))
  .execute();
await db
  .insert(schema.reviews)
  .values({
    githubNodeId: 'RV_iso_A',
    prId: A.prId,
    authorId: contributor!.id,
    state: 'approved',
    submittedAt: statsSeedAt,
  })
  .execute();
await db
  .insert(schema.prComments)
  .values({
    githubNodeId: 'PC_iso_A',
    prId: A.prId,
    authorId: contributor!.id,
    body: 'iso',
    createdAt: statsSeedAt,
  })
  .execute();
// An INLINE review comment too, not just the issue-level one. `comments` sums two sources,
// and reviewComments reaches its tenant the most indirectly of the four queries — without a
// row here, deleting its accountId predicate would leave this suite green (the cross-account
// assertion below would still see 0 because there was nothing to leak). Seeding it, and
// asserting comments === 2, is what actually binds that predicate.
const [isoThread] = await db
  .select({ id: schema.reviewThreads.id })
  .from(schema.reviewThreads)
  .where(eq(schema.reviewThreads.githubNodeId, 'RT_iso_A'))
  .limit(1)
  .execute();
await db
  .insert(schema.reviewComments)
  .values({
    githubNodeId: 'RC_iso_A',
    threadId: isoThread!.id,
    prId: A.prId,
    authorId: contributor!.id,
    body: 'iso inline',
    createdAt: statsSeedAt,
  })
  .execute();
const usOwn = await q.getUserStats(1, contributor!.id);
check(
  'getUserStats(A, contributor) counts A’s PR + review + both comment sources',
  usOwn.prsOpen === 1 && usOwn.reviewsGiven === 1 && usOwn.comments === 2,
);
const usCross = await q.getUserStats(2, contributor!.id);
check(
  'getUserStats(B, A’s contributor) returns all zeros (IDOR blocked)',
  usCross.prsOpen === 0 &&
    usCross.prsMerged === 0 &&
    usCross.prsDraft === 0 &&
    usCross.prsClosed === 0 &&
    usCross.reviewsGiven === 0 &&
    usCross.comments === 0,
);
const usCrossRepo = await q.getUserStats(2, contributor!.id, [A.repoId]);
check(
  'getUserStats(B, repoIds=[A.repo]) leaks nothing (IDOR blocked)',
  usCrossRepo.prsOpen === 0 && usCrossRepo.reviewsGiven === 0 && usCrossRepo.comments === 0,
);
check(
  'getUserStats(A, repoIds=[]) short-circuits to zeros',
  (await q.getUserStats(1, contributor!.id, [])).prsOpen === 0,
);

// ── The posted-review-comment confirmation read (findPostedReviewComment) ───────
// This one lives in `sync/resync-after-write.ts`, not `db/queries.ts`, because it is the tail of
// a WRITE route rather than a read surface — which is exactly why it has to be named here: this
// script is the project's IDOR guarantee and it only walks the query layer, so an id-addressed
// read that sits outside that file is invisible to it unless imported explicitly. It is
// id-addressed twice over (a prId AND a GitHub comment id), reaches its tenant the long way
// round (reviewComments → pullRequests → repos.accountId), and its answer is what the route
// reports back as "your comment is visible", so a missing predicate would let one account
// confirm — and learn the local thread id of — another account's inline comment.
//
// `RC_iso_A` was seeded above on A's PR, so both directions have something real to find.
const { findPostedReviewComment, getPrSyncTarget } = await import(
  '../src/sync/resync-after-write.js'
);
const rcOwn = await findPostedReviewComment(A.prId, 1, 'nonexistent-db-id', 'RC_iso_A');
check(
  'findPostedReviewComment(A, A’s comment) finds it by node id',
  rcOwn != null && rcOwn.threadId === isoThread!.id,
);
const rcCross = await findPostedReviewComment(A.prId, 2, 'nonexistent-db-id', 'RC_iso_A');
check('findPostedReviewComment(B, A’s comment) returns null (IDOR blocked)', rcCross === null);

// ── The targeted-sync coordinate resolver (getPrSyncTarget) ─────────────────────
// Also outside db/queries.ts, so named here explicitly. It answers "which GitHub repo/PR
// does this local id point at" for the post-write resync AND the refresh route
// (POST /api/prs/:id/refresh), where its null IS the 404 — without the accountId
// predicate one tenant could aim a sync (and its token spend) at another's PR id.
const tgtOwn = await getPrSyncTarget(A.prId, 1);
check(
  'getPrSyncTarget(A, A’s PR) resolves its coordinates',
  tgtOwn != null && tgtOwn.repoId === A.repoId && tgtOwn.number === 1,
);
check(
  'getPrSyncTarget(B, A’s PR) returns null (IDOR blocked)',
  (await getPrSyncTarget(A.prId, 2)) === null,
);

// ── The post-write settle's facts read (getPrSettleFacts, sync/pr-settle.ts) ────
// Outside db/queries.ts, so named here. Every write route's settle tail, the background settle
// ladder, the merge-landed follow-up and the change-signal helper resolve a local PR id through
// it — and its answer decides whether this account's token is spent re-reading that PR from
// GitHub. Without the accountId predicates one tenant's write could aim a settle (and its token)
// at another's PR id, or read its head sha and merge state.
const { getPrSettleFacts } = await import('../src/sync/pr-settle.js');
const settleOwn = await getPrSettleFacts(A.prId, 1);
check(
  'getPrSettleFacts(A, A’s PR) resolves it',
  settleOwn != null && settleOwn.repoId === A.repoId && settleOwn.number === 1,
);
check(
  'getPrSettleFacts(B, A’s PR) returns null (IDOR blocked)',
  (await getPrSettleFacts(A.prId, 2)) === null,
);

// ── The change signal's id-LIST read (getPrRepoIds, sync/pr-settle.ts) ──────────
// Every write route raises the SPA change signal through it, and the workspace-wide bot-thread
// resolve hands it PR ids derived from a request body's thread ids. Its answer names which
// repo's `lastPrChangeAt` moves — keyed by the CALLER's accountId — so without the accountId
// predicates B could read A's repo ids (and stamp a signal under B for a repo B does not own).
const { getPrRepoIds } = await import('../src/sync/pr-settle.js');
check(
  'getPrRepoIds(A, [A’s PR]) resolves A’s repo',
  JSON.stringify(await getPrRepoIds(1, [A.prId])) === JSON.stringify([A.repoId]),
);
check(
  'getPrRepoIds(B, [A’s PR]) returns nothing (IDOR blocked)',
  (await getPrRepoIds(2, [A.prId])).length === 0,
);

// ── The unsettled-PR backstop / trunk-moved recheck selection (sync/unsettled-prs.ts) ──
// REPO-addressed rather than PR-addressed, and every row it returns is re-read from GitHub on
// this account's token and then WRITTEN BACK — so `(accountId, repoId)` both bind. A's seeded PR
// is open, non-draft and has a NULL merge state, so both directions are non-vacuous: drop the
// accountId predicate and the cross-account check FAILS rather than quietly returning nothing.
const { getRepoMergeStateTargets } = await import('../src/sync/unsettled-prs.js');
check(
  'getRepoMergeStateTargets(A, A’s repo, unsettled) resolves A’s PR',
  (await getRepoMergeStateTargets(1, A.repoId, 'unsettled')).some((t) => t.prId === A.prId),
);
check(
  'getRepoMergeStateTargets(B, A’s repo, unsettled) returns nothing (IDOR blocked)',
  (await getRepoMergeStateTargets(2, A.repoId, 'unsettled')).length === 0,
);
check(
  'getRepoMergeStateTargets(B, A’s repo, open) returns nothing (IDOR blocked)',
  (await getRepoMergeStateTargets(2, A.repoId, 'open')).length === 0,
);

// ── The settle sweep's stored-row read (sync/settle-sweep.ts) ────────────────────
// Repo-addressed: every row it returns is compared with GitHub's answer on this account's token,
// and a difference becomes a single-PR sync. A's seeded PR is open, so both directions are
// non-vacuous; asking by A's PR number too covers the "listed by number" half of the predicate.
{
  const { getSettleStoredPrs } = await import('../src/sync/settle-sweep.js');
  check(
    'getSettleStoredPrs(A, A’s repo) resolves A’s PR',
    (await getSettleStoredPrs(1, A.repoId, [])).some((s) => s.id === A.prId),
  );
  check(
    'getSettleStoredPrs(B, A’s repo, A’s numbers) returns nothing (IDOR blocked)',
    (await getSettleStoredPrs(2, A.repoId, [1, 2, 3])).length === 0,
  );
}

// ── The stale-CI nudge (nudgeStaleCiPending, sync/unsettled-prs.ts) ──────────────
// Repo-addressed like the selection above, and every PR it picks is handed to the settle ladder,
// i.e. re-read from GitHub on this account's token. A throwaway stale-`pending` PR of A's (no
// `ci_status_events` row = stale) makes both directions non-vacuous; B is asked FIRST so A's
// per-PR cooldown cannot be what makes B's answer 0. The ladders it arms are dropped straight
// after (their timers would otherwise try a GitHub read on these fake accounts).
{
  const { nudgeStaleCiPending } = await import('../src/sync/unsettled-prs.js');
  const { __resetPrSettle } = await import('../src/sync/pr-settle.js');
  const quiet = { info: () => {}, warn: () => {}, error: () => {} };
  const [stalePending] = await db
    .insert(pullRequests)
    .values({
      githubNodeId: 'PR_A_ci_pending',
      accountId: 1,
      repoId: A.repoId,
      number: 2,
      title: 'stale CI pending',
      state: 'open',
      isDraft: false,
      ciStatus: 'pending',
      openedAt: now,
      updatedAt: now,
    })
    .returning()
    .execute();
  try {
    check(
      'nudgeStaleCiPending(B, A’s repo) nudges nothing (IDOR blocked)',
      (await nudgeStaleCiPending(2, A.repoId, quiet)) === 0,
    );
    check(
      'nudgeStaleCiPending(A, A’s repo) nudges A’s stale-pending PR',
      (await nudgeStaleCiPending(1, A.repoId, quiet)) === 1,
    );
  } finally {
    __resetPrSettle();
    await db.delete(pullRequests).where(eq(pullRequests.id, stalePending!.id)).execute();
  }
}

// ── The Pending board's liveness resolve (db/pr-liveness.ts) ────────────────────
// The ONLY id-LIST-addressed read in the codebase whose ids arrive in a REQUEST BODY and are then
// spent on GitHub quota: POST /api/attention/liveness hands it whatever PR ids the client claims
// to be rendering, and every id that survives this resolve gets re-read from GitHub and written
// back. So the resolve IS the isolation boundary — a missing predicate would let one tenant aim
// another's token at a PR they can name, and (worse) UPDATE its row.
//
// TWO predicates, and each is checked separately because they fail differently:
//   accountId — the tenancy boundary. Its absence is a cross-account leak.
//   repoIds   — the resolved WORKSPACE's membership. Its absence is not a leak but is still a
//               contract break: a caller could freshen their own PRs from a workspace they did
//               not name, spending quota outside the board they claimed to be looking at.
// Both directions are seeded non-vacuously: A's PR exists, so removing either predicate turns a
// passing check into a failing one rather than into a quieter null.
const { getPrLivenessTargets } = await import('../src/db/pr-liveness.js');
const livenessOwn = await getPrLivenessTargets(1, [A.repoId], [A.prId]);
check(
  'getPrLivenessTargets(A, A’s repo, A’s PR) resolves it',
  livenessOwn.length === 1 && livenessOwn[0]!.prId === A.prId,
);
check(
  'getPrLivenessTargets(B, B’s repo, A’s PR id) returns nothing (IDOR blocked)',
  (await getPrLivenessTargets(2, [B.repoId], [A.prId])).length === 0,
);
check(
  'getPrLivenessTargets(B, A’s repo, A’s PR id) returns nothing — a named repo is not consent',
  (await getPrLivenessTargets(2, [A.repoId], [A.prId])).length === 0,
);
check(
  'getPrLivenessTargets(A, B’s repo, A’s PR id) returns nothing — the workspace scope binds too',
  (await getPrLivenessTargets(1, [B.repoId], [A.prId])).length === 0,
);
check(
  'getPrLivenessTargets(A, [], A’s PR id) resolves nothing — an empty scope never widens',
  (await getPrLivenessTargets(1, [], [A.prId])).length === 0,
);

// ── The approve route's review-request stamp (clearOwnReviewRequest) ────────────
// An id-addressed DELETE, which is why it is checked here rather than trusted: `review_requests`
// has no `account_id` column of its own (it reaches its tenant through `pr_id`), so the predicate
// is a subquery rather than something the schema enforces — exactly the shape that type-checks
// perfectly while deleting another tenant's row. Seeded on A's PR so BOTH directions are
// non-vacuous: remove the accountId predicate and the cross-account check FAILS.
const { clearOwnReviewRequest } = await import('../src/db/queries.js');
const [rrUser] = await db
  .insert(schema.users)
  .values({ githubLogin: 'iso-reviewer', githubNodeId: 'U_iso_reviewer' })
  .returning()
  .execute();
await db
  .insert(schema.reviewRequests)
  .values({ prId: A.prId, userId: rrUser!.id })
  .execute();
check(
  'clearOwnReviewRequest(B, A’s PR) deletes nothing (IDOR blocked)',
  (await clearOwnReviewRequest(A.prId, 2, rrUser!.id)) === 0,
);
check(
  'clearOwnReviewRequest(A, A’s PR) clears exactly the viewer’s own request',
  (await clearOwnReviewRequest(A.prId, 1, rrUser!.id)) === 1,
);

// ── ML severity labels (db/ml-labels.ts) ───────────────────────────────────────
// Two id-addressed reads that live OUTSIDE db/queries.ts, so — like findPostedReviewComment
// above — this script cannot see them unless they are imported by name.
//
// The assertions are seeded to be NON-VACUOUS in BOTH directions: a real label row is written
// onto A's inline comment, so deleting the accountId predicate from either getter makes a check
// FAIL rather than quietly still returning nothing. Note `mcl_account_target` is unique per
// (account, target_kind, target_id) and target ids are per-tenant local pks, so B genuinely can
// carry a row naming the SAME target id — which is exactly the cross-account read to block.
const { getPrMlLabels, getBotSeverityRollup, getMlBacklogForAccount, upsertMlLabels } =
  await import('../src/db/ml-labels.js');
const [isoThreadB] = await db
  .insert(schema.reviewThreads)
  .values({
    githubNodeId: 'RT_iso_B',
    prId: B.prId,
    path: 'src/b.ts',
    line: 1,
    isResolved: false,
    derivedState: 'untouched',
    // setWorkspaceReviewer refuses an actor with no FOOTPRINT in the workspace, and a footprint
    // is counted off threads/reviews/PR-comments — a review COMMENT alone does not create one.
    originalCommenterId: contributor!.id,
    createdAt: now,
  })
  .returning({ id: schema.reviewThreads.id })
  .execute();
const isoRc = await db
  .select({ id: schema.reviewComments.id })
  .from(schema.reviewComments)
  .where(eq(schema.reviewComments.githubNodeId, 'RC_iso_A'))
  .limit(1)
  .execute();
await upsertMlLabels([
  {
    accountId: 1,
    repoId: A.repoId,
    prId: A.prId,
    targetKind: 'review_comment',
    targetId: isoRc[0]!.id,
    authorUserId: contributor!.id,
    severity: 'major',
    severityOrd: 2,
    severityProb: 0.9,
    // The vendor's own claim, stored beside ours — irrelevant to isolation, but the write
    // shape is exhaustive on purpose so a new column cannot be added without a decision here.
    vendorSeverity: 'critical',
    vendorSeverityConfidence: 'high',
    categories: ['security'],
    categoryProbs: { security: 0.9 },
    isSummary: false,
    backend: 'test',
    modelVersion: 'test',
    bodyHash: 'h',
    targetCreatedAt: now,
  },
]);
// The badge index returns REVIEW bots' labels only (judged by the PR's home workspace), so the
// label's author must be a review bot there, or the "own" check fails for the wrong reason.
await q.setWorkspaceReviewer(1, contributor!.id, {
  workspaceId: (await q.workspaceScopeForRepo(1, A.repoId))!.workspaceId,
  automated: true,
});
const mlOwn = await getPrMlLabels(A.prId, 1);
check(
  'getPrMlLabels(A.pr, A) returns the stored label',
  mlOwn != null && mlOwn.length === 1 && mlOwn[0]!.severity === 'major',
);
check('getPrMlLabels(A.pr, B) returns null (IDOR blocked)', (await getPrMlLabels(A.prId, 2)) === null);
check('getPrMlLabels(B.pr, A) returns null (IDOR blocked)', (await getPrMlLabels(B.prId, 1)) === null);

// ── Push summaries (db/push-summaries.ts; docs/CLAUDE-REVIEW.md § Push summaries) ──
{
  const { getPrPushSummaries, getPushSummariesForPrs } = await import('../src/db/push-summaries.js');
  await db
    .insert(schema.claudeReviews)
    .values({
      accountId: 1,
      prId: A.prId,
      headSha: 'push_summary_head',
      status: 'succeeded',
      model: 'claude-opus-5-6',
      trigger: 'manual',
      pushSummary: 'A only.',
      createdAt: new Date(),
    })
    .execute();
  const own = await getPrPushSummaries(A.prId, 1);
  check('getPrPushSummaries(A.pr, A) returns the stored summary', own != null && own.some((s) => s.text === 'A only.'));
  check('getPrPushSummaries(A.pr, B) returns null (IDOR blocked)', (await getPrPushSummaries(A.prId, 2)) === null);
  check('getPrPushSummaries(B.pr, A) returns null (IDOR blocked)', (await getPrPushSummaries(B.prId, 1)) === null);
  check(
    'getPushSummariesForPrs(B, [A.pr]) reads nothing of A (account-scoped)',
    (await getPushSummariesForPrs(2, [A.prId])).size === 0,
  );
}

// The rollup is workspace-scoped, and a BotScope may only ever come from resolveWorkspaceScope —
// so the cross-account attempt is spelled the way a caller could actually spell it: B asking for
// A's repo id. resolveWorkspaceScope intersects with B's own membership, so the narrowing must
// come back empty and the rollup must count nothing.
// The rollup only counts actors the WORKSPACE calls bots — a stored label whose author is not
// (or is no longer) automated there is deliberately absent, so the fixture has to say so or the
// "own" assertion is vacuous for the wrong reason.
// Resolve through the repo, not through "the account's Default": earlier assertions in this
// file MOVE repos between workspaces, so Default is not reliably where the seeded repo lives by
// the time we get here — and a scope with no repos short-circuits the rollup, which would make
// both assertions below pass for the wrong reason.
const mlScopeA = (await q.workspaceScopeForRepo(1, A.repoId))!;
await q.setWorkspaceReviewer(1, contributor!.id, {
  workspaceId: mlScopeA.workspaceId,
  automated: true,
});
const rollupOwn = await getBotSeverityRollup(1, mlScopeA, true);
check(
  'getBotSeverityRollup(A) counts A’s label',
  rollupOwn.labelled === 1 && rollupOwn.totals.bySeverity.major === 1,
);
const rollupCross = await getBotSeverityRollup(
  2,
  await q.resolveWorkspaceScope(2, undefined, [A.repoId]),
  true,
);
check(
  'getBotSeverityRollup(B, repoIds=[A.repo]) leaks nothing (IDOR blocked)',
  rollupCross.repoIds.length === 0 && rollupCross.labelled === 0,
);
// ⚠ THE CHECK ABOVE IS VACUOUS ON ITS OWN, and that is worth spelling out because it looks
// like a real assertion: `resolveWorkspaceScope` intersects the requested narrowing with B's own
// membership, so the scope comes back EMPTY and the rollup short-circuits before it queries
// anything. Deleting the accountId predicate from the rollup leaves it green.
//
// This is the binding one. B gets its OWN label, on its OWN repo, authored by the SAME global
// user (users is a shared table, so one actor legitimately appears in both tenants). B's rollup
// must count exactly ONE — its own. Drop `accountId` (or `repoId`) from the scan and it counts
// two, and this fails.
const isoRcB = await db
  .insert(schema.reviewComments)
  .values({
    githubNodeId: 'RC_iso_B',
    threadId: isoThreadB!.id,
    prId: B.prId,
    authorId: contributor!.id,
    body: 'iso inline B',
    createdAt: now,
  })
  .returning({ id: schema.reviewComments.id })
  .execute();
const mlScopeB = (await q.workspaceScopeForRepo(2, B.repoId))!;
await q.setWorkspaceReviewer(2, contributor!.id, {
  workspaceId: mlScopeB.workspaceId,
  automated: true,
});
await upsertMlLabels([
  {
    accountId: 2,
    repoId: B.repoId,
    prId: B.prId,
    targetKind: 'review_comment',
    targetId: isoRcB[0]!.id,
    authorUserId: contributor!.id,
    severity: 'nit',
    severityOrd: 0,
    severityProb: 0.5,
    vendorSeverity: null,
    vendorSeverityConfidence: null,
    categories: ['nitpick'],
    categoryProbs: { nitpick: 0.5 },
    isSummary: false,
    backend: 'test',
    modelVersion: 'test',
    bodyHash: 'h',
    targetCreatedAt: now,
  },
]);
const rollupB = await getBotSeverityRollup(2, mlScopeB, true);
check(
  'getBotSeverityRollup(B) counts ONLY B’s label, not A’s (IDOR blocked)',
  rollupB.labelled === 1 && rollupB.totals.bySeverity.nit === 1 && rollupB.totals.bySeverity.major === 0,
);

// ── "What the bots are flagging" (getBotFlaggingComments / getBotOverlapClusters) ───────────
// The ML strip's drill-down. Two more readers OUTSIDE db/queries.ts — the second one in its own
// file (db/bot-overlap.ts) — so, like findPostedReviewComment above, this script cannot see them
// unless they are imported by name. They are the widest read surface on the Bots rail: one
// request re-runs the strip's whole windowed population scan and then hydrates a page of comment
// BODIES, PR titles and repo names, so a missing predicate hands over another tenant's review
// content, not just a count.
//
// ⚠ THE SCOPE OBJECTS BELOW ARE HAND-BUILT ON PURPOSE. `resolveWorkspaceScope` intersects the
// requested narrowing with the caller's own membership, so the "B asks for A's repo" spelling it
// produces comes back with `repoIds: []` and BOTH getters short-circuit before querying anything
// — green whether or not the accountId predicate exists (the same vacuity trap spelled out for
// getBotSeverityRollup above). Pairing B's own workspace id with A's repo id skips that
// intersection, which is the only shape in which the getters' OWN predicates are load-bearing.
// Both spellings are checked; only the second one is evidence.
const { getBotFlaggingComments } = await import('../src/db/ml-labels.js');
const { getBotOverlapClusters } = await import('../src/db/bot-overlap.js');
// No refinement: the whole selector population, which is the widest thing either getter returns.
const noRefine = { cell: null, disagree: null, authorUserIds: null };
const flagPage = { offset: 0, limit: 20 };

// The binding fixture is the one the rollup and the vendor-comments drill-down already use: the
// SAME global author labelled in BOTH tenants — `isoRc[0]` under A (severity `major`, the vendor
// declaring `critical`) and `isoRcB[0]` under B (severity `nit`, the vendor declaring NOTHING).
// Both fold to the `finding` bucket, so `{kind:'findings'}` is each side's whole population.
const flagA = await getBotFlaggingComments(
  1,
  { kind: 'findings' },
  noRefine,
  'rolling_30',
  mlScopeA,
  flagPage,
);
check(
  "getBotFlaggingComments(A) lists A's labelled comment and never B's",
  flagA.total === 1 &&
    flagA.items.length === 1 &&
    flagA.items[0]!.targetId === isoRc[0]!.id &&
    flagA.items[0]!.repoId === A.repoId &&
    !flagA.items.some((c) => c.targetId === isoRcB[0]!.id || c.repoId === B.repoId),
);
const flagB = await getBotFlaggingComments(
  2,
  { kind: 'findings' },
  noRefine,
  'rolling_30',
  mlScopeB,
  flagPage,
);
check(
  "getBotFlaggingComments(B) lists ONLY B's row, and its MATRIX describes only B's row",
  flagB.total === 1 &&
    flagB.items.length === 1 &&
    flagB.items[0]!.targetId === isoRcB[0]!.id &&
    flagB.items[0]!.mlLabel?.severity === 'nit' &&
    // The matrix is folded from the same population, so it is a second, independent readout of
    // the same leak: A's row is vendor-declared `critical` against our `major`, B's declares
    // nothing at all. One leaked row shows up here as declared/overCall 1 even if the list were
    // somehow filtered afterwards.
    flagB.matrix.total === 1 &&
    flagB.matrix.declared === 0 &&
    flagB.matrix.undeclared === 1 &&
    flagB.matrix.overCall === 0,
);
const flagCrossResolved = await getBotFlaggingComments(
  2,
  { kind: 'findings' },
  noRefine,
  'rolling_30',
  await q.resolveWorkspaceScope(2, undefined, [A.repoId]),
  flagPage,
);
check(
  'getBotFlaggingComments(B, resolveWorkspaceScope(narrow=[A.repo])) bounds the scope to nothing',
  flagCrossResolved.total === 0 && flagCrossResolved.items.length === 0,
);
// THE BINDING ONE. MEASURED: deleting `eq(mlCommentLabels.accountId, accountId)` from the
// population scan makes this report `total: 1` (A's `major` row) and fail.
const flagCross = await getBotFlaggingComments(
  2,
  { kind: 'findings' },
  noRefine,
  'rolling_30',
  { workspaceId: mlScopeB.workspaceId, repoIds: [A.repoId] },
  flagPage,
);
check(
  'getBotFlaggingComments(B, repoIds=[A.repo]) leaks nothing (IDOR blocked)',
  flagCross.total === 0 && flagCross.items.length === 0 && flagCross.matrix.total === 0,
);
// The bot refinement narrows the LIST — it must never become a second way to name a row. It is a
// LIST (the card-level "view all" states the exact bot set its total was summed over), so both the
// one-member and the multi-member spellings are checked here.
//
// Non-vacuous by construction: `contributor` is a GLOBAL user (the `users` table is shared) who
// authored a labelled comment in BOTH tenants, so B asking for that exact id is the closest a
// caller can get to naming A's row. It must still see exactly one — its own.
const flagByBot = await getBotFlaggingComments(
  2,
  { kind: 'findings' },
  { ...noRefine, authorUserIds: [contributor!.id] },
  'rolling_30',
  mlScopeB,
  flagPage,
);
check(
  'getBotFlaggingComments(B, refine.authorUserIds=[shared global user]) narrows to B’s row only',
  flagByBot.total === 1 &&
    flagByBot.filteredTotal === 1 &&
    flagByBot.items.length === 1 &&
    flagByBot.items[0]!.targetId === isoRcB[0]!.id &&
    !flagByBot.items.some((c) => c.targetId === isoRc[0]!.id || c.repoId === A.repoId),
);
// A SET containing a foreign bot alongside its own adds nothing: the extra id is still just a
// predicate over an already accountId-scoped scan, so widening the list cannot widen the tenancy.
const flagByBotSet = await getBotFlaggingComments(
  2,
  { kind: 'findings' },
  { ...noRefine, authorUserIds: [contributor!.id, botUser!.id, 999_999] },
  'rolling_30',
  mlScopeB,
  flagPage,
);
check(
  'getBotFlaggingComments(B, refine.authorUserIds=[own, foreign-only, unknown]) still lists only B’s row',
  flagByBotSet.filteredTotal === 1 &&
    flagByBotSet.items.length === 1 &&
    flagByBotSet.items[0]!.targetId === isoRcB[0]!.id &&
    !flagByBotSet.items.some((c) => c.targetId === isoRc[0]!.id || c.repoId === A.repoId),
);
// ⚠ AN EMPTY SET IS "NO BOTS", NEVER "EVERY BOT" — the `repoIds` rule on a different parameter.
// A gate spelled `authorUserIds?.length` would hand back the whole selector population under a
// caption promising a subset.
const flagByNoBot = await getBotFlaggingComments(
  2,
  { kind: 'findings' },
  { ...noRefine, authorUserIds: [] },
  'rolling_30',
  mlScopeB,
  flagPage,
);
check(
  'getBotFlaggingComments(B, refine.authorUserIds=[]) narrows to nothing, never to everything',
  flagByNoBot.total === 1 && flagByNoBot.filteredTotal === 0 && flagByNoBot.items.length === 0,
);

// ── Same-line overlap clusters ──────────────────────────────────────────────────────────────
// A cluster is ≥2 DISTINCT bots on one file within ±3 lines, so each tenant needs a real SECOND
// thread before there is anything to leak.
//
// ⚠ THE ACTORS ARE CHOSEN SO THE CROSS-TENANT PROBE IS FALSIFIABLE. A leaked thread set is
// filtered through the CALLER's `kindMap`/`roleMap` before it can form a cluster, so if A's
// cluster were built from an actor B's workspace does not call a bot (`greptileai` — not a vendor
// login, automated only via its stored row under account 1) the transposed check would pass with
// the accountId predicate deleted, for the wrong reason. `coderabbitai` is a vendor login
// (automated in EVERY workspace) and `contributor` carries a stored automated row in both
// tenants, so A's cluster survives B's classification and only `accountId` can exclude it.
await db
  .insert(schema.reviewThreads)
  .values([
    // A: joins RT_iso_A ('x.ts' line 1, coderabbitai) → one cluster, two distinct bots.
    {
      githubNodeId: 'RT_iso_ovl_A',
      prId: A.prId,
      path: 'x.ts',
      line: 2,
      isResolved: false,
      isOutdated: false,
      derivedState: 'untouched',
      originalCommenterId: contributor!.id,
      createdAt: now,
    },
    // B: joins RT_iso_B ('src/b.ts' line 1, contributor) → B's own single cluster.
    {
      githubNodeId: 'RT_iso_ovl_B',
      prId: B.prId,
      path: 'src/b.ts',
      line: 2,
      isResolved: false,
      isOutdated: false,
      derivedState: 'untouched',
      originalCommenterId: botUser!.id,
      createdAt: now,
    },
  ])
  .execute();
const ovlPage = { offset: 0, limit: 10 };
const ovlA = await getBotOverlapClusters(1, noRefine, 'rolling_30', mlScopeA, ovlPage);
check(
  "getBotOverlapClusters(A) returns A's own cluster and references none of B's PRs",
  ovlA.total === 1 &&
    ovlA.items.length === 1 &&
    ovlA.items[0]!.prId === A.prId &&
    ovlA.items[0]!.repoId === A.repoId &&
    ovlA.items[0]!.members.length === 2 &&
    !ovlA.items.some((c) => c.prId === B.prId || c.repoId === B.repoId),
);
const ovlB = await getBotOverlapClusters(2, noRefine, 'rolling_30', mlScopeB, ovlPage);
check(
  "getBotOverlapClusters(B) returns ONLY B's cluster, never A's (IDOR blocked)",
  ovlB.total === 1 &&
    ovlB.items.length === 1 &&
    ovlB.items[0]!.prId === B.prId &&
    ovlB.items[0]!.repoId === B.repoId &&
    !ovlB.items.some((c) => c.prId === A.prId || c.repoId === A.repoId),
);
const ovlCrossResolved = await getBotOverlapClusters(
  2,
  noRefine,
  'rolling_30',
  await q.resolveWorkspaceScope(2, undefined, [A.repoId]),
  ovlPage,
);
check(
  'getBotOverlapClusters(B, resolveWorkspaceScope(narrow=[A.repo])) bounds the scope to nothing',
  ovlCrossResolved.total === 0 && ovlCrossResolved.items.length === 0,
);
// THE BINDING ONE. MEASURED: deleting `eq(pullRequests.accountId, accountId)` from the thread
// scan makes this report `total: 1` — A's cluster, with A's repo full name and PR title — and
// fail.
const ovlCross = await getBotOverlapClusters(
  2,
  noRefine,
  'rolling_30',
  { workspaceId: mlScopeB.workspaceId, repoIds: [A.repoId] },
  ovlPage,
);
check(
  'getBotOverlapClusters(B, repoIds=[A.repo]) leaks nothing (IDOR blocked)',
  ovlCross.total === 0 && ovlCross.items.length === 0,
);
// The same refinement on the cluster arm. `contributor` is a member of BOTH tenants' clusters,
// so narrowing B to that shared global id keeps B's cluster and must not surface A's.
const ovlByBot = await getBotOverlapClusters(
  2,
  { ...noRefine, authorUserIds: [contributor!.id] },
  'rolling_30',
  mlScopeB,
  ovlPage,
);
check(
  'getBotOverlapClusters(B, refine.authorUserIds=[shared global user]) keeps only B’s cluster',
  ovlByBot.total === 1 &&
    ovlByBot.filteredTotal === 1 &&
    ovlByBot.items.length === 1 &&
    ovlByBot.items[0]!.prId === B.prId &&
    !ovlByBot.items.some((c) => c.prId === A.prId || c.repoId === A.repoId),
);
// The set spelling, again with an id that only names a member of A's cluster: a wider bot list
// still cannot widen the tenancy, and an EMPTY one means NO bots rather than all of them.
const ovlByBotSet = await getBotOverlapClusters(
  2,
  { ...noRefine, authorUserIds: [contributor!.id, 999_999] },
  'rolling_30',
  mlScopeB,
  ovlPage,
);
check(
  'getBotOverlapClusters(B, refine.authorUserIds=[own, unknown]) still keeps only B’s cluster',
  ovlByBotSet.filteredTotal === 1 &&
    ovlByBotSet.items.length === 1 &&
    ovlByBotSet.items[0]!.prId === B.prId &&
    !ovlByBotSet.items.some((c) => c.prId === A.prId || c.repoId === A.repoId),
);
const ovlByNoBot = await getBotOverlapClusters(
  2,
  { ...noRefine, authorUserIds: [] },
  'rolling_30',
  mlScopeB,
  ovlPage,
);
check(
  'getBotOverlapClusters(B, refine.authorUserIds=[]) narrows to nothing, never to everything',
  ovlByNoBot.total === 1 && ovlByNoBot.filteredTotal === 0 && ovlByNoBot.items.length === 0,
);

// getMlBacklogForAccount — the account-wide enrichment backlog behind GET /api/ml-status. It
// takes NO scope argument (the worker walks every workspace, so a workspace-scoped count would
// under-report the work actually running), which makes its ONE accountId predicate carry the
// whole isolation weight — worth a check for exactly that reason.
//
// Non-vacuous by construction: each tenant has written exactly one label by now, so a missing
// predicate reads as 2 rather than as an empty result that would pass either way.
const backlogA = await getMlBacklogForAccount(1);
const backlogB = await getMlBacklogForAccount(2);
check(
  'getMlBacklogForAccount(A) counts ONLY A’s labels (IDOR blocked)',
  backlogA.labelled === 1,
);
check(
  'getMlBacklogForAccount(B) counts ONLY B’s labels (IDOR blocked)',
  backlogB.labelled === 1,
);

// ── getBotVolume / foldPrBotVolumePopulation / getBotVolumeScatter (db/bot-volume.ts) ────────
// The bot-comment-volume family: one merged-PR scan plus three grouped comment counts, all
// account-scoped through `pullRequests.accountId`. Three folds (the per-PR one feeds the
// 'bot-volume' synthesis input; its drill-down route was removed 2026-11-20), one base loader, so the check
// is per getter — a predicate dropped from the shared loader would fail all three at once, but a
// predicate dropped from one of the three grouped counts would only show up in a comment total.
//
// ⚠ NON-VACUITY IS THE WHOLE RISK HERE, TWICE OVER. The population is PRs MERGED IN THE WINDOW,
// and every PR this script seeded is `state: 'open'` with a null `mergedAt` — so without the two
// merged rows below, every assertion would be comparing empty to empty and would pass with the
// accountId predicate deleted. Each merged PR therefore carries ONE OF EACH of the three counted
// text kinds (review comment, PR comment, review body), so a leak reads as 3 rather than as a
// difference between two empty lists.
const { getBotVolume, getBotVolumeScatter, foldPrBotVolumePopulation } = await import(
  '../src/db/bot-volume.js'
);
const volMerged = new Date(now.getTime() - 2 * 86_400_000);
async function seedMergedVolumePr(
  accountId: number,
  repoId: number,
  tag: string,
): Promise<number> {
  const [pr] = await db
    .insert(pullRequests)
    .values({
      githubNodeId: `PR_vol_${tag}`,
      accountId,
      repoId,
      number: 9100,
      title: `volume fixture ${tag}`,
      state: 'merged',
      isDraft: false,
      openedAt: new Date(now.getTime() - 5 * 86_400_000),
      updatedAt: volMerged,
      mergedAt: volMerged,
      // A real observed size, so the PR lands in a bucket and the scatter has a point to leak.
      additions: 30,
      deletions: 10,
      changedFiles: 3,
    })
    .returning()
    .execute();
  const [thread] = await db
    .insert(schema.reviewThreads)
    .values({
      githubNodeId: `RT_vol_${tag}`,
      prId: pr!.id,
      path: 'src/vol.ts',
      line: 1,
      isResolved: false,
      isOutdated: false,
      derivedState: 'untouched',
      originalCommenterId: botUser!.id,
      createdAt: volMerged,
    })
    .returning()
    .execute();
  await db
    .insert(schema.reviewComments)
    .values({
      githubNodeId: `RC_vol_${tag}`,
      threadId: thread!.id,
      prId: pr!.id,
      authorId: botUser!.id,
      body: 'inline',
      createdAt: volMerged,
    })
    .execute();
  await db
    .insert(schema.prComments)
    .values({
      githubNodeId: `PC_vol_${tag}`,
      prId: pr!.id,
      authorId: botUser!.id,
      body: 'pr-level',
      createdAt: volMerged,
    })
    .execute();
  await db
    .insert(schema.reviews)
    .values({
      githubNodeId: `RV_vol_${tag}`,
      prId: pr!.id,
      authorId: botUser!.id,
      state: 'commented',
      body: 'review body',
      submittedAt: volMerged,
    })
    .execute();
  return pr!.id;
}
// `botUser` is `coderabbitai`, a KNOWN VENDOR LOGIN, so it is automated in BOTH accounts by the
// login seed alone — no workspace_reviewers row is needed on B, and B's side is therefore a real
// positive control rather than an empty one.
const volPrA = await seedMergedVolumePr(1, A.repoId, 'A');
const volPrB = await seedMergedVolumePr(2, B.repoId, 'B');
// Resolved through the REPO, not "the account's Default": assertions above move repos between
// workspaces, so Default is not reliably where the seeded repo lives by now — and an empty scope
// would short-circuit every getter, making both sides pass for the wrong reason.
const volScopeA = (await q.workspaceScopeForRepo(1, A.repoId))!;
const volScopeB = (await q.workspaceScopeForRepo(2, B.repoId))!;

const volA = await getBotVolume(1, 'rolling_30', volScopeA);
const volB = await getBotVolume(2, 'rolling_30', volScopeB);
check(
  'getBotVolume(A) counts A’s merged PR and all three of its bot text kinds',
  volA.totals.prs === 1 && volA.totals.comments === 3 && volA.bots.length === 1,
);
check(
  'getBotVolume(B) counts ONLY B’s (positive control — same bot login, own data)',
  volB.totals.prs === 1 && volB.totals.comments === 3,
);
// The transposed scope: B's own workspace narrowed to A's repo. Hand-built on purpose —
// resolveWorkspaceScope would intersect it away, so this is the strictly stronger check that the
// getter's own accountId predicate holds even when handed a repo id it does not own.
const volCross = await getBotVolume(1, 'rolling_30', {
  workspaceId: volScopeA.workspaceId,
  repoIds: [B.repoId],
});
check(
  'getBotVolume(A, repoIds=[B.repo]) leaks nothing (IDOR blocked)',
  volCross.totals.prs === 0 && volCross.totals.comments === 0 && volCross.bots.length === 0,
);
const volCrossB = await getBotVolume(2, 'rolling_30', {
  workspaceId: volScopeB.workspaceId,
  repoIds: [A.repoId],
});
check(
  'getBotVolume(B, repoIds=[A.repo]) leaks nothing (IDOR blocked, both directions)',
  volCrossB.totals.prs === 0 && volCrossB.totals.comments === 0,
);
// ...and through the resolver, spelled the way a caller actually could: B asking for A's repo id.
const volCrossResolved = await getBotVolume(
  2,
  'rolling_30',
  await q.resolveWorkspaceScope(2, undefined, [A.repoId]),
);
check(
  'getBotVolume(B, resolveWorkspaceScope(narrow=[A.repo])) yields an empty scope, not A’s data',
  volCrossResolved.totals.prs === 0,
);

const volPrsA = await foldPrBotVolumePopulation(
  1,
  'rolling_30',
  volScopeA,
  { authorUserIds: null },
  'comments',
);
check(
  'foldPrBotVolumePopulation(A) scores A’s merged PR and never B’s',
  volPrsA.scored.length === 1 &&
    volPrsA.scored[0]!.pr.id === volPrA &&
    !volPrsA.scored.some((s) => s.pr.id === volPrB || s.pr.repoId === B.repoId),
);
const volPrsCross = await foldPrBotVolumePopulation(
  1,
  'rolling_30',
  { workspaceId: volScopeA.workspaceId, repoIds: [B.repoId] },
  { authorUserIds: null },
  'ratio',
);
check(
  'foldPrBotVolumePopulation(A, repoIds=[B.repo]) leaks nothing (IDOR blocked)',
  volPrsCross.windowPrCount === 0 && volPrsCross.scored.length === 0,
);
// A refinement naming a bot that only exists through the OTHER tenant's data still cannot widen
// tenancy, and an EMPTY list means NO bots rather than all of them.
const volPrsNoBot = await foldPrBotVolumePopulation(
  1,
  'rolling_30',
  volScopeA,
  { authorUserIds: [] },
  'comments',
);
check(
  'foldPrBotVolumePopulation(A, refine.authorUserIds=[]) narrows to nothing, never to everything',
  volPrsNoBot.windowPrCount === 1 && volPrsNoBot.scored.length === 0,
);

const volScA = await getBotVolumeScatter(1, 'rolling_30', volScopeA);
check(
  'getBotVolumeScatter(A) plots A’s merged PR only',
  volScA.points.length === 1 &&
    volScA.points[0]!.prId === volPrA &&
    volScA.points[0]!.botComments === 3 &&
    !volScA.points.some((p) => p.repoId === B.repoId),
);
const volScCross = await getBotVolumeScatter(1, 'rolling_30', {
  workspaceId: volScopeA.workspaceId,
  repoIds: [B.repoId],
});
check(
  'getBotVolumeScatter(A, repoIds=[B.repo]) plots nothing (IDOR blocked)',
  volScCross.points.length === 0 && volScCross.sizedPrs === 0,
);

// ── getPersonPeriod (db/person-period.ts — the 1:1-prep vector, P4.2) ───────────────────────
// `users` is GLOBAL, so the leak shape here is subtler than a repo id: the SAME human exists in
// both tenants, and the fold must admit them per workspace (activity probe) and count per scope.
// Seeded so every negative has a paired POSITIVE in the same check — the vacuity lesson.
{
  const { getPersonPeriod } = await import('../src/db/person-period.js');
  const { users } = schema;
  const [human] = await db
    .insert(users)
    .values({ githubLogin: 'iso-human', githubNodeId: 'U_iso_human', isBot: false })
    .returning()
    .execute();
  const mkAuthored = async (accountId: number, repoId: number, tag: string) =>
    db
      .insert(pullRequests)
      .values({
        githubNodeId: `PR_pp_${tag}`,
        accountId,
        repoId,
        number: 900 + accountId,
        title: `person ${tag}`,
        state: 'merged',
        isDraft: false,
        authorId: human!.id,
        openedAt: new Date(now.getTime() - 3 * 86_400_000),
        mergedAt: new Date(now.getTime() - 2 * 86_400_000),
        updatedAt: now,
      })
      .execute();
  const winPP = { fromMs: now.getTime() - 30 * 86_400_000, toMs: now.getTime() + 86_400_000 };

  // Only B has seen this human act → A's workspace must not admit them (no oracle, no leak)…
  // (B.repoId lives in wsB by this point — the workspace-move checks above put it there — so
  // the positive half reads through THAT workspace, not B's now-empty Default.)
  await mkAuthored(2, B.repoId, 'isoB');
  const ppForeign = await getPersonPeriod(1, defaultA, human!.id, winPP);
  const ppB = await getPersonPeriod(2, wsB.id, human!.id, winPP);
  check(
    'getPersonPeriod(A) refuses a human who only ever acted in B — while B sees them',
    ppForeign === null &&
      ppB !== null &&
      ppB.metrics.find((m) => m.key === 'merged_prs_authored')?.value === 1,
  );
  // …and once they act in A too, A counts ONLY A's rows (B's merge never crosses the tenant).
  await mkAuthored(1, A.repoId, 'isoA');
  const ppA = await getPersonPeriod(1, defaultA, human!.id, winPP);
  check(
    "getPersonPeriod(A) counts A's rows only — the same human's B-side merge never leaks in",
    ppA !== null && ppA.metrics.find((m) => m.key === 'merged_prs_authored')?.value === 1,
  );
  // A bot is refused even where it acted (the lane rule): reuse B's known-vendor reviewer if
  // present; a fresh vendor-login user is simpler and self-contained.
  const [bot] = await db
    .insert(users)
    .values({ githubLogin: 'coderabbitai[bot]', githubNodeId: 'U_iso_bot_pp', isBot: true })
    .returning()
    .execute();
  await db
    .insert(pullRequests)
    .values({
      githubNodeId: 'PR_pp_bot',
      accountId: 1,
      repoId: A.repoId,
      number: 950,
      title: 'bot pr',
      state: 'open',
      isDraft: false,
      authorId: bot!.id,
      openedAt: now,
      updatedAt: now,
    })
    .execute();
  check(
    'getPersonPeriod(A) refuses an automation-lane actor outright (prep, not scoring — and never a bot)',
    (await getPersonPeriod(1, defaultA, bot!.id, winPP)) === null,
  );

  // ── The EVIDENCE arm (`{ evidence: true }`) ─────────────────────────────────────────────
  // The vector checks above never reach it, and it is a second, ROW-LEVEL read surface: PR ids,
  // comment bodies, thread excerpts and commit path areas. Two of its tables are GLOBAL
  // (`commitFiles`, `users`), reached only through tenant-proven rows — exactly the shape that
  // looks fine until someone drops a join. Seeded so BOTH tenants hold a decoy row of every
  // family, so a missing predicate leaks something rather than finding nothing.
  const mkEvidence = async (prNodeId: string, tag: string) => {
    const [pr] = await db
      .select({ id: pullRequests.id })
      .from(pullRequests)
      .where(eq(pullRequests.githubNodeId, prNodeId))
      .limit(1)
      .execute();
    const [thread] = await db
      .insert(schema.reviewThreads)
      .values({
        githubNodeId: `RT_pp_${tag}`,
        prId: pr!.id,
        path: `${tag}-side/file.ts`,
        line: 1,
        isResolved: false,
        isOutdated: false,
        derivedState: 'untouched',
        originalCommenterId: human!.id,
        createdAt: new Date(now.getTime() - 86_400_000),
      })
      .returning()
      .execute();
    await db
      .insert(schema.reviewComments)
      .values({
        githubNodeId: `RC_pp_${tag}`,
        threadId: thread!.id,
        prId: pr!.id,
        authorId: human!.id,
        body: `person-evidence-${tag}`,
        createdAt: new Date(now.getTime() - 86_400_000),
      })
      .execute();
    // A commit + its GLOBAL content-addressed file list, under a tenant-distinct path bucket.
    await db
      .insert(schema.commits)
      .values({
        sha: `sha_pp_${tag}`,
        prId: pr!.id,
        authorId: human!.id,
        committedAt: new Date(now.getTime() - 2 * 86_400_000),
      })
      .execute();
    await db
      .insert(schema.commitFiles)
      .values({ sha: `sha_pp_${tag}`, paths: [`${tag}-side/file.ts`] })
      .execute();
  };
  await mkEvidence('PR_pp_isoA', 'a');
  await mkEvidence('PR_pp_isoB', 'b');

  const evA = (await getPersonPeriod(1, defaultA, human!.id, winPP, { evidence: true }))?.evidence;
  const evB = (await getPersonPeriod(2, wsB.id, human!.id, winPP, { evidence: true }))?.evidence;
  const prIdsOf = (e: typeof evA): number[] => [
    ...new Set(
      Object.values(e?.prs ?? {})
        .flatMap((g) => (g?.rows ?? []).map((r) => r.prId))
        .filter((id): id is number => id != null),
    ),
  ];
  const [prA] = await db
    .select({ id: pullRequests.id })
    .from(pullRequests)
    .where(eq(pullRequests.githubNodeId, 'PR_pp_isoA'))
    .limit(1)
    .execute();
  const [prB] = await db
    .select({ id: pullRequests.id })
    .from(pullRequests)
    .where(eq(pullRequests.githubNodeId, 'PR_pp_isoB'))
    .limit(1)
    .execute();
  check(
    "getPersonPeriod(A, evidence) names only A's PRs — B's authored PR is not a receipt row",
    evA != null &&
      evB != null &&
      prIdsOf(evA).includes(prA!.id) &&
      !prIdsOf(evA).includes(prB!.id) &&
      prIdsOf(evB).includes(prB!.id) &&
      !prIdsOf(evB).includes(prA!.id),
  );
  check(
    "getPersonPeriod(A, evidence) returns only A's comment bodies + thread excerpts",
    evA != null &&
      evB != null &&
      evA.comments.rows.some((c) => c.body === 'person-evidence-a') &&
      !evA.comments.rows.some((c) => c.body === 'person-evidence-b') &&
      !evA.threads.rows.some((t) => t.excerpt.includes('person-evidence-b')) &&
      evB.comments.rows.some((c) => c.body === 'person-evidence-b') &&
      !evB.comments.rows.some((c) => c.body === 'person-evidence-a'),
  );
  check(
    'getPersonPeriod(A, evidence) folds path areas from A-side commits only (commitFiles is GLOBAL)',
    evA != null &&
      evB != null &&
      evA.pathAreas.some((p) => p.bucket.startsWith('a-side')) &&
      !evA.pathAreas.some((p) => p.bucket.startsWith('b-side')) &&
      evB.pathAreas.some((p) => p.bucket.startsWith('b-side')) &&
      !evB.pathAreas.some((p) => p.bucket.startsWith('a-side')),
  );
}

// (getAutomationOutput — the authoring-automation vector — was REMOVED 2026-10-22 with
// `GET /api/bot-authoring` and the People report that was its only reader.)

// ── Bottlenecks (db/flow-findings.ts) ────────────────────────────────────────────────────────
//
// WHY THIS FOLD IS IN HERE. Its rows LEAVE THE TENANT: a finding carries PR titles, GitHub URLs
// and `actorIds` resolved into a `users` table — the same shape that made
// `getBenchmarkContributions` an ALLOW-list rather than a deny-list. It is also the newest kind of
// getter in the codebase (a multi-scan fold over six tables), and every one of those scans needs
// its own `accountId` predicate; a single omission reads as "the query returned rows" rather than
// as an error.
{
  const { getFlowCourts } = await import('../src/db/pr-intervals.js');
  const WIN = 90;
  const H = 60 * 60 * 1000;

  // ── A PRODUCTIVE FIXTURE, seeded on BOTH tenants ─────────────────────────────────────────────
  // Enough for `single_reviewer_path` to fire: one directory, ≥8 PRs with a measured first human
  // review and ≥12 human reviews, one reviewer taking ≥60% of them, and a first-read wait far
  // enough above the workspace median to clear both the ratio and the absolute delta. Each tenant
  // gets its OWN copy under its own repo, so "A never sees B's rows" is a claim with something on
  // both sides of it.
  // ⚠ THE COURT LEDGER MEASURES **MERGED** PULL REQUESTS ONLY, and this seed produced open ones
  // when it was written for the previous engine — which the productivity guard below caught
  // immediately. That is the second time this fixture has silently stopped exercising the thing it
  // guards after a measurement changed under it; assert productivity, always.
  //
  // The shape seeded here is deliberately REVIEWER-DOMINANT AND SLOW, because a repo has to be
  // BOTH before a court is named: opened, then nothing happens for 30 hours, then a human reviews
  // and it lands within the hour. Fourteen of them clears FLOW_MIN_REPO_PRS. Each tenant gets an
  // identical copy under its own repo, so "A never sees B's rows" is a claim with something on
  // both sides of it.
  const seedFlow = async (
    accountId: number,
    repoId: number,
    tag: string,
    owner: { id: number },
    other: { id: number },
    botAuthor: { id: number },
  ): Promise<void> => {
    for (let i = 0; i < 14; i++) {
      const openedAt = new Date(now.getTime() - (40 - i) * 24 * H);
      const reviewedAt = new Date(openedAt.getTime() + 30 * H);
      const mergedAt = new Date(openedAt.getTime() + 31 * H);
      const [pr] = await db
        .insert(schema.pullRequests)
        .values({
          githubNodeId: `PR_flow_${tag}_${i}`,
          accountId,
          repoId,
          number: 900 + i,
          title: `${tag} flow fixture ${i}`,
          // ⚠ MERGED, and merged INSIDE the window — the engine folds on `mergedAt`.
          state: 'merged',
          isDraft: false,
          // ⚠ A HUMAN author. Automation's own pull requests are excluded from the population, so
          // a bot author here would empty the fixture without failing anything but the guard.
          authorId: other.id,
          openedAt,
          mergedAt,
          updatedAt: mergedAt,
          additions: 120,
          deletions: 30,
          changedFiles: 1,
          files: [{ path: 'packages/api/handler.ts', additions: 120, deletions: 30 }],
        })
        .returning()
        .execute();
      // One human review, 30 hours in: the ball sits in the reviewer court for almost the whole
      // life, which is what makes this repo reviewer-dominant.
      await db
        .insert(schema.reviews)
        .values({
          githubNodeId: `RV_flow_${tag}_${i}`,
          prId: pr!.id,
          authorId: owner.id,
          state: 'approved',
          submittedAt: reviewedAt,
        })
        .execute();
    }
    // ⚠ AUTOMATION'S OWN PULL REQUESTS, seeded slow and reviewed, so the exclusion has something to
    // exclude. Without these the bot gate is unpinned: removing it changed nothing in any test
    // while it moved the real workspace split from 72/10/18 to 60/16/24.
    for (let i = 0; i < 6; i++) {
      const openedAt = new Date(now.getTime() - (35 - i) * 24 * H);
      const [botPr] = await db
        .insert(schema.pullRequests)
        .values({
          githubNodeId: `PR_flowbot_${tag}_${i}`,
          accountId,
          repoId,
          number: 980 + i,
          title: `${tag} bump fixture ${i}`,
          state: 'merged',
          isDraft: false,
          authorId: botAuthor.id,
          openedAt,
          mergedAt: new Date(openedAt.getTime() + 200 * H),
          updatedAt: new Date(openedAt.getTime() + 200 * H),
          additions: 2,
          deletions: 2,
          changedFiles: 1,
        })
        .returning()
        .execute();
      await db
        .insert(schema.reviews)
        .values({
          githubNodeId: `RV_flowbot_${tag}_${i}`,
          prId: botPr!.id,
          authorId: owner.id,
          state: 'approved',
          submittedAt: new Date(openedAt.getTime() + 199 * H),
        })
        .execute();
    }
    // A handful merged with NO human action at all — the governance half, and the population the
    // court split must EXCLUDE (their ledger would be 100% reviewer by construction).
    for (let i = 0; i < 12; i++) {
      const openedAt = new Date(now.getTime() - (20 - i) * 24 * H);
      await db
        .insert(schema.pullRequests)
        .values({
          githubNodeId: `PR_flowraw_${tag}_${i}`,
          accountId,
          repoId,
          number: 950 + i,
          title: `${tag} unreviewed fixture ${i}`,
          state: 'merged',
          isDraft: false,
          authorId: other.id,
          openedAt,
          mergedAt: new Date(openedAt.getTime() + 1 * H),
          updatedAt: new Date(openedAt.getTime() + 1 * H),
          additions: 5,
          deletions: 1,
          changedFiles: 1,
        })
        .execute();
    }
  };
  const [flowA1] = await db
    .insert(schema.users)
    .values({ githubLogin: 'flow-owner-a', githubNodeId: 'U_flow_a1', isBot: false })
    .returning()
    .execute();
  const [flowA2] = await db
    .insert(schema.users)
    .values({ githubLogin: 'flow-other-a', githubNodeId: 'U_flow_a2', isBot: false })
    .returning()
    .execute();
  const [flowB1] = await db
    .insert(schema.users)
    .values({ githubLogin: 'flow-owner-b', githubNodeId: 'U_flow_b1', isBot: false })
    .returning()
    .execute();
  const [flowB2] = await db
    .insert(schema.users)
    .values({ githubLogin: 'flow-other-b', githubNodeId: 'U_flow_b2', isBot: false })
    .returning()
    .execute();
  const [flowBotA] = await db
    .insert(schema.users)
    .values({ githubLogin: 'flow-bump-a[bot]', githubNodeId: 'U_flow_bot_a', isBot: true })
    .returning()
    .execute();
  const [flowBotB] = await db
    .insert(schema.users)
    .values({ githubLogin: 'flow-bump-b[bot]', githubNodeId: 'U_flow_bot_b', isBot: true })
    .returning()
    .execute();
  await seedFlow(1, A.repoId, 'a', flowA1!, flowA2!, flowBotA!);
  await seedFlow(2, B.repoId, 'b', flowB1!, flowB2!, flowBotB!);

  // ⚠ REVIEW-REQUEST HISTORY for tenant A ONLY (migration 0066). The table carries no account_id
  // — it reaches its tenant through pr_id — so the proof that B cannot read A's history is that B's
  // fold, over the same shapes, reports none at all while A's reports all fourteen.
  {
    const aFlowPrs = await db
      .select({ id: schema.pullRequests.id, openedAt: schema.pullRequests.openedAt })
      .from(schema.pullRequests)
      .where(and(eq(schema.pullRequests.accountId, 1), eq(schema.pullRequests.repoId, A.repoId)))
      .execute();
    for (const p of aFlowPrs) {
      if (p.openedAt == null) continue;
      await db
        .insert(schema.reviewRequestEvents)
        .values({
          prId: p.id,
          githubNodeId: `RRE_iso_${p.id}`,
          kind: 'requested',
          occurredAt: new Date(p.openedAt.getTime() + 60_000),
          reviewerKind: 'user',
          reviewerUserId: flowA1!.id,
          teamSlug: null,
        })
        .execute();
      await db
        .update(schema.pullRequests)
        .set({ reviewRequestsSyncedAt: new Date() })
        .where(eq(schema.pullRequests.id, p.id))
        .execute();
    }
  }

  // "People" (only people move the ball): the exact counts below were written for it. The default
  // view, "People + bots", also lets the review bots other checks seed here move the ball.
  const aOut = await getFlowCourts(1, scopeA, WIN, { view: 'people' });
  const bOut = await getFlowCourts(2, scopeB, WIN, { view: 'people' });

  // Chronology's VIEW is a per-workspace setting: A cannot write B's, and B's reads stay B's.
  {
    const { setWorkspaceFlowView, getWorkspaceFlowView } = await import('../src/db/flow-settings.js');
    const wrote = await setWorkspaceFlowView(1, scopeB.workspaceId, 'people');
    check(
      "setWorkspaceFlowView(A, B's workspace) writes nothing",
      wrote === false && (await getWorkspaceFlowView(2, scopeB.workspaceId)) === 'people_bots',
    );
    await setWorkspaceFlowView(2, scopeB.workspaceId, 'people');
    check(
      "getWorkspaceFlowView(A, B's workspace) reads the default, never B's setting",
      (await getWorkspaceFlowView(1, scopeB.workspaceId)) === 'people_bots' &&
        (await getWorkspaceFlowView(2, scopeB.workspaceId)) === 'people',
    );
    await setWorkspaceFlowView(2, scopeB.workspaceId, null);
  }

  // ⚠ NON-VACUITY FIRST. Every assertion below is an `.every()` over repos/evidence, and
  // `[].every()` is `true` — so a fixture that produces NO profiles turns this whole block into
  // green lines that test nothing. That failure mode has shipped here twice: once as a cross-repo
  // check that was vacuous until the decoy repo got a red trunk, and once when the concentration
  // measurement changed under a seed that carried no review comments. Assert productivity.
  const aEvidence = aOut.repos.flatMap((r) => r.evidence);
  check(
    'getFlowCourts FIXTURE IS PRODUCTIVE — a named court with openable evidence',
    aOut.measuredPrs > 0 &&
      aOut.repos.length > 0 &&
      aOut.repos.some((r) => r.dominant != null) &&
      aEvidence.length > 0,
  );

  // ⚠ THE BOT GATE, pinned end to end. Removing the exclusion failed NO test while it moved the
  // real workspace split from 72/10/18 to 60/16/24 and put "Bump actions/checkout from 4 to 7" on
  // screen as something a person was waiting on. The bot pull requests here are seeded SLOWER than
  // the human ones, so including them would visibly move the shares.
  check(
    'getFlowCourts EXCLUDES automation own pull requests, and counts them where a reader can see',
    // `measuredPrs` is the sharp one: exactly the 14 human-authored, human-reviewed pull requests
    // this fixture seeds. The bot merges are slower, so if the gate regressed they would enter the
    // population AND move every share. (`excludedBotAuthored` is >= 6 rather than === 6 because
    // this harness seeds other automation earlier for unrelated checks.)
    aOut.measuredPrs === 14 &&
      bOut.measuredPrs === 14 &&
      aOut.coverage.excludedBotAuthored >= 6 &&
      bOut.coverage.excludedBotAuthored >= 6 &&
      aOut.repos.every((r) => r.evidence.every((e) => !e.authorIsBot)),
  );

  check(
    'getFlowCourts reads review-request history for the caller own PRs only',
    (aOut.requests?.known ?? 0) === aOut.measuredPrs &&
      aOut.measuredPrs > 0 &&
      (aOut.requests?.rows.find((r) => r.kind === 'person')?.prs ?? 0) === aOut.measuredPrs &&
      bOut.requests == null,
  );

  check(
    'getFlowCourts echoes the scope it was handed, never another tenant workspace',
    aOut.workspaceId === scopeA.workspaceId && bOut.workspaceId === scopeB.workspaceId,
  );

  // Every evidence PR must belong to a repo in the caller's own workspace. `repoFullName` is the
  // cheap oracle: the fixture gives the two accounts disjoint repo names.
  const reposOf = async (accountId: number, scope: typeof scopeA): Promise<Set<string>> => {
    const rows = await db
      .select({ owner: schema.repos.owner, name: schema.repos.name })
      .from(schema.repos)
      .where(
        and(
          eq(schema.repos.accountId, accountId),
          scope.repoIds.length > 0
            ? inArray(schema.repos.id, scope.repoIds)
            : eq(schema.repos.id, -1),
        ),
      )
      .execute();
    return new Set(rows.map((r) => `${r.owner}/${r.name}`));
  };
  const ownA = await reposOf(1, scopeA);
  const ownB = await reposOf(2, scopeB);

  // ⚠ EVERY repoFullName THAT LEAVES THE TENANT, from all three places one can appear: the
  // profile row, its evidence, and the unreviewed-merge stat. Checking only the profiles would
  // pass while an evidence row named another account's repo.
  // The per-PR layer (db/flow-detail.ts) adds FOUR more places: the scatter rows, the landing
  // tail, its ticket SIBLINGS — the one field that deliberately looks ACROSS repositories, so the
  // likeliest to look across tenants too — and the concentration rows.
  const namesOut = (out: typeof aOut): string[] => [
    ...out.repos.map((r) => r.repoFullName),
    ...out.repos.flatMap((r) => r.evidence.map((e) => e.repoFullName)),
    ...out.unreviewed.map((u) => u.repoFullName),
    ...out.unreviewed.flatMap((u) => u.evidence.map((e) => e.repoFullName)),
    ...(out.prs ?? []).map((p) => p.repoFullName),
    ...(out.landingTail?.rows ?? []).map((r) => r.repoFullName),
    ...(out.landingTail?.rows ?? []).flatMap((r) => r.siblings.map((s) => s.repoFullName)),
    ...(out.concentration ?? []).map((c) => c.repoFullName),
  ];
  check(
    'getFlowCourts names only repos inside the caller own workspace, in profiles AND evidence',
    namesOut(aOut).every((r) => ownA.has(r)) && namesOut(bOut).every((r) => ownB.has(r)),
  );

  const idsOut = (out: typeof aOut): number[] => [
    ...out.repos.map((r) => r.repoId),
    ...out.unreviewed.map((u) => u.repoId),
    ...(out.concentration ?? []).map((c) => c.repoId),
  ];
  // ⚠ NON-VACUITY for the per-PR layer: the scatter must carry rows, or every `.every()` above
  // over `prs` is true of nothing.
  check(
    'getFlowCourts per-PR rows are PRODUCTIVE on both tenants',
    (aOut.prs?.length ?? 0) === aOut.measuredPrs && (bOut.prs?.length ?? 0) === bOut.measuredPrs,
  );
  const prIdsOf = async (accountId: number, ids: number[]): Promise<number> =>
    ids.length === 0
      ? 0
      : (
          await db
            .select({ id: schema.pullRequests.id })
            .from(schema.pullRequests)
            .where(and(eq(schema.pullRequests.accountId, accountId), inArray(schema.pullRequests.id, ids)))
            .execute()
        ).length;
  const aPrIds = (aOut.prs ?? []).map((p) => p.prId);
  const bPrIds = (bOut.prs ?? []).map((p) => p.prId);
  check(
    'getFlowCourts per-PR rows are the caller own pull requests',
    (await prIdsOf(1, aPrIds)) === aPrIds.length && (await prIdsOf(2, bPrIds)) === bPrIds.length,
  );
  check(
    'getFlowCourts repoId on every row is one of the caller own repos',
    idsOut(aOut).every((id) => scopeA.repoIds.includes(id)) &&
      idsOut(bOut).every((id) => scopeB.repoIds.includes(id)),
  );

  // The two tenants seed IDENTICAL shapes under different repos, so a leak would show up as one
  // account's totals carrying the other's hours.
  check(
    'getFlowCourts counts each tenant own pull requests only',
    aOut.measuredPrs === bOut.measuredPrs && aOut.measuredPrs > 0,
  );

  // CHRONOLOGY OVER TIME reads through the same loader, plus four grouped first-seen scans (events,
  // authored PRs, reviews, review comments) and the settings history. Same identical-shape seed, so
  // a leak shows as one tenant's weekly totals carrying the other's PRs, or the other's repos named.
  {
    const { getFlowTrend } = await import('../src/db/flow-trend.js');
    const aT = await getFlowTrend(1, scopeA);
    const bT = await getFlowTrend(2, scopeB);
    const sumPrs = (t: typeof aT): number => t.weeks.reduce((n, w) => n + w.measuredPrs, 0);
    check(
      'getFlowTrend is PRODUCTIVE and counts each tenant own pull requests only',
      sumPrs(aT) > 0 && sumPrs(aT) === sumPrs(bT),
    );
    check(
      'getFlowTrend echoes the scope it was handed',
      aT.workspaceId === scopeA.workspaceId && bT.workspaceId === scopeB.workspaceId,
    );
    const namesOf = async (accountId: number): Promise<string[]> =>
      (
        await db
          .select({ owner: schema.repos.owner, name: schema.repos.name })
          .from(schema.repos)
          .where(eq(schema.repos.accountId, accountId))
          .execute()
      ).map((r) => `${r.owner}/${r.name}`);
    const [aNames, bNames] = await Promise.all([namesOf(1), namesOf(2)]);
    check(
      'getFlowTrend repo markers name only the caller own repos',
      aT.events.every((e) => e.repoFullName == null || aNames.includes(e.repoFullName)) &&
        bT.events.every((e) => e.repoFullName == null || bNames.includes(e.repoFullName)),
    );
  }

  // The coverage line is a claim about the CALLER's workspace; counting another tenant's repos
  // into it would be a quiet cross-tenant disclosure in a footnote nobody audits.
  check(
    'getFlowCourts coverage counts the caller own repos only',
    aOut.coverage.reposInWorkspace === scopeA.repoIds.length &&
      bOut.coverage.reposInWorkspace === scopeB.repoIds.length,
  );

  // An EMPTY workspace must refuse, never widen to the account — the `[]`-is-a-real-answer rule.
  const emptyWs = await q.createWorkspace(1, 'iso-flow-empty');
  const emptyScope = await q.resolveWorkspaceScope(1, emptyWs.id);
  const emptyOut = await getFlowCourts(1, emptyScope, WIN);
  // ⚠ The working-hours settings: a workspace id arrives in the URL, so the writer must scope it.
  const { getResolvedFlowSettings, setWorkspaceFlowSettings } = await import(
    '../src/db/flow-settings.js'
  );
  check(
    'setWorkspaceFlowSettings(B, A’s workspace) refuses (IDOR blocked)',
    (await setWorkspaceFlowSettings(2, scopeA.workspaceId, { timeZone: 'Asia/Tokyo' })) === false,
  );
  check(
    'getResolvedFlowSettings(B, A’s workspace) reads defaults, never A’s stored row',
    (await setWorkspaceFlowSettings(1, scopeA.workspaceId, { timeZone: 'Asia/Tokyo' })) === true &&
      (await getResolvedFlowSettings(1, scopeA.workspaceId)).timeZone === 'Asia/Tokyo' &&
      (await getResolvedFlowSettings(2, scopeA.workspaceId)).defaults.timeZone === true,
  );
  await setWorkspaceFlowSettings(1, scopeA.workspaceId, {});

  check(
    'getFlowCourts on an EMPTY workspace refuses rather than widening to the account',
    emptyOut.repos.length === 0 &&
      emptyOut.measuredPrs === 0 &&
      emptyOut.refusals.length === 2 &&
      emptyOut.coverage.prsScanned === 0,
  );
}

// ── TEAM CONFIG (team-config/service.ts; migration 0222) ─────────────────────────────────────
// One row per (account, workspace), guarded by the named composite FK onto workspaces (id, account_id). Every
// route resolves `?workspace=` through `resolveWorkspaceScope`; the service functions take the id, so each must
// refuse another tenant's workspace itself. Non-vacuous: A's own row reads, and survives B's unlink.
{
  const svc = await import('../src/team-config/service.js');
  const { readTeamConfigOfWorkspace } = await import('../src/team-config/settings.js');
  const { buildAgentContext } = await import('../src/review/agent-context.js');
  const quiet = { info() {}, warn() {}, error() {}, debug() {}, child() { return quiet; } };
  const wsA = await q.resolveWorkspaceScope(1, null);
  const t = schema.workspaceTeamConfigs;
  const cols = { url: 'https://github.com/a/b/blob/main/team.json', owner: 'a', repo: 'b', ref: 'main', refKind: 'branch', path: 'team.json' };
  await db.insert(t).values({ accountId: 1, workspaceId: wsA.workspaceId, ...cols, appliedText: '{"version":2,"workspace":{"name":"A","repos":[]}}' }).execute();
  check('configRow(A, A’s workspace) reads A’s link', (await svc.configRow(1, wsA.workspaceId))?.owner === 'a');
  check('configRow(B, A’s workspace) reads nothing', (await svc.configRow(2, wsA.workspaceId)) === null);
  check('unlinkTeamConfig(B, A’s workspace) deletes nothing', (await svc.unlinkTeamConfig(2, wsA.workspaceId)) === false && (await svc.configRow(1, wsA.workspaceId)) != null);
  check('moveRepoHere(B, A’s workspace, A’s repo) refuses', (await svc.moveRepoHere(2, wsA.workspaceId, A.repoId)) === false);
  check('teamConfigState(B, A’s workspace) shows no link', (await svc.teamConfigState(2, wsA.workspaceId)).config === null);
  check('readTeamConfigOfWorkspace(B, A’s workspace) exports nothing', (await readTeamConfigOfWorkspace(buildAgentContext(quiet as any), 2, wsA.workspaceId)) === null);
  let cross = false;
  try {
    await db.insert(t).values({ accountId: 2, workspaceId: wsA.workspaceId, ...cols }).execute();
    cross = true;
  } catch {
    cross = false;
  }
  check('a team config row (B, A’s workspace) is refused by the composite FK', !cross);
  await db.delete(t).where(eq(t.workspaceId, wsA.workspaceId)).execute();
}

// ── TEAM CONFIG → "RAISE A PULL REQUEST" (team-config/export-pr.ts) ───────────────────────────
// The repo id arrives in a BODY: it must be one of the NAMED workspace's repos, refused before any GitHub
// call. Non-vacuous: A's export lists A's repo.
{
  const xp = await import('../src/team-config/export-pr.js');
  const { TeamConfigError } = await import('../src/team-config/service.js');
  const { buildAgentContext } = await import('../src/review/agent-context.js');
  const quiet = { info() {}, warn() {}, error() {}, debug() {}, child() { return quiet; } };
  const ctx = buildAgentContext(quiet as any);
  const wsA = await q.resolveWorkspaceScope(1, null);
  const wsB = await q.resolveWorkspaceScope(2, null);
  const mine = await xp.exportOfWorkspace(ctx, 1, wsA.workspaceId);
  check('exportOfWorkspace(A, A’s workspace) lists A’s repo', mine?.repos.some((r) => r.repoId === A.repoId) === true);
  check('workspaceRepoChoices(B, A’s workspace) lists nothing', (await xp.workspaceRepoChoices(2, wsA.workspaceId)).length === 0);
  check('exportOfWorkspace(B, A’s workspace) exports nothing', (await xp.exportOfWorkspace(ctx, 2, wsA.workspaceId)) === null);
  const theirs = await xp.exportOfWorkspace(ctx, 2, wsB.workspaceId);
  let refused = false;
  try {
    await xp.raiseTeamConfigPr(ctx, quiet as any, 2, wsB.workspaceId, { repoId: A.repoId, fileHash: theirs?.fileHash ?? '0'.repeat(64) });
  } catch (err) {
    refused = err instanceof TeamConfigError && err.status === 404;
  }
  check('raiseTeamConfigPr(B, B’s workspace, A’s repo) is refused (404) before GitHub', refused);
}

// ── DEPENDENCY AUTO-MERGE (merge/dependency-policy.ts) ──────────────────────────
// The setting is id-addressed by a PATH param, and "Merge or arm all" takes PR ids in a BODY:
// both must refuse another tenant's ids. Non-vacuous: A's workspace and A's PR really exist.
{
  const { getDependencyAutoMerge, setDependencyAutoMerge, listDependencyPrs } = await import(
    '../src/merge/dependency-policy.js'
  );
  const wsA = await q.resolveWorkspaceScope(1, null);
  const wsB = await q.resolveWorkspaceScope(2, null);
  check(
    'setDependencyAutoMerge(B, A’s workspace) refuses (IDOR blocked)',
    // OFF until switched on (migration 0216): B tries to switch A's ON, and A's must still read OFF.
    (await setDependencyAutoMerge(2, wsA.workspaceId, true)) === false &&
      (await getDependencyAutoMerge(1, wsA.workspaceId))?.enabled === false,
  );
  check(
    'getDependencyAutoMerge(B, A’s workspace) reads nothing',
    (await getDependencyAutoMerge(2, wsA.workspaceId)) === null,
  );
  // Make A's PR a dependency update so the refusal is not vacuous.
  await db
    .update(pullRequests)
    .set({ dependencyVendor: 'dependabot' })
    .where(eq(pullRequests.id, A.prId))
    .execute();
  check(
    'listDependencyPrs(A) sees A’s dependency PR; B naming A’s repos and PR sees nothing',
    (await listDependencyPrs(1, wsA.workspaceId, wsA.repoIds, [A.prId])).length === 1 &&
      (await listDependencyPrs(2, wsB.workspaceId, wsA.repoIds, [A.prId])).length === 0,
  );
  await db
    .update(pullRequests)
    .set({ dependencyVendor: null })
    .where(eq(pullRequests.id, A.prId))
    .execute();
}

// ── DEPENDENCY AUTOMATION (merge/dependency-automation.ts) ──────────────────────
// The panel is id-addressed by a PATH param and its PUT carries bot ids in a BODY; the log takes
// repo ids. Non-vacuous: A's workspace exists, and A's PR carries a claimed action B must not see.
{
  const auto = await import('../src/merge/dependency-automation.js');
  const wsA = await q.resolveWorkspaceScope(1, null);
  check(
    'setDependencyAutomation(B, A’s workspace) refuses (IDOR blocked)',
    // OFF until switched on (migration 0216): B tries to switch A's ON, and A's must still read OFF.
    (await auto.setDependencyAutomation(2, wsA.workspaceId, { autoApprove: true })) === false &&
      (await auto.getDependencyAutomation(1, wsA.workspaceId))?.settings.autoApprove === false,
  );
  check(
    'getDependencyAutomation(B, A’s workspace) reads nothing',
    (await auto.getDependencyAutomation(2, wsA.workspaceId)) === null,
  );
  const claim = await auto.claimAction(1, A.prId, 'iso-head', 'approve');
  check(
    'the automation log: A sees A’s action; B naming A’s repos sees nothing',
    claim != null &&
      (await auto.listDependencyAutomationLog(1, wsA.repoIds)).length === 1 &&
      (await auto.listDependencyAutomationLog(2, wsA.repoIds)).length === 0,
  );
  await db.delete(schema.dependencyAutomationActions).execute();
}

// ── The PENDING MUTE (db/pending-mute.ts) ──────────────────────────────────────
// TWO id-addressed writes and one account-wide read, none of which live in db/queries.ts, so this
// script cannot see them unless they are imported by name.
//
// `setWorkspacePendingMute` takes a workspace id AND a list of repo ids, both from a REQUEST BODY
// — the exact shape the composite FK exists for. Three separate leaks are possible and each is
// checked in a direction that is NON-VACUOUS (the row it would have to touch really exists):
//   1. writing into another tenant's WORKSPACE (the ownership pre-check);
//   2. muting another tenant's REPO by naming its id (the membership intersection, backed by the
//      composite FK `(repo_id, account_id) → repos(id, account_id)`);
//   3. a Save on workspace A CLEARING mutes that belong to another workspace — not a cross-tenant
//      leak but the same class of over-reach, and the reason the writer scopes its delete to the
//      named workspace's membership rather than to the account.
// `getMutedPendingRepoIds` is the read every My-Turn row is judged against: a leak there would let
// one tenant's mute silence another tenant's notifications.
{
  const { getMutedPendingRepoIds, setWorkspacePendingMute } = await import(
    '../src/db/pending-mute.js'
  );
  const wsA = await q.resolveWorkspaceScope(1, null);
  const wsB = await q.resolveWorkspaceScope(2, null);

  check(
    'setWorkspacePendingMute(B, A’s workspace) refuses (IDOR blocked)',
    (await setWorkspacePendingMute(2, wsA.workspaceId, { muted: true })) === false,
  );
  check(
    'setWorkspacePendingMute(A, A’s workspace) accepts',
    (await setWorkspacePendingMute(1, wsA.workspaceId, { muted: true })) === true,
  );
  check(
    'getMutedPendingRepoIds(A) sees A’s workspace mute',
    (await getMutedPendingRepoIds(1)).has(A.repoId),
  );
  check(
    'getMutedPendingRepoIds(B) is unaffected by A’s workspace mute',
    (await getMutedPendingRepoIds(2)).size === 0,
  );
  await setWorkspacePendingMute(1, wsA.workspaceId, { muted: false });

  // The repo half. B names A's repo id in its OWN workspace's body: the membership intersection
  // drops it, and the composite FK would refuse the pair even if it did not.
  check(
    'setWorkspacePendingMute(B, B’s workspace, [A’s repo]) writes nothing (IDOR blocked)',
    (await setWorkspacePendingMute(2, wsB.workspaceId, { mutedRepoIds: [A.repoId] })) === true &&
      (await getMutedPendingRepoIds(2)).size === 0 &&
      (await getMutedPendingRepoIds(1)).size === 0,
  );
  check(
    'setWorkspacePendingMute(A, A’s workspace, [A’s repo]) mutes exactly that repo',
    (await setWorkspacePendingMute(1, wsA.workspaceId, { mutedRepoIds: [A.repoId] })) === true &&
      (await getMutedPendingRepoIds(1)).has(A.repoId),
  );
  // A Save on a DIFFERENT workspace of the SAME account must not clear it — the writer's delete
  // is scoped to the named workspace's membership, not to the account.
  const otherWs = await q.createWorkspace(1, 'iso-mute-other');
  await setWorkspacePendingMute(1, otherWs.id, { mutedRepoIds: [] });
  check(
    'a Save on another workspace does not clear this workspace’s repo mutes',
    (await getMutedPendingRepoIds(1)).has(A.repoId),
  );
  // And the same-workspace Save DOES clear it — otherwise the check above would pass vacuously.
  await setWorkspacePendingMute(1, wsA.workspaceId, { mutedRepoIds: [] });
  check(
    'a Save on the OWNING workspace clears its repo mutes',
    (await getMutedPendingRepoIds(1)).size === 0,
  );
}

// ── RELATED REPOS (db/related-repos.ts, review/claude-review/related-repos.ts) ───────────────
// A workspace id in the PATH and repo ids in the PATH and BODY; and the review-time read that turns a
// relation into peers. Positive direction first, so a writer that refused everything fails.
{
  const rr = await import('../src/db/related-repos.js');
  const picker = await import('../src/review/claude-review/related-repos.js');
  const wsA = await q.resolveWorkspaceScope(1, null);
  // B's repo may have been MOVED by an earlier block: use the workspace it is in now.
  const wsB = {
    workspaceId: (
      await db.select().from(schema.workspaceRepos).where(eq(schema.workspaceRepos.repoId, B.repoId)).execute()
    )[0]!.workspaceId as number,
  };
  const [a2] = await db
    .insert(repos)
    .values({ accountId: 1, owner: 'orgA', name: 'repoA-related', githubNodeId: 'R_A_related', defaultBranch: 'main' })
    .returning()
    .execute();
  await q.assignReposToWorkspace(wsA.workspaceId, 1, [a2!.id]);
  check('setRelatedRepos(A, A’s workspace, A’s two repos) accepts', (await rr.setRelatedRepos(1, wsA.workspaceId, A.repoId, [a2!.id])) === true);
  check('getRelatedRepoPairs(A) lists the pair', (await rr.getRelatedRepoPairs(1, wsA.workspaceId))?.length === 1);
  check('setRelatedRepos(B, A’s workspace) refuses (IDOR blocked)', (await rr.setRelatedRepos(2, wsA.workspaceId, A.repoId, [])) === false);
  check('getRelatedRepoPairs(B, A’s workspace) is null (IDOR blocked)', (await rr.getRelatedRepoPairs(2, wsA.workspaceId)) === null);
  check(
    'setRelatedRepos(B, B’s workspace, B’s repo, [A’s repo]) stores no relation to A’s repo',
    (await rr.setRelatedRepos(2, wsB.workspaceId, B.repoId, [A.repoId])) === true &&
      (await rr.getRelatedRepoPairs(2, wsB.workspaceId))?.length === 0,
  );
  let fkRefused = false;
  try {
    await db.insert(schema.repoRelations).values({ accountId: 2, workspaceId: wsB.workspaceId, repoId: B.repoId, relatedRepoId: A.repoId }).execute();
  } catch {
    fkRefused = true;
  }
  check('a relation naming A’s repo under account B is refused by the composite FK', fkRefused);
  const pctx = { db, schema, log: { warn() {}, info() {}, error() {} }, github: {} } as any;
  const mine = await picker.relatedRepoPeersFor(pctx, 1, A.prId);
  check('relatedRepoPeersFor(A, A’s PR) reads A’s related repo (mutation check)', mine.length === 1 && mine[0]!.repoId === a2!.id);
  check('relatedRepoPeersFor(B, A’s PR) reads nothing (IDOR blocked)', (await picker.relatedRepoPeersFor(pctx, 2, A.prId)).length === 0);
  await rr.setRelatedRepos(1, wsA.workspaceId, A.repoId, []);
  await q.deleteRepo(a2!.id, 1);
}

// ── SANDBOX WORKSPACE SETTINGS (db/sandbox-settings.ts) ─────────────────────────────────────────
// The workspace id arrives in a request PATH (Settings → Workspace → Sandbox). Positive first, so a
// writer that refused everything fails; then B against A's workspace on every reader and writer.
{
  const sb = await import('../src/db/sandbox-settings.js');
  const wsA = (await q.resolveWorkspaceScope(1, null)).workspaceId;
  check('writeSandboxSettings(A, A’s workspace) stores', (await sb.writeSandboxSettings(1, wsA, { memoryProjects: ['/Users/a/src'] })) === true);
  check('readSandboxSettings(A) reads it back (mutation check)', (await sb.readSandboxSettings(1, wsA))?.memoryProjects?.[0] === '/Users/a/src');
  check('writeSandboxSettings(B, A’s workspace) refuses (IDOR blocked)', (await sb.writeSandboxSettings(2, wsA, { memoryProjects: ['/Users/b'] })) === false);
  check('readSandboxSettings(B, A’s workspace) is null (IDOR blocked)', (await sb.readSandboxSettings(2, wsA)) === null);
  check('getSandboxSettings(B, A’s workspace) is null (IDOR blocked)', (await sb.getSandboxSettings(2, wsA)) === null);
  check('sandboxWorkspaceRepos(A) lists A’s repos (mutation check)', ((await sb.sandboxWorkspaceRepos(1, wsA)) ?? []).some((r) => r.repoId === A.repoId));
  check('sandboxWorkspaceRepos(B, A’s workspace) is null (IDOR blocked)', (await sb.sandboxWorkspaceRepos(2, wsA)) === null);
  check('A’s setting is unchanged by B', (await sb.readSandboxSettings(1, wsA))?.memoryProjects?.[0] === '/Users/a/src');
  let fkRefused = false;
  try {
    await db.insert(schema.sandboxWorkspaceSettings).values({ accountId: 2, workspaceId: wsA }).execute();
  } catch {
    fkRefused = true;
  }
  check('a sandbox setting naming A’s workspace under account B is refused by the composite FK', fkRefused);
  await db.delete(schema.sandboxWorkspaceSettings).where(inArray(schema.sandboxWorkspaceSettings.accountId, [1, 2])).execute();
}

// ── MY TURN DISMISSALS (db/my-turn-dismissals.ts) ──────────────────────────────
// Two id-addressed writes whose ids arrive in a request PATH, and a read every My Turn fold makes.
// Checked non-vacuously: the positive direction first, so a writer that refused EVERYTHING would
// fail rather than pass the cross-tenant half by accident.
{
  const { dismissMyTurn, readMyTurnDismissals, restoreMyTurn } = await import(
    '../src/db/my-turn-dismissals.js'
  );
  check(
    'dismissMyTurn(B, A’s PR) refuses (IDOR blocked)',
    (await dismissMyTurn(2, { kind: 'pr', id: A.prId })) === null,
  );
  check(
    'dismissMyTurn(A, A’s PR) accepts',
    (await dismissMyTurn(1, { kind: 'pr', id: A.prId })) !== null,
  );
  check(
    'readMyTurnDismissals(B) does not see A’s dismissal',
    (await readMyTurnDismissals(2)).length === 0 && (await readMyTurnDismissals(1)).length === 1,
  );
  check(
    'restoreMyTurn(B, A’s PR) deletes nothing (IDOR blocked)',
    (await restoreMyTurn(2, { kind: 'pr', id: A.prId })) === false &&
      (await readMyTurnDismissals(1)).length === 1,
  );
  check(
    'restoreMyTurn(A, A’s PR) deletes A’s row',
    (await restoreMyTurn(1, { kind: 'pr', id: A.prId })) === true &&
      (await readMyTurnDismissals(1)).length === 0,
  );
}

// ── PUSHED SINCE COMMIT LIST (db/my-turn-pushed-since.ts) ─────────────────────
// `GET /api/my-turn/pushed-since/:prId` takes a PR id in the PATH. Positive direction first, so a
// getter that refused everything would fail rather than pass the cross-tenant half by accident.
{
  const { getPushedSinceCommits } = await import('../src/db/my-turn-pushed-since.js');
  const wsA = await q.resolveWorkspaceScope(1, undefined);
  const wsB = await q.resolveWorkspaceScope(2, undefined);
  check(
    'getPushedSinceCommits(A, A’s PR) answers (mutation check)',
    (await getPushedSinceCommits(1, A.prId, wsA.workspaceId, wsA.repoIds)) !== null,
  );
  check(
    'getPushedSinceCommits(B, A’s PR) refuses (IDOR blocked)',
    (await getPushedSinceCommits(2, A.prId, wsB.workspaceId, wsB.repoIds)) === null,
  );
  check(
    'getPushedSinceCommits(B, A’s PR, A’s repo ids) still refuses (account gate, not only membership)',
    (await getPushedSinceCommits(2, A.prId, wsB.workspaceId, [A.repoId])) === null,
  );
}

// ── BLAST RADIUS (db/file-coupling.ts + db/blast-radius-query.ts) ─────────────
// Two id-addressed getters that live OUTSIDE db/queries.ts, so this script cannot see them
// unless they are imported by name.
//
// `getPrImpactLevel` takes a PR ID (the auto-approve impact gate reads it per PR). A leak there would
// let one tenant's dial read another tenant's diff.
//
// `loadRepoCoupling` takes REPO ids and returns file PATHS. Its predicate must be on account_id,
// not repo_id alone; a repo id is guessable.
//
// ⚠ BOTH CHECKS ARE WRITTEN NON-VACUOUSLY: the positive direction is asserted first, so a getter
// that returned null for EVERYTHING would fail rather than pass the cross-tenant half by accident.
{
  const { getPrImpactLevel } = await import('../src/db/blast-radius-query.js');
  const { loadRepoCoupling, rebuildRepoCoupling } = await import('../src/db/file-coupling.js');

  // The fixture PRs carry no `files`, so the level is null for both tenants — which would make a
  // bare "B sees null" check vacuous. Give A's PR a file list first.
  await db
    .update(schema.pullRequests)
    .set({
      files: [{ path: 'src/app.ts', additions: 10, deletions: 4 }],
      additions: 10,
      deletions: 4,
      changedFiles: 1,
    })
    .where(eq(schema.pullRequests.id, A.prId))
    .execute();

  check(
    'getPrImpactLevel(A, A’s PR) MEASURES it — the positive direction, so the next check is not vacuous',
    (await getPrImpactLevel(1, A.prId)) !== null,
  );
  check(
    'getPrImpactLevel(B, A’s PR) returns null (IDOR blocked)',
    (await getPrImpactLevel(2, A.prId)) === null,
  );
  check(
    'getPrImpactLevel(A, B’s PR) returns null (IDOR blocked, both directions)',
    (await getPrImpactLevel(1, B.prId)) === null,
  );

  // The coupling index. The fixture is far below the coverage floor, so no row is written for
  // either tenant — assert that FIRST (a refusal is the correct answer), then that naming a
  // foreign repo id returns nothing regardless.
  check(
    'rebuildRepoCoupling refuses below the coverage floor rather than writing an empty index',
    (await rebuildRepoCoupling(1, A.repoId)) === null,
  );
  check(
    'loadRepoCoupling(B, A’s repo) returns nothing (IDOR blocked)',
    (await loadRepoCoupling(2, [A.repoId])).size === 0,
  );
}

// ── THE DEPENDENCIES TAB (db/security-alerts.ts, sync/backfill-pr-security.ts) ─────────────
// Two readers that live OUTSIDE db/queries.ts, plus the fold that calls one of them.
//
// `deriveSecurityAlerts` reads `pr_comments` / `reviews` / `review_comments`, NONE of which carries
// an account_id: its only tenancy is the list of PR ids it is handed, and its one caller hands it
// the fold's ACCOUNT-SCOPED open-PR ids. So the structural rule is checked directly: it answers for
// the ids it was given and for nothing else, even when another tenant's PR carries the identical
// comment. `prSecurityBackfillWorklist` takes a repo id and spends GitHub quota on what it returns.
//
// ⚠ EVERY CHECK IS SEEDED NON-VACUOUSLY: each account gets a dependency PR (a proven Dependabot
// security fix, never classified by the backfill) AND a Socket "Critical CVE" alert on its base
// PR, so the own-tenant direction is asserted first and a reader that returned nothing would fail.
{
  const { deriveSecurityAlerts } = await import('../src/db/security-alerts.js');
  const { prSecurityBackfillWorklist } = await import('../src/sync/backfill-pr-security.js');
  const [socket] = await db
    .insert(schema.users)
    .values({ githubLogin: 'socket-security', githubNodeId: 'U_iso_socket', githubType: 'Bot' })
    .returning()
    .execute();
  const SOCKET_BODY =
    '<strong>Critical CVE</strong>: see https://socket.dev and https://github.com/advisories/GHSA-9qr9-h5gf-34mp';
  const seedDeps = async (accountId: number, tag: string, base: { repoId: number; prId: number }) => {
    const [dep] = await db
      .insert(pullRequests)
      .values({
        githubNodeId: `PR_dep_${tag}`,
        accountId,
        repoId: base.repoId,
        number: 2,
        title: `Bump x for ${tag}`,
        state: 'open',
        isDraft: false,
        headRefName: 'dependabot/npm_and_yarn/x-1.0.0',
        dependencyVendor: 'dependabot',
        securityFix: 'proven',
        securityCheckedAt: null,
        openedAt: now,
        updatedAt: now,
      })
      .returning()
      .execute();
    await db
      .insert(events)
      .values({
        accountId,
        repoId: base.repoId,
        prId: dep!.id,
        type: 'pr_opened',
        occurredAt: now,
        dedupeKey: `pr_opened:PR_dep_${tag}`,
      })
      .execute();
    await db
      .insert(schema.prComments)
      .values({
        githubNodeId: `IC_iso_socket_${tag}`,
        prId: base.prId,
        authorId: socket!.id,
        body: SOCKET_BODY,
        createdAt: now,
      })
      .execute();
    return dep!.id;
  };
  const depA = await seedDeps(1, 'A', A);
  const depB = await seedDeps(2, 'B', B);

  // The workspace that holds the account's repo NOW — earlier sections move repos between
  // workspaces, so the Default one is not a safe guess.
  const scopeHolding = async (accountId: number, repoId: number) => {
    const [m] = await db
      .select({ workspaceId: schema.workspaceRepos.workspaceId })
      .from(schema.workspaceRepos)
      .where(
        and(eq(schema.workspaceRepos.accountId, accountId), eq(schema.workspaceRepos.repoId, repoId)),
      )
      .execute();
    return q.resolveWorkspaceScope(accountId, m!.workspaceId);
  };
  const securityPrIds = async (accountId: number, repoId: number) => {
    const s = await scopeHolding(accountId, repoId);
    const insights = await q.getWorkspaceInsights(accountId, undefined, s, { uncapped: true });
    return {
      security: new Set(insights.cards.filter((c) => c.kind === 'security').map((c) => c.prId)),
      anyPr: new Set(insights.cards.flatMap((c) => ('prId' in c && c.prId != null ? [c.prId] : []))),
    };
  };
  const insA = await securityPrIds(1, A.repoId);
  check(
    'getWorkspaceInsights(A) has a security card for A’s dependency PR AND for A’s alerted PR',
    insA.security.has(depA) && insA.security.has(A.prId),
  );
  check(
    'getWorkspaceInsights(A) names no PR of B’s',
    !insA.anyPr.has(B.prId) && !insA.anyPr.has(depB),
  );
  const insB = await securityPrIds(2, B.repoId);
  check(
    'getWorkspaceInsights(B) has a security card for B’s dependency PR AND for B’s alerted PR',
    insB.security.has(depB) && insB.security.has(B.prId),
  );
  check(
    'getWorkspaceInsights(B) names no PR of A’s',
    !insB.anyPr.has(A.prId) && !insB.anyPr.has(depA),
  );

  const wlOwn = await prSecurityBackfillWorklist(2, B.repoId);
  check(
    'prSecurityBackfillWorklist(B, B’s repo) lists B’s unclassified dependency PR',
    wlOwn.some((r) => r.id === depB),
  );
  check(
    'prSecurityBackfillWorklist(A, B’s repo) lists nothing (IDOR blocked)',
    (await prSecurityBackfillWorklist(1, B.repoId)).length === 0,
  );

  const automated = new Set([socket!.id]);
  const alertsA = await deriveSecurityAlerts([A.prId], automated, new Map());
  check(
    'deriveSecurityAlerts([A’s PR]) finds A’s alert',
    (alertsA.get(A.prId)?.length ?? 0) === 1,
  );
  check(
    'deriveSecurityAlerts([A’s PR]) answers for A’s PR only, though B’s carries the same comment',
    [...alertsA.keys()].every((id) => id === A.prId),
  );
}

// ── MY TURN: SETTINGS, MENTIONS, REPLIES, PROMOTIONS (db/my-turn-settings.ts, getMyTurn) ──────
// The per-ACCOUNT settings row, and five sections whose readers are new: `mentions` (a join on
// `pr_mentions`, whose rows carry a LOGIN), `commentReplies` and `threadReplies` (comment tables
// with no account_id of their own), and the promotion `ownCiRed`.
//
// ⚠ THE NEGATIVE HAS TO BE ABLE TO FAIL. Account 1's placeholder login is empty, which makes
// getMyTurn short-circuit — so both accounts get a real viewer first, and account A's data carries
// BAIT: rows keyed on B's own login ('bob') or authored by B's viewer. A reader that dropped its
// account predicate would hand those to B, because by login and authorship they ARE B's. Each A
// section is asserted populated FIRST, and B's own positives prove B's fold ran at all.
{
  const { setMyTurnSettings } = await import('../src/auth/account.js');
  const { getMyTurnSettings } = await import('../src/db/my-turn-settings.js');
  const { resolveMyTurnSettings } = await import('@pierre-review/shared');
  const { users, prComments, reviewThreads, reviewComments, prMentions } = schema;
  const HOUR = 3_600_000;
  const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * HOUR);

  await db.update(accounts).set({ githubLogin: 'viewer-a' }).where(eq(accounts.id, 1)).execute();
  const mkUser = async (login: string) =>
    (
      await db
        .insert(users)
        .values({ githubLogin: login, githubNodeId: `U_mt_${login}`, isBot: false })
        .returning()
        .execute()
    )[0]!.id;
  const viewerA = await mkUser('viewer-a');
  const viewerB = await mkUser('bob');
  const colleague = await mkUser('colleague-mt');
  // The onboarding floor: every event below must postdate the repo being ADDED.
  await db
    .update(repos)
    .set({ createdAt: at(30 * 24) })
    .where(inArray(repos.id, [A.repoId, B.repoId]))
    .execute();

  let n = 100;
  const mkPr = async (
    accountId: number,
    repoId: number,
    tag: string,
    authorId: number | null,
    ci?: 'failure',
  ) => {
    const [pr] = await db
      .insert(pullRequests)
      .values({
        githubNodeId: `PR_mt_${tag}`,
        accountId,
        repoId,
        number: n++,
        title: `My Turn ${tag}`,
        authorId,
        state: 'open',
        isDraft: false,
        ciStatus: ci ?? null,
        openedAt: at(48),
        updatedAt: at(1),
      })
      .returning()
      .execute();
    await db
      .insert(events)
      .values({
        accountId,
        repoId,
        prId: pr!.id,
        type: 'pr_opened',
        occurredAt: at(47),
        dedupeKey: `pr_opened:PR_mt_${tag}`,
      })
      .execute();
    return pr!.id;
  };
  const comment = async (prId: number, tag: string, authorId: number, hoursAgo: number) =>
    db
      .insert(prComments)
      .values({ prId, githubNodeId: `IC_mt_${tag}`, authorId, body: `comment ${tag}`, createdAt: at(hoursAgo) })
      .execute();
  const threadWithReply = async (prId: number, tag: string, commenter: number) => {
    const [t] = await db
      .insert(reviewThreads)
      .values({
        prId,
        githubNodeId: `RT_mt_${tag}`,
        path: 'src/a.ts',
        isResolved: false,
        derivedState: 'replied_unresolved',
        originalCommenterId: colleague,
        createdAt: at(4),
      })
      .returning()
      .execute();
    const rc = (who: number, hoursAgo: number, k: string) =>
      db
        .insert(reviewComments)
        .values({
          prId,
          threadId: t!.id,
          githubNodeId: `RC_mt_${tag}_${k}`,
          authorId: who,
          body: `thread ${k}`,
          createdAt: at(hoursAgo),
        })
        .execute();
    await rc(colleague, 4, 'root');
    await rc(commenter, 3, 'mine');
    await rc(colleague, 2, 'answer');
    return t!.id;
  };
  const mention = async (accountId: number, repoId: number, prId: number, login: string) =>
    db
      .insert(prMentions)
      .values({ accountId, repoId, prId, login, mentionedAt: at(1), mentionedByUserId: colleague })
      .execute();

  // A's own rows, and BAIT for B inside A's account.
  const aMention = await mkPr(1, A.repoId, 'a-mention', colleague);
  await mention(1, A.repoId, aMention, 'viewer-a');
  const baitMention = await mkPr(1, A.repoId, 'bait-mention', colleague);
  await mention(1, A.repoId, baitMention, 'bob');
  const aReply = await mkPr(1, A.repoId, 'a-reply', colleague);
  await comment(aReply, 'a-mine', viewerA, 3);
  await comment(aReply, 'a-answer', colleague, 2);
  const baitReply = await mkPr(1, A.repoId, 'bait-reply', colleague);
  await comment(baitReply, 'bait-mine', viewerB, 3);
  await comment(baitReply, 'bait-answer', colleague, 2);
  const aThreadPr = await mkPr(1, A.repoId, 'a-thread', colleague);
  const aThread = await threadWithReply(aThreadPr, 'a', viewerA);
  const baitThreadPr = await mkPr(1, A.repoId, 'bait-thread', colleague);
  const baitThread = await threadWithReply(baitThreadPr, 'bait', viewerB);
  const aOwn = await mkPr(1, A.repoId, 'a-own', viewerA, 'failure');
  const baitOwn = await mkPr(1, A.repoId, 'bait-own', viewerB, 'failure');
  // B's own positives: its fold must actually run for the negatives below to mean anything.
  const bOwn = await mkPr(2, B.repoId, 'b-own', viewerB, 'failure');

  // THE SETTING IS PER ACCOUNT. A saves; B still reads the product default.
  await setMyTurnSettings(1, { showNewPrs: true });
  const settingsA = await getMyTurnSettings(1);
  const settingsB = await getMyTurnSettings(2);
  check("getMyTurnSettings(A) holds A's saved switch", settingsA.showNewPrs);
  check(
    "getMyTurnSettings(B) is the product default after A saves",
    settingsB.configKey === resolveMyTurnSettings(null).configKey && !settingsB.showNewPrs,
  );
  // …and B switches the survey on too, so a leak would have somewhere to land.
  await setMyTurnSettings(2, { showNewPrs: true });

  const mtA = await q.getMyTurn(1);
  check("getMyTurn(A) has A's mention", mtA.mentions.some((m) => m.prId === aMention));
  check("getMyTurn(A) has A's comment reply", mtA.commentReplies.some((m) => m.prId === aReply));
  check("getMyTurn(A) has A's thread reply", mtA.threadReplies.some((t) => t.threadId === aThread));
  check("getMyTurn(A) has A's own red build", mtA.ownCiRed.some((m) => m.prId === aOwn));

  const mtB = await q.getMyTurn(2);
  check("getMyTurn(B) has B's own red build (B's fold ran)", mtB.ownCiRed.some((m) => m.prId === bOwn));
  const aPrs = new Set([aMention, baitMention, aReply, baitReply, aThreadPr, baitThreadPr, aOwn, baitOwn]);
  check(
    "getMyTurn(B) has none of A's mentions — not even the row keyed on B's own login",
    !mtB.mentions.some((m) => aPrs.has(m.prId)),
  );
  check(
    "getMyTurn(B) has none of A's comment replies — not even after B's viewer's comment",
    !mtB.commentReplies.some((m) => aPrs.has(m.prId)),
  );
  check(
    "getMyTurn(B) has none of A's thread replies",
    !mtB.threadReplies.some((t) => aPrs.has(t.prId) || t.threadId === aThread || t.threadId === baitThread),
  );
  check(
    "getMyTurn(B) has none of A's own-work PRs — not even one B's viewer authored",
    !mtB.ownCiRed.some((m) => aPrs.has(m.prId)),
  );

  // THE AI REVIEW SEEN STAMP (db/claude-review-seen.ts): B cannot stamp A's run; A can.
  const { markClaudeReviewSeen } = await import('../src/db/claude-review-seen.js');
  const [runA] = await db
    .insert(schema.claudeReviews)
    .values({
      accountId: 1,
      prId: aOwn,
      headSha: 'sha_seen_a',
      status: 'succeeded',
      model: 'claude-opus-4-8',
      createdAt: at(1),
      finishedAt: at(1),
    })
    .returning({ id: schema.claudeReviews.id })
    .execute();
  check('markClaudeReviewSeen(B, A’s run) refuses (IDOR blocked)', (await markClaudeReviewSeen(db, 2, aOwn, runA!.id)) === null);
  check('markClaudeReviewSeen(A, A’s run) stamps it', (await markClaudeReviewSeen(db, 1, aOwn, runA!.id)) === 1);
}

// ── THE AGENTIC TABLES (core since migration 0074 / pg 0061) ─────────────────────────────────────
// ai_fixes (AI Fix's runs) moved from the plugin with its feature; its cases moved from
// apps/backend/src/platform/test/isolation.test.ts. (review_learnings, review memory's table, sat beside it until
// migration 0075 / pg 0062 dropped it.) It has no foreign key, so the account predicate in every
// getter is the WHOLE guarantee. Both accounts get a row on the SAME source review id, so a dropped
// predicate would have something to leak — and the MUTATION check below proves the seed is not
// vacuous.
{
  const { buildAgentContext } = await import('../src/review/agent-context.js');
  const fixes = await import('../src/coding/ai-fix/persist.js');
  const { getFixPrContext } = await import('../src/coding/ai-fix/pr-context.js');
  const { getFixStatus } = await import('../src/coding/ai-fix/manager.js');
  const autoSettings = await import('../src/review/claude-review/auto-settings.js');
  const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent; } };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const actx = buildAgentContext(silent as any);
  const SHARED_REVIEW = 1000;
  const fixFor = (accountId: number, repoId: number, prId: number, sha: string) =>
    fixes.insertQueuedFix(actx, {
      accountId,
      repoId,
      prId,
      baseSha: sha,
      model: 'm',
      seed: 'plain',
      sourceReviewId: SHARED_REVIEW,
      prompt: 'p',
    });
  const fixA = await fixFor(1, A.repoId, A.prId, 'shaA');
  const fixB = await fixFor(2, B.repoId, B.prId, 'shaB');
  check("getFixById(A's fix, A) returns it", (await fixes.getFixById(actx, 1, fixA))?.baseSha === 'shaA');
  check("getFixById(B's fix, A) returns null (IDOR blocked)", (await fixes.getFixById(actx, 1, fixB)) === null);
  check("getLatestFix(A, B.pr) returns null", (await fixes.getLatestFix(actx, 1, B.prId)) == null);
  check("listFixHistory(A, B.pr) is empty", (await fixes.listFixHistory(actx, 1, B.prId)).length === 0);
  check(
    "listFixHistory(A, A.pr) holds only A's run",
    (await fixes.listFixHistory(actx, 1, A.prId)).every((r) => r.accountId === 1),
  );
  check("getFixPrContext(B.pr, A) returns null", (await getFixPrContext(actx, 1, B.prId)) === null);
  const stB = await getFixStatus(actx, 1, B.prId);
  check("getFixStatus(A, B.pr) reports idle with no fix id", stB.status === 'idle' && stB.fixId === null);
  const af = schema.aiFixes;
  const anyFix = await db.select().from(af).where(inArray(af.id, [fixA, fixB])).execute();
  check('MUTATION: without the account predicate both fixes are reachable by id', anyFix.length === 2);

  // The auto-review switch (workspaces.auto_review_enabled[_at]) — id-addressed by a PATH param.
  check(
    "readWorkspaceAutoReview(A, B's workspace) is null (→ 404)",
    (await autoSettings.readWorkspaceAutoReview(actx, 1, defaultB)) === null,
  );
  check(
    "setWorkspaceAutoReview(A, B's workspace) is refused (→ 404)",
    (await autoSettings.setWorkspaceAutoReview(actx, 1, defaultB, { enabled: true })) === null,
  );
  check(
    "B's workspace stays OFF after A's attempt",
    (await autoSettings.readWorkspaceAutoReview(actx, 2, defaultB))?.enabled === false,
  );
  // The auto AI Fix switch (workspaces.auto_fix_enabled, migration 0083, OFF by default since 0084) rides the same writer.
  check(
    "setWorkspaceAutoReview(A, B's workspace, autoFixEnabled) is refused (→ 404)",
    (await autoSettings.setWorkspaceAutoReview(actx, 1, defaultB, { autoFixEnabled: true })) === null,
  );
  check(
    "B's auto fix stays OFF (the default) after A's attempt",
    (await autoSettings.readWorkspaceAutoReview(actx, 2, defaultB))?.autoFixEnabled === false,
  );
  // The workspace holding B's repo NOW (earlier sections move repos off the Default one).
  const [holdB] = (await db
    .select({ workspaceId: schema.workspaceRepos.workspaceId })
    .from(schema.workspaceRepos)
    .where(and(eq(schema.workspaceRepos.accountId, 2), eq(schema.workspaceRepos.repoId, B.repoId)))
    .execute()) as Array<{ workspaceId: number }>;
  const wsHoldingB = holdB?.workspaceId ?? defaultB;
  await autoSettings.setWorkspaceAutoReview(actx, 2, wsHoldingB, { autoFixEnabled: true });
  check(
    "MUTATION: B's own read of its PR sees B's switch ON (the check below is not vacuous)",
    (await autoSettings.readWorkspaceAutoFixForPr(actx, 2, B.prId)) === true,
  );
  check(
    "readWorkspaceAutoFixForPr(A, B.pr) never reads B's workspace switch",
    (await autoSettings.readWorkspaceAutoFixForPr(actx, 1, B.prId)) === false,
  );
  await autoSettings.setWorkspaceAutoReview(actx, 2, wsHoldingB, { autoFixEnabled: false });
  // AUTO-POSTING (workspaces.auto_post_enabled + auto_post_settings, migration 0087): the same
  // writer, and the per-PR read auto-posting gates on. It WRITES TO GITHUB as the reader, so a
  // cross-account read answering "on" would post on another tenant's PR.
  // Auto-posting is ON by default (2026-11-04): B switches it off first, so A's write would show.
  await autoSettings.setWorkspaceAutoReview(actx, 2, defaultB, { autoPost: { enabled: false } });
  check(
    "setWorkspaceAutoReview(A, B's workspace, autoPost) is refused (→ 404)",
    (await autoSettings.setWorkspaceAutoReview(actx, 1, defaultB, { autoPost: { enabled: true } })) === null,
  );
  check(
    "B's auto-posting stays OFF (B's stored false) after A's attempt",
    (await autoSettings.readWorkspaceAutoReview(actx, 2, defaultB))?.autoPost.enabled === false,
  );
  await autoSettings.setWorkspaceAutoReview(actx, 2, wsHoldingB, { autoPost: { enabled: true } });
  check(
    "MUTATION: B's own read of its PR sees B's auto-posting ON (the check below is not vacuous)",
    (await autoSettings.readWorkspaceAutoPostForPr(actx, 2, B.prId))?.settings.enabled === true,
  );
  check(
    "readWorkspaceAutoPostForPr(A, B.pr) is null — never B's workspace switch",
    (await autoSettings.readWorkspaceAutoPostForPr(actx, 1, B.prId)) === null,
  );
  await autoSettings.setWorkspaceAutoReview(actx, 2, wsHoldingB, { autoPost: { enabled: false } });
  await autoSettings.setWorkspaceAutoReview(actx, 1, defaultA, { enabled: true });
  const roster = await autoSettings.listAutoReviewWorkspaces(actx);
  check(
    'the auto-review roster carries each row with its OWN account',
    roster.length === 1 && roster[0]!.accountId === 1 && roster[0]!.workspaceId === defaultA,
  );
}

// ── TICKET REVIEW (migration 0080 / pg 0067) ─────────────────────────────────────────────────────
// Runs, their member PRs and their items. Run and item ids arrive in request PATHS, so every
// id-addressed getter must answer null for the other account; the batched state read and the PR
// lists must never surface the other account's runs. Both accounts review the SAME ident, so a
// dropped account predicate would have something to leak — the MUTATION check proves it.
{
  const { buildAgentContext } = await import('../src/review/agent-context.js');
  const tr = await import('../src/review/ticket-review/persist.js');
  const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent; } };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tctx = buildAgentContext(silent as any);
  const IDENT = 'jira:https://acme.atlassian.net/rest/api/3#ISO-1';
  const runFor = async (accountId: number, workspaceId: number, prId: number, repoId: number) => {
    const id = await tr.insertQueuedTicketReview(tctx, {
      accountId,
      workspaceId,
      ident: IDENT,
      ticketKey: 'ISO-1',
      ticketTitle: 't',
      originPrId: prId,
      trigger: 'cascade',
      model: 'm',
    });
    await tr.markTicketReviewRunning(tctx, accountId, id, {
      ticket: { title: 't', description: null, acceptanceCriteria: 'a' },
      ticketHash: 'h',
      fingerprint: 'f',
      prCount: 1,
      members: [{ prId, repoId, headSha: 's', state: 'open', checkedOut: true }],
    });
    await tr.saveTicketReviewSuccess(tctx, accountId, id, {
      alignment: 'partly_aligned',
      summary: 's',
      assessment: { alignment: 'partly_aligned', summary: 's', criteria: [], missing: [], notRequested: [] },
      costUsd: null,
      inputTokens: null,
      outputTokens: null,
      numTurns: 1,
      items: [{ ref: 'M1', status: 'missing', title: 'x', body: '', ownerPrId: prId, path: null, line: null }],
    });
    return id;
  };
  const trA = await runFor(1, defaultA, A.prId, A.repoId);
  const trB = await runFor(2, defaultB, B.prId, B.repoId);
  const itemB = (await tr.getTicketReviewById(tctx, 2, trB))!.items[0]!.id;
  check("getTicketReviewById(A's run, A) returns it", (await tr.getTicketReviewById(tctx, 1, trA))?.id === trA);
  check("getTicketReviewById(B's run, A) returns null (IDOR blocked)", (await tr.getTicketReviewById(tctx, 1, trB)) === null);
  check(
    "getTicketItemPostContext(B's run+item, A) returns null",
    (await tr.getTicketItemPostContext(tctx, 1, trB, itemB)) === null,
  );
  check(
    "markTicketItemPosted(B's item, A) is refused",
    (await tr.markTicketItemPosted(tctx, 1, itemB, { prId: A.prId, commentId: 'x' })) === false,
  );
  check(
    "B's item stays unposted after A's attempt",
    (await tr.getTicketReviewById(tctx, 2, trB))!.items[0]!.posted === null,
  );
  const latestA = await tr.getLatestTicketReview(tctx, 1, IDENT);
  check('getLatestTicketReview(A, shared ident) is A\'s run', latestA?.id === trA);
  const statesA = await tr.getTicketStateInputs(tctx, 1, [IDENT]);
  check("getTicketStateInputs(A) sees only A's run", statesA.get(IDENT)?.latest?.id === trA);
  check("listLatestTicketReviewsForPr(A, B.pr) is empty", (await tr.listLatestTicketReviewsForPr(tctx, 1, B.prId)).length === 0);
  check("getOwnedTicketItemsForPr(A, B.pr) is empty", (await tr.getOwnedTicketItemsForPr(tctx, 1, B.prId)).length === 0);
  check(
    "countAutoTicketReviewsSince(A, B's workspace) is 0",
    (await tr.countAutoTicketReviewsSince(tctx, 1, defaultB, 0)) === 0,
  );
  check(
    "countAutoTicketReviewsSince(A, A's workspace) counts A's cascade run",
    (await tr.countAutoTicketReviewsSince(tctx, 1, defaultA, 0)) === 1,
  );
  const t = schema.ticketReviews;
  const both = await db.select().from(t).where(eq(t.ticketIdent, IDENT)).execute();
  check('MUTATION: without the account predicate both runs share the ident', both.length === 2);
  // STRUCTURAL: a member row pairing A's run with B's PR fails in the database.
  let crossRefused = false;
  try {
    await db
      .insert(schema.ticketReviewMembers)
      .values({ ticketReviewId: trA, accountId: 1, prId: B.prId, repoId: B.repoId, headSha: 's', prState: 'open' })
      .execute();
  } catch {
    crossRefused = true;
  }
  check("a member row naming B's PR under A's run is refused by the composite FK", crossRefused);

  // CONTRIBUTION CARDS (migration 0086 / pg 0073): one per (account, PR, head). Both accounts store
  // a card at the SAME head, so a dropped account predicate would have something to leak.
  const cards = await import('../src/review/ticket-review/cards.js');
  const card = (summary: string) => ({ summary, interfaces: [], criteria: [], looseEnds: [] });
  const CARD_HEAD = 'c'.repeat(40);
  await cards.saveCards(tctx, 1, [
    { prId: A.prId, headSha: CARD_HEAD, card: card('A'), changedFiles: [], source: 'prepass', model: 'm', costUsd: null },
  ]);
  await cards.saveCards(tctx, 2, [
    { prId: B.prId, headSha: CARD_HEAD, card: card('B'), changedFiles: [], source: 'prepass', model: 'm', costUsd: null },
  ]);
  check(
    "readCardsAt(A, A's PR) returns A's card",
    (await cards.readCardsAt(tctx, 1, [{ prId: A.prId, headSha: CARD_HEAD }])).get(A.prId)?.card.summary === 'A',
  );
  check(
    "readCardsAt(A, B's PR) returns nothing (IDOR blocked)",
    (await cards.readCardsAt(tctx, 1, [{ prId: B.prId, headSha: CARD_HEAD }])).size === 0,
  );
  const sameHead = await db
    .select()
    .from(schema.ticketReviewPrCards)
    .where(eq(schema.ticketReviewPrCards.headSha, CARD_HEAD))
    .execute();
  check('MUTATION: without the account predicate both cards share the head', sameHead.length === 2);
  let crossCard = false;
  try {
    await db
      .insert(schema.ticketReviewPrCards)
      .values({ accountId: 1, prId: B.prId, headSha: 'x', card: { ...card('x'), changedFiles: [] }, source: 'prepass', model: 'm' })
      .execute();
  } catch {
    crossCard = true;
  }
  check("a card naming B's PR under account A is refused by the composite FK", crossCard);
}

// ── CI REVIEW (migration 0082 / pg 0069) ─────────────────────────────────────────────────────────
// Runs and their per-check items. Run ids arrive in request PATHS, so every id-addressed getter must
// answer null for the other account; the batched state read, the synced CI read and AI Fix's CI half
// must never surface the other account's rows. Both accounts' runs share a head sha, so a dropped
// account predicate would have something to leak — the MUTATION check proves it.
{
  const { buildAgentContext } = await import('../src/review/agent-context.js');
  const cr = await import('../src/review/ci-review/persist.js');
  const { ciStatesFor } = await import('../src/review/ci-review/routes.js');
  const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent; } };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cctx = buildAgentContext(silent as any);
  const SHA = 'f'.repeat(40);
  const runFor = async (accountId: number, workspaceId: number, prId: number, repoId: number) => {
    const id = await cr.insertQueuedCiReview(cctx, {
      accountId,
      workspaceId,
      prId,
      repoId,
      headSha: SHA,
      triggerKey: null,
      trigger: 'auto',
      model: 'm',
    });
    await cr.markCiReviewRunning(cctx, accountId, id, { headSha: SHA, failingChecks: ['test'], ciState: { state: 'failing', checkCount: 1 } });
    await cr.saveCiReviewSuccess(cctx, accountId, id, {
      summary: 's',
      numTurns: 1,
      items: [
        {
          ref: 'F1',
          checkName: 'test',
          jobId: 1,
          step: null,
          url: null,
          sent: true,
          carried: false,
          status: 'diagnosed',
          notCheckedReason: null,
          cause: 'c',
          explanation: 'e',
          category: 'test',
          fixableInPr: true,
          relatedFiles: [],
          assessedAtHead: SHA,
          path: null,
          line: null,
          suggestion: null,
        },
      ],
    });
    return id;
  };
  const crA = await runFor(1, defaultA, A.prId, A.repoId);
  const crB = await runFor(2, defaultB, B.prId, B.repoId);
  check("getCiReviewById(A's run, A) returns it", (await cr.getCiReviewById(cctx, 1, crA))?.id === crA);
  check("getCiReviewById(B's run, A) returns null (IDOR blocked)", (await cr.getCiReviewById(cctx, 1, crB)) === null);
  check("getCiReviewRow(B's run, A) returns null", (await cr.getCiReviewRow(cctx, 1, crB)) === null);
  check("getLatestCiReviewForPr(A, B.pr) is null", (await cr.getLatestCiReviewForPr(cctx, 1, B.prId)) === null);
  check("getCiPrContext(A, B.pr) is null (→ 404 on start)", (await cr.getCiPrContext(cctx, 1, B.prId)) === null);
  check("getCiStateInputs(A, B.pr) carries no run", (await cr.getCiStateInputs(cctx, 1, [B.prId])).get(B.prId)?.latest == null);
  check("readSyncedCi(A, B.pr) is empty", (await cr.readSyncedCi(cctx, 1, [B.prId])).size === 0);
  check("ciStatesFor(A, B.pr) reads none", (await ciStatesFor(cctx, 1, [B.prId])).get(B.prId)?.status === 'none');
  check("getLatestSucceededCiReviewAtHead(A, B.pr) is null", (await cr.getLatestSucceededCiReviewAtHead(cctx, 1, B.prId, SHA)) === null);
  check("getFixableCiItemsForPr(A, B.pr) is empty", (await cr.getFixableCiItemsForPr(cctx, 1, B.prId)).length === 0);
  check("countAutoCiReviewsSince(A, B's workspace) is 0", (await cr.countAutoCiReviewsSince(cctx, 1, defaultB, 0)) === 0);
  check("countAutoCiReviewsSince(A, A's workspace) counts A's run", (await cr.countAutoCiReviewsSince(cctx, 1, defaultA, 0)) === 1);
  await cr.markCiReviewFailed(cctx, 1, crB, 'hijack');
  check("markCiReviewFailed(B's run, A) leaves it succeeded", (await cr.getCiReviewById(cctx, 2, crB))?.status === 'succeeded');
  const t = schema.ciReviews;
  const both = await db.select().from(t).where(eq(t.headSha, SHA)).execute();
  check('MUTATION: without the account predicate both runs share the head', both.length === 2);
  // STRUCTURAL: an item pairing B's run with account A, and a run pairing A with B's PR, fail in the
  // database.
  let itemRefused = false;
  try {
    await db
      .insert(schema.ciReviewItems)
      .values({ ciReviewId: crB, accountId: 1, checkName: 'x', status: 'not_checked', assessedAtHead: SHA })
      .execute();
  } catch {
    itemRefused = true;
  }
  check("an item naming B's run under account A is refused by the composite FK", itemRefused);
  let runRefused = false;
  try {
    await db
      .insert(schema.ciReviews)
      .values({ accountId: 1, workspaceId: defaultA, prId: B.prId, repoId: B.repoId, headSha: SHA, status: 'queued', model: 'm' })
      .execute();
  } catch {
    runRefused = true;
  }
  check("a run naming B's PR under account A is refused by the composite FK", runRefused);

  // ── CHECK THREADS (claude_thread_checks, migration 0122 / pg 0109) ──
  // A check per account on the SAME head; every getter and the fold answer for the caller only.
  const tcp = await import('../src/review/claude-review/thread-check-persist.js');
  const { currentThreadAssessmentsForPrs } = await import('../src/review/claude-review/thread-judgements.js');
  const judged = (threadId: number) => ({
    ref: 'R1', threadId, sent: true, carried: false, authorLogin: 'x', authorIsBot: false, path: 'a.ts',
    line: 1, excerpt: 'e', commentCount: 1, lastCommentAt: null, url: null, validity: 'valid' as const,
    addressed: 'addressed' as const, explanation: null, draftReply: null, assessedAtHead: SHA,
  });
  const checkFor = async (accountId: number, ws: number, prId: number, repoId: number) => {
    const id = await tcp.insertQueuedThreadCheck(cctx, {
      accountId, workspaceId: ws, prId, repoId, headSha: SHA, trigger: 'auto', model: 'claude-sonnet-5-6', commentsThrough: null,
    });
    await tcp.saveThreadCheckSuccess(cctx, accountId, id, { assessments: [judged(accountId * 100)] });
    return id;
  };
  const tcA = await checkFor(1, defaultA, A.prId, A.repoId);
  const tcB = await checkFor(2, defaultB, B.prId, B.repoId);
  check("getThreadCheckRow(A's check, A) returns it", (await tcp.getThreadCheckRow(cctx, 1, tcA))?.id === tcA);
  check("getThreadCheckRow(B's check, A) is null (IDOR blocked)", (await tcp.getThreadCheckRow(cctx, 1, tcB)) === null);
  check("getLatestThreadCheck(A, B.pr) is null", (await tcp.getLatestThreadCheck(cctx, 1, B.prId)) === null);
  check("countAutoThreadChecksSince(A, B's workspace) is 0", (await tcp.countAutoThreadChecksSince(cctx, 1, defaultB, 0)) === 0);
  check("countAutoThreadChecksSince(A, A's workspace) counts A's check", (await tcp.countAutoThreadChecksSince(cctx, 1, defaultA, 0)) === 1);
  check("currentThreadAssessmentsForPrs(A, B.pr) reads nothing", !(await currentThreadAssessmentsForPrs(cctx, 1, [B.prId])).has(B.prId));
  check(
    "currentThreadAssessmentsForPrs(A, A.pr) reads A's check",
    (await currentThreadAssessmentsForPrs(cctx, 1, [A.prId])).get(A.prId)?.checkId === tcA,
  );
  await tcp.markThreadCheckFailed(cctx, 1, tcB, 'hijack');
  check("markThreadCheckFailed(B's check, A) leaves it succeeded", (await tcp.getThreadCheckRow(cctx, 2, tcB))?.status === 'succeeded');
  const ctcAll = await db.select().from(schema.claudeThreadChecks).where(eq(schema.claudeThreadChecks.headSha, SHA)).execute();
  check('MUTATION: without the account predicate both checks share the head', ctcAll.length === 2);
  let checkRefused = false;
  try {
    await db
      .insert(schema.claudeThreadChecks)
      .values({ accountId: 1, workspaceId: defaultA, prId: B.prId, repoId: B.repoId, headSha: SHA, status: 'queued', model: 'm' })
      .execute();
  } catch {
    checkRefused = true;
  }
  check("a check naming B's PR under account A is refused by the composite FK", checkRefused);
}

// ── THE ISSUE TRACKER (tracker/, CORE since apiVersion 23) ─────────────────────────────────────
// `workspace_trackers` (a credential per workspace), `tracker_tickets` (stored stories) and
// `pro_jira_ac_fields`. BOTH accounts point at the SAME Jira site and name the SAME key, so the
// ticket ident is identical across tenants — every membership / story read must still answer only
// for the caller (the MUTATION check proves there is something to leak). Workspace ids arrive in a
// request PATH (→ 404) and the composite FK refuses a cross-account pair in the database; PR ids
// arrive in paths and bodies (→ 404 / absent).
{
  const { buildTrackerContext } = await import('../src/tracker/runtime.js');
  const ts = await import('../src/tracker/settings.js');
  const { ownedWorkspaceId } = await import('../src/tracker/context.js');
  const store = await import('../src/tracker/store.js');
  const peers = await import('../src/tracker/peers.js');
  const { ticketLinksForPrs } = await import('../src/tracker/links.js');
  const { ticketMergedPrs } = await import('../src/tracker/merged.js');
  const { detectPrTickets, prTicketRefs } = await import('../src/tracker/enricher.js');
  const { registerTrackerRoutes } = await import('../src/tracker/routes.js');
  const silentLog = { info() {}, warn() {}, error() {} };
  const tctx = buildTrackerContext(silentLog);
  const SITE = 'https://acme.atlassian.net';
  for (const [acct, ws] of [
    [1, defaultA],
    [2, defaultB],
  ] as const) {
    await ts.writeWorkspaceTracker(tctx, acct, ws, {
      issue: { provider: 'jira', baseUrl: SITE, projectKeys: ['ENG'] },
      jira: { token: `token-of-${acct}` },
    });
  }
  // Both PRs name ENG-1 (a title the detection will find), and each account has a stored row.
  await db.update(pullRequests).set({ title: 'ENG-1 shared key' }).where(inArray(pullRequests.id, [A.prId, B.prId])).execute();
  const at = new Date();
  for (const [acct, ws, prId, title] of [
    [1, defaultA, A.prId, 'A story'],
    [2, defaultB, B.prId, 'B story'],
  ] as const) {
    await store.upsertTicketRow(tctx, acct, prId, 'ENG-1', {
      workspaceId: ws,
      provider: 'jira',
      detectedFrom: 'title',
      detectOrder: 0,
      apiRoot: SITE,
      url: `${SITE}/browse/ENG-1`,
      state: 'ok',
      errorCode: null,
      title,
      description: `${title} text`,
      acceptanceCriteria: '',
      acFieldId: null,
      acFieldName: null,
      acFieldSource: 'default',
      issueTypeId: '1',
      issueTypeName: 'Story',
      statusName: 'To Do',
      statusCategory: 'new',
      assigneeName: null,
      assigneeAccountId: null,
      assigneeAvatarUrl: null,
      candidatesJson: '[]',
      omittedCandidates: 0,
      fetchedAt: at,
      checkedAt: at,
      nextCheckAt: at,
    });
  }
  await store.writeAcFieldSetting(tctx, 2, defaultB, SITE, '1', { id: 'customfield_9', name: 'B field' }, at);
  const IDENT = `jira:${SITE}#ENG-1`;

  check("ownedWorkspaceId(A, B's workspace) is null", (await ownedWorkspaceId(tctx, 1, defaultB)) === null);
  const crossRead = await ts.readWorkspaceTracker(tctx, 1, defaultB);
  check("readWorkspaceTracker(A, B's workspace) sees no tracker and no token", crossRead.issue.provider === null && !crossRead.jira.hasToken);
  let trackerRefused = false;
  try {
    await ts.writeWorkspaceTracker(tctx, 1, defaultB, { issue: { provider: 'jira', baseUrl: 'https://evil.example' } });
  } catch {
    trackerRefused = true;
  }
  check("a tracker row naming B's workspace under account A is refused by the composite FK", trackerRefused);
  const bAccess = await ts.readWorkspaceTrackerAccess(tctx, 2, defaultB);
  check("B's own token still opens as B's (A's write did not touch it)", bAccess.token.state === 'ok' && bAccess.token.token === 'token-of-2');
  check("readStoredTickets(A, [B.pr]) is empty", (await store.readStoredTickets(tctx, 1, [B.prId])).length === 0);
  check("readAcFieldSettings(A, [B's workspace]) is empty", (await store.readAcFieldSettings(tctx, 1, [defaultB])).size === 0);
  const membersA = await peers.ticketMembers(tctx, 1, IDENT);
  check("ticketMembers(A, shared ident) lists only A's PR", membersA.length === 1 && membersA[0]!.prId === A.prId);
  check("ticketStory(A, shared ident) is A's text, never B's", (await peers.ticketStory(tctx, 1, IDENT))?.title === 'A story');
  check("ticketsForPr(A, B.pr) is empty", (await peers.ticketsForPr(tctx, 1, B.prId)).length === 0);
  check("listChangedTicketIdents(A) names the ticket once (A's row only)", (await peers.listChangedTicketIdents(tctx, 1, 0)).length === 1);
  check("detectPrTickets(A, B's repo) is null (no membership in A)", (await detectPrTickets(tctx, 1, { repoId: B.repoId, title: 'ENG-1', headRefName: null })) === null);
  check("prTicketRefs(A, B's repo) is null", (await prTicketRefs(tctx, { accountId: 1, repoId: B.repoId, title: 'ENG-1', headRefName: null })) === null);
  check("ticketLinksForPrs(A, [B.pr]) answers nothing", (await ticketLinksForPrs(tctx, 1, [B.prId])).prs.length === 0);
  check("ticketMergedPrs(A, B's workspace id) is empty", (await ticketMergedPrs(tctx, 1, defaultB, ['ENG-1'])).tickets.length === 0);
  const tt = schema.trackerTickets;
  const shared = await db.select().from(tt).where(and(eq(tt.apiRoot, SITE), eq(tt.issueKey, 'ENG-1'))).execute();
  check('MUTATION: without the account predicate both accounts share the ticket', shared.length === 2);

  // The HTTP layer: path ids → 404, never another tenant's data.
  const Fastify = (await import('fastify')).default;
  const app = Fastify({ logger: false });
  registerTrackerRoutes(app, { ...tctx, accountIdOf: () => 1 });
  await app.ready();
  check("GET /api/workspaces/<B's>/tracker as A → 404", (await app.inject({ method: 'GET', url: `/api/workspaces/${defaultB}/tracker` })).statusCode === 404);
  check(
    "PUT /api/workspaces/<B's>/tracker as A → 404",
    (await app.inject({ method: 'PUT', url: `/api/workspaces/${defaultB}/tracker`, payload: { jira: { clearToken: true } } })).statusCode === 404,
  );
  check(
    "B's token survives A's PUT",
    (await ts.readWorkspaceTrackerAccess(tctx, 2, defaultB)).token.state === 'ok',
  );
  check("GET /api/workspaces/<B's>/tracker/jira-fields as A → 404", (await app.inject({ method: 'GET', url: `/api/workspaces/${defaultB}/tracker/jira-fields` })).statusCode === 404);
  check("GET /api/prs/<B's>/tracker-ticket as A → 404", (await app.inject({ method: 'GET', url: `/api/prs/${B.prId}/tracker-ticket?key=ENG-1` })).statusCode === 404);
  check(
    "POST /api/prs/<B's>/tracker-ticket/refresh as A → 404",
    (await app.inject({ method: 'POST', url: `/api/prs/${B.prId}/tracker-ticket/refresh`, payload: { key: 'ENG-1' } })).statusCode === 404,
  );
  check(
    "PUT /api/prs/<B's>/tracker-ticket/ac-field as A → 404",
    (await app.inject({ method: 'PUT', url: `/api/prs/${B.prId}/tracker-ticket/ac-field`, payload: { key: 'ENG-1', fieldId: null } })).statusCode === 404,
  );
  const links = await app.inject({ method: 'POST', url: '/api/ticket-links', payload: { prIds: [B.prId] } });
  check("POST /api/ticket-links with B's PR as A answers nothing", links.statusCode === 200 && links.json().prs.length === 0);
  // "Copy from another workspace" (tracker/copy.ts): B's set-up workspace is never a source for A, and
  // naming it in the body (or the path) is a 404 that copies nothing.
  const { trackerCopySources } = await import('../src/tracker/copy.js');
  check(
    "trackerCopySources(A) never lists B's workspace",
    (await trackerCopySources(tctx, 1, -1)).every((s) => s.workspaceId !== defaultB),
  );
  check(
    "POST /api/workspaces/<A's>/tracker/copy from B's workspace as A → 404",
    (await app.inject({ method: 'POST', url: `/api/workspaces/${defaultA}/tracker/copy`, payload: { fromWorkspaceId: defaultB, replace: true } })).statusCode === 404,
  );
  check(
    "GET /api/workspaces/<B's>/tracker/copy-sources as A → 404",
    (await app.inject({ method: 'GET', url: `/api/workspaces/${defaultB}/tracker/copy-sources` })).statusCode === 404,
  );
  const aTokenAfterCopy = (await ts.readWorkspaceTrackerAccess(tctx, 1, defaultA)).token;
  check("A's token is still A's after the refused copy", aTokenAfterCopy.state === 'ok' && aTokenAfterCopy.token === 'token-of-1');
  const own = await app.inject({ method: 'GET', url: `/api/prs/${A.prId}/tracker-ticket?key=ENG-1` });
  check("GET /api/prs/<A's>/tracker-ticket as A → A's story", own.statusCode === 200 && own.json().title === 'A story');

  // A TRACKER WRITE (tracker/status-change.ts): the settle writes only the caller's rows of a
  // key both accounts hold, and the gate refuses a key only B holds before any Jira call.
  const { writeTicketStatus } = await import('../src/tracker/status-change.js');
  await writeTicketStatus(tctx, 1, SITE, 'ENG-1', IDENT, { name: 'Done', category: 'done', id: '10001' });
  const afterSettle = await db.select().from(tt).where(and(eq(tt.apiRoot, SITE), eq(tt.issueKey, 'ENG-1'))).execute();
  check(
    "writeTicketStatus(A, shared ticket) moves A's row only",
    afterSettle.find((r) => r.accountId === 1)?.statusName === 'Done' && afterSettle.find((r) => r.accountId === 2)?.statusName === 'To Do',
  );
  await db.update(tt).set({ issueKey: 'ENG-2' }).where(and(eq(tt.accountId, 2), eq(tt.issueKey, 'ENG-1'))).execute();
  const bOnly = await app.inject({
    method: 'GET',
    url: `/api/ticket-status/transitions?workspace=${defaultA}&ident=${encodeURIComponent(`jira:${SITE}#ENG-2`)}`,
  });
  check("GET /api/ticket-status/transitions for a ticket only B holds, as A → 404", bOnly.statusCode === 404);
  const bOnlyPost = await app.inject({
    method: 'POST',
    url: `/api/ticket-status?workspace=${defaultB}`,
    payload: { ident: `jira:${SITE}#ENG-2`, transitionId: '21' },
  });
  check("POST /api/ticket-status naming B's workspace and B's ticket, as A → 404 (A's own Default)", bOnlyPost.statusCode === 404);
  // The OTHER kind of tracker write (tracker/assignee.ts): the same gate shape, the same settle rule.
  const bOnlyAssignees = await app.inject({
    method: 'GET',
    url: `/api/ticket-assignees?workspace=${defaultA}&ident=${encodeURIComponent(`jira:${SITE}#ENG-2`)}`,
  });
  check("GET /api/ticket-assignees for a ticket only B holds, as A → 404", bOnlyAssignees.statusCode === 404);
  const bOnlyAssign = await app.inject({
    method: 'POST',
    url: `/api/ticket-assignee?workspace=${defaultB}`,
    payload: { ident: `jira:${SITE}#ENG-2`, assigneeId: null },
  });
  check("POST /api/ticket-assignee naming B's workspace and B's ticket, as A → 404 (A's own Default)", bOnlyAssign.statusCode === 404);
  await db.update(tt).set({ issueKey: 'ENG-1' }).where(and(eq(tt.accountId, 2), eq(tt.issueKey, 'ENG-2'))).execute();
  const { writeTicketAssignee } = await import('../src/tracker/assignee.js');
  await writeTicketAssignee(tctx, 1, 'jira', SITE, 'ENG-1', IDENT, { name: 'Ada A', avatarUrl: null, accountId: 'acc-a' });
  const afterAssign = await db.select().from(tt).where(and(eq(tt.apiRoot, SITE), eq(tt.issueKey, 'ENG-1'))).execute();
  check(
    "writeTicketAssignee(A, shared ticket) moves A's row only",
    afterAssign.find((r) => r.accountId === 1)?.assigneeName === 'Ada A' && afterAssign.find((r) => r.accountId === 2)?.assigneeName !== 'Ada A',
  );

  // GITHUB ISSUES (docs/TRACKERS.md § GitHub Issues): both accounts' PRs CLOSE the same issue, and
  // each has a stored row — so a dropped account predicate on the stored links, the peers or the
  // ticket route has something to leak. No GitHub call is made: every read here is a stored row.
  const GH_KEY = 'acme/web#7';
  const GH_IDENT = 'github:https://github.com/acme/web#7';
  for (const [acct, ws, prId, title] of [
    [1, defaultA, A.prId, 'A issue'],
    [2, defaultB, B.prId, 'B issue'],
  ] as const) {
    await ts.writeWorkspaceTracker(tctx, acct, ws, { issue: { provider: 'github' } });
    await db
      .update(pullRequests)
      .set({ closingIssues: [GH_KEY], closingIssuesCheckedAt: at })
      .where(and(eq(pullRequests.accountId, acct), eq(pullRequests.id, prId)))
      .execute();
    await store.upsertTicketRow(tctx, acct, prId, GH_KEY, {
      workspaceId: ws,
      provider: 'github',
      detectedFrom: 'link',
      detectOrder: 0,
      apiRoot: 'https://github.com',
      url: 'https://github.com/acme/web/issues/7',
      state: 'ok',
      errorCode: null,
      title,
      description: `${title} body`,
      acceptanceCriteria: '',
      acFieldId: null,
      acFieldName: null,
      acFieldSource: 'default',
      issueTypeId: null,
      issueTypeName: null,
      statusName: 'Open',
      statusCategory: 'new',
      assigneeName: null,
      assigneeAccountId: null,
      assigneeAvatarUrl: null,
      candidatesJson: '[]',
      omittedCandidates: 0,
      fetchedAt: at,
      checkedAt: at,
      nextCheckAt: new Date(at.getTime() + 3600_000),
    });
  }
  const { storedClosingIssues } = await import('../src/tracker/enricher.js');
  check("storedClosingIssues(A, B.pr) is null (B's links never reach A)", (await storedClosingIssues(tctx, 1, B.prId)) === null);
  const ghMembersA = await peers.ticketMembers(tctx, 1, GH_IDENT);
  check('ticketMembers(A, shared GitHub ident) lists only A’s PR', ghMembersA.length === 1 && ghMembersA[0]!.prId === A.prId);
  check('ticketStory(A, shared GitHub ident) is A’s text, never B’s', (await peers.ticketStory(tctx, 1, GH_IDENT))?.title === 'A issue');
  check(
    "ticketMergedPrs(A, B's workspace, GitHub key) is empty",
    (await ticketMergedPrs(tctx, 1, defaultB, [GH_KEY])).tickets.length === 0,
  );
  const ghLinks = await ticketLinksForPrs(tctx, 1, [A.prId, B.prId]);
  check(
    "ticketLinksForPrs(A, [A.pr, B.pr]) answers A's PR only, with A's title",
    ghLinks.prs.length === 1 && ghLinks.prs[0]!.prId === A.prId && ghLinks.prs[0]!.tickets[0]?.title === 'A issue',
  );
  check(
    "GET /api/prs/<B's>/tracker-ticket?key=<GitHub key> as A → 404",
    (await app.inject({ method: 'GET', url: `/api/prs/${B.prId}/tracker-ticket?key=${encodeURIComponent(GH_KEY)}` })).statusCode === 404,
  );
  const ghOwn = await app.inject({ method: 'GET', url: `/api/prs/${A.prId}/tracker-ticket?key=${encodeURIComponent(GH_KEY)}` });
  check("GET /api/prs/<A's>/tracker-ticket?key=<GitHub key> as A → A's issue", ghOwn.statusCode === 200 && ghOwn.json().title === 'A issue');
  // The ticket tab (tracker/ticket-prs.ts): both accounts' PRs close the same issue, so a dropped
  // account predicate on the members, the PR join or the title read would list B's PR or name B's text.
  const prIdsOf = (b: { open: { id: number }[]; merged: { id: number }[]; closed: { id: number }[] }) =>
    [...b.open, ...b.merged, ...b.closed].map((p) => p.id);
  const tpOwn = await app.inject({ method: 'GET', url: `/api/ticket-prs?workspace=${defaultA}&ident=${encodeURIComponent(GH_IDENT)}` });
  const tpOwnBody = tpOwn.json();
  check(
    "GET /api/ticket-prs (A's workspace, shared GitHub ident) as A → A's PR and title only",
    tpOwn.statusCode === 200 && tpOwnBody.ticket?.title === 'A issue' && prIdsOf(tpOwnBody).includes(A.prId) && !prIdsOf(tpOwnBody).includes(B.prId),
  );
  const tpCross = await app.inject({ method: 'GET', url: `/api/ticket-prs?workspace=${defaultB}&ident=${encodeURIComponent(GH_IDENT)}` });
  const tpCrossBody = tpCross.json();
  check(
    "GET /api/ticket-prs?workspace=<B's> as A → A's Default, never B's PR",
    tpCross.statusCode === 200 && tpCrossBody.workspaceId === defaultA && !prIdsOf(tpCrossBody).includes(B.prId) && tpCrossBody.ticket?.title !== 'B issue',
  );
  const ghShared = await db.select().from(tt).where(and(eq(tt.provider, 'github'), eq(tt.issueKey, GH_KEY))).execute();
  check('MUTATION: without the account predicate both accounts share the GitHub issue', ghShared.length === 2);

  // LINEAR (docs/TRACKERS.md § Linear): both accounts point at the SAME Linear workspace, both PRs are
  // attached to the same issue (stored links), and each has a stored row — so a dropped account
  // predicate on the links, the peers, the ticket route or the connection check has something to
  // leak. No Linear call is made: every read here is a stored row, and B's check 404s first.
  const LIN_ROOT = 'https://linear.app/acme';
  const LIN_KEY = 'ENG-9';
  const LIN_IDENT = `linear:${LIN_ROOT}#${LIN_KEY}`;
  for (const [acct, ws, prId, title] of [
    [1, defaultA, A.prId, 'A linear issue'],
    [2, defaultB, B.prId, 'B linear issue'],
  ] as const) {
    await ts.writeWorkspaceTracker(tctx, acct, ws, {
      issue: { provider: 'linear', baseUrl: LIN_ROOT },
      jira: { token: `lin_api_tokenof${acct}xxxxxxxx` },
    });
    await db
      .update(pullRequests)
      .set({ linearLinks: [LIN_KEY], linearLinksRoot: LIN_ROOT, linearLinksCheckedAt: at })
      .where(and(eq(pullRequests.accountId, acct), eq(pullRequests.id, prId)))
      .execute();
    await store.upsertTicketRow(tctx, acct, prId, LIN_KEY, {
      workspaceId: ws,
      provider: 'linear',
      detectedFrom: 'link',
      detectOrder: 0,
      apiRoot: LIN_ROOT,
      url: `${LIN_ROOT}/issue/${LIN_KEY}/some-slug`,
      state: 'ok',
      errorCode: null,
      title,
      description: `${title} body`,
      acceptanceCriteria: '',
      acFieldId: null,
      acFieldName: null,
      acFieldSource: 'default',
      issueTypeId: null,
      issueTypeName: null,
      statusName: 'Todo',
      statusCategory: 'new',
      assigneeName: null,
      assigneeAccountId: null,
      assigneeAvatarUrl: null,
      candidatesJson: '[]',
      omittedCandidates: 0,
      fetchedAt: at,
      checkedAt: at,
      nextCheckAt: new Date(at.getTime() + 3600_000),
    });
  }
  const { storedLinks } = await import('../src/tracker/enricher.js');
  check("storedLinks(A, B.pr) has no Linear links (B's links never reach A)", (await storedLinks(tctx, 1, B.prId)).linearLinks === null);
  const linMembersA = await peers.ticketMembers(tctx, 1, LIN_IDENT);
  check('ticketMembers(A, shared Linear ident) lists only A’s PR', linMembersA.length === 1 && linMembersA[0]!.prId === A.prId);
  check('ticketStory(A, shared Linear ident) is A’s text, never B’s', (await peers.ticketStory(tctx, 1, LIN_IDENT))?.title === 'A linear issue');
  const linLinks = await ticketLinksForPrs(tctx, 1, [A.prId, B.prId]);
  check(
    "ticketLinksForPrs(A, [A.pr, B.pr]) answers A's PR only, with A's Linear title",
    linLinks.prs.length === 1 && linLinks.prs[0]!.prId === A.prId && linLinks.prs[0]!.tickets[0]?.title === 'A linear issue',
  );
  check(
    "GET /api/workspaces/<B's>/tracker/linear-check as A → 404",
    (await app.inject({ method: 'GET', url: `/api/workspaces/${defaultB}/tracker/linear-check` })).statusCode === 404,
  );
  // Notion's mapping read (docs/TRACKERS.md § Notion) is the same PATH-id shape: another tenant's → 404.
  check(
    "GET /api/workspaces/<B's>/tracker/notion-schema as A → 404",
    (await app.inject({ method: 'GET', url: `/api/workspaces/${defaultB}/tracker/notion-schema` })).statusCode === 404,
  );
  const linCross = await app.inject({ method: 'GET', url: `/api/workspaces/${defaultB}/tracker` });
  check("GET /api/workspaces/<B's>/tracker as A never shows B's Linear key", linCross.statusCode === 404 && !linCross.body.includes('lin_api_'));
  check(
    "GET /api/prs/<B's>/tracker-ticket?key=<Linear key> as A → 404",
    (await app.inject({ method: 'GET', url: `/api/prs/${B.prId}/tracker-ticket?key=${LIN_KEY}` })).statusCode === 404,
  );
  const linOwn = await app.inject({ method: 'GET', url: `/api/prs/${A.prId}/tracker-ticket?key=${LIN_KEY}` });
  check("GET /api/prs/<A's>/tracker-ticket?key=<Linear key> as A → A's issue", linOwn.statusCode === 200 && linOwn.json().title === 'A linear issue');
  const linShared = await db.select().from(tt).where(and(eq(tt.provider, 'linear'), eq(tt.issueKey, LIN_KEY))).execute();
  check('MUTATION: without the account predicate both accounts share the Linear issue', linShared.length === 2);
  await app.close();
}

// ── story_reports — DORMANT (migration 0097 / pg 0084) ────────────────────────────────────────
// The agentic story report was removed 2026-10-18; nothing reads or writes the table any more, so
// there is no query-layer read to IDOR-check. What survives is the STRUCTURAL guarantee: the
// composite FK still refuses a row naming another account's workspace.
{
  console.log('\nstory_reports (dormant)');
  const mk = async (accountId: number, workspaceId: number, headline: string, status = 'succeeded') =>
    (
      await db
        .insert(schema.storyReports)
        .values({
          accountId,
          workspaceId,
          windowChoice: '60',
          fromAt: from,
          toAt: now,
          rangeJson: { choice: '60', from: from.toISOString(), to: now.toISOString(), days: 60, reporting: null },
          model: 'claude-haiku-5-5',
          status,
          fingerprint: `fp-${accountId}`,
          pickedJson: [],
          populationJson: {
            storiesInWindow: 0,
            withWrittenCriteria: 0,
            criteriaOnlyInDescription: 0,
            noCriteriaFound: 0,
            checkedByTicketReview: 0,
            checkedAndFullyMet: 0,
            checkedWithGaps: 0,
            medianWorkingHours: null,
            workingDayHours: 8,
            truncated: false,
          },
          reportJson: { headline, summary: 's', doingWell: [], fallingShort: [], spotlights: [], themes: [], actions: [], leftOut: [] },
        })
        .returning()
        .execute()
    )[0]!.id;
  // Control: the same insert into A's OWN workspace succeeds, so the refusal below is the FK.
  await mk(1, defaultA, 'A report');
  let fkRefused = false;
  try {
    await mk(1, defaultB, 'A into B');
  } catch {
    fkRefused = true;
  }
  check("the composite FK refuses A's run in B's workspace", fkRefused);
}

// ── STORY HEALTH (db/story-health.ts; story_labels migration 0099 / pg 0086, tracker dates 0098 / pg 0085)
// Both accounts hold a label for the SAME ident and text hash, and a stored row of the SAME ticket with
// a different created date; every read predicates on accountId.
// MUTATION CHECK: drop the accountId predicate from `currentLabelRowsFor` / `createdDatesFor` and the
// first / third checks go red (A reads B's label / B's date).
{
  console.log('\nstory_labels + tracker ticket dates');
  const sh = await import('../src/db/story-health.js');
  const { trackerTicketIdent, STORY_RUBRIC_VERSION } = await import('@pierre-review/shared');
  const root = 'https://iso-story.atlassian.net';
  const ident = trackerTicketIdent('jira', root, 'ISO-1');
  const label = (accountId: number, testable: boolean) =>
    db
      .insert(schema.storyLabels)
      .values({
        accountId,
        ident,
        textHash: 'same-hash',
        rubricVersion: STORY_RUBRIC_VERSION,
        criteriaJson: [{ n: 1, testable, reason: testable ? null : 'no expected result' }],
        storyJson: { dependencies: [], gaps: [] },
        criteriaCount: 1,
        model: 'claude-haiku-5-5',
      })
      .execute();
  await label(1, true);
  await label(2, false);
  const mineA = (await sh.currentLabelRowsFor(1, [ident])).get(ident)?.get('same-hash');
  check("currentLabelRowsFor(A) reads A's label, never B's", mineA?.criteria[0]?.testable === true);
  check("currentLabelRowsFor(B) reads B's label", (await sh.currentLabelRowsFor(2, [ident])).get(ident)?.get('same-hash')?.criteria[0]?.testable === false);
  const ticket = (accountId: number, workspaceId: number, createdAt: Date) =>
    db
      .insert(schema.trackerTickets)
      .values({
        accountId,
        workspaceId,
        prId: 990_000 + accountId,
        provider: 'jira',
        issueKey: 'ISO-1',
        detectedFrom: 'title',
        detectOrder: 0,
        apiRoot: root,
        url: `${root}/browse/ISO-1`,
        state: 'ok',
        title: 'iso',
        fetchedAt: now,
        checkedAt: now,
        nextCheckAt: now,
        issueCreatedAt: createdAt,
      })
      .execute();
  await ticket(1, defaultA, new Date('2026-01-01T00:00:00Z'));
  await ticket(2, defaultB, new Date('2026-02-02T00:00:00Z'));
  const dA = (await sh.createdDatesFor(1, 'jira', ['ISO-1'], new Set([ident]))).get(ident);
  check("createdDatesFor(A) reads A's created date, never B's", dA?.ms === Date.parse('2026-01-01T00:00:00Z'));
}

// ── TICKET COMMENTS (tracker_ticket_comments, migration 0141; docs/TRACKERS.md § Ticket comments) ──
// BOTH accounts hold comments on the SAME site + key. MUTATION CHECK: drop the accountId predicate from
// `readTicketComments` or from `writeTicketComments`' delete (tracker/comments.ts) and a check goes red.
{
  console.log('\ntracker_ticket_comments');
  const SITE = 'https://acme.atlassian.net';
  const T = { provider: 'jira', apiRoot: SITE, issueKey: 'CMT-1' };
  const { buildTrackerContext } = await import('../src/tracker/runtime.js');
  const tc = await import('../src/tracker/comments.js');
  const { ticketComments } = await import('../src/tracker/peers.js');
  const tctx = buildTrackerContext({ info() {}, warn() {}, error() {} });
  const c = (id: string) => ({ id, authorName: `author ${id}`, authorId: id, isBot: false, body: `body ${id}`, createdAt: now, updatedAt: null });
  await tc.writeTicketComments(tctx, 1, T, [c('a1')], now);
  await tc.writeTicketComments(tctx, 2, T, [c('b1')], now);
  const ident = `jira:${SITE}#CMT-1`;
  check("ticketComments(A) reads A's comments, never B's", JSON.stringify((await ticketComments(tctx, 1, ident)).map((x) => x.id)) === '["a1"]');
  check("ticketComments(B) reads B's comments", JSON.stringify((await ticketComments(tctx, 2, ident)).map((x) => x.id)) === '["b1"]');
  // B's tracker says "none": only B's rows go.
  await tc.writeTicketComments(tctx, 2, T, [], now);
  check("B's [] leaves A's comments", (await tc.readTicketComments(tctx, 1, T)).length === 1);
  check("B's [] clears B's comments", (await tc.readTicketComments(tctx, 2, T)).length === 0);
}

// ── REPORTS → THIS SPRINT (sprint_reads / sprint_tickets / sprint_ref_tickets / sprint_briefs / sprint_themes / sprint_paths /
// sprint_ticket_repos / sprint_assessments; migration 0100 / pg 0087, 0107 / pg 0094, 0120 / pg 0107). BOTH accounts
// hold the SAME ticket ident on the SAME Jira
// site (the tracker section above wrote both trackers), so every read must answer only for the caller.
// Workspace ids arrive in BODIES, so `sprint_ticket_repos` carries named composite FKs onto
// repos(id, account_id) and workspaces(id, account_id): a cross-account pair fails in the database.
// MUTATION CHECK: drop the accountId predicate from `loadGraphTickets` (db/sprint-graph.ts) /
// `storedSprintBriefs` / `graphPrsFor` / `readSprintTicket` and the matching check goes red
// (`getTicketStory` is guarded upstream — see its checks). (`sprint_ticket_repos` / `sprint_assessments` are DORMANT since "Check against code" was
// removed; only their structural FK is still pinned here.)
{
  console.log('\nsprint_tickets + sprint_ref_tickets + sprint_briefs + sprint_ticket_repos (dormant)');
  const { trackerTicketIdent } = await import('@pierre-review/shared');
  const SITE = 'https://acme.atlassian.net';
  const ident = trackerTicketIdent('jira', SITE, 'SPR-1');
  const { buildTrackerContext } = await import('../src/tracker/runtime.js');
  const ts = await import('../src/tracker/settings.js');
  const tctx = buildTrackerContext({ info() {}, warn() {}, error() {} });
  // The sections above moved both workspaces to other trackers; point both back at the shared site.
  for (const [acct, ws] of [
    [1, defaultA],
    [2, defaultB],
  ] as const) {
    await ts.writeWorkspaceTracker(tctx, acct, ws, { issue: { provider: 'jira', baseUrl: SITE }, jira: { token: `token-of-${acct}` } });
  }
  for (const [acct, ws, title] of [
    [1, defaultA, 'A sprint ticket'],
    [2, defaultB, 'B sprint ticket'],
  ] as const) {
    await db
      .insert(schema.sprintTickets)
      .values({
        accountId: acct,
        workspaceId: ws,
        ident,
        provider: 'jira',
        apiRoot: SITE,
        issueKey: 'SPR-1',
        title,
        statusCategory: 'new',
        firstSeenAt: now,
        lastSeenAt: now,
        fetchedAt: now,
        nextCheckAt: now,
      })
      .execute();
  }
  const { getSprintGraph, getTicketStory } = await import('../src/db/sprint-graph.js');
  const { readSprintTicket } = await import('../src/db/sprint-store.js');
  const ssA = await getSprintGraph(1, defaultA, { aiEnabled: true, now: now.getTime() });
  check(
    "getSprintGraph(A) lists A's ticket only",
    ssA.nodes.filter((n) => !n.ghost).length === 1 && ssA.nodes[0]!.ident === ident && ssA.nodes[0]!.title === 'A sprint ticket',
  );
  const ssCross = await getSprintGraph(1, defaultB, { aiEnabled: true, now: now.getTime() });
  check("getSprintGraph(A, B's workspace) never lists B's ticket", !ssCross.nodes.some((n) => n.title === 'B sprint ticket'));
  // The brief: B's brief on the shared ident must never reach A's node. The row is keyed by
  // (account, workspace, ident) with a NAMED COMPOSITE FK onto workspaces(id, account_id), so B cannot
  // even hold a brief in A's workspace — and A's read predicates on both. MUTATION CHECK: drop the
  // accountId predicate from `storedSprintBriefs` and the last check here goes red.
  {
    const briefs = await import('../src/db/sprint-briefs.js');
    const textHash = briefs.sprintBriefInput({ title: 'A sprint ticket', description: '', acceptanceCriteria: '', blockedByJson: null }, 'jira').textHash;
    const brief = { summary: 'B brief', oneLiner: 'B line', criteria: [], criteriaDerived: true, references: [], costUsd: 0, inputTokens: 0, outputTokens: 0 };
    await briefs.storeSprintBrief(2, defaultB, ident, textHash, brief);
    let briefFk = false;
    try {
      await briefs.storeSprintBrief(2, defaultA, ident, textHash, brief);
    } catch {
      briefFk = true;
    }
    check("the composite FK refuses B's brief in A's workspace", briefFk);
    const graphA = await getSprintGraph(1, defaultA, { aiEnabled: true, now: now.getTime() });
    check("getSprintGraph(A) never shows B's brief on the shared ident", graphA.nodes[0]?.brief.summary == null);
    // The story view's lean read (GET /api/ticket-story). ⚠ NOT a mutation check of its own row
    // predicate (tried: dropping `getTicketStory`'s accountId leaves these green). The guard that holds is
    // UPSTREAM — the tracker site is read through the account (`workspaceSite`, so A asking about B's
    // workspace gets no site → found:false) and B's row cannot sit in A's workspace (the composite FK);
    // the row read's own accountId is defence in depth.
    const storyCross = await getTicketStory(1, defaultB, ident, { aiEnabled: true });
    check("getTicketStory(A, B's workspace) is found:false", storyCross.found === false && storyCross.brief == null);
    const storyA = await getTicketStory(1, defaultA, ident, { aiEnabled: true });
    check("getTicketStory(A) reads A's ticket, never B's brief", storyA.ticket?.title === 'A sprint ticket' && storyA.brief == null);
    check("storedSprintBriefs(A, B's workspace) is empty", (await briefs.storedSprintBriefs(1, defaultB, [ident])).size === 0);
    check("storedSprintBriefs(B, B's workspace) holds B's brief", (await briefs.storedSprintBriefs(2, defaultB, [ident])).size === 1);
  }
  // The themes: ONE row per (account, workspace), same composite FK. MUTATION CHECK: drop the accountId
  // predicate from `storedSprintThemes` (db/sprint-themes.ts) and the cross check goes red.
  {
    const themes = await import('../src/db/sprint-themes.js');
    const v = { themes: [{ name: 'B one', summary: null }, { name: 'B two', summary: null }, { name: 'B three', summary: null }], assignments: [{ ident, theme: 'B one' }], costUsd: 0, inputTokens: 0, outputTokens: 0 };
    await themes.storeSprintThemes(2, defaultB, 'hash-b', v);
    let themeFk = false;
    try {
      await themes.storeSprintThemes(2, defaultA, 'hash-b', v);
    } catch {
      themeFk = true;
    }
    check("the composite FK refuses B's themes in A's workspace", themeFk);
    check("storedSprintThemes(A, B's workspace) is null", (await themes.storedSprintThemes(1, defaultB)) === null);
    check("storedSprintThemes(B, B's workspace) holds B's themes", (await themes.storedSprintThemes(2, defaultB))?.inputHash === 'hash-b');
    const graphA = await getSprintGraph(1, defaultA, { aiEnabled: true, now: now.getTime() });
    check("getSprintGraph(A) never shows B's themes", graphA.themes === null && graphA.nodes.every((n) => n.theme === null));
  }
  // The sprint builder's critical paths (sprint_paths): ONE row per (account, workspace), same composite
  // FK. MUTATION CHECK: drop the accountId predicate from `storedSprintPaths` (db/sprint-paths.ts) and the
  // cross checks go red; drop it from `recordSprintPathsAttempt`'s upsert target and B's attempt is
  // overwritten.
  {
    const paths = await import('../src/db/sprint-paths.js');
    const v = { paths: [{ title: 'B path', tickets: ['ENG-1'], advice: 'Finish it.', risk: 'high' as const }], callouts: [], costUsd: 0, inputTokens: 0, outputTokens: 0 };
    await paths.storeSprintPaths(2, defaultB, 'hash-b', v);
    let pathsFk = false;
    try {
      await paths.storeSprintPaths(2, defaultA, 'hash-b', v);
    } catch {
      pathsFk = true;
    }
    check("the composite FK refuses B's paths in A's workspace", pathsFk);
    check("storedSprintPaths(A, B's workspace) is null", (await paths.storedSprintPaths(1, defaultB)) === null);
    check("storedSprintPaths(B, B's workspace) holds B's paths", (await paths.storedSprintPaths(2, defaultB))?.inputHash === 'hash-b');
    const graphA = await getSprintGraph(1, defaultA, { aiEnabled: true, now: now.getTime() });
    check("getSprintGraph(A) never shows B's paths", graphA.paths === null);
    await paths.recordSprintPathsAttempt(2, defaultB, 'hash-b', 'refused', now);
    let attemptFk = false;
    try {
      await paths.recordSprintPathsAttempt(1, defaultB, 'hash-a', 'error', now);
    } catch {
      attemptFk = true;
    }
    check("the composite FK refuses A's attempt row in B's workspace", attemptFk);
    const rowB = await paths.storedSprintPaths(2, defaultB);
    check("recordSprintPathsAttempt(A, B's workspace) never writes B's row", rowB?.attemptHash === 'hash-b' && rowB.attemptError === 'refused');
    // People: "reviews waiting" reads only this workspace's PRs (an id from another account never counts).
    const waiting = await paths.reviewsWaitingByLogin(1, defaultB, ['sg-b', 'someone']);
    check("reviewsWaitingByLogin(A, B's workspace) is empty", waiting.size === 0);
  }
  // "Since you last looked" (sprint_view_snapshots): ONE row per (account, workspace), same composite FK.
  // MUTATION CHECK: drop the accountId predicate from `readSprintViewSlots` (db/sprint-signals.ts) and the
  // cross check goes red.
  {
    const sig = await import('../src/db/sprint-signals.js');
    const snapB = { v: 2 as const, stages: { [ident]: 'done' as const }, merged: [] };
    const slotsB = { current: snapB, currentAt: now, baseline: snapB, baselineAt: now };
    await sig.writeSprintViewSlots(2, defaultB, slotsB);
    let snapFk = false;
    try {
      await sig.writeSprintViewSlots(2, defaultA, slotsB);
    } catch {
      snapFk = true;
    }
    check("the composite FK refuses B's view snapshot in A's workspace", snapFk);
    check("readSprintViewSlots(A, B's workspace) is null", (await sig.readSprintViewSlots(1, defaultB)) === null);
    check("readSprintViewSlots(B, B's workspace) holds B's snapshot", (await sig.readSprintViewSlots(2, defaultB))?.current.stages[ident] === 'done');
    const graphCross = await getSprintGraph(1, defaultB, { aiEnabled: true, now: now.getTime() });
    check("getSprintGraph(A, B's workspace) never shows a card from B's snapshot", !graphCross.signals.some((x) => x.kind === 'since_last'));
    check("getSprintGraph(A, B's workspace) never rewrites B's snapshot", (await sig.readSprintViewSlots(2, defaultB))?.current.stages[ident] === 'done');
  }
  check("readSprintTicket(A, B's workspace) is null", (await readSprintTicket(1, defaultB, ident)) === null);
  // A label's named key resolves through STORED tickets: A must see A's row only, never B's title.
  // MUTATION CHECK: drop the accountId predicate from `knownTicketsFor` and this goes red.
  const { knownTicketsFor } = await import('../src/db/story-issue-input.js');
  check("knownTicketsFor(A) resolves A's ticket, never B's", (await knownTicketsFor(1, 'jira', SITE, ['SPR-1'])).get('SPR-1')?.title === 'A sprint ticket');
  check("knownTicketsFor(B) resolves B's ticket, never A's", (await knownTicketsFor(2, 'jira', SITE, ['spr-1'])).get('SPR-1')?.title === 'B sprint ticket');
  // sprint_ref_tickets (the sprint read's referenced-ticket lookup) — knownTicketsFor's LAST source.
  // MUTATION CHECK: drop the accountId predicate from its sprint_ref_tickets read and this goes red.
  for (const [acct, ws, status] of [
    [1, defaultA, 'A status'],
    [2, defaultB, 'B status'],
  ] as const) {
    await db
      .insert(schema.sprintRefTickets)
      .values({ accountId: acct, workspaceId: ws, ident: trackerTicketIdent('jira', SITE, 'REF-9'), provider: 'jira', apiRoot: SITE, issueKey: 'REF-9', title: `${status} title`, statusName: status, statusCategory: 'done', url: null, readAt: now })
      .execute();
  }
  check("knownTicketsFor(A) reads A's referenced ticket, never B's", (await knownTicketsFor(1, 'jira', SITE, ['REF-9'])).get('REF-9')?.status === 'A status');
  check("knownTicketsFor(B) reads B's referenced ticket, never A's", (await knownTicketsFor(2, 'jira', SITE, ['REF-9'])).get('REF-9')?.status === 'B status');
  let fkRefused = false;
  try {
    await db
      .insert(schema.sprintTicketRepos)
      .values({ accountId: 1, workspaceId: defaultA, ident, repoId: B.repoId, via: 'manual', acceptedAt: now })
      .execute();
  } catch {
    fkRefused = true;
  }
  check("the composite FK refuses A's ticket accepting B's repo", fkRefused);
  // The status layout override (workspaces.sprint_statuses; db/sprint-status-settings.ts). A write by
  // A naming B's workspace must touch nothing — at the query layer AND over HTTP, where the route
  // refuses rather than writing onto A's Default. MUTATION CHECK: drop the accountId predicate from
  // `setSprintStatusSettings` and the first check goes red.
  const statusSettings = await import('../src/db/sprint-status-settings.js');
  const bucketsOf = (review: string) => ({
    buckets: [
      { id: 'todo', name: 'To do', meaning: 'not_started' as const, statuses: ['To Do'] },
      { id: 'review', name: 'Review', meaning: 'in_review' as const, statuses: [review] },
      { id: 'done', name: 'Done', meaning: 'done' as const, statuses: ['Done'] },
    ],
    mergedColumn: true,
    showCancelled: false,
  });
  const bOrder = bucketsOf('Doing');
  const bReview = async () => (await statusSettings.getSprintStatusSettings(2, defaultB)).buckets?.find((b) => b.id === 'review')?.statuses[0];
  await statusSettings.setSprintStatusSettings(2, defaultB, bOrder);
  check(
    "setSprintStatusSettings(A, B's workspace) writes nothing",
    (await statusSettings.setSprintStatusSettings(1, defaultB, bucketsOf('X'))) === false &&
      (await bReview()) === 'Doing',
  );
  check("getSprintStatusSettings(A, B's workspace) never reads B's order", (await statusSettings.getSprintStatusSettings(1, defaultB)).buckets == null);
  {
    const Fastify = (await import('fastify')).default;
    const { sprintStoriesRoutes } = await import('../src/api/routes/sprint-stories.js');
    const [acctA] = await db.select().from(schema.accounts).where(eq(schema.accounts.id, 1)).execute();
    const sapp = Fastify({ logger: false });
    sapp.addHook('onRequest', async (req) => {
      (req as unknown as { account: unknown }).account = { ...acctA!, isLocal: true };
    });
    await sapp.register(sprintStoriesRoutes);
    await sapp.ready();
    const res = await sapp.inject({
      method: 'PUT',
      url: '/api/sprint-stories/statuses',
      // A VALID body, so the 400 can only be the workspace refusal.
      payload: { workspaceId: defaultB, settings: bucketsOf('X') },
    });
    check(
      "PUT /api/sprint-stories/statuses with B's workspace as A → 400, B's override intact",
      res.statusCode === 400 && (await bReview()) === 'Doing',
    );
    await sapp.close();
  }
}

// ── SONARCLOUD (sonar/, CORE; docs/SONARCLOUD.md) ─────────────────────────────────────────────
// `workspace_sonar` (a credential per workspace) and `sonar_snapshots` (per PR + head). BOTH accounts
// save a token and BOTH PRs get a snapshot at the same head, so a dropped account predicate has
// something to leak (the mutation checks prove B's own reads see B's rows). Workspace ids arrive in
// a request PATH (→ 404) and the composite FK refuses a cross-account pair in the database.
{
  const sset = await import('../src/sonar/settings.js');
  const sstore = await import('../src/sonar/store.js');
  const { registerSonarRoutes } = await import('../src/sonar/routes.js');
  const sc = { db, schema: schema as unknown as Record<string, any> };
  const SHA = 'f'.repeat(40);
  // The workspace that HOLDS each seeded PR's repo (earlier sections move repos between workspaces).
  const homeA = (await sset.readSonarAccessForPr(sc, 1, A.prId))?.workspaceId ?? defaultA;
  const homeB = (await sset.readSonarAccessForPr(sc, 2, B.prId))?.workspaceId ?? defaultB;
  for (const [acct, ws, prId] of [
    [1, homeA, A.prId],
    [2, homeB, B.prId],
  ] as const) {
    const w = await sset.writeWorkspaceSonar(sc, acct, ws, { organization: `org${acct}`, token: `sonar-token-of-${acct}` });
    check(`writeWorkspaceSonar(${acct}, own workspace) succeeds`, w.ok);
    await sstore.upsertSonarSnapshot(sc, acct, prId, SHA, `key${acct}`, {
      state: 'ok',
      message: null,
      qualityGate: null,
      issues: [],
      totalIssues: acct,
      totalHotspots: 0,
    });
  }
  check("readSonarAccessForPr(A, B's PR) is null", (await sset.readSonarAccessForPr(sc, 1, B.prId)) === null);
  const bAccess = await sset.readSonarAccessForPr(sc, 2, B.prId);
  check("readSonarAccessForPr(B, B's PR) sees B's org (mutation check)", bAccess?.organization === 'org2');
  check("readSonarSnapshot(A, B's PR) is null", (await sstore.readSonarSnapshot(sc, 1, B.prId, SHA)) === null);
  check("readSonarSnapshot(B, B's PR) is B's (mutation check)", (await sstore.readSonarSnapshot(sc, 2, B.prId, SHA))?.totalIssues === 2);
  check("getSonarIssuesForPrHead(A, B's PR) is empty", (await sstore.getSonarIssuesForPrHead(sc, 1, B.prId)).length === 0);
  const rec = { status: 'posting' as const, at: new Date().toISOString(), trigger: 'manual' as const, commentId: null, error: null, issueCount: 0, truncated: false };
  check("claimSonarPost(A, B's PR) claims nothing", (await sstore.claimSonarPost(sc, 1, B.prId, SHA, rec)) === false);
  check("B's snapshot is still unclaimed", (await sstore.readSonarSnapshot(sc, 2, B.prId, SHA))?.post === null);
  let sonarRefused = false;
  try {
    await sset.writeWorkspaceSonar(sc, 1, homeB, { organization: 'evil' });
  } catch {
    sonarRefused = true;
  }
  check("a sonar row naming B's workspace under account A is refused by the composite FK", sonarRefused);
  check("B's organization is intact", (await sset.readSonarAccessForPr(sc, 2, B.prId))?.organization === 'org2');

  const Fastify = (await import('fastify')).default;
  const sapp = Fastify({ logger: false });
  registerSonarRoutes(sapp, {
    ...sc,
    accountIdOf: () => 1,
    log: { info() {}, warn() {}, error() {} } as any,
    transport: async () => {
      throw new Error('no SonarCloud call may be made by an isolation check');
    },
  });
  await sapp.ready();
  check("GET /api/workspaces/<B's>/sonar as A → 404", (await sapp.inject({ method: 'GET', url: `/api/workspaces/${homeB}/sonar` })).statusCode === 404);
  check(
    "PUT /api/workspaces/<B's>/sonar as A → 404",
    (await sapp.inject({ method: 'PUT', url: `/api/workspaces/${homeB}/sonar`, payload: { clearToken: true } })).statusCode === 404,
  );
  check("POST /api/workspaces/<B's>/sonar/check as A → 404", (await sapp.inject({ method: 'POST', url: `/api/workspaces/${homeB}/sonar/check` })).statusCode === 404);
  check("GET /api/prs/<B's>/sonar as A → 404", (await sapp.inject({ method: 'GET', url: `/api/prs/${B.prId}/sonar` })).statusCode === 404);
  check(
    "POST /api/prs/<B's>/sonar/refresh as A → 404",
    (await sapp.inject({ method: 'POST', url: `/api/prs/${B.prId}/sonar/refresh`, payload: {} })).statusCode === 404,
  );
  check(
    "POST /api/prs/<B's>/sonar/post as A → 404",
    (await sapp.inject({ method: 'POST', url: `/api/prs/${B.prId}/sonar/post`, payload: { headSha: SHA } })).statusCode === 404,
  );
  const ownGet = await sapp.inject({ method: 'GET', url: `/api/prs/${A.prId}/sonar?head=${SHA}` });
  check("GET /api/prs/<A's>/sonar as A → A's snapshot", ownGet.statusCode === 200 && ownGet.json().snapshot?.totalIssues === 1);
  const ownSettings = await sapp.inject({ method: 'GET', url: `/api/workspaces/${homeA}/sonar` });
  check("GET /api/workspaces/<A's>/sonar never carries a token", ownSettings.statusCode === 200 && !ownSettings.body.includes('sonar-token-of'));
  check(
    "B's token still opens after A's refused writes",
    (await sset.readWorkspaceSonarToken(sc, 2, homeB)).token.state === 'ok',
  );
  await sapp.close();
}

// ── SEQUENCE DIAGRAMS (review/diagrams/, CORE, local-only; docs/CLAUDE-REVIEW.md § Sequence diagrams) ──
// `sequence_diagrams`: BOTH accounts get a 'pr' row at the same fingerprint for their own PR, and a
// 'story' row under the SAME ident, so a dropped account predicate has something to leak (the
// mutation checks prove B's own reads see B's rows). PR ids arrive in a request PATH (→ 404).
{
  const dp = await import('../src/review/diagrams/persist.js');
  const { slotFor, registerSequenceDiagramRoutes } = await import('../src/review/diagrams/routes.js');
  const dc = { db, schema: schema as unknown as Record<string, any> };
  const IDENT = 'jira:https://acme.atlassian.net#ISO-1';
  for (const [acct, prId] of [
    [1, A.prId],
    [2, B.prId],
  ] as const) {
    for (const kind of ['pr', 'story'] as const) {
      const id = await dp.insertQueuedDiagram(dc, {
        accountId: acct,
        kind,
        subject: kind === 'pr' ? String(prId) : IDENT,
        prId: kind === 'pr' ? prId : null,
        ticketKey: kind === 'story' ? `ISO-${acct}` : null,
        fingerprint: 'iso-fp',
        headSha: null,
        members: null,
        trigger: 'review',
        model: 'claude-sonnet-5-6',
      });
      await dp.saveDiagramSuccess(dc, acct, id, {
        title: `T${acct}`,
        caption: null,
        design: {
          participants: [
            { id: 'imp', kind: 'service', label: 'Importer', change: 'new', pr: null },
            { id: 'db', kind: 'db', label: 'rates table', change: 'unchanged', pr: null },
          ],
          steps: [
            { n: 1, from: 'imp', to: 'db', kind: 'write', label: 'rates', pr: null, files: [] },
            { n: 2, from: 'db', to: 'imp', kind: 'return', label: 'row ids', pr: null, files: [] },
          ],
        },
      }, {});
    }
  }
  const bStory = await dp.latestDiagram(dc, 2, 'story', IDENT);
  check("latestDiagram(A, B's PR subject) is null", (await dp.latestDiagram(dc, 1, 'pr', String(B.prId))) === null);
  check("latestDiagram(B, B's PR) is B's (mutation check)", (await dp.latestDiagram(dc, 2, 'pr', String(B.prId)))?.title === 'T2');
  check("the shared story ident reads A's own row for A", (await dp.latestDiagram(dc, 1, 'story', IDENT))?.title === 'T1');
  check("getDiagramRow(A, B's row id) is null", bStory != null && (await dp.getDiagramRow(dc, 1, bStory.id)) === null);
  check("diagramExistsAt(A, B's PR subject) is false", !(await dp.diagramExistsAt(dc, 1, 'pr', String(B.prId), 'iso-fp')));
  check("slotFor(A, B's PR subject) draws nothing", (await slotFor(dc as any, 1, 'pr', String(B.prId), 'iso-fp')).diagram === null);
  check("getDiagramPrContext(A, B's PR) is null", (await dp.getDiagramPrContext(dc, 1, B.prId)) === null);
  check("getPrFileStats(A, [B's PR]) is empty", (await dp.getPrFileStats(dc, 1, [B.prId])).size === 0);
  await dp.markDiagramFailed(dc, 1, bStory!.id, 'cross-account write');
  check("markDiagramFailed(A, B's row id) wrote nothing", (await dp.getDiagramRow(dc, 2, bStory!.id))?.status === 'succeeded');
  const before = await dp.countReviewDiagramsSince(dc, 2, 0);
  check("countReviewDiagramsSince(B) counts B's own rows (mutation check)", before === 2);

  const Fastify = (await import('fastify')).default;
  const dapp = Fastify({ logger: false });
  registerSequenceDiagramRoutes(dapp, {
    ...dc,
    accountIdOf: () => 1,
    log: { info() {}, warn() {}, error() {} },
    llm: { detectAuth: () => ({ status: 'ok' }) },
    aiCredits: { check: async () => ({ agentBlocked: false }) },
    recordAiUsage: async () => {},
  } as any);
  await dapp.ready();
  check("GET /api/prs/<B's>/sequence-diagrams as A → 404", (await dapp.inject({ method: 'GET', url: `/api/prs/${B.prId}/sequence-diagrams` })).statusCode === 404);
  check(
    "POST /api/prs/<B's>/sequence-diagrams/redraw as A → 404",
    (await dapp.inject({ method: 'POST', url: `/api/prs/${B.prId}/sequence-diagrams/redraw` })).statusCode === 404,
  );
  const ownPr = await dapp.inject({ method: 'GET', url: `/api/prs/${A.prId}/sequence-diagrams` });
  check("GET /api/prs/<A's>/sequence-diagrams as A → A's diagram", ownPr.statusCode === 200 && ownPr.json().pr.diagram?.title === 'T1');
  const story = await dapp.inject({ method: 'GET', url: `/api/sequence-diagrams/story?ident=${encodeURIComponent(IDENT)}` });
  check("GET /api/sequence-diagrams/story as A → A's row, never B's", story.statusCode === 200 && story.json().diagram?.title === 'T1');
  await dapp.close();
}

// ── REFERENCE DOCS (reference-docs/, CORE, local-only; docs/REFERENCE-DOCS.md) ──────────────────
// `reference_docs` + `reference_doc_chat_messages`, keyed by (account, workspace). BOTH accounts get a
// built document under the SAME slug and a chat turn under the SAME conversation id, so a dropped
// account predicate has something to leak (the mutation checks prove B's own reads see B's rows).
// Document ids arrive in a PATH (→ 404); `?workspace=` falls back to the caller's default; the
// composite FK refuses a cross-account workspace. The files go to a throwaway folder.
{
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: joinPath } = await import('node:path');
  const paths = await import('../src/reference-docs/paths.js');
  const docsTmp = mkdtempSync(joinPath(tmpdir(), 'pierre-iso-docs-'));
  paths.setDocsRootForTest(docsTmp);
  const ds = await import('../src/reference-docs/store.js');
  const { registerReferenceDocsRoutes } = await import('../src/reference-docs/routes.js');
  const CONV = 'abcdef0123456789abcdef01';
  const ids: Record<number, number> = {};
  for (const [acct, ws] of [
    [1, defaultA],
    [2, defaultB],
  ] as const) {
    const row = await ds.insertDocRow({
      accountId: acct,
      workspaceId: ws,
      slug: 'handbook',
      title: `Handbook ${acct}`,
      sourceKind: 'markdown',
      sourceName: 'handbook.md',
      sourceUrl: null,
      byteSize: 10,
      pageCount: null,
    });
    ids[acct] = row.id;
    await ds.saveDocBuilt(acct, row.id, { title: `Handbook ${acct}`, summary: `s${acct}`, topics: [], sections: [] }, {});
    await ds.insertChatTurn(acct, ws, CONV, `q${acct}`, { text: `a${acct}`, citations: [] });
  }
  await ds.writeDocsInReview(2, defaultB, true);
  const bId = ids[2]!;
  check("getDocRow(A, B's doc id) is null", (await ds.getDocRow(1, bId)) === null);
  check("getDocRow(B, B's doc id) is B's (mutation check)", (await ds.getDocRow(2, bId))?.title === 'Handbook 2');
  check("listDocRows(A, B's workspace) is empty", (await ds.listDocRows(1, defaultB)).length === 0);
  check("getDocBySlug(A, B's workspace, shared slug) is null", (await ds.getDocBySlug(1, defaultB, 'handbook')) === null);
  check("getDocBySlug(A, A's workspace, shared slug) is A's", (await ds.getDocBySlug(1, defaultA, 'handbook'))?.id === ids[1]);
  check("patchDoc(A, B's doc id) writes nothing", (await ds.patchDoc(1, bId, { stage: 'x' })) === false);
  check("requeueDoc(A, B's doc id) writes nothing", (await ds.requeueDoc(1, bId)) === false);
  await ds.markDocFailed(1, bId, 'cross-account write');
  check("markDocFailed(A, B's doc id) wrote nothing", (await ds.getDocRow(2, bId))?.status === 'ready');
  check("deleteDocRow(A, B's doc id) deletes nothing", (await ds.deleteDocRow(1, bId)) === null);
  check("B's doc survives A's delete", (await ds.getDocRow(2, bId)) !== null);
  check("indexEntries(A, B's workspace) is empty", (await ds.indexEntries(1, defaultB)).length === 0);
  check("countBuiltDocs(B, B's workspace) counts B's (mutation check)", (await ds.countBuiltDocs(2, defaultB)) === 1);
  check("readDocsInReview(A, B's workspace) is false though B switched it on", (await ds.readDocsInReview(1, defaultB)) === false);
  check("writeDocsInReview(A, B's workspace) writes nothing", (await ds.writeDocsInReview(1, defaultB, false)) === false);
  check("B's switch is still on", (await ds.readDocsInReview(2, defaultB)) === true);
  check("conversationRows(A, B's workspace, shared id) is empty", (await ds.conversationRows(1, defaultB, CONV)).length === 0);
  check("conversationRows(A, A's workspace, shared id) is A's only", (await ds.conversationRows(1, defaultA, CONV)).every((r) => r.accountId === 1));
  check("listConversations(A, B's workspace) is empty", (await ds.listConversations(1, defaultB)).length === 0);
  check("deleteConversation(A, B's workspace) deletes nothing", (await ds.deleteConversation(1, defaultB, CONV)) === 0);
  check("B's conversation survives", (await ds.conversationRows(2, defaultB, CONV)).length === 2);
  let docFkRefused = false;
  try {
    await ds.insertDocRow({ accountId: 1, workspaceId: defaultB, slug: 'evil', title: 'x', sourceKind: 'text', sourceName: 'x', sourceUrl: null, byteSize: 1, pageCount: null });
  } catch {
    docFkRefused = true;
  }
  check("a reference doc naming B's workspace under account A is refused by the composite FK", docFkRefused);
  let chatFkRefused = false;
  try {
    await ds.insertChatTurn(1, defaultB, CONV, 'evil', { text: 'x', citations: [] });
  } catch {
    chatFkRefused = true;
  }
  check("a docs-chat row naming B's workspace under account A is refused by the composite FK", chatFkRefused);

  // WIKI SOURCES (migration 0140): both accounts' documents get a page row under the SAME page id, and
  // both workspaces a Confluence credential for the SAME site, so a dropped predicate has something to leak.
  const wp = await import('../src/reference-docs/wiki/pages.js');
  const wc = await import('../src/reference-docs/wiki/credentials.js');
  for (const acct of [1, 2] as const) {
    await wp.commitWikiPages(acct, acct === 1 ? defaultA : defaultB, 'handbook', ids[acct]!, [
      { pageId: '1001', parentPageId: null, depth: 0, position: 0, title: `Page ${acct}`, version: acct, lastEditedAt: null, contentHash: `h${acct}`, lastFetchedAt: null, lastError: null, markdown: `text ${acct}` },
    ]);
    await wc.writeWikiCredentials(acct, acct === 1 ? defaultA : defaultB, 'confluence', { siteUrl: 'https://acme.atlassian.net', email: `me${acct}@acme.test`, token: `tok-${acct}` }, {});
  }
  check("listWikiPages(A, B's doc id) is empty", (await wp.listWikiPages(1, bId)).length === 0);
  check("listWikiPages(B, B's doc id) is B's (mutation check)", (await wp.listWikiPages(2, bId))[0]?.title === 'Page 2');
  check("deleteWikiPages(A, B's doc id) deletes nothing", (await wp.deleteWikiPages(1, bId)) === 0);
  await wp.commitWikiPages(1, defaultA, 'handbook', bId, []);
  check("commitWikiPages(A, B's doc id, []) leaves B's pages", (await wp.listWikiPages(2, bId)).length === 1);
  let wikiFkRefused = false;
  try {
    await wp.commitWikiPages(1, defaultA, 'handbook', bId, [
      { pageId: '666', parentPageId: null, depth: 0, position: 0, title: 'evil', version: 1, lastEditedAt: null, contentHash: null, lastFetchedAt: null, lastError: null },
    ]);
  } catch {
    wikiFkRefused = true;
  }
  check("a wiki page row naming B's document under account A is refused by the composite FK", wikiFkRefused);
  const credA = await wc.resolveWikiCredential(1, defaultA, { provider: 'confluence', host: 'acme.atlassian.net' }, {});
  check("resolveWikiCredential(A, A's workspace) opens A's token only", credA.state === 'ok' && credA.credential.token === 'tok-1');
  check("resolveWikiCredential(A, B's workspace) finds nothing", (await wc.resolveWikiCredential(1, defaultB, { provider: 'confluence', host: 'acme.atlassian.net' }, {})).state === 'none');
  check("readWikiCredentialsSettings(A, B's workspace) shows no saved token", (await wc.readWikiCredentialsSettings(1, defaultB)).confluence.hasToken === false);
  await wc.writeWikiCredentials(1, defaultB, 'confluence', { token: 'evil' }, {}).catch(() => {});
  const credB = await wc.resolveWikiCredential(2, defaultB, { provider: 'confluence', host: 'acme.atlassian.net' }, {});
  check("B's Confluence token survives A's write naming B's workspace", credB.state === 'ok' && credB.credential.token === 'tok-2');
  // NOTION (same table, provider 'notion'): one token per workspace, never another account's.
  await wc.writeWikiCredentials(2, defaultB, 'notion', { token: 'ntn_bbbbbbbbbbbbbbbbbbbbbbbb' }, {});
  check("resolveWikiCredential(A, B's workspace, notion) finds nothing", (await wc.resolveWikiCredential(1, defaultB, { provider: 'notion', host: 'www.notion.so' }, {})).state === 'none');
  check("readWikiCredentialsSettings(A, B's workspace) shows no Notion token", (await wc.readWikiCredentialsSettings(1, defaultB)).notion.hasToken === false);
  const notionB = await wc.resolveWikiCredential(2, defaultB, { provider: 'notion', host: 'www.notion.so' }, {});
  check("resolveWikiCredential(B, B's workspace, notion) opens B's token (mutation check)", notionB.state === 'ok' && notionB.credential.token === 'ntn_bbbbbbbbbbbbbbbbbbbbbbbb');
  // FIGURE DESCRIPTIONS (migration 0143): the cache is keyed by (account, image hash).
  const fc = await import('../src/reference-docs/figure-cache.js');
  const sharedHash = 'f'.repeat(64);
  await fc.saveFigureDescription(2, sharedHash, "B's diagram", { provider: 'claude', model: 'claude-haiku-5-5', costUsd: 0.001 });
  check("cachedFigureDescriptions(A, B's image hash) is empty", (await fc.cachedFigureDescriptions(1, [sharedHash])).size === 0);
  check("cachedFigureDescriptions(B, B's image hash) is B's (mutation check)", (await fc.cachedFigureDescriptions(2, [sharedHash])).get(sharedHash) === "B's diagram");
  await fc.saveFigureDescription(1, sharedHash, "A's own words", { provider: 'claude', model: 'claude-haiku-5-5', costUsd: 0.001 });
  check("A's description of the same image never overwrites B's", (await fc.cachedFigureDescriptions(2, [sharedHash])).get(sharedHash) === "B's diagram");

  // FULL-TEXT PASSAGES (migration 0152): both accounts' documents get a section under the SAME path with
  // the SAME word, so a dropped account or workspace predicate in the FTS5 query has something to leak.
  const { writeFileSync: writeIso, mkdirSync: mkdirIso } = await import('node:fs');
  const ch = await import('../src/reference-docs/chunks.js');
  const rt = await import('../src/reference-docs/retrieve.js');
  const secPath = 'handbook/sections/01-refunds.md';
  for (const [acct, ws] of [
    [1, defaultA],
    [2, defaultB],
  ] as const) {
    const file = joinPath(paths.libraryDir(acct, ws), secPath);
    mkdirIso(joinPath(file, '..'), { recursive: true });
    writeIso(file, `Refunds for account ${acct} take fourteen days.`);
    await ds.saveDocBuilt(acct, ids[acct]!, { title: `Handbook ${acct}`, summary: `s${acct}`, topics: [], sections: [{ path: secPath, title: 'Refunds', summary: '', depth: 1, trail: [], headings: [], words: 6 }] }, {});
    await ch.indexDocChunks(acct, ids[acct]!);
  }
  const hitsA = await rt.retrieveSections({ accountId: 1, workspaceId: defaultA, query: 'refunds', k: 10 });
  check("retrieveSections(A, A's workspace) returns A's passage only", hitsA?.length === 1 && hitsA[0]!.passage.includes('account 1'));
  check("retrieveSections(A, B's workspace) finds nothing", (await rt.retrieveSections({ accountId: 1, workspaceId: defaultB, query: 'refunds', k: 10 })) === null);
  const hitsB = await rt.retrieveSections({ accountId: 2, workspaceId: defaultB, query: 'refunds', k: 10 });
  check("retrieveSections(B, B's workspace) returns B's passage (mutation check)", hitsB?.length === 1 && hitsB[0]!.passage.includes('account 2'));
  check("indexDocChunks(A, B's doc id) writes nothing", (await ch.indexDocChunks(1, bId)) === null);
  check("B's passage survives A's indexDocChunks naming it", (await rt.retrieveSections({ accountId: 2, workspaceId: defaultB, query: 'refunds', k: 10 }))?.length === 1);
  // THE SEARCH BOX (search.ts, GET /api/docs/search): the same index, its own query.
  const srch = await import('../src/reference-docs/search.js');
  const sA = await srch.searchDocs({ accountId: 1, workspaceId: defaultA, query: 'refunds', sort: 'relevance', page: 1 });
  check("searchDocs(A, A's workspace) returns A's section only", sA.total === 1 && sA.results[0]?.docId === ids[1]);
  check("searchDocs(A, B's workspace) finds nothing", (await srch.searchDocs({ accountId: 1, workspaceId: defaultB, query: 'refunds', sort: 'newest', page: 1 })).total === 0);
  const sB = await srch.searchDocs({ accountId: 2, workspaceId: defaultB, query: 'refunds', sort: 'relevance', page: 1 });
  check("searchDocs(B, B's workspace) returns B's section (mutation check)", sB.total === 1 && sB.results[0]?.docId === bId);

  const Fastify = (await import('fastify')).default;
  const rapp = Fastify({ logger: false });
  registerReferenceDocsRoutes(rapp, {
    accountIdOf: () => 1,
    log: { info() {}, warn() {}, error() {} },
    llm: { detectAuth: () => ({ status: 'ok' }) },
    aiCredits: { check: async () => ({ agentBlocked: false }) },
    recordAiUsage: async () => {},
  } as any);
  await rapp.ready();
  for (const [method, url] of [
    ['POST', `/api/docs/${bId}/rebuild`],
    ['POST', `/api/docs/${bId}/cancel`],
    ['DELETE', `/api/docs/${bId}`],
    ['GET', `/api/docs/${bId}/stream`],
    ['GET', `/api/docs/tree?doc=${bId}`],
    ['GET', `/api/workspaces/${defaultB}/docs-settings`],
    ['PUT', `/api/workspaces/${defaultB}/docs-settings`],
    ['GET', `/api/docs/chats/${CONV}?workspace=${defaultB}`],
    ['POST', `/api/docs/${bId}/refresh`],
    ['GET', `/api/workspaces/${defaultB}/wiki-credentials`],
    ['PUT', `/api/workspaces/${defaultB}/wiki-credentials`],
    ['POST', `/api/workspaces/${defaultB}/wiki-credentials/check`],
  ] as const) {
    const payload =
      method === 'PUT' ? (url.endsWith('/wiki-credentials') ? { confluence: { token: 'evil' } } : { docsInReview: false }) : undefined;
    const res = await rapp.inject({ method, url, ...(payload ? { payload } : {}) });
    // The conversation lookup falls back to A's default workspace, where A has its own turn: 200 with A's.
    if (url.startsWith('/api/docs/chats/')) {
      check(`${method} ${url} as A → A's own conversation, never B's`, res.statusCode === 200 && !res.body.includes('"q2"'));
    } else {
      check(`${method} ${url} as A → 404`, res.statusCode === 404);
    }
  }
  const list = await rapp.inject({ method: 'GET', url: `/api/docs?workspace=${defaultB}` });
  check("GET /api/docs?workspace=<B's> as A → A's default, never B's docs", list.statusCode === 200 && list.json().workspaceId === defaultA && !list.body.includes('Handbook 2'));
  check("B's doc is still built after A's refused calls", (await ds.getDocRow(2, bId))?.status === 'ready');
  await rapp.close();
  paths.setDocsRootForTest(null);
  rmSync(docsTmp, { recursive: true, force: true });
}

// ── STORY DOCS CHECKS (review/story-docs/, CORE, local-only; docs/REFERENCE-DOCS.md § Check a story
// against the docs) ──
// `story_docs_alignments`, keyed by (account, workspace, ident). BOTH accounts get a succeeded run under
// the SAME ident in their own Default workspace, so a dropped account predicate has something to leak
// (the mutation checks prove B's own reads see B's rows). `?workspace=` falls back to the caller's
// Default; the composite FK refuses a cross-account workspace.
{
  const sp = await import('../src/review/story-docs/persist.js');
  const sm = await import('../src/review/story-docs/manager.js');
  const { registerStoryDocsRoutes } = await import('../src/review/story-docs/routes.js');
  const dc = { db, schema: schema as unknown as Record<string, any> };
  const IDENT = 'jira:https://acme.atlassian.net#ISODOCS-1';
  const runIds: Record<number, number> = {};
  const queue = (acct: number, ws: number) =>
    sp.insertQueuedStoryDocs(dc, {
      accountId: acct,
      workspaceId: ws,
      ident: IDENT,
      ticketKey: `ISO-${acct}`,
      fingerprint: 'iso-fp',
      storyHash: 's',
      criteriaHash: 'c',
      libraryHash: 'l',
      version: 1,
      criteriaSource: 'derived',
      criteria: [],
    });
  for (const [acct, ws] of [
    [1, defaultA],
    [2, defaultB],
  ] as const) {
    const id = await queue(acct, ws);
    runIds[acct] = id;
    await sp.saveStoryDocsSuccess(
      dc,
      acct,
      id,
      { result: { outcome: 'no_relevant_docs', overall: null, criteria: [], storyParts: [], shortlist: [], dropped: acct }, criteria: null },
      {},
    );
  }
  const bRun = runIds[2]!;
  check("latestStoryDocsRun(A, B's workspace, shared ident) is null", (await sp.latestStoryDocsRun(dc, 1, defaultB, IDENT)) === null);
  check("latestStoryDocsRun(B, B's workspace, shared ident) is B's (mutation check)", (await sp.latestStoryDocsRun(dc, 2, defaultB, IDENT))?.id === bRun);
  check("latestStoryDocsRun(A, A's workspace, shared ident) is A's", (await sp.latestStoryDocsRun(dc, 1, defaultA, IDENT))?.id === runIds[1]);
  check("latestSucceededStoryDocsRun(A, B's workspace) is null", (await sp.latestSucceededStoryDocsRun(dc, 1, defaultB, IDENT)) === null);
  check("getStoryDocsRow(A, B's run id) is null", (await sp.getStoryDocsRow(dc, 1, bRun)) === null);
  await sp.markStoryDocsFailed(dc, 1, bRun, 'hacked');
  check("markStoryDocsFailed(A, B's run id) writes nothing", (await sp.getStoryDocsRow(dc, 2, bRun))?.status === 'succeeded');
  check(
    'countStoryDocsRunsSince(A) counts A only',
    (await sp.countStoryDocsRunsSince(dc, 1, 0)) === (await db.select().from(schema.storyDocsAlignments).where(eq(schema.storyDocsAlignments.accountId, 1)).execute()).length,
  );
  let storyDocsFkRefused = false;
  try {
    await queue(1, defaultB);
  } catch {
    storyDocsFkRefused = true;
  }
  check("a story docs run naming B's workspace under account A is refused by the composite FK", storyDocsFkRefused);

  sm._setStoryDocsSeamsForTest({
    inputs: {
      latestTicketReview: async () => null,
      ticketReviewTicket: async () => null,
      trackerStory: async () => ({ title: 't', description: 'd', acceptanceCriteria: '' }),
      sprintStory: async () => null,
    },
  });
  const Fastify = (await import('fastify')).default;
  const sapp = Fastify({ logger: false });
  registerStoryDocsRoutes(sapp, {
    ...dc,
    accountIdOf: () => 1,
    log: { info() {}, warn() {}, error() {} },
    llm: { detectAuth: () => ({ status: 'ok' }) },
    aiCredits: { check: async () => ({ agentBlocked: false }) },
    recordAiUsage: async () => {},
  } as any);
  await sapp.ready();
  const res = await sapp.inject({ method: 'GET', url: `/api/docs/story-alignment?workspace=${defaultB}&ident=${encodeURIComponent(IDENT)}` });
  check(
    "GET /api/docs/story-alignment?workspace=<B's> as A → A's default and A's run, never B's",
    res.statusCode === 200 && res.json().workspaceId === defaultA && res.json().run?.id === runIds[1],
  );
  await sapp.close();
  sm._setStoryDocsSeamsForTest(null);
}

// ── "Implement story" (story_builds + story_build_repos, migration 0149; coding/story-build/) ──────────
// Every session getter / updater is account-scoped (B's id reads null and writes nothing); every
// :id route answers 404 for B's session; `?workspace=` of B falls back to A's Default; the composite FKs
// refuse a cross-account workspace or repository; the sprint card's batched read sees only A's sessions.
{
  console.log('\nstory_builds (Implement story)');
  const sbp = await import('../src/coding/story-build/persist.js');
  const { sprintBuildsFor } = await import('../src/db/sprint-builds.js');
  const dc = { db, schema: schema as unknown as Record<string, any> };
  const IDENT = 'jira:https://acme.atlassian.net#ISOBUILD-1';
  const open = async (acct: number, ws: number) =>
    sbp.insertStoryBuild(dc, { accountId: acct, workspaceId: ws, ident: IDENT, ticketKey: 'ISOBUILD-1', ticketTitle: `T${acct}`, wantDiagram: false, wantDocs: false, provider: 'claude', model: 'claude-opus-5-6' });
  const a = (await open(1, defaultA)).id;
  const b = (await open(2, defaultB)).id;
  await sbp.updateStoryBuild(dc, 2, b, { status: 'plan_ready' });
  const bRepo = await sbp.upsertStoryBuildRepo(dc, { accountId: 2, buildId: b, repoId: B.repoId, ref: 'R1', buildOrder: 0, include: true, status: 'planned', baseRef: 'main', baseSha: 'b', stackedOnPrId: null, branch: 'b' });
  check("getStoryBuildRow(A, B's id) is null", (await sbp.getStoryBuildRow(dc, 1, b)) === null);
  check("getStoryBuildRow(B, B's id) is B's (mutation check)", (await sbp.getStoryBuildRow(dc, 2, b))?.id === b);
  check("listStoryBuildRowsFor(A, B's workspace, shared ident) is empty", (await sbp.listStoryBuildRowsFor(dc, 1, defaultB, IDENT)).length === 0);
  check("listStoryBuildRowsFor(A, A's workspace, shared ident) is A's only", (await sbp.listStoryBuildRowsFor(dc, 1, defaultA, IDENT)).map((r) => r.id).join() === String(a));
  check("listStoryBuildRepoRows(A, B's id) is empty", (await sbp.listStoryBuildRepoRows(dc, 1, b)).length === 0);
  check("getStoryBuildRepoPatch(A, B's id, B's repo) is null", (await sbp.getStoryBuildRepoPatch(dc, 1, b, B.repoId)) === null);
  check("storyBuildRepoNames(A, [B's repo]) is empty", (await sbp.storyBuildRepoNames(dc, 1, [B.repoId])).size === 0);
  check("updateStoryBuild(A, B's id) writes nothing", !(await sbp.updateStoryBuild(dc, 1, b, { status: 'discarded' })));
  check("updateStoryBuildRepo(A, B's repo row) writes nothing", !(await sbp.updateStoryBuildRepo(dc, 1, bRepo, { status: 'failed' })));
  check("B's session is untouched", (await sbp.getStoryBuildRow(dc, 2, b))?.status === 'plan_ready');
  let wsFkRefused = false;
  try {
    await sbp.insertStoryBuild(dc, { accountId: 1, workspaceId: defaultB, ident: `${IDENT}-x`, ticketKey: 'X', ticketTitle: null, wantDiagram: false, wantDocs: false, provider: null, model: null });
  } catch {
    wsFkRefused = true;
  }
  check("a session naming B's workspace under account A is refused by the composite FK", wsFkRefused);
  let repoFkRefused = false;
  try {
    await sbp.upsertStoryBuildRepo(dc, { accountId: 1, buildId: a, repoId: B.repoId, ref: 'R9', buildOrder: 0, include: true, status: 'planned', baseRef: 'main', baseSha: 'x', stackedOnPrId: null, branch: null });
  } catch {
    repoFkRefused = true;
  }
  check("a repository row naming B's repo under account A is refused by the composite FK", repoFkRefused);
  // PLAN FIRST (migration 0179): B's plan revision and planned PR read as nothing for A; the composite
  // FK refuses a plan row under A naming B's session.
  const pp = await import('../src/coding/story-build/plan-persist.js');
  const bPlan = await pp.insertPlanRevision(dc, {
    accountId: 2,
    buildId: b,
    source: 'opening',
    plan: { summary: 's', repos: [], criteria: [], contentions: [], stack: [{ key: 'P1', repoId: B.repoId, fullName: 'b/b', stackIndex: 1, title: 't', contains: 'c', criteria: [], dependsOn: [], branch: 'limn/x' }], stackReason: null, ticketUpdate: null, dropped: { contentions: 0, evidence: 0, reasons: [] } },
    rawSha: 'x',
    now: new Date(),
  });
  check("listPlanRows(A, B's id) is empty", (await pp.listPlanRows(dc, 1, b)).length === 0);
  check("listPlanRows(B, B's id) has B's revision (mutation check)", (await pp.listPlanRows(dc, 2, b)).length === 1);
  check("getPlanRow(A, B's id, 1) is null", (await pp.getPlanRow(dc, 1, b, 1)) === null);
  check("setPlanDecision(A, B's plan row) writes nothing", !(await pp.setPlanDecision(dc, 1, bPlan.id, 'C1', { decision: 'agree', fingerprint: 'f', at: 'now' })));
  check("approvePlanRevision(A, B's build) writes nothing", !(await pp.approvePlanRevision(dc, { accountId: 1, buildId: b, plan: bPlan, now: new Date() })));
  check("approvePlanRevision(B, B's build) approves (mutation check)", await pp.approvePlanRevision(dc, { accountId: 2, buildId: b, plan: bPlan, now: new Date() }));
  const bPr = (await pp.listPlannedPrRows(dc, 2, b))[0]!;
  check("listPlannedPrRows(A, B's id) is empty", (await pp.listPlannedPrRows(dc, 1, b)).length === 0);
  check("getStoryBuildPrRow(A, B's id, B's PR) is null", (await pp.getStoryBuildPrRow(dc, 1, b, bPr.id)) === null);
  check("updateStoryBuildPr(A, B's PR) writes nothing", !(await pp.updateStoryBuildPr(dc, 1, bPr.id, { status: 'failed' })));
  let planFkRefused = false;
  try {
    await pp.insertPlanRevision(dc, { accountId: 1, buildId: b, source: 'opening', plan: bPlan.planJson as never, rawSha: 'y', now: new Date() });
  } catch {
    planFkRefused = true;
  }
  check("a plan row naming B's session under account A is refused by the composite FK", planFkRefused);

  // THE REVIEW LOOP (migration 0186; coding/story-build/loop/): every getter and writer scopes the account,
  // and a loop row naming B's build under account A is refused by the composite FK.
  const lp = await import('../src/coding/story-build/loop/persist.js');
  const bReview = await lp.insertLoopReview(dc, 2, { buildId: b, round: 1, targetKind: 'repo', targetId: bRepo, repoId: B.repoId, branch: 'b', baseSha: 'b', headSha: 'h', provider: 'claude', model: null, pairRole: null, status: 'succeeded' });
  await lp.insertLoopFindings(dc, 2, [{ reviewId: bReview, buildId: b, round: 1, severity: 'nit', path: 'a.ts', line: 1, side: 'RIGHT', title: 't', body: 'b', suggestion: null, diffHunk: null, anchored: false, fileInDiff: false, priorFindingId: null, lens: null }]);
  await lp.upsertLoopAcResponse(dc, 2, { buildId: b, round: 1, ref: 'AC1', response: 'fixed', text: 'x' });
  await lp.claimLoopPush(dc, 2, { buildId: b, round: 0, step: 'branch', targetKind: 'repo', targetId: bRepo, attempt: 1, branch: 'b', now: new Date() });
  check("listLoopReviews(A, B's build) is empty", (await lp.listLoopReviews(dc, 1, b)).length === 0);
  check("listLoopFindings(A, B's build) is empty", (await lp.listLoopFindings(dc, 1, b)).length === 0);
  check("listLoopAcResponses(A, B's build) is empty", (await lp.listLoopAcResponses(dc, 1, b)).length === 0);
  check("listLoopPushes(A, B's build) is empty", (await lp.listLoopPushes(dc, 1, b)).length === 0);
  check("listLoopReviews(B, B's build) is B's (mutation check)", (await lp.listLoopReviews(dc, 2, b)).length === 1);
  check("claimLoopStart(A, B's build) claims nothing", !(await lp.claimLoopStart(dc, 1, b, new Date())));
  let loopFkRefused = false;
  try {
    await lp.insertLoopReview(dc, 1, { buildId: b, round: 9, targetKind: 'repo', targetId: bRepo, repoId: B.repoId, branch: 'b', baseSha: 'b', headSha: 'h', provider: 'codex', model: null, pairRole: null, status: 'queued' });
  } catch {
    loopFkRefused = true;
  }
  check("a loop review naming B's build under account A is refused by the composite FK", loopFkRefused);
  const marks = await sprintBuildsFor(1, defaultA, [IDENT]);
  check("sprintBuildsFor(A) sees A's session only", marks.get(IDENT)?.id === a);
  check("sprintBuildsFor(A, B's workspace) is empty", (await sprintBuildsFor(1, defaultB, [IDENT])).size === 0);

  const Fastify = (await import('fastify')).default;

  // THE WORKSPACE SESSION routes (sandbox/session/routes.ts, with the push + diff routes of
  // coding/story-build/routes-build.ts). Every `:id` route as A on B's session → 404; the same read as
  // B answers (mutation check).
  const { registerSandboxSessionRoutes } = await import('../src/sandbox/session/routes.js');
  const sctx = (acct: number) => ({ ...dc, accountIdOf: () => acct, log: { info() {}, warn() {}, error() {} }, llm: { detectAuth: () => ({ status: 'ok' }) }, recordAiUsage: async () => {}, github: {} }) as any;
  const sapp = Fastify({ logger: false });
  registerSandboxSessionRoutes(sapp, sctx(1));
  await sapp.ready();
  for (const [method, url, payload] of [
    ['GET', `/api/story-builds/${b}`, undefined],
    ['GET', `/api/story-builds/${b}/stream`, undefined],
    ['POST', `/api/story-builds/${b}/messages`, { text: 'x' }],
    ['POST', `/api/story-builds/${b}/interrupt`, {}],
    ['POST', `/api/story-builds/${b}/build`, {}],
    ['POST', `/api/story-builds/${b}/network/allow`, { rule: 'example.com', scope: 'session' }],
    ['GET', `/api/story-builds/${b}/diff`, undefined],
    ['POST', `/api/story-builds/${b}/resume`, {}],
    ['POST', `/api/story-builds/${b}/discard`, {}],
    ['GET', `/api/story-builds/${b}/repos/${B.repoId}/diff`, undefined],
    ['POST', `/api/story-builds/${b}/repos/${B.repoId}/push`, { draft: true }],
    ['POST', `/api/story-builds/${b}/push`, { draft: true }],
    ['GET', `/api/story-builds/${b}/plan?revision=1`, undefined],
    ['POST', `/api/story-builds/${b}/plan/decisions`, { revision: 1, contentionId: 'C1', decision: 'agree' }],
    ['POST', `/api/story-builds/${b}/plan/reply`, { revision: 1, contentionId: null, text: 'x' }],
    ['POST', `/api/story-builds/${b}/plan/approve`, { revision: 1 }],
  ] as const) {
    const r = await sapp.inject({ method, url, ...(payload ? { payload } : {}) });
    check(`session route ${method} ${url.replace(String(b), "<B's>")} as A → 404`, r.statusCode === 404);
  }
  // PLAN FIRST: one planned PR's diff and push, by B's PR id, as A → 404 (the getter scopes the account).
  {
    const { listPlannedPrRows } = await import('../src/coding/story-build/plan-persist.js');
    const bPrId = (await listPlannedPrRows(dc, 2, b))[0]?.id;
    check("B's session has a planned PR to probe (mutation check)", bPrId != null);
    for (const [method, url, payload] of [
      ['GET', `/api/story-builds/${b}/prs/${bPrId}/diff`, undefined],
      ['POST', `/api/story-builds/${b}/prs/${bPrId}/push`, { draft: true }],
    ] as const) {
      const r = await sapp.inject({ method, url, ...(payload ? { payload } : {}) });
      check(`session route ${method} ${url.replace(String(b), "<B's>").replace(String(bPrId), "<B's PR>")} as A → 404`, r.statusCode === 404);
    }
  }
  {
    const own = Fastify({ logger: false });
    registerSandboxSessionRoutes(own, sctx(2));
    await own.ready();
    const r = await own.inject({ method: 'GET', url: `/api/story-builds/${b}` });
    check("session route GET /api/story-builds/<B's> as B → 200 (mutation check)", r.statusCode === 200 && r.json().id === b);
    await own.close();
  }
  const slist = await sapp.inject({ method: 'GET', url: `/api/story-builds?workspace=${defaultB}&ident=${encodeURIComponent(IDENT)}` });
  check(
    "session route GET /api/story-builds?workspace=<B's> as A → A's default and A's session, never B's",
    slist.statusCode === 200 && slist.json().workspaceId === defaultA && slist.json().build?.id === a,
  );
  check("B's session survives A's session-route discard", (await sbp.getStoryBuildRow(dc, 2, b))?.status === 'plan_ready');
  await sapp.close();
}

// ── SETTINGS → FEATURES: the default facts (db/feature-gates.ts) ─────────────────────────────────
// B finishes a backfill and has a Jira tracker; A has neither. A's facts must not see B's rows.
{
  const fg = await import('../src/db/feature-gates.js');
  const before = await fg.featureFacts(1, false);
  await db
    .insert(schema.syncState)
    .values({ repoId: B.repoId, lastFullSyncAt: new Date() })
    .onConflictDoUpdate({ target: schema.syncState.repoId, set: { lastFullSyncAt: new Date() } })
    .execute();
  await db
    .insert(schema.workspaceTrackers)
    .values({ accountId: 2, workspaceId: defaultB, provider: 'jira' })
    .onConflictDoUpdate({ target: [schema.workspaceTrackers.accountId, schema.workspaceTrackers.workspaceId], set: { provider: 'jira' } })
    .execute();
  check("featureFacts(B) sees B's finished backfill (mutation check)", await fg.hasCompletedBackfill(2));
  check("featureFacts(B) sees B's Jira tracker (mutation check)", await fg.hasSprintSource(2));
  const after = await fg.featureFacts(1, false);
  check("featureFacts(A) ignores B's backfill", after.reportsReady === before.reportsReady);
  check("featureFacts(A) ignores B's tracker", after.sprintSource === before.sprintSource);
  await db.delete(schema.workspaceTrackers).where(eq(schema.workspaceTrackers.accountId, 2)).execute();
}

// ── PENDING ON THE FIRST LANDING (db/pending-first-landing.ts) ───────────────────────────────────
// Both accounts sign in as the SAME GitHub user, who authors both seeded PRs — so only the account
// and workspace predicates keep B's PR off A's empty board and out of A's review suggestion.
{
  const fl = await import('../src/db/pending-first-landing.js');
  const { users } = schema;
  const [loginA] = await db.select({ l: accounts.githubLogin }).from(accounts).where(eq(accounts.id, 1)).execute();
  const [loginB] = await db.select({ l: accounts.githubLogin }).from(accounts).where(eq(accounts.id, 2)).execute();
  const shared = (
    await db.insert(users).values({ githubLogin: 'fl-shared', githubNodeId: 'U_fl_shared', isBot: false }).returning().execute()
  )[0]!.id;
  await db.update(accounts).set({ githubLogin: 'fl-shared' }).where(inArray(accounts.id, [1, 2])).execute();
  const cols = { headSha: pullRequests.headSha, authorId: pullRequests.authorId, state: pullRequests.state, isDraft: pullRequests.isDraft };
  const [prA] = await db.select(cols).from(pullRequests).where(eq(pullRequests.id, A.prId)).execute();
  const [prB] = await db.select(cols).from(pullRequests).where(eq(pullRequests.id, B.prId)).execute();
  // Earlier blocks may have merged or closed a seeded PR: open both again for this check.
  await db.update(pullRequests).set({ authorId: shared, headSha: 'fl-head', state: 'open', isDraft: false }).where(inArray(pullRequests.id, [A.prId, B.prId])).execute();
  await db.update(accounts).set({ reviewSuggestionDismissedAt: null }).where(inArray(accounts.id, [1, 2])).execute();
  const emptyTabs = [{ total: 0 }] as never;
  // Each fold reads the workspace that holds the account's seeded repo (an earlier block moves them).
  const homeOf = async (repoId: number): Promise<number> =>
    (await db.select({ ws: schema.workspaceRepos.workspaceId }).from(schema.workspaceRepos).where(eq(schema.workspaceRepos.repoId, repoId)).execute())[0]!.ws;
  const wsA = await homeOf(A.repoId);
  const wsB = await homeOf(B.repoId);
  const flA = await fl.getPendingFirstLanding(1, await q.resolveWorkspaceScope(1, wsA), emptyTabs);
  const flB = await fl.getPendingFirstLanding(2, await q.resolveWorkspaceScope(2, wsB), emptyTabs);
  // B's workspace id handed to A's fold resolves to A's Default, never to B's repos.
  const flCross = await fl.getPendingFirstLanding(1, await q.resolveWorkspaceScope(1, wsB), emptyTabs);
  check("first landing (A, B's workspace id) never lists B's PR", flCross.ownOpenPrs?.some((p) => p.prId === B.prId) !== true);
  check("first landing (B) lists B's own PR (mutation check)", flB.ownOpenPrs?.some((p) => p.prId === B.prId) === true);
  check("first landing (A) never lists B's PR", flA.ownOpenPrs?.some((p) => p.prId === B.prId) === false);
  // The suggestion also needs "no review ran": A and B each have claude_reviews rows from earlier
  // blocks or not — what matters is that neither names the other's PR.
  check("review suggestion (A) never names B's PR", flA.reviewSuggestion?.prId !== B.prId);
  check("review suggestion (B) never names A's PR", flB.reviewSuggestion?.prId !== A.prId);
  // A's dismissal is A's alone.
  await fl.dismissReviewSuggestion(1);
  const [dB] = await db.select({ at: accounts.reviewSuggestionDismissedAt }).from(accounts).where(eq(accounts.id, 2)).execute();
  check("dismissReviewSuggestion(A) leaves B's account untouched", dB?.at == null);
  // Restore what earlier blocks may rely on.
  await db.update(accounts).set({ githubLogin: loginA!.l }).where(eq(accounts.id, 1)).execute();
  await db.update(accounts).set({ githubLogin: loginB!.l }).where(eq(accounts.id, 2)).execute();
  await db.update(pullRequests).set(prA!).where(eq(pullRequests.id, A.prId)).execute();
  await db.update(pullRequests).set(prB!).where(eq(pullRequests.id, B.prId)).execute();
}

// ── DOCS OFFERED FROM THE REPOSITORIES (reference-docs/repo-offers-store.ts) ──────────────────────
// B's offer must never be listed, declined, claimed or read through A's account — even when A hands
// B's workspace id (it resolves to A's Default) or B's offer id.
{
  const os = await import('../src/reference-docs/repo-offers-store.js');
  const homeOf = async (repoId: number): Promise<number> =>
    (await db.select({ ws: schema.workspaceRepos.workspaceId }).from(schema.workspaceRepos).where(eq(schema.workspaceRepos.repoId, repoId)).execute())[0]!.ws;
  const wsA = await homeOf(A.repoId);
  const wsB = await homeOf(B.repoId);
  const cand = { path: 'docs', docs: 4, words: 2400, pages: 5, tooLarge: false };
  await os.recordScan(1, wsA, A.repoId, [cand]);
  await os.recordScan(2, wsB, B.repoId, [cand]);
  const listA = await os.listOpenOffers(1, wsA);
  const listB = await os.listOpenOffers(2, wsB);
  const bId = listB[0]?.id ?? -1;
  check("docs offers (B) lists B's own folder (mutation check)", listB.length === 1 && listB[0]!.repoId === B.repoId);
  check("docs offers (A) never list B's folder", listA.every((o) => o.repoId !== B.repoId));
  check("docs offers (A, B's workspace id) never list B's folder", (await os.listOpenOffers(1, wsB)).every((o) => o.repoId !== B.repoId));
  check("getOffer(A, B's offer id) is null", (await os.getOffer(1, wsA, bId)) == null && (await os.getOffer(1, wsB, bId)) == null);
  check("declineOffers(A, B's offer id) declines nothing", (await os.declineOffers(1, wsB, [bId])) === 0);
  check("claimOffer(A, B's offer id) claims nothing", !(await os.claimOffer(1, wsB, bId)));
  check("claimOffer(A, B's offer id, the wizard's re-add) claims nothing", !(await os.claimOffer(1, wsB, bId, new Date(), { reclaimAdded: true })));
  check("B's offer is still on offer after A's attempts", (await os.listOpenOffers(2, wsB)).some((o) => o.id === bId));
  check("the wizard's folders (B) list B's own folder (mutation check)", (await os.listRepoFolders(2, wsB)).some((o) => o.id === bId));
  check("the wizard's folders (A, B's workspace id) never list B's folder", (await os.listRepoFolders(1, wsB)).every((o) => o.repoId !== B.repoId));
  // A repository whose files can't be read (migration 0158): A's write never stamps B's repo, and A's
  // list never names B's.
  await os.recordRepoUnreadable(2, B.repoId, 'no_access');
  await os.recordRepoUnreadable(1, B.repoId, 'empty');
  const unreadB = await os.listUnreadableRepos(2, wsB);
  check("unreadable repos (B) lists B's own repo (mutation check)", unreadB.length === 1 && unreadB[0]!.reason === 'no_access');
  check("unreadable repos (A, B's workspace id) never list B's repo", (await os.listUnreadableRepos(1, wsB)).every((u) => u.repoId !== B.repoId));
  await os.stampRepoScanned(1, B.repoId);
  check("stampRepoScanned(A, B's repo) never clears B's failure", (await os.listUnreadableRepos(2, wsB)).length === 1);
  await os.stampRepoScanned(2, B.repoId);
  check("offersSnoozedUntil(A, B's workspace) never reads B's 'Not now'", await (async () => {
    await os.declineOffers(2, wsB, [bId]);
    const ok = (await os.offersSnoozedUntil(1, wsB)) == null && (await os.offersSnoozedUntil(2, wsB)) != null;
    return ok;
  })());
  await db.delete(schema.referenceDocRepoOffers).where(inArray(schema.referenceDocRepoOffers.accountId, [1, 2])).execute();
}

// ── PENDING → AI REVIEWS: THE LAST-LOOKED STAMP AND THE LIST (db/ai-reviews-seen.ts) ───────────
// The stamp's workspace id arrives in a query string: A's write and read must never reach B's row,
// and A's cards never list B's repo.
{
  const ars = await import('../src/db/ai-reviews-seen.js');
  const t = new Date(Date.now() - 60_000);
  check("markAiReviewsSeen(A, B's workspace id) writes nothing", (await ars.markAiReviewsSeen(1, defaultB, t)) == null);
  check("B's stamp is still unset after A's attempt", (await ars.getAiReviewsSeenAt(2, defaultB)) == null);
  check("markAiReviewsSeen(B, B's workspace) stamps B (mutation check)", (await ars.markAiReviewsSeen(2, defaultB, t)) != null);
  check("getAiReviewsSeenAt(A, B's workspace id) reads nothing", (await ars.getAiReviewsSeenAt(1, defaultB)) == null);
  check("AI review cards (A, B's repo) list nothing", (await ars.buildAiReviewCards(1, [B.repoId])).cards.length === 0);
  await db.update(schema.workspaces).set({ aiReviewsSeenAt: null }).where(eq(schema.workspaces.id, defaultB)).execute();
}

// ── THIS SPRINT → RELEASES: THE RELEASE CHECK (db/release-check.ts) ─────────────────────────────
// The workspace id arrives in a query string, and the loader takes repo ids: A naming B's workspace
// resolves to A's own Default, and A's loader never reads B's repo, tags or PRs.
{
  const rc = await import('../src/db/release-check.js');
  const rs = await import('../src/db/release-settings.js');
  const settings = { releaseSuffix: '-rc', hotfixSuffix: '-hotfix' };
  // B's repo's home workspace (earlier blocks move it around).
  const homeB = (
    await db
      .select({ workspaceId: schema.workspaceRepos.workspaceId })
      .from(schema.workspaceRepos)
      .where(and(eq(schema.workspaceRepos.accountId, 2), eq(schema.workspaceRepos.repoId, B.repoId)))
      .execute()
  )[0]!.workspaceId;
  await rs.setReleaseSettings(1, defaultA, settings);
  await rs.setReleaseSettings(2, homeB, settings);
  // RELEASABLE REPOS (db/release-repos.ts): A cannot tick B's repo, in A's workspace or in B's.
  const rr = await import('../src/db/release-repos.js');
  const tickInA = await rr.setReleaseRepos(1, defaultA, [B.repoId]);
  check("setReleaseRepos(A, A's workspace, B's repo) is refused (not a member)", tickInA != null && !tickInA.ok);
  check("setReleaseRepos(A, B's workspace) is not found", (await rr.setReleaseRepos(1, homeB, [])) == null);
  check("getReleaseRepos(A, B's workspace) reads nothing", (await rr.getReleaseRepos(1, homeB)).size === 0);
  const tickB = await rr.setReleaseRepos(2, homeB, [B.repoId]);
  check("setReleaseRepos(B, B's repo) ticks it (mutation check)", tickB?.ok === true && (await rr.getReleaseRepos(2, homeB)).has(B.repoId));
  const owedA = await rc.releaseTicketKeysOwed(1, homeB, B.repoId, settings);
  check("releaseTicketKeysOwed(A, B's workspace, B's repo) names no ticket", owedA.keys.length === 0);
  check("releaseRangeViews(A, B's repo) is empty", (await rr.releaseRangeViews(1, B.repoId)).length === 0);
  const viaB = await rc.getReleases(1, homeB);
  check("getReleases(A, B's workspace id) answers A's Default, never B's", viaB.workspaceId === defaultA);
  check("getReleases(A, B's workspace id) never lists B's repo", (viaB.check?.repos ?? []).every((r) => r.repoId !== B.repoId));
  const ownB = await rc.getReleases(2, homeB);
  check("getReleases(B) lists B's own repo (mutation check)", (ownB.check?.repos ?? []).some((r) => r.repoId === B.repoId));
  const input = await rc.loadReleaseCheckInput(1, homeB, [B.repoId], settings);
  check("loadReleaseCheckInput(A, B's repo id) reads no repo and no PR", input.repos.length === 0 && input.prs.length === 0);

  // A stored release of B (GET /api/releases/:id is id-addressed): A reads nothing.
  const rcw = await import('../src/releases/create.js');
  const [relB] = await db
    .insert(schema.releases)
    .values({ accountId: 2, workspaceId: homeB, createdAt: new Date(), releaseSuffix: '-rc', state: 'done' })
    .returning({ id: schema.releases.id })
    .execute();
  await db
    .insert(schema.releaseItems)
    .values({ accountId: 2, releaseId: relB!.id, repoId: B.repoId, versionTag: 'v1.0.0', sha: 'b'.repeat(40), releaseTagName: 'v1.0.0-rc', updatedAt: new Date() })
    .execute();
  check("getReleaseDetail(A, B's release id) reads nothing", (await rcw.getReleaseDetail(1, relB!.id)) == null);
  check("getReleaseDetail(B, B's release) reads it (mutation check)", (await rcw.getReleaseDetail(2, relB!.id))?.items.length === 1);
  // A's Confirm naming B's repo releases nothing: the repo is outside A's workspace scope.
  let refused = false;
  try {
    await rcw.createRelease(1, homeB, { repoIds: [B.repoId], snapshot: { repos: [], tickets: [] } });
  } catch (err) {
    refused = err instanceof rcw.ReleaseRequestError && err.code === 'NotReleasable';
  }
  check("createRelease(A, B's repo id) is refused before any read or write", refused);
  await db.delete(schema.releaseItems).where(eq(schema.releaseItems.releaseId, relB!.id)).execute();
  await db.delete(schema.releases).where(eq(schema.releases.id, relB!.id)).execute();

  await rr.setReleaseRepos(2, homeB, []);
  await rs.setReleaseSettings(1, defaultA, { releaseSuffix: null, hotfixSuffix: null });
  await rs.setReleaseSettings(2, homeB, { releaseSuffix: null, hotfixSuffix: null });
}

// LOCAL BRANCH REVIEWS (local-review/; migration 0209). GET /api/local-reviews/:id is id-addressed and the
// start maps owner/name to a repo: A reads none of B's runs or findings, and B's repository name is not A's.
{
  console.log('\nlocal_reviews + local_review_findings (review a local branch)');
  const lp = await import('../src/local-review/persist.js');
  const { resolveLocalRepo, LocalReviewRefusal } = await import('../src/local-review/run.js');
  const dc = { db, schema: schema as unknown as Record<string, any> };
  const row = (repoId: number, workspaceId: number) => ({
    repoId,
    workspaceId,
    kind: 'review' as const,
    branch: 'feat/iso',
    baseRef: 'main',
    baseSha: 'a'.repeat(40),
    headSha: 'b'.repeat(40),
    includeUncommitted: false,
    uncommittedChanges: false,
    subjects: ['iso'],
    providerChoice: null,
    effortChoice: null,
  });
  const a = await lp.claimLocalReview(dc, 1, row(A.repoId, defaultA));
  const b = await lp.claimLocalReview(dc, 2, row(B.repoId, defaultB));
  await lp.insertLocalFindings(dc, 2, [
    { localReviewId: b.id, half: 0, provider: 'claude', severity: 'warning', path: 'x.ts', line: 1, side: 'RIGHT', title: 't', body: 'b', suggestion: null, diffHunk: null, anchored: false, fileInDiff: true, priorFindingId: null, lens: null },
  ]);
  check("getLocalReview(A, B's id) is null", (await lp.getLocalReview(dc, 1, b.id)) === null);
  check("getLocalReview(B, B's id) is B's (mutation check)", (await lp.getLocalReview(dc, 2, b.id))?.id === b.id);
  check("listLocalReviews(A, B's repo, branch) is empty", (await lp.listLocalReviews(dc, 1, B.repoId, 'feat/iso')).length === 0);
  check("listLocalReviews(A, A's repo) is A's only", (await lp.listLocalReviews(dc, 1, A.repoId, null)).map((r) => r.id).join() === String(a.id));
  check("listLocalFindings(A, [B's run]) is empty", (await lp.listLocalFindings(dc, 1, [b.id])).length === 0);
  check("listLocalFindings(B, [B's run]) is B's (mutation check)", (await lp.listLocalFindings(dc, 2, [b.id])).length === 1);
  await lp.updateLocalReview(dc, 1, b.id, { summary: 'pwned' });
  check("updateLocalReview(A, B's id) changes nothing", (await lp.getLocalReview(dc, 2, b.id))?.summary == null);
  check("finishLocalReview(A, B's id) moves nothing", (await lp.finishLocalReview(dc, 1, b.id, 'cancelled')) === false);
  let refused = false;
  try {
    await resolveLocalRepo(dc, 1, 'orgB', 'repoB');
  } catch (err) {
    refused = err instanceof LocalReviewRefusal;
  }
  check("resolveLocalRepo(A, B's owner/name) is refused (not A's repository)", refused);
  await db.delete(schema.localReviewFindings).execute();
  await db.delete(schema.localReviews).execute();
}

// ── AI VENDOR SIGNALS (db/ai-signals.ts, sync/backfill-ai-signals.ts) ─────────────────────────
// `getPrAiSignals` takes ids (a report hands it the window's PR ids) and reads three tables with no
// account column of their own in the join path (`commits`) or with one (`ai_fixes`,
// `story_build_prs`); `aiSignalsFirstScanMs` takes repo ids; the backfill worklist takes a repo id
// and spends GitHub quota on what it returns.
//
// ⚠ SEEDED NON-VACUOUSLY: each account gets a scanned PR with its own vendor on the PR, on a commit
// and an AI Fix push, plus an unscanned PR for its worklist, so the own-tenant direction is
// asserted first and a reader that returned nothing would fail.
{
  const { getPrAiSignals, aiSignalsFirstScanMs } = await import('../src/db/ai-signals.js');
  const { aiSignalsBackfillWorklist } = await import('../src/sync/backfill-ai-signals.js');
  const seedAi = async (accountId: number, tag: string, repoId: number, vendor: string) => {
    const [scanned] = await db
      .insert(pullRequests)
      .values({
        githubNodeId: `PR_ai_iso_${tag}`,
        accountId,
        repoId,
        number: 7101,
        title: `AI ${tag}`,
        state: 'open',
        isDraft: false,
        openedAt: now,
        updatedAt: now,
        aiSignals: JSON.stringify([{ vendor, source: 'pr_author' }]),
        aiSignalsVersion: (await import('@pierre-review/shared')).AI_SIGNALS_VERSION,
        aiSignalsCheckedAt: now,
      })
      .returning()
      .execute();
    await db
      .insert(schema.commits)
      .values({ prId: scanned!.id, sha: `ai_iso_${tag}`, committedAt: now, aiSignals: JSON.stringify([{ vendor, source: 'commit_trailer' }]) })
      .execute();
    await db
      .insert(schema.aiFixes)
      .values({ accountId, repoId, prId: scanned!.id, baseSha: 'b', status: 'done', model: 'm', seed: 'review', pushedAt: now })
      .execute();
    const [unscanned] = await db
      .insert(pullRequests)
      .values({
        githubNodeId: `PR_ai_iso_new_${tag}`,
        accountId,
        repoId,
        number: 7102,
        title: `AI new ${tag}`,
        state: 'open',
        isDraft: false,
        openedAt: now,
        updatedAt: now,
      })
      .returning()
      .execute();
    return { scanned: scanned!.id, unscanned: unscanned!.id };
  };
  const aiA = await seedAi(1, 'A', A.repoId, 'claude');
  const aiB = await seedAi(2, 'B', B.repoId, 'devin');

  const ownA = await getPrAiSignals(1, [aiA.scanned]);
  check(
    'getPrAiSignals(A, [A’s PR]) reads A’s PR, commit and AI Fix push',
    JSON.stringify(ownA.get(aiA.scanned)?.signals.map((s) => `${s.vendor}:${s.source}`)) ===
      JSON.stringify(['claude:commit_trailer', 'claude:pr_author', 'ensemble:ensemble']),
  );
  const crossA = await getPrAiSignals(1, [aiA.scanned, aiB.scanned]);
  check('getPrAiSignals(A, [A’s, B’s]) answers for A’s PR only (IDOR blocked)', [...crossA.keys()].join() === String(aiA.scanned));
  check(
    'getPrAiSignals(A, …) carries no vendor of B’s',
    [...crossA.values()].every((v) => v.signals.every((s) => s.vendor !== 'devin')),
  );
  const ownB = await getPrAiSignals(2, [aiB.scanned, aiA.scanned]);
  check('getPrAiSignals(B, [B’s, A’s]) answers for B’s PR only (mutation check)', [...ownB.keys()].join() === String(aiB.scanned));

  check('aiSignalsFirstScanMs(A, [A’s repo]) finds A’s scan', (await aiSignalsFirstScanMs(1, [A.repoId])) != null);
  check('aiSignalsFirstScanMs(A, [B’s repo]) is null (IDOR blocked)', (await aiSignalsFirstScanMs(1, [B.repoId])) === null);

  check(
    'aiSignalsBackfillWorklist(B, B’s repo) lists B’s unscanned PR',
    (await aiSignalsBackfillWorklist(2, B.repoId)).some((r) => r.id === aiB.unscanned),
  );
  check(
    'aiSignalsBackfillWorklist(A, B’s repo) lists nothing (IDOR blocked)',
    (await aiSignalsBackfillWorklist(1, B.repoId)).length === 0,
  );
}

// ── THE AI ADOPTION REPORT (db/adoption-report.ts, db/human-review-coverage.ts) ───────────────────
// `buildAiAdoptionReport` takes a raw workspace id (resolved like `?workspace=`), reads merged PRs,
// their signals and approvals, and names PEOPLE. `humanApprovedPrIds` takes PR ids from its caller.
//
// ⚠ SEEDED NON-VACUOUSLY: each account gets a merged PR by its own person with its own vendor (A:
// Aider, B: Amp) and a person's approval, so the own-tenant direction is asserted first.
{
  const { buildAiAdoptionReport } = await import('../src/db/adoption-report.js');
  const { humanApprovedPrIds } = await import('../src/db/human-review-coverage.js');
  const { users } = schema;
  const { resolveActorLanes } = await import('../src/db/actor-lanes.js');
  const mergedAt = new Date(now.getTime() - 86_400_000);
  const seedReport = async (accountId: number, tag: string, repoId: number, vendor: string) => {
    const [person] = await db.insert(users).values({ githubLogin: `adopt-${tag}`, displayName: `Adoption Person ${tag}` }).returning().execute();
    const [reviewer] = await db.insert(users).values({ githubLogin: `adopt-rev-${tag}` }).returning().execute();
    const [pr] = await db
      .insert(pullRequests)
      .values({
        githubNodeId: `PR_adopt_iso_${tag}`,
        accountId,
        repoId,
        number: 7201,
        title: `Adoption ${tag}`,
        state: 'merged',
        isDraft: false,
        authorId: person!.id,
        openedAt: new Date(mergedAt.getTime() - 3_600_000),
        updatedAt: mergedAt,
        mergedAt,
        aiSignals: JSON.stringify([{ vendor, source: 'pr_body' }]),
        aiSignalsVersion: (await import('@pierre-review/shared')).AI_SIGNALS_VERSION,
        aiSignalsCheckedAt: now,
      })
      .returning()
      .execute();
    await db
      .insert(schema.reviews)
      .values({ githubNodeId: `RV_adopt_iso_${tag}`, prId: pr!.id, authorId: reviewer!.id, state: 'approved', submittedAt: new Date(mergedAt.getTime() - 60_000) })
      .execute();
    const [home] = await db
      .select({ ws: schema.workspaceRepos.workspaceId })
      .from(schema.workspaceRepos)
      .where(and(eq(schema.workspaceRepos.accountId, accountId), eq(schema.workspaceRepos.repoId, repoId)))
      .execute();
    return { prId: pr!.id, ws: home!.ws, mergedAtMs: mergedAt.getTime() };
  };
  const rA = await seedReport(1, 'A', A.repoId, 'aider');
  const rB = await seedReport(2, 'B', B.repoId, 'amp');
  // Every merged PR of both repos counts as scanned, so the per-tool figures are drawn (not withheld).
  await db
    .update(pullRequests)
    .set({ aiSignalsVersion: (await import('@pierre-review/shared')).AI_SIGNALS_VERSION })
    .where(inArray(pullRequests.repoId, [A.repoId, B.repoId]))
    .execute();
  const opts = { aiEnabled: false };
  const vendorsOf = (r: Awaited<ReturnType<typeof buildAiAdoptionReport>>) => [
    ...r.adoption.vendors.map((v) => v.vendor),
    ...r.people.vendors.map((v) => v.vendor),
  ];

  const ownA = await buildAiAdoptionReport(1, rA.ws, Date.now(), opts);
  check('buildAiAdoptionReport(A, A’s workspace) reads A’s merged PR and vendor', ownA.workspaceId === rA.ws && vendorsOf(ownA).includes('aider'));
  const crossA = await buildAiAdoptionReport(1, rB.ws, Date.now(), opts);
  check('buildAiAdoptionReport(A, B’s workspace) resolves to A’s Default (never B’s)', crossA.workspaceId !== rB.ws);
  check('buildAiAdoptionReport(A, B’s workspace) carries no vendor of B’s (IDOR blocked)', !vendorsOf(crossA).includes('amp'));
  const ownB = await buildAiAdoptionReport(2, rA.ws, Date.now(), opts);
  check('buildAiAdoptionReport(B, A’s workspace) carries nothing of A’s (mutation check)', ownB.workspaceId !== rA.ws && !vendorsOf(ownB).includes('aider'));

  const lanesA = await resolveActorLanes(1, { workspaceId: rA.ws, repoIds: [A.repoId] });
  const refs = [rA, rB].map((r) => ({ id: r.prId, mergedAtMs: r.mergedAtMs }));
  const approvedA = await humanApprovedPrIds(1, refs, lanesA);
  check('humanApprovedPrIds(A, [A’s, B’s]) finds A’s approval only (IDOR blocked)', approvedA.has(rA.prId) && !approvedA.has(rB.prId));
  const approvedB = await humanApprovedPrIds(2, refs, lanesA);
  check('humanApprovedPrIds(B, [A’s, B’s]) finds B’s approval only (mutation check)', approvedB.has(rB.prId) && !approvedB.has(rA.prId));
}

// ---- "Confirmed by hand" on a story check's criterion (db/criterion-confirmations.ts) ----
{
  const cc = await import('../src/db/criterion-confirmations.js');
  const runOf = async (accountId: number, ws: number) => {
    const [r] = await db
      .insert(schema.ticketReviews)
      .values({
        accountId,
        workspaceId: ws,
        ticketIdent: 'jira:iso#ISO-1',
        status: 'succeeded',
        model: 'iso',
        assessment: {
          alignment: 'partial' as never,
          summary: null,
          criteria: [{ ref: 'AC1', index: 0, text: 'Loads fast', status: 'unclear', explanation: null, deliveredBy: [], evidence: [], expectedIn: null }],
          missing: [],
          notRequested: [],
        },
      })
      .returning({ id: schema.ticketReviews.id })
      .execute();
    return r!.id;
  };
  const runA = await runOf(1, defaultA);
  const runB = await runOf(2, defaultB);
  const confB = await cc.confirmCriterion(2, runB, 'AC1');
  const bId = confB.kind === 'ok' ? confB.body.confirmations[0]!.id : -1;
  check('confirmCriterion(B, B’s run) stores B’s confirmation', bId > 0);
  check('confirmCriterion(A, B’s run) is not found (IDOR blocked)', (await cc.confirmCriterion(1, runB, 'AC1')).kind === 'not_found');
  check('listCriterionConfirmations(A, B’s run) is null (IDOR blocked)', (await cc.listCriterionConfirmations(1, runB)) === null);
  const listA = await cc.listCriterionConfirmations(1, runA);
  check('listCriterionConfirmations(A, A’s run) lists none of B’s', listA != null && listA.confirmations.every((c) => c.id !== bId));
  check('withdrawCriterionConfirmation(A, A’s run, B’s row) is null (IDOR blocked)', (await cc.withdrawCriterionConfirmation(1, runA, bId)) === null);
  check('withdrawCriterionConfirmation(A, B’s run, B’s row) is null (IDOR blocked)', (await cc.withdrawCriterionConfirmation(1, runB, bId)) === null);
  check('B’s confirmation survives A’s withdraw attempts', ((await cc.listCriterionConfirmations(2, runB))?.confirmations.length ?? 0) === 1);
}

console.log(`\nISOLATION: ${pass} passed, ${fail} failed`);
await closeDb();
process.exit(fail === 0 ? 0 : 1);
