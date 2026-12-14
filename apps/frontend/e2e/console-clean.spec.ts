import { test, expect, type ConsoleMessage, type Page } from '@playwright/test';
import type { ClaudeFinding, ClaudeReview, ClaudeReviewResponse, PrDetail } from '@pierre-review/shared';
import { aiFixBuilt, fixtures, installMockApi, prDetailFor } from './mock-api.js';

// NO CONSOLE ERROR, NO REACT WARNING on the screens a reader opens most: Open pull requests, a PR's
// Overview, AI Review, AI Fix and Ticket tabs, the story view and Pending. A React warning ("Cannot update
// a component while rendering a different component", a missing key, …) is a real bug that the eye does
// not see; this spec fails on the first one. The allow-list matches EXACT text, each with its reason.

const PR_ID = fixtures.PRS[0]!.id;
const IDENT = 'jira:https://acme.atlassian.net#ACME-2';
const AT = '2026-12-01T10:00:00.000Z';

const ALLOWED: ReadonlyArray<{ text: string; why: string }> = [
  {
    // vis-timeline's own console.warn, printed once per timeline built with `xss: { disabled: true }`.
    // Deliberate: our markers are inline SVG that vis's sanitizer would escape to text, and every PR
    // title is run through escapeHtml before it reaches vis (components/Timeline/index.tsx).
    text: "You disabled XSS protection for vis-Timeline. I sure hope you know what you're doing!",
    why: 'vis-timeline warns on the deliberate xss:{disabled:true} option',
  },
];

/** Every console error or warning (and every uncaught page error) that is not on the allow-list. */
function collect(page: Page): string[] {
  const bad: string[] = [];
  page.on('console', (m: ConsoleMessage) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    const text = m.text();
    if (ALLOWED.some((a) => a.text === text)) return;
    bad.push(`[${m.type()}] ${text.slice(0, 600)}`);
  });
  page.on('pageerror', (e) => bad.push(`[pageerror] ${e.message}`));
  return bad;
}

function finding(id: number, severity: ClaudeFinding['severity'], title: string, line: number): ClaudeFinding {
  return {
    id,
    reviewId: 900,
    path: 'src/reports/csv.ts',
    line,
    side: 'RIGHT',
    diffAnchorId: `anchor-${id}`,
    severity,
    title,
    body: `${title}.`,
    editedBody: null,
    suggestion: null,
    diffHunk: null,
    anchored: true,
    fileInDiff: true,
    included: true,
    postedAt: null,
    githubCommentId: null,
    postedCommentKind: null,
    createdAt: AT,
  };
}

const REVIEW: ClaudeReview = {
  id: 900,
  prId: PR_ID,
  headSha: 'a'.repeat(40),
  status: 'succeeded',
  model: 'claude-opus-5-5',
  scope: null,
  reviewMode: null,
  routeReason: null,
  summary: 'The export works, but an empty report breaks the file.',
  verdict: 'REQUEST_CHANGES',
  userBody: null,
  userVerdict: null,
  costUsd: 0.5,
  inputTokens: 1000,
  outputTokens: 500,
  cacheReadTokens: null,
  cacheCreationTokens: null,
  numTurns: 3,
  diffBytes: 2000,
  diffCapped: false,
  error: null,
  excludedFiles: [],
  postedReviewId: null,
  postedAt: null,
  createdAt: AT,
  finishedAt: AT,
  findings: [
    finding(1, 'blocker', 'An empty report writes no header row', 12),
    finding(2, 'warning', 'Commas inside a cell are not quoted', 30),
    finding(3, 'nit', 'Name the header constant in capitals', 3),
  ],
};

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/** AI on, PR 101 naming ACME-2 (the story with a stored check), a finished review and a built fix. */
async function setup(page: Page): Promise<void> {
  await installMockApi(page, { aiFix: aiFixBuilt(PR_ID) });
  const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
  await page.route((u) => u.pathname.endsWith('/api/me'), (r) => r.fulfill(json(me)));
  const review: ClaudeReviewResponse = { enabled: true, auth: 'ok', review: REVIEW, history: [] };
  await page.route((u) => u.pathname === `/api/prs/${PR_ID}/claude-review`, (r) => r.fulfill(json(review)));
  const detail: PrDetail = {
    ...prDetailFor(PR_ID),
    tickets: [{ key: 'ACME-2', url: 'https://acme.atlassian.net/browse/ACME-2', provider: 'jira', ident: IDENT }],
  };
  await page.route((u) => u.pathname === `/api/prs/${PR_ID}`, (r) => r.fulfill(json(detail)));
}

const SCREENS: ReadonlyArray<{ name: string; url: string; ready: (page: Page) => Promise<void> }> = [
  {
    name: 'Open pull requests',
    url: '/app/',
    ready: (page) => expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible(),
  },
  {
    name: "a PR's Overview",
    url: `/app/?view=pr-detail:${PR_ID}`,
    ready: (page) => expect(page.getByRole('tab', { name: /^Overview/ })).toHaveAttribute('aria-selected', 'true'),
  },
  {
    name: 'AI Review',
    url: `/app/?view=pr-detail:${PR_ID}&prTab=ai_review`,
    ready: (page) => expect(page.getByTestId('review-queue')).toBeVisible(),
  },
  {
    name: 'AI Fix',
    url: `/app/?view=pr-detail:${PR_ID}&prTab=ai_fix`,
    ready: (page) => expect(page.getByTestId('fix-session')).toBeVisible(),
  },
  {
    name: "a PR's Ticket tab",
    url: `/app/?view=pr-detail:${PR_ID}&prTab=story`,
    ready: (page) => expect(page.getByTestId('pr-story-tab').getByTestId('story-view-body')).toBeVisible(),
  },
  {
    name: 'the story view',
    url: `/app/?view=${encodeURIComponent(`ticket:${IDENT}`)}`,
    ready: (page) => expect(page.getByText('ACME-2').first()).toBeVisible(),
  },
  {
    name: 'Pending',
    url: '/app/?view=activity&activityRepo=attention',
    ready: (page) => expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible(),
  },
];

test.describe('no console error or React warning', () => {
  for (const screen of SCREENS) {
    test(screen.name, async ({ page }) => {
      const bad = collect(page);
      await setup(page);
      await page.goto(screen.url);
      await screen.ready(page);
      // Let the follow-up reads land (the lean feeds, the detail, the liveness sweep) and re-render.
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(500);
      expect(bad, bad.join('\n\n')).toEqual([]);
    });
  }
});
