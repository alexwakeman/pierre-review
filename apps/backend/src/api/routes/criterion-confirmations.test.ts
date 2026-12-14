// "Confirmed by hand" routes (api/routes/criterion-confirmations.ts) on a THROWAWAY sqlite DB. Pinned:
// another account's run is a 404 on every route (and its rows are never listed or withdrawn); only a
// "Can't tell" criterion of a succeeded run can be confirmed (409 otherwise); the words come from the stored
// run, never the request; confirming twice keeps the first statement; a later run that REWORDS the criterion
// no longer matches through the shared fold, one that only RENUMBERS it still does; withdraw deletes; the
// table is erased and exported.
//
// DATABASE_URL is set BEFORE the client is imported, and every value import is dynamic.
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { foldCriterionConfirmations, type TicketAssessment, type TicketCriterion } from '@pierre-review/shared';

const DB_PATH = `${process.env.LIMN_TEST_RUN_DIR ?? '/tmp'}/limn-criterion-confirmations-test.sqlite`;
process.env.DATABASE_URL = DB_PATH;
process.env.DISABLE_SCHEDULER = 'true';

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: FastifyInstance;
let closeDb: (() => Promise<void>) | undefined;
let client: any;
let ownWs = 0;
let ownRun = 0;
let foreignRun = 0;
const IDENT = 'jira:acme#LEDG-12';

const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) => {
  const res = await app.inject({ method, url, ...(payload !== undefined ? { payload: payload as any } : {}) });
  return { status: res.statusCode, body: res.json() as any };
};

const crit = (ref: string, text: string, status: TicketCriterion['status']): TicketCriterion => ({
  ref,
  index: Number(ref.slice(2)) - 1,
  text,
  status,
  explanation: null,
  deliveredBy: [],
  evidence: [],
  expectedIn: null,
});
const assessment = (criteria: TicketCriterion[]): TicketAssessment => ({ alignment: 'partial' as any, summary: null, criteria, missing: [], notRequested: [] });

async function insertRun(accountId: number, workspaceId: number, criteria: TicketCriterion[], status = 'succeeded'): Promise<number> {
  const [r] = await client.db
    .insert(client.schema.ticketReviews)
    .values({ accountId, workspaceId, ticketIdent: IDENT, status, model: 'claude-test', assessment: assessment(criteria) })
    .returning({ id: client.schema.ticketReviews.id })
    .execute();
  return r.id;
}

beforeAll(async () => {
  for (const s of ['', '-shm', '-wal']) rmSync(DB_PATH + s, { force: true });
  const { runMigrations } = await import('../../db/run-migrations.js');
  client = await import('../../db/client.js');
  closeDb = client.closeDb;
  await runMigrations();
  const q = await import('../../db/queries.js');
  await client.db.insert(client.schema.accounts).values({ id: 1, githubUserId: 'U_cc_a', githubLogin: 'dana', isLocal: true }).onConflictDoNothing().execute();
  const { eq } = await import('drizzle-orm');
  await client.db.update(client.schema.accounts).set({ githubLogin: 'dana' }).where(eq(client.schema.accounts.id, 1)).execute();
  await client.db.insert(client.schema.accounts).values({ id: 2, githubUserId: 'U_cc_b', githubLogin: 'other', isLocal: false }).execute();
  ownWs = await q.ensureDefaultWorkspace(1);
  const foreignWs = await q.ensureDefaultWorkspace(2);
  ownRun = await insertRun(1, ownWs, [
    crit('AC1', 'Export finishes in under 2 seconds', 'unclear'),
    crit('AC2', 'Export writes a CSV', 'met'),
    crit('AC3', 'Export button is visible', 'not_met'),
  ]);
  foreignRun = await insertRun(2, foreignWs, [crit('AC1', 'Export finishes in under 2 seconds', 'unclear')]);
  const { criterionConfirmationRoutes } = await import('./criterion-confirmations.js');
  const { registerAccountContext } = await import('../plugins/auth.js');
  const { default: Fastify } = await import('fastify');
  app = Fastify({ logger: false });
  registerAccountContext(app);
  await app.register(criterionConfirmationRoutes);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await closeDb?.();
  for (const s of ['', '-shm', '-wal']) rmSync(DB_PATH + s, { force: true });
});

describe('criterion confirmations', () => {
  it('starts empty', async () => {
    const r = await call('GET', `/api/ticket-reviews/${ownRun}/confirmations`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ticketReviewId: ownRun, workspaceId: ownWs, ident: IDENT, confirmations: [] });
  });

  it("is 404 on another account's run, on every route", async () => {
    expect((await call('GET', `/api/ticket-reviews/${foreignRun}/confirmations`)).status).toBe(404);
    expect((await call('POST', `/api/ticket-reviews/${foreignRun}/confirmations`, { ref: 'AC1' })).status).toBe(404);
    expect((await call('DELETE', `/api/ticket-reviews/${foreignRun}/confirmations/1`)).status).toBe(404);
    const rows = await client.db.select().from(client.schema.criterionConfirmations).execute();
    expect(rows).toHaveLength(0);
  });

  it('refuses a criterion that is not "Can\'t tell" and an unknown ref', async () => {
    expect((await call('POST', `/api/ticket-reviews/${ownRun}/confirmations`, { ref: 'AC2' })).status).toBe(409);
    expect((await call('POST', `/api/ticket-reviews/${ownRun}/confirmations`, { ref: 'AC3' })).status).toBe(409);
    expect((await call('POST', `/api/ticket-reviews/${ownRun}/confirmations`, { ref: 'AC9' })).status).toBe(409);
    expect((await call('POST', `/api/ticket-reviews/${ownRun}/confirmations`, { ref: 'x'.repeat(40) })).status).toBe(400);
  });

  it('confirms a "Can\'t tell" criterion with the stored words, who and when; twice keeps the first', async () => {
    // A forged `text` is dropped by the body schema: the words are the stored run's.
    const r = await call('POST', `/api/ticket-reviews/${ownRun}/confirmations`, { ref: 'AC1', text: 'forged' });
    expect(r.status).toBe(200);
    expect(r.body.confirmations).toHaveLength(1);
    const c = r.body.confirmations[0];
    expect(c).toMatchObject({ ref: 'AC1', text: 'Export finishes in under 2 seconds', login: 'dana', ticketReviewId: ownRun, workspaceId: ownWs, ident: IDENT });
    expect(c.criterionKey).toBe('export finishes in under 2 seconds');
    const again = await call('POST', `/api/ticket-reviews/${ownRun}/confirmations`, { ref: 'AC1' });
    expect(again.body.confirmations).toHaveLength(1);
    expect(again.body.confirmations[0].id).toBe(c.id);
    expect(again.body.confirmations[0].confirmedAt).toBe(c.confirmedAt);
  });

  it('a later check that renumbers still matches; one that rewords does not', async () => {
    const list = (await call('GET', `/api/ticket-reviews/${ownRun}/confirmations`)).body.confirmations;
    const renumbered = foldCriterionConfirmations([crit('AC4', 'AC4: Export finishes in under 2 seconds.', 'unclear')], list);
    expect(renumbered.byRef.get('AC4')?.relation).toBe('confirmed');
    expect(renumbered.confirmed).toBe(1);
    const reworded = foldCriterionConfirmations([crit('AC1', 'Export finishes in under 1 second', 'unclear')], list);
    expect(reworded.byRef.size).toBe(0);
    expect(reworded.confirmed).toBe(0);
  });

  it('a later run reads the same (workspace, ticket) confirmations', async () => {
    const later = await insertRun(1, ownWs, [crit('AC1', 'Export finishes in under 2 seconds', 'met')]);
    const r = await call('GET', `/api/ticket-reviews/${later}/confirmations`);
    expect(r.body.confirmations).toHaveLength(1);
  });

  it("cannot withdraw another account's row through its own run, and withdraws its own", async () => {
    const [foreignRow] = await client.db
      .insert(client.schema.criterionConfirmations)
      .values({
        accountId: 2,
        workspaceId: (await client.db.select().from(client.schema.ticketReviews).execute()).find((r: any) => r.id === foreignRun).workspaceId,
        ticketIdent: IDENT,
        criterionKey: 'export finishes in under 2 seconds',
        ref: 'AC1',
        criterionText: 'Export finishes in under 2 seconds',
        login: 'other',
        confirmedAt: new Date(),
      })
      .returning()
      .execute();
    expect((await call('DELETE', `/api/ticket-reviews/${ownRun}/confirmations/${foreignRow.id}`)).status).toBe(404);
    const own = (await call('GET', `/api/ticket-reviews/${ownRun}/confirmations`)).body.confirmations;
    expect(own.map((c: any) => c.id)).not.toContain(foreignRow.id);
    const r = await call('DELETE', `/api/ticket-reviews/${ownRun}/confirmations/${own[0].id}`);
    expect(r.status).toBe(200);
    expect(r.body.confirmations).toEqual([]);
    expect((await call('DELETE', `/api/ticket-reviews/${ownRun}/confirmations/${own[0].id}`)).status).toBe(404);
  });

  it('is erased and exported', async () => {
    await call('POST', `/api/ticket-reviews/${ownRun}/confirmations`, { ref: 'AC1' });
    const { exportAccountData } = await import('../../db/export-account.js');
    const out: any = await exportAccountData(1);
    expect(out.criterionConfirmations).toHaveLength(1);
    expect(out.criterionConfirmations[0].accountId).toBe(1);
    const { accountScopedTables } = await import('../../db/erase-account.js');
    expect(accountScopedTables().map((t: any) => t.name)).toContain('criterionConfirmations');
  });
});
