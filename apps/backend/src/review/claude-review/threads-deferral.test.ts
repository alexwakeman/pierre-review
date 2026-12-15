// AN ACCEPTED DEFERRAL ON A THREAD (docs/CLAUDE-REVIEW.md § A deferral on a thread). The case it
// fixes (DEFRA/bng-metric-frontend#611): a teammate's Ensemble warning answered "this is BMD-1145,
// which this ticket blocks". The reader's review agreed in words but could only say valid +
// not_addressed, which holds an earlier WARNING open, so it never approved. What this pins:
//   1. THE GATE (`deferralAllowed`, `reconcileThreads`): `deferred` stands only on a valid (or partly)
//      point that is not (or partly) addressed, with a PERSON'S reply, never on an Ensemble blocker.
//   2. THE ONE RULE: a deferred judgement holds nothing open (`isStillOpenThread`), is not "to fix"
//      (`isThreadToFix`), holds no verdict (`earlierOpenOf`) and posts as `addressed` (`j=a`).
//   3. A carried judgement keeps its deferral.
//
//   pnpm --filter @pierre-review/backend test claude-review/threads-deferral
import { describe, expect, it } from 'vitest';
import { isStillOpenThread, isThreadToFix, type ClaudeThreadAssessment } from '@pierre-review/shared';
import type { ReviewThreadCommentForReview, ReviewThreadForReview } from '../../db/review-threads-for-review.js';
import { deferralAllowed, planThreadReview, reconcileThreads } from './threads.js';
import { earlierOpenOf } from './earlier-open.js';
import { judgedOutcomeOfThread } from './post-meta.js';

const HEAD = 'c'.repeat(40);
const T0 = Date.UTC(2026, 11, 10, 15);

const FINDING = (lead: 'Warning' | 'Blocker'): string =>
  `**${lead}**\n\nThe banner links to \`/cookies\`, and no route registers it.\n\n_Posted automatically by Ensemble’s Claude review._\n\n<!-- pierre:claude-review-finding v=1 -->`;

const at = (min: number): Date => new Date(T0 + min * 60_000);
const ensembleRoot = (lead: 'Warning' | 'Blocker'): ReviewThreadCommentForReview => ({
  authorLogin: 'colinsgray',
  authorIsBot: true,
  createdAt: at(0),
  body: FINDING(lead),
});
const personReply: ReviewThreadCommentForReview = {
  authorLogin: 'TheLordDave',
  authorIsBot: false,
  createdAt: at(80),
  body: 'The Cookies page is BMD-1145, which this ticket blocks. GTM runs only outside production.',
};
const stillOpenReply: ReviewThreadCommentForReview = {
  authorLogin: 'jbfarrar',
  authorIsBot: true,
  createdAt: at(90),
  body: '**Still open:** Deferred to BMD-1145.\n\n<!-- pierre:claude-review-finding v=1 -->',
};

function thread(comments: ReviewThreadCommentForReview[], over: Partial<ReviewThreadForReview> = {}): ReviewThreadForReview {
  return {
    threadId: 7,
    path: 'src/server/common/templates/partials/cookie-banner.njk',
    line: 65,
    isOutdated: false,
    derivedState: 'untouched',
    isResolved: false,
    url: null,
    comments,
    commitsAfterFirstComment: 1,
    commitsAfterLastComment: 0,
    ...over,
  };
}

const report = (deferred: boolean | null | undefined, over: Record<string, unknown> = {}) => ({
  ref: 'R1',
  validity: 'valid' as const,
  addressed: 'not_addressed' as const,
  explanation: 'No `/cookies` route yet; BMD-1145 adds it, and GTM is off in production.',
  reason: 'BMD-1145 must add the cookies page and the footer link.',
  deferred,
  ...over,
});

function reconcileOne(t: ReviewThreadForReview, r: ReturnType<typeof report>): ClaudeThreadAssessment {
  const plan = planThreadReview([t], HEAD, null);
  return reconcileThreads(plan, [r])[0]!;
}

describe('the deferral gate', () => {
  it('keeps an accepted deferral of a teammate’s Ensemble warning that a person answered', () => {
    const a = reconcileOne(thread([ensembleRoot('Warning'), personReply, stillOpenReply]), report(true));
    expect(a.deferred).toBe(true);
    expect(a.validity).toBe('valid');
    expect(a.addressed).toBe('not_addressed');
  });

  it('drops it when no PERSON replied (only automation, or only Ensemble’s own marked words)', () => {
    expect(reconcileOne(thread([ensembleRoot('Warning')]), report(true)).deferred).toBeUndefined();
    expect(reconcileOne(thread([ensembleRoot('Warning'), stillOpenReply]), report(true)).deferred).toBeUndefined();
    const markedPerson = { ...personReply, body: `${personReply.body}\n<!-- pierre:claude-review-pushback v=1 -->` };
    expect(reconcileOne(thread([ensembleRoot('Warning'), markedPerson]), report(true)).deferred).toBeUndefined();
  });

  it('never defers an Ensemble BLOCKER', () => {
    expect(reconcileOne(thread([ensembleRoot('Blocker'), personReply]), report(true)).deferred).toBeUndefined();
  });

  it('only on a point that would otherwise be open', () => {
    const t = thread([ensembleRoot('Warning'), personReply]);
    expect(reconcileOne(t, report(true, { addressed: 'addressed' })).deferred).toBeUndefined();
    expect(reconcileOne(t, report(true, { validity: 'not_valid' })).deferred).toBeUndefined();
    expect(deferralAllowed(t, 'partly_valid', 'partly_addressed')).toBe(true);
    expect(deferralAllowed(t, 'unclear', 'not_addressed')).toBe(false);
  });

  it('false or absent from the model is no deferral', () => {
    const t = thread([ensembleRoot('Warning'), personReply]);
    expect(reconcileOne(t, report(false)).deferred).toBeUndefined();
    expect(reconcileOne(t, report(null)).deferred).toBeUndefined();
    expect(reconcileOne(t, report(undefined)).deferred).toBeUndefined();
  });

  it('a carried judgement (nothing new on the thread, same head) keeps its deferral', () => {
    const t = thread([ensembleRoot('Warning'), personReply]);
    const first = reconcileOne(t, report(true));
    const plan = planThreadReview([t], HEAD, [first]);
    expect(plan.sent).toHaveLength(0);
    expect(reconcileThreads(plan, [])[0]).toMatchObject({ carried: true, deferred: true });
  });
});

describe('a deferred judgement holds nothing open', () => {
  const open = { validity: 'valid' as const, addressed: 'not_addressed' as const };

  it('the ONE rule, and "to fix"', () => {
    expect(isStillOpenThread(open)).toBe(true);
    expect(isStillOpenThread({ ...open, deferred: true })).toBe(false);
    expect(isThreadToFix(open)).toBe(true);
    expect(isThreadToFix({ ...open, deferred: true })).toBe(false);
  });

  it('holds no verdict: an earlier WARNING deferred is not counted', () => {
    const roots = new Map([[7, 'warning' as const]]);
    expect(earlierOpenOf([{ threadAssessments: [{ ...open, threadId: 7 }] }], roots)).toMatchObject({ total: 1, warnings: 1 });
    expect(earlierOpenOf([{ threadAssessments: [{ ...open, threadId: 7, deferred: true }] }], roots)).toMatchObject({ total: 0, warnings: 0 });
  });

  it('posts as addressed (j=a), as an accepted reply on a follow-up does', () => {
    expect(judgedOutcomeOfThread('not_addressed', 'valid')).toBe('still_open');
    expect(judgedOutcomeOfThread('not_addressed', 'valid', true)).toBe('addressed');
  });
});
