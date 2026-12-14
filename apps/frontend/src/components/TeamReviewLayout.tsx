import { Fragment, useState, type ReactNode } from 'react';
import type { ClaudeFinding, ClaudeReviewStandings, ClaudeTeamPoint, ClaudeTeammatePoster, ClaudeTeammateReview } from '@pierre-review/shared';
import { useMe } from '../hooks/useTriage.js';
import { dateTime, safeExternalUrl } from '../lib/ui.js';
import { REVIEW_ITEM_GROUP } from '../lib/reviewStyles.js';
import {
  earlierBlockLine,
  itemShows,
  pointCard,
  raisedByLabel,
  reviewListCells,
  reviewListLine,
  REVIEWS_LIST_MAX,
  standingLine,
  standingRows,
  teamFindingRows,
  visibleReviewItems,
  type FindingCard,
  type RaisedBy,
  type ReviewListItem,
  type ShownReview,
} from '../lib/teamReview.js';
import { FOCUS_RING, cx } from './ui/index.js';
import { ChevronIcon, ExternalLinkIcon } from './Icons.js';
import { CopyButton } from './CopyButton.js';
import { pushedCommitHref } from '../lib/pushedSince.js';
import { InfoButton } from './InfoModal.js';
import { ReviewSection, SectionCount } from './ReviewSection.js';
import { teammateVersionLines } from '../lib/teammateReviews.js';
import { TeammateAvatar } from './TeammateReviews.js';

// THE AI REVIEW TAB'S TEAM LAYOUT (docs/FRONTEND.md § The AI Review tab → Team layout). The pieces the
// "now" view adds over the reader's own run: where the PR stands (each Limn reviewer's newest verdict),
// every finding on the PR by its state now, and the list of every review. Words and rules:
// lib/teamReview.ts.

/** The reader's avatar (their initials without one). */
function YouAvatar({ size = 16 }: { size?: number }): JSX.Element {
  const me = useMe().data?.user ?? null;
  return <TeammateAvatar poster={{ login: me?.login ?? 'you', displayName: me?.displayName ?? 'You', avatarUrl: me?.avatarUrl ?? null }} size={size} />;
}

function PersonAvatar({ you, poster, size = 16 }: { you: boolean; poster: ClaudeTeammatePoster | null; size?: number }): JSX.Element {
  return you || poster == null ? <YouAvatar size={size} /> : <TeammateAvatar poster={poster} size={size} />;
}

/** "Latest commit 8a8ec14" — linked to the commit on GitHub (under the PR), and copyable. */
function HeadCommitLine({ sha, prUrl }: { sha: string; prUrl: string | null }): JSX.Element {
  const short = sha.slice(0, 7);
  const href = safeExternalUrl(pushedCommitHref(prUrl, sha));
  return (
    <div className="flex items-center gap-2 text-meta text-ui-mute" data-testid="review-head-commit">
      <span>Latest commit</span>
      {href != null ? (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          title={`${sha} on GitHub`}
          className={cx('rounded-ui font-mono font-medium text-ui-ink underline decoration-dotted underline-offset-2 hover:decoration-solid', FOCUS_RING)}
        >
          {short}
        </a>
      ) : (
        <span className="font-mono font-medium text-ui-ink" title={sha}>
          {short}
        </span>
      )}
      <CopyButton text={sha} what="commit sha" title="Copy the full commit sha" />
    </div>
  );
}

/**
 * TEAMMATES ON AN OLD LIMN (docs/TEAM-REVIEW.md § 12): "Robin is on Limn 0.1.188 — update for
 * still-open replies and claim fixes." Read from the `lv=` on each teammate's newest review here.
 */
export function TeammateVersionNotes({ reviews }: { reviews: readonly ClaudeTeammateReview[] | null | undefined }): JSX.Element | null {
  const lines = teammateVersionLines(reviews);
  if (lines.length === 0) return null;
  return (
    <ul className="space-y-0.5" data-testid="teammate-version-notes">
      {lines.map((l) => (
        <li key={l} className="text-meta text-ui-warn">
          {l}
        </li>
      ))}
    </ul>
  );
}

/** Every finding id a point's row stands for: its own, and everyone's who raised it too. */
export function pointIds(p: Pick<ClaudeTeamPoint, 'findingId' | 'alsoRaisedBy'>): number[] {
  return [p.findingId, ...p.alsoRaisedBy.map((o) => o.findingId)];
}

/**
 * The findings that are no longer open, collapsed under ONE heading: "Resolved or addressed (n)".
 * Shared by the team layout and a past run's plain list.
 */
export function ResolvedGroup({ count, children }: { count: number; children: ReactNode }): JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={cx('hit inline-flex items-center gap-1 text-meta font-medium text-ui-ink', FOCUS_RING)}
      >
        <ChevronIcon dir={open ? 'down' : 'right'} className="shrink-0" />
        Resolved or addressed ({count})
      </button>
      {open && (
        <ul className={`mt-1.5 ${REVIEW_ITEM_GROUP}`} data-testid="team-findings-closed">
          {children}
        </ul>
      )}
    </div>
  );
}

/**
 * FINDINGS BY THEIR STATE NOW, across every review on the PR (`teamView.allFindings`): "Open", then a
 * collapsed "Resolved or addressed (n)" saying why each one closed. Every row names who raised it.
 * EVERY ROW IS THE READER'S OWN CARD (`FindingRow`): the latest run's own findings keep Post / Reword /
 * Ignore (`renderOwn`); every other point is drawn by `renderPoint` from `pointCard` — the same
 * fields, Copy, and "Post reminder" on a teammate's open point. Each renderer gets the finding ids the
 * row stands for, so the caller can hang what the latest run said about it on the row (the one-line
 * how, the reply; there is no separate "Previous review" section). `moreOpen` / `moreClosed`: the
 * earlier findings no row here shows, in the same groups.
 */
export function TeamFindingsSection({
  points,
  ownFindings,
  hiddenFindingIds,
  pairReviewIds,
  renderOwn,
  renderPoint,
  pills,
  moreOpen = [],
  moreClosed = [],
  openNote = null,
}: {
  points: readonly ClaudeTeamPoint[];
  // The latest run's own findings shown in this list (story-placed ones already left out).
  ownFindings: readonly ClaudeFinding[];
  // Findings shown elsewhere (under Story check): left out here.
  hiddenFindingIds: ReadonlySet<number>;
  pairReviewIds: ReadonlySet<number>;
  renderOwn: (f: ClaudeFinding, raisedBy: RaisedBy | null, ids: readonly number[]) => JSX.Element;
  renderPoint: (card: FindingCard, raisedBy: RaisedBy, ids: readonly number[]) => JSX.Element;
  pills?: ReactNode;
  moreOpen?: readonly JSX.Element[];
  moreClosed?: readonly JSX.Element[];
  // Under the open rows (the earlier findings the latest run did not check, by reason).
  openNote?: ReactNode;
}): JSX.Element {
  const { open, closed } = teamFindingRows(points, ownFindings, hiddenFindingIds);
  const rows = open.map((e) => {
    if (e.kind === 'own') return { key: `o-${e.finding.id}`, el: renderOwn(e.finding, null, [e.finding.id]) };
    const p = e.point;
    const by = raisedByLabel(p, pairReviewIds);
    const ids = pointIds(p);
    return {
      key: `p-${p.findingId}`,
      el: e.own != null ? renderOwn(e.own, by, ids) : <Fragment key={`p-${p.findingId}`}>{renderPoint(pointCard(p), by, ids)}</Fragment>,
    };
  });
  const openCount = rows.length + moreOpen.length;
  return (
    <ReviewSection
      title="Findings"
      section="findings"
      pills={
        <>
          <SectionCount>{`${openCount} open`}</SectionCount>
          {pills}
        </>
      }
    >
      <div className="space-y-3" data-testid="team-findings">
        <div className="space-y-1.5">
          <h4 className="text-meta font-medium text-ui-mute">Open</h4>
          {openCount > 0 ? (
            <ul className={REVIEW_ITEM_GROUP}>
              {rows.map((r) => r.el)}
              {moreOpen}
            </ul>
          ) : (
            <div className="text-meta text-ui-mute">Nothing open.</div>
          )}
          {openNote}
        </div>
        <ResolvedGroup count={closed.length + moreClosed.length}>
          {closed.map((p) => (
            <Fragment key={`c-${p.findingId}`}>{renderPoint(pointCard(p), raisedByLabel(p, pairReviewIds), pointIds(p))}</Fragment>
          ))}
          {moreClosed}
        </ResolvedGroup>
      </div>
    </ReviewSection>
  );
}

/**
 * THE REVIEW HISTORY RAIL (docs/FRONTEND.md § The AI Review tab → The review history rail): every review on
 * the PR as points on ONE vertical line down the left of the tab, newest at the top.
 *
 *   closed (the start)  a narrow strip: the button that opens it, then one dot per review on the line. The
 *                       dot of the review on screen is filled. A dot opens its review.
 *   open                FIRST "Latest review by each person" — where the PR stands now: the PR's latest
 *                       commit, each Ensemble reviewer's newest verdict, an earlier Request changes still in
 *                       force flagged under its row. It reads the same whichever review is on screen. THEN
 *                       "Reviews on this PR": each point with who, the outcome, when, the commit and what ran it.
 *
 * ⚠ IT STAYS OPEN UNTIL THE READER CLOSES IT: picking a review never closes it, and the choice is remembered
 * in this browser (the tab owns that; lib/reviewTabQueue.ts `REVIEW_HISTORY_KEY`). The newest REVIEWS_LIST_MAX
 * show; "Show all n" opens the rest. The now row is the reader's latest review (`nowKey`, by identity — a
 * newer replies pass sits above it and opens as a past run); any other opens that review read-only. A
 * DECISION-ONLY row (a teammate's replies pass) opens nothing here: it links to GitHub.
 * Under `md` there is no room beside the tab: closed draws nothing (the band's "Review 2 of 2" opens it) and
 * open draws the same list as a block above the review.
 */
export function ReviewHistoryRail({
  items,
  nowKey,
  shown,
  countLine,
  onShow,
  open,
  onToggle,
  standings,
  headSha,
  prUrl,
}: {
  items: readonly ReviewListItem[];
  nowKey: string | null;
  // null = now.
  shown: ShownReview | null;
  countLine: string | null;
  onShow: (target: ShownReview | null) => void;
  open: boolean;
  onToggle: () => void;
  // Each reviewer's newest verdict: where the PR stands NOW, whichever review is on screen.
  standings: ClaudeReviewStandings | null | undefined;
  // The PR's synced head (full sha); null when not synced.
  headSha: string | null;
  prUrl: string | null;
}): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const visible = visibleReviewItems(items, expanded);
  const isCurrent = (item: ReviewListItem): boolean => (shown == null ? item.key === nowKey : itemShows(item, shown));
  const lineOf = (item: ReviewListItem): string => `${item.who} · ${reviewListLine(item)}`;

  if (!open) {
    const more = items.length - visible.length;
    return (
      <nav
        aria-label="Review history"
        className="flex w-7 shrink-0 flex-col items-center gap-1 self-start max-md:hidden md:sticky md:top-2"
        data-testid="review-history-rail"
        data-open="false"
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={false}
          aria-label="Show the review history"
          title="Show the review history"
          className={cx('inline-flex h-7 w-7 items-center justify-center rounded-ui text-ui-mute hover:bg-ui-hover hover:text-ui-ink', FOCUS_RING)}
          data-testid="review-history-toggle"
        >
          <ChevronIcon dir="right" size={12} />
        </button>
        <ol className="relative flex flex-col items-center" data-testid="review-history-dots">
          <span aria-hidden className="absolute inset-y-3 left-1/2 w-px -translate-x-1/2 bg-ui-mute/50" />
          {visible.map((item) => {
            const current = isCurrent(item);
            const target = item.target;
            const dot = (
              <span
                aria-hidden
                className={cx(
                  'relative block rounded-full',
                  target == null ? 'h-1.5 w-1.5 bg-ui-mute' : current ? 'h-2.5 w-2.5 bg-ui-accent' : 'h-2 w-2 border border-ui-mute bg-ui-bg',
                )}
              />
            );
            return (
              <li key={item.key} className="relative">
                {target == null ? (
                  <span title={lineOf(item)} className="flex h-4 w-6 items-center justify-center">
                    {dot}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onShow(item.key === nowKey ? null : target)}
                    aria-current={current ? 'true' : undefined}
                    aria-label={lineOf(item)}
                    title={lineOf(item)}
                    className={cx('flex h-6 w-6 items-center justify-center rounded-ui hover:bg-ui-hover', FOCUS_RING)}
                  >
                    {dot}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
        {more > 0 && (
          <button
            type="button"
            onClick={onToggle}
            title={`Show all ${items.length} reviews`}
            className={cx('rounded-ui px-1 text-meta tabular-nums text-ui-mute hover:text-ui-ink', FOCUS_RING)}
          >
            +{more}
          </button>
        )}
      </nav>
    );
  }

  const rows = standingRows(standings);
  const closeButton = (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded
      aria-label="Hide the review history"
      title="Hide the review history"
      className={cx('inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-ui text-ui-mute hover:bg-ui-hover hover:text-ui-ink', FOCUS_RING)}
      data-testid="review-history-toggle"
    >
      <ChevronIcon dir="left" size={12} />
    </button>
  );
  // FIRST: where the PR stands now. It heads the rail, so its row carries the button that closes it.
  const hasLatest = rows.length > 0 || headSha != null;
  return (
    <nav
      aria-label="Review history"
      className="shrink-0 space-y-3 self-start rounded-ui bg-ui-surface p-3 max-md:mb-4 md:sticky md:top-2 md:max-h-[calc(100vh-7rem)] md:w-72 md:overflow-y-auto"
      data-testid="review-history-rail"
      data-open="true"
    >
      {hasLatest && (
        <div className="space-y-1.5" data-testid="review-latest-block">
          <div className="flex items-center gap-1.5">
            <h3 className="whitespace-nowrap text-meta font-semibold text-ui-ink">Latest review by each person</h3>
            <InfoButton title="Latest review by each person">
              <p>The PR’s latest commit, and each person’s newest Ensemble review: when, on which commit, and what it said.</p>
              <p>
                GitHub keeps a Request changes in force until it is dismissed, or the same person approves or
                requests changes again. A Comment does not replace it. If an earlier Request changes still blocks
                the merge, it shows under that person’s row.
              </p>
            </InfoButton>
            <span className="ml-auto">{closeButton}</span>
          </div>
          {headSha != null && <HeadCommitLine sha={headSha} prUrl={prUrl} />}
          {rows.length > 0 && (
            <ul className="space-y-1.5" data-testid="review-standings" aria-label="Latest review by each person">
              {rows.map((r) => (
                <li key={r.key} title={`${standingLine(r)}${r.at != null ? ` · ${dateTime(r.at)}` : ''}`} className="text-meta" data-blocking={r.blocking || undefined}>
                  <span className="flex items-center gap-1.5">
                    <PersonAvatar you={r.you} poster={r.poster} size={14} />
                    <span className="truncate font-medium text-ui-ink">{r.name}</span>
                    <span className={cx('min-w-0 flex-1 truncate', r.blocking && r.earlierBlock == null ? 'text-ui-danger' : 'text-ui-ink')}>{r.verdict}</span>
                  </span>
                  <span className="block truncate pl-[20px] text-ui-mute">
                    <span className="tabular-nums">{r.day}</span>
                    {r.sha != null && r.sha !== '' && <span className="font-mono tabular-nums">{` · ${r.sha}`}</span>}
                  </span>
                  {r.earlierBlock != null && (
                    <span className="block pl-[20px] text-ui-danger" data-testid="review-standing-block">
                      {earlierBlockLine(r.earlierBlock)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {/* THEN every review, newest first. */}
      <div className={cx('space-y-3', hasLatest && 'border-t border-ui-line pt-3')} data-testid="review-list-block">
        <div className="flex items-center gap-2">
          <h3 className="min-w-0 flex-1 text-meta font-semibold text-ui-ink">Reviews on this PR</h3>
          {!hasLatest && closeButton}
        </div>
      {countLine != null && (
        <div className="text-meta text-ui-mute" data-testid="review-count">
          {countLine}
        </div>
      )}
      {items.length > 0 && (
        <ol data-testid="reviews-on-pr">
          {visible.map((item, i) => {
            const current = isCurrent(item);
            const target = item.target;
            const c = reviewListCells(item);
            const failed = item.status === 'failed';
            const body = (
              <>
                <span className="flex h-[19px] w-[19px] shrink-0 items-center justify-center">
                  <span
                    aria-hidden
                    className={cx(
                      'relative z-10 block rounded-full',
                      target == null ? 'h-1.5 w-1.5 bg-ui-mute' : current ? 'h-2.5 w-2.5 bg-ui-accent' : 'h-2 w-2 border border-ui-mute bg-ui-surface',
                    )}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <PersonAvatar you={item.you} poster={item.poster} size={14} />
                    <span className="truncate font-medium text-ui-ink">{item.who}</span>
                    <span className={cx('min-w-0 flex-1 truncate', failed ? 'text-ui-danger' : 'text-ui-ink')}>{c.outcome}</span>
                  </span>
                  <span className="block break-words text-ui-mute">
                    <span className="tabular-nums">{c.day}</span>
                    {c.sha !== '' && <span className="font-mono tabular-nums">{` · ${c.sha}`}</span>}
                    {c.what !== '' && ` · ${c.what}`}
                  </span>
                </span>
              </>
            );
            // THE LINE, one piece per row, over the row's ground and under its dot: from the first dot to the last.
            const first = i === 0;
            const last = i === visible.length - 1;
            const line = visible.length > 1 && (
              <span
                aria-hidden
                className={cx(
                  'pointer-events-none absolute left-[9px] w-px bg-ui-mute/50',
                  first ? 'bottom-0 top-[14px]' : last ? 'top-0 h-[14px]' : 'inset-y-0',
                )}
              />
            );
            const title = `${lineOf(item)} · ${dateTime(item.at)}`;
            if (target == null) {
              // A DECISION-ONLY row (a teammate's replies pass): nothing to open in Ensemble.
              const href = safeExternalUrl(item.githubUrl);
              return (
                <li key={item.key} title={title} className="relative flex items-start gap-1.5 px-0 py-1 text-meta" data-testid="review-decision-row">
                  {line}
                  {body}
                  {href != null && (
                    <a
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Open this review on GitHub"
                      title="Open on GitHub"
                      className={cx('hit mt-1 inline-flex shrink-0 items-center rounded-ui p-0.5 text-ui-mute hover:text-ui-ink', FOCUS_RING)}
                    >
                      <ExternalLinkIcon size={12} />
                    </a>
                  )}
                </li>
              );
            }
            return (
              <li key={item.key} className="relative">
                <button
                  type="button"
                  aria-current={current ? 'true' : undefined}
                  onClick={() => onShow(item.key === nowKey ? null : target)}
                  title={title}
                  className={cx(
                    'flex w-full items-start gap-1.5 rounded-ui py-1 pr-1.5 text-left text-meta',
                    current ? 'bg-ui-sel' : 'hover:bg-ui-hover',
                    FOCUS_RING,
                  )}
                >
                  {body}
                </button>
                {line}
              </li>
            );
          })}
        </ol>
      )}
      {items.length > REVIEWS_LIST_MAX && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          className={cx('hit inline-flex items-center gap-1 rounded-ui text-meta font-medium text-ui-ink', FOCUS_RING)}
          data-testid="reviews-on-pr-toggle"
        >
          <ChevronIcon dir={expanded ? 'up' : 'down'} className="shrink-0" />
          {expanded ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      )}
      </div>
    </nav>
  );
}

/** Above a past review: who and when, read-only, and the way back. */
export function PastReviewBar({ label, onBack }: { label: string; onBack: () => void }): JSX.Element {
  return (
    <div
      className="flex flex-wrap items-center gap-2 rounded-ui bg-ui-raise px-3 py-2 text-body text-ui-ink"
      data-testid="past-review-bar"
    >
      <span className="min-w-0 flex-1">{label}</span>
      <button
        type="button"
        onClick={onBack}
        className={cx('inline-flex h-7 items-center rounded-ui px-2 text-meta font-medium text-ui-ink hover:bg-ui-hover touch:h-10', FOCUS_RING)}
      >
        Back to now
      </button>
    </div>
  );
}
