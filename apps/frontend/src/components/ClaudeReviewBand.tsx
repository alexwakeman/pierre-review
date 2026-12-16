// THE AI REVIEW TAB'S VERDICT BAND (docs/FRONTEND.md § The AI Review tab → The verdict band): the first
// thing on the tab answers "can this merge?". Line one: the verdict (today's words and colours) and
// the queue's counts ("1 blocker, 9 to fix, 2 questions, 4 minor"), with the run buttons on the right
// (Re-review, Fix from this review — no Post…). Under it: the review's own summary (clamped behind
// More, never rewritten), the follow-up line and the lines the run must say (not approved, a half that
// failed, what auto-posting did), then ONE quiet meta row (the review switcher, commit, run label,
// posted state, the follow-up line, the spend line, Add tickets / Story check, Design — never the
// ticket: the PR's Ticket tab button carries it). THREE ROWS when nothing must be said (2026-12-16):
// the summary clamps to TWO lines, and the segmented bar is gone (the counts say the same).
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ClaudeReviewVerdict } from '@pierre-review/shared';
import { queueCountsSentence, type QueueCounts } from '../lib/reviewQueue.js';
import { VERDICT_CLASS } from '../lib/claudeReviewFollowUp.js';
import { Markdown } from './Markdown.js';
import { VerdictIcon } from './VerdictIcon.js';
import { cx, FOCUS_RING } from './ui/index.js';

// Today's verdict pill (the Open PRs panel's `VERDICT_PILL` palette, `VERDICT_CLASS`), one step larger:
// it heads the tab.
const BAND_VERDICT = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-ui px-2.5 py-1 text-title font-semibold';

const VERDICT_WORD: Record<ClaudeReviewVerdict, string> = {
  COMMENT: 'Comment',
  REQUEST_CHANGES: 'Request changes',
  APPROVE: 'Approve',
};

/** The review's summary, as written (markdown), clamped to `lines` lines (default 3) behind More. */
export function ClampedSummary({ text, lines = 3 }: { text: string; lines?: 2 | 3 }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el != null && !expanded) setClamped(el.scrollHeight > el.clientHeight + 1);
  }, [text, expanded]);
  return (
    <div>
      <div ref={ref} className={cx('reading-measure', expanded ? undefined : lines === 2 ? 'line-clamp-2' : 'line-clamp-3')}>
        <Markdown prRefs>{text}</Markdown>
      </div>
      {(clamped || expanded) && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          className={cx('hit mt-0.5 rounded-ui text-meta text-ui-mute hover:text-ui-ink', FOCUS_RING)}
        >
          {expanded ? 'Less' : 'More'}
        </button>
      )}
    </div>
  );
}

export function ReviewVerdictBand({
  verdict,
  heading,
  counts,
  summary,
  lines,
  meta,
  actions,
}: {
  verdict: ClaudeReviewVerdict | null;
  // In place of a verdict (no finished review, a review with none): "No AI review yet", "Reviewed".
  heading?: string;
  counts: QueueCounts;
  // The review's own summary (markdown); null ⇒ none.
  summary: string | null;
  // The run's must-say lines and the follow-up line, under the summary.
  lines?: ReactNode;
  // The quiet meta row.
  meta?: ReactNode;
  // The run buttons, right of the verdict.
  actions?: ReactNode;
}): JSX.Element {
  const sentence = queueCountsSentence(counts);
  return (
    <div className="space-y-2 rounded-ui bg-ui-surface px-4 py-3 max-md:px-3" data-testid="review-verdict-band">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {/* A floor on its width: in a narrow tab (the history rail open) the run buttons wrap under it. */}
        <div className="flex min-w-[min(100%,20rem)] flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          {verdict != null ? (
            <span className={`${BAND_VERDICT} ${VERDICT_CLASS[verdict]}`} data-verdict={verdict}>
              <VerdictIcon verdict={verdict} size={14} />
              {VERDICT_WORD[verdict]}
            </span>
          ) : heading != null ? (
            <span className="text-title font-semibold text-ui-ink">{heading}</span>
          ) : null}
          {sentence !== '' && <span className="text-title text-ui-ink">{sentence}</span>}
        </div>
        {actions != null && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {(summary != null || lines != null) && (
        <div className="space-y-1.5 text-body">
          {lines}
          {summary != null && summary !== '' && <ClampedSummary text={summary} lines={2} />}
        </div>
      )}
      {meta != null && (
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-meta text-ui-mute" data-testid="review-meta-row">
          {meta}
        </div>
      )}
    </div>
  );
}
