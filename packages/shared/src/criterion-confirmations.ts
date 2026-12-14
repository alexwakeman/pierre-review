// "CONFIRMED BY HAND" — the reader's own statement that they checked one acceptance criterion themselves
// (docs/FRONTEND.md § The story view → Confirmed by hand; docs/DATA-MODEL.md § criterion_confirmations;
// docs/API.md § Criterion confirmations). The wire contract between apps/backend/src/api/routes/
// criterion-confirmations.ts and the story view, plus THE ONE FOLD that decides where a stored confirmation
// still applies.
//
// It is NEVER a check result: it changes no computed "met" count, no verdict, no gate, and writes nothing to
// the tracker or to GitHub. It is local to this machine.
//
// WHAT TIES IT TO A CRITERION: the criterion's WORDS, folded (`criterionConfirmationKey`: no leading "AC3:",
// case, punctuation and spacing folded), within one (account, workspace, ticket). Never the ref — refs
// renumber between checks. A criterion whose words changed (the tracker reworded it, or the check reads it
// differently) no longer matches: the confirmation stops applying and shows nothing. If the same words come
// back, it applies again.
import { criterionTextForMatch } from './prose.js';
import type { ClaudeTicketCriterionStatus } from './types.js';

/** The longest criterion text stored with a confirmation (display only; the key is the folded words). */
export const CRITERION_CONFIRMATION_TEXT_MAX = 2_000;
/** The longest criterion ref accepted in a request ('AC12'). */
export const CRITERION_CONFIRMATION_REF_MAX = 16;

/** One stored confirmation. */
export interface CriterionConfirmation {
  id: number;
  workspaceId: number;
  ident: string;
  /** The folded words it is tied to (`criterionConfirmationKey`). */
  criterionKey: string;
  /** The criterion's ref and words when it was confirmed (display only). */
  ref: string;
  text: string;
  /** The local account's GitHub login at the time; null when it was not known. */
  login: string | null;
  /** ISO-8601. */
  confirmedAt: string;
  /** The story check whose "Can't tell" row it was confirmed on (provenance only). */
  ticketReviewId: number | null;
}

/** GET / POST / DELETE …/confirmations — every confirmation of the run's (workspace, ticket). */
export interface CriterionConfirmationsResponse {
  ticketReviewId: number;
  workspaceId: number;
  ident: string;
  confirmations: CriterionConfirmation[];
}

/** POST /api/ticket-reviews/:id/confirmations — confirm the run's criterion `ref` by hand. */
export interface ConfirmCriterionBody {
  ref: string;
}

/** What ties a confirmation to a criterion: its words, folded. */
export function criterionConfirmationKey(text: string): string {
  return criterionTextForMatch(text)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Only "Can't tell" offers "Confirmed by hand": the code cannot show it, a person can. Never on "Not met" or
 *  "Partly met" (the check found something against it), never on a done criterion. */
export function criterionOffersHandConfirm(status: ClaudeTicketCriterionStatus): boolean {
  return status === 'unclear';
}

/**
 * How a confirmation sits beside the latest check's verdict for its criterion:
 *   confirmed  the check cannot judge it ("Can't tell", "Not checked"): the hand mark is shown and counted
 *              apart ("1 confirmed by hand")
 *   disputed   the check says "Not met" or "Partly met": both are said; the check's finding stays the state
 *   proven     the check says it is done: the proof wins, the hand mark is not shown or counted
 */
export type CriterionHandRelation = 'confirmed' | 'disputed' | 'proven';

export interface CriterionHandMark {
  ref: string;
  confirmation: CriterionConfirmation;
  relation: CriterionHandRelation;
}

export interface CriterionHandFold {
  /** By the latest check's ref. A `proven` entry is kept (the withdraw button still needs its id). */
  byRef: Map<string, CriterionHandMark>;
  /** Criteria the check cannot judge that the reader confirmed. */
  confirmed: number;
  /** Criteria the reader confirmed that the check says are not (or partly) met. */
  disputed: number;
}

function relationFor(status: ClaudeTicketCriterionStatus): CriterionHandRelation {
  if (status === 'met' || status === 'met_outside_code') return 'proven';
  if (status === 'not_met' || status === 'partly_met') return 'disputed';
  return 'confirmed';
}

/** THE ONE FOLD: the stored confirmations against one check's criteria. A confirmation whose words match no
 *  criterion is left out (it no longer applies). Older checks with no criteria give an empty fold. */
export function foldCriterionConfirmations(
  criteria: ReadonlyArray<{ ref: string; text: string; status: ClaudeTicketCriterionStatus }>,
  confirmations: readonly CriterionConfirmation[],
): CriterionHandFold {
  const byKey = new Map<string, CriterionConfirmation>();
  for (const c of confirmations) if (c.criterionKey !== '' && !byKey.has(c.criterionKey)) byKey.set(c.criterionKey, c);
  const byRef = new Map<string, CriterionHandMark>();
  let confirmed = 0;
  let disputed = 0;
  for (const cr of criteria) {
    const key = criterionConfirmationKey(cr.text);
    const conf = key !== '' ? byKey.get(key) : undefined;
    if (conf == null) continue;
    const relation = relationFor(cr.status);
    byRef.set(cr.ref, { ref: cr.ref, confirmation: conf, relation });
    if (relation === 'confirmed') confirmed++;
    else if (relation === 'disputed') disputed++;
  }
  return { byRef, confirmed, disputed };
}

/** The state line's words for the hand population, said APART from the check's count:
 *  "1 confirmed by hand", "1 confirmed by hand · the check disagrees with 1 hand confirmation". null when none. */
export function handConfirmedWords(fold: Pick<CriterionHandFold, 'confirmed' | 'disputed'>): string | null {
  const parts: string[] = [];
  if (fold.confirmed > 0) parts.push(`${fold.confirmed} confirmed by hand`);
  if (fold.disputed > 0) parts.push(`the check disagrees with ${fold.disputed === 1 ? '1 hand confirmation' : `${fold.disputed} hand confirmations`}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}
