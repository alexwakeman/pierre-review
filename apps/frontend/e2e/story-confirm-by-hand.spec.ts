import { test, expect, type Page } from '@playwright/test';
import { fixtures, installMockApi } from './mock-api.js';
import {
  criterionConfirmationKey,
  type CriterionConfirmation,
  type CriterionConfirmationsResponse,
  type TicketPrsResponse,
  type TicketReview,
  type TicketReviewStatesResponse,
  type WorkspaceTrackerSettings,
} from '@pierre-review/shared';

// "CONFIRMED BY HAND" (docs/FRONTEND.md § The story view → Confirmed by hand): a "Can't tell" criterion offers
// "Confirm by hand"; once confirmed the row shows its own person mark, the word "Confirmed by hand", who and
// when, and "Withdraw"; the state line keeps the check's count and says the hand count apart. A "Not met"
// criterion never offers it.

const IDENT = 'jira:https://acme.atlassian.net#ACME-7';
const P1 = fixtures.PRS[0]!;

const CHECK: TicketReview = {
  id: 507,
  ident: IDENT,
  ticketKey: 'ACME-7',
  ticketTitle: 'Fast report export',
  ticket: null,
  workspaceId: fixtures.WORKSPACE.id,
  originPrId: P1.id,
  trigger: 'manual',
  status: 'succeeded',
  model: 'claude-opus-5-5',
  costUsd: 0.3,
  error: null,
  refused: null,
  createdAt: '2026-12-10T09:58:00.000Z',
  startedAt: '2026-12-10T09:58:00.000Z',
  completedAt: '2026-12-10T10:00:00.000Z',
  alignment: 'partly_aligned',
  summary: 'The export works. Its speed cannot be read from the code.',
  assessment: {
    alignment: 'partly_aligned',
    summary: 'The export works. Its speed cannot be read from the code.',
    criteria: [
      { ref: 'AC1', index: 0, text: 'A Download CSV button on the report', status: 'met', explanation: null, deliveredBy: [P1.id], evidence: [], expectedIn: null },
      { ref: 'AC2', index: 1, text: 'A 10,000-row export finishes in under 2 seconds', status: 'unclear', explanation: 'Speed depends on the data; the code cannot show it.', deliveredBy: [], evidence: [], expectedIn: null },
      { ref: 'AC3', index: 2, text: 'The export is recorded in the audit log', status: 'not_met', explanation: null, deliveredBy: [], evidence: [], expectedIn: null },
    ],
    missing: [],
    notRequested: [],
  },
  members: [],
  items: [],
};

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function setUp(page: Page): Promise<{ writes: string[] }> {
  await installMockApi(page);
  const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
  await page.route((u) => u.pathname.endsWith('/api/me'), (r) => r.fulfill(json(me)));
  const prs: TicketPrsResponse = {
    workspaceId: fixtures.WORKSPACE.id,
    ident: IDENT,
    found: true,
    ticket: { key: 'ACME-7', title: 'Fast report export', url: 'https://acme.atlassian.net/browse/ACME-7', provider: 'jira', status: { name: 'In Progress', category: 'indeterminate' } },
    open: [P1],
    merged: [],
    closed: [],
    outsideWorkspace: 0,
    truncated: false,
  };
  await page.route((u) => u.pathname.endsWith('/api/ticket-prs'), (r) => r.fulfill(json(prs)));
  const states: TicketReviewStatesResponse = {
    states: [
      {
        ident: IDENT,
        status: 'current',
        staleBecause: [],
        changedPrIds: [],
        latestRunId: CHECK.id,
        runningRunId: null,
        alignment: 'partly_aligned',
        counts: { met: 1, partlyMet: 0, notMet: 1, unclear: 1, notChecked: 0, total: 3 },
        memberCount: 1,
        checkedAt: CHECK.completedAt,
        autoCheck: { status: 'up_to_date', reason: null, startsAt: null, lastChange: null },
      },
    ],
  };
  await page.route((u) => u.pathname.endsWith('/api/ticket-reviews/states'), (r) => r.fulfill(json(states)));
  const tracker: WorkspaceTrackerSettings = {
    workspaceId: fixtures.WORKSPACE.id,
    issue: { provider: 'jira', baseUrl: 'https://acme.atlassian.net', projectKeys: ['ACME'], matchScope: 'title_branch' },
    jira: { email: null, hasToken: false },
    providerChosen: true,
    githubIssuesRepos: [],
  };
  await page.route((u) => /\/api\/workspaces\/\d+\/tracker$/.test(u.pathname), (r) => r.fulfill(json(tracker)));
  await page.route((u) => u.pathname.endsWith(`/api/ticket-reviews/${CHECK.id}`), (r) => r.fulfill(json(CHECK)));

  // The confirmations, kept in this test: POST adds (words from the run, as the server does), DELETE removes.
  let rows: CriterionConfirmation[] = [];
  const writes: string[] = [];
  const body = (): CriterionConfirmationsResponse => ({ ticketReviewId: CHECK.id, workspaceId: CHECK.workspaceId, ident: IDENT, confirmations: rows });
  await page.route(
    (u) => /\/api\/ticket-reviews\/\d+\/confirmations(\/\d+)?$/.test(u.pathname),
    async (r) => {
      const method = r.request().method();
      if (method === 'POST') {
        const { ref } = r.request().postDataJSON() as { ref: string };
        const c = CHECK.assessment!.criteria.find((x) => x.ref === ref)!;
        writes.push(`confirm ${ref}`);
        rows = [
          { id: 41, workspaceId: CHECK.workspaceId, ident: IDENT, criterionKey: criterionConfirmationKey(c.text), ref, text: c.text, login: 'dana', confirmedAt: new Date().toISOString(), ticketReviewId: CHECK.id },
        ];
      } else if (method === 'DELETE') {
        writes.push(`withdraw ${r.request().url().split('/').pop()}`);
        rows = [];
      }
      return r.fulfill(json(body()));
    },
  );
  return { writes };
}

test('a "Can’t tell" criterion is confirmed by hand, counted apart, then withdrawn', async ({ page }) => {
  const { writes } = await setUp(page);
  await page.goto(`/app/?view=${encodeURIComponent(`ticket:${IDENT}`)}`);
  const ledger = page.getByTestId('story-criteria');
  const line = page.getByTestId('story-state-line');
  await expect(line).toContainText('1 of 3 criteria met');
  await expect(page.getByTestId('story-hand-count')).toHaveCount(0);

  // "Not met" never offers it.
  const ac3 = ledger.locator('[data-ledger-criterion="AC3"]');
  await expect(ac3.getByTestId('criterion-confirm-by-hand')).toHaveCount(0);

  // "Can't tell" (closed until opened, like every row) offers it beside "Ask how to test".
  const ac2 = ledger.locator('[data-ledger-criterion="AC2"]');
  await expect(ac2).toContainText('Can’t tell');
  await expect(ac2.getByTestId('criterion-detail')).toHaveCount(0);
  await ac2.getByRole('button', { expanded: false }).first().click();
  await expect(ac2.getByRole('button', { name: 'Ask how to test' })).toBeVisible();
  // The ⓘ beside it says it stays on this computer.
  await ac2.getByRole('button', { name: 'About “Confirm by hand”' }).click();
  await expect(page.getByText('It is saved on this computer only: nothing is written to the tracker or GitHub.')).toBeVisible();
  await page.keyboard.press('Escape');
  await ac2.getByTestId('criterion-confirm-by-hand').click();

  // Its own mark and word; who and when; Withdraw; "Ask how to test" kept.
  await expect(ac2.locator('[data-hand-mark]').first()).toBeVisible();
  await expect(ac2).toContainText('Confirmed by hand');
  await expect(ac2).not.toContainText('Can’t tell');
  await expect(ac2.getByTestId('criterion-hand-line')).toContainText('Confirmed by hand by dana');
  await expect(ac2.getByRole('button', { name: 'Ask how to test' })).toBeVisible();
  await expect(ac2.getByTestId('criterion-confirm-by-hand')).toHaveCount(0);

  // The state line: the check's count unchanged, the hand count apart, and ONE mark — the overall verdict, which
  // counts the hand confirmation (AC3 is still not met, so the coverage is partial).
  await expect(line).toContainText('1 of 3 criteria met');
  await expect(page.getByTestId('story-hand-count')).toHaveText(' · 1 confirmed by hand');
  await expect(line.getByTestId('story-verdict-mark')).toHaveCount(1);
  await expect(line.getByRole('img', { name: 'Partial coverage: 1 met, 1 not met, 1 confirmed by hand' })).toBeVisible();

  await ac2.getByTestId('criterion-withdraw-hand').click();
  await expect(ac2).toContainText('Can’t tell');
  await expect(ac2.getByTestId('criterion-confirm-by-hand')).toBeVisible();
  await expect(page.getByTestId('story-hand-count')).toHaveCount(0);
  expect(writes).toEqual(['confirm AC2', 'withdraw 41']);
});
