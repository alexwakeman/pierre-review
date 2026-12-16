import { test, expect, type Page } from '@playwright/test';
import type { ClaudeReview, ClaudeReviewResponse, ClaudeReviewSummary } from '@pierre-review/shared';
import { fixtures, installMockApi } from './mock-api.js';

// THE AI REVIEW TAB'S REVIEW HISTORY RAIL (docs/FRONTEND.md § The AI Review tab → The review history rail):
// every review on the PR as points on one line down the left of the tab. Closed from the start (a strip of
// dots); open it and it leads with the latest outcomes ("Latest review by each person"), then lists each review. ⚠ It stays open until the reader closes it: picking a review does
// not close it, and the choice is remembered in this browser.

const PR_ID = fixtures.PRS[0]!.id;
const NEW_HEAD = 'b'.repeat(40);
const OLD_HEAD = 'a'.repeat(40);

function review(id: number, headSha: string, at: string, summary: string, verdict: ClaudeReview['verdict']): ClaudeReview {
  return {
    id,
    prId: PR_ID,
    headSha,
    status: 'succeeded',
    model: 'claude-opus-5-5',
    scope: null,
    reviewMode: null,
    routeReason: null,
    summary,
    verdict,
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
    createdAt: at,
    finishedAt: at,
    findings: [],
  };
}

const LATEST = review(902, NEW_HEAD, '2026-12-02T10:00:00.000Z', 'The header row is written now. One nit is left.', 'COMMENT');
const EARLIER = review(901, OLD_HEAD, '2026-12-01T10:00:00.000Z', 'An empty report writes no header row.', 'REQUEST_CHANGES');

const summaryOf = (r: ClaudeReview): ClaudeReviewSummary => ({
  id: r.id,
  headSha: r.headSha,
  status: r.status,
  model: r.model,
  scope: null,
  reviewMode: null,
  verdict: r.verdict,
  userVerdict: null,
  costUsd: r.costUsd,
  postedAt: null,
  createdAt: r.createdAt,
  finishedAt: r.finishedAt,
  findingCount: 0,
});

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function openReview(page: Page): Promise<void> {
  await installMockApi(page);
  // The band opened (its summary and meta row, with "Review 2 of 2"); it is folded by default.
  await page.addInitScript(() => window.localStorage.setItem('ensemble.reviewBand.open', '1'));
  const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
  await page.route((u) => u.pathname.endsWith('/api/me'), (r) => r.fulfill(json(me)));
  const body: ClaudeReviewResponse = { enabled: true, auth: 'ok', review: LATEST, history: [summaryOf(LATEST), summaryOf(EARLIER)] };
  await page.route((u) => u.pathname === `/api/prs/${PR_ID}/claude-review`, (r) => r.fulfill(json(body)));
  await page.route((u) => u.pathname === `/api/claude-reviews/${EARLIER.id}`, (r) => r.fulfill(json(EARLIER)));
  await page.route((u) => u.pathname === `/api/claude-reviews/${LATEST.id}`, (r) => r.fulfill(json(LATEST)));
  await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=ai_review`);
  await expect(page.getByTestId('review-verdict-band')).toBeVisible();
}

test('closed from the start: a strip of dots, one per review, beside the review', async ({ page }) => {
  await openReview(page);
  const rail = page.getByTestId('review-history-rail');
  await expect(rail).toHaveAttribute('data-open', 'false');
  const dots = page.getByTestId('review-history-dots').getByRole('button');
  await expect(dots).toHaveCount(2);
  // Newest at the top, and it is the one on screen.
  await expect(dots.nth(0)).toHaveAttribute('aria-current', 'true');
  await expect(dots.nth(1)).not.toHaveAttribute('aria-current', 'true');
  // On the left of the band.
  const railBox = (await rail.boundingBox())!;
  const bandBox = (await page.getByTestId('review-verdict-band').boundingBox())!;
  expect(railBox.x + railBox.width).toBeLessThanOrEqual(bandBox.x);
  // The old panel under the band is gone.
  await expect(page.getByTestId('review-switcher-panel')).toHaveCount(0);

  // A dot opens its review without opening the rail.
  await dots.nth(1).click();
  await expect(page.getByTestId('past-review-bar')).toBeVisible();
  await expect(page.getByTestId('review-verdict-band')).toContainText('An empty report writes no header row.');
  await expect(rail).toHaveAttribute('data-open', 'false');
  await expect(dots.nth(1)).toHaveAttribute('aria-current', 'true');
});

test('⚠ open, it lists every review and stays open while the reader moves between them', async ({ page }) => {
  await openReview(page);
  const rail = page.getByTestId('review-history-rail');
  await page.getByTestId('review-history-toggle').click();
  await expect(rail).toHaveAttribute('data-open', 'true');
  // The latest outcomes head the rail; every review follows.
  const headings = rail.getByRole('heading');
  await expect(headings.nth(0)).toHaveText('Latest review by each person');
  await expect(headings.nth(1)).toHaveText('Reviews on this PR');
  const latestBox = (await rail.getByTestId('review-latest-block').boundingBox())!;
  const listBox = (await rail.getByTestId('review-list-block').boundingBox())!;
  expect(latestBox.y + latestBox.height).toBeLessThanOrEqual(listBox.y);
  const rows = rail.getByTestId('reviews-on-pr').getByRole('button');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Comment');
  await expect(rows.nth(1)).toContainText('Request changes');
  await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');

  // To the earlier review: the band changes, the rail stays — and still leads with the latest outcomes.
  await rows.nth(1).click();
  await expect(page.getByTestId('past-review-bar')).toBeVisible();
  await expect(rail.getByTestId('review-latest-block')).toBeVisible();
  await expect(page.getByTestId('review-verdict-band')).toContainText('An empty report writes no header row.');
  await expect(rail).toHaveAttribute('data-open', 'true');
  await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
  // And back to now.
  await rows.nth(0).click();
  await expect(page.getByTestId('past-review-bar')).toHaveCount(0);
  await expect(page.getByTestId('review-verdict-band')).toContainText('The header row is written now.');
  await expect(rail).toHaveAttribute('data-open', 'true');
});

test('it is closed again whenever the reader comes back to the tab, or reloads', async ({ page }) => {
  await openReview(page);
  const rail = page.getByTestId('review-history-rail');
  await page.getByTestId('review-history-toggle').click();
  await expect(rail).toHaveAttribute('data-open', 'true');
  // Away to the Overview and back: closed.
  await page.getByRole('tab', { name: /^Overview/ }).first().click();
  await page.getByRole('tab', { name: /^Review/ }).first().click();
  await expect(page.getByTestId('review-verdict-band')).toBeVisible();
  await expect(rail).toHaveAttribute('data-open', 'false');
  // Open, then a reload: closed.
  await page.getByTestId('review-history-toggle').click();
  await expect(rail).toHaveAttribute('data-open', 'true');
  await page.reload();
  await expect(page.getByTestId('review-verdict-band')).toBeVisible();
  await expect(rail).toHaveAttribute('data-open', 'false');
});

test('the band’s "Review 2 of 2" opens and closes the same rail; no sideways scroll on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openReview(page);
  // No room beside the tab on a phone: closed draws nothing.
  await expect(page.getByTestId('review-history-rail')).toBeHidden();
  const switcher = page.getByTestId('review-meta-row').getByRole('button', { name: 'Review 2 of 2' });
  await expect(switcher).toHaveAttribute('aria-expanded', 'false');
  await switcher.click();
  await expect(switcher).toHaveAttribute('aria-expanded', 'true');
  const rail = page.getByTestId('review-history-rail');
  await expect(rail).toBeVisible();
  await expect(rail.getByTestId('reviews-on-pr').getByRole('button')).toHaveCount(2);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await switcher.click();
  await expect(page.getByTestId('review-history-rail')).toBeHidden();
});
