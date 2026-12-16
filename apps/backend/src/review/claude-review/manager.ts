import { runHasOpenPoints, withoutUnbackedOpenPoints } from './open-point-prose.js';
import { resolveSameIssueRefs, sameIssueRefMap } from './same-issue.js';
import {
  aiRunProvider,
  CLAUDE_REVIEW_MAX_TICKETS,
  TICKET_REVIEW_PEER_MAX_FOR_PR_REVIEW,
  type ActiveReview,
  type ClaudeReviewModel,
  type ClaudeReviewProgress,
  type ClaudeReviewStatusResponse,
  type ClaudeReviewStreamEvent,
  type ClaudeReviewTrigger,
  type ReferenceDocCitation,
  type ReviewDocReference,
  type ReviewPeerRead,
} from '@pierre-review/shared';
import type { ReviewRunPeer, RunReviewResult } from '../../platform/contract.js';
import { relatedRepoCompanions } from './related-repos.js';
import { discoverGithubPeersCached } from '../peer-tools/discover.js';
import { peerContextForPr, peerLookupForPr } from '../peer-tools/for-pr.js';
import type { PeerLookup } from '../peer-tools/session.js';
import type { CompareDiffResult } from '../../github/compare.js';
import { config } from '../../config.js';
import type { AgentContext } from '../agent-context.js';
import { getTicketSource } from '../../tracker/ticket-source.js';
import { agenticRunReady, singleReviewProvider } from './ai-ready.js';
import { automaticRunAllowed } from '../budget-gate.js';
import { livePrBody } from '../live-pr-body.js';
import { detectWake, FORCE_RELEASE_MS, runsToInterrupt, WATCHDOG_TICK_MS } from './run-watchdog.js';
import {
  automaticRunProviders,
  isLockedOut,
  LOCKOUT_MAX_MS,
  noteProviderFailure,
  restoreUsageLockouts,
  usageLockout,
} from '../../ai/usage-lockout.js';
import { postAutoSkipLinesLater, type AutoSkip } from './team-claim-skip.js';
import { decideReviewMode } from './routing.js';
import { offeredSpecialists } from './specialists.js';
import {
  buildUserPrompt,
  peerRef,
  peerSearchNote,
  peerSummarySection,
  peerSummaryTexts,
  pickReviewNonce,
  skipSummary,
  sonarHasContent,
  systemPromptForMode,
  untrustedTexts,
  type PeerSummary,
  type PromptPairInput,
  type PromptPeer,
} from './prompts.js';
import { pairProvidersReady, readAutoReviewProvidersForPr } from './pair.js';
import { consolidatePair, notStartedHalf } from './pair-consolidate.js';
import { coverTarget } from './pair.js';
import { markPairBusy, markPairCovering } from './pair-view.js';
import { preflightFor } from '../../ai/run-choice.js';
import {
  linkReraisedFindings,
  reconcileFollowUp,
  dropAcceptedReraises,
  isResolvedWithReplies,
  selectPriorFindings,
  SINCE_PATCH_CHARS,
  type FollowUpPlan,
  type PriorReviewForFollowUp,
} from './follow-up.js';
import { loadAuthorReviewAnchor, loadStandingBlockAnchors, mergeAuthorAnchor, mergeStandingBlocks } from './teammate-anchor.js';
import { planThreadReview, reconcileThreads, type ThreadPlan } from './threads.js';
import { currentThreadAssessmentsForPrs, priorAssessmentsForProvider } from './thread-judgements.js';
import { reviewDefaultProvider, reviewProvidersEnabled, reviewRunModel } from '../../ai/run-profile.js';
import type { AgentProviderId } from '../../ai/provider.js';
import { dropSettledReraises, similarTitles } from './settled-by-reply.js';
import { attachFindingThreads } from './finding-replies.js';
import {
  getClaudeReviewById,
  getLatestClaudeReview,
  getReviewPeerContexts,
  getReviewPrContext,
  insertQueuedReview,
  markReviewRanOn,
  markReviewPeersRead,
  isAutoReReviewSettled,
  isAutoRetryStillDue,
  loadPriorReviewForFollowUp,
  loadSettledByReplyFindings,
  loadUnjudgedReplyFindings,
  loadPriorRunForCarry,
  markReviewCommentsSeen,
  markReviewCancelled,
  markReviewFailed,
  markReviewRouted,
  reconcileOrphanedReviewRuns,
  failedRunsSinceLastSuccess,
  saveReviewSuccess,
  type ReconciledReviewRun,
  type ReviewPrContext,
} from './persist.js';
import { emitClaudeReviewCompleted } from '../../platform/event-hooks.js';
import type { AutoPostOutcome } from './auto-post.js';
import { coverHoldCounts, type PairCoverHold } from './auto-verdict.js';
import {
  claimBeforeAutoRun,
  readerIsPrAuthor,
  finishTeamClaim,
  postedReviewUrl,
  reviewedLineSummary,
  saveTeamClaimRecord,
  startTeamClaimRenew,
  stopTeamClaimRenew,
  type TeamClaimHandle,
} from './team-claim.js';
import { ensureSonarSnapshot } from '../../sonar/snapshot.js';
import { withWorktreeOwner } from '../worktree-owner.js';
import { openPointsForPrompt, reconcileOpenPoints, type OpenPointsPlan } from './open-points.js';
import { cleanPushSummary, planPushes, previousFullReviewHead } from './push-summary.js';
import { bindAutoFixQueueFacts } from '../../coding/ai-fix/auto-fix-queue.js';
import { automationAllowedForPr } from '../../db/external-repos.js';
import { workspaceReviewEffortForPr } from '../../db/workspace-effort.js';

// The Claude Review queue/concurrency/SSE manager (CORE, free, local-only) — the analog of the
// AI-Fix manager. It owns the product pipeline (prepare → route → prompt → run → persist), calling
// `ctx.review.*` (built in review/agent-context.ts) for the security-sensitive steps. At most one
// review per PR; PRO_REVIEW_CONCURRENCY (historical name) bounds concurrent runs, extras wait FIFO.
// In-memory state is a process-singleton.

const envInt = (v: string | undefined, d: number): number => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : d;
};
const REVIEW_CONCURRENCY = envInt(process.env.PRO_REVIEW_CONCURRENCY, 4);
const REVIEW_MAX_QUEUED = envInt(process.env.PRO_REVIEW_MAX_QUEUED, 50);
// The AUTO lane's own queue cap (auto.ts). Separate from REVIEW_MAX_QUEUED so auto work can never
// fill the manual queue and make a person's click answer 'busy'. Auto items hold NO database row
// while they wait — the sweeper re-derives them from the DB each tick, so a restart loses nothing
// and a full lane just means "next tick".
const REVIEW_AUTO_MAX_QUEUED = envInt(process.env.PRO_REVIEW_AUTO_MAX_QUEUED, 20);
// Mutating process.env for the ambient-auth policy is only safe at concurrency 1.
const APPLY_AUTH_ENV = REVIEW_CONCURRENCY === 1;

// The ONE agentic switch (config.ts `aiEnabled`: local, and not LIMN_AI_DISABLED). The routes are
// not even registered where it is off; this is the second guard for any other caller.
export const AGENTIC_AI_ENABLED = config.aiEnabled;

interface QueueItem {
  ctx: AgentContext;
  accountId: number;
  reviewId: number;
  prId: number;
  model: ClaudeReviewModel;
  // THE RUN'S PROVIDER, decided ONCE at queue time: a manual run's per-run choice, or the default
  // provider (Settings → AI) for an automatic one. Every provider-dependent step of the job — the
  // queued row's label, the follow-up chain, the thread carry, the run itself — reads THIS.
  provider: AgentProviderId;
  headSha: string;
  prCtx: ReviewPrContext;
  trigger: ClaudeReviewTrigger;
  // A FROM-SCRATCH run (`GenerateReviewBody.fresh`, manual only): it reads NO earlier review — no
  // follow-up chain, no settled list, no carried thread judgements. Never set on an auto run.
  fresh?: boolean;
  // "REVIEW AND POST" (`GenerateReviewBody.postMode: 'post'`, manual only; stored as
  // `claude_reviews.post_on_finish` on both halves of a pair): when the run (or its whole pair)
  // succeeds, auto-post.ts posts it under the auto-post rules. Never set on an auto run.
  postOnFinish?: boolean;
  // TEAM CLAIMS (team-claim.ts): the GitHub status line this AUTO run holds (or why it has none).
  // Renewed while the run goes; its final line is posted when the run ends. Never on a manual run.
  teamClaim?: TeamClaimHandle;
  // ONE HALF OF A CLAUDE + CODEX PAIR (pair.ts; docs/CLAUDE-REVIEW.md § Claude + Codex). Absent on an
  // ordinary run.
  pair?: PairState;
  // Set when the run ends: did it succeed? And was it stopped (its abort fired)?
  succeeded?: boolean;
  aborted?: boolean;
  // Set (synchronously) when the run has ended. A pair's END belongs to whichever half ends LAST.
  done?: boolean;
  // Set when the run (or its whole pair) ends: the auto-post it started, if any. The team claim's
  // final line waits for it (the comment count and the posted review's link).
  autoPosted?: Promise<AutoPostOutcome | null>;
  // THE RUN WATCHDOG (run-watchdog.ts): the newest progress, the wake this run lived through, and —
  // once interrupted — why (the row is FAILED with it, never cancelled) and the hard stop that ends a
  // run which ignores its abort.
  lastProgressMs?: number;
  wokeAtMs?: number | null;
  interrupt?: { reason: string; atMs: number };
  forceStop?: () => void;
}

// The pair as one half carries it. The providers are resolved ONCE, when the pair starts. The two
// halves run AT THE SAME TIME (2026-11-01): the second starts as the first launches, and the pair
// ends when the LAST of them ends.
interface PairState {
  role: 'first' | 'second';
  // The FIRST half's run id (`claude_reviews.pair_id`).
  pairId: number;
  // First half: who runs the second (decided at the pair's start).
  secondProvider?: AgentProviderId;
  // First half: the second half while its row is being written (`starting`), once it runs
  // (`second`), or why it never started (`notStarted`). `stopped`: the reader stopped the pair
  // before the second half launched.
  secondStarting?: boolean;
  second?: QueueItem;
  notStarted?: 'budget' | 'claimed' | 'stopped' | 'error';
  stopped?: boolean;
  // Queued by a reader's press (auto): the spend budget is not asked again before the second half.
  pressed?: boolean;
  // Second half: the FIRST half's run (its team-claim line, if any, is finished when the pair ends).
  first?: QueueItem;
  // First half: set at the pair's end when ONE half succeeded and the other failed or never started
  // (`coverTarget`): the cover pass to start once the pair's seat is released (`startPairCover`).
  // ⚠ The pair's run-end hooks (the auto-post above all) WAIT for it: `end` is the end they then
  // announce, and `posted` hands their auto-post to both halves' `autoPosted` (the team claims'
  // final lines wait on it).
  cover?: {
    survivor: AgentProviderId;
    failed: AgentProviderId;
    end: RunEnd;
    posted: (out: AutoPostOutcome | null) => void;
  };
}

/** Does this pair half still have a partner that has not ended (running, or its row being written)? */
function pairPartnerOpen(item: QueueItem): boolean {
  const p = item.pair;
  if (!p) return false;
  if (p.role === 'second') return p.first != null && p.first.done !== true;
  return p.secondStarting === true || (p.second != null && p.second.done !== true);
}

// An AUTO request waiting for a slot. Deliberately NOT a QueueItem: it has no row yet, so nothing
// about it is stored until it launches (see REVIEW_AUTO_MAX_QUEUED).
interface AutoItem {
  ctx: AgentContext;
  accountId: number;
  prId: number;
  // The workspace whose switch queued it, so switching that workspace off drops it
  // (`dropAutoReviews`). Absent only for a caller that names none (tests).
  workspaceId?: number;
  // A RE-REVIEW triggered by new review comments on an unchanged head: the newest such comment's
  // time. The settle re-check (`isAutoReReviewSettled`) needs it; null/absent for a first review or
  // a moved head.
  commentsAtMs?: number | null;
  // A RETRY of this failed AUTO run at the PR's current head (auto.ts, the start rule's retry
  // branch). The lane re-checks it is still the latest row at the head (`isAutoRetryStillDue`) — for
  // a `pressed` item, the latest AUTO row there, with no AUTO success (manual rows ignored).
  retryOfReviewId?: number | null;
  // Queued by the READER's press ("Run auto reviews now" / "Retry"): the spend budget is not asked
  // again at start — the press was the reader's choice (the SPA's over-budget confirm already ran).
  pressed?: boolean;
  // A TEAMMATE'S VERDICT (auto.ts; docs/TEAM-REVIEW.md § 4): queued AHEAD of every ordinary auto item
  // (still behind every manual one, and behind earlier priority items). `why` is what the tab says.
  priority?: boolean;
  why?: AutoReviewQueueWhy;
}

/** Why a priority auto item was queued (the tab resolves the author's login from the id). */
export interface AutoReviewQueueWhy {
  reason: 'author_review' | 'moved';
  authorUserId: number;
  authorVerdict: 'APPROVE' | 'REQUEST_CHANGES' | null;
}

const claimed = new Set<number>(); // prIds running OR pending — the re-trigger guard
const pending: QueueItem[] = [];
// THE AUTO LANE. Drained only when the manual queue is empty, so a click always goes first. Its
// prIds are NOT in `claimed`, but a manual start on one is REFUSED (`auto_in_progress`): while an
// auto review is queued or running, the PR's manual Review is locked until it ends.
const autoPending: AutoItem[] = [];
// Auto items between "slot taken" and "launched" (the async prep), by prId. Counted
// against the ONE shared REVIEW_CONCURRENCY so the lane cannot overshoot it while its row is being
// written. Still "queued" as far as the lock is concerned.
const startingAuto = new Map<number, AutoItem>();
// A pair's second half while its row is being written (keyed by prId, holding the FIRST half): holds
// its slot, and — when the first has already ended — the PR's claim, so nothing slips in.
const startingPair = new Map<number, QueueItem>();
// A pair's half running BESIDE the one in `runningItems` (same PR). Every per-PR reader (status,
// cancel, the stream) follows the `runningItems` half; when it ends first, its partner moves there.
const pairPartners = new Map<number, QueueItem>();
const inFlight = (): number =>
  runningItems.size +
  pairPartners.size +
  startingAuto.size +
  startingPair.size +
  slotPeers.reduce((n, p) => n + p.inFlight(), 0);

// ---- THE ONE CONCURRENCY BUDGET, shared with the TICKET review (ticket-review/manager.ts) and the
// CI review (ci-review/manager.ts) ----
// REVIEW_CONCURRENCY bounds PR reviews, ticket reviews and CI reviews TOGETHER: all are agent runs on
// the same Claude credential and clone cache. Each peer lane registers its own in-flight count and
// pump here; each side claims a slot SYNCHRONOUSLY (before its first await) and, when a run ends,
// pumps the others too. PR-review manual items go first; the peer lanes read `reviewLaneWaiting`.
const slotPeers: Array<{ inFlight: () => number; pump: () => void }> = [];
export function registerReviewSlotPeer(peer: { inFlight: () => number; pump: () => void }): void {
  slotPeers.push(peer);
}
function pumpPeers(): void {
  for (const p of slotPeers) p.pump();
}
/** Is a shared review slot free right now (PR reviews + ticket reviews in flight)? */
export function reviewSlotFree(): boolean {
  return inFlight() < REVIEW_CONCURRENCY;
}
/** What the PR-review lanes hold that has not started yet. */
export function reviewLaneWaiting(): { manual: boolean; auto: boolean } {
  return { manual: pending.length > 0, auto: autoPending.length > 0 };
}
/**
 * Fill free slots from the PR-review lanes, then from every peer lane (a peer calls this when one of
 * its runs ends, so a slot it frees reaches the OTHER peers too).
 */
export function pumpReviewLane(): void {
  pump();
  pumpPeers();
}
/** May a run mutate process.env for the auth policy? Only at concurrency 1 (see APPLY_AUTH_ENV). */
export const REVIEW_APPLY_AUTH_ENV = APPLY_AUTH_ENV;

// An AUTO PR review just launched: the ticket review's sweeper wants to know, so a PR's tickets are
// checked alongside its first auto review (ticket-review/sweep.ts). Fire-and-forget, never thrown.
let autoLaunchHook: ((ctx: AgentContext, accountId: number, prId: number) => void) | null = null;
export function onAutoReviewLaunched(
  fn: ((ctx: AgentContext, accountId: number, prId: number) => void) | null,
): void {
  autoLaunchHook = fn;
}

/**
 * May a Claude Review CHAT turn mutate process.env for the auth policy right now? Only under the
 * review's own rule (concurrency 1) AND while no review run is in flight — the chat is a second
 * agent in the same process, and two runs restoring one global env would race (chat.ts).
 */
export function chatMayApplyAuthEnv(): boolean {
  return APPLY_AUTH_ENV && inFlight() === 0;
}
const runningItems = new Map<number, QueueItem>(); // prId → item (running)
const reviewIdByPr = new Map<number, number>();
const progressByReview = new Map<number, ClaudeReviewProgress>();
const controllers = new Map<number, AbortController>();
const streamSubs = new Map<number, Set<(e: ClaudeReviewStreamEvent) => void>>();

function emitReviewStream(prId: number, e: ClaudeReviewStreamEvent): void {
  const subs = streamSubs.get(prId);
  if (!subs) return;
  for (const cb of subs) {
    try {
      cb(e);
    } catch {
      /* a broken subscriber must never break the run */
    }
  }
}

export function subscribeReviewStream(
  prId: number,
  cb: (e: ClaudeReviewStreamEvent) => void,
): () => void {
  let set = streamSubs.get(prId);
  if (!set) {
    set = new Set();
    streamSubs.set(prId, set);
  }
  set.add(cb);
  return () => {
    const s = streamSubs.get(prId);
    if (!s) return;
    s.delete(cb);
    if (s.size === 0) streamSubs.delete(prId);
  };
}

export type StartReviewResult =
  | { ok: true; reviewId: number; queued: boolean }
  | {
      ok: false;
      reason: 'disabled' | 'already_running' | 'busy' | 'not_found' | 'no_head';
    }
  // An auto review holds this PR (waiting in the auto lane, or running): manual start is locked
  // until it ends. The route answers 409 AutoReviewInProgress.
  | { ok: false; reason: 'auto_in_progress'; auto: AutoReviewHold };

/** Whether an AUTO review holds `prId` for this account right now: waiting in the lane (or mid-start,
 *  no row yet) = 'queued'; launched = 'running'; otherwise null. Account-checked, so another
 *  tenant's PR id answers null. */
export type AutoReviewHold = 'queued' | 'running';
/** Why a QUEUED auto item of this account's went ahead of the rest, or null (an ordinary item, or none). */
export function autoReviewQueueWhy(prId: number, accountId: number): AutoReviewQueueWhy | null {
  const a = startingAuto.get(prId) ?? autoPending.find((x) => x.prId === prId);
  return a != null && a.accountId === accountId ? (a.why ?? null) : null;
}

export function autoReviewHold(prId: number, accountId: number): AutoReviewHold | null {
  const run = runningItems.get(prId) ?? startingPair.get(prId);
  if (run) return run.trigger === 'auto' && run.accountId === accountId ? 'running' : null;
  if (startingAuto.get(prId)?.accountId === accountId) return 'queued';
  if (autoPending.some((a) => a.prId === prId && a.accountId === accountId)) return 'queued';
  return null;
}

export async function startReview(
  ctx: AgentContext,
  accountId: number,
  prId: number,
  model: ClaudeReviewModel,
  // The per-run choice (ai/run-choice.ts, validated by the route). Absent ⇒ Settings → AI's review vendor.
  provider: AgentProviderId = reviewDefaultProvider(preflightFor(ctx)),
  // TRAILING: `fresh` ⇒ a from-scratch run (QueueItem.fresh). `pair` ⇒ a CLAUDE + CODEX PAIR: Claude
  // first, then Codex (`provider` is ignored); with only one of them able to review, just that one
  // runs (the route refuses a pair it cannot run). Absent ⇒ an ordinary run.
  // `postOnFinish` ⇒ "Review and post": post the run (a pair: its one review) when it succeeds.
  opts: { fresh?: boolean; pair?: boolean; postOnFinish?: boolean } = {},
): Promise<StartReviewResult> {
  // ⚠ NO STORIES. A PR review judges code, tests and threads; a story is checked by the ticket
  // review (review/ticket-review/), a separate run with its own row, claim and lane.
  if (!AGENTIC_AI_ENABLED) return { ok: false, reason: 'disabled' };
  const fresh = opts.fresh === true;
  const postOnFinish = opts.postOnFinish === true;
  // ⚠ Checked BEFORE `claimed`: a running auto run is also in
  // `claimed`, and must answer the auto lock, not 'already_running'.
  const hold = autoReviewHold(prId, accountId);
  if (hold) return { ok: false, reason: 'auto_in_progress', auto: hold };
  if (claimed.has(prId)) return { ok: false, reason: 'already_running' };
  if (pending.length >= REVIEW_MAX_QUEUED) return { ok: false, reason: 'busy' };
  claimed.add(prId); // reserve synchronously before any await

  // THE PAIR'S PROVIDERS, resolved ONCE (pair.ts): both ⇒ a pair; one ⇒ that one alone.
  let pair: PairState | undefined;
  if (opts.pair) {
    // ⚠ A half OVER ITS USAGE LIMIT is dropped while the other can run: it would fail at once
    // (2026-11-11; the same rule as a pressed auto pair). Every provider locked ⇒ the pair as asked.
    const signedIn = pairProvidersReady(preflightFor(ctx));
    const open = signedIn.filter((p) => !isLockedOut(p));
    const ready = open.length > 0 ? open : signedIn;
    if (ready.length > 0) provider = ready[0]!;
    if (ready.length === 2) pair = { role: 'first', pairId: 0, secondProvider: ready[1]! };
    // Each half runs ITS vendor's Settings model (ai/run-profile.ts): the first half's here, the second's
    // at its start (`startPairSecond`).
    model = reviewRunModel(provider);
  }

  let reviewId: number;
  let prCtx: ReviewPrContext | null;
  try {
    prCtx = await getReviewPrContext(ctx, prId, accountId);
    if (!prCtx) {
      claimed.delete(prId);
      return { ok: false, reason: 'not_found' };
    }
    if (!prCtx.headSha) {
      claimed.delete(prId);
      return { ok: false, reason: 'no_head' };
    }
    reviewId = await insertQueuedReview(
      ctx,
      prId,
      prCtx.headSha,
      model,
      accountId,
      [],
      'manual',
      provider,
      fresh,
      pair ? { role: 'first' } : null,
      null,
      postOnFinish,
    );
    if (pair) pair.pairId = reviewId;
  } catch (err) {
    claimed.delete(prId);
    throw err;
  }

  const item: QueueItem = {
    ctx,
    accountId,
    reviewId,
    prId,
    model,
    provider,
    headSha: prCtx.headSha,
    prCtx,
    trigger: 'manual',
    ...(fresh ? { fresh: true } : {}),
    ...(postOnFinish ? { postOnFinish: true } : {}),
    ...(pair ? { pair } : {}),
  };
  reviewIdByPr.set(prId, reviewId);
  const queued = !(inFlight() < REVIEW_CONCURRENCY);
  if (queued) pending.push(item);
  else launch(item);
  // TEAM CLAIMS, MANUAL (team-claim-manual.ts, gap 4): a manual run never claims and is never held,
  // but a teammate's live claim or review of this commit with the same model is read now and stored,
  // so the AI Review tab names it beside the run. Bounded: the run has already started or queued, and
  // the answer waits at most MANUAL_SEEN_WAIT_MS (the SPA refetches the tab when this returns).
  await Promise.race([
    readManualSeen(ctx, item, pair?.secondProvider != null ? [provider, pair.secondProvider] : [provider]),
    new Promise((r) => setTimeout(r, MANUAL_SEEN_WAIT_MS).unref?.()),
  ]);
  return { ok: true, reviewId, queued };
}

/** How long a manual start waits for the teammate-line read (team-claim-manual.ts) before answering. */
const MANUAL_SEEN_WAIT_MS = 1_500;

function manualClaimTarget(item: Pick<QueueItem, 'accountId' | 'prId' | 'headSha'>, prCtx: Pick<ReviewPrContext, 'owner' | 'name' | 'number'>) {
  return {
    accountId: item.accountId,
    prId: item.prId,
    owner: prCtx.owner,
    name: prCtx.name,
    number: prCtx.number,
    headSha: item.headSha,
  };
}

function readManualSeen(ctx: AgentContext, item: QueueItem, providers: AgentProviderId[]): Promise<unknown> {
  return import('./team-claim-manual.js')
    .then((m) => m.readTeammateLinesForManualRun(ctx, manualClaimTarget(item, item.prCtx), providers))
    .catch(() => null);
}

/**
 * Is a FULL review of this PR queued, starting or running in this process (manual or auto)? The
 * replies pass (replies-check.ts) does not run beside one: the review judges the replies itself.
 */
export function reviewHeldForPr(prId: number): boolean {
  return claimed.has(prId) || startingAuto.has(prId) || autoPending.some((a) => a.prId === prId);
}

// THE AUTO FIX QUEUE: a review of the PR queued or running (coding/ai-fix/auto-fix-queue.ts).
bindAutoFixQueueFacts({ reviewHeld: reviewHeldForPr });

/**
 * TEAM CLAIMS — may a GitHub line for `provider` at `headSha` on this PR still be held by a run of
 * THIS process? (team-claim-release.ts asks before releasing a ledger row.) True while an auto item is
 * mid-start (its provider is not known yet), while a pair is between its halves at that head, and while
 * a run at that head holds that provider's line — its own, or (a pair's second half) its first half's.
 */
export function reviewClaimBusy(accountId: number, prId: number, provider: AgentProviderId, headSha: string): boolean {
  if (startingAuto.get(prId)?.accountId === accountId) return true;
  const between = startingPair.get(prId);
  if (between && between.accountId === accountId && between.headSha === headSha) return true;
  for (const run of [runningItems.get(prId), pairPartners.get(prId)]) {
    if (!run || run.accountId !== accountId || run.headSha !== headSha) continue;
    if (run.provider === provider || run.pair?.first?.provider === provider) return true;
    if (run.pair?.second?.provider === provider) return true;
  }
  return false;
}

export type EnqueueAutoResult = 'queued' | 'already' | 'full' | 'disabled';

/**
 * Put ONE PR on the auto lane (the sweeper's only door into the queue). Synchronous and
 * storage-free: the row is written when a slot opens (`startAutoItem`). Same model and budget as a
 * manual run (the model is the manual default; the budget is core's per-review ceiling).
 */
export function enqueueAutoReview(
  ctx: AgentContext,
  accountId: number,
  prId: number,
  workspaceId?: number,
  // TRAILING: set for a re-review triggered by new review comments (see AutoItem).
  commentsAtMs: number | null = null,
  // TRAILING: a retry of a failed auto run, and/or a reader's press (see AutoItem).
  opts: { retryOfReviewId?: number | null; pressed?: boolean; priority?: boolean; why?: AutoReviewQueueWhy } = {},
): EnqueueAutoResult {
  if (!AGENTIC_AI_ENABLED) return 'disabled';
  if (claimed.has(prId) || autoPending.some((a) => a.prId === prId)) return 'already';
  if (autoPending.length >= REVIEW_AUTO_MAX_QUEUED) return 'full';
  const item: AutoItem = {
    ctx,
    accountId,
    prId,
    workspaceId,
    commentsAtMs,
    ...(opts.retryOfReviewId != null ? { retryOfReviewId: opts.retryOfReviewId } : {}),
    ...(opts.pressed ? { pressed: true } : {}),
    ...(opts.priority ? { priority: true } : {}),
    ...(opts.why ? { why: opts.why } : {}),
  };
  // A PRIORITY item goes ahead of every ordinary auto item, behind the priority items already waiting.
  const at = opts.priority ? autoPending.findIndex((a) => a.priority !== true) : -1;
  if (at >= 0) autoPending.splice(at, 0, item);
  else autoPending.push(item);
  pump();
  return 'queued';
}

/**
 * Drop WAITING auto items (no row yet, so nothing is lost) whose workspace no longer has auto
 * review on. `keep(accountId, workspaceId)` answers whether a workspace is still on. Switching a
 * workspace off must stop it: without this, up to a full lane of already-queued PRs would still be
 * reviewed — and billed — after the switch. A run already started (row written) is left alone; it
 * has the ordinary Stop. Returns how many were dropped.
 */
export function dropAutoReviews(keep: (accountId: number, workspaceId: number) => boolean): number {
  let dropped = 0;
  for (let i = autoPending.length - 1; i >= 0; i -= 1) {
    const a = autoPending[i]!;
    if (a.workspaceId == null || keep(a.accountId, a.workspaceId)) continue;
    autoPending.splice(i, 1);
    dropped += 1;
  }
  return dropped;
}

/** How many more PRs the auto lane will take right now. */
export function autoLaneRoom(): number {
  return Math.max(0, REVIEW_AUTO_MAX_QUEUED - autoPending.length);
}

/** PRs the auto lane holds that have NO row yet — waiting, or mid-start. The sweeper counts
 *  skips these (already waiting), since the candidate read (rows) cannot see them. */
export function autoPendingPrIds(): Set<number> {
  return new Set([...autoPending.map((a) => a.prId), ...startingAuto.keys()]);
}

/** Test seam: the lane's contents, in launch order. */
export function _autoLaneForTest(): Array<{ accountId: number; prId: number }> {
  return autoPending.map((a) => ({ accountId: a.accountId, prId: a.prId }));
}

// A slot opened and the manual queue is empty: write the auto run's row and launch it. Mirrors
// `startReview` step for step (claim → PR context → row → launch), with the
// trigger stamped 'auto'. Any refusal simply drops the item: the PR has no row, so the next tick
// finds it again if it still qualifies.
async function startAutoItem(a: AutoItem): Promise<void> {
  const { ctx, accountId, prId } = a;
  claimed.add(prId);
  let launched = false;
  // A claim posted before the row could be written is released ("free to claim") below.
  let teamClaim: TeamClaimHandle | null = null;
  // THE SKIPPED LINE (team-claim-skip.ts): an item dropped here for the budget, a usage limit or AI not
  // ready says so on the PR head, once — only a first review or a moved head (a retry's or a same-head
  // comment burst's head already carries this Limn's own line). Posted in the background.
  const sayOnPr = a.retryOfReviewId == null && a.commentsAtMs == null;
  const sayNotReady = () => {
    if (!sayOnPr) return;
    postAutoSkipLinesLater(ctx, { accountId, prId }, async () => {
      const { runtimeStatusFor } = await import('../../ai/active-runtime.js');
      const provider = singleReviewProvider(ctx);
      return [{ provider, reason: 'not_ready', notSetUp: runtimeStatusFor(provider).runtime !== 'ready' }];
    });
  };
  try {
    // AI went away since the sweep (runtime removed, signed out): drop the item BEFORE its row
    // exists, or the PR's one automatic review is spent on a failure (ai-ready.ts).
    if (!agenticRunReady(ctx, 'review', singleReviewProvider(ctx))) {
      sayNotReady();
      return;
    }
    // An AUTOMATIC run goes to the DEFAULT provider (Settings → AI), read now — unless the workspace
    // asks for Claude + Codex (`auto_review_providers = 'both'`): then a PAIR when both can review,
    // else the one that can. ⚠ A provider LOCKED OUT by its usage limit (ai/usage-lockout.ts) never
    // starts an automatic run: a pair runs its other half alone; a single run moves to the other
    // provider when that one is ready, else the item is dropped with no row (a skip, not a failure).
    // A READER'S PRESS is the reader's choice: it is not moved.
    const detect = preflightFor(ctx);
    const nowMs = Date.now();
    const wantsPair = (await readAutoReviewProvidersForPr(ctx, accountId, prId)) === 'both';
    // ⚠ A PAIR drops a locked half EVEN ON A PRESS while the other half can run: that half would
    // fail at once (2026-11-03: six pressed Codex halves over the limit, nothing reviewed). Only when
    // every provider is locked does a press run anyway (the reader's choice).
    const pick = (lockedOk: boolean): AgentProviderId[] =>
      automaticRunProviders({
        // Settings → AI → Review: only the vendors switched on; "one vendor" = the first on and signed in.
        defaultProvider: reviewDefaultProvider(detect),
        pair: wantsPair,
        order: reviewProvidersEnabled(),
        ready: (p) => detect(p, 'review').status === 'ok',
        locked: (p) => !lockedOk && isLockedOut(p, nowMs),
      });
    let providers = pick(a.pressed === true && !wantsPair);
    if (providers.length === 0 && a.pressed) providers = pick(true);
    if (providers.length === 0) {
      ctx.log.info(`auto claude review pr ${prId}: skipped — no provider outside its usage limit`);
      // Each provider that would have run: over its usage limit (with its end), else not signed in.
      if (sayOnPr) {
        const wanted: AgentProviderId[] = wantsPair ? reviewProvidersEnabled() : [reviewDefaultProvider(detect)];
        const skips = wanted.flatMap((p): AutoSkip[] => {
          if (isLockedOut(p, nowMs)) return [{ provider: p, reason: 'usage_limit', untilMs: usageLockout(p, nowMs)?.untilMs ?? null }];
          // A pair half that is simply not signed in is not a skip of a review it would run.
          return wantsPair ? [] : [{ provider: p, reason: 'not_ready' }];
        });
        if (skips.length > 0) postAutoSkipLinesLater(ctx, { accountId, prId }, skips);
      }
      return;
    }
    let provider: AgentProviderId = providers[0]!;
    let pair: PairState | undefined =
      providers.length === 2
        ? { role: 'first', pairId: 0, secondProvider: providers[1]!, ...(a.pressed ? { pressed: true } : {}) }
        : undefined;
    // THE CLAUDE SPEND BUDGET (ai/budget.ts): over it, drop the item before its row exists — the
    // sweeper re-derives it once the budget is under its limit again.
    // A READER'S PRESS is not asked again: they chose it (the SPA's over-budget confirm ran).
    // EXTERNAL REPOS (db/external-repos.ts): no automatic run on an external repo's PR — dropped
    // like an off switch (the candidate read already leaves them out; this is the backstop).
    if (!a.pressed && !(await automationAllowedForPr(accountId, prId, ctx))) return;
    if (!a.pressed && !(await automaticRunAllowed(ctx, accountId, 'auto review', provider))) {
      if (sayOnPr) postAutoSkipLinesLater(ctx, { accountId, prId }, providers.map((p) => ({ provider: p, reason: 'budget' as const })));
      return;
    }
    const prCtx = await getReviewPrContext(ctx, prId, accountId);
    if (!prCtx?.headSha) return;
    // ONE RUN PER KEY: a person may have reviewed this head (and, for a comment-triggered
    // re-review, seen those comments) while the item waited. A RETRY goes ahead only while the
    // failed run it retries is still the latest row at this head.
    if (a.retryOfReviewId != null) {
      if (!(await isAutoRetryStillDue(ctx, prId, accountId, prCtx.headSha, a.retryOfReviewId, a.pressed === true))) return;
    } else if (await isAutoReReviewSettled(ctx, prId, accountId, prCtx.headSha, a.commentsAtMs ?? null)) return;
    // The vendor's Settings model (ai/run-profile.ts); a pair's second half takes its own at its start.
    let model = reviewRunModel(provider);
    // TEAM CLAIMS (team-claim.ts, always on): a teammate's Limn already holds
    // this head for this provider ⇒ drop the item with NO row (a skip is not a failure: no retry
    // count, no daily-cap use; the tab shows it from memory). Otherwise claim it. Never throws.
    // A PAIR claims per half, each on its own provider's context: a first half skipped this way is
    // a half that never started, so the second provider runs alone (and claims its own context).
    const headSha = prCtx.headSha;
    const claimFor = (pv: AgentProviderId) =>
      claimBeforeAutoRun(
        ctx,
        { accountId, prId, owner: prCtx.owner, name: prCtx.name, number: prCtx.number, headSha, provider: pv },
        { pressed: a.pressed === true },
      );
    let claim = await claimFor(provider);
    // ⚠ ON THE READER'S OWN PR a teammate's Limn holding the first half (Claude) IS the review
    // (2026-11-11, the owner: "my teammate has already run Claude, so I don't need to … if it's my PR,
    // do nothing and flag the issues"): the pair stands down — no Codex half alone. Their findings show
    // on the AI Review tab, and the reader's replies are judged by a replies pass (auto.ts, the held
    // head). On a teammate's PR the second half runs alone as before.
    // ⚠ THE STORY CHECK IS NOT HELD BY A REVIEW CLAIM (docs/TEAM-REVIEW.md § The story check's own
    // claim): this auto review was due, so the PR's tickets are kicked as if it had launched — the story
    // check claims its own `ensemble/story-check` line (ticket-review/story-claim.ts). A teammate without
    // story checks who has the review must not cost the PR its story check (the first check's onboarding
    // floor counts the kick).
    const kickStory = (): void => {
      try {
        autoLaunchHook?.(ctx, accountId, prId);
      } catch {
        /* the ticket sweep's kick must never break the PR review */
      }
    };
    if (claim.kind === 'skip' && pair?.secondProvider && (await ownPrSafe(ctx, accountId, prId))) {
      ctx.log.info(`auto claude review pr ${prId}: own PR, a teammate's Ensemble has ${provider}: standing down`);
      kickStory();
      return;
    }
    if (claim.kind === 'skip' && pair?.secondProvider) {
      provider = pair.secondProvider;
      model = reviewRunModel(provider);
      pair = undefined;
      claim = await claimFor(provider);
    }
    if (claim.kind === 'skip') {
      kickStory();
      return;
    }
    teamClaim = claim.kind === 'run' ? claim.handle : null;
    // No stories: the PR's tickets are checked by the ticket review's own sweep, never here.
    const reviewId = await insertQueuedReview(
      ctx,
      prId,
      prCtx.headSha,
      model,
      accountId,
      [],
      'auto',
      provider,
      false,
      pair ? { role: 'first' } : null,
    );
    if (pair) pair.pairId = reviewId;
    if (teamClaim) await saveTeamClaimRecord(ctx, reviewId, teamClaim.record, teamClaim).catch(() => {});
    reviewIdByPr.set(prId, reviewId);
    startingAuto.delete(prId);
    launched = true;
    launch({
      ctx,
      accountId,
      reviewId,
      prId,
      model,
      provider,
      headSha: prCtx.headSha,
      prCtx,
      trigger: 'auto',
      ...(teamClaim ? { teamClaim } : {}),
      ...(pair ? { pair } : {}),
    });
    try {
      autoLaunchHook?.(ctx, accountId, prId);
    } catch {
      /* the ticket sweep's kick must never break the PR review */
    }
  } catch (err) {
    ctx.log.error(
      { err },
      `auto claude review pr ${prId} could not start: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    if (!launched) {
      if (teamClaim) void finishTeamClaim(ctx, teamClaim, null, { kind: 'unfinished' });
      startingAuto.delete(prId);
      claimed.delete(prId);
      pump();
      pumpPeers();
    }
  }
}

/** `readerIsPrAuthor`, never throwing (a test's partial mock of team-claim.js has no such export). */
async function ownPrSafe(ctx: AgentContext, accountId: number, prId: number): Promise<boolean> {
  try {
    return await readerIsPrAuthor(ctx, accountId, prId);
  } catch {
    return false;
  }
}

function launch(item: QueueItem): void {
  const { ctx, prId, reviewId } = item;
  // A pair's second half runs BESIDE its first (same PR): the first keeps the per-PR seat.
  const besideFirst = item.pair?.role === 'second' && runningItems.get(prId)?.pair?.pairId === item.pair.pairId;
  if (besideFirst) pairPartners.set(prId, item);
  else {
    runningItems.set(prId, item);
    reviewIdByPr.set(prId, reviewId);
  }
  const controller = new AbortController();
  controllers.set(reviewId, controller);

  item.lastProgressMs = Date.now();
  item.wokeAtMs = null;
  startWatchdog();
  // A run that ignores its abort is released anyway (the watchdog's FORCE_RELEASE_MS): the pipeline
  // races this, so the end and the seat's release below still run.
  const hardStop = new Promise<boolean>((resolve) => {
    item.forceStop = () => resolve(false);
  });
  const emit = (progress: ClaudeReviewProgress): void => {
    item.lastProgressMs = Date.now();
    progressByReview.set(reviewId, progress);
    // The PR's stream follows the half in the per-PR seat; a partner's progress is kept for when
    // it moves there.
    if (runningItems.get(prId) === item) emitReviewStream(prId, { type: 'progress', status: 'running', reviewId, progress });
  };
  emit({ phase: 'fetching_diff' });
  // TEAM CLAIMS: renew the pending line while the run goes; the final line is posted in `finally`.
  if (item.teamClaim) startTeamClaimRenew(ctx, item.teamClaim);
  // A PAIR'S SECOND HALF STARTS NOW, beside the first (its slot is held while its row is written).
  if (item.pair?.role === 'first' && item.pair.secondProvider != null && item.pair.second == null && item.pair.notStarted == null) {
    item.pair.secondStarting = true;
    startingPair.set(prId, item);
    markPairBusy(item.pair.pairId, true);
    void startPairSecond(item);
  }

  // Did this run end the whole job (an ordinary run, or the LAST half of a pair)?
  let ends = true;
  void Promise.race([runPipeline(item, controller, emit), hardStop])
    .then((succeeded) => {
      item.succeeded = succeeded;
      // The reader's stop (a watchdog interrupt aborts too, but it is a failure, not a stop).
      item.aborted = controller.signal.aborted && item.interrupt == null;
    })
    .catch(async (err) => {
      // Unexpected error in prepare/persist (runReview itself never throws). Record it.
      ctx.log.error(
        { err },
        `claude review pr ${prId} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      await markReviewFailed(ctx, reviewId, err instanceof Error ? err.message : String(err)).catch(
        () => {},
      );
      item.succeeded = false;
    })
    .then(async () => {
      // ⚠ Set and read in ONE synchronous step: exactly one half of a pair sees the other ended.
      item.done = true;
      if (!item.pair) {
        item.autoPosted = runEnded(item, { reviewId, succeeded: item.succeeded === true });
        return;
      }
      if (pairPartnerOpen(item)) {
        ends = false;
        return;
      }
      // ⚠ A PAIR'S END: the two halves become ONE review BEFORE anything is posted (pair-consolidate.ts).
      // Still inside the run (slot, claim and stream held), so the tab shows "Merging the two reviews…".
      await endPair(item, emit);
    })
    .catch((err) => {
      ctx.log.error({ err }, `claude review pr ${prId}: ending the run failed`);
    })
    .finally(() => {
      // TEAM CLAIMS: the run's final line. A pair's half keeps its line (still renewed) until the
      // pair ends: then both get theirs, counted from the pair's ONE post.
      if (ends) {
        if (item.pair) for (const half of pairHalves(item)) finishItemClaim(half);
        else finishItemClaim(item);
      }
      controllers.delete(reviewId);
      progressByReview.delete(reviewId);
      if (pairPartners.get(prId) === item) pairPartners.delete(prId);
      else if (runningItems.get(prId) === item) {
        runningItems.delete(prId);
        reviewIdByPr.delete(prId);
        // The partner still running takes the per-PR seat (status, cancel, the stream).
        const partner = pairPartners.get(prId);
        if (partner) {
          pairPartners.delete(prId);
          runningItems.set(prId, partner);
          reviewIdByPr.set(prId, partner.reviewId);
          const progress = progressByReview.get(partner.reviewId);
          if (progress) emitReviewStream(prId, { type: 'progress', status: 'running', reviewId: partner.reviewId, progress });
        }
      }
      if (ends) {
        claimed.delete(prId);
        emitDone(ctx, prId, item.accountId, reviewId);
        if (item.pair) startPairCover(item);
      }
      pump();
      pumpPeers();
    });
}

/**
 * THE COVER PASS `endPair` decided on, started once the pair's seat is released — and THEN the pair's
 * run-end hooks (auto-post, Slack, Sonar, diagrams, auto fix), with what the cover left open or
 * unchecked (`pairCoverHold`) holding the verdict. ⚠ The pair always posts: a cover that fails, is
 * skipped (budget, busy, refused) or runs past `COVER_WAIT_MAX_MS` still ends in `runEnded`, its
 * findings then unchecked (no approval while a warning-or-above one is open). Never throws.
 */
function startPairCover(item: QueueItem): void {
  const [first] = pairHalves(item) as [QueueItem];
  const p = first.pair;
  const cover = p?.cover;
  if (!p || !cover) return;
  p.cover = undefined;
  // ⚠ Held from now (synchronously, before the pair's seat is visibly free) until the cover ends: the
  // auto fix queue must not seed from the half that succeeded while the cover still runs.
  markPairCovering(p.pairId, true);
  void (async () => {
    let out: AutoPostOutcome | null = null;
    let hold: PairCoverHold | null = null;
    try {
      const m = await import('./replies-check.js');
      const { result, coverReviewId } = await m.runCoverCheck(first.ctx, {
        accountId: first.accountId,
        prId: first.prId,
        survivor: cover.survivor,
        failed: cover.failed,
        trigger: first.trigger,
        pressed: first.trigger === 'manual' || p.pressed === true,
        pairId: p.pairId,
      });
      if (result.outcome === 'queued') first.ctx.log.info(`claude review pr ${first.prId}: ${cover.survivor} checked ${cover.failed}'s open findings (run ${result.reviewId})`);
      hold = await m.pairCoverHold(first.ctx, {
        accountId: first.accountId,
        prId: first.prId,
        failed: cover.failed,
        survivor: cover.survivor,
        coverReviewId,
      });
    } catch (err) {
      first.ctx.log.warn(`claude review pr ${first.prId}: cover check: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      // Released BEFORE the run-end hooks: their auto fix kick then reads the finished cover.
      markPairCovering(p.pairId, false);
    }
    try {
      out = await runEnded(first, { ...cover.end, cover: hold });
    } catch (err) {
      first.ctx.log.warn(`claude review pr ${first.prId}: after the cover check: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      cover.posted(out);
    }
  })();
}

/** Both halves of the pair `item` belongs to (the first, then the second when it ran). */
function pairHalves(item: QueueItem): QueueItem[] {
  const p = item.pair;
  if (!p) return [item];
  const first = p.role === 'first' ? item : p.first;
  const second = p.role === 'second' ? item : p.second;
  return [first, second].filter((h): h is QueueItem => h != null);
}

/**
 * THE PAIR'S END, run by whichever half ended last (or by the second half's start when it could not
 * start and the first had already ended): consolidate the two into ONE review, then the run-end
 * hooks ONCE, on the second half when it succeeded (the first riding the one post), else on the
 * first when that succeeded — ⚠ then only AFTER the cover pass of the failed half (`startPairCover`).
 * Never throws.
 */
async function endPair(item: QueueItem, emit: ((p: ClaudeReviewProgress) => void) | null): Promise<void> {
  const [first, second = null] = pairHalves(item) as [QueueItem, QueueItem?];
  const p = first.pair!;
  const notStarted = second == null && p.secondProvider != null ? notStartedHalf(p.secondProvider, p.notStarted ?? 'error') : null;
  if (emit && first.succeeded === true && second?.succeeded === true) emit({ phase: 'merging' });
  markPairBusy(p.pairId, true);
  try {
    await consolidatePair(first.ctx, {
      accountId: first.accountId,
      prId: first.prId,
      pairId: p.pairId,
      secondId: second?.reviewId ?? null,
      ...(notStarted ? { notStarted } : {}),
    });
  } catch (err) {
    first.ctx.log.warn(`claude review pr ${first.prId}: consolidating the pair failed: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    markPairBusy(p.pairId, false);
  }
  const end: RunEnd =
    second?.succeeded === true
      ? { reviewId: second.reviewId, succeeded: true, ...(first.succeeded === true ? { pairFirstReviewId: first.reviewId } : {}) }
      : first.succeeded === true
        ? { reviewId: first.reviewId, succeeded: true }
        : { reviewId: (second ?? first).reviewId, succeeded: false };
  // ONE HALF FAILED: the other covers its open findings FIRST (started once the seat is released,
  // `startPairCover`), and the run-end hooks — the one auto-post above all — wait for it, so what it
  // finds still open holds the verdict. Both halves succeeded ⇒ no cover, no wait, no extra cost.
  const cover = coverTarget({
    firstProvider: first.provider,
    secondProvider: p.secondProvider ?? null,
    firstSucceeded: first.succeeded === true,
    secondSucceeded: second ? second.succeeded === true : null,
    notStarted: p.notStarted ?? null,
    stopped: p.stopped === true || first.aborted === true || second?.aborted === true,
  });
  if (cover && end.succeeded) {
    let posted: (out: AutoPostOutcome | null) => void = () => {};
    const autoPosted = new Promise<AutoPostOutcome | null>((resolve) => {
      posted = resolve;
    });
    p.cover = { ...cover, end, posted };
    for (const half of pairHalves(item)) half.autoPosted = autoPosted;
    return;
  }
  const autoPosted = runEnded(first, end);
  for (const half of pairHalves(item)) half.autoPosted = autoPosted;
}

function emitDone(ctx: AgentContext, prId: number, accountId: number, reviewId: number): void {
  void getLatestClaudeReview(ctx, prId, accountId)
    .then((latest) => emitReviewStream(prId, { type: 'done', status: latest?.status ?? 'failed', reviewId }))
    .catch(() => emitReviewStream(prId, { type: 'done', status: 'failed', reviewId }));
}

/** What a run's end announces: the run the hooks act on, whether it succeeded, and (a pair whose two
 *  halves succeeded) the first half, so auto-posting sends ONE review for both. */
interface RunEnd {
  reviewId: number;
  succeeded: boolean;
  pairFirstReviewId?: number | null;
  // A pair with a failed half: what its cover pass left open or unchecked (holds the auto verdict).
  cover?: PairCoverHold | null;
}

/** What `runEnded` reads off the run: a live queue item, or a pair ended at boot (`finishInterruptedPairs`). */
type RunEndedItem = Pick<QueueItem, 'ctx' | 'accountId' | 'prId' | 'trigger' | 'headSha' | 'postOnFinish'> &
  Partial<Pick<QueueItem, 'prCtx'>>;

/** After a run (or a whole pair): the Slack signal, diagrams and the auto hooks — ONCE per pair.
 *  Returns the auto-post it started (null when none), which the team claim's final line waits for.
 *  `slackSignal: false` (a pair ended at boot): no Slack "ran" signal — the platform is not bound yet
 *  at the startup reconcile, and an event signal is announced only when seen live. */
function runEnded(item: RunEndedItem, end: RunEnd, opts: { slackSignal?: boolean } = {}): Promise<AutoPostOutcome | null> {
  let autoPosted: Promise<AutoPostOutcome | null> = Promise.resolve(null);
  const { ctx, prId } = item;
  const { reviewId, succeeded } = end;
  // EVENT HOOK (the Slack "Claude Review ran" signal). Announced for every SUCCEEDED run with
  // its trigger; the listener posts for AUTO runs only (platform/slack/signals.ts) — a run the
  // reader started never reaches Slack. Fire-and-forget, never thrown into the review. A pair
  // announces ONCE, at its end.
  if (succeeded && opts.slackSignal !== false) {
    emitClaudeReviewCompleted({
      accountId: item.accountId,
      prId,
      reviewId,
      trigger: item.trigger,
    });
  }
  // SEQUENCE DIAGRAMS (review/diagrams/): every SUCCEEDED run, manual OR auto, may queue the PR's
  // diagram and its stories' — a SEPARATE process in the shared slot pool. Fire-and-forget; the
  // trigger never throws and only queues, so it can neither block nor fail this review.
  if (succeeded) {
    void import('../diagrams/trigger.js')
      .then(async (m) =>
        m.logTriggerLimits(
          ctx,
          prId,
          await m.maybeDrawDiagramsAfterReview(ctx, { accountId: item.accountId, prId, reviewTrigger: item.trigger }),
        ),
      )
      .catch((err) =>
        ctx.log.warn(`sequence diagrams pr ${prId}: ${err instanceof Error ? err.message : String(err)}`),
      );
  }
  // AUTO FIX: a SUCCEEDED auto run may start a review-seeded fix on the reader's OWN PR
  // (coding/ai-fix/auto-fix.ts decides; nothing is pushed). Fire-and-forget, never awaited and
  // never thrown into the review: a fix that fails to start costs the fix only.
  // "REVIEW AND POST": a MANUAL run the reader started with the split button's "Review and post"
  // posts through the SAME auto-post path (the press stands in for the workspace switch; the run's
  // stored `post_on_finish` is re-read there). Nothing else of the auto hooks runs for it.
  if (succeeded && item.trigger !== 'auto' && item.postOnFinish === true) {
    autoPosted = import('./auto-post.js')
      .then((m) =>
        m.maybeAutoPostReview(ctx, {
          accountId: item.accountId,
          prId,
          reviewId,
          ...(end.pairFirstReviewId != null ? { pairFirstReviewId: end.pairFirstReviewId } : {}),
          ...(coverHoldCounts(end.cover) ? { cover: end.cover } : {}),
        }),
      )
      .catch((err) => {
        ctx.log.warn(`review and post pr ${prId}: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      });
    // TEAM CLAIMS, MANUAL (gap 4): the review this press posted holds its commit for each model in it.
    const runs = end.pairFirstReviewId != null ? [end.pairFirstReviewId, reviewId] : [reviewId];
    void autoPosted.then((out) => markManualPostLines(ctx, item, runs, out)).catch(() => {});
  }
  // TEAM CLAIMS, MANUAL (gap 4): a teammate's "is reviewing" line stored at this run's start is read
  // again now, so it does not outlive their run. DB only when none is stored.
  if (item.trigger !== 'auto' && item.prCtx != null) {
    const t = manualClaimTarget(item, item.prCtx);
    void import('./team-claim-manual.js')
      .then((m) => m.refreshTeammateLinesAfterRun(ctx, t))
      .catch(() => {});
  }
  // "RESOLVE MY LIMN THREADS WHEN ADDRESSED" (auto-resolve.ts path B): a manual "Review only" run on
  // the reader's OWN PR closes the reader's own Limn threads its follow-up judged fixed. The auto and
  // "Review and post" paths reach the same writer through `maybeAutoPostReview`. A pair: both halves,
  // first then second (each thread is claimed once). Fire-and-forget; never thrown into the review.
  if (succeeded && item.trigger !== 'auto' && item.postOnFinish !== true) {
    const runs = end.pairFirstReviewId != null ? [end.pairFirstReviewId, reviewId] : [reviewId];
    void import('./auto-resolve.js')
      .then(async (m) => {
        for (const id of runs) await m.maybeAutoResolveFindings(ctx, { accountId: item.accountId, prId, reviewId: id });
      })
      .catch((err) =>
        ctx.log.warn(`resolve own threads pr ${prId}: ${err instanceof Error ? err.message : String(err)}`),
      );
  }
  if (succeeded && item.trigger === 'auto') {
    // AUTO-POSTING: post the run's findings to GitHub when the workspace switched it on
    // (./auto-post.ts decides; it never throws and never retries). Independent of the fix. A pair
    // whose halves both succeeded posts ONE review for both (`pairFirstReviewId`).
    autoPosted = import('./auto-post.js')
      .then((m) =>
        m.maybeAutoPostReview(ctx, {
          accountId: item.accountId,
          prId,
          reviewId,
          ...(end.pairFirstReviewId != null ? { pairFirstReviewId: end.pairFirstReviewId } : {}),
          ...(coverHoldCounts(end.cover) ? { cover: end.cover } : {}),
        }),
      )
      .catch((err) => {
        ctx.log.warn(`auto post pr ${prId}: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      });
    // The head's SonarCloud issues as ONE GitHub review (inline where it can), under the same switch (its own kind).
    void import('../../sonar/post.js')
      .then((m) => m.maybeAutoPostSonar(ctx, { accountId: item.accountId, prId, headSha: item.headSha }))
      .catch((err) =>
        ctx.log.warn(`sonar auto post pr ${prId}: ${err instanceof Error ? err.message : String(err)}`),
      );
    // THE AUTO FIX QUEUE decides (auto-fix-queue.ts): it may start the fix now, or wait for the head's CI.
    void import('../../coding/ai-fix/auto-fix-queue.js')
      .then((m) => m.evaluateAutoFix(ctx, { accountId: item.accountId, prId, cause: 'review' }))
      .catch((err) =>
        ctx.log.warn(
          `auto fix pr ${prId}: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
  }
  return autoPosted;
}

/** The "reviewed" line(s) for a review a manual press posted (team-claim-manual.ts). Never throws. */
async function markManualPostLines(
  ctx: AgentContext,
  item: RunEndedItem,
  runIds: number[],
  out: AutoPostOutcome | null,
): Promise<void> {
  if (out?.kind !== 'done' || out.record.githubReviewId == null) return;
  const prCtx = item.prCtx ?? (await getReviewPrContext(ctx, item.prId, item.accountId));
  if (!prCtx) return;
  const runs: Array<{ provider: AgentProviderId; comments: number }> = [];
  for (const id of runIds) {
    const review = await getClaudeReviewById(ctx, id, item.accountId);
    if (!review) continue;
    const s = reviewedLineSummary(out, review);
    runs.push({ provider: aiRunProvider(review.provider, review.model), comments: s.comments ?? 0 });
  }
  const m = await import('./team-claim-manual.js');
  await m.markPostedReviewLines(ctx, manualClaimTarget(item, prCtx), {
    runs,
    verdict: out.record.verdict?.submitted ?? null,
    reviewUrl: postedReviewUrl(prCtx.owner, prCtx.name, prCtx.number, out.record.githubReviewId),
  });
}

/** TEAM CLAIMS: stop renewing an ended run's line and post its final one (never throws). */
function finishItemClaim(item: QueueItem): void {
  const handle = item.teamClaim;
  if (!handle) return;
  item.teamClaim = undefined;
  stopTeamClaimRenew(handle);
  void finishAutoRunClaim(item.ctx, item, handle, item.succeeded === true, item.autoPosted ?? Promise.resolve(null));
}

/** The team claim's final line for an ended auto run (team-claim.ts steps 4-5). Never throws. A
 *  pair's ONE post holds both halves' findings: each half's line counts only its own. */
async function finishAutoRunClaim(
  ctx: AgentContext,
  item: QueueItem,
  handle: TeamClaimHandle,
  succeeded: boolean,
  autoPosted: Promise<AutoPostOutcome | null>,
): Promise<void> {
  try {
    if (!succeeded) {
      await finishTeamClaim(ctx, handle, item.reviewId, { kind: 'unfinished' });
      return;
    }
    const out = await autoPosted;
    const review = await getClaudeReviewById(ctx, item.reviewId, item.accountId);
    const s = reviewedLineSummary(out, review);
    const reviewUrl =
      s.onGithub && out?.kind === 'done'
        ? postedReviewUrl(item.prCtx.owner, item.prCtx.name, item.prCtx.number, out.record.githubReviewId)
        : null;
    await finishTeamClaim(ctx, handle, item.reviewId, { kind: 'succeeded', comments: s.comments, reviewUrl, verdict: s.verdict });
  } catch (err) {
    ctx.log.warn(`team claim pr ${item.prId}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * THE PAIR'S SECOND HALF, started as its first LAUNCHES (the two run at the same time and see nothing
 * of each other; the code dedupe and the merge pass run at the pair's end): its own row (same head,
 * model depth and trigger; the provider the pair resolved at its start), then an ordinary launch
 * beside the first. An AUTO pair asks the spend budget for it too (unless a reader's press queued
 * it). If it cannot start, the pair ends on its first half (now, when the first already ended).
 */
async function startPairSecond(first: QueueItem): Promise<void> {
  const { ctx, accountId, prId } = first;
  const pair = first.pair!;
  const provider = pair.secondProvider!;
  let launched = false;
  let teamClaim: TeamClaimHandle | null = null;
  // Why the second half did not start (the pair's one review names it).
  let why: 'budget' | 'claimed' | 'stopped' | 'error' = 'error';
  try {
    if (first.trigger === 'auto' && !pair.pressed && !(await automaticRunAllowed(ctx, accountId, 'auto review (second half)', provider))) {
      why = 'budget';
      return;
    }
    // TEAM CLAIMS: an AUTO pair's second half claims its OWN provider's context. A teammate's Limn
    // holding it ⇒ this half never starts (no row), and the pair ends on its first half.
    if (first.trigger === 'auto') {
      const claim = await claimBeforeAutoRun(
        ctx,
        {
          accountId,
          prId,
          owner: first.prCtx.owner,
          name: first.prCtx.name,
          number: first.prCtx.number,
          headSha: first.headSha,
          provider,
        },
        { pressed: pair.pressed === true },
      );
      if (claim.kind === 'skip') {
        why = 'claimed';
        return;
      }
      teamClaim = claim.kind === 'run' ? claim.handle : null;
    }
    if (pair.stopped) {
      why = 'stopped';
      return;
    }
    // ITS vendor's Settings model (ai/run-profile.ts), which may differ from the first half's.
    const model = reviewRunModel(provider);
    const reviewId = await insertQueuedReview(
      ctx,
      prId,
      first.headSha,
      model,
      accountId,
      [],
      first.trigger,
      provider,
      first.fresh === true,
      { role: 'second', pairId: pair.pairId },
      null,
      first.postOnFinish === true,
    );
    if (teamClaim) await saveTeamClaimRecord(ctx, reviewId, teamClaim.record, teamClaim).catch(() => {});
    const second: QueueItem = {
      ctx,
      accountId,
      reviewId,
      prId,
      model,
      provider,
      headSha: first.headSha,
      prCtx: first.prCtx,
      trigger: first.trigger,
      ...(first.fresh ? { fresh: true } : {}),
      ...(first.postOnFinish ? { postOnFinish: true } : {}),
      ...(teamClaim ? { teamClaim } : {}),
      pair: { role: 'second', pairId: pair.pairId, first },
    };
    startingPair.delete(prId);
    pair.second = second;
    pair.secondStarting = false;
    launched = true;
    // Both halves' rows are running now; the end (`endPair`) marks the merge itself.
    markPairBusy(pair.pairId, false);
    launch(second);
  } catch (err) {
    ctx.log.error(
      { err },
      `claude review pr ${prId}: the pair's second review could not start: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    if (!launched) {
      startingPair.delete(prId);
      pair.secondStarting = false;
      pair.notStarted = why;
      // TEAM CLAIMS: a claim this half posted before its row could be written is released.
      if (teamClaim) void finishTeamClaim(ctx, teamClaim, null, { kind: 'unfinished' });
      if (first.done === true) {
        // The first already ended (and left the pair's end to this half): end it on the first, stored
        // as the pair's one review (naming the half that did not start) BEFORE anything is posted.
        await endPair(first, null);
        finishItemClaim(first);
        claimed.delete(prId);
        emitDone(ctx, prId, accountId, first.reviewId);
        startPairCover(first);
      } else {
        markPairBusy(pair.pairId, false);
      }
      pump();
      pumpPeers();
    }
  }
}

async function runPipeline(
  item: QueueItem,
  controller: AbortController,
  emit: (p: ClaudeReviewProgress) => void,
): Promise<boolean> {
  // Resolves true when the run was saved as SUCCEEDED (the auto-fix hook in `launch` reads it).
  const { ctx, reviewId, prCtx, model } = item;

  const prep = await ctx.review.prepareReview({
    owner: prCtx.owner,
    name: prCtx.name,
    prNumber: prCtx.number,
  });

  emit({ phase: 'deciding' });
  const decision = decideReviewMode(prep.fileMetrics);
  await markReviewRouted(ctx, reviewId, decision.mode, decision.reason);

  // 'skip' — nothing substantive to review. Synthesize a succeeded run, no agent turns.
  if (decision.mode === 'skip') {
    emit({ phase: 'persisting' });
    await saveReviewSuccess(ctx, reviewId, {
      scope: null,
      summary: skipSummary(decision.reason.changedFiles),
      verdict: 'COMMENT',
      costUsd: null,
      inputTokens: null,
      outputTokens: null,
      numTurns: 0,
      diffBytes: prep.diffBytes,
      diffCapped: prep.diffCapped,
      excludedFiles: prep.excludedFiles,
      findings: [],
    });
    // ⚠ A MANUAL run still judges the threads. A skip run reads no code, so it carries no thread
    // block; a person who pressed Review expects the open threads judged, so Check threads (its own
    // process, claim and caps — it judges only what changed and refuses with no model when nothing
    // did) starts in its place. Auto runs are unchanged: their comment bursts already route there.
    if (item.trigger === 'manual' && item.pair?.role !== 'second') {
      void import('./thread-check.js')
        .then((m) => m.startThreadCheckBesideManualReview(ctx, item.accountId, item.prId, item.provider))
        .catch((err) =>
          ctx.log.warn(`thread check beside skip pr ${item.prId}: ${err instanceof Error ? err.message : String(err)}`),
        );
    }
    return true;
  }

  const mode = decision.mode; // 'diff_only' | 'worktree'

  // ---- follow-up on the previous review ----
  // A DB error here throws on purpose: it fails before any model spend and the error shows.
  // Earlier findings SETTLED BY A REPLY (settled-by-reply.ts): an earlier review ACCEPTED a
  // person's reply on the thread. They leave the follow-up, the prompt tells the model not to raise
  // them again, and a new finding repeating one is dropped below. ⚠ A thread merely RESOLVED after a
  // reply is no longer settled on sight: it is judged like an open one (follow-up.ts).
  // ⚠ A FROM-SCRATCH run (`item.fresh`) reads NONE of it: no settled list, no previous review, no
  // carried findings — it reviews as if it were the first run on the PR.
  const fresh = item.fresh === true;
  const settled = fresh ? [] : await loadSettledByReplyFindings(ctx, item.prId, item.accountId, reviewId);
  const settledIds = new Set(settled.map((f) => f.id));
  const ownPrior = fresh
    ? null
    : await loadPriorReviewForFollowUp(ctx, item.prId, item.accountId, reviewId, settledIds, item.provider, item.pair != null);
  // THE PR AUTHOR'S OWN POSTED REVIEW (teammate-anchor.ts): when it is the latest full review at or
  // before this head, the follow-up anchors on it and the reader's own previous review is carried.
  // A failure here costs the anchor only: the run follows up on its own chain, as before.
  let authorAnchor: Awaited<ReturnType<typeof loadAuthorReviewAnchor>> = null;
  if (!fresh) {
    try {
      authorAnchor = await loadAuthorReviewAnchor(ctx, item.prId, item.accountId, item.headSha, reviewId);
    } catch (err) {
      ctx.log.warn(
        `claude review pr ${item.prId}: author's review not read: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  const anchored: PriorReviewForFollowUp | null =
    authorAnchor && authorAnchor.findings.length > 0 ? mergeAuthorAnchor(authorAnchor, ownPrior, settledIds) : ownPrior;
  // A TEAMMATE'S STANDING REQUEST FOR CHANGES (teammate-anchor.ts `loadStandingBlockAnchors`): its
  // findings join as carried, so this run checks them too. A failure costs those findings only.
  let blocks: Awaited<ReturnType<typeof loadStandingBlockAnchors>> = [];
  if (!fresh) {
    try {
      blocks = await loadStandingBlockAnchors(ctx, item.prId, item.accountId, authorAnchor?.reviewId ?? null, item.headSha);
    } catch (err) {
      ctx.log.warn(
        `claude review pr ${item.prId}: teammates' standing reviews not read: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  const prior: PriorReviewForFollowUp | null = mergeStandingBlocks(anchored, blocks, settledIds);
  // The follow-up names a teammate when THEIR review anchors it: the author's, else (no review of the
  // reader's at all) the newest standing block's.
  const teammateAnchor =
    authorAnchor && anchored !== ownPrior
      ? authorAnchor.teammate
      : anchored == null && prior != null
        ? ((prior as { teammate?: { userId: number; login: string } }).teammate ?? null)
        : null;
  // BACKWARD COMPATIBILITY: findings the RETIRED settle-on-sight rule took out of the chain were
  // never judged. Load them as carried items; only the ones whose thread is resolved WITH a
  // person's reply are kept (below), so they are judged once like any other.
  const unjudged = prior
    ? await loadUnjudgedReplyFindings(
        ctx,
        item.prId,
        item.accountId,
        reviewId,
        new Set([...settledIds, ...prior.findings.map((f) => f.id)]),
      )
    : [];
  // People's replies on the earlier findings' threads (finding-replies.ts): Claude may accept a
  // reasonable one or push back once. A failure costs the replies only (and the unjudged ones,
  // which need a resolved thread with a reply to be sent at all).
  if (prior && prior.findings.length + unjudged.length > 0) {
    const attached = await attachFindingThreads(ctx, item.accountId, item.prId, [...prior.findings, ...unjudged]);
    const own = new Set(prior.findings.map((f) => f.id));
    prior.findings = [
      ...attached.filter((f) => own.has(f.id)),
      ...attached.filter((f) => !own.has(f.id) && isResolvedWithReplies(f)),
    ];
  }
  const plan: FollowUpPlan | null =
    prior && prior.findings.length > 0 ? selectPriorFindings(prior, item.headSha) : null;
  // "What changed since that review" — ONE compare call (never throws; wrapped anyway), only
  // when the head actually moved. Nothing is stored; a failure (force-push, 404, rate limit)
  // degrades to judging against the full diff.
  // ⚠ The path filter is CLIENT-side (github/compare.ts), so widening it costs nothing — and it
  // must include the earlier findings' own files: a push that REVERTS a flagged file drops it
  // out of the PR's changed files, and filtering on those alone would hide the revert and tell
  // the model the file did not change.
  let since: CompareDiffResult | null = null;
  if (plan?.headMoved) {
    try {
      since = await ctx.github.fetchCompareDiff(item.accountId, {
        owner: prCtx.owner,
        name: prCtx.name,
        baseSha: plan.priorHeadSha,
        headSha: item.headSha,
        paths: [...new Set([...prep.changedFiles, ...plan.sent.map((s) => s.finding.path)])],
        maxPatchChars: SINCE_PATCH_CHARS,
      });
    } catch {
      since = null;
    }
  }

  // ---- what an earlier run already decided (threads; only new commits change them) ----
  // A from-scratch run judges every thread afresh: nothing carries or locks.
  const priorRun = fresh ? null : await loadPriorRunForCarry(ctx, item.prId, item.accountId, reviewId);

  // ---- the OTHER reviewers' open threads (people and review bots; never Limn's own) ----
  // A failure here costs the thread block only, never the review.
  let threadPlan: ThreadPlan | null = null;
  const loadThreads = ctx.queries.loadReviewThreads?.bind(ctx.queries);
  if (loadThreads) {
    try {
      const loaded = await loadThreads(item.accountId, item.prId);
      // The comment half of the auto re-review key: what this run saw (auto.ts).
      await markReviewCommentsSeen(ctx, reviewId, loaded.newestCommentAt);
      // The prior judgements are THE ONE FOLD (the previous review with any later Check threads run
      // over it), so a check's newer judgement carries and locks exactly like a review's.
      // ⚠ Only judgements THIS run's provider made carry or lock: a Codex run after a Claude one
      // (or the reverse) judges every thread afresh, so it never wears the other's verdicts.
      const provider = item.provider;
      const current = fresh
        ? undefined
        : (
            await currentThreadAssessmentsForPrs(ctx, item.accountId, [item.prId], { beforeReviewId: reviewId })
          ).get(item.prId);
      const priorRunSame =
        priorRun && aiRunProvider(priorRun.provider, priorRun.model) === provider ? priorRun.threadAssessments : null;
      threadPlan = planThreadReview(
        loaded.threads,
        item.headSha,
        current ? priorAssessmentsForProvider(current, provider) : priorRunSame,
      );
    } catch (err) {
      ctx.log.warn(
        `claude review pr ${item.prId}: review threads not loaded: ${err instanceof Error ? err.message : String(err)}`,
      );
      threadPlan = null;
    }
  }

  // ⚠ NO CI. Failing checks are explained by the CI review, its own process (review/ci-review/);
  // this run neither reads logs nor stores `ci_failures` (older rows keep theirs as history).

  // ---- other PRs that go with this one (read-only, for cross-repo interactions; docs/CLAUDE-REVIEW.md
  // § Peers): the ticket's, the related repos', or — when this machine has neither — found on GitHub.
  // A DEEP review checks them out; a DIFF-ONLY one gets a summary (files + part of each diff). Both get
  // THE LOOKUP TOOLS, to read any other PR of the owner during the run. ----
  const peerPlan = await reviewPeerPlan(item);
  const peers = mode === 'worktree' ? peerPlan.peers : [];
  const lookup = await peerLookupForPr(ctx, item.accountId, item.prId);
  const summaries = mode === 'worktree' ? [] : await diffOnlyPeerSummaries(ctx, item.accountId, peerPlan.peers);

  // ---- SonarCloud (docs/SONARCLOUD.md § Claude Review): the head's snapshot, read now or reused.
  // Only when the PR's workspace has SonarCloud set up; never throws — a failure is a stored, named
  // state the tab shows, and costs this block only. ----
  const sonarSnap = await ensureSonarSnapshot(ctx, item.accountId, item.prId, item.headSha, {
    log: { warn: (m) => ctx.log.warn(m) },
  });
  // Issues, or a gate that did not pass (its conditions and their files are evidence too).
  const sonar = sonarSnap?.state === 'ok' && sonarHasContent(sonarSnap) ? sonarSnap : null;

  // A pair's halves run AT THE SAME TIME and are shown nothing of each other (2026-11-01: two
  // independent reviews find more than one told to skip what the other raised). The prompt seam
  // still takes a pair block (`pushPairSection`), now never sent.
  const pairInput: PromptPairInput | null = null;

  // ---- the tickets' OPEN POINTS (docs/CLAUDE-REVIEW.md § Open points): the PR's tickets are read
  // again from the tracker first (they change while a ticket is in flight; tracker/open-points-pr.ts).
  // Never throws; none ⇒ no section, and prompt and tool shape are exactly as before. ----
  const openPointsPlan = await reviewOpenPointsFor(item);

  // ---- THE PUSH SUMMARY (docs/CLAUDE-REVIEW.md § Push summaries): the pushes since the previous
  // full review, summarised by this run's own result (no extra model run). None when the head did not
  // move, or when no honest diff of the pushes can be had. A failure costs the summary only. ----
  let pushes: Awaited<ReturnType<typeof planPushes>> = null;
  try {
    pushes = await planPushes({
      prevHead: await previousFullReviewHead(ctx, item.accountId, item.prId, reviewId),
      headSha: item.headSha,
      followUp: plan?.headMoved ? { priorHeadSha: plan.priorHeadSha, since } : null,
      fetchSince: (baseSha) =>
        ctx.github.fetchCompareDiff(item.accountId, {
          owner: prCtx.owner,
          name: prCtx.name,
          baseSha,
          headSha: item.headSha,
          paths: prep.changedFiles,
          maxPatchChars: SINCE_PATCH_CHARS,
        }),
    });
  } catch (err) {
    ctx.log.warn(
      `claude review pr ${item.prId}: push summary not planned: ${err instanceof Error ? err.message : String(err)}`,
    );
    pushes = null;
  }

  const nonce = pickReviewNonce([
    ...untrustedTexts(plan, since, threadPlan, peers, settled, sonar, pairInput, openPointsPlan?.prompt ?? null, pushes),
    ...peerSummaryTexts(summaries),
  ]);

  // ---- the workspace's reference library (docs/REFERENCE-DOCS.md § Use in reviews) ----
  // Only when its switch is on and something is built; null ⇒ prompt, tools and output unchanged.
  const docs = await reviewDocsForPr(item);

  // A deep review offers the lead its specialist sub-agents (specialists.ts); a diff-only one none.
  const specialists = mode === 'worktree' ? offeredSpecialists(prep.changedFiles) : [];
  const systemPrompt = systemPromptForMode(mode, specialists, docs?.dir ?? null, lookup != null);
  // The description as GitHub has it NOW (live-pr-body.ts): the stored copy is NULL on a default
  // install, and the model would read "(no description provided)".
  const prBody = await livePrBody(ctx, item.accountId, prCtx);
  const basePrompt = buildUserPrompt({
    repoFullName: prCtx.repoFullName,
    prNumber: prCtx.number,
    title: prCtx.title,
    body: prBody,
    headSha: item.headSha,
    baseRef: prCtx.baseRefName,
    changedFiles: prep.changedFiles,
    excludedFiles: prep.excludedFiles,
    diff: prep.promptDiff,
    mode,
    omittedFiles: prep.omittedFiles,
    followUp: plan ? { plan, since } : null,
    threads: threadPlan,
    peers,
    settled,
    sonar,
    ...(pairInput != null ? { pair: pairInput } : {}),
    ...(openPointsPlan != null ? { openPoints: openPointsPlan.prompt } : {}),
    ...(pushes != null ? { pushes } : {}),
    nonce,
  });
  // The diff-only summaries, and what GitHub was searched for when nothing turned up (lookups only).
  const prompt = `${basePrompt}${peerSummarySection(summaries, nonce)}${lookup != null ? peerSearchNote(peerPlan.searched) : ''}`;

  // THE WORKSPACE'S REVIEW EFFORT (db/workspace-effort.ts): null = the reader's setting, exactly as before.
  const workspaceEffort = await workspaceReviewEffortForPr(ctx, item.accountId, item.prId);
  const res = await withWorktreeOwner({ kind: 'review', accountId: item.accountId, prId: item.prId, runId: reviewId }, () => ctx.review.runReview({
    owner: prCtx.owner,
    name: prCtx.name,
    prNumber: prCtx.number,
    headSha: item.headSha,
    model,
    // The job's provider (QueueItem.provider), so the run, its prompts' words and its label agree.
    provider: item.provider,
    mode,
    systemPrompt,
    prompt,
    strippedDiff: prep.strippedDiff,
    specialists,
    peers: peers.map(runPeerOf),
    ...(lookup != null ? { lookups: lookup } : {}),
    ...(workspaceEffort != null ? { workspaceEffort } : {}),
    ...(docs != null ? { docsDir: docs.dir } : {}),
    ...(openPointsPlan != null ? { openPoints: true } : {}),
    ...(pushes != null ? { pushSummary: true } : {}),
    // Who to bill when the provider writes its own ledger row (Codex), and — for an AUTOMATIC review
    // on Codex, where Limn runs each specialist as its own run — the spend budget asked before each.
    usage: { accountId: item.accountId, prId: item.prId },
    ...(item.trigger === 'auto'
      ? { allowSpecialistStart: () => automaticRunAllowed(ctx, item.accountId, 'auto review specialist', item.provider) }
      : {}),
    applyAuthEnv: APPLY_AUTH_ENV,
    abortController: controller,
    onProgress: (p) =>
      emit({
        phase: p.phase,
        reviewMode: p.reviewMode,
        recentActivity: p.recentActivity,
        usage: p.usage,
      }),
  }));

  emit({ phase: 'persisting' });
  // What ran (provider + model id), whatever the outcome — before the row's status moves.
  if (res.ranOn) await markReviewRanOn(ctx, reviewId, res.ranOn);
  // What it read beside the PR (ticket peers, related repos) — the "Also read" line.
  // A diff-only run "read" the peers it was shown a summary of; the lookup tools add what the run
  // fetched itself (`source: 'on_demand'`).
  const alsoRead = withOnDemandReads(
    mode === 'worktree' ? peersReadOf(peers, res.peersCheckedOut) : peersReadOf(peerPlan.peers, summaries.map((x) => x.peer.ref)),
    lookup,
  );
  if (alsoRead.length > 0) await markReviewPeersRead(ctx, reviewId, alsoRead);
  const telemetry = {
    costUsd: res.costUsd,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    cacheReadTokens: res.cacheReadTokens,
    cacheCreationTokens: res.cacheCreationTokens,
    numTurns: res.numTurns,
    diffBytes: prep.diffBytes,
    diffCapped: prep.diffCapped,
    ...(res.usageRecorded ? { usageRecorded: true } : {}),
  };
  if (res.aborted && item.interrupt) {
    // THE WATCHDOG stopped it (a sleep, or no progress): FAILED with a TRANSIENT reason, so the
    // auto-retry rule re-runs it when still required — never "cancelled", which is never retried.
    await markReviewFailed(ctx, reviewId, item.interrupt.reason, { ...telemetry, excludedFiles: prep.excludedFiles });
    return false;
  } else if (res.aborted) {
    await markReviewCancelled(ctx, reviewId);
    return false;
  } else if (!res.submitted) {
    // A usage limit locks the provider out of automatic runs until its reset (ai/usage-lockout.ts).
    noteProviderFailure(item.provider, res.failureReason);
    await markReviewFailed(ctx, reviewId, res.failureReason ?? 'review failed', {
      ...telemetry,
      scope: res.scope,
      excludedFiles: prep.excludedFiles,
    });
  } else {
    // Server-side validation of the model's follow-up report: each ref once, unknown refs
    // dropped, anything unreported 'not_checked' — never an invented 'addressed'.
    const items = plan ? reconcileFollowUp(plan, res.followUp, prCtx.repoFullName) : null;
    const linked =
      plan && items
        ? linkReraisedFindings(plan, items, res.findings, new Set(prep.changedFiles))
        : res.findings.map((f) => ({ ...f, priorFindingId: null }));
    // ⚠ ENFORCED IN CODE, not only asked of the model: a new finding repeating a settled one (same
    // path, similar title) is dropped. A finding linked to a still-open earlier one is kept.
    // …and a finding repeating one whose reply THIS run accepted (follow-up.ts).
    const { kept: notAccepted, dropped: droppedAccepted } = items
      ? dropAcceptedReraises(linked, items, similarTitles)
      : { kept: linked, dropped: [] };
    const { kept: notSettled, dropped: droppedSettled } = dropSettledReraises(notAccepted, settled);
    // A pair's repeats are grouped at the pair's END (pair-consolidate.ts `pairRepeatGroups`), never
    // dropped here: the halves run at the same time.
    // SAME ISSUE (same-issue.ts): each finding's `sameAs` kept only for the R / P refs this run sent.
    const sameIssueRefs = sameIssueRefMap({ followUpItems: items, threads: threadPlan?.sent ?? null });
    const findings = notSettled.map((f) => {
      const keys = resolveSameIssueRefs(f.sameAs, sameIssueRefs);
      return keys.length > 0 ? { ...f, sameIssue: keys } : f;
    });
    const dropped = [...droppedAccepted, ...droppedSettled];
    if (dropped.length > 0) {
      ctx.log.info(
        `claude review pr ${item.prId}: dropped ${dropped.length} finding(s) repeating a comment settled by a reply`,
      );
    }
    const threadAssessments = threadPlan ? reconcileThreads(threadPlan, res.threads, prCtx.repoFullName) : null;
    // The library passages + each finding's citations, CHECKED against the library (a bad link or a
    // quote not in its section is dropped). A docs run with nothing usable stores [] — "looked, found
    // nothing" — and a run without the library stores NULL.
    const checked = docs != null ? await checkReviewDocs(ctx, item, docs.workspaceId, res, findings) : null;
    const savedFindings = checked != null ? checked.findings : findings;
    // THE PROSE GUARD (open-point-prose.ts): a summary may not name an open point the run did not
    // record — no finding, no follow-up item or thread judgement still open ⇒ that clause goes.
    const summary =
      withoutUnbackedOpenPoints(res.summary, runHasOpenPoints({ findings: savedFindings, followUpItems: items, threadAssessments })) ?? '';
    if (summary !== res.summary) ctx.log.info(`claude review pr ${item.prId}: removed an open point the run did not record from the summary`);
    await saveReviewSuccess(ctx, reviewId, {
      scope: res.scope,
      summary,
      verdict: res.verdict,
      ...telemetry,
      excludedFiles: prep.excludedFiles,
      findings: savedFindings,
      ...(checked != null ? { docReferences: checked.references } : {}),
      // Every point shown, with the code the run tied to it. Never part of the verdict or the counts.
      ...(openPointsPlan != null ? { openPoints: reconcileOpenPoints(openPointsPlan, res.openPoints) } : {}),
      // What the pushes since the previous full review changed (plain text, clipped). Never a verdict.
      ...(pushes != null ? { pushSummary: { text: cleanPushSummary(res.pushSummary), fromSha: pushes.fromSha } } : {}),
      followUp:
        plan && items
          ? {
              priorReviewId: plan.priorReviewId,
              priorHeadSha: plan.priorHeadSha,
              headMoved: plan.headMoved,
              changesSinceShown: !!since?.ok && since.files.length > 0,
              items,
              // The previous review's own findings NOT followed up, each named with why.
              ...(prior?.leftOut && prior.leftOut.length > 0 ? { leftOut: prior.leftOut } : {}),
              // The previous review was the PR author's own (teammate-anchor.ts).
              ...(teammateAnchor ? { teammate: teammateAnchor } : {}),
            }
          : null,
      threadAssessments,
    });
    return true;
  }
  return false;
}

/**
 * The open points of the PR's tickets for this run, read AGAIN from the tracker first (a review run is
 * the one place that refreshes them; docs/TRACKERS.md § Open points), or null when there are none. A
 * failed re-read uses the stored copy (`fresh: false`). Never throws.
 */
async function reviewOpenPointsFor(item: Pick<QueueItem, 'ctx' | 'accountId' | 'prId'>): Promise<OpenPointsPlan | null> {
  try {
    const tickets = await getTicketSource().openPointsForPr(item.accountId, item.prId, { refresh: true });
    return openPointsForPrompt(tickets);
  } catch (err) {
    item.ctx.log.warn(
      `claude review pr ${item.prId}: open points not read: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

/**
 * The PR's workspace library for this run, or null (switch off, nothing built, no workspace, any
 * error — the library is optional context and never fails a review).
 */
async function reviewDocsForPr(
  item: Pick<QueueItem, 'ctx' | 'accountId' | 'prId'>,
): Promise<{ dir: string; workspaceId: number } | null> {
  try {
    const { workspaceOfPr } = await import('../ticket-review/prepare.js');
    const workspaceId = await workspaceOfPr(item.ctx, item.accountId, item.prId);
    if (workspaceId == null) return null;
    const { reviewDocsFor } = await import('../../reference-docs/context.js');
    const docs = await reviewDocsFor(item.accountId, workspaceId);
    return docs != null ? { dir: docs.dir, workspaceId } : null;
  } catch (err) {
    item.ctx.log.warn(
      `claude review pr ${item.prId}: reference docs not read: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

/** Check a docs run's references and each finding's `docRefs` against the library (review-refs.ts). */
async function checkReviewDocs<F extends { docRefs?: unknown }>(
  ctx: AgentContext,
  item: Pick<QueueItem, 'accountId' | 'prId'>,
  workspaceId: number,
  res: Pick<RunReviewResult, 'docReferences'>,
  findings: F[],
): Promise<{ references: ReviewDocReference[]; findings: Array<F & { docCitations: ReferenceDocCitation[] }> }> {
  try {
    const [{ loadLibrarySnapshot }, { validateDocReferences, validateDocCitations }] = await Promise.all([
      import('../../reference-docs/context.js'),
      import('../../reference-docs/review-refs.js'),
    ]);
    const lib = await loadLibrarySnapshot(item.accountId, workspaceId);
    const { references, dropped } = validateDocReferences(res.docReferences, lib);
    if (dropped > 0) ctx.log.info(`claude review pr ${item.prId}: dropped ${dropped} reference(s) that did not check out`);
    return {
      references,
      findings: findings.map((f) => ({ ...f, docCitations: validateDocCitations(f.docRefs, lib) })),
    };
  } catch (err) {
    ctx.log.warn(`claude review pr ${item.prId}: references not checked: ${err instanceof Error ? err.message : String(err)}`);
    return { references: [], findings: findings.map((f) => ({ ...f, docCitations: [] })) };
  }
}

/** A peer ready for the prompt (`PromptPeer`) and for its checkout. `headSha` is a PR's head; null
 *  for a branch peer (checked out at the branch's tip). */
export type ReviewPeer = PromptPeer & { owner: string; name: string; headSha: string | null };

/** The peer as the run checks it out (RunReviewArgs.peers). */
export function runPeerOf(p: ReviewPeer): ReviewRunPeer {
  const kind = p.kind ?? 'pr';
  if (kind === 'pr') return { ref: p.ref, owner: p.owner, name: p.name, prNumber: p.number ?? 0, headSha: p.headSha ?? '' };
  return { ref: p.ref, owner: p.owner, name: p.name, kind, branch: p.branch ?? null };
}

/**
 * The run's own lookups (`source: 'on_demand'`) after what it was handed, each repo+PR (or repo+ref)
 * once: a PR it was handed and then read again with read_pr stays under its first source.
 */
export function withOnDemandReads(read: readonly ReviewPeerRead[], lookup: Pick<PeerLookup, 'reads'> | null): ReviewPeerRead[] {
  const out = [...read];
  const key = (r: ReviewPeerRead): string => `${r.repoFullName}#${r.kind === 'pr' ? r.number : `@${r.branch ?? ''}`}`.toLowerCase();
  const have = new Set(out.map(key));
  for (const r of lookup?.reads() ?? []) {
    if (have.has(key(r))) continue;
    have.add(key(r));
    out.push(r);
  }
  return out;
}

/**
 * A DIFF-ONLY review's peers, summarised (no checkout): each PR peer's changed files with their patches,
 * read from GitHub through the host (`ctx.github.peerGithub`). A peer whose files cannot be read keeps the
 * files the plan knew. Branch and default-branch peers have no diff and are not summarised. Never throws.
 */
export async function diffOnlyPeerSummaries(ctx: AgentContext, accountId: number, peers: readonly ReviewPeer[]): Promise<PeerSummary[]> {
  const prPeers = peers.filter((p) => (p.kind ?? 'pr') === 'pr' && p.number != null);
  if (prPeers.length === 0) return [];
  const github = ctx.github?.peerGithub?.(accountId);
  const out: PeerSummary[] = [];
  for (const p of prPeers) {
    let files: PeerSummary['files'] = [];
    if (github) {
      try {
        files = await github.prFiles(p.owner, p.name, p.number!, 100);
      } catch {
        files = [];
      }
    }
    out.push({ peer: p, files });
  }
  return out;
}

/** What a run read, for `claude_reviews.peers_read`: the peers whose refs were checked out. */
export function peersReadOf(peers: readonly ReviewPeer[], checkedOut: readonly string[] | undefined): ReviewPeerRead[] {
  const ok = new Set(checkedOut ?? []);
  return peers
    .filter((p) => ok.has(p.ref))
    .map((p) => {
      const kind = p.kind ?? 'pr';
      return {
        repoFullName: p.repoFullName,
        kind,
        source: p.source ?? 'ticket',
        number: kind === 'pr' ? p.number : null,
        branch: p.branch ?? null,
      };
    });
}

/**
 * EVERY peer of a deep review, refs assigned in prompt order, at most
 * TICKET_REVIEW_PEER_MAX_FOR_PR_REVIEW (one shared cap):
 *   1. each RELATED REPO's matching change — its PR on the same branch or ticket, or its same-named
 *      branch (related-repos.ts; the reader asked for exactly these, so they lead) — and, beside them,
 *      a ticket peer that sits IN a related repo: that PR IS the repo's companion change, so the repo
 *      is skipped by the related walk and its ticket peer moves up into this leading group;
 *   2. the OTHER PRs on this PR's tickets (`ticketPeersFor`), as before;
 *   3. a related repo's DEFAULT BRANCH, plain reference, only where nothing matched.
 * ⚠ Without the move in 1, a related repo's ticket peer could be cut by the cap AFTER the related walk
 * had already skipped that repo, so the review read nothing at all from it. The walk is told the cap
 * (`maxPeers`), so it spends no GitHub read on a change the cap would drop. Never throws. Exported for
 * tests.
 */
export async function reviewPeersFor(
  item: Pick<QueueItem, 'ctx' | 'accountId' | 'prId'>,
): Promise<ReviewPeer[]> {
  return (await reviewPeerPlan(item)).peers;
}

/** The peers, and — when GitHub was searched and found nothing — what was searched (for the prompt). */
export interface ReviewPeerPlan {
  peers: ReviewPeer[];
  searched: string[] | null;
}

/**
 * `reviewPeersFor`'s order, plus THE GITHUB DISCOVERY (review/peer-tools/discover.ts) when the local
 * sources found NO CHANGE (a related repo's default branch alone is not one): PRs in other repositories of
 * the same owner with the same branch name, linked to this one, or with its ticket key in their title —
 * whatever this machine has set up (no tracker, the other repo unsynced, no relation). They go after the
 * local changes and before the plain references, under the one shared cap; a reference to a repo a found
 * PR sits in is dropped (the PR is the better read). Never throws.
 */
export async function reviewPeerPlan(item: Pick<QueueItem, 'ctx' | 'accountId' | 'prId'>): Promise<ReviewPeerPlan> {
  const { ctx, accountId, prId } = item;
  const ticket = await ticketPeersFor(item);
  const repoKey = (p: { owner: string; name: string }): string => `${p.owner}/${p.name}`.toLowerCase();
  const { peers: related, coveredRepoKeys } = await relatedRepoCompanions(ctx, accountId, prId, {
    skipRepoKeys: new Set(ticket.map(repoKey)),
    maxPeers: TICKET_REVIEW_PEER_MAX_FOR_PR_REVIEW,
  });
  const covered = new Set(coveredRepoKeys);
  const leadTicket = ticket.filter((p) => covered.has(repoKey(p)));
  const otherTicket = ticket.filter((p) => !covered.has(repoKey(p)));
  const asPeer = (r: (typeof related)[number]): Omit<ReviewPeer, 'ref'> =>
    r.pr
      ? {
          kind: 'pr',
          source: 'related_repo',
          match: r.match === 'same_branch' ? 'same_branch' : 'same_ticket',
          branch: r.branch,
          repoFullName: r.repoFullName,
          number: r.pr.number,
          title: r.pr.title,
          state: 'open',
          ticketKeys: r.ticketKeys,
          files: r.pr.files,
          owner: r.owner,
          name: r.name,
          headSha: r.pr.headSha,
        }
      : {
          kind: r.match === 'branch' ? 'branch' : 'default_branch',
          source: 'related_repo',
          match: null,
          branch: r.branch,
          repoFullName: r.repoFullName,
          number: null,
          title: '',
          state: null,
          ticketKeys: [],
          files: [],
          owner: r.owner,
          name: r.name,
          headSha: null,
        };
  const changes = related.filter((r) => r.match !== 'default_branch').map(asPeer);
  const references = related.filter((r) => r.match === 'default_branch').map(asPeer);
  const local = [...changes, ...leadTicket, ...otherTicket];
  let discovered: Array<Omit<ReviewPeer, 'ref'>> = [];
  let searched: string[] | null = null;
  if (local.length === 0) {
    const found = await discoveredPeersFor(item);
    discovered = found.peers;
    if (found.searched != null && discovered.length === 0) searched = found.searched;
  }
  const foundRepos = new Set(discovered.map(repoKey));
  const keptReferences = references.filter((r) => !foundRepos.has(repoKey(r)));
  return {
    peers: [...local, ...discovered, ...keptReferences]
      .slice(0, TICKET_REVIEW_PEER_MAX_FOR_PR_REVIEW)
      .map((p, i) => ({ ...p, ref: peerRef(i) })),
    searched,
  };
}

/** The GitHub discovery for this PR (see `reviewPeerPlan`), as peers. Never throws. */
async function discoveredPeersFor(
  item: Pick<QueueItem, 'ctx' | 'accountId' | 'prId'>,
): Promise<{ peers: Array<Omit<ReviewPeer, 'ref'>>; searched: string[] | null }> {
  const { ctx, accountId, prId } = item;
  try {
    const pc = await peerContextForPr(ctx, accountId, prId);
    if (!pc) return { peers: [], searched: null };
    const r = await discoverGithubPeersCached(accountId, pc.headSha, pc.github, {
      reviewed: pc.reviewed,
      ticketKeys: pc.ticketKeys,
      allows: pc.allows,
      max: TICKET_REVIEW_PEER_MAX_FOR_PR_REVIEW,
    });
    const mine = new Set(pc.ticketKeys.map((k) => k.toUpperCase()));
    return {
      searched: r.searched,
      peers: r.peers.map((d) => ({
        kind: 'pr' as const,
        source: 'discovered' as const,
        match: d.match,
        branch: d.headRef,
        repoFullName: `${d.owner}/${d.name}`,
        number: d.number,
        title: d.title,
        state: d.state,
        ticketKeys: [...mine].filter((k) => d.title.toUpperCase().includes(k)),
        files: d.files,
        owner: d.owner,
        name: d.name,
        // A merged PR is read at its last head: GitHub keeps a PR's head commit (refs/pull/N/head).
        headSha: d.headSha,
      })),
    };
  } catch (err) {
    ctx.log.warn(`claude review pr ${prId}: GitHub discovery failed: ${err instanceof Error ? err.message : String(err)}`);
    return { peers: [], searched: null };
  }
}

/**
 * The OTHER PRs on this PR's tickets, for a deep review's "Related PRs" block — via the optional
 * Pro seam (`ticketsForPr` + `ticketMembers`; absent ⇒ none). Account-scoped and open-or-merged
 * (`getReviewPeerContexts`); members may sit in another workspace on the same Jira site. Ranked
 * open first, then the most tickets shared, then the newest; at most
 * TICKET_REVIEW_PEER_MAX_FOR_PR_REVIEW. Never throws: peer context is optional, so a failure costs
 * the block only. Refs are assigned by `reviewPeersFor`.
 */
async function ticketPeersFor(
  item: Pick<QueueItem, 'ctx' | 'accountId' | 'prId'>,
): Promise<Array<Omit<ReviewPeer, 'ref'>>> {
  const { ctx, accountId, prId } = item;
  const { ticketsForPr, ticketMembers } = getTicketSource();
  try {
    const tickets = (await ticketsForPr(accountId, prId)).slice(0, CLAUDE_REVIEW_MAX_TICKETS);
    const keysByPr = new Map<number, string[]>();
    for (const t of tickets) {
      const members = await ticketMembers(accountId, t.ident);
      const key = t.ticket.key?.trim() || null;
      for (const m of members) {
        if (m.prId === prId) continue;
        const keys = keysByPr.get(m.prId) ?? [];
        if (key && !keys.includes(key)) keys.push(key);
        keysByPr.set(m.prId, keys);
      }
    }
    if (keysByPr.size === 0) return [];
    const ctxs = await getReviewPeerContexts(ctx, accountId, [...keysByPr.keys()]);
    const shared = (id: number): number => keysByPr.get(id)?.length ?? 0;
    ctxs.sort(
      (a, b) =>
        Number(b.state === 'open') - Number(a.state === 'open') ||
        shared(b.prId) - shared(a.prId) ||
        b.prId - a.prId,
    );
    return ctxs.slice(0, TICKET_REVIEW_PEER_MAX_FOR_PR_REVIEW).map((p) => ({
      repoFullName: p.repoFullName,
      number: p.number,
      title: p.title,
      state: p.state,
      ticketKeys: keysByPr.get(p.prId) ?? [],
      files: p.files,
      owner: p.owner,
      name: p.name,
      headSha: p.headSha,
    }));
  } catch (err) {
    ctx.log.warn(
      `claude review pr ${prId}: related PRs not read: ${err instanceof Error ? err.message : String(err)}`,
    );
    return [];
  }
}

// Fill free slots: EVERY manual item first, then the auto lane. One shared REVIEW_CONCURRENCY.
function pump(): void {
  while (inFlight() < REVIEW_CONCURRENCY && pending.length > 0) {
    launch(pending.shift()!);
  }
  while (inFlight() < REVIEW_CONCURRENCY && pending.length === 0 && autoPending.length > 0) {
    const a = autoPending.shift()!;
    if (claimed.has(a.prId)) continue; // a person started it meanwhile
    startingAuto.set(a.prId, a); // the slot is taken SYNCHRONOUSLY, before the prep's first await
    void startAutoItem(a);
  }
}

// ---- THE RUN WATCHDOG (run-watchdog.ts; docs/CLAUDE-REVIEW.md § Auto review → Sleep and stalled runs) ----

let watchdogTimer: ReturnType<typeof setInterval> | null = null;
let lastWatchdogTickMs: number | null = null;

/** Every run in flight in this process (each half of a pair). */
function inFlightRuns(): QueueItem[] {
  return [...runningItems.values(), ...pairPartners.values()].filter((it) => it.done !== true);
}

function startWatchdog(): void {
  if (watchdogTimer) return;
  lastWatchdogTickMs = Date.now();
  watchdogTimer = setInterval(() => {
    void watchdogTick(Date.now());
  }, WATCHDOG_TICK_MS);
  watchdogTimer.unref?.();
}

/**
 * One watchdog tick (exported for the test). A late tick ⇒ the machine slept: every run in flight is
 * marked woken. Then each run `runsToInterrupt` names is aborted with its reason (failed, not
 * cancelled); one still not ended FORCE_RELEASE_MS after its abort is failed in the DB and released.
 * Stops its timer when nothing is in flight.
 */
export async function watchdogTick(nowMs: number): Promise<void> {
  const woke = detectWake(lastWatchdogTickMs, nowMs);
  lastWatchdogTickMs = nowMs;
  const runs = inFlightRuns();
  if (woke != null) for (const it of runs) it.wokeAtMs = woke;
  const byId = new Map(runs.map((it) => [it.reviewId, it]));
  for (const it of runs) {
    if (it.interrupt && nowMs - it.interrupt.atMs >= FORCE_RELEASE_MS) {
      const why = it.interrupt.reason;
      it.ctx.log.warn(`claude review pr ${it.prId}: run ${it.reviewId} did not stop after "${why}"; releasing it`);
      await markReviewFailed(it.ctx, it.reviewId, why).catch(() => {});
      it.forceStop?.();
    }
  }
  const watched = runs
    .filter((it) => !it.interrupt)
    .map((it) => ({ reviewId: it.reviewId, lastProgressMs: it.lastProgressMs ?? nowMs, wokeAtMs: it.wokeAtMs ?? null }));
  for (const { reviewId, reason } of runsToInterrupt(watched, nowMs)) {
    const it = byId.get(reviewId);
    if (!it) continue;
    it.ctx.log.warn(`claude review pr ${it.prId}: run ${reviewId} interrupted — ${reason}`);
    it.interrupt = { reason, atMs: nowMs };
    controllers.get(reviewId)?.abort();
  }
  if (runs.length === 0 && watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}

/** Test seam: the in-flight runs' watchdog view. */
export function _watchdogRunsForTest(): Array<{ reviewId: number; wokeAtMs: number | null; interrupted: string | null }> {
  return inFlightRuns().map((it) => ({ reviewId: it.reviewId, wokeAtMs: it.wokeAtMs ?? null, interrupted: it.interrupt?.reason ?? null }));
}

/** Test seam: pretend the previous tick ran at `ms` (null = no tick yet). */
export function _setWatchdogLastTickForTest(ms: number | null): void {
  lastWatchdogTickMs = ms;
}

/**
 * Cancel the review for a PR. `accountId` is REQUIRED and enforced against the queue entry's
 * own owner: without it, one tenant could abort another tenant's in-flight (billed) agentic run
 * by guessing a PR id — a cross-tenant denial of service that also wasted the victim's spend.
 * A non-matching or unknown prId returns false, which the route turns into a 404 (identical to
 * "no such review", so it leaks nothing about whose PR it is).
 */
export function requestReviewCancel(prId: number, accountId: number): boolean {
  const reviewId = reviewIdByPr.get(prId);
  const runningItem = runningItems.get(prId);
  if (runningItem?.accountId === accountId && reviewId != null) {
    controllers.get(reviewId)?.abort();
    // A PAIR stops whole: the half beside it too, and a second half not launched yet never starts.
    const partner = pairPartners.get(prId);
    if (partner?.accountId === accountId) controllers.get(partner.reviewId)?.abort();
    if (runningItem.pair?.role === 'first') runningItem.pair.stopped = true;
    return true;
  }
  // A pair whose first half ended while its second's row is being written.
  const between = startingPair.get(prId);
  if (between?.accountId === accountId && between.pair) {
    between.pair.stopped = true;
    return true;
  }
  const idx = pending.findIndex((p) => p.prId === prId && p.accountId === accountId);
  if (idx >= 0) {
    const item = pending.splice(idx, 1)[0]!;
    claimed.delete(prId);
    reviewIdByPr.delete(prId);
    void markReviewCancelled(item.ctx, item.reviewId).catch(() => {});
    return true;
  }
  return false;
}

// The in-memory queue maps are keyed by prId ALONE and are process-global — shared by every
// tenant in cloud. `accountId` used to be consulted only in the DB fallback below, so a running
// review for ANOTHER account's PR was reported back verbatim: its reviewId, and its live
// `progress`, whose `recentActivity` is a rolling log of what the agent is doing right now —
// file paths and source snippets from a repository the caller cannot see. Worse, the SSE stream
// route only tears down when the snapshot stops saying 'running', so a foreign PR reported as
// running produced a SUSTAINED live feed of another tenant's private repo.
//
// Every in-memory branch now requires the entry's OWN accountId to match; a mismatch falls
// through to the account-scoped DB lookup, which correctly answers 'idle' for a PR the caller
// does not own. QueueItem has always carried accountId — it simply was not checked.
export async function getReviewStatus(
  ctx: AgentContext,
  accountId: number,
  prId: number,
): Promise<ClaudeReviewStatusResponse> {
  const reviewId = reviewIdByPr.get(prId);
  const runningItem = runningItems.get(prId);
  if (reviewId != null && runningItem?.accountId === accountId) {
    return {
      status: 'running',
      reviewId,
      progress: progressByReview.get(reviewId) ?? null,
      trigger: runningItem.trigger,
      ...(runningItem.pair
        ? {
            pair: {
              role: runningItem.pair.role,
              provider: runningItem.provider,
              // Both halves are running (or the second is starting): "Claude and Codex reviewing…".
              ...(pairPartnerOpen(runningItem) ? { both: true } : {}),
            },
          }
        : {}),
    };
  }
  // A pair between its halves: still running (the second half's row is being written).
  const between = startingPair.get(prId);
  if (between?.accountId === accountId) {
    return {
      status: 'running',
      reviewId: between.reviewId,
      progress: null,
      trigger: between.trigger,
      ...(between.pair?.secondProvider ? { pair: { role: 'second' as const, provider: between.pair.secondProvider } } : {}),
    };
  }
  const queued = pending.find((p) => p.prId === prId && p.accountId === accountId);
  if (queued) {
    return {
      status: 'queued',
      reviewId: queued.reviewId,
      progress: null,
      trigger: 'manual',
      ...(queued.pair ? { pair: { role: queued.pair.role, provider: queued.provider } } : {}),
    };
  }
  // Waiting in the AUTO lane: no row yet, so no reviewId.
  if (autoReviewHold(prId, accountId) === 'queued') {
    return { status: 'queued', reviewId: null, progress: null, trigger: 'auto' };
  }
  const latest = await getLatestClaudeReview(ctx, prId, accountId);
  if (!latest) return { status: 'idle', reviewId: null, progress: null };
  return { status: latest.status, reviewId: latest.id, progress: null };
}

/**
 * The caller's own in-flight reviews. `accountId` is REQUIRED: this used to enumerate the whole
 * process-global queue, so `GET /api/claude-reviews/active` handed every tenant the repo full
 * name, PR number and PR title of every other tenant's running review.
 *
 * Includes the AUTO lane's waiting items (`status: 'queued'`, `trigger: 'auto'`, `reviewId: null` —
 * they have no row yet). Their PR coordinates are read per call; the lane is capped small.
 */
export async function listActiveReviews(accountId: number): Promise<ActiveReview[]> {
  const out: ActiveReview[] = [];
  for (const item of runningItems.values()) {
    if (item.accountId !== accountId) continue;
    out.push({
      reviewId: item.reviewId,
      prId: item.prId,
      repoFullName: item.prCtx.repoFullName,
      prNumber: item.prCtx.number,
      prTitle: item.prCtx.title,
      status: 'running',
      phase: progressByReview.get(item.reviewId)?.phase ?? null,
      trigger: item.trigger,
    });
  }
  for (const item of pending) {
    if (item.accountId !== accountId) continue;
    out.push({
      reviewId: item.reviewId,
      prId: item.prId,
      repoFullName: item.prCtx.repoFullName,
      prNumber: item.prCtx.number,
      prTitle: item.prCtx.title,
      status: 'queued',
      phase: null,
      trigger: item.trigger,
    });
  }
  const waiting = [...startingAuto.values(), ...autoPending].filter(
    (a) => a.accountId === accountId,
  );
  for (const a of waiting) {
    const prCtx = await getReviewPrContext(a.ctx, a.prId, accountId).catch(() => null);
    if (!prCtx) continue;
    out.push({
      reviewId: null,
      prId: a.prId,
      repoFullName: prCtx.repoFullName,
      prNumber: prCtx.number,
      prTitle: prCtx.title,
      status: 'queued',
      phase: null,
      trigger: 'auto',
    });
  }
  return out;
}

/**
 * Boot: mark every run left `queued` / `running` by a restart as failed, then END each pair whose
 * SECOND half was among them (`finishInterruptedPairs`, in the background — it may call GitHub, so it
 * never delays the boot). `pairsFinished` resolves to the pairs ended (the tests await it).
 */
export async function reconcileReviewsOnStartup(
  ctx: AgentContext,
): Promise<{ pairsFinished: Promise<number[]> }> {
  const runs = await reconcileOrphanedReviewRuns(ctx);
  // A provider still inside a usage limit a run hit before the restart stays locked out of
  // automatic runs (ai/usage-lockout.ts). Cheap: one bounded read.
  await restoreUsageLockouts(() => failedRunsSinceLastSuccess(ctx, Date.now() - LOCKOUT_MAX_MS));
  if (runs.length > 0) ctx.log.info(`reconciled ${runs.length} orphaned claude review(s) -> failed`);
  const pairsFinished = finishInterruptedPairs(ctx, runs).catch((err) => {
    ctx.log.warn(`claude review: ending interrupted pairs failed: ${err instanceof Error ? err.message : String(err)}`);
    return [] as number[];
  });
  return { pairsFinished };
}

/**
 * A pair a restart interrupted never reached its END (`endPair` + `runEnded` live in the last half's
 * promise chain), so its findings were never made the pair's ONE review nor auto-posted — and auto
 * review will not retry, a succeeded run exists at the head. The halves run AT THE SAME TIME, so
 * either (or both) may be among `runs`. When the OTHER half succeeded, end the pair now exactly as a
 * live failed half does: consolidate (one half succeeded ⇒ the CODE path, no model call) and run the
 * run-end hooks on the half that succeeded — auto-post (+ resolve, pushback), Sonar's comment,
 * diagrams, auto fix; the model-running ones (diagrams, auto fix) ask the spend budget themselves. No
 * Slack signal (see `runEnded`). Acts ONLY on `runs`, the rows THIS boot's reconcile changed: a later
 * boot finds them already failed and does nothing, and the auto-post record is claimed
 * compare-and-set before any GitHub write, so nothing posts twice. Both halves interrupted ⇒ nothing
 * succeeded, nothing to end. Never throws per pair. Returns the pair ids ended.
 */
export async function finishInterruptedPairs(
  ctx: AgentContext,
  runs: readonly ReconciledReviewRun[],
): Promise<number[]> {
  const ended: number[] = [];
  const seen = new Set<number>();
  // Each pair's cover + post runs on its own: one pair's cover never holds up another pair's end.
  const finishing: Array<Promise<void>> = [];
  for (const r of runs) {
    if (r.pairId == null || (r.pairRole !== 'first' && r.pairRole !== 'second') || seen.has(r.pairId)) continue;
    const pairId = r.pairId;
    seen.add(pairId);
    try {
      const first = await getClaudeReviewById(ctx, pairId, r.accountId);
      if (!first || first.prId !== r.prId) continue;
      const secondId = r.pairRole === 'second' ? r.id : (first.pair?.otherReviewId ?? null);
      const second = secondId != null ? await getClaudeReviewById(ctx, secondId, r.accountId) : null;
      const survivor = first.status === 'succeeded' ? first : second?.status === 'succeeded' ? second : null;
      if (!survivor) continue;
      markPairBusy(pairId, true);
      try {
        await consolidatePair(ctx, { accountId: r.accountId, prId: r.prId, pairId, secondId: second?.id ?? null });
      } finally {
        markPairBusy(pairId, false);
      }
      const item: RunEndedItem = {
        ctx,
        accountId: r.accountId,
        prId: r.prId,
        trigger: first.trigger === 'auto' ? 'auto' : 'manual',
        headSha: first.headSha,
        // A "Review and post" pair still posts when the boot ends it.
        ...(first.postOnFinish === true ? { postOnFinish: true } : {}),
      };
      // The half the restart interrupted: the survivor covers its open findings FIRST, and the post
      // waits for it (as a live pair's does, `startPairCover`).
      const failedHalf = survivor === first ? second : first;
      const survivorProvider = survivor.provider ?? 'claude';
      const failedProvider = failedHalf?.provider ?? 'claude';
      const covers = failedHalf != null && failedHalf.status !== 'cancelled' && failedProvider !== survivorProvider;
      finishing.push(
        (async () => {
          let hold: PairCoverHold | null = null;
          if (covers) {
            // The auto fix queue waits for this cover (as for a live pair's, `startPairCover`).
            markPairCovering(pairId, true);
            try {
              const m = await import('./replies-check.js');
              const { coverReviewId } = await m.runCoverCheck(ctx, {
                accountId: r.accountId,
                prId: r.prId,
                survivor: survivorProvider,
                failed: failedProvider,
                trigger: item.trigger,
                pressed: item.trigger === 'manual',
                pairId,
              });
              hold = await m.pairCoverHold(ctx, {
                accountId: r.accountId,
                prId: r.prId,
                failed: failedProvider,
                survivor: survivorProvider,
                coverReviewId,
              });
            } catch (err) {
              ctx.log.warn(`claude review pr ${r.prId}: cover check: ${err instanceof Error ? err.message : String(err)}`);
            } finally {
              markPairCovering(pairId, false);
            }
          }
          await runEnded(item, { reviewId: survivor.id, succeeded: true, cover: hold }, { slackSignal: false });
          ended.push(pairId);
          ctx.log.info(`claude review pr ${r.prId}: ended pair ${pairId} interrupted by a restart`);
        })().catch((err) => {
          ctx.log.warn(`claude review pr ${r.prId}: ending interrupted pair ${pairId} failed: ${err instanceof Error ? err.message : String(err)}`);
        }),
      );
    } catch (err) {
      ctx.log.warn(`claude review pr ${r.prId}: ending interrupted pair ${pairId} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  await Promise.all(finishing);
  return ended;
}
