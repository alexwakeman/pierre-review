// THE STORY VIEW'S LEDGER — the pure half of the story view (components/Ticket/StoryViewBody.tsx and its
// parts; docs/FRONTEND.md § The story view; test/storyLedger.test.ts). Nothing here decides a state: the
// criterion states are the story check's, the design steps are the stored diagram's, the PR facts are
// `mergeVerdict`'s, the CI reading's and the AI review's. This file only orders and words them.
import {
  FLOW_STEP_WORD,
  handConfirmedWords,
  type ClaudeTicketCriterionStatus,
  type CriterionHandFold,
  type CriterionHandMark,
  type DesignChange,
  type FlowDiagram,
  type TicketReviewState,
} from '@pierre-review/shared';
import { coverageLabel } from './ticketReview.js';

// ---- criteria ----

/** The short state word in a criterion row (the rail's old count words; the chip's full words stay in
 *  `TICKET_CRITERION_STATUS_LABEL` for the PR pane). */
export const CRITERION_STATE_WORD: Record<ClaudeTicketCriterionStatus, string> = {
  met: 'Met',
  met_outside_code: 'Met outside code changes',
  partly_met: 'Partly met',
  not_met: 'Not met',
  unclear: 'Can’t tell',
  not_checked: 'Not checked',
};

/** Done (met by code, or by a person's comment). */
export function criterionIsDone(status: ClaudeTicketCriterionStatus): boolean {
  return status === 'met' || status === 'met_outside_code';
}

/** A criterion row starts OPEN when it is not done: the reader comes for what is left. */
export function criterionStartsOpen(status: ClaudeTicketCriterionStatus): boolean {
  return !criterionIsDone(status);
}

/** Only "Can't tell" offers "Ask how to test" (the code cannot show it; a person can). */
export function criterionAsksHowToTest(status: ClaudeTicketCriterionStatus): boolean {
  return status === 'unclear';
}

/** The question "Ask how to test" puts to the story chat. */
export function howToTestQuestion(ref: string | null, text: string): string {
  const what = text.trim().replace(/[.\s]+$/, '');
  return `How can I test ${ref != null && ref !== '' ? `${ref} ` : 'this criterion '}by hand: "${what}"? The code alone cannot show it.`;
}

const COUNT_ORDER: ReadonlyArray<[keyof NonNullable<TicketReviewState['counts']>, ClaudeTicketCriterionStatus]> = [
  ['met', 'met'],
  ['metOutsideCode', 'met_outside_code'],
  ['partlyMet', 'partly_met'],
  ['notMet', 'not_met'],
  ['unclear', 'unclear'],
  ['notChecked', 'not_checked'],
];

/** One state per criterion from the check's counts (verdict order), for the state line's marks while
 *  the run itself is not loaded. */
export function criterionStatesFromCounts(counts: TicketReviewState['counts']): ClaudeTicketCriterionStatus[] {
  if (counts == null) return [];
  const out: ClaudeTicketCriterionStatus[] = [];
  for (const [key, status] of COUNT_ORDER) {
    const n = Number(counts[key] ?? 0);
    for (let i = 0; i < n; i++) out.push(status);
  }
  return out;
}

/** "2 met, 1 can’t tell" — the marks' accessible name. */
export function criterionStatesWords(states: readonly ClaudeTicketCriterionStatus[]): string {
  const n = new Map<ClaudeTicketCriterionStatus, number>();
  for (const s of states) n.set(s, (n.get(s) ?? 0) + 1);
  return COUNT_ORDER.filter(([, s]) => (n.get(s) ?? 0) > 0)
    .map(([, s]) => `${n.get(s)} ${CRITERION_STATE_WORD[s].toLowerCase()}`)
    .join(', ');
}

/** The state line's headline: "2 of 3 criteria met" (the coverage label's words with "criteria"),
 *  or the coverage label as it is when it says more (met outside code, already outside the ticket). */
export function storyCheckHeadline(counts: TicketReviewState['counts']): string | null {
  const label = coverageLabel(counts);
  if (label == null || counts == null) return label;
  const plain = `${counts.met} of ${counts.total} met`;
  return label.startsWith(plain) ? `${counts.met} of ${counts.total} criteria met${label.slice(plain.length)}` : label;
}

// ---- confirmed by hand (shared criterion-confirmations.ts; docs/FRONTEND.md § The story view → Confirmed by hand) ----

/** The hand mark's own word: never "Met". */
export const HAND_CONFIRMED_WORD = 'Confirmed by hand';

/** One mark on the state line: the check's, or the reader's hand mark (a criterion the check cannot judge that
 *  the reader confirmed). A "Not met" the reader confirmed keeps the check's mark: the finding is not hidden. */
export type StoryStateMark = { kind: 'check'; status: ClaudeTicketCriterionStatus } | { kind: 'hand' };

export function storyStateMarks(
  criteria: ReadonlyArray<{ ref: string; status: ClaudeTicketCriterionStatus }>,
  hand: Pick<CriterionHandFold, 'byRef'> | null,
): StoryStateMark[] {
  return criteria.map((c) =>
    hand?.byRef.get(c.ref)?.relation === 'confirmed' ? { kind: 'hand' } : { kind: 'check', status: c.status },
  );
}

/** The marks' accessible name: the check's words, then the hand count apart ("2 met, 1 confirmed by hand"). */
export function storyStateMarksWords(marks: readonly StoryStateMark[]): string {
  const checked = marks.flatMap((m) => (m.kind === 'check' ? [m.status] : []));
  const hand = marks.length - checked.length;
  return [criterionStatesWords(checked), hand > 0 ? `${hand} confirmed by hand` : ''].filter((w) => w !== '').join(', ');
}

/**
 * THE STATE LINE'S ONE MARK — the criteria's overall verdict (docs/FRONTEND.md § The story view):
 *   all       every criterion passes
 *   partial   some pass, or some are partly met
 *   none      none passes
 *   unknown   the check judged none of them ("Not checked" on every one): unknown is never "not covered"
 * A criterion PASSES when the check says it is done, or when the check cannot judge it and the reader confirmed
 * it by hand (a `hand` mark). A criterion the check says is not met stays not met whatever the reader confirmed.
 * null with no criteria. ⚠ DISPLAY ONLY: no count of met criteria, gate or automatic action reads it.
 */
export type StoryVerdict = 'all' | 'partial' | 'none' | 'unknown';

export function storyVerdict(marks: readonly StoryStateMark[]): StoryVerdict | null {
  if (marks.length === 0) return null;
  const passes = (m: StoryStateMark): boolean => m.kind === 'hand' || criterionIsDone(m.status);
  const passed = marks.filter(passes).length;
  if (passed === marks.length) return 'all';
  if (passed > 0 || marks.some((m) => m.kind === 'check' && m.status === 'partly_met')) return 'partial';
  return marks.every((m) => m.kind === 'check' && m.status === 'not_checked') ? 'unknown' : 'none';
}

export const STORY_VERDICT_WORD: Record<StoryVerdict, string> = {
  all: 'All criteria pass',
  partial: 'Partial coverage',
  none: 'Not covered',
  unknown: 'Not checked',
};

/** The mark's accessible name: the verdict, then what it stands on ("Partial coverage: 2 met, 1 can’t tell"). */
export function storyVerdictWords(marks: readonly StoryStateMark[]): string | null {
  const v = storyVerdict(marks);
  if (v == null) return null;
  const detail = storyStateMarksWords(marks);
  return detail !== '' ? `${STORY_VERDICT_WORD[v]}: ${detail}` : STORY_VERDICT_WORD[v];
}

/** The state line's second clause, after the check's own headline: "1 confirmed by hand". null when none (and
 *  while the confirmations are not loaded: unknown is never "none"). */
export function storyHandHeadline(hand: Pick<CriterionHandFold, 'confirmed' | 'disputed'> | null): string | null {
  return hand == null ? null : handConfirmedWords(hand);
}

/** A row's hand line: who confirmed it (the login, or "You"); the check's verdict said beside a disputed one. */
export function handMarkWords(
  mark: Pick<CriterionHandMark, 'relation' | 'confirmation'>,
  /** The latest check's status for the criterion: a "Not checked" one is not "can't tell". */
  status?: ClaudeTicketCriterionStatus,
): { lead: string; check: string | null } {
  const who = mark.confirmation.login != null && mark.confirmation.login !== '' ? mark.confirmation.login : 'you';
  const check =
    mark.relation === 'disputed'
      ? 'The latest check disagrees.'
      : mark.relation === 'confirmed'
        ? status === 'not_checked'
          ? 'The check has not judged it.'
          : 'The check can’t tell from the code.'
        : null;
  return { lead: `${HAND_CONFIRMED_WORD} by ${who}`, check };
}

// ---- the automatic check, short ----

/** The automatic check's line split in two: the short words beside Re-check ("Story check starts in
 *  1m 14s", "No automatic story check") and the rest, for the ⓘ ("waiting 2 quiet minutes after …").
 *  `detail` is null when the line has no second half. */
export function splitAutoCheckWords(words: { label: string; title: string } | null): {
  short: string;
  detail: string | null;
  title: string;
} | null {
  if (words == null) return null;
  const i = words.label.indexOf(' — ');
  if (i < 0) return { short: words.label, detail: null, title: words.title };
  const rest = words.label.slice(i + 3).trim();
  return { short: words.label.slice(0, i), detail: rest === '' ? null : rest.charAt(0).toUpperCase() + rest.slice(1), title: words.title };
}

// ---- the design as steps ----

export interface DesignStepRow {
  n: number;
  /** "Read", "Write", … (shared `FLOW_STEP_WORD`). */
  verb: string;
  kind: FlowDiagram['steps'][number]['kind'];
  /** What passes or is checked. */
  what: string;
  from: string;
  /** Equal to `from` for a step that stays on one participant. */
  to: string;
  /** The receiving participant's change: 'new' / 'changed', null when it is existing code. */
  change: Exclude<DesignChange, 'unchanged'> | null;
  /** 'PR1'… on a story design; null on a PR's. */
  pr: string | null;
  files: readonly string[];
}

/** The flow's steps as a numbered list a narrow column reads top to bottom (no sideways scroll). */
export function designSteps(flow: FlowDiagram): DesignStepRow[] {
  const byId = new Map(flow.participants.map((p) => [p.id, p]));
  return [...flow.steps]
    .sort((a, b) => a.n - b.n)
    .map((s) => {
      const from = byId.get(s.from);
      const to = byId.get(s.to);
      const change = to?.change ?? 'unchanged';
      return {
        n: s.n,
        verb: FLOW_STEP_WORD[s.kind] ?? s.kind,
        kind: s.kind,
        what: s.label,
        from: from?.label ?? s.from,
        to: to?.label ?? s.to,
        change: change === 'unchanged' ? null : change,
        pr: s.pr,
        files: s.files,
      };
    });
}

/** "Sync scheduler → GitHub GraphQL", or the one participant for a step that stays on it. */
export function designStepPath(row: Pick<DesignStepRow, 'from' | 'to'>): string {
  return row.from === row.to ? row.from : `${row.from} → ${row.to}`;
}

// ---- one pull request's line ----

export type PrFactTone = 'bad' | 'warn' | 'ok' | 'neutral';

export interface PrFact {
  key: 'review' | 'ci' | 'merge';
  text: string;
  tone: PrFactTone;
}

const TONE_RANK: Record<PrFactTone, number> = { bad: 0, warn: 1, neutral: 2, ok: 3 };

/** A pull request's facts, THE STRICTER FIRST ("Request changes" before "GitHub allows the merge");
 *  equal tones keep the order given (review, CI, merge). Absent facts are left out. */
export function orderPrFacts(facts: readonly (PrFact | null | undefined)[]): PrFact[] {
  return facts
    .filter((f): f is PrFact => f != null && f.text !== '')
    .map((f, i) => ({ f, i }))
    .sort((a, b) => TONE_RANK[a.f.tone] - TONE_RANK[b.f.tone] || a.i - b.i)
    .map(({ f }) => f);
}

// ---- ticket comments as ledger rows ----

/** A comment's first line, as plain words, for a one-line row (markdown marks dropped). */
export function commentTitle(body: string): string {
  const line =
    body
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l !== '' && !/^(```|---|___)/.test(l)) ?? '';
  return line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^[-*+>]\s+/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---- the side column's tab ----

export type StorySideTab = 'ticket' | 'design';

/** The reader's last side tab in this browser (localStorage `ensemble.storySideTab`). */
export const STORY_SIDE_TAB_KEY = 'ensemble.storySideTab';

export function parseStorySideTab(v: string | null | undefined): StorySideTab {
  return v === 'design' ? 'design' : 'ticket';
}

/** The tab drawn: Design only while the story has a design to show, else Ticket — derived, never
 *  written back (the reader's choice is kept for the next story that has one). */
export function shownStorySideTab(chosen: StorySideTab, designOffered: boolean): StorySideTab {
  return chosen === 'design' && designOffered ? 'design' : 'ticket';
}
