import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useIsMutating, useQueryClient } from '@tanstack/react-query';
import type {
  AutomatedReviewerKind,
  CiFailingCard,
  ConflictsCard,
  DependencyBumpCard,
  InsightCard,
  InsightPrRef,
  InsightReviewer,
  InsightSeverity,
  MergeReadyCard,
  MergeStateStatus,
  MyTurnCard,
  MyTurnCardReason,
  MyTurnOwnWork,
  MyTurnReply,
  MyTurnCommentRef,
  NewPrBall,
  PrAutomation,
  ReviewerRoutingCard,
  ReviewerSuggestion,
  ReviewStanding,
  SecurityAlert,
  SecurityCard,
  StalledReviewCard,
  UntouchedThreadCard,
  UpdateBranchCard,
  User,
} from '@pierre-review/shared';
import type {
  CardThreadComment,
  ClaudeReviewPrState,
  CiReviewState,
  MergeVerdictInfo,
  MyTurnDismissTarget,
} from '@pierre-review/shared';
import { landsAfterOf } from '@pierre-review/shared';
import { useMe } from '../../hooks/useTriage.js';
import { useBlastConfig } from '../../hooks/useBlastRadius.js';
import { useLargePrThreshold } from '../../hooks/useLargePr.js';
import type { PrDetailTab } from '../../store/filters.js';
import {
  compactAge,
  factDropsNoReviews,
  factShowsStanding,
  isLikelyAddressed,
  lastLandedLine,
  pendingActionLine,
  pendingCardEvent,
  pendingCardPrLabel,
  pendingDestinationLabel,
  pendingFactPlan,
  pendingHeading,
  queueFact,
  replyBlockShown,
  repoRef,
  restOfFailingChecks,
  sharedRepoOwner,
  type HeadingContext,
  type NameOf,
  type PendingActionLine,
  type PendingFactPlan,
} from '../../lib/pendingHeadings.js';
import { usePr, useThread } from '../../hooks/usePr.js';
import { usePushedSinceCommits } from '../../hooks/usePushedSince.js';
import { pushedCommitHref, pushedSinceLabel, pushedSinceRows, pushedSinceTail } from '../../lib/pushedSince.js';
import { useUsers } from '../../hooks/useTimeline.js';
import { useAiCapabilities } from '../../hooks/useAiCapabilities.js';
import { startDefaultReview, useClaudeReviewStates } from '../../hooks/useClaudeReview.js';
import { useListContextMenu } from '../../hooks/useListContextMenu.js';
import { githubPrUrl } from '../../lib/prLink.js';
import { unlockReviewSound } from '../../lib/sound.js';
import type { DefaultReviewChoice } from '../../lib/startReviewMenu.js';
import { useSettingsModal } from '../../store/settingsModal.js';
import { OpenPrsBudgetAsk, OpenPrsMergePopover, OpenPrsRowMenu, type RowMenuPr } from './OpenPrsRowMenu.js';
import { useCiReviewStates } from '../../hooks/useCiReview.js';
import {
  mergePrMutationKey,
  updateBranchMutationKey,
  useMergeOptions,
  useRequestReviewers,
  useResolveThread,
  useReviewerRequestState,
} from '../../hooks/usePrWrites.js';
import { useQueryDataUpdatedAt } from '../../hooks/useMergeQueueStatus.js';
import { workspaceKey } from '../../hooks/useActivity.js';
import {
  reviewerRequestBody,
  reviewerSuggestionKey,
  reviewerSuggestionLabel,
} from '../../lib/reviewerRequest.js';
import { usePrArmedIntent, usePrStoppedIntent } from '../../hooks/useAutoMerge.js';
import { dismissMyTurnNow, restoreMyTurnNow } from '../../hooks/useMyTurnDismiss.js';
import { useArmedMerges } from '../../hooks/useAutoMerge.js';
import { invalidateAfterPrWrite } from '../../hooks/prCacheSync.js';
import { api } from '../../api/client.js';
import { usePinnedTabs, type PinnedPr } from '../../store/pinnedTabs.js';
import { useFilters } from '../../store/filters.js';
import {
  advisoryUrl,
  automatedReviewerMeta,
  blastRadius,
  CHECK_STATE_META,
  CI_META,
  dateTime,
  indexUsers,
  largePrFlag,
  MERGE_TONE_CLASS,
  mergeVerdict,
  relativeTime,
  REVIEW_STATE_META,
  safeExternalUrl,
  userLabel,
  vendorInk,
} from '../../lib/ui.js';
import { Avatar } from '../CommentCard.js';
import {
  ArrowIcon,
  BotIcon,
  CheckIcon,
  ChevronIcon,
  ExternalLinkIcon,
  MergeIcon,
  ShieldIcon,
  WarningIcon,
  CloseIcon,
} from '../Icons.js';
import { ReviewTargetNote, ReviewWaitList } from '../ReviewWaitActions.js';
import { UserName } from '../UserName.js';
import { Markdown } from '../Markdown.js';
import { ThreadCard } from '../ThreadView/index.js';
import { armedPhaseHeadline, TERMINAL_LABEL } from '../AutoMergeBanner.js';
import { MergeControl } from '../MergeControl.js';
import { BranchUpdateControl } from '../BranchUpdateControl.js';
import { MergeWhenReadyControl } from '../MergeWhenReadyControl.js';
import {
  ResolveConflictsButton,
  useConflictResolverEntry,
} from '../conflicts/ResolveConflictsButton.js';
import { LargePrFlag } from './LargePrFlag.js';
import type { MyTurnSection } from './pendingTabs.js';
import { PrChips } from './PrChips.js';
import {
  Button,
  IconButton,
  List,
  ListGroup,
  Row,
  RowLead,
  RowMeta,
  RowTitle,
  SidePanel,
  useListKeyboard,
  useRegisterCommands,
  removeOptimistically,
  undoLast,
  useOptimisticList,
  useUndoStore,
  prefersReducedMotion,
  shortcutBlocked,
  type Command,
} from '../ui/index.js';
import {
  approveOffered,
  dismissTargetOf,
  pendingRowBlocks,
  githubUrlOf,
  pendingRowSummary,
  pendingRowTone,
  PENDING_HIDE_UNDER,
  PENDING_LIST_CONTAINER,
  PENDING_ROW_TONE_CLASS,
  PENDING_ROW_TONE_WORD,
  reasonColumnShown,
} from './pendingRow.js';
import { PendingCardIcon } from './PendingKindIcon.js';
import { BlastRadiusChip } from './BlastRadiusChip.js';
import {
  AUTHOR_ROLE_CHIP,
  cardKindLabel,
  depStateChip,
  depStateSentence,
  KIND_LABEL,
  mergeQueueStatus,
  myTurnReasonLabel,
  myTurnTypeChip,
  pendingCardDetail,
  pendingQueueBadge,
  SECURITY_ALERT_SOURCE_LABEL,
  type PendingQueueBadge,
} from './pendingLabels.js';
import { CardPlacementInfo, PendingBoardContext, type PendingBoardInfo } from './PendingInfo.js';
import {
  ClaudeReviewActions,
  ClaudeReviewExtras,
  ClaudeReviewLine,
  PENDING_AI_BUTTON,
} from './PendingClaude.js';
import { PendingFlakyLine, PendingFlakyRerun } from './PendingFlaky.js';
import { flakyRerunOffered } from '../FlakyChecks.js';
import {
  CARD_CHIP,
  CARD_NEUTRAL_CHIP,
  CARD_PRIMARY_BUTTON,
  CARD_QUIET_BUTTON,
  CARD_SECONDARY_BUTTON,
  CardSep,
  LineDelta,
  PrCardMeta,
  filesLabel,
} from './PrCardShell.js';

// The attention-card list — the stalled-review / untouched-thread / reviewer-load / needs-a-reviewer
// cards, with the full drill-down behaviour (click a card to open the PR / thread, inline thread
// reply+resolve, suggested-reviewer assign, lazy PR summary, and back-from-a-click flash). Extracted
// from InsightsView so it can be rendered in BOTH the Insights pane and the **Pending** rail entry —
// the same JSX, just fed from a different data hook. It depends only on core stores/hooks
// (usePinnedTabs / useFilters / usePr / useThread / useRequestReviewers). Callers pass already-filtered `cards` (bot cards excluded upstream).

// Left-accent + label per severity — the same visual grammar as the Feed's cards.
const SEV: Record<InsightSeverity, { border: string; dot: string }> = {
  high: { border: 'border-l-ui-danger/40', dot: 'bg-ui-danger' },
  warn: { border: 'border-l-ui-line', dot: 'bg-ui-warn' },
  info: { border: 'border-l-ui-line', dot: 'bg-ui-accent-fill' },
};

// The kind and card labels live in `pendingLabels.ts` (the Pending info popovers read them too, and
// importing them from here would be a cycle); re-exported so existing importers keep one path.
export { cardKindLabel, KIND_LABEL, myTurnReasonLabel, myTurnTypeChip };

/** GitHub's protection-aware merge state, as a short chip label. Transplanted from the deleted
 *  WorkPlanCard — `lib/ui.ts` carries `MERGE_STATE_STATUSES` and `mergeVerdict()` but no label
 *  map. Kept a total `Record<MergeStateStatus, …>` so a new GitHub state forces a decision here
 *  rather than rendering a raw enum. */
const MERGE_STATE_LABEL: Record<MergeStateStatus, string | null> = {
  clean: 'clean',
  dirty: 'conflicts',
  // ⚠ `unstable` IS mergeable — only non-required checks are red.
  unstable: 'unstable',
  blocked: 'blocked',
  behind: 'behind trunk',
  has_hooks: 'has hooks',
  unknown: null,
};

/**
 * THE SECOND FACT ON A CONFLICTS CARD, or nothing.
 *
 * The header already says "Merge conflicts", so repeating `MERGE_STATE_LABEL.dirty` under it is the
 * same sentence twice on the one board where every line has to earn its width. But the kind is
 * minted on TWO predicates — `mergeStateStatus === 'dirty'` OR `mergeable === 'conflicting'` — and
 * on the second arm GitHub's own state says something else ('blocked'), which the reader cannot get
 * from anywhere else on the row. So: suppress it on the `dirty` arm, print it on the other.
 *
 * ⚠ `null` IS "NOT OBSERVED" AND SAYS NOTHING, exactly like 'unknown'. The card can be minted off
 * `mergeable` alone, and a state GitHub has not computed is not a fact to print.
 *
 * ⚠ DO NOT ROUTE THIS THROUGH `mergeVerdict()` INSTEAD. Its queue branch runs first, so a
 * conflicting PR sitting in GitHub's merge queue would report 'queued' and LOSE the conflict
 * statement — and the queue is already stated by the card's queue chip (or its merge row).
 */
export function conflictsStateChip(card: Pick<ConflictsCard, 'mergeStateStatus'>): string | null {
  if (card.mergeStateStatus == null || card.mergeStateStatus === 'dirty') return null;
  return MERGE_STATE_LABEL[card.mergeStateStatus];
}

/**
 * A `merge` / `update_branch` card's state chip ("clean", "behind trunk"…), or nothing.
 *
 * ⚠ NOTHING WHILE GITHUB'S QUEUE HOLDS THE PR (a POSITIVE `inMergeQueue`; null claims nothing). A
 * queued PR can read 'clean' (the status has no QUEUED member), so the card is minted like any
 * ready one — and "clean" beside "In the merge queue · running checks" is two answers to one
 * question. The queue chip, or the merge row where it prints the queue, carries it.
 */
export function forwardStateChip(
  card: Pick<MergeReadyCard | UpdateBranchCard, 'mergeStateStatus' | 'inMergeQueue'>,
): string | null {
  if (card.inMergeQueue === true) return null;
  return MERGE_STATE_LABEL[card.mergeStateStatus];
}

// GitHub's merge-queue chip and the merge row's status line live in `pendingLabels.ts` now —
// `MergeControl` names the queue too, and it is mounted from THIS file, so importing the words from
// here would be a cycle. Re-exported so existing importers keep one path.
export {
  mergeQueueStatus,
  pendingCardDetail,
  pendingQueueBadge,
  QUEUE_STATE_LABEL,
  QUEUE_STATE_TITLE,
  type MergeQueueStatus,
  type PendingQueueBadge,
} from './pendingLabels.js';


/**
 * DOES THIS ROW OUTRANK THE NEUTRAL ONES? The visual half of the same claim `cardKindLabel` makes
 * in words — 'direct' ("Your turn") and 'maintained' ("In your repos") are drawn heavier and
 * darker, everything else keeps the quiet kind label.
 *
 * ⚠ BOTH TIERS, TOGETHER. `myTurnPersonal`, the Workspace badges and the browser notification
 * all count `relevance !== 'none'` — direct AND maintained as ONE population.
 * Emphasising only 'direct' would put a different population on screen from the one every badge
 * counts, which is the count-vs-list mismatch this whole feature family exists to prevent.
 *
 * ⚠ AN ABSENT `relevance` IS NEUTRAL, and so is an absent-but-`personal: true` card — the same
 * rule `cardKindLabel` follows one line up. A missing field may never invent an ownership claim on
 * screen, in words OR in weight.
 *
 * ⚠ A MUTED CARD IS NEUTRAL FOR FREE. The Pending mute forces `relevance: 'none'` server-side, at
 * the one fold where it is derived, so nothing here has to know the mute exists — and nothing here
 * may re-introduce emphasis for it.
 *
 * ⚠ `my_turn` ONLY, and that is not an oversight. The two FORWARD kinds carry `relevance` for the
 * RANKER's weight, not as an ownership claim (see MergeReadyCard.relevance), the board's relevance
 * lens deliberately does not filter on it, and — decisively — the mute does not reach them. A
 * muted repo's `merge` card still arrives 'direct', so emphasising it would light up exactly the
 * row the reader asked to stop being summoned by.
 */
export function pendingCardIsPersonal(card: InsightCard): boolean {
  if (card.kind !== 'my_turn') return false;
  return card.relevance === 'direct' || card.relevance === 'maintained';
}


function ageLabel(hours: number): string {
  if (hours < 48) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

/**
 * "opened 3d" — HOW OLD THE PULL REQUEST ITSELF IS, for the card kinds whose right-hand meta
 * answers a different question (when the thing that needs you happened, when the head commit
 * landed, "unassigned"). A reader triaging fifty rows asked for the one fact none of those carry:
 * has this been sitting here two hours or two weeks.
 *
 * ⚠ ONE FORMATTER, TWO CLOCKS, AND THEY MUST NOT BE COLLAPSED. `ageLabel` above is fed a
 * SERVER-computed `ageHours` on `stalled_review` and `untouched_thread`; those two keep saying
 * "waiting 4d" / "6h old" because that IS the question they ask. This one turns the wire's absolute
 * `openedAt` into hours here-side. The rounding matches the server's spelling
 * (`Math.round(ms / 3_600_000)`) so one PR can never read "waiting 47h" on one card and "opened 2d"
 * on another.
 *
 * ⚠ `ageLabel` DOES NOT ROUND ITS ARGUMENT — it interpolates it. A raw float lands on the card as
 * "opened 3.7166666666666663h", so the rounding has to happen HERE.
 *
 * Returns null for anything we cannot read (a response predating the field, a malformed date); the
 * card then renders no age at all, which is the honest answer for "we don't know" and is never
 * "0h".
 */
export function openedAgeLabel(openedAt: string | null | undefined): string | null {
  const l = ageLabelFrom(openedAt);
  return l == null ? null : `opened ${l}`;
}

/** The bare "3d" for an absolute instant, or null when we cannot read one. */
function ageLabelFrom(iso: string | null | undefined): string | null {
  const ms = msSince(iso);
  return ms == null ? null : ageLabel(Math.round(ms / 3_600_000));
}

/**
 * Does this card's OWN clock still say something the open date does not?
 *
 * ⚠ MEASURED, AND IT IS THE MAJORITY CASE: 779 of 1,411 open non-draft PRs (55%) have no commit
 * after the one they opened with — a dependency bump is the common shape — so a `merge` card's
 * `lastCommitAt` and its `openedAt` round to the SAME label. `my_turn` collapses the same way
 * whenever nobody has touched a PR since it appeared, because the ball arrived when it opened. On
 * the reporting account's own workspace that was TEN OF TEN cards reading "8 hours ago · opened
 * 8h": one figure, twice, under two names, with only one of the names saying what it measures.
 *
 * So when the two agree, the NAMED one wins and the bare relative time is dropped. The reader
 * loses nothing — it was the same number — and gains the word that says which clock it is. When
 * they disagree the card shows both, because then the second one is a fact: "2 hours ago · opened
 * 3d" is a PR that has been open three days and was pushed to two hours ago.
 *
 * ⚠ IT COMPARES WHAT THE ROW PRINTS, THROUGH TWO DIFFERENT FORMATTERS, AND THAT IS THE WHOLE
 * SUBTLETY. `right` is rendered by `relativeTime` (minutes, then hours to 24h, then days); the age
 * is rendered by `ageLabel` (hours to 48h, then days). They switch units at DIFFERENT thresholds,
 * so comparing either one's output against itself is wrong. The first cut compared two
 * `ageLabel` strings and left a live 12-hour window — head commit 36-47h old on a PR opened
 * 48-59h ago — where it reported "different" about a row printing "2 days ago · opened 2d", the
 * exact duplication it exists to remove. Compare the FIGURES each side actually shows: same unit
 * AND same number ⇒ the reader is looking at one fact twice.
 *
 * ⚠ THIS IS THE SAME RULE `stalled_review` AND `untouched_thread` ARE EXEMPT UNDER, applied at
 * render time instead of by kind. Those two never pass `openedAt` at all: their server-computed
 * `ageHours` IS the open age (stalled) or a different subject's age (the thread), so for them the
 * question never arises.
 */
export function clockSaysMore(
  clockAt: string | null | undefined,
  openedAt: string | null | undefined,
): boolean {
  const shown = shownByRelativeTime(clockAt);
  if (shown == null) return false;
  const age = shownByAgeLabel(openedAt);
  // An unreadable open date renders NO age, so the clock is the row's only time — keep it.
  if (age == null) return true;
  // ⚠ BOTH TESTS MUST SAY "DIFFERENT", AND THEY CATCH DIFFERENT THINGS. The FIGURES test kills
  // "2 days ago · opened 2d" (a 40h commit on a 50h-old PR — same printed figure, two formatters).
  // The LABEL test kills "1 day ago · opened 30h" (a 30.4h commit on a 30h-old PR — two different
  // printed figures that invite the reader to infer a six-hour gap that is not there). Either
  // alone leaves the other on screen.
  const figuresDiffer = !(shown.unit === age.unit && shown.value === age.value);
  const labelsDiffer = ageLabelFrom(clockAt) !== ageLabelFrom(openedAt);
  return figuresDiffer && labelsDiffer;
}

/** A figure a reader compares: the number and the unit it is printed in. */
interface ShownSpan {
  unit: 'min' | 'hour' | 'day';
  value: number;
}

/** What `lib/ui.ts`'s `relativeTime` PRINTS for an instant — the formatter `right` goes through on
 *  every kind that passes `clockAt`. `just now` and the absolute date past 30 days carry no
 *  comparable figure, so they return null and the clock always survives. */
function shownByRelativeTime(iso: string | null | undefined): ShownSpan | null {
  const ms = msSince(iso);
  if (ms == null) return null;
  const min = 60_000;
  const hr = 60 * min;
  const day = 24 * hr;
  if (ms < min) return null; // "just now"
  if (ms < hr) return { unit: 'min', value: Math.round(ms / min) };
  if (ms < day) return { unit: 'hour', value: Math.round(ms / hr) };
  if (ms < 30 * day) return { unit: 'day', value: Math.round(ms / day) };
  return null; // an absolute date — never a duplicate of a relative age
}

/** What `openedAgeLabel` PRINTS for an instant, in the same comparable shape. */
function shownByAgeLabel(iso: string | null | undefined): ShownSpan | null {
  const ms = msSince(iso);
  if (ms == null) return null;
  const hours = Math.round(ms / 3_600_000);
  return hours < 48
    ? { unit: 'hour', value: hours }
    : { unit: 'day', value: Math.round(hours / 24) };
}

/** Elapsed milliseconds, clamped at zero for clock skew; null when unreadable. */
function msSince(iso: string | null | undefined): number | null {
  if (iso == null) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Date.now() - t);
}

/**
 * The tab meta for a PR named by an Activity card. EXPORTED so a second card surface (the
 * Bottlenecks panel's evidence PRs) opens a PR the SAME way rather than hand-building a
 * `PinnedPr` beside it: the author chrome comes from the response's own `users` table when the
 * ref carries an `authorId`, and stays null when it does not — PrDetail backfills it on load via
 * `syncMeta`. A hand-built literal is how one surface ends up opening a tab with a different
 * title or a missing avatar from the identical click on another.
 */
export function metaFor(
  card: { prId: number; prNumber: number; prTitle: string; repoFullName: string; authorId?: number | null },
  usersById: Map<number, User>,
): PinnedPr {
  const author = card.authorId != null ? usersById.get(card.authorId) : undefined;
  return {
    id: card.prId,
    number: card.prNumber,
    title: card.prTitle,
    repoFullName: card.repoFullName,
    authorLogin: author?.githubLogin ?? null,
    authorDisplayName: author?.displayName ?? null,
    authorAvatarUrl: author?.avatarUrl ?? null,
  };
}

function UserChip({
  id,
  usersById,
}: {
  id: number;
  usersById: Map<number, User>;
}): JSX.Element {
  const u = usersById.get(id);
  return (
    <span className="inline-flex items-center gap-1 rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta">
      <Avatar user={u} size={13} />
      <UserName user={u} fallbackId={id} />
    </span>
  );
}

// A small vendor pill for an automated actor — the same chip grammar the bot-signal card +
// provenance badges use (colour from automatedReviewerMeta). Rendered on an untouched thread
// whose original commenter is a classified review bot, and on any card whose PR AUTHOR is
// automation.
//
// ⚠ `kind: null` IS A FIRST-CLASS CASE, not a "shouldn't happen": an unbranded CI service account
// is a bot we recognise (via `users.isBot` or a workspace judgement) whose VENDOR we do not, and
// it is common. It renders the generic pill — never nothing, which would read as "a person".
function BotVendorPill({
  kind,
  title,
}: {
  kind: AutomatedReviewerKind | null;
  title?: string;
}): JSX.Element {
  const meta = kind != null ? automatedReviewerMeta(kind) : null;
  // ⚠ The TEXT comes from `botKindLabel`, never from `meta?.label ?? 'Bot'` spelled again here —
  // `authorSourceLabel` (which decides whether this pill appears at all, and is what the test
  // asserts on) reads the same function, so the two can never disagree about what the chip says.
  // The unbranded pill borrows the neutral ink the rest of the meta row uses rather than
  // inventing a colour — a colour is a brand claim, and this is precisely the case where we
  // have no brand.
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-ui px-1.5 py-0.5 text-meta font-medium${
        meta == null ? ' bg-ui-raise text-ui-mute' : ''
      }`}
      style={meta != null ? { ...vendorInk(meta.color), background: `${meta.color}1a` } : undefined}
      title={title ?? 'This thread was opened by an automated reviewer'}
    >
      <BotIcon size={12} />
      {botKindLabel(kind)}
    </span>
  );
}

/** The BRAND NAME for an automated actor, or the generic "Bot" when no vendor is recognised.
 *  ONE spelling, read by the pill that draws it AND by `authorSourceLabel` below. */
function botKindLabel(kind: AutomatedReviewerKind | null): string {
  return kind != null ? automatedReviewerMeta(kind).label : 'Bot';
}

/** The two PR-source facts a meta row renders its chip from — its OWN type rather than the whole
 *  `InsightPrRef`, so a surface with no workspace bot judgement (the search card, which adapts a
 *  loaded PR detail) can omit them instead of being forced to invent `authorIsBot: false`. */
export type PrSourceRef = Pick<InsightPrRef, 'authorIsBot' | 'authorBotKind'>;

/**
 * THE CHIP A CARD'S AUTHOR EARNS: a vendor name, the generic "Bot", or null for no chip at all.
 *
 * ⚠ THE CHIP ONLY EVER MAKES A POSITIVE CLAIM. On the Pending board "a person" is said by the
 * card's BYLINE — their avatar and name (`PrByline`) — and this chip does not render there at all
 * (the byline names automation too). It survives for a surface with no byline, the search card,
 * where nothing names a person, and a chip on every row would be noise and the claim we are least
 * entitled to make. So `authorIsBot !== true` returns null, which covers BOTH "the server said
 * person" and "this surface never said". Neither may paint a bot chip, and neither needs to paint
 * a "human" one.
 *
 * ⚠ AND A KIND WITHOUT THE FLAG IS STILL NULL. The server gates the kind on the flag already;
 * repeating the gate here means a wire regression costs a missing brand, never a vendor chip over
 * a colleague's name.
 */
export function authorSourceLabel(pr: Partial<PrSourceRef>): string | null {
  if (pr.authorIsBot !== true) return null;
  return botKindLabel(pr.authorBotKind ?? null);
}

/** The fields `PrMetaRow` reads. The source pair is OPTIONAL here and REQUIRED on the wire
 *  (`InsightPrRef`), so every board card is compiler-forced to carry it while a non-board caller
 *  can honestly say nothing. See `authorSourceLabel` for what absence renders. */
export type PrMetaFields = Pick<
  InsightPrRef,
  // ⚠ `codeLoc`/`codeLocIsLowerBound` are OPTIONAL on InsightPrRef, so Pick keeps them optional
  // here — a caller that has no measurement (or a payload cached before this feature existed)
  // simply renders no flag, which is the correct answer for "unknown". `blast` rides along on
  // exactly the same terms.
  | 'ciStatus'
  | 'changedFiles'
  | 'additions'
  | 'deletions'
  | 'codeLoc'
  | 'codeLocIsLowerBound'
  | 'blast'
  // WHICH CHECKS ARE FAILING — optional on the wire too, so the search card (which never has
  // them) renders the CI label alone, exactly as before.
  | 'failingChecks'
  | 'failingCheckTotal'
> &
  Partial<PrSourceRef> &
  // The byline's two inputs — OPTIONAL here for the source pair's reason: the search card never had
  // them, and renders no byline.
  Partial<Pick<InsightPrRef, 'automation' | 'authorId'>>;

// ── WHO OPENED IT ─────────────────────────────────────────────────────────────────────────────
//
// On the Pending board a Dependabot bump and a colleague's refactor are the same shape of row and
// want completely different attention, so every PR card names its author: a person by picture and
// name, automation by a chip. The byline reads `automation` — the SAME resolution the People /
// Automation lens filters on (`pendingAuthorSideOf`) — so a card can never sit under "People"
// wearing a bot chip.

/** Vendor kinds that name no product: the chip says what the automation DOES instead. */
const UNBRANDED_KINDS: ReadonlySet<AutomatedReviewerKind> = new Set<AutomatedReviewerKind>([
  'in_house',
  'vendor',
  'pierre',
]);

/** The brand a vendor kind names, or null when it names none. */
function brandOf(kind: AutomatedReviewerKind | null): string | null {
  return kind != null && !UNBRANDED_KINDS.has(kind) ? automatedReviewerMeta(kind).label : null;
}

export interface AuthorByline {
  /** 'person' | 'automation' | 'via' (a tool using a person's account). */
  mode: 'person' | 'automation' | 'via';
  /** The chip text, automation modes only: the vendor's brand when branded, else AUTHOR_ROLE_CHIP. */
  chip: string | null;
  /** The chip's vendor kind (colour via vendorInk), null = neutral. */
  chipKind: AutomatedReviewerKind | null;
  /** The person's (or unbranded bot's) display text; null for a branded bot (the chip says it). */
  name: string | null;
  /** Avatar source user id, or null. */
  avatarUserId: number | null;
}

/**
 * WHAT A CARD'S BYLINE SAYS — pure, so the four cases are pinned by a test.
 *
 *   • a person                 → avatar + name ("Deleted account" when GitHub has no account left)
 *   • branded automation       → the vendor's chip ("Dependabot"), no name — the chip IS the name
 *   • unbranded automation     → what it does ("Coding agent") + its login
 *   • a tool on a person's account ('marker') → the tool, "via", then the person
 *
 * ⚠ `automation` ABSENT OR NULL IS A PERSON, and that is only safe because the wire field is
 * REQUIRED: the server resolves it for every PR card (`authorAutomationFor`), so null is a
 * statement, not a gap. `authorIsBot` is deliberately NOT consulted — it is a claim about the
 * ACCOUNT, and a marker makes a person's account carry automation's work.
 */
export function authorByline(
  pr: { authorId: number | null; automation?: PrAutomation | null },
  usersById: Map<number, User>,
): AuthorByline {
  const user = pr.authorId != null ? usersById.get(pr.authorId) : undefined;
  const personName = pr.authorId == null ? 'Deleted account' : userLabel(user, pr.authorId);
  const a = pr.automation ?? null;
  if (a == null) {
    return { mode: 'person', chip: null, chipKind: null, name: personName, avatarUserId: pr.authorId };
  }
  const brand = brandOf(a.kind);
  const chip = brand ?? AUTHOR_ROLE_CHIP[a.role];
  const chipKind = brand != null ? a.kind : null;
  if (a.source === 'marker') {
    return { mode: 'via', chip, chipKind, name: personName, avatarUserId: pr.authorId };
  }
  return {
    mode: 'automation',
    chip,
    chipKind,
    // A branded bot is named by its chip; an unbranded one by its LOGIN — "Coding agent" alone
    // would not say which of a workspace's agents opened this.
    name: brand != null ? null : (user?.githubLogin ?? userLabel(user, pr.authorId)),
    // ⚠ A PICTURE OR NOTHING. With no `avatarUrl` the shared Avatar draws two 10px initials, and
    // beside a chip that already spells the name ("DE" · "Dependabot") they say nothing, below the
    // 11px floor. Measured: every GitHub-typed Bot account in the real DB has a NULL avatar, so this
    // is the common case, not an edge. A person keeps the initials — they are that person's mark.
    avatarUserId: user?.avatarUrl ? pr.authorId : null,
  };
}

/** One drawn piece of a byline. */
export type BylinePart = 'avatar' | 'chip' | 'via' | 'name';

/**
 * THE ORDER A BYLINE DRAWS ITS PIECES — pure, and the ONLY thing `PrByline` draws from, so a field
 * `authorByline` returns can never be one the drawing skips (a branded bot's avatar once was).
 *
 *   person / automation → avatar, chip, name  (each only when present)
 *   via                 → chip, "via", avatar, name — the tool first, then whose account it used
 */
export function bylineParts(b: AuthorByline): BylinePart[] {
  const avatar: BylinePart[] = b.avatarUserId != null ? ['avatar'] : [];
  const chip: BylinePart[] = b.chip != null ? ['chip'] : [];
  const name: BylinePart[] = b.name != null ? ['name'] : [];
  return b.mode === 'via'
    ? [...chip, 'via', ...avatar, ...name]
    : [...avatar, ...chip, ...name];
}

/**
 * THE BYLINE, as drawn. 11px in the meta row's paired greys; a branded chip takes its ink through
 * `vendorInk` (a raw brand hex may not be text). The name is `UserName` wherever there is an
 * account, so the popover and profile link behave as everywhere else.
 */
export function PrByline({
  pr,
  usersById,
  repoId,
}: {
  pr: { authorId: number | null; automation?: PrAutomation | null };
  usersById: Map<number, User>;
  repoId?: number;
}): JSX.Element {
  const b = authorByline(pr, usersById);
  const user = b.avatarUserId != null ? usersById.get(b.avatarUserId) : undefined;
  const meta = b.chipKind != null ? automatedReviewerMeta(b.chipKind) : null;
  const draw = (part: BylinePart): JSX.Element => {
    switch (part) {
      case 'avatar':
        return <Avatar key={part} user={user} size={13} />;
      case 'chip':
        return (
          <span
            key={part}
            className={`inline-flex items-center gap-1 rounded-ui px-1.5 py-0.5 font-medium${
              meta == null ? ' bg-ui-raise text-ui-mute' : ''
            }`}
            style={meta != null ? { ...vendorInk(meta.color), background: `${meta.color}1a` } : undefined}
          >
            <BotIcon size={12} />
            {b.chip}
          </span>
        );
      case 'via':
        return <span key={part}>via</span>;
      case 'name':
        return b.avatarUserId != null ? (
          <UserName key={part} user={user} fallbackId={b.avatarUserId} repoId={repoId} />
        ) : (
          <span key={part}>{b.name}</span>
        );
    }
  };
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1 text-meta text-ui-mute">
      {bylineParts(b).map(draw)}
    </span>
  );
}

// ── WHICH CHECKS ARE FAILING ──────────────────────────────────────────────────────────────────
//
// A red CI label names the checks that failed: "CI failing: build (ubuntu-latest), clippy and 2
// more". The names ride the card, folded server-side from stored rows, so nothing here fetches.
// ⚠ They are THIRD-PARTY text (a CI vendor picks them): plain text nodes, never markup, never a
// link. ⚠ The "and N more" is WORDS on the card, never only a tooltip (no touch, no keyboard), and
// its N comes from the server's own total — never a subtraction from anything else.
// ⚠ No names is NOT "0 failing" (a cancelled-only failure records none): render the label alone.

/** Red is the pair — the server's `isRedCiStatus`, spelled for the renderer. */
function isRedCi(ci: string | null | undefined): boolean {
  return ci === 'failure' || ci === 'error';
}

/** The names half and the "and N more" half of the list. */
export interface FailingChecksParts {
  names: string;
  more: string | null;
}

/** The names half and the "and N more" half, APART — a renderer may truncate the first and must
 *  never truncate the second. Comma-joined, no "and" between names (a check is often called
 *  "Build and test"). null when there are no names. */
export function failingChecksParts(
  names: readonly string[] | null | undefined,
  total: number | null | undefined,
): FailingChecksParts | null {
  const shown = (names ?? []).filter((n) => n.length > 0);
  if (shown.length === 0) return null;
  const extra = Math.max(0, (total ?? shown.length) - shown.length);
  return { names: shown.join(', '), more: extra > 0 ? `and ${extra} more` : null };
}

/** The names, then "and N more" — the ONE rendering both lines below share. Two spans, so the
 *  names truncate and the remainder never does. ⚠ A REAL SPACE between them, not just the parent's
 *  flex `gap`: a gap is paint, not text, so copied text and a screen reader joining the runs read
 *  "lintand 2 more". A whitespace-only run between flex items is not rendered, so the layout is
 *  unchanged. */
function FailingCheckNames({ parts }: { parts: FailingChecksParts }): JSX.Element {
  return (
    <>
      <span className="min-w-0 truncate" title={parts.names}>
        {parts.names}
      </span>
      {parts.more != null && (
        <>
          {' '}
          <span className="shrink-0">{parts.more}</span>
        </>
      )}
    </>
  );
}

/** The meta row's CI half: the dot, the label and — beside a RED label only, which is the only time
 *  the server sends names — the failing checks: "CI failing: build, clippy, lint and 2 more". */
export function CiStatusWithChecks({
  pr,
  withNames = true,
}: {
  pr: Pick<PrMetaFields, 'ciStatus' | 'failingChecks' | 'failingCheckTotal'>;
  /** False where the card already lists the failing checks elsewhere (its heading and the red
   *  names line under it) — the label alone, so no name is printed twice. */
  withNames?: boolean;
}): JSX.Element {
  const ci = pr.ciStatus ? CI_META[pr.ciStatus] : null;
  const failing = withNames && isRedCi(pr.ciStatus)
    ? failingChecksParts(pr.failingChecks, pr.failingCheckTotal)
    : null;
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1" title={ci?.label ?? 'no checks'}>
      <span
        className="inline-block h-2 w-2 shrink-0 rounded-full"
        style={ci ? { background: ci.color } : { boxShadow: 'inset 0 0 0 1px #9ca3af' }}
        aria-hidden
      />
      <span className="shrink-0">
        {ci?.label ?? 'no checks'}
        {failing != null && ':'}
      </span>
      {failing != null && (
        <>
          {' '}
          <FailingCheckNames parts={failing} />
        </>
      )}
    </span>
  );
}

/** The failing-check names line, under the chips of every card with a red CI reading (a promoted
 *  red trunk reaches it through `asCiFailingCard`):
 *  the PR checks UI's failure mark (aria-hidden — the words carry it) and the names in red ink,
 *  12px. Nothing at all when no names are known — never "0 failing". */
export function FailingChecksLine({
  card,
}: {
  // Any card with a CI reading: the `ci_failing` body and every PR card (whose `ciStatus` may be
  // null — no checks — and then this renders nothing).
  card: {
    ciStatus: PrMetaFields['ciStatus'];
    failingChecks?: readonly string[] | null;
    failingCheckTotal?: number | null;
  };
}): JSX.Element | null {
  const failing = isRedCi(card.ciStatus)
    ? failingChecksParts(card.failingChecks, card.failingCheckTotal)
    : null;
  if (failing == null) return null;
  const FailedIcon = CHECK_STATE_META.failure.icon;
  return (
    <div className="mt-1 flex min-w-0 items-center gap-1 text-meta text-ui-danger">
      <FailedIcon size={12} className="shrink-0" />
      <span className="sr-only">Failing checks: </span>
      <FailingCheckNames parts={failing} />
    </div>
  );
}

// At-a-glance CI dot + files-changed count + a green/red LOC delta + WHO OPENED IT — mirrors the
// PR-detail size label (ChangesTab / PrDetail). One row, one place, so a new card kind that renders
// it gets the byline without remembering to.
//
// ⚠ THE BYLINE NEEDS BOTH HALVES: the board's `usersById` AND a card carrying `automation`. With
// both, it leads the row and the trailing source chip is NOT drawn — the byline already named the
// bot, and saying it twice on one row is noise. Without them (the search card, a response
// predating the field) the row keeps the positive-claim-only chip.
export function PrMetaRow({
  pr,
  usersById,
}: {
  pr: PrMetaFields;
  usersById?: Map<number, User>;
}): JSX.Element {
  const byline = usersById != null && 'automation' in pr;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ui-mute">
      {byline && (
        <PrByline pr={{ authorId: pr.authorId ?? null, automation: pr.automation }} usersById={usersById} />
      )}
      {/* The CI label, naming the failing checks when it is red. The names truncate so the row
          never overflows; "and N more" never does. */}
      <CiStatusWithChecks pr={pr} />
      <span>
        {pr.changedFiles} file{pr.changedFiles === 1 ? '' : 's'}
      </span>
      <span className="font-mono">
        <span className="text-ui-success">+{pr.additions}</span>{' '}
        <span className="text-ui-danger">−{pr.deletions}</span>
      </span>
      {/* A Dependabot bump and a colleague's refactor are the same shape of row and want
          completely different attention, so the SOURCE has to be legible without opening the PR.
          ⚠ Gated on `authorSourceLabel`, the ONE decision — not a second `authorIsBot === true`
          spelled here, which is how a rule and its test drift apart. */}
      {/* The large-PR flag. It sits beside the +/− delta on purpose: those two numbers are the
          WHOLE diff, and this one is the same diff with the docs/config/lockfile/generated churn
          removed — the comparison is the information. Renders nothing at all when the PR is
          under the threshold OR was never measured (see lib/ui.ts's `largePrFlag`). */}
      <LargePrFlag pr={pr} />
      {/* BLAST RADIUS — how far the change can REACH, beside how big it is. The reason the board
          carries it at all: a maintainer must be able to see which cards are a quick eyeball
          WITHOUT opening them, and this row MAY NOT FETCH — the signals ride the card.
          The reasons open on a click; the chip isolates it from the card's own. */}
      <BlastRadiusChip pr={pr} />
      {!byline && authorSourceLabel(pr) != null && (
        <BotVendorPill
          kind={pr.authorBotKind ?? null}
          title={
            pr.authorBotKind != null
              ? 'This pull request was opened by an automated author'
              : 'This pull request was opened by automation whose vendor we don’t recognise'
          }
        />
      )}
    </div>
  );
}

// ── WHERE THE REVIEW STANDS ───────────────────────────────────────────────────────────────────
//
// Two lines under the meta row, and they answer two different questions: WHAT the review adds up
// to, and WHO looked. Both come off the card's own payload — nothing here fetches, ever.

/** The review half of `InsightPrRef`. Every field is OPTIONAL here and REQUIRED on the wire, so a
 *  surface that never had them (the search card, which adapts a loaded PR detail) renders nothing
 *  instead of being forced to invent a zero — `authorSourceLabel`'s rule, five fields on. */
export type PrReviewFields = Partial<
  Pick<
    InsightPrRef,
    'reviewDecision' | 'reviewApprovals' | 'reviewChangesRequested' | 'reviewers' | 'reviewerCount'
  >
>;

/** The standing line: OUR fold, and GitHub's verdict beside it when it says something ours does
 *  not. Two clauses, never one merged chip. */
export interface PendingReviewLead {
  /** Our fold, in as few words as it takes. */
  ours: string;
  /** The standing whose mark + ink draw `ours`, or null for a statement no standing backs. */
  standing: ReviewStanding | null;
  /** GitHub's own `reviewDecision`, NAMED as GitHub's — null when it would only repeat `ours`. */
  github: string | null;
}

/**
 * THE STANDING LINE.
 *
 * ⚠ TWO ANSWERS, CARRIED APART, BECAUSE THEY ARE TWO CLAIMS. `reviewApprovals` /
 * `reviewChangesRequested` are OUR fold over the review rows; `reviewDecision` is GITHUB's verdict
 * about whether review still blocks the merge. They disagree on real data (ours counts an approval
 * GitHub has since dismissed), so merging them into one sentence would pick a winner silently.
 * Ours leads; GitHub's is labelled with GitHub's name and rendered beside it.
 *
 * ⚠ `reviewDecision: null` MEANS "THIS REPO REQUIRES NO REVIEW" AND MAY NEVER READ AS "nobody
 * looked". Who looked is `reviewerCount`, which is where "No reviews yet" comes from — a different
 * field answering a different question, and the two never share a clause.
 *
 * ⚠ CHANGES-REQUESTED AND APPROVALS COEXIST. The block leads, and the approval count SURVIVES:
 * dropping it to make the block louder would be losing a fact to make a point.
 *
 * Returns null where there is genuinely nothing to report — no reviewer, no approval, no block and
 * no requirement. That is ~90% of open non-draft PRs, and a "No reviews · none required" line on
 * ninety percent of the board is precisely the unrequested caveat the product voice bans.
 */
export function pendingReviewLead(pr: PrReviewFields): PendingReviewLead | null {
  const blocked = pr.reviewChangesRequested === true;
  const approvals = pr.reviewApprovals ?? 0;
  const reviewers = pr.reviewerCount ?? 0;
  const decision = pr.reviewDecision ?? null;
  if (!blocked && approvals === 0 && reviewers === 0 && decision == null) return null;

  const approvalWord = `${approvals} approval${approvals === 1 ? '' : 's'}`;
  let ours: string;
  let standing: ReviewStanding | null;
  if (blocked) {
    standing = 'changes_requested';
    ours = approvals > 0 ? `Changes requested · ${approvalWord}` : 'Changes requested';
  } else if (approvals > 0) {
    standing = 'approved';
    ours = approvalWord;
  } else if (reviewers > 0) {
    // Somebody looked and nobody signed off. Off `reviewerCount`, never off `reviewDecision`.
    standing = 'commented';
    ours = 'No approval yet';
  } else {
    standing = null;
    ours = 'No reviews yet';
  }

  let github: string | null = null;
  if (decision === 'review_required') {
    // ALWAYS said. It is the only field that reports review still BLOCKING the merge, and it is
    // most material exactly where it contradicts a healthy-looking count — "2 approvals · GitHub:
    // review required" is a rule (CODEOWNERS, a required reviewer) nobody has satisfied yet.
    github = 'GitHub: review required';
  } else if (decision === 'approved' && approvals === 0) {
    github = 'GitHub: approved';
  } else if (decision === 'changes_requested' && !blocked) {
    github = 'GitHub: changes requested';
  } else if (decision == null && !blocked && approvals === 0) {
    // Said ONLY where our own clause could otherwise be read as a missing obligation. Never beside
    // an approval count, which implies no obligation on its own.
    github = 'GitHub: no review required';
  }
  return { ours, standing, github };
}

/** The bots on a PR, as ONE chip. */
export interface PendingBotReviewers {
  count: number;
  label: string;
  title: string;
  /** The STRONGEST standing among them, so a bot that blocked the PR is not drawn as a comment. */
  standing: ReviewStanding;
}

export interface PendingReviewerChips {
  /** Named individually, in the wire's ranked order. */
  humans: InsightReviewer[];
  /** All of the bots, collapsed. Null when none reviewed. */
  bots: PendingBotReviewers | null;
  /** EVERY reviewer with a standing — the number the server gave us, never one we derived. */
  total: number;
  /** Reviewers this list does not name: past the cap, or with no GitHub account left to name. */
  moreCount: number;
  /** Is every reviewer with a standing named above? The gate for any cap disclosure. */
  complete: boolean;
}

/** changes_requested → approved → commented → dismissed: the wire's own ranking, re-used to pick
 *  the collapsed bot chip's face. */
const STANDING_RANK: Record<ReviewStanding, number> = {
  changes_requested: 0,
  approved: 1,
  commented: 2,
  dismissed: 3,
};

/** What one reviewer DID, as a verb phrase. `dismissed` is re-shaped because the review was
 *  dismissed, not the reviewer. */
function standingPhrase(standing: ReviewStanding): string {
  if (standing === 'approved') return 'approved';
  if (standing === 'changes_requested') return 'requested changes';
  if (standing === 'commented') return 'commented';
  return 'review dismissed';
}

/**
 * THE REVIEWER CHIPS: humans named, bots collapsed into one.
 *
 * ⚠ THE COLLAPSE IS MEASURED, NOT AESTHETIC. 39% of reviewer standings on open PRs are
 * bot-authored and 477 of 478 of those are merely `commented`, so a flat list buries the one human
 * approval under four vendor rows. The bots keep their count and what they did; what they lose is
 * five separate seats on a fifty-row board.
 *
 * ⚠ "+N" IS `reviewerCount - reviewers.length`, AND THE DISCLOSURE GATES ON `complete`. Never
 * subtract your way to a total you were not given: a subtracted figure carries no denominator, so
 * it silently reads 0 the moment the list is filtered for any other reason — the same guard
 * `capFor`'s `shown === count` is.
 */
export function pendingReviewerChips(pr: PrReviewFields): PendingReviewerChips {
  const reviewers = pr.reviewers ?? [];
  const total = pr.reviewerCount ?? reviewers.length;
  const humans = reviewers.filter((r) => !r.isBot);
  const bots = reviewers.filter((r) => r.isBot);
  let chip: PendingBotReviewers | null = null;
  if (bots.length > 0) {
    const standing = bots.reduce<ReviewStanding>(
      (best, r) => (STANDING_RANK[r.standing] < STANDING_RANK[best] ? r.standing : best),
      bots[0]!.standing,
    );
    const uniform = bots.every((r) => r.standing === standing);
    const n = bots.length;
    const plural = n === 1 ? '' : 's';
    chip = {
      count: n,
      label: uniform
        ? standing === 'dismissed'
          ? `${n} bot review${plural} dismissed`
          : `${n} bot${plural} ${standingPhrase(standing)}`
        : // Mixed standings: say the true, shorter thing and put the breakdown in the tooltip.
          `${n} bots reviewed`,
      // ⚠ THE VENDOR NAMES LIVE HERE, not on the chip. `botKindLabel` is the ONE spelling, shared
      // with the author pill, so a bot cannot be called CodeRabbit in one place and Bot in another.
      title: bots.map((r) => `${botKindLabel(r.botKind)} ${standingPhrase(r.standing)}`).join(' · '),
      standing,
    };
  }
  return {
    humans,
    bots: chip,
    total,
    moreCount: Math.max(0, total - reviewers.length),
    complete: reviewers.length === total,
  };
}

/** One named reviewer, wearing their standing's mark and ink. `UserName` — never a second name
 *  renderer — so the popover, the profile link and the maintainer shield behave as everywhere. */
function ReviewerChip({
  reviewer,
  usersById,
}: {
  reviewer: InsightReviewer;
  usersById: Map<number, User>;
}): JSX.Element {
  const meta = REVIEW_STATE_META[reviewer.standing];
  const Mark = meta.icon;
  const u = usersById.get(reviewer.userId);
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-ui px-1.5 py-0.5 ${meta.cls}`}
      // `standingAt` is the review that SET the standing, NOT the reviewer's latest activity —
      // dating an approval by a later drive-by comment is a false claim about a person.
      title={`${meta.title} · ${relativeTime(reviewer.standingAt)}`}
    >
      {Mark != null && <Mark size={11} />}
      <Avatar user={u} size={13} />
      <UserName user={u} fallbackId={reviewer.userId} />
    </span>
  );
}

/**
 * THE REPLY ITSELF on a reply-type My Turn card (`MyTurnCard.reply`): only the answer, never the
 * thread. Clamped to about four lines with a local "Show more" (nothing is fetched — the body rode
 * the attention payload). A body the server cut offers the way to the full text instead.
 * Third-party markdown goes through `Markdown` (sanitised); images stay hidden while clamped.
 */
function MyTurnReplyBody({
  reply,
  openLabel,
  onOpen,
  byline,
}: {
  reply: MyTurnReply;
  openLabel: string;
  onOpen: () => void;
  /** "David Buckley · 2 days ago" — who wrote it, above the words. */
  byline?: ReactNode;
}): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (el && !expanded) setOverflows(el.scrollHeight > el.clientHeight + 1);
  }, [reply.body, expanded]);
  return (
    <div className="mt-1.5 border-l-2 border-ui-line pl-2" data-noactivate>
      {byline != null && <div className="mb-0.5 text-meta text-ui-mute">{byline}</div>}
      <div
        ref={boxRef}
        className={`text-meta text-ui-ink ${
          expanded ? '' : 'max-h-[4.6rem] overflow-hidden [&_img]:hidden'
        }`}
      >
        <Markdown>{reply.body}</Markdown>
      </div>
      {(overflows || expanded || reply.truncated) && (
        <div className="mt-0.5 flex gap-3 text-meta">
          {(overflows || expanded) && (
            <button
              type="button"
              className="hit text-ui-mute hover:underline"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
          {reply.truncated && (expanded || !overflows) && (
            <button
              type="button"
              className="hit text-ui-mute hover:underline"
              onClick={onOpen}
            >
              {openLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * WHAT WAS PUSHED on a "Pushed since" card: a disclosure, "3 commits since you last reviewed",
 * CLOSED by default. The anchor is the reader's last review, comment or push (never a view —
 * `lib/pushedSince.ts`). Opened, it lists EVERY commit the count names, newest first: short sha
 * (linked to the commit on GitHub), message first line, author, time. The card's inline few
 * (`NewPrBall.commits`) show at once; the full list is fetched only on opening (⚠ nothing on the
 * Pending board fetches on mount), and "and N more" appears only when the server's bound bites,
 * over the same count. A headline not synced yet is never an empty line.
 */
function PushedSinceCommits({
  ball,
  prId,
  prUrl,
  usersById,
}: {
  ball: NewPrBall;
  prId: number;
  prUrl: string | null;
  usersById: Map<number, User>;
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const workspaceId = useFilters((s) => s.workspaceId);
  const full = usePushedSinceCommits(workspaceId, prId, open);
  const inline = ball.commits ?? [];
  const inlineTotal = ball.humanCommitsAfter ?? inline.length;
  if (inlineTotal === 0 && inline.length === 0) return null;
  const rows = pushedSinceRows(inline, inlineTotal, open ? full.data : null);
  const lastAction = full.data?.yourLastAction ?? ball.yourLastAction;
  return (
    <div className="mt-1.5" data-noactivate>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="hit inline-flex items-center gap-1 text-meta text-ui-mute hover:text-ui-ink"
      >
        <ChevronIcon dir={open ? 'down' : 'right'} size={10} />
        {pushedSinceLabel(rows.total, lastAction)}
      </button>
      {open && (
        <div id={panelId} className="mt-1 pl-3.5">
          {rows.commits.length === 0 ? (
            <p className="text-meta text-ui-mute">{full.isError ? 'Couldn’t load the commits.' : 'Loading…'}</p>
          ) : (
            <ul className="space-y-0.5 text-meta text-ui-ink">
              {rows.commits.map((c) => {
                const login = c.authorId != null ? usersById.get(c.authorId)?.githubLogin : undefined;
                const href = safeExternalUrl(pushedCommitHref(prUrl, c.sha));
                const sha = c.sha.slice(0, 7);
                return (
                  <li key={c.sha} className="flex min-w-0 items-baseline gap-2">
                    {href != null ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer noopener"
                        onClick={(e) => e.stopPropagation()}
                        className="shrink-0 font-mono text-meta text-ui-mute hover:text-ui-ink hover:underline"
                      >
                        {sha}
                      </a>
                    ) : (
                      <span className="shrink-0 font-mono text-meta text-ui-mute">{sha}</span>
                    )}
                    {c.headline != null ? (
                      <span className="min-w-0 truncate">{c.headline}</span>
                    ) : (
                      <span className="min-w-0 truncate text-ui-mute">Message not synced yet</span>
                    )}
                    {login != null && <span className="shrink-0 text-meta text-ui-mute">@{login}</span>}
                    <span className="ml-auto shrink-0 text-meta text-ui-faint" title={dateTime(c.at)}>
                      {relativeTime(c.at)}
                    </span>
                  </li>
                );
              })}
              {pushedSinceTail(rows, full.isLoading) != null && (
                <li className="text-meta text-ui-mute">{pushedSinceTail(rows, full.isLoading)}</li>
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// Collapsible PR description (markdown). Lazy: the PR detail is fetched only when expanded. Search
// results are its one caller — a Pending card no longer shows it (its expanded details fetch
// nothing for it).
export function PrDescriptionToggle({ prId }: { prId: number }): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    // data-noactivate: inside a clickable card, reading the description must not navigate away.
    <div className="mt-2" data-noactivate>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="hit text-meta font-medium text-ui-mute hover:text-ui-ink"
      >
        <ChevronIcon
          dir={open ? 'down' : 'right'}
          size={10}
          className="inline-block align-[-0.1em]"
        />{' '}
        PR description
      </button>
      {open && <PrDescriptionBody prId={prId} />}
    </div>
  );
}

function PrDescriptionBody({ prId }: { prId: number }): JSX.Element {
  const { data: pr, isLoading } = usePr(prId);
  if (isLoading) return <div className="mt-1 text-meta text-ui-faint">Loading…</div>;
  if (!pr) return <div className="mt-1 text-meta text-ui-faint">Couldn’t load this PR.</div>;
  const hasBody = pr.body != null && pr.body.trim() !== '';
  return (
    <div className="mt-1 space-y-2 rounded-ui bg-ui-surface p-2">
      {hasBody ? (
        <div className="max-h-64 overflow-auto text-body">
          <Markdown>{pr.body as string}</Markdown>
        </div>
      ) : (
        <div className="text-meta italic text-ui-mute">No PR description.</div>
      )}
    </div>
  );
}

// Suggested reviewers + rationale, each row with its OWN Assign that requests just that reviewer (the
// old "Assign all" asked everyone at once; picking WHO is the action). HIDE, never disable: no button
// where the row names nobody addressable or the viewer cannot push (`card.viewerCanPush`, the WRITE set
// the route re-checks). Row state lives in the MUTATION CACHE (useReviewerRequestState), because a
// Pending tab switch remounts the card; the board refresh waits for the last request on the PR
// (requestReviewersOptions) so one row's success cannot retire the card under a sibling in flight.
//
// ⚠ EVERY "team" BELOW IS GITHUB'S OWN, not a Limn Workspace: `ReviewerSuggestion.kind === 'team'`
// carries an `@org/team` slug that addresses GitHub's review-request API. The word must NOT be
// renamed here — it is the opposite category to a Workspace, which is our own grouping of repos.
function RoutingReviewers({
  card,
  usersById,
}: {
  card: ReviewerRoutingCard;
  usersById: Map<number, User>;
}): JSX.Element | null {
  const suggestions = card.suggestedReviewers;
  // Past routingSuggestCap nobody was looked up, and a lookup can find nobody — either way there is
  // nothing to show (the guide states the cap). The old empty header + disabled button is gone.
  if (suggestions.length === 0) return null;
  return (
    // data-noactivate: CardShell opens the PR on any other click; a click that just misses a button
    // here must not navigate away mid-request (the PendingMergeActions rule).
    <div className="mt-1.5 space-y-1" data-noactivate>
      <div className="text-meta font-medium text-ui-mute">
        Suggested reviewers
      </div>
      <ul className="space-y-1">
        {suggestions.map((s) => (
          <RoutingReviewerRow
            key={reviewerSuggestionKey(s)}
            prId={card.prId}
            suggestion={s}
            viewerCanPush={card.viewerCanPush}
            usersById={usersById}
          />
        ))}
      </ul>
    </div>
  );
}

// ONE suggestion: chip, reason, and an Assign that asks this reviewer and nobody else. Its own mutation
// instance, so two rows may be in flight at once; its state read back off the shared row key.
function RoutingReviewerRow({
  prId,
  suggestion: s,
  viewerCanPush,
  usersById,
}: {
  prId: number;
  suggestion: ReviewerSuggestion;
  viewerCanPush: boolean;
  usersById: Map<number, User>;
}): JSX.Element {
  const reviewerKey = reviewerSuggestionKey(s);
  const body = viewerCanPush ? reviewerRequestBody(s) : null; // null ⇒ no button at all
  const request = useRequestReviewers(prId, reviewerKey); // this row's own mutation
  const state = useReviewerRequestState(prId, reviewerKey); // read off the shared key
  const who = reviewerSuggestionLabel(s, usersById);
  return (
    <li
      data-testid="suggested-reviewer"
      className="flex flex-wrap items-center gap-1.5 text-meta text-ui-mute"
    >
      {/* Assign FIRST, so the buttons stand in one column whatever each reason's length. */}
      {body != null &&
        (state.status === 'success' ? (
          <span
            role="status"
            className="inline-flex min-w-[4.75rem] items-center gap-1 font-medium text-ui-success"
          >
            <CheckIcon size={11} className="inline-block align-[-0.1em]" /> Requested
          </span>
        ) : (
          <button
            type="button"
            onClick={() => request.mutate(body)}
            disabled={state.status === 'pending'}
            aria-label={state.status === 'pending' ? `Assigning ${who}` : `Assign ${who}`}
            title={`Ask ${who} to review this PR on GitHub`}
            className="inline-flex h-6 min-w-[4.75rem] items-center justify-center rounded-ui bg-ui-raise px-2 font-medium text-ui-ink hover:bg-ui-hover disabled:opacity-50 touch:h-10 touch:px-3"
          >
            {state.status === 'pending' ? 'Assigning…' : 'Assign'}
          </button>
        ))}
      {s.kind === 'team' ? (
        <span className="inline-flex items-center gap-1 rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta font-medium">
          @{s.teamName}
        </span>
      ) : s.userId != null ? (
        <UserChip id={s.userId} usersById={usersById} />
      ) : (
        <span className="inline-flex items-center gap-1 rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta">
          @{s.login}
        </span>
      )}
      <span>{s.reason}</span>
      {body != null && state.status === 'error' && (
        <span role="alert" className="basis-full text-meta text-ui-danger">
          {state.error}
        </span>
      )}
    </li>
  );
}

// Dismiss — the LAST item in a my_turn card's left-aligned action row, as quiet text.
//
// ⚠ DISMISS IS NOT THE "Done" BUTTON THAT USED TO LIVE HERE. That one stored an acknowledgement
// that never expired, so it hid work that had come back. This one sets the entry down only until
// something newer happens on it, and the server drops the dismissal once the PR leaves your plate
// (db/my-turn-dismissals.ts). Acting on the PR is still what clears a card; Dismiss is for the one
// you cannot act on now — or ever. It is keyed on the SUBJECT (the PR), never the card: the board
// lists one card per PR, and dismissing it must not surface the next.
/**
 * RESOLVE, ON THE CARD — the second half of "Reply or resolve". It resolves BY THREAD ID on the
 * click and mounts nothing that fetches (the thread's conversation stays behind Details). Always
 * offered, like the thread view's own Resolve: GitHub decides who may resolve, and a refusal is
 * printed beside the button. On success the board refetches through `invalidateAfterPrWrite`, and
 * the card leaves with the thread.
 */
function ResolveThreadButton({ prId, threadId }: { prId: number; threadId: number }): JSX.Element {
  const resolve = useResolveThread();
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          resolve.mutate({ prId, threadId, resolved: true });
        }}
        disabled={resolve.isPending || resolve.isSuccess}
        title="Mark this thread resolved on GitHub"
        className={CARD_SECONDARY_BUTTON}
      >
        {resolve.isPending ? 'Resolving…' : resolve.isSuccess ? 'Resolved' : 'Resolve'}
      </button>
      {resolve.isError && (
        <span className="text-meta text-ui-danger">
          {resolve.error instanceof Error && resolve.error.message !== ''
            ? resolve.error.message
            : 'Couldn’t resolve it.'}
        </span>
      )}
    </>
  );
}

/** GitHub's checks page for a pull request or a commit URL — the failing jobs, not the PR's
 *  Overview. null for any other URL shape (the caller falls back to opening the PR). */
export function checksPageHref(url: string | null | undefined): string | null {
  if (url == null) return null;
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!/^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:pull\/\d+|commit\/[0-9a-f]{7,40})$/i.test(trimmed)) return null;
  return safeExternalUrl(`${trimmed}/checks`) ?? null;
}

/** What the board's merge row offers for one FORWARD card, decided WITHOUT a network call. */
export interface PendingMergeGate {
  /** Does the row render at all? False HIDES it — never disables it (the ChecksTab rule: an
   *  affordance you may not use is noise, not information). */
  show: boolean;
  /** The primary control's verb, or null when the card's own fields say nothing can be offered
   *  (conflicts, or a state GitHub hasn't computed yet). Arming may still be worth a look. */
  action: 'merge' | 'update_branch' | null;
  /** The ONE verdict, run over the card's synced fields — the copy behind an absent button. */
  verdict: MergeVerdictInfo;
  /**
   * Does the row say the verdict when it offers no button? True on the two forward kinds, where
   * this row is the card's only statement of its merge state. FALSE on a Dependencies card: its
   * state row ("Blocked · Required checks or reviews aren’t satisfied") already says it, and the
   * verdict line under it printed the same state a second time — once the same sentence twice.
   */
  verdictLine: boolean;
  /**
   * GitHub'S MERGE QUEUE HOLDS THIS PR, ON THE CARD'S OWN WORD — a POSITIVE observation only
   * (`inMergeQueue` null is "not observed" and false is GitHub's "no"; neither claims the queue).
   *
   * While it is true, GitHub owns the landing: Merge and Merge-when-ready are HIDDEN (pressing
   * either is meaningless, and a direct merge on a queued branch is a 405), and the merge row is
   * the queue's status line plus the one thing still worth doing — taking it back out. The
   * verdict line is suppressed, because that status line says it.
   *
   * ⚠ THE ROW ITSELF RESOLVES AGAINST THE NEWER OF THIS AND A CACHED LIVE ANSWER
   * (`mergeQueueStatus`, inside `PendingMergeActions` and `MergeControl`). This field is the
   * card's half of that, and the pure half the tests pin.
   */
  queued: boolean;
}

/**
 * THE BOARD'S MERGE GATE — pure, and deliberately fed only the card's OWN synced fields.
 *
 * ⚠ IT MAY NEVER BECOME A FETCH. `MergeWhenReadyControl` asks GitHub for live merge-options
 * (~3 calls per PR) because PrDetail shows ONE pull request; this board shows up to fifty, and
 * fifty rows resolving their buttons on mount is ~150 GitHub calls to PAINT A SCREEN. So the
 * board decides what to OFFER from `mergeStateStatus` / `mergeable` / `viewerCanPush`, which
 * every card already carries, and only a CLICK buys the live answer.
 *
 * ⚠ AND IT GOES THROUGH `mergeVerdict`, not a second reading of the same enum. `unstable` IS
 * mergeable (only non-required checks are red) and `behind` is NOT (GitHub 405s the merge) —
 * two rules that are counter-intuitive in opposite directions, which is exactly why exactly one
 * resolver in this codebase is allowed to know them.
 *
 * `autoMergeArmed` is deliberately NOT passed, for MergeControl's reason: an 'armed' verdict
 * reports `canMerge: true`, which would enable a Merge button on a still-blocked PR. An armed
 * intent gets its own row instead. `behindBy` and `isDraft` are absent from the card by
 * construction (the server's fold is non-draft only), and `mergeVerdict` degrades honestly
 * without them — "update the branch first" simply loses its commit count.
 */
export function pendingMergeGate(
  card: MergeReadyCard | UpdateBranchCard | SecurityCard | DependencyBumpCard,
): PendingMergeGate {
  // ⚠ ONLY A POSITIVE OBSERVATION REACHES THE VERDICT. `inMergeQueue` is three-state and
  // `MergeVerdictInput.inMergeQueue` is two — `null` ("we never looked") and `false` ("GitHub says
  // no") both mean *do not claim the queue owns this*, which is exactly what `false` means there.
  const queued = card.inMergeQueue === true;
  const verdict = mergeVerdict({
    // ⚠ null is NOT OBSERVED, never "not conflicting" — the three-state rule. 'unknown' is what
    // `mergeVerdict` calls that, and it is the honest input.
    mergeable: card.mergeable ?? 'unknown',
    // The Dependencies cards carry the state NULLABLE (not observed); the forward kinds never
    // null it, because a state is what mints them. Same honest input as `mergeable` above.
    mergeStateStatus: card.mergeStateStatus ?? 'unknown',
    // ⚠ THE QUEUE IS WHY THIS FIELD RIDES THE CARD. GitHub's MergeStateStatus enum has no QUEUED
    // member, so the status alone cannot tell a queued PR apart — and a board reading it alone
    // would offer a Merge button GitHub refuses. `mergeVerdict`'s queue branch runs FIRST, which is
    // what makes `canMerge` false and, through it, drops `action` to null on BOTH kinds below.
    inMergeQueue: queued,
    // STACKED PRs: a PR on another open PR's branch lands after it — no Merge (the server already
    // keeps it off the merge cards; a Dependencies card still asks).
    landsAfter: landsAfterOf(card.branchStack),
  });
  // HIDDEN, not disabled. `viewerCanPush` is the synced `repos.viewerPermission` and a VISIBILITY
  // gate only; every route re-checks permission, the head oid and the live merge state before
  // anything irreversible happens.
  // A Dependencies card states its merge state in its own state row, so this row never repeats it.
  const dependencies = card.kind === 'security' || card.kind === 'dependency_bump';
  const verdictLine = !dependencies;
  if (!card.viewerCanPush) return { show: false, action: null, verdict, verdictLine, queued };
  // A person's PR a security tool flagged carries NO merge row: it keeps its own cards elsewhere on
  // the board, and those carry whatever landing it has. This card is about the advisory.
  if (card.kind === 'security' && !card.dependencyUpdate) {
    return { show: false, action: null, verdict, verdictLine, queued };
  }
  // A DEPENDENCIES card is minted by who opened the PR, not by its merge state, so the verb comes
  // from the verdict alone: behind → update the branch, mergeable → merge, anything else → nothing.
  if (dependencies) {
    const action =
      verdict.verdict === 'behind' ? 'update_branch' : verdict.canMerge ? 'merge' : null;
    return { show: true, action, verdict, verdictLine, queued };
  }
  const action =
    card.kind === 'update_branch'
      ? // The whole point of this card is that GitHub is REFUSING the merge until the branch is
        // updated, so the verb is "Update branch", never "Merge". A behind PR that ALSO conflicts
        // resolves to the 'conflicts' verdict and gets no button — updating it cannot help.
        verdict.verdict === 'behind'
        ? 'update_branch'
        : null
      : verdict.canMerge
        ? 'merge'
        : null;
  return { show: true, action, verdict, verdictLine, queued };
}

/** The cards that carry a merge row (`PendingMergeActions`). */
type MergeRowCard = MergeReadyCard | UpdateBranchCard | SecurityCard | DependencyBumpCard;

/**
 * THE CARD WHOSE MERGE ROW THIS CARD RENDERS, or null when it renders none. Pure, and it MIRRORS
 * the renderers below — `merge`/`update_branch` mount `PendingMergeActions` on themselves,
 * `DependencyActions` mounts it except on a person's flagged PR and on a conflict (the resolver
 * entry instead), and a My turn card mounts it on `asForwardCard` for your own ready PR. The card's
 * HEADING reads it to know whether its queue line comes from the row's newer-wins answer
 * (`useMergeRowQueueLine`); were the two to disagree the heading and the row would describe two
 * queues, so `pendingCardControls.test.ts` pins it.
 */
export function mergeRowCardOf(card: InsightCard): MergeRowCard | null {
  switch (card.kind) {
    case 'merge':
    case 'update_branch':
      return card;
    case 'security':
    case 'dependency_bump':
      if (card.kind === 'security' && !card.dependencyUpdate) return null;
      return card.depState === 'conflicts' ? null : card;
    case 'my_turn':
      return card.own?.kind === 'ready' ? asForwardCard(card, card.own) : null;
    default:
      return null;
  }
}

/**
 * IS THE QUEUE HOLDING THIS CARD'S PR, as its merge row decides it: the card's synced word against a
 * live answer somebody already paid for (a click on this card, or the PR pane), NEWER WINS. Both
 * reads are the cache's: `false` keeps the merge-options query disabled, and the board's own
 * timestamp is read, not observed. The row reads this and the card's heading reads the same
 * resolution (`useMergeRowQueueLine`), so the two cannot reach different answers from one cache.
 */
function useMergeRowQueued(card: MergeRowCard): { queued: boolean; cardsAt: number } {
  const workspaceId = useFilters((s) => s.workspaceId);
  const cardsAt = useQueryDataUpdatedAt(['attention-cards', workspaceKey(workspaceId)]);
  const { data: cachedOptions, dataUpdatedAt: optionsAt } = useMergeOptions(card.prId, false);
  const queued =
    mergeQueueStatus(
      {
        inMergeQueue: card.inMergeQueue,
        mergeQueueEntryState: card.mergeQueueEntryState,
        observedAt: cardsAt,
      },
      { info: cachedOptions?.mergeQueue, observedAt: optionsAt },
    ) != null;
  return { queued, cardsAt };
}

/**
 * MERGE ACTIONS ON A PENDING CARD — the two FORWARD kinds and a dependency update, because those
 * are exactly the rows where the thing to do is "land it" — and your own ready PR moved into My
 * turn (`own_ready`, through `asForwardCard`), which is the same row in another tab. A `my_turn`
 * "review this" card gets no Merge button; reviewing is not merging.
 *
 * ⚠ NOTHING HERE FETCHES ON MOUNT.
 *   • `usePrArmedIntent` is a SELECTOR over the account-wide armed list the app already polls —
 *     one query for the whole board, not one per card.
 *   • `MergeControl` is collapsed and its `useMergeOptions(prId, open)` is disabled until the
 *     reader opens it. This row's own `useMergeOptions(prId, false)` is a CACHE READ, never a
 *     fetch, and so is the board's `dataUpdatedAt` (`useQueryDataUpdatedAt`).
 *   • While GitHub's merge queue holds the PR, `MergeControl` is "Remove from queue", collapsed,
 *     and the card's HEADING is the queue's line — the card's synced `inMergeQueue` (or a newer
 *     cached answer) says so with no request.
 *   • `MergeWhenReadyControl` is mounted with `eager={false}`, which is what that prop exists
 *     for: the armed chip + Cancel stay free, and the GitHub call waits for a click. (Its query
 *     key is shared with MergeControl's, so opening either warms the other for nothing.)
 *
 * Arming and cancelling stay in `MergeWhenReadyControl` — the ONE path that arms — rather than
 * being re-spelled compactly here.
 */
function PendingMergeActions({
  card,
}: {
  card: MergeReadyCard | UpdateBranchCard | SecurityCard | DependencyBumpCard;
}): JSX.Element | null {
  const gate = pendingMergeGate(card);
  const armed = usePrArmedIntent(card.prId);
  // …and the one the watcher gave up on. Both are selectors over the SAME account-wide poll the
  // banner already keeps warm, so this costs the board nothing — the fetch-on-mount rule holds.
  const stopped = usePrStoppedIntent(card.prId);
  // ── "MID-MERGE" — WHERE THIS PR STANDS RIGHT NOW, IN THREE LAYERS ────────────────────────────
  //
  // The board used to say nothing at all between "Merge" and the card disappearing, which is the
  // gap the request names ("if the PR is mid-merge, this should be indicated"). Three distinct
  // things can be true, and they are checked most-immediate first:
  //
  //  1. A MANUAL merge or branch update the reader started, still in flight. Read off the SHARED
  //     mutation key (`useIsMutating`) rather than a local `isPending`, because the mutation is
  //     owned by `MergeControl` inside this row and PrDetail can mount a second `useMergePr` for
  //     the same PR — a per-mount flag is invisible to the other mount, which is the
  //     CiAnalysisCard lesson. Zero requests: `useIsMutating` reads the client's own mutation
  //     cache.
  //  2. An ARMED auto-merge intent, whose live phase is `armedPhaseHeadline` — THE one spelling,
  //     shared with the global AutoMergeBanner so two surfaces cannot describe one intent two
  //     ways. It covers all fourteen `ArmedMergePhase` members (checks_failed, the back-off,
  //     reads "Waiting for checks to pass"): pending_first_check /
  //     waiting_conflicts / waiting_behind / updating_rebase / updating_merge / awaiting_checks /
  //     awaiting_review / blocked_protection / enqueuing / queued (GitHub's merge queue) /
  //     queued_local (⚠ Limn's OWN per-repo hold — a different queue, refined with "N of M on
  //     this repo") / merging / retrying, plus a truthful "Waiting…" for a phase the watcher
  //     could not characterise. Also zero requests: a selector over the armed list the app
  //     already polls.
  //  3. Neither — the synced merge verdict, as before.
  //
  // ⚠ STILL NOTHING FETCHES ON MOUNT. Both reads are cache reads. GitHub's native merge-queue
  // MEMBERSHIP and entry state now ride the card itself (`inMergeQueue` / `mergeQueueEntryState`,
  // stated by the card's heading and read by the gate below); its POSITION still
  // does not, because it is volatile and unsynced and the only route to it is the click-gated
  // merge-options call — fifty cards making that call is the ~200-upstream-calls-to-paint-a-board
  // failure this row is built to avoid.
  const merging = useIsMutating({ mutationKey: mergePrMutationKey(card.prId) }) > 0;
  const updating = useIsMutating({ mutationKey: updateBranchMutationKey(card.prId) }) > 0;
  const inFlight = merging ? 'Merging…' : updating ? 'Updating the branch…' : null;
  // IS THE QUEUE HOLDING IT — `useMergeRowQueued`, the same resolution the card's heading reads
  // for its queue line. The SAME three facts go to the two controls below, which resolve them the
  // same way.
  const { queued, cardsAt } = useMergeRowQueued(card);
  // ⚠ THE VERB AND THE VERDICT FOLLOW THE RESOLVED MEMBERSHIP, NOT THE CARD'S. When a NEWER cached
  // answer overrules the card (it says queued, the answer says it has left), `gate` was computed
  // queued — no verb, no verdict line — and the row would offer a bare "Merge ▾" on a PR whose own
  // merge state may be blocked. Re-deriving from the card's facts with the resolved membership
  // puts the right verb (or the verdict saying why there is none) back, until the board refetch
  // the disagreement repair fires brings the card itself up to date.
  const row = queued === gate.queued ? gate : pendingMergeGate({ ...card, inMergeQueue: queued });
  if (!gate.show) return null;
  return (
    // ⚠ `data-noactivate` ON THE WHOLE ROW. `CardShell.onActivate` opens the PR unless the click
    // landed inside a/button/textarea/input/[data-noactivate] — a `<select>` (the merge-method
    // picker) is in none of those, so without this, choosing "Squash and merge" would navigate
    // away mid-choice.
    <div className="flex flex-wrap items-center gap-2" data-noactivate>
      {inFlight != null ? (
        // A write the reader started, still open. It OUTRANKS the armed headline: an armed intent
        // describes what will happen later, a live POST describes what is happening now, and the
        // card must not read "Waiting for the first check" while the merge call is in flight.
        // Not a spinner — the row already has no other motion and the sentence is the signal.
        <span className="text-meta font-medium text-ui-mute">{inFlight}</span>
      ) : armed != null ? (
        // ONE SPELLING of where a live intent stands, shared with the AutoMergeBanner stack. The
        // repo is not named because the card's meta line already prints `#number · owner/name`.
        //
        // ⚠ EXCEPT ONCE THE WATCHER HAS QUEUED IT. The headline would read "In the merge queue"
        // beside the armed chip below, which says exactly that (with "Cancel & dequeue"), under a
        // header queue chip saying it a third time. The chip and its verb carry it.
        armed.phase === 'queued' && armed.enqueuedAt != null ? null : (
          <span className="text-meta text-ui-mute">
            {armedPhaseHeadline(armed)}
          </span>
        )
      ) : stopped != null ? (
        // AN INTENT THE WATCHER GAVE UP ON. Ranked BELOW a live intent and a live write (both
        // describe now; this describes something that already finished) and ABOVE the merge
        // verdict, because "your auto-merge stopped" is the more specific answer to why this row
        // is still here. Before this the card just lost its armed line and said nothing at all —
        // the reported "disarmed for unknown reasons". It clears itself: the server drops the
        // row after 24h, and a re-arm replaces it with the live headline above.
        <span className="text-meta text-ui-mute">
          <WarningIcon size={11} className="mr-1 inline-block align-[-0.1em]" />
          {TERMINAL_LABEL[stopped.state] ?? 'Auto-merge stopped'}
          {stopped.lastReason != null && <span className="ml-1">— {stopped.lastReason}</span>}
        </span>
      ) : queued ? (
        // NOTHING HERE: the card's heading is the queue's line, and `MergeControl` below is
        // "Remove from queue".
        null
      ) : row.action == null && row.verdictLine ? (
        // No button, but never a silent row: the verdict IS the answer to "why can't I merge
        // this?", and it is the same sentence PrDetail leads its merge panel with. (A Dependencies
        // card's state row has already said it — `verdictLine` is false there.)
        <span className={`text-meta font-medium ${MERGE_TONE_CLASS[row.verdict.tone]}`}>
          {row.verdict.label}
          {row.verdict.detail != null && (
            <span className="ml-1 font-normal text-ui-mute">
              — {row.verdict.detail}
            </span>
          )}
        </span>
      ) : null}
      {/* Collapsed = zero requests. Expanding buys the live merge state ONCE and unlocks the real
          method picker, so the board can never promise a merge method the repo forbids.

          ⚠ A QUEUED CARD STILL MOUNTS IT, AND IT IS NO LONGER A MERGE TRIGGER. While the queue
          holds the PR the control renders the queue's status line ("In the merge queue ·
          running checks") and "Remove from queue" — the PR pane's row without its live position,
          from the card's own synced fields, with no click and no fetch (the line itself is the card's
          heading, so the row passes `queueLine={false}`). It used to mount a "Merge queue ▾"
          trigger whose status text lived only in the expanded panel, so a reader who queued a PR
          and came back found a Merge button. Mounted on the RESOLVED word — the card's, or a newer
          cached answer's — so a queue the card has not heard about yet still gets its row, and a
          queue a newer answer says it has left gets its verb back rather than a bare trigger. */}
      {/* "Update branch" — its own control (BranchUpdateControl): collapsed, and the press buys the
          live read that names the base and offers "Rebase on <base>" / "Merge <base> in". */}
      {armed == null && !queued && row.action === 'update_branch' && (
        <BranchUpdateControl prId={card.prId} prNumber={card.prNumber} />
      )}
      {armed == null && (row.action === 'merge' || queued) && (
        <MergeControl
          prId={card.prId}
          githubUrl={card.githubUrl}
          inMergeQueue={card.inMergeQueue}
          mergeQueueEntryState={card.mergeQueueEntryState}
          syncedAt={cardsAt}
          // The board never refetches the merge-options answer, so its position would be an old
          // click's; the row says the chip's words, the same every time. The PR pane has it live.
          showQueuePosition={false}
          // ⚠ The card's HEADING is the queue's line (`useMergeRowQueueLine`, the same newer-wins
          // answer), so the row keeps only "Remove from queue" — one statement of one fact.
          queueLine={false}
        />
      )}
      {/* ⚠ HIDDEN WHILE QUEUED, AND ONLY THEN — except when something is already armed, because
          cancelling must always be possible. "Merge when ready" arms a watcher to land the PR
          once its blockers clear; while GitHub's queue owns the landing there is nothing for that
          watcher to wait out, so the button would arm a race. An ARMED intent renders its own
          chip and its Cancel (or Cancel & dequeue) from this same component. */}
      {(!queued || armed != null) && (
        <MergeWhenReadyControl
          prId={card.prId}
          eager={false}
          inMergeQueue={card.inMergeQueue}
          mergeQueueEntryState={card.mergeQueueEntryState}
          syncedAt={cardsAt}
        />
      )}
    </div>
  );
}

/**
 * WHAT A CONFLICTS CARD MAY OFFER: resolving them, and cancelling an armed intent. Never a merge.
 *
 * ⚠ STILL NO MERGE AFFORDANCE, AND THAT IS STILL THE POINT. `mergeVerdict` returns
 * `canMerge: false` for both mint predicates, GitHub 405s a merge on a conflicting branch, and
 * "Update branch" cannot resolve a conflict — `pendingMergeGate` above already refuses to offer it
 * on an `update_branch` card whose `mergeable === 'conflicting'`.
 *
 * ⚠ WHAT CHANGED IS THAT RESOLVING IS NOW SOMETHING THIS APP DOES. The old sentence here —
 * "resolving conflicts is a git operation this app does not perform, and GitHub offers no button
 * for it either, so the card names the fact and stops" — was true until the in-app resolver landed.
 * `ResolveConflictsButton` is the one entry into it, and it is HIDDEN rather than disabled wherever
 * it cannot work (cloud, no write access, a PR that is no longer open).
 *
 * ⚠ NOTHING HERE FETCHES ON MOUNT, AND THE BUTTON DOES NOT CHANGE THAT. Its gate is four synced
 * facts plus the App-root `['me']` cache — see `conflictResolverEntryVisible`; the clone happens on
 * the CLICK. `usePrArmedIntent` is a SELECTOR over the account-wide armed list the app already
 * polls — one query for the whole board. `MergeWhenReadyControl` is mounted ONLY when an intent is
 * already armed AND with `eager={false}`, which leaves its
 * `useMergeOptions(prId, eager || draft !== 'idle')` disabled: zero requests, and the reader keeps
 * the Cancel for an intent parked at `waiting_conflicts` that will sit there until it expires. It is
 * NEVER mounted un-armed — that would offer to arm a watcher whose blocker only a human can clear.
 */
function PendingConflictActions({
  card,
}: {
  card: ConflictsCard | SecurityCard | DependencyBumpCard;
}): JSX.Element | null {
  const armed = usePrArmedIntent(card.prId);
  // ⚠ THE `armed == null` EARLY RETURN IS GONE. It used to be right — with nothing armed there was
  // nothing to press — and it is exactly the shape of defect that leaves a feature built, gated and
  // unreachable: the resolver button would have been mounted on a row that returns null for the
  // overwhelming majority of cards.
  //
  // HIDE, never disable. ⚠ A `conflicts` card has no `viewerCanPush` field: the kind is MINTED only
  // for repos the viewer can push to (`writableRepoIds`), so the flag would be a constant `true` on
  // the wire — see ConflictsCard's contract in packages/shared. That is why it is a literal for that
  // kind, and why it must NOT become a new field on the card. A Dependencies card in the
  // `conflicts` state is NOT write-gated (it is minted by who opened the PR), so it carries — and
  // this reads — its own.
  //
  // The row asks the SAME resolver the button asks, so it can drop out entirely rather than
  // render an empty strip of padding under every conflicts card in cloud (where the resolver's
  // routes do not exist) with nothing armed. One rule, one answer.
  const viewerCanPush = card.kind === 'conflicts' ? true : card.viewerCanPush;
  const canResolve = useConflictResolverEntry({
    state: 'open',
    verdict: 'conflicts',
    viewerCanPush,
  });
  if (!canResolve && armed == null) return null;
  return (
    // `data-noactivate` for the same reason PendingMergeActions carries it: CardShell.onActivate
    // opens the PR unless the click landed in a/button/textarea/input/[data-noactivate].
    <div className="flex flex-wrap items-center gap-2" data-noactivate>
      <ResolveConflictsButton
        // A card only ever describes an OPEN pull request, and its kind is minted from the same
        // two columns `mergeVerdict` reads — so the verdict is a literal here rather than a second
        // reading of the enum. `pendingMergeGate` states the same rule for the forward kinds.
        state="open"
        verdict="conflicts"
        viewerCanPush={viewerCanPush}
        // The card's ONE action, so it wears the card's primary style (layout B).
        buttonClass={CARD_PRIMARY_BUTTON}
        target={{
          prId: card.prId,
          repoId: card.repoId,
          repoFullName: card.repoFullName,
          prNumber: card.prNumber,
          prTitle: card.prTitle,
          githubUrl: card.githubUrl,
        }}
      />
      {armed != null && (
        <>
          {/* ONE SPELLING of where a live intent stands, shared with the AutoMergeBanner stack. */}
          <span className="text-meta text-ui-mute">
            {armedPhaseHeadline(armed)}
          </span>
          <MergeWhenReadyControl prId={card.prId} eager={false} />
        </>
      )}
    </div>
  );
}

/**
 * WHAT A DEPENDENCIES CARD MAY OFFER — the landing actions of the PR it names, and nothing for a
 * person's PR a security tool flagged (that PR keeps its own cards, which carry its landing).
 *
 * ⚠ ONE CARD PER PR IS WHY THIS EXISTS. A dependency-automation PR is listed ONLY in the
 * Dependencies tab, so its one card has to carry whatever the Ready to land / Needs fixing cards
 * would have: Merge, Update branch, Merge when ready, or the conflict resolver. It reuses those
 * rows rather than re-spelling them, so it inherits their rule: NOTHING FETCHES ON MOUNT.
 */
function DependencyActions({ card }: { card: SecurityCard | DependencyBumpCard }): JSX.Element | null {
  if (card.kind === 'security' && !card.dependencyUpdate) return null;
  if (card.depState === 'conflicts') return <PendingConflictActions card={card} />;
  return <PendingMergeActions card={card} />;
}

/** The three facts an advisory chip needs, decided off the card alone. */
export interface AdvisoryChip {
  id: string;
  /** The public page, already through `safeExternalUrl`; undefined for a scheme with none. */
  href: string | undefined;
}

/** A piece of a sentence: plain words, or an advisory id drawn as its chip. */
export type AdvisoryPart = { text: string } | AdvisoryChip;

/** A character an advisory id can continue with — so `CVE-2026-1` never matches inside
 *  `CVE-2026-12`. A '.' is not one: a sentence may end on an id. */
const ADVISORY_ID_CHAR = /[A-Za-z0-9_-]/;
const idBoundary = (ch: string | undefined): boolean => ch == null || !ADVISORY_ID_CHAR.test(ch);

/**
 * A SENTENCE WITH ITS ADVISORY IDS AS LINKS: "Fixes GHSA-…" becomes the word "Fixes" and the linked
 * id. Only the card's OWN ids are matched (`advisoryIds`, the full list), longest first, whole ids
 * only. This is how a card writes each id ONCE — in the sentence that says what it is, linked there —
 * instead of once in the sentence and again in a chip under it.
 */
export function advisoryParts(text: string, ids: readonly string[]): AdvisoryPart[] {
  const longestFirst = [...ids].sort((a, b) => b.length - a.length);
  const parts: AdvisoryPart[] = [];
  let plain = '';
  let i = 0;
  while (i < text.length) {
    const id = idBoundary(text[i - 1])
      ? longestFirst.find((x) => text.startsWith(x, i) && idBoundary(text[i + x.length]))
      : undefined;
    if (id == null) {
      plain += text[i];
      i += 1;
      continue;
    }
    if (plain !== '') parts.push({ text: plain });
    plain = '';
    parts.push({ id, href: safeExternalUrl(advisoryUrl(id)) });
    i += id.length;
  }
  if (plain !== '') parts.push({ text: plain });
  return parts;
}

/**
 * THE ADVISORY CHIPS on a security card: the ids no sentence on the card already names (`named`),
 * the first three of them, each linked where its scheme has a public page, and how many more there
 * are. "+N more" counts the rest of that list — `advisoryIds` is complete up to the server's 50-id
 * safety cap, so the count is a real denominator.
 */
export function advisoryChips(
  ids: readonly string[],
  named: ReadonlySet<string> = new Set(),
): { chips: AdvisoryChip[]; more: number } {
  const rest = ids.filter((id) => !named.has(id));
  const shown = rest.slice(0, 3);
  return {
    chips: shown.map((id) => ({ id, href: safeExternalUrl(advisoryUrl(id)) })),
    more: rest.length - shown.length,
  };
}

/**
 * ONE LIVE ALERT, as the card says it: `lead` "Socket flagged GHSA-… and 2 more", then `where`
 * ("in a review thread", or null). Two halves because a thread alert's `where` is the button that
 * opens the thread, while the ids in `lead` are links — a link may not sit inside a button. A
 * reviewer alert is named by its author's brand, else its login — "a reviewer flagged…" names nobody.
 */
export function securityAlertLine(
  alert: SecurityAlert,
  usersById: Map<number, User>,
): { lead: string; where: string | null } {
  const source =
    alert.source === 'reviewer'
      ? (brandOf(alert.vendorKind) ??
        usersById.get(alert.authorId)?.githubLogin ??
        userLabel(undefined, alert.authorId))
      : SECURITY_ALERT_SOURCE_LABEL[alert.source];
  const [first, ...rest] = alert.advisoryIds;
  const what =
    first == null ? 'a known advisory' : rest.length > 0 ? `${first} and ${rest.length} more` : first;
  return { lead: `${source} flagged ${what}`, where: alert.surface === 'thread' ? 'in a review thread' : null };
}

/** The security half of a `security` card: the fix sentence, the advisory chips, the live alerts. */
function SecurityDetail({
  card,
  usersById,
  onOpenThread,
}: {
  card: SecurityCard;
  usersById: Map<number, User>;
  onOpenThread: (threadId: number) => void;
}): JSX.Element {
  // Amber only for Dependabot's inferred fix with nothing else behind it — the card's own colour.
  const inferredOnly = card.fix === 'inferred' && card.alertCount === 0;
  const tint = inferredOnly
    ? 'bg-ui-raise text-ui-warn'
    : 'bg-ui-danger/10 text-ui-danger';
  const mark = inferredOnly ? 'text-ui-warn' : 'text-ui-danger';
  const ids = card.advisoryIds;
  const fixParts = card.detail !== '' ? advisoryParts(card.detail, ids) : [];
  const alertLines = card.alerts.map((alert) => {
    const line = securityAlertLine(alert, usersById);
    return { alert, where: line.where, parts: advisoryParts(line.lead, ids) };
  });
  // ⚠ EACH ID ONCE. An id a sentence names is linked THERE; the chip row carries only the rest, so
  // "Fixes GHSA-…" is never followed by a "GHSA-…" chip saying it again.
  const named = new Set(
    [...fixParts, ...alertLines.flatMap((l) => l.parts)].flatMap((p) => ('id' in p ? [p.id] : [])),
  );
  const { chips, more } = advisoryChips(ids, named);
  const moreAlerts = card.alertCount - card.alerts.length;
  const chip = (c: AdvisoryChip, key: string): JSX.Element =>
    c.href != null ? (
      <a
        key={key}
        href={c.href}
        target="_blank"
        rel="noreferrer noopener"
        onClick={(e) => e.stopPropagation()}
        className={`inline-flex items-center gap-1 rounded-ui px-1.5 py-px font-mono text-meta hover:underline ${tint}`}
        title="Open the advisory"
      >
        {c.id}
        <ExternalLinkIcon size={10} />
      </a>
    ) : (
      <span key={key} className={`rounded-ui px-1.5 py-px font-mono text-meta ${tint}`}>
        {c.id}
      </span>
    );
  const words = (parts: AdvisoryPart[]): JSX.Element[] =>
    parts.map((p, i) => ('id' in p ? chip(p, `${i}`) : <span key={i}>{p.text}</span>));
  return (
    <div className="mt-1.5 space-y-1 text-meta text-ui-mute">
      {fixParts.length > 0 && (
        <p className="flex items-start gap-1.5">
          <ShieldIcon size={12} className={`mt-0.5 shrink-0 ${mark}`} />
          <span className="min-w-0">{words(fixParts)}</span>
        </p>
      )}
      {alertLines.map(({ alert, where, parts }, i) => (
        <p key={`${alert.source}:${alert.at}:${i}`} className="flex items-start gap-1.5">
          <ShieldIcon size={12} className={`mt-0.5 shrink-0 ${mark}`} />
          <span className="min-w-0">
            {words(parts)}
            {where != null &&
              (alert.threadId != null ? (
                <>
                  {' '}
                  <button
                    type="button"
                    onClick={() => onOpenThread(alert.threadId as number)}
                    className="hit text-left underline decoration-dotted underline-offset-2 hover:decoration-solid"
                    title="Open this review thread"
                  >
                    {where}
                  </button>
                </>
              ) : (
                ` ${where}`
              ))}
          </span>
        </p>
      ))}
      {(chips.length > 0 || more > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 pl-[18px] text-meta">
          {chips.map((c) => chip(c, c.id))}
          {more > 0 && <span className="text-ui-mute">+{more} more</span>}
        </div>
      )}
      {moreAlerts > 0 && (
        <p className="pl-[18px] text-ui-mute">
          +{moreAlerts} more {moreAlerts === 1 ? 'alert' : 'alerts'}
        </p>
      )}
    </div>
  );
}

/** The open-on-GitHub link, inline at the end of a card's action line. */
function ExternalCardLink({ href, title }: { href: string | null; title: string }): JSX.Element | null {
  const safe = href != null ? safeExternalUrl(href) : null;
  if (safe == null) return null;
  return (
    <a
      href={safe}
      target="_blank"
      rel="noreferrer noopener"
      onClick={(e) => e.stopPropagation()}
      className="hit inline-flex shrink-0 items-center text-ui-mute hover:text-ui-ink"
      title={title}
      aria-label={title}
    >
      <ExternalLinkIcon size={12} />
    </a>
  );
}

/** The fields a PR card's title, action line and Details read. */
type PrCardRef = Pick<
  InsightPrRef,
  | 'prId'
  | 'prNumber'
  | 'prTitle'
  | 'repoId'
  | 'repoFullName'
  | 'githubUrl'
  | 'authorId'
  | 'automation'
  | 'changedFiles'
  | 'additions'
  | 'deletions'
  | 'codeLoc'
  | 'codeLocIsLowerBound'
  | 'blast'
>;

/**
 * The state chip's text, or null when it would only repeat the kind label beside it — an
 * `update_branch` card's kind label and its merge state are both "Behind trunk". Pure, so the test
 * pins it. (The board no longer draws state chips; the rule stays for the label it guarded.)
 */
export function stateChipBesideKind(state: string | null, kindLabel: string): string | null {
  if (state == null) return null;
  return state.trim().toLowerCase() === kindLabel.trim().toLowerCase() ? null : state;
}

/**
 * THE LANDING PR'S BYLINE INPUT on a trunk card, or null when there is nothing to name: the
 * 'your_pr' arm (the heading already says it is yours) and a red head no PR resolved to (a direct
 * push — there is no PR, so there is no author to name, and "Deleted account" would be false).
 * Pure, so the card's one byline decision is pinned by a test.
 */
export function landingPrByline(
  card: CiFailingCard,
): { authorId: number | null; automation: PrAutomation | null } | null {
  if (card.arm !== 'trunk' || card.prId == null) return null;
  return { authorId: card.authorId, automation: card.automation };
}

// ── A PROMOTED CARD KEEPS ITS CONTROLS ────────────────────────────────────────────────────────
//
// My turn holds the reader's own work — a red build, a conflict, a PR ready to land, an unanswered
// thread — moved out of its home tab. The card moves; its actions must not be lost on the way. So a promoted card carries its home kind's fields (`MyTurnCard.own`, or the
// trunk card's own), and these adapters rebuild the home card's shape so the SAME components render
// its controls: `PendingMergeActions`, `PendingConflictActions`, the trunk card's body. Nothing is
// re-spelled, and nothing fetches on mount — those components' own click-gated rule holds.
//
// Pure, so `test/pendingCardControls.test.ts` pins them.

type ReadyWork = Extract<MyTurnOwnWork, { kind: 'ready' }>;
type ConflictsWork = Extract<MyTurnOwnWork, { kind: 'conflicts' }>;

/** A promoted "ready to land" card, as the Ready to land tab's card — merge or update the branch. */
export function asForwardCard(c: MyTurnCard, own: ReadyWork): MergeReadyCard | UpdateBranchCard {
  const shared = {
    ...c,
    mergeable: own.mergeable,
    lastCommitAt: own.lastCommitAt,
    viewerCanPush: own.viewerCanPush,
    relevance: c.relevance ?? 'direct',
    detail: c.detail,
  };
  return own.forward === 'update_branch'
    ? { ...shared, kind: 'update_branch', mergeStateStatus: 'behind' }
    : { ...shared, kind: 'merge', mergeStateStatus: own.mergeStateStatus };
}

/** A promoted conflicts card, as the Needs fixing tab's card — the resolver entry. */
export function asConflictsCard(c: MyTurnCard, own: ConflictsWork): ConflictsCard {
  return {
    ...c,
    kind: 'conflicts',
    mergeStateStatus: own.mergeStateStatus,
    mergeable: own.mergeable,
    relevance: c.relevance ?? 'direct',
  };
}

/** Opens the PR a card names, when it names one — the ci_failing card's rule (a trunk with no
 *  landing PR has nothing to open). */
function landingPrMeta(
  c: Pick<CiFailingCard, 'prId' | 'prNumber' | 'prTitle' | 'repoFullName'>,
  usersById: Map<number, User>,
): PinnedPr | null {
  if (c.prId == null || c.prNumber == null || c.prTitle == null) return null;
  return metaFor(
    { prId: c.prId, prNumber: c.prNumber, prTitle: c.prTitle, repoFullName: c.repoFullName },
    usersById,
  );
}

/**
 * The PR a Pending card is ABOUT, for the board's one batched Claude Review states request — or null
 * when its subject is not a pull request: a red build (`ci_failing`, and a promoted red default
 * branch — a REPOSITORY on the trunk arm) and a reviewer's load (a PERSON). `inMergeQueue` is an
 * `InsightPrRef`-only field, so the `in` test is a compiler-checked narrowing.
 */
export function pendingCardPrId(card: InsightCard): number | null {
  return 'inMergeQueue' in card ? card.prId : null;
}

/**
 * Does the "Everything else" divider render? Only when Do next holds some of the list but not all
 * of it — a tab whose every card is Do next has no "everything else" to introduce.
 *
 * Exported so this is pinned by a test rather than by reading the JSX.
 */
export function shouldShowDivider(doNextCount: number | undefined, total: number): boolean {
  return doNextCount != null && doNextCount > 0 && doNextCount < total;
}

// ── LAYOUT B ("Balanced") ─────────────────────────────────────────────────────────────────────
//
// Every Pending card reads top to bottom in one order, everything LEFT-aligned:
//
//   1. THE HEADING — what happened, who did it, the quote, the time once (`pendingHeading`).
//   2. THE ACTION LINE — [In your repos] [muted] **what to do** · where · on <PR title> ·
//      repo#N ↗ ⓘ (`pendingActionLine`). The title opens the PR on Overview.
//   3. THE EVENT'S OWN CONTENT — the attributed reply, the pushed commits, the failing checks, the
//      suggested reviewers, the advisory, the thread's opening comment, the last-landed PR.
//   4. ONE FACT LINE chosen by the card's job (`pendingFactPlan`).
//   5. CLAUDE AS ONE LINE — the verdict and counts, or on a red-build card the diagnosis.
//   6. THE BUTTONS — primary · secondaries · Details · Dismiss, on the left.
//
// DETAILS (click, per-card local state) holds the rest: who reviewed, files and +/−, when it was
// opened, the reach phrase, Claude's other pills, the PR summary and the thread's conversation —
// the last two FETCHED ON EXPAND, which is why they live behind a click: NOTHING ON THE BOARD MAY
// FETCH ON MOUNT.
//
// What is GONE, deliberately: the type chip (the heading says it), "Your turn" inside My turn (the
// tab says it), the second and third clocks, the repeated red-CI statements, "GitHub: no review
// required", and everything that sat on the right edge.

/** What every card needs from the board — built once per render in `AttentionCards`. */
interface PendingBoardApi {
  usersById: Map<number, User>;
  ctx: Omit<HeadingContext, 'queueLine'>;
  /** Open the PR on one of its tabs (`overview` for the title). */
  openPr: (card: PrCardRef & { id: string }, tab?: PrDetailTab) => void;
  openMeta: (meta: PinnedPr, returnItemId?: string) => void;
  openThreadOn: (card: InsightPrRef & { id: string }, threadId: number) => void;
  /** Land on ONE comment: a comment on a line of code → Changes at its thread; a conversation
   *  comment or review body → Overview, scrolled to it. */
  openComment: (card: PrCardRef & { id: string }, comment: MyTurnCommentRef) => void;
  openReview: (card: PrCardRef) => void;
  /** A red build on the reader's PR: its CI check (AI Review tab, with "Fix with AI") when AI is on,
   *  else the PR's Overview. */
  openCi: (meta: PinnedPr, returnItemId?: string) => void;
  openFix: (meta: PinnedPr) => void;
  claudeOn: boolean;
  claudeStates: Map<number, ClaudeReviewPrState>;
  // The CI review's states (its own run), from ONE batched request for the board.
  ciStates: Map<number, CiReviewState>;
  /** The inbox's optimistic row actions (`e`, `a` and the panel's buttons). */
  dismiss: (card: InsightCard) => void;
  approve: (card: InsightCard) => void;
  approveOk: (card: InsightCard) => boolean;
  /** The reason a row's last action failed, shown on the row and at the top of its panel. */
  rowError: (id: string) => string | null;
  /** A red default branch: Open pull requests, the Default branches strip open on that repo. */
  openTrunk: (repoId: number) => void;
}

/** A card's trunk (red build) view, when it is one — the ci_failing card. */
function trunkOf(card: InsightCard): CiFailingCard | null {
  return card.kind === 'ci_failing' ? card : null;
}

/**
 * GO TO THE ITEM: what the panel's Open, Enter on an open panel, Shift+Enter and a double-click on the
 * row all do — ONE mapping (`pendingCardEvent`) turned into ONE action. `undefined` = nothing to go
 * to (a reviewer's load): the panel is the destination. Reads only the card; fetches nothing.
 */
export function pendingActivation(
  card: InsightCard,
  board: Pick<PendingBoardApi, 'usersById' | 'openPr' | 'openMeta' | 'openCi' | 'openThreadOn' | 'openComment' | 'openReview' | 'openTrunk'>,
): { label: string; run: () => void } | undefined {
  const event = pendingCardEvent(card);
  const label = pendingDestinationLabel(event);
  if (label == null) return undefined;
  const prRef: (PrCardRef & InsightPrRef & { id: string }) | null =
    'inMergeQueue' in card ? (card as PrCardRef & InsightPrRef & { id: string }) : null;
  const trunk = trunkOf(card);
  const landing = trunk != null ? landingPrMeta(trunk, board.usersById) : null;
  const run = ((): (() => void) | undefined => {
    switch (event.kind) {
      case 'thread':
        return prRef != null ? () => board.openThreadOn(prRef, event.threadId) : undefined;
      case 'comment':
        return prRef != null ? () => board.openComment(prRef, event.comment) : undefined;
      case 'pr':
        return prRef != null ? () => board.openPr(prRef, event.tab) : undefined;
      case 'landing_pr':
        return landing != null ? () => board.openCi(landing, card.id) : undefined;
      case 'trunk':
        return () => board.openTrunk(event.repoId);
      case 'external': {
        // No page here: the failing jobs (the checks page) when the URL has one, else the commit.
        const href =
          trunk != null ? (checksPageHref(trunk.githubUrl) ?? safeExternalUrl(trunk.githubUrl) ?? null) : null;
        return href != null
          ? () => {
              window.open(href, '_blank', 'noopener,noreferrer');
            }
          : landing != null
            ? () => board.openMeta(landing, card.id)
            : undefined;
      }
      default:
        return undefined;
    }
  })();
  return run != null ? { label, run } : undefined;
}

/** "·" between action-line and fact-line items. */
function joinWithSeps(items: ReactNode[]): ReactNode[] {
  const shown = items.filter((p) => p != null && p !== false && p !== '');
  return shown.flatMap((p, i) => (i === 0 ? [<Fragment key={i}>{p}</Fragment>] : [<CardSep key={`s${i}`} />, <Fragment key={i}>{p}</Fragment>]));
}

/** Line 2: what to do, and where. */
function ActionLine({
  card,
  line,
  pr,
  external,
}: {
  card: InsightCard;
  line: PendingActionLine;
  pr: { title: string; ref: string; open: () => void } | null;
  external?: { href: string | null; title: string };
}): JSX.Element {
  const items: ReactNode[] = [];
  if (line.label != null) items.push(<span className="text-ui-mute">{line.label}</span>);
  if (line.verb != null) {
    items.push(<span className="font-medium text-ui-ink">{line.verb}</span>);
  }
  for (const w of line.where) {
    const href = w.href != null ? safeExternalUrl(w.href) : null;
    const text = w.mono ? <span className="break-all font-mono text-meta">{w.text}</span> : w.text;
    items.push(
      href != null ? (
        <a
          href={href}
          target="_blank"
          rel="noreferrer noopener"
          onClick={(e) => e.stopPropagation()}
          className="hit text-ui-ink underline decoration-dotted underline-offset-2 hover:decoration-solid"
          title="Open the commit on GitHub"
        >
          {text}
        </a>
      ) : (
        <span>{text}</span>
      ),
    );
  }
  if (pr != null && line.showTitle) {
    items.push(
      <span className="inline-flex min-w-0 max-w-full items-baseline gap-1">
        {line.titleOn && <span className="shrink-0">on</span>}
        <button
          type="button"
          onClick={pr.open}
          className="hit min-w-0 truncate rounded-ui text-left text-ui-ink underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent"
          title={`${pr.title} — open the PR`}
        >
          {pr.title}
        </button>
      </span>,
    );
    items.push(<span className="font-mono text-meta text-ui-mute">{pr.ref}</span>);
  }
  if (line.by != null) items.push(<span>by {line.by}</span>);
  for (const a of line.after) items.push(<span>{a.text}</span>);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-body text-ui-mute">
      {joinWithSeps(items)}
      <span className="inline-flex items-center gap-1">
        {external != null && <ExternalCardLink href={external.href} title={external.title} />}
        {/* WHY IS THIS CARD HERE — renders nothing outside the Pending board. */}
        <CardPlacementInfo card={card} />
      </span>
    </div>
  );
}

/** Line 5: the ONE fact line, chosen by the card's job. Nothing here fetches; the reach and size
 *  verdicts come from the card's own signals through the one resolver each. */
function FactLine({
  card,
  plan,
  merging,
  checksListed = false,
}: {
  card: InsightPrRef & InsightCard;
  plan: PendingFactPlan;
  /** The card's merge row states the queue (its heading does) — no queue word here. */
  merging: boolean;
  /** The heading and the red names line already list the failing checks: the CI label alone. */
  checksListed?: boolean;
}): JSX.Element | null {
  const blastConfig = useBlastConfig();
  const threshold = useLargePrThreshold();
  if (plan === 'none') return null;
  const items: ReactNode[] = [];
  if (card.ciStatus != null) items.push(<CiStatusWithChecks pr={card} withNames={!checksListed} />);
  const queue = !merging ? queueFact(card) : null;
  if (queue != null) items.push(<span>{queue}</span>);
  if (factShowsStanding(card)) {
    const lead = pendingReviewLead(card);
    if (lead != null) {
      const meta = lead.standing != null ? REVIEW_STATE_META[lead.standing] : null;
      const Mark = meta?.icon ?? null;
      // "Nobody was asked to review this" already says nobody has reviewed it.
      if (!(factDropsNoReviews(card) && lead.ours === 'No reviews yet')) {
        items.push(
          <span className={`inline-flex items-center gap-1 ${meta?.ink ?? ''}`}>
            {Mark != null && <Mark size={11} />}
            {lead.ours}
          </span>,
        );
      }
      // ⚠ "GitHub: no review required" is dropped — it is the ~90% case and says nothing to act on.
      if (lead.github != null && lead.github !== 'GitHub: no review required') {
        items.push(
          <span title="GitHub’s own review decision — what this repository’s rules say about the merge.">
            {lead.github}
          </span>,
        );
      }
    }
  }
  if (plan === 'review' || plan === 'merge') {
    if (blastRadius(card, blastConfig) != null) items.push(<BlastRadiusChip pr={card} wordOnly className="text-meta" />);
  }
  if (plan === 'review' || plan === 'merge') {
    if (largePrFlag(card, threshold) != null) items.push(<LargePrFlag pr={card} className="text-meta" />);
  }
  if (items.length === 0) return null;
  return (
    <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-meta text-ui-mute">
      {joinWithSeps(items)}
    </div>
  );
}

/** The opening comment of a thread nobody answered, attributed — plain text, clamped. */
function ThreadOpenerBlock({
  comment,
  name,
}: {
  comment: CardThreadComment;
  name: string | null;
}): JSX.Element {
  return (
    <div className="mt-1.5 border-l-2 border-ui-line pl-2">
      <div className="mb-0.5 text-meta text-ui-mute">
        {name ?? 'Someone'} · <span title={dateTime(comment.at)}>{relativeTime(comment.at)}</span>
      </div>
      <p className="line-clamp-3 text-meta text-ui-ink [overflow-wrap:anywhere]">
        {comment.text}
      </p>
    </div>
  );
}

/** The failing checks the heading did not already name — red mark, names, "and N more". */
function MoreFailingChecks({
  card,
  headingNamedFirst = true,
}: {
  card: { failingChecks?: readonly string[] | null; failingCheckTotal?: number | null };
  /** False where the heading names no check (a security card): every name goes here. */
  headingNamedFirst?: boolean;
}): JSX.Element | null {
  const rest = restOfFailingChecks(card, { headingNamedFirst });
  if (rest.names.length === 0 && rest.more === 0) return null;
  const FailedIcon = CHECK_STATE_META.failure.icon;
  return (
    <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-meta text-ui-danger">
      <span className="sr-only">Also failing: </span>
      {rest.names.map((n) => (
        <span key={n} className="inline-flex min-w-0 items-center gap-1">
          <FailedIcon size={12} className="shrink-0" />
          <span className="min-w-0 truncate" title={n}>
            {n}
          </span>
        </span>
      ))}
      {rest.more > 0 && <span className="text-ui-mute">and {rest.more} more</span>}
    </div>
  );
}

/** The trunk card's lead: who landed the commit trunk is red at — and the caveat, inline. */
function LastLandedLine({
  card,
  board,
}: {
  card: CiFailingCard;
  board: PendingBoardApi;
}): JSX.Element | null {
  const line = lastLandedLine(card, board.ctx.nameOf);
  const meta = landingPrMeta(card, board.usersById);
  if (line == null || meta == null) return null;
  return (
    <p className="mt-1.5 min-w-0 text-meta text-ui-ink">
      Last landed:{' '}
      <button
        type="button"
        onClick={() => board.openMeta(meta, card.id)}
        className="hit text-left text-ui-ink underline-offset-2 hover:underline"
        title="Open this PR on its Overview tab"
      >
        {line.pr}
      </button>
      {line.by != null && <> by {line.by}</>}
      {line.mergedBy != null && <>, merged by {line.mergedBy}</>}
      {/* ⚠ THE HONEST CAVEAT. Trunk CI is non-monotone and nothing stored names the commit that
          turned it red, so landing it is never a claim of breaking it. */}
      <span className="text-ui-mute"> — not necessarily the cause</span>
    </p>
  );
}

/** The reviewer chips, for Details: humans named with their standing, bots collapsed. */
function ReviewerChipsRow({
  pr,
  usersById,
}: {
  pr: PrReviewFields;
  usersById: Map<number, User>;
}): JSX.Element | null {
  const chips = pendingReviewerChips(pr);
  const showMore = !chips.complete && chips.moreCount > 0;
  if (chips.humans.length === 0 && chips.bots == null && !showMore) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-meta">
      {chips.humans.map((r) => (
        <ReviewerChip key={r.userId} reviewer={r} usersById={usersById} />
      ))}
      {chips.bots != null && (
        <span
          className={`inline-flex items-center gap-1 rounded-ui px-1.5 py-0.5 font-medium ${
            REVIEW_STATE_META[chips.bots.standing].cls
          }`}
          title={chips.bots.title}
        >
          <BotIcon size={11} />
          {chips.bots.label}
        </span>
      )}
      {showMore && (
        <span
          className="text-ui-mute"
          title={`${chips.total} reviewers have a standing on this pull request. The other ${chips.moreCount} are past the cap, or have no GitHub account left to name.`}
        >
          {chips.humans.length > 0 || chips.bots != null
            ? `+${chips.moreCount} more`
            : `${chips.moreCount} reviewer${chips.moreCount === 1 ? '' : 's'}`}
        </span>
      )}
    </div>
  );
}

/**
 * DETAILS for a PR card — everything the first glance leaves out. Rendered ONLY while open, so the
 * one part that fetches (the thread's conversation) fetches on the CLICK, never on mount.
 */
function PrDetails({
  card,
  plan,
  board,
  threadId,
}: {
  card: InsightPrRef & InsightCard;
  plan: PendingFactPlan;
  board: PendingBoardApi;
  threadId: number | null;
}): JSX.Element {
  const age = openedAgeLabel(card.openedAt);
  const lead = pendingReviewLead(card);
  // The standing goes here only where the fact line did not say it.
  const standingHere = lead != null && (plan === 'none' || !factShowsStanding(card));
  const leadMeta = lead?.standing != null ? REVIEW_STATE_META[lead.standing] : null;
  const LeadMark = leadMeta?.icon ?? null;
  return (
    <div
      className="mt-2 space-y-1.5 rounded-ui bg-ui-raise p-2"
      data-noactivate
    >
      {standingHere && lead != null && (
        <div className={`inline-flex items-center gap-1 text-meta font-medium ${leadMeta?.ink ?? 'text-ui-mute'}`}>
          {LeadMark != null && <LeadMark size={11} />}
          {lead.ours}
          {lead.github != null && lead.github !== 'GitHub: no review required' && (
            <span className="ml-1 font-normal text-ui-mute">{lead.github}</span>
          )}
        </div>
      )}
      <ReviewerChipsRow pr={card} usersById={board.usersById} />
      <PrCardMeta
        parts={[
          <PrByline pr={{ authorId: card.authorId, automation: card.automation }} usersById={board.usersById} repoId={card.repoId} />,
          age != null ? <span title={`Opened ${dateTime(card.openedAt)}`}>{age}</span> : null,
          <span>{filesLabel(card.changedFiles)}</span>,
        ]}
        trailing={
          <>
            <LineDelta additions={card.additions} deletions={card.deletions} />
            {plan !== 'review' && plan !== 'merge' && <LargePrFlag pr={card} />}
            {/* The reach PHRASE — the fact line carries only the word. */}
            <BlastRadiusChip pr={card} />
          </>
        }
      />
      {board.claudeOn && (
        <ClaudeReviewExtras state={board.claudeStates.get(card.prId)} ciState={board.ciStates.get(card.prId)} />
      )}
      {threadId != null && <InsightThreadById threadId={threadId} card={card} />}
    </div>
  );
}

/** A thread rendered in full (code anchor, replies, inline Reply + Resolve) — fetched on demand. */
function InsightThreadById({
  threadId,
  card,
}: {
  threadId: number;
  card: Pick<InsightPrRef, 'repoFullName' | 'prNumber' | 'repoId'>;
}): JSX.Element {
  const { data: thread, isLoading } = useThread(threadId);
  const { data: users } = useUsers();
  const usersById = useMemo(() => indexUsers(users), [users]);
  const prUrl = `https://github.com/${card.repoFullName}/pull/${card.prNumber}`;
  if (isLoading) return <div className="px-1 py-1 text-meta text-ui-mute">Loading conversation…</div>;
  if (!thread)
    return <div className="px-1 py-1 text-meta text-ui-mute">Couldn’t load this conversation.</div>;
  return <ThreadCard thread={thread} usersById={usersById} prUrl={prUrl} repoId={card.repoId} />;
}

/** The merge row's queue line for the heading — the SAME newer-wins answer the row reads
 *  (`useMergeRowQueued`), or undefined for a card with no merge row (its own synced field then
 *  decides). Unconditional hooks: a card with no row reads a disabled, empty cache key. */
function useMergeRowQueueLine(card: MergeRowCard | null): string | null | undefined {
  const workspaceId = useFilters((s) => s.workspaceId);
  const cardsAt = useQueryDataUpdatedAt(['attention-cards', workspaceKey(workspaceId)]);
  const { data: cachedOptions, dataUpdatedAt: optionsAt } = useMergeOptions(card?.prId ?? 0, false);
  if (card == null) return undefined;
  const status = mergeQueueStatus(
    { inMergeQueue: card.inMergeQueue, mergeQueueEntryState: card.mergeQueueEntryState, observedAt: cardsAt },
    { info: cachedOptions?.mergeQueue, observedAt: optionsAt },
    { withPosition: false },
  );
  return status?.line ?? null;
}

/** Is this card one of the review-group jobs, where "Review with Claude" is worth offering? */
function offersClaudeStart(card: InsightCard): boolean {
  if (card.kind === 'stalled_review' || card.kind === 'reviewer_routing') return true;
  return (
    card.kind === 'my_turn' &&
    (card.reason === 'review_request' || card.reason === 'pushed_since' || card.reason === 'watched_repo_pr')
  );
}

/** One Pending card, layout B. */
function PendingCard({
  card,
  board,
  onClose,
}: {
  card: InsightCard;
  board: PendingBoardApi;
  onClose: () => void;
}): JSX.Element {
  const titleId = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const rowCard = mergeRowCardOf(card);
  const queueLine = useMergeRowQueueLine(rowCard);
  const ctx: HeadingContext = { ...board.ctx, ...(queueLine !== undefined ? { queueLine } : {}) };
  const heading = pendingHeading(card, ctx);
  const line = pendingActionLine(card, ctx);
  const plan = pendingFactPlan(card);
  const ageText = heading.at != null ? compactAge(heading.at, ctx.now) : null;
  const age = ageText != null ? (heading.atPrefix != null ? `${heading.atPrefix} ${ageText}` : ageText) : null;

  // The PR the card is about (null for a repository or a person).
  const prRef: (PrCardRef & InsightPrRef & { id: string }) | null =
    'inMergeQueue' in card ? (card as PrCardRef & InsightPrRef & { id: string }) : null;
  const trunk: CiFailingCard | null = trunkOf(card);
  const landing = trunk != null ? landingPrMeta(trunk, board.usersById) : null;
  // A red build on YOUR PR is a PR card even though it carries no `InsightPrRef`: its own fields
  // name the PR, so the action line still says which one ("Fix the build · on <title> · repo#N").
  const prLabel = pendingCardPrLabel(card, ctx.sharedOwner);
  const prOpen =
    prRef != null
      ? () => board.openPr(prRef, 'overview')
      : trunk?.arm === 'your_pr' && landing != null
        ? () => board.openMeta(landing, card.id)
        : null;
  const prLine = prLabel != null && prOpen != null ? { ...prLabel, open: prOpen } : null;

  // ── what a whole-card click opens: the EVENT ──
  const externalHref = trunk != null ? safeExternalUrl(trunk.githubUrl) : null;
  const activation = pendingActivation(card, board);
  const activate = activation?.run;

  // ── the event's own content, and the action row ──
  const content: ReactNode[] = [];
  const buttons: ReactNode[] = [];
  const primary = (label: string, onClick: (() => void) | undefined): void => {
    if (onClick == null) return;
    buttons.push(
      <button
        key="primary"
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        className={CARD_PRIMARY_BUTTON}
      >
        {label}
      </button>,
    );
  };
  // The primary as a link out — a red build's checks page, where the failing jobs are.
  const primaryLink = (label: string, href: string): void => {
    buttons.push(
      <a
        key="primary"
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        onClick={(e) => e.stopPropagation()}
        className={CARD_PRIMARY_BUTTON}
      >
        {label}
        <ExternalLinkIcon size={11} />
      </a>,
    );
  };
  const resolveButton = (threadId: number | null | undefined): void => {
    if (threadId == null || prRef == null) return;
    buttons.push(<ResolveThreadButton key="resolve" prId={prRef.prId} threadId={threadId} />);
  };
  const nameOf = board.ctx.nameOf;
  const replyByline = (reply: MyTurnReply): ReactNode => (
    <>
      {nameOf(reply.authorId) ?? 'Someone'} · <span title={dateTime(reply.at)}>{relativeTime(reply.at)}</span>
    </>
  );

  switch (card.kind) {
    case 'my_turn': {
      const threadOpen =
        card.threadId != null ? () => board.openThreadOn(card, card.threadId as number) : undefined;
      // A mention / comment-after-yours card that names its comment lands ON it (a comment on a
      // line → Changes; a PR comment or review body → Activity); without one, the Activity tab.
      const commentOpen =
        card.comment != null ? () => board.openComment(card, card.comment as MyTurnCommentRef) : undefined;
      if (card.reply != null && replyBlockShown(heading, card.reply)) {
        content.push(
          <MyTurnReplyBody
            key="reply"
            reply={card.reply}
            byline={replyByline(card.reply)}
            openLabel={card.threadId != null ? 'Open thread' : commentOpen != null ? 'Open comment' : 'Open PR'}
            onOpen={threadOpen ?? commentOpen ?? (() => board.openPr(card, 'activity'))}
          />,
        );
      }
      if (card.reason === 'pushed_since' && card.ball != null) {
        content.push(
          <PushedSinceCommits
            key="commits"
            ball={card.ball}
            prId={card.prId}
            prUrl={card.githubUrl}
            usersById={board.usersById}
          />,
        );
      }
      if (card.reason === 'own_thread' && card.own?.kind === 'thread' && card.own.stillOpen?.reason) {
        // Why a Limn holds it open (docs/CLAUDE-REVIEW.md § Still-open points), in its own words.
        content.push(
          <p key="still-open" className="m-0 text-meta text-ui-ink" data-testid="pending-still-open-reason">
            {card.own.stillOpen.reason}
          </p>,
        );
      }
      if (card.reason === 'own_thread' && card.firstComment != null) {
        content.push(
          <ThreadOpenerBlock key="opener" comment={card.firstComment} name={nameOf(card.firstComment.authorId)} />,
        );
      }
      if (card.reason === 'own_ci_red') content.push(<MoreFailingChecks key="ci" card={card} />);
      if (card.reason === 'own_ci_red' && card.ciFlaky != null) {
        content.push(<PendingFlakyLine key="flaky" flaky={card.ciFlaky} />);
      }
      switch (card.reason) {
        case 'thread':
          primary(isLikelyAddressed(card) ? 'Open thread' : 'Reply', threadOpen);
          resolveButton(card.threadId);
          break;
        case 'thread_reply':
        case 'own_thread':
          primary('Reply', threadOpen);
          resolveButton(card.threadId);
          break;
        case 'comment_reply':
          primary('Answer', commentOpen ?? (() => board.openPr(card, 'activity')));
          break;
        case 'mention':
          primary('Read it', commentOpen ?? (() => board.openPr(card, 'activity')));
          break;
        case 'review_request':
          if (card.overReviewTarget != null) {
            content.push(<ReviewTargetNote key="target" over={card.overReviewTarget} />);
          }
          primary('Start review', () => board.openPr(card, 'changes'));
          break;
        case 'pushed_since':
          primary('See the commits', () => board.openPr(card, 'activity'));
          break;
        case 'own_ci_red': {
          const checks = checksPageHref(card.githubUrl);
          if (checks != null) primaryLink('Open checks', checks);
          else primary('Open PR', () => board.openPr(card, 'overview'));
          // Every failing check is flaky and the reader can push: one click re-runs them. HIDDEN
          // otherwise (PendingFlaky.tsx).
          if (flakyRerunOffered(card.ciFlaky)) {
            buttons.push(<PendingFlakyRerun key="flaky-rerun" prId={card.prId} className={CARD_SECONDARY_BUTTON} />);
          }
          break;
        }
        case 'own_ready':
          if (card.own?.kind === 'ready') {
            buttons.push(<PendingMergeActions key="merge" card={asForwardCard(card, card.own)} />);
          }
          break;
        case 'own_conflicts':
          if (card.own?.kind === 'conflicts') {
            buttons.push(<PendingConflictActions key="resolve" card={asConflictsCard(card, card.own)} />);
          }
          break;
        case 'pr_approved':
          primary('Open to merge', () => board.openPr(card, 'overview'));
          break;
        default:
          primary('Open PR', () => board.openPr(card, 'overview'));
      }
      break;
    }
    case 'ci_failing':
      break;
    case 'stalled_review':
      if (card.overReviewTarget != null) {
        content.push(<ReviewTargetNote key="target" over={card.overReviewTarget} />);
      }
      primary('Open PR', () => board.openPr(card, 'overview'));
      break;
    case 'waiting_on_others':
      // READ-ONLY: who has it and for how long, Nudge / Ask someone else past the target. Nothing
      // here fetches until the reader presses one of them.
      if (card.overReviewTarget != null) {
        content.push(<ReviewTargetNote key="target" over={card.overReviewTarget} />);
      }
      content.push(
        <ReviewWaitList
          key="waits"
          prId={card.prId}
          waits={card.holders}
          targetHours={card.targetHours}
          viewerCanRequest={card.viewerCanPush}
          nameOf={nameOf}
        />,
      );
      primary('Open PR', () => board.openPr(card, 'overview'));
      break;
    case 'reviewer_routing':
      content.push(<RoutingReviewers key="routing" card={card} usersById={board.usersById} />);
      primary('Open PR', () => board.openPr(card, 'overview'));
      break;
    case 'untouched_thread':
      if (card.firstComment != null) {
        content.push(
          <ThreadOpenerBlock key="opener" comment={card.firstComment} name={nameOf(card.firstComment.authorId)} />,
        );
      }
      primary('Reply', () => board.openThreadOn(card, card.threadId));
      resolveButton(card.threadId);
      break;
    case 'merge':
    case 'update_branch':
      // ⚠ ONLY THE FORWARD KINDS (and your own ready PR above) get a merge row. Nothing in it
      // fetches on mount — see `PendingMergeActions`.
      buttons.push(<PendingMergeActions key="merge" card={card} />);
      break;
    case 'conflicts':
      buttons.push(<PendingConflictActions key="resolve" card={card} />);
      break;
    case 'security':
    case 'dependency_bump':
      if (card.kind === 'security') {
        content.push(
          <SecurityDetail
            key="security"
            card={card}
            usersById={board.usersById}
            onOpenThread={(threadId) => board.openThreadOn(card, threadId)}
          />,
        );
      }
      if (card.depState === 'ci_red') {
        // A security heading names no check, so every name goes here; a bump's heading names one.
        content.push(<MoreFailingChecks key="ci" card={card} headingNamedFirst={card.kind !== 'security'} />);
      }
      if (card.kind === 'security' && !card.dependencyUpdate) {
        primary('Open PR', () => board.openPr(card, 'overview'));
      } else {
        // The verb's own button where the merge row has none to give: "Review it" opens the
        // changes; a red, blocked or unknown bump opens the PR. Merge when ready stays beside it.
        if (card.depState === 'needs_review') primary('Start review', () => board.openPr(card, 'changes'));
        else if (card.depState === 'ci_red') {
          const checks = checksPageHref(card.githubUrl);
          if (checks != null) primaryLink('Open checks', checks);
          else primary('Open PR', () => board.openPr(card, 'overview'));
        } else if (card.depState === 'blocked' || card.depState === 'unknown' || card.depState == null) {
          primary('Open PR', () => board.openPr(card, 'overview'));
        }
        buttons.push(<DependencyActions key="deps" card={card} />);
      }
      break;
    case 'reviewer_load':
      if (card.pendingPrs.length > 0) {
        content.push(
          <ul key="prs" className="space-y-0.5">
            {card.pendingPrs.map((p) => (
              <li key={p.prId} className="truncate text-body">
                <button
                  type="button"
                  onClick={() =>
                    board.openMeta(
                      {
                        id: p.prId,
                        number: p.prNumber,
                        title: p.prTitle,
                        repoFullName: p.repoFullName,
                        authorLogin: null,
                        authorDisplayName: null,
                        authorAvatarUrl: null,
                      },
                      card.id,
                    )
                  }
                  className="max-w-full truncate py-0.5 text-left text-ui-ink hover:underline touch:min-h-10"
                >
                  {p.prTitle}{' '}
                  <span className="font-mono text-meta text-ui-mute">
                    {repoRef(p.repoFullName, p.prNumber, ctx.sharedOwner)}
                  </span>
                </button>
              </li>
            ))}
          </ul>,
        );
      }
      break;
    default:
      break;
  }

  // A red build: the rest of the failing checks, the landing PR, and its two buttons.
  if (trunk != null) {
    content.push(<MoreFailingChecks key="ci" card={trunk} />);
    if (trunk.arm === 'trunk') {
      content.push(<LastLandedLine key="landed" card={trunk} board={board} />);
      // The commit's CHECKS page — the "at <sha>" link on the action line is the commit itself.
      const checks = checksPageHref(trunk.githubUrl);
      if (checks != null) primaryLink('Open checks', checks);
      else if (externalHref != null) primaryLink('Open the commit', externalHref);
      if (landing != null && trunk.prNumber != null) {
        buttons.push(
          <button
            key="landing"
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              board.openMeta(landing, card.id);
            }}
            className={CARD_SECONDARY_BUTTON}
          >
            Open #{trunk.prNumber}
          </button>,
        );
      }
    } else if (landing != null) {
      const checks = checksPageHref(trunk.githubUrl);
      if (checks != null) primaryLink('Open checks', checks);
      else primary('Open PR', () => board.openMeta(landing, card.id));
      // FLAKY CHECKS (PendingFlaky.tsx): the line whenever one is; the re-run only when EVERY failing
      // check is flaky and the reader can push — hidden, never disabled. The other actions stay.
      if (trunk.ciFlaky != null) content.push(<PendingFlakyLine key="flaky" flaky={trunk.ciFlaky} />);
      if (trunk.prId != null && flakyRerunOffered(trunk.ciFlaky)) {
        buttons.push(<PendingFlakyRerun key="flaky-rerun" prId={trunk.prId} className={CARD_SECONDARY_BUTTON} />);
      }
      // ⚠ AGENTIC, SO GATED ON `me.ai` (`board.claudeOn`) like every other Claude control: in cloud
      // or with LIMN_AI_DISABLED the AI Fix routes do not exist.
      if (board.claudeOn) {
        buttons.push(
          <button
            key="fix"
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              board.openFix(landing);
            }}
            className={PENDING_AI_BUTTON}
          >
            AI Fix
          </button>,
        );
      }
    }
  }

  // Claude: one line, its buttons in the row. Only on a PR card, only where agentic AI runs.
  const claudeState = prRef != null ? board.claudeStates.get(prRef.prId) : undefined;
  const isCiCard = card.kind === 'my_turn' && card.reason === 'own_ci_red';
  const claudeLine =
    board.claudeOn && prRef != null ? (
      <ClaudeReviewLine
        prId={prRef.prId}
        state={claudeState}
        ci={isCiCard}
        ciState={board.ciStates.get(prRef.prId)}
        onOpenReview={() => board.openReview(prRef)}
      />
    ) : null;
  if (board.claudeOn && prRef != null) {
    const claudeButtons = (
      <ClaudeReviewActions
        key="claude"
        prId={prRef.prId}
        state={claudeState}
        onOpenReview={() => board.openReview(prRef)}
        onOpenFix={() => board.openFix(metaFor(prRef, board.usersById))}
        offerStart={offersClaudeStart(card)}
        offerFix={isCiCard}
        withOpen
        buttonClass={CARD_SECONDARY_BUTTON}
      />
    );
    buttons.push(claudeButtons);
  }

  const hasDetails = prRef != null;
  const threadIdForDetails =
    card.kind === 'untouched_thread'
      ? card.threadId
      : card.kind === 'my_turn'
        ? card.threadId
        : null;

  const tone = pendingRowTone(card);
  const dismissable = dismissTargetOf(card) != null;
  const canApprove = board.approveOk(card);
  const rowError = board.rowError(card.id);
  // A PR card is titled by its PR; a card about a repository or a person by what it is
  // ("Trunk red", "Review load") — its heading says the rest.
  const titleText = prLine?.title ?? (card.kind === 'my_turn' ? myTurnReasonLabel(card) : cardKindLabel(card));
  const subtitleRef =
    prLine?.ref ?? ('repoFullName' in card && typeof card.repoFullName === 'string' ? card.repoFullName : null);
  const external =
    trunk != null
      ? trunk.arm === 'trunk'
        ? undefined
        : { href: trunk.githubUrl, title: 'Open the PR on GitHub' }
      : prRef != null
        ? { href: prRef.githubUrl, title: 'Open on GitHub' }
        : undefined;

  return (
    <SidePanel
      open
      onClose={onClose}
      title={titleText}
      subtitle={subtitleRef}
      testId="pending-panel"
      headerActions={
        activation != null ? (
          // Pointer: the arrow up here. Touch (a double-tap is unreliable): the labelled button that
          // leads the footer below — the same action.
          <IconButton
            label={activation.label}
            title={`${activation.label} (⇧↵)`}
            aria-keyshortcuts="Shift+Enter"
            icon={<ArrowIcon dir="right" size={14} />}
            size="sm"
            onClick={activation.run}
            className="touch:hidden"
          />
        ) : undefined
      }
      footer={
        <>
          {activation != null && (
            <Button
              variant={buttons.length === 0 ? 'primary' : 'secondary'}
              icon={<ArrowIcon dir="right" size={12} />}
              onClick={activation.run}
              className="hidden touch:inline-flex"
              data-testid="pending-go"
            >
              {activation.label}
            </Button>
          )}
          {buttons}
          {canApprove && (
            <Button
              kbd="A"
              onClick={() => board.approve(card)}
              title="Approve this pull request on GitHub — Undo stops it for a few seconds"
            >
              Approve
            </Button>
          )}
          {dismissable && (
            <Button
              variant="ghost"
              kbd="E"
              onClick={() => board.dismiss(card)}
              title="Take this off My turn until something new happens on it"
            >
              Dismiss
            </Button>
          )}
        </>
      }
    >
      <article aria-labelledby={titleId} data-card-id={card.id} className="space-y-3">
        {rowError != null && (
          <p role="alert" className="text-body text-ui-danger">
            {rowError}
          </p>
        )}
        <h3
          id={titleId}
          className="flex min-w-0 items-start gap-2 break-words text-body font-medium text-ui-ink [overflow-wrap:anywhere]"
        >
          <span
            className={`mt-0.5 flex shrink-0 ${PENDING_ROW_TONE_CLASS[tone]}`}
            title={PENDING_ROW_TONE_WORD[tone] || undefined}
          >
            <PendingCardIcon card={card} size={14} />
          </span>
          <span className="min-w-0">
            {heading.lead}
            {heading.quote != null && heading.quote.text !== '' && (
              <>
                {': '}
                <span className="font-normal text-ui-mute">“{heading.quote.text}”</span>
              </>
            )}
            {age != null && (
              <span
                className="whitespace-nowrap text-meta font-normal text-ui-faint"
                title={heading.at != null ? dateTime(heading.at) : undefined}
              >
                {' · '}
                {age}
              </span>
            )}
          </span>
        </h3>
        <ActionLine card={card} line={line} pr={prLine} external={external} />
        {content}
        {prRef != null && (
          <FactLine
            card={prRef as InsightPrRef & InsightCard}
            plan={plan}
            merging={rowCard != null}
            checksListed={
              (card.kind === 'security' || card.kind === 'dependency_bump') && card.depState === 'ci_red'
            }
          />
        )}
        {/* PR CHIPS — "2 of 3 in stack", "Criteria 3/4" (PrChips.tsx); ride the card, never fetched. */}
        {prRef != null && <PrChips pr={prRef as InsightPrRef} />}
        {claudeLine}
        {hasDetails && (
          <div>
            <button
              type="button"
              onClick={() => setDetailsOpen((v) => !v)}
              aria-expanded={detailsOpen}
              className={`-ml-2 ${CARD_QUIET_BUTTON}`}
            >
              Details
              <ChevronIcon dir={detailsOpen ? 'down' : 'right'} size={10} />
            </button>
            {/* Click only: the thread's conversation and the PR summary FETCH on expand, so a panel
                opened by a selection still asks for nothing. */}
            {detailsOpen && prRef != null && (
              <PrDetails
                card={prRef as InsightPrRef & InsightCard}
                plan={plan}
                board={board}
                threadId={threadIdForDetails}
              />
            )}
          </div>
        )}
      </article>
    </SidePanel>
  );
}

// ── THE INBOX ────────────────────────────────────────────────────────────────────────────────
//
// One line per item (`pendingRow.ts`), keyboard first (`useListKeyboard`): j/k move, Enter opens
// the side panel (and, with it open, the event), `a` approves a review asked of you, `m` merges
// what `mergeVerdict` says can land, `e` dismisses from My turn, `z` undoes, `o` opens GitHub. The
// side panel renders the FULL card (every heading, line, button and Details the card carried).
//
// ⚠ NOTHING FETCHES ON SELECTION OR ON OPEN. The panel's reads are the board's batched states and
// cache selectors; the thread, the PR summary and the merge options still wait for their clicks.
// `m` buys the live merge options when the deferred merge FIRES (a press, then the Undo window).
//
// ⚠ ONE LIST, ONE MOUNT — the Back-flash token (`activityFlashItemId`) is claimed once.

const LIST_ID = 'pending-list';
/** The optimistic-removal scope: card ids are unique across the board, so one scope serves every tab. */
export const PENDING_UNDO_SCOPE = 'pending';

/** A request from outside the list (the command palette) to select a card and open its panel. */
export interface PendingFocusRequest {
  id: string;
  /** Bumped per request, so asking for the same card twice still lands. */
  n: number;
}

function errorText(err: unknown, lead: string): string {
  const msg = err instanceof Error ? err.message : null;
  return msg != null && msg !== '' ? `${lead} ${msg}` : lead;
}

/**
 * WHAT THE ROW MENU READS OF A PENDING ROW (OpenPrsRowMenu.tsx), or null when the row is not about
 * one pull request (a reviewer's load, a red default branch). Pure: the card's synced fields only —
 * NOTHING ON THE BOARD MAY FETCH ON MOUNT; the menu's one live read happens when it opens.
 *
 * Merge follows the board's own gate (`pendingMergeGate`, the `m` key's): offered only where the
 * card's merge row would offer it. Write access is the response's `writableRepoIds`, or the card's
 * own `viewerCanPush` where it carries one.
 */
export function pendingMenuPr(card: InsightCard): {
  pr: RowMenuPr;
  ref: PrCardRef & InsightPrRef & { id: string };
  queued: boolean;
  canMerge: boolean;
  writable: (writableRepoIds: ReadonlySet<number>) => boolean;
} | null {
  if (!('inMergeQueue' in card)) return null;
  const ref = card as PrCardRef & InsightPrRef & { id: string };
  const rowCard = mergeRowCardOf(card);
  const gate = rowCard != null ? pendingMergeGate(rowCard) : null;
  const ownPush = 'viewerCanPush' in card && card.viewerCanPush === true;
  return {
    pr: { id: ref.prId, number: ref.prNumber, repoId: ref.repoId, title: ref.prTitle },
    ref,
    queued: ref.inMergeQueue === true,
    canMerge: gate != null && gate.show && gate.action === 'merge' && !gate.queued,
    writable: (set) => ownPush || set.has(ref.repoId),
  };
}

export function AttentionCards({
  cards,
  users,
  doNextCount,
  people,
  explain,
  before,
  after,
  focusRequest,
  sections,
  writableRepoIds,
}: {
  /** The list on screen, highest score first. Do next is its first `doNextCount` cards. */
  cards: InsightCard[];
  /** My turn's fixed groups (`myTurnSections`), painted as headings instead of Do next /
   *  Everything else. A `collapsible` group ("Older") is closed until the reader opens it. */
  sections?: MyTurnSection[];
  users: User[] | undefined;
  /** How many leading cards are Do next (0 = no split, e.g. a response predating scores). */
  doNextCount?: number;
  /** Review-load cards for the "who has reviews waiting" group, above the ranked rows. */
  people?: InsightCard[];
  /** The Pending board's placement data (every card's ⓘ). */
  explain?: Pick<
    PendingBoardInfo,
    'tab' | 'rules' | 'scores' | 'viewName' | 'total' | 'onOpenGuide'
  >;
  /** Inside the list's scroll box, above / below the rows (empty notes, Merge or arm all, the cap
   *  sentence, the Dismissed list). */
  before?: ReactNode;
  after?: ReactNode;
  focusRequest?: PendingFocusRequest | null;
  /** `AttentionCardsResponse.writableRepoIds` — the row menu's Merge and branch update show only
   *  in these repos. */
  writableRepoIds?: readonly number[];
}): JSX.Element {
  const qc = useQueryClient();
  const openPrDetailTab = usePinnedTabs((s) => s.openPrDetailTab);
  const selectThread = useFilters((s) => s.selectThread);
  const setPrDetailTab = useFilters((s) => s.setPrDetailTab);
  const usersById = useMemo(() => indexUsers(users), [users]);

  // ── the rows still shown (optimistic removals hidden), in board order ──
  const allRows = useMemo(() => [...(people ?? []), ...cards], [people, cards]);
  const { visible, isLeaving } = useOptimisticList(PENDING_UNDO_SCOPE, allRows, (c) => c.id);
  const split = doNextCount ?? 0;
  // "Older (N)" on My turn: closed until opened. A ⌘K request for a card inside it opens it (below).
  const [olderOpen, setOlderOpen] = useState(false);
  const groups = useMemo(() => {
    const peopleIds = new Set((people ?? []).map((c) => c.id));
    const doNextIds = new Set(cards.slice(0, split).map((c) => c.id));
    const peopleRows = visible.filter((c) => peopleIds.has(c.id));
    const ranked = visible.filter((c) => !peopleIds.has(c.id));
    const doNextRows = ranked.filter((c) => doNextIds.has(c.id));
    const restRows = ranked.filter((c) => !doNextIds.has(c.id));
    // My turn's headings, each holding the visible rows of its group (server order kept).
    const sectionRows = (sections ?? []).map((s) => {
      const ids = new Set(s.cardIds);
      return { ...s, rows: ranked.filter((c) => ids.has(c.id)), open: !s.collapsible || olderOpen };
    });
    // The flat order the keys walk — exactly the order painted below (a closed group's rows are
    // not painted, so the keys skip them).
    const flat =
      sections != null
        ? [...peopleRows, ...sectionRows.flatMap((s) => (s.open ? s.rows : []))]
        : [...peopleRows, ...doNextRows, ...restRows];
    return { peopleRows, ranked, doNextRows, restRows, sectionRows, flat };
  }, [visible, people, cards, split, sections, olderOpen]);
  const { peopleRows, ranked, doNextRows, restRows, sectionRows, flat } = groups;

  // ── selection: by id, falling back to the same slot when the selected row leaves ──
  // NOTHING is selected on arrival (index null): the board opens unhighlighted; a click, j/k or an
  // arrow picks the first row.
  const [sel, setSel] = useState<{ id: string | null; index: number | null }>({ id: null, index: null });
  const [panelOpen, setPanelOpen] = useState(false);
  const found = sel.id != null ? flat.findIndex((c) => c.id === sel.id) : -1;
  const selIndex =
    flat.length === 0 ? null : found >= 0 ? found : sel.index == null ? null : Math.min(sel.index, flat.length - 1);
  const selected = selIndex != null ? (flat[selIndex] ?? null) : null;
  const select = useCallback(
    (i: number): void => {
      const c = flat[i];
      if (c != null) setSel({ id: c.id, index: i });
    },
    [flat],
  );

  // Back-from-a-click flash — EXACT parity with the Feed (FeedView): a real browser Back pops a
  // URL that lands on Activity, and `applyUrlTab({ fromPop: true })` promotes the pending return
  // target into the one-shot activityFlashItemId (the returnItemId we stamped when opening the
  // PR = the card's id); on return the row is selected, scrolled into view and flashed.
  const flashTarget = usePinnedTabs((s) => s.activityFlashItemId);
  const clearFlash = usePinnedTabs((s) => s.clearActivityFlashItem);
  const [flashId, setFlashId] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const flatRef = useRef(flat);
  flatRef.current = flat;
  useEffect(() => {
    if (flashTarget == null) return;
    const id = flashTarget;
    const raf = requestAnimationFrame(() => {
      const i = flatRef.current.findIndex((c) => c.id === id);
      if (i >= 0) {
        setSel({ id, index: i });
        listRef.current
          ?.querySelector<HTMLElement>(`[data-row-index="${i}"]`)
          ?.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        setFlashId(id);
        window.setTimeout(() => setFlashId((c) => (c === id ? null : c)), 1800);
      }
      clearFlash();
    });
    return () => cancelAnimationFrame(raf);
  }, [flashTarget, clearFlash]);

  // A new tab starts with nothing selected (a kept index would land on an arbitrary row of the new list).
  const tabOnScreen = explain?.tab ?? null;
  const tabRef = useRef(tabOnScreen);
  useEffect(() => {
    if (tabRef.current === tabOnScreen) return;
    tabRef.current = tabOnScreen;
    setSel({ id: null, index: null });
  }, [tabOnScreen]);

  // The command palette asked for one card: select it and open its panel — opening "Older" first
  // when the card is inside it (the effect runs again once its rows are painted).
  useEffect(() => {
    if (focusRequest == null) return;
    if (!olderOpen && (sections ?? []).some((s) => s.collapsible && s.cardIds.includes(focusRequest.id))) {
      setOlderOpen(true);
      return;
    }
    const i = flatRef.current.findIndex((c) => c.id === focusRequest.id);
    if (i < 0) return;
    setSel({ id: focusRequest.id, index: i });
    setPanelOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest, flat.length]);

  // Nothing left to show → nothing to keep open.
  useEffect(() => {
    if (selected == null && panelOpen) setPanelOpen(false);
  }, [selected, panelOpen]);

  // ── the status line: a key that cannot act says why, briefly (never an error toast) ──
  const [status, setStatus] = useState<string | null>(null);
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = useCallback((msg: string): void => {
    setStatus(msg);
    if (statusTimer.current) clearTimeout(statusTimer.current);
    statusTimer.current = setTimeout(() => setStatus(null), 4000);
  }, []);
  useEffect(
    () => () => {
      if (statusTimer.current) clearTimeout(statusTimer.current);
    },
    [],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const setRowError = useCallback((id: string, msg: string | null): void => {
    setErrors((e) => {
      if (msg == null) {
        if (!(id in e)) return e;
        const rest = { ...e };
        delete rest[id];
        return rest;
      }
      return { ...e, [id]: msg };
    });
  }, []);

  // The PR title opens the PR on its Overview tab; the card's "open" opens "the event in
  // question" — the thread, the commits, the review, the failing job.
  const open = (meta: PinnedPr, returnItemId?: string): void =>
    openPrDetailTab(meta, { fromActivity: true, returnItemId });
  const openPr = (card: PrCardRef & { id: string }, tab: PrDetailTab = 'overview'): void => {
    open(metaFor(card, usersById), card.id);
    setPrDetailTab(card.prId, tab);
  };
  const openThreadOn = (card: InsightPrRef & { id: string }, threadId: number): void => {
    openPrDetailTab(metaFor(card, usersById), { fromActivity: true, returnItemId: card.id });
    selectThread(card.prId, threadId);
  };
  const openPrChangesAt = useFilters((s) => s.openPrChangesAt);
  const showPrComment = useFilters((s) => s.showPrComment);
  const openComment = (card: PrCardRef & { id: string }, comment: MyTurnCommentRef): void => {
    if (comment.kind === 'review_comment') {
      // PrDetail resolves the thread → Changes jump (and falls back to the Threads tab when the
      // file has left the diff).
      openPrChangesAt(metaFor(card, usersById), comment.path, {
        fromActivity: true,
        returnItemId: card.id,
        threadId: comment.threadId,
        line: comment.line,
      });
      return;
    }
    // A comment with no file (a PR comment, a review body) lives on the Activity tab.
    open(metaFor(card, usersById), card.id);
    setPrDetailTab(card.prId, 'activity');
    showPrComment(card.prId, comment.id, comment.kind === 'review' ? 'review' : 'comment');
  };

  // CLAUDE — ONLY where agentic AI runs (`me.ai.enabled`), and fed by ONE batched states request
  // for every PR card on the board, never one per card. Without it: no line and no request.
  const claudeOn = useAiCapabilities().enabled;
  const openClaudeReview = useFilters((s) => s.openClaudeReview);
  const openAiFix = useFilters((s) => s.openAiFix);
  const claudePrIds = useMemo(
    () => allRows.map(pendingCardPrId).filter((id): id is number => id != null),
    [allRows],
  );
  const { data: claudeData } = useClaudeReviewStates(claudePrIds, claudeOn);
  const claudeStates = useMemo(
    () => new Map((claudeData?.states ?? []).map((st) => [st.prId, st])),
    [claudeData],
  );
  const { data: ciData } = useCiReviewStates(claudePrIds, claudeOn);
  const ciStates = useMemo(() => new Map((ciData?.states ?? []).map((st) => [st.prId, st])), [ciData]);

  // Who the viewer is, for "Your PR" on a conflicts card — the App-root `['me']` cache, no fetch.
  const myLogin = useMe().data?.user?.login ?? null;
  const viewerId = useMemo(
    () => (myLogin == null ? null : ((users ?? []).find((u) => u.githubLogin === myLogin)?.id ?? null)),
    [users, myLogin],
  );
  // Drop the org from `repo#N` when every card on the board shares it.
  const sharedOwner = useMemo(
    () =>
      sharedRepoOwner(
        allRows.flatMap((c) =>
          'repoFullName' in c
            ? [c.repoFullName]
            : c.kind === 'reviewer_load'
              ? c.pendingPrs.map((p) => p.repoFullName)
              : [],
        ),
      ),
    [allRows],
  );
  const nameOf = useMemo<NameOf>(
    () => (id) => {
      if (id == null) return null;
      const u = usersById.get(id);
      return u == null ? null : u.displayName || u.githubLogin;
    },
    [usersById],
  );
  const ctx = useMemo(
    () => ({ nameOf, tab: explain?.tab ?? null, viewerId, sharedOwner }),
    [nameOf, explain?.tab, viewerId, sharedOwner],
  );
  // Armed auto-merge intents — a selector over the account-wide poll the app keeps warm.
  const { data: armedData } = useArmedMerges();
  const armedPrIds = useMemo(
    () => new Set((armedData?.requests ?? []).filter((r) => r.state === 'armed').map((r) => r.prId)),
    [armedData],
  );

  // ── the row actions ────────────────────────────────────────────────────────────────────────
  //
  // Each removes the row at once and offers Undo in the ONE header strip (`UndoToast`). After the
  // write's refetch the key is un-hidden: if the board still lists the card, the server says it is
  // still here, and the row comes back rather than vanishing for the session.
  const unhide = (key: string): void =>
    useUndoStore.setState((s) => ({
      removed: {
        ...s.removed,
        [PENDING_UNDO_SCOPE]: (s.removed[PENDING_UNDO_SCOPE] ?? []).filter((k) => k !== key),
      },
    }));
  const refOf = (c: InsightCard): string => {
    const label = pendingCardPrLabel(c, null);
    return label?.ref ?? ('repoFullName' in c && typeof c.repoFullName === 'string' ? c.repoFullName : c.id);
  };

  const dismiss = (card: InsightCard): void => {
    const d = dismissTargetOf(card);
    if (d == null) {
      say('Only My turn items can be dismissed. This one leaves when its work is done.');
      return;
    }
    setRowError(card.id, null);
    removeOptimistically({
      scope: PENDING_UNDO_SCOPE,
      key: card.id,
      label: 'Dismissed',
      summary: `${d.label} — until something new happens on it`,
      mode: 'immediate',
      tone: 'attention',
      ms: 10_000,
      commit: async () => {
        await dismissMyTurnNow(qc, d.target);
        unhide(card.id);
      },
      undo: () => restoreMyTurnNow(qc, d.target),
      onError: () => setRowError(card.id, 'Couldn’t dismiss it.'),
    });
  };

  const approveOk = (card: InsightCard): boolean => approveOffered(card, viewerId);
  const approve = (card: InsightCard): void => {
    if (!approveOk(card) || !('prId' in card) || typeof card.prId !== 'number') {
      say('Approve from the pull request — this item is not a review asked of you.');
      return;
    }
    const prId = card.prId;
    setRowError(card.id, null);
    removeOptimistically({
      scope: PENDING_UNDO_SCOPE,
      key: card.id,
      label: 'Approving',
      summary: `${refOf(card)} — Undo stops it`,
      mode: 'deferred',
      commit: async () => {
        await api.approvePr(prId);
        await invalidateAfterPrWrite(qc, prId);
        unhide(card.id);
      },
      onError: (err) => setRowError(card.id, errorText(err, 'Couldn’t approve it.')),
    });
  };

  const merge = (card: InsightCard): void => {
    const rowCard = mergeRowCardOf(card);
    const gate = rowCard != null ? pendingMergeGate(rowCard) : null;
    if (rowCard == null || gate == null || !gate.show) {
      say(
        pendingRowBlocks(card)
          ? `Can’t merge: ${(card.kind === 'my_turn' ? myTurnReasonLabel(card) : cardKindLabel(card)).toLowerCase()}.`
          : 'Nothing to merge here.',
      );
      return;
    }
    if (armedPrIds.has(rowCard.prId)) {
      say('Can’t merge from here: it is set to merge when ready.');
      return;
    }
    if (gate.queued) {
      say('Can’t merge: GitHub’s merge queue is landing it.');
      return;
    }
    if (gate.action !== 'merge') {
      say(
        gate.action === 'update_branch'
          ? 'Can’t merge: update the branch first.'
          : `Can’t merge: ${gate.verdict.label.toLowerCase()}.`,
      );
      return;
    }
    const prId = rowCard.prId;
    setRowError(card.id, null);
    removeOptimistically({
      scope: PENDING_UNDO_SCOPE,
      key: card.id,
      label: 'Merging',
      summary: `${refOf(card)} — Undo stops it`,
      mode: 'deferred',
      tone: 'merge',
      commit: async () => {
        // The live answer, bought only now (the press and its Undo window): the repo's default
        // method, and whether a merge queue owns landing here (then the panel's button enqueues).
        const opts = await qc.fetchQuery({
          queryKey: ['merge-options', prId],
          queryFn: () => api.mergeOptions(prId),
          staleTime: 0,
        });
        if (opts.mergeQueue?.enabled) {
          throw new Error('This repo lands through GitHub’s merge queue — use Merge in the panel to add it.');
        }
        // Through the SHARED mutation key, so every "Merging…" on screen sees it in flight.
        await qc
          .getMutationCache()
          .build(qc, {
            mutationKey: mergePrMutationKey(prId),
            mutationFn: () => api.mergePr(prId, { method: opts.defaultMethod }),
          })
          .execute(undefined);
        await invalidateAfterPrWrite(qc, prId, { merged: true });
        unhide(card.id);
      },
      onError: (err) => setRowError(card.id, errorText(err, 'Failed to merge the PR.')),
    });
  };

  const openOnGitHub = (card: InsightCard): void => {
    const url = githubUrlOf(card);
    const href = url != null ? safeExternalUrl(url) : null;
    if (href == null) {
      say('This item has no GitHub page.');
      return;
    }
    window.open(href, '_blank', 'noopener,noreferrer');
  };

  const openTrunkStatus = useFilters((s) => s.openTrunkStatus);
  const board: PendingBoardApi = {
    usersById,
    ctx,
    openPr,
    openMeta: open,
    openThreadOn,
    openComment,
    openReview: (pr) => openClaudeReview(metaFor(pr, usersById), { fromActivity: true }),
    openCi: (meta, returnItemId) =>
      claudeOn ? openClaudeReview(meta, { fromActivity: true }) : open(meta, returnItemId),
    openFix: (meta) => openAiFix(meta),
    claudeOn,
    claudeStates,
    ciStates,
    dismiss,
    approve,
    approveOk,
    rowError: (id) => errors[id] ?? null,
    openTrunk: openTrunkStatus,
  };

  // ── THE ROW MENU (OpenPrsRowMenu.tsx), the same one Open PRs opens: a right-click on a row about
  // one pull request, or Shift+F10 / the context-menu key on the selected one. A row about a person
  // or a repository has no menu (the browser keeps its own). It selects the row; it opens nothing.
  const writableSet = useMemo(() => new Set(writableRepoIds ?? []), [writableRepoIds]);
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [mergeAt, setMergeAt] = useState<{ x: number; y: number; id: string } | null>(null);
  const [budgetAsk, setBudgetAsk] = useState<{ x: number; y: number; id: string; choice: DefaultReviewChoice } | null>(
    null,
  );
  const openSettings = useSettingsModal((s) => s.openSettings);
  const menuCard = rowMenu != null ? flat.find((c) => c.id === rowMenu.id) : undefined;
  const menuPr = menuCard != null ? pendingMenuPr(menuCard) : null;
  const mergeCard = mergeAt != null ? flat.find((c) => c.id === mergeAt.id) : undefined;
  const mergePr = mergeCard != null ? pendingMenuPr(mergeCard) : null;
  const askCard = budgetAsk != null ? flat.find((c) => c.id === budgetAsk.id) : undefined;
  const askPr = askCard != null ? pendingMenuPr(askCard) : null;
  const openRowMenu = (i: number, at: { x: number; y: number } | null): boolean => {
    const c = flat[i];
    if (c == null || pendingMenuPr(c) == null) return false;
    select(i);
    setMergeAt(null);
    setBudgetAsk(null);
    let point = at;
    if (point == null) {
      const r = listRef.current?.querySelector<HTMLElement>(`[data-row-index="${i}"]`)?.getBoundingClientRect();
      point = r != null ? { x: r.left + 24, y: r.bottom } : { x: 0, y: 0 };
    }
    setRowMenu({ ...point, id: c.id });
    return true;
  };
  useListContextMenu(listRef, flat.length > 0, openRowMenu, selIndex);
  const startReview = (pr: { id: number; number: number }, choice: DefaultReviewChoice): void => {
    unlockReviewSound(); // gesture-gated WebAudio, so the completion chime can play later
    void startDefaultReview(qc, pr, choice);
  };

  // ── keys ──
  // GO: straight to the item (`pendingActivation`) — a double-click, Shift+Enter, Enter on an open
  // panel. A card with nowhere to go (a reviewer's load) opens its panel instead.
  const onGo = (i: number): void => {
    const c = flat[i];
    if (c == null) return;
    select(i);
    const go = pendingActivation(c, board);
    if (go != null) go.run();
    else setPanelOpen(true);
  };
  const onOpen = (i: number): void => {
    if (panelOpen && i === selIndex) onGo(i);
    else {
      select(i);
      setPanelOpen(true);
    }
  };
  const withSelected =
    (fn: (c: InsightCard) => void) =>
    (i: number): void => {
      const c = flat[i];
      if (c != null) fn(c);
    };
  useListKeyboard({
    containerRef: listRef,
    count: flat.length,
    selected: selIndex,
    onSelect: select,
    onOpen,
    onGo,
    actions: {
      a: withSelected(approve),
      m: withSelected(merge),
      e: withSelected(dismiss),
      o: withSelected(openOnGitHub),
      z: () => undoLast(),
    },
  });
  // Enter also opens while focus rests on the page itself (nothing focused): the inbox's main
  // gesture must not depend on clicking into the list first. A focused control keeps its Enter.
  const onOpenRef = useRef({ onOpen, onGo });
  onOpenRef.current = { onOpen, onGo };
  const selIndexRef = useRef(selIndex);
  selIndexRef.current = selIndex;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter' || shortcutBlocked(e)) return;
      const t = e.target;
      if (t !== document.body && t !== document.documentElement) return;
      const i = selIndexRef.current;
      if (i == null) return;
      e.preventDefault();
      if (e.shiftKey) onOpenRef.current.onGo(i);
      else onOpenRef.current.onOpen(i);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ── ⌘K: the selected row's actions, while Pending is on screen ──
  const undoOffer = useUndoStore((s) => s.offer);
  const selectedSummary = selected != null ? pendingRowSummary(selected, ctx) : null;
  const selectedRowCard = selected != null ? mergeRowCardOf(selected) : null;
  const selectedGate = selectedRowCard != null ? pendingMergeGate(selectedRowCard) : null;
  const selectedMergeable =
    selectedGate != null &&
    selectedGate.show &&
    selectedGate.action === 'merge' &&
    !selectedGate.queued &&
    selectedRowCard != null &&
    !armedPrIds.has(selectedRowCard.prId);
  const selectedGoLabel = selected != null ? pendingDestinationLabel(pendingCardEvent(selected)) : null;
  const live = useRef({ approve, merge, dismiss, openOnGitHub, onOpen, onGo, selIndex });
  live.current = { approve, merge, dismiss, openOnGitHub, onOpen, onGo, selIndex };
  const commandsKey = [
    selected?.id ?? '',
    panelOpen,
    selectedMergeable,
    undoOffer?.id ?? '',
    viewerId ?? '',
    selectedSummary?.title ?? '',
    selectedGoLabel ?? '',
  ].join('|');
  const commands = useMemo<Command[] | null>(() => {
    const out: Command[] = [];
    if (selected != null && selectedSummary != null) {
      const name = selectedSummary.ref ?? selectedSummary.title;
      if (!panelOpen) {
        out.push({
          id: 'pending:open-selected',
          group: 'Actions',
          title: `Show details: ${selectedSummary.title}`,
          shortcut: '↵',
          run: () => live.current.onOpen(live.current.selIndex ?? 0),
        });
      }
      // Straight to the item — what a double-click on the row does (and Enter with the panel open).
      if (selectedGoLabel != null) {
        out.push({
          id: 'pending:go-selected',
          group: 'Actions',
          title: `${selectedGoLabel}: ${name}`,
          shortcut: '⇧↵',
          keywords: ['go to', 'open', 'jump'],
          run: () => live.current.onGo(live.current.selIndex ?? 0),
        });
      }
      if (approveOffered(selected, viewerId)) {
        out.push({
          id: 'pending:approve',
          group: 'Actions',
          title: `Approve ${name}`,
          shortcut: 'A',
          keywords: ['lgtm'],
          run: () => live.current.approve(selected),
        });
      }
      if (selectedMergeable) {
        out.push({ id: 'pending:merge', group: 'Actions', title: `Merge ${name}`, shortcut: 'M', run: () => live.current.merge(selected) });
      }
      if (dismissTargetOf(selected) != null) {
        out.push({
          id: 'pending:dismiss',
          group: 'Actions',
          title: `Dismiss ${name} from My turn`,
          shortcut: 'E',
          keywords: ['done'],
          run: () => live.current.dismiss(selected),
        });
      }
      if (githubUrlOf(selected) != null) {
        out.push({
          id: 'pending:github',
          group: 'Actions',
          title: `Open ${name} on GitHub`,
          shortcut: 'O',
          run: () => live.current.openOnGitHub(selected),
        });
      }
    }
    if (undoOffer != null) {
      out.push({
        id: 'pending:undo',
        group: 'Actions',
        title: `Undo: ${undoOffer.label} ${undoOffer.summary}`,
        shortcut: 'Z',
        run: () => undoLast(),
      });
    }
    return out;
    // Rebuilt when what it offers changes, not per render (the runs read `live`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commandsKey]);
  useRegisterCommands('pending-row', commands);

  // Everything a card needs to explain its own position — built once per render, from the SAME
  // ordered array the list paints, so "3rd of 12" is the row the reader is on.
  const boardInfo = useMemo<PendingBoardInfo | null>(() => {
    if (explain == null) return null;
    const indexById = new Map(cards.map((c, i) => [c.id, i]));
    for (const c of people ?? []) indexById.set(c.id, -1);
    return { ...explain, indexById, doNextCount: split };
  }, [explain, cards, people, split]);

  const summaries = useMemo(() => new Map(flat.map((c) => [c.id, pendingRowSummary(c, ctx)])), [flat, ctx]);
  // A waiting row's reason is WHO has it — always worth its column, even when one person has them all.
  const reasonShown =
    reasonColumnShown([...summaries.values()].map((s) => s.reason)) ||
    flat.some((c) => c.kind === 'waiting_on_others');
  const now = Date.now();
  const renderRow = (card: InsightCard): JSX.Element => {
    const i = flat.indexOf(card);
    const s = summaries.get(card.id) ?? pendingRowSummary(card, ctx);
    const err = errors[card.id];
    const age = s.at != null ? compactAge(s.at, now) : null;
    const toneWord = PENDING_ROW_TONE_WORD[s.tone];
    return (
      <Row
        key={card.id}
        listId={LIST_ID}
        index={i}
        selected={i === selIndex}
        onSelect={select}
        onOpen={() => setPanelOpen(true)}
        onGo={onGo}
        leaving={isLeaving(card)}
        flash={flashId === card.id}
        className="gap-2.5"
      >
        <RowLead>
          <span className={`flex ${PENDING_ROW_TONE_CLASS[s.tone]}`} title={toneWord || undefined}>
            <PendingCardIcon card={card} size={14} />
          </span>
        </RowLead>
        {/* The reason: a column when the list mixes kinds; read aloud (never drawn) on a phone and
            in a one-kind tab, where the tab's name already says it. */}
        <span
          className={`w-[9.5rem] shrink-0 truncate ${s.tone === 'blocked' ? 'text-ui-danger' : 'text-ui-mute'} ${
            reasonShown ? `max-md:sr-only ${PENDING_HIDE_UNDER.reason}` : 'sr-only'
          }`}
        >
          {s.reason}
          {toneWord !== '' && s.tone !== 'blocked' && <span className="sr-only"> · {toneWord}</span>}
        </span>
        <RowTitle
          sub={
            s.ref != null || s.note != null ? (
              <span className="max-sm:hidden">{[s.ref, s.note].filter((x) => x != null).join(' · ')}</span>
            ) : undefined
          }
        >
          {s.title}
        </RowTitle>
        {err != null && <span className="max-w-[40%] shrink truncate text-meta text-ui-danger">{err}</span>}
        {s.size != null && (
          <RowMeta hideBelow="lg" className={`w-[5.5rem] text-right ${PENDING_HIDE_UNDER.size}`}>
            {s.size}
          </RowMeta>
        )}
        <RowMeta hideBelow="md" className={`w-[7.5rem] text-ui-mute ${PENDING_HIDE_UNDER.author}`}>
          {s.author ?? ''}
        </RowMeta>
        <RowMeta className={`w-9 text-right ${s.overTarget != null ? 'text-ui-warn' : ''}`}>
          {s.waitText != null ? (
            // WORKING hours since they were asked — not the clock age the other rows show.
            <span title={[`${s.waitText} of working time since they were asked`, s.overTarget].filter(Boolean).join('. ')}>
              {s.waitText}
            </span>
          ) : age != null ? (
            <span
              title={
                [s.at != null ? `${s.atIsOpened ? 'Opened ' : ''}${dateTime(s.at)}` : null, s.overTarget]
                  .filter(Boolean)
                  .join('. ') || undefined
              }
            >
              {age}
            </span>
          ) : (
            ''
          )}
          {s.overTarget != null && <span className="sr-only">. {s.overTarget}</span>}
        </RowMeta>
        {/* DISMISS, ON EVERY MY TURN ROW (the same per-PR dismissal as the panel's button and `e`).
            Rendered only where it applies — never a disabled button — and shown on hover or on the
            selected row with a pointer, always on touch. Fetches nothing until pressed. */}
        {dismissTargetOf(card) != null && (
          <IconButton
            label="Dismiss until something new happens"
            icon={<CloseIcon size={12} />}
            size="sm"
            onClick={() => dismiss(card)}
            data-testid="pending-row-dismiss"
            className={`-mr-1 ${i === selIndex ? '' : 'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 touch:opacity-100'}`}
          />
        )}
      </Row>
    );
  };

  return (
    <PendingBoardContext.Provider value={boardInfo}>
      {rowMenu != null && menuCard != null && menuPr != null && (
        <OpenPrsRowMenu
          x={rowMenu.x}
          y={rowMenu.y}
          pr={menuPr.pr}
          writable={menuPr.writable(writableSet)}
          queued={menuPr.queued}
          canMerge={menuPr.canMerge}
          claudeOn={claudeOn}
          returnFocus={listRef.current}
          onClose={() => setRowMenu(null)}
          onMerge={() => setMergeAt(rowMenu)}
          onOpenTab={(tab) => openPr(menuPr.ref, tab)}
          onOpenThreads={() => openPr(menuPr.ref, 'claude_review')}
          onOpenReview={() => board.openReview(menuPr.ref)}
          claudeState={claudeStates.get(menuPr.pr.id)}
          githubUrl={githubPrUrl(menuPr.ref.repoFullName, menuPr.ref.prNumber)}
          onStartReview={(choice, overBudget) =>
            overBudget ? setBudgetAsk({ ...rowMenu, choice }) : startReview(menuPr.pr, choice)
          }
        />
      )}
      {budgetAsk != null && askPr != null && (
        <OpenPrsBudgetAsk
          x={budgetAsk.x}
          y={budgetAsk.y}
          prNumber={askPr.pr.number}
          returnFocus={listRef.current}
          onClose={() => setBudgetAsk(null)}
          onStart={() => startReview(askPr.pr, budgetAsk.choice)}
          onOpenSettings={() => openSettings('claude-spend')}
        />
      )}
      {mergeAt != null && mergePr != null && (
        <OpenPrsMergePopover
          x={mergeAt.x}
          y={mergeAt.y}
          pr={mergePr.pr}
          repoFullName={mergePr.ref.repoFullName}
          returnFocus={listRef.current}
          onClose={() => setMergeAt(null)}
        />
      )}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-10 max-md:px-1.5 lg:px-5">
          <p
            role="status"
            aria-live="polite"
            className={status != null ? 'px-3 pb-1 pt-2 text-body text-ui-mute' : 'sr-only'}
          >
            {status ?? ''}
          </p>
          {before}
          {(flat.length > 0 || sectionRows.some((s) => s.rows.length > 0)) && (
            // A size container: a row's cells give way by THIS width (pendingRow.ts § a narrow list).
            <List id={LIST_ID} label="Pending items" selected={selIndex} listRef={listRef} className={PENDING_LIST_CONTAINER}>
              {peopleRows.length > 0 && (
                <ListGroup label="Reviews waiting on people" hint={<span>not ranked</span>}>
                  {peopleRows.map(renderRow)}
                </ListGroup>
              )}
              {sections != null ? (
                // MY TURN'S FIXED GROUPS. "Older" is closed until opened; its count is always shown.
                sectionRows.map((s) =>
                  s.rows.length === 0 ? null : s.collapsible ? (
                    <li role="presentation" key={s.group}>
                      <button
                        type="button"
                        aria-expanded={olderOpen}
                        onClick={() => setOlderOpen((o) => !o)}
                        data-testid="pending-my-turn-older"
                        className="flex items-center gap-1 rounded-ui px-3 pb-1 pt-4 text-meta font-medium text-ui-mute outline-none hover:text-ui-ink focus-visible:ring-2 focus-visible:ring-ui-accent"
                      >
                        <ChevronIcon dir={olderOpen ? 'down' : 'right'} size={10} />
                        {s.label} ({s.rows.length})
                      </button>
                      {olderOpen && (
                        <ul role="group" aria-label={s.label} className="m-0 list-none p-0">
                          {s.rows.map(renderRow)}
                        </ul>
                      )}
                    </li>
                  ) : (
                    <ListGroup key={s.group} label={s.label}>
                      {s.rows.map(renderRow)}
                    </ListGroup>
                  ),
                )
              ) : (
                <>
                  {split > 0 && doNextRows.length > 0 && <ListGroup label="Do next">{doNextRows.map(renderRow)}</ListGroup>}
                  {restRows.length > 0 &&
                    (split > 0 && shouldShowDivider(split, ranked.length + (cards.length - ranked.length)) ? (
                      <ListGroup label="Everything else">{restRows.map(renderRow)}</ListGroup>
                    ) : (
                      restRows.map(renderRow)
                    ))}
                </>
              )}
            </List>
          )}
          {after}
        </div>
        {panelOpen && selected != null && (
          <PendingCard key={selected.id} card={selected} board={board} onClose={() => setPanelOpen(false)} />
        )}
      </div>
    </PendingBoardContext.Provider>
  );
}
