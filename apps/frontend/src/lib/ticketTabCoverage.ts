import type { PrCriteriaCheck } from '@pierre-review/shared';
import { criteriaChipText } from '../components/Activity/PrChips.js';
import { STORY_VERDICT_WORD, storyVerdict, type StoryStateMark, type StoryVerdict } from './storyLedger.js';

// THE TICKET TAB'S COVERAGE (docs/FRONTEND.md § PrDetail → Ticket tabs): "Ticket PLAT-292  2/3 ✓". The
// count and the ONE verdict mark ride the PR's own payload (`PrDetail.criteria`, the check's counts — the
// same data the header's old "Criteria 2/3" chip read), so the strip FETCHES NOTHING.
//
// The reader's hand confirmations count, as on the story view's state line: the server folds them onto the
// payload (`handConfirmed`, the same shared fold), so a criterion the check could not judge and the reader
// confirmed PASSES here too — and the tab's title names them apart ("1 confirmed by hand").

/** The check's counts as story-state marks, for `storyVerdict`. `unsettled` (unclear + not checked) reads as
 *  "not checked" only when EVERY criterion is unsettled (unknown is never "not covered"); otherwise as unclear,
 *  which moves the verdict no differently. Pure. */
export function criteriaCheckMarks(c: PrCriteriaCheck): StoryStateMark[] {
  const marks: StoryStateMark[] = [];
  const push = (n: number, status: Extract<StoryStateMark, { kind: 'check' }>['status']): void => {
    for (let i = 0; i < Math.max(0, n); i += 1) marks.push({ kind: 'check', status });
  };
  push(c.met, 'met');
  push(c.metOutsideCode ?? 0, 'met_outside_code');
  push(c.partlyMet, 'partly_met');
  push(c.notMet, 'not_met');
  const hand = Math.min(Math.max(0, c.handConfirmed ?? 0), Math.max(0, c.unsettled));
  const unsettled = c.unsettled - hand;
  push(unsettled, unsettled === c.total ? 'not_checked' : 'unclear');
  for (let i = 0; i < hand; i += 1) marks.push({ kind: 'hand' });
  return marks;
}

export interface TicketTabCoverage {
  /** "2/3": passing criteria (met + met outside code + confirmed by hand) of all. */
  count: string;
  verdict: StoryVerdict;
  /** The verdict in words ("Partial coverage"). */
  verdictWord: string;
  /** The tab's title: the verdict, then the check's own sentence. */
  title: string;
}

/** The coverage a Ticket tab carries, or null with no check (or an empty one). Pure. */
export function ticketTabCoverage(c: PrCriteriaCheck | null | undefined): TicketTabCoverage | null {
  if (c == null || c.total <= 0) return null;
  const verdict = storyVerdict(criteriaCheckMarks(c));
  if (verdict == null) return null;
  const verdictWord = STORY_VERDICT_WORD[verdict];
  const { title: check } = criteriaChipText({ ...c, key: null }, false);
  const hand = Math.min(Math.max(0, c.handConfirmed ?? 0), Math.max(0, c.unsettled));
  return {
    count: `${c.met + (c.metOutsideCode ?? 0) + hand}/${c.total}`,
    verdict,
    verdictWord,
    title: `${verdictWord}. ${check}${hand > 0 ? ` ${hand} confirmed by hand.` : ''}`,
  };
}
