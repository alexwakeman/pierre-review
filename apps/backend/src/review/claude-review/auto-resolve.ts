// AUTO RESOLVE — after a Claude review SUCCEEDS, close the threads of LIMN'S OWN earlier findings
// that this run's follow-up judged fixed (CORE, free, local-only like every agentic feature).
// docs/CLAUDE-REVIEW.md § Auto-posting → Auto resolve.
//
// ⚠ A DELIBERATE EXCEPTION to "no automatic resolve" (bot-triage/resolve.ts): it touches ONLY a
// thread Limn itself started — an inline finding comment posted from a Claude review, authored by
// the account's own login AND carrying the hidden `<!-- pierre:claude-review` marker
// (`isLimnPostedComment`). Never another reviewer's thread, never a person's, never a bot's.
//
// THE RULE, in order:
//   0. the run SUCCEEDED, and ONE of two paths allows it:
//      A. (the workspace's auto resolve, ALWAYS ON since 2026-11-10 — no switch) auto-posting is ON
//         for the PR's workspace; the run is an AUTO run; the PR passes
//         `autoPostEligibility` (open, not a draft, not bot-authored, in scope);
//      B. (`why: 'own_pr'`, "Resolve my Limn threads when addressed", `resolveOwnPrs`, ON by
//         default) the PR is the READER'S OWN and open — a draft too; ANY trigger (manual, "Review
//         and post", auto, a replies pass). Independent of auto-posting. Path A wins when both hold.
//      Both still touch ONLY the reader's own Limn findings (`ownOnly`): never a teammate's Limn
//      thread on the reader's PR;
//   1. each follow-up item of THIS run whose status is 'addressed', 'no_longer_applies' or
//      'reply_accepted' (a person's reply settled it — the reply posted is Claude's one-sentence
//      acknowledgement, finding-replies.ts / docs § Replies to Limn's findings), whose
//      earlier finding — or, when that one is an unposted RE-RAISE, its first inline-posted
//      ancestor along `prior_finding_id` — was POSTED INLINE and has no auto-resolve record yet;
//   2. its thread is found locally (the stored comment id, else the root comment's body + path +
//      Limn's provenance) and is still unresolved — otherwise nothing is recorded (a later run may);
//   3. THE CLAIM — compare-and-set of `claude_review_findings.auto_resolve` from NULL to
//      `status: 'resolving'` BEFORE any GitHub write: never twice, never retried;
//   4. a short reply ("Addressed in abc1234." / "No longer applies as of abc1234.") with the
//      auto-post footer (path B: "Resolved by Limn's Claude review.") + the finding marker, THEN the resolve through the same mutation the manual
//      resolve uses, then `stampThreadResolved` and the PR change signal;
//   5. the record settles `resolved` (+ `auto_resolved_at`) or `failed` with GitHub's error (a
//      permission refusal, a deleted thread…). A failure is shown, never retried.
//   THE ONE-LINE "HOW" (2026-11-09): the reply names how it was dealt with — "Addressed in abc1234:
//   <how>" — from the item's `how` (shared `judgementHowOf`), made safe like every posted reason.
//   A THREAD THE PERSON ALREADY RESOLVED (step 2's exception): an `addressed` / `no_longer_applies`
//   item with a how gets the REPLY ONLY — no resolve — and only while NO Limn reply follows the
//   person's last comment there (`limnRepliedAfterLastPerson`), so the thread says how without
//   repeat replies. Same claim, record `alreadyResolved: true`. A not-addressed judgement on such a
//   thread posts nothing here (still-open.ts leaves the reader's own resolve alone too).
//   A PR-LEVEL FINDING (posted as a PR comment: no thread; `loadPrLevelOwners`): same paths, same
//   record and claim — ONE acknowledgement PR comment linking it, then the finding comment is hidden
//   as RESOLVED (pr-level-writes.ts `closePrLevelFinding`).
//
// PATH C — ANY ENSEMBLE'S THREAD, ANY OPEN PR (2026-12-16, `why: 'team'`, the same switch,
//   "Resolve Ensemble threads when addressed", `resolveOwnPrs`): after paths A/B, every INLINE-POSTED
//   finding in the TEAM FOLD (team-view.ts: the reader's own AND imported teammates' findings) whose
//   point stands `addressed` / `no_longer_applies` (`ClaudeTeamPointState`), whose thread is still
//   unresolved and whose ROOT comment carries Ensemble's hidden marker — whoever posted it — is
//   replied to and resolved, under the reader's account. The PR is open and not bot-authored (a
//   draft too). Same claim on the finding row (`auto_resolve`, compare-and-set before any write),
//   never twice, never retried. ⚠ Never a person's or another bot's thread: the marker is required.
//   `teamResolve` below.
// ⚠ Never throws.
import { and, eq, isNull } from 'drizzle-orm';
import {
  aiRunProviderName,
  autoPostFooter,
  continuationThreadMap,
  judgementHowOf,
  stillOpenReasonText,
  type AiProviderName,
  type ClaudeFollowUpStatus,
  type ClaudeReplyAcceptKind,
  type FindingAutoResolveRecord,
} from '@pierre-review/shared';
import type { AgentContext } from '../agent-context.js';
import { readWorkspaceAutoPostForPr } from './auto-settings.js';
import { autoPostEligibility, defaultAutoPostDeps, readAutoPostPrFacts, type AutoPostDeps } from './auto-post.js';
import { getClaudeReviewById } from './persist.js';
import { findFindingThread } from './finding-thread.js';
import {
  followOwnContinuation,
  isClearReplyRefusal,
  loadPrThreads,
  loadPrLevelOwners,
  loadThreadOwners,
  type ReplyComment,
} from './finding-replies.js';
import { closePrLevelFinding } from './pr-level-writes.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const s = (ctx: AgentContext): any => ctx.schema as any;
/* eslint-enable @typescript-eslint/no-explicit-any */

const nowIso = (): string => new Date().toISOString();
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 300);
// post-review.ts FINDING_COMMENT_MARKER — the reply sits in a finding thread, so it wears the
// finding spelling (inlined: post-review.ts pulls in the GitHub client at import).
const FINDING_MARKER = '<!-- pierre:claude-review-finding v=1 -->';

export type AutoResolveOutcome = FindingAutoResolveRecord['outcome'];

/** Which follow-up statuses close a thread. */
export function resolvableStatus(status: ClaudeFollowUpStatus): AutoResolveOutcome | null {
  return status === 'addressed' || status === 'no_longer_applies' || status === 'reply_accepted' ? status : null;
}

/** "Addressed in abc1234: <how>" — the templated lead, with the one-line how when there is one. */
export function addressedLead(outcome: 'addressed' | 'no_longer_applies', headSha: string, how: string | null = null): string {
  const short = headSha.slice(0, 7);
  const text = stillOpenReasonText(how);
  const base = outcome === 'addressed' ? `Addressed in ${short}` : `No longer applies as of ${short}`;
  return text ? `${base}: ${text}` : `${base}.`;
}

/** The reply posted on the thread before it is resolved. An accepted reply gets Claude's
 *  acknowledgement (`response`) instead of the templated lead. `alreadyResolved`: the person had
 *  resolved it, so Limn only replies (the footer says so). */
export function autoResolveReplyBody(
  outcome: AutoResolveOutcome,
  headSha: string,
  response: string | null = null,
  by: AiProviderName = 'Claude',
  why: FindingAutoResolveRecord['why'] = undefined,
  how: string | null = null,
  alreadyResolved = false,
): string {
  const lead =
    outcome === 'reply_accepted' && response && response.trim()
      ? response.trim()
      : outcome === 'reply_accepted'
        ? 'Thanks, that settles it.'
        : addressedLead(outcome, headSha, how);
  // Path B is the reader's own run, not an automatic post: the footer says what Limn did.
  const footer = alreadyResolved
    ? `_Checked by Ensemble’s ${by} review._`
    : why === 'own_pr' || why === 'team'
      ? `_Resolved by Ensemble’s ${by} review._`
      : autoPostFooter(by);
  return `${lead}\n\n${footer}\n\n${FINDING_MARKER}`;
}

const LIMN_MARKER_RE = /<!--\s*pierre:claude-review/i;

/**
 * Does a Limn reply (any Limn: its hidden marker) follow the last PERSON'S comment in this thread?
 * The root is the finding itself; with no person's reply, any Limn reply after the root counts.
 * `comments` oldest first, the root first. Pure.
 */
export function limnRepliedAfterLastPerson(
  comments: ReadonlyArray<Pick<ReplyComment, 'body' | 'authorIsAutomation' | 'authorLogin'>>,
): boolean {
  let last = 0;
  comments.forEach((c, i) => {
    if (i > 0 && !c.authorIsAutomation && c.authorLogin && !LIMN_MARKER_RE.test(c.body ?? '')) last = i;
  });
  return comments.slice(last + 1).some((c) => LIMN_MARKER_RE.test(c.body ?? ''));
}

// The thread matcher is shared with the review read (`ClaudeFinding.threadId`).
export { findFindingThread, type ThreadComment, type ThreadRow } from './finding-thread.js';

/** The pieces that touch GitHub, so a test can replace them. */
export interface AutoResolveDeps {
  reply(accountId: number, threadNodeId: string, body: string): Promise<{ commentId: string | null }>;
  resolve(accountId: number, threadNodeId: string): Promise<void>;
  stamp(threadId: number, accountId: number): Promise<void>;
  notePrChanged(accountId: number, prIds: number[]): Promise<void>;
}

export const defaultAutoResolveDeps: AutoResolveDeps = {
  async reply(accountId, threadNodeId, body) {
    const [{ getAccessToken }, { addReviewThreadReply }, ledger] = await Promise.all([
      import('../../auth/account.js'),
      import('../../github/mutations.js'),
      import('../../db/limn-actions.js'),
    ]);
    const origin = ledger.orReader(await ledger.limnOriginForThread(accountId, threadNodeId, 'auto'));
    const c = await addReviewThreadReply(await getAccessToken(accountId), threadNodeId, body, origin);
    return { commentId: c.databaseId != null ? String(c.databaseId) : null };
  },
  async resolve(accountId, threadNodeId) {
    const [{ getAccessToken }, { setReviewThreadResolved }, ledger] = await Promise.all([
      import('../../auth/account.js'),
      import('../../github/mutations.js'),
      import('../../db/limn-actions.js'),
    ]);
    const origin = ledger.orReader(await ledger.limnOriginForThread(accountId, threadNodeId, 'auto'));
    await setReviewThreadResolved(await getAccessToken(accountId), threadNodeId, true, origin);
  },
  async stamp(threadId, accountId) {
    const { stampThreadResolved } = await import('../../db/queries.js');
    await stampThreadResolved(threadId, true, accountId);
  },
  async notePrChanged(accountId, prIds) {
    const { notePrChangedForPrs } = await import('../../sync/pr-settle.js');
    await notePrChangedForPrs(accountId, prIds);
  },
};

export interface AutoResolveResult {
  resolved: number[];
  failed: number[];
}

/**
 * Close Limn's own fixed threads for ONE succeeded run. Called by `maybeAutoPostReview` after it
 * posts (or skips), by `runEnded` for a manual "Review only" run, and after a replies pass.
 * Never throws.
 */
export async function maybeAutoResolveFindings(
  ctx: AgentContext,
  a: { accountId: number; prId: number; reviewId: number },
  postDeps: Pick<AutoPostDeps, 'isAutomation' | 'accountUserId' | 'accountLogin' | 'settle'> = defaultAutoPostDeps,
  deps: AutoResolveDeps = defaultAutoResolveDeps,
): Promise<AutoResolveResult | null> {
  let own: AutoResolveResult | null = null;
  try {
    own = await autoResolve(ctx, a, postDeps, deps);
  } catch (err) {
    ctx.log.warn(`auto resolve review ${a.reviewId}: ${errText(err)}`);
  }
  // PATH C: any Ensemble's thread the team fold now holds addressed (after A/B, so their records win).
  let team: AutoResolveResult | null = null;
  try {
    team = await teamResolve(ctx, a, postDeps, deps);
  } catch (err) {
    ctx.log.warn(`team auto resolve review ${a.reviewId}: ${errText(err)}`);
  }
  if (own == null && team == null) return null;
  return {
    resolved: [...(own?.resolved ?? []), ...(team?.resolved ?? [])],
    failed: [...(own?.failed ?? []), ...(team?.failed ?? [])],
  };
}

/** Is this thread's ROOT comment one an Ensemble posted (its hidden marker, any author)? Pure. */
export function rootIsEnsemble(comments: ReadonlyArray<Pick<ReplyComment, 'body' | 'createdAt'>>): boolean {
  const root = [...comments].sort((x, y) => x.createdAt - y.createdAt)[0];
  return root != null && LIMN_MARKER_RE.test(root.body ?? '');
}

/** PATH C (the header): resolve every Ensemble finding thread the team fold holds addressed. */
async function teamResolve(
  ctx: AgentContext,
  { accountId, prId, reviewId }: { accountId: number; prId: number; reviewId: number },
  postDeps: Pick<AutoPostDeps, 'isAutomation' | 'accountUserId' | 'accountLogin' | 'settle'>,
  deps: AutoResolveDeps,
): Promise<AutoResolveResult | null> {
  const ws = await readWorkspaceAutoPostForPr(ctx, accountId, prId);
  if (!ws || !ws.settings.resolveOwnPrs) return null;
  const review = await getClaudeReviewById(ctx, reviewId, accountId);
  if (!review || review.prId !== prId || review.status !== 'succeeded') return null;
  const facts = await readAutoPostPrFacts(ctx, postDeps, accountId, ws.workspaceId, prId);
  if (!facts || facts.state !== 'open' || facts.authorIsBot) return null;

  const [{ tabThreadView }, { listTeammateReviews }, { loadTeamReviewView }, { getLatestClaudeReview }] = await Promise.all([
    import('./thread-judgements.js'),
    import('../../db/teammate-reviews.js'),
    import('./team-view.js'),
    import('./persist.js'),
  ]);
  const latest = await getLatestClaudeReview(ctx, prId, accountId);
  const [threadView, teammates] = await Promise.all([
    tabThreadView(ctx, accountId, prId),
    listTeammateReviews(ctx.db, accountId, prId),
  ]);
  const view = await loadTeamReviewView(ctx.db, accountId, prId, latest, teammates, threadView.team);
  const points = (view.allFindings ?? []).filter(
    (p) =>
      p.posted &&
      p.threadId != null &&
      p.postedCommentKind !== 'pr_comment' &&
      (p.state.kind === 'addressed' || p.state.kind === 'no_longer_applies'),
  );
  if (points.length === 0) return null;

  const t = s(ctx);
  const crf = t.claudeReviewFindings;
  const { threads, comments } = await loadPrThreads(ctx, prId);
  const byThread = new Map(threads.map((th) => [th.id, th]));
  const result: AutoResolveResult = { resolved: [], failed: [] };
  let wroteAny = false;
  for (const p of points) {
    const thread = byThread.get(p.threadId!);
    if (!thread || thread.isResolved) continue;
    const own = comments.filter((c) => c.threadId === thread.id);
    if (!rootIsEnsemble(own)) continue;
    // This run's own word on the point, when it has one: an accepted reply says so in its words.
    const item = review.followUp?.items.find((it) => it.priorFindingId === p.findingId);
    const outcome: AutoResolveOutcome =
      item?.status === 'reply_accepted' ? 'reply_accepted' : (p.state.kind as 'addressed' | 'no_longer_applies');
    const rec: FindingAutoResolveRecord = {
      status: 'resolving',
      at: nowIso(),
      outcome,
      byReviewId: reviewId,
      headSha: review.headSha,
      replyCommentId: null,
      error: null,
      why: 'team',
    };
    // ⚠ THE CLAIM, BEFORE ANY WRITE (a finding A/B already settled is never touched again).
    const claimed = (await ctx.db
      .update(crf)
      .set({ autoResolve: rec })
      .where(and(eq(crf.id, p.findingId), isNull(crf.autoResolve)))
      .returning({ id: crf.id })
      .execute()) as Array<{ id: number }>;
    if (claimed.length === 0) continue;
    let final: FindingAutoResolveRecord = rec;
    let resolvedAt: Date | null = null;
    try {
      const { commentId } = await deps.reply(
        accountId,
        thread.githubNodeId,
        autoResolveReplyBody(outcome, review.headSha, item?.response ?? null, aiRunProviderName(review), 'team', item?.how ?? null),
      );
      wroteAny = true;
      final = { ...final, replyCommentId: commentId };
      try {
        await deps.resolve(accountId, thread.githubNodeId);
        resolvedAt = new Date();
        final = { ...final, status: 'resolved', at: nowIso() };
        await deps.stamp(thread.id, accountId).catch((err) =>
          ctx.log.warn(`team auto resolve finding ${p.findingId}: could not stamp the thread: ${errText(err)}`),
        );
      } catch (err) {
        final = { ...final, status: 'failed', at: nowIso(), error: errText(err) };
      }
    } catch (err) {
      final = { ...final, status: 'failed', at: nowIso(), error: errText(err), refused: isClearReplyRefusal(err) };
    }
    (final.status === 'resolved' ? result.resolved : result.failed).push(p.findingId);
    await ctx.db
      .update(crf)
      .set({ autoResolve: final, ...(resolvedAt ? { autoResolvedAt: resolvedAt } : {}) })
      .where(eq(crf.id, p.findingId))
      .execute()
      .catch((err: unknown) => ctx.log.warn(`team auto resolve finding ${p.findingId}: could not record the result: ${errText(err)}`));
  }
  if (wroteAny) {
    await deps.notePrChanged(accountId, [prId]).catch(() => {});
    await postDeps.settle({ accountId, prId, log: ctx.log }).catch(() => ({ visible: false }));
  }
  return result.resolved.length + result.failed.length > 0 ? result : null;
}

async function autoResolve(
  ctx: AgentContext,
  { accountId, prId, reviewId }: { accountId: number; prId: number; reviewId: number },
  postDeps: Pick<AutoPostDeps, 'isAutomation' | 'accountUserId' | 'accountLogin' | 'settle'>,
  deps: AutoResolveDeps,
): Promise<AutoResolveResult | null> {
  const ws = await readWorkspaceAutoPostForPr(ctx, accountId, prId);
  if (!ws) return null;
  const review = await getClaudeReviewById(ctx, reviewId, accountId);
  if (!review || review.prId !== prId || review.status !== 'succeeded') return null;
  // Path A (the workspace's auto resolve) or path B (the reader's own PR); B needs the PR facts.
  const autoPath = ws.settings.enabled && review.trigger === 'auto';
  if (!autoPath && !ws.settings.resolveOwnPrs) return null;
  type Wanted = { outcome: AutoResolveOutcome; acceptKind: ClaudeReplyAcceptKind | null; response: string | null; how: string | null };
  const wanted = new Map<number, Wanted>();
  for (const it of review.followUp?.items ?? []) {
    const outcome = resolvableStatus(it.status);
    if (!outcome) continue;
    // An accepted reply is answered with its acknowledgement; with none there is nothing to say.
    if (outcome === 'reply_accepted' && !(it.response ?? '').trim()) continue;
    wanted.set(it.priorFindingId, {
      outcome,
      acceptKind: it.acceptKind ?? null,
      response: it.response ?? null,
      how: outcome === 'reply_accepted' ? null : judgementHowOf(it),
    });
  }
  if (wanted.size === 0) return null;

  const facts = await readAutoPostPrFacts(ctx, postDeps, accountId, ws.workspaceId, prId);
  if (!facts) return null;
  let why: FindingAutoResolveRecord['why'];
  if (autoPath && autoPostEligibility(facts, ws.settings.scope) == null) why = undefined;
  else if (ws.settings.resolveOwnPrs && facts.authorIsMe && !facts.authorIsBot && facts.state === 'open') why = 'own_pr';
  else return null;

  // The earlier findings, owned by this account and this PR (the follow-up ids are soft refs).
  // ⚠ A follow-up names the LATEST raise of an issue, and a re-raise over an already-posted
  // comment is never posted itself (the dedupe), so the thread on GitHub belongs to an ANCESTOR:
  // `loadThreadOwners` walks `prior_finding_id` back to the first inline-posted one.
  const owners = await loadThreadOwners(ctx, accountId, prId, [...wanted.keys()], { ownOnly: true });
  const target = new Map<number, Wanted>(); // owner id → what to do (first wins)
  for (const [wantedId, want] of wanted) {
    const row = owners.get(wantedId);
    if (row && !target.has(row.id)) target.set(row.id, want);
  }
  const byId = new Map([...owners.values()].map((r) => [r.id, r]));
  const candidates = [...target.keys()]
    .map((id) => byId.get(id)!)
    .filter((f) => f.autoResolve == null);

  const result: AutoResolveResult = { resolved: [], failed: [] };
  let wroteAny = false;

  // A PR-LEVEL finding (posted as a PR comment, no thread): ONE acknowledgement linking it, then the
  // finding comment is hidden as RESOLVED (pr-level-writes.ts). Same switches, same record, same claim.
  const prLevel = await loadPrLevelOwners(
    ctx,
    accountId,
    prId,
    [...wanted.keys()].filter((id) => !owners.has(id)),
    { ownOnly: true },
  );
  const prLevelDone = new Set<number>();
  for (const [wantedId, owner] of prLevel) {
    if (prLevelDone.has(owner.id) || owner.autoResolve != null) continue;
    prLevelDone.add(owner.id);
    const want = wanted.get(wantedId)!;
    const lead =
      want.outcome === 'reply_accepted'
        ? (want.response ?? '').trim() || 'Thanks, that settles it.'
        : addressedLead(want.outcome, review.headSha, want.how);
    const footer = why === 'own_pr' ? `_Resolved by Ensemble’s ${aiRunProviderName(review)} review._` : autoPostFooter(aiRunProviderName(review));
    const r = await closePrLevelFinding(
      ctx,
      {
        accountId,
        prId,
        reviewId,
        owner,
        footer,
        how: 'auto',
        lead,
        outcome: want.outcome,
        acceptKind: want.acceptKind,
        headSha: review.headSha,
        ...(why ? { why } : {}),
      },
    );
    if (r.kind !== 'done') continue;
    wroteAny = wroteAny || r.commentId != null || r.status === 'resolved';
    (r.status === 'resolved' ? result.resolved : result.failed).push(owner.id);
  }
  if (candidates.length === 0) {
    if (wroteAny) {
      await deps.notePrChanged(accountId, [prId]).catch(() => {});
      await postDeps.settle({ accountId, prId, log: ctx.log }).catch(() => ({ visible: false }));
    }
    return prLevelDone.size > 0 ? result : null;
  }

  const t = s(ctx);
  const crf = t.claudeReviewFindings;
  const { threads, comments } = await loadPrThreads(ctx, prId);
  const accountLogin = await postDeps.accountLogin(accountId);

  const taken = new Set<number>();
  for (const f of candidates) {
    const found = findFindingThread(f, threads, comments, accountLogin, taken);
    // A point continued in a new thread (still-open.ts) is resolved THERE (the reader's own only).
    const thread = found ? followOwnContinuation(found, threads, comments, continuationThreadMap(comments), accountLogin) : null;
    if (!thread) continue;
    const want = target.get(f.id)!;
    const outcome = want.outcome;
    // The person already resolved it: say how, once, only when no Limn reply follows their last word.
    const alreadyResolved = thread.isResolved;
    if (
      alreadyResolved &&
      (outcome === 'reply_accepted' ||
        want.how == null ||
        limnRepliedAfterLastPerson(comments.filter((c) => c.threadId === thread.id)))
    ) {
      continue;
    }
    taken.add(thread.id);
    const rec: FindingAutoResolveRecord = {
      status: 'resolving',
      at: nowIso(),
      outcome,
      ...(outcome === 'reply_accepted' ? { acceptKind: want.acceptKind } : {}),
      byReviewId: reviewId,
      headSha: review.headSha,
      replyCommentId: null,
      error: null,
      ...(why ? { why } : {}),
      ...(alreadyResolved ? { alreadyResolved: true } : {}),
    };
    // ⚠ THE CLAIM, BEFORE ANY WRITE.
    const claimed = (await ctx.db
      .update(crf)
      .set({ autoResolve: rec })
      .where(and(eq(crf.id, f.id), isNull(crf.autoResolve)))
      .returning({ id: crf.id })
      .execute()) as Array<{ id: number }>;
    if (claimed.length === 0) continue;

    let final: FindingAutoResolveRecord = rec;
    let resolvedAt: Date | null = null;
    try {
      const { commentId } = await deps.reply(
        accountId,
        thread.githubNodeId,
        autoResolveReplyBody(outcome, review.headSha, want.response, aiRunProviderName(review), why, want.how, alreadyResolved),
      );
      wroteAny = true;
      final = { ...final, replyCommentId: commentId };
      if (alreadyResolved) {
        // Nothing to resolve: the reply was the whole write.
        final = { ...final, status: 'resolved', at: nowIso() };
      } else {
        try {
          await deps.resolve(accountId, thread.githubNodeId);
          resolvedAt = new Date();
          final = { ...final, status: 'resolved', at: nowIso() };
          await deps.stamp(thread.id, accountId).catch((err) =>
            ctx.log.warn(`auto resolve finding ${f.id}: could not stamp the thread: ${errText(err)}`),
          );
        } catch (err) {
          final = { ...final, status: 'failed', at: nowIso(), error: errText(err) };
        }
      }
    } catch (err) {
      // No reply id: whether one landed depends on how GitHub failed (`refused` = clearly not).
      final = { ...final, status: 'failed', at: nowIso(), error: errText(err), refused: isClearReplyRefusal(err) };
    }
    (final.status === 'resolved' ? result.resolved : result.failed).push(f.id);
    await ctx.db
      .update(crf)
      .set({ autoResolve: final, ...(resolvedAt ? { autoResolvedAt: resolvedAt } : {}) })
      .where(eq(crf.id, f.id))
      .execute()
      .catch((err: unknown) => ctx.log.warn(`auto resolve finding ${f.id}: could not record the result: ${errText(err)}`));
  }
  if (wroteAny) {
    await deps.notePrChanged(accountId, [prId]).catch(() => {});
    await postDeps.settle({ accountId, prId, log: ctx.log }).catch(() => ({ visible: false }));
  }
  return result;
}
