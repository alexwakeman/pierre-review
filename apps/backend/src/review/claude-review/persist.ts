import { createHash } from 'node:crypto';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type {
  AiProviderId,
  ClaudeFinding,
  ClaudeFindingEarlierPost,
  ClaudeFindingReminder,
  ClaudeFindingLens,
  ClaudeFindingSeverity,
  ClaudeFindingSide,
  ClaudeFindingStory,
  ClaudeReview,
  ClaudeReviewFollowUp,
  ClaudeReviewFollowUpRecord,
  ClaudeFollowUpItemRecord,
  ClaudeReviewHeadState,
  ClaudeReviewListItem,
  ClaudeReviewModel,
  ClaudeReviewPairConsolidation,
  ClaudeReviewPairInfo,
  ClaudeReviewPrState,
  ClaudeTeammateLead,
  ClaudeReviewStandings,
  ClaudeReviewScope,
  ClaudeReviewStateSummary,
  ClaudeReviewSummary,
  ClaudeReviewTicket,
  ClaudeReviewTrigger,
  ClaudeReviewVerdict,
  ClaudeCiFailure,
  ClaudeCiFailuresRecord,
  ClaudeAutoPostRecord,
  ClaudeTeamClaimRecord,
  ClaudeAutoPostWire,
  ClaudeThreadAssessment,
  ClaudeTicketAssessment,
  ReviewMode,
  ReviewPeerRead,
  ReviewRouteReason,
  StoredPrFile,
} from '@pierre-review/shared';
import { aiRunProvider, CLAUDE_FINDING_LENSES, isStillOpenFollowUp, sameIssueKeysOf, threadAssessmentCounts } from '@pierre-review/shared';
import { storedList, stripStoredStoryLead } from '@pierre-review/shared';
import { referenceDocCitationsFromStored, reviewDocReferencesFromStored } from '@pierre-review/shared';
import type { ReferenceDocCitation, ReviewDocReference } from '@pierre-review/shared';
import type { ClaudeReviewOpenPoints } from '@pierre-review/shared';
import { openPointsFromStored } from './open-points.js';
import type { ClaudeFollowUpLeftOutRecord, ClaudeSettledFinding, FindingAutoResolveRecord, FindingPushbackRecord } from '@pierre-review/shared';
import type { ReviewFinding } from '../../platform/contract.js';
import { automaticRetryTarget, pressRetryTarget } from '../../db/auto-retry-at-head.js';
import { TEAMMATE_KIND, newestTeammateReviewsForPrs, ownFindingsOnly, ownRunsOnly } from '../../db/teammate-reviews.js';
import { loadTeamStandingsForPrs, teamReviewLead, type StandingsOwnLatest } from './team-view.js';
import { ticketEntriesOf } from './ticket.js';
import { overlayFollowUpItems } from './replies-pass.js';
import { findFindingThread, type ThreadComment } from './finding-thread.js';
import { earlierPostsFor, landedAutoPosts, stampsFor, type PostedStateInput } from './posted-state.js';
import {
  acceptedReplyFindings,
  unjudgedReplyCandidateIds,
  type AcceptedItemLike,
  type SettledFinding,
} from './settled-by-reply.js';
import type { AgentContext } from '../agent-context.js';
import { isAlreadyPostedReraise, isMergedAway, isReaderIgnoredFinding } from './finding-facts.js';
import { buildPairView, isPairBusy, pairConsolidationOf } from './pair-view.js';
import { claudeModelChoice, queuedRanOn } from '../../ai/provider.js';
import {
  followUpLeftOutReason,
  isFollowUpEligible,
  isPostedForFollowUp,
  resolveFindingBody,
  type PriorFindingForFollowUp,
  type PriorReviewForFollowUp,
} from './follow-up.js';

// The Claude Review persistence layer. It reads + writes the claudeReviews /
// claudeReviewFindings tables via ctx.db + ctx.schema (review/agent-context.ts). Only the
// FEATURE-only reads live here; the cross-surface read (listClaudeReviewsByRepo) lives in
// db/queries.ts.

// ctx.schema is typed loosely (Record<string, any>) — this module addresses tables by name and
// casts result rows, so it compiles identically against either dialect's schema.
/* eslint-disable @typescript-eslint/no-explicit-any */
function tables(ctx: AgentContext): { cr: any; crf: any; prs: any; repos: any } {
  const s = ctx.schema as any;
  return { cr: s.claudeReviews, crf: s.claudeReviewFindings, prs: s.pullRequests, repos: s.repos };
}

const iso = (d: unknown): string | null =>
  d instanceof Date ? d.toISOString() : d == null ? null : new Date(d as string | number).toISOString();
const isoReq = (d: unknown): string =>
  d instanceof Date ? d.toISOString() : new Date(d as string | number).toISOString();

// GitHub anchors a file in the PR "Files changed" diff by the SHA-256 of its path.
function diffAnchorId(path: string): string {
  return createHash('sha256').update(path, 'utf8').digest('hex');
}

interface FindingRow {
  id: number;
  reviewId: number;
  path: string;
  line: number | null;
  side: ClaudeFindingSide;
  severity: ClaudeFindingSeverity;
  title: string;
  body: string;
  editedBody: string | null;
  suggestion: string | null;
  diffHunk: string | null;
  anchored: boolean;
  fileInDiff: boolean;
  included: boolean;
  postedAt: Date | null;
  githubCommentId: string | null;
  postedCommentKind: 'inline' | 'pr_comment' | null;
  createdAt: Date;
  // Soft reference to the previous-review finding this one re-raises (migration 0070).
  priorFindingId?: number | null;
  // The specialist lens (migration 0075 / pg 0062). Free text in the column; narrowed on read.
  lens?: string | null;
  // A story finding's origin (migration 0079 / pg 0066): both set or both null.
  storyIndex?: number | null;
  storyRef?: string | null;
  // Posted by auto-posting (migration 0087 / pg 0074).
  postedAuto?: boolean | null;
  // Auto resolve's record on this finding's thread (migration 0091 / pg 0078).
  autoResolve?: FindingAutoResolveRecord | null;
  // The one pushback reply on this finding's thread (migration 0092 / pg 0079).
  pushback?: FindingPushbackRecord | null;
  // The latest "Post reminder" of this already-posted finding (migration 0110 / pg 0097).
  reminder?: ClaudeFindingReminder | null;
  // The reference-library sections it rests on, server-checked (migration 0117 / pg 0104).
  docCitations?: unknown;
  // A Claude + Codex pair's merged-away duplicate: the finding kept in its place (migration 0137).
  mergedInto?: number | null;
  // The other items of the run the reviewer said are the same issue, server-checked keys (migration 0224).
  sameIssue?: unknown;
}

// A story finding's origin off its row; null unless BOTH columns hold a value.
export function storyOf(r: Pick<FindingRow, 'storyIndex' | 'storyRef'>): ClaudeFindingStory | null {
  return r.storyIndex != null && Number.isInteger(r.storyIndex) && r.storyIndex >= 0 && r.storyRef
    ? { index: r.storyIndex, ref: r.storyRef }
    : null;
}

interface ReviewRow {
  id: number;
  prId: number;
  headSha: string;
  status: ClaudeReview['status'];
  // The model that ran — a Codex id on a Codex run, a retired Claude id on an old row: any string.
  model: string;
  // 0128: who ran it; NULL on older rows (read through `aiRunProvider`).
  provider?: string | null;
  // 0130: the effort the run used; NULL on older rows and before the run starts.
  effort?: string | null;
  scope: ClaudeReviewScope | null;
  reviewMode: ReviewMode | null;
  routeReason: ReviewRouteReason | null;
  summary: string | null;
  verdict: ClaudeReviewVerdict | null;
  userBody: string | null;
  userVerdict: ClaudeReviewVerdict | null;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheCreationTokens: number | null;
  numTurns: number | null;
  diffBytes: number | null;
  diffCapped: boolean | null;
  error: string | null;
  excludedFiles: string[] | null;
  postedReviewId: string | null;
  postedAt: Date | null;
  createdAt: Date;
  finishedAt: Date | null;
  // Migration 0168: when the AI Review tab first showed the finished run (db/claude-review-seen.ts).
  seenAt?: Date | null;
  // One object on runs from before several tickets; an array since (`storedList` reads both).
  ticket?: ClaudeReviewTicket | ClaudeReviewTicket[] | null;
  ticketAssessment?: ClaudeTicketAssessment | ClaudeTicketAssessment[] | null;
  followUp?: ClaudeReviewFollowUpRecord | null;
  // Absent on a host older than core migration 0071 — reads as 'manual'.
  trigger?: string | null;
  // A from-scratch run (migration 0133). NULL on every other row.
  fresh?: boolean | null;
  // "Review and post" (migration 0161): post when the run ends. NULL on every other row.
  postOnFinish?: boolean | null;
  // 'replies' on a replies pass (migration 0136). NULL on every full review.
  kind?: string | null;
  // Other reviewers' open threads, judged (migration 0076 / pg 0063). null on older rows.
  threadAssessments?: ClaudeThreadAssessment[] | null;
  commentsThrough?: Date | null;
  // The head's CI + each failing check, diagnosed (migration 0077 / pg 0064). null on older rows.
  ciFailures?: ClaudeCiFailuresRecord | null;
  // What auto-posting did with this run (migration 0087 / pg 0074). null on every other row.
  autoPost?: ClaudeAutoPostRecord | null;
  // The reference-library passages the run used, server-checked (migration 0117 / pg 0104). NULL =
  // the run did not read the library.
  docReferences?: unknown;
  // The tickets' open points the run was given (migration 0171). NULL = none.
  openPoints?: unknown;
  // What it read beside the PR (migration 0131). NULL = nothing.
  peersRead?: unknown;
  // What the team claim did (migration 0134). NULL = no claim attempted.
  teamClaim?: unknown;
  // A Claude + Codex pair (migration 0135). NULL on every ordinary run.
  pairId?: number | null;
  pairRole?: string | null;
  pairDropped?: number | null;
  // The pair's one review, on its FIRST row (migration 0137). NULL everywhere else.
  pairConsolidation?: unknown;
}

/** The stored pair columns → the wire, given the other half's id (null when not started). */
export function pairInfoOf(
  r: Pick<ReviewRow, 'id' | 'pairId' | 'pairRole' | 'pairDropped'>,
  otherReviewId: number | null,
): ClaudeReviewPairInfo | null {
  if (r.pairId == null || (r.pairRole !== 'first' && r.pairRole !== 'second')) return null;
  return {
    pairId: r.pairId,
    role: r.pairRole,
    otherReviewId,
    ...(r.pairRole === 'second' ? { dropped: r.pairDropped ?? null } : {}),
  };
}

/** The other half of each paired row among `rows` (all of one PR), by row id. */
function pairPartners(rows: ReadonlyArray<Pick<ReviewRow, 'id' | 'pairId' | 'pairRole'>>): Map<number, number> {
  const second = new Map<number, number>();
  for (const r of rows) if (r.pairRole === 'second' && r.pairId != null) second.set(r.pairId, r.id);
  const out = new Map<number, number>();
  for (const r of rows) {
    if (r.pairRole === 'first') {
      const other = second.get(r.id);
      if (other != null) out.set(r.id, other);
    } else if (r.pairRole === 'second' && r.pairId != null) out.set(r.id, r.pairId);
  }
  return out;
}

/** The stored auto-post record → the wire (ids dropped). null for anything malformed. */
export function autoPostWireOf(v: unknown): ClaudeAutoPostWire | null {
  if (v == null || typeof v !== 'object') return null;
  const r = v as Partial<ClaudeAutoPostRecord>;
  if (typeof r.status !== 'string' || typeof r.at !== 'string') return null;
  return {
    status: r.status,
    at: r.at,
    reason: r.reason ?? null,
    error: r.error ?? null,
    postedCount: Array.isArray(r.postedFindingIds) ? r.postedFindingIds.length : 0,
    ...(r.reason === 'already_posted'
      ? { alreadyPostedCount: Array.isArray(r.alreadyPostedFindingIds) ? r.alreadyPostedFindingIds.length : 0 }
      : {}),
    ...(r.verdict != null && typeof r.verdict === 'object' ? { verdict: r.verdict } : {}),
    ...(r.liftedBlock != null && typeof r.liftedBlock === 'object' ? { liftedBlock: r.liftedBlock } : {}),
    ...(Array.isArray(r.liftedTeammateBlocks) && r.liftedTeammateBlocks.length > 0
      ? { liftedTeammateBlocks: r.liftedTeammateBlocks }
      : {}),
    ...(typeof r.viaPairReviewId === 'number' ? { viaPairReviewId: r.viaPairReviewId } : {}),
    ...(typeof r.reasonPosted === 'string' && r.reasonPosted !== '' ? { reasonPosted: true } : {}),
    ...(r.reasonOnly === true ? { reasonOnly: true } : {}),
    ...(r.approvalWithdrawal != null && typeof r.approvalWithdrawal === 'object' ? { approvalWithdrawal: r.approvalWithdrawal } : {}),
    ...(r.withdrewApproval != null && typeof r.withdrewApproval === 'object' ? { withdrewApproval: r.withdrewApproval } : {}),
  };
}

// A stored CI record, or null for an older row / anything malformed (never a guessed shape).
export function ciRecordOf(v: unknown): ClaudeCiFailuresRecord | null {
  if (v == null || typeof v !== 'object') return null;
  const r = v as Partial<ClaudeCiFailuresRecord>;
  if (!Array.isArray(r.failures) || typeof r.state !== 'string') return null;
  return {
    state: r.state,
    checkCount: typeof r.checkCount === 'number' ? r.checkCount : 0,
    failures: r.failures,
  };
}

/**
 * Whether a stored finding is SHOWN. Praise is no longer a finding (new runs cannot submit one), and
 * an older run's stored praise rows are hidden on every read the SPA, the chat, posting and the
 * counts go through — never deleted. ⚠ Not applied to `ownPostedCommentsForPrs`: a praise comment
 * already on GitHub is still Limn's own comment.
 */
export function isShownFinding(f: { severity: ClaudeFindingSeverity }): boolean {
  return f.severity !== 'praise';
}

// The two meanings of `included = false` (and the pair's merged-away duplicate) live in a pure module
// (./finding-facts.ts) so the verdict rule can read them without this one.
export { isAlreadyPostedReraise, isMergedAway, isReaderIgnoredFinding } from './finding-facts.js';

function mapFinding(
  r: FindingRow,
  threadIds?: ReadonlyMap<number, number>,
  earlier?: ReadonlyMap<number, ClaudeFindingEarlierPost>,
): ClaudeFinding {
  const earlierPost = r.postedAt == null ? earlier?.get(r.id) : undefined;
  return {
    ...(earlierPost ? { earlierPost } : {}),
    id: r.id,
    reviewId: r.reviewId,
    path: r.path,
    line: r.line,
    side: r.side,
    diffAnchorId: diffAnchorId(r.path),
    severity: r.severity,
    title: r.title,
    // A story finding stored before its lead moved to post time began with that lead, which only
    // repeated the title on screen (shared `stripStoredStoryLead`).
    body: stripStoredStoryLead(r.body, storyOf(r)),
    editedBody: r.editedBody,
    suggestion: r.suggestion,
    diffHunk: r.diffHunk,
    anchored: r.anchored,
    fileInDiff: r.fileInDiff,
    included: r.included,
    postedAt: iso(r.postedAt),
    githubCommentId: r.githubCommentId,
    postedCommentKind: r.postedCommentKind,
    postedAuto: r.postedAuto === true && r.postedAt != null,
    createdAt: isoReq(r.createdAt),
    priorFindingId: r.priorFindingId ?? null,
    lens: asLens(r.lens),
    story: storyOf(r),
    autoResolve: r.autoResolve ?? null,
    reminder: r.reminder == null ? null : { githubCommentId: r.reminder.githubCommentId, postedCommentKind: r.reminder.postedCommentKind, postedAt: r.reminder.postedAt },
    // COMPUTED ON READ, never stored: a posted INLINE finding's comment is a synced review comment
    // (`review_comments.database_id`), whose thread is the Changes tab's jump target. A finding
    // posted inside a review before its comment id was read back matches by its root comment
    // (`postedFindingThreadIds`).
    threadId: r.postedCommentKind === 'inline' ? (threadIds?.get(r.id) ?? null) : null,
    ...docCitationsWireOf(r.docCitations),
    ...sameIssueWireOf(r.sameIssue),
  };
}

// A finding's same-issue keys — the key only when it names some, so a run stored before the field (or
// naming none) reads exactly as before (shared `sameIssueKeysOf` re-checks the stored shape).
function sameIssueWireOf(v: unknown): Pick<ClaudeFinding, 'sameIssue'> {
  const keys = sameIssueKeysOf(v);
  return keys.length > 0 ? { sameIssue: keys } : {};
}

// A finding's library citations — the key only when it has some, so a run without the library reads
// exactly as before.
function docCitationsWireOf(v: unknown): Pick<ClaudeFinding, 'docCitations'> {
  const list = referenceDocCitationsFromStored(v);
  return list.length > 0 ? { docCitations: list } : {};
}

// A stored lens outside today's list reads as a general finding, never a made-up label.
function asLens(v: string | null | undefined): ClaudeFindingLens | null {
  return v != null && (CLAUDE_FINDING_LENSES as readonly string[]).includes(v)
    ? (v as ClaudeFindingLens)
    : null;
}

// The stored follow-up + each item's DERIVED `reraisedFindingId` (the first of this run's
// findings whose priorFindingId points at the item's earlier finding).
function mapFollowUp(
  fu: ClaudeReviewFollowUpRecord | null | undefined,
  findings: FindingRow[],
): ClaudeReviewFollowUp | null {
  if (!fu) return null;
  const firstByPrior = new Map<number, number>();
  for (const f of findings) {
    if (f.priorFindingId != null && !firstByPrior.has(f.priorFindingId)) {
      firstByPrior.set(f.priorFindingId, f.id);
    }
  }
  return {
    ...fu,
    items: (fu.items ?? []).map((it) => ({
      ...it,
      reraisedFindingId: firstByPrior.get(it.priorFindingId) ?? null,
    })),
  };
}

function mapReview(
  r: ReviewRow,
  findings: FindingRow[],
  head: ClaudeReviewHeadState | null = null,
  threadIds?: ReadonlyMap<number, number>,
  earlier?: ReadonlyMap<number, ClaudeFindingEarlierPost>,
  pairOther: number | null = null,
): ClaudeReview {
  const tickets = ticketEntriesOf(r.ticket, r.ticketAssessment);
  return {
    id: r.id,
    prId: r.prId,
    headSha: r.headSha,
    status: r.status,
    model: r.model,
    provider: aiRunProvider(r.provider, r.model),
    effort: r.effort ?? null,
    scope: r.scope,
    reviewMode: r.reviewMode,
    routeReason: r.routeReason,
    summary: r.summary,
    verdict: r.verdict,
    userBody: r.userBody,
    userVerdict: r.userVerdict,
    costUsd: r.costUsd,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    cacheReadTokens: r.cacheReadTokens,
    cacheCreationTokens: r.cacheCreationTokens,
    numTurns: r.numTurns,
    diffBytes: r.diffBytes,
    diffCapped: r.diffCapped,
    error: r.error,
    excludedFiles: r.excludedFiles ?? [],
    postedReviewId: r.postedReviewId,
    postedAt: iso(r.postedAt),
    seenAt: iso(r.seenAt ?? null),
    createdAt: isoReq(r.createdAt),
    finishedAt: iso(r.finishedAt),
    findings: findings.map((f) => mapFinding(f, threadIds, earlier)),
    tickets,
    ticket: tickets[0]?.ticket ?? null,
    ticketAssessment: tickets[0]?.assessment ?? null,
    head,
    followUp: mapFollowUp(r.followUp, findings),
    trigger: r.trigger === 'auto' ? 'auto' : 'manual',
    ...(r.fresh === true ? { fresh: true } : {}),
    ...(r.postOnFinish === true ? { postOnFinish: true } : {}),
    ...(r.kind === 'replies' ? { kind: 'replies' as const } : {}),
    // null = this run did not assess threads (older row, skip, not succeeded) — never [].
    threadAssessments: Array.isArray(r.threadAssessments) ? r.threadAssessments : null,
    threadAssessmentCounts: Array.isArray(r.threadAssessments)
      ? threadAssessmentCounts(r.threadAssessments)
      : null,
    // null = this run did not look at CI (older row, skip, not succeeded, checks unreadable).
    ...ciWireOf(r.ciFailures),
    autoPost: autoPostWireOf(r.autoPost),
    docReferences: reviewDocReferencesFromStored(r.docReferences),
    openPoints: openPointsFromStored(r.openPoints),
    alsoRead: peersReadFromStored(r.peersRead),
    ...(r.pairId != null ? { pair: pairInfoOf(r, pairOther) } : {}),
    teamClaim: teamClaimRecordOf(r.teamClaim),
  };
}

/** The stored team-claim record → the wire. null for anything malformed (or none). */
export function teamClaimRecordOf(v: unknown): ClaudeTeamClaimRecord | null {
  if (v == null || typeof v !== 'object') return null;
  const r = v as Partial<ClaudeTeamClaimRecord>;
  if (typeof r.context !== 'string' || (r.state !== 'marked' && r.state !== 'unmarked') || typeof r.at !== 'string') {
    return null;
  }
  return {
    context: r.context,
    state: r.state,
    reason: r.reason === 'no_access' || r.reason === 'error' ? r.reason : null,
    lastLine:
      r.lastLine === 'reviewing' ||
      r.lastLine === 'reviewed' ||
      r.lastLine === 'unfinished' ||
      r.lastLine === 'cleared' ||
      r.lastLine === 'superseded'
        ? r.lastLine
        : null,
    at: r.at,
  };
}

function ciWireOf(v: unknown): Pick<ClaudeReview, 'ciFailures' | 'ciState'> {
  const rec = ciRecordOf(v);
  return rec
    ? { ciFailures: rec.failures, ciState: { state: rec.state, checkCount: rec.checkCount } }
    : { ciFailures: null, ciState: null };
}

const summaryOf = (r: ReviewRow): ClaudeReviewSummary => ({
  id: r.id,
  headSha: r.headSha,
  status: r.status,
  model: r.model,
  provider: aiRunProvider(r.provider, r.model),
  effort: r.effort ?? null,
  scope: r.scope,
  reviewMode: r.reviewMode,
  verdict: r.verdict,
  userVerdict: r.userVerdict,
  costUsd: r.costUsd,
  postedAt: iso(r.postedAt),
  createdAt: isoReq(r.createdAt),
  finishedAt: iso(r.finishedAt),
  trigger: r.trigger === 'auto' ? 'auto' : 'manual',
  ...(r.fresh === true ? { fresh: true } : {}),
  ...(r.kind === 'replies' ? { kind: 'replies' as const } : {}),
  ...heldPostedVerdictOf(r.verdict, r.autoPost),
});

/**
 * The verdict auto-posting SUBMITTED when it HELD the run's own (posted or partial only). Compared to
 * the run's verdict, not `wanted`: an open earlier point lowers `wanted` itself (PR 250816: the run
 * said Approve, the record reads wanted = submitted = COMMENT, held `open_findings`).
 */
export function heldPostedVerdictOf(
  runVerdict: ClaudeReviewVerdict | null,
  a: ClaudeAutoPostRecord | null | undefined,
): Pick<ClaudeReviewSummary, 'postedVerdict'> {
  const v = a?.verdict;
  if (a == null || v == null || v.heldReason == null || runVerdict == null || v.submitted === runVerdict) return {};
  if (a.status !== 'posted' && a.status !== 'partial') return {};
  return { postedVerdict: v.submitted };
}

// ---- Reads (account-scoped via the join up to repos.accountId — IDOR guard) ----

export async function getClaudeReviewById(
  ctx: AgentContext,
  reviewId: number,
  accountId: number,
): Promise<ClaudeReview | null> {
  const { cr, crf, prs, repos } = tables(ctx);
  const rows = (await ctx.db
    .select({ review: cr, prHeadSha: prs.headSha })
    .from(cr)
    .innerJoin(prs, eq(prs.id, cr.prId))
    .innerJoin(repos, eq(repos.id, prs.repoId))
    .where(and(eq(cr.id, reviewId), eq(repos.accountId, accountId)))
    .limit(1)
    .execute()) as Array<{ review: ReviewRow; prHeadSha: string | null }>;
  const row = rows[0]?.review ?? null;
  if (!row) return null;
  const findings = ((await ctx.db
    .select()
    .from(crf)
    .where(eq(crf.reviewId, reviewId))
    .orderBy(asc(crf.id))
    // ⚠ A pair's MERGED-AWAY duplicate is never read as one of the run's findings: not shown, posted,
    // counted in a verdict or sent to AI Fix (the finding kept in its place carries the point).
    .execute()) as FindingRow[]).filter((f) => isShownFinding(f) && !isMergedAway(f));
  const head = await reviewHeadState(ctx, row.prId, row.headSha, rows[0]!.prHeadSha);
  // What is already on GitHub (posted-state.ts): stamps this run's lost posts, derives the rest.
  const earlier = await reconcilePostedState(ctx, row, accountId, findings).catch((err) => {
    ctx.log?.warn?.(`claude review ${reviewId}: could not read what is already on GitHub: ${err instanceof Error ? err.message : String(err)}`);
    return new Map<number, ClaudeFindingEarlierPost>();
  });
  const threadIds = await postedFindingThreadIds(ctx, row.prId, accountId, findings);
  const review = mapReview(row, findings, head, threadIds, earlier, row.pairId != null ? await pairOtherOf(ctx, row) : null);
  if (review.followUp) review.followUp = await withThreadState(ctx, row.prId, review.followUp);
  if (row.status === 'succeeded') review.settledEarlier = await settledEarlierFor(ctx, row.prId, accountId, row.id, review.followUp ?? null);
  return review;
}

/** The other half of a paired run (same PR), or null when it has not started. */
async function pairOtherOf(ctx: AgentContext, row: Pick<ReviewRow, 'id' | 'prId' | 'pairId' | 'pairRole'>): Promise<number | null> {
  if (row.pairRole === 'second') return row.pairId ?? null;
  const { cr } = tables(ctx);
  const rows = (await ctx.db
    .select({ id: cr.id })
    .from(cr)
    .where(and(eq(cr.prId, row.prId), eq(cr.pairId, row.id), eq(cr.pairRole, 'second')))
    .limit(1)
    .execute()) as Array<{ id: number }>;
  return rows[0]?.id ?? null;
}

/**
 * DERIVED on read: the findings an EARLIER review settled by accepting a reply, which therefore
 * left this run's follow-up (`ClaudeReview.settledEarlier`). The same loader the run uses
 * (`loadSettledByReplyFindings`), so the pane and the prompt name the same findings. DB-only, no
 * model call. An id this run's own follow-up still lists is left out (it shows there).
 */
async function settledEarlierFor(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  reviewId: number,
  fu: ClaudeReviewFollowUp | null,
): Promise<ClaudeSettledFinding[]> {
  const settled = await loadSettledByReplyFindings(ctx, prId, accountId, reviewId);
  const listed = new Set((fu?.items ?? []).map((it) => it.priorFindingId));
  return settled
    .filter((f) => !listed.has(f.id) && f.severity !== 'praise')
    .map((f) => ({
      priorFindingId: f.id,
      path: f.path,
      line: f.line ?? null,
      ...(f.side ? { side: f.side } : {}),
      ...(f.severity ? { severity: f.severity } : {}),
      title: f.title,
      acceptKind: f.acceptKind ?? null,
      reply: f.replyAuthor !== 'unknown' || f.reply !== '' ? { author: f.replyAuthor, excerpt: f.reply } : null,
      acceptedInReviewId: f.acceptedInReviewId ?? null,
    }));
}

/**
 * DERIVED on read, for follow-up items whose thread was found at run time (`threadFindingId`): is
 * the thread resolved NOW, and what auto resolve / the pushback did on it (both are recorded on the
 * thread's OWNER finding row, which may belong to an older run). Scoped to this PR, which the
 * caller already ownership-checked.
 */
async function withThreadState(
  ctx: AgentContext,
  prId: number,
  fu: ClaudeReviewFollowUp,
): Promise<ClaudeReviewFollowUp> {
  // A PR-LEVEL finding's owner (`prComment.findingId`) holds its records the same way.
  const ownerOf = (it: ClaudeReviewFollowUp['items'][number]): number | null => it.threadFindingId ?? it.prComment?.findingId ?? null;
  const ownerIds = [...new Set(fu.items.map(ownerOf).filter((x): x is number => x != null))];
  const threadIds = [...new Set(fu.items.map((it) => it.threadId).filter((x): x is number => x != null))];
  if (ownerIds.length === 0 && threadIds.length === 0) return fu;
  const { cr, crf } = tables(ctx);
  const rt = (ctx.schema as any).reviewThreads;
  const [owners, threads] = await Promise.all([
    ownerIds.length === 0
      ? Promise.resolve([] as Array<{ id: number; autoResolve: FindingAutoResolveRecord | null; pushback: FindingPushbackRecord | null }>)
      : (ctx.db
          .select({ id: crf.id, autoResolve: crf.autoResolve, pushback: crf.pushback })
          .from(crf)
          .innerJoin(cr, eq(cr.id, crf.reviewId))
          .where(and(inArray(crf.id, ownerIds), eq(cr.prId, prId)))
          .execute() as Promise<Array<{ id: number; autoResolve: FindingAutoResolveRecord | null; pushback: FindingPushbackRecord | null }>>),
    threadIds.length === 0
      ? Promise.resolve([] as Array<{ id: number; isResolved: boolean }>)
      : (ctx.db
          .select({ id: rt.id, isResolved: rt.isResolved })
          .from(rt)
          .where(and(inArray(rt.id, threadIds), eq(rt.prId, prId)))
          .execute() as Promise<Array<{ id: number; isResolved: boolean }>>),
  ]);
  const ownerById = new Map(owners.map((o) => [o.id, o]));
  const resolvedById = new Map(threads.map((t) => [t.id, !!t.isResolved]));
  return {
    ...fu,
    items: fu.items.map((it) => {
      const owner = ownerOf(it);
      if (owner == null && it.threadId == null) return it;
      const o = owner != null ? ownerById.get(owner) : undefined;
      return {
        ...it,
        threadResolved: it.threadId != null ? (resolvedById.get(it.threadId) ?? null) : null,
        autoResolve: o?.autoResolve ?? null,
        pushback: o?.pushback ?? null,
      };
    }),
  };
}

/**
 * WHAT IS ALREADY ON GITHUB for this run's unposted findings (`posted-state.ts`). Reads the PR's
 * findings (every run), its synced threads and PR comments, and the account's login. STAMPS a
 * finding whose own post is on GitHub though the run never recorded it (GitHub's answer was lost),
 * mutating `findings` in place and correcting the run's auto-post record; returns `earlierPost`
 * for the rest. DB-only, no GitHub call. Nothing unposted ⇒ no read.
 */
async function reconcilePostedState(
  ctx: AgentContext,
  row: ReviewRow,
  accountId: number,
  findings: FindingRow[],
): Promise<Map<number, ClaudeFindingEarlierPost>> {
  const failedAutoPost = row.autoPost != null && (row.autoPost.status === 'failed' || row.autoPost.status === 'partial') && (row.autoPost.findingIds ?? []).length > 0;
  if (row.status !== 'succeeded' || (!findings.some((f) => f.postedAt == null) && !failedAutoPost)) return new Map();
  const { cr, crf } = tables(ctx);
  const { reviewThreads: rt, reviewComments: rc, prComments: pc, users, accounts } = ctx.schema as any;
  const allRuns = (await ctx.db
    .select({ id: cr.id, createdAt: cr.createdAt, kind: cr.kind })
    .from(cr)
    .where(and(eq(cr.prId, row.prId), eq(cr.accountId, accountId)))
    .execute()) as Array<{ id: number; createdAt: unknown; kind: string | null }>;
  // The reader's own runs: a teammate's imported review is their post, never one of ours, so it is
  // never STAMPED (no `runStartedAt`). Its POSTED findings still join `findings`: a follow-up that
  // anchored on the teammate's review re-raises their point with `priorFindingId` on it, and that
  // chain must reach the teammate's comment, or a manual Post puts the same point up twice.
  const runs = allRuns.filter((r) => r.kind !== TEAMMATE_KIND);
  const runIds = allRuns.map((r) => r.id);
  const all = (await ctx.db
    .select({
      id: crf.id,
      reviewId: crf.reviewId,
      path: crf.path,
      line: crf.line,
      body: crf.body,
      editedBody: crf.editedBody,
      priorFindingId: crf.priorFindingId,
      postedAt: crf.postedAt,
      githubCommentId: crf.githubCommentId,
      postedCommentKind: crf.postedCommentKind,
      postedAuto: crf.postedAuto,
      reminder: crf.reminder,
      severity: crf.severity,
    })
    .from(crf)
    .where(inArray(crf.reviewId, runIds))
    .execute()) as Array<Omit<PostedStateInput['findings'][number], 'reminderCommentIds'> & { severity: ClaudeFindingSeverity; reminder: ClaudeFindingReminder | null }>;
  const threads = (await ctx.db
    .select({ id: rt.id, path: rt.path, line: rt.line })
    .from(rt)
    .where(eq(rt.prId, row.prId))
    .execute()) as Array<{ id: number; path: string; line: number | null }>;
  const threadCommentRows = threads.length === 0
    ? []
    : ((await ctx.db
        .select({ threadId: rc.threadId, databaseId: rc.databaseId, body: rc.body, authorLogin: users.githubLogin, createdAt: rc.createdAt })
        .from(rc)
        .leftJoin(users, eq(users.id, sql`coalesce(${rc.limnPostedByUserId}, ${rc.authorId})`)) // the TRUE poster (db/limn-bots.ts)
        .where(eq(rc.prId, row.prId))
        .execute()) as Array<Omit<ThreadComment, 'createdAt'> & { createdAt: unknown }>);
  const prCommentRows = (await ctx.db
    .select({ databaseId: pc.databaseId, body: pc.body, authorLogin: users.githubLogin, createdAt: pc.createdAt })
    .from(pc)
    .leftJoin(users, eq(users.id, sql`coalesce(${pc.limnPostedByUserId}, ${pc.authorId})`)) // the TRUE poster (db/limn-bots.ts)
    .where(eq(pc.prId, row.prId))
    .execute()) as Array<{ databaseId: string | null; body: string | null; authorLogin: string | null; createdAt: unknown }>;
  const login = (
    (await ctx.db
      .select({ login: accounts.githubLogin })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .limit(1)
      .execute()) as Array<{ login: string | null }>
  )[0]?.login ?? null;
  const ms = (d: unknown): number => (d instanceof Date ? d.getTime() : d == null ? 0 : new Date(d as string | number).getTime());
  const input: PostedStateInput = {
    // Praise is never shown or posted (`isShownFinding`).
    findings: all
      .filter((f) => f.severity !== 'praise')
      .map(({ reminder, ...f }) => ({
        ...f,
        postedAt: f.postedAt == null ? null : new Date(ms(f.postedAt)),
        reminderCommentIds: reminder == null ? [] : [reminder.githubCommentId, ...(reminder.earlierCommentIds ?? [])],
      })),
    runStartedAt: new Map(runs.map((r) => [r.id, ms(r.createdAt)])),
    threads,
    threadComments: threadCommentRows.map((c) => ({ ...c, createdAt: ms(c.createdAt) })),
    prComments: prCommentRows.map((c) => ({ ...c, createdAt: ms(c.createdAt) })),
    accountLogin: login,
  };

  const stamps = stampsFor(input, row.id);
  if (stamps.length > 0) {
    for (const st of stamps) {
      // Compare-and-set: a post recorded meanwhile wins.
      const done = (await ctx.db
        .update(crf)
        .set({
          postedAt: st.postedAt,
          githubCommentId: st.githubCommentId,
          postedCommentKind: st.postedCommentKind,
          ...(st.postedAuto ? { postedAuto: true } : {}),
        })
        .where(and(eq(crf.id, st.findingId), isNull(crf.postedAt)))
        .returning({ id: crf.id })
        .execute()) as Array<{ id: number }>;
      if (done.length === 0) continue;
      ctx.log?.info?.(`claude review ${row.id}: finding ${st.findingId} is already on GitHub (comment ${st.githubCommentId}); recorded as posted`);
      for (const f of findings) {
        if (f.id !== st.findingId) continue;
        f.postedAt = st.postedAt;
        f.githubCommentId = st.githubCommentId;
        f.postedCommentKind = st.postedCommentKind;
        if (st.postedAuto) f.postedAuto = true;
      }
      for (const f of input.findings as PostedStateInput['findings'][number][]) {
        if (f.id !== st.findingId) continue;
        f.postedAt = st.postedAt;
        f.githubCommentId = st.githubCommentId;
        f.postedCommentKind = st.postedCommentKind;
        if (st.postedAuto) f.postedAuto = true;
      }
    }
  }
  if (failedAutoPost) await correctAutoPostRecord(ctx, row, landedAutoPosts(input, row.id, row.autoPost!.findingIds ?? []));
  return earlierPostsFor(input, row.id);
}

/**
 * A FAILED / PARTIAL auto-post record whose findings turned out to be on GitHub after all (a lost
 * answer, found by `reconcilePostedState`): rewritten to what GitHub holds, so the tab stops saying
 * "Couldn't post automatically" over comments that are there.
 */
async function correctAutoPostRecord(ctx: AgentContext, row: ReviewRow, landed: readonly number[]): Promise<void> {
  const rec = row.autoPost;
  if (rec == null || (rec.status !== 'failed' && rec.status !== 'partial')) return;
  const tried = rec.findingIds ?? [];
  if (tried.length === 0) return;
  const landedSet = new Set(landed);
  const posted = tried.filter((id) => landedSet.has(id));
  if (posted.length === 0 || posted.length === (rec.postedFindingIds ?? []).length) return;
  const all = posted.length === tried.length;
  const next: ClaudeAutoPostRecord = {
    ...rec,
    status: all ? 'posted' : 'partial',
    error: all ? null : rec.error,
    postedFindingIds: posted,
  };
  const { cr } = tables(ctx);
  await ctx.db.update(cr).set({ autoPost: next }).where(eq(cr.id, row.id)).execute();
  row.autoPost = next;
}

/**
 * Finding id → local review-thread id, for this run's POSTED INLINE findings. Scoped to the
 * review's own PR (already ownership-checked by the caller), so a comment can only resolve to a
 * thread on that PR. By the stored GitHub comment id first; a finding with none (posted inside a
 * review before the comment ids were read back) — or whose id is not synced — falls back to the
 * ONE shared matcher (`findFindingThread`: the root comment is the account's own, on the same file,
 * carries Limn's marker and starts with the finding's text). That fallback reads the PR's threads
 * only when some posted inline finding is still unmatched. Nothing matching = no entry (the finding
 * keeps its path/line link).
 */
async function postedFindingThreadIds(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  findings: FindingRow[],
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const posted = findings.filter((f) => f.postedCommentKind === 'inline' && f.postedAt != null);
  if (posted.length === 0) return out;
  const { reviewThreads: rt, reviewComments: rc, users, accounts } = ctx.schema as any;
  const ids = [...new Set(posted.map((f) => f.githubCommentId).filter((x): x is string => x != null))];
  const taken = new Set<number>();
  if (ids.length > 0) {
    const rows = (await ctx.db
      .select({ databaseId: rc.databaseId, threadId: rt.id })
      .from(rc)
      .innerJoin(rt, eq(rt.id, rc.threadId))
      .where(and(eq(rt.prId, prId), inArray(rc.databaseId, ids)))
      .execute()) as Array<{ databaseId: string | null; threadId: number }>;
    const byComment = new Map<string, number>();
    for (const r of rows) if (r.databaseId != null) byComment.set(r.databaseId, r.threadId);
    for (const f of posted) {
      const t = f.githubCommentId != null ? byComment.get(f.githubCommentId) : undefined;
      if (t != null && !taken.has(t)) {
        out.set(f.id, t);
        taken.add(t);
      }
    }
  }
  const rest = posted.filter((f) => !out.has(f.id));
  if (rest.length === 0) return out;
  const paths = [...new Set(rest.map((f) => f.path))];
  const threads = (await ctx.db
    .select({ id: rt.id, path: rt.path })
    .from(rt)
    .where(and(eq(rt.prId, prId), inArray(rt.path, paths)))
    .execute()) as Array<{ id: number; path: string }>;
  if (threads.length === 0) return out;
  const commentRows = (await ctx.db
    .select({
      threadId: rc.threadId,
      databaseId: rc.databaseId,
      body: rc.body,
      authorLogin: users.githubLogin,
      createdAt: rc.createdAt,
    })
    .from(rc)
    .leftJoin(users, eq(users.id, sql`coalesce(${rc.limnPostedByUserId}, ${rc.authorId})`)) // the TRUE poster (db/limn-bots.ts)
    .where(inArray(rc.threadId, threads.map((t) => t.id)))
    .execute()) as Array<Omit<ThreadComment, 'createdAt'> & { createdAt: Date | null }>;
  const comments: ThreadComment[] = commentRows.map((c) => ({ ...c, createdAt: c.createdAt?.getTime?.() ?? 0 }));
  const login = (
    (await ctx.db
      .select({ login: accounts.githubLogin })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .limit(1)
      .execute()) as Array<{ login: string | null }>
  )[0]?.login ?? null;
  for (const f of rest) {
    const t = findFindingThread(f, threads, comments, login, taken);
    if (t) {
      out.set(f.id, t.id);
      taken.add(t.id);
    }
  }
  return out;
}

export async function getLatestClaudeReview(
  ctx: AgentContext,
  prId: number,
  accountId: number,
): Promise<ClaudeReview | null> {
  const { cr, prs, repos } = tables(ctx);
  const rows = (await ctx.db
    .select({ id: cr.id })
    .from(cr)
    .innerJoin(prs, eq(prs.id, cr.prId))
    .innerJoin(repos, eq(repos.id, prs.repoId))
    // ⚠ The latest FULL review: a replies pass (kind 'replies') is listed in the history only.
    .where(and(eq(cr.prId, prId), eq(repos.accountId, accountId), isNull(cr.kind)))
    .orderBy(desc(cr.id))
    .limit(1)
    .execute()) as Array<{ id: number }>;
  const row = rows[0] ?? null;
  if (!row) return null;
  // A Claude + Codex pair reads as ONE review (./pair-view.ts).
  return getReviewView(ctx, row.id, accountId);
}

/**
 * A run AS THE READER SEES IT: an ordinary run as stored (`getClaudeReviewById`); either half of a
 * CLAUDE + CODEX PAIR as the pair's ONE consolidated review (./pair-view.ts `buildPairView`) — one
 * summary, one verdict, both halves' findings with their source, addressed by the pair's latest half.
 * What the AI Review tab, AI Fix's seed and the review chat read. Account-scoped like the raw read.
 */
export async function getReviewView(ctx: AgentContext, reviewId: number, accountId: number): Promise<ClaudeReview | null> {
  const one = await getClaudeReviewById(ctx, reviewId, accountId);
  if (!one?.pair) return one;
  const otherId = one.pair.otherReviewId;
  const other = otherId != null ? await getClaudeReviewById(ctx, otherId, accountId) : null;
  const usable = other != null && other.prId === one.prId ? other : null;
  const [first, second] = one.pair.role === 'first' ? [one, usable] : [usable, one];
  const stored = await readPairConsolidation(ctx, one.pair.pairId, one.prId);
  return buildPairView(first, second, stored, isPairBusy(one.pair.pairId));
}

/** The stored consolidation of a pair (on its FIRST row, same PR), or null. */
export async function readPairConsolidation(
  ctx: AgentContext,
  pairId: number,
  prId: number,
): Promise<ClaudeReviewPairConsolidation | null> {
  const { cr } = tables(ctx);
  const rows = (await ctx.db
    .select({ pairConsolidation: cr.pairConsolidation })
    .from(cr)
    .where(and(eq(cr.id, pairId), eq(cr.prId, prId)))
    .limit(1)
    .execute()) as Array<{ pairConsolidation: unknown }>;
  return pairConsolidationOf(rows[0]?.pairConsolidation);
}

/**
 * WRITE A PAIR'S CONSOLIDATION, once, when the pair ends: the record on its FIRST row and each
 * merged-away duplicate's `merged_into` — in ONE transaction (DB only, no network inside). A
 * duplicate is marked only while it is unposted and belongs to the pair's halves (`halfIds`).
 */
export async function savePairConsolidation(
  ctx: AgentContext,
  pairId: number,
  halfIds: readonly number[],
  record: ClaudeReviewPairConsolidation,
): Promise<void> {
  const { cr, crf } = tables(ctx);
  const merged = Object.entries(record.mergedFrom).map(([id, keep]) => ({ id: Number(id), keep }));
  await ctx.runTransaction(async (tx) => {
    for (const m of merged) {
      await tx
        .update(crf)
        .set({ mergedInto: m.keep })
        .where(and(eq(crf.id, m.id), inArray(crf.reviewId, [...halfIds]), isNull(crf.postedAt)))
        .execute();
    }
    await tx.update(cr).set({ pairConsolidation: record }).where(eq(cr.id, pairId)).execute();
  });
}

/**
 * The id of the PR's newest SUCCEEDED run, or null when none succeeded. What AI Fix builds from: a
 * failed (or still running) latest run must not hide an older finished one.
 */
export async function getLatestSucceededReviewId(
  ctx: AgentContext,
  prId: number,
  accountId: number,
): Promise<number | null> {
  const { cr, prs, repos } = tables(ctx);
  const rows = (await ctx.db
    .select({ id: cr.id })
    .from(cr)
    .innerJoin(prs, eq(prs.id, cr.prId))
    .innerJoin(repos, eq(repos.id, prs.repoId))
    .where(and(eq(cr.prId, prId), eq(repos.accountId, accountId), eq(cr.status, 'succeeded'), isNull(cr.kind)))
    .orderBy(desc(cr.id))
    .limit(1)
    .execute()) as Array<{ id: number }>;
  return rows[0]?.id ?? null;
}

export async function listClaudeReviewHistory(
  ctx: AgentContext,
  prId: number,
  accountId: number,
): Promise<ClaudeReviewSummary[]> {
  const { cr, crf, prs, repos } = tables(ctx);
  const rows = (await ctx.db
    .select({ review: cr })
    .from(cr)
    .innerJoin(prs, eq(prs.id, cr.prId))
    .innerJoin(repos, eq(repos.id, prs.repoId))
    // The reader's own runs (replies passes included). Teammates' posted reviews are listed apart
    // (`ClaudeReviewResponse.teammateReviews`, db/teammate-reviews.ts).
    .where(and(eq(cr.prId, prId), eq(repos.accountId, accountId), ownRunsOnly(cr.kind)))
    .orderBy(desc(cr.id))
    .execute()) as Array<{ review: ReviewRow }>;
  // Each run's finding count, for the history list — ONE grouped read over the runs just listed.
  const ids = rows.map(({ review }) => review.id);
  const counts = new Map<number, number>();
  if (ids.length > 0) {
    const tally = (await ctx.db
      .select({ reviewId: crf.reviewId, n: sql<number>`count(*)` })
      .from(crf)
      // A pair's merged-away duplicates are not findings of the review (pair-view.ts).
      .where(and(inArray(crf.reviewId, ids), isNull(crf.mergedInto)))
      .groupBy(crf.reviewId)
      .execute()) as Array<{ reviewId: number; n: number }>;
    for (const t of tally) counts.set(t.reviewId, Number(t.n));
  }
  const partners = pairPartners(rows.map((r) => r.review));
  // A pair's ONE verdict, from its consolidation on the first row (listed here too).
  const pairVerdictOf = new Map<number, ClaudeReviewVerdict | null>();
  for (const { review } of rows) {
    if (review.pairRole === 'first') pairVerdictOf.set(review.id, pairConsolidationOf(review.pairConsolidation)?.verdict ?? null);
  }
  return rows.map(({ review }) => {
    const pair = review.pairId != null ? pairInfoOf(review, partners.get(review.id) ?? null) : null;
    return {
      ...summaryOf(review),
      findingCount: counts.get(review.id) ?? 0,
      ...(pair ? { pair: { ...pair, verdict: pairVerdictOf.get(pair.pairId) ?? null } } : {}),
    };
  });
}

// The window that scopes the cross-PR list (mirrors the core backfill default of 90d).
const LIST_WINDOW_DAYS = Number.parseInt(process.env.PRO_REVIEW_LIST_WINDOW_DAYS ?? '', 10) || 90;

export async function listAllClaudeReviews(
  ctx: AgentContext,
  accountId: number,
): Promise<ClaudeReviewListItem[]> {
  const { cr, prs, repos } = tables(ctx);
  const cutoff = new Date(Date.now() - LIST_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  // sqlite timestamps are unix SECONDS.
  const tsBound = Math.floor(cutoff.getTime() / 1000);
  const rows = (await ctx.db
    .select({
      reviewId: cr.id,
      prId: cr.prId,
      owner: repos.owner,
      name: repos.name,
      prNumber: prs.number,
      prTitle: prs.title,
      prState: prs.state,
      summary: cr.summary,
      verdict: cr.verdict,
      headSha: cr.headSha,
      status: cr.status,
      createdAt: cr.createdAt,
      finishedAt: cr.finishedAt,
    })
    .from(cr)
    .innerJoin(prs, eq(prs.id, cr.prId))
    .innerJoin(repos, eq(repos.id, prs.repoId))
    .where(
      and(
        eq(repos.accountId, accountId),
        eq(cr.status, 'succeeded'),
        // Full reviews only: a replies pass is not "the PR's review".
        isNull(cr.kind),
        or(
          eq(prs.state, 'open'),
          gte(sql`coalesce(${prs.mergedAt}, ${prs.closedAt}, ${prs.openedAt})`, tsBound),
        ),
      ),
    )
    .orderBy(desc(cr.finishedAt), desc(cr.createdAt))
    .execute()) as Array<{
    reviewId: number;
    prId: number;
    owner: string;
    name: string;
    prNumber: number;
    prTitle: string;
    prState: ClaudeReviewListItem['prState'];
    summary: string | null;
    verdict: ClaudeReviewVerdict | null;
    headSha: string;
    status: ClaudeReview['status'];
    createdAt: Date;
    finishedAt: Date | null;
  }>;

  const seen = new Set<number>();
  const items: ClaudeReviewListItem[] = [];
  for (const r of rows) {
    if (seen.has(r.prId)) continue;
    seen.add(r.prId);
    items.push({
      reviewId: r.reviewId,
      prId: r.prId,
      repoFullName: `${r.owner}/${r.name}`,
      prNumber: r.prNumber,
      prTitle: r.prTitle,
      prState: r.prState,
      summary: r.summary,
      verdict: r.verdict,
      headSha: r.headSha,
      status: r.status,
      createdAt: isoReq(r.createdAt),
      finishedAt: iso(r.finishedAt),
    });
  }
  return items;
}

/**
 * The LATEST run per PR for a batch of PR ids — the Open PRs table's "Claude review" column, ONE
 * query for the whole list. Account-scoped through `repos.accountId` (a foreign or unknown id is
 * simply absent). `headMoved` compares the run's head with the PR's SYNCED head; an unknown synced
 * head is never "moved". DB-only: no GitHub call, no model.
 */
export async function getLatestReviewStates(
  ctx: AgentContext,
  prIds: readonly number[],
  accountId: number,
  // TRAILING: the AI Fix manager's in-memory claim (`isFixRunning`). When given, each state also
  // carries `fix` ('running' / 'ready') from ONE batched ai_fixes read. Absent ⇒ no `fix` field.
  fixRunning?: (prId: number) => boolean,
): Promise<ClaudeReviewPrState[]> {
  if (prIds.length === 0) return [];
  const { cr, prs, repos } = tables(ctx);
  const rows = (await ctx.db
    .select({
      reviewId: cr.id,
      prId: cr.prId,
      status: cr.status,
      verdict: cr.verdict,
      headSha: cr.headSha,
      finishedAt: cr.finishedAt,
      createdAt: cr.createdAt,
      ticket: cr.ticket,
      prHeadSha: prs.headSha,
      trigger: cr.trigger,
      kind: cr.kind,
      pairId: cr.pairId,
      pairConsolidation: cr.pairConsolidation,
      provider: cr.provider,
      model: cr.model,
      effort: cr.effort,
      reviewMode: cr.reviewMode,
    })
    .from(cr)
    .innerJoin(prs, eq(prs.id, cr.prId))
    .innerJoin(repos, eq(repos.id, prs.repoId))
    // The reader's own runs: a teammate's posted review is not this Limn's review state.
    .where(and(inArray(cr.prId, [...prIds]), eq(repos.accountId, accountId), ownRunsOnly(cr.kind)))
    .orderBy(desc(cr.id))
    .execute()) as Array<{
    reviewId: number;
    prId: number;
    status: ClaudeReview['status'];
    verdict: ClaudeReviewVerdict | null;
    headSha: string;
    finishedAt: Date | null;
    createdAt: Date;
    ticket: ClaudeReviewTicket | ClaudeReviewTicket[] | null;
    prHeadSha: string | null;
    trigger: string | null;
    kind: string | null;
    pairId: number | null;
    pairConsolidation: unknown;
    provider: string | null;
    model: string | null;
    effort: string | null;
    reviewMode: string | null;
  }>;
  const out: ClaudeReviewPrState[] = [];
  const latestByPr = new Map<number, (typeof rows)[number] & { halfIds: number[] }>();
  // REPLIES PASSES newer than a PR's latest full review (succeeded): the column shows the full
  // review, with the passes' newer judgements folded over its "Earlier:" counts.
  const repliesAfter = new Map<number, number[]>();
  for (const r of rows) {
    if (r.kind === 'replies') {
      if (!latestByPr.has(r.prId) && r.status === 'succeeded') {
        const list = repliesAfter.get(r.prId) ?? [];
        list.unshift(r.reviewId); // oldest first
        repliesAfter.set(r.prId, list);
      }
      continue;
    }
    if (latestByPr.has(r.prId)) continue; // newest first — the first row per PR is its latest run
    // A CLAUDE + CODEX PAIR is ONE review (pair-view.ts): its status and verdict are the pair's, and
    // its figures fold both succeeded halves (`halfIds`), merged-away duplicates left out.
    const halves = r.pairId != null ? rows.filter((x) => x.prId === r.prId && x.pairId === r.pairId) : [r];
    const inFlightHalf = halves.some((h) => h.status === 'queued' || h.status === 'running');
    const okHalves = halves.filter((h) => h.status === 'succeeded');
    const pairRecord = r.pairId != null ? pairConsolidationOf(halves.find((h) => h.reviewId === r.pairId)?.pairConsolidation) : null;
    const status: ClaudeReview['status'] =
      r.pairId == null
        ? r.status
        : inFlightHalf || isPairBusy(r.pairId)
          ? 'running'
          : okHalves.length > 0
            ? 'succeeded'
            : r.status;
    const verdict =
      r.pairId == null
        ? r.verdict
        : status === 'succeeded'
          ? (pairRecord?.verdict ?? okHalves[0]?.verdict ?? null)
          : null;
    // Oldest first, so the latest succeeded half is last.
    latestByPr.set(r.prId, { ...r, halfIds: okHalves.map((h) => h.reviewId).sort((a, b) => a - b) });
    out.push({
      prId: r.prId,
      reviewId: r.reviewId,
      status,
      verdict,
      reviewedHeadSha: r.headSha,
      finishedAt: iso(r.finishedAt),
      ticket: storedList(r.ticket)[0] ?? null,
      tickets: storedList(r.ticket),
      headMoved: r.prHeadSha != null && r.prHeadSha !== r.headSha,
      currentHeadSha: r.prHeadSha ?? null,
      trigger: r.trigger === 'auto' ? 'auto' : 'manual',
      ...ranOnOf(halves),
    });
  }
  await foldStateSummaries(ctx, out, latestByPr, repliesAfter);
  if (fixRunning) await foldFixStates(ctx, out, latestByPr, accountId, fixRunning);
  // The reader's latest run that REVIEWED, per PR (succeeded, not a skip; a pair's verdict is the
  // pair's when it is the latest run) — the standings' "you reviewed last".
  const ownLatest = new Map<number, StandingsOwnLatest>();
  const stateOf = new Map(out.map((st) => [st.prId, st]));
  for (const r of rows) {
    if (r.kind != null || ownLatest.has(r.prId) || r.status !== 'succeeded' || r.reviewMode === 'skip') continue;
    const latest = latestByPr.get(r.prId);
    const st = stateOf.get(r.prId);
    const isLatest = latest != null && (latest.reviewId === r.reviewId || (latest.pairId != null && latest.pairId === r.pairId));
    ownLatest.set(r.prId, {
      reviewId: isLatest ? latest.reviewId : r.reviewId,
      verdict: isLatest && st != null ? st.verdict : r.verdict,
      at: (r.finishedAt ?? r.createdAt).getTime(),
      headSha: r.headSha,
    });
  }
  await foldTeammateLeads(ctx, out, latestByPr, prIds, accountId, ownLatest);
  return out;
}

/**
 * THE NEWEST REVIEW LEADS on the Open PRs column and the Pending cards too (`teammateLead`): ONE
 * batched read of every listed PR's newest teammate review, then THE lead rule (`teamReviewLead`,
 * the AI Review tab's own). Runs AFTER the own-only folds (summary, fix), which it leaves alone. A
 * PR with no run of the reader's but a teammate review is appended, so its column is not blank.
 * Mutates `states` in place. DB-only.
 */
async function foldTeammateLeads(
  ctx: AgentContext,
  states: ClaudeReviewPrState[],
  latestByPr: ReadonlyMap<number, { status: ClaudeReview['status']; reviewMode: string | null; finishedAt: Date | null; createdAt: Date }>,
  prIds: readonly number[],
  accountId: number,
  ownLatest: ReadonlyMap<number, StandingsOwnLatest> = new Map(),
): Promise<void> {
  // STANDING VERDICTS (team-view.ts `teamStandings`): the strictest verdict still in force on GitHub.
  // A failed read costs the field only.
  let standings = new Map<number, ClaudeReviewStandings>();
  try {
    standings = await loadTeamStandingsForPrs(ctx.db, accountId, prIds, ownLatest);
  } catch (err) {
    ctx.log.warn(`review standings: ${err instanceof Error ? err.message : String(err)}`);
  }
  for (const st of states) {
    const got = standings.get(st.prId);
    if (got != null) st.standing = got;
  }
  const newest = await newestTeammateReviewsForPrs(ctx.db, accountId, prIds);
  if (newest.size === 0) return;
  const byPr = new Map(states.map((s) => [s.prId, s]));
  for (const prId of prIds) {
    const mate = newest.get(prId);
    if (mate == null) continue;
    const row = latestByPr.get(prId);
    const state = byPr.get(prId);
    // The state's status is the pair's for a Claude + Codex pair (busy halves read 'running').
    const own =
      row != null && state != null
        ? {
            status: state.status,
            reviewMode: row.reviewMode as ClaudeReview['reviewMode'] | null,
            at: (row.finishedAt ?? row.createdAt).getTime(),
            lastReviewedAt: ownLatest.get(prId)?.at ?? null,
          }
        : null;
    if (teamReviewLead(own, mate.postedAt.getTime()) !== 'teammate') continue;
    const teammateLead: ClaudeTeammateLead = {
      reviewId: mate.reviewId,
      login: mate.poster.login,
      name: mate.poster.displayName,
      avatarUrl: mate.poster.avatarUrl,
      verdict: mate.verdict,
      postedAt: mate.postedAt.toISOString(),
      reviewedHeadSha: mate.headSha,
      headMoved: mate.prHeadSha != null && mate.prHeadSha !== mate.headSha,
    };
    if (state != null) {
      state.teammateLead = teammateLead;
      continue;
    }
    states.push({
      prId,
      reviewId: null,
      status: 'succeeded',
      verdict: null,
      reviewedHeadSha: null,
      finishedAt: null,
      ticket: null,
      tickets: [],
      headMoved: false,
      currentHeadSha: mate.prHeadSha,
      teammateLead,
      ...(standings.get(prId) != null ? { standing: standings.get(prId)! } : {}),
    });
  }
}

/**
 * What the run ran on (`ClaudeReviewPrState.ranOn`), oldest half first: one entry for a single run,
 * both halves for a Claude + Codex pair. A skipped run ran no model, and a row with no model names
 * none — the field is then ABSENT, never a guess.
 */
function ranOnOf(
  halves: ReadonlyArray<{ reviewId: number; provider: string | null; model: string | null; effort: string | null; reviewMode: string | null }>,
): Pick<ClaudeReviewPrState, 'ranOn'> {
  const ran = [...halves]
    .sort((a, b) => a.reviewId - b.reviewId)
    .filter((h) => h.reviewMode !== 'skip' && h.model != null && h.model.trim() !== '')
    .map((h) => ({ provider: aiRunProvider(h.provider, h.model), model: h.model as string, effort: h.effort ?? null }));
  return ran.length > 0 ? { ranOn: ran } : {};
}

/**
 * The Open PRs strip's AI Fix pill, for the listed PRs in ONE read of `ai_fixes`: `'running'` while
 * the fixer holds a queued / running fix for the PR (the manager's claim is the authority — a row
 * left `running` by a crash is not), else `'ready'` when a SUCCEEDED fix with a non-empty patch,
 * never pushed, was built on the PR's CURRENT synced head. Mutates `states` in place.
 */
async function foldFixStates(
  ctx: AgentContext,
  states: ClaudeReviewPrState[],
  latestByPr: Map<number, { prHeadSha: string | null }>,
  accountId: number,
  fixRunning: (prId: number) => boolean,
): Promise<void> {
  if (states.length === 0) return;
  const af = (ctx.schema as any).aiFixes;
  const rows = (await ctx.db
    .select({ prId: af.prId, status: af.status, baseSha: af.baseSha, patch: af.patch, pushedAt: af.pushedAt })
    .from(af)
    .where(
      and(
        eq(af.accountId, accountId),
        inArray(
          af.prId,
          states.map((s) => s.prId),
        ),
      ),
    )
    .execute()) as Array<{ prId: number; status: string; baseSha: string; patch: string | null; pushedAt: unknown }>;
  const running = new Set<number>();
  const ready = new Set<number>();
  for (const r of rows) {
    if ((r.status === 'queued' || r.status === 'running') && fixRunning(r.prId)) running.add(r.prId);
    const head = latestByPr.get(r.prId)?.prHeadSha ?? null;
    if (
      r.status === 'succeeded' &&
      r.pushedAt == null &&
      (r.patch ?? '').trim() !== '' &&
      head != null &&
      r.baseSha === head
    )
      ready.add(r.prId);
  }
  for (const s of states) {
    if (running.has(s.prId)) s.fix = 'running';
    else if (ready.has(s.prId)) s.fix = 'ready';
  }
}

/**
 * The Open PRs strip's figures for the latest runs: severity / lens / posted counts, story
 * alignments, follow-up statuses and the outdated commit count. A FIXED number of batched reads
 * (findings, the run's JSON columns, the moved PRs' commits) whatever the list length — never one
 * per PR. Mutates `states` in place. A run that did not succeed gets no `summary`.
 */
async function foldStateSummaries(
  ctx: AgentContext,
  states: ClaudeReviewPrState[],
  latestByPr: Map<number, { reviewId: number; prHeadSha: string | null; headSha: string; ticket: unknown; halfIds?: number[] }>,
  // Replies passes after each PR's latest full review, oldest first (their follow-ups fold over it).
  repliesAfter: ReadonlyMap<number, readonly number[]> = new Map(),
): Promise<void> {
  const { cr, crf } = tables(ctx);
  const done = states.filter((s) => s.status === 'succeeded' && s.reviewId != null);
  // A pair's state reads BOTH succeeded halves (`halfIds`); an ordinary run, itself.
  const runsOf = (s: ClaudeReviewPrState): number[] => {
    const halves = latestByPr.get(s.prId)?.halfIds;
    return halves != null && halves.length > 0 ? halves : [s.reviewId as number];
  };
  const doneIds = done.flatMap(runsOf);
  const repliesIds = done.flatMap((s) => [...(repliesAfter.get(s.prId) ?? [])]);

  // 1. Every finding of the finished runs — the columns the fold needs, nothing else.
  const findings = doneIds.length
    ? ((await ctx.db
        .select({
          reviewId: crf.reviewId,
          severity: crf.severity,
          lens: crf.lens,
          postedAt: crf.postedAt,
          included: crf.included,
          priorFindingId: crf.priorFindingId,
        })
        .from(crf)
        // A pair's merged-away duplicates are not findings of the review (pair-view.ts).
        .where(and(inArray(crf.reviewId, doneIds), isNull(crf.mergedInto)))
        .execute()) as Array<{
        reviewId: number;
        severity: ClaudeFindingSeverity;
        lens: string | null;
        postedAt: unknown;
        included: boolean | null;
        priorFindingId: number | null;
      }>)
    : [];

  // 2. The finished runs' stored assessments (JSON) — read for the LATEST runs only, never history.
  const extras = doneIds.length
    ? ((await ctx.db
        .select({
          id: cr.id,
          ticketAssessment: cr.ticketAssessment,
          followUp: cr.followUp,
          postedAt: cr.postedAt,
          threadAssessments: cr.threadAssessments,
          ciFailures: cr.ciFailures,
        })
        .from(cr)
        .where(inArray(cr.id, [...doneIds, ...repliesIds]))
        .execute()) as Array<{
        id: number;
        ticketAssessment: ClaudeTicketAssessment | ClaudeTicketAssessment[] | null;
        followUp: ClaudeReviewFollowUpRecord | null;
        postedAt: unknown;
        threadAssessments: ClaudeThreadAssessment[] | null;
        ciFailures: unknown;
      }>)
    : [];
  const extrasById = new Map(extras.map((e) => [e.id, e]));

  const findingsById = new Map<number, typeof findings>();
  for (const f of findings) {
    const list = findingsById.get(f.reviewId) ?? [];
    list.push(f);
    findingsById.set(f.reviewId, list);
  }

  for (const s of done) {
    const runIds = runsOf(s);
    // The run whose stored JSON (stories, threads, CI) the column reads: a pair's latest succeeded half.
    const id = runIds[runIds.length - 1] as number;
    const counts: Record<ClaudeFindingSeverity, number> = { blocker: 0, warning: 0, nit: 0, question: 0, praise: 0 };
    const lenses: ClaudeReviewStateSummary['lenses'] = {};
    let postedFindings = 0;
    let ignoredCount = 0;
    for (const f of runIds.flatMap((rid) => findingsById.get(rid) ?? [])) {
      // Stored praise (older runs) is hidden: no count, no lens, no posted figure. `praise` stays 0.
      if (!isShownFinding(f)) continue;
      // A READER'S ignore leaves the pills and the posted total; the card says "N ignored"
      // instead. ⚠ The server's own left-out re-raise (`included: false` with a prior) is NOT an
      // ignore: the issue is still open and its comment is already on GitHub at this commit, so it
      // counts in the pills AND as posted.
      if (isReaderIgnoredFinding(f)) {
        ignoredCount += 1;
        continue;
      }
      if (f.severity in counts) counts[f.severity] += 1;
      const lens = (CLAUDE_FINDING_LENSES as string[]).includes(f.lens ?? '') ? (f.lens as ClaudeFindingLens) : null;
      if (lens) lenses[lens] = (lenses[lens] ?? 0) + 1;
      if (f.postedAt != null || isAlreadyPostedReraise(f)) postedFindings += 1;
    }
    const extra = extrasById.get(id);
    const latest = latestByPr.get(s.prId);
    const tickets = ticketEntriesOf(
      (latest?.ticket ?? null) as ClaudeReviewTicket | ClaudeReviewTicket[] | null,
      extra?.ticketAssessment ?? null,
    ).map((e) => ({
      key: e.ticket.key ?? null,
      title: e.ticket.title ?? null,
      alignment: e.assessment?.alignment ?? null,
    }));
    let followUp: ClaudeReviewStateSummary['followUp'] = null;
    // Praise is hidden everywhere, so an earlier praise item never counts in "Earlier: …". A later
    // replies pass's judgements are newer than the review's own (replies-pass.ts).
    const passItems = (repliesAfter.get(s.prId) ?? []).flatMap((rid) => extrasById.get(rid)?.followUp?.items ?? []);
    // A pair: both halves' follow-up items, each earlier finding once.
    const ownItems: ClaudeFollowUpItemRecord[] = [];
    const itemSeen = new Set<number>();
    for (const rid of runIds) {
      for (const it of extrasById.get(rid)?.followUp?.items ?? []) {
        if (runIds.length > 1 && itemSeen.has(it.priorFindingId)) continue;
        itemSeen.add(it.priorFindingId);
        ownItems.push(it);
      }
    }
    const items = overlayFollowUpItems(ownItems, passItems).filter((it) => it.severity !== 'praise');
    if (Array.isArray(items) && items.length > 0) {
      followUp = {
        addressed: 0,
        partly_addressed: 0,
        not_addressed: 0,
        no_longer_applies: 0,
        reply_accepted: 0,
        reply_disputed: 0,
        not_checked: 0,
      };
      for (const it of items) if (it.status in followUp) followUp[it.status] += 1;
    }
    const summary: ClaudeReviewStateSummary = {
      findings: counts,
      lenses,
      postedFindings,
      ignoredCount,
      reviewPosted: runIds.some((rid) => extrasById.get(rid)?.postedAt != null),
      tickets,
      followUp,
    };
    // null = the run did not assess threads (an older row): no figure, never zeros.
    if (Array.isArray(extra?.threadAssessments)) {
      summary.threadAssessments = threadAssessmentCounts(extra.threadAssessments);
    }
    // null = the run did not look at CI: no figure, never zeros.
    const ci = ciRecordOf(extra?.ciFailures);
    if (ci) {
      summary.ci = {
        failing: ci.failures.length,
        diagnosed: ci.failures.filter((f) => f.status === 'diagnosed').length,
      };
    }
    s.summary = summary;
  }

  // 3. The outdated count, for every moved PR — ONE commits read for all of them.
  const moved = states.filter((s) => s.headMoved && s.reviewedHeadSha != null);
  const c = (ctx.schema as any).commits;
  if (moved.length === 0 || !c) return;
  const commitRows = (await ctx.db
    .select({ prId: c.prId, sha: c.sha, committedAt: c.committedAt, headline: c.messageHeadline })
    .from(c)
    .where(inArray(c.prId, moved.map((s) => s.prId)))
    .execute()) as Array<SyncedCommitRow & { prId: number }>;
  const commitsByPr = new Map<number, SyncedCommitRow[]>();
  for (const r of commitRows) {
    const list = commitsByPr.get(r.prId) ?? [];
    list.push(r);
    commitsByPr.set(r.prId, list);
  }
  for (const s of moved) {
    const head = latestByPr.get(s.prId)?.prHeadSha;
    if (!head) continue;
    s.commitsSince = countCommitsSince(commitsByPr.get(s.prId) ?? [], s.reviewedHeadSha as string, head);
  }
}

// ---- Post contexts (repo/PR coordinates for the GitHub posting seam) ----

export interface ReviewPostContext {
  reviewHeadSha: string;
  owner: string;
  name: string;
  prNumber: number;
  userBody: string | null;
}

export async function getReviewPostContext(
  ctx: AgentContext,
  reviewId: number,
  accountId: number,
): Promise<ReviewPostContext | null> {
  const { cr, prs, repos } = tables(ctx);
  const rows = (await ctx.db
    .select({
      headSha: cr.headSha,
      userBody: cr.userBody,
      owner: repos.owner,
      name: repos.name,
      prNumber: prs.number,
    })
    .from(cr)
    .innerJoin(prs, eq(prs.id, cr.prId))
    .innerJoin(repos, eq(repos.id, prs.repoId))
    // A teammate's posted review is READ-ONLY: it never posts (404 like a missing run).
    .where(and(eq(cr.id, reviewId), eq(repos.accountId, accountId), ownRunsOnly(cr.kind)))
    .limit(1)
    .execute()) as Array<{
    headSha: string;
    userBody: string | null;
    owner: string;
    name: string;
    prNumber: number;
  }>;
  const row = rows[0];
  if (!row) return null;
  return {
    reviewHeadSha: row.headSha,
    userBody: row.userBody,
    owner: row.owner,
    name: row.name,
    prNumber: row.prNumber,
  };
}

export interface FindingPostContext {
  finding: FindingRow;
  reviewHeadSha: string;
  owner: string;
  name: string;
  prNumber: number;
  prId: number;
}

export async function getFindingPostContext(
  ctx: AgentContext,
  findingId: number,
  accountId: number,
): Promise<FindingPostContext | null> {
  const { cr, crf, prs, repos } = tables(ctx);
  const rows = (await ctx.db
    .select({
      finding: crf,
      reviewHeadSha: cr.headSha,
      owner: repos.owner,
      name: repos.name,
      prNumber: prs.number,
      prId: prs.id,
    })
    .from(crf)
    .innerJoin(cr, eq(cr.id, crf.reviewId))
    .innerJoin(prs, eq(prs.id, cr.prId))
    .innerJoin(repos, eq(repos.id, prs.repoId))
    // A teammate's posted finding is READ-ONLY: it never posts (404 like a missing finding).
    .where(and(eq(crf.id, findingId), eq(repos.accountId, accountId), ownRunsOnly(cr.kind)))
    .limit(1)
    .execute()) as Array<{
    finding: FindingRow;
    reviewHeadSha: string;
    owner: string;
    name: string;
    prNumber: number;
    prId: number;
  }>;
  const row = rows[0];
  // A hidden (praise) finding is not addressable: it 404s exactly like a missing one.
  if (!row || !isShownFinding(row.finding)) return null;
  return { finding: row.finding, reviewHeadSha: row.reviewHeadSha, owner: row.owner, name: row.name, prNumber: row.prNumber, prId: row.prId };
}

// PR coordinates needed to run a review.
export interface ReviewPrContext {
  prId: number;
  owner: string;
  name: string;
  repoFullName: string;
  number: number;
  title: string;
  body: string | null;
  baseRefName: string | null;
  headSha: string | null;
}

export async function getReviewPrContext(
  ctx: AgentContext,
  prId: number,
  accountId: number,
): Promise<ReviewPrContext | null> {
  const { prs, repos } = tables(ctx);
  const rows = (await ctx.db
    .select({
      prId: prs.id,
      owner: repos.owner,
      name: repos.name,
      number: prs.number,
      title: prs.title,
      body: prs.body,
      baseRefName: prs.baseRefName,
      headSha: prs.headSha,
    })
    .from(prs)
    .innerJoin(repos, eq(repos.id, prs.repoId))
    .where(and(eq(prs.id, prId), eq(repos.accountId, accountId)))
    .limit(1)
    .execute()) as Array<{
    prId: number;
    owner: string;
    name: string;
    number: number;
    title: string;
    body: string | null;
    baseRefName: string | null;
    headSha: string | null;
  }>;
  const row = rows[0];
  if (!row) return null;
  return {
    prId: row.prId,
    owner: row.owner,
    name: row.name,
    repoFullName: `${row.owner}/${row.name}`,
    number: row.number,
    title: row.title,
    body: row.body,
    baseRefName: row.baseRefName,
    headSha: row.headSha,
  };
}

/** A ticket peer of the reviewed PR, as a deep review's "Related PRs" block needs it. */
export interface ReviewPeerContext {
  prId: number;
  owner: string;
  name: string;
  repoFullName: string;
  number: number;
  title: string;
  headSha: string;
  state: 'open' | 'merged';
  // The synced changed-file paths (the `files` column, capped at 100 by sync); [] when not synced.
  files: string[];
}

/**
 * The given PRs as ticket peers, account-scoped: open or merged with a head to check out (a closed,
 * unmerged PR is no longer part of the ticket — the ticket review drops it the same way). Rows
 * another account owns are simply absent. Order is NOT meaningful; the caller ranks.
 */
export async function getReviewPeerContexts(
  ctx: AgentContext,
  accountId: number,
  prIds: readonly number[],
): Promise<ReviewPeerContext[]> {
  const ids = [...new Set(prIds)];
  if (ids.length === 0) return [];
  const { prs, repos } = tables(ctx);
  const rows = (await ctx.db
    .select({
      prId: prs.id,
      owner: repos.owner,
      name: repos.name,
      number: prs.number,
      title: prs.title,
      headSha: prs.headSha,
      state: prs.state,
      files: prs.files,
    })
    .from(prs)
    .innerJoin(repos, eq(repos.id, prs.repoId))
    .where(and(inArray(prs.id, ids), eq(repos.accountId, accountId)))
    .execute()) as Array<{
    prId: number;
    owner: string;
    name: string;
    number: number;
    title: string;
    headSha: string | null;
    state: string;
    files: StoredPrFile[] | null;
  }>;
  const out: ReviewPeerContext[] = [];
  for (const r of rows) {
    if ((r.state !== 'open' && r.state !== 'merged') || !r.headSha) continue;
    out.push({
      prId: r.prId,
      owner: r.owner,
      name: r.name,
      repoFullName: `${r.owner}/${r.name}`,
      number: r.number,
      title: r.title,
      headSha: r.headSha,
      state: r.state,
      files: Array.isArray(r.files)
        ? r.files.map((f) => f?.path).filter((x): x is string => typeof x === 'string' && x !== '')
        : [],
    });
  }
  return out;
}

// ---- The previous review, for the follow-up ----

/**
 * The PREVIOUS review a new run follows up on, with its eligible findings — or null.
 *
 * The previous review is the newest SUCCEEDED run for the same PR (account-scoped through the
 * repos join — the getLatestClaudeReview IDOR pattern) with an id below the current run's, that
 * actually READ code: `review_mode IS NULL OR review_mode <> 'skip'`. ⚠ The NULL arm is
 * load-bearing — pre-routing rows have no mode, and a bare `<>` drops NULL rows in SQL.
 *
 * Its findings are kept when eligible (`isFollowUpEligible`: POSTED to GitHub, or NOT POSTED YET
 * and still included — the reader has not ignored it; never praise), and not SETTLED BY A REPLY
 * (`settledIds`, settled-by-reply.ts — an earlier review accepted a person's reply on its thread),
 * with the body the user saw. Every other own finding (praise aside) is returned in `leftOut` with
 * its reason, so the stored record names it instead of dropping it silently: the reader's ignore
 * before posting, the server's own left-out re-raise of a comment already on that commit, a settled
 * one, a legacy story finding. CARRY-FORWARD re-loads two kinds of OLDER finding named by
 * that run's follow-up items — the ids come only from our own stored JSON and are re-scoped to this
 * PR + account by the query — and marks them `carried`, so nothing drops out of the chain:
 *   - every 'not_checked' item (never shown to the model, or not reported on), when eligible;
 *   - every still-open item (not / partly addressed) that no ELIGIBLE (posted) finding of that
 *     run raises again, when the earlier finding is itself eligible. That keeps a posted comment in
 *     the chain when its re-raise was never posted — the re-raise follow-up.ts saved left out
 *     because the comment was already on the same commit (`isAlreadyOnThisCommit`), or one the
 *     reader simply did not post — so it is followed up against the comment that IS on the PR.
 *
 * Every finding carries the head of the review that RAISED it (`cr.headSha` via the join), because
 * "has the code moved since?" is asked per finding, never against the previous review's head.
 *
 * ⚠ THE OTHER PROVIDER'S CHAIN (docs/CLAUDE-REVIEW.md § Claude + Codex, cross-provider follow-up).
 * With a `provider` and NOT a pair half, the run also follows up the OTHER provider's still-open
 * findings: that provider's chain is loaded the same way (`loadProviderChain`) and its findings join
 * as carried, `raisedBy` the other provider, after this provider's own. One is left out when this
 * chain already lists it, an eligible finding here re-raises it, it re-raises one this chain lists,
 * or a run of THIS provider SETTLED it
 * after the other provider's newest word on it (its chain's anchor: `latestJudgementsSinceByProvider`,
 * the newest judgement wins). One this provider last judged still OPEN keeps coming, with that
 * judgement as its prior status, so it is never dropped while open. With no run of this provider yet, the other chain alone anchors the
 * follow-up. A PAIR HALF never carries the other provider's findings (one judge per thread); a half
 * that fails is covered by the cover pass (replies-check.ts `startCoverCheck`).
 */
export async function loadPriorReviewForFollowUp(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  beforeReviewId: number,
  // TRAILING: earlier findings SETTLED BY A REPLY (`loadSettledByReplyFindings`) — left out of the
  // follow-up entirely, own and carried alike. Absent ⇒ none.
  settledIds: ReadonlySet<number> = new Set(),
  // TRAILING: the chain anchors on the latest earlier run BY THIS PROVIDER, and the other
  // provider's open findings join it (above). Absent ⇒ the latest run, whichever provider ran it,
  // with no cross carry.
  provider?: AiProviderId,
  // TRAILING: this run is a HALF OF A CLAUDE + CODEX PAIR. Nothing the OTHER provider raised is then
  // carried here (a merged-away duplicate's kept finding, an earlier cross carry, the other chain):
  // the other half (its own provider) follows it up, so the pair has ONE judge per thread — never two
  // halves resolving and disputing the same comment.
  inPair = false,
): Promise<PriorReviewForFollowUp | null> {
  const chain = await loadProviderChain(ctx, prId, accountId, beforeReviewId, settledIds, provider, inPair);
  const own: PriorReviewForFollowUp | null = chain ? withoutFollowedThrough(chain) : null;
  if (!provider || inPair) return own;
  const other: AiProviderId = provider === 'claude' ? 'codex' : 'claude';
  // The other chain, read as a pair half would read it: its own findings only, never ours.
  const theirs = await loadProviderChain(ctx, prId, accountId, beforeReviewId, settledIds, other, true);
  if (!theirs || theirs.findings.length === 0) return own;
  const listed = new Set([...(own?.findings.map((f) => f.id) ?? []), ...(chain?.followedThrough ?? [])]);
  let candidates = theirs.findings.filter((f) => !listed.has(f.id));
  if (candidates.length === 0) return own;
  // A RE-RAISE of a finding this chain lists (the other provider raised our point again) is followed
  // up through ours, never twice.
  const { crf } = tables(ctx);
  const links = (await ctx.db
    .select({ id: crf.id, priorFindingId: crf.priorFindingId })
    .from(crf)
    .where(inArray(crf.id, candidates.map((f) => f.id)))
    .execute()) as Array<{ id: number; priorFindingId: number | null }>;
  const reraises = new Set(links.filter((l) => l.priorFindingId != null && listed.has(l.priorFindingId)).map((l) => l.id));
  candidates = candidates.filter((f) => !reraises.has(f.id));
  if (candidates.length === 0) return own;
  // ⚠ Only a finding THIS provider SETTLED since the other's newest word on it is left out. One it
  // judged still open (a cover pass's or a single run's not / partly addressed) keeps coming, with
  // that judgement as its prior status, until it is settled — never dropped while open.
  const latest = await latestJudgementsSinceByProvider(ctx, prId, accountId, provider, theirs.reviewId, beforeReviewId);
  const cross = candidates
    .filter((f) => !isSettledJudgement(latest.get(f.id)))
    .map((f): PriorFindingForFollowUp => {
      const j = latest.get(f.id);
      return { ...f, carried: true, raisedBy: other, ...(j ? { priorStatus: j } : {}) };
    });
  if (cross.length === 0) return own;
  if (!own) return { reviewId: theirs.reviewId, headSha: theirs.headSha, findings: cross, leftOut: [] };
  return { ...own, findings: [...own.findings, ...cross] };
}

function withoutFollowedThrough(c: PriorReviewForFollowUp & { followedThrough: number[] }): PriorReviewForFollowUp {
  const { followedThrough: _drop, ...rest } = c;
  return rest;
}

/** One judgement of an earlier finding, as a carried item keeps it (`PriorFindingForFollowUp.priorStatus`). */
export type LatestJudgement = NonNullable<PriorFindingForFollowUp['priorStatus']>;

/** A judgement that SETTLES a finding (addressed, no longer applies, a reply accepted): anything but
 *  a still-open status (shared `isStillOpenFollowUp`). No judgement (absent) settles nothing. */
export function isSettledJudgement(j: LatestJudgement | null | undefined): boolean {
  return j != null && !isStillOpenFollowUp(j.status);
}

/**
 * The LATEST judgement (any status but 'not_checked') a SUCCEEDED run of `provider` (a full review or
 * a replies pass, a cover pass included) gave each earlier finding, from runs with an id in
 * (afterId, beforeId) — the newer run wins. Account-scoped. The cross carry and the cover plan read
 * it: a finding whose latest judgement SETTLED it is left out; one judged still open keeps coming.
 */
export async function latestJudgementsSinceByProvider(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  provider: AiProviderId,
  afterId: number,
  beforeId: number,
): Promise<Map<number, LatestJudgement>> {
  const { cr } = tables(ctx);
  const rows = (await ctx.db
    .select({ provider: cr.provider, model: cr.model, followUp: cr.followUp })
    .from(cr)
    .where(
      and(
        eq(cr.prId, prId),
        eq(cr.accountId, accountId),
        eq(cr.status, 'succeeded'),
        gt(cr.id, afterId),
        lt(cr.id, beforeId),
        or(isNull(cr.kind), eq(cr.kind, 'replies')),
      ),
    )
    .orderBy(asc(cr.id))
    .execute()) as Array<{ provider: string | null; model: string | null; followUp: ClaudeReviewFollowUpRecord | null }>;
  const out = new Map<number, LatestJudgement>();
  for (const r of rows) {
    if (aiRunProvider(r.provider, r.model) !== provider) continue;
    for (const it of r.followUp?.items ?? []) {
      if (!Number.isInteger(it.priorFindingId) || it.status === 'not_checked') continue;
      out.set(it.priorFindingId, { status: it.status, explanation: it.explanation ?? null, ...(it.how ? { how: it.how } : {}) });
    }
  }
  return out;
}

/** One provider's chain (the body of `loadPriorReviewForFollowUp`, without the cross carry), plus the
 *  earlier ids an eligible finding of its anchor re-raises (`followedThrough`). */
async function loadProviderChain(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  beforeReviewId: number,
  settledIds: ReadonlySet<number>,
  provider: AiProviderId | undefined,
  inPair: boolean,
): Promise<(PriorReviewForFollowUp & { followedThrough: number[] }) | null> {
  const { cr, crf, prs, repos } = tables(ctx);
  const candidates = (await ctx.db
    .select({ id: cr.id, headSha: cr.headSha, followUp: cr.followUp, provider: cr.provider, model: cr.model })
    .from(cr)
    .innerJoin(prs, eq(prs.id, cr.prId))
    .innerJoin(repos, eq(repos.id, prs.repoId))
    .where(
      and(
        eq(cr.prId, prId),
        eq(repos.accountId, accountId),
        eq(cr.status, 'succeeded'),
        lt(cr.id, beforeReviewId),
        or(isNull(cr.reviewMode), ne(cr.reviewMode, 'skip')),
        // ⚠ THE CHAIN ANCHORS ON THE LATEST FULL REVIEW: a replies pass has no findings of its own,
        // so following up on it would drop every finding of the review before it. Its judgements
        // are folded in below (`overlayFollowUpItems`) and settle through `loadSettledByReplyFindings`.
        isNull(cr.kind),
      ),
    )
    .orderBy(desc(cr.id))
    // NULL provider reads by model (aiRunProvider), so the provider filter runs here, not in SQL.
    .limit(provider ? 50 : 1)
    .execute()) as Array<{
    id: number;
    headSha: string;
    followUp: ClaudeReviewFollowUpRecord | null;
    provider: string | null;
    model: string | null;
  }>;
  const row = provider ? candidates.find((r) => aiRunProvider(r.provider, r.model) === provider) : candidates[0];
  if (!row) return null;

  const toPrior = (f: FindingRow, headSha: string, carried: boolean): PriorFindingForFollowUp => ({
    id: f.id,
    headSha,
    path: f.path,
    line: f.line,
    side: f.side,
    severity: f.severity,
    title: f.title,
    body: resolveFindingBody(f),
    suggestion: f.suggestion,
    diffHunk: f.diffHunk,
    anchored: f.anchored,
    fileInDiff: f.fileInDiff,
    posted: f.postedAt != null,
    carried,
  });

  const allOwnRows = (await ctx.db
    .select()
    .from(crf)
    .where(eq(crf.reviewId, row.id))
    .orderBy(asc(crf.id))
    .execute()) as FindingRow[];
  // ⚠ A CLAUDE + CODEX PAIR'S MERGED-AWAY DUPLICATE is followed up THROUGH THE FINDING KEPT IN ITS
  // PLACE (the other half's): on a SINGLE run that one is carried into this provider's follow-up
  // instead, so a still-open point is re-raised against it (`priorFindingId` = the kept id), never as
  // new. ⚠ On a PAIR half (`inPair`) it is not carried: the kept finding's own provider, the other
  // half, judges it — one verdict per thread. The duplicate itself is neither followed up nor listed
  // as left out.
  const ownRows = allOwnRows.filter((f) => !isMergedAway(f));
  const keptForMerged = [...new Set(allOwnRows.filter(isMergedAway).map((f) => f.mergedInto as number))];
  // An UNPOSTED finding that repeats an earlier, POSTED comment (`priorFindingId`) is followed up
  // through that comment, never as itself (follow-up.ts `isFollowUpEligible`, `repeatsPosted`).
  // One read, re-scoped to this PR + account like the carry below.
  const repeatIds = [
    ...new Set(
      ownRows
        .filter((f) => f.postedAt == null && f.priorFindingId != null)
        .map((f) => f.priorFindingId as number),
    ),
  ];
  const postedEarlier = new Set<number>();
  if (repeatIds.length > 0) {
    const earlier = (await ctx.db
      .select({ id: crf.id, postedAt: crf.postedAt })
      .from(crf)
      .innerJoin(cr, eq(cr.id, crf.reviewId))
      .innerJoin(prs, eq(prs.id, cr.prId))
      .innerJoin(repos, eq(repos.id, prs.repoId))
      .where(and(inArray(crf.id, repeatIds), eq(cr.prId, prId), eq(repos.accountId, accountId)))
      .execute()) as Array<{ id: number; postedAt: Date | null }>;
    for (const e of earlier) if (e.postedAt != null) postedEarlier.add(e.id);
  }
  const own = ownRows.map((f) => ({
    ...f,
    repeatsPosted: f.postedAt == null && f.priorFindingId != null && postedEarlier.has(f.priorFindingId),
  }));
  const eligibleOwn = own.filter(isFollowUpEligible);
  const findings: PriorFindingForFollowUp[] = eligibleOwn.map((f) => toPrior(f, row.headSha, false));

  const seen = new Set(allOwnRows.map((f) => f.id));
  // An earlier finding an eligible finding of that run already raises again is followed up
  // THROUGH that re-raise, never twice.
  const reraisedByEligible = new Set(
    eligibleOwn.map((f) => f.priorFindingId).filter((id): id is number => id != null),
  );
  const notChecked = new Set<number>();
  const openNotReraised = new Map<number, NonNullable<PriorFindingForFollowUp['priorStatus']>>();
  // A replies pass AFTER that review judged some of its threads again: its answer is the newer one
  // (replies-pass.ts `overlayFollowUpItems`), so a carried item keeps the pass's status.
  const laterReplies = await loadRepliesPassItems(ctx, prId, accountId, row.id, beforeReviewId);
  for (const it of overlayFollowUpItems(row.followUp?.items ?? [], laterReplies)) {
    if (!Number.isInteger(it.priorFindingId) || seen.has(it.priorFindingId)) continue;
    if (it.status === 'not_checked') notChecked.add(it.priorFindingId);
    else if (
      (it.status === 'not_addressed' || it.status === 'partly_addressed' || it.status === 'reply_disputed') &&
      !reraisedByEligible.has(it.priorFindingId)
    ) {
      // Kept with the answer that run gave: on a same-head re-run it stands (follow-up.ts).
      openNotReraised.set(it.priorFindingId, {
        status: it.status,
        explanation: it.explanation ?? null,
        ...(it.how ? { how: it.how } : {}),
      });
    }
  }
  const mergedKept = new Set(inPair ? [] : keptForMerged.filter((id) => !seen.has(id) && !reraisedByEligible.has(id)));
  const carriedIds = [...new Set([...notChecked, ...openNotReraised.keys(), ...mergedKept])];
  if (carriedIds.length > 0) {
    const carriedRows = (await ctx.db
      .select({ finding: crf, headSha: cr.headSha, provider: cr.provider, model: cr.model })
      .from(crf)
      .innerJoin(cr, eq(cr.id, crf.reviewId))
      .innerJoin(prs, eq(prs.id, cr.prId))
      .innerJoin(repos, eq(repos.id, prs.repoId))
      .where(
        and(inArray(crf.id, carriedIds), eq(cr.prId, prId), eq(repos.accountId, accountId)),
      )
      .orderBy(asc(crf.id))
      .execute()) as Array<{ finding: FindingRow; headSha: string; provider: string | null; model: string | null }>;
    // The reader IGNORED a re-raise of these in the previous review: for one never posted that is
    // the reader's latest word on the issue, so it is not carried back. (A POSTED one is still on
    // the pull request and is carried, as before.)
    const ignoredReraiseOf = new Set(
      own
        .filter((f) => f.priorFindingId != null && followUpLeftOutReason(f) === 'ignored')
        .map((f) => f.priorFindingId as number),
    );
    for (const { finding, headSha, provider: by, model } of carriedRows) {
      // The ONE rule (`isFollowUpEligible`) applies to carried findings exactly as to own ones.
      if (seen.has(finding.id) || !isFollowUpEligible(finding)) continue;
      if (finding.postedAt == null && ignoredReraiseOf.has(finding.id)) continue;
      // Raised by the OTHER provider (a merged-away duplicate's kept finding, an earlier cross carry):
      // a pair half leaves it to the other half; any other run checks it as the other's (`raisedBy`).
      const raisedBy = provider ? aiRunProvider(by, model) : null;
      const foreign = raisedBy != null && raisedBy !== provider;
      if (foreign && inPair) continue;
      seen.add(finding.id);
      findings.push({
        ...toPrior(finding, headSha, true),
        priorStatus: openNotReraised.get(finding.id) ?? null,
        ...(foreign ? { raisedBy } : {}),
      });
    }
  }
  // ⚠ Filtered AFTER the carry bookkeeping above, so a settled finding still counts as "seen" and
  // a re-raise of it still marks it followed-through — it is simply never asked about.
  // The previous review's OWN findings that are not followed up, each named with why.
  const leftOut: ClaudeFollowUpLeftOutRecord[] = [];
  for (const f of own) {
    const reason = settledIds.has(f.id) && isFollowUpEligible(f) ? 'settled' : followUpLeftOutReason(f);
    if (reason) leftOut.push({ priorFindingId: f.id, reason, path: f.path, severity: f.severity, title: f.title });
  }
  return {
    reviewId: row.id,
    headSha: row.headSha,
    findings: settledIds.size > 0 ? findings.filter((f) => !settledIds.has(f.id)) : findings,
    leftOut,
    // Every earlier id this chain already speaks for: its anchor's rows, what it carries, and the ones
    // an eligible finding of the anchor re-raises (the cross carry never sends those again).
    followedThrough: [...seen, ...reraisedByEligible],
  };
}

/**
 * The follow-up items of every SUCCEEDED replies pass of this PR with an id in (afterId, beforeId),
 * oldest first (account-scoped). What `loadPriorReviewForFollowUp` folds over the full review's own.
 */
export async function loadRepliesPassItems(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  afterId: number,
  beforeId: number,
): Promise<ClaudeFollowUpItemRecord[]> {
  const { cr } = tables(ctx);
  const rows = (await ctx.db
    .select({ followUp: cr.followUp })
    .from(cr)
    .where(
      and(
        eq(cr.prId, prId),
        eq(cr.accountId, accountId),
        eq(cr.status, 'succeeded'),
        eq(cr.kind, 'replies'),
        gt(cr.id, afterId),
        lt(cr.id, beforeId),
      ),
    )
    .orderBy(asc(cr.id))
    .execute()) as Array<{ followUp: ClaudeReviewFollowUpRecord | null }>;
  return rows.flatMap((r) => r.followUp?.items ?? []);
}

// ---- Earlier findings settled by a reply (settled-by-reply.ts) ----

type EarlierFindingRow = Pick<FindingRow, 'id' | 'postedAt' | 'severity'> & {
  priorFindingId: number | null;
  storyRef: string | null;
};

/** Every earlier succeeded run of this PR (id below `beforeReviewId`): its findings + follow-up. */
async function loadEarlierRuns(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  beforeReviewId: number,
): Promise<{
  findings: EarlierFindingRow[];
  items: AcceptedItemLike[];
}> {
  const { cr, crf, prs, repos } = tables(ctx);
  const scope = and(
    eq(cr.prId, prId),
    eq(repos.accountId, accountId),
    eq(cr.status, 'succeeded'),
    lt(cr.id, beforeReviewId),
    // The reader's own chain: a teammate's posted review is not an earlier run of ours.
    ownRunsOnly(cr.kind),
  );
  const [rows, followUpRows] = await Promise.all([
    // Only what eligibility and the chain need — this runs on every review read.
    ctx.db
      .select({
        id: crf.id,
        priorFindingId: crf.priorFindingId,
        postedAt: crf.postedAt,
        severity: crf.severity,
        storyRef: crf.storyRef,
      })
      .from(crf)
      .innerJoin(cr, eq(cr.id, crf.reviewId))
      .innerJoin(prs, eq(prs.id, cr.prId))
      .innerJoin(repos, eq(repos.id, prs.repoId))
      .where(scope)
      .orderBy(asc(crf.id))
      .execute() as Promise<EarlierFindingRow[]>,
    ctx.db
      .select({ id: cr.id, followUp: cr.followUp })
      .from(cr)
      .innerJoin(prs, eq(prs.id, cr.prId))
      .innerJoin(repos, eq(repos.id, prs.repoId))
      .where(scope)
      .orderBy(asc(cr.id))
      .execute() as Promise<Array<{ id: number; followUp: ClaudeReviewFollowUpRecord | null }>>,
  ]);
  return {
    findings: rows,
    // Oldest run first; each item tagged with the run whose follow-up it is.
    items: followUpRows.flatMap((r) => (r.followUp?.items ?? []).map((it) => ({ ...it, reviewId: r.id }))),
  };
}

/**
 * Every posted finding of an EARLIER succeeded review of this PR (id below `beforeReviewId`) that a
 * review SETTLED by accepting a person's reply on its thread (follow-up status 'reply_accepted') —
 * the pure rule is settled-by-reply.ts `acceptedReplyFindings`. Account-scoped through the repos
 * join (a foreign PR reads as none). EVERY earlier review, not only the previous one: a settled
 * finding leaves the follow-up chain, so a later run would otherwise never hear of it again and
 * could raise it as new.
 * ⚠ The retired "resolved after a reply ⇒ settled on sight" rule is GONE: such a thread is judged
 * (settled-by-reply.ts header). Read by the run (manager.ts) AND by the review read
 * (`ClaudeReview.settledEarlier`).
 */
export async function loadSettledByReplyFindings(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  beforeReviewId: number,
): Promise<SettledFinding[]> {
  const { findings, items } = await loadEarlierRuns(ctx, prId, accountId, beforeReviewId);
  // POSTED only: a settlement is about a reply on the finding's GitHub thread.
  const eligible = new Set(findings.filter(isPostedForFollowUp).map((f) => f.id));
  if (eligible.size === 0) return [];
  return acceptedReplyFindings(items, eligible);
}

/**
 * BACKWARD COMPATIBILITY for the retired settle-on-sight rule: earlier posted findings that left
 * the follow-up chain without a closing status (settled-by-reply.ts `unjudgedReplyCandidateIds`),
 * loaded as CARRIED follow-up findings (each with the head of the review that raised it). The
 * manager attaches their threads and keeps only the ones RESOLVED WITH A REPLY, so they are judged
 * once like any other; the rest are dropped. `exclude` = what this run's follow-up already holds,
 * plus the settled ones. Account-scoped like the loaders above.
 */
export async function loadUnjudgedReplyFindings(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  beforeReviewId: number,
  exclude: ReadonlySet<number>,
): Promise<PriorFindingForFollowUp[]> {
  const { cr, crf, prs, repos } = tables(ctx);
  const { findings, items } = await loadEarlierRuns(ctx, prId, accountId, beforeReviewId);
  const ids = unjudgedReplyCandidateIds(
    // POSTED only: these are judged on a resolved thread's reply, which needs a comment on GitHub.
    findings.map((f) => ({ id: f.id, priorFindingId: f.priorFindingId ?? null, eligible: isPostedForFollowUp(f) })),
    items,
    exclude,
  );
  if (ids.length === 0) return [];
  const rows = (await ctx.db
    .select({ finding: crf, headSha: cr.headSha })
    .from(crf)
    .innerJoin(cr, eq(cr.id, crf.reviewId))
    .innerJoin(prs, eq(prs.id, cr.prId))
    .innerJoin(repos, eq(repos.id, prs.repoId))
    .where(and(inArray(crf.id, ids), eq(cr.prId, prId), eq(repos.accountId, accountId)))
    .orderBy(asc(crf.id))
    .execute()) as Array<{ finding: FindingRow; headSha: string }>;
  return rows.map(({ finding: f, headSha }) => ({
    id: f.id,
    headSha,
    path: f.path,
    line: f.line,
    side: f.side,
    severity: f.severity,
    title: f.title,
    body: resolveFindingBody(f),
    suggestion: f.suggestion,
    diffHunk: f.diffHunk,
    anchored: f.anchored,
    fileInDiff: f.fileInDiff,
    posted: f.postedAt != null,
    carried: true,
    priorStatus: null,
  }));
}

// ---- Writers ----

// ⚠ LEGACY `tickets`. Runs from before the ticket review stored their stories here at QUEUE time.
// Stories left the PR review (review/ticket-review/), so no live caller passes any and a new run's
// `ticket` is NULL; the parameter stays only so tests can seed the history rows the SPA still
// renders in the old layout. Stored as an ARRAY (null when none).
export async function insertQueuedReview(
  ctx: AgentContext,
  prId: number,
  headSha: string,
  model: ClaudeReviewModel,
  accountId: number,
  tickets: readonly ClaudeReviewTicket[] = [],
  // TRAILING: who started it. 'auto' = the per-workspace sweeper (auto.ts). A label only: core's
  // My Turn read keeps an auto run exactly like a manual one, and the chip says "Auto review".
  trigger: ClaudeReviewTrigger = 'manual',
  // TRAILING: the provider the run goes to (a manual run's per-run choice). Absent ⇒ the default.
  provider?: 'claude' | 'codex' | null,
  // TRAILING: a FROM-SCRATCH run (manager.ts QueueItem.fresh). Stored true; otherwise NULL.
  fresh = false,
  // TRAILING: one half of a Claude + Codex pair. The FIRST half's `pair_id` is its own id (written
  // right after the insert); the second names the first.
  pair: { role: 'first' } | { role: 'second'; pairId: number } | null = null,
  // TRAILING: a REPLIES PASS (replies-check.ts). Stored 'replies'; otherwise NULL (a full review).
  kind: 'replies' | null = null,
  // TRAILING: "Review and post" (a MANUAL run's press; both halves of its pair). Stored true; otherwise NULL.
  postOnFinish = false,
): Promise<number> {
  const { cr } = tables(ctx);
  // Labelled by the provider it is expected to run on from the start (a queued Codex run never shows
  // as Claude); the run stamps what actually ran when it ends (`markReviewRanOn`).
  const expected = queuedRanOn(claudeModelChoice(model), provider);
  const rows = (await ctx.db
    .insert(cr)
    .values({
      accountId,
      prId,
      headSha,
      status: 'queued',
      model: expected.model,
      provider: expected.provider,
      ticket: tickets.length > 0 ? [...tickets] : null,
      trigger,
      ...(fresh ? { fresh: true } : {}),
      ...(postOnFinish && trigger === 'manual' ? { postOnFinish: true } : {}),
      ...(pair ? { pairRole: pair.role, pairId: pair.role === 'second' ? pair.pairId : null } : {}),
      ...(kind ? { kind } : {}),
    })
    .returning({ id: cr.id })
    .execute()) as Array<{ id: number }>;
  const id = rows[0]!.id;
  if (pair?.role === 'first') await ctx.db.update(cr).set({ pairId: id }).where(eq(cr.id, id)).execute();
  return id;
}

/**
 * Stamp what the run ACTUALLY ran on (RunReviewResult.ranOn): the provider and its model id. Called as
 * soon as the run returns, whatever its outcome, so a Codex run is never stored as the Claude model it
 * was asked for (a switch between queue and start is corrected here too).
 */
export async function markReviewRanOn(
  ctx: AgentContext,
  id: number,
  ran: { provider: 'claude' | 'codex'; model: string; effort?: string },
): Promise<void> {
  const { cr } = tables(ctx);
  await ctx.db
    .update(cr)
    .set({ provider: ran.provider, model: ran.model, ...(ran.effort ? { effort: ran.effort } : {}) })
    .where(eq(cr.id, id))
    .execute();
}

/** What a run read beside the PR (ticket peers, related repos) — `claude_reviews.peers_read`. */
export async function markReviewPeersRead(ctx: AgentContext, id: number, read: ReviewPeerRead[]): Promise<void> {
  const { cr } = tables(ctx);
  await ctx.db.update(cr).set({ peersRead: read }).where(eq(cr.id, id)).execute();
}

/** The stored `peers_read` → the wire; anything malformed is dropped. null when none. */
export function peersReadFromStored(v: unknown): ReviewPeerRead[] | null {
  if (!Array.isArray(v)) return null;
  const out: ReviewPeerRead[] = [];
  for (const x of v) {
    if (x == null || typeof x !== 'object') continue;
    const r = x as Record<string, unknown>;
    if (typeof r.repoFullName !== 'string') continue;
    const kind = r.kind === 'branch' || r.kind === 'default_branch' ? r.kind : 'pr';
    out.push({
      repoFullName: r.repoFullName,
      kind,
      source: r.source === 'related_repo' || r.source === 'discovered' || r.source === 'on_demand' ? r.source : 'ticket',
      number: typeof r.number === 'number' ? r.number : null,
      branch: typeof r.branch === 'string' ? r.branch : null,
    });
  }
  return out.length > 0 ? out : null;
}

export async function markReviewRunning(ctx: AgentContext, id: number): Promise<void> {
  const { cr } = tables(ctx);
  await ctx.db.update(cr).set({ status: 'running' }).where(eq(cr.id, id)).execute();
}

export async function markReviewRouted(
  ctx: AgentContext,
  id: number,
  reviewMode: ReviewMode,
  routeReason: ReviewRouteReason,
): Promise<void> {
  const { cr } = tables(ctx);
  await ctx.db.update(cr).set({ reviewMode, routeReason }).where(eq(cr.id, id)).execute();
}

export interface ReviewSuccessData {
  // The provider already wrote this run's ledger row (Codex; RunReviewResult.usageRecorded).
  usageRecorded?: boolean;
  scope: ClaudeReviewScope | null;
  summary: string;
  verdict: ClaudeReviewVerdict;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens?: number | null;
  cacheCreationTokens?: number | null;
  numTurns: number | null;
  diffBytes?: number | null;
  diffCapped?: boolean | null;
  excludedFiles: string[];
  // `priorFindingId` set on a finding that re-raises a still-open earlier one; `included: false`
  // only on a re-raise of a comment already posted on this commit (absent ⇒ included).
  findings: Array<
    ReviewFinding & {
      priorFindingId?: number | null;
      included?: boolean;
      docCitations?: ReferenceDocCitation[];
      // The server-checked same-issue keys (same-issue.ts `resolveSameIssueRefs`). Absent/[] = none.
      sameIssue?: string[];
    }
  >;
  // The reference-library passages (checked). Absent/null = the run did not read the library.
  docReferences?: ReviewDocReference[] | null;
  // The tickets' open points shown, with the code tied to each. Absent/null = none (stored NULL).
  openPoints?: ClaudeReviewOpenPoints | null;
  // The pushes since the previous full review, summarised (docs/CLAUDE-REVIEW.md § Push summaries):
  // `fromSha` EXCLUSIVE (null = the PR's first commit) to this run's head. Absent / null text = none.
  pushSummary?: { text: string | null; fromSha: string | null } | null;
  followUp?: ClaudeReviewFollowUpRecord | null;
  // (No story assessment: stories left the PR review, so `ticket_assessment` and the findings'
  // story_* columns stay NULL on every new run. Old rows keep theirs as read-only history.)
  // Other reviewers' open threads, judged. null/absent ⇒ none assessed (stored NULL).
  threadAssessments?: ClaudeThreadAssessment[] | null;
  // The SECOND half of a pair: how many of its findings repeated the first's and were dropped.
  pairDropped?: number | null;
  // The head's CI and each failing check, diagnosed. null/absent ⇒ CI not looked at (stored NULL).
  ciFailures?: ClaudeCiFailuresRecord | null;
}

export async function saveReviewSuccess(
  ctx: AgentContext,
  id: number,
  data: ReviewSuccessData,
): Promise<void> {
  const { cr, crf } = tables(ctx);
  await ctx.runTransaction(async (tx) => {
    await tx
      .update(cr)
      .set({
        status: 'succeeded',
        scope: data.scope,
        summary: data.summary,
        verdict: data.verdict,
        costUsd: data.costUsd,
        inputTokens: data.inputTokens,
        outputTokens: data.outputTokens,
        cacheReadTokens: data.cacheReadTokens ?? null,
        cacheCreationTokens: data.cacheCreationTokens ?? null,
        numTurns: data.numTurns,
        diffBytes: data.diffBytes ?? null,
        diffCapped: data.diffCapped ?? null,
        excludedFiles: data.excludedFiles,
        followUp: data.followUp ?? null,
        threadAssessments: data.threadAssessments ?? null,
        ciFailures: data.ciFailures ?? null,
        docReferences: data.docReferences ?? null,
        openPoints: data.openPoints ?? null,
        pushSummary: data.pushSummary?.text ?? null,
        pushSummaryFromSha: data.pushSummary?.text ? data.pushSummary.fromSha : null,
        ...(data.pairDropped != null ? { pairDropped: data.pairDropped } : {}),
        finishedAt: new Date(),
      })
      .where(eq(cr.id, id))
      .execute();
    for (const f of data.findings) {
      await tx
        .insert(crf)
        .values({
          reviewId: id,
          path: f.path,
          line: f.line,
          side: f.side,
          severity: f.severity,
          title: f.title,
          body: f.body,
          suggestion: f.suggestion,
          diffHunk: f.diffHunk,
          anchored: f.anchored,
          fileInDiff: f.fileInDiff,
          // Findings are INCLUDED by default (the UI is opt-OUT); the column default is
          // false for back-compat, so set it here. The one exception arrives as `included:
          // false`: a re-raise of a comment already posted on this same commit (follow-up.ts
          // `isAlreadyOnThisCommit`), so Post review does not put it on GitHub twice.
          included: f.included ?? true,
          priorFindingId: f.priorFindingId ?? null,
          lens: f.lens ?? null,
          docCitations: f.docCitations != null && f.docCitations.length > 0 ? f.docCitations : null,
          sameIssue: f.sameIssue != null && f.sameIssue.length > 0 ? f.sameIssue : null,
        })
        .execute();
    }
  });
  if (!data.usageRecorded) await recordReviewUsage(ctx, id, data.costUsd, data.inputTokens, data.outputTokens).catch(() => {});
}

export interface ReviewFailTelemetry {
  costUsd?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheCreationTokens?: number | null;
  numTurns?: number | null;
  diffBytes?: number | null;
  diffCapped?: boolean | null;
  scope?: ClaudeReviewScope | null;
  excludedFiles?: string[];
  // The provider already wrote this run's ledger row (Codex; RunReviewResult.usageRecorded).
  usageRecorded?: boolean;
}

export async function markReviewFailed(
  ctx: AgentContext,
  id: number,
  error: string,
  telemetry: ReviewFailTelemetry = {},
): Promise<void> {
  const { cr } = tables(ctx);
  await ctx.db
    .update(cr)
    .set({
      status: 'failed',
      error: error.slice(0, 4000),
      costUsd: telemetry.costUsd ?? null,
      inputTokens: telemetry.inputTokens ?? null,
      outputTokens: telemetry.outputTokens ?? null,
      cacheReadTokens: telemetry.cacheReadTokens ?? null,
      cacheCreationTokens: telemetry.cacheCreationTokens ?? null,
      numTurns: telemetry.numTurns ?? null,
      diffBytes: telemetry.diffBytes ?? null,
      diffCapped: telemetry.diffCapped ?? null,
      scope: telemetry.scope ?? null,
      excludedFiles: telemetry.excludedFiles ?? null,
      finishedAt: new Date(),
    })
    .where(eq(cr.id, id))
    .execute();
  if (!telemetry.usageRecorded) {
    await recordReviewUsage(ctx, id, telemetry.costUsd, telemetry.inputTokens, telemetry.outputTokens).catch(() => {});
  }
}

export async function markReviewCancelled(ctx: AgentContext, id: number): Promise<void> {
  const { cr } = tables(ctx);
  await ctx.db
    .update(cr)
    .set({ status: 'cancelled', finishedAt: new Date() })
    .where(eq(cr.id, id))
    .execute();
}

export async function updateReviewDraft(
  ctx: AgentContext,
  id: number,
  fields: { userBody?: string; userVerdict?: ClaudeReviewVerdict },
): Promise<boolean> {
  const set = {
    ...(fields.userBody !== undefined ? { userBody: fields.userBody } : {}),
    ...(fields.userVerdict !== undefined ? { userVerdict: fields.userVerdict } : {}),
  };
  if (Object.keys(set).length === 0) return true;
  const { cr } = tables(ctx);
  const changed = (await ctx.db
    .update(cr)
    .set(set)
    // A teammate's posted review is read-only.
    .where(and(eq(cr.id, id), ownRunsOnly(cr.kind)))
    .returning({ id: cr.id })
    .execute()) as Array<{ id: number }>;
  return changed.length > 0;
}

export async function updateFinding(
  ctx: AgentContext,
  findingId: number,
  fields: { included?: boolean; editedBody?: string },
): Promise<boolean> {
  const set = {
    ...(fields.included !== undefined ? { included: fields.included } : {}),
    ...(fields.editedBody !== undefined
      ? { editedBody: fields.editedBody === '' ? null : fields.editedBody }
      : {}),
  };
  if (Object.keys(set).length === 0) return true;
  const { crf } = tables(ctx);
  const changed = (await ctx.db
    .update(crf)
    .set(set)
    // A teammate's posted finding is read-only.
    .where(and(eq(crf.id, findingId), ownFindingsOnly(crf.reviewId)))
    .returning({ id: crf.id })
    .execute()) as Array<{ id: number }>;
  return changed.length > 0;
}

export async function markReviewPosted(
  ctx: AgentContext,
  id: number,
  postedReviewId: string,
  inlineFindingIds: number[],
  prComments: { findingId: number; commentId: string }[] = [],
  // `inlineComments`: the GitHub comment id read back for each inline finding (post-seam.ts). A
  // finding with none is still stamped posted, with a NULL id (the read falls back to the thread's
  // root comment); an id for a finding outside `inlineFindingIds` is ignored.
  opts: { auto?: boolean; inlineComments?: { findingId: number; commentId: string }[] } = {},
): Promise<void> {
  const { cr, crf } = tables(ctx);
  const now = new Date();
  // Only an auto post writes the flag; a person's post leaves it NULL.
  const auto = opts.auto === true ? { postedAuto: true } : {};
  const inline = new Set(inlineFindingIds);
  const commentIds = new Map<number, string>();
  for (const c of opts.inlineComments ?? []) if (inline.has(c.findingId)) commentIds.set(c.findingId, c.commentId);
  await ctx.runTransaction(async (tx) => {
    await tx.update(cr).set({ postedReviewId, postedAt: now }).where(eq(cr.id, id)).execute();
    const bare = inlineFindingIds.filter((fid) => !commentIds.has(fid));
    if (bare.length > 0) {
      await tx
        .update(crf)
        .set({ postedAt: now, postedCommentKind: 'inline', ...auto })
        .where(inArray(crf.id, bare))
        .execute();
    }
    for (const [findingId, commentId] of commentIds) {
      await tx
        .update(crf)
        .set({ postedAt: now, githubCommentId: commentId, postedCommentKind: 'inline', ...auto })
        .where(eq(crf.id, findingId))
        .execute();
    }
    for (const pc of prComments) {
      await tx
        .update(crf)
        .set({ postedAt: now, githubCommentId: pc.commentId, postedCommentKind: 'pr_comment', ...auto })
        .where(eq(crf.id, pc.findingId))
        .execute();
    }
  });
}

export async function markFindingPosted(
  ctx: AgentContext,
  findingId: number,
  githubCommentId: string,
  kind: 'inline' | 'pr_comment' = 'inline',
  opts: { auto?: boolean } = {},
): Promise<void> {
  const { crf } = tables(ctx);
  await ctx.db
    .update(crf)
    .set({
      postedAt: new Date(),
      githubCommentId,
      postedCommentKind: kind,
      ...(opts.auto === true ? { postedAuto: true } : {}),
    })
    .where(eq(crf.id, findingId))
    .execute();
}

/**
 * Record a REMINDER of an already-posted finding ("Post reminder"). Overwrites the previous one: the
 * tab shows the latest. Never touches the finding's own post (`posted_at` / `github_comment_id`).
 */
export async function markFindingReminder(
  ctx: AgentContext,
  findingId: number,
  githubCommentId: string,
  kind: 'inline' | 'pr_comment',
): Promise<ClaudeFindingReminder> {
  const { crf } = tables(ctx);
  const prev = (
    (await ctx.db.select({ reminder: crf.reminder }).from(crf).where(eq(crf.id, findingId)).limit(1).execute()) as Array<{
      reminder: ClaudeFindingReminder | null;
    }>
  )[0]?.reminder;
  // Earlier reminders' comments stay listed, so posted-state.ts keeps them claimed.
  const earlierCommentIds = prev == null ? [] : [prev.githubCommentId, ...(prev.earlierCommentIds ?? [])];
  const reminder: ClaudeFindingReminder = {
    githubCommentId,
    postedCommentKind: kind,
    postedAt: new Date().toISOString(),
    ...(earlierCommentIds.length > 0 ? { earlierCommentIds } : {}),
  };
  await ctx.db.update(crf).set({ reminder }).where(eq(crf.id, findingId)).execute();
  return reminder;
}

/** A run the startup reconcile just marked failed: enough to find (and end) its pair. */
export interface ReconciledReviewRun {
  id: number;
  accountId: number;
  prId: number;
  pairId: number | null;
  pairRole: string | null;
}

// On startup, heal runs left mid-flight by a crash/restart. Returns exactly the rows THIS call
// changed (a second boot finds them already failed and returns none), so the caller can end a pair
// whose second half was among them (manager.ts `finishInterruptedPairs`).
export async function reconcileOrphanedReviewRuns(ctx: AgentContext): Promise<ReconciledReviewRun[]> {
  const { cr } = tables(ctx);
  return (await ctx.db
    .update(cr)
    .set({ status: 'failed', error: 'interrupted by restart', finishedAt: new Date() })
    .where(inArray(cr.status, ['queued', 'running']))
    .returning({ id: cr.id, accountId: cr.accountId, prId: cr.prId, pairId: cr.pairId, pairRole: cr.pairRole })
    .execute()) as ReconciledReviewRun[];
}

/**
 * USAGE LOCKOUTS AT BOOT (ai/usage-lockout.ts): per provider, the FAILED runs that finished after
 * `sinceMs` and after that provider's newest success (a success means the limit had lifted), newest
 * first. DB only.
 */
export async function failedRunsSinceLastSuccess(
  ctx: AgentContext,
  sinceMs: number,
): Promise<Array<{ provider: string | null; error: string | null; finishedAtMs: number | null }>> {
  const { cr } = tables(ctx);
  const rows = (await ctx.db
    .select({ provider: cr.provider, status: cr.status, error: cr.error, finishedAt: cr.finishedAt })
    .from(cr)
    // A teammate's imported review is no run of this machine's: it says nothing about a usage limit.
    .where(and(inArray(cr.status, ['failed', 'succeeded']), gte(cr.finishedAt, new Date(sinceMs)), ownRunsOnly(cr.kind)))
    .orderBy(desc(cr.finishedAt), desc(cr.id))
    .limit(200)
    .execute()) as Array<{ provider: string | null; status: string; error: string | null; finishedAt: Date | null }>;
  const succeeded = new Set<string>();
  const out: Array<{ provider: string | null; error: string | null; finishedAtMs: number | null }> = [];
  for (const r of rows) {
    const p = r.provider ?? 'claude';
    if (r.status === 'succeeded') succeeded.add(p);
    else if (!succeeded.has(p)) out.push({ provider: p, error: r.error, finishedAtMs: r.finishedAt?.getTime() ?? null });
  }
  return out;
}

export async function reconcileOrphanedReviews(ctx: AgentContext): Promise<number> {
  return (await reconcileOrphanedReviewRuns(ctx)).length;
}

// Record a run's cost on the shared AI-usage ledger (agent seam). Reads accountId/model/prId
// back off the row. Best-effort — a $0 / non-billing run records nothing.
async function recordReviewUsage(
  ctx: AgentContext,
  id: number,
  costUsd: number | null | undefined,
  inputTokens: number | null | undefined,
  outputTokens: number | null | undefined,
): Promise<void> {
  if (costUsd == null || !Number.isFinite(costUsd) || costUsd <= 0) return;
  const { cr } = tables(ctx);
  const row = (
    (await ctx.db
      .select({ accountId: cr.accountId, model: cr.model, prId: cr.prId, kind: cr.kind })
      .from(cr)
      .where(eq(cr.id, id))
      .limit(1)
      .execute()) as Array<{ accountId: number; model: string; prId: number; kind: string | null }>
  )[0];
  if (!row) return;
  await ctx.recordAiUsage({
    accountId: row.accountId,
    seam: 'agent',
    feature: row.kind === 'replies' ? 'replies_check' : 'claude_review',
    model: row.model,
    costUsd,
    inputTokens: inputTokens ?? null,
    outputTokens: outputTokens ?? null,
    prId: row.prId,
  });
}

// ---- Outdated: the reviewed commit against the PR's synced head ----

export interface SyncedCommitRow {
  sha: string;
  committedAt: Date | number;
  headline: string | null;
}

/**
 * The pure half of `reviewHeadState` (also folded per PR by the batched Open PRs states read):
 * how many of a PR's synced commits are newer than the reviewed one. null when either commit is
 * not synced, or the history looks rewritten (a newer copy with the reviewed commit's headline).
 */
export function countCommitsSince(
  rows: readonly SyncedCommitRow[],
  reviewedSha: string,
  currentHeadSha: string,
): number | null {
  const ms = (v: Date | number): number => (v instanceof Date ? v.getTime() : Number(v));
  const reviewed = rows.find((r) => r.sha === reviewedSha);
  const head = rows.find((r) => r.sha === currentHeadSha);
  if (!reviewed || !head) return null;
  const at = ms(reviewed.committedAt);
  const newer = rows.filter((r) => r.sha !== reviewedSha && ms(r.committedAt) > at);
  // Sync never prunes commits a force-push dropped, so a rebase or amend leaves the reviewed
  // commit's own rewritten copy among the "newer" rows (same headline, later time). Counting
  // those would call a rewrite "N newer commits"; say only that the branch changed (null).
  const rewritten = reviewed.headline != null && newer.some((r) => r.headline === reviewed.headline);
  return rewritten ? null : newer.length;
}

/**
 * Is the review behind the PR's head? DB-only. `commitsSince` counts the PR's synced commits newer
 * than the reviewed one (by commit time); null when the reviewed commit is not among them, or when
 * it looks rewritten (a newer copy with its headline) — never a guess. null overall when the PR's head is unknown.
 */
export async function reviewHeadState(
  ctx: AgentContext,
  prId: number,
  reviewedSha: string,
  currentHeadSha: string | null,
): Promise<ClaudeReviewHeadState | null> {
  if (!currentHeadSha) return null;
  if (currentHeadSha === reviewedSha) {
    return { currentHeadSha, outdated: false, commitsSince: 0 };
  }
  const c = (ctx.schema as any).commits;
  let commitsSince: number | null = null;
  if (c) {
    const rows = (await ctx.db
      .select({ sha: c.sha, committedAt: c.committedAt, headline: c.messageHeadline })
      .from(c)
      .where(eq(c.prId, prId))
      .execute()) as Array<{ sha: string; committedAt: Date | number; headline: string | null }>;
    commitsSince = countCommitsSince(rows, reviewedSha, currentHeadSha);
  }
  return { currentHeadSha, outdated: true, commitsSince };
}

// ---- Auto re-review helpers ----

/** Is there ANY run (any status) of this PR at `headSha`? One run per head. */
export async function hasReviewAtHead(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  headSha: string,
): Promise<boolean> {
  const { cr } = tables(ctx);
  const rows = (await ctx.db
    .select({ id: cr.id })
    .from(cr)
    // A replies pass at the head is not a review of it (kind IS NULL: full reviews only).
    .where(and(eq(cr.prId, prId), eq(cr.accountId, accountId), eq(cr.headSha, headSha), isNull(cr.kind)))
    .limit(1)
    .execute()) as Array<{ id: number }>;
  return rows.length > 0;
}

/**
 * Is the auto re-review keyed (headSha, commentsAtMs) already SETTLED? Any run of this PR at the
 * head settles a moved head (one run per head). For new comments on an unchanged head
 * (`commentsAtMs` set) a run at the head settles it only when it covered that comment: its
 * `comments_through` (else its start, `created_at`) is at or after it. The sweeper's candidate read
 * (db/queries.ts `getAutoReviewCandidates`) applies the same rule; this is the re-check a waiting
 * item makes before its row is written.
 */
export async function isAutoReReviewSettled(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  headSha: string,
  commentsAtMs: number | null,
): Promise<boolean> {
  const { cr } = tables(ctx);
  const rows = (await ctx.db
    .select({ createdAt: cr.createdAt, commentsThrough: cr.commentsThrough })
    .from(cr)
    .where(and(eq(cr.prId, prId), eq(cr.accountId, accountId), eq(cr.headSha, headSha), isNull(cr.kind)))
    .execute()) as Array<{ createdAt: Date; commentsThrough: Date | null }>;
  if (rows.length === 0) return false;
  if (commentsAtMs == null) return true;
  return rows.some((r) => (r.commentsThrough ?? r.createdAt).getTime() >= commentsAtMs);
}

/**
 * Is an auto RETRY of the failed run `failedReviewId` still wanted? The same fold as the candidate
 * read (db/auto-retry-at-head.ts):
 *   • AUTOMATIC: only while that run is still the LATEST row of this PR at `headSha` and nothing there
 *     succeeded (a person, or another retry, may have run it while the item waited — any newer row
 *     at the head settles it);
 *   • `pressed` (the reader's press queued it): while it is still the latest AUTO row at the head, no
 *     AUTO run there succeeded and nothing there is in flight — manual rows, before or after, are
 *     ignored.
 */
export async function isAutoRetryStillDue(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  headSha: string,
  failedReviewId: number,
  pressed = false,
): Promise<boolean> {
  const { cr } = tables(ctx);
  const rows = (await ctx.db
    .select({ id: cr.id, status: cr.status, trigger: cr.trigger })
    .from(cr)
    .where(and(eq(cr.prId, prId), eq(cr.accountId, accountId), eq(cr.headSha, headSha), isNull(cr.kind)))
    .execute()) as Array<{ id: number; status: string; trigger: string | null }>;
  const target = pressed ? pressRetryTarget(rows) : automaticRetryTarget(rows);
  return target?.id === failedReviewId;
}

/**
 * The AI Review tab's Retry line: the failed AUTO run at the PR's CURRENT synced head that a reader's
 * press would retry (the press rule, db/auto-retry-at-head.ts — manual rows at the head ignored), or
 * null. DB-only.
 */
export async function getFailedAutoAtHead(
  ctx: AgentContext,
  prId: number,
  accountId: number,
): Promise<{ reviewId: number; error: string | null } | null> {
  const { cr, prs } = tables(ctx);
  const pr = (await ctx.db
    .select({ headSha: prs.headSha })
    .from(prs)
    .where(and(eq(prs.id, prId), eq(prs.accountId, accountId)))
    .limit(1)
    .execute()) as Array<{ headSha: string | null }>;
  const headSha = pr[0]?.headSha;
  if (!headSha) return null;
  const rows = (await ctx.db
    .select({ id: cr.id, status: cr.status, trigger: cr.trigger, error: cr.error })
    .from(cr)
    .where(and(eq(cr.prId, prId), eq(cr.accountId, accountId), eq(cr.headSha, headSha), isNull(cr.kind)))
    .execute()) as Array<{ id: number; status: string; trigger: string | null; error: string | null }>;
  const target = pressRetryTarget(rows);
  return target ? { reviewId: target.id, error: target.error ?? null } : null;
}

/** Record the newest qualifying review comment the run saw (the comment half of the re-review key). */
export async function markReviewCommentsSeen(
  ctx: AgentContext,
  id: number,
  commentsThrough: Date | null,
): Promise<void> {
  if (!commentsThrough) return;
  const { cr } = tables(ctx);
  await ctx.db.update(cr).set({ commentsThrough }).where(eq(cr.id, id)).execute();
}

/**
 * The previous SUCCEEDED run (non-skip, id below this one) — what a same-head run carries forward:
 * its head, its thread assessments and its CI diagnoses. null when none. (Its stories are no longer
 * read: the PR review stopped judging them.)
 */
export async function loadPriorRunForCarry(
  ctx: AgentContext,
  prId: number,
  accountId: number,
  beforeReviewId: number,
): Promise<{
  headSha: string;
  threadAssessments: ClaudeThreadAssessment[] | null;
  ciFailures: ClaudeCiFailure[] | null;
  provider: string | null;
  model: string | null;
} | null> {
  const { cr } = tables(ctx);
  const rows = (await ctx.db
    .select({
      headSha: cr.headSha,
      threadAssessments: cr.threadAssessments,
      ciFailures: cr.ciFailures,
      provider: cr.provider,
      model: cr.model,
    })
    .from(cr)
    .where(
      and(
        eq(cr.prId, prId),
        eq(cr.accountId, accountId),
        eq(cr.status, 'succeeded'),
        lt(cr.id, beforeReviewId),
        or(isNull(cr.reviewMode), ne(cr.reviewMode, 'skip')),
        // A replies pass judged no thread and read no CI: never what a same-head run carries.
        isNull(cr.kind),
      ),
    )
    .orderBy(desc(cr.id))
    .limit(1)
    .execute()) as Array<{
    headSha: string;
    threadAssessments: ClaudeThreadAssessment[] | null;
    ciFailures: ClaudeCiFailuresRecord | null;
    provider: string | null;
    model: string | null;
  }>;
  const r = rows[0];
  if (!r) return null;
  return {
    headSha: r.headSha,
    threadAssessments: Array.isArray(r.threadAssessments) ? r.threadAssessments : null,
    ciFailures: ciRecordOf(r.ciFailures)?.failures ?? null,
    provider: r.provider ?? null,
    model: r.model ?? null,
  };
}
