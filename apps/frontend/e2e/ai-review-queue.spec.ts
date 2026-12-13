import { test, expect, type Page } from '@playwright/test';
import type { ClaudeFinding, ClaudeReview, ClaudeReviewResponse } from '@pierre-review/shared';
import { fixtures, installMockApi } from './mock-api.js';

// THE AI REVIEW TAB'S MAIN PATH (docs/FRONTEND.md § The AI Review tab): the verdict band with its counts,
// then ONE queue of every reviewable item in four groups (Blocker, To fix, Your call, Done), each row one
// line with no tick box or per-row button; picking a row opens that item in the pane beside the queue.

const PR_ID = fixtures.PRS[0]!.id;
const HEAD = 'a'.repeat(40);
const AT = '2026-12-01T10:00:00.000Z';

function finding(id: number, severity: ClaudeFinding['severity'], title: string, body: string, line: number): ClaudeFinding {
  return {
    id,
    reviewId: 900,
    path: 'src/reports/csv.ts',
    line,
    side: 'RIGHT',
    diffAnchorId: `anchor-${id}`,
    severity,
    title,
    body,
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
  headSha: HEAD,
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
    finding(1, 'blocker', 'An empty report writes no header row', 'With zero rows the writer returns an empty string, so the file has no header.', 12),
    finding(2, 'warning', 'Commas inside a cell are not quoted', 'A cell holding a comma splits into two columns.', 30),
    finding(3, 'nit', 'Name the header constant in capitals', 'The other constants in this file are in capitals.', 3),
  ],
};

async function openReview(page: Page): Promise<void> {
  await installMockApi(page);
  const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
  await page.route(
    (u) => u.pathname.endsWith('/api/me'),
    (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me) }),
  );
  const body: ClaudeReviewResponse = { enabled: true, auth: 'ok', review: REVIEW, history: [] };
  await page.route(
    (u) => u.pathname === `/api/prs/${PR_ID}/claude-review`,
    (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
  await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=ai_review`);
}

test.describe('the AI Review queue', () => {
  test('the band counts each group; picking a row opens that item beside the queue', async ({ page }) => {
    await openReview(page);
    const band = page.getByTestId('review-verdict-band');
    await expect(band).toContainText('1 blocker');
    await expect(band).toContainText('1 to fix');
    await expect(band).toContainText('The export works, but an empty report breaks the file.');

    const queue = page.getByTestId('review-queue');
    await expect(queue.getByRole('list', { name: 'Blocker' })).toContainText('An empty report writes no header row');
    await expect(queue.getByRole('list', { name: 'To fix' })).toContainText('Commas inside a cell are not quoted');
    await expect(queue.getByRole('list', { name: 'Your call' })).toContainText('Name the header constant in capitals');
    // No tick boxes on this screen.
    await expect(queue.getByRole('checkbox')).toHaveCount(0);

    // The first row is open to start with.
    const pane = page.getByTestId('review-open-item');
    await expect(pane.getByRole('heading', { name: 'An empty report writes no header row' })).toBeVisible();
    await expect(pane).toContainText('With zero rows the writer returns an empty string');

    // Pick another row: it is marked current and the pane shows it.
    const row = queue.getByRole('button', { name: /Commas inside a cell are not quoted/ });
    await row.click();
    await expect(row).toHaveAttribute('aria-current', 'true');
    await expect(pane.getByRole('heading', { name: 'Commas inside a cell are not quoted' })).toBeVisible();
    await expect(pane).toContainText('A cell holding a comma splits into two columns.');
    await expect(pane).not.toContainText('With zero rows the writer returns an empty string');
  });
});
