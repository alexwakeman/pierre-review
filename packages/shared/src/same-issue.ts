// "SAME ISSUE" LINKS (docs/CLAUDE-REVIEW.md § Same issue; docs/FRONTEND.md § The AI Review tab → Same
// issue). Two review items describe the same defect ONLY when:
//   (a) the code already holds their identity — a finding and the thread it was posted as, an earlier
//       finding and the finding that raises it again, a point merged across people (the team fold),
//       an earlier finding and the thread its comment started; or
//   (b) the reviewer said so in a stored run — a finding's or a thread judgement's `sameIssue`, the
//       refs it named (R2, P1) resolved by the SERVER to stable keys of items of that same run, every
//       unknown ref dropped (review/claude-review/same-issue.ts).
// NOTHING HERE COMPARES TEXT. A run stored before the field has no `sameIssue` and links nothing it
// did not already hold by identity.
//
// Keys are the queue's / fix picker's: 'finding:<id>', 'thread:<review_threads.id>', 'ci:<id>',
// 'sonar:<key>', 'story:<i>:<ref>'.
import type { ClaudeFinding, ClaudeFollowUpItem, ClaudeThreadAssessment } from './types.js';

/** The most items one finding or thread judgement may name as the same issue (the server caps it). */
export const SAME_ISSUE_MAX = 8;

/** One link: two keys that describe the same defect. */
export type SameIssueEdge = readonly [string, string];

const findingKey = (id: number): string => `finding:${id}`;
const threadKey = (id: number): string => `thread:${id}`;

/** A stored `sameIssue` list as keys: only 'finding:<n>' / 'thread:<n>' strings survive (older rows: none). */
export function sameIssueKeysOf(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const k of v) {
    if (typeof k !== 'string' || !/^(finding|thread):\d+$/.test(k) || out.includes(k)) continue;
    out.push(k);
    if (out.length >= SAME_ISSUE_MAX) break;
  }
  return out;
}

/**
 * Every link a stored review run holds: identity links (a finding → the thread it was posted as and
 * the earlier finding it raises again; an earlier finding → the thread its comment started, the finding
 * that owns that thread and this run's re-raise) and the reviewer's own (`sameIssue` on a finding or
 * a thread judgement). `threads`: the judgements shown (a later Check threads run's), else the run's.
 */
export function reviewSameIssueEdges(
  review: {
    findings?: ReadonlyArray<Pick<ClaudeFinding, 'id' | 'threadId' | 'priorFindingId' | 'sameIssue'>> | null;
    followUp?: { items: ReadonlyArray<Pick<ClaudeFollowUpItem, 'priorFindingId' | 'threadId' | 'threadFindingId' | 'reraisedFindingId'>> } | null;
    threadAssessments?: ReadonlyArray<Pick<ClaudeThreadAssessment, 'threadId' | 'sameIssue'>> | null;
  },
  threads?: ReadonlyArray<Pick<ClaudeThreadAssessment, 'threadId' | 'sameIssue'>> | null,
): SameIssueEdge[] {
  const out: SameIssueEdge[] = [];
  for (const f of review.findings ?? []) {
    const k = findingKey(f.id);
    if (f.threadId != null) out.push([k, threadKey(f.threadId)]);
    if (f.priorFindingId != null) out.push([k, findingKey(f.priorFindingId)]);
    for (const o of sameIssueKeysOf(f.sameIssue)) out.push([k, o]);
  }
  for (const it of review.followUp?.items ?? []) {
    const k = findingKey(it.priorFindingId);
    if (it.threadId != null) out.push([k, threadKey(it.threadId)]);
    if (it.threadFindingId != null) out.push([k, findingKey(it.threadFindingId)]);
    if (it.reraisedFindingId != null) out.push([k, findingKey(it.reraisedFindingId)]);
  }
  for (const t of threads ?? review.threadAssessments ?? []) {
    const k = threadKey(t.threadId);
    for (const o of sameIssueKeysOf(t.sameIssue)) out.push([k, o]);
  }
  return out;
}

/** A team point's identity links: every finding merged into it, and its thread. */
export function pointSameIssueEdges(p: { findingId: number; threadId: number | null; alsoRaisedBy: ReadonlyArray<{ findingId: number }> }): SameIssueEdge[] {
  const k = findingKey(p.findingId);
  return [
    ...p.alsoRaisedBy.map((o) => [k, findingKey(o.findingId)] as const),
    ...(p.threadId != null ? [[k, threadKey(p.threadId)] as const] : []),
  ];
}

/**
 * THE CLOSURE: the given ids, linked transitively through `edges` (a key no item carries still joins
 * the items on both sides of it — "both are the same issue as thread 5"), as sets. Each set keeps the
 * input order; the sets are in the order of their first member. An id with no link is a set of one.
 */
export function sameIssueSets(ids: readonly string[], edges: Iterable<SameIssueEdge>): string[][] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    // Path compression.
    let c = x;
    while (c !== r) {
      const n = parent.get(c)!;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  const add = (x: string): void => {
    if (!parent.has(x)) parent.set(x, x);
  };
  for (const id of ids) add(id);
  for (const [a, b] of edges) {
    if (a === b) continue;
    add(a);
    add(b);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  }
  const byRoot = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const r = find(id);
    const list = byRoot.get(r) ?? [];
    list.push(id);
    byRoot.set(r, list);
  }
  return [...byRoot.values()];
}
