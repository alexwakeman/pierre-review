import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMe } from '../hooks/useTriage.js';
import { useQueryClient } from '@tanstack/react-query';
import type {
  ClaudeFollowUpItem,
  AiProviderId,
  ClaudeFinding,
  ClaudeThreadAssessment,
  ClaudeThreadAssessmentCounts,
  ClaudeTeammatePoster,
  ClaudeTeammateReview,
  ClaudeTeamPoint,
  ClaudeTeamReviewView,
  ClaudeFindingSeverity,
  ClaudeFindingSide,
  ClaudeReview,
  ClaudeReviewStatusResponse,
  ClaudeReviewVerdict,
  ReviewPostMode,
  PrDetail,
  PrFilesResponse,
  ReviewDocReference,
  User,
} from '@pierre-review/shared';
import {
  aiProviderName,
  aiRunLabel,
  aiRunProvider,
  aiRunProviderName,
  CLAUDE_FINDING_LENS_LABELS,
  DEFAULT_CLAUDE_REVIEW_MODEL,
  findingSourceLabel,
  followUpSentence,
  followUpLeftOutSentence,
  pairHalfFailedLine,
  pairModelsLabel,
  sonarGateItems,
} from '@pierre-review/shared';
import { relativeTime, safeExternalUrl } from '../lib/ui.js';
import { useRunCostText } from '../hooks/useAiBudget.js';
import { useChatPreferredProvider, useReviewModelPick } from '../hooks/useModelPick.js';
import {
  closedReason,
  earlierBlockLine,
  itemShows,
  nowReviewKey,
  newestReviewKey,
  nextShownReview,
  pairReviewIdsOf,
  pointCard,
  providersLabel,
  raisedByLabel,
  reviewListLine,
  reviewsOnPr,
  standingRows,
  teamFindingRows,
  teammateFindingCard,
  type FindingCard,
  type RaisedBy,
  type ShownReview,
} from '../lib/teamReview.js';
import { findingAuthorName, reviewByName, threadsByName } from '../lib/reviewAuthor.js';
import { pairRunningLabel } from '../lib/modelPick.js';
import {
  autoLiftLine,
  approvalWithdrawLines,
  teammateLiftLines,
  autoPostFailureLine,
  autoPostSkipLine,
  autoResolveLabel,
  autoVerdictLine,
  notApprovedLine,
  canPostReminder,
  effectivePost,
  postedChipLabel,
  reminderChipLabel,
} from '../lib/autoPost.js';
import { unlockReviewSound } from '../lib/sound.js';
import { useAiCapabilities, useAiProviderName } from '../hooks/useAiCapabilities.js';
import { AiRunGate } from './AiSetup.js';
import { AiBudgetMeter } from './AiBudget.js';
import { cx, FOCUS_RING, Menu, MetaToggle } from './ui/index.js';
import {
  pressedPostLine,
  readReviewPostMode,
  REVIEW_POST_MODE_LABEL,
  reviewRunButtonLabel,
  writeReviewPostMode,
} from '../lib/reviewPostMode.js';
import { PastReviewBar, ReviewHistoryRail, TeammateVersionNotes, pointIds } from './TeamReviewLayout.js';
import { useFilters } from '../store/filters.js';
import {
  useCancelReview,
  useClaudeReview,
  useClaudeReviewById,
  useClaudeReviewStream,
  useClaudeReviewStarting,
  useGenerateReview,
  isAutoReviewHoldError,
  usePostFinding,
  useUpdateFinding,
} from '../hooks/useClaudeReview.js';
import { useClaudeReviewSeen } from '../hooks/useClaudeReviewSeen.js';
import { highlightBlock, languageForPath } from '../lib/hljsLines.js';
import { hunkLineMarker, useHunkHighlight } from './DiffHunk.js';
import { writeClipboard } from './CopyButton.js';
import { copyFindingsLabel, copyableFindings, findingsMarkdown } from '../lib/findingsMarkdown.js';
import { Markdown } from './Markdown.js';
import { MentionTextarea } from './MentionTextarea.js';
import { ReviewChatSection, SendToChatButton, type ChatPinTarget } from './ClaudeReviewChat.js';
import { useReviewChatPins } from '../store/reviewChatPins.js';
import { ClickPopover, InfoButton } from './InfoModal.js';
import { MENU_ROW, MENU_ROW_ICON } from './ui/Menu.js';
import {
  ArrowIcon,
  CaretIcon,
  CheckIcon,
  CopyIcon,
  InfoIcon,
  ChevronIcon,
  ExternalLinkIcon,
  PencilIcon,
  RefreshIcon,
  WrenchIcon,
  CommentIcon,
  WarningIcon,
} from './Icons.js';
import { VerdictIcon } from './VerdictIcon.js';
import { AutoFixQueuePanel } from './AutoFixQueuePanel.js';
import { RegenProgressBar } from './Activity/RegenProgressBar.js';
import { VERDICT_PILL } from './Activity/ClaudeReviewCell.js';
import { EarlierFindingNote, FollowUpRow, SettledEarlierRow } from './ClaudeReviewFollowUp.js';
import { ThreadOpenItem } from './ClaudeReviewThreads.js';
import { CheckThreadsButton } from './CheckThreadsButton.js';
import { RepliesCheckLine } from './RepliesCheckLine.js';
import { AiStatusLine } from './AiStatusLine.js';
import {
  AUTO_REVIEW_WAITING_LABEL,
  autoReviewWhyLine,
  autoSweepResultLine,
  failedAutoReviewLine,
} from '../lib/claudeAutoReview.js';
import { useRepos } from '../hooks/useTimeline.js';
import { TeamClaimLine } from './TeamClaimLine.js';
import { TeammateChip } from './TeammateReviews.js';
import { alsoRaisedByFinding, alsoRaisedLabel, followUpItemWritable, leadingTeammateReview, reviewCountLine, teamFindingByLabel, teammateName, teammateVersionLines } from '../lib/teammateReviews.js';
import { useRunAutoReviewSweep, useWorkspaceAutoReview } from '../hooks/useWorkspaceAutoReview.js';
import { CiCheckSection, useCiCheckRows } from './CiCheckSection.js';
import { CiFailureRow } from './ClaudeReviewCiFailures.js';
import { QuietReviewSections } from './ReviewSection.js';
import { ClaudeReviewSonarTools, SonarIssueRow } from './ClaudeReviewSonar.js';
import { ClaudeReviewOpenPointsSection } from './ClaudeReviewOpenPoints.js';
import { ClaudeReviewDiagramsSection } from './ClaudeReviewDiagrams.js';
import { DocCitationLinks, DocReferencesSection } from './DocReferences.js';
import { PrRefText, ReviewPrRefsProvider } from './ReviewPrRefs.js';
import { REVIEW_ITEM_CARD, REVIEW_ITEM_TITLE, REVIEW_META } from '../lib/reviewStyles.js';
import { reviewTexts, type KnownPr } from '../lib/reviewPrRefs.js';
import { TicketCoverageSection } from './TicketCoverage.js';
import { useTicketReviews } from '../hooks/useTicketReview.js';
import { useCiReview } from '../hooks/useCiReview.js';
import { usePrSonar } from '../hooks/useSonar.js';
import { useClaudeReviewChat } from '../hooks/useClaudeReviewChat.js';
import { legacyOnlyEntries } from '../lib/ticketStory.js';
import { reviewCurrency, type ReviewCurrency } from '../lib/claudeReviewColumn.js';
import {
  ALREADY_POSTED_CHIP,
  RERAISED_CHIP,
  SEVERITY_CLASS,
  alreadyPostedReraiseIds,
  reraisedStatusByFindingId,
  sortFindingsForDisplay,
  placeStoryFindings,
  storyChipLabel,
  VERDICT_CLASS,
  withoutPraise,
  settledEarlierRows,
  earlierNotes,
  earlierNoteFor,
  unplacedEarlier,
  type ReraisedStatus,
} from '../lib/claudeReviewFollowUp.js';
import {
  ciQueueItem,
  findingSeverityGroup,
  foldSameIssue,
  followUpGroup,
  followUpMark,
  pointQueueItem,
  queueCounts,
  sonarQueueItem,
  threadQueueItem,
} from '../lib/reviewQueue.js';
import { pointSameIssueEdges, reviewSameIssueEdges, type SameIssueEdge } from '@pierre-review/shared';
import {
  ciKindLine,
  findingKindLine,
  legacyCiQueueItem,
  ownFindingQueueItem,
  reviewPostedLine,
  reviewSwitcherLabel,
  sonarKindLine,
  threadKindLine,
} from '../lib/reviewTabQueue.js';
import { ReviewQueueView, type QueueOnly, type QueueSelectRequest, type ReviewQueueEntry } from './ClaudeReviewQueue.js';
import { attachPostedThreads, PostedThreadSlot, useLiveThreads, type LiveThreads, type OpenThreadInChanges } from './ReviewTabThreads.js';
import { postedThreadRows } from '../lib/prThreadQueue.js';
import { ReviewVerdictBand } from './ClaudeReviewBand.js';
import { AgentActivityLog } from './AgentActivityLog.js';

// "Show this finding in the Changes tab" — supplied by PrDetail, which owns the tab state.
// Optional everywhere below so the tab still renders (link-only, as before) if it is ever
// mounted somewhere that can't switch tabs.
export type OpenInChanges = (
  path: string,
  line: number | null,
  side: ClaudeFindingSide,
  // A POSTED inline finding's thread (computed on read): the jump then opens and flashes that
  // thread's inline pill. Absent ⇒ a plain path/line jump.
  threadId?: number,
) => void;

const shortSha = (sha: string | null): string => (sha ? sha.slice(0, 7) : '—');

const VERDICT_LABEL: Record<ClaudeReviewVerdict, string> = {
  COMMENT: 'Comment',
  REQUEST_CHANGES: 'Request changes',
  APPROVE: 'Approve',
};

// The run's OUTCOME — the header's first pill, the same size as the Open PRs panel's headline.
export function VerdictBadge({ verdict }: { verdict: ClaudeReviewVerdict }): JSX.Element {
  return (
    <span className={`${VERDICT_PILL} ${VERDICT_CLASS[verdict]}`}>
      <VerdictIcon verdict={verdict} size={13} />
      {VERDICT_LABEL[verdict]}
    </span>
  );
}

// The rank + pill palette live in lib/claudeReviewFollowUp.ts, shared with the previous-review
// list so an earlier comment's severity paints the same pill as a current finding's.

// "abc1234 · Claude Opus 5.5 · US$0.42" on an API key, "… · 0.3% of your week" on a Claude
// subscription, "abc1234 · Codex · GPT-6.1 Sol" for a Codex run (`aiRunLabel`, the ONE run label;
// `costText`, the ONE run-cost wording — judged by the run's own provider).

// How a Claude + Codex pair became one review — behind the header's ⓘ only, never narrated.
const PAIR_HOW_TEXT: Record<NonNullable<NonNullable<ClaudeReview['pair']>['how']>, string> = {
  pass: 'Claude and Codex each reviewed this commit. A quick pass merged the two: findings making the same point were kept once, and the verdict was worked out from what is left.',
  code: 'Claude and Codex each reviewed this commit. Their findings are listed together and their summaries joined.',
  single: 'Only one of the two reviews finished, so this is that review.',
};

function metaLine(review: ClaudeReview): string {
  // A skipped run (nothing substantive to review) ran no model: it names none. The cost is behind the
  // run's ⓘ (`runCostLine`), never on the page.
  const parts: string[] = [shortSha(review.headSha)];
  const halves = review.pair?.halves;
  if (halves != null && halves.length > 0) parts.push(pairModelsLabel(halves));
  else if (review.reviewMode !== 'skip') parts.push(aiRunLabel(review.provider, review.model, review.effort));
  return parts.join(' · ');
}

// The run's cost, for its ⓘ only (2026-11-10: no cost chip on the page). A pair: each half's cost in its
// own provider's terms (US$ on an API key, a share of the week on a subscription), never summed. null
// when nothing is known.
function runCostLine(
  review: ClaudeReview,
  costText: (usd: number | null | undefined, provider?: AiProviderId | null) => string | null,
): string | null {
  const halves = review.pair?.halves;
  if (halves != null && halves.length > 0) {
    const parts = halves
      .map((h) => {
        const c = costText(h.costUsd, h.provider);
        return c != null ? `${aiProviderName(h.provider)} ${c}` : null;
      })
      .filter((x): x is string => x != null);
    return parts.length > 0 ? parts.join(' · ') : null;
  }
  return costText(review.costUsd, aiRunProvider(review.provider, review.model));
}

// The reviewed commit against the PR's synced head — the ONE helper the Open PRs card reads too.
// The server's `head` reading wins; an older server (no `head`) falls back to the PR's head.
function currencyOf(review: ClaudeReview, prHeadSha: string | null): ReviewCurrency | null {
  return reviewCurrency({
    reviewedHeadSha: review.headSha,
    currentHeadSha: review.head?.currentHeadSha ?? prHeadSha,
    commitsSince: review.head?.commitsSince ?? null,
  });
}

// The header fact: "On latest commit · abc1234", or "2 newer commits" / "Branch changed" (warn glyph).
function CurrencyPill({ currency, showSha = true }: { currency: ReviewCurrency; showSha?: boolean }): JSX.Element {
  return (
    // Icon + grey words (a fact about the run, not a status that blocks or is ready): only the
    // stale case's warning glyph carries the warn ink.
    <span
      className="inline-flex items-center gap-1 py-0.5 text-meta font-medium text-ui-mute"
      title={currency.title}
    >
      {currency.tone === 'current' ? (
        <CheckIcon size={12} className="text-ui-faint" />
      ) : (
        <WarningIcon size={12} className="text-ui-warn" />
      )}
      {currency.label}
      {showSha && currency.tone === 'current' && <span className="font-mono">· {currency.sha}</span>}
    </span>
  );
}

const PHASE_LABEL: Record<string, string> = {
  cloning: 'Cloning the worktree',
  fetching_diff: 'Fetching the diff',
  deciding: 'Deciding scope',
  reviewing: 'Reviewing',
  persisting: 'Saving findings',
  // A Claude + Codex pair's end (docs/CLAUDE-REVIEW.md § Claude + Codex → One review).
  merging: 'Merging the two reviews…',
};

// Map the live run status to a determinate 0–100 reading for the progress bar. The
// discrete phases are honest checkpoints; 'reviewing' is the long tail, so it eases
// from its base toward 90% as the agent's activity log grows (real motion, not a
// timer guess). Returns null → the bar falls back to its indeterminate easing.
function reviewProgressPct(
  status: ClaudeReviewStatusResponse | null,
): number | null {
  if (status == null) return null;
  if (status.status === 'queued') return 5;
  const phase = status.progress?.phase;
  if (phase == null) return 8; // running, first phase not yet reported
  switch (phase) {
    case 'fetching_diff':
      return 15;
    case 'deciding':
      return 28;
    case 'cloning':
      return 42;
    case 'reviewing': {
      const n = status.progress?.recentActivity?.length ?? 0;
      return Math.min(90, 55 + n * 3);
    }
    case 'persisting':
      return 95;
    default:
      return null;
  }
}

// Compact token count: 1234 → "1.2k", 1_200_000 → "1.2M".
function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

// Token/cost breakdown for a finished run — the SAME shape as the live readout, so
// the running tally visibly settles into the final figures. Surfaces the cache
// split (read vs write), the hidden driver of a multi-turn run's cost. Renders
// nothing for a 'skip' run / older rows with no token data.
function UsageBreakdown({ review }: { review: ClaudeReview }): JSX.Element | null {
  const { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens } =
    review;
  const total =
    (inputTokens ?? 0) +
    (outputTokens ?? 0) +
    (cacheReadTokens ?? 0) +
    (cacheCreationTokens ?? 0);
  if (total <= 0) return null;

  // The mark and the words are SEPARATE fields. `label` stays a plain string (so any
  // future consumer that concatenates it still can), and the pictograph is an icon that
  // inherits the row's colour instead of an arrow glyph at whatever advance width the
  // platform font picked.
  const items: {
    key: string;
    icon: JSX.Element;
    label: string;
    value: number;
    title: string;
  }[] = [];
  if (outputTokens != null)
    items.push({
      key: 'out',
      icon: <ArrowIcon dir="down" size={11} />,
      label: 'out',
      value: outputTokens,
      title: 'Output tokens generated (billed at the output rate — the priciest per token)',
    });
  if (inputTokens != null)
    items.push({
      key: 'in',
      icon: <ArrowIcon dir="up" size={11} />,
      label: 'in',
      value: inputTokens,
      title: 'New (uncached) input tokens',
    });
  if (cacheReadTokens != null)
    items.push({
      key: 'cr',
      icon: <RefreshIcon size={11} />,
      label: 'cache read',
      value: cacheReadTokens,
      title:
        'Cached input tokens re-read each turn — billed at ~10% of the input rate, but the volume driver of a multi-turn run',
    });
  if (cacheCreationTokens != null)
    items.push({
      key: 'cw',
      icon: <PencilIcon size={11} />,
      label: 'cache write',
      value: cacheCreationTokens,
      title: 'Tokens written to the prompt cache (billed at ~1.25× the input rate)',
    });

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-meta text-ui-mute">
      {items.map((it) => (
        <span
          key={it.key}
          title={it.title}
          className="inline-flex items-center gap-1"
        >
          {it.icon}
          <span>
            {it.label} {fmtTokens(it.value)}
          </span>
        </span>
      ))}
    </div>
  );
}

// Per-line colour for a rendered diff hunk.
// ⚠ `highlighted` DROPS THE ADD/DEL INK. On a syntax-coloured row the green/red text colour and
// the token colours fight over the same characters; the leading +/- still says which side the line
// is on. The `@@` header and context rows keep theirs — neither is an add/del claim.
function hunkLineClass(line: string, highlighted = false): string {
  if (line.startsWith('@@')) return 'font-medium text-ui-mute';
  if (line.startsWith('+')) return highlighted ? '' : 'text-ui-success';
  if (line.startsWith('-')) return highlighted ? '' : 'text-ui-danger';
  return 'text-ui-mute';
}

// Shared action-button styles for the per-finding control bar so Post / Reword /
// Copy / Ignore line up consistently. Primary = blue (Post / Reword / Un-ignore);
// secondary = neutral grey (Copy / Ignore / Show).
const BTN_PRIMARY =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-50 touch:h-10 touch:px-3';
const BTN_SECONDARY =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-50 touch:h-10 touch:px-3';

// WHAT POSTING DID, under the band (latest run): a skip that still tells the reader something, what the
// auto verdict did, and the requests for changes or approvals it lifted or withdrew. A failed one is warn.
function AutoPostOutcomeLines({ review }: { review: ClaudeReview }): JSX.Element | null {
  const lines: Array<{ text: string; failed: boolean }> = [];
  const skip = autoPostSkipLine(review.autoPost);
  if (skip != null) lines.push({ text: skip, failed: false });
  const verdict = autoVerdictLine(review.autoPost, reviewByName(review));
  if (verdict != null) lines.push({ text: verdict, failed: false });
  const lift = autoLiftLine(review.autoPost, reviewByName(review));
  if (lift != null) lines.push({ text: lift, failed: review.autoPost?.liftedBlock?.how === 'dismiss_failed' });
  lines.push(...teammateLiftLines(review.autoPost), ...approvalWithdrawLines(review.autoPost));
  if (lines.length === 0) return null;
  return (
    <>
      {lines.map((l) => (
        <p key={l.text} className={l.failed ? 'text-meta text-ui-warn' : 'text-meta text-ui-mute'} data-auto-post-outcome>
          {l.text}
        </p>
      ))}
    </>
  );
}

// "Copy all" / "Copy 4" in the Findings header: every finding on screen there that the reader has
// not ignored (praise is already gone), as ONE markdown string for the reader's own coding agent —
// built by `lib/findingsMarkdown.ts`, where the reword-wins and `---` separator rules live. The
// label states the count once anything is ignored (`copyFindingsLabel`). Absent when nothing would
// be copied (an offer to copy nothing is a no-op). "Copied N" names how many.
function CopyAllFindingsButton({
  findings,
  editable,
}: {
  findings: readonly ClaudeFinding[];
  editable: boolean;
}): JSX.Element | null {
  const [copiedCount, setCopiedCount] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current != null) clearTimeout(timer.current);
    },
    [],
  );
  const count = copyableFindings(findings, editable).length;
  const label = copyFindingsLabel(count, findings.length);
  if (label == null) return null;
  const copyAll = (): void => {
    void writeClipboard(findingsMarkdown(findings, editable)).then((ok) => {
      if (!ok) return;
      setCopiedCount(count);
      if (timer.current != null) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopiedCount(null), 1500);
    });
  };
  return (
    <button type="button" onClick={copyAll} className={MENU_ROW}>
      <span className={MENU_ROW_ICON}>
        {copiedCount != null ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
      </span>
      {copiedCount != null ? `Copied ${copiedCount}` : label}
    </button>
  );
}

// The diff hunk a finding covers, COLLAPSED by default. Clicking the collapsed
// preview expands it (a convenience); the expanded hunk collapses via the dedicated
// "Hide" control or its @@ header line — never via a code line, so clicking the code
// to read/select it doesn't fold it away. State is local + transient — it never
// persists across reloads.
function FindingHunk({
  hunk,
  path,
  defaultExpanded = false,
}: {
  hunk: string;
  path?: string | null;
  // The AI Review tab's open item shows the hunk open.
  defaultExpanded?: boolean;
}): JSX.Element {
  const [expanded, setExpanded] = useState(defaultExpanded);
  // The whole hunk in one two-pass run, index-aligned with `lines` — never the preview line on
  // its own, which is the forbidden mid-file lexer start (`hljsLines.ts`'s header).
  const html = useHunkHighlight(hunk, path);
  const lines = hunk.replace(/\n$/, '').split('\n');
  // Prefer the @@ header for the collapsed preview; else the anchor (last) line. Tracked by INDEX
  // as well, so the preview can take its own highlighted entry rather than a second lexer pass.
  const headerIdx = lines.findIndex((l) => l.startsWith('@@'));
  const previewIdx = headerIdx >= 0 ? headerIdx : lines.length - 1;
  const preview = lines[previewIdx] ?? '';
  const previewHtml = html?.[previewIdx] ?? null;
  // The header only doubles as a collapse target when it really IS the first line;
  // a truncated hunk opens on real code, which stays plain, selectable text.
  const headerCollapses = lines[0]?.startsWith('@@') === true;

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        aria-expanded={false}
        title="Show the code hunk"
        className="hit mt-1 flex w-full items-center gap-2 overflow-hidden rounded-ui bg-ui-surface px-2 py-1.5 text-left font-mono text-meta"
      >
        <ChevronIcon dir="right" className="shrink-0 text-ui-faint" />
        <span className={`min-w-0 flex-1 truncate ${hunkLineClass(preview, previewHtml != null)}`}>
          {previewHtml != null ? (
            <>
              {/* The marker is diff notation, not code, so it prints plain.
                  ⚠ ONLY highlight.js OUTPUT REACHES `dangerouslySetInnerHTML`. */}
              {hunkLineMarker(preview)}
              <span className="code-hl" dangerouslySetInnerHTML={{ __html: previewHtml }} />
            </>
          ) : preview === '' ? (
            ' '
          ) : (
            preview
          )}
        </span>
        {lines.length > 1 && (
          <span className="shrink-0 font-sans text-meta text-ui-mute">
            {lines.length} lines
          </span>
        )}
      </button>
    );
  }

  return (
    <div className="mt-1 rounded-ui bg-ui-surface">
      <pre className="overflow-x-auto px-2 py-1.5 font-mono text-meta leading-snug">
        {lines.map((l, i) =>
          i === 0 && headerCollapses ? (
            <button
              key={i}
              type="button"
              onClick={() => {
                // A click that ENDED a drag-select is the reader copying the
                // header, not asking to fold the hunk away.
                if (window.getSelection()?.isCollapsed === false) return;
                setExpanded(false);
              }}
              aria-expanded={true}
              aria-label="Hide code"
              title="Hide code"
              className={`block w-full whitespace-pre text-left hover:bg-ui-hover ${hunkLineClass(l)}`}
            >
              {l === '' ? ' ' : l}
            </button>
          ) : (
            <div key={i} className={hunkLineClass(l, html?.[i] != null)}>
              {html?.[i] != null ? (
                <>
                  {hunkLineMarker(l)}
                  <span
                    className="code-hl"
                    dangerouslySetInnerHTML={{ __html: html[i]! }}
                  />
                </>
              ) : l === '' ? (
                ' '
              ) : (
                l
              )}
            </div>
          ),
        )}
      </pre>
      <button
        type="button"
        onClick={() => setExpanded(false)}
        aria-expanded={true}
        className="hit inline-flex items-center gap-1 px-2 pb-1.5 text-meta text-ui-faint hover:text-ui-mute"
      >
        <ChevronIcon dir="up" size={11} />
        Hide code
      </button>
    </div>
  );
}

// Claude's replacement code for the finding's line(s) — a whole blob, not a diff, so it goes
// through `highlightBlock` rather than the per-row path. ⚠ ONLY highlight.js OUTPUT REACHES
// `dangerouslySetInnerHTML`; a null (unlisted extension, past the line gate, lexer threw) renders
// the suggestion as plain text, which is what it was before.
function SuggestionBlock({
  suggestion,
  path,
}: {
  suggestion: string;
  path?: string | null;
}): JSX.Element {
  const html = useMemo(
    () => (path == null || path === '' ? null : highlightBlock(suggestion, languageForPath(path))),
    [suggestion, path],
  );
  return (
    <pre className="mt-1 overflow-x-auto rounded-ui bg-ui-raise px-2 py-1.5 font-mono text-meta">
      {html != null ? (
        <code className="code-hl" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <code>{suggestion}</code>
      )}
    </pre>
  );
}

// One finding row: severity pill, title, a code anchor that links to the line on
// GitHub, the (collapsible) diff hunk it covers, Claude's body, an optional
// suggestion, and a single control bar — Post as comment / Reword / Copy / Ignore.
// Findings are INCLUDED by default; "Ignore" sets one aside (collapsed + faded,
// excluded from a submitted review) and it can be re-expanded and un-ignored.
//
// EXPORTED FOR THE AI FIX PICKER (AiFix/FixPicker.tsx), which draws the SAME card with
// `actions={false}` (no control bar, no reword editor; pass `editable={false}`) and its tick box in
// `selection`. The Claude Review tab passes neither, so it renders exactly as before.
export function FindingRow({
  prId,
  finding,
  editable,
  prUrl,
  repoFullName,
  headSha,
  posting,
  postError,
  inChangeset,
  priorStatus,
  alreadyPosted = false,
  storyLabel = null,
  onOpenInChanges,
  onToggle,
  onReword,
  onPostComment,
  onPostReminder,
  actions = true,
  selection = null,
  docReferences = null,
  authorName = 'Claude',
  alsoRaisedBy = null,
  raisedBy = null,
  card = null,
  note = null,
  variant = 'card',
}: {
  /** 'pane': THE AI REVIEW TAB'S OPEN ITEM. Its header (kind line, title, who) is the tab's, so the
   *  card drops the severity chip, the title, the lens, who-raised and why-closed chips; a posted
   *  finding shows one "On GitHub" link in place of "Posted automatically · 2 hours ago" (the band says
   *  the review's posted state once); the hunk starts open; no "Add to chat" in the card (the open
   *  item's header carries it). 'card' (default): as before — the AI Fix picker and the review loop draw it. */
  variant?: 'card' | 'pane';
  prId: number;
  finding: ClaudeFinding;
  /** What the latest run said about this finding as an EARLIER one (`EarlierFindingNote`): the
   *  one-line how and the reply, at the foot of the card. null ⇒ none. */
  note?: ReactNode;
  /** A finding that is NOT one of the latest run's own (a teammate's, an older run's, a closed one;
   *  lib/teamReview.ts `pointCard`): the same card, read-only but for Copy and — when
   *  `onPostReminder` is given — "Post reminder". Pass `editable={false}`. null ⇒ the reader's own. */
  card?: { unlabelled: boolean; reason: string | null } | null;
  /** Teammates whose posted review raised this point too (`teamView.alsoRaisedBy`). null ⇒ none. */
  alsoRaisedBy?: readonly ClaudeTeammatePoster[] | null;
  /** WHO RAISED IT on the team layout ("You · Codex", "You and Robin"; lib/teamReview.ts
   *  `raisedByLabel`): one chip in place of the pair-source and "also raised" chips. null ⇒ those. */
  raisedBy?: RaisedBy | null;
  /** Who wrote the finding: the provider that ran its review ('Claude' | 'Codex'). */
  authorName?: string;
  editable: boolean;
  // null ⇒ no pull request yet (THE REVIEW LOOP reviews a pushed BRANCH): the code anchor links the file at
  // `headSha` instead of the PR diff, and nothing that needs a PR is offered (pass `actions={false}`).
  prUrl: string | null;
  // "owner/name" — for building a blob permalink to the finding's line.
  repoFullName: string;
  // The reviewed head SHA (run's headSha, falling back to the PR head). Pins the
  // blob link so the line number stays correct. null ⇒ no blob link.
  headSha: string | null;
  posting: boolean;
  postError: string | null;
  // This finding's file is part of the PR's changeset, so the Changes tab has something to
  // show. false ⇒ nothing local to reveal, keep the GitHub link (a deep review reads files
  // the PR never touched).
  inChangeset: boolean;
  // Set when this finding raises a comment from the previous review again: what became of that
  // comment (only the two still-open statuses get a chip).
  priorStatus?: ReraisedStatus;
  // It repeats an earlier comment already posted on this same commit (the server saved it
  // ignored, so Post review does not put it on GitHub twice). The chip says why.
  alreadyPosted?: boolean;
  // A STORY FINDING (made by the server from the user-story check): the chip naming its story item,
  // e.g. "FIN-1040 · AC2" (`storyChipLabel`). null ⇒ an ordinary finding. Nothing else about the
  // card differs: it posts, rewords and ignores like any finding.
  storyLabel?: string | null;
  onOpenInChanges?: OpenInChanges;
  // The four handlers are needed only with `actions` (the default); the picker passes none.
  onToggle?: (included: boolean) => void;
  onReword?: (editedBody: string) => Promise<unknown>;
  onPostComment?: () => Promise<unknown>;
  // "Post reminder": posts a finding ALREADY on GitHub again, marked as a reminder linking the first.
  onPostReminder?: () => Promise<unknown>;
  // false ⇒ no control bar (Post / Reword / Copy / chat / Ignore). Default true.
  actions?: boolean;
  // A leading control in the card's header (the fix picker's tick box). null ⇒ none.
  selection?: ReactNode;
  // The run's reference-library passages: a citation borrows the quote of its ONE matching reference.
  docReferences?: readonly ReviewDocReference[] | null;
}): JSX.Element {
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copyTimer.current != null) clearTimeout(copyTimer.current);
    },
    [],
  );

  // Reword editor — an empty (or seeded) markdown textarea the user can open.
  const [rewording, setRewording] = useState(false);
  const [draft, setDraft] = useState(finding.editedBody ?? '');
  useEffect(() => {
    if (!rewording) setDraft(finding.editedBody ?? '');
  }, [finding.editedBody, rewording]);

  const hasReword =
    finding.editedBody != null && finding.editedBody.trim() !== '';
  // A reword the user has typed but not yet saved (editor still open) takes
  // priority — posting uses it (Copy never does: it copies Claude's original).
  const pendingReword =
    rewording && draft.trim() !== '' && draft !== (finding.editedBody ?? '')
      ? draft
      : null;

  const anchorLabel =
    finding.line != null ? `${finding.path}:${finding.line}` : finding.path;
  // No file at all (a story finding about the whole change): it posts as a PR comment and has no
  // code anchor to show.
  const noFile = finding.path === '';
  // Posted singly, or inside a submitted review. ⚠ A POSTED FINDING IS DONE: no Post again, no
  // Reword, no Ignore — only its link, Copy and "Post reminder".
  // ⚠ ALSO POSTED: a finding whose point an earlier finding in its chain (or a matching comment of
  // Limn's) already put on GitHub (`earlierPost`) — the server refuses a plain Post of it; only an
  // explicit reminder goes through.
  const post = effectivePost(finding);
  const isPosted = post != null;
  // Permalink depends on HOW it was posted: a PR-level issue comment anchors as
  // #issuecomment-<id>, an inline review comment as #discussion_r<id>.
  const commentUrl =
    post?.githubCommentId != null
      ? post.postedCommentKind === 'pr_comment'
        ? `${prUrl}#issuecomment-${post.githubCommentId}`
        : `${prUrl}#discussion_r${post.githubCommentId}`
      : null;

  // The PR "Files changed" diff anchor — lands ON the finding's line, in review
  // context (the +/- diff, with the comment affordance). GitHub anchors a diff
  // line by `diff-<sha256(path)>` + side (`R` new / `L` old) + line number; this
  // is the same scheme GitHub itself emits and (empirically) it scrolls to and
  // highlights the right line. For a deep file GitHub lazily hydrates the diff and
  // late-scrolls, so the page briefly sits at the top then jumps to the line — a
  // cosmetic GitHub-side delay we can't control, but it resolves correctly. When
  // the finding has no line we fall back to the file-level anchor (file header).
  const diffLineHref =
    prUrl == null
      ? null
      : finding.line != null
        ? `${prUrl}/files#diff-${finding.diffAnchorId}${finding.side === 'LEFT' ? 'L' : 'R'}${finding.line}`
        : `${prUrl}/files#diff-${finding.diffAnchorId}`;

  // A blob permalink at the reviewed head SHA: non-virtualized, so #L<line> is
  // honoured instantly with no jump — but it shows the file, not the diff. We keep
  // it only as a SECONDARY "view file" escape hatch for the cases the PR diff
  // can't serve: a file collapsed under "Large diffs are not rendered", or an
  // outdated finding. RIGHT-side only (the left/base side isn't in the head blob).
  const blobHref =
    headSha != null && finding.line != null && finding.side === 'RIGHT'
      ? `https://github.com/${repoFullName}/blob/${headSha}/${finding.path
          .split('/')
          .map(encodeURIComponent)
          .join('/')}#L${finding.line}`
      : null;

  // THE CODE ANCHOR IS AN IN-APP JUMP whenever the finding's file is in this PR's
  // changeset: the path reveals the file (and, when it has one, the line) in the Changes
  // tab, where the diff, the inline threads and the comment affordances already are.
  // GitHub is still one click away — see `diffLineHref` below, kept as a small secondary
  // link — but it is no longer the only way to look at the code a finding is about.
  const canJumpInApp = inChangeset && onOpenInChanges != null;
  // Fallback primary link, in reliability + usefulness order, unchanged from before:
  //   1. posted comment permalink (most reliable, already in PR context)
  //   2. the PR diff line anchor (in-review context — the useful default)
  //   3. no PR (a branch review): the file at the reviewed commit
  const fileHref =
    headSha != null && finding.path !== ''
      ? `https://github.com/${repoFullName}/blob/${headSha}/${finding.path.split('/').map(encodeURIComponent).join('/')}${
          finding.line != null && finding.side === 'RIGHT' ? `#L${finding.line}` : ''
        }`
      : null;
  const primaryHref = commentUrl ?? diffLineHref ?? fileHref ?? undefined;
  // Secondary "view file" escape hatch (blob at head) — only when we didn't link a
  // posted comment and a RIGHT-side blob link is available (with no PR, it IS the primary link).
  const secondaryBlobHref = commentUrl == null && prUrl != null ? blobHref : null;
  // Posting is offered for every finding on the editable run. Unanchored findings
  // (their own line isn't in the diff) still post inline — the server re-anchors
  // them onto the file's first change. Only a finding whose file isn't in the diff
  // can't post, and that surfaces as an error on the attempt.
  const canPostComment = editable && !isPosted;
  // ⚠ REMINDERS ARE ALLOWED, ALWAYS MARKED: a finding already on GitHub never offers the normal Post,
  // only "Post reminder" (the server marks the body and links the first comment).
  // A teammate's open point (`card`): its reminder posts as the reader, when the caller offers it.
  // ⚠ NEVER ON THE READER'S OWN PR: the caller passes no `onPostReminder` there (a reminder to
  // yourself is noise), so no reminder button shows on any card.
  const canRemind = onPostReminder != null && (card != null ? post != null : canPostReminder(post, editable));
  const reminderUrl =
    finding.reminder != null
      ? finding.reminder.postedCommentKind === 'pr_comment'
        ? `${prUrl}#issuecomment-${finding.reminder.githubCommentId}`
        : `${prUrl}#discussion_r${finding.reminder.githubCommentId}`
      : null;

  // Copy is CLAUDE'S ORIGINAL COMMENT, as its markdown SOURCE — never the reader's reword
  // (that is theirs, already in their own editor), and never the rendered DOM, so fences,
  // lists and links paste intact. The title goes in bold so the whole paste stays markdown.
  const copy = (): void => {
    let text = finding.body.trim() !== '' ? `**${finding.title}**\n\n${finding.body}` : `**${finding.title}**`;
    if (finding.suggestion != null && finding.suggestion.trim() !== '') {
      text += `\n\n\`\`\`suggestion\n${finding.suggestion}\n\`\`\``;
    }
    void writeClipboard(text).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (copyTimer.current != null) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1500);
    });
  };

  const saveReword = (): void => {
    void onReword?.(draft).catch(() => {});
    setRewording(false);
  };
  const clearReword = (): void => {
    void onReword?.('').catch(() => {});
    setDraft('');
    setRewording(false);
  };

  // Post this finding as a single comment. The server auto-routes the destination
  // (inline on the line / first change, or a PR-level comment when the file is
  // outside the diff). If the user typed a reword that isn't saved yet, persist it
  // FIRST — the server reads editedBody from the DB, so without this it would post
  // Claude's text instead of the user's words.
  const [working, setWorking] = useState(false);
  const handleRemind = async (): Promise<void> => {
    setWorking(true);
    try {
      await onPostReminder?.();
    } catch {
      /* surfaced via the postError prop */
    } finally {
      setWorking(false);
    }
  };
  const handlePost = async (): Promise<void> => {
    setWorking(true);
    try {
      if (pendingReword != null) {
        await onReword?.(pendingReword);
        setRewording(false);
      }
      await onPostComment?.();
    } catch {
      /* surfaced via the postError prop */
    } finally {
      setWorking(false);
    }
  };
  const busy = posting || working;
  // Where this finding will post: a PR-level comment when its file is outside the PR
  // diff (can't anchor inline), otherwise an inline review comment (on its own line,
  // or — when unanchored but the file IS in the diff — the file's first change).
  const postsAsPrComment = !finding.anchored && !finding.fileInDiff;

  // Ignore = exclude from the submitted review. Offered for every finding on the
  // editable run — including unanchored ones, which now post inline on the file's
  // first change, so the user needs a way to opt them out. An ignored finding
  // collapses + fades but can be re-expanded for a look, then un-ignored
  // (re-included). `included` defaults true, so a finding is normal until ignored.
  const canIgnore = editable && !isPosted;
  const ignored = canIgnore && !finding.included;
  const [ignoredExpanded, setIgnoredExpanded] = useState(false);
  const detailsHidden = ignored && !ignoredExpanded;
  const pane = variant === 'pane';
  const Root = pane ? 'div' : 'li';
  // POSTED AS A SYNCED THREAD (the Review tab's open item): the thread says what this finding said, so it
  // is drawn in place of the text, file and code, and the "On GitHub" link goes (the thread has it).
  const postedThread = useContext(PostedThreadSlot);
  const asThread = pane && postedThread != null;

  return (
    <Root
      // The previous-review list's "Raised again below" scrolls to this id.
      id={`claude-finding-${finding.id}`}
      className={pane ? (ignored ? 'opacity-50' : undefined) : `${REVIEW_ITEM_CARD} ${ignored ? 'opacity-50' : ''}`}
    >
      <div className="flex items-start gap-2">
        {selection}
        {!pane && card?.unlabelled !== true && (
          <span
            className={`mt-0.5 inline-flex shrink-0 items-center rounded-ui px-1.5 py-0.5 text-meta font-semibold capitalize ${SEVERITY_CLASS[finding.severity]}`}
          >
            {finding.severity}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 empty:hidden">
            {!pane && (
            <span className={REVIEW_ITEM_TITLE}>
              <PrRefText text={finding.title} />
            </span>
            )}
            {!pane && finding.lens != null && (
              <span className="rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta text-ui-mute">
                {CLAUDE_FINDING_LENS_LABELS[finding.lens]}
              </span>
            )}
            {!pane && raisedBy != null && (
              <TeammateChip by={raisedBy.posters} label={raisedBy.label} title={`Raised by ${raisedBy.label}`} />
            )}
            {!pane && card?.reason != null && <span className={REVIEW_META}>{card.reason}</span>}
            {/* A Claude + Codex pair's finding: who raised it, quietly (one neutral chip). In the pane the
                open item's own "raised by" chip says it. */}
            {!pane && raisedBy == null && finding.source != null && (
              <span
                className="rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta text-ui-mute"
                data-finding-source={finding.source}
              >
                {findingSourceLabel(finding.source)}
              </span>
            )}
            {storyLabel != null && (
              <span className="rounded-ui bg-ui-sel px-1.5 py-0.5 text-meta text-ui-accent">
                {storyLabel}
              </span>
            )}
            {/* The same point in a teammate's posted review: shown once, naming both. */}
            {raisedBy == null && alsoRaisedBy != null && alsoRaisedBy.length > 0 && (
              <TeammateChip
                by={alsoRaisedBy}
                label={alsoRaisedLabel(alsoRaisedBy)}
                title={`${teamFindingByLabel(alsoRaisedBy)} raised this too, on GitHub`}
              />
            )}
            {!pane && priorStatus != null && (
              <span
                className={`rounded-ui px-1.5 py-0.5 text-meta font-medium ${RERAISED_CHIP[priorStatus].cls}`}
                title="Raised in the previous review"
              >
                {RERAISED_CHIP[priorStatus].label}
              </span>
            )}
            {alreadyPosted && !isPosted && (
              <span
                className={`rounded-ui px-1.5 py-0.5 text-meta font-medium ${ALREADY_POSTED_CHIP.cls}`}
                title={ALREADY_POSTED_CHIP.title}
              >
                {ALREADY_POSTED_CHIP.label}
              </span>
            )}
            {pane && !asThread && isPosted && commentUrl != null && (
              <a
                href={safeExternalUrl(commentUrl)}
                target="_blank"
                rel="noreferrer noopener"
                className="hit inline-flex items-center gap-1 text-meta text-ui-ink hover:underline"
                title="View this comment on GitHub"
              >
                On GitHub
                <ExternalLinkIcon size={11} />
              </a>
            )}
            {!pane && isPosted &&
              (commentUrl != null ? (
                <a
                  href={safeExternalUrl(commentUrl)}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="hit inline-flex items-center gap-1 rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta text-ui-success hover:underline"
                  title="View this comment on GitHub"
                >
                  {postedChipLabel(post!)}
                  <CheckIcon size={11} />
                </a>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta text-ui-success">
                  {postedChipLabel(post!)}
                  <CheckIcon size={11} />
                </span>
              ))}
            {reminderUrl != null && (
              <a
                href={safeExternalUrl(reminderUrl)}
                target="_blank"
                rel="noreferrer noopener"
                className="hit inline-flex items-center gap-1 rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta text-ui-success hover:underline"
                title="View the reminder on GitHub"
              >
                {reminderChipLabel(finding.reminder)}
              </a>
            )}
            {autoResolveLabel(finding.autoResolve) != null && (
              <span
                className={`rounded-ui px-1.5 py-0.5 text-meta ${
                  finding.autoResolve?.status === 'failed'
                    ? 'bg-ui-raise text-ui-warn'
                    : 'bg-ui-raise text-ui-success'
                }`}
              >
                {autoResolveLabel(finding.autoResolve)}
              </span>
            )}
            {hasReword && !isPosted && (
              <span className="rounded-ui bg-ui-sel px-1.5 py-0.5 text-meta text-ui-accent">
                Your wording
              </span>
            )}
            {!finding.anchored && !isPosted &&
              (noFile ? (
                <span
                  className="rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta text-ui-mute"
                  title="Posts as a PR comment"
                >
                  PR comment
                </span>
              ) : finding.fileInDiff ? (
                <span
                  className="rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta text-ui-mute"
                  title="Posts on the file's first change"
                >
                  Line not in diff
                </span>
              ) : (
                <span
                  className="rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta text-ui-warn"
                  title="Posts as a PR comment"
                >
                  File not in diff
                </span>
              ))}
            {ignored && (
              <span className="rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta text-ui-mute">
                Ignored
              </span>
            )}
          </div>

          {/* Detail (anchor / hunk / body / suggestion / reword). Hidden while an
              ignored finding is collapsed; the action bar can re-expand it. */}
          {asThread && postedThread}
          {!detailsHidden && !asThread && (
          <>
          {/* The reference-library sections this finding rests on (server-checked). */}
          <DocCitationLinks citations={finding.docCitations} references={docReferences} />
          {/* Code anchor → reveals this finding's file/line in the Changes tab when the
              file is in the PR's changeset, else (as before) opens it on GitHub. The small
              ↗ beside it always exits to the PR diff line on GitHub — today's behaviour,
              kept as an explicit, visually secondary escape. A third "view file" link goes
              to the blob at the reviewed commit for collapsed/outdated diffs. */}
          {!noFile && (
          <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-meta">
            {canJumpInApp ? (
              <>
                {/* A BUTTON, not an <a href="#…">: a hash navigation would write to the URL
                    that useUrlState owns and serializes. */}
                <button
                  type="button"
                  onClick={() =>
                    onOpenInChanges(
                      finding.path,
                      finding.line,
                      finding.side,
                      finding.threadId ?? undefined,
                    )
                  }
                  className="hit text-left text-ui-ink hover:underline"
                  title={
                    finding.threadId != null
                      ? 'Show this comment in the Changes tab'
                      : finding.line != null
                        ? 'Show this line in the Changes tab'
                        : 'Show this file in the Changes tab'
                  }
                >
                  {anchorLabel}
                </button>
                <a
                  href={diffLineHref ?? fileHref ?? undefined}
                  target="_blank"
                  rel="noreferrer noopener"
                  aria-label={
                    finding.line != null
                      ? `Open ${finding.path} line ${finding.line} in the PR diff on GitHub`
                      : `Open ${finding.path} in the PR diff on GitHub`
                  }
                  title="Open this line in the PR diff on GitHub"
                  className="hit shrink-0 text-ui-faint hover:text-ui-mute"
                >
                  <ExternalLinkIcon size={11} />
                </a>
              </>
            ) : (
              <a
                href={primaryHref}
                target="_blank"
                rel="noreferrer noopener"
                className="hit text-ui-ink hover:underline"
                title={
                  commentUrl != null
                    ? 'Open this posted comment on GitHub'
                    : finding.line != null
                      ? 'Open this line in the PR diff on GitHub'
                      : 'Open this file in the PR diff on GitHub'
                }
              >
                {anchorLabel}
              </a>
            )}
            {secondaryBlobHref != null && (
              <a
                href={secondaryBlobHref}
                target="_blank"
                rel="noreferrer noopener"
                className="hit font-sans text-meta text-ui-mute hover:text-ui-ink hover:underline"
                title="Open the file at the reviewed commit"
              >
                view file
              </a>
            )}
          </div>
          )}

          {/* The (collapsible) diff hunk this finding covers. */}
          {finding.diffHunk != null && finding.diffHunk !== '' && (
            <FindingHunk hunk={finding.diffHunk} path={finding.path} defaultExpanded={pane} />
          )}

          {/* Claude's body (read-only). A story finding with no explanation has none: its
              title is the criterion. */}
          {finding.body.trim() !== '' && (
            <div className="mt-1">
              <Markdown prRefs>{finding.body}</Markdown>
            </div>
          )}
          {finding.suggestion != null && finding.suggestion !== '' && (
            <SuggestionBlock suggestion={finding.suggestion} path={finding.path} />
          )}

          {/* Your reword — shown when set, editable on the latest run. */}
          {hasReword && !rewording && (
            <div className="mt-1.5 rounded-ui bg-ui-sel px-2 py-1">
              <div className="text-meta font-medium text-ui-accent">
                Your wording
              </div>
              <Markdown>{finding.editedBody as string}</Markdown>
            </div>
          )}

          {/* Reword editor (inline). The OPEN trigger lives in the action bar. */}
          {editable && !isPosted && rewording && (
            <div className="mt-2 space-y-1">
              <MentionTextarea
                prId={prId}
                value={draft}
                onChange={setDraft}
                rows={4}
                placeholder="Your wording (markdown)"
                className="w-full rounded-ui bg-ui-surface px-2 py-1.5 font-mono text-meta"
              />
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={saveReword} className={BTN_PRIMARY}>
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRewording(false);
                    setDraft(finding.editedBody ?? '');
                  }}
                  className={BTN_SECONDARY}
                >
                  Cancel
                </button>
                {hasReword && (
                  <button
                    type="button"
                    onClick={clearReword}
                    className={`${BTN_SECONDARY} text-ui-mute`}
                  >
                    Use {authorName}&apos;s text
                  </button>
                )}
              </div>
            </div>
          )}
          </>
          )}
        </div>
      </div>

      {/* One control bar for every per-finding action: Post / Reword / Copy /
          Ignore, plus posted/error status. Ignored findings show only the
          re-expand + un-ignore controls. */}
      {actions && (
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {ignored ? (
          <>
            <button
              type="button"
              onClick={() => setIgnoredExpanded((v) => !v)}
              className={BTN_SECONDARY}
            >
              {ignoredExpanded ? 'Collapse' : 'Show'}
            </button>
            <button
              type="button"
              onClick={() => onToggle?.(true)}
              title="Re-include this finding in the review"
              className={BTN_PRIMARY}
            >
              Un-ignore
            </button>
            {ignoredExpanded && (
              <button type="button" onClick={copy} className={BTN_SECONDARY}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            )}
          </>
        ) : (
          <>
            {canPostComment && (
              <button
                type="button"
                onClick={handlePost}
                disabled={busy}
                className={BTN_PRIMARY}
              >
                {busy ? 'Posting…' : postsAsPrComment ? 'Post as PR comment' : 'Post as comment'}
              </button>
            )}
            {canRemind && (
              <button
                type="button"
                onClick={handleRemind}
                disabled={busy}
                className={BTN_SECONDARY}
                title="Post it again on GitHub, marked as a reminder that links the first comment"
              >
                {busy ? 'Posting…' : 'Post reminder'}
              </button>
            )}
            {editable && !isPosted && !rewording && (
              <button
                type="button"
                onClick={() => {
                  setDraft(finding.editedBody ?? '');
                  setRewording(true);
                }}
                className={BTN_PRIMARY}
              >
                {hasReword ? 'Edit wording' : 'Reword'}
              </button>
            )}
            {/* A posted finding is a thread on GitHub: no Copy (2026-12-15). Kept until it is posted. */}
            {!(pane && isPosted) && (
              <button type="button" onClick={copy} className={BTN_SECONDARY}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            )}
            {/* Pins this finding to the Review chat (shown only while that chat is on screen). The
                chat is the latest run's: a card from another review has nothing to pin to. */}
            {!pane && card == null && (
              <SendToChatButton
                prId={prId}
                reviewId={finding.reviewId}
                pinRef={{ kind: 'finding', findingId: finding.id }}
                label={`${finding.severity.charAt(0).toUpperCase()}${finding.severity.slice(1)} · ${finding.title}`}
              />
            )}
            {canIgnore && (
              <button
                type="button"
                onClick={() => onToggle?.(false)}
                title="Set aside — exclude this finding from the submitted review"
                className={BTN_SECONDARY}
              >
                Ignore
              </button>
            )}
            {postError != null && (
              <span className="ml-auto text-meta text-ui-danger">{postError}</span>
            )}
          </>
        )}
      </div>
      )}
      {note}
    </Root>
  );
}

// THE AI REVIEW TAB (docs/FRONTEND.md § The AI Review tab). Top to bottom: the VERDICT BAND (the verdict,
// the queue's counts, the summary, the follow-up line, one quiet meta row — the review switcher, commit,
// run label, posted state, Add tickets / Story check, Design — and the run buttons: Re-review, Fix from
// this review), the thin segmented bar, then ONE QUEUE beside ONE OPEN ITEM, then THE REVIEW CHAT (one
// full-width section, collapsed), then the checks that act on a whole source (CI check, SonarCloud) and
// the PR's own actions. There is NO "Post…" composer: a review is posted by "Review and post", by
// auto-posting, or one finding at a time (its own Post).

/** What the tab hands the band and the page around a review (all optional: a bare render shows the review). */
export interface ReviewTabSlots {
  // Right of the verdict: Re-review, Fix from this review.
  actions?: ReactNode;
  // Leading the meta row: the review switcher.
  switcher?: ReactNode;
  // Trailing the meta row: the spend line, Add tickets / Story check.
  meta?: ReactNode;
  // In the band's first row, always shown: Diagram this PR.
  pinned?: ReactNode;
  // Lines under the summary the tab must say (an earlier Request changes in force, a teammate on an old Ensemble).
  lines?: ReactNode;
  // The panels opened from the band (the design, the story check).
  below?: ReactNode;
  // The run status (running, failed, queued), between the band and the queue.
  status?: ReactNode;
  // Rows the tab adds to the queue (the CI check's failing checks).
  extraEntries?: readonly ReviewQueueEntry[];
  // Under the queue, first: the CI check (header, Check / Re-check, summary, the AI Fix hand-off).
  checks?: ReactNode;
  // Under the queue, last: the PR's reviews and actions.
  foot?: ReactNode;
  // THE PR'S SYNCED THREADS (ReviewTabThreads.tsx): every thread a row, on now. Absent on a past review,
  // which lists the threads as that run judged them.
  live?: LiveThreads;
  // SonarCloud's rows and the props of its tools (the PR's latest commit; the same cached read).
  sonar?: SonarQueue;
  // A row to open from outside (a thread link), and "show only these" (a bot's threads).
  select?: QueueSelectRequest | null;
  only?: QueueOnly | null;
}

/** SonarCloud in the queue: its rows, and what its tools need. */
interface SonarQueue {
  entries: ReviewQueueEntry[];
  tools: { prId: number; headSha: string | null; reviewedHeadSha: string | null; canPost: boolean };
}

/** SonarCloud's analysis of the PR's LATEST commit as queue rows (docs/SONARCLOUD.md § Claude Review). */
function useSonarQueue(
  prId: number,
  headSha: string | null,
  reviewedHeadSha: string | null,
  canPost: boolean,
  changedPaths: ReadonlySet<string>,
  onOpenInChanges?: OpenInChanges,
): SonarQueue {
  const sonar = usePrSonar(prId, headSha);
  const snap = sonar.data?.snapshot ?? null;
  const entries: ReviewQueueEntry[] =
    snap?.state === 'ok'
      ? [...sonarGateItems(snap.qualityGate, snap.dashboardUrl), ...snap.issues].map((issue) => ({
          ...sonarQueueItem(issue),
          kindLine: sonarKindLine(issue),
          body: () => <SonarIssueRow issue={issue} changedPaths={changedPaths} onOpenInChanges={onOpenInChanges} variant="pane" />,
          chat: null,
        }))
      : [];
  return { entries, tools: { prId, headSha, reviewedHeadSha, canPost } };
}

const SEVERITY_LABEL = (s: ClaudeFindingSeverity): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

/** The run's facts behind its ⓘ: models, how a pair merged, cost, tokens, turns, what was cut. */
function RunInfo({ review, storedReview, runCost }: { review: ClaudeReview; storedReview: ClaudeReview; runCost: string | null }): JSX.Element {
  return (
    <InfoButton title={storedReview.pair != null ? 'This review' : 'This run'}>
      <div className="space-y-2">
        <p>{metaLine(review)}</p>
        {storedReview.pair?.how != null && <p>{PAIR_HOW_TEXT[storedReview.pair.how]}</p>}
        {runCost != null && <p>Cost: {runCost}.</p>}
        <UsageBreakdown review={review} />
        {review.numTurns != null && <p>{review.numTurns} turns.</p>}
        {review.diffCapped && <p>The diff was too large to send whole, so it was cut to fit.</p>}
        {review.excludedFiles.length > 0 && (
          <p>
            Left out as noise: {review.excludedFiles.length} file
            {review.excludedFiles.length === 1 ? '' : 's'} (lockfiles, generated code).
          </p>
        )}
      </div>
    </InfoButton>
  );
}

/**
 * A queue row's "who" for a team point: the people who raised it ("Robin", "You and Robin"), never the
 * reader's own run alone ("You", "Claude + Codex") — the band names the run, the row's title gets the room.
 */
function pointWho(raised: RaisedBy): string | null {
  return raised.posters.length > 0 ? raised.label : null;
}

/** How the queue reads — behind the ⓘ at the foot of the list. */
function QueueInfoBody({ by }: { by: string }): JSX.Element {
  return (
    <>
      <div className="space-y-2">
        <p>
          Every item on this pull request, in one list: {by}’s findings, other reviewers’ threads, SonarCloud
          and failing CI checks. Each sits in one group, by what you do with it.
        </p>
        <p>
          <strong>Blocker</strong>: a finding that stops the merge. <strong>To fix</strong>: a warning, a thread
          still to fix, a SonarCloud issue of major severity or worse, a failing check. <strong>Question</strong>:
          a finding that asks you something. <strong>Minor</strong>: a nit, a thread whose comment does not hold
          up, a thread not judged yet, a minor SonarCloud issue. <strong>Done</strong>: found addressed or
          resolved.
        </p>
        <p>
          For other reviewers’ threads, {by} checks each comment against the code: is the comment right, and is
          it done. “Fix from this review” includes the ones still to fix.
        </p>
      </div>
    </>
  );
}

/**
 * WHAT THE LIST'S ⋯ MENU HOLDS (2026-12-16), one tool a line: the list's ⓘ, Check threads (with its own
 * ⓘ and status), Copy all, and "Chat about this review" (reveals the chat section below, which shows
 * nothing until then). An ⓘ opens over the panel and leaves it open.
 */
function QueueMoreTools({
  info,
  checkThreadsPrId,
  copy,
  chatPrId,
  close,
}: {
  info?: ReactNode;
  checkThreadsPrId: number | null;
  copy?: ReactNode;
  chatPrId: number | null;
  close: () => void;
}): JSX.Element {
  const showChat = useReviewChatPins((s) => s.show);
  return (
    <div className="flex min-w-[15rem] flex-col gap-0.5" data-testid="review-queue-more-tools">
      {checkThreadsPrId != null && <CheckThreadsButton prId={checkThreadsPrId} menuRow />}
      {copy}
      {chatPrId != null && (
        <button
          type="button"
          onClick={() => {
            showChat(chatPrId);
            close();
          }}
          className={MENU_ROW}
          data-testid="open-review-chat"
        >
          <span className={MENU_ROW_ICON}>
            <CommentIcon size={14} aria-hidden />
          </span>
          Chat about this review
        </button>
      )}
      {info != null && (
        <>
          <div role="separator" className="my-1 h-px bg-ui-line" />
          {/* The list's explanation: a row that opens its popover over the menu (the menu stays open). */}
          <ClickPopover
            title="The list"
            triggerLabel="About this list"
            triggerClassName={(open) => cx(MENU_ROW, open && 'bg-ui-hover')}
            trigger={
              <>
                <span className={MENU_ROW_ICON}>
                  <InfoIcon size={14} />
                </span>
                About this list
              </>
            }
          >
            {info}
          </ClickPopover>
        </>
      )}
    </div>
  );
}

// The band's meta row uses the shared quiet show/hide button (`ui/MetaToggle.tsx`).
const MetaButton = MetaToggle;

// Section A: Claude's review for the shown run — the verdict band and the queue. Used for both the latest
// run and a selected past run; `editable` gates the per-finding actions — Reword / Ignore / post (only
// the latest run can be edited).
export function ClaudesReview({
  review: storedReview,
  editable,
  prUrl,
  repoFullName,
  prHeadSha,
  postingFindingId,
  postErrorFindingId,
  postErrorMessage,
  changedPaths,
  onOpenInChanges,
  onOpenThread,
  onToggleFinding,
  onRewordFinding,
  onPostFinding,
  currentThreads = null,
  checkThreadsPrId = null,
  team = null,
  ownPr = false,
  wide = false,
  slots = {},
}: {
  /** The reader wrote this PR: no "Post reminder" on any finding. */
  ownPr?: boolean;
  /** THE TEAM LAYOUT (the latest run only): teammates' posted reviews folded in — the newest leads,
   *  findings by their state now across every review. null ⇒ this run alone (a past run). */
  team?: TeamLayout | null;
  review: ClaudeReview;
  editable: boolean;
  /** The server's current thread judgements; null ⇒ read the run's own. */
  currentThreads?: {
    items: ClaudeThreadAssessment[] | null;
    counts: ClaudeThreadAssessmentCounts | null;
  } | null;
  /** Offer "Check threads" under the queue (the latest run only). */
  checkThreadsPrId?: number | null;
  prUrl: string;
  // "owner/name" + the PR's current head SHA (the per-finding blob link prefers
  // the run's own headSha, falling back to this).
  repoFullName: string;
  prHeadSha: string | null;
  postingFindingId: number | null;
  postErrorFindingId: number | null;
  postErrorMessage: string | null;
  // Every path the PR touches, as far as we can tell WITHOUT spending a GitHub call.
  // Empty ⇒ we know nothing, fall back to the finding's own `fileInDiff`.
  changedPaths: ReadonlySet<string>;
  onOpenInChanges?: OpenInChanges;
  onOpenThread?: (threadId: number) => void;
  onToggleFinding: (findingId: number, included: boolean) => void;
  onRewordFinding: (findingId: number, editedBody: string) => Promise<unknown>;
  onPostFinding: (findingId: number, opts?: { reminder?: boolean }) => Promise<unknown>;
  /** The queue beside the open item (the tab is wide enough); else stacked. */
  wide?: boolean;
  slots?: ReviewTabSlots;
}): JSX.Element {
  const costText = useRunCostText();
  const runCost = runCostLine(storedReview, costText);
  // WHO WROTE IT: the provider that ran the run — or, for a Claude + Codex pair (the server's ONE
  // consolidated review), "Claude + Codex", each finding naming its own source.
  const by = reviewByName(storedReview);
  // Praise is not a finding: an older run's stored praise is hidden everywhere below (counts,
  // list, follow-up), nothing deleted. The summary carries the one praise line now.
  const review = useMemo(() => withoutPraise(storedReview), [storedReview]);
  // Severity first; within a severity, the findings that raise an earlier comment again lead. EVERY
  // finding is in the queue (a story finding with its story chip): Story check is the Ticket tab's.
  const findings = sortFindingsForDisplay(review.findings);
  const priorStatusById = reraisedStatusByFindingId(review);
  const alreadyPostedIds = alreadyPostedReraiseIds(review);
  // TEMPLATED from the server-validated statuses (a code-derived figure) — the one-line how of
  // each earlier comment rides on its own row.
  const followUpLine = followUpSentence(review.followUp);
  // Findings an EARLIER review settled by accepting a reply (server-derived): shown under Done, so
  // the reader sees what was dismissed and by whom.
  const settledEarlier = useMemo(() => settledEarlierRows(review), [review]);
  // WHAT THIS RUN SAID ABOUT EACH EARLIER FINDING, by every id a row may show it under.
  const notes = useMemo(() => earlierNotes(review.followUp?.items ?? [], settledEarlier), [review.followUp, settledEarlier]);
  // Pin blob links to the reviewed commit so line numbers stay correct; fall back
  // to the PR's current head when the run didn't record a SHA.
  const headSha = review.headSha ?? prHeadSha;
  // Only a finished review that actually read code can be asked about.
  const chatReviewId =
    review.status === 'succeeded' && review.reviewMode !== 'skip' ? review.id : null;
  // A Claude + Codex pair's ONE chat answers on the default provider when its half succeeded, else on
  // the half that did; an ordinary run's on its own provider (the header names whichever answers).
  const chatProvider = useChatPreferredProvider(storedReview);
  const currency = currencyOf(review, prHeadSha);
  // THE TEAM LAYOUT (latest run only): a teammate's newer posted review leads, and the findings are
  // every review's, by their state now (`teamView.allFindings`, server-folded).
  const leadTeammate = leadingTeammateReview(team?.view, team?.reviews);
  const alsoRaised = alsoRaisedByFinding(team?.view);
  const teamRows = team != null ? teamFindingRows(team.view.allFindings ?? [], findings) : null;
  // ONE LIST (no "Previous review" section): each earlier finding's note rides on its row; one no row
  // shows gets a row of its own, in the same group.
  const shownIds = new Set<number>(
    teamRows != null
      ? [
          ...teamRows.open.flatMap((e) => (e.kind === 'own' ? [e.finding.id] : pointIds(e.point))),
          ...teamRows.closed.flatMap(pointIds),
        ]
      : findings.map((f) => f.id),
  );
  const unplaced = unplacedEarlier(review.followUp?.items ?? [], settledEarlier, shownIds);
  const followUpWrite = (it: ClaudeFollowUpItem): { prId?: number; reviewId?: number } =>
    followUpItemWritable(review.followUp ?? null, it) ? { prId: review.prId, reviewId: review.id } : {};
  const noteFor = (ids: readonly number[], row: { reraisedChip: boolean; closedReason: boolean }): ReactNode => {
    const n = earlierNoteFor(notes, ids);
    if (n.item == null && n.settled == null) return null;
    return <EarlierFindingNote item={n.item} settled={n.settled} row={row} by={by} {...(n.item != null ? followUpWrite(n.item) : {})} />;
  };
  const findingsById = new Map(review.findings.map((f) => [f.id, f]));
  const followUpRowProps = {
    by,
    findingsById,
    headMoved: review.followUp?.headMoved ?? false,
    changedPaths,
    onOpenInChanges,
  };
  // The previous review's findings this run did not check, by reason (never dropped silently).
  const leftOutLine = followUpLeftOutSentence(review.followUp?.leftOut);

  // THE ONE FINDING CARD, in its pane form. `raisedBy` only when someone else raised it too (the "You"
  // chip is gone: the row and the open item name who).
  const findingCard = (
    f: ClaudeFinding,
    raisedBy: RaisedBy | null = null,
    ids: readonly number[] = [f.id],
  ): JSX.Element => (
    <FindingRow
      variant="pane"
      note={noteFor(ids, { reraisedChip: priorStatusById.has(f.id), closedReason: false })}
      raisedBy={raisedBy}
      // A pair's finding: its own text is the half's that raised it.
      authorName={findingAuthorName(storedReview, f)}
      alsoRaisedBy={alsoRaised.get(f.id) ?? null}
      key={f.id}
      prId={review.prId}
      finding={f}
      editable={editable}
      prUrl={prUrl}
      repoFullName={repoFullName}
      headSha={headSha}
      posting={postingFindingId === f.id}
      postError={postErrorFindingId === f.id ? postErrorMessage : null}
      // The changed-file list is authoritative when we have one (it is also what
      // the Changes tab renders); `fileInDiff` is the review-time answer and the
      // only signal available when the list is empty or capped away.
      inChangeset={changedPaths.size > 0 ? changedPaths.has(f.path) : f.fileInDiff}
      priorStatus={priorStatusById.get(f.id)}
      alreadyPosted={alreadyPostedIds.has(f.id)}
      storyLabel={f.story != null ? storyChipLabel(f.story, review.tickets) : null}
      docReferences={review.docReferences}
      onOpenInChanges={onOpenInChanges}
      onToggle={(included) => onToggleFinding(f.id, included)}
      onReword={(editedBody) => onRewordFinding(f.id, editedBody)}
      onPostComment={() => onPostFinding(f.id)}
      onPostReminder={ownPr ? undefined : () => onPostFinding(f.id, { reminder: true })}
    />
  );
  // Every other point on the PR (a teammate's, an older run's, a closed one): the same card.
  const cardEnv: CardEnv = {
    prId: review.prId,
    prUrl,
    repoFullName,
    changedPaths,
    postingFindingId,
    postErrorFindingId,
    postErrorMessage,
    onOpenInChanges,
    onPostReminder: editable && !ownPr ? (findingId) => onPostFinding(findingId, { reminder: true }) : null,
  };
  // "Add to chat" on the open item: a finding of the chat's own run (the server pins only findings and
  // story items, and only the chat's run's findings); anything else has no button.
  const findingChat = (f: Pick<ClaudeFinding, 'id' | 'reviewId' | 'severity' | 'title'>): ChatPinTarget | null =>
    chatReviewId != null && f.reviewId === chatReviewId
      ? { ref: { kind: 'finding', findingId: f.id }, label: `${SEVERITY_LABEL(f.severity)} · ${f.title}`, reviewId: f.reviewId }
      : null;

  // ---- THE QUEUE ----
  const entries: ReviewQueueEntry[] = [];
  const seen = new Set<string>();
  const push = (e: ReviewQueueEntry | null): void => {
    if (e == null || seen.has(e.id)) return;
    seen.add(e.id);
    entries.push(e);
  };
  // WHO RAISED a finding of the reader's own run, for the open item's one chip: the half of a pair, else
  // the run's model.
  const runModel = aiRunLabel(storedReview.provider, storedReview.model);
  const modelOf = (f: Pick<ClaudeFinding, 'source'>): string => (f.source != null ? findingSourceLabel(f.source) : runModel);
  // A team point: the people who raised it; the reader's alone, the models that raised it.
  const pointBy = (p: Pick<ClaudeTeamPoint, 'providers'>, raised: RaisedBy): string =>
    raised.posters.length > 0 || p.providers.length === 0 ? raised.label : (providersLabel(p.providers) ?? raised.label);
  const ownEntry = (f: ClaudeFinding, raised: RaisedBy | null, ids: readonly number[]): ReviewQueueEntry | null => {
    const item = ownFindingQueueItem(f, {
      reraised: priorStatusById.get(f.id),
      posted: effectivePost(f) != null,
      who: raised != null ? pointWho(raised) : null,
    });
    if (item == null) return null;
    return {
      ...item,
      by: raised != null ? raised.label : modelOf(f),
      kindLine: findingKindLine(f),
      body: () => findingCard(f, raised, ids),
      threadInCard: true,
      chat: findingChat(f),
    };
  };
  if (teamRows != null && team != null) {
    for (const e of teamRows.open) {
      if (e.kind === 'own') {
        push(ownEntry(e.finding, null, [e.finding.id]));
        continue;
      }
      const p = e.point;
      const raised = raisedByLabel(p, team.pairReviewIds);
      const ids = pointIds(p);
      // Someone else raised it too: name them; the reader's own alone: name the model that raised it.
      const others = raised.posters.length > 0 ? raised : null;
      if (e.own != null) {
        const own = e.own;
        const item = pointQueueItem(p, { reraised: priorStatusById.get(own.id), who: others != null ? pointWho(others) : null });
        push({
          ...item,
          by: others != null ? others.label : modelOf(own),
          kindLine: findingKindLine(own),
          body: () => findingCard(own, others, ids),
          threadInCard: true,
          chat: findingChat(own),
        });
      } else {
        const c = pointCard(p);
        push({
          ...pointQueueItem(p, { who: pointWho(raised) }),
          by: pointBy(p, raised),
          kindLine: findingKindLine({ ...c.finding, unlabelled: c.unlabelled }, [closedReason(p.state)]),
          body: () => (
            <PointFindingCard card={c} raisedBy={raised} env={cardEnv} variant="pane" note={noteFor(ids, { reraisedChip: false, closedReason: c.reason != null })} />
          ),
          threadInCard: true,
          chat: findingChat(c.finding),
        });
      }
    }
    for (const p of teamRows.closed) {
      const raised = raisedByLabel(p, team.pairReviewIds);
      const ids = pointIds(p);
      const c = pointCard(p);
      push({
        ...pointQueueItem(p, { who: pointWho(raised) }),
        by: pointBy(p, raised),
        kindLine: findingKindLine({ ...c.finding, unlabelled: c.unlabelled }, [closedReason(p.state)]),
        body: () => (
          <PointFindingCard card={c} raisedBy={raised} env={cardEnv} variant="pane" note={noteFor(ids, { reraisedChip: false, closedReason: c.reason != null })} />
        ),
        threadInCard: true,
        chat: findingChat(c.finding),
      });
    }
  } else {
    for (const f of findings) push(ownEntry(f, null, [f.id]));
  }
  // The earlier findings no row shows: open ones by severity, closed and settled ones Done.
  for (const it of [...unplaced.open, ...unplaced.closed]) {
    const group = followUpGroup(it);
    if (group == null) continue;
    const muted = group === 'done';
    push({
      id: `finding:${it.priorFindingId}`,
      source: 'ai',
      group,
      title: it.title,
      who: null,
      mark: muted ? null : followUpMark(it),
      kindLine: findingKindLine({ severity: it.severity, lens: null }, ['raised in an earlier review']),
      body: () => (
        <ul className="m-0 list-none p-0">
          <FollowUpRow item={it} muted={muted} {...followUpRowProps} {...followUpWrite(it)} />
        </ul>
      ),
      chat: null,
    });
  }
  for (const it of unplaced.settled) {
    push({
      id: `finding:${it.priorFindingId}`,
      source: 'ai',
      group: 'done',
      title: it.title,
      who: null,
      mark: null,
      kindLine: findingKindLine({ severity: it.severity ?? 'nit', lens: null, unlabelled: it.severity == null }, ['settled by a reply']),
      body: () => (
        <ul className="m-0 list-none p-0">
          <SettledEarlierRow item={it} changedPaths={changedPaths} onOpenInChanges={onOpenInChanges} />
        </ul>
      ),
      chat: null,
    });
  }
  // Other reviewers' threads, as the run judged them (or as later Check threads runs judged them).
  const threadItems = (currentThreads != null ? currentThreads.items : review.threadAssessments) ?? [];
  // A later Check threads run may have judged them (its own provider): name this run's only when its
  // own assessments show. A pair's come from ONE half: that half's provider.
  const threadsBy = currentThreads == null ? threadsByName(storedReview) : undefined;
  const live = slots.live;
  // A thread as the run judged it (a past review, or one the synced list does not hold).
  const storedThread = (t: (typeof threadItems)[number]): ReviewQueueEntry => ({
    ...threadQueueItem(t),
    kindLine: threadKindLine(t),
    body: () => <ThreadOpenItem t={t} onOpenThread={onOpenThread} by={threadsBy} />,
    chat: null,
  });
  if (live != null) {
    // NOW: every synced thread is a row (lib/prThreadQueue.ts), the AI's judgement laid on top. A thread
    // that is a finding row's posted copy is drawn under that finding instead.
    const attached = attachPostedThreads(
      entries,
      postedThreadRows([
        ...review.findings,
        ...(team?.view.allFindings ?? []).map((p) => ({ id: p.findingId, threadId: p.threadId })),
        ...(review.followUp?.items ?? []).map((it) => ({ id: it.priorFindingId, threadId: it.threadId })),
      ]),
      live,
    );
    entries.splice(0, entries.length, ...attached.entries);
    const judgements = new Map(threadItems.map((t) => [t.threadId, t] as const));
    for (const e of live.entries(judgements, attached.shown)) push(e);
    // A judged thread the PR's synced list does not hold (not synced yet, or gone): never dropped,
    // drawn as the run judged it.
    for (const t of threadItems) if (!live.has(t.threadId) && !attached.shown.has(t.threadId)) push(storedThread(t));
  } else {
    // A past review: the threads as that run judged them.
    for (const t of threadItems) push(storedThread(t));
  }
  // SonarCloud's analysis of the PR's LATEST commit — the same cached read the list's tools make.
  for (const e of slots.sonar?.entries ?? []) push(e);
  for (const e of slots.extraEntries ?? []) push(e);
  // SAME ISSUE: the run's own links (identity + the reviewer's) and each team point's merged findings.
  // A set counts ONCE in the band and the bar.
  const sameIssue: SameIssueEdge[] = [
    ...reviewSameIssueEdges(review, threadItems),
    ...(team?.view.allFindings ?? []).flatMap(pointSameIssueEdges),
  ];
  const counts = queueCounts(foldSameIssue(entries, sameIssue));

  const [refsOpen, setRefsOpen] = useState(false);
  const refs = review.docReferences ?? [];
  const posted = review.reviewMode !== 'skip' ? reviewPostedLine(review, relativeTime) : null;
  const leadUrl = leadTeammate != null ? safeExternalUrl(leadTeammate.githubUrl) : null;

  const band = (
    <ReviewVerdictBand
      verdict={leadTeammate != null ? leadTeammate.verdict : review.verdict}
      heading={review.reviewMode === 'skip' ? 'Skipped' : 'Reviewed'}
      counts={counts}
      summary={leadTeammate != null ? (leadTeammate.summary.trim() !== '' ? leadTeammate.summary : null) : review.summary}
      pinned={slots.pinned}
      actions={slots.actions}
      lines={
        <>
          {/* WHY IT WAS NOT APPROVED (auto verdict on): one line under the verdict, always. */}
          {leadTeammate == null && notApprovedLine(storedReview) != null && (
            <div className="text-meta text-ui-ink" data-not-approved>
              {notApprovedLine(storedReview)}
            </div>
          )}
          {/* A pair whose other half did not finish: one plain line. */}
          {review.pair?.failedHalf != null && (
            <div className="text-meta text-ui-mute" data-pair-failed-half>
              {pairHalfFailedLine(review.pair.failedHalf)}
            </div>
          )}
          {slots.lines}
        </>
      }
      meta={
        <>
          {slots.switcher}
          {leadTeammate != null ? (
            <>
              <span data-testid="teammate-lead">{teammateName(leadTeammate.poster)}’s review</span>
              {leadUrl != null && (
                <a href={leadUrl} target="_blank" rel="noreferrer" className="hit inline-flex items-center gap-1 text-ui-mute hover:text-ui-ink hover:underline">
                  Open on GitHub
                  <ExternalLinkIcon size={11} aria-hidden />
                </a>
              )}
            </>
          ) : (
            <>
              {/* NO COMMIT HASH in the band (2026-12-16: the review history rail names each review's commit);
                  only a review BEHIND the head says so, here in the details row. */}
              {currency != null && currency.tone !== 'current' && <CurrencyPill currency={currency} />}
              {review.reviewMode !== 'skip' && (
                <span className="inline-flex items-center gap-1">
                  {review.pair?.halves != null && review.pair.halves.length > 0
                    ? pairModelsLabel(review.pair.halves)
                    : aiRunLabel(review.provider, review.model, review.effort)}
                  <RunInfo review={review} storedReview={storedReview} runCost={runCost} />
                </span>
              )}
              {posted != null && <span data-testid="review-posted">{posted}</span>}
            </>
          )}
          {/* THE FOLLOW-UP LINE ("2 older comments: …"), in the meta row (2026-12-16, a shorter band). */}
          {followUpLine != null && <span data-testid="review-follow-up-line">{followUpLine}</span>}
          {refs.length > 0 && (
            <MetaButton onClick={() => setRefsOpen((o) => !o)} expanded={refsOpen}>
              Reference docs ({refs.length})
            </MetaButton>
          )}
          {slots.meta}
        </>
      }
    />
  );

  return (
    <div className="space-y-4">
      {band}
      {slots.status}
      {slots.below}
      {/* The reference-library passages this run used (docs/REFERENCE-DOCS.md § Use in reviews): on
          demand from the band, and only when there are some. */}
      {refsOpen && refs.length > 0 && <DocReferencesSection references={review.docReferences} by={by} />}
      <ReviewQueueView
        entries={entries}
        sameIssue={sameIssue}
        wide={wide}
        emptyLine={review.reviewMode === 'skip' ? 'Nothing to review in this change.' : 'Nothing found.'}
        chatPrId={chatReviewId != null ? review.prId : null}
        select={slots.select}
        only={slots.only}
        more={(close) => (
          <QueueMoreTools
            info={<QueueInfoBody by={by} />}
            checkThreadsPrId={
              checkThreadsPrId != null && (live != null ? live.openCount > 0 : threadItems.length > 0)
                ? checkThreadsPrId
                : null
            }
            copy={<CopyAllFindingsButton findings={findings} editable={editable} />}
            chatPrId={chatReviewId != null ? review.prId : null}
            close={close}
          />
        )}
        tools={
          <>
            {/* SonarCloud, on its own line: the gate and measures always, its buttons folded (its issues are
                rows above). Absent when the workspace has no SonarCloud set up and nothing was stored. */}
            {slots.sonar != null && <ClaudeReviewSonarTools {...slots.sonar.tools} />}
            {leftOutLine != null && (
              <p className="text-meta text-ui-mute" title={(review.followUp?.leftOut ?? []).map((l) => l.title).join('\n')}>
                {leftOutLine}
              </p>
            )}
          </>
        }
      />
      <div className="space-y-7 pt-3">
        {/* THE REVIEW CHAT: one full-width section about the whole review, under the queue and above the
            checks; collapsed until opened or until an item is added to it. */}
        {chatReviewId != null && <ReviewChatSection reviewId={chatReviewId} prId={review.prId} reviewProvider={chatProvider} />}
        {slots.checks}
        {/* The tickets' open points and the code that depends on each — never blocking
            (docs/CLAUDE-REVIEW.md § Open points). Absent when the run was given none. */}
        <ClaudeReviewOpenPointsSection
          openPoints={review.openPoints}
          changedPaths={changedPaths}
          onOpenInChanges={onOpenInChanges}
        />
        {slots.foot}
      </div>
    </div>
  );
}

/** The team layout's inputs (the latest run only; `ClaudeReviewResponse.teamView`). */
interface TeamLayout {
  view: ClaudeTeamReviewView;
  reviews: readonly ClaudeTeammateReview[];
  // Every Claude + Codex pair half's review id (the model is named only for a pair's finding).
  pairReviewIds: ReadonlySet<number>;
}

const NO_JUDGEMENTS: ReadonlyMap<number, ClaudeThreadAssessment> = new Map();

/**
 * NOW, WITHOUT A FINISHED RUN OF THE READER'S (none yet, the latest failed, or one is running): the band
 * says so (a teammate's newer posted review leads it when there is one), and every review's findings
 * list by their state, read-only, with the CI check's rows.
 */
function NoRunReview({
  team,
  env,
  heading,
  wide,
  slots,
  judgements = NO_JUDGEMENTS,
  checkThreadsPrId = null,
}: {
  team: TeamLayout | null;
  env: CardEnv;
  heading: string;
  wide: boolean;
  slots: ReviewTabSlots;
  // The AI's current read of each thread (a later Check threads run's), by thread id. Empty with AI off.
  judgements?: ReadonlyMap<number, ClaudeThreadAssessment>;
  // Offer "Check threads" (AI on).
  checkThreadsPrId?: number | null;
}): JSX.Element {
  const lead = leadingTeammateReview(team?.view, team?.reviews);
  const points = team?.view.allFindings ?? [];
  const rows = teamFindingRows(points, [] as ClaudeFinding[]);
  const entries: ReviewQueueEntry[] = [];
  const pointEntry = (p: ClaudeTeamPoint): ReviewQueueEntry => {
    const raised = raisedByLabel(p, team?.pairReviewIds ?? new Set());
    const c = pointCard(p);
    return {
      ...pointQueueItem(p, { who: pointWho(raised) }),
      kindLine: findingKindLine({ ...c.finding, unlabelled: c.unlabelled }, [closedReason(p.state)]),
      body: () => <PointFindingCard card={c} raisedBy={raised} env={env} variant="pane" />,
      threadInCard: true,
      chat: null,
    };
  };
  for (const e of rows.open) if (e.kind === 'point') entries.push(pointEntry(e.point));
  for (const p of rows.closed) entries.push(pointEntry(p));
  // Every synced thread (a point's posted copy drawn under the point), then SonarCloud and CI.
  let all: ReviewQueueEntry[] = entries;
  if (slots.live != null) {
    const attached = attachPostedThreads(
      entries,
      postedThreadRows(points.map((p) => ({ id: p.findingId, threadId: p.threadId }))),
      slots.live,
    );
    all = [...attached.entries, ...slots.live.entries(judgements, attached.shown)];
  }
  all.push(...(slots.sonar?.entries ?? []), ...(slots.extraEntries ?? []));
  const sameIssue = points.flatMap(pointSameIssueEdges);
  const showCheckThreads = checkThreadsPrId != null && (slots.live?.openCount ?? 0) > 0;
  const leadUrl = lead != null ? safeExternalUrl(lead.githubUrl) : null;
  return (
    <div className="space-y-4">
      <ReviewVerdictBand
        verdict={lead?.verdict ?? null}
        heading={heading}
        counts={queueCounts(foldSameIssue(all, sameIssue))}
        summary={lead != null && lead.summary.trim() !== '' ? lead.summary : null}
        pinned={slots.pinned}
        actions={slots.actions}
        lines={slots.lines}
        meta={
          <>
            {slots.switcher}
            {lead != null && <span data-testid="teammate-lead">{teammateName(lead.poster)}’s review</span>}
            {leadUrl != null && (
              <a href={leadUrl} target="_blank" rel="noreferrer" className="hit inline-flex items-center gap-1 text-ui-mute hover:text-ui-ink hover:underline">
                Open on GitHub
                <ExternalLinkIcon size={11} aria-hidden />
              </a>
            )}
            {slots.meta}
          </>
        }
      />
      {slots.status}
      {slots.below}
      {/* Always drawn: with no review and no thread it is the empty panel, "No review threads found". */}
      <ReviewQueueView
        entries={all}
        sameIssue={sameIssue}
        wide={wide}
        select={slots.select}
        only={slots.only}
        emptyPane="No review threads found"
        more={
          showCheckThreads
            ? (close) => <QueueMoreTools checkThreadsPrId={checkThreadsPrId!} chatPrId={null} close={close} />
            : null
        }
        // Only a tool that is there draws the row (an empty one left a stray rule over an empty list).
        tools={slots.sonar != null ? <ClaudeReviewSonarTools {...slots.sonar.tools} /> : undefined}
      />
      <div className="space-y-7 pt-3">
        {slots.checks}
        {slots.foot}
      </div>
    </div>
  );
}

/** A TEAMMATE'S POSTED REVIEW, opened from the review switcher: its verdict, summary and findings,
 *  read-only (each with the reader's own card: Copy, the code in Changes, its comment on GitHub). */
function PastTeammateReview({
  review: t,
  env,
  wide,
  slots,
}: {
  review: ClaudeTeammateReview;
  env: CardEnv;
  wide: boolean;
  slots: ReviewTabSlots;
}): JSX.Element {
  const name = teammateName(t.poster);
  const url = safeExternalUrl(t.githubUrl);
  const entries: ReviewQueueEntry[] = [];
  for (const f of t.findings) {
    const card = teammateFindingCard(f, t);
    const group = findingSeverityGroup(card.unlabelled ? null : card.finding.severity);
    if (group == null) continue;
    const model = t.pair ? providersLabel(f.providers ?? []) : null;
    const raised = { label: [name, model].filter(Boolean).join(' · '), posters: [t.poster] };
    entries.push({
      id: `finding:${card.finding.id}`,
      source: 'ai',
      group,
      title: card.finding.title,
      who: raised.label,
      mark: null,
      kindLine: findingKindLine({ ...card.finding, unlabelled: card.unlabelled }),
      // A past review is never acted on: no reminder from here.
      body: () => <PointFindingCard card={card} raisedBy={raised} env={{ ...env, onPostReminder: null }} variant="pane" />,
      threadInCard: true,
      chat: null,
    });
  }
  return (
    <div className="space-y-4">
      <ReviewVerdictBand
        verdict={t.verdict}
        heading="Reviewed"
        counts={queueCounts(entries)}
        summary={t.summary.trim() !== '' ? t.summary : null}
        actions={slots.actions}
        meta={
          <>
            {slots.switcher}
            <span data-testid="teammate-lead">{name}’s review</span>
            {url != null && (
              <a href={url} target="_blank" rel="noreferrer" className="hit inline-flex items-center gap-1 text-ui-mute hover:text-ui-ink hover:underline">
                Open on GitHub
                <ExternalLinkIcon size={11} aria-hidden />
              </a>
            )}
          </>
        }
      />
      {slots.status}
      {slots.below}
      <ReviewQueueView entries={entries} wide={wide} emptyLine="No line-level findings." />
    </div>
  );
}

/** What the shared card needs for a point that is not one of the latest run's own findings. */
interface CardEnv {
  prId: number;
  prUrl: string;
  repoFullName: string;
  changedPaths: ReadonlySet<string>;
  postingFindingId: number | null;
  postErrorFindingId: number | null;
  postErrorMessage: string | null;
  onOpenInChanges?: OpenInChanges;
  // "Post reminder" of a teammate's open point (lib/teamReview.ts `pointCard` decides which). null ⇒
  // never offered (a past review).
  onPostReminder: ((findingId: number) => Promise<unknown>) | null;
}

/**
 * EVERY FINDING LOOKS THE SAME: a teammate's point, an older run's or a closed one is drawn with the
 * reader's own card (`FindingRow`) — severity, title and text, suggestion, the path that opens the
 * code in Changes, "Posted · <when>" linking its comment, who raised it. Read-only but for Copy and,
 * on a teammate's open point, "Post reminder" (posted as the reader, linking theirs).
 */
function PointFindingCard({
  card,
  raisedBy,
  env,
  note = null,
  variant = 'card',
}: {
  card: FindingCard;
  raisedBy: RaisedBy;
  env: CardEnv;
  note?: ReactNode;
  variant?: 'card' | 'pane';
}): JSX.Element {
  const f = card.finding;
  const remind = card.remind ? env.onPostReminder : null;
  return (
    <FindingRow
      variant={variant}
      note={note}
      card={{ unlabelled: card.unlabelled, reason: card.reason }}
      raisedBy={raisedBy}
      prId={env.prId}
      finding={f}
      editable={false}
      prUrl={env.prUrl}
      repoFullName={env.repoFullName}
      headSha={card.headSha}
      posting={env.postingFindingId === f.id}
      postError={env.postErrorFindingId === f.id ? env.postErrorMessage : null}
      inChangeset={env.changedPaths.size > 0 ? env.changedPaths.has(f.path) : f.fileInDiff}
      onOpenInChanges={env.onOpenInChanges}
      onPostReminder={remind != null ? () => remind(f.id) : undefined}
      // Another review's finding cites no section of this run's reference library.
      docReferences={null}
    />
  );
}

// PR REFERENCES across the whole tab ("ledger-library#66", "#352") link to that PR in Limn. Known PRs
// come from what is on screen (the ticket reviews' members — the same cached query the ticket link
// reads — and this PR); the rest go in ONE batched lookup (ReviewPrRefsProvider).
function ReviewTabPrRefs({
  pr,
  review,
  children,
}: {
  pr: PrDetail;
  review: ClaudeReview | null;
  children: ReactNode;
}): JSX.Element {
  const ai = useAiCapabilities();
  const tickets = useTicketReviews(pr.id, ai.enabled);
  const ticketReviews = tickets.data;
  // The CI check's prose too — the same cached query the section reads (no extra request).
  const ci = useCiReview(pr.id, ai.enabled);
  const ciReview = ci.data?.review;
  // The review chat's answers are linked too. This OBSERVES the thread the chat section reads
  // (same key, `enabled: false`), so it adds no request; the section itself fetches it on mount.
  const chatId = review?.status === 'succeeded' && review.reviewMode !== 'skip' ? review.id : null;
  const chat = useClaudeReviewChat(chatId ?? -1, null, false);
  const chatMessages = chatId != null ? chat.data?.messages : undefined;
  const known = useMemo<KnownPr[]>(() => {
    const out: KnownPr[] = [{ prId: pr.id, repoFullName: pr.repoFullName, number: pr.number, title: pr.title }];
    for (const t of ticketReviews?.tickets ?? []) {
      for (const m of t.review?.members ?? []) {
        out.push({ prId: m.prId, repoFullName: m.repo, number: m.number, title: m.title });
      }
    }
    return out;
  }, [pr.id, pr.repoFullName, pr.number, pr.title, ticketReviews]);
  const texts = useMemo(
    () => [
      ...reviewTexts(review, (ticketReviews?.tickets ?? []).map((t) => t.review)),
      ...(chatMessages ?? []).filter((m) => m.role === 'assistant' && m.content.includes('#')).map((m) => m.content),
      ...(ciReview != null
        ? [ciReview.summary, ...ciReview.items.flatMap((i) => [i.cause, i.explanation, i.suggestion])].filter(
            (t): t is string => t != null && t.includes('#'),
          )
        : []),
    ],
    [review, ticketReviews, chatMessages, ciReview],
  );
  // ONE batch: wait for the ticket reviews (their members are resolved on screen, so the batch
  // must not ask for them) and for the chat thread, when either is coming.
  const ready =
    (!ai.enabled || tickets.data !== undefined || tickets.isError) &&
    (!ai.enabled || ci.data !== undefined || ci.isError) &&
    (chatId == null || chat.data !== undefined || chat.isError);
  return (
    <ReviewPrRefsProvider
      currentPrId={pr.id}
      currentRepoFullName={pr.repoFullName}
      known={known}
      texts={texts}
      ready={ready}
    >
      {children}
    </ReviewPrRefsProvider>
  );
}

// THE MAIN BUTTON: hand a completed review to the agentic fixer. Opens the AI Fix tab with this review
// picked; the server builds the seed from the stored run (the fix starts only on that tab's Start fix,
// behind its AiRunGate kind="fix"). Free, local-only (`me.ai`); shown only once a review has succeeded.
function FixFromReviewButton({
  prId,
  review,
  primary,
}: {
  prId: number;
  review: ClaudeReview;
  // The tab's ONE primary action, unless a re-review is (no review, or it is behind the head).
  primary: boolean;
}): JSX.Element {
  const openAiFixFromReview = useFilters((s) => s.openAiFixFromReview);
  const name = useAiProviderName();
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        onClick={() => openAiFixFromReview(prId, review.id)}
        // THE WRENCH ONLY (2026-12-16): the Fix tab's own icon, so the band's first row fits; the name is
        // its label and tooltip, and the ⓘ beside it says what it does.
        aria-label="Fix from this review"
        title="Fix from this review"
        data-testid="fix-from-review"
        className={cx(
          'inline-flex h-8 w-8 items-center justify-center rounded-ui touch:h-11 touch:w-11',
          primary ? 'bg-ui-accent-fill text-ui-on-accent hover:brightness-110' : 'bg-ui-raise text-ai-signal hover:bg-ui-hover',
          FOCUS_RING,
        )}
      >
        <WrenchIcon size={14} aria-hidden />
      </button>
      <InfoButton title="Fix from this review">
        <p>
          Opens AI Fix with this review picked. {name} edits the code to address the findings and
          threads still to fix. Nothing is pushed until you press the button there.
        </p>
      </InfoButton>
    </span>
  );
}

/** This element's width, kept current (0 until measured). */
function useElementWidth(el: HTMLElement | null): number {
  const [w, setW] = useState(0);
  useEffect(() => {
    if (el == null) return;
    const read = (): void => setW(Math.floor(el.getBoundingClientRect().width));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return w;
}

// The queue sits beside the open item from this width of the TAB (not the window: the PR drawer and a
// pane beside the timeline are narrower than the screen).
const QUEUE_SIDE_BY_SIDE_PX = 900;

export function ClaudeReviewTab({
  pr,
  usersById,
  onOpenInChanges,
  onOpenThread,
  openInChangesFor,
  selectRequest = null,
  only = null,
  oneColumn = false,
}: {
  pr: PrDetail;
  usersById: Map<number, User>;
  // A thread's "Show in context" (PrDetail's ladder); absent ⇒ no such control on the thread cards.
  openInChangesFor?: OpenThreadInChanges;
  // A row to open (a thread link landing on this tab), and "show only these" (PrDetail's presets).
  selectRequest?: QueueSelectRequest | null;
  only?: QueueOnly | null;
  /** The PR drawer (a short strip under the timeline): always one column, whatever its width. */
  oneColumn?: boolean;
  // Provided by PrDetail (which owns the tab state). Absent ⇒ every code anchor keeps its
  // pre-existing GitHub link.
  onOpenInChanges?: OpenInChanges;
  // Opens a review thread in the Changes tab, scrolled to it (PrDetail's `showThread`).
  onOpenThread?: (threadId: number) => void;
}): JSX.Element {
  const ai = useAiCapabilities();
  // AI off: the review route is not there (no request); the tab lists the threads, SonarCloud and the
  // PR's reviews.
  const { data, isLoading } = useClaudeReview(ai.enabled ? pr.id : null);
  // THE READER'S OWN PR (the App-root `['me']` cache, no fetch): no "Post reminder" anywhere here.
  const myLogin = useMe().data?.user?.login ?? null;
  const authorLogin = pr.authorId != null ? (usersById.get(pr.authorId)?.githubLogin ?? null) : null;
  const ownPr = myLogin != null && authorLogin != null && myLogin.toLowerCase() === authorLogin.toLowerCase();
  const review = data?.review ?? null;
  // The tab has this finished run on screen: the reader has SEEN it (My Turn's "New AI review"
  // card retires). Once per run, only while the server says it is unseen.
  useClaudeReviewSeen(pr.id, review, data?.enabled === true);

  // WHICH FILES THIS PR TOUCHES — assembled WITHOUT issuing a request. `pr.files` is the
  // lean metadata list already on the PrDetail payload, and `['pr-files', prId]` is the
  // Changes tab's own query (staleTime: Infinity, IndexedDB-persisted), read
  // opportunistically: populated whenever the user has opened Changes, absent otherwise.
  // Deliberately NOT `usePrFiles(pr.id)` — that is a LIVE GitHub round trip, and firing it
  // from a tab that renders no diffs would spend quota just to pick a link style.
  const qc = useQueryClient();
  const changedPaths = useMemo(() => {
    const set = new Set<string>();
    for (const f of pr.files) set.add(f.path);
    const cached = qc.getQueryData<PrFilesResponse>(['pr-files', pr.id]);
    for (const f of cached?.files ?? []) {
      set.add(f.path);
      if (f.previousPath) set.add(f.previousPath);
    }
    return set;
  }, [pr.files, pr.id, qc]);

  // THE PER-RUN MODEL MENU (lib/modelPick.ts): every signed-in provider's models, opening on the
  // DEFAULT provider's (Settings → AI) most thorough one — never seeded from the stored run, or every
  // already-reviewed PR would keep reopening on its old model, and a run stored under a retired id
  // (the old Opus 4.8) would become a select value with no option. A pick stays until remount.
  // While BOTH providers can review, it also lists "Claude + Codex" (a pair: Claude, then Codex).
  const modelPick = useReviewModelPick(DEFAULT_CLAUDE_REVIEW_MODEL);

  // Same-SHA re-run confirmation (warn-but-allow).
  const [confirmRerun, setConfirmRerun] = useState(false);

  // THE SPLIT BUTTON (lib/reviewPostMode.ts): the main part runs the reader's last choice, "Review
  // only" or "Review and post"; the caret picks the other. The re-run confirm runs the one picked.
  const [postMode, setPostMode] = useState<ReviewPostMode>(() => readReviewPostMode());
  const [rerunMode, setRerunMode] = useState<ReviewPostMode>('review_only');

  // WHAT THE TAB SHOWS (lib/teamReview.ts `nextShownReview`): null = NOW — the PR as it stands across
  // every review — or one past review the reader opened from the review switcher, read-only. NEWEST
  // ALWAYS SHOWS: the next review that starts or lands (the reader's, queued or running, auto or
  // manual, or a teammate's newly imported) takes over from a past one.
  const [shown, setShown] = useState<ShownReview | null>(null);
  const previousNewestKey = useRef<string | null>(null);

  // THE BAND'S PANELS, each opened on demand and closed by default: the reviews list (the switcher),
  // the design and the on-demand story check.
  // THE REVIEW HISTORY RAIL: CLOSED every time the tab opens (2026-12-15); nothing remembers it. It stays
  // open while the reader works in this mount.
  const [railOpen, setRailOpenState] = useState(false);
  const toggleRail = (): void => setRailOpenState((o) => !o);
  const [designOpen, setDesignOpen] = useState(false);
  const [storyOpen, setStoryOpen] = useState(false);

  // Side by side from the TAB's own width (the PR drawer is always one column).
  const [boxEl, setBoxEl] = useState<HTMLDivElement | null>(null);
  const boxWidth = useElementWidth(boxEl);
  const wide = !oneColumn && boxWidth >= QUEUE_SIDE_BY_SIDE_PX;

  const generate = useGenerateReview(pr.id);
  // A start in flight from ANY surface (this tab or the Open PRs table) — one shared mutation key.
  const starting = useClaudeReviewStarting(pr.id);
  const cancel = useCancelReview(pr.id);
  const updateFinding = useUpdateFinding(pr.id);
  const postFinding = usePostFinding(pr.id);

  // Per-finding single-comment posting state (one shared mutation; disambiguate
  // by the variables of the in-flight/last call).
  const postingFindingId = postFinding.isPending
    ? (postFinding.variables?.findingId ?? null)
    : null;
  const postErrorFindingId = postFinding.isError
    ? (postFinding.variables?.findingId ?? null)
    : null;
  const postErrorMessage = postFinding.isError
    ? ((postFinding.error as Error)?.message ?? 'Failed to post comment')
    : null;

  // Re-pick what is shown on every read (see `nextShownReview`).
  const newestKey = data != null ? newestReviewKey(review?.id ?? null, data.teammateReviews) : null;
  useEffect(() => {
    if (data == null) return;
    setShown((s) => nextShownReview({ shown: s, newestKey, previousKey: previousNewestKey.current }));
    previousNewestKey.current = newestKey;
  }, [newestKey, data == null]);

  const isRunning = review?.status === 'running' || review?.status === 'queued';
  // An AUTO review holds this PR (waiting in its lane, or running): the manual start is locked
  // until it ends — the server answers 409 AutoReviewInProgress otherwise.
  const autoHold: 'queued' | 'running' | null =
    data?.autoReview ?? (isRunning && review?.trigger === 'auto' ? 'running' : null);
  // A failed AUTO run to show (and maybe Retry) — the latest run, or the latest auto run at the head.
  const failedAuto = failedAutoReviewLine(data);
  // Live progress over SSE — pushes each phase/activity/usage change in real time
  // and self-invalidates the full review on the terminal `done` (so the finished
  // result loads without a poll).
  const { status } = useClaudeReviewStream(pr.id, isRunning);

  // EVERY REVIEW ON THE PR (the reader's runs, a pair once, and teammates' posted reviews), newest
  // first; the first row is now. Hooks below MUST run unconditionally — before any early return.
  const reviewItems = useMemo(
    () => reviewsOnPr(data?.history ?? [], data?.teammateReviews ?? [], data?.teamView?.decisions ?? [], { ownPr }),
    [data?.history, data?.teammateReviews, data?.teamView?.decisions, ownPr],
  );
  // A pick of the reader's latest review (either half of a pair) is now.
  const latestItem = review != null ? reviewItems.find((i) => i.runIds.includes(review.id)) ?? null : null;
  const viewingLatest =
    shown == null || (latestItem != null && itemShows(latestItem, shown));
  const shownItem = !viewingLatest && shown != null ? reviewItems.find((i) => itemShows(i, shown)) ?? null : null;
  const { data: historicReview } = useClaudeReviewById(
    !viewingLatest && shown?.kind === 'own' ? (shownItem?.target?.kind === 'own' ? shownItem.target.id : shown.id) : null,
  );
  const pastTeammate =
    !viewingLatest && shown?.kind === 'teammate'
      ? (data?.teammateReviews ?? []).find((t) => t.reviewId === shown.reviewId) ?? null
      : null;
  const pairReviewIds = useMemo(
    () => pairReviewIdsOf(data?.history ?? [], data?.teammateReviews ?? []),
    [data?.history, data?.teammateReviews],
  );
  const shownReview: ClaudeReview | null = viewingLatest
    ? review
    : shown?.kind === 'own'
      ? historicReview ?? null
      : null;
  // THE CI CHECK'S ROWS, in the queue (the section's own rule; the same cached reads). An older code
  // review's stored CI diagnosis of this commit is history, shown only while no CI review exists.
  const ciRows = useCiCheckRows(pr, shownReview?.status === 'succeeded' ? shownReview : null);
  // The PR's tickets and their story checks (the same cached query the PR references read): the
  // band's ticket link and its criteria count.
  const { data: ticketReviews } = useTicketReviews(pr.id, ai.enabled);

  // THE PR'S THREADS (ReviewTabThreads.tsx) and SONARCLOUD (the latest commit), on now. A row opened from a
  // thread card ("Also flagged on this line by …") is a request like a link's.
  const [localSelect, setLocalSelect] = useState<QueueSelectRequest | null>(null);
  const select =
    selectRequest != null && (localSelect == null || selectRequest.nonce > localSelect.nonce) ? selectRequest : localSelect;
  const live = useLiveThreads({
    pr,
    usersById,
    openInChangesFor,
    onSelect: (id) => setLocalSelect({ id, nonce: Date.now() }),
  });
  const sonar = useSonarQueue(
    pr.id,
    review?.head?.currentHeadSha ?? pr.headSha ?? null,
    shownReview?.headSha ?? null,
    ai.enabled,
    changedPaths,
    onOpenInChanges,
  );

  if (isLoading) {
    return <div className="px-4 py-3 text-body text-ui-faint">Loading…</div>;
  }

  // AI OFF (the kill switch, no agent): the tab is still the PR's review — every thread, SonarCloud, the
  // bots' triage and the PR's reviews and actions. Nothing names the AI.
  if (!ai.enabled || data?.enabled === false) {
    return (
      <div className="px-5 pb-10 pt-3 max-md:px-3">
        <div ref={setBoxEl} className="min-w-0 space-y-4">
          <NoRunReview
            team={null}
            env={{
              prId: pr.id,
              prUrl: pr.githubUrl,
              repoFullName: pr.repoFullName,
              changedPaths,
              postingFindingId: null,
              postErrorFindingId: null,
              postErrorMessage: null,
              onOpenInChanges,
              onPostReminder: null,
            }}
            heading="Review"
            wide={wide}
            slots={{
              live,
              sonar,
              select,
              only,
            }}
          />
        </div>
      </div>
    );
  }

  const alreadyReviewed =
    review?.status === 'succeeded' && review.headSha === pr.headSha;
  // The latest run against the PR's head: shown beside the Re-review button, in amber when newer
  // commits (or a rewritten history) have landed since.
  const latestCurrency = review?.status === 'succeeded' ? currencyOf(review, pr.headSha) : null;
  const latestOutdated = latestCurrency?.tone === 'behind' ? latestCurrency.label : null;

  const runGenerate = (mode: ReviewPostMode): void => {
    // Create/resume the AudioContext now, during this user gesture, so the
    // completion chime can play later without one (browsers gate WebAudio behind
    // a gesture). No-op / swallowed if WebAudio is unavailable.
    unlockReviewSound();
    setConfirmRerun(false);
    // No story: the PR review looks at the code. Stories are the Ticket tab's.
    // The run goes to the provider the menu picked (the server validates the pair). "Claude + Codex"
    // starts a pair: Claude first, then Codex.
    // "Review and post" posts the run when it ends, under the auto-post rules (the press is consent).
    generate.mutate({
      ...(modelPick.pair
        ? { model: modelPick.chosen.model, pair: true }
        : { model: modelPick.chosen.model, provider: modelPick.chosen.provider }),
      ...(mode === 'post' ? { postMode: 'post' as const } : {}),
    });
  };

  const onRunClick = (mode: ReviewPostMode): void => {
    if (mode !== postMode) {
      setPostMode(mode);
      writeReviewPostMode(mode);
    }
    if (alreadyReviewed) {
      setRerunMode(mode);
      setConfirmRerun(true);
    } else {
      runGenerate(mode);
    }
  };
  const runDisabled = isRunning || starting || autoHold != null;
  const runPrimary = review == null || latestOutdated != null;

  const showPick = (target: ShownReview | null): void => {
    setShown(target);
  };
  // THE TEAM LAYOUT (now only): where the PR stands, and every review's findings by their state.
  const standings = standingRows(data?.teamView?.standings);
  const team: TeamLayout | null =
    viewingLatest && data?.teamView != null
      ? { view: data.teamView, reviews: data.teammateReviews ?? [], pairReviewIds }
      : null;

  // Editing + posting are only enabled for the latest review (a Claude + Codex pair is ONE review,
  // addressed by its latest half — the server's consolidated view).
  const canEdit = viewingLatest && review != null;
  // The shared card's environment, for the points drawn outside ClaudesReview (no finished run of the
  // reader's, or a teammate's past review). Reminders only on now.
  const teamCardEnv: CardEnv = {
    prId: pr.id,
    prUrl: pr.githubUrl,
    repoFullName: pr.repoFullName,
    changedPaths,
    postingFindingId,
    postErrorFindingId,
    postErrorMessage,
    onOpenInChanges,
    onPostReminder: viewingLatest && !ownPr ? (findingId) => postFinding.mutateAsync({ findingId, reminder: true }) : null,
  };

  const phase = status?.progress?.phase ?? null;
  const liveRow = review != null && (review.status === 'running' || review.status === 'queued') ? review : null;
  // WHO IS RUNNING: the running row's provider (stamped at queue time with the reader's pick), never
  // the default's — a Codex run picked while Claude is the default reads "Running Codex review".
  // Before the row loads, the pick that started it.
  const liveProvider: AiProviderId =
    status?.pair?.provider ?? (liveRow ? aiRunProvider(liveRow.provider, liveRow.model) : modelPick.chosen.provider);
  const phaseLabel = phase != null ? (PHASE_LABEL[phase] ?? phase) : 'Starting…';

  // ---- THE BAND'S RUN BUTTONS ----
  // The run controls are ALWAYS shown; a missing AI runtime or Claude credential replaces only the Run
  // button (AiRunGate), so past reviews stay usable.
  // ⚠ THERE IS NOWHERE IN THE APP TO ENTER A KEY, AND THE LINE MUST NOT PRETEND OTHERWISE: both
  // credential rungs (an ambient Claude Code session, then ANTHROPIC_API_KEY) live outside the SPA.
  const runButtons = (
    <span className="inline-flex flex-wrap items-center gap-2">
      {/* THE MODEL is chosen in the caret's menu (2026-12-16, a shorter band); the spend line is in the
          meta row (`AiBudgetMeter` there), so the gate draws no meter of its own. */}
      <AiRunGate kind="review" auth={data?.auth} anyProvider provider={modelPick.chosen.provider} meter={false} lockProviders={modelPick.pair ? ['claude', 'codex'] : [modelPick.chosen.provider]}>
      {/* THE SPLIT BUTTON: the main part runs the last choice; the caret opens both. */}
      <span className="inline-flex items-stretch">
      <button
        type="button"
        onClick={() => onRunClick(postMode)}
        disabled={runDisabled}
        title={`Runs on ${modelPick.chosen.label}`}
        // The tab's ONE primary action while there is no review or it is behind the head;
        // a quiet secondary otherwise (a re-run of a current review is rarely the point).
        className={cx(
          'inline-flex h-8 items-center rounded-l-ui px-3 text-body font-medium touch:h-11 touch:px-4 disabled:cursor-not-allowed disabled:opacity-50',
          runPrimary
            ? 'bg-ui-accent-fill text-ui-on-accent hover:brightness-110'
            : 'bg-ui-raise text-ui-ink hover:bg-ui-hover',
          FOCUS_RING,
        )}
      >
        {reviewRunButtonLabel(postMode, review != null)}
      </button>
      <Menu
        label="Review choices"
        align="end"
        items={[
          ...(['review_only', 'post'] as const).map((m) => ({
            id: m,
            label: REVIEW_POST_MODE_LABEL[m],
            hint: m === 'post' ? 'Posts to GitHub when done' : 'Kept in Ensemble',
            icon: m === postMode ? <CheckIcon size={12} /> : <span className="inline-block w-3" />,
            disabled: runDisabled,
            onSelect: () => onRunClick(m),
          })),
          // THE MODEL the next run uses (was a select beside the button).
          ...(modelPick.picks.length > 1
            ? [
                { separator: true as const, id: 'model-sep' },
                { heading: 'Model', id: 'model-heading' },
                ...modelPick.picks.map((p) => ({
                  id: `model:${p.value}`,
                  label: p.label,
                  icon: p.value === modelPick.chosen.value ? <CheckIcon size={12} /> : <span className="inline-block w-3" />,
                  disabled: isRunning || starting,
                  onSelect: () => modelPick.pick(p.value),
                })),
              ]
            : []),
        ]}
        trigger={(p) => (
          <button
            {...p}
            type="button"
            disabled={runDisabled}
            aria-label="Choose how to review"
            className={cx(
              'inline-flex h-8 items-center rounded-r-ui border-l px-2 touch:h-11 touch:px-3 disabled:cursor-not-allowed disabled:opacity-50',
              runPrimary
                ? 'border-ui-on-accent/30 bg-ui-accent-fill text-ui-on-accent hover:brightness-110'
                : 'border-ui-line bg-ui-raise text-ui-ink hover:bg-ui-hover',
              FOCUS_RING,
            )}
          >
            <CaretIcon />
          </button>
        )}
      />
      </span>
      </AiRunGate>
    </span>
  );
  const bandActions = (
    <>
      {runButtons}
      {canEdit && review?.status === 'succeeded' && <FixFromReviewButton prId={pr.id} review={review} primary={!runPrimary} />}
    </>
  );

  // ---- THE META ROW: the review switcher, Add tickets / Story check, Design ----
  const nowKey = nowReviewKey(reviewItems, review?.id ?? null);
  // Now is the newest review on the PR (a teammate's newer posted review leads it); a past pick is itself.
  const switcherLabel = reviewSwitcherLabel(
    reviewItems,
    viewingLatest ? (reviewItems.find((i) => i.target != null)?.key ?? null) : (shownItem?.key ?? null),
  );
  const versionNotes = viewingLatest ? teammateVersionLines(data?.teammateReviews) : [];
  const switcher =
    switcherLabel != null || standings.length > 1 ? (
      <MetaButton onClick={toggleRail} expanded={railOpen} title="Every review on this PR, and each person’s latest">
        {switcherLabel ?? 'Reviews'}
      </MetaButton>
    ) : null;
  // THE TICKET is the PR header's Ticket tab button (it carries the criteria count); the band names no
  // ticket. ADD TICKETS only while the PR has none: no ticket with an ident (no Ticket tab) and no
  // ticket review. STORY CHECK (on demand, here) for a PR whose ticket review has no Ticket tab, and
  // for an older review's stories that no ticket review covers.
  const ticketEntries = ticketReviews?.tickets ?? [];
  const storyTabVisible = (pr.tickets ?? []).some((t) => t.ident != null);
  const hasTicket = storyTabVisible || ticketEntries.length > 0;
  const legacyStories = shownReview?.status === 'succeeded' ? legacyOnlyEntries(shownReview.tickets ?? [], ticketEntries) : [];
  const canAddTickets = pr.ticketsAddable ?? pr.tickets != null;
  const storyPanelLabel =
    canAddTickets && !hasTicket
      ? 'Add tickets'
      : (!storyTabVisible && ticketEntries.length > 0) || legacyStories.length > 0
        ? 'Story check'
        : null;
  const bandMeta = (
    <>
      {/* The spend line (was beside the run button): only where the run button is. */}
      {ai.enabled && <AiBudgetMeter provider={modelPick.chosen.provider} />}
      {storyPanelLabel != null && (
        <MetaButton onClick={() => setStoryOpen((o) => !o)} expanded={storyOpen}>
          {storyPanelLabel}
        </MetaButton>
      )}
    </>
  );
  // IN THE BAND'S FIRST ROW, always shown (the band folds to that row, 2026-12-16).
  const bandPinned = (
    <MetaButton onClick={() => setDesignOpen((o) => !o)} expanded={designOpen} title="How data moves through this change">
      Diagram this PR
    </MetaButton>
  );
  const bandLines = (
    <>
      {/* An EARLIER Request changes still in force (it still blocks the merge), named once. */}
      {viewingLatest &&
        standings
          .filter((r) => r.earlierBlock != null)
          .map((r) => (
            <div key={r.key} className="text-meta text-ui-danger" data-testid="review-standing-block">
              {r.name}: {earlierBlockLine(r.earlierBlock!)}
            </div>
          ))}
      {canEdit && review != null && autoPostFailureLine(review.autoPost) != null && (
        <p className="text-meta text-ui-warn">{autoPostFailureLine(review.autoPost)}</p>
      )}
      {/* What auto-posting (or "Review and post") did beyond posting, on the latest run (these lived in the
          removed Post… composer): a skip that still says something, the auto verdict, lifted blocks. */}
      {canEdit && review != null && review.status === 'succeeded' && <AutoPostOutcomeLines review={review} />}
      {/* A teammate whose newest review here came from an older Ensemble: one plain "update" line. */}
      {versionNotes.length > 0 && <TeammateVersionNotes reviews={data?.teammateReviews} />}
    </>
  );

  // ---- THE REVIEW HISTORY RAIL, down the left of the tab ----
  // FIRST each Ensemble reviewer's newest verdict (where the PR stands now), THEN every review on the PR,
  // newest first, with THE REVIEW COUNT — full Ensemble reviews so far, teammates' included
  // (`teamView.reviewCount`). Picking a review never closes it. Drawn where there is a second review to go to, or a second person's verdict.
  const historyRail =
    data != null && switcher != null ? (
      <ReviewHistoryRail
        items={reviewItems}
        nowKey={nowKey}
        shown={viewingLatest ? null : shown}
        countLine={reviewCountLine(data?.teamView?.reviewCount)}
        onShow={showPick}
        open={railOpen}
        onToggle={toggleRail}
        // Where the PR stands NOW heads the rail and does not change with the review on screen.
        standings={data?.teamView?.standings}
        headSha={pr.headSha ?? null}
        prUrl={pr.githubUrl}
      />
    ) : null;

  const runStatus = (
    <div className="space-y-2 empty:hidden" data-testid="review-run-status">
      {autoHold != null && (
        <p className="text-meta text-ui-mute">
          {autoHold === 'running'
            ? 'Auto review running'
            : (autoReviewWhyLine(data?.autoReviewWhy) ?? 'Auto review queued')}
        </p>
      )}
      {isRunning && pressedPostLine(review) != null && (
        <p className="text-meta text-ui-mute">{pressedPostLine(review)}</p>
      )}
      {autoHold == null && data?.autoReviewWaiting != null && (
        <p className="text-meta text-ui-mute">
          {AUTO_REVIEW_WAITING_LABEL[data.autoReviewWaiting]}
        </p>
      )}

      {/* Same-SHA warn-but-allow confirmation. */}
      {confirmRerun && (
        <div className="flex flex-wrap items-center gap-2 rounded-ui bg-ui-surface px-3 py-2 text-body text-ui-ink">
          <span>This commit is already reviewed.</span>
          <button
            type="button"
            onClick={() => runGenerate(rerunMode)}
            disabled={autoHold != null}
            className={cx('inline-flex h-7 items-center rounded-ui bg-ui-raise px-2 text-meta font-medium hover:bg-ui-hover disabled:opacity-50 touch:h-10', FOCUS_RING)}
          >
            Run anyway
          </button>
          <button
            type="button"
            onClick={() => setConfirmRerun(false)}
            className={cx('inline-flex h-7 items-center rounded-ui px-2 text-meta text-ui-mute hover:bg-ui-hover hover:text-ui-ink touch:h-10', FOCUS_RING)}
          >
            Cancel
          </button>
        </div>
      )}

      {/* THE AUTO FIX QUEUE: the ONE auto fix line (what the next auto fix waits for, or why none
          started — only once the review finished), and this PR's auto fixes. */}
      <AutoFixQueuePanel prId={pr.id} reviewInFlight={isRunning || autoHold != null} />

      {/* Team claims: a teammate's Ensemble reviewing now, or a pending line to clear. */}
      <TeamClaimLine prId={pr.id} data={data} />

      {/* An auto-review refusal is shown by the "Auto review queued/running" note instead,
          and is history once the hold ends. */}
      {generate.isError && !isAutoReviewHoldError(generate.error) && (
        <div className="text-meta text-ui-danger">
          {(generate.error as Error)?.message ?? 'Failed to start review.'}
        </div>
      )}

      {/* Running progress. The bar is mounted OUTSIDE the isRunning gate so it observes
          the running→done transition and plays its 100%→fade-out completion (it renders
          null when idle, so this adds no chrome otherwise). */}
      <div className="empty:hidden">
        <RegenProgressBar
          active={isRunning}
          label={pairRunningLabel(aiProviderName(liveProvider), status?.pair?.role ?? null, phase, status?.pair?.both === true)}
          value={reviewProgressPct(status)}
          timeConstantSec={30}
        />
      </div>
      {isRunning && (
        <div>
          <div className="flex flex-wrap items-center gap-2 text-body">
            {/* The ONE status line every agentic pass shows (components/AiStatusLine). The clock
                runs from the run's own row when the latest one is this run, else from mount. */}
            <AiStatusLine
              stage={phaseLabel}
              since={
                review != null && status?.reviewId === review.id ? review.createdAt : null
              }
              className="text-body"
            />
            {status?.progress?.message != null && (
              <span className="text-meta text-ui-faint">
                {status.progress.message}
              </span>
            )}
            <button
              type="button"
              onClick={() => cancel.mutate()}
              disabled={cancel.isPending}
              className="ml-auto inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-50 touch:h-10 touch:px-3"
            >
              {cancel.isPending ? 'Stopping…' : 'Stop'}
            </button>
          </div>
          {/* Live activity feed from the agent run (newest-last). */}
          <AgentActivityLog lines={status?.progress?.recentActivity} runKey={status?.reviewId ?? null} />
        </div>
      )}

      {/* Failed / cancelled. A failed AUTO run: one plain line + Retry (the same sweep as "Run auto
          reviews now", for this PR) — `failedAutoReviewLine` (lib/claudeAutoReview.ts) decides. It
          shows when the latest run is a failed auto run, AND when the latest AUTO run at the current
          head failed with later manual runs there (`failedAutoAtHead`: a press ignores manual rows).
          Retry shows only where the press acts: at the same head it retries the run, after new
          commits it reviews the new head (which the auto flow also does by itself, after the usual
          settle wait); a head an AUTO run already reviewed is done. */}
      {!isRunning && failedAuto != null && (
        <FailedAutoReviewLine
          repoId={pr.repoId}
          prId={pr.id}
          error={failedAuto.error}
          held={autoHold != null}
          retry={failedAuto.retry}
        />
      )}
      {!isRunning && review?.status === 'failed' && review.trigger !== 'auto' && (
        <div className="rounded-ui border border-ui-danger/40 bg-ui-danger/10 px-3 py-2 text-body text-ui-danger">
          {review.error ?? 'The review failed.'}
        </div>
      )}
      {!isRunning && review?.status === 'cancelled' && (
        <div className="text-body text-ui-mute">Review cancelled.</div>
      )}

      {/* A replies pass running now: its status line and Cancel (it starts by itself; nothing else). */}
      {data != null && <RepliesCheckLine prId={pr.id} state={data.repliesCheck} />}
    </div>
  );

  // How this change is built — a separate Sonnet run after each review (docs/CLAUDE-REVIEW.md § Design
  // diagrams), drawn ON DEMAND at the tab's full width (its read runs only once Design is opened).
  const designPanel = designOpen && (
    <ClaudeReviewDiagramsSection
      prId={pr.id}
      reviewFinishedAt={shownReview?.finishedAt ?? null}
      onOpenInChanges={onOpenInChanges}
    />
  );

  // THE STORY CHECK, on demand: the ticket review per ticket (its own Check), an older review's
  // stories that no ticket review covers, and the box that adds tickets by link or key. Its home is
  // the Ticket tab; this is for a PR with no Ticket tab, and for adding tickets.
  const legacyFindings = new Map((shownReview?.findings ?? []).map((f) => [f.id, f]));
  const storyPanel = storyOpen && (
    <TicketCoverageSection
      pr={pr}
      changedPaths={changedPaths}
      onOpenInChanges={onOpenInChanges}
      legacy={
        shownReview?.status === 'succeeded'
          ? {
              entries: legacyStories,
              findingIds: placeStoryFindings(shownReview.findings, legacyStories).ids,
              findingsById: legacyFindings,
              renderFinding: (f) => (
                <FindingRow
                  key={f.id}
                  prId={pr.id}
                  finding={f}
                  editable={false}
                  actions={false}
                  prUrl={pr.githubUrl}
                  repoFullName={pr.repoFullName}
                  headSha={shownReview.headSha ?? pr.headSha}
                  posting={false}
                  postError={null}
                  inChangeset={changedPaths.size > 0 ? changedPaths.has(f.path) : f.fileInDiff}
                  onOpenInChanges={onOpenInChanges}
                  docReferences={shownReview.docReferences}
                />
              ),
              finishedAt: shownReview.finishedAt,
            }
          : null
      }
    />
  );

  // THE CI CHECK'S FAILING CHECKS AS QUEUE ROWS (`useCiCheckRows`, the section's own rule).
  const ciBy = aiRunProviderName(ciRows.shown);
  const ciEntries: ReviewQueueEntry[] =
    ciRows.show === 'ci'
      ? ciRows.items.map((item) => ({
          ...ciQueueItem(item),
          kindLine: ciKindLine(item),
          body: () => (
            <CiFailureRow f={item} suggestion={item.suggestion} changedPaths={changedPaths} onOpenInChanges={onOpenInChanges} by={ciBy} variant="pane" />
          ),
          chat: null,
        }))
      : ciRows.show === 'legacy'
        ? ciRows.legacyItems.map((f) => ({
            ...legacyCiQueueItem(f),
            kindLine: `${ciKindLine(f)} · from an earlier AI review of this commit`,
            body: () => <CiFailureRow f={f} changedPaths={changedPaths} onOpenInChanges={onOpenInChanges} variant="pane" />,
            chat: null,
          }))
        : [];

  const slots: ReviewTabSlots = {
    actions: bandActions,
    switcher,
    meta: bandMeta,
    pinned: bandPinned,
    lines: bandLines,
    status: runStatus,
    below: (
      <>
        {designPanel}
        {storyPanel}
      </>
    ),
    extraEntries: ciEntries,
    // The CI review: its own run with its own Check button. Its failing checks are queue rows.
    checks: (
      <CiCheckSection
        pr={pr}
        legacy={shownReview?.status === 'succeeded' ? shownReview : null}
        changedPaths={changedPaths}
        onOpenInChanges={onOpenInChanges}
        rowsInQueue
      />
    ),
    // Now: every synced thread is a row. A past review lists the threads as it judged them.
    ...(viewingLatest ? { live, sonar, select, only } : { sonar }),
  };

  const noRunHeading = isRunning
    ? 'Reviewing…'
    : review?.status === 'failed'
      ? 'The review failed'
      : review?.status === 'cancelled'
        ? 'Review cancelled'
        : 'No AI review yet';

  return (
    <ReviewTabPrRefs pr={pr} review={shownReview}>
    <QuietReviewSections>
    <div className="px-5 pb-10 pt-3 max-md:px-3 md:flex md:items-start md:gap-4">
      {historyRail}
      {/* The review itself. Its own width decides the queue's two columns: the rail takes room when open. */}
      <div ref={setBoxEl} className="min-w-0 flex-1 space-y-4">
      {/* A past review: who and when, read-only, and the way back to now. */}
      {!viewingLatest && (
        <PastReviewBar
          label={
            shownItem != null
              ? `${shownItem.you ? 'Your' : `${shownItem.who}’s`} review · ${reviewListLine(shownItem)} · read-only`
              : 'An earlier review · read-only'
          }
          onBack={() => showPick(null)}
        />
      )}

      {/* A teammate's posted review, opened from the switcher: read-only. */}
      {pastTeammate != null && (
        <PastTeammateReview review={pastTeammate} env={teamCardEnv} wide={wide} slots={{ switcher, actions: bandActions, status: runStatus }} />
      )}

      {/* Section A — the shown run's band and queue. */}
      {shownReview != null && shownReview.status === 'succeeded' && (
        <ClaudesReview
          review={shownReview}
          editable={canEdit}
          wide={wide}
          // The thread judgements AS THEY STAND (later Check threads runs folded over the latest
          // review) — only for the latest run; a past run shows what it said then.
          currentThreads={
            canEdit && data?.currentThreadAssessments !== undefined
              ? {
                  items: data.currentThreadAssessments,
                  counts: data.currentThreadAssessmentCounts ?? null,
                }
              : null
          }
          checkThreadsPrId={canEdit ? pr.id : null}
          ownPr={ownPr}
          // THE TEAM LAYOUT: teammates' posted reviews folded in (now only; `teamView`).
          team={canEdit ? team : null}
          prUrl={pr.githubUrl}
          repoFullName={pr.repoFullName}
          prHeadSha={pr.headSha}
          postingFindingId={postingFindingId}
          postErrorFindingId={postErrorFindingId}
          postErrorMessage={postErrorMessage}
          changedPaths={changedPaths}
          onOpenInChanges={onOpenInChanges}
          onOpenThread={onOpenThread}
          onToggleFinding={(findingId, included) =>
            updateFinding.mutate({ findingId, included })
          }
          onRewordFinding={(findingId, editedBody) =>
            updateFinding.mutateAsync({ findingId, editedBody })
          }
          onPostFinding={(findingId, opts) => postFinding.mutateAsync({ findingId, reminder: opts?.reminder })}
          slots={slots}
        />
      )}
      {/* No succeeded run of the reader's to show, on now: the band says so (a teammate's posted review
          still leads it), and their findings and the CI check's rows still list (read-only). A past
          run of the reader's still loading or failed shows only its bar. */}
      {!(shownReview != null && shownReview.status === 'succeeded') && viewingLatest && (
        <NoRunReview
          team={team}
          env={teamCardEnv}
          heading={noRunHeading}
          wide={wide}
          slots={slots}
          judgements={new Map((data?.currentThreadAssessments ?? []).map((t) => [t.threadId, t] as const))}
          checkThreadsPrId={pr.id}
        />
      )}
      </div>
    </div>
    </QuietReviewSections>
    </ReviewTabPrRefs>
  );
}

/**
 * A FAILED AUTO run (`failedAutoReviewLine`): its error in one plain line, and "Retry" — the same
 * sweep as Open PRs' "Run auto reviews now", for this PR only (POST …/auto-review/sweep with
 * `prId`): queued as an auto run on the default provider, under the daily cap. The press makes the
 * candidate read list this PR whatever its population (`pressPrId`) and ignore manual runs at the
 * head, so what the button shows on, the backend retries. Retry shows only where the press acts
 * (`retry`), while auto review is on for the PR's workspace and no auto run holds the PR.
 */
function FailedAutoReviewLine({
  repoId,
  prId,
  error,
  held,
  retry,
}: {
  repoId: number;
  prId: number;
  error: string | null;
  held: boolean;
  retry: boolean;
}): JSX.Element {
  const ai = useAiCapabilities();
  const { data: repos } = useRepos();
  const workspaceId = repos?.find((r) => r.id === repoId)?.workspaceId ?? null;
  const { data: autoReview } = useWorkspaceAutoReview(ai.enabled, workspaceId);
  const sweep = useRunAutoReviewSweep(workspaceId);
  const [line, setLine] = useState<string | null>(null);
  const message = (error ?? 'no reason was given').replace(/\s+/g, ' ').trim();
  const canRetry = retry && ai.enabled && !held && autoReview?.workspaceId === workspaceId && autoReview?.autoReview.enabled === true;
  return (
    <div className="flex flex-wrap items-center gap-2 text-body">
      <span className="min-w-0 flex-1 truncate text-ui-danger" title={message}>
        Auto review failed: {message}
      </span>
      {canRetry && (
        <AiRunGate kind="review" meter={false} lockProviders={[]}>
          <button
            type="button"
            onClick={() => {
              setLine(null);
              sweep.mutate(
                { prId },
                {
                  onSuccess: (res) => setLine(autoSweepResultLine(res, true)),
                  onError: (err) => setLine((err as Error)?.message ?? 'Could not retry.'),
                },
              );
            }}
            disabled={sweep.isPending}
            className="inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-50 touch:h-10 touch:px-3"
          >
            {sweep.isPending ? 'Retrying…' : 'Retry'}
          </button>
        </AiRunGate>
      )}
      {line != null && (
        <span role="status" className="text-meta text-ui-mute">
          {line}
        </span>
      )}
    </div>
  );
}
