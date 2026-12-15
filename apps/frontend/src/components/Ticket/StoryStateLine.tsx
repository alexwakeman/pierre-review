// THE STORY VIEW'S STATE LINE (docs/FRONTEND.md § The story view → State line): is the story done?
// ONE mark, the criteria's overall verdict (all pass / partial coverage / not covered; shape and colour;
// `storyVerdict` — a criterion confirmed by hand passes), "2 of 3 criteria met"; "Confirmed by hand" said
// APART after the check's count ("2 of 3 criteria met · 1 confirmed by hand") — the check's count never
// moves; and, on the right, TOGETHER: the check's age, the new-comment count, an ⓘ that says whether the
// automatic check is on and why (its words live ONLY in that ⓘ), and Re-check.
// The check's own summary sentence and the "changed since" label are GONE (2026-12-15): the story's work
// summary heads the view instead (StoryViewBody.tsx).
// It fetches nothing: the check's state is the view's ONE batched states read, the run is the view's
// `useTicketReviewById`; the Re-check start shares its mutation key with every other story surface.
import { useEffect, useState } from 'react';
import type { CriterionHandFold, TicketReview, TicketReviewState } from '@pierre-review/shared';
import { AiRunGate } from '../AiSetup.js';
import { useStartTicketReview, useTicketReviewStarting } from '../../hooks/useTicketReview.js';
import {
  criterionStatesFromCounts,
  splitAutoCheckWords,
  storyCheckHeadline,
  storyHandHeadline,
  storyStateMarks,
  storyVerdict,
  storyVerdictWords,
  type StoryStateMark,
} from '../../lib/storyLedger.js';
import { newCommentsWords, refusalSentence, ticketAutoCheckWords, ticketCoverage } from '../../lib/ticketReview.js';
import { InfoButton } from '../InfoModal.js';
import { ReviewedAgo } from '../ReviewedAgo.js';
import { StoryVerdictMark } from './CriterionMark.js';

const BTN =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent touch:h-10 touch:px-3';
const TICK_MS = 1000;
const TICK_WITHIN_MS = 60 * 60 * 1000;

/** The automatic check, behind an ⓘ only: whether it is on, when it starts or why it will not. Its
 *  countdown ticks while a start is under an hour away (the modal can be open). */
function AutoCheckInfo({ autoCheck, labelOf }: { autoCheck: TicketReviewState['autoCheck']; labelOf: (prId: number) => string | null }): JSX.Element | null {
  const [now, setNow] = useState(() => Date.now());
  const startsMs = autoCheck?.startsAt != null ? Date.parse(autoCheck.startsAt) : null;
  const ticking = autoCheck?.status === 'waiting' && startsMs != null && startsMs - now < TICK_WITHIN_MS && startsMs > now;
  useEffect(() => {
    if (!ticking) return;
    const t = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(t);
  }, [ticking]);
  const words = splitAutoCheckWords(ticketAutoCheckWords(autoCheck, labelOf, now));
  if (words == null) return null;
  return (
    <span className="inline-flex items-center" data-testid="ticket-auto-check">
      <InfoButton title="The automatic story check">
        <p className="tabular-nums">{words.short}.</p>
        {words.detail != null && <p>{words.detail}.</p>}
        <p>{words.title}</p>
      </InfoButton>
    </span>
  );
}

export function StoryStateLine({
  ident,
  state,
  review,
  reading,
  prId,
  labelOf,
  canCheck,
  hand = null,
}: {
  ident: string;
  /** The check's state (the view's batched read); undefined = never checked, or no AI here. */
  state: TicketReviewState | undefined;
  /** The latest finished run, once loaded. */
  review: TicketReview | undefined;
  /** No check and the brief pass will still read the ticket. */
  reading: boolean;
  /** Who starts the check (any PR on the ticket); null = no PR, no check. */
  prId: number | null;
  labelOf: (prId: number) => string | null;
  /** Agentic AI runs here and the workspace has a tracker. */
  canCheck: boolean;
  /** "Confirmed by hand" folded against the shown run's criteria; null while not loaded. */
  hand?: CriterionHandFold | null;
}): JSX.Element | null {
  const start = useStartTicketReview(ident);
  const starting = useTicketReviewStarting(ident);
  const running = state?.status === 'running';
  const cov = ticketCoverage(state);
  const a = review?.status === 'succeeded' ? review.assessment : null;
  // The hand marks need the run's criteria; from the counts alone every mark is the check's.
  const marks: StoryStateMark[] =
    a != null && a.criteria.length > 0
      ? storyStateMarks(a.criteria, hand)
      : criterionStatesFromCounts(state?.counts ?? null).map((status) => ({ kind: 'check', status }));
  const verdict = storyVerdict(marks);
  const headline = storyCheckHeadline(state?.counts ?? null) ?? cov?.label ?? (running ? 'Checking…' : null);
  const handWords = a != null && headline != null ? storyHandHeadline(hand) : null;
  const comments = newCommentsWords(state);
  const refused = start.data?.runs.find((r) => r.ident === ident)?.refused ?? null;
  // Check / Re-check sits behind the ONE run gate: no credential swaps it for the gate's one line.
  const offerCheck = canCheck && !running && prId != null;
  if (headline == null && !offerCheck && !reading) return null;
  return (
    <div className="space-y-1 rounded-ui bg-ui-surface px-4 py-3" data-testid="story-state-line">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {/* ONE mark: the criteria's overall verdict, hand confirmations counted (lib/storyLedger.ts `storyVerdict`). */}
        {verdict != null && <StoryVerdictMark verdict={verdict} label={storyVerdictWords(marks) ?? ''} />}
        <p className="min-w-0 text-title font-semibold text-ui-ink">
          {headline ?? (reading ? 'Reading this ticket…' : 'Not checked yet')}
          {handWords != null && (
            // Muted ink, not accent: accent text on this line reads as a link, and the hand count is a plain fact.
            <span className="font-normal text-ui-mute" data-testid="story-hand-count">
              {` · ${handWords}`}
            </span>
          )}
          {running && headline !== 'Checking…' && <span className="ml-2 text-meta font-normal text-ui-accent">Checking…</span>}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:ml-auto">
          {state?.checkedAt != null && <ReviewedAgo at={state.checkedAt} className="text-meta" />}
          {comments != null && (
            <span className="text-meta text-ui-warn" title={comments.title} data-testid="ticket-new-comments">
              {comments.label}
            </span>
          )}
          {!running && <AutoCheckInfo autoCheck={state?.autoCheck} labelOf={labelOf} />}
          {offerCheck && (
            <AiRunGate kind="ticket_review" meter={false}>
              <button
                type="button"
                disabled={starting}
                onClick={() => start.mutate({ prId, ident })}
                title="Check this ticket against all its PRs"
                className={BTN}
              >
                {starting ? 'Starting…' : cov == null ? 'Check story' : 'Re-check'}
              </button>
            </AiRunGate>
          )}
        </div>
      </div>
      {refused != null && <p className="text-meta text-ui-danger">{refusalSentence(refused)}</p>}
      {start.isError && <p className="text-meta text-ui-danger">Could not start the check.</p>}
    </div>
  );
}
