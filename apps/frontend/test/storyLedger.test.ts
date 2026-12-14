// THE STORY VIEW'S LEDGER, its pure half (lib/storyLedger.ts; docs/FRONTEND.md § The story view).
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend test/storyLedger.test.ts
import { describe, expect, it } from 'vitest';
import { criterionConfirmationKey, foldCriterionConfirmations, type FlowDiagram } from '@pierre-review/shared';
import {
  commentTitle,
  handMarkWords,
  storyHandHeadline,
  storyStateMarks,
  storyStateMarksWords,
  storyVerdict,
  storyVerdictWords,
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

// ---- "Confirmed by hand" (shared criterion-confirmations.ts; the story view's marks and words) ----
describe('confirmed by hand on the story view', () => {
  const conf = (text: string) => ({
    id: 1,
    workspaceId: 1,
    ident: 'jira:acme#A-1',
    criterionKey: criterionConfirmationKey(text),
    ref: 'AC1',
    text,
    login: 'dana',
    confirmedAt: '2026-12-01T10:00:00.000Z',
    ticketReviewId: 3,
  });
  const criteria = [
    { ref: 'AC1', text: 'Exports a CSV', status: 'met' as const },
    { ref: 'AC2', text: 'Loads in under 2 s', status: 'unclear' as const },
    { ref: 'AC3', text: 'Logo matches the guide', status: 'not_met' as const },
  ];

  it('a confirmed "Can’t tell" gets the hand mark; a disputed one keeps the check’s mark', () => {
    const fold = foldCriterionConfirmations(criteria, [conf('Loads in under 2 s'), conf('Logo matches the guide')]);
    const marks = storyStateMarks(criteria, fold);
    expect(marks).toEqual([{ kind: 'check', status: 'met' }, { kind: 'hand' }, { kind: 'check', status: 'not_met' }]);
    expect(storyStateMarksWords(marks)).toBe('1 met, 1 not met, 1 confirmed by hand');
    // The check's headline never moves; the hand words are their own clause.
    expect(storyCheckHeadline({ met: 1, partlyMet: 0, notMet: 1, unclear: 1, notChecked: 0, total: 3 })).toBe('1 of 3 criteria met');
    expect(storyHandHeadline(fold)).toBe('1 confirmed by hand · the check disagrees with 1 hand confirmation');
  });

  it('proof wins; unloaded confirmations say nothing (never a false "none")', () => {
    const fold = foldCriterionConfirmations([{ ...criteria[1]!, status: 'met' }], [conf('Loads in under 2 s')]);
    expect(storyStateMarks([{ ...criteria[1]!, status: 'met' }], fold)).toEqual([{ kind: 'check', status: 'met' }]);
    expect(storyHandHeadline(fold)).toBeNull();
    expect(storyHandHeadline(null)).toBeNull();
    expect(storyStateMarks(criteria, null).every((m) => m.kind === 'check')).toBe(true);
  });

  it('ONE verdict for the state line: all pass, partial coverage, not covered; a hand confirmation passes', () => {
    const check = (...st: Array<'met' | 'met_outside_code' | 'partly_met' | 'not_met' | 'unclear' | 'not_checked'>) =>
      st.map((status) => ({ kind: 'check' as const, status }));
    expect(storyVerdict([])).toBeNull();
    expect(storyVerdictWords([])).toBeNull();
    expect(storyVerdict(check('met', 'met_outside_code'))).toBe('all');
    expect(storyVerdict(check('met', 'unclear'))).toBe('partial');
    expect(storyVerdict(check('partly_met', 'not_met'))).toBe('partial');
    expect(storyVerdict(check('not_met', 'unclear'))).toBe('none');
    // Nothing judged is not "not covered".
    expect(storyVerdict(check('not_checked', 'not_checked'))).toBe('unknown');
    // The reader confirmed the one "Can't tell": every criterion passes.
    const all = storyStateMarks(criteria.slice(0, 2), foldCriterionConfirmations(criteria.slice(0, 2), [conf('Loads in under 2 s')]));
    expect(storyVerdict(all)).toBe('all');
    expect(storyVerdictWords(all)).toBe('All criteria pass: 1 met, 1 confirmed by hand');
    // ⚠ A "Not met" the reader confirmed stays not met: the check's finding is never overridden.
    const disputed = storyStateMarks(criteria, foldCriterionConfirmations(criteria, [conf('Loads in under 2 s'), conf('Logo matches the guide')]));
    expect(storyVerdict(disputed)).toBe('partial');
    expect(storyVerdictWords(disputed)).toBe('Partial coverage: 1 met, 1 not met, 1 confirmed by hand');
    expect(storyVerdict([{ kind: 'hand' }, { kind: 'hand' }])).toBe('all');
  });

  it('the row line names who, and says the check beside it', () => {
    const c = conf('x');
    expect(handMarkWords({ relation: 'confirmed', confirmation: c })).toEqual({ lead: 'Confirmed by hand by dana', check: 'The check can’t tell from the code.' });
    expect(handMarkWords({ relation: 'disputed', confirmation: { ...c, login: null } })).toEqual({ lead: 'Confirmed by hand by you', check: 'The latest check disagrees.' });
    // A "Not checked" criterion is not "can't tell": the line never claims the check looked.
    expect(handMarkWords({ relation: 'confirmed', confirmation: c }, 'not_checked').check).toBe('The check has not judged it.');
  });
});
