// A FIX THAT BELONGS IN ANOTHER REPOSITORY (docs/CLAUDE-REVIEW.md § A fix that belongs in another
// repository). The case it fixes (DEFRA/bng-library#169): a blocker about how the BACKEND edits
// stored values, answered "the backend PR that bumps its bng-library pin will keep unchanged values".
// The Claude half accepted that; the code refused it ("a blocker is never deferred"), and the Codex half
// disputed it without naming anything the library PR could change. It never approved. What this pins:
//   1. THE GATE (`judgeReplyReport`): a deferral to ANOTHER repository (`fixRepo`) is accepted at any
//      severity; a blocker's later fix HERE is refused, with the reviewer's in-PR `remedy`;
//   2. a dispute with no in-PR remedy, about a fix that belongs elsewhere, is that deferral;
//   3. the thread twin (`deferralAllowed`) lets an Ensemble blocker defer to another repository;
//   4. ONE EARLIER POINT COUNTS ONCE in the verdict, though both halves of a pair re-raised it.
//
//   pnpm --filter @pierre-review/backend test claude-review/deferral-elsewhere
import { describe, expect, it } from 'vitest';
import {
  BLOCKER_DEFERRAL_TEXT,
  DISPUTE_TEXT,
  acceptElsewhereText,
  judgeReplyReport,
  normRepo,
  otherFixRepo,
  type PriorFindingForFollowUp,
} from './follow-up.js';
import { deferralAllowed } from './threads.js';
import { findingsNotApproved, onePerEarlierPoint, openFindingsReason } from './auto-verdict.js';
import type { ReviewThreadCommentForReview } from '../../db/review-threads-for-review.js';

const PR_REPO = 'DEFRA/bng-library';
const BACKEND = 'DEFRA/bng-metric-backend';

const finding = (severity: 'blocker' | 'warning'): Pick<PriorFindingForFollowUp, 'severity' | 'thread' | 'conversation'> =>
  ({
    severity,
    thread: {
      replies: [
        {
          author: 'robin-dunn',
          body: "We'll keep unchanged values in the backend PR that bumps its bng-library pin.",
          at: '2026-12-15T18:30:00.000Z',
        },
      ],
    },
    conversation: null,
  }) as unknown as Pick<PriorFindingForFollowUp, 'severity' | 'thread' | 'conversation'>;

describe('the repository a fix belongs in', () => {
  it('reads owner/name, a github.com link and a .git suffix alike', () => {
    expect(normRepo(' DEFRA/bng-metric-backend ')).toBe('defra/bng-metric-backend');
    expect(normRepo('https://github.com/DEFRA/bng-metric-backend.git')).toBe('defra/bng-metric-backend');
    expect(normRepo('the backend')).toBeNull();
    expect(normRepo(null)).toBeNull();
  });

  it('counts only a repository OTHER than the PR’s own, and only when the PR’s is known', () => {
    expect(otherFixRepo(BACKEND, PR_REPO)).toBe('defra/bng-metric-backend');
    expect(otherFixRepo('defra/BNG-library', PR_REPO)).toBeNull();
    expect(otherFixRepo(BACKEND, null)).toBeNull();
    expect(otherFixRepo(null, PR_REPO)).toBeNull();
  });
});

describe('the reply gate (judgeReplyReport)', () => {
  it('accepts a BLOCKER deferred to another repository', () => {
    const j = judgeReplyReport(finding('blocker'), { status: 'reply_accepted', acceptKind: 'deferred', reply: null, fixRepo: BACKEND }, PR_REPO);
    expect(j).toMatchObject({ status: 'reply_accepted', acceptKind: 'deferred', fixRepo: 'defra/bng-metric-backend' });
    expect(j?.response).toBe(acceptElsewhereText('defra/bng-metric-backend'));
    expect(j?.deferralRefused).toBeUndefined();
  });

  it('keeps the model’s acknowledgement when it gave one', () => {
    const j = judgeReplyReport(
      finding('blocker'),
      { status: 'reply_accepted', acceptKind: 'deferred', reply: 'Fair, the backend pin bump fixes it.', fixRepo: BACKEND },
      PR_REPO,
    );
    expect(j?.response).toBe('Fair, the backend pin bump fixes it.');
  });

  it('refuses a blocker’s later fix in THIS repository, and says what this PR can do', () => {
    const j = judgeReplyReport(
      finding('blocker'),
      { status: 'reply_accepted', acceptKind: 'deferred', reply: null, fixRepo: PR_REPO, remedy: 'Keep the older words in the accepted list.' },
      PR_REPO,
    );
    expect(j).toMatchObject({ status: 'reply_disputed', deferralRefused: true, remedy: 'Keep the older words in the accepted list.' });
    expect(j?.response).toBe(`${BLOCKER_DEFERRAL_TEXT} One way to fix it in this pull request: Keep the older words in the accepted list.`);
  });

  it('refuses a blocker’s deferral when the PR’s own repository is not known', () => {
    const j = judgeReplyReport(finding('blocker'), { status: 'reply_accepted', acceptKind: 'deferred', reply: null, fixRepo: BACKEND }, null);
    expect(j).toMatchObject({ status: 'reply_disputed', deferralRefused: true });
    expect(j?.response).toBe(BLOCKER_DEFERRAL_TEXT);
  });

  it('still accepts a warning’s later fix here, as before', () => {
    const j = judgeReplyReport(finding('warning'), { status: 'reply_accepted', acceptKind: 'deferred', reply: null }, PR_REPO);
    expect(j).toMatchObject({ status: 'reply_accepted', acceptKind: 'deferred' });
    expect(j?.fixRepo).toBeUndefined();
  });

  it('turns a dispute with NO in-PR remedy, about a fix in another repository, into that deferral', () => {
    const j = judgeReplyReport(
      finding('blocker'),
      { status: 'reply_disputed', acceptKind: null, reply: 'Please complete the backend fix first.', fixRepo: BACKEND, remedy: null },
      PR_REPO,
    );
    expect(j).toMatchObject({ status: 'reply_accepted', acceptKind: 'deferred', fixRepo: 'defra/bng-metric-backend' });
    expect(j?.response).toBe(acceptElsewhereText('defra/bng-metric-backend'));
  });

  it('keeps a dispute that names an in-PR change, and posts that change', () => {
    const j = judgeReplyReport(
      finding('blocker'),
      { status: 'reply_disputed', acceptKind: null, reply: null, fixRepo: BACKEND, remedy: 'Keep the older words in the accepted list' },
      PR_REPO,
    );
    expect(j).toMatchObject({ status: 'reply_disputed', remedy: 'Keep the older words in the accepted list' });
    expect(j?.response).toBe(`${DISPUTE_TEXT} One way to fix it in this pull request: Keep the older words in the accepted list.`);
  });

  it('does not repeat a remedy the pushback already carries', () => {
    const j = judgeReplyReport(
      finding('warning'),
      { status: 'reply_disputed', acceptKind: null, reply: 'Please keep the older words in the list.', remedy: 'keep the older words in the list' },
      PR_REPO,
    );
    expect(j?.response).toBe('Please keep the older words in the list.');
  });
});

describe('the thread gate (deferralAllowed)', () => {
  const root: ReviewThreadCommentForReview = {
    authorLogin: 'colinsgray',
    authorIsBot: true,
    createdAt: new Date(Date.UTC(2026, 11, 15, 18)),
    body: '**Blocker**\n\nThe backend refuses an edit to a field nobody touched.\n\n<!-- pierre:claude-review-finding v=1 -->',
  };
  const reply: ReviewThreadCommentForReview = {
    authorLogin: 'robin-dunn',
    authorIsBot: false,
    createdAt: new Date(Date.UTC(2026, 11, 15, 19)),
    body: 'The backend PR that bumps the pin keeps unchanged values.',
  };
  const thread = { comments: [root, reply] };

  it('never defers an Ensemble blocker to a later fix here', () => {
    expect(deferralAllowed(thread, 'valid', 'not_addressed')).toBe(false);
  });

  it('defers an Ensemble blocker whose fix belongs in another repository', () => {
    expect(deferralAllowed(thread, 'valid', 'not_addressed', true)).toBe(true);
  });

  it('still needs a person’s reply', () => {
    expect(deferralAllowed({ comments: [root] }, 'valid', 'not_addressed', true)).toBe(false);
  });
});

describe('one earlier point counts once', () => {
  const reraise = (priorFindingId: number | null, severity: 'blocker' | 'warning' | 'nit' = 'blocker') => ({
    severity,
    included: false,
    story: null,
    priorFindingId,
  });

  it('keeps the most severe re-raise of each earlier finding, and every new finding', () => {
    const out = onePerEarlierPoint([reraise(3563, 'warning'), reraise(3563), reraise(null, 'nit'), reraise(null, 'nit')]);
    expect(out.map((f) => f.severity)).toEqual(['blocker', 'nit', 'nit']);
  });

  it('says ONE blocker when both halves of a pair re-raised the same one', () => {
    const r = findingsNotApproved(
      [
        { by: 'Claude', verdict: 'APPROVE', summary: null },
        { by: 'Codex', verdict: 'REQUEST_CHANGES', summary: null },
      ],
      [reraise(3563), reraise(3563)],
    );
    expect(r?.text).toMatch(/blocker is still open/);
    expect(r?.text).not.toMatch(/2 blockers/);
  });

  it('says ONE blocker on the replies outcome too', () => {
    const r = openFindingsReason([reraise(3563), reraise(3563)], 'severe');
    expect(r?.text).not.toMatch(/2 blockers/);
    expect(r?.text).toMatch(/blocker is still open/);
  });
});
