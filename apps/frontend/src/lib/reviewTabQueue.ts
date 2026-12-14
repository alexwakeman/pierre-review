// THE AI REVIEW TAB'S QUEUE, the parts the shared fold (`lib/reviewQueue.ts`) does not cover: the
// reader's own finding that the team fold does not name, an older code review's CI diagnosis, the
// open item's kind line, which row opens first, the review switcher's words and the posted state said
// once. Pure; the tab (components/ClaudeReviewTab.tsx) draws them.
//
// ⚠ NOTHING HERE DECIDES A STATE. Open / closed, reraised, posted come from the existing folds
// (`teamFindingRows`, `reraisedStatusByFindingId`, `effectivePost`); this only maps them onto the
// queue's groups and words.
import {
  CLAUDE_FINDING_LENS_LABELS,
  SONAR_SEVERITY_LABEL,
  type ClaudeCiFailure,
  type ClaudeFinding,
  type ClaudeFindingSeverity,
  type ClaudeThreadAssessment,
  type SonarIssue,
} from '@pierre-review/shared';
import type { ReraisedStatus } from './claudeReviewFollowUp.js';
import { CI_CATEGORY_LABEL } from './claudeReviewCi.js';
import {
  QUEUE_GROUP_ORDER,
  ciGroup,
  findingSeverityGroup,
  type QueueGroup,
  type QueueItem,
  type QueueMark,
} from './reviewQueue.js';

const SEVERITY_WORD: Record<ClaudeFindingSeverity, string> = {
  blocker: 'Blocker',
  warning: 'Warning',
  question: 'Question',
  nit: 'Nit',
  praise: 'Praise',
};

/** An earlier comment raised again: not addressed (or the reply did not settle it) → "Still open";
 *  partly addressed → "Partly done". */
export function reraisedMark(reraised: ReraisedStatus | null | undefined): QueueMark | null {
  if (reraised === 'not_addressed' || reraised === 'reply_disputed') return 'still_open';
  if (reraised === 'partly_addressed') return 'partly_done';
  return null;
}

/**
 * One of the latest run's OWN findings as a queue row, for a finding the team fold does not name (a
 * past run's list, an older server). Always open: the group is its severity's. Praise is not in the
 * queue (null). The mark: the earlier comment it raises again first, else "Not posted" while it is
 * not on GitHub.
 */
export function ownFindingQueueItem(
  f: Pick<ClaudeFinding, 'id' | 'title' | 'severity'>,
  opts: { reraised?: ReraisedStatus | null; posted: boolean; who: string | null },
): QueueItem | null {
  const group = findingSeverityGroup(f.severity);
  if (group == null) return null;
  return {
    id: `finding:${f.id}`,
    source: 'ai',
    group,
    title: f.title,
    who: opts.who,
    mark: reraisedMark(opts.reraised) ?? (opts.posted ? null : 'not_posted'),
  };
}

/** An older code review's stored CI diagnosis of this commit (no CI review yet): history, to fix. */
export function legacyCiQueueItem(f: Pick<ClaudeCiFailure, 'checkName' | 'jobId' | 'cause'>): QueueItem {
  const cause = f.cause != null ? firstLine(f.cause) : '';
  return {
    id: `ci:legacy:${f.checkName}:${f.jobId ?? ''}`,
    source: 'ci',
    group: ciGroup(),
    title: cause !== '' ? cause : `${f.checkName} failed`,
    who: f.checkName,
    mark: null,
  };
}

// ---- the open item's kind line ----

/** "AI finding · Blocker · Impact", "AI finding · Warning · Resolved on GitHub". */
export function findingKindLine(
  f: Pick<ClaudeFinding, 'severity' | 'lens'> & { unlabelled?: boolean },
  extra: readonly (string | null | undefined)[] = [],
): string {
  return [
    'AI finding',
    f.unlabelled === true ? null : SEVERITY_WORD[f.severity],
    f.lens != null ? CLAUDE_FINDING_LENS_LABELS[f.lens] : null,
    ...extra,
  ]
    .filter((x): x is string => x != null && x !== '')
    .join(' · ');
}

/** "Reviewer thread · bot · 3 comments". */
export function threadKindLine(t: Pick<ClaudeThreadAssessment, 'authorIsBot' | 'commentCount'>): string {
  return ['Reviewer thread', t.authorIsBot ? 'bot' : null, t.commentCount > 1 ? `${t.commentCount} comments` : null]
    .filter((x): x is string => x != null)
    .join(' · ');
}

const SONAR_TYPE_LABEL: Record<string, string> = {
  BUG: 'Bug',
  VULNERABILITY: 'Vulnerability',
  CODE_SMELL: 'Code smell',
  SECURITY_HOTSPOT: 'Security hotspot',
  QUALITY_GATE: 'Quality gate',
};

/** "SonarCloud · Code smell · Critical · 7min to fix". */
export function sonarKindLine(issue: Pick<SonarIssue, 'type' | 'severity' | 'effort'>): string {
  return [
    'SonarCloud',
    issue.type != null ? (SONAR_TYPE_LABEL[issue.type] ?? issue.type) : null,
    SONAR_SEVERITY_LABEL[issue.severity],
    issue.effort != null ? `${issue.effort} to fix` : null,
  ]
    .filter((x): x is string => x != null && x !== '')
    .join(' · ');
}

/** "CI · Test · unit-tests" (a check not looked at: "CI · Not checked · unit-tests"). */
export function ciKindLine(f: Pick<ClaudeCiFailure, 'status' | 'category' | 'checkName'>): string {
  const category = f.status === 'diagnosed' && f.category != null ? CI_CATEGORY_LABEL[f.category] : 'Not checked';
  return ['CI', category, f.checkName].join(' · ');
}

// ---- which row opens ----

/**
 * The row the open-item pane shows: the picked one while it is still listed, else the first row of
 * the first group with rows that is not Done, else the first row. null = no rows.
 */
export function queueSelection(
  items: ReadonlyArray<Pick<QueueItem, 'id' | 'group'>>,
  picked: string | null,
): string | null {
  if (picked != null && items.some((i) => i.id === picked)) return picked;
  for (const g of QUEUE_GROUP_ORDER) {
    if (g === 'done') continue;
    const first = items.find((i) => i.group === g);
    if (first != null) return first.id;
  }
  return items[0]?.id ?? null;
}

/** The groups that start open: every group but Done. */
export function initialOpenGroups(): Record<QueueGroup, boolean> {
  return { blocker: true, to_fix: true, question: true, minor: true, done: false };
}

// ---- the review switcher ----

/**
 * "Review 2 of 3": which review shows, counted from the oldest, over the rows that open a review
 * (a decision-only row opens nothing). `currentKey`: the row that shows. "Reviews" when the shown one
 * is not in the list; null when there is no review to switch between.
 */
export function reviewSwitcherLabel(
  items: ReadonlyArray<{ key: string; target: unknown }>,
  currentKey: string | null,
): string | null {
  const openable = items.filter((i) => i.target != null);
  if (openable.length === 0) return null;
  const at = openable.findIndex((i) => i.key === currentKey);
  if (at < 0) return openable.length === 1 ? null : 'Reviews';
  // Newest first: the oldest is "Review 1".
  return `Review ${openable.length - at} of ${openable.length}`;
}

// ---- the review history rail ----

/** Whether the reader left the review history rail open, in this browser (localStorage). It starts closed. */
export const REVIEW_HISTORY_KEY = 'ensemble.reviewHistoryRail';

export function parseReviewRailOpen(v: string | null | undefined): boolean {
  return v === 'open';
}

export function formatReviewRailOpen(open: boolean): string {
  return open ? 'open' : 'closed';
}

// ---- the posted state, said once ----

/**
 * Whether the shown run is on GitHub, in the words the app already uses: "Posted automatically · 2
 * hours ago", "Posted · 2 hours ago", or "Not posted". `when` formats a timestamp (relativeTime).
 */
export function reviewPostedLine(
  r: { postedAt: string | null; autoPost?: { status: string; at: string } | null },
  when: (iso: string) => string,
): string {
  if (r.autoPost != null && (r.autoPost.status === 'posted' || r.autoPost.status === 'partial')) {
    return `Posted automatically · ${when(r.autoPost.at)}`;
  }
  if (r.postedAt != null) return `Posted · ${when(r.postedAt)}`;
  return 'Not posted';
}

function firstLine(s: string): string {
  return (s.split('\n').find((l) => l.trim() !== '') ?? '').trim();
}

/**
 * A row title as plain words: a comment's first line often opens with markdown marks and an emoji
 * lead ("_⚠️ Potential issue_ — `botUserIds()` runs…", "**Suggestion**: …"). The row is one line of
 * plain text, so the marks go (the open item keeps the full text as written).
 */
export function plainTitle(s: string): string {
  let t = s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_]+)[*_](?=$|[\s).,:;!?—-])/g, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^[#>\s]+/, '');
  // A leading emoji or symbol run ("⚠️ ", "🛠️ ").
  t = t.replace(/^[\p{Extended_Pictographic}️‍\s]+/u, '');
  t = t.replace(/[*_`]+/g, (m) => (m.length > 1 ? '' : m)).replace(/\s+/g, ' ').trim();
  return t !== '' ? t : s.trim();
}
