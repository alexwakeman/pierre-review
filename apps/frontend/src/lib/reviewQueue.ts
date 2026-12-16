// THE REVIEW QUEUE'S FIVE GROUPS — the pure fold shared by the AI Review tab's queue and the AI Fix
// picker (the redesign brief's "Shared vocabulary"). Every reviewable item lands in ONE group, named
// for what the reader does with it. THIS IS THE ONE PLACE A KIND'S GROUP IS DECIDED:
//
//   blocker    an open AI finding of severity blocker
//   to_fix     an open AI finding of severity warning; a thread the app counts as "still to fix"
//              (shared `isThreadToFix`); a SonarCloud issue of blocker / critical / major and a failed
//              quality-gate condition; a CI failure; (picker) merge conflicts, a ticket gap
//   question   an open AI finding of severity question — the only kind KNOWN to be a question to
//              answer. A thread is never here: nothing in its judgement says it asks something, and
//              the app never guesses from the words.
//   minor      everything else still open: an AI finding of severity nit or with no severity; an
//              open thread Claude says does not hold up ("Needs a reply"), is unclear about, or has
//              not judged yet; a SonarCloud issue of minor / info; (picker) a style bot's thread
//   unresolved done here, but its GitHub thread is still unresolved (2026-12-16; the "Likely
//              addressed" blue dot). Done for every count; its own group so it stays in sight.
//   done       a finding the latest review found addressed or resolved; a thread addressed or resolved
//
// ⚠ NOTHING HERE DECIDES A STATE. A finding's open / closed comes from the server's team fold
// (`ClaudeTeamPoint.state`, the same rows as `teamFindingRows`) or the follow-up fold
// (`partitionFollowUp`); a thread's "still to fix" from the shared `isThreadToFix`. This module only
// MAPS those states onto the four groups. Praise is never in the queue.
import { isThreadToFix, sameIssueSets, type SameIssueEdge } from '@pierre-review/shared';
import type {
  AiFixPickerItem,
  CiReviewItem,
  ClaudeCiFailure,
  ClaudeFindingSeverity,
  ClaudeFollowUpItem,
  ClaudeTeamPoint,
  ClaudeThreadAddressed,
  ClaudeThreadAssessment,
  ClaudeThreadValidity,
  SonarIssue,
  SonarSeverity,
} from '@pierre-review/shared';
import { partitionFollowUp, type ReraisedStatus } from './claudeReviewFollowUp.js';
import { authorName } from './teamReview.js';

// ---- the groups ----

// `checks` (2026-12-16): the Review tab's SonarCloud and CI rows, a group of their own after the
// review's severities (`sonarQueueItem`, `ciQueueItem`). The AI Fix picker keeps them in To fix / Minor
// (`pickerItemGroup`), so its "Blockers and to fix" preset still ticks them.
export type QueueGroup = 'blocker' | 'to_fix' | 'question' | 'minor' | 'checks' | 'unresolved' | 'done';

/** Done or Done-but-unresolved: the groups that hold no open work. */
export function isDoneGroup(g: QueueGroup): boolean {
  return g === 'done' || g === 'unresolved';
}

/** The order the groups are drawn in, top to bottom (and the segmented bar, left to right). */
export const QUEUE_GROUP_ORDER: readonly QueueGroup[] = ['blocker', 'to_fix', 'question', 'minor', 'checks', 'unresolved', 'done'];

/** A group heading's word. */
export const QUEUE_GROUP_LABEL: Record<QueueGroup, string> = {
  blocker: 'Blocker',
  to_fix: 'To fix',
  question: 'Question',
  minor: 'Minor',
  checks: 'SonarCloud and CI',
  unresolved: 'Done, not resolved',
  done: 'Done',
};

/** "1 blocker", "8 to fix", "2 questions", "4 minor", "9 done". */
export function queueGroupCountPhrase(group: QueueGroup, n: number): string {
  switch (group) {
    case 'blocker':
      return `${n} ${n === 1 ? 'blocker' : 'blockers'}`;
    case 'to_fix':
      return `${n} to fix`;
    case 'question':
      return `${n} ${n === 1 ? 'question' : 'questions'}`;
    case 'minor':
      return `${n} minor`;
    case 'checks':
      return `${n} SonarCloud and CI`;
    case 'unresolved':
      return `${n} done, not resolved`;
    case 'done':
      return `${n} done`;
  }
}

export type QueueCounts = Record<QueueGroup, number>;

export const EMPTY_QUEUE_COUNTS: QueueCounts = { blocker: 0, to_fix: 0, question: 0, minor: 0, checks: 0, unresolved: 0, done: 0 };

/** How many items each group holds. */
export function queueCounts(items: ReadonlyArray<{ group: QueueGroup }>): QueueCounts {
  const c: QueueCounts = { ...EMPTY_QUEUE_COUNTS };
  for (const it of items) c[it.group] += 1;
  return c;
}

/**
 * The counts as one sentence, zeros left out: "1 blocker, 8 to fix, 2 questions, 4 minor". `done`
 * is left out unless asked (the verdict band leaves it out; the bar's accessible label keeps it).
 * Empty string when every count is zero.
 */
export function queueCountsSentence(counts: QueueCounts, opts: { includeDone?: boolean } = {}): string {
  return QUEUE_GROUP_ORDER.filter((g) => (!isDoneGroup(g) || opts.includeDone === true) && counts[g] > 0)
    .map((g) => queueGroupCountPhrase(g, counts[g]))
    .join(', ');
}

// ---- the exception mark (at most one per row) ----

export type QueueMark = 'still_open' | 'partly_done' | 'not_posted' | 'needs_reply' | 'wont_fit' | 'likely_addressed';

export const QUEUE_MARK_LABEL: Record<QueueMark, string> = {
  still_open: 'Still open',
  partly_done: 'Partly done',
  not_posted: 'Not posted',
  needs_reply: 'Needs a reply',
  wont_fit: 'Won’t fit',
  // A synced thread the sync heuristic thinks a later commit dealt with (never Done on its own).
  likely_addressed: 'Likely addressed',
};

// ---- the sources ----

// 'story' and 'conflict' come only from the fix picker (ticket gaps, "Resolve merge conflicts").
export type QueueSource = 'ai' | 'thread' | 'sonar' | 'ci' | 'story' | 'conflict';

export const QUEUE_SOURCE_LABEL: Record<QueueSource, string> = {
  ai: 'AI findings',
  thread: 'Reviewer threads',
  sonar: 'SonarCloud',
  ci: 'CI',
  story: 'Ticket gaps',
  conflict: 'Merge conflicts',
};

/** The AI Review tab's source chips, after "All". A chip shows only when its source has items. */
export const QUEUE_SOURCE_FILTERS: readonly QueueSource[] = ['ai', 'thread', 'sonar', 'ci'];

/** How many items each source holds (sources with none are absent). */
export function queueSourceCounts(items: ReadonlyArray<{ source: QueueSource }>): Partial<Record<QueueSource, number>> {
  const out: Partial<Record<QueueSource, number>> = {};
  for (const it of items) out[it.source] = (out[it.source] ?? 0) + 1;
  return out;
}

// ---- the item ----

/** One row of the queue, whatever it came from. Both the review queue and the fix picker map to it. */
export interface QueueItem {
  // Stable, and the SAME scheme as the fix picker's keys: 'finding:<id>', 'thread:<threadId>',
  // 'sonar:<issueKey>', 'ci:<itemId>' (a picker item keeps its own `key`).
  id: string;
  source: QueueSource;
  group: QueueGroup;
  // One line (the row ellipsises it).
  title: string;
  // Who raised it: a person or a bot ("Robin", "sam-carter", "CodeRabbit", "SonarCloud", the check
  // name). null = not known, or the reader's own AI run: the row never names the reader's model
  // ("Claude", "Codex", "Claude + Codex") or "You" — the band names the run, the title gets the room.
  // A pair's finding keeps its half in the open item's chip.
  who: string | null;
  mark: QueueMark | null;
}

/** Done here while its GitHub thread is still unresolved ⇒ the `unresolved` group. Pure. */
export function withGithubState(group: QueueGroup, threadResolved: boolean | null | undefined): QueueGroup {
  return group === 'done' && threadResolved === false ? 'unresolved' : group;
}

// ---- one group function per source ----

/** An OPEN AI finding's group, by severity: a question is a Question; a nit, or an unlabelled one (a
 *  teammate's post with no severity lead), is Minor. Praise is not in the queue: null. */
export function findingSeverityGroup(severity: ClaudeFindingSeverity | null): Exclude<QueueGroup, 'done' | 'unresolved'> | null {
  switch (severity) {
    case 'blocker':
      return 'blocker';
    case 'warning':
      return 'to_fix';
    case 'question':
      return 'question';
    case 'nit':
    case null:
      return 'minor';
    case 'praise':
      return null;
  }
}

/** A finding of the team fold (`teamView.allFindings`): open → by severity; any closed state → done. */
export function pointGroup(p: Pick<ClaudeTeamPoint, 'state' | 'severity'>): QueueGroup {
  if (p.state.kind !== 'open') return 'done';
  return findingSeverityGroup(p.severity) ?? 'minor';
}

/** An earlier finding's follow-up item (one no row shows): open by `partitionFollowUp` → by severity. */
export function followUpGroup(item: ClaudeFollowUpItem): QueueGroup | null {
  const open = partitionFollowUp([item]).open.length > 0;
  if (!open) return 'done';
  return findingSeverityGroup(item.severity);
}

type ThreadJudgement = { validity: ClaudeThreadValidity; addressed: ClaudeThreadAddressed; resolved?: boolean | null; deferred?: boolean | null };

/**
 * A reviewer thread: resolved or addressed → done; "still to fix" (`isThreadToFix`) → to fix;
 * anything else open (doesn't hold up, not checked, unclear) → minor. Never a Question: the judgement
 * does not say whether the comment asks something. A thread with no judgement
 * at all is passed as `not_checked` / `not_checked`.
 */
export function threadGroup(t: ThreadJudgement): QueueGroup {
  // An accepted deferral is settled here: the fix lands later, elsewhere.
  if (t.resolved === true || t.deferred === true) return 'done';
  if (isThreadToFix(t)) return 'to_fix';
  if (t.addressed === 'addressed') return 'done';
  return 'minor';
}

const SONAR_GROUP: Record<SonarSeverity, QueueGroup> = {
  blocker: 'to_fix',
  critical: 'to_fix',
  major: 'to_fix',
  minor: 'minor',
  info: 'minor',
};

/**
 * The AI Fix picker's group for a SonarCloud issue: by severity; a failed quality-gate condition is
 * always to fix. (The Review tab puts every SonarCloud row under `checks`, `sonarGroup`.)
 */
export function sonarSeverityGroup(issue: Pick<SonarIssue, 'kind' | 'severity'>): QueueGroup {
  return issue.kind === 'gate' ? 'to_fix' : SONAR_GROUP[issue.severity];
}

/** The Review tab's group for a SonarCloud issue, hotspot or gate condition: SonarCloud and CI. */
export function sonarGroup(_issue?: Pick<SonarIssue, 'kind' | 'severity'>): QueueGroup {
  return 'checks';
}

/** The Review tab's group for a failing CI check: SonarCloud and CI. */
export function ciGroup(_failure?: Pick<ClaudeCiFailure, 'status'>): QueueGroup {
  return 'checks';
}

// ---- exception marks per source ----

/**
 * A finding's mark: "Still open" when an earlier comment it raises again is not addressed (or its
 * thread was resolved on GitHub but the newest judgement holds it open), "Partly done" when only
 * partly addressed, "Not posted" for the reader's own open finding that is not on GitHub.
 * `reraised`: `reraisedStatusByFindingId(review).get(findingId)` (the existing fold).
 */
export function pointMark(
  p: Pick<ClaudeTeamPoint, 'state' | 'origin' | 'posted'>,
  reraised?: ReraisedStatus | null,
): QueueMark | null {
  if (p.state.kind !== 'open') return null;
  if (p.state.resolvedOnGithub === true) return 'still_open';
  if (reraised === 'not_addressed' || reraised === 'reply_disputed') return 'still_open';
  if (reraised === 'partly_addressed') return 'partly_done';
  if (p.origin === 'own' && !p.posted) return 'not_posted';
  return null;
}

/** An earlier finding's follow-up item: not addressed / pushed back → "Still open"; partly → "Partly done". */
export function followUpMark(item: Pick<ClaudeFollowUpItem, 'status'>): QueueMark | null {
  if (item.status === 'not_addressed' || item.status === 'reply_disputed') return 'still_open';
  if (item.status === 'partly_addressed') return 'partly_done';
  return null;
}

/** A thread's mark: open and "doesn't hold up" → "Needs a reply"; open and partly addressed → "Partly done". */
export function threadMark(t: ThreadJudgement): QueueMark | null {
  if (threadGroup(t) === 'done') return null;
  if (t.validity === 'not_valid') return 'needs_reply';
  if (t.addressed === 'partly_addressed') return 'partly_done';
  return null;
}

// ---- builders: each source's item as a queue row ----

/**
 * A finding of the team fold. `who` defaults to a teammate's name ("Robin") and to null for the
 * reader's own run (the row never names the reader's model or "You"); pass `raisedByLabel(…).label`
 * for the full name list.
 */
export function pointQueueItem(
  p: ClaudeTeamPoint,
  opts: { reraised?: ReraisedStatus | null; who?: string | null } = {},
): QueueItem {
  return {
    id: `finding:${p.findingId}`,
    source: 'ai',
    group: withGithubState(pointGroup(p), p.openOnGithub === true ? false : null),
    title: p.title,
    who: opts.who !== undefined ? opts.who : p.author.you || p.author.poster == null ? null : authorName(p.author),
    mark: pointMark(p, opts.reraised),
  };
}

/** A thread judgement (`ClaudeThreadAssessment`). Title: the first line of the reviewer's comment. */
export function threadQueueItem(t: ClaudeThreadAssessment): QueueItem {
  return {
    id: `thread:${t.threadId}`,
    source: 'thread',
    group: withGithubState(threadGroup(t), t.resolved),
    title: firstLine(t.excerpt) || t.path,
    who: t.authorLogin,
    mark: threadMark(t),
  };
}

/** A SonarCloud issue, hotspot or failed gate condition. */
export function sonarQueueItem(issue: SonarIssue): QueueItem {
  return {
    id: `sonar:${issue.key}`,
    source: 'sonar',
    group: sonarGroup(issue),
    title: firstLine(issue.message) || issue.ruleName || issue.rule,
    who: 'SonarCloud',
    mark: null,
  };
}

/** A CI review item: its cause, else "<check> failed". */
export function ciQueueItem(item: CiReviewItem): QueueItem {
  return {
    id: `ci:${item.id}`,
    source: 'ci',
    group: ciGroup(item),
    title: (item.cause != null && firstLine(item.cause)) || `${item.checkName} failed`,
    who: item.checkName,
    mark: null,
  };
}

// ---- the fix picker ----

const PICKER_SOURCE: Record<AiFixPickerItem['section'], QueueSource> = {
  conflicts: 'conflict',
  findings: 'ai',
  earlier_findings: 'ai',
  judged_threads: 'thread',
  untouched_threads: 'thread',
  ci_failures: 'ci',
  sonar: 'sonar',
  style_bots: 'thread',
  story: 'story',
};

/**
 * Which group a fix picker item belongs to (the picker's "Blocker and To fix" preset keeps the
 * first two). Reads the item's card where it carries the judgement, else its section:
 *   findings / earlier findings  by severity (a question is a Question; an unlabelled one is Minor)
 *   judged threads               to fix (Claude judged them to need a fix)
 *   unanswered threads           their judgement, else Minor (no judgement yet)
 *   style bot threads            Minor (off by default)
 *   CI failures                  to fix
 *   SonarCloud                   by the issue's severity, else Minor
 *   merge conflicts, ticket gaps to fix
 */
export function pickerItemGroup(item: Pick<AiFixPickerItem, 'section' | 'severity' | 'card'>): QueueGroup {
  const card = item.card;
  switch (item.section) {
    case 'findings':
    case 'earlier_findings':
      return findingSeverityGroup(item.severity) ?? 'minor';
    case 'judged_threads':
      return card?.kind === 'thread' ? threadGroup(card.assessment) : 'to_fix';
    case 'untouched_threads':
      return card?.kind === 'thread' ? threadGroup(card.assessment) : 'minor';
    case 'style_bots':
      return 'minor';
    case 'ci_failures':
      return 'to_fix';
    case 'sonar':
      return card?.kind === 'sonar' ? sonarSeverityGroup(card.issue) : 'minor';
    case 'conflicts':
    case 'story':
      return 'to_fix';
  }
}

/** A fix picker item as a queue row. `wontFit`: the budget cuts it (`budgetCutKeys`). */
export function pickerQueueItem(
  item: AiFixPickerItem,
  opts: { wontFit?: boolean; who?: string | null } = {},
): QueueItem {
  const card = item.card;
  const who =
    opts.who !== undefined
      ? opts.who
      : card?.kind === 'thread'
        ? card.assessment.authorLogin
        : card?.kind === 'sonar'
          ? 'SonarCloud'
          : card?.kind === 'ci'
            ? card.item.checkName
            : null;
  const mark: QueueMark | null =
    opts.wontFit === true ? 'wont_fit' : card?.kind === 'thread' ? threadMark(card.assessment) : null;
  return {
    id: item.key,
    source: PICKER_SOURCE[item.section],
    group: pickerItemGroup(item),
    title: item.label,
    who,
    mark,
  };
}

export type PickerPreset = 'all' | 'blocker_and_to_fix' | 'none';

export const PICKER_PRESET_LABEL: Record<PickerPreset, string> = {
  all: 'All',
  blocker_and_to_fix: 'Blocker and To fix',
  none: 'None',
};

/**
 * The ticks a preset sets, one per item (the shape of `PickerOverrides`). `sameIssueSets` (the preview's):
 * a set is one row, so "Blocker and To fix" ticks EVERY member of a set any member of which is a blocker
 * or to fix (its lead is).
 */
export function pickerPresetOverrides(
  items: ReadonlyArray<Pick<AiFixPickerItem, 'key' | 'section' | 'severity' | 'card'>>,
  preset: PickerPreset,
  sameIssueSets: ReadonlyArray<readonly string[]> = [],
): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const i of items) {
    if (preset === 'all') out[i.key] = true;
    else if (preset === 'none') out[i.key] = false;
    else {
      const g = pickerItemGroup(i);
      out[i.key] = g === 'blocker' || g === 'to_fix';
    }
  }
  if (preset === 'blocker_and_to_fix') {
    for (const set of sameIssueSets) {
      const present = set.filter((k) => k in out);
      if (present.some((k) => out[k] === true)) for (const k of present) out[k] = true;
    }
  }
  return out;
}

// ---- grouping ----

/** The items split by group in `QUEUE_GROUP_ORDER`, each keeping the input order. Every group is present (maybe empty). */
export function groupQueue<T extends { group: QueueGroup }>(items: readonly T[]): Array<{ group: QueueGroup; items: T[] }> {
  const by = new Map<QueueGroup, T[]>(QUEUE_GROUP_ORDER.map((g) => [g, []]));
  for (const it of items) by.get(it.group)!.push(it);
  return QUEUE_GROUP_ORDER.map((g) => ({ group: g, items: by.get(g)! }));
}

/** Only the items of one source, or all of them (`'all'`). */
export function filterQueue<T extends { source: QueueSource }>(items: readonly T[], source: QueueSource | 'all'): T[] {
  return source === 'all' ? [...items] : items.filter((i) => i.source === source);
}

// ---- same issue (docs/FRONTEND.md § The AI Review tab → Same issue) ----
//
// Items the code or the reviewer LINKED as one defect (shared same-issue.ts: identity, or a stored run's
// own `sameIssue`; never text compared here) close transitively into SETS. A set is drawn as ONE row:
// its LEAD, the most urgent open member (Blocker, To fix, Question, Minor), ties broken by source (AI finding,
// thread, SonarCloud, CI, ticket gap, merge conflicts), then list order. A set is Done only when every
// member is done. An item with no link is a set of one.

/** The order a tie between members of one set is broken in. */
export const SAME_ISSUE_SOURCE_ORDER: readonly QueueSource[] = ['ai', 'thread', 'sonar', 'ci', 'story', 'conflict'];

/** What a member of a set is, in the open item's "Same issue" list. */
export const SAME_ISSUE_NOUN: Record<QueueSource, string> = {
  ai: 'AI finding',
  thread: 'Reviewer thread',
  sonar: 'SonarCloud issue',
  ci: 'CI failure',
  story: 'Ticket gap',
  conflict: 'Merge conflicts',
};

export interface QueueSet<T> {
  // The lead's id: the row's identity.
  id: string;
  lead: T;
  // Lead first, then the others in list order.
  members: T[];
  // The lead's group: Done only when every member is.
  group: QueueGroup;
}

const GROUP_RANK: Record<QueueGroup, number> = { blocker: 0, to_fix: 1, question: 2, minor: 3, checks: 4, unresolved: 5, done: 6 };
const SOURCE_RANK = new Map<QueueSource, number>(SAME_ISSUE_SOURCE_ORDER.map((s, i) => [s, i]));

/**
 * THE FOLD: the items as sets, by the links (`edges`), in the order of each set's lead in the list.
 * No edges ⇒ one set per item, in list order.
 */
export function foldSameIssue<T extends { id: string; source: QueueSource; group: QueueGroup }>(
  items: readonly T[],
  edges: Iterable<SameIssueEdge> = [],
): QueueSet<T>[] {
  const index = new Map<string, number>();
  items.forEach((it, i) => {
    if (!index.has(it.id)) index.set(it.id, i);
  });
  const sets = sameIssueSets([...index.keys()], edges).map((ids) => {
    const members = ids.map((id) => items[index.get(id)!]!);
    const rank = (m: T): number[] => [
      GROUP_RANK[m.group],
      SOURCE_RANK.get(m.source) ?? SAME_ISSUE_SOURCE_ORDER.length,
      index.get(m.id)!,
    ];
    const lead = [...members].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      return ra[0]! - rb[0]! || ra[1]! - rb[1]! || ra[2]! - rb[2]!;
    })[0]!;
    return { id: lead.id, lead, members: [lead, ...members.filter((m) => m !== lead)], group: lead.group };
  });
  return sets.sort((a, b) => index.get(a.lead.id)! - index.get(b.lead.id)!);
}

/** The row's quiet count of the other members: "+2 same". null for a set of one. */
export function sameIssueCountLabel(set: { members: readonly unknown[] }): string | null {
  return set.members.length > 1 ? `+${set.members.length - 1} same` : null;
}

/** How many MEMBERS of each source the sets hold (a source chip's count). */
export function queueSetSourceCounts(sets: ReadonlyArray<{ members: ReadonlyArray<{ source: QueueSource }> }>): Partial<Record<QueueSource, number>> {
  return queueSourceCounts(sets.flatMap((s) => s.members));
}

/** The sets with a member of one source (a chip keeps a set that has such a member), or all of them. */
export function filterQueueSets<S extends { members: ReadonlyArray<{ source: QueueSource }> }>(sets: readonly S[], source: QueueSource | 'all'): S[] {
  return source === 'all' ? [...sets] : sets.filter((s) => s.members.some((m) => m.source === source));
}

function firstLine(s: string): string {
  const line = s.split('\n').find((l) => l.trim() !== '') ?? '';
  return line.trim();
}
