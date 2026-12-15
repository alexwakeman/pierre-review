import { createHash } from 'node:crypto';
import { isTrackerIdent, parseTicketIdent, trackerTicketRow } from '@pierre-review/shared';

// THE STORY'S WORK SUMMARY — THE STORE HALF (docs/CLAUDE-REVIEW.md § Work summaries;
// docs/DATA-MODEL.md § ticket_work_summaries). ONE row per (account, ticket ident). A stored summary
// counts only while its `text_hash` equals today's hash of the ticket's text as stored (title +
// description + acceptance criteria). review/work-summary/manager.ts writes; `getTicketStory` reads.
//
//   • THE TEXT is the story view's: the sprint row `getTicketStory` picks, else (no sprint text) the
//     newest stored PR ticket row (`tracker_tickets`, a successful read). Both sides go through
//     `workSummaryTextHash`, so the writer and the reader agree.
//
// ⚠ PURE AT IMPORT: the DB client is reached LAZILY inside the readers (a pure test never opens it).

/** The ticket text a work summary is made from and keyed on. */
export interface WorkSummaryText {
  title: string;
  description: string;
  acceptanceCriteria: string;
}

/** sha256 hex of the ticket's text. Pure. */
export function workSummaryTextHash(t: WorkSummaryText): string {
  return createHash('sha256')
    .update(JSON.stringify({ title: t.title.trim(), description: t.description.trim(), acceptanceCriteria: t.acceptanceCriteria.trim() }))
    .digest('hex');
}

/** True when the text gives the model nothing to read. */
export function workSummaryTextEmpty(t: WorkSummaryText): boolean {
  return t.title.trim() === '' && t.description.trim() === '' && t.acceptanceCriteria.trim() === '';
}

/** The stored summary for this text, or null (none, or written for other text). */
export async function currentWorkSummary(accountId: number, ident: string, textHash: string): Promise<string | null> {
  const { db, schema } = await import('./client.js');
  const { and, eq } = await import('drizzle-orm');
  const t = schema.ticketWorkSummaries;
  const rows = (await db
    .select({ textHash: t.textHash, summary: t.summary })
    .from(t)
    .where(and(eq(t.accountId, accountId), eq(t.ident, ident)))
    .limit(1)
    .execute()) as Array<{ textHash: string; summary: string }>;
  const row = rows[0];
  return row != null && row.textHash === textHash ? row.summary : null;
}

/** Write (or replace) the ticket's summary. */
export async function storeWorkSummary(
  accountId: number,
  ident: string,
  textHash: string,
  w: { summary: string; provider: string | null; model: string },
): Promise<void> {
  const { db, schema } = await import('./client.js');
  const t = schema.ticketWorkSummaries;
  const now = new Date();
  await db
    .insert(t)
    .values({ accountId, ident, textHash, summary: w.summary, provider: w.provider, model: w.model, createdAt: now })
    .onConflictDoUpdate({
      target: [t.accountId, t.ident],
      set: { textHash, summary: w.summary, provider: w.provider, model: w.model, createdAt: now },
    })
    .execute();
}

/** The ticket's text from its newest successfully read PR ticket row (`tracker_tickets`), for a ticket
 *  with no sprint text. null when none is stored or the ident does not parse. */
export async function trackerTicketText(accountId: number, ident: string): Promise<WorkSummaryText | null> {
  const parsed = parseTicketIdent(ident);
  if (!isTrackerIdent(parsed)) return null;
  const { provider, apiRoot, issueKey } = trackerTicketRow(parsed);
  const { db, schema } = await import('./client.js');
  const { and, desc, eq } = await import('drizzle-orm');
  const t = schema.trackerTickets;
  const rows = (await db
    .select({ title: t.title, description: t.description, acceptanceCriteria: t.acceptanceCriteria })
    .from(t)
    .where(and(eq(t.accountId, accountId), eq(t.provider, provider), eq(t.apiRoot, apiRoot), eq(t.issueKey, issueKey), eq(t.state, 'ok')))
    .orderBy(desc(t.fetchedAt), desc(t.id))
    .limit(1)
    .execute()) as Array<{ title: string | null; description: string | null; acceptanceCriteria: string | null }>;
  const r = rows[0];
  if (r == null) return null;
  return { title: r.title ?? '', description: r.description ?? '', acceptanceCriteria: r.acceptanceCriteria ?? '' };
}

/** The ticket's current summary given the story view's text (null ⇒ fall back to the PR ticket row). */
export async function workSummaryFor(accountId: number, ident: string, text: WorkSummaryText | null): Promise<string | null> {
  const t = text ?? (await trackerTicketText(accountId, ident));
  if (t == null || workSummaryTextEmpty(t)) return null;
  return currentWorkSummary(accountId, ident, workSummaryTextHash(t));
}
