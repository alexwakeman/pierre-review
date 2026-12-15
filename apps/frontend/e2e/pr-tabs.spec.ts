import { test, expect, type Page } from '@playwright/test';
import type { ClaudeReviewResponse, PrDetail, TicketPrsResponse } from '@pierre-review/shared';
import { fixtures, installMockApi, prDetailFor } from './mock-api.js';

// THE PR VIEW'S TABS ON THE WIRE (docs/FRONTEND.md § PrDetail): the strip starts Overview · Activity
// · Changes · Review (it holds the review threads; `?prTab=threads` opens it); the retired `?prTab=comments` opens Activity and is rewritten; the AI Review
// tab is `?prTab=ai_review` (the old `?prTab=claude_review` still opens it and is rewritten), and the
// Story tab (`?prTab=story`) is listed only while the PR names a story, rendering the story view
// inside the PR. Each Ticket tab is the ticket's key alone ("ACME-7"), and carries the check's "2/3" and the verdict mark; the header carries the
// head commit, never a criteria chip.

const PR_ID = 101;
const IDENT = 'jira:https://acme.atlassian.net#ACME-7';

/** AI on (`me.ai.enabled`), an empty review read, and PR 101 naming a story when `story`. */
async function setup(
  page: Page,
  { story, two = false, criteria = [] }: { story: boolean; two?: boolean; criteria?: PrDetail['criteria'] },
): Promise<void> {
  await installMockApi(page);
  const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
  await page.route(
    (u) => u.pathname.endsWith('/api/me'),
    (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me) }),
  );
  const review: ClaudeReviewResponse = { enabled: true, auth: 'ok', review: null, history: [] };
  await page.route(
    (u) => u.pathname === `/api/prs/${PR_ID}/claude-review`,
    (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(review) }),
  );
  const detail: PrDetail = {
    ...prDetailFor(PR_ID),
    criteria,
    tickets: story
      ? [
          { key: 'ACME-7', url: 'https://acme.atlassian.net/browse/ACME-7', provider: 'jira', ident: IDENT },
          ...(two
            ? [{ key: 'ACME-8', url: 'https://acme.atlassian.net/browse/ACME-8', provider: 'jira' as const, ident: IDENT.replace('ACME-7', 'ACME-8') }]
            : []),
        ]
      : [],
  };
  await page.route(
    (u) => u.pathname === `/api/prs/${PR_ID}`,
    (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) }),
  );
  const ticketPrs: TicketPrsResponse = {
    workspaceId: fixtures.WORKSPACE.id,
    ident: IDENT,
    found: true,
    ticket: null,
    open: [],
    merged: [],
    closed: [],
    outsideWorkspace: 0,
    truncated: false,
  };
  await page.route(
    (u) => u.pathname.endsWith('/api/ticket-prs'),
    (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ticketPrs) }),
  );
}

const tabs = (page: Page) => page.getByRole('tablist', { name: `Pull request #${PR_ID} tabs` });

test.describe('PR tabs on the wire', () => {
  test('?prTab=ai_review opens AI Review', async ({ page }) => {
    await setup(page, { story: false });
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=ai_review`);
    await expect(tabs(page).getByRole('tab', { name: /^Review/ })).toHaveAttribute('aria-selected', 'true');
    // The redesigned tab has no right rail: with no review yet it reads so, with its Run controls.
    await expect(page.getByRole('tabpanel', { name: 'Review' })).toContainText('No AI review yet');
    await expect(page).toHaveURL(/prTab=ai_review/);
  });

  test('the old ?prTab=claude_review still opens AI Review, and the URL says ai_review', async ({ page }) => {
    await setup(page, { story: false });
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=claude_review`);
    await expect(tabs(page).getByRole('tab', { name: /^Review/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/prTab=ai_review/);
    expect(page.url()).not.toContain('claude_review');
  });

  test('the strip starts Overview, Activity, Changes, Review, Fix; there is no Threads or Comments tab', async ({ page }) => {
    await setup(page, { story: false });
    await page.goto(`/app/?view=pr-detail:${PR_ID}`);
    await expect(tabs(page).getByRole('tab', { name: /^Changes/ })).toBeVisible();
    const names = await tabs(page).getByRole('tab').allTextContents();
    expect(names.slice(0, 5).map((n) => n.replace(/\d+$/, '').trim())).toEqual([
      'Overview',
      'Activity',
      'Changes',
      'Review',
      'Fix',
    ]);
    await expect(tabs(page).getByRole('tab', { name: /^Comments/ })).toHaveCount(0);
    // There is no Threads tab: the review threads live in the Review tab.
    await expect(tabs(page).getByRole('tab', { name: /^Threads/ })).toHaveCount(0);
    // The 1–9 keys follow the strip: Changes is 3, Review 4.
    await expect(tabs(page).getByRole('tab', { name: /^Changes/ })).toHaveAttribute('aria-keyshortcuts', '3');
    await expect(tabs(page).getByRole('tab', { name: /^Review/ })).toHaveAttribute('aria-keyshortcuts', '4');
  });

  test('the old ?prTab=comments opens Activity, and the URL says activity', async ({ page }) => {
    await setup(page, { story: false });
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=comments`);
    await expect(tabs(page).getByRole('tab', { name: /^Activity/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('pr-activity-tab')).toBeVisible();
    await expect(page).toHaveURL(/prTab=activity/);
  });

  test('the old ?prTab=threads opens the Review tab, with no code', async ({ page }) => {
    await setup(page, { story: false });
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=threads`);
    await expect(tabs(page).getByRole('tab', { name: /^Review/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel', { name: 'Review' })).toBeVisible();
    await expect(page).toHaveURL(/prTab=ai_review/);
    await expect(page.locator('[data-file-block]')).toHaveCount(0);
  });

  test('with the AI features off the Review tab is still there, with no run button and no review read', async ({ page }) => {
    await installMockApi(page);
    const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: false } };
    await page.route(
      (u) => u.pathname.endsWith('/api/me'),
      (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me) }),
    );
    const reviewReads: string[] = [];
    page.on('request', (r) => {
      if (new URL(r.url()).pathname.endsWith('/claude-review')) reviewReads.push(r.url());
    });
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=threads`);
    await expect(tabs(page).getByRole('tab', { name: /^Review/ })).toHaveAttribute('aria-selected', 'true');
    const panel = page.getByRole('tabpanel', { name: 'Review' });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('button', { name: /^Review only|^Re-review only|^Fix from this review/ })).toHaveCount(0);
    expect(reviewReads).toEqual([]);
  });

  test('picking AI Review writes ai_review', async ({ page }) => {
    await setup(page, { story: false });
    await page.goto(`/app/?view=pr-detail:${PR_ID}`);
    await tabs(page).getByRole('tab', { name: /^Review/ }).click();
    await expect(page).toHaveURL(/prTab=ai_review/);
  });
});

test.describe('the Story tab', () => {
  test('is listed when the PR names a story, right before Fix, and renders the story view', async ({ page }) => {
    await setup(page, { story: true });
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=story`);
    const story = tabs(page).getByRole('tab', { name: /^ACME-/ });
    await expect(story).toHaveAttribute('aria-selected', 'true');
    // Fix sits right after the Ticket tab (2026-12-15).
    const names = await tabs(page).getByRole('tab').allInnerTexts();
    const at = names.findIndex((n) => n.startsWith('ACME-7'));
    expect(at).toBeGreaterThan(0);
    expect(names[at + 1]).toMatch(/^Fix/);
    const pane = page.getByTestId('pr-story-tab');
    await expect(pane.getByTestId('story-view-body')).toBeVisible();
    await expect(pane.getByRole('button', { name: 'Open ticket tab' })).toBeVisible();
    // One story: one Ticket tab.
    await expect(tabs(page).getByRole('tab', { name: /^ACME-/ })).toHaveCount(1);
  });

  test('several stories: one tab each, the first picked', async ({ page }) => {
    await setup(page, { story: true, two: true });
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=story`);
    const first = tabs(page).getByRole('tab', { name: 'ACME-7' });
    const second = tabs(page).getByRole('tab', { name: 'ACME-8' });
    await expect(first).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('pr-story-tab')).toHaveAttribute('data-story', 'ACME-7');
    await second.click();
    await expect(second).toHaveAttribute('aria-selected', 'true');
    await expect(first).toHaveAttribute('aria-selected', 'false');
    await expect(page.getByTestId('pr-story-tab')).toHaveAttribute('data-story', 'ACME-8');
    await expect(page).toHaveURL(/prTab=story/);
  });

  test('picking it writes ?prTab=story', async ({ page }) => {
    await setup(page, { story: true });
    await page.goto(`/app/?view=pr-detail:${PR_ID}`);
    await tabs(page).getByRole('tab', { name: /^ACME-/ }).click();
    await expect(page).toHaveURL(/prTab=story/);
    await expect(page.getByTestId('pr-story-tab')).toBeVisible();
  });

  test('is absent when the PR names no story; a stale ?prTab=story shows Overview', async ({ page }) => {
    await setup(page, { story: false });
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=story`);
    await expect(tabs(page).getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    await expect(tabs(page).getByRole('tab', { name: /^ACME-/ })).toHaveCount(0);
    await expect(page.getByTestId('pr-story-tab')).toHaveCount(0);
  });
});

test.describe('the PR header', () => {
  test('shows the head commit, short and linked to GitHub, and no criteria chip', async ({ page }) => {
    await setup(page, { story: true, criteria: [CHECK] });
    await page.goto(`/app/?view=pr-detail:${PR_ID}`);
    const line = page.getByTestId('pr-header-review-line');
    const head = line.getByTestId('pr-header-head-commit');
    await expect(head).toHaveText('deadbee');
    await expect(head).toHaveAttribute('href', /\/pull\/\d+\/commits\/deadbeef$/);
    await expect(head).toHaveAttribute('title', 'deadbeef on GitHub');
    await expect(line.getByTestId('pr-chip-criteria')).toHaveCount(0);
  });
});

const CHECK: NonNullable<PrDetail['criteria']>[number] = {
  ident: IDENT,
  key: 'ACME-7',
  title: 'Login form',
  reviewId: 1,
  met: 2,
  partlyMet: 0,
  notMet: 1,
  unsettled: 0,
  total: 3,
  checkedAt: new Date().toISOString(),
  olderHead: false,
};

test.describe('the Ticket tab coverage', () => {
  test('carries the count and the verdict mark after the key', async ({ page }) => {
    await setup(page, { story: true, criteria: [CHECK] });
    await page.goto(`/app/?view=pr-detail:${PR_ID}`);
    const tab = tabs(page).getByRole('tab', { name: /^ACME-7/ });
    await expect(tab).toHaveText('ACME-72/3');
    await expect(tab.getByTestId('ticket-tab-count')).toHaveText('2/3');
    await expect(tab.getByTestId('ticket-tab-verdict')).toHaveAttribute('data-verdict', 'partial');
    await expect(tab.getByRole('img', { name: 'Partial coverage' })).toBeVisible();
  });

  test('every criterion done: all pass', async ({ page }) => {
    await setup(page, { story: true, criteria: [{ ...CHECK, met: 3, notMet: 0 }] });
    await page.goto(`/app/?view=pr-detail:${PR_ID}`);
    const tab = tabs(page).getByRole('tab', { name: /^ACME-7/ });
    await expect(tab.getByTestId('ticket-tab-count')).toHaveText('3/3');
    await expect(tab.getByTestId('ticket-tab-verdict')).toHaveAttribute('data-verdict', 'all');
  });

  test('no check: the plain key, no count', async ({ page }) => {
    await setup(page, { story: true });
    await page.goto(`/app/?view=pr-detail:${PR_ID}`);
    const tab = tabs(page).getByRole('tab', { name: /^ACME-7/ });
    await expect(tab).toHaveText('ACME-7');
    await expect(tab.getByTestId('ticket-tab-verdict')).toHaveCount(0);
  });
});
