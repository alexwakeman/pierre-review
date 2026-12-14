// "CONFIRMED BY HAND" — the ONE reader and writer of `criterion_confirmations` (migration 0223;
// docs/DATA-MODEL.md § criterion_confirmations; docs/API.md § Criterion confirmations).
//
//   • A row is the reader's own statement that they checked one acceptance criterion of one ticket in one
//     workspace. It is NEVER a check result: nothing that computes a "met" count, a verdict or a gate reads
//     this table. It writes nothing to the tracker or GitHub.
//   • Every call is addressed by a STORY CHECK RUN id the server issued (`ticket_reviews.id`), read under
//     the account: another account's run → null → 404. The run gives the workspace and the ticket; the
//     criterion is looked up by ref IN THAT RUN's stored assessment and must be "Can't tell" there. Its
//     words come from the stored run, never from the request.
//   • Tied to the criterion's folded WORDS (shared `criterionConfirmationKey`). Confirming twice keeps the
//     first statement (who and when). Withdrawing deletes the row.
import { and, asc, eq } from 'drizzle-orm';
import {
  CRITERION_CONFIRMATION_TEXT_MAX,
  criterionConfirmationKey,
  criterionOffersHandConfirm,
  type CriterionConfirmation,
  type CriterionConfirmationsResponse,
} from '@pierre-review/shared';
import { db, schema } from './client.js';

const { criterionConfirmations: cc, ticketReviews, accounts } = schema;

interface RunScope {
  id: number;
  workspaceId: number;
  ident: string;
  status: string;
  assessment: (typeof ticketReviews.$inferSelect)['assessment'];
}

async function runOf(accountId: number, runId: number): Promise<RunScope | null> {
  const [row] = await db
    .select({
      id: ticketReviews.id,
      workspaceId: ticketReviews.workspaceId,
      ident: ticketReviews.ticketIdent,
      status: ticketReviews.status,
      assessment: ticketReviews.assessment,
    })
    .from(ticketReviews)
    .where(and(eq(ticketReviews.id, runId), eq(ticketReviews.accountId, accountId)))
    .limit(1)
    .execute();
  return row ?? null;
}

function toWire(r: typeof cc.$inferSelect): CriterionConfirmation {
  return {
    id: r.id,
    workspaceId: r.workspaceId,
    ident: r.ticketIdent,
    criterionKey: r.criterionKey,
    ref: r.ref,
    text: r.criterionText,
    login: r.login,
    confirmedAt: r.confirmedAt.toISOString(),
    ticketReviewId: r.ticketReviewId,
  };
}

async function listFor(accountId: number, run: RunScope): Promise<CriterionConfirmationsResponse> {
  const rows = await db
    .select()
    .from(cc)
    .where(and(eq(cc.accountId, accountId), eq(cc.workspaceId, run.workspaceId), eq(cc.ticketIdent, run.ident)))
    .orderBy(asc(cc.confirmedAt), asc(cc.id))
    .execute();
  return { ticketReviewId: run.id, workspaceId: run.workspaceId, ident: run.ident, confirmations: rows.map(toWire) };
}

/** Every confirmation of the run's (workspace, ticket); null when the run is not this account's. */
export async function listCriterionConfirmations(accountId: number, runId: number): Promise<CriterionConfirmationsResponse | null> {
  const run = await runOf(accountId, runId);
  return run == null ? null : listFor(accountId, run);
}

export type ConfirmCriterionOutcome =
  | { kind: 'ok'; body: CriterionConfirmationsResponse }
  | { kind: 'not_found' }
  /** The run has no criterion with that ref, or it is not "Can't tell" there. */
  | { kind: 'not_offered' };

/** Confirm the run's criterion `ref` by hand. */
export async function confirmCriterion(accountId: number, runId: number, ref: string, now: Date = new Date()): Promise<ConfirmCriterionOutcome> {
  const run = await runOf(accountId, runId);
  if (run == null) return { kind: 'not_found' };
  const criterion = run.status === 'succeeded' ? run.assessment?.criteria.find((c) => c.ref === ref) : undefined;
  if (criterion == null || !criterionOffersHandConfirm(criterion.status)) return { kind: 'not_offered' };
  const key = criterionConfirmationKey(criterion.text);
  if (key === '') return { kind: 'not_offered' };
  const [acct] = await db.select({ login: accounts.githubLogin }).from(accounts).where(eq(accounts.id, accountId)).limit(1).execute();
  await db
    .insert(cc)
    .values({
      accountId,
      workspaceId: run.workspaceId,
      ticketIdent: run.ident,
      criterionKey: key,
      ref: criterion.ref.slice(0, 16),
      criterionText: criterion.text.slice(0, CRITERION_CONFIRMATION_TEXT_MAX),
      login: acct?.login != null && acct.login !== '' ? acct.login : null,
      ticketReviewId: run.id,
      confirmedAt: now,
    })
    // Confirming twice keeps the first statement.
    .onConflictDoNothing({ target: [cc.accountId, cc.workspaceId, cc.ticketIdent, cc.criterionKey] })
    .execute();
  return { kind: 'ok', body: await listFor(accountId, run) };
}

/** Withdraw one confirmation of the run's (workspace, ticket); null when either is not found. */
export async function withdrawCriterionConfirmation(
  accountId: number,
  runId: number,
  confirmationId: number,
): Promise<CriterionConfirmationsResponse | null> {
  const run = await runOf(accountId, runId);
  if (run == null) return null;
  const gone = await db
    .delete(cc)
    .where(and(eq(cc.id, confirmationId), eq(cc.accountId, accountId), eq(cc.workspaceId, run.workspaceId), eq(cc.ticketIdent, run.ident)))
    .returning({ id: cc.id })
    .execute();
  if (gone.length === 0) return null;
  return listFor(accountId, run);
}
