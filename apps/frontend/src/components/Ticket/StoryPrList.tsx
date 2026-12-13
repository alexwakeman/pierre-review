// THE STORY VIEW'S PULL REQUESTS (docs/FRONTEND.md § The story view → Pull requests): ONE LINE per pull
// request — its number and title (a button that opens it), author and size, then its facts with THE
// STRICTER FIRST (`orderPrFacts`): the AI review's verdict with its worst count, CI, the merge fact
// (`mergeVerdict`, the one resolver) — and "Open review". The AI Review tab is one press away; the
// story view does not repeat it as chips. Merged pull requests follow as lines of their own; the ones
// closed without merging stay folded. The heading carries the story's build action
// (StoryBuild/StoryBuildEntry.tsx); "What each PR adds" sits under the list.
//
// No request of its own: the AI review states are ONE batched read over the listed open PRs (the
// read the old Open PRs cards made here).
import { useId, useState, type ReactNode } from 'react';
import { landsAfterOf, type ClaudeReviewPrState, type TicketMergedPr, type TimelinePr, type User } from '@pierre-review/shared';
import { reviewCellFor, severityPills, ownSummaryFor, leadVerdictText } from '../../lib/claudeReviewColumn.js';
import { orderPrFacts, type PrFact, type PrFactTone } from '../../lib/storyLedger.js';
import { CI_META, dateTime, mergeVerdict, mergeVerdictWarning, relativeTime } from '../../lib/ui.js';
import { ChevronIcon, MergeIcon, PullRequestIcon } from '../Icons.js';
import { LineDelta, filesLabel } from '../Activity/PrCardShell.js';
import { LedgerHeading } from './StoryLedger.js';

const MUTED = 'text-ui-mute';
const BTN =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent touch:h-10 touch:px-3';
const FACT_INK: Record<PrFactTone, string> = {
  bad: 'text-ui-danger',
  warn: 'text-ui-warn',
  ok: 'text-ui-success',
  neutral: 'text-ui-ink',
};

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** The AI review's fact: the verdict and its worst count ("Request changes · 1 blocker"); "Reviewing…"
 *  while one runs; null when there is none (never reviewed: "Open review" is the way in). */
export function reviewFact(state: ClaudeReviewPrState | undefined): PrFact | null {
  const cell = reviewCellFor(state, false);
  if (cell.kind === 'running' || cell.kind === 'queued') return { key: 'review', text: 'AI review running', tone: 'neutral' };
  if (cell.kind === 'start') return cell.failed ? { key: 'review', text: 'AI review failed', tone: 'warn' } : null;
  if (cell.kind !== 'done') return null;
  const summary = ownSummaryFor(cell, state);
  const worst = summary != null ? severityPills(summary)[0] : undefined;
  const verdict = `AI review: ${leadVerdictText(cell)}`;
  const tone: PrFactTone = cell.verdict === 'REQUEST_CHANGES' ? 'bad' : cell.verdict === 'APPROVE' ? 'ok' : 'neutral';
  return { key: 'review', text: worst != null ? `${verdict} · ${worst.label}` : verdict, tone };
}

function ciFact(pr: TimelinePr): PrFact | null {
  const meta = CI_META[pr.ciStatus];
  if (meta == null) return null;
  const tone: PrFactTone = pr.ciStatus === 'failure' || pr.ciStatus === 'error' ? 'bad' : pr.ciStatus === 'success' ? 'ok' : 'neutral';
  return { key: 'ci', text: meta.label, tone };
}

function mergeFact(pr: TimelinePr): PrFact | null {
  const input = { mergeable: pr.mergeable, mergeStateStatus: pr.mergeStateStatus, isDraft: pr.isDraft, landsAfter: landsAfterOf(pr.branchStack) };
  const v = pr.isDraft ? mergeVerdictWarning(input) : mergeVerdict(input);
  if (v == null || v.verdict === 'unknown' || v.verdict === 'draft') return null;
  const tone: PrFactTone = v.tone === 'muted' ? 'neutral' : v.tone;
  return { key: 'merge', text: v.label, tone };
}

function OpenPrLine({
  pr,
  repoName,
  author,
  review,
  onOpen,
  onOpenReview,
}: {
  pr: TimelinePr;
  repoName: string;
  author: User | undefined;
  review: ClaudeReviewPrState | undefined;
  onOpen: () => void;
  onOpenReview: (() => void) | null;
}): JSX.Element {
  const facts = orderPrFacts([reviewFact(review), ciFact(pr), mergeFact(pr)]);
  const short = repoName.includes('/') ? repoName.slice(repoName.indexOf('/') + 1) : repoName;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5" data-story-pr={pr.id}>
      <div className="min-w-0 flex-1 basis-72">
        <button
          type="button"
          onClick={onOpen}
          className="flex max-w-full min-w-0 items-baseline gap-1.5 rounded-ui text-left hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent"
        >
          <PullRequestIcon size={12} className={`shrink-0 self-center ${MUTED}`} aria-hidden />
          <span className={`shrink-0 font-mono text-meta ${MUTED}`} title={repoName}>
            {short}#{pr.number}
          </span>
          <span className="min-w-0 truncate text-body font-medium text-ui-ink" title={pr.title}>
            {pr.title}
          </span>
          {pr.isDraft && <span className={`shrink-0 text-meta ${MUTED}`}>Draft</span>}
        </button>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-meta text-ui-mute">
          {author != null && <span>{author.displayName ?? author.githubLogin}</span>}
          {author != null && <Dot />}
          <span>{filesLabel(pr.changedFiles)}</span>
          <LineDelta additions={pr.additions} deletions={pr.deletions} />
          {facts.map((f) => (
            <span key={f.key} className="inline-flex items-center gap-1.5">
              <Dot />
              <span className={`${FACT_INK[f.tone]} ${f.key === 'review' ? 'font-semibold' : ''}`}>{f.text}</span>
            </span>
          ))}
        </p>
      </div>
      {onOpenReview != null && (
        <button type="button" className={BTN} onClick={onOpenReview}>
          Open review
        </button>
      )}
    </li>
  );
}

function Dot(): JSX.Element {
  return (
    <span aria-hidden className="decorative-mark text-ui-faint">
      ·
    </span>
  );
}

function MergedPrLine({ pr, onOpen }: { pr: TicketMergedPr; onOpen: () => void }): JSX.Element {
  const short = pr.repoFullName.includes('/') ? pr.repoFullName.slice(pr.repoFullName.indexOf('/') + 1) : pr.repoFullName;
  return (
    <li className="px-3 py-2.5" data-story-pr={pr.prId}>
      <button
        type="button"
        onClick={onOpen}
        className="flex max-w-full min-w-0 items-baseline gap-1.5 rounded-ui text-left hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent"
      >
        <MergeIcon size={12} className={`shrink-0 self-center ${MUTED}`} aria-hidden />
        <span className={`shrink-0 font-mono text-meta ${MUTED}`} title={pr.repoFullName}>
          {short}#{pr.number}
        </span>
        <span className="min-w-0 truncate text-body font-medium text-ui-ink" title={pr.title}>
          {pr.title}
        </span>
      </button>
      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-meta text-ui-mute">
        {pr.authorLogin != null && (
          <>
            <span>{pr.authorDisplayName ?? pr.authorLogin}</span>
            <Dot />
          </>
        )}
        <span title={`Merged ${dateTime(pr.mergedAt)}`}>Merged {relativeTime(pr.mergedAt)}</span>
      </p>
    </li>
  );
}

export function StoryPrList({
  open,
  merged,
  closed,
  outside,
  truncated,
  usersById,
  repoNameById,
  reviewStates,
  onOpenPr,
  onOpenMerged,
  onOpenReview,
  action,
  after,
}: {
  open: readonly TimelinePr[];
  merged: readonly TicketMergedPr[];
  closed: readonly TimelinePr[];
  /** PRs on the ticket in other workspaces (counted, never listed). */
  outside: number;
  truncated: boolean;
  usersById: ReadonlyMap<number, User>;
  repoNameById: ReadonlyMap<number, string>;
  reviewStates: ReadonlyMap<number, ClaudeReviewPrState>;
  onOpenPr: (pr: TimelinePr) => void;
  onOpenMerged: (pr: TicketMergedPr) => void;
  /** Opens the PR's AI Review tab; null where agentic AI is off. */
  onOpenReview: ((pr: TimelinePr) => void) | null;
  /** The heading's action (the story's build entry). */
  action?: ReactNode;
  /** Under the list ("What each PR adds"). */
  after?: ReactNode;
}): JSX.Element {
  const headingId = useId();
  const total = open.length + merged.length + closed.length;
  return (
    <section aria-labelledby={headingId} className="space-y-2" data-testid="story-prs">
      <LedgerHeading id={headingId} title="Pull requests" count={total > 0 ? total : undefined} trailing={action != null ? <>{action}</> : null} />
      {open.length + merged.length > 0 && (
        <ul className="divide-y divide-ui-line overflow-hidden rounded-ui bg-ui-surface" aria-labelledby={headingId}>
          {open.map((pr) => (
            <OpenPrLine
              key={pr.id}
              pr={pr}
              repoName={repoNameById.get(pr.repoId) ?? ''}
              author={pr.authorId != null ? usersById.get(pr.authorId) : undefined}
              review={reviewStates.get(pr.id)}
              onOpen={() => onOpenPr(pr)}
              onOpenReview={onOpenReview != null ? () => onOpenReview(pr) : null}
            />
          ))}
          {merged.map((pr) => (
            <MergedPrLine key={pr.prId} pr={pr} onOpen={() => onOpenMerged(pr)} />
          ))}
        </ul>
      )}
      {total === 0 && (
        <p className={`px-1 text-body ${MUTED}`}>
          {outside > 0
            ? `No pull requests in this workspace. ${plural(outside, 'pull request')} in other workspaces.`
            : 'No pull requests for this ticket yet.'}
        </p>
      )}
      {total > 0 && outside > 0 && <p className={`px-1 text-meta ${MUTED}`}>{plural(outside, 'pull request')} in other workspaces.</p>}
      {truncated && <p className="px-1 text-meta text-ui-warn">Showing the latest pull requests only.</p>}
      {closed.length > 0 && <ClosedList prs={closed} repoNameById={repoNameById} onOpenPr={onOpenPr} />}
      {after}
    </section>
  );
}

/** The ticket's PRs closed without merging: collapsed, one compact row each. */
function ClosedList({
  prs,
  repoNameById,
  onOpenPr,
}: {
  prs: readonly TimelinePr[];
  repoNameById: ReadonlyMap<number, string>;
  onOpenPr: (pr: TimelinePr) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <div className="space-y-1.5 px-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-ui px-1 py-0.5 text-meta font-medium text-ui-mute hover:text-ui-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent touch:min-h-10"
      >
        <ChevronIcon dir={open ? 'down' : 'right'} size={12} />
        Closed without merging ({prs.length})
      </button>
      <ul id={listId} hidden={!open} aria-label="Closed pull requests" className="space-y-1">
        {prs.map((pr) => (
          <li key={pr.id}>
            <button
              type="button"
              onClick={() => onOpenPr(pr)}
              className="block w-full rounded-ui bg-ui-surface px-3 py-1.5 text-left hover:bg-ui-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent touch:min-h-11"
            >
              <span className="block min-w-0 break-words text-body font-medium text-ui-ink">{pr.title}</span>
              <span className="mt-0.5 block text-meta text-ui-mute">
                <span className="font-mono">
                  {repoNameById.get(pr.repoId) ?? ''}#{pr.number}
                </span>
                {pr.closedAt != null && <span title={`Closed ${dateTime(pr.closedAt)}`}> · closed {relativeTime(pr.closedAt)}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
