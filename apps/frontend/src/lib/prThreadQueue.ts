// THE PR'S THREADS AS REVIEW-QUEUE ROWS (2026-12-15; docs/FRONTEND.md § The Review tab → Threads). The
// Threads tab is gone: every synced review thread on the PR is a row of the Review tab's list, its open item
// the full thread card (reply, resolve, "Show in context"). The rows come from the SYNCED threads
// (`PrDetail.threads`, live and complete, resolved ones included) — never from a review run, so a PR with no
// review, a thread opened after the last run, and a reader with AI off all see every thread. An AI judgement
// (the review's, or a later Check threads run's) is laid on top where one exists.
//
// THE GROUP (lib/reviewQueue.ts names the groups; this decides a synced thread's):
//   resolved on GitHub                → Done
//   judged by the AI                  → the judgement's group (`threadGroup`: to fix, minor, or done when
//                                       it found the thread addressed)
//   not judged, a PERSON's thread     → To fix (a teammate's request is never buried under Minor)
//   not judged, a BOT's thread        → by the worst ML severity of its comments: critical or major → To
//                                       fix; minor, nit or no label → Minor
// The fuzzy `likely_addressed` heuristic never moves a thread to Done; it is a mark ("Likely addressed").
//
// A thread that IS the posted copy of an AI finding shown as a row (the finding's `threadId`) is not a row of
// its own: the finding's open item shows the thread under it. `alsoIds` lets a link to the thread select the
// finding's row.
import type { ClaudeReviewResponse, ClaudeThreadAssessment, MlSeverity, ThreadDetail } from '@pierre-review/shared';
import { openAiReviewCount } from './teamReview.js';
import { threadGroup, threadMark, type QueueGroup, type QueueItem, type QueueMark, doneButOpenOnGithub } from './reviewQueue.js';
import { plainTitle } from './reviewTabQueue.js';

/** The judgement fields the group reads. */
export type ThreadJudgementLike = Pick<ClaudeThreadAssessment, 'validity' | 'addressed'>;

/** A judgement that says something (not "not checked" on both scales). */
export function isJudged(j: ThreadJudgementLike | null | undefined): j is ThreadJudgementLike {
  return j != null && (j.validity !== 'not_checked' || j.addressed !== 'not_checked');
}

const SEVERITY_RANK: Record<MlSeverity, number> = { critical: 0, major: 1, minor: 2, nit: 3 };

/** The worst of a thread's comment severities; null when none is labelled. */
export function worstOf(severities: Iterable<MlSeverity>): MlSeverity | null {
  let worst: MlSeverity | null = null;
  for (const s of severities) if (worst == null || SEVERITY_RANK[s] < SEVERITY_RANK[worst]) worst = s;
  return worst;
}

export interface PrThreadFacts {
  thread: Pick<ThreadDetail, 'id' | 'isResolved' | 'derivedState' | 'path' | 'comments'>;
  // The latest judgement of it (null ⇒ none, or AI off).
  judgement: ThreadJudgementLike | null;
  // Its first comment's author is automation.
  isBot: boolean;
  // The worst ML severity among its comments (null ⇒ none labelled, or no model).
  worst: MlSeverity | null;
}

/** A synced thread's group (the rule in the file header). */
export function prThreadGroup(f: PrThreadFacts): QueueGroup {
  if (f.thread.isResolved) return 'done';
  if (isJudged(f.judgement)) return threadGroup({ ...f.judgement, resolved: false });
  if (!f.isBot) return 'to_fix';
  return f.worst === 'critical' || f.worst === 'major' ? 'to_fix' : 'minor';
}

/** A synced thread's mark: the judgement's, else "Likely addressed" for the heuristic. */
export function prThreadMark(f: PrThreadFacts): QueueMark | null {
  if (prThreadGroup(f) === 'done') return null;
  if (isJudged(f.judgement)) return threadMark({ ...f.judgement, resolved: false });
  if (f.thread.derivedState === 'likely_addressed') return 'likely_addressed';
  return null;
}

const MEANINGFUL = (l: string): boolean => l !== '' && !/^(```|---|___|<\/?[a-z][^>]*>\s*$)/i.test(l);
// A line that is only a label in italics: "_⚠️ Potential issue_", "*Nitpick*".
const LABEL_LINE = /^[_*][^_*]{1,40}[_*](\s*\|\s*[_*][^_*]{1,40}[_*])*$/;

/**
 * A thread's row title: the first line of its first comment, as plain words. A bot comment that opens with
 * an italic label ("_⚠️ Potential issue_") keeps the label and adds the next line: "Potential issue — …".
 */
export function threadTitle(body: string, fallback: string): string {
  const lines = body.split('\n').map((l) => l.trim()).filter(MEANINGFUL);
  const first = lines[0];
  if (first == null) return fallback;
  if (LABEL_LINE.test(first) && lines[1] != null) {
    const label = plainTitle(first.split('|')[0]!.trim());
    return `${label} — ${plainTitle(lines[1])}`;
  }
  return plainTitle(first);
}

/** The open item's kind chips: "Reviewer thread · bot · 3 comments · outdated". */
export function prThreadKindLine(t: Pick<ThreadDetail, 'comments' | 'isOutdated'>, isBot: boolean): string {
  return [
    'Reviewer thread',
    isBot ? 'bot' : null,
    t.comments.length > 1 ? `${t.comments.length} comments` : null,
    t.isOutdated ? 'outdated' : null,
  ]
    .filter((x): x is string => x != null)
    .join(' · ');
}

/** A synced thread as a queue row. `who`: its first comment's author (a login or a bot's name). */
export function prThreadQueueItem(f: PrThreadFacts, who: string | null): QueueItem {
  const body = f.thread.comments[0]?.body ?? '';
  return {
    id: `thread:${f.thread.id}`,
    source: 'thread',
    group: prThreadGroup(f),
    title: threadTitle(body, f.thread.path),
    who,
    mark: prThreadMark(f),
    ...(doneButOpenOnGithub(prThreadGroup(f), f.thread.isResolved) ? { openOnGithub: true } : {}),
  };
}

/**
 * The threads that are the POSTED COPY of an AI finding the list shows as a row (the reader's own findings
 * and every review's points): those are not rows of their own. Thread id → the finding row's id.
 */
export function postedThreadRows(
  findings: ReadonlyArray<{ id: number; threadId?: number | null }>,
): Map<number, string> {
  const out = new Map<number, string>();
  for (const f of findings) if (f.threadId != null && !out.has(f.threadId)) out.set(f.threadId, `finding:${f.id}`);
  return out;
}

/**
 * THE REVIEW TAB'S COUNT: its open rows — every AI finding open now, plus every unresolved synced thread that
 * is not a finding's posted copy and that the AI did not find addressed. `data` undefined ⇒ AI off (threads
 * only). Read off the tab's own cached review read; no fetch of its own.
 */
export function reviewTabOpenCount(
  data: Pick<ClaudeReviewResponse, 'review' | 'teamView' | 'currentThreadAssessments'> | undefined,
  threads: ReadonlyArray<Pick<ThreadDetail, 'id' | 'isResolved'>>,
): number {
  const posted = new Set(
    postedThreadRows([
      ...(data?.review?.findings ?? []),
      ...(data?.teamView?.allFindings ?? []).map((p) => ({ id: p.findingId, threadId: p.threadId })),
      ...(data?.review?.followUp?.items ?? []).map((it) => ({ id: it.priorFindingId, threadId: it.threadId })),
    ]).keys(),
  );
  const judged = new Map((data?.currentThreadAssessments ?? []).map((t) => [t.threadId, t] as const));
  let n = 0;
  for (const t of threads) {
    if (t.isResolved || posted.has(t.id)) continue;
    const j = judged.get(t.id);
    if (isJudged(j) && threadGroup({ ...j, resolved: false }) === 'done') continue;
    n += 1;
  }
  return openAiReviewCount(data) + n;
}
