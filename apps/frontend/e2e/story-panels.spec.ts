import { test, expect, type Page } from '@playwright/test';
import type { StoryChatDetailResponse, StoryChatListResponse, StoryChatLive, StoryChatSummary, TicketPrsResponse, TicketStoryResponse } from '@pierre-review/shared';
import { fixtures, installMockApi } from './mock-api.js';

// THE STORY VIEW'S PANELS AND ITS CHAT (docs/FRONTEND.md § The story view, items 4 and 5):
//   - The Ticket panel starts COLLAPSED on every mount: a narrow column on the right of the ledger that opens
//     it beside the ledger; its own button collapses it. The tracker's text is read only while it is open.
//     "Design" is a show/hide button under the state line.
//   - "Ask about this story" is a section of the ledger, under Docs check and above Pull requests, closed
//     until opened; the agent is prepared only once it is open.
//   - ⚠ A long chat title in the chat picker never widens the page.

const IDENT = 'jira:https://acme.atlassian.net#ACME-9';
const P1 = fixtures.PRS[0]!;
const storyUrl = `/app/?view=${encodeURIComponent(`ticket:${IDENT}`)}`;
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const LONG_TITLE =
  'How do I test by hand that the export of a report with more than five hundred rows streams every row and still writes the header when the report is empty and the customer has no permission to read it';

const CHAT: StoryChatSummary = {
  id: 71,
  workspaceId: fixtures.WORKSPACE.id,
  ident: IDENT,
  title: LONG_TITLE,
  turnCount: 1,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:05:00.000Z',
};
const LIVE: StoryChatLive = { state: 'cold', chatId: null, note: null, activity: [], partial: '', checkouts: [], repos: [] };

async function open(page: Page, opts: { chats?: StoryChatSummary[]; workSummary?: string } = {}): Promise<{ trackerReads: () => number; prepares: () => number }> {
  await installMockApi(page);
  const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
  await page.route((u) => u.pathname.endsWith('/api/me'), (r) => r.fulfill(json(me)));
  // The ticket, with one open pull request (never checked: the ledger still draws Docs check and Pull requests).
  const prs: TicketPrsResponse = {
    workspaceId: fixtures.WORKSPACE.id,
    ident: IDENT,
    found: true,
    ticket: { key: 'ACME-9', title: 'Export a report as CSV', url: 'https://acme.atlassian.net/browse/ACME-9', provider: 'jira', status: { name: 'In Progress', category: 'indeterminate' } },
    open: [P1],
    merged: [],
    closed: [],
    outsideWorkspace: 0,
    truncated: false,
  };
  await page.route((u) => u.pathname.endsWith('/api/ticket-prs'), (r) => r.fulfill(json(prs)));
  if (opts.workSummary != null) {
    const story: TicketStoryResponse = {
      workspaceId: fixtures.WORKSPACE.id,
      ident: IDENT,
      found: false,
      ticket: null,
      briefState: 'none',
      brief: null,
      story: null,
      comments: [],
      workSummary: opts.workSummary,
    };
    await page.route((u) => u.pathname.endsWith('/api/ticket-story'), (r) => r.fulfill(json(story)));
  }
  let trackerReads = 0;
  let prepares = 0;
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (/\/api\/prs\/\d+\/tracker-ticket$/.test(path)) trackerReads += 1;
    if (path.endsWith('/api/story-chats/prepare')) prepares += 1;
  });
  if (opts.chats != null) {
    const chats = opts.chats;
    await page.route(
      (u) => u.pathname.endsWith('/api/story-chats'),
      (r) => r.fulfill(json({ workspaceId: fixtures.WORKSPACE.id, ident: IDENT, chats, live: LIVE } satisfies StoryChatListResponse)),
    );
    await page.route(
      (u) => /\/api\/story-chats\/\d+$/.test(u.pathname),
      (r) =>
        r.fulfill(
          json({
            chat: chats[0]!,
            turns: [
              {
                id: 1,
                question: LONG_TITLE,
                answer: 'Export a report with 501 rows and count the lines in the file.',
                status: 'done',
                error: null,
                costUsd: null,
                provider: 'claude',
                model: 'claude-opus-5-5',
                createdAt: '2026-12-01T10:00:00.000Z',
                finishedAt: '2026-12-01T10:05:00.000Z',
              },
            ],
            live: LIVE,
          } satisfies StoryChatDetailResponse),
        ),
    );
  }
  await page.goto(storyUrl);
  await expect(page.getByTestId('story-view-body')).toBeVisible();
  return { trackerReads: () => trackerReads, prepares: () => prepares };
}

const overflow = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('the work summary heads the view, above the state line', async ({ page }) => {
  const words = 'Managers can download any report as a CSV file. Large reports arrive by email.';
  await open(page, { workSummary: words });
  const summary = page.getByTestId('story-work-summary');
  await expect(summary).toHaveText(words);
  const line = page.getByTestId('story-state-line');
  await expect(line).toBeVisible();
  expect((await summary.boundingBox())!.y).toBeLessThan((await line.boundingBox())!.y);
  // The check's own sentence is gone from the state line.
  await expect(page.getByTestId('story-state-sentence')).toHaveCount(0);
});

test('Ticket is a collapsed column on the right from the start, opens beside the ledger, and is never remembered', async ({ page }) => {
  // Wide enough for two columns (the body measures its own width, not the window's).
  await page.setViewportSize({ width: 1600, height: 900 });
  const net = await open(page);
  const body = page.getByTestId('story-view-body');
  const rail = page.getByTestId('story-ticket-rail');
  // No Ticket show/hide button under the state line any more.
  await expect(page.getByTestId('story-toggle-ticket')).toHaveCount(0);
  // Collapsed: a narrow column right of the ledger, and the tracker's text was not read.
  await expect(rail).toBeVisible();
  await expect(rail).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('story-ticket-panel')).toHaveCount(0);
  await expect(body).toHaveAttribute('data-columns', '1');
  await expect(body).toHaveAttribute('data-ticket', 'rail');
  const ledgerBox = (await page.getByTestId('story-ledger').boundingBox())!;
  const railBox = (await rail.boundingBox())!;
  expect(railBox.x).toBeGreaterThan(ledgerBox.x + ledgerBox.width - 1);
  expect(railBox.width).toBeLessThan(48);
  expect(net.trackerReads()).toBe(0);

  await rail.click();
  await expect(page.getByTestId('story-ticket-panel')).toBeVisible();
  await expect(body).toHaveAttribute('data-columns', '2');
  await expect(rail).toHaveCount(0);

  // Its own collapse control puts the column back.
  await page.getByTestId('story-ticket-collapse').click();
  await expect(page.getByTestId('story-ticket-panel')).toHaveCount(0);
  await expect(page.getByTestId('story-ticket-rail')).toBeVisible();

  // Collapsed again on every mount: an open panel is not remembered.
  await page.getByTestId('story-ticket-rail').click();
  await expect(page.getByTestId('story-ticket-panel')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('story-view-body')).toBeVisible();
  await expect(page.getByTestId('story-ticket-panel')).toHaveCount(0);
  await expect(page.getByTestId('story-ticket-rail')).toBeVisible();
});

test('"Ask about this story" is a closed section under Docs check; opening it gets the agent ready', async ({ page }) => {
  const net = await open(page);
  const chat = page.getByTestId('story-chat');
  const toggle = page.getByTestId('story-chat-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('story-chat-body')).toHaveCount(0);
  // In the ledger: after Docs check, before Pull requests.
  const order = await page.evaluate(() => {
    const ledger = document.querySelector('[data-testid="story-ledger"]')!;
    const text = (el: Element): string => (el.textContent ?? '').trim();
    return [...ledger.querySelectorAll('h2, h3')].map(text).filter((t) => /^(Docs check|Ask about this story|Pull requests)/.test(t));
  });
  // (Docs check is drawn only where the workspace has reference documents; when it is, it comes first.)
  expect(order.map((t) => t.replace(/\s*\d+$/, '')).slice(-2)).toEqual(['Ask about this story', 'Pull requests']);
  // Closed: nothing prepared.
  expect(net.prepares()).toBe(0);

  await toggle.click();
  await expect(page.getByTestId('story-chat-body')).toBeVisible();
  await expect(chat.getByRole('textbox', { name: 'Question about this story' })).toBeVisible();
  await expect.poll(() => net.prepares()).toBeGreaterThan(0);

  await toggle.click();
  await expect(page.getByTestId('story-chat-body')).toHaveCount(0);
});

for (const width of [1440, 390]) {
  test(`⚠ a long chat title never widens the page (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, { chats: [CHAT] });
    const chat = page.getByTestId('story-chat');
    await expect(page.getByTestId('story-chat-count')).toHaveText('1 saved chat');
    await page.getByTestId('story-chat-toggle').click();
    // Pick the saved chat with the long title.
    const picker = chat.getByRole('combobox', { name: 'Chat' });
    await picker.click();
    await page.getByRole('option', { name: new RegExp(LONG_TITLE.slice(0, 30)) }).click();
    await expect(chat).toContainText('Export a report with 501 rows');
    // The picker truncates; nothing runs past the edge.
    const box = await picker.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(18 * 16 + 1);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    const chatBox = await chat.boundingBox();
    expect(chatBox!.x + chatBox!.width).toBeLessThanOrEqual(width + 1);
  });
}
