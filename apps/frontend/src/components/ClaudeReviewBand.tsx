// THE AI REVIEW TAB'S VERDICT BAND (docs/FRONTEND.md § The AI Review tab → The verdict band): the first
// thing on the tab answers "can this merge?". Line one: the verdict (today's words and colours) and
// the queue's counts ("1 blocker, 9 to fix, 2 questions, 4 minor"), with the run buttons on the right
// (Re-review, Fix from this review — no Post…). Under it: the review's own summary (clamped behind
// More, never rewritten), the follow-up line and the lines the run must say (not approved, a half that
// failed, what auto-posting did), then ONE quiet meta row (the review switcher, run label, posted
// state, the follow-up line, the spend line, Add tickets / Story check — never the ticket: the PR's
// Ticket tab button carries it). The summary clamps to TWO lines; no segmented bar (the counts say
// the same). FOLDED TO THE FIRST ROW by default (2026-12-16): a chevron on the left opens the rest;
// the first row keeps only the verdict, the counts, `pinned` (the commit, Diagram this PR) and the
// run buttons. The choice is remembered on this machine (`BAND_OPEN_KEY`).
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronIcon } from './Icons.js';
import type { ClaudeReviewVerdict } from '@pierre-review/shared';
import { queueCountsSentence, type QueueCounts } from '../lib/reviewQueue.js';
import { VERDICT_CLASS } from '../lib/claudeReviewFollowUp.js';
import { Markdown } from './Markdown.js';
import { VerdictIcon } from './VerdictIcon.js';
import { cx, FOCUS_RING } from './ui/index.js';

// Today's verdict pill (the Open PRs panel's `VERDICT_PILL` palette, `VERDICT_CLASS`), one step larger:
// it heads the tab.
const BAND_VERDICT = 'inline-flex items-center gap-1 whitespace-nowrap rounded-ui px-2 py-1 text-title font-semibold';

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

const BAND_OPEN_KEY = 'ensemble.reviewBand.open';

function readBandOpen(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(BAND_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function writeBandOpen(open: boolean): void {
  try {
    window.localStorage.setItem(BAND_OPEN_KEY, open ? '1' : '0');
  } catch {
    // Storage off: the choice lasts until the tab remounts.
  }
}

export function ReviewVerdictBand({
  verdict,
  heading,
  counts,
  summary,
  lines,
  meta,
  pinned,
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
  // In the first row after the counts, always shown: the commit, Diagram this PR.
  pinned?: ReactNode;
  // The run buttons, right of the verdict.
  actions?: ReactNode;
}): JSX.Element {
  const sentence = queueCountsSentence(counts);
  const [open, setOpen] = useState(readBandOpen);
  const hasMore = (summary != null && summary !== '') || lines != null || meta != null;
  const toggle = (): void => {
    setOpen((o) => {
      writeBandOpen(!o);
      return !o;
    });
  };
  return (
    <div className="space-y-2 rounded-ui bg-ui-surface px-3 py-2.5" data-testid="review-verdict-band" data-open={open && hasMore ? 'true' : 'false'}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        {/* Three items that wrap as wholes: the verdict and counts on the left; the pinned facts (Diagram this
            PR) and the run buttons pushed right. On a wide tab all three share ONE row. */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          {hasMore && (
            <button
              type="button"
              onClick={toggle}
              aria-expanded={open}
              aria-label={open ? 'Hide the summary and details' : 'Show the summary and details'}
              title={open ? 'Hide the summary and details' : 'Show the summary and details'}
              className={cx('hit -ml-1 inline-flex h-6 w-6 items-center justify-center rounded-ui text-ui-mute hover:bg-ui-hover hover:text-ui-ink', FOCUS_RING)}
              data-testid="review-band-toggle"
            >
              <ChevronIcon dir={open ? 'down' : 'right'} size={14} />
            </button>
          )}
          {verdict != null ? (
            <span className={`${BAND_VERDICT} ${VERDICT_CLASS[verdict]}`} data-verdict={verdict}>
              <VerdictIcon verdict={verdict} size={14} />
              {VERDICT_WORD[verdict]}
            </span>
          ) : heading != null ? (
            <span className="text-title font-semibold text-ui-ink">{heading}</span>
          ) : null}
          {sentence !== '' && <span className="text-body font-medium text-ui-ink">{sentence}</span>}
        </div>
        {pinned != null && (
          <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ui-mute empty:hidden" data-testid="review-band-pinned">
            {pinned}
          </div>
        )}
        {actions != null && <div className={cx('flex flex-wrap items-center gap-2', pinned == null && 'ml-auto')}>{actions}</div>}
      </div>
      {open && (summary != null || lines != null) && (
        <div className="space-y-1.5 text-body">
          {lines}
          {summary != null && summary !== '' && <ClampedSummary text={summary} lines={2} />}
        </div>
      )}
      {open && meta != null && (
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-meta text-ui-mute" data-testid="review-meta-row">
          {meta}
        </div>
      )}
    </div>
  );
}
