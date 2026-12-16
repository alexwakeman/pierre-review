import { test, expect, type Page } from '@playwright/test';
import type {
  ClaudeFinding,
  ClaudeReview,
  ClaudeReviewChatResponse,
  ClaudeReviewResponse,
  ClaudeThreadAssessment,
  PrDetail,
} from '@pierre-review/shared';
import { fixtures, installMockApi, prDetailFor } from './mock-api.js';

// THE AI REVIEW TAB'S BAND AND REVIEW CHAT (docs/FRONTEND.md § The AI Review tab → The verdict band,
// The review chat): no "Post…" button; the meta row names no ticket, and "Add tickets" shows only while
// the PR has none (the meta row shows once the folded band is opened); the chat is ONE full-width section
// under the queue, above the checks, NOT SHOWN and unread until the list's ⋯ menu opens it; the open AI
// finding's "Add to chat" pins it and shows the chat expanded; a reviewer thread has no such button.

const PR_ID = fixtures.PRS[0]!.id;
const HEAD = 'a'.repeat(40);
const AT = '2026-12-01T10:00:00.000Z';

function finding(id: number, severity: ClaudeFinding['severity'], title: string): ClaudeFinding {
  return {
    id,
    reviewId: 900,
    path: 'src/reports/csv.ts',
    line: id * 10,
    side: 'RIGHT',
    diffAnchorId: `anchor-${id}`,
    severity,
    title,
    body: `${title}. The body.`,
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

const THREAD: ClaudeThreadAssessment = {
  ref: 'R41',
  threadId: 41,
  sent: true,
  carried: false,
  authorLogin: 'coderabbitai[bot]',
  authorIsBot: true,
  path: 'src/reports/csv.ts',
  line: 12,
  excerpt: 'Rename this variable.',
  commentCount: 1,
  lastCommentAt: AT,
  url: null,
  validity: 'valid',
  addressed: 'not_addressed',
  explanation: 'The name is still short.',
  reason: 'A longer name reads better.',
  draftReply: null,
  assessedAtHead: HEAD,
};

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
  findings: [finding(1, 'blocker', 'An empty report writes no header row'), finding(2, 'warning', 'Commas inside a cell are not quoted')],
  threadAssessments: [THREAD],
};

/** The tab on PR `PR_ID`; counts every read of the review's chat thread. */
async function openReview(page: Page, { ticket = false }: { ticket?: boolean } = {}): Promise<{ chatReads: () => number }> {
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
  if (ticket) {
    const detail: PrDetail = {
      ...prDetailFor(PR_ID),
      tickets: [{ key: 'ACME-7', url: 'https://acme.atlassian.net/browse/ACME-7', provider: 'jira', ident: 'jira:https://acme.atlassian.net#ACME-7' }],
    };
    await page.route(
      (u) => u.pathname === `/api/prs/${PR_ID}`,
      (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) }),
    );
  }
  let reads = 0;
  const thread: ClaudeReviewChatResponse = { reviewId: 900, findingId: null, messages: [], headMoved: false, answering: false };
  await page.route(
    (u) => u.pathname === '/api/claude-reviews/900/chat',
    (r) => {
      if (r.request().method() === 'GET') reads += 1;
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(thread) });
    },
  );
  await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=ai_review`);
  await expect(page.getByTestId('review-verdict-band')).toBeVisible();
  return { chatReads: () => reads };
}

test.describe('the AI Review band', () => {
  test('no Post… button; no ticket in the meta row; Add tickets only while the PR has no ticket', async ({ page }) => {
    await openReview(page);
    const band = page.getByTestId('review-verdict-band');
    await expect(band.getByRole('button', { name: /Re-review/ }).first()).toBeVisible();
    await expect(band.getByRole('button', { name: /^Post/ })).toHaveCount(0);
    // Folded to its first row to start with: the meta row shows once the chevron opens the band.
    const meta = page.getByTestId('review-meta-row');
    await expect(meta).toHaveCount(0);
    const toggle = page.getByTestId('review-band-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(meta.getByRole('button', { name: 'Add tickets' })).toBeVisible();
    await expect(meta).not.toContainText('Ticket ');
    // The choice is remembered in this browser.
    expect(await page.evaluate(() => window.localStorage.getItem('ensemble.reviewBand.open'))).toBe('1');
  });

  test('a PR with a ticket: no Add tickets, and the meta row still names no ticket', async ({ page }) => {
    await openReview(page, { ticket: true });
    // Diagram this PR sits in the band's first row, shown while the band is folded.
    await expect(page.getByTestId('review-band-pinned').getByRole('button', { name: 'Diagram this PR' })).toBeVisible();
    await page.getByTestId('review-band-toggle').click();
    const meta = page.getByTestId('review-meta-row');
    await expect(meta).toBeVisible();
    await expect(meta.getByRole('button', { name: 'Add tickets' })).toHaveCount(0);
    await expect(meta).not.toContainText('ACME-7');
  });
});

test.describe('the review chat', () => {
  test('hidden until the list\'s ⋯ menu opens it, under the queue, above the checks; read only once opened', async ({ page }) => {
    const { chatReads } = await openReview(page);
    const chat = page.getByTestId('review-chat');
    // Nothing of the chat on the page to start with.
    await expect(chat).toHaveAttribute('data-revealed', 'false');
    await expect(chat).toBeHidden();
    await expect(page.getByRole('button', { name: /Chat about this review/ })).toHaveCount(0);
    // Hidden: no read of the thread.
    await page.waitForTimeout(300);
    expect(chatReads()).toBe(0);

    // The ⋯ menu at the top right of the list opens it, expanded.
    await page.getByTestId('review-queue-more').click();
    await page.getByTestId('review-queue-more-panel').getByTestId('open-review-chat').click();
    await expect(page.getByTestId('review-queue-more-panel')).toHaveCount(0);
    await expect(chat).toHaveAttribute('data-revealed', 'true');
    const toggle = chat.getByRole('button', { name: /Chat about this review/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(chat.getByRole('textbox', { name: 'Question about this review' })).toHaveAttribute('placeholder', 'Ask about this review');
    await expect.poll(chatReads).toBe(1);
    // Full width, under the queue block. Both boxes in ONE frame, once the reveal's smooth scroll has
    // stopped (two separate reads straddle the scroll and disagree).
    const boxes = () =>
      page.evaluate(() => {
        const r = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
        const b = r('review-queue-block');
        const c = r('review-chat');
        return { block: { x: b.x, y: b.y, width: b.width, height: b.height }, box: { x: c.x, y: c.y, width: c.width } };
      });
    let last = '';
    await expect
      .poll(async () => {
        const now = JSON.stringify(await boxes());
        const still = now === last;
        last = now;
        return still;
      })
      .toBe(true);
    const { block, box } = await boxes();
    expect(box.y).toBeGreaterThanOrEqual(block.y + block.height);
    expect(box.x).toBeLessThanOrEqual(block.x + 1);
    expect(box.width).toBeGreaterThan(block.width * 0.9);

    // Its title hides it again.
    await toggle.click();
    await expect(chat).toHaveAttribute('data-revealed', 'false');
    await expect(chat).toBeHidden();
  });

  test('Add to chat on the open finding pins it and expands the chat; a reviewer thread has no button', async ({ page }) => {
    await openReview(page);
    const pane = page.getByTestId('review-open-item');
    await expect(pane.getByRole('heading', { name: 'An empty report writes no header row' })).toBeVisible();
    const chat = page.getByTestId('review-chat');
    await expect(chat).toHaveAttribute('data-revealed', 'false');

    await pane.getByRole('button', { name: /Add to the review chat: Blocker · An empty report writes no header row/ }).click();
    await expect(chat).toHaveAttribute('data-revealed', 'true');
    await expect(chat.getByRole('button', { name: /Chat about this review/ })).toHaveAttribute('aria-expanded', 'true');
    await expect(chat.locator('header')).toContainText('1 pinned');
    const pills = chat.getByRole('list', { name: 'Items to explain' });
    await expect(pills).toContainText('Blocker · An empty report writes no header row');
    await expect(pane.getByRole('button', { name: /In the review chat/ })).toContainText('In chat');

    // Another finding adds a second pill; removing one keeps the other.
    await page.getByTestId('review-queue').getByRole('button', { name: /Commas inside a cell are not quoted/ }).click();
    await pane.getByRole('button', { name: /Add to the review chat: Warning · Commas/ }).click();
    await expect(pills.getByRole('listitem')).toHaveCount(2);
    await pills.getByRole('button', { name: /Remove Blocker · An empty report writes no header row/ }).click();
    await expect(pills.getByRole('listitem')).toHaveCount(1);
    await expect(pills).toContainText('Commas inside a cell are not quoted');

    // A reviewer thread cannot be pinned (the server pins findings and story items only).
    await page.getByTestId('review-queue').getByRole('button', { name: /Rename this variable/ }).click();
    await expect(pane.getByRole('heading', { name: 'Rename this variable.' })).toBeVisible();
    await expect(pane.locator('[data-add-to-chat]')).toHaveCount(0);
  });
});
