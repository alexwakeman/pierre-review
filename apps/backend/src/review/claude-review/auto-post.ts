// AUTO-POSTING — after an AUTO Claude review SUCCEEDS, post its findings to GitHub without a click
// (CORE, free, local-only like every agentic feature). docs/CLAUDE-REVIEW.md § Auto-posting.
//
// THE RULE, in order (the first that fails decides):
//   0. the workspace holding the PR's repo has auto-posting ON (`workspaces.auto_post_enabled`,
//      migration 0087 — ON by default since 2026-11-04: only a stored false is off). Off ⇒ nothing is
//      recorded at all;
//   1. WHICH PRs (`autoPostEligibility`, pure): open (never merged or closed), not a draft, not
//      bot-authored (the workspace's bot union), and under scope 'mine' the PR is the reader's own,
//      or the reader is — or was — a requested reviewer (a `review_requests` row OR a 'requested' row
//      in `review_request_events`: GitHub REMOVES the request the moment any review lands, our own
//      COMMENT review included, so the outstanding row alone would make every re-run ineligible), or
//      the reader has reviewed or commented on it (any synced review, review comment or PR comment
//      they wrote);
//   2. WHICH FINDINGS (`selectFindingsToPost`, pure): the enabled severities only (praise never;
//      legacy story findings never — stories are the ticket review's), INCLUDED (an ignored finding
//      never posts) and not posted, and NOT ALREADY ON GITHUB FROM AN EARLIER RUN — neither through
//      the follow-up chain (`prior_finding_id`, walked back) nor by fingerprint (same path, title
//      `similarTitles` — the settled-by-reply identity). An earlier run whose auto-post was cut off
//      mid-flight (`status: 'posting'`) counts its findings as POSSIBLY POSTED: never retried;
//   3. THE VERDICT (`autoVerdictFor` + `verdictGate`, only with `autoVerdict` on): stricter than
//      Claude — any blocker ⇒ REQUEST_CHANGES; APPROVE only when Claude approved AND there is no
//      blocker and no warning (included, non-story findings of the run); else COMMENT. A non-COMMENT
//      verdict is SENT only when the PR is not the reader's own (GitHub refuses self-approval) and
//      the reader has no STANDING verdict, read LIVE from GitHub (the synced table can lag): their
//      latest DECISIVE review (a COMMENTED reply never supersedes one; DISMISSED stands for nothing),
//      and an APPROVE only when the workspace allows auto-approve at the PR's IMPACT
//      level (`approveImpact`; the blast-radius level from the shared resolver, unknown = high).
//      Otherwise the event is COMMENT and the record says why. ⚠ Limn's OWN earlier AUTOMATIC
//      REQUEST_CHANGES (an earlier run's `auto_post.githubReviewId` — never the marker: a manual Post
//      is the reader's own) is not the reader's: an APPROVE goes out over it;
//   3b. THE LIFT: a run with NO blocker (whatever the auto-verdict switch says now) while Limn's own
//      automatic REQUEST_CHANGES still stands withdraws it — superseded by this run's APPROVE, else
//      DISMISSED (`LIFT_BLOCK_MESSAGE`) after the post, inside the same claim, once, recorded as
//      `liftedBlock`, settled. A DB pre-check keeps the live read off ordinary runs. ⚠ Only when no
//      blocker BEHIND the block is unjudged: none left 'not_checked' in this run's follow-up
//      (`unsettledEarlierBlockers`) and none of the blocking run's own blockers that never reached
//      GitHub (`loadUnpostedBlockersOfBlock` — never followed up, so never judged). Otherwise no
//      dismissal, and an APPROVE over the block is held as 'already_requested';
//   3b'. THE WITHDRAWAL (./approval-withdraw.ts, always on): a run at a NEW head that does not approve
//      while Limn's OWN earlier AUTOMATIC APPROVE still stands (an earlier run's `githubReviewId` —
//      never the marker) DISMISSES it before the post ("Limn withdrew its approval: 3 warnings found
//      at 91482c8."), claimed on the approving run's record (`approvalWithdrawal`) so it is
//      dismissed at most once (a push alone never withdraws it — GitHub's own rule does that); recorded as `withdrewApproval`, never retried. Its REQUEST_CHANGES
//      then goes out (the gate's 'LIMN_AUTO_APPROVED' is not the reader's verdict);
//   3c. THE REASON (only with `autoVerdict` on): a run that does not end in an APPROVE gets ONE
//      plain-English "Not approved: …" line (`findingsNotApproved` + the gate's `heldReason`,
//      ./auto-verdict.ts), stored on the verdict record (`reasonText`). Posted findings carry it as the
//      review body's last line before the footer; with NOTHING else to post it goes out as ONE short
//      COMMENT review of its own — at most once per (PR, head): an earlier record at this head with
//      `reasonPosted` (a full review's or a replies pass's) means nothing more is posted;
//   4. nothing to post, nothing but COMMENT to send and no reason to post ⇒ `skipped` —
//      `already_posted` (with the ids) when the dedupe alone emptied it, else `nothing_new` — no
//      GitHub write;
//   5. the LIVE PR is still open, not a draft, at the reviewed head (a moved head ⇒ `failed`);
//   6. THE CLAIM — a compare-and-set of `claude_reviews.auto_post` from NULL to `status: 'posting'`
//      BEFORE any write, so a second call (or a restart) can never post the same run twice;
//   7. every finding — questions included — goes in ONE GitHub review whose event is the verdict
//      (COMMENT unless step 3 says otherwise); the seam (`post-seam.ts`) puts each one inline on
//      its line, else on its file's first change with a note, else as a PR comment. Body = the
//      summary's first sentence + `AUTO_POST_FOOTER`. Every body ends with the footer, then the
//      hidden `<!-- pierre:claude-review` marker, so `isLimnPostedComment` knows them and they
//      never re-trigger an auto review;
//   8. stamp what GitHub took (`markReviewPosted` with `auto`), settle the record (posted / partial
//      / failed + the first error), then `settlePrAfterWrite`;
//   9. AUTO RESOLVE (`./auto-resolve.ts`, always on) runs after, on its own rules,
//      then AUTO PUSHBACK (`./auto-pushback.ts`: one reply per thread, ever, on a disputed reply).
//
// ⚠ ONCE GITHUB 201s THERE IS NO RETRY, EVER. A failure is RECORDED (the Claude Review tab prints
// "Couldn't post automatically: …" and keeps the Post button), never swallowed and never retried.
// ⚠ A manual run is posted here ONLY when the reader started it with "Review and post"
// (`post_on_finish`, `isPressedPost`): the press stands in for step 0 and for the scope of step 1
// (open and not a draft still apply); steps 2-8 are the same. Auto resolve and auto pushback stay
// AUTO-only. "Review only" (and every older manual run) keeps the Post button.
// ⚠ Never throws: auto-posting failing must never touch the review.
import { mergeOpenPoints, withOpenPointsBeforeFooter } from './open-points.js';
import { and, desc, eq, inArray, isNotNull, isNull, lt, or } from 'drizzle-orm';
import { aiRunProvider, clipAtSentence as clipAtSentenceShared } from '@pierre-review/shared';
import {
  type AutoApproveImpact,
  type AutoPostKinds,
  type AutoPostScope,
  type AutoPostSkipReason,
  type AutoVerdictEvent,
  type ClaudeApprovalWithdrawal,
  type ClaudeAutoPostRecord,
  type ClaudeAutoVerdictRecord,
  type ClaudeFinding,
  type ClaudeFindingSeverity,
  type ClaudeReview,
} from '@pierre-review/shared';
import type { AgentContext } from '../agent-context.js';
import type { AutoResolveDeps } from './auto-resolve.js';
import type { StillOpenDeps } from './still-open.js';
import { earlierOpenForRuns, type EarlierOpen } from './earlier-open.js';
import type { PostReviewFinding } from '../../platform/contract.js';
import { readWorkspaceAutoPostForPr } from './auto-settings.js';
import { similarTitles } from './settled-by-reply.js';
import { prAuthorIsAccount } from '../../coding/ai-fix/auto-fix.js';
import {
  getClaudeReviewById,
  getReviewPostContext,
  isAlreadyPostedReraise,
  isReaderIgnoredFinding,
  markReviewPosted,
  readPairConsolidation,
} from './persist.js';
import { resolveFindingBody } from './follow-up.js';
import {
  loadLimnAutoApprovals,
  withdrawApproval,
  withdrawMessageForRun,
  type LimnAutoApproval,
} from './approval-withdraw.js';
import {
  autoVerdictFor,
  blockerWarningCounts,
  findingsNotApproved,
  pairVerdict,
  promotedModelVerdict,
  reasonMayPost,
  safeReasonText,
  withCoverHold,
  withReason,
  type PairCoverHold,
  type VerdictRules,
  type VerdictRun,
} from './auto-verdict.js';
import {
  aiRunProviderName,
  autoPostFooter,
  findingSourceLabel,
  limnSeverityLabel,
  PAIR_AUTO_POST_FOOTER,
  type AiProviderName,
} from '@pierre-review/shared';
import { pairRaisedByLead, pairReviewBody } from './pair.js';
import { limnMetaForReview, loadJudgedForPost } from './post-meta.js';
import { TEAMMATE_KIND, ownRunsOnly } from '../../db/teammate-reviews.js';
import {
  claimTeammateLift,
  liveLiftCheck,
  loadTeammateLiftCandidates,
  settleTeammateLift,
  teammateAwayLiftMessage,
  teammateLineAtHead,
  teammateLiftMessage,
  type AwayLiveLine,
  type TeammateLiftCandidate,
} from './teammate-lift.js';
import { trueAuthorId } from '../../db/true-author.js';

// A pair's body names both when it falls back to a count ("3 comments from Claude and Codex.").
const PAIR_BODY_BY = 'Claude and Codex';

/* eslint-disable @typescript-eslint/no-explicit-any */
const s = (ctx: AgentContext): any => ctx.schema as any;
/* eslint-enable @typescript-eslint/no-explicit-any */

// ---- pure rules ----

export interface AutoPostPrFacts {
  state: 'open' | 'merged' | 'closed';
  isDraft: boolean;
  authorIsBot: boolean;
  authorIsMe: boolean;
  requestedOfMe: boolean;
  // A review request of the reader is OPEN right now (synced `review_requests`). Any review the reader
  // submits — a reason-only COMMENT included — answers it on GitHub, so a reason-only review is never
  // sent then (the reason stays in Limn).
  openRequestOfMe?: boolean;
  // The reader wrote a review, a review comment or a PR comment on it (synced rows).
  participatedByMe?: boolean;
  // The PR AUTHOR's own Limn review is on GitHub at the PR's head: a teammate's verdict is owed there
  // (docs/TEAM-REVIEW.md § 4), so under the scope 'mine' the PR counts as the reader's to answer.
  authorLimnAtHead?: boolean;
  // The head moved past every Limn review on the PR, all of them a teammate's, and no non-author
  // teammate's Limn review is at the head: a teammate's verdict is owed there too (the 'moved'
  // pick-up), so under the scope 'mine' the PR counts as the reader's to answer.
  limnMovedNoVerdict?: boolean;
}

/** May auto-posting write on this PR? null = yes; else why not. */
export function autoPostEligibility(f: AutoPostPrFacts, scope: AutoPostScope): AutoPostSkipReason | null {
  if (f.state !== 'open') return 'not_open';
  if (f.isDraft) return 'draft';
  if (f.authorIsBot) return 'bot_author';
  if (
    scope === 'mine' &&
    !f.authorIsMe &&
    !f.requestedOfMe &&
    f.participatedByMe !== true &&
    f.authorLimnAtHead !== true &&
    f.limnMovedNoVerdict !== true
  ) {
    return 'not_yours';
  }
  return null;
}

/** A MANUAL run the reader started with "Review and post" (`claude_reviews.post_on_finish`). */
export function isPressedPost(r: Pick<ClaudeReview, 'trigger' | 'postOnFinish'>): boolean {
  return r.trigger === 'manual' && r.postOnFinish === true;
}

/** "Review and post" posts on any open PR that is not a draft: the press stands in for the scope. */
export function pressedPostEligibility(f: Pick<AutoPostPrFacts, 'state' | 'isDraft'>): AutoPostSkipReason | null {
  if (f.state !== 'open') return 'not_open';
  if (f.isDraft) return 'draft';
  return null;
}

/** Which kind toggle governs a finding of this severity (praise: none, never posted). */
export function kindOfSeverity(sev: ClaudeFindingSeverity): keyof AutoPostKinds | null {
  switch (sev) {
    case 'blocker':
      return 'blockers';
    case 'warning':
      return 'warnings';
    case 'nit':
      return 'nits';
    case 'question':
      return 'questions';
    default:
      return null;
  }
}

/** An earlier finding of the same PR, as the dedupe reads it. */
export interface EarlierFinding {
  id: number;
  path: string;
  title: string;
  priorFindingId: number | null;
  // On GitHub (postedAt set), or possibly so (its run's auto-post was cut off mid-flight).
  onGithub: boolean;
}

/**
 * Is this finding already on GitHub from an earlier run? Through the follow-up chain (its
 * `priorFindingId`, walked back) or by fingerprint (same path, similar title).
 */
export function alreadyOnGithub(
  f: Pick<ClaudeFinding, 'path' | 'title' | 'priorFindingId'>,
  earlier: readonly EarlierFinding[],
): boolean {
  const byId = new Map(earlier.map((e) => [e.id, e]));
  let next = f.priorFindingId ?? null;
  for (let hops = 0; next != null && hops < 100; hops += 1) {
    const e = byId.get(next);
    if (!e) break;
    if (e.onGithub) return true;
    next = e.priorFindingId;
  }
  return earlier.some((e) => e.onGithub && e.path === f.path && similarTitles(e.title, f.title));
}

/**
 * The findings this run would post — every kind, questions included, in the ONE review — and the
 * ones the dedupe alone left out (an earlier run, or a person, already put them on GitHub).
 */
export function selectFindingsToPost(
  findings: readonly ClaudeFinding[],
  kinds: AutoPostKinds,
  earlier: readonly EarlierFinding[],
): { toPost: ClaudeFinding[]; alreadyPosted: ClaudeFinding[] } {
  const toPost: ClaudeFinding[] = [];
  const alreadyPosted: ClaudeFinding[] = [];
  for (const f of findings) {
    const kind = kindOfSeverity(f.severity);
    if (kind == null || !kinds[kind]) continue;
    // A legacy story finding is the ticket review's business now.
    if (f.story != null) continue;
    // The server's own left-out re-raise of a comment already on GitHub at this commit is a
    // dedupe, not an ignore (persist.ts `isAlreadyPostedReraise`).
    if (isAlreadyPostedReraise(f)) {
      alreadyPosted.push(f);
      continue;
    }
    // Ignored never posts.
    if (!f.included) continue;
    if (f.postedAt != null || f.earlierPost != null || alreadyOnGithub(f, earlier)) {
      alreadyPosted.push(f);
      continue;
    }
    toPost.push(f);
  }
  return { toPost, alreadyPosted };
}

/**
 * May this post carry `lift=1` (the poster's consent to a teammate's Limn lifting its block)? Only
 * when every BLOCKER the verdict counts is one of the post's own comments. A blocker already on GitHub
 * from an earlier post is left out of this one, yet still makes it a REQUEST_CHANGES: a teammate's
 * Limn reads the block's points from its comments alone (teammate-lift.ts `pointsBehindBlock`), so
 * it could lift a block whose real reason it never checked.
 */
export function blockersAllInPost(
  findings: ReadonlyArray<Pick<ClaudeFinding, 'id' | 'severity' | 'included' | 'story'> & Partial<Pick<ClaudeFinding, 'priorFindingId' | 'postedAt'>>>,
  toPost: ReadonlyArray<Pick<ClaudeFinding, 'id'>>,
): boolean {
  const posted = new Set(toPost.map((f) => f.id));
  return findings.every(
    (f) => f.severity !== 'blocker' || f.story != null || isReaderIgnoredFinding(f) || posted.has(f.id),
  );
}

// THE VERDICT RULE (./auto-verdict.ts), re-exported under its old name.
export { autoVerdictFor } from './auto-verdict.js';

/**
 * The reader's STANDING verdict on the PR, as read live: their latest DECISIVE review (a COMMENTED
 * review never supersedes an APPROVED / CHANGES_REQUESTED on GitHub, and every thread reply is a
 * COMMENTED review), none (a latest DISMISSED has no standing), or unreadable.
 * 'LIMN_AUTO_CHANGES_REQUESTED' = the standing review is Limn's OWN earlier AUTOMATIC request for
 * changes — matched by a stored `auto_post.githubReviewId`, never by marker or body (a manual Post
 * carries the same marker and is the reader's own judgement).
 * 'LIMN_AUTO_APPROVED' = the standing review is Limn's OWN earlier AUTOMATIC approval, matched the same
 * way (./approval-withdraw.ts). A hand approval, or one posted with the Post button, stays 'APPROVED'.
 */
export type OwnLatestReview =
  | 'none'
  | 'APPROVED'
  | 'CHANGES_REQUESTED'
  | 'LIMN_AUTO_CHANGES_REQUESTED'
  | 'LIMN_AUTO_APPROVED'
  | 'unreadable';

/** A PR's impact level as the auto-approve gate reads it: null (the resolver drew nothing) → 'unknown'. */
export type ImpactLevel = 'high' | 'medium' | 'low' | 'unknown';

/** The impact gate's input: the level, what the workspace allows, and why the PR read at that level
 *  (the resolver's reasons; empty when unknown). */
export interface ImpactGate {
  level: ImpactLevel;
  allowed: AutoApproveImpact;
  reasons?: readonly string[];
}

/**
 * The impact the gate reads, from `deps.prImpact`. A failed read or a resolver that drew nothing is
 * 'unknown' with no reasons — held as if high, never guessed down. Never throws.
 */
export async function readImpactGate(
  read: AutoPostDeps['prImpact'],
  accountId: number,
  prId: number,
  allowed: AutoApproveImpact,
  warn: (msg: string) => void,
): Promise<ImpactGate> {
  try {
    const got = (await read?.(accountId, prId)) ?? null;
    if (got != null) return { level: got.level, allowed, reasons: got.reasons };
  } catch (err) {
    warn(`could not read the PR's impact: ${errText(err)}`);
  }
  return { level: 'unknown', allowed, reasons: [] };
}

/** May an automatic APPROVE go out at this impact level? ⚠ 'unknown' is judged as HIGH. */
export function impactAllowsApprove(level: ImpactLevel, allowed: AutoApproveImpact): boolean {
  return allowed[level === 'unknown' ? 'high' : level];
}

/**
 * THE VERDICT THE AUTHOR'S LIMN WOULD HAVE SENT on their own PR (the marker's `ov=`; docs/TEAM-REVIEW.md
 * § 4, "A teammate's verdict"). The same switch and gates as off the PR: nothing with "Approve or request
 * changes for me" off (`wanted` null), and an APPROVE only at an impact level the workspace allows. Pure.
 */
export function ownPrVerdictOf(
  wanted: AutoVerdictEvent | null,
  impact: { level: ImpactLevel; allowed: AutoApproveImpact } | null,
): 'APPROVE' | 'REQUEST_CHANGES' | null {
  if (wanted === 'REQUEST_CHANGES') return wanted;
  if (wanted === 'APPROVE') return impact != null && impactAllowsApprove(impact.level, impact.allowed) ? wanted : null;
  return null;
}

/** Is the wanted verdict sent? Only off the reader's own PR, at an impact level the workspace allows
 *  to be approved (APPROVE only), and over no standing verdict of theirs. Limn's OWN earlier automatic
 *  request for changes is not theirs: an APPROVE goes out over it (and supersedes it on GitHub); a
 *  second REQUEST_CHANGES is held as 'already_requested'. */
export function verdictGate(
  wanted: AutoVerdictEvent,
  g: {
    authorIsMe: boolean;
    ownLatest: OwnLatestReview;
    impact?: ImpactGate;
  },
): ClaudeAutoVerdictRecord {
  if (wanted === 'COMMENT') return { wanted, submitted: 'COMMENT', heldReason: null };
  if (g.authorIsMe) return { wanted, submitted: 'COMMENT', heldReason: 'own_pr' };
  if (wanted === 'APPROVE' && g.impact != null) {
    const impact = g.impact.level;
    if (!impactAllowsApprove(impact, g.impact.allowed)) {
      // Why it read at that level travels with the hold, so the "Not approved" line can say it.
      const reasons = impact === 'unknown' ? [] : [...(g.impact.reasons ?? [])];
      return { wanted, submitted: 'COMMENT', heldReason: 'impact', impact, ...(reasons.length > 0 ? { impactReasons: reasons } : {}) };
    }
    const v = verdictGate(wanted, { authorIsMe: g.authorIsMe, ownLatest: g.ownLatest });
    return { ...v, impact };
  }
  if (g.ownLatest === 'unreadable') return { wanted, submitted: 'COMMENT', heldReason: 'reviews_unreadable' };
  if (g.ownLatest === 'LIMN_AUTO_CHANGES_REQUESTED') {
    return wanted === 'APPROVE'
      ? { wanted, submitted: wanted, heldReason: null }
      : { wanted, submitted: 'COMMENT', heldReason: 'already_requested' };
  }
  // Limn's OWN automatic approval is not the reader's: a new APPROVE supersedes it, and a request for
  // changes goes out (auto-post withdraws the approval first when the head moved).
  if (g.ownLatest === 'LIMN_AUTO_APPROVED') return { wanted, submitted: wanted, heldReason: null };
  if (g.ownLatest !== 'none') return { wanted, submitted: 'COMMENT', heldReason: 'prior_review' };
  return { wanted, submitted: wanted, heldReason: null };
}

/** One review in a live GitHub list (oldest first). `id` is GitHub's numeric review id. */
export interface LiveReview {
  id?: string | number | null;
  login: string | null;
  state: string;
  // The review body (the live check of a teammate's block reads its marker). Absent = not read.
  body?: string | null;
  // When it was submitted, ISO-8601 (the away path reads a teammate's later reviews). Absent = unknown.
  submittedAt?: string | null;
}

/**
 * The reader's standing verdict in a live GitHub list (oldest first): the latest of their DECISIVE
 * reviews — COMMENTED and PENDING are skipped, because neither supersedes a standing APPROVED or
 * CHANGES_REQUESTED on GitHub; a latest DISMISSED stands for nothing. `limnAutoBlockIds` = the ids of
 * Limn's own earlier AUTOMATIC REQUEST_CHANGES reviews on this PR (`loadLimnAutoBlockIds`);
 * `limnAutoApproveIds` = those of its own automatic APPROVEs (`loadLimnAutoApprovals`).
 */
export function ownStandingReview(
  reviews: readonly LiveReview[],
  login: string | null,
  limnAutoBlockIds: ReadonlySet<string> = new Set(),
  limnAutoApproveIds: ReadonlySet<string> = new Set(),
): { state: OwnLatestReview; reviewId: string | null } {
  if (!login) return { state: 'unreadable', reviewId: null };
  const me = login.toLowerCase();
  for (let i = reviews.length - 1; i >= 0; i -= 1) {
    const r = reviews[i]!;
    if (r.login == null || r.login.toLowerCase() !== me) continue;
    if (r.state === 'COMMENTED' || r.state === 'PENDING') continue;
    const reviewId = r.id != null ? String(r.id) : null;
    switch (r.state) {
      case 'DISMISSED':
        return { state: 'none', reviewId: null };
      case 'APPROVED':
        return { state: reviewId != null && limnAutoApproveIds.has(reviewId) ? 'LIMN_AUTO_APPROVED' : 'APPROVED', reviewId };
      case 'CHANGES_REQUESTED':
        return {
          state: reviewId != null && limnAutoBlockIds.has(reviewId) ? 'LIMN_AUTO_CHANGES_REQUESTED' : 'CHANGES_REQUESTED',
          reviewId,
        };
      default:
        return { state: 'unreadable', reviewId: null };
    }
  }
  return { state: 'none', reviewId: null };
}

/** The reader's standing verdict alone (`ownStandingReview` with no Limn ids). */
export function ownLatestReview(reviews: readonly LiveReview[], login: string | null): OwnLatestReview {
  return ownStandingReview(reviews, login).state;
}

/** GitHub's timeline message when Limn dismisses its own automatic request for changes, naming the
 *  provider that ran the lifting review (Claude's words are the constant below). */
export function liftBlockMessage(by: AiProviderName = 'Claude'): string {
  return `${by}'s blocking findings are fixed.`;
}
export const LIFT_BLOCK_MESSAGE = liftBlockMessage('Claude');

// The lead's ceiling. A summary's first paragraph is normally far shorter; past this it is cut at the
// last sentence end that fits, never mid-sentence (GitHub allows 65,536 characters in a review body).
const LEAD_MAX_CHARS = 3_000;

/** Cut `text` to ≤ `max` characters at the last sentence end that fits; failing that, at the last space
 *  (with "…"). Text that fits is returned whole. The fold is shared (`clipAtSentence`, shared prose.ts). */
export function clipAtSentence(text: string, max: number = LEAD_MAX_CHARS): string {
  return clipAtSentenceShared(text, max);
}

/** The review body's lead: the summary's first plain paragraph (whole, unless it passes
 *  LEAD_MAX_CHARS), else a count. `by` names the provider that ran the review (default Claude — its
 *  text is unchanged). */
export function autoReviewBodyLead(summary: string | null, commentCount: number, by: string = 'Claude'): string {
  for (const raw of (summary ?? '').split('\n')) {
    const line = raw.trim();
    if (line === '' || /^([-*+]|\d+[.)])\s/.test(line) || line.startsWith('#')) continue;
    return clipAtSentence(line);
  }
  if (commentCount === 0) return `Reviewed by ${by}.`;
  return commentCount === 1 ? `One comment from ${by}.` : `${commentCount} comments from ${by}.`;
}

/** The posted body of an auto review: the lead, then the not-approved reason when there is one, then
 *  the footer (the seam appends the marker). */
export function autoReviewBody(
  summary: string | null,
  commentCount: number,
  by: AiProviderName = 'Claude',
  reason: string | null = null,
): string {
  return `${autoReviewBodyLead(summary, commentCount, by)}\n\n${withReasonLine(reason, autoPostFooter(by))}`;
}

/** The footer, led by the not-approved reason as its own line when there is one. */
export function withReasonLine(reason: string | null, footer: string): string {
  return reason ? `${safeReasonText(reason)}\n\n${footer}` : footer;
}

/**
 * Has a not-approved reason already gone to GitHub at this head (any run of the PR other than
 * `exceptIds`, full review or replies pass — a record whose `reasonPosted` is set, whatever became of
 * it: never retried)? A reason-only review goes out at most once per (PR, head).
 */
export async function reasonPostedAtHead(
  ctx: AgentContext,
  accountId: number,
  prId: number,
  headSha: string,
  exceptIds: readonly number[],
): Promise<boolean> {
  const cr = s(ctx).claudeReviews;
  const rows = (await ctx.db
    .select({ id: cr.id, autoPost: cr.autoPost })
    .from(cr)
    .where(and(eq(cr.prId, prId), eq(cr.accountId, accountId), eq(cr.headSha, headSha)))
    .execute()) as Array<{ id: number; autoPost: ClaudeAutoPostRecord | null }>;
  return rows.some((r) => !exceptIds.includes(r.id) && r.autoPost?.reasonPosted != null && r.autoPost.reasonPosted !== '');
}

// ---- I/O ----

export interface LivePr {
  headSha: string;
  state: 'open' | 'closed';
  draft: boolean;
  merged: boolean;
}

/** The pieces that touch the outside world, so a test can replace them. */
export interface AutoPostDeps {
  livePr(owner: string, name: string, prNumber: number): Promise<LivePr>;
  settle(a: { accountId: number; prId: number; log: AgentContext['log'] }): Promise<{ visible: boolean }>;
  isAutomation(accountId: number, workspaceId: number, userId: number | null): Promise<boolean>;
  accountUserId(accountId: number): Promise<number | null>;
  // The account's own GitHub login (the reviewer whose standing verdict the gate reads).
  accountLogin(accountId: number): Promise<string | null>;
  // EVERY review on the PR, LIVE from GitHub, oldest first.
  liveReviews(owner: string, name: string, prNumber: number): Promise<LiveReview[]>;
  // Dismiss ONE review (Limn's own automatic request for changes). Never throws on a refusal: GitHub's
  // words come back. Optional so an older test fake reads as "cannot dismiss".
  dismissReview?(
    accountId: number,
    owner: string,
    name: string,
    prNumber: number,
    reviewId: string,
    message: string,
  ): Promise<{ ok: true } | { ok: false; message: string }>;
  // The PR's blast-radius level through the shared resolver + the account's config (null = none
  // drawn). Optional so a test fake without it reads as unknown.
  /** The PR's blast-radius level and the resolver's reasons for it; null = the resolver drew nothing. */
  prImpact?(accountId: number, prId: number): Promise<{ level: 'high' | 'medium' | 'low'; reasons: string[] } | null>;
  // Every `limn/review-*` status line on `sha`, LIVE (the away path: does the teammate hold a line at
  // the head?). null = could not read; absent reads as null. Either way the away path holds.
  liveTeamLines?(accountId: number, owner: string, name: string, sha: string): Promise<AwayLiveLine[] | null>;
  // Now, epoch ms (tests pin it).
  nowMs?(): number;
}

export const defaultAutoPostDeps: AutoPostDeps = {
  async livePr(owner, name, prNumber) {
    const { ghRestGet } = await import('../../github/client.js');
    const p = await ghRestGet<{ head: { sha: string }; state: 'open' | 'closed'; draft?: boolean; merged?: boolean; merged_at?: string | null }>(
      `/repos/${owner}/${name}/pulls/${prNumber}`,
    );
    return { headSha: p.head.sha, state: p.state, draft: p.draft === true, merged: p.merged === true || p.merged_at != null };
  },
  async settle(a) {
    const { settlePrAfterWrite } = await import('../../sync/resync-after-write.js');
    return settlePrAfterWrite(a);
  },
  async isAutomation(accountId, workspaceId, userId) {
    const { isWorkspaceAutomationUser } = await import('../../db/queries.js');
    return isWorkspaceAutomationUser(accountId, workspaceId, userId);
  },
  async accountUserId(accountId) {
    const { getAccountUserId } = await import('../../auth/account.js');
    return getAccountUserId(accountId);
  },
  async accountLogin(accountId) {
    const { accountGithubLogin } = await import('../../db/review-threads-for-review.js');
    return accountGithubLogin(accountId);
  },
  async prImpact(accountId, prId) {
    const { getPrImpact } = await import('../../db/blast-radius-query.js');
    return getPrImpact(accountId, prId);
  },
  async liveTeamLines(accountId, owner, name, sha) {
    // ⚠ UNDER TEST the real adapter never reaches GitHub (as team-claim.ts's `login`): unreadable, so
    // the away path holds. Tests of the away path pass their own.
    if (process.env.VITEST) return null;
    const { defaultTeamClaimGithub, teamClaimContext } = await import('./team-claim.js');
    const out: AwayLiveLine[] = [];
    for (const p of ['claude', 'codex'] as const) {
      for (const l of await defaultTeamClaimGithub.listLines(accountId, owner, name, sha, teamClaimContext(p))) out.push({ login: l.login });
    }
    return out;
  },
  async liveReviews(owner, name, prNumber) {
    const { ghRestGet } = await import('../../github/client.js');
    const out: LiveReview[] = [];
    for (let page = 1; page <= 10; page += 1) {
      const rows = await ghRestGet<
        Array<{ id: number; user: { login: string } | null; state: string; body?: string | null; submitted_at?: string | null }>
      >(`/repos/${owner}/${name}/pulls/${prNumber}/reviews?per_page=100&page=${page}`);
      for (const r of rows)
        out.push({ id: r.id, login: r.user?.login ?? null, state: r.state, body: r.body ?? null, submittedAt: r.submitted_at ?? null });
      if (rows.length < 100) return out;
    }
    // More than 1,000 reviews: the latest one may be beyond what was read — never guess.
    throw new Error('Too many reviews to read.');
  },
  async dismissReview(accountId, owner, name, prNumber, reviewId, message) {
    const { getAccessToken } = await import('../../auth/account.js');
    const { dismissPrReview } = await import('../../github/mutations.js');
    const ledger = await import('../../db/limn-actions.js');
    const token = await getAccessToken(accountId);
    // Limn lifting its OWN blocking review.
    const origin = ledger.orReader(await ledger.limnOriginForPrNumber(accountId, owner, name, prNumber, 'auto'));
    const res = await dismissPrReview(token, owner, name, prNumber, Number(reviewId), message, origin);
    return res.ok ? { ok: true } : { ok: false, message: res.message };
  },
};

/**
 * The GitHub ids of Limn's own earlier AUTOMATIC REQUEST_CHANGES reviews on this PR (account-scoped):
 * every earlier run whose auto-post landed a review that was SENT as REQUEST_CHANGES. A review the
 * reader posted with the Post button is never here — that is their own judgement.
 */
export async function loadLimnAutoBlockIds(
  ctx: AgentContext,
  accountId: number,
  prId: number,
  beforeReviewId: number,
): Promise<Set<string>> {
  const cr = s(ctx).claudeReviews;
  const rows = (await ctx.db
    .select({ autoPost: cr.autoPost })
    .from(cr)
    .where(and(eq(cr.prId, prId), eq(cr.accountId, accountId), lt(cr.id, beforeReviewId)))
    .execute()) as Array<{ autoPost: ClaudeAutoPostRecord | null }>;
  const ids = new Set<string>();
  for (const r of rows) {
    const a = r.autoPost;
    if (a?.githubReviewId != null && a.verdict?.submitted === 'REQUEST_CHANGES') ids.add(String(a.githubReviewId));
  }
  return ids;
}

// The follow-up statuses that SETTLE an earlier finding. Anything else is still open or unjudged.
const SETTLED_FOLLOW_UP = new Set(['addressed', 'no_longer_applies', 'reply_accepted']);

/**
 * The earlier BLOCKERS this run's follow-up left unsettled that `autoVerdictFor` cannot see: an
 * open one is raised again as one of this run's findings (and counted there, or ignored by the
 * reader), so what is left is a blocker the run did NOT judge — 'not_checked' (over the cap, never
 * reported, carried) — or an open one with no re-raise. Returns their earlier finding ids.
 * ⚠ A run with any of these may not say "Claude's blocking findings are fixed."
 */
export function unsettledEarlierBlockers(
  review: Pick<ClaudeReview, 'findings'> & { followUp?: { items: ReadonlyArray<{ priorFindingId: number; severity: ClaudeFindingSeverity; status: string }> } | null },
): number[] {
  const reraised = new Set<number>();
  for (const f of review.findings) if (f.priorFindingId != null) reraised.add(f.priorFindingId);
  const out: number[] = [];
  for (const it of review.followUp?.items ?? []) {
    if (it.severity !== 'blocker' || SETTLED_FOLLOW_UP.has(it.status)) continue;
    if (reraised.has(it.priorFindingId)) continue;
    out.push(it.priorFindingId);
  }
  return out;
}

/**
 * The blockers of the run that SET Limn's block (the run whose `auto_post.githubReviewId` is
 * `githubReviewId`) that never reached GitHub — not posted by that run, nor by any earlier one
 * (follow-up chain or path + title). Only a POSTED finding is followed up, so nothing ever judges
 * these: while one exists, the block may not be lifted. Returns their finding ids.
 */
export async function loadUnpostedBlockersOfBlock(
  ctx: AgentContext,
  accountId: number,
  prId: number,
  githubReviewId: string,
  earlier: readonly EarlierFinding[],
): Promise<number[]> {
  const t = s(ctx);
  const cr = t.claudeReviews;
  const crf = t.claudeReviewFindings;
  const runs = (await ctx.db
    .select({ id: cr.id, autoPost: cr.autoPost })
    .from(cr)
    .where(and(eq(cr.prId, prId), eq(cr.accountId, accountId)))
    .execute()) as Array<{ id: number; autoPost: ClaudeAutoPostRecord | null }>;
  // Every run whose record carries this GitHub review: a pair's combined post is recorded on BOTH
  // halves, and either half may hold the blocker that was posted (or merged away).
  const blockRunIds = runs
    .filter((r) => r.autoPost?.githubReviewId != null && String(r.autoPost.githubReviewId) === githubReviewId)
    .map((r) => r.id);
  // No such run: the caller only passes ids `loadLimnAutoBlockIds` read, so this is a race — hold.
  if (blockRunIds.length === 0) return [-1];
  const rows = (await ctx.db
    .select({
      id: crf.id,
      path: crf.path,
      title: crf.title,
      severity: crf.severity,
      included: crf.included,
      postedAt: crf.postedAt,
      priorFindingId: crf.priorFindingId,
      storyRef: crf.storyRef,
    })
    .from(crf)
    // A pair's merged-away duplicate is never posted and never read as a finding: its kept finding
    // stands for it.
    .where(and(inArray(crf.reviewId, blockRunIds), isNull(crf.mergedInto)))
    .execute()) as Array<{
    id: number;
    path: string;
    title: string;
    severity: ClaudeFindingSeverity;
    included: boolean | null;
    postedAt: unknown;
    priorFindingId: number | null;
    storyRef: string | null;
  }>;
  const onGithub = new Map(earlier.map((e) => [e.id, e.onGithub]));
  return rows
    .filter(
      (f) =>
        f.severity === 'blocker' &&
        f.storyRef == null &&
        !isReaderIgnoredFinding(f) &&
        f.postedAt == null &&
        onGithub.get(f.id) !== true &&
        !alreadyOnGithub(f, earlier),
    )
    .map((f) => f.id);
}

/** Stamp the local review row dismissed (GitHub has accepted the dismissal; a sync reconciles anyway). */
async function stampReviewDismissed(ctx: AgentContext, prId: number, githubReviewId: string): Promise<void> {
  const rv = s(ctx).reviews;
  await ctx.db
    .update(rv)
    .set({ state: 'dismissed' })
    .where(and(eq(rv.prId, prId), eq(rv.databaseId, githubReviewId)))
    .execute();
}

/** The synced facts `autoPostEligibility` reads. null = not this account's PR. */
export async function readAutoPostPrFacts(
  ctx: AgentContext,
  deps: Pick<AutoPostDeps, 'isAutomation' | 'accountUserId'>,
  accountId: number,
  workspaceId: number,
  prId: number,
): Promise<AutoPostPrFacts | null> {
  const t = s(ctx);
  const rows = (await ctx.db
    .select({
      state: t.pullRequests.state,
      isDraft: t.pullRequests.isDraft,
      authorId: trueAuthorId(t.pullRequests),
      headSha: t.pullRequests.headSha,
    })
    .from(t.pullRequests)
    .where(and(eq(t.pullRequests.id, prId), eq(t.pullRequests.accountId, accountId)))
    .limit(1)
    .execute()) as Array<{ state: AutoPostPrFacts['state']; isDraft: boolean | null; authorId: number | null; headSha: string | null }>;
  const pr = rows[0];
  if (!pr) return null;
  const [authorIsBot, authorIsMe, me] = await Promise.all([
    deps.isAutomation(accountId, workspaceId, pr.authorId),
    prAuthorIsAccount(ctx, accountId, prId),
    deps.accountUserId(accountId),
  ]);
  let requestedOfMe = false;
  let openRequestOfMe = false;
  if (me != null) {
    const [open, history] = await Promise.all([
      ctx.db
        .select({ id: t.reviewRequests.id })
        .from(t.reviewRequests)
        .where(and(eq(t.reviewRequests.prId, prId), eq(t.reviewRequests.userId, me)))
        .limit(1)
        .execute() as Promise<unknown[]>,
      ctx.db
        .select({ id: t.reviewRequestEvents.id })
        .from(t.reviewRequestEvents)
        .where(
          and(
            eq(t.reviewRequestEvents.prId, prId),
            eq(t.reviewRequestEvents.kind, 'requested'),
            eq(t.reviewRequestEvents.reviewerUserId, me),
          ),
        )
        .limit(1)
        .execute() as Promise<unknown[]>,
    ]);
    openRequestOfMe = open.length > 0;
    requestedOfMe = openRequestOfMe || history.length > 0;
  }
  let participatedByMe = false;
  if (me != null && !authorIsMe && !requestedOfMe) {
    // A Limn finding the reader posted is stored under their `limn:` bot with the reader in
    // `limn_posted_by_user_id` (db/limn-bots.ts); it still counts as the reader taking part.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const by = (tbl: any, limnPoster: boolean) =>
      ctx.db
        .select({ id: tbl.id })
        .from(tbl)
        .where(
          and(
            eq(tbl.prId, prId),
            limnPoster ? or(eq(tbl.authorId, me), eq(tbl.limnPostedByUserId, me)) : eq(tbl.authorId, me),
          ),
        )
        .limit(1)
        .execute() as Promise<unknown[]>;
    const hits = await Promise.all([by(t.reviews, false), by(t.reviewComments, true), by(t.prComments, true)]);
    participatedByMe = hits.some((h) => h.length > 0);
  }
  // A TEAMMATE'S VERDICT OWED (db/teammate-verdict-pickup.ts): the author's own Limn review at the
  // PR's head, or a head that moved past teammates' Limn reviews with no verdict at it. Read only when
  // nothing else already makes it the reader's.
  let authorLimnAtHead = false;
  let limnMovedNoVerdict = false;
  if (!authorIsMe && !requestedOfMe && !participatedByMe && pr.authorId != null && pr.headSha) {
    const posted = (await ctx.db
      .select({ headSha: t.claudeReviews.headSha, sourceUserId: t.claudeReviews.sourceUserId })
      .from(t.claudeReviews)
      .where(
        and(
          eq(t.claudeReviews.accountId, accountId),
          eq(t.claudeReviews.prId, prId),
          eq(t.claudeReviews.kind, 'teammate'),
          isNotNull(t.claudeReviews.postedAt),
          isNotNull(t.claudeReviews.sourceUserId),
        ),
      )
      .execute()) as Array<{ headSha: string; sourceUserId: number }>;
    const others = posted.filter((r) => r.sourceUserId !== me);
    authorLimnAtHead = others.some((r) => r.headSha === pr.headSha && r.sourceUserId === pr.authorId);
    limnMovedNoVerdict =
      !authorLimnAtHead &&
      others.some((r) => r.headSha !== pr.headSha) &&
      !others.some((r) => r.headSha === pr.headSha && r.sourceUserId !== pr.authorId);
  }
  return {
    state: pr.state,
    isDraft: pr.isDraft === true,
    authorIsBot,
    authorIsMe,
    requestedOfMe,
    openRequestOfMe,
    participatedByMe,
    ...(authorLimnAtHead ? { authorLimnAtHead: true } : {}),
    ...(limnMovedNoVerdict ? { limnMovedNoVerdict: true } : {}),
  };
}

/**
 * Every earlier run's findings of this PR (account-scoped), as the dedupe reads them — plus every
 * TEAMMATE'S imported posted finding (`kind = 'teammate'`, any id: it may be imported after the run
 * started). Those ARE on GitHub, so a re-raise of one (a follow-up on the PR author's own review,
 * teammate-anchor.ts) or the same point found again is never posted a second time.
 */
export async function loadEarlierFindings(
  ctx: AgentContext,
  accountId: number,
  prId: number,
  beforeReviewId: number,
): Promise<EarlierFinding[]> {
  const t = s(ctx);
  const cr = t.claudeReviews;
  const crf = t.claudeReviewFindings;
  const runs = (await ctx.db
    .select({ id: cr.id, autoPost: cr.autoPost })
    .from(cr)
    // The reader's own earlier runs, and every teammate's imported review (already on GitHub).
    .where(
      and(
        eq(cr.prId, prId),
        eq(cr.accountId, accountId),
        or(and(lt(cr.id, beforeReviewId), ownRunsOnly(cr.kind)), eq(cr.kind, TEAMMATE_KIND)),
      ),
    )
    .orderBy(desc(cr.id))
    .execute()) as Array<{ id: number; autoPost: ClaudeAutoPostRecord | null }>;
  if (runs.length === 0) return [];
  // A run whose auto-post never settled: everything it tried may be on GitHub.
  const maybePosted = new Set<number>();
  for (const r of runs) {
    if (r.autoPost?.status === 'posting') for (const id of r.autoPost.findingIds ?? []) maybePosted.add(id);
  }
  const rows = (await ctx.db
    .select({ id: crf.id, path: crf.path, title: crf.title, priorFindingId: crf.priorFindingId, postedAt: crf.postedAt })
    .from(crf)
    .where(inArray(crf.reviewId, runs.map((r) => r.id)))
    .execute()) as Array<{ id: number; path: string; title: string; priorFindingId: number | null; postedAt: unknown }>;
  return rows.map((r) => ({
    id: r.id,
    path: r.path,
    title: r.title,
    priorFindingId: r.priorFindingId ?? null,
    onGithub: r.postedAt != null || maybePosted.has(r.id),
  }));
}

const nowIso = (): string => new Date().toISOString();
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 300);

/** Claim the run (NULL → record). false = it was already claimed. */
async function claimRun(ctx: AgentContext, reviewId: number, rec: ClaudeAutoPostRecord): Promise<boolean> {
  const cr = s(ctx).claudeReviews;
  const rows = (await ctx.db
    .update(cr)
    .set({ autoPost: rec })
    .where(and(eq(cr.id, reviewId), isNull(cr.autoPost)))
    .returning({ id: cr.id })
    .execute()) as Array<{ id: number }>;
  return rows.length > 0;
}

async function writeRecord(ctx: AgentContext, reviewId: number, rec: ClaudeAutoPostRecord): Promise<void> {
  const cr = s(ctx).claudeReviews;
  await ctx.db.update(cr).set({ autoPost: rec }).where(eq(cr.id, reviewId)).execute();
}

// `tag`: the comment rides a Claude + Codex pair's one review, so it names who raised it — "Claude",
// "Codex" or "Claude + Codex" (`findingSourceLabel`); null on an ordinary run. (Story findings are never
// auto-posted, so the lead slot is free.) `by` is the provider whose run holds the finding (its footer).
const toPostFinding = (f: ClaudeFinding, by: AiProviderName, tag: string | null = null): PostReviewFinding => ({
  id: f.id,
  path: f.path,
  line: f.line,
  side: f.side,
  anchored: f.anchored,
  fileInDiff: f.fileInDiff,
  body: resolveFindingBody(f),
  suggestion: f.suggestion,
  severity: f.severity,
  // A pair's comment names who raised it ON the ONE severity lead ("**Warning** · Codex"); a finding
  // with no label word (none posted today) falls back to its own "Raised by" line.
  severityTag: tag,
  storyLead: tag != null && limnSeverityLabel(f.severity) == null ? pairRaisedByLead(tag) : null,
  // The footer names the provider that ran the review (Claude's text unchanged).
  footer: autoPostFooter(by),
});

/** What happened, for the caller and the tests. */
export type AutoPostOutcome =
  | { kind: 'off' }
  | { kind: 'not_found' }
  | { kind: 'already_claimed' }
  | { kind: 'skipped'; reason: AutoPostSkipReason }
  | { kind: 'done'; record: ClaudeAutoPostRecord };

/**
 * Auto-post ONE succeeded auto run — or, with `pairFirstReviewId`, a CLAUDE + CODEX PAIR whose two
 * halves both succeeded: ONE GitHub review holding both runs' findings (each comment names who raised
 * it), one body naming both providers, one verdict over the union, claimed on the SECOND run's record
 * (`reviewId`) with the first marked `viaPairReviewId`. Called by the manager when an auto run (or an
 * auto pair) ends. Never throws.
 */
export async function maybeAutoPostReview(
  ctx: AgentContext,
  // `cover`: a pair whose other half failed — what its cover pass left open or unchecked, read
  // BEFORE this post (manager.ts `startPairCover`); it holds the verdict (auto-verdict.ts
  // `PairCoverHold`).
  a: { accountId: number; prId: number; reviewId: number; pairFirstReviewId?: number | null; cover?: PairCoverHold | null },
  deps: AutoPostDeps = defaultAutoPostDeps,
  resolveDeps?: AutoResolveDeps,
  stillOpenDeps?: StillOpenDeps,
): Promise<AutoPostOutcome> {
  let out: AutoPostOutcome;
  try {
    out = await autoPostReview(ctx, a, deps);
  } catch (err) {
    ctx.log.warn(`auto post review ${a.reviewId}: ${errText(err)}`);
    out = { kind: 'not_found' };
  }
  // STILL-OPEN POINTS (./still-open.ts): a run on the POSTING path says on each earlier thread it
  // holds open that it is still open (one reply per head, a resolved thread reopened once ever, a
  // serious one re-raised in a new thread). Only when the post went out, or had nothing new to post;
  // never for an ineligible PR, a moved head or a claim lost to another writer. ⚠ A caller that
  // passes its own `deps` (a test) gets no real GitHub writes here unless it passes `stillOpenDeps`.
  const soDeps = stillOpenDeps ?? (deps === defaultAutoPostDeps ? undefined : null);
  if (soDeps !== null && stillOpenAfterPost(out)) {
    try {
      const { maybePostStillOpen } = await import('./still-open.js');
      await maybePostStillOpen(ctx, a, soDeps);
    } catch (err) {
      ctx.log.warn(`still open review ${a.reviewId}: ${errText(err)}`);
    }
  }
  // A pair: each half's own follow-up judged its own provider's earlier findings, so resolve and
  // pushback run for both halves, first then second (each claims per thread, so nothing doubles).
  const runs = a.pairFirstReviewId != null ? [a.pairFirstReviewId, a.reviewId] : [a.reviewId];
  for (const reviewId of runs) {
    const one = { accountId: a.accountId, prId: a.prId, reviewId };
    // AUTO RESOLVE rides the same switch-board and runs whatever the post did (a run with nothing new
    // to post is exactly the one whose follow-up found the earlier comments fixed). Never throws.
    try {
      const { maybeAutoResolveFindings } = await import('./auto-resolve.js');
      await maybeAutoResolveFindings(ctx, one, deps, resolveDeps);
    } catch (err) {
      ctx.log.warn(`auto resolve review ${reviewId}: ${errText(err)}`);
    }
    // AUTO PUSHBACK (./auto-pushback.ts): one reply per thread, ever, where this run disagreed with a
    // person's reply on Limn's own finding. Rides the auto-post switch alone. Never throws.
    try {
      const { maybeAutoPushback } = await import('./auto-pushback.js');
      await maybeAutoPushback(ctx, one, deps, resolveDeps);
    } catch (err) {
      ctx.log.warn(`auto pushback review ${reviewId}: ${errText(err)}`);
    }
  }
  return out;
}

async function autoPostReview(
  ctx: AgentContext,
  {
    accountId,
    prId,
    reviewId,
    pairFirstReviewId,
    cover = null,
  }: { accountId: number; prId: number; reviewId: number; pairFirstReviewId?: number | null; cover?: PairCoverHold | null },
  deps: AutoPostDeps,
): Promise<AutoPostOutcome> {
  const ws = await readWorkspaceAutoPostForPr(ctx, accountId, prId);
  if (!ws) return { kind: 'off' };
  const review: ClaudeReview | null = await getClaudeReviewById(ctx, reviewId, accountId);
  if (!review || review.prId !== prId || review.status !== 'succeeded') return { kind: 'not_found' };
  // AUTO runs — or a MANUAL run the reader started with "Review and post" (`postOnFinish`, stored on
  // the row): THE PRESS IS THE CONSENT, so it needs no workspace switch and no PR scope. Every other
  // manual run keeps the Post button.
  const pressed = isPressedPost(review);
  if (review.trigger !== 'auto' && !pressed) return { kind: 'off' };
  if (!pressed && !ws.settings.enabled) {
    // "KEEP IT IN LIMN" posts nothing — but Limn's OWN earlier automatic approval is still corrected
    // (gap 7): a later auto run at a new head that does not approve withdraws it.
    await withdrawApprovalWhenKept(ctx, { accountId, prId, review, pairFirstReviewId: pairFirstReviewId ?? null, cover }, ws, deps);
    return { kind: 'off' };
  }
  if (review.autoPost != null) return { kind: 'already_claimed' };
  // THE PAIR'S FIRST HALF, when it is usable: the same PR and head, an auto run that succeeded and
  // that nothing has claimed. Otherwise this run posts alone.
  let first: ClaudeReview | null = null;
  if (pairFirstReviewId != null && pairFirstReviewId !== reviewId) {
    const f = await getClaudeReviewById(ctx, pairFirstReviewId, accountId);
    if (
      f != null &&
      f.prId === prId &&
      f.headSha === review.headSha &&
      f.status === 'succeeded' &&
      f.trigger === review.trigger &&
      isPressedPost(f) === pressed &&
      f.autoPost == null
    ) {
      first = f;
    }
  }
  const runs: ClaudeReview[] = first ? [first, review] : [review];
  const byOf = new Map<number, AiProviderName>();
  for (const r of runs) for (const f of r.findings) byOf.set(f.id, aiRunProviderName(r));
  const allFindings = runs.flatMap((r) => r.findings);
  // THE WORKSPACE'S VERDICT RULES (migration 0145): strict / relaxed for a pair, and what may stay open.
  const rules: VerdictRules = { pairStrictness: ws.pairStrictness, approveLeftovers: ws.settings.approveLeftovers };
  // The run's verdict as `autoVerdictFor` reads it: a pair's is both runs' together.
  const runVerdict0 = first ? pairVerdict(first.verdict, review.verdict, rules.pairStrictness) : review.verdict;
  // WHY NOT APPROVED, from the findings and the model(s) — only while the auto verdict is on.
  const verdictRuns: VerdictRun[] = runs.map((r) => ({ by: aiRunProviderName(r), verdict: r.verdict, summary: r.summary }));
  // EARLIER POINTS THE RUN(S) HOLD OPEN (decision D1, ./earlier-open.ts): an earlier blocker or
  // warning still open holds the verdict like a finding; the rest name themselves in the line
  // ("1 earlier point is still open.").
  const runsEarlier: EarlierOpen = await earlierOpenForRuns(ctx, prId, runs);
  // A PAIR WITH A FAILED HALF: the failed provider's warning-or-above findings its cover pass left
  // open count as earlier points; the ones it could not check hold the approval (never a request for
  // changes). Every verdict read below takes the sum; the reason names them apart ("2 earlier Codex
  // points are still open.").
  const earlierOpen: EarlierOpen = withCoverHold(runsEarlier, cover);
  // A SINGLE run's COMMENT with NOTHING open is an approve candidate (every gate below still holds
  // it); a pair's folded verdict is never promoted (auto-verdict.ts `promotedModelVerdict`).
  const runVerdict = first ? runVerdict0 : promotedModelVerdict(runVerdict0, allFindings, earlierOpen);
  const findingsReason = ws.settings.autoVerdict ? findingsNotApproved(verdictRuns, allFindings, rules, runsEarlier, cover) : null;
  // Claim the FIRST half as posted in this pair's review (compare-and-set from NULL): false ⇒ some
  // other writer has it, and its findings leave this post.
  const claimFirst = async (rec: ClaudeAutoPostRecord): Promise<boolean> =>
    first != null && (await claimRun(ctx, first.id, { ...rec, viaPairReviewId: reviewId }));

  let verdict: ClaudeAutoVerdictRecord | null = null;
  const withVerdict = (): Partial<ClaudeAutoPostRecord> => (verdict != null ? { verdict } : {});
  const skip = async (reason: AutoPostSkipReason, alreadyPostedFindingIds?: number[]): Promise<AutoPostOutcome> => {
    const rec: ClaudeAutoPostRecord = {
      status: 'skipped',
      at: nowIso(),
      reason,
      error: null,
      findingIds: [],
      postedFindingIds: [],
      githubReviewId: null,
      ...(alreadyPostedFindingIds != null ? { alreadyPostedFindingIds } : {}),
      ...withVerdict(),
    };
    if (!(await claimRun(ctx, reviewId, rec))) return { kind: 'already_claimed' };
    await claimFirst(rec);
    return { kind: 'skipped', reason };
  };

  const wanted: AutoVerdictEvent | null = ws.settings.autoVerdict
    ? autoVerdictFor(runVerdict, allFindings, rules.approveLeftovers, earlierOpen)
    : null;
  // A run that never wanted more than a COMMENT is recorded with its reason from the start (shown in
  // Limn whatever happens next).
  if (wanted != null && wanted === 'COMMENT') {
    verdict = withReason(verdictGate('COMMENT', { authorIsMe: false, ownLatest: 'none' }), findingsReason);
  }

  const facts = await readAutoPostPrFacts(ctx, deps, accountId, ws.workspaceId, prId);
  if (!facts) return { kind: 'not_found' };
  // A press posts on any open, ready PR (the scope and the bot-author rule are the switch's).
  const notEligible = pressed ? pressedPostEligibility(facts) : autoPostEligibility(facts, ws.settings.scope);
  if (notEligible) return skip(notEligible);

  // A pair's earlier findings are those before its FIRST half (the second's repeats of the first were
  // dropped when it ran, and the first's findings are not on GitHub yet).
  const earlier = await loadEarlierFindings(ctx, accountId, prId, runs[0]!.id);
  const picked = selectFindingsToPost(allFindings, ws.settings.kinds, earlier);
  const nothingReason = (): [AutoPostSkipReason, number[] | undefined] =>
    picked.alreadyPosted.length > 0 ? ['already_posted', picked.alreadyPosted.map((f) => f.id)] : ['nothing_new', undefined];
  // A reason-only review goes out at most once per (PR, head): read only when nothing else would post.
  const reasonAlreadyAtHead =
    ws.settings.autoVerdict && picked.toPost.length === 0
      ? await reasonPostedAtHead(ctx, accountId, prId, review.headSha, runs.map((r) => r.id))
      : false;
  // LIFTING LIMN'S OWN BLOCK: a run with NO blocker (whatever the auto-verdict switch says now) may
  // withdraw an earlier AUTOMATIC request for changes of Limn's that still stands. A DB pre-check
  // first, so an ordinary run costs no extra GitHub read.
  const noBlocker = autoVerdictFor(runVerdict, allFindings, rules.approveLeftovers, earlierOpen) !== 'REQUEST_CHANGES';
  // ⚠ "No blocker" from this run's OWN findings is not enough to lift: an earlier blocker the run
  // did not judge (a 'not_checked' follow-up) is still open as far as anyone knows. (A pair: either
  // half's.)
  const unjudgedBlockers = runs.flatMap((r) => unsettledEarlierBlockers(r));
  // An earlier blocker of the failed half's provider that the cover could not check is just as open.
  const uncheckedCoverBlockers = cover?.unchecked.blockers ?? 0;
  // (Read for a REQUEST_CHANGES too: the gate must tell Limn's own standing block from a person's.)
  const limnBlockIds = !facts.authorIsMe ? await loadLimnAutoBlockIds(ctx, accountId, prId, reviewId) : new Set<string>();
  const mayLift = noBlocker && unjudgedBlockers.length === 0 && uncheckedCoverBlockers === 0 && limnBlockIds.size > 0;
  // WITHDRAWING LIMN'S OWN APPROVAL (./approval-withdraw.ts): a run at a NEW head that does not
  // approve (whatever the auto-verdict switch says now) dismisses Limn's earlier AUTOMATIC approval
  // that still stands, BEFORE it posts. A DB pre-check first, so an ordinary run reads nothing more.
  const runApproves = autoVerdictFor(runVerdict, allFindings, rules.approveLeftovers, earlierOpen) === 'APPROVE';
  const limnApprovals = !facts.authorIsMe
    ? await loadLimnAutoApprovals(ctx, accountId, prId, reviewId)
    : new Map<string, LimnAutoApproval>();
  const mayWithdraw =
    !runApproves && [...limnApprovals.values()].some((x) => x.headSha !== review.headSha && x.withdrawal == null);
  // LIFTING A TEAMMATE'S LIMN BLOCK (./teammate-lift.ts; always on since 2026-11-10): the DB pre-check
  // first (the poster's consent imported, every point behind the block settled), so an ordinary run
  // costs no extra GitHub read. THE AWAY PATH needs no consent: the run wants an APPROVE and the
  // teammate's Limn has been away (checked again live, and dismissed only once the APPROVE landed).
  const nowMs = deps.nowMs?.() ?? Date.now();
  let readerLogin: string | null = null;
  let teammateCandidates: TeammateLiftCandidate[] = [];
  const awayPath = wanted === 'APPROVE';
  if (
    !facts.authorIsMe &&
    noBlocker &&
    unjudgedBlockers.length === 0 &&
    uncheckedCoverBlockers === 0
  ) {
    try {
      readerLogin = await deps.accountLogin(accountId);
      teammateCandidates = await loadTeammateLiftCandidates(ctx, {
        accountId,
        prId,
        reviewId,
        headSha: review.headSha,
        leftovers: rules.approveLeftovers,
        readerLogin,
        awayPath,
        nowMs,
      });
    } catch (err) {
      ctx.log.warn(`auto post review ${reviewId}: could not read teammates' blocks: ${errText(err)}`);
    }
  }
  const mayLiftTeammate = teammateCandidates.length > 0;
  // A COMMENT-only run with a reason still to tell GitHub goes on (to the reason-only review).
  // (Never while a review request of the reader is open: any review answers it.)
  const commentReasonToPost =
    wanted === 'COMMENT' && reasonMayPost(verdict) && !reasonAlreadyAtHead && facts.openRequestOfMe !== true;
  if (
    picked.toPost.length === 0 &&
    (wanted == null || wanted === 'COMMENT') &&
    !mayLift &&
    !mayLiftTeammate &&
    !mayWithdraw &&
    !commentReasonToPost
  ) {
    return skip(...nothingReason());
  }

  const pctx = await getReviewPostContext(ctx, reviewId, accountId);
  if (!pctx) return { kind: 'not_found' };

  // The LIVE PR: GitHub may know it merged, closed, went back to draft or moved since the sync.
  const live = await deps.livePr(pctx.owner, pctx.name, pctx.prNumber);
  if (live.merged || live.state !== 'open') return skip('not_open');
  if (live.draft) return skip('draft');

  // The verdict gate reads the reader's own reviews LIVE: a stale synced row must never let an
  // automatic APPROVE overwrite a person's REQUEST_CHANGES.
  const wantsVerdict = wanted != null && wanted !== 'COMMENT';
  // THE IMPACT GATE (APPROVE only): read before the live reviews, so a held approve costs no
  // GitHub call. A failed read is 'unknown', which is held as if high — never guessed down.
  let impact: ImpactGate | undefined;
  if (wanted === 'APPROVE' && !facts.authorIsMe) {
    impact = await readImpactGate(deps.prImpact, accountId, prId, ws.settings.approveImpact, (m) =>
      ctx.log.warn(`auto post review ${reviewId}: ${m}`),
    );
  }
  const impactHeld = impact != null && !impactAllowsApprove(impact.level, impact.allowed);
  let standing: { state: OwnLatestReview; reviewId: string | null } = { state: 'unreadable', reviewId: null };
  // A teammate block still standing LIVE, with Limn's marker and the consent in its live body.
  let teammateLifts: TeammateLiftCandidate[] = [];
  if (!facts.authorIsMe && ((wantsVerdict && !impactHeld) || mayLift || mayLiftTeammate || mayWithdraw)) {
    try {
      const [login, reviews] = await Promise.all([
        deps.accountLogin(accountId),
        deps.liveReviews(pctx.owner, pctx.name, pctx.prNumber),
      ]);
      readerLogin = login;
      standing = ownStandingReview(reviews, login, limnBlockIds, new Set(limnApprovals.keys()));
      teammateLifts = teammateCandidates.filter((c) => liveLiftCheck(reviews, c, login, nowMs) == null);
    } catch (err) {
      ctx.log.warn(`auto post review ${reviewId}: could not read the PR's reviews: ${errText(err)}`);
    }
  }
  // THE AWAY PATH, LIVE: the teammate holds no `limn/review-*` line at the head. A failed read holds it.
  if (teammateLifts.some((c) => c.why === 'away')) {
    let lines: AwayLiveLine[] | null = null;
    try {
      lines = (await deps.liveTeamLines?.(accountId, pctx.owner, pctx.name, pctx.reviewHeadSha)) ?? null;
    } catch (err) {
      ctx.log.warn(`auto post review ${reviewId}: could not read the head's Ensemble lines: ${errText(err)}`);
    }
    teammateLifts = teammateLifts.filter((c) => c.why !== 'away' || teammateLineAtHead(lines, c.login) === false);
  }
  // Limn's own block stands: every blocker behind it must be JUDGED settled before it is lifted —
  // none left unjudged in this run's follow-up, and none of the blocking run's own blockers that
  // never reached GitHub (only a posted finding is ever followed up, so nothing would judge it).
  let blockersRemain = unjudgedBlockers.length > 0 || uncheckedCoverBlockers > 0;
  if (!blockersRemain && noBlocker && standing.state === 'LIMN_AUTO_CHANGES_REQUESTED' && standing.reviewId != null) {
    try {
      blockersRemain = (await loadUnpostedBlockersOfBlock(ctx, accountId, prId, standing.reviewId, earlier)).length > 0;
    } catch (err) {
      ctx.log.warn(`auto post review ${reviewId}: could not read the blocking run's findings: ${errText(err)}`);
      blockersRemain = true;
    }
  }
  if (wanted != null && wanted !== 'COMMENT') {
    verdict = verdictGate(wanted, {
      authorIsMe: facts.authorIsMe,
      ownLatest: standing.state,
      ...(impact ? { impact } : {}),
    });
    // An APPROVE over Limn's own block is a lift too: held while a blocker behind it is unjudged.
    if (verdict.submitted === 'APPROVE' && standing.state === 'LIMN_AUTO_CHANGES_REQUESTED' && blockersRemain) {
      verdict = { ...verdict, submitted: 'COMMENT', heldReason: 'already_requested' };
    }
    verdict = withReason(verdict, findingsReason);
  }
  // The away path dismisses only under an APPROVE (its gates — impact, own review — may have held it).
  if (verdict?.submitted !== 'APPROVE') teammateLifts = teammateLifts.filter((c) => c.why !== 'away');
  // The reason this run tells GitHub (none on an approval, none with the verdict switched off, none
  // for a Limn-only gate reason — own PR, unreadable reviews, a refusal: `reasonMayPost`).
  const reasonNow = (): string | null =>
    verdict != null && verdict.submitted !== 'APPROVE' && reasonMayPost(verdict) ? (verdict.reasonText ?? null) : null;
  // NOTHING ELSE TO POST: the reason alone, as one short COMMENT review — once per (PR, head), and
  // never while a review request of the reader is open (the review would answer it).
  const reasonOnly =
    picked.toPost.length === 0 &&
    (verdict?.submitted ?? 'COMMENT') === 'COMMENT' &&
    reasonNow() != null &&
    !reasonAlreadyAtHead &&
    facts.openRequestOfMe !== true;
  // Limn's own automatic request for changes still stands, this run has no blocker and none behind
  // the block is left unjudged: lift it — superseded by the APPROVE this run sends, else dismissed.
  const liftId = noBlocker && !blockersRemain && standing.state === 'LIMN_AUTO_CHANGES_REQUESTED' ? standing.reviewId : null;
  // Limn's own automatic approval of an OLDER head still stands and this run does not approve:
  // withdraw it — unless an earlier attempt (or an old push-path record) already claimed it.
  const standingApproval =
    standing.state === 'LIMN_AUTO_APPROVED' && standing.reviewId != null ? limnApprovals.get(standing.reviewId) : undefined;
  const withdrawFrom: LimnAutoApproval | null =
    !runApproves && standingApproval != null && standingApproval.headSha !== review.headSha && standingApproval.withdrawal == null
      ? standingApproval
      : null;
  if (
    picked.toPost.length === 0 &&
    (verdict?.submitted ?? 'COMMENT') === 'COMMENT' &&
    liftId == null &&
    withdrawFrom == null &&
    !reasonOnly &&
    teammateLifts.length === 0
  ) {
    return skip(...nothingReason());
  }
  const event: AutoVerdictEvent = verdict?.submitted ?? 'COMMENT';
  // Nothing but the lift of Limn's own block to do: no review is sent at all. Lifting a TEAMMATE'S
  // block always sends the reader's own review (APPROVE when the gate allows it, else COMMENT): it
  // carries the judgements (`j=`) the teammate's Limn reads.
  const sendsReview = picked.toPost.length > 0 || event !== 'COMMENT' || reasonOnly || teammateLifts.length > 0;

  const record: ClaudeAutoPostRecord = {
    status: 'posting',
    at: nowIso(),
    reason: null,
    error: null,
    findingIds: picked.toPost.map((f) => f.id),
    postedFindingIds: [],
    githubReviewId: null,
    ...withVerdict(),
  };
  if (live.headSha !== pctx.reviewHeadSha) {
    const rec = { ...record, status: 'failed' as const, findingIds: [], error: 'The PR changed since this review.' };
    if (!(await claimRun(ctx, reviewId, rec))) return { kind: 'already_claimed' };
    await claimFirst(rec);
    return { kind: 'done', record: rec };
  }
  // The reason rides the review (its last line, or the whole body): recorded as POSSIBLY POSTED from
  // the claim on, so a restart never sends it again at this head.
  if (sendsReview && reasonNow() != null) {
    record.reasonPosted = reasonNow();
    if (reasonOnly) record.reasonOnly = true;
  }
  // ⚠ THE CLAIM, BEFORE ANY WRITE — on THIS run, then (a pair) on its first half. A first half
  // someone else claimed meanwhile keeps its findings out of this post.
  if (!(await claimRun(ctx, reviewId, record))) return { kind: 'already_claimed' };
  if (first != null && !(await claimFirst(record))) {
    const firstIds = new Set(first.findings.map((f) => f.id));
    picked.toPost = picked.toPost.filter((f) => !firstIds.has(f.id));
    record.findingIds = picked.toPost.map((f) => f.id);
    first = null;
  }
  const pairFirst: ClaudeReview | null = first;
  // WITHDRAW LIMN'S OWN APPROVAL FIRST (claimed on the approving run, then dismissed, never retried),
  // so the review below never sits under a stale approval.
  let withdrew = false;
  if (withdrawFrom != null) {
    const message = withdrawMessageForRun(blockerWarningCounts(allFindings, earlierOpen), review.headSha);
    const w = await withdrawApproval(
      ctx,
      { accountId, prId, approval: withdrawFrom, why: 'run', headSha: review.headSha, message, byReviewId: reviewId },
      (id, msg) =>
        deps.dismissReview
          ? deps.dismissReview(accountId, pctx.owner, pctx.name, pctx.prNumber, id, msg)
          : Promise.resolve({ ok: false as const, message: 'Dismissing is not available.' }),
    );
    // null = an earlier attempt (or an old push-path record) has it: nothing more to do here.
    if (w != null) {
      withdrew = w.status === 'withdrawn';
      record.withdrewApproval = {
        reviewId: withdrawFrom.githubReviewId,
        how: withdrew ? 'withdrawn' : 'withdraw_failed',
        message,
        error: w.error,
      };
    }
  }
  // The earlier Limn findings on GitHub this review judged, for the marker's `j=` (DB only, never throws).
  const judged = await loadJudgedForPost(ctx, accountId, prId, pairFirst != null ? [pairFirst, review] : [review]);
  // THE PAIR'S ONE REVIEW (pair-consolidate.ts): its summary, and who raised each kept finding. A pair
  // from before the record reads as the two summaries joined and each half's own provider.
  const consolidation = pairFirst != null ? await readPairConsolidation(ctx, pairFirst.id, prId).catch(() => null) : null;
  const tagOf = (f: ClaudeFinding): string | null => {
    if (pairFirst == null) return null;
    const src = consolidation?.sourceOf[String(f.id)];
    return src != null ? findingSourceLabel(src) : (byOf.get(f.id) ?? aiRunProviderName(review));
  };

  const posted = new Set<number>();
  const errors: string[] = [];

  // The body. With findings: the lead, the reason line, the footer. Reason only: the reason, the footer.
  // The tickets' open points ride the body just before the footer, marked as not affecting the
  // outcome (open-points.ts; docs/CLAUDE-REVIEW.md § Open points). A pair: the one merged section.
  const openPoints = pairFirst != null ? mergeOpenPoints([pairFirst.openPoints, review.openPoints]) : (review.openPoints ?? null);
  const bodyOf = (reason: string | null): string => {
    const footer = pairFirst != null ? PAIR_AUTO_POST_FOOTER : autoPostFooter(aiRunProviderName(review));
    return withOpenPointsBeforeFooter(bodyWithoutPoints(reason, footer), footer, openPoints);
  };
  const bodyWithoutPoints = (reason: string | null, footer: string): string => {
    if (reasonOnly && reason != null) return withReasonLine(reason, footer);
    if (pairFirst == null) return autoReviewBody(review.summary, picked.toPost.length, aiRunProviderName(review), reason);
    return consolidation?.how === 'pass'
      ? `${autoReviewBodyLead(consolidation.summary, picked.toPost.length, PAIR_BODY_BY)}\n\n${withReasonLine(reason, footer)}`
      : // Joined in code (or an older pair): each half's lead, named.
        pairReviewBody(
          [pairFirst, review].map((r) => {
            const mine = new Set(r.findings.map((x) => x.id));
            const n = picked.toPost.filter((f) => mine.has(f.id)).length;
            return { by: aiRunProviderName(r), text: autoReviewBodyLead(r.summary, n, aiRunProviderName(r)) };
          }),
          withReasonLine(reason, footer),
        );
  };
  // The poster's consent (always given since 2026-11-10) rides only a post whose comments hold every
  // blocker behind it.
  const liftConsent = blockersAllInPost(allFindings, picked.toPost);
  // ON THE READER'S OWN PR the verdict can only be a comment (GitHub forbids self-approval). The verdict
  // Limn would have sent rides the marker (`ov=`) so a teammate's Limn knows to give one (docs/TEAM-REVIEW.md
  // § 4, "A teammate's verdict"). Under the same switch and impact gate as off the PR (`ownPrVerdictOf`).
  let ownPrImpact: ImpactGate | null = null;
  if (facts.authorIsMe && wanted === 'APPROVE') {
    ownPrImpact = await readImpactGate(deps.prImpact, accountId, prId, ws.settings.approveImpact, (m) =>
      ctx.log.warn(`auto post review ${reviewId}: ${m}`),
    );
  }
  const ownPrVerdict = facts.authorIsMe ? ownPrVerdictOf(wanted, ownPrImpact) : null;
  const ownPrMeta = ownPrVerdict != null ? { ownPrVerdict } : {};
  const submit = (ev: AutoVerdictEvent) =>
    ctx.review.postReview({
      owner: pctx.owner,
      name: pctx.name,
      prNumber: pctx.prNumber,
      limn: { accountId, prId, origin: pressed ? 'reader_pressed' : 'auto', source: { table: 'claude_reviews', id: reviewId } },
      reviewHeadSha: pctx.reviewHeadSha,
      body: bodyOf(ev === 'APPROVE' ? null : reasonNow()),
      // COMMENT unless auto verdict is on AND its gate let the verdict through.
      verdict: ev,
      // How the review ran, in the summary marker (a teammate's Limn shows it from there).
      limnMeta:
        pairFirst != null
          ? {
              run: pressed ? 'manual' : 'auto',
              pair: true,
              runs: [pairFirst, review].map((r) => ({
                provider: aiRunProvider(r.provider, r.model),
                model: r.model || null,
                effort: r.effort ?? null,
              })),
              judged,
              liftConsent,
              ...ownPrMeta,
            }
          : { ...limnMetaForReview(review), judged, liftConsent, ...ownPrMeta },
      // Questions ride the same review: the seam anchors each inline, else falls back. In a pair each
      // comment carries its own provider's footer and names who raised it.
      includedFindings: picked.toPost.map((f) => toPostFinding(f, byOf.get(f.id) ?? aiRunProviderName(review), tagOf(f))),
      dryRun: false,
    });

  // Did the review half go wrong outright (thrown, or the head moved)? Then nothing more is written.
  let reviewFailed = false;
  let refusedBare = false;
  if (sendsReview) {
    try {
      let outcome;
      try {
        outcome = await submit(event);
      } catch (err) {
        // ⚠ THE ONE RETRY: GitHub REFUSED the verdict (a 4xx on the review POST — branch rules,
        // permissions). A refused POST created nothing (the seam posts PR-level comments only after
        // the review lands), so sending the same review once more as a COMMENT cannot double-post.
        // Never on a COMMENT, never on an ambiguous failure (5xx, network, rate limit), never twice.
        if (event === 'COMMENT' || !isVerdictRefusal(err)) throw err;
        verdict = withReason(
          { ...(verdict as ClaudeAutoVerdictRecord), submitted: 'COMMENT', heldReason: 'refused', refusedError: errText(err).slice(0, 300) },
          findingsReason,
        );
        record.verdict = verdict;
        if (picked.toPost.length > 0 && reasonNow() != null) record.reasonPosted = reasonNow();
        // A bare verdict with no comments behind it: nothing is left to post. GitHub created
        // nothing, so a lift may still go ahead.
        if (picked.toPost.length === 0) {
          refusedBare = true;
          throw err;
        }
        ctx.log.warn(`auto post review ${reviewId}: GitHub refused ${event}; posting the comments alone`);
        outcome = await submit('COMMENT');
      }
      if (outcome.headMoved) {
        reviewFailed = true;
        errors.push('The PR changed since this review.');
      } else if ('postedReviewId' in outcome) {
        // GitHub has 201'd: from here nothing may throw or retry.
        record.githubReviewId = outcome.postedReviewId;
        for (const id of outcome.inlineFindingIds) posted.add(id);
        for (const pc of outcome.prComments) posted.add(pc.findingId);
        // Each run stamps its own findings (a pair: both halves, one GitHub review).
        for (const r of pairFirst != null ? [pairFirst, review] : [review]) {
          const mine = new Set(r.findings.map((f) => f.id));
          const postedId = outcome.postedReviewId;
          await markReviewPosted(
            ctx,
            r.id,
            postedId,
            outcome.inlineFindingIds.filter((id) => mine.has(id)),
            outcome.prComments.filter((pc) => mine.has(pc.findingId)),
            { auto: true, inlineComments: (outcome.inlineComments ?? []).filter((c) => mine.has(c.findingId)) },
          ).catch((err) => ctx.log.warn(`auto post review ${r.id}: could not record the post: ${errText(err)}`));
        }
        if (picked.toPost.some((f) => !posted.has(f.id))) errors.push('Some comments could not be posted.');
      }
    } catch (err) {
      reviewFailed = !refusedBare;
      errors.push(errText(err));
    }
  }

  const landed = record.githubReviewId != null;
  // THE LIFT, inside the same claim, once: an APPROVE that landed supersedes Limn's own block on
  // GitHub; otherwise it is DISMISSED. Never retried; a refusal is recorded in GitHub's words.
  let dismissed = false;
  if (liftId != null && !reviewFailed) {
    if (landed && verdict?.submitted === 'APPROVE') {
      record.liftedBlock = { reviewId: liftId, how: 'superseded', error: null };
    } else {
      let res: { ok: true } | { ok: false; message: string };
      try {
        res = deps.dismissReview
          ? await deps.dismissReview(accountId, pctx.owner, pctx.name, pctx.prNumber, liftId, liftBlockMessage(aiRunProviderName(review)))
          : { ok: false, message: 'Dismissing is not available.' };
      } catch (err) {
        res = { ok: false, message: errText(err) };
      }
      if (res.ok) {
        dismissed = true;
        record.liftedBlock = { reviewId: liftId, how: 'dismissed', error: null };
        await stampReviewDismissed(ctx, prId, liftId).catch((err) =>
          ctx.log.warn(`auto post review ${reviewId}: could not stamp the dismissal: ${errText(err)}`),
        );
      } else {
        record.liftedBlock = { reviewId: liftId, how: 'dismiss_failed', error: res.message.slice(0, 300) };
      }
    }
  }

  // A TEAMMATE'S BLOCK, after the reader's review landed at the PR's current head: claim it on the
  // teammate's row (compare-and-set, once ever), dismiss, record what GitHub said. Never retried.
  if (teammateLifts.length > 0 && landed && !reviewFailed) {
    const lifted: NonNullable<ClaudeAutoPostRecord['liftedTeammateBlocks']> = [];
    for (const c of teammateLifts) {
      // The away path needs the APPROVE to have LANDED as one (a refused approve went out as a COMMENT).
      if (c.why === 'away' && verdict?.submitted !== 'APPROVE') continue;
      const message =
        c.why === 'away'
          ? teammateAwayLiftMessage(
              readerLogin ?? 'you',
              c.login,
              c.points,
              pctx.reviewHeadSha,
              c.lastSeenMs != null ? Math.max(0, nowMs - c.lastSeenMs) : null,
            )
          : teammateLiftMessage(readerLogin ?? 'you', c.points, pctx.reviewHeadSha);
      const base = { byReviewId: reviewId, headSha: pctx.reviewHeadSha, points: c.points, message, ...(c.why === 'away' ? { why: 'away' as const } : {}) };
      let claimed = false;
      try {
        claimed = await claimTeammateLift(ctx, accountId, c.teammateReviewId, base);
      } catch (err) {
        ctx.log.warn(`auto post review ${reviewId}: could not claim the teammate lift: ${errText(err)}`);
      }
      // Another run tried this block already: never twice.
      if (!claimed) continue;
      let res: { ok: true } | { ok: false; message: string };
      try {
        res = deps.dismissReview
          ? await deps.dismissReview(accountId, pctx.owner, pctx.name, pctx.prNumber, c.githubReviewId, message)
          : { ok: false, message: 'Dismissing is not available.' };
      } catch (err) {
        res = { ok: false, message: errText(err) };
      }
      const error = res.ok ? null : res.message.slice(0, 300);
      const status = res.ok ? ('dismissed' as const) : ('failed' as const);
      await settleTeammateLift(ctx, accountId, c.teammateReviewId, { ...base, status, at: nowIso(), error }).catch((err) =>
        ctx.log.warn(`auto post review ${reviewId}: could not record the teammate lift: ${errText(err)}`),
      );
      if (res.ok) {
        await stampReviewDismissed(ctx, prId, c.githubReviewId).catch((err) =>
          ctx.log.warn(`auto post review ${reviewId}: could not stamp the dismissal: ${errText(err)}`),
        );
      }
      lifted.push({ teammateReviewId: c.teammateReviewId, login: c.login, status, error, ...(c.why === 'away' ? { why: 'away' as const } : {}) });
    }
    if (lifted.length > 0) record.liftedTeammateBlocks = lifted;
  }

  // A run whose only write was the lift or the withdrawal: posted when it took, failed (GitHub's
  // words) when not. A withdrawal already claimed earlier left nothing to do: skipped.
  const liftOnly = !sendsReview;
  const otherWriteOk = dismissed || withdrew;
  const nothingDone = liftOnly && liftId == null && record.withdrewApproval == null && teammateLifts.length === 0;
  const final: ClaudeAutoPostRecord = {
    ...record,
    status: nothingDone
      ? 'skipped'
      : liftOnly
        ? otherWriteOk
          ? 'posted'
          : 'failed'
        : !landed
          ? 'failed'
          : errors.length > 0
            ? 'partial'
            : 'posted',
    ...(nothingDone ? { reason: nothingReason()[0] } : {}),
    at: nowIso(),
    error: liftOnly
      ? otherWriteOk || nothingDone
        ? null
        : (record.liftedBlock?.error ?? record.withdrewApproval?.error ?? null)
      : (errors[0] ?? null),
    postedFindingIds: [...posted],
  };
  await writeRecord(ctx, reviewId, final).catch((err) =>
    ctx.log.warn(`auto post review ${reviewId}: could not record the result: ${errText(err)}`),
  );
  if (pairFirst != null) {
    await writeRecord(ctx, pairFirst.id, { ...final, viaPairReviewId: reviewId }).catch((err) =>
      ctx.log.warn(`auto post review ${pairFirst.id}: could not record the result: ${errText(err)}`),
    );
  }
  if (landed || dismissed || withdrew) {
    await deps.settle({ accountId, prId, log: ctx.log }).catch(() => ({ visible: false }));
  }
  return { kind: 'done', record: final };
}

/**
 * WITHDRAWAL WITH POSTING OFF (gap 7, 2026-11-05). The workspace keeps auto reviews in Limn, so this
 * AUTO run posts nothing — yet an approval Limn itself sent automatically on an OLDER head must not
 * stay in force on GitHub once a later automatic run does not approve. The same rule as the posting
 * path (3b'): the verdict by `autoVerdictFor` (earlier points included), Limn's own approval by STORED
 * id only (never a hand approval or a Post-button one), read LIVE as the reader's standing review,
 * the PR open, not a draft and still at the reviewed head; then `withdrawApproval` — claimed on the
 * approving run's record BEFORE the dismissal, once, never retried, the same message. Then settle.
 * ⚠ AUTO runs only: a manual "Review only" run never writes (the caller returns before this).
 * Returns the withdrawal record, or null when nothing was attempted. Never throws.
 */
export async function withdrawApprovalWhenKept(
  ctx: AgentContext,
  a: { accountId: number; prId: number; review: ClaudeReview; pairFirstReviewId: number | null; cover?: PairCoverHold | null },
  ws: { pairStrictness: VerdictRules['pairStrictness']; settings: { approveLeftovers: VerdictRules['approveLeftovers'] } },
  deps: AutoPostDeps,
): Promise<ClaudeApprovalWithdrawal | null> {
  const { accountId, prId, review } = a;
  try {
    if (review.trigger !== 'auto' || review.status !== 'succeeded') return null;
    // DB pre-check first: an ordinary run (no approval of Limn's on an older head) reads nothing more.
    const approvals = await loadLimnAutoApprovals(ctx, accountId, prId, review.id);
    if (![...approvals.values()].some((x) => x.headSha !== review.headSha && x.withdrawal == null)) return null;
    // A pair: both halves at this head decide together, as on the posting path.
    let first: ClaudeReview | null = null;
    if (a.pairFirstReviewId != null && a.pairFirstReviewId !== review.id) {
      const f = await getClaudeReviewById(ctx, a.pairFirstReviewId, accountId);
      if (f != null && f.prId === prId && f.headSha === review.headSha && f.status === 'succeeded' && f.trigger === 'auto') first = f;
    }
    const runs: ClaudeReview[] = first ? [first, review] : [review];
    const allFindings = runs.flatMap((r) => r.findings);
    const rules: VerdictRules = { pairStrictness: ws.pairStrictness, approveLeftovers: ws.settings.approveLeftovers };
    const earlierOpen = withCoverHold(await earlierOpenForRuns(ctx, prId, runs), a.cover);
    const runVerdict = first
      ? pairVerdict(first.verdict, review.verdict, rules.pairStrictness)
      : promotedModelVerdict(review.verdict, allFindings, earlierOpen);
    if (autoVerdictFor(runVerdict, allFindings, rules.approveLeftovers, earlierOpen) === 'APPROVE') return null;

    const pctx = await getReviewPostContext(ctx, review.id, accountId);
    if (!pctx) return null;
    const live = await deps.livePr(pctx.owner, pctx.name, pctx.prNumber);
    if (live.merged || live.state !== 'open' || live.draft) return null;
    // A judgement of an older head says nothing about the code on GitHub now: a later run decides.
    if (live.headSha !== pctx.reviewHeadSha) return null;
    const [login, reviews] = await Promise.all([deps.accountLogin(accountId), deps.liveReviews(pctx.owner, pctx.name, pctx.prNumber)]);
    const standing = ownStandingReview(reviews, login, new Set(), new Set(approvals.keys()));
    if (standing.state !== 'LIMN_AUTO_APPROVED' || standing.reviewId == null) return null;
    const approval = approvals.get(standing.reviewId);
    if (approval == null || approval.headSha === review.headSha || approval.withdrawal != null) return null;
    const message = withdrawMessageForRun(blockerWarningCounts(allFindings, earlierOpen), review.headSha);
    const w = await withdrawApproval(
      ctx,
      { accountId, prId, approval, why: 'run', headSha: review.headSha, message, byReviewId: review.id },
      (id, msg) =>
        deps.dismissReview
          ? deps.dismissReview(accountId, pctx.owner, pctx.name, pctx.prNumber, id, msg)
          : Promise.resolve({ ok: false as const, message: 'Dismissing is not available.' }),
    );
    if (w?.status === 'withdrawn') await deps.settle({ accountId, prId, log: ctx.log }).catch(() => ({ visible: false }));
    return w;
  } catch (err) {
    ctx.log.warn(`auto review ${review.id}: could not withdraw Ensemble's approval: ${errText(err)}`);
    return null;
  }
}

/** Did this auto-post outcome go down the posting path (posted, or nothing new to post)? Pure. */
export function stillOpenAfterPost(out: AutoPostOutcome): boolean {
  if (out.kind === 'done') return out.record.status === 'posted' || out.record.status === 'partial';
  if (out.kind === 'skipped') return out.reason === 'nothing_new' || out.reason === 'already_posted';
  return false;
}

/**
 * Did GitHub turn the review POST down outright (so nothing was created)? A 4xx other than a rate
 * limit. 5xx, network errors and rate limits are ambiguous or transient — never retried.
 */
export function isVerdictRefusal(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  // ⚠ GitHub's 422 "An internal error occurred" is NOT a refusal: it has come back for a review it
  // went on to publish. Ambiguous, so never retried.
  const message = (err as { message?: unknown } | null)?.message;
  if (typeof message === 'string' && /internal error/i.test(message)) return false;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 429 && status !== 401;
}

/** How long a `posting` record holds the manual Post buttons shut (a crash must not lock them for good). */
export const AUTO_POST_LOCK_MS = 10 * 60 * 1000;

/**
 * Is auto-posting writing this run to GitHub right now? The manual Post routes answer 409 while it
 * is, so a click cannot race the automatic post onto the same lines.
 */
export async function isAutoPostingNow(ctx: AgentContext, reviewId: number, nowMs: number = Date.now()): Promise<boolean> {
  const cr = s(ctx).claudeReviews;
  const rows = (await ctx.db
    .select({ autoPost: cr.autoPost })
    .from(cr)
    .where(eq(cr.id, reviewId))
    .limit(1)
    .execute()) as Array<{ autoPost: ClaudeAutoPostRecord | null }>;
  const rec = rows[0]?.autoPost;
  return rec?.status === 'posting' && nowMs - Date.parse(rec.at) < AUTO_POST_LOCK_MS;
}
