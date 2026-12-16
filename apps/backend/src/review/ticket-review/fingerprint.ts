import { createHash } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import type {
  ClaudeReviewTicket,
  TicketAssessment,
  TicketReviewPrState,
  TicketReviewStaleReason,
  TicketReviewState,
} from '@pierre-review/shared';
import { criterionCounts } from '@pierre-review/shared';
import type { AgentContext } from '../agent-context.js';

// "IS THIS TICKET REVIEW STILL TRUE?" — answered by the SERVER, never the model.
//
// A run stores the FINGERPRINT of what it judged: the story's hash and every member PR's
// (id, head, state). The live fingerprint is rebuilt the same way from the synced `pull_requests`
// rows and the plugin's current membership; a difference means the run no longer describes the
// ticket, and the auto sweeper re-runs it.
//
// ⚠ CODE OUTSIDE THE TICKET IS NOT AN INPUT (outside.ts): the other repositories' default-branch tips and
// the unlinked same-branch PRs a run read are CONTEXT. None of their SHAs enters the fingerprint, so a push
// to some repository's main never re-runs (and re-bills) every story check; a verdict that leans on that
// code ("Already in acme/api") can therefore be slightly out of date until the ticket's next run.
// ⚠ THE SWITCH IS AN INPUT: the workspace's "Story checks read every repository" OFF appends one part
// ('outside:off'). ON adds NOTHING, so every run from before the switch existed (which read no outside
// code either way) keeps its fingerprint — no mass re-run, no TICKET_REVIEW_VERSION bump — while turning
// the switch off, or back on after a run made while off, makes the latest run stale (no reason named).
//
// ⚠ PURE AND CLOCK-FREE. Nothing derived from `Date.now()` may enter it, or a ticket nobody touched
// would re-run (and re-bill) on a timer. Bump TICKET_REVIEW_VERSION when what a run produces for the
// same inputs changes (the prompt's rules, the reconcile) — every stored run then reads stale once.
//   2 (2026-12): criteria are always derived from the WHOLE ticket (title, description, criteria section),
//     each requirement once; only an empty ticket has none.

export const TICKET_REVIEW_VERSION = 2;

export interface FingerprintMember {
  prId: number;
  // '' when the PR has no synced head yet.
  headSha: string;
  state: TicketReviewPrState;
}

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

/** sha256(title | description | acceptance criteria) — the story's identity for currency. */
export function ticketHash(
  t: Pick<ClaudeReviewTicket, 'title' | 'description' | 'acceptanceCriteria'>,
): string {
  return sha256([t.title ?? '', t.description ?? '', t.acceptanceCriteria ?? ''].join('\u0000'));
}

/** sha256(version | ticketHash | sorted "prId:headSha:state" [| 'outside:off']). Member order does not
 *  matter. `outsideOff`: the run's workspace has "Story checks read every repository" OFF (see the header). */
export function fingerprint(hash: string, members: readonly FingerprintMember[], opts: { outsideOff?: boolean } = {}): string {
  const parts = members
    .map((m) => `${m.prId}:${m.headSha}:${m.state}`)
    .sort();
  return sha256([`v${TICKET_REVIEW_VERSION}`, hash, ...parts, ...(opts.outsideOff === true ? ['outside:off'] : [])].join('\n'));
}

/** A PR's member state: open, merged, or null (closed without merging — never a member). */
export function memberStateOf(state: string): TicketReviewPrState | null {
  return state === 'open' ? 'open' : state === 'merged' ? 'merged' : null;
}

export interface LiveMember extends FingerprintMember {
  repoId: number;
  number: number;
  title: string;
  // The synced last-activity time. Orders which card-less members a run reads as diffs
  // (cards.ts `partitionMembers`); ⚠ never part of the fingerprint.
  updatedAt: Date | null;
}

/**
 * The live member rows for a candidate PR set, read from `pull_requests` (this account only).
 * Closed-but-unmerged PRs and ids that are not this account's are dropped. Sorted by prId.
 */
export async function readLiveMembers(
  ctx: AgentContext,
  accountId: number,
  prIds: readonly number[],
): Promise<LiveMember[]> {
  const ids = [...new Set(prIds)];
  if (ids.length === 0) return [];
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const pr = (ctx.schema as any).pullRequests;
  const rows = (await ctx.db
    .select({
      id: pr.id,
      repoId: pr.repoId,
      number: pr.number,
      title: pr.title,
      headSha: pr.headSha,
      state: pr.state,
      updatedAt: pr.updatedAt,
    })
    .from(pr)
    .where(and(eq(pr.accountId, accountId), inArray(pr.id, ids)))
    .execute()) as Array<{
    id: number;
    repoId: number;
    number: number;
    title: string;
    headSha: string | null;
    state: string;
    updatedAt: Date | number | null;
  }>;
  const out: LiveMember[] = [];
  for (const r of rows) {
    const state = memberStateOf(r.state);
    if (state == null) continue;
    out.push({
      prId: r.id,
      repoId: r.repoId,
      number: r.number,
      title: r.title,
      headSha: r.headSha ?? '',
      state,
      updatedAt: r.updatedAt == null ? null : r.updatedAt instanceof Date ? r.updatedAt : new Date(r.updatedAt),
    });
  }
  return out.sort((a, b) => a.prId - b.prId);
}

/** The live fingerprint of a ticket whose current story hash and member PR ids are known. */
export async function liveFingerprint(
  ctx: AgentContext,
  accountId: number,
  hash: string,
  prIds: readonly number[],
): Promise<{ fingerprint: string; members: LiveMember[] }> {
  const members = await readLiveMembers(ctx, accountId, prIds);
  return { fingerprint: fingerprint(hash, members), members };
}

/** What moved between a run's stored inputs and the live ones, in TicketReviewStaleReason order. */
export function staleReasons(
  stored: { ticketHash: string | null; members: readonly FingerprintMember[] },
  live: { ticketHash: string; members: readonly FingerprintMember[] },
): { reasons: TicketReviewStaleReason[]; changedPrIds: number[] } {
  const reasons = new Set<TicketReviewStaleReason>();
  const changed = new Set<number>();
  if (stored.ticketHash !== live.ticketHash) reasons.add('story_edited');
  const before = new Map(stored.members.map((m) => [m.prId, m]));
  const now = new Map(live.members.map((m) => [m.prId, m]));
  for (const [id, m] of now) {
    const was = before.get(id);
    if (was == null) {
      reasons.add('pr_added');
      changed.add(id);
    } else if (was.headSha !== m.headSha) {
      reasons.add('pr_pushed');
      changed.add(id);
    } else if (was.state !== m.state) {
      reasons.add('pr_merged');
      changed.add(id);
    }
  }
  for (const id of before.keys()) {
    if (!now.has(id)) {
      reasons.add('pr_left');
      changed.add(id);
    }
  }
  const order: TicketReviewStaleReason[] = ['story_edited', 'pr_added', 'pr_left', 'pr_pushed', 'pr_merged'];
  return {
    reasons: order.filter((r) => reasons.has(r)),
    changedPrIds: [...changed].sort((a, b) => a - b),
  };
}

/** Criteria counts of one stored assessment. */
export function criteriaCounts(a: TicketAssessment | null): TicketReviewState['counts'] {
  if (a == null) return null;
  // The shared count (`criterionCounts`): outside-code criteria are done but counted apart.
  const c = criterionCounts(a.criteria);
  return {
    met: c.met,
    // Of `met`: only code outside the ticket delivers it (named apart, still met).
    metOutsideTicket: c.metOutsideTicket,
    metOutsideCode: c.metOutsideCode,
    partlyMet: c.partlyMet,
    notMet: c.notMet,
    unclear: c.unclear,
    notChecked: c.notChecked,
    total: c.total,
  };
}

/**
 * One ticket's currency, from its latest SUCCEEDED run (if any), its in-flight run (if any) and the
 * live inputs (null = not knowable now — no plugin answer: the latest run is then reported as
 * current, since nothing shows it moved).
 */
export function deriveTicketReviewState(args: {
  ident: string;
  latest: {
    id: number;
    fingerprint: string | null;
    ticketHash: string | null;
    alignment: TicketReviewState['alignment'];
    assessment: TicketAssessment | null;
    completedAt: Date | null;
    members: readonly FingerprintMember[];
  } | null;
  runningRunId: number | null;
  // `outsideOff`: the latest run's workspace has "Story checks read every repository" off now.
  live: { ticketHash: string; members: readonly FingerprintMember[]; outsideOff?: boolean } | null;
  // A person commented since the latest run AND it still has a criterion not done
  // (tracker/comments.ts `newCommentsMakeStale`). Never part of the fingerprint.
  newCommentsStale?: boolean;
}): TicketReviewState {
  const { ident, latest, runningRunId, live } = args;
  const base: TicketReviewState = {
    ident,
    status: 'none',
    staleBecause: [],
    changedPrIds: [],
    latestRunId: latest?.id ?? null,
    runningRunId,
    alignment: latest?.alignment ?? null,
    counts: criteriaCounts(latest?.assessment ?? null),
    memberCount: latest?.members.length ?? 0,
    checkedAt: latest?.completedAt ? latest.completedAt.toISOString() : null,
  };
  // A run stored before it was prepared has no fingerprint and can never be current. A moved
  // fingerprint with no listed reason is a TICKET_REVIEW_VERSION bump: stale, nothing to name.
  let moved = latest != null && latest.fingerprint == null;
  if (latest != null && latest.fingerprint != null && live != null) {
    moved = fingerprint(live.ticketHash, live.members, { outsideOff: live.outsideOff === true }) !== latest.fingerprint;
    if (moved) {
      const { reasons, changedPrIds } = staleReasons(latest, live);
      base.staleBecause = reasons;
      base.changedPrIds = changedPrIds;
    }
  }
  if (latest != null && args.newCommentsStale === true) {
    moved = true;
    base.staleBecause = [...base.staleBecause, 'new_comments'];
  }
  if (runningRunId != null) base.status = 'running';
  else if (latest == null) base.status = 'none';
  else base.status = moved ? 'stale' : 'current';
  return base;
}
