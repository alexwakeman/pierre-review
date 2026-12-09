// The Pending inbox's one-line row — `components/Activity/pendingRow.ts`.
//
// WHAT THIS PINS:
//   1. THE COLOUR RULE. A row's mark is red only when the item BLOCKS (a failing build, a merge
//      conflict, a security alert), green only when it can LAND, amber only for an urgent item that
//      does neither, grey otherwise — never red for "draft", never green for "comment".
//   2. THE ROW SAYS WHICH PR. The title is the PR's (the card's own heading for a branch or a
//      person), with `repo#N`, the size, the author and the heading's own clock.
//   3. THE KEYS ACT ONLY WHERE THEY MAY. `e` only on My turn; `a` only on a review asked of the
//      reader, never on their own PR.
//   4. A NARROW LIST GIVES UP CELLS BEFORE THE TITLE. By the list's own width (the docked side
//      panel takes 400px the window still counts): size, then author, then the reason.
//
// Run by hand (the frontend's tests are not in CI):
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { InsightCard } from '@pierre-review/shared';
import {
  PENDING_HIDE_UNDER,
  PENDING_LIST_CONTAINER,
  PENDING_MIN_TITLE,
  PENDING_ROW_CELLS,
  approveOffered,
  dismissTargetOf,
  pendingHideUnder,
  pendingRowSummary,
  pendingRowTone,
  reasonColumnShown,
} from '../src/components/Activity/pendingRow.js';

const pr = {
  prId: 7,
  repoId: 1,
  repoFullName: 'acme/api',
  prNumber: 12,
  prTitle: 'Retry the upload',
  authorId: 2,
  githubUrl: 'https://github.com/acme/api/pull/12',
  ciStatus: 'success',
  changedFiles: 3,
  additions: 40,
  deletions: 8,
  openedAt: '2026-10-01T00:00:00Z',
  authorIsBot: false,
  authorBotKind: null,
  automation: null,
  inMergeQueue: null,
  mergeQueueEntryState: null,
  reviewDecision: null,
  reviewApprovals: 0,
  reviewChangesRequested: false,
  reviewers: [],
  reviewerCount: 0,
};

const card = (o: Record<string, unknown>): InsightCard => ({ id: 'c', severity: 'info', ...pr, ...o }) as unknown as InsightCard;
const myTurn = (reason: string, o: Record<string, unknown> = {}): InsightCard =>
  card({ kind: 'my_turn', reason, threadId: null, since: '2026-10-28T00:00:00Z', ...o });
const ctx = { nameOf: (id: number | null | undefined) => (id === 2 ? 'Priya Nair' : null), sharedOwner: 'acme' };

describe('the colour rule', () => {
  it('red for what blocks', () => {
    expect(pendingRowTone(card({ kind: 'conflicts' }))).toBe('blocked');
    expect(pendingRowTone(card({ kind: 'ci_failing', arm: 'your_pr' }))).toBe('blocked');
    expect(pendingRowTone(myTurn('own_ci_red'))).toBe('blocked');
    expect(pendingRowTone(myTurn('own_conflicts'))).toBe('blocked');
    expect(pendingRowTone(card({ kind: 'security', fix: null, dependencyUpdate: false, depState: null }))).toBe('blocked');
    expect(pendingRowTone(card({ kind: 'dependency_bump', depState: 'ci_red' }))).toBe('blocked');
  });
  it('green for what can land', () => {
    expect(pendingRowTone(card({ kind: 'merge' }))).toBe('ready');
    expect(pendingRowTone(myTurn('pr_approved'))).toBe('ready');
    expect(pendingRowTone(myTurn('own_ready', { own: { kind: 'ready', forward: 'merge' } }))).toBe('ready');
    expect(pendingRowTone(card({ kind: 'dependency_bump', depState: 'ready' }))).toBe('ready');
  });
  it('behind trunk is neither: it needs an update first', () => {
    expect(pendingRowTone(card({ kind: 'update_branch' }))).toBe('neutral');
    expect(pendingRowTone(myTurn('own_ready', { own: { kind: 'ready', forward: 'update_branch' } }))).toBe('neutral');
  });
  it('amber only for an urgent item that neither blocks nor lands; grey otherwise', () => {
    expect(pendingRowTone(myTurn('review_request', { severity: 'high' }))).toBe('urgent');
    expect(pendingRowTone(myTurn('review_request', { severity: 'warn' }))).toBe('neutral');
    expect(pendingRowTone(card({ kind: 'conflicts', severity: 'high' }))).toBe('blocked');
    expect(pendingRowTone(card({ kind: 'merge', severity: 'high' }))).toBe('ready');
  });
});

describe('the row', () => {
  it('names the PR, its size, its author and the heading’s clock', () => {
    const s = pendingRowSummary(myTurn('review_request'), ctx);
    expect(s.title).toBe('Retry the upload');
    expect(s.ref).toBe('api#12');
    expect(s.size).toBe('+40 −8');
    expect(s.author).toBe('Priya Nair');
    expect(s.reason).toBe('Review requested');
  });
  it('drops the reason column when every row shares one', () => {
    expect(reasonColumnShown(['Ready to merge', 'Ready to merge'])).toBe(false);
    expect(reasonColumnShown(['Ready to merge', 'Behind trunk'])).toBe(true);
  });
});

describe('the keys', () => {
  it('`e` (and the row’s Dismiss) dismisses every My turn card by its PR, and nothing else', () => {
    expect(dismissTargetOf(myTurn('review_request'))).toEqual({ target: { kind: 'pr', id: 7 }, label: 'acme/api #12' });
    for (const reason of ['own_ci_red', 'own_ready', 'pushed_since', 'watched_repo_pr'] as const) {
      expect(dismissTargetOf(myTurn(reason))?.target).toEqual({ kind: 'pr', id: 7 });
    }
    expect(dismissTargetOf(card({ kind: 'merge' }))).toBeNull();
  });
  it('`a` approves only a review asked of the reader, never their own PR', () => {
    expect(approveOffered(myTurn('review_request'), 9)).toBe(true);
    expect(approveOffered(myTurn('pushed_since'), 9)).toBe(true);
    expect(approveOffered(myTurn('review_request'), 2)).toBe(false);
    expect(approveOffered(myTurn('thread'), 9)).toBe(false);
    expect(approveOffered(card({ kind: 'stalled_review' }), 9)).toBe(false);
  });
});

describe("a teammate's verdict (docs/TEAM-REVIEW.md § 4)", () => {
  const waiting = (o: Record<string, unknown> = {}) =>
    card({ kind: 'waiting_on_others', holders: [{ userId: 2, teamName: null, since: '2026-11-10T08:00:00Z', workHours: 2 }], waitHours: 2, targetHours: 4, ...o });
  it('a "Waiting on others" row whose head your Ensemble reviewed says it waits for a teammate’s Ensemble', () => {
    expect(pendingRowSummary(waiting({ limnVerdictWait: true }), ctx).note).toBe('Waiting for a teammate’s Ensemble to review');
    expect(pendingRowSummary(waiting(), ctx).note).toBeUndefined();
  });
});

describe('a narrow list gives up cells before the title', () => {
  const board = readFileSync(join(__dirname, '..', 'src', 'components', 'Activity', 'AttentionCards.tsx'), 'utf8');
  const under = pendingHideUnder();

  it('size goes first, then the author, then the reason; the classes carry the same numbers', () => {
    expect(PENDING_ROW_CELLS.map((c) => c.key)).toEqual(['size', 'author', 'reason']);
    expect(under.size).toBeGreaterThan(under.author);
    expect(under.author).toBeGreaterThan(under.reason);
    // With every cell drawn the list needs the title's minimum on top of them.
    const cells = PENDING_ROW_CELLS.reduce((n, c) => n + c.width + 10, 0);
    expect(under.size - cells).toBeGreaterThan(PENDING_MIN_TITLE);
    // Tailwind reads class names from the source, so they are spelled out: same numbers, minus one.
    expect(PENDING_HIDE_UNDER.size).toBe(`[@container(max-width:${under.size - 1}px)]:hidden`);
    expect(PENDING_HIDE_UNDER.author).toBe(`[@container(max-width:${under.author - 1}px)]:hidden`);
    // The reason is still read aloud, like the phone rule beside it.
    expect(PENDING_HIDE_UNDER.reason).toBe(`[@container(max-width:${under.reason - 1}px)]:sr-only`);
  });

  it('the row spells the widths the numbers were worked out from, and the list is the container', () => {
    const rem = (px: number): string => `w-[${px / 16}rem]`;
    const width = (key: string): number => PENDING_ROW_CELLS.find((c) => c.key === key)!.width;
    expect(board).toContain(`className={\`${rem(width('size'))} text-right \${PENDING_HIDE_UNDER.size}\`}`);
    expect(board).toContain(`className={\`${rem(width('author'))} text-ui-mute \${PENDING_HIDE_UNDER.author}\`}`);
    expect(board).toContain(`className={\`${rem(width('reason'))} shrink-0 truncate`);
    expect(board).toContain('reasonShown ? `max-md:sr-only ${PENDING_HIDE_UNDER.reason}` : \'sr-only\'');
    expect(board).toMatch(/<List id=\{LIST_ID\} label="Pending items"[^>]*className=\{PENDING_LIST_CONTAINER\}>/);
    expect(PENDING_LIST_CONTAINER).toBe('[container-type:inline-size]');
  });
});
