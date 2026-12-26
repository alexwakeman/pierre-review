// Retention-sweep test on a THROWAWAY sqlite DB. Seeds an OLD PR (updatedAt beyond the
// window) and a RECENT PR, each with the FK-trickiest children (a review thread + a
// comment that FK BOTH the thread and the PR, plus an event), then asserts pruneOldData
// deletes the old PR's whole subtree (no FK violation) and leaves the recent one intact.
//
// DATABASE_URL is set BEFORE importing config/client (they open the connection + read env
// at module load), so every host module is pulled in via dynamic import inside beforeAll.
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DB_PATH = `${process.env.LIMN_TEST_RUN_DIR ?? '/tmp'}/pierre-retention-test.sqlite`;
process.env.DATABASE_URL = DB_PATH;
process.env.DISABLE_SCHEDULER = 'true';

/* eslint-disable @typescript-eslint/no-explicit-any */
let db: any;
let schema: any;
let closeDb: (() => void) | undefined;
let pruneOldData: (log: any, retentionDays?: number) => Promise<number>;
let eq: any;

const DAY = 24 * 60 * 60 * 1000;
const log = { info() {}, warn() {}, error() {} } as any;

async function seedPr(tag: string, updatedAt: Date): Promise<number> {
  const {
    accounts,
    repos,
    pullRequests,
    events,
    reviewThreads,
    reviewComments,
    ciStatusEvents,
  } = schema;
  // account 1 exists (migration 0008); one repo per PR keeps the seed simple.
  const [repo] = await db
    .insert(repos)
    .values({ accountId: 1, owner: `o_${tag}`, name: `r_${tag}`, githubNodeId: `R_${tag}` })
    .returning()
    .execute();
  const [pr] = await db
    .insert(pullRequests)
    .values({
      githubNodeId: `PR_${tag}`,
      accountId: 1,
      repoId: repo.id,
      number: 1,
      title: `pr ${tag}`,
      state: 'open',
      isDraft: false,
      openedAt: updatedAt,
      updatedAt,
    })
    .returning()
    .execute();
  await db
    .insert(events)
    .values({
      accountId: 1,
      repoId: repo.id,
      prId: pr.id,
      type: 'pr_opened',
      occurredAt: updatedAt,
      dedupeKey: `pr_opened:${tag}`,
    })
    .execute();
  const [thread] = await db
    .insert(reviewThreads)
    .values({
      githubNodeId: `RT_${tag}`,
      prId: pr.id,
      path: 'a.ts',
      isResolved: false,
      derivedState: 'untouched',
      createdAt: updatedAt,
    })
    .returning()
    .execute();
  await db
    .insert(reviewComments)
    .values({
      githubNodeId: `RC_${tag}`,
      threadId: thread.id,
      prId: pr.id,
      createdAt: updatedAt,
    })
    .execute();
  // REGRESSION: ci_status_events FKs pull_requests with ON DELETE no action, so a pruned
  // PR that ever recorded a CI transition used to FK-fail the sweep at the PR delete.
  await db
    .insert(ciStatusEvents)
    .values({
      accountId: 1,
      repoId: repo.id,
      prId: pr.id,
      headSha: `sha_${tag}`,
      status: 'failure',
      failingChecks: ['build'],
      observedAt: updatedAt,
    })
    .execute();
  // A Claude Review run, a finding and a chat message on it (migration 0073 / pg 0060): the chat
  // row FKs BOTH the run and the finding, so the sweep must delete it first.
  const [review] = await db
    .insert(schema.claudeReviews)
    .values({ accountId: 1, prId: pr.id, headSha: `sha_${tag}`, status: 'succeeded', model: 'claude-opus-5-6' })
    .returning()
    .execute();
  const [finding] = await db
    .insert(schema.claudeReviewFindings)
    .values({ reviewId: review.id, path: 'a.ts', severity: 'nit', title: 't', body: 'b' })
    .returning()
    .execute();
  await db
    .insert(schema.claudeReviewChatMessages)
    .values({ accountId: 1, reviewId: review.id, findingId: finding.id, role: 'user', content: 'q' })
    .execute();
  // A ticket review contribution card (migration 0086 / pg 0073): the sweep's deletePrSubtree must
  // take it with the PR (db/ticket-review-prune.ts).
  await db
    .insert(schema.ticketReviewPrCards)
    .values({
      accountId: 1,
      prId: pr.id,
      headSha: `sha_${tag}`,
      card: { summary: 's', interfaces: [], criteria: [], looseEnds: [], changedFiles: [] },
      source: 'prepass',
      model: 'claude-sonnet-5-6',
    })
    .execute();
  // A stored tracker ticket (migration 0088 / pg 0075): no FK, so deletePrSubtree must take it.
  const at = new Date();
  await db
    .insert(schema.trackerTickets)
    .values({
      accountId: 1,
      workspaceId: 1,
      prId: pr.id,
      provider: 'jira',
      issueKey: 'ENG-1',
      detectedFrom: 'title',
      detectOrder: 0,
      apiRoot: 'https://x.atlassian.net',
      url: 'https://x.atlassian.net/browse/ENG-1',
      state: 'ok',
      checkedAt: at,
      nextCheckAt: at,
    })
    .execute();
  return pr.id;
}

async function countFor(prId: number): Promise<{
  prs: number;
  events: number;
  threads: number;
  comments: number;
  ciEvents: number;
  chat: number;
  cards: number;
  tickets: number;
}> {
  const { pullRequests, events, reviewThreads, reviewComments, ciStatusEvents } = schema;
  const c = async (t: any, col: any) =>
    (await db.select().from(t).where(eq(col, prId)).execute()).length;
  return {
    prs: await c(pullRequests, pullRequests.id),
    events: await c(events, events.prId),
    threads: await c(reviewThreads, reviewThreads.prId),
    comments: await c(reviewComments, reviewComments.prId),
    ciEvents: await c(ciStatusEvents, ciStatusEvents.prId),
    chat: (
      await db
        .select()
        .from(schema.claudeReviewChatMessages)
        .innerJoin(schema.claudeReviews, eq(schema.claudeReviews.id, schema.claudeReviewChatMessages.reviewId))
        .where(eq(schema.claudeReviews.prId, prId))
        .execute()
    ).length,
    cards: await c(schema.ticketReviewPrCards, schema.ticketReviewPrCards.prId),
    tickets: await c(schema.trackerTickets, schema.trackerTickets.prId),
  };
}

let oldPrId = 0;
let recentPrId = 0;

beforeAll(async () => {
  for (const s of ['', '-shm', '-wal']) rmSync(DB_PATH + s, { force: true });
  const { runMigrations } = await import('./run-migrations.js');
  const client = await import('./client.js');
  db = client.db;
  schema = client.schema;
  closeDb = client.closeDb;
  ({ pruneOldData } = await import('./retention.js'));
  ({ eq } = await import('drizzle-orm'));
  await runMigrations();
  const now = Date.now();
  oldPrId = await seedPr('old', new Date(now - 200 * DAY)); // beyond a 180d window
  recentPrId = await seedPr('recent', new Date(now - 10 * DAY)); // well inside
});

afterAll(() => closeDb?.());

describe('pruneOldData', () => {
  it('prunes the old PR + its whole subtree, keeps the recent one', async () => {
    const before = { old: await countFor(oldPrId), recent: await countFor(recentPrId) };
    expect(before.old).toEqual({ prs: 1, events: 1, threads: 1, comments: 1, ciEvents: 1, chat: 1, cards: 1, tickets: 1 });

    const pruned = await pruneOldData(log, 180);
    expect(pruned).toBe(1);

    // Old PR + every child gone (FK-safe; no throw).
    expect(await countFor(oldPrId)).toEqual({
      prs: 0,
      events: 0,
      threads: 0,
      comments: 0,
      ciEvents: 0,
      chat: 0,
      cards: 0,
      tickets: 0,
    });
    // Recent PR fully intact.
    expect(await countFor(recentPrId)).toEqual({
      prs: 1,
      events: 1,
      threads: 1,
      comments: 1,
      ciEvents: 1,
      chat: 1,
      cards: 1,
      tickets: 1,
    });
  });

  it('is a no-op when retention is disabled (0)', async () => {
    expect(await pruneOldData(log, 0)).toBe(0);
    expect((await countFor(recentPrId)).prs).toBe(1);
  });
});
