// AUTO FIX (coding/ai-fix/auto-fix.ts) over the REAL core client and migrations. What this pins:
//   1. ⚠ THE AUTHOR GATE — only the reader's OWN PR (author login = account login, any case) gets an
//      auto fix; anyone else's gets nothing, and nothing is recorded;
//   2. the skips, each with its reason: nothing to fix, a moved head, a fix in flight, a finished fix
//      waiting unpushed on this head, the 3-per-24h cap, and a re-try of items the last auto fix at
//      this head already reported as not addressed;
//   3. a start passes the review's model and `trigger: 'auto'`, and records the outcome for the
//      Claude Review tab (owner-scoped);
//   3½. ⚠ THE WORKSPACE SWITCH (`workspaces.auto_fix_enabled`): OFF by default (0084); switched
//      off, an own PR is skipped with 'off' before the seed is even loaded; the workspace's
//      "Always include" sections (`auto_fix_settings`) select the seed and reach the start;
//   4. ⚠ TICKET ITEMS: the auto path never asks for them; a MANUAL seed (`withTicketItems`) gets the
//      ticket review's items THIS PR owns, from each ticket's latest run only.
//
//   pnpm --filter @pierre-review/backend test ai-fix/auto-fix
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUTO_FIX_DEFAULT_INCLUDE, type AiFixReviewItem } from '@pierre-review/shared';
import type { AgentContext } from '../../review/agent-context.js';

const DB_PATH = `${process.env.LIMN_TEST_RUN_DIR ?? '/tmp'}/pierre-auto-fix-db.sqlite`;
process.env.DATABASE_URL = DB_PATH;
process.env.DISABLE_SCHEDULER = 'true';

/* eslint-disable @typescript-eslint/no-explicit-any */
let db: any;
let schema: any;
let closeDb: (() => Promise<void> | void) | undefined;
let mod: typeof import('./auto-fix.js');
let ctx: AgentContext;
let repoId = 0;
let viewerId = 0;
let aliceId = 0;
let n = 1;
const HOUR = 3_600_000;
const NOW = Date.now();

const item = (ref: string, title: string, over: Partial<AiFixReviewItem> = {}): AiFixReviewItem => ({
  ref,
  kind: 'finding',
  title,
  path: 'src/a.ts',
  line: 1,
  findingId: null,
  threadId: null,
  ticketIndex: null,
  included: true,
  ...over,
});

async function seedPr(authorId: number, headSha = 'h1'): Promise<number> {
  const [row] = await db
    .insert(schema.pullRequests)
    .values({
      githubNodeId: `PR_af_${n}`,
      accountId: 1,
      repoId,
      number: n++,
      title: 't',
      state: 'open',
      isDraft: false,
      authorId,
      headSha,
      openedAt: new Date(NOW - 10 * HOUR),
      updatedAt: new Date(NOW - 10 * HOUR),
    })
    .returning()
    .execute();
  return row.id;
}

async function fix(
  prId: number,
  over: {
    status?: string;
    baseSha?: string;
    patch?: string | null;
    pushedAt?: Date | null;
    trigger?: string;
    createdAt?: number;
    reviewItems?: AiFixReviewItem[];
    unaddressed?: string[];
  } = {},
): Promise<void> {
  await db
    .insert(schema.aiFixes)
    .values({
      accountId: 1,
      repoId,
      prId,
      baseSha: over.baseSha ?? 'h1',
      status: over.status ?? 'succeeded',
      model: 'claude-opus-5-6',
      seed: 'review',
      patch: over.patch === undefined ? 'diff --git a b' : over.patch,
      pushedAt: over.pushedAt ?? null,
      trigger: over.trigger ?? 'auto',
      createdAt: new Date(over.createdAt ?? NOW - HOUR),
      reviewItems: over.reviewItems ? JSON.stringify(over.reviewItems) : null,
      changeReport: over.unaddressed
        ? JSON.stringify({
            changes: [],
            unaddressed: over.unaddressed.map((ref) => ({ ref, reason: 'no' })),
            notReported: [],
          })
        : null,
    })
    .execute();
}

// The fakes: what the review would seed, and what the fixer was asked to do.
let seed: { headSha: string; model: string; items: AiFixReviewItem[]; trigger?: 'manual' | 'auto' } | null;
let running = false;
let started: any[];
let startAnswer: any;
const loadInputs: any[] = [];
const deps = () => ({
  loadReviewSeed: (async (_ctx: unknown, input: any) => {
    loadInputs.push(input);
    return seed
      ? {
          review: { headSha: seed.headSha, model: seed.model, trigger: seed.trigger ?? 'auto' } as any,
          seed: { items: seed.items, sentRefs: seed.items.filter((i) => i.included).map((i) => i.ref), text: 'x' },
        }
      : null;
  }) as any,
  isFixRunning: () => running,
  startReviewFix: (async (_ctx: unknown, input: any) => {
    started.push(input);
    return startAnswer;
  }) as any,
});
const go = (prId: number, reviewId = 900 + prId) =>
  mod.maybeStartAutoFix(ctx, { accountId: 1, prId, reviewId }, deps(), NOW);

beforeAll(async () => {
  for (const s of ['', '-shm', '-wal']) rmSync(DB_PATH + s, { force: true });
  const { runMigrations } = await import('../../db/run-migrations.js');
  const client = await import('../../db/client.js');
  db = client.db;
  schema = client.schema;
  closeDb = client.closeDb;
  await runMigrations();
  mod = await import('./auto-fix.js');
  ctx = {
    db,
    schema,
    log: { info: () => {}, warn: () => {}, error: () => {} },
  } as any as AgentContext;
  await db
    .insert(schema.accounts)
    .values({ id: 1, githubUserId: 'U_me', githubLogin: 'Viewer-Me', isLocal: true })
    .onConflictDoUpdate({ target: schema.accounts.id, set: { githubLogin: 'Viewer-Me' } })
    .execute();
  const user = async (login: string): Promise<number> =>
    (
      await db
        .insert(schema.users)
        .values({ githubLogin: login, githubNodeId: `U_${login}` })
        .returning()
        .execute()
    )[0].id;
  viewerId = await user('viewer-me');
  aliceId = await user('alice-dev');
  const [repo] = await db
    .insert(schema.repos)
    .values({ accountId: 1, owner: 'acme', name: 'api', githubNodeId: 'R_af', createdAt: new Date(NOW - 99 * HOUR) })
    .returning()
    .execute();
  repoId = repo.id;
  // Auto AI Fix is OFF by default (0084): the gate tests below run in a workspace switched on.
  const q = await import('../../db/queries.js');
  const wsOn = await q.ensureDefaultWorkspace(1);
  await db.insert(schema.workspaceRepos).values({ accountId: 1, workspaceId: wsOn, repoId }).execute();
  const { eq } = await import('drizzle-orm');
  await db.update(schema.workspaces).set({ autoFixEnabled: true }).where(eq(schema.workspaces.id, wsOn)).execute();
});

afterAll(async () => {
  await closeDb?.();
  for (const s of ['', '-shm', '-wal']) rmSync(DB_PATH + s, { force: true });
});

beforeEach(() => {
  seed = { headSha: 'h1', model: 'claude-sonnet-5-6', items: [item('F1', 'Null deref')] };
  running = false;
  started = [];
  startAnswer = { status: 'queued', fixId: 77 };
});

describe('maybeStartAutoFix — the author gate', () => {
  it('⚠ own PR (login compared case-insensitively) → a review-seeded fix, model from the review, trigger auto', async () => {
    const prId = await seedPr(viewerId);
    const r = await go(prId, 501);
    expect(r).toEqual({ reviewId: 501, status: 'started', fixId: 77 });
    expect(started).toEqual([
      {
        accountId: 1,
        prId,
        reviewId: 501,
        model: 'claude-sonnet-5-6',
        trigger: 'auto',
        // The workspace's "Always include" sections — the defaults here (style bots off).
        include: AUTO_FIX_DEFAULT_INCLUDE,
        // Every slot busy ⇒ it waits in THE FIX START QUEUE instead of a refusal.
        queueIfBusy: true,
        // The vendor, resolved ONCE with the model (none stored ⇒ the default provider).
        provider: (await import('../../ai/provider-setting.js')).activeProviderId(),
      },
    ]);
  });

  it('⚠ someone else’s PR → no fix, nothing recorded', async () => {
    const prId = await seedPr(aliceId);
    expect(await go(prId, 502)).toEqual({ status: 'not_own' });
    expect(started).toEqual([]);
  });

  it('⚠ NO AI Fix profile stored ⇒ the review\'s model, as before; ONE stored ⇒ the profile\'s model', async () => {
    const rp = await import('../../ai/run-profile.js');
    rp.setStoredAiRunProfiles({ review: { claude: { model: 'claude-opus-5-6' } } });
    try {
      // A review block alone changes nothing for the fix: it still inherits the review's depth.
      await go(await seedPr(viewerId));
      expect(started[0].model).toBe('claude-sonnet-5-6');
      started = [];
      rp.setStoredAiRunProfiles({ fix: { provider: 'claude', model: 'claude-opus-5-6' } });
      await go(await seedPr(viewerId));
      expect(started[0].model).toBe('claude-opus-5-6');
    } finally {
      rp.setStoredAiRunProfiles(null);
    }
  });

  it('⚠ the Fix profile is resolved ONCE: the vendor the gate asked about travels WITH its model to the start', async () => {
    const rp = await import('../../ai/run-profile.js');
    const llm = (ctx as any).llm;
    rp.setStoredAiRunProfiles({ fix: { provider: 'codex', model: 'gpt-6.1-terra' } });
    try {
      // Codex signed in: Codex at the stored model's depth (Terra = the standard depth).
      (ctx as any).llm = { detectAuth: () => ({ status: 'ok' }), detectProviderAuth: () => ({ status: 'ok' }) };
      await go(await seedPr(viewerId));
      expect(started[0]).toMatchObject({ provider: 'codex', model: 'claude-sonnet-5-6' });
      started = [];
      // Codex signed out: the other vendor at ITS usual model (AI Fix's default), not the stored depth.
      (ctx as any).llm = {
        detectAuth: () => ({ status: 'ok' }),
        detectProviderAuth: (p: string) => (p === 'codex' ? { status: 'none', message: 'no' } : { status: 'ok' }),
      };
      await go(await seedPr(viewerId));
      expect(started[0]).toMatchObject({ provider: 'claude', model: 'claude-opus-5-6' });
    } finally {
      (ctx as any).llm = llm;
      rp.setStoredAiRunProfiles(null);
    }
  });

  it('a retired review model falls back to the fixer’s default', async () => {
    seed!.model = 'claude-opus-4-1';
    await go(await seedPr(viewerId));
    expect(started[0].model).toBe('claude-opus-5-6');
  });
});

describe('maybeStartAutoFix — the spend budget, on Codex (docs/CODEX-PLAN.md Phase 3)', () => {
  it('⚠ Codex over its share of the ChatGPT window ⇒ skipped "over_budget", the seed never loaded and no fix started', async () => {
    const { budgetWindowStart, decideAiBudget, resolveAiBudgetSettings } = await import('@pierre-review/shared');
    // Limn is ALL of a week window reading 6% — over a 5% share (the token-weighted fold).
    const reading = {
      week: { utilization: 6, resetsAtMs: NOW + 3 * 24 * HOUR, observedAtMs: NOW },
      fiveHour: { utilization: 1, resetsAtMs: NOW + 2 * HOUR, observedAtMs: NOW },
      subscriptionType: 'plus',
    };
    const asked: string[] = [];
    const gated = {
      ...ctx,
      aiBudget: {
        allowAutomaticRun: async (_accountId: number, what: string) => {
          asked.push(what);
          const status = decideAiBudget({
            settings: resolveAiBudgetSettings({ enabled: true, weekSharePct: 5 }),
            route: 'login',
            reading,
            ledger: [{ atMs: NOW - HOUR, usd: 0, inputTokens: 1000, outputTokens: 0 }],
            costs: { reviewMeanUsd: null, diagramMeanUsd: null, autoDiagrams: false },
            nowMs: NOW,
            provider: 'codex',
            accountTokens: {
              week: { tokens: 1000, ...budgetWindowStart(reading, NOW, 'week'), toMs: NOW },
              fiveHour: { tokens: 1000, ...budgetWindowStart(reading, NOW, 'five_hour'), toMs: NOW },
            },
          } as any);
          return !status.overBudget;
        },
      },
    } as any as AgentContext;
    const prId = await seedPr(viewerId);
    const r = await mod.maybeStartAutoFix(gated, { accountId: 1, prId, reviewId: 777 }, deps(), NOW);
    expect(r).toEqual({ reviewId: 777, status: 'skipped', reason: 'over_budget' });
    expect(asked).toEqual(['auto fix']);
    expect(loadInputs.filter((i) => i.reviewId === 777)).toEqual([]);
    expect(started).toEqual([]);
  });
});

describe('maybeStartAutoFix — the workspace switch', () => {
  it('⚠ default OFF for a new workspace; switched off ⇒ skipped "off", seed never loaded; back on ⇒ starts', async () => {
    const q = await import('../../db/queries.js');
    const wsId = await q.ensureDefaultWorkspace(1);
    const [r] = await db
      .insert(schema.repos)
      .values({ accountId: 1, owner: 'acme', name: 'web', githubNodeId: 'R_af_ws', createdAt: new Date(NOW - 99 * HOUR) })
      .returning()
      .execute();
    await db
      .insert(schema.workspaceRepos)
      .values({ accountId: 1, workspaceId: wsId, repoId: r.id })
      .onConflictDoNothing()
      .execute();
    const prId = (
      await db
        .insert(schema.pullRequests)
        .values({
          githubNodeId: `PR_af_ws_${n}`,
          accountId: 1,
          repoId: r.id,
          number: n++,
          title: 't',
          state: 'open',
          isDraft: false,
          authorId: viewerId,
          headSha: 'h1',
          openedAt: new Date(NOW - 10 * HOUR),
          updatedAt: new Date(NOW - 10 * HOUR),
        })
        .returning()
        .execute()
    )[0].id;
    const ws = schema.workspaces;
    const { eq } = await import('drizzle-orm');
    const [row] = await db.select({ on: ws.autoFixEnabled }).from(ws).where(eq(ws.id, wsId)).execute();
    expect(row.on).toBe(true); // switched on in beforeAll
    const fresh = await q.createWorkspace(1, 'fresh-ws');
    const [freshRow] = await db.select({ on: ws.autoFixEnabled }).from(ws).where(eq(ws.id, fresh.id)).execute();
    expect(freshRow.on).toBe(false); // a new workspace starts OFF (0084)

    await db.update(ws).set({ autoFixEnabled: false }).where(eq(ws.id, wsId)).execute();
    const before = loadInputs.length;
    expect(await go(prId, 520)).toEqual({ reviewId: 520, status: 'skipped', reason: 'off' });
    expect(loadInputs.length).toBe(before);
    expect(started).toEqual([]);

    await db.update(ws).set({ autoFixEnabled: true }).where(eq(ws.id, wsId)).execute();
    expect(await go(prId, 521)).toEqual({ reviewId: 521, status: 'started', fixId: 77 });
  });
});

describe('maybeStartAutoFix — the workspace’s "Always include" sections', () => {
  it('⚠ the stored sections select the seed and reach the start (overrides over the defaults)', async () => {
    const { eq } = await import('drizzle-orm');
    const prId = await seedPr(viewerId);
    const wsRow = (await db.select({ ws: schema.workspaceRepos.workspaceId }).from(schema.workspaceRepos).where(eq(schema.workspaceRepos.repoId, repoId)).execute())[0];
    await db
      .update(schema.workspaces)
      .set({ autoFixSettings: { include: { styleBots: true, untouchedThreads: false } } })
      .where(eq(schema.workspaces.id, wsRow.ws))
      .execute();
    loadInputs.length = 0;
    try {
      await go(prId, 530);
      const want = { ...AUTO_FIX_DEFAULT_INCLUDE, styleBots: true, untouchedThreads: false };
      expect(loadInputs[0].selection).toEqual({ kind: 'sections', include: want });
      expect(started[0].include).toEqual(want);
    } finally {
      await db.update(schema.workspaces).set({ autoFixSettings: null }).where(eq(schema.workspaces.id, wsRow.ws)).execute();
    }
  });
});

describe('maybeStartAutoFix — the skips', () => {
  it('⚠ a review a person started never starts an auto fix (nothing recorded, nothing pushed later)', async () => {
    seed!.trigger = 'manual';
    const prId = await seedPr(viewerId);
    expect(await go(prId, 509)).toEqual({ status: 'not_auto' });
    expect(started).toEqual([]);
  });

  it('nothing to fix', async () => {
    seed!.items = [];
    const prId = await seedPr(viewerId);
    expect(await go(prId, 510)).toEqual({ reviewId: 510, status: 'skipped', reason: 'nothing_to_fix' });
    expect(started).toEqual([]);
  });

  it('the PR moved on after the review', async () => {
    const prId = await seedPr(viewerId, 'h2');
    expect(await go(prId)).toMatchObject({ status: 'skipped', reason: 'head_moved' });
  });

  it('a fix (auto or manual) is queued or running', async () => {
    running = true;
    expect(await go(await seedPr(viewerId))).toMatchObject({ reason: 'fix_in_progress' });
    expect(started).toEqual([]);
  });

  it('⚠ a person’s open PLAN (plan mode) counts as a fix in progress; a discarded or approved one does not', async () => {
    const { eq } = await import('drizzle-orm');
    const prId = await seedPr(viewerId);
    await fix(prId, { status: 'planned', trigger: 'manual', patch: null });
    const setPlan = (planStatus: string, status: string) =>
      db.update(schema.aiFixes).set({ planStatus, status }).where(eq(schema.aiFixes.prId, prId)).execute();
    for (const ps of ['planning', 'plan_ready']) {
      await setPlan(ps, 'planned');
      expect(await go(prId)).toMatchObject({ reason: 'fix_in_progress' });
    }
    await setPlan('discarded', 'cancelled');
    expect(await go(prId)).toMatchObject({ status: 'started' });
    // ⚠ AN AUTO FIX NEVER PLANS: the one entry it calls carries no plan option at all.
    expect(Object.keys(started[0] ?? {}).sort()).toEqual(['accountId', 'include', 'model', 'prId', 'provider', 'queueIfBusy', 'reviewId', 'trigger']);
  });

  it('a finished fix waits unpushed on this head — but not a pushed, empty or older-head one', async () => {
    const waiting = await seedPr(viewerId);
    await fix(waiting, { trigger: 'manual' });
    expect(await go(waiting)).toMatchObject({ reason: 'fix_waiting' });

    const pushed = await seedPr(viewerId);
    await fix(pushed, { pushedAt: new Date(NOW - HOUR) });
    const empty = await seedPr(viewerId);
    await fix(empty, { patch: '' });
    const older = await seedPr(viewerId);
    await fix(older, { baseSha: 'h0' });
    const failed = await seedPr(viewerId);
    await fix(failed, { status: 'failed' });
    for (const prId of [pushed, empty, older, failed]) {
      expect(await go(prId)).toMatchObject({ status: 'started' });
    }
  });

  it('⚠ a lagging sync does not hide a waiting fix: the reviewed head and the live head count', async () => {
    // Synced head not known yet; the fix sits on the head the review ran on.
    const unsynced = await seedPr(viewerId, null as unknown as string);
    await fix(unsynced, { baseSha: 'h1', trigger: 'manual' });
    expect(await go(unsynced)).toMatchObject({ reason: 'fix_waiting' });

    // Synced = reviewed = h1, but the fix was built on the LIVE head h2 the sync has not seen.
    const lagging = await seedPr(viewerId);
    await fix(lagging, { baseSha: 'h2', trigger: 'manual' });
    const asked: number[] = [];
    const withLive = {
      ...deps(),
      liveHeadSha: async (_c: unknown, _a: number, prId: number) => {
        asked.push(prId);
        return 'h2';
      },
    };
    expect(await mod.maybeStartAutoFix(ctx, { accountId: 1, prId: lagging, reviewId: 1 }, withLive, NOW))
      .toMatchObject({ reason: 'fix_waiting' });
    expect(asked).toEqual([lagging]);
    expect(started).toEqual([]);

    // No unpushed fix at all ⇒ GitHub is not asked.
    const clean = await seedPr(viewerId);
    asked.length = 0;
    expect(await mod.maybeStartAutoFix(ctx, { accountId: 1, prId: clean, reviewId: 2 }, withLive, NOW))
      .toMatchObject({ status: 'started' });
    expect(asked).toEqual([]);
  });

  it('⚠ at most 3 auto fixes per PR in a rolling 24 hours (manual fixes do not count)', async () => {
    const prId = await seedPr(viewerId);
    for (let i = 0; i < 3; i++) await fix(prId, { baseSha: `old${i}`, createdAt: NOW - (i + 1) * HOUR });
    await fix(prId, { baseSha: 'm', trigger: 'manual', createdAt: NOW - HOUR });
    expect(await go(prId)).toMatchObject({ reason: 'cap' });

    const aged = await seedPr(viewerId);
    await fix(aged, { baseSha: 'o1', createdAt: NOW - 25 * HOUR });
    await fix(aged, { baseSha: 'o2', createdAt: NOW - 2 * HOUR });
    await fix(aged, { baseSha: 'o3', createdAt: NOW - HOUR });
    expect(await go(aged)).toMatchObject({ status: 'started' });
  });

  it('⚠ the last auto fix at this head already said "not addressed" to every item → no retry', async () => {
    const prId = await seedPr(viewerId);
    // That fix changed nothing (an empty patch is not "waiting") and refused both items, under its
    // own refs; this review numbers them differently.
    await fix(prId, {
      patch: '',
      reviewItems: [item('F3', 'Null  deref'), item('T1', 'Rename', { kind: 'thread', threadId: 9, path: 'b.ts' })],
      unaddressed: ['F3', 'T1'],
    });
    seed!.items = [
      item('F1', 'null deref'),
      item('T2', 'Rename', { kind: 'thread', threadId: 9, path: 'b.ts' }),
    ];
    expect(await go(prId)).toMatchObject({ reason: 'already_tried' });

    // One NEW item ⇒ worth a try.
    seed!.items.push(item('F2', 'Missing await'));
    expect(await go(prId)).toMatchObject({ status: 'started' });
  });

  it('a refusal from the fixer is returned, never thrown', async () => {
    startAnswer = { status: 'already_running' };
    expect(await go(await seedPr(viewerId))).toMatchObject({ reason: 'fix_in_progress' });
  });

  it('⚠ THE FAULTS each get their own reason (no catch-all "could not start")', async () => {
    const cases: Array<[any, string]> = [
      [{ status: 'no_auth', message: 'not signed in' }, 'no_ai_login'],
      [{ status: 'review_unavailable' }, 'review_unavailable'],
      [{ status: 'not_found' }, 'pr_unavailable'],
      [{ status: 'no_head' }, 'pr_unavailable'],
      [{ status: 'no_instruction' }, 'error'],
    ];
    for (const [answer, reason] of cases) {
      startAnswer = answer;
      expect(await go(await seedPr(viewerId))).toMatchObject({ status: 'skipped', reason });
    }
  });

  it('the review cannot be read ⇒ review_unavailable; a throw ⇒ error (the message to the log only)', async () => {
    seed = null;
    expect(await go(await seedPr(viewerId))).toMatchObject({ status: 'skipped', reason: 'review_unavailable' });
    seed = { headSha: 'h1', model: 'claude-sonnet-5-6', items: [item('F1', 'Null deref')] };
    const warned: string[] = [];
    const loud = { ...ctx, log: { ...ctx.log, warn: (m: string) => warned.push(m) } } as any;
    const throwing = { ...deps(), startReviewFix: (async () => { throw new Error('boom at 0xdead'); }) as any };
    const r = await mod.maybeStartAutoFix(loud, { accountId: 1, prId: await seedPr(viewerId), reviewId: 4242 }, throwing, NOW);
    expect(r).toEqual({ reviewId: 4242, status: 'skipped', reason: 'error' });
    expect(warned.some((m) => m.includes('boom at 0xdead'))).toBe(true);
  });
});

describe('ticket items in the review seed', () => {
  it('⚠ the auto path never asks for ticket items', async () => {
    loadInputs.length = 0;
    await go(await seedPr(viewerId));
    expect(loadInputs.length).toBeGreaterThan(0);
    for (const input of loadInputs) expect(input.withTicketItems).toBeFalsy();
  });

  it('a MANUAL seed adds the items this PR owns, from the latest run of each ticket only', async () => {
    const { loadReviewSeed } = await import('./manager.js');
    const prId = await seedPr(viewerId);
    const other = await seedPr(viewerId);
    const [rv] = await db
      .insert(schema.claudeReviews)
      .values({ accountId: 1, prId, headSha: 'h1', status: 'succeeded', model: 'claude-opus-5-6', summary: 's' })
      .returning()
      .execute();
    const run = async (createdAt: number): Promise<number> =>
      (
        await db
          .insert(schema.ticketReviews)
          .values({
            accountId: 1, workspaceId: 1, ticketIdent: 'jira:https://x#ENG-1', ticketKey: 'ENG-1', ticketTitle: 'Export',
            status: 'succeeded', model: 'claude-opus-5-6', createdAt: new Date(createdAt),
          })
          .returning()
          .execute()
      )[0].id as number;
    const item = async (runId: number, ref: string, title: string, ownerPrId: number): Promise<void> => {
      await db
        .insert(schema.ticketReviewItems)
        .values({ ticketReviewId: runId, accountId: 1, ref, status: 'not_met', title, body: 'why', ownerPrId, createdAt: new Date(NOW) })
        .execute();
    };
    const old = await run(NOW - 2 * HOUR);
    await item(old, 'AC9', 'Superseded', prId);
    const latest = await run(NOW - HOUR);
    for (const id of [old, latest]) {
      await db
        .insert(schema.ticketReviewMembers)
        .values({ ticketReviewId: id, accountId: 1, prId, repoId, headSha: 'h1', prState: 'open', checkedOut: true })
        .execute();
    }
    await item(latest, 'AC2', 'Escapes commas', prId);
    await item(latest, 'M1', 'Belongs to the other PR', other);

    const manual = await loadReviewSeed(ctx, { accountId: 1, prId, reviewId: rv.id, withTicketItems: true });
    expect(manual?.seed.items.map((i) => `${i.ref}:${i.title}`)).toEqual(['S1-AC2:Escapes commas']);
    const auto = await loadReviewSeed(ctx, { accountId: 1, prId, reviewId: rv.id });
    expect(auto?.seed.items).toEqual([]);
    // Another account sees none of it.
    expect(await loadReviewSeed(ctx, { accountId: 2, prId, reviewId: rv.id, withTicketItems: true })).toBeNull();
  });
});

describe('maybeStartAutoFix — the sandbox (AI Fix runs only as a sandboxed session)', () => {
  const withSandbox = (answer: any) => ({ ...deps(), sandbox: async () => answer });

  it('⚠ no container runtime ⇒ skipped "no_sandbox" before the seed; nothing started', async () => {
    const prId = await seedPr(viewerId);
    const reviewId = 990 + prId;
    const before = loadInputs.length;
    const r = await mod.maybeStartAutoFix(ctx, { accountId: 1, prId, reviewId }, withSandbox({ ok: false, reason: 'no_runtime', message: 'x' }), NOW);
    expect(r).toEqual({ reviewId, status: 'skipped', reason: 'no_sandbox' });
    expect(loadInputs.length).toBe(before);
    expect(started).toEqual([]);
  });

  it('a busy machine ⇒ the start WAITS IN LINE ("sandbox_busy" while it waits); busy because THIS PR’s fix holds a session ⇒ "fix_in_progress"', async () => {
    const busy = withSandbox({ ok: false, reason: 'busy', message: 'x' });
    const prId = await seedPr(viewerId);
    startAnswer = { status: 'waiting', position: 2 };
    expect(await mod.maybeStartAutoFix(ctx, { accountId: 1, prId, reviewId: 1 }, busy, NOW)).toMatchObject({ reason: 'sandbox_busy' });
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ queueIfBusy: true });
    running = true;
    expect(await mod.maybeStartAutoFix(ctx, { accountId: 1, prId, reviewId: 2 }, busy, NOW)).toMatchObject({ reason: 'fix_in_progress' });
    expect(started).toHaveLength(1);
  });

  it('the start’s own answer decides when the pre-check passed but the start lost a race', async () => {
    const ready = withSandbox({ ok: true });
    const cases: Array<[any, string]> = [
      [{ status: 'no_runtime', message: 'gone' }, 'no_sandbox'],
      [{ status: 'too_many', message: 'two open' }, 'sandbox_busy'],
      [{ status: 'build_busy' }, 'sandbox_busy'],
      [{ status: 'over_budget' }, 'over_budget'],
    ];
    for (const [answer, reason] of cases) {
      startAnswer = answer;
      const prId = await seedPr(viewerId);
      expect(await mod.maybeStartAutoFix(ctx, { accountId: 1, prId, reviewId: 3000 + prId }, ready, NOW)).toMatchObject({ status: 'skipped', reason });
    }
    expect(started).toHaveLength(cases.length);
  });

  it('a ready sandbox ⇒ the fix starts as before', async () => {
    const prId = await seedPr(viewerId);
    expect(await mod.maybeStartAutoFix(ctx, { accountId: 1, prId, reviewId: 4000 + prId }, withSandbox({ ok: true }), NOW)).toMatchObject({ status: 'started', fixId: 77 });
    expect(started[0]).toMatchObject({ trigger: 'auto' });
  });
});

describe('maybeStartAutoFix — THE CI-ONLY SOURCE (the auto fix queue, no AI review of the head)', () => {
  it('reviewId null ⇒ the CI review’s causes at the head, a CI-only start (sourceReviewId null), nothing kept per review', async () => {
    const prId = await seedPr(viewerId);
    const startFix: any[] = [];
    const r = await mod.maybeStartAutoFix(
      ctx,
      { accountId: 1, prId, reviewId: null },
      {
        ...deps(),
        loadCiOnlySeed: (async () => ({ items: [item('C1', 'tests fail', { kind: 'ci_failure' as any })], sentRefs: ['C1'], text: 'x' })) as any,
        startFix: (async (_c: unknown, input: any) => {
          startFix.push(input);
          return { status: 'queued', fixId: 88 };
        }) as any,
      },
      NOW,
    );
    expect(r).toMatchObject({ status: 'started', fixId: 88 });
    expect(startFix).toHaveLength(1);
    expect(startFix[0]).toMatchObject({ prId, seed: 'review', sourceReviewId: null, trigger: 'auto' });
    expect(started).toEqual([]);
    // An empty CI seed is nothing to fix.
    const prId2 = await seedPr(viewerId);
    const r2 = await mod.maybeStartAutoFix(ctx, { accountId: 1, prId: prId2, reviewId: null }, { ...deps(), loadCiOnlySeed: (async () => ({ items: [], sentRefs: [], text: '' })) as any }, NOW);
    expect(r2).toMatchObject({ status: 'skipped', reason: 'nothing_to_fix' });
  });
});
