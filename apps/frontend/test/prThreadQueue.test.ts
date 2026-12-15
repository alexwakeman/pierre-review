// THE PR'S THREADS AS REVIEW ROWS (lib/prThreadQueue.ts): the group rule, the title, the posted copies and
// the tab's count.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend prThreadQueue
import { describe, expect, it } from 'vitest';
import {
  postedThreadRows,
  prThreadGroup,
  prThreadKindLine,
  prThreadMark,
  prThreadQueueItem,
  reviewTabOpenCount,
  threadTitle,
  worstOf,
  type PrThreadFacts,
} from '../src/lib/prThreadQueue.js';

const thread = (over: Partial<PrThreadFacts['thread']> = {}): PrThreadFacts['thread'] => ({
  id: 7,
  isResolved: false,
  derivedState: 'untouched',
  path: 'src/a.ts',
  comments: [{ id: 1, authorId: 2, body: 'Please rename this.', diffHunk: null, createdAt: '2026-12-01T00:00:00Z', url: null }],
  ...over,
});
const facts = (over: Partial<PrThreadFacts> = {}): PrThreadFacts => ({
  thread: thread(),
  judgement: null,
  isBot: false,
  worst: null,
  ...over,
});

describe('the group of a synced thread', () => {
  it('resolved on GitHub is Done, whatever the judgement says', () => {
    expect(prThreadGroup(facts({ thread: thread({ isResolved: true }), judgement: { validity: 'valid', addressed: 'not_addressed' } }))).toBe('done');
  });
  it('a judgement decides when there is one', () => {
    expect(prThreadGroup(facts({ judgement: { validity: 'valid', addressed: 'not_addressed' } }))).toBe('to_fix');
    expect(prThreadGroup(facts({ judgement: { validity: 'not_valid', addressed: 'not_addressed' } }))).toBe('minor');
    expect(prThreadGroup(facts({ judgement: { validity: 'valid', addressed: 'addressed' } }))).toBe('done');
  });
  it('a person\'s thread with no judgement is To fix, never Minor', () => {
    expect(prThreadGroup(facts())).toBe('to_fix');
    // "Not checked" on both scales is no judgement.
    expect(prThreadGroup(facts({ judgement: { validity: 'not_checked', addressed: 'not_checked' } }))).toBe('to_fix');
  });
  it('a bot\'s thread with no judgement goes by its worst ML severity', () => {
    expect(prThreadGroup(facts({ isBot: true, worst: 'critical' }))).toBe('to_fix');
    expect(prThreadGroup(facts({ isBot: true, worst: 'major' }))).toBe('to_fix');
    expect(prThreadGroup(facts({ isBot: true, worst: 'minor' }))).toBe('minor');
    expect(prThreadGroup(facts({ isBot: true, worst: 'nit' }))).toBe('minor');
    expect(prThreadGroup(facts({ isBot: true, worst: null }))).toBe('minor');
  });
  it('the likely-addressed heuristic is a mark, never Done', () => {
    const f = facts({ thread: thread({ derivedState: 'likely_addressed' }) });
    expect(prThreadGroup(f)).toBe('to_fix');
    expect(prThreadMark(f)).toBe('likely_addressed');
    expect(prThreadMark(facts({ thread: thread({ derivedState: 'likely_addressed', isResolved: true }) }))).toBeNull();
  });
  it('worstOf ranks critical first', () => {
    expect(worstOf(['nit', 'major', 'minor'])).toBe('major');
    expect(worstOf([])).toBeNull();
  });
});

describe('the row', () => {
  it('is titled by the first comment, as plain words', () => {
    expect(threadTitle('**Rename** `foo` here.\n\nMore.', 'x')).toBe('Rename foo here.');
    expect(threadTitle('', 'src/a.ts')).toBe('src/a.ts');
  });
  it('keeps a bot\'s italic label and adds the next line', () => {
    expect(threadTitle('_⚠️ Potential issue_\n\n**Full-table scan on events**\n\nDetails…', 'x')).toBe(
      'Potential issue — Full-table scan on events',
    );
  });
  it('carries the thread key, source and who', () => {
    const item = prThreadQueueItem(facts(), 'Robin');
    expect(item).toMatchObject({ id: 'thread:7', source: 'thread', group: 'to_fix', who: 'Robin', mark: null });
  });
  it('kind chips say bot, the comment count and outdated', () => {
    expect(prThreadKindLine({ comments: [{}, {}] as never, isOutdated: true }, true)).toBe('Reviewer thread · bot · 2 comments · outdated');
  });
});

describe('posted copies and the tab count', () => {
  it('maps a finding\'s posted thread to the finding row', () => {
    const m = postedThreadRows([{ id: 3, threadId: 7 }, { id: 4, threadId: null }, { id: 5, threadId: 7 }]);
    expect([...m]).toEqual([[7, 'finding:3']]);
  });
  it('counts open threads once: not a posted copy, not found addressed', () => {
    const threads = [
      { id: 1, isResolved: false },
      { id: 2, isResolved: true },
      { id: 3, isResolved: false }, // a finding's posted copy
      { id: 4, isResolved: false }, // the AI found it addressed
    ];
    expect(reviewTabOpenCount(undefined, threads)).toBe(3);
    const data = {
      review: null,
      // An ADDRESSED point (Done): its posted thread is not a row, and it counts as no open finding.
      teamView: { allFindings: [{ findingId: 9, threadId: 3, state: { kind: 'addressed' }, severity: 'warning', alsoRaisedBy: [] }] },
      currentThreadAssessments: [{ threadId: 4, validity: 'valid', addressed: 'addressed' }],
    } as never;
    expect(reviewTabOpenCount(data, threads)).toBe(1);
  });
});
