// The PR view's header and Ticket tabs (docs/FRONTEND.md § PrDetail):
//   • the header shows the HEAD commit, short and linked, right after the reach chip; nothing unsynced;
//   • the header carries no "Criteria 2/3" chip — each Ticket tab carries "2/3" and the verdict mark;
//   • the AI Fix tab has no "Open in AI Review" link.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PrCriteriaCheck } from '@pierre-review/shared';
import { PrHeadCommit } from '../src/components/pr/PrHeadCommit.js';
import { criteriaCheckMarks, ticketTabCoverage } from '../src/lib/ticketTabCoverage.js';

const src = (rel: string): string => readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), 'utf8');

const check = (over: Partial<PrCriteriaCheck>): PrCriteriaCheck => ({
  ident: 'jira:https://acme.atlassian.net#PLAT-292',
  key: 'PLAT-292',
  title: 'Export',
  reviewId: 1,
  met: 0,
  partlyMet: 0,
  notMet: 0,
  unsettled: 0,
  total: 3,
  checkedAt: new Date().toISOString(),
  olderHead: false,
  ...over,
});

describe('ticketTabCoverage', () => {
  it('every criterion done (met outside code counts): "3/3", all pass', () => {
    const c = ticketTabCoverage(check({ met: 2, metOutsideCode: 1 }));
    expect(c?.count).toBe('3/3');
    expect(c?.verdict).toBe('all');
    expect(c?.verdictWord).toBe('All criteria pass');
  });

  it('some done: "2/3", partial', () => {
    expect(ticketTabCoverage(check({ met: 2, notMet: 1 }))).toMatchObject({ count: '2/3', verdict: 'partial' });
  });

  it('only partly met: partial, "0/3"', () => {
    expect(ticketTabCoverage(check({ partlyMet: 1, notMet: 2 }))).toMatchObject({ count: '0/3', verdict: 'partial' });
  });

  it('none done: not covered', () => {
    expect(ticketTabCoverage(check({ notMet: 2, unsettled: 1 }))?.verdict).toBe('none');
  });

  it('every criterion unsettled: not checked, never "not covered"', () => {
    expect(ticketTabCoverage(check({ unsettled: 3 }))?.verdict).toBe('unknown');
    expect(criteriaCheckMarks(check({ unsettled: 3 })).every((m) => m.kind === 'check' && m.status === 'not_checked')).toBe(true);
  });

  it('a criterion confirmed by hand passes, as on the story view: counted, the mark follows, named in the title', () => {
    const c = ticketTabCoverage(check({ met: 2, unsettled: 1, handConfirmed: 1 }));
    expect(c).toMatchObject({ count: '3/3', verdict: 'all' });
    expect(c?.title).toContain('1 confirmed by hand.');
    expect(criteriaCheckMarks(check({ met: 2, unsettled: 1, handConfirmed: 1 })).filter((m) => m.kind === 'hand')).toHaveLength(1);
    // Never more than the unsettled criteria.
    expect(ticketTabCoverage(check({ met: 1, notMet: 2, handConfirmed: 2 }))).toMatchObject({ count: '1/3', verdict: 'partial' });
  });

  it('no check, or an empty one: nothing', () => {
    expect(ticketTabCoverage(undefined)).toBeNull();
    expect(ticketTabCoverage(check({ total: 0 }))).toBeNull();
  });

  it('the title leads with the verdict, then the check’s own sentence (an older commit named)', () => {
    const t = ticketTabCoverage(check({ met: 2, notMet: 1, olderHead: true }))?.title ?? '';
    expect(t.startsWith('Partial coverage. 2 of 3 acceptance criteria met')).toBe(true);
    expect(t).toContain('on an older commit of this PR');
  });
});

describe('PrHeadCommit', () => {
  const sha = '8a8ec14f00dbeefcafe0123456789abcdef01234';
  const prUrl = 'https://github.com/acme/api/pull/7';
  beforeEach(() => vi.stubGlobal('window', { location: { origin: 'http://localhost:4000' } }));
  afterEach(() => vi.unstubAllGlobals());

  it('7 characters, mono, a dotted underline, linked to the commit under the PR, the full sha in its title', () => {
    const html = renderToStaticMarkup(createElement(PrHeadCommit, { sha, prUrl }));
    expect(html).toContain('>8a8ec14<');
    expect(html).toContain(`href="${prUrl}/commits/${sha}"`);
    expect(html).toContain(`title="${sha} on GitHub"`);
    expect(html).toContain('font-mono');
    expect(html).toContain('decoration-dotted');
    expect(html).toContain('target="_blank"');
  });

  it('no head synced: nothing', () => {
    expect(renderToStaticMarkup(createElement(PrHeadCommit, { sha: null, prUrl }))).toBe('');
  });

  it('no safe PR link: the short sha, unlinked', () => {
    const html = renderToStaticMarkup(createElement(PrHeadCommit, { sha, prUrl: 'javascript:alert(1)' }));
    expect(html).not.toContain('href=');
    expect(html).toContain('>8a8ec14<');
  });
});

describe('the PR header', () => {
  const s = src('components/PrDetail.tsx');
  const line = s.slice(s.indexOf('data-testid="pr-header-review-line"'));

  it('draws the head commit right before the file summary (the review pill, then the commit, then the files)', () => {
    const pill = line.indexOf('<ReviewDecisionPill');
    const head = line.indexOf('<PrHeadCommit sha={pr.headSha} prUrl={pr.githubUrl} />');
    const files = line.indexOf('{pr.changedFilesCount > 0 && (');
    expect(pill).toBeGreaterThan(0);
    expect(head).toBeGreaterThan(pill);
    expect(files).toBeGreaterThan(head);
    // Nothing drawn between the commit and the file summary.
    expect(line.slice(head + 1, files).match(/<[A-Z]/g)).toBeNull();
  });

  it('carries the stack chip only, never the criteria chip', () => {
    expect(line).toContain('<PrChips pr={{ branchStack: pr.branchStack }} />');
    expect(line).not.toContain('<PrChips pr={pr} />');
  });

  it('each Ticket tab carries the count and the verdict mark, from the payload (no fetch)', () => {
    const at = s.indexOf('const storyItems');
    const block = s.slice(at, s.indexOf('const tabItems', at));
    expect(block).toContain('ticketTabCoverage(pr.criteria?.find((c) => c.ident === st.ident))');
    expect(block).toContain('<StoryVerdictMark verdict={coverage.verdict} label={coverage.verdictWord} compact />');
    expect(block.indexOf('Ticket {st.key}')).toBeLessThan(block.indexOf('{coverage.count}'));
    expect(block.indexOf('{coverage.count}')).toBeLessThan(block.indexOf('<StoryVerdictMark'));
    expect(block).not.toMatch(/use[A-Z]\w*\(/);
  });
});

describe('the AI Fix tab', () => {
  it('has no "Open in AI Review" link', () => {
    for (const f of ['components/AiFixTab.tsx', 'components/AiFix/FixPicker.tsx', 'components/AiFix/FixLedger.tsx', 'components/AiFix/FixReport.tsx']) {
      const code = src(f).replace(/^\s*\/\/.*$/gm, '');
      expect(code, f).not.toContain('Open in AI Review');
      expect(code, f).not.toContain('useOpenInReview');
    }
  });
});
