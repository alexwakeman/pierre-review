// THE STORY VIEW'S LEDGER, its pure half (lib/storyLedger.ts; docs/FRONTEND.md § The story view).
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend test/storyLedger.test.ts
import { describe, expect, it } from 'vitest';
import type { FlowDiagram } from '@pierre-review/shared';
import {
  commentTitle,
  criterionAsksHowToTest,
  criterionStartsOpen,
  criterionStatesFromCounts,
  criterionStatesWords,
  designStepPath,
  designSteps,
  howToTestQuestion,
  orderPrFacts,
  parseStorySideTab,
  shownStorySideTab,
  splitAutoCheckWords,
  storyCheckHeadline,
} from '../src/lib/storyLedger.js';

const counts = (over: Partial<Record<string, number>> = {}) =>
  ({ total: 3, met: 2, metOutsideCode: 0, partlyMet: 0, notMet: 0, unclear: 1, notChecked: 0, ...over }) as never;

describe('criteria', () => {
  it('rows not done start open; only "Can\'t tell" asks how to test', () => {
    expect(criterionStartsOpen('met')).toBe(false);
    expect(criterionStartsOpen('met_outside_code')).toBe(false);
    for (const s of ['partly_met', 'not_met', 'unclear', 'not_checked'] as const) expect(criterionStartsOpen(s)).toBe(true);
    expect(criterionAsksHowToTest('unclear')).toBe(true);
    expect(criterionAsksHowToTest('not_met')).toBe(false);
  });
  it('the question names the criterion', () => {
    expect(howToTestQuestion('AC3', 'The sync is no slower than today.')).toBe(
      'How can I test AC3 by hand: "The sync is no slower than today"? The code alone cannot show it.',
    );
  });
  it('one mark per criterion from the counts, in verdict order, and their words', () => {
    const states = criterionStatesFromCounts(counts());
    expect(states).toEqual(['met', 'met', 'unclear']);
    expect(criterionStatesWords(states)).toBe('2 met, 1 can’t tell');
    expect(criterionStatesFromCounts(null)).toEqual([]);
  });
  it('the headline says "criteria"; a richer coverage label is kept as it is', () => {
    expect(storyCheckHeadline(counts())).toBe('2 of 3 criteria met');
    expect(storyCheckHeadline(null)).toBeNull();
    expect(storyCheckHeadline(counts({ total: 0, met: 0, unclear: 0 }))).toBeNull();
  });
});

describe('the automatic check, short', () => {
  it('splits the long reason off for the ⓘ', () => {
    expect(splitAutoCheckWords({ label: 'Story check starts in 1m 14s — waiting 2 quiet minutes after api#113 joined the ticket', title: 't' })).toEqual({
      short: 'Story check starts in 1m 14s',
      detail: 'Waiting 2 quiet minutes after api#113 joined the ticket',
      title: 't',
    });
    expect(splitAutoCheckWords({ label: 'Story check starts within a minute', title: 't' })).toEqual({
      short: 'Story check starts within a minute',
      detail: null,
      title: 't',
    });
    expect(splitAutoCheckWords(null)).toBeNull();
  });
});

describe('the design as steps', () => {
  const flow: FlowDiagram = {
    participants: [
      { id: 'a', kind: 'service' as never, label: 'Sync scheduler', change: 'changed', pr: null },
      { id: 'b', kind: 'external' as never, label: 'GitHub GraphQL', change: 'unchanged', pr: null },
      { id: 'c', kind: 'database' as never, label: 'pull_requests', change: 'new', pr: null },
    ],
    steps: [
      { n: 2, from: 'a', to: 'c', kind: 'write', label: 'PR rows', pr: null, files: ['src/x.ts'] },
      { n: 1, from: 'a', to: 'b', kind: 'read', label: 'changed PRs', pr: null, files: [] },
      { n: 3, from: 'a', to: 'a', kind: 'validate', label: 'skip unchanged', pr: null, files: [] },
    ],
  };
  it('numbered in order, verb word, from → to, the receiving side\'s change', () => {
    const rows = designSteps(flow);
    expect(rows.map((r) => r.n)).toEqual([1, 2, 3]);
    expect(rows[0]).toMatchObject({ verb: 'Read', what: 'changed PRs', from: 'Sync scheduler', to: 'GitHub GraphQL', change: null });
    expect(rows[1]).toMatchObject({ verb: 'Write', change: 'new', files: ['src/x.ts'] });
    expect(rows[2]!.verb).toBe('Check');
    expect(designStepPath(rows[0]!)).toBe('Sync scheduler → GitHub GraphQL');
    expect(designStepPath(rows[2]!)).toBe('Sync scheduler');
  });
});

describe('one pull request line', () => {
  it('the stricter fact leads; equal tones keep their order', () => {
    const out = orderPrFacts([
      { key: 'review', text: 'AI review: Request changes', tone: 'bad' },
      { key: 'ci', text: 'CI passing', tone: 'ok' },
      { key: 'merge', text: 'ready to merge', tone: 'ok' },
    ]);
    expect(out.map((f) => f.key)).toEqual(['review', 'ci', 'merge']);
    const flipped = orderPrFacts([
      { key: 'review', text: 'AI review: Approve', tone: 'ok' },
      { key: 'ci', text: 'CI failing', tone: 'bad' },
      null,
      { key: 'merge', text: 'behind', tone: 'warn' },
    ]);
    expect(flipped.map((f) => f.key)).toEqual(['ci', 'merge', 'review']);
  });
});

describe('ticket comments as rows', () => {
  it('the first line, as plain words', () => {
    expect(commentTitle('\n**When** a PR rolls back, log [its number](http://x).\nMore.')).toBe('When a PR rolls back, log its number.');
    expect(commentTitle('- `a` item')).toBe('a item');
    expect(commentTitle('')).toBe('');
  });
});

describe('the side column tab', () => {
  it('parses the stored choice; Design only while there is a design', () => {
    expect(parseStorySideTab('design')).toBe('design');
    expect(parseStorySideTab('junk')).toBe('ticket');
    expect(parseStorySideTab(null)).toBe('ticket');
    expect(shownStorySideTab('design', false)).toBe('ticket');
    expect(shownStorySideTab('design', true)).toBe('design');
  });
});
