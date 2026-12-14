// THE AI FIX TAB'S SCREEN FOLDS (src/lib/aiFixView.ts): the step bar, the receipt, its headline, the
// "Fix the N next" key match, the push bar's words, the work. Each only READS fields the tab already has.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AiFix, AiFixPickerItem, AiFixReviewItem, SandboxConversationItem } from '@pierre-review/shared';
import {
  defaultBranchName,
  fixHeadline,
  fixLedger,
  fixSteps,
  ledgerItemText,
  nextFixKeys,
  pickerRowTitle,
  plainWords,
  pushTargetOffReason,
  recentActivity,
  wholeSentences,
  workTurns,
} from '../src/lib/aiFixView.js';
import { pickerItemRef } from '../src/components/AiFix/fixPickerModel.js';

const item = (ref: string, kind: AiFixReviewItem['kind'], title: string, extra: Partial<AiFixReviewItem> = {}): AiFixReviewItem => ({
  ref,
  kind,
  title,
  path: null,
  line: null,
  findingId: null,
  threadId: null,
  ticketIndex: null,
  included: true,
  ...extra,
});

const items: AiFixReviewItem[] = [
  item('F1', 'finding', 'New columns have no migration', { findingId: 11 }),
  item('F2', 'finding', 'One INSERT per comment', { findingId: 12 }),
  item('T1', 'thread', '@morgan-diaz: Can we batch these inserts?', { threadId: 7 }),
  item('T2', 'thread', '@coderabbitai (bot): _⚠️ Potential issue_ — `botUserIds()` runs a full-table scan. Consider caching the id…', { threadId: 8 }),
  item('Q1', 'sonar_issue', 'Remove this useless assignment', { path: 'a.ts', line: 4 }),
  item('C1', 'ci_failure', 'lint: unused import', { path: null, line: null }),
  item('S1-AC2', 'story', 'A migration', { ticketIndex: 0 }),
  item('MERGE', 'merge_conflicts', 'Resolve merge conflicts with main'),
  item('F3', 'finding', 'Over budget', { findingId: 13, included: false }),
];

const fix: Pick<AiFix, 'reviewItems' | 'changeReport'> = {
  reviewItems: items,
  changeReport: {
    changes: [{ path: 'db/0126.sql', summary: 'Adds `is_bot`.', refs: ['F1'] }],
    unaddressed: [{ ref: 'T1', reason: 'Deferred to **PLAT-319**.' }],
    notReported: ['F2', 'T2', 'Q1', 'C1', 'S1-AC2', 'MERGE'],
  },
};

describe('plain words', () => {
  it('takes markdown marks, a leading emoji and a bot’s label lead off', () => {
    expect(plainWords('_⚠️ Potential issue_ — `botUserIds()` runs a full-table scan')).toBe('botUserIds() runs a full-table scan');
    expect(plainWords('**Suggestion** — the `from`/`to` bounds are parsed twice')).toBe('the from/to bounds are parsed twice');
    expect(plainWords('A [link](https://x) and *stress*')).toBe('A link and stress');
  });
  it('a clipped title is cut back to its last whole sentence; with none the clip stays', () => {
    expect(wholeSentences('First sentence here. Second one is cut…')).toBe('First sentence here.');
    expect(wholeSentences('No sentence end at all and cut…')).toBe('No sentence end at all and cut…');
    expect(wholeSentences('Not clipped.')).toBe('Not clipped.');
  });
  it('a thread’s "@login: " lead becomes who, the rest plain words', () => {
    expect(ledgerItemText(items[3]!)).toEqual({ title: 'botUserIds() runs a full-table scan.', who: 'coderabbitai' });
    expect(ledgerItemText(items[0]!)).toEqual({ title: 'New columns have no migration', who: null });
    expect(pickerRowTitle({ section: 'judged_threads', label: '@sam: Is it **indexed**?' })).toBe('Is it indexed?');
  });
});

describe('fixLedger — every asked item in ONE outcome group', () => {
  const l = fixLedger(fix)!;
  it('fixed by a change, left on purpose with the reason, left out by the budget, the rest nothing reported', () => {
    const g = Object.fromEntries(l.rows.map((r) => [r.ref, r.group]));
    expect(g).toEqual({
      F1: 'fixed',
      T1: 'left_on_purpose',
      F2: 'nothing_reported',
      T2: 'nothing_reported',
      Q1: 'nothing_reported',
      C1: 'nothing_reported',
      'S1-AC2': 'nothing_reported',
      MERGE: 'nothing_reported',
      F3: 'left_out',
    });
    expect(l.rows.find((r) => r.ref === 'T1')!.reason).toBe('Deferred to PLAT-319.');
    expect(l.rows.find((r) => r.ref === 'F1')!.files).toEqual(['db/0126.sql']);
    // Drawn in group order.
    expect(l.rows.map((r) => r.group)).toEqual([...l.rows.map((r) => r.group)].sort((a, b) => ['fixed', 'left_on_purpose', 'nothing_reported', 'left_out'].indexOf(a) - ['fixed', 'left_on_purpose', 'nothing_reported', 'left_out'].indexOf(b)));
  });
  it('the headline counts every asked item; zeros are left out of the tail', () => {
    expect(fixHeadline(l)).toEqual({ headline: '1 of 9 fixed', tail: '1 left on purpose, 6 with nothing reported, 1 left out' });
    const all = fixLedger({ reviewItems: [items[0]!], changeReport: fix.changeReport })!;
    expect(fixHeadline(all)).toEqual({ headline: '1 of 1 fixed', tail: '' });
  });
  it('no report at all reads as nothing reported; no item list is no ledger', () => {
    expect(fixLedger({ reviewItems: [items[0]!], changeReport: null })!.rows[0]!.group).toBe('nothing_reported');
    expect(fixLedger({ reviewItems: null, changeReport: null })).toBeNull();
    expect(fixLedger({ reviewItems: [], changeReport: null })).toBeNull();
  });
});

describe('fixLedger — the RUNNING fix, from what the agent says per item', () => {
  const at = '2026-12-13T10:00:00.000Z';
  const progress = {
    items: [
      { ref: 'F2', state: 'working' as const, reason: null, at },
      { ref: 'T2', state: 'fixed' as const, reason: null, at },
      { ref: 'Q1', state: 'left' as const, reason: 'The value **is** read later.', at },
      // A ref outside the item list (the server drops these; the fold ignores one anyway), and a left-out item.
      { ref: 'X9', state: 'fixed' as const, reason: null, at },
      { ref: 'F3', state: 'fixed' as const, reason: null, at },
    ],
    updates: 5,
    dropped: 0,
  };
  const running = { reviewItems: items, changeReport: null };

  it('Working on · Fixed · Left on purpose (with the reason) · Waiting · Left out, in that order', () => {
    const l = fixLedger(running, { running: true, progress })!;
    expect(l.running).toBe(true);
    const g = Object.fromEntries(l.rows.map((r) => [r.ref, r.group]));
    expect(g).toEqual({ F2: 'working', T2: 'fixed', Q1: 'left_on_purpose', F1: 'waiting', T1: 'waiting', C1: 'waiting', 'S1-AC2': 'waiting', MERGE: 'waiting', F3: 'left_out' });
    expect(l.rows.map((r) => r.group)).toEqual(['working', 'fixed', 'left_on_purpose', 'waiting', 'waiting', 'waiting', 'waiting', 'waiting', 'left_out']);
    expect(l.rows.find((r) => r.ref === 'Q1')!.reason).toBe('The value is read later.');
    expect(fixHeadline(l)).toEqual({ headline: 'Fixing 8 items', tail: '1 fixed, 1 left on purpose' });
  });

  it('before the agent says anything: every asked item waits, and the headline has no tail', () => {
    const l = fixLedger(running, { running: true, progress: null })!;
    expect(new Set(l.rows.map((r) => r.group))).toEqual(new Set(['waiting', 'left_out']));
    expect(fixHeadline(l)).toEqual({ headline: 'Fixing 8 items', tail: '' });
    expect(fixLedger({ reviewItems: null, changeReport: null }, { running: true, progress })).toBeNull();
  });

  it('a follow-up turn: an item the agent has not spoken of yet keeps the earlier report\'s outcome', () => {
    const l = fixLedger(fix, { running: true, progress: { items: [{ ref: 'F2', state: 'working', reason: null, at }], updates: 1, dropped: 0 } })!;
    const g = Object.fromEntries(l.rows.map((r) => [r.ref, r.group]));
    expect(g.F1).toBe('fixed');
    expect(g.T1).toBe('left_on_purpose');
    expect(g.F2).toBe('working');
    expect(g.C1).toBe('waiting');
  });

  it('FINISHED with no report: what the agent said stays, marked as said; "working" and silence read nothing reported', () => {
    const l = fixLedger(running, { progress })!;
    expect(l.running).toBe(false);
    const by = Object.fromEntries(l.rows.map((r) => [r.ref, r]));
    expect([by.T2!.group, by.T2!.said, by.T2!.files]).toEqual(['fixed', true, []]);
    expect([by.Q1!.group, by.Q1!.said]).toEqual(['left_on_purpose', true]);
    expect([by.F2!.group, by.F2!.said]).toEqual(['nothing_reported', false]);
    expect([by.F1!.group, by.F1!.said]).toEqual(['nothing_reported', false]);
    expect(by.F3!.group).toBe('left_out');
    expect(l.said).toBe(2);
    // ⚠ The headline counts the REPORT: what was only said during the run is counted apart, never as fixed.
    expect(fixHeadline(l)).toEqual({ headline: '0 of 9 fixed', tail: '2 as said during the run, 6 with nothing reported, 1 left out' });
  });

  it('⚠ THE REPORT IS THE RECORD: a report\'s outcome wins over what the agent said', () => {
    const l = fixLedger(fix, { progress: { items: [{ ref: 'F1', state: 'left', reason: 'No.', at }, { ref: 'T1', state: 'fixed', reason: null, at }], updates: 2, dropped: 0 } })!;
    const by = Object.fromEntries(l.rows.map((r) => [r.ref, r]));
    expect([by.F1!.group, by.F1!.said, by.F1!.files]).toEqual(['fixed', false, ['db/0126.sql']]);
    expect([by.T1!.group, by.T1!.said, by.T1!.reason]).toEqual(['left_on_purpose', false, 'Deferred to PLAT-319.']);
    expect(l.said).toBe(0);
    // "Fix the N next" reads the report alone.
    expect(nextFixKeys(fix, null)).toEqual([]);
  });
});

describe('nextFixKeys — "Fix the N next" matches picker keys from existing data', () => {
  const p = (key: string, section: AiFixPickerItem['section'], label = '', path: string | null = null, line: number | null = null): AiFixPickerItem => ({
    key,
    section,
    label,
    detail: null,
    path,
    line,
    severity: null,
    defaultIncluded: true,
    chars: 10,
  });
  const preview = {
    items: [
      p('finding:11', 'findings'),
      p('finding:12', 'findings'),
      p('finding:13', 'findings'),
      p('thread:8', 'judged_threads'),
      p('sonar:AX1', 'sonar', 'Remove this useless assignment', 'a.ts', 4),
      p('ci:5', 'ci_failures', 'lint: unused import'),
      p('story:0:AC2', 'story'),
      p('conflict:merge', 'conflicts'),
    ],
  };
  it('keys every item with no outcome (nothing reported, left out); never a fixed or left-on-purpose one', () => {
    expect(nextFixKeys(fix, preview)).toEqual(['finding:12', 'thread:8', 'sonar:AX1', 'ci:5', 'story:0:AC2', 'conflict:merge', 'finding:13']);
  });
  it('an item the picker no longer lists, or a title that does not match, is left out', () => {
    expect(nextFixKeys(fix, { items: [p('finding:12', 'findings'), p('sonar:AX1', 'sonar', 'Other words', 'a.ts', 4)] })).toEqual(['finding:12']);
    expect(nextFixKeys(fix, null)).toEqual([]);
  });
});

describe('fixSteps — Choose · Plan · Fix · Check · Push', () => {
  const states = (s: ReturnType<typeof fixSteps>): string => s.map((x) => `${x.id}:${x.state}:${x.fact}`).join(' ');
  it('choosing: Choose current with the ticks; Plan skipped unless Plan first is ticked', () => {
    expect(states(fixSteps({ choosing: true, picked: 3, listed: 17, planFirst: false, fix: null, session: null, starting: false, pushable: false }))).toBe(
      'choose:current:3 of 17 ticked plan:skipped:skipped fix:waiting:waiting check:waiting:waiting push:waiting:waiting',
    );
    expect(fixSteps({ choosing: true, picked: 3, listed: 17, planFirst: true, fix: null, session: null, starting: false, pushable: false })[1]).toMatchObject({ state: 'waiting', fact: 'next' });
  });
  const base = {
    status: 'succeeded' as const,
    seed: 'review' as const,
    reviewItems: items,
    plan: null,
    loop: null,
    pushedAt: null,
    pushing: false,
    filesChanged: ['a'],
  };
  const conv: SandboxConversationItem[] = [
    { kind: 'tool', id: '1', tool: 'Read', summary: 'a.ts', ok: true, output: null, at: '' },
    { kind: 'agent', id: '2', text: 'My plan:\n1. Do **it**.', at: '' },
    { kind: 'turn', id: '3', turn: 1, mode: 'chat', outcome: 'done', costUsd: null, at: '' },
    { kind: 'tool', id: '4', tool: 'Bash', summary: 'pnpm test', ok: null, output: null, at: '' },
    { kind: 'turn', id: '5', turn: 2, mode: 'build', outcome: 'done', costUsd: null, at: '' },
  ];
  it('finished: every step done, the plan read off the chat turns, Push ready when there is something to push', () => {
    const s = fixSteps({ choosing: false, fix: base, session: { phase: 'built', live: false, mode: 'build', conversation: conv }, starting: false, pushable: true });
    expect(states(s)).toBe('choose:done:9 items plan:done:1 turn fix:done:1 turn check:done:in the log push:current:ready');
    const nothing = fixSteps({ choosing: false, fix: base, session: null, starting: false, pushable: false });
    expect(nothing[1]).toMatchObject({ state: 'skipped', fact: 'skipped' });
    expect(nothing[4]).toMatchObject({ state: 'skipped', fact: 'nothing to push' });
    expect(fixSteps({ choosing: false, fix: base, session: null, starting: false, pushable: true, checksLine: 'Tests: 3 passed' })[3]).toMatchObject({ state: 'done', fact: '3 passed' });
  });
  it('running: Fix current with the turn; planning: Plan current; pushed: Push done', () => {
    const running = fixSteps({ choosing: false, fix: { ...base, status: 'running' }, session: { phase: 'building', live: true, mode: 'build', conversation: conv }, starting: false, pushable: false });
    expect(running[2]).toMatchObject({ state: 'current', fact: 'turn 2' });
    expect(running[4]).toMatchObject({ state: 'waiting' });
    const planning = fixSteps({ choosing: false, fix: { ...base, status: 'running' }, session: { phase: 'ready', live: true, mode: 'chat', conversation: conv.slice(0, 3) }, starting: false, pushable: false });
    expect(planning[1]).toMatchObject({ state: 'current', fact: '1 turn' });
    expect(planning[2]).toMatchObject({ state: 'waiting' });
    expect(fixSteps({ choosing: false, fix: { ...base, pushedAt: 'x' }, session: null, starting: false, pushable: true })[4]).toMatchObject({ state: 'done', fact: 'pushed' });
    expect(fixSteps({ choosing: false, fix: { ...base, status: 'failed' }, session: null, starting: false, pushable: false })[2]).toMatchObject({ state: 'current', fact: 'failed' });
  });
});

describe('the push bar’s words', () => {
  it('says why the PR’s branch is off, in words', () => {
    expect(pushTargetOffReason({ canPushSameBranch: true, isFork: false, maintainerCanModify: false }, true)).toBeNull();
    expect(pushTargetOffReason({ canPushSameBranch: false, isFork: true, maintainerCanModify: false }, true)).toBe('The PR head is a fork you cannot push to.');
    expect(pushTargetOffReason(null, true)).toMatch(/GitHub did not say/);
    expect(pushTargetOffReason(null, false)).toMatch(/write access/);
  });
  it('fills the new branch in: the server’s suggestion, else the same rule over the head ref', () => {
    expect(defaultBranchName({ suggestedBranch: 'feat-ai-fix' }, 'x', 1)).toBe('feat-ai-fix');
    expect(defaultBranchName(null, 'PLAT-292 upsert', 113)).toBe('PLAT-292-upsert-ai-fix');
    expect(defaultBranchName(null, null, 113)).toBe('pr-113-ai-fix');
  });
});

describe('the work, short', () => {
  const conv: SandboxConversationItem[] = [
    { kind: 'tool', id: '1', tool: 'Read', summary: 'a.ts', ok: true, output: null, at: '' },
    { kind: 'agent', id: '2', text: 'My plan:\n1. Add the **migration**.', at: '' },
    { kind: 'turn', id: '3', turn: 1, mode: 'chat', outcome: 'done', costUsd: null, at: '' },
    { kind: 'tool', id: '4', tool: 'Bash', summary: 'pnpm test', ok: null, output: null, at: '' },
  ];
  it('recent activity: tool calls and what the agent said, newest last', () => {
    expect(recentActivity(conv, 2)).toEqual([
      { id: '2', state: 'said', text: 'My plan:' },
      { id: '4', state: 'running', text: 'Bash pnpm test' },
    ]);
  });
  it('one entry per finished turn: its tool calls and its lead line', () => {
    expect(workTurns(conv)).toEqual([{ id: '3', label: 'Turn 1 · Plan', outcome: 'done', tools: 1, said: 'My plan: Add the migration.' }]);
  });
});

describe('the picker', () => {
  it('shows a ticket item’s own ref, and guesses no other ref', () => {
    expect(pickerItemRef('story:0:AC3')).toBe('S1-AC3');
    expect(pickerItemRef('finding:12')).toBeNull();
  });
  it('draws a row per item and the picked one in a pane with the review’s own card, no tick box in a card', () => {
    const src = readFileSync(fileURLToPath(new URL('../src/components/AiFix/FixPicker.tsx', import.meta.url)), 'utf8');
    expect(src).toMatch(/<QueueRow\b/);
    // A preset ticks a same-issue set whole (the preview's sets).
    expect(src).toMatch(/pickerPresetOverrides\(preview\.items, p, preview\.sameIssueSets \?\? \[\]\)/);
    expect(src).not.toMatch(/selection=\{/);
  });
});
