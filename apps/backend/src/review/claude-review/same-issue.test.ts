// SAME ISSUE, the server half (same-issue.ts, threads.ts `reconcileThreads`, the fix seed). What this pins:
//   1. Only refs the run SENT survive (R → 'thread:<id>', P → 'finding:<earlier id>'); unknown, malformed,
//      repeated and self refs are dropped; the list is capped.
//   2. A thread judgement keeps the links it named; a carried one keeps its earlier links; a run that named
//      none stores none (no key at all).
//   3. The fix seed tells the agent which SHOWN items are one defect, and the picker preview lists the sets.
//   pnpm --filter @pierre-review/backend exec vitest run src/review/claude-review/same-issue.test.ts
import { describe, expect, it } from 'vitest';
import { SAME_ISSUE_MAX, type ClaudeFinding, type ClaudeReview, type ClaudeThreadAssessment } from '@pierre-review/shared';
import type { ReviewThreadForReview } from '../../db/review-threads-for-review.js';
import { resolveSameIssueRefs, sameIssueRefMap } from './same-issue.js';
import { planThreadReview, reconcileThreads } from './threads.js';
import { buildPickerPreview, buildReviewSeed, sameIssueSeedText } from '../../coding/ai-fix/review-seed.js';

const HEAD = 'b'.repeat(40);

function thread(id: number): ReviewThreadForReview {
  return {
    threadId: id,
    path: `src/f${id}.ts`,
    line: id,
    isOutdated: false,
    derivedState: 'untouched',
    isResolved: false,
    url: null,
    comments: [{ authorLogin: 'alice', authorIsBot: false, createdAt: new Date(Date.UTC(2026, 8, 1)), body: `Comment ${id}` }],
    commitsAfterFirstComment: 0,
    commitsAfterLastComment: 0,
  } as ReviewThreadForReview;
}

describe('resolveSameIssueRefs — only what the run sent', () => {
  const refs = sameIssueRefMap({
    followUpItems: [
      { ref: 'P1', priorFindingId: 55 },
      { ref: null, priorFindingId: 56 },
    ],
    threads: [
      { ref: 'R1', thread: { threadId: 7 } },
      { ref: 'R2', thread: { threadId: 9 } },
    ],
  });

  it('maps sent refs to keys; a follow-up item never shown has no ref', () => {
    expect([...refs.entries()]).toEqual([
      ['P1', 'finding:55'],
      ['R1', 'thread:7'],
      ['R2', 'thread:9'],
    ]);
  });

  it('drops unknown, malformed, repeated and self refs, case and space tolerant', () => {
    expect(resolveSameIssueRefs([' r2 ', 'R9', 'P1', 'R2', 42, null, 'F1', 'x'.repeat(40)], refs)).toEqual(['thread:9', 'finding:55']);
    expect(resolveSameIssueRefs(['R1', 'R2'], refs, 'thread:7')).toEqual(['thread:9']);
  });

  it('anything but an array is nothing', () => {
    expect(resolveSameIssueRefs('R1', refs)).toEqual([]);
    expect(resolveSameIssueRefs(null, refs)).toEqual([]);
    expect(resolveSameIssueRefs(undefined, refs)).toEqual([]);
  });

  it('caps the list', () => {
    const many = sameIssueRefMap({ threads: Array.from({ length: 20 }, (_, i) => ({ ref: `R${i + 1}`, thread: { threadId: i + 1 } })) });
    expect(resolveSameIssueRefs(Array.from({ length: 20 }, (_, i) => `R${i + 1}`), many)).toHaveLength(SAME_ISSUE_MAX);
  });
});

describe('reconcileThreads — the thread judgement’s own links', () => {
  it('keeps the R refs it sent, never itself; a judgement naming none has no key', () => {
    const plan = planThreadReview([thread(1), thread(2), thread(3)], HEAD, null);
    const out = reconcileThreads(plan, [
      { ref: 'R1', validity: 'valid', addressed: 'not_addressed', explanation: 'x', sameAs: ['R2', 'R1', 'R7', 'P1'] },
      { ref: 'R2', validity: 'valid', addressed: 'not_addressed', explanation: 'y' },
      { ref: 'R3', validity: 'valid', addressed: 'not_addressed', explanation: 'z', sameAs: [] },
    ]);
    const byId = new Map(out.map((a) => [a.threadId, a]));
    expect(byId.get(1)?.sameIssue).toEqual(['thread:2']);
    expect('sameIssue' in byId.get(2)!).toBe(false);
    expect('sameIssue' in byId.get(3)!).toBe(false);
  });

  it('a judgement kept from an earlier run at this head keeps its links', () => {
    const prior: ClaudeThreadAssessment = {
      ref: 'R1',
      threadId: 1,
      sent: true,
      carried: false,
      authorLogin: 'alice',
      authorIsBot: false,
      path: 'src/f1.ts',
      line: 1,
      excerpt: 'Comment 1',
      commentCount: 1,
      lastCommentAt: new Date(Date.UTC(2026, 8, 1)).toISOString(),
      url: null,
      validity: 'valid',
      addressed: 'not_addressed',
      explanation: 'x',
      draftReply: null,
      assessedAtHead: HEAD,
      sameIssue: ['thread:2'],
    };
    const plan = planThreadReview([thread(1)], HEAD, [prior]);
    const out = reconcileThreads(plan, []);
    expect(out.find((a) => a.threadId === 1)?.sameIssue).toEqual(['thread:2']);
  });
});

describe('the fix seed and the picker preview', () => {
  const f = (over: Partial<ClaudeFinding>): ClaudeFinding =>
    ({
      id: 100,
      reviewId: 1,
      path: 'src/a.ts',
      line: 10,
      side: 'RIGHT',
      diffAnchorId: 'x',
      severity: 'warning',
      title: 'max_size is below min_size',
      body: 'Body.',
      editedBody: null,
      suggestion: null,
      diffHunk: null,
      anchored: true,
      fileInDiff: true,
      included: true,
      postedAt: null,
      githubCommentId: null,
      postedCommentKind: null,
      createdAt: '2026-10-01T00:00:00Z',
      ...over,
    }) as ClaudeFinding;
  const t = (threadId: number, sameIssue?: string[]): ClaudeThreadAssessment =>
    ({
      ref: `R${threadId}`,
      threadId,
      sent: true,
      carried: false,
      authorLogin: 'coderabbitai[bot]',
      authorIsBot: true,
      path: 'src/b.ts',
      line: 3,
      excerpt: `Thread ${threadId}`,
      commentCount: 1,
      lastCommentAt: null,
      url: null,
      validity: 'valid',
      addressed: 'not_addressed',
      explanation: 'Still there.',
      draftReply: null,
      assessedAtHead: 'h',
      ...(sameIssue ? { sameIssue } : {}),
    }) as ClaudeThreadAssessment;
  const review = (over: Partial<ClaudeReview>): ClaudeReview =>
    ({ id: 1, prId: 2, headSha: 'h', status: 'succeeded', summary: 'S.', userBody: null, findings: [], threadAssessments: [], followUp: null, ...over }) as ClaudeReview;

  it('says which shown items are one defect; links nothing on a run without them', () => {
    const r = review({ findings: [f({ id: 100, sameIssue: ['thread:7'] }), f({ id: 101, title: 'Other' })], threadAssessments: [t(7), t(8, ['thread:9']), t(9)] });
    const seed = buildReviewSeed(r, { nonce: () => 'abcdef0123456789' });
    expect(seed.text).toContain(sameIssueSeedText([['F1', 'T1'], ['T2', 'T3']]));
    const plain = buildReviewSeed(review({ findings: [f({ id: 100 })], threadAssessments: [t(7)] }), { nonce: () => 'abcdef0123456789' });
    expect(plain.text).not.toContain('Same issue');
  });

  it('a set with one shown member says nothing', () => {
    const r = review({ findings: [f({ id: 100, sameIssue: ['thread:7'] })], threadAssessments: [t(7)] });
    const seed = buildReviewSeed(r, { nonce: () => 'abcdef0123456789', selection: { kind: 'keys', keys: ['finding:100'] } });
    expect(seed.text).not.toContain('Same issue');
  });

  it('the preview lists every linked set of its items, in items order', () => {
    const r = review({ findings: [f({ id: 100, sameIssue: ['thread:7'] })], threadAssessments: [t(7), t(8)] });
    const preview = buildPickerPreview(r, {});
    expect(preview.sameIssueSets).toHaveLength(1);
    expect([...preview.sameIssueSets![0]!].sort()).toEqual(['finding:100', 'thread:7']);
    expect(buildPickerPreview(null, {}).sameIssueSets).toEqual([]);
  });

  it('a team point joins two findings through the teammate finding neither item carries', () => {
    // The reader's two findings link nothing by themselves; the team fold says finding 100 and the
    // teammate's finding 900 are one point, and finding 101's thread is that teammate finding's.
    const r = review({ findings: [f({ id: 100 }), f({ id: 101, title: 'Other' })], threadAssessments: [] });
    expect(buildPickerPreview(r, {}).sameIssueSets).toEqual([]);
    const edges = [['finding:100', 'finding:900'], ['finding:101', 'finding:900']] as const;
    const preview = buildPickerPreview(r, { sameIssueEdges: edges });
    expect(preview.sameIssueSets).toEqual([['finding:100', 'finding:101']]);
    const seed = buildReviewSeed(r, { nonce: () => 'abcdef0123456789', sameIssueEdges: edges });
    expect(seed.text).toContain(sameIssueSeedText([['F1', 'F2']]));
  });

  it('the text names refs only', () => {
    expect(sameIssueSeedText([['F1', 'T2', 'C1']])).toBe(
      'Same issue: the review says these items describe one defect. Fix each defect once, and still cite every ref in your report.\n- F1, T2 and C1',
    );
  });
});
