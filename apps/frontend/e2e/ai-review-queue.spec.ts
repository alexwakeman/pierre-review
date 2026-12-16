import { test, expect, type Page } from '@playwright/test';
import type { ClaudeFinding, ClaudeReview, ClaudeReviewResponse, ClaudeThreadAssessment } from '@pierre-review/shared';
import { fixtures, installMockApi } from './mock-api.js';

// THE AI REVIEW TAB'S MAIN PATH (docs/FRONTEND.md § The AI Review tab): the verdict band with its counts,
// (folded to its first row until opened), then ONE queue of every reviewable item in groups (Blocker, To fix,
// Question, Minor, SonarCloud and CI, Done), each row
// one line with no tick box or per-row button; picking a row opens that item in the pane beside the queue.
// Wide, the queue and the open item share one height (the pane's), so what is under them never moves.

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
    finding(4, 'question', 'Should an empty report still be written?', 'The caller may expect no file at all.', 8),
  ],
};

async function openReview(page: Page, review: ClaudeReview = REVIEW): Promise<void> {
  await installMockApi(page);
  const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
  await page.route(
    (u) => u.pathname.endsWith('/api/me'),
    (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me) }),
  );
  const body: ClaudeReviewResponse = { enabled: true, auth: 'ok', review, history: [] };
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
    await expect(band).toContainText('1 to fix, 1 question, 1 minor');
    // Folded to its first row by default: the summary shows once the chevron opens the band.
    await expect(band).not.toContainText('The export works, but an empty report breaks the file.');
    await page.getByTestId('review-band-toggle').click();
    await expect(band).toContainText('The export works, but an empty report breaks the file.');

    const queue = page.getByTestId('review-queue');
    await expect(queue.getByRole('list', { name: 'Blocker' })).toContainText('An empty report writes no header row');
    await expect(queue.getByRole('list', { name: 'To fix' })).toContainText('Commas inside a cell are not quoted');
    await expect(queue.getByRole('list', { name: 'Question' })).toContainText('Should an empty report still be written?');
    await expect(queue.getByRole('list', { name: 'Question' })).not.toContainText('Name the header constant in capitals');
    await expect(queue.getByRole('list', { name: 'Minor' })).toContainText('Name the header constant in capitals');
    // No tick boxes on this screen.
    await expect(queue.getByRole('checkbox')).toHaveCount(0);
    // One source (only AI findings): no source chips.
    await expect(queue.getByRole('group', { name: 'Show' })).toHaveCount(0);
    // The rows never name the reader's own model: the title gets the room.
    await expect(queue.getByRole('list', { name: 'Blocker' })).not.toContainText('Claude');

    // A row sits indented under its heading: its mark starts right of the heading's mark.
    const headingMark = queue.getByRole('button', { name: /^Blocker/ }).locator('span').first();
    const rowMark = queue.getByRole('list', { name: 'Blocker' }).getByRole('img', { name: 'Blocker' });
    expect((await rowMark.boundingBox())!.x).toBeGreaterThan((await headingMark.boundingBox())!.x + 8);

    // The first row is open to start with. The row is its title only; what it is and who raised it (the
    // model, for the reader's own run) are the open item's chips, said once.
    const pane = page.getByTestId('review-open-item');
    await expect(pane.getByRole('heading', { name: 'An empty report writes no header row' })).toBeVisible();
    await expect(pane).toContainText('With zero rows the writer returns an empty string');
    const chips = pane.locator('[data-open-item-chips]');
    await expect(chips).toContainText('AI finding');
    await expect(chips).toContainText('Blocker');
    await expect(pane.locator('[data-open-item-by]')).toHaveText(/Claude/);
    await expect(queue.getByRole('list', { name: 'Blocker' })).not.toContainText('Claude');

    // FIXED HEIGHT (wide): the block's height and whatever follows it hold still when another item opens.
    const block = page.getByTestId('review-queue-block');
    const before = (await block.boundingBox())!;

    // Pick another row: it is marked current and the pane shows it.
    const row = queue.getByRole('button', { name: /Commas inside a cell are not quoted/ });
    await row.click();
    await expect(row).toHaveAttribute('aria-current', 'true');
    await expect(pane.getByRole('heading', { name: 'Commas inside a cell are not quoted' })).toBeVisible();
    await expect(pane).toContainText('A cell holding a comma splits into two columns.');
    await expect(pane).not.toContainText('With zero rows the writer returns an empty string');
    const after = (await block.boundingBox())!;
    expect(after.height).toBe(before.height);
    expect(after.y).toBe(before.y);
    // The open item scrolls on its own inside the block.
    await expect(pane).toHaveCSS('overflow-y', 'auto');
  });
});

// SAME ISSUE (docs/FRONTEND.md § The AI Review tab → Same issue): the run named a reviewer thread as the
// same defect as its blocker, so the two are ONE row, counted once; the open item lists the thread under
// "Same issue", and pressing it shows the thread's own card.
function thread(threadId: number, login: string, excerpt: string, validity: ClaudeThreadAssessment['validity']): ClaudeThreadAssessment {
  return {
    ref: `R${threadId}`,
    threadId,
    sent: true,
    carried: false,
    authorLogin: login,
    authorIsBot: true,
    path: 'src/reports/csv.ts',
    line: 12,
    excerpt,
    commentCount: 1,
    lastCommentAt: AT,
    url: null,
    validity,
    addressed: 'not_addressed',
    explanation: 'The writer still returns an empty string for zero rows.',
    reason: 'The header is still missing on an empty report.',
    draftReply: null,
    assessedAtHead: HEAD,
  };
}

const LINKED: ClaudeReview = {
  ...REVIEW,
  findings: [{ ...REVIEW.findings[0]!, sameIssue: ['thread:41'] }],
  threadAssessments: [
    thread(41, 'coderabbitai[bot]', 'An empty export has no header line.', 'valid'),
    thread(42, 'copilot[bot]', 'Rename this variable.', 'not_valid'),
  ],
};

test.describe('same issue', () => {
  test('one row per set, counted once; "Same issue" reaches the other member', async ({ page }) => {
    await openReview(page, LINKED);
    const band = page.getByTestId('review-verdict-band');
    // The blocker and the thread it names are one item: no separate "to fix".
    await expect(band).toContainText('1 blocker');
    await expect(band).not.toContainText('to fix');

    const queue = page.getByTestId('review-queue');
    // Two sources: the chips show. A row is its title only: no who, no state, no same-issue count.
    await expect(queue.getByRole('group', { name: 'Show' })).toContainText('Reviewer threads');
    await expect(queue.getByRole('list', { name: 'Minor' })).toContainText('Rename this variable.');
    await expect(queue.getByRole('list', { name: 'Minor' })).not.toContainText('copilot[bot]');
    const blockers = queue.getByRole('list', { name: 'Blocker' });
    await expect(blockers).toContainText('An empty report writes no header row');
    await expect(blockers).not.toContainText('+1 same');
    // The count is a chip on the open item instead.
    await expect(page.getByTestId('review-open-item').locator('[data-open-item-chips]')).toContainText('+1 same');
    await expect(queue.getByRole('list', { name: 'To fix' })).toHaveCount(0);
    await expect(queue).not.toContainText('An empty export has no header line.');

    const pane = page.getByTestId('review-open-item');
    await expect(pane.getByRole('heading', { name: 'An empty report writes no header row' })).toBeVisible();
    const same = pane.getByTestId('same-issue');
    await expect(same).toContainText('Same issue');
    const other = same.getByRole('button', { name: /Reviewer thread.*An empty export has no header line/ });
    await expect(other).toContainText('coderabbitai[bot]');
    await other.click();
    // The thread's own card, in the pane; the list now names the finding.
    await expect(pane.getByRole('heading', { name: 'An empty export has no header line.' })).toBeVisible();
    await expect(pane).toContainText('The header is still missing on an empty report.');
    await expect(pane.getByTestId('same-issue')).toContainText('AI finding');
    // The row stays the set's.
    await expect(blockers.getByRole('button', { name: /An empty report writes no header row/ })).toHaveAttribute('aria-current', 'true');
  });
});
