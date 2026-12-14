// THE AI REVIEW TAB'S QUEUE HELPERS (lib/reviewTabQueue.ts): the reader's own finding as a row, an older
// review's CI diagnosis, the kind lines, which row opens, the switcher's words, the posted state said
// once, and plain row titles.
import { describe, expect, it } from 'vitest';
import {
  ciKindLine,
  findingKindLine,
  initialOpenGroups,
  legacyCiQueueItem,
  ownFindingQueueItem,
  plainTitle,
  queueSelection,
  reraisedMark,
  reviewPostedLine,
  reviewSwitcherLabel,
  REVIEW_HISTORY_KEY,
  formatReviewRailOpen,
  parseReviewRailOpen,
  sonarKindLine,
  threadKindLine,
} from '../src/lib/reviewTabQueue.js';

describe('the reader’s own finding as a queue row', () => {
  it('groups by severity; praise is left out', () => {
    const f = (severity: 'blocker' | 'warning' | 'question' | 'nit' | 'praise') => ({ id: 7, title: 'T', severity });
    expect(ownFindingQueueItem(f('blocker'), { posted: true, who: 'Claude' })?.group).toBe('blocker');
    expect(ownFindingQueueItem(f('warning'), { posted: true, who: 'Claude' })?.group).toBe('to_fix');
    expect(ownFindingQueueItem(f('question'), { posted: true, who: 'Claude' })?.group).toBe('question');
    expect(ownFindingQueueItem(f('nit'), { posted: true, who: 'Claude' })?.group).toBe('minor');
    expect(ownFindingQueueItem(f('praise'), { posted: true, who: 'Claude' })).toBeNull();
  });
  it('id follows the picker keys; the earlier comment it raises again wins the mark, else "Not posted"', () => {
    const f = { id: 7, title: 'T', severity: 'warning' as const };
    expect(ownFindingQueueItem(f, { posted: true, who: 'Claude' })).toEqual({
      id: 'finding:7',
      source: 'ai',
      group: 'to_fix',
      title: 'T',
      who: 'Claude',
      mark: null,
    });
    expect(ownFindingQueueItem(f, { posted: false, who: null })?.mark).toBe('not_posted');
    expect(ownFindingQueueItem(f, { posted: false, who: null, reraised: 'not_addressed' })?.mark).toBe('still_open');
    expect(ownFindingQueueItem(f, { posted: true, who: null, reraised: 'partly_addressed' })?.mark).toBe('partly_done');
  });
  it('reraisedMark maps the existing statuses', () => {
    expect(reraisedMark('reply_disputed')).toBe('still_open');
    expect(reraisedMark(null)).toBeNull();
  });
});

describe('an older review’s CI diagnosis', () => {
  it('is to fix, titled by its cause, else "<check> failed"', () => {
    expect(legacyCiQueueItem({ checkName: 'unit', jobId: 3, cause: 'Snapshot drift\nmore' })).toEqual({
      id: 'ci:legacy:unit:3',
      source: 'ci',
      group: 'to_fix',
      title: 'Snapshot drift',
      who: 'unit',
      mark: null,
    });
    expect(legacyCiQueueItem({ checkName: 'lint', jobId: null, cause: null }).title).toBe('lint failed');
  });
});

describe('kind lines', () => {
  it('say the kind and the facts, in the app’s words', () => {
    expect(findingKindLine({ severity: 'blocker', lens: null })).toBe('AI finding · Blocker');
    expect(findingKindLine({ severity: 'nit', lens: null, unlabelled: true }, ['Resolved on GitHub', null])).toBe(
      'AI finding · Resolved on GitHub',
    );
    expect(threadKindLine({ authorIsBot: true, commentCount: 3 })).toBe('Reviewer thread · bot · 3 comments');
    expect(threadKindLine({ authorIsBot: false, commentCount: 1 })).toBe('Reviewer thread');
    expect(sonarKindLine({ type: 'CODE_SMELL', severity: 'critical', effort: '7min' })).toBe(
      'SonarCloud · Code smell · Critical · 7min to fix',
    );
    expect(ciKindLine({ status: 'not_checked', category: null, checkName: 'unit' })).toBe('CI · Not checked · unit');
  });
});

describe('which row opens', () => {
  const rows = [
    { id: 'a', group: 'done' as const },
    { id: 'b', group: 'question' as const },
    { id: 'c', group: 'to_fix' as const },
  ];
  it('the picked row while listed, else the first open row by group order, else the first row', () => {
    expect(queueSelection(rows, 'b')).toBe('b');
    expect(queueSelection(rows, 'gone')).toBe('c');
    expect(queueSelection(rows, null)).toBe('c');
    expect(queueSelection([{ id: 'a', group: 'done' }], null)).toBe('a');
    expect(queueSelection([], 'x')).toBeNull();
    // A Question opens before a Minor.
    expect(queueSelection([{ id: 'm', group: 'minor' }, { id: 'q', group: 'question' }], null)).toBe('q');
  });
  it('Done starts closed', () => {
    expect(initialOpenGroups()).toEqual({ blocker: true, to_fix: true, question: true, minor: true, done: false });
  });
});

describe('the review switcher', () => {
  const items = [
    { key: 'own-3', target: { kind: 'own' } },
    { key: 'dec-1', target: null },
    { key: 'own-2', target: { kind: 'own' } },
  ];
  it('counts from the oldest, over the reviews that open', () => {
    expect(reviewSwitcherLabel(items, 'own-3')).toBe('Review 2 of 2');
    expect(reviewSwitcherLabel(items, 'own-2')).toBe('Review 1 of 2');
    expect(reviewSwitcherLabel(items, 'nope')).toBe('Reviews');
    expect(reviewSwitcherLabel([{ key: 'own-1', target: {} }], 'nope')).toBeNull();
    expect(reviewSwitcherLabel([], null)).toBeNull();
  });
  it('the history rail starts closed and remembers what the reader chose', () => {
    expect(REVIEW_HISTORY_KEY).toBe('ensemble.reviewHistoryRail');
    expect(parseReviewRailOpen(null)).toBe(false);
    expect(parseReviewRailOpen('junk')).toBe(false);
    expect(parseReviewRailOpen(formatReviewRailOpen(true))).toBe(true);
    expect(parseReviewRailOpen(formatReviewRailOpen(false))).toBe(false);
  });
});

describe('the posted state, said once', () => {
  const when = (iso: string): string => `at ${iso}`;
  it('auto post, a post by hand, or not posted', () => {
    expect(reviewPostedLine({ postedAt: 'x', autoPost: { status: 'posted', at: 'y' } }, when)).toBe('Posted automatically · at y');
    expect(reviewPostedLine({ postedAt: 'x', autoPost: { status: 'failed', at: 'y' } }, when)).toBe('Posted · at x');
    expect(reviewPostedLine({ postedAt: null, autoPost: null }, when)).toBe('Not posted');
  });
});

describe('plain row titles', () => {
  it('drop markdown marks and an emoji lead', () => {
    expect(plainTitle('_⚠️ Potential issue_ — `botUserIds()` runs a scan')).toBe('Potential issue — botUserIds() runs a scan');
    expect(plainTitle('**Suggestion**: hoist the parse')).toBe('Suggestion: hoist the parse');
    expect(plainTitle('🛠️ Refactor suggestion')).toBe('Refactor suggestion');
    expect(plainTitle('See [the docs](https://x.y) for is_bot_overridden')).toBe('See the docs for is_bot_overridden');
    expect(plainTitle('snake_case_name stays')).toBe('snake_case_name stays');
  });
});
