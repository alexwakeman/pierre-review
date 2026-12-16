// THE REVIEW QUEUE'S FIVE GROUPS (lib/reviewQueue.ts): Blocker, To fix, Question, Minor, Done — one group
// per item, whatever it came from, by the app's existing folds (`isThreadToFix`, the team fold's
// point state, `partitionFollowUp`).
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend reviewQueue
import { describe, expect, it } from 'vitest';
import type {
  AiFixPickerItem,
  CiReviewItem,
  ClaudeFollowUpItem,
  ClaudeTeamPoint,
  ClaudeThreadAssessment,
  SonarIssue,
} from '@pierre-review/shared';
import {
  ciQueueItem,
  filterQueue,
  findingSeverityGroup,
  followUpGroup,
  followUpMark,
  groupQueue,
  pickerItemGroup,
  pickerPresetOverrides,
  pickerQueueItem,
  pointGroup,
  pointMark,
  pointQueueItem,
  QUEUE_GROUP_ORDER,
  queueCounts,
  queueCountsSentence,
  queueSourceCounts,
  sonarGroup,
  sonarSeverityGroup,
  sonarQueueItem,
  threadGroup,
  threadMark,
  threadQueueItem,
} from '../src/lib/reviewQueue.js';

const you = { you: true, poster: null };

const point = (over: Partial<ClaudeTeamPoint> = {}): ClaudeTeamPoint => ({
  findingId: 1,
  reviewId: 10,
  origin: 'own',
  author: you,
  providers: ['claude'],
  path: 'src/a.ts',
  line: 3,
  severity: 'warning',
  title: 'A finding',
  body: 'Body',
  raisedAt: '2026-12-01T00:00:00Z',
  headSha: 'abc',
  githubUrl: null,
  threadId: null,
  posted: true,
  ignored: false,
  state: { kind: 'open' },
  alsoRaisedBy: [],
  ...over,
});

const thread = (over: Partial<ClaudeThreadAssessment> = {}): ClaudeThreadAssessment => ({
  ref: 'R1',
  threadId: 5,
  sent: true,
  carried: false,
  authorLogin: 'sam-carter',
  authorIsBot: false,
  path: 'src/q.ts',
  line: 9,
  excerpt: 'Is the EXISTS subquery indexed?\nCould be slow.',
  commentCount: 1,
  lastCommentAt: null,
  url: null,
  validity: 'valid',
  addressed: 'not_addressed',
  explanation: null,
  draftReply: null,
  assessedAtHead: 'abc',
  ...over,
});

const sonar = (over: Partial<SonarIssue> = {}): SonarIssue =>
  ({
    key: 'AX1',
    kind: 'issue',
    rule: 'typescript:S1854',
    ruleName: 'Unused assignment',
    severity: 'major',
    type: 'CODE_SMELL',
    message: 'Remove this useless assignment to variable "from".',
    path: 'src/t.ts',
    line: 41,
    endLine: 41,
    effort: '5min',
    tags: [],
    securityCategory: null,
    whyIsThisAnIssue: null,
    howToFix: null,
    ...over,
  }) as SonarIssue;

const followUp = (over: Partial<ClaudeFollowUpItem> = {}): ClaudeFollowUpItem => ({
  ref: 'P1',
  priorFindingId: 7,
  sent: true,
  carried: false,
  status: 'not_addressed',
  explanation: null,
  path: 'src/a.ts',
  line: 1,
  side: 'RIGHT',
  severity: 'warning',
  title: 'Earlier',
  reraisedFindingId: null,
  ...over,
});

const pickerItem = (over: Partial<AiFixPickerItem> = {}): AiFixPickerItem => ({
  key: 'finding:1',
  section: 'findings',
  label: 'A finding',
  detail: null,
  path: null,
  line: null,
  severity: 'warning',
  defaultIncluded: true,
  chars: 100,
  ...over,
});

describe('findings', () => {
  it('an open finding groups by severity: a question is a Question, a nit or no severity Minor; praise is not in the queue', () => {
    expect(findingSeverityGroup('blocker')).toBe('blocker');
    expect(findingSeverityGroup('warning')).toBe('to_fix');
    expect(findingSeverityGroup('question')).toBe('question');
    expect(findingSeverityGroup('nit')).toBe('minor');
    expect(findingSeverityGroup(null)).toBe('minor');
    expect(findingSeverityGroup('praise')).toBeNull();
  });

  it('a closed point (addressed, no longer applies, resolved on GitHub) is done, whatever its severity', () => {
    expect(pointGroup(point({ severity: 'blocker' }))).toBe('blocker');
    expect(pointGroup(point({ severity: 'blocker', state: { kind: 'resolved_on_github' } }))).toBe('done');
    expect(pointGroup(point({ state: { kind: 'addressed', by: you, at: '2026-12-01T00:00:00Z', reviewId: 2 } }))).toBe('done');
    expect(pointGroup(point({ state: { kind: 'no_longer_applies', by: you, at: '2026-12-01T00:00:00Z', reviewId: 2 } }))).toBe('done');
  });

  it('marks: still open, partly done, not posted — only on an open point', () => {
    expect(pointMark(point({ state: { kind: 'open', resolvedOnGithub: true } }))).toBe('still_open');
    expect(pointMark(point(), 'not_addressed')).toBe('still_open');
    expect(pointMark(point(), 'reply_disputed')).toBe('still_open');
    expect(pointMark(point(), 'partly_addressed')).toBe('partly_done');
    expect(pointMark(point({ posted: false }))).toBe('not_posted');
    expect(pointMark(point({ posted: false, origin: 'teammate' }))).toBeNull();
    expect(pointMark(point())).toBeNull();
    expect(pointMark(point({ posted: false, state: { kind: 'resolved_on_github' } }))).toBeNull();
  });

  it('builds a row keyed like the fix picker', () => {
    expect(pointQueueItem(point({ findingId: 42, severity: 'blocker' }))).toEqual({
      id: 'finding:42',
      source: 'ai',
      group: 'blocker',
      title: 'A finding',
      // The reader's own run is never named on the row.
      who: null,
      mark: null,
    });
    // A teammate is named by default.
    expect(
      pointQueueItem(point({ origin: 'teammate', author: { you: false, poster: { userId: 3, login: 'robin', displayName: 'Robin Lee', avatarUrl: null } } as never })).who,
    ).toBe('Robin');
    expect(pointQueueItem(point(), { who: 'You and Robin' }).who).toBe('You and Robin');
    expect(pointQueueItem(point({ severity: 'question' })).group).toBe('question');
    expect(pointQueueItem(point({ severity: 'nit' })).group).toBe('minor');
  });

  it('an earlier finding no row shows: open by the follow-up fold, else done', () => {
    expect(followUpGroup(followUp())).toBe('to_fix');
    expect(followUpGroup(followUp({ status: 'not_checked', severity: 'blocker' }))).toBe('blocker');
    expect(followUpGroup(followUp({ status: 'addressed' }))).toBe('done');
    expect(followUpGroup(followUp({ status: 'reply_accepted' }))).toBe('done');
    expect(followUpMark(followUp())).toBe('still_open');
    expect(followUpMark(followUp({ status: 'partly_addressed' }))).toBe('partly_done');
    expect(followUpMark(followUp({ status: 'addressed' }))).toBeNull();
  });
});

describe('reviewer threads', () => {
  it('"still to fix" is the shared isThreadToFix; addressed or resolved is done; the rest is minor, never a question', () => {
    expect(threadGroup(thread())).toBe('to_fix');
    expect(threadGroup(thread({ validity: 'partly_valid', addressed: 'partly_addressed' }))).toBe('to_fix');
    expect(threadGroup(thread({ addressed: 'addressed' }))).toBe('done');
    expect(threadGroup(thread({ resolved: true }))).toBe('done');
    expect(threadGroup(thread({ validity: 'not_valid', resolved: true }))).toBe('done');
    expect(threadGroup(thread({ validity: 'not_valid' }))).toBe('minor');
    expect(threadGroup(thread({ validity: 'not_checked', addressed: 'not_checked' }))).toBe('minor');
    expect(threadGroup(thread({ validity: 'unclear', addressed: 'unclear' }))).toBe('minor');
    // A comment that reads as a question is still not a Question: the app never judges by the words.
    expect(threadGroup(thread({ excerpt: 'Why not batch this?', validity: 'not_checked', addressed: 'not_checked' }))).toBe('minor');
  });

  it('marks: needs a reply when it does not hold up, partly done when partly addressed', () => {
    expect(threadMark(thread({ validity: 'not_valid' }))).toBe('needs_reply');
    expect(threadMark(thread({ validity: 'not_valid', resolved: true }))).toBeNull();
    expect(threadMark(thread({ addressed: 'partly_addressed' }))).toBe('partly_done');
    expect(threadMark(thread())).toBeNull();
  });

  it('the row: the comment’s first line, its author', () => {
    expect(threadQueueItem(thread())).toEqual({
      id: 'thread:5',
      source: 'thread',
      group: 'to_fix',
      title: 'Is the EXISTS subquery indexed?',
      who: 'sam-carter',
      mark: null,
    });
  });
});

describe('SonarCloud and CI', () => {
  it('every SonarCloud item sits in its own group, whatever its severity', () => {
    for (const severity of ['blocker', 'critical', 'major', 'minor', 'info'] as const) {
      expect(sonarGroup(sonar({ severity }))).toBe('checks');
    }
    expect(sonarGroup(sonar({ severity: 'minor', kind: 'gate' }))).toBe('checks');
  });

  it('the AI Fix picker still ranks SonarCloud by severity: blocker, critical, major and a failed gate are to fix', () => {
    expect(sonarSeverityGroup(sonar({ severity: 'blocker' }))).toBe('to_fix');
    expect(sonarSeverityGroup(sonar({ severity: 'major' }))).toBe('to_fix');
    expect(sonarSeverityGroup(sonar({ severity: 'minor' }))).toBe('minor');
    expect(sonarSeverityGroup(sonar({ severity: 'info', kind: 'hotspot' }))).toBe('minor');
    expect(sonarSeverityGroup(sonar({ severity: 'minor', kind: 'gate' }))).toBe('to_fix');
    expect(sonarQueueItem(sonar())).toMatchObject({ id: 'sonar:AX1', source: 'sonar', who: 'SonarCloud' });
  });

  it('a CI failure sits in the SonarCloud and CI group, titled by its cause or its check', () => {
    const ci = { id: 3, checkName: 'test (node 22)', cause: null } as unknown as CiReviewItem;
    expect(ciQueueItem(ci)).toEqual({ id: 'ci:3', source: 'ci', group: 'checks', title: 'test (node 22) failed', who: 'test (node 22)', mark: null });
    expect(ciQueueItem({ ...ci, cause: 'A snapshot is out of date' }).title).toBe('A snapshot is out of date');
  });
});

describe('the fix picker', () => {
  it('groups each section', () => {
    expect(pickerItemGroup(pickerItem({ severity: 'blocker' }))).toBe('blocker');
    expect(pickerItemGroup(pickerItem({ section: 'earlier_findings', severity: 'nit' }))).toBe('minor');
    expect(pickerItemGroup(pickerItem({ section: 'findings', severity: 'question' }))).toBe('question');
    expect(pickerItemGroup(pickerItem({ section: 'findings', severity: null }))).toBe('minor');
    expect(pickerItemGroup(pickerItem({ section: 'judged_threads', severity: null }))).toBe('to_fix');
    expect(pickerItemGroup(pickerItem({ section: 'untouched_threads', severity: null }))).toBe('minor');
    expect(
      pickerItemGroup(
        pickerItem({ section: 'untouched_threads', severity: null, card: { kind: 'thread', assessment: thread(), inReview: true } }),
      ),
    ).toBe('to_fix');
    expect(pickerItemGroup(pickerItem({ section: 'style_bots', severity: null }))).toBe('minor');
    expect(pickerItemGroup(pickerItem({ section: 'ci_failures', severity: null }))).toBe('to_fix');
    expect(pickerItemGroup(pickerItem({ section: 'sonar', severity: null, card: { kind: 'sonar', issue: sonar({ severity: 'minor' }) } }))).toBe(
      'minor',
    );
    expect(pickerItemGroup(pickerItem({ section: 'conflicts', severity: null }))).toBe('to_fix');
    expect(pickerItemGroup(pickerItem({ section: 'story', severity: null }))).toBe('to_fix');
  });

  it('presets: All, Blocker and To fix, None', () => {
    const items = [
      pickerItem({ key: 'finding:1', severity: 'blocker' }),
      pickerItem({ key: 'finding:2', severity: 'nit' }),
      pickerItem({ key: 'ci:3', section: 'ci_failures', severity: null }),
      pickerItem({ key: 'thread:4', section: 'style_bots', severity: null }),
      pickerItem({ key: 'finding:5', severity: 'question' }),
    ];
    // Questions and Minor are left out alike.
    expect(pickerPresetOverrides(items, 'blocker_and_to_fix')).toEqual({
      'finding:1': true,
      'finding:2': false,
      'ci:3': true,
      'thread:4': false,
      'finding:5': false,
    });
    expect(Object.values(pickerPresetOverrides(items, 'all')).every(Boolean)).toBe(true);
    expect(Object.values(pickerPresetOverrides(items, 'none')).some(Boolean)).toBe(false);
  });

  it('a picker row keeps its key and says when it will not fit', () => {
    const row = pickerQueueItem(pickerItem({ key: 'thread:5', section: 'judged_threads', severity: null, label: 'Batch the inserts', card: { kind: 'thread', assessment: thread(), inReview: true } }), { wontFit: true });
    expect(row).toEqual({ id: 'thread:5', source: 'thread', group: 'to_fix', title: 'Batch the inserts', who: 'sam-carter', mark: 'wont_fit' });
  });
});

describe('groups, counts and filters', () => {
  const items = [
    threadQueueItem(thread({ threadId: 1 })),
    pointQueueItem(point({ findingId: 2, severity: 'blocker' })),
    sonarQueueItem(sonar({ severity: 'info' })),
    threadQueueItem(thread({ threadId: 3, addressed: 'addressed' })),
    pointQueueItem(point({ findingId: 4, severity: 'warning' })),
    pointQueueItem(point({ findingId: 6, severity: 'question' })),
    pointQueueItem(point({ findingId: 7, severity: 'question' })),
  ];

  it('groups in order, keeping the input order inside a group', () => {
    const g = groupQueue(items);
    expect(g.map((x) => x.group)).toEqual(QUEUE_GROUP_ORDER);
    // Minor is empty here: the SonarCloud item sits in its own group, after Minor.
    expect(g.map((x) => x.items.map((i) => i.id))).toEqual([['finding:2'], ['thread:1', 'finding:4'], ['finding:6', 'finding:7'], [], ['sonar:AX1'], [], ['thread:3']]);
  });

  it('counts, and says them as one sentence', () => {
    const c = queueCounts(items);
    expect(c).toEqual({ blocker: 1, to_fix: 2, question: 2, minor: 0, checks: 1, unresolved: 0, done: 1 });
    expect(queueCountsSentence(c)).toBe('1 blocker, 2 to fix, 2 questions, 1 SonarCloud and CI');
    expect(queueCountsSentence(c, { includeDone: true })).toBe('1 blocker, 2 to fix, 2 questions, 1 SonarCloud and CI, 1 done');
    expect(queueCountsSentence({ blocker: 2, to_fix: 0, question: 0, minor: 0, checks: 0, unresolved: 0, done: 0 })).toBe('2 blockers');
    expect(queueCountsSentence({ blocker: 0, to_fix: 0, question: 1, minor: 4, checks: 0, done: 0 })).toBe('1 question, 4 minor');
    expect(queueCountsSentence({ blocker: 0, to_fix: 0, question: 0, minor: 0, checks: 0, done: 3 })).toBe('');
  });

  it('counts and filters by source', () => {
    expect(queueSourceCounts(items)).toEqual({ thread: 2, ai: 4, sonar: 1 });
    expect(filterQueue(items, 'sonar').map((i) => i.id)).toEqual(['sonar:AX1']);
    expect(filterQueue(items, 'all')).toHaveLength(7);
  });
});

// ---- SAME ISSUE (docs/FRONTEND.md § The AI Review tab → Same issue) ----
import {
  filterQueueSets,
  foldSameIssue,
  queueSetSourceCounts,
  sameIssueCountLabel,
  type QueueItem as SameQueueItem,
} from '../src/lib/reviewQueue.js';
import { pointSameIssueEdges, reviewSameIssueEdges, sameIssueSets } from '@pierre-review/shared';

describe('same issue — the fold', () => {
  const q = (id: string, source: SameQueueItem['source'], group: SameQueueItem['group']): SameQueueItem => ({
    id,
    source,
    group,
    title: id,
    who: null,
    mark: null,
  });

  it('closes links transitively, through a key no item carries', () => {
    expect(
      sameIssueSets(['a', 'b', 'c', 'd'], [
        ['a', 'x'],
        ['x', 'c'],
        ['b', 'b'],
      ]),
    ).toEqual([['a', 'c'], ['b'], ['d']]);
  });

  it('no links ⇒ one set per item, in list order', () => {
    const items = [q('finding:1', 'ai', 'to_fix'), q('thread:2', 'thread', 'minor')];
    const sets = foldSameIssue(items);
    expect(sets.map((s) => s.id)).toEqual(['finding:1', 'thread:2']);
    expect(sets.every((s) => sameIssueCountLabel(s) == null)).toBe(true);
  });

  it('the lead is the most urgent OPEN member; ties: AI finding, thread, SonarCloud, CI, ticket gap', () => {
    const items = [
      q('ci:9', 'ci', 'to_fix'),
      q('thread:2', 'thread', 'to_fix'),
      q('finding:1', 'ai', 'minor'),
      q('finding:3', 'ai', 'done'),
    ];
    const [set] = foldSameIssue(items, [
      ['ci:9', 'thread:2'],
      ['thread:2', 'finding:1'],
      ['finding:1', 'finding:3'],
    ]);
    expect(set!.lead.id).toBe('thread:2');
    expect(set!.group).toBe('to_fix');
    expect(set!.members.map((m) => m.id)).toEqual(['thread:2', 'ci:9', 'finding:1', 'finding:3']);
    expect(sameIssueCountLabel(set!)).toBe('+3 same');
    const tie = foldSameIssue([q('story:0:AC1', 'story', 'to_fix'), q('sonar:k', 'sonar', 'to_fix'), q('finding:5', 'ai', 'to_fix')], [
      ['story:0:AC1', 'sonar:k'],
      ['sonar:k', 'finding:5'],
    ]);
    expect(tie[0]!.lead.id).toBe('finding:5');
    // A Question outranks a Minor member.
    const qm = foldSameIssue([q('thread:6', 'thread', 'minor'), q('finding:7', 'ai', 'question')], [['thread:6', 'finding:7']]);
    expect(qm[0]!.lead.id).toBe('finding:7');
  });

  it('a set is Done only when every member is done', () => {
    const items = [q('finding:1', 'ai', 'done'), q('thread:2', 'thread', 'done'), q('thread:3', 'thread', 'minor')];
    const all = foldSameIssue(items.slice(0, 2), [['finding:1', 'thread:2']]);
    expect(all[0]!.group).toBe('done');
    const one = foldSameIssue(items, [
      ['finding:1', 'thread:2'],
      ['thread:2', 'thread:3'],
    ]);
    expect(one[0]!.group).toBe('minor');
    expect(one[0]!.lead.id).toBe('thread:3');
  });

  it('counts a set ONCE; a chip counts members and keeps a set with such a member', () => {
    const items = [q('finding:1', 'ai', 'blocker'), q('thread:2', 'thread', 'to_fix'), q('ci:3', 'ci', 'to_fix'), q('thread:4', 'thread', 'minor')];
    const sets = foldSameIssue(items, [
      ['finding:1', 'thread:2'],
      ['thread:2', 'ci:3'],
    ]);
    expect(queueCounts(sets)).toEqual({ blocker: 1, to_fix: 0, question: 0, minor: 1, checks: 0, unresolved: 0, done: 0 });
    expect(queueSetSourceCounts(sets)).toEqual({ ai: 1, thread: 2, ci: 1 });
    expect(filterQueueSets(sets, 'ci').map((s) => s.id)).toEqual(['finding:1']);
    expect(filterQueueSets(sets, 'thread').map((s) => s.id)).toEqual(['finding:1', 'thread:4']);
  });
});

describe('same issue — the links a stored run holds', () => {
  it('identity links and the reviewer’s own; an older run with none links only by identity', () => {
    const edges = reviewSameIssueEdges({
      findings: [
        { id: 10, threadId: 70, priorFindingId: 5, sameIssue: ['thread:71', 'bogus', 'finding:x'] },
        { id: 11, threadId: null, priorFindingId: null },
      ],
      followUp: { items: [{ priorFindingId: 6, threadId: 72, threadFindingId: 4, reraisedFindingId: null }] },
      threadAssessments: [{ threadId: 71, sameIssue: ['thread:73'] }, { threadId: 74 }],
    });
    expect(edges).toEqual([
      ['finding:10', 'thread:70'],
      ['finding:10', 'finding:5'],
      ['finding:10', 'thread:71'],
      ['finding:6', 'thread:72'],
      ['finding:6', 'finding:4'],
      ['thread:71', 'thread:73'],
    ]);
  });

  it('a team point holds its merged findings and its thread', () => {
    expect(pointSameIssueEdges({ findingId: 1, threadId: 9, alsoRaisedBy: [{ findingId: 2 }] })).toEqual([
      ['finding:1', 'finding:2'],
      ['finding:1', 'thread:9'],
    ]);
  });
});

describe('same issue — the picker preset', () => {
  it('"Blocker and To fix" ticks every member of a set one of whose members qualifies', () => {
    const items = [
      { key: 'finding:1', section: 'findings', severity: 'warning', card: undefined },
      { key: 'thread:2', section: 'style_bots', severity: null, card: undefined },
      { key: 'thread:3', section: 'style_bots', severity: null, card: undefined },
    ] as unknown as AiFixPickerItem[];
    expect(pickerPresetOverrides(items, 'blocker_and_to_fix', [['finding:1', 'thread:2']])).toEqual({
      'finding:1': true,
      'thread:2': true,
      'thread:3': false,
    });
  });
});
