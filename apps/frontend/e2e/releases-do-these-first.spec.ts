import { expect, test } from '@playwright/test';
import { foldReleaseCheck, type ReleaseCheckInput, type ReleaseCheckTicketInput, type ReleasesResponse } from '@pierre-review/shared';
import { installMockApi } from './mock-api.js';

// THIS SPRINT → RELEASES (docs/RELEASES.md § Releases tab 2a, 3b): the ticket list (★) first, then "Holding the release" and "Do these
// first" read off the ticket list (the cards above the ★), every ticket with its title and tracker status,
// and a ticket opening the story TRAY — the sprint boards' drawer. No ladders, no AI panel.
//
// api: v1 (ACME-1 Done, the ★) · v2 (ACME-2 In Progress) · v3 (ACME-3 Done, held by ACME-2).

const ROOT = 'https://acme.atlassian.net';
const ident = (key: string): string => `jira:${ROOT}#${key}`;
const day = (d: number): Date => new Date(Date.UTC(2026, 10, d, 12));
const sha = (c: string): string => c.padEnd(40, '0');

function releasesCheck(): ReleasesResponse {
  const specs = [
    { name: 'v1', d: 1, prs: [1] },
    { name: 'v2', d: 2, prs: [2] },
    { name: 'v3', d: 3, prs: [3] },
  ];
  const ticket = (key: string, title: string, statusName: string, done: boolean): ReleaseCheckTicketInput => ({
    ident: ident(key), key, title, url: `${ROOT}/browse/${key}`, statusName, done, readState: 'ok',
  });
  const input: ReleaseCheckInput = {
    settings: { releaseSuffix: '-rc', hotfixSuffix: '-hotfix' },
    repos: [
      {
        repoId: 1,
        fullName: 'acme/api',
        name: 'api',
        writable: true,
        tags: specs.map((s) => ({ name: s.name, sha: sha(s.name), committedAt: day(s.d), taggedAt: null, onDefaultBranch: true, moved: false })),
        ranges: specs.map((s, i) => ({
          tagName: s.name,
          sha: sha(s.name),
          baseTagName: i > 0 ? specs[i - 1]!.name : null,
          baseSha: i > 0 ? sha(specs[i - 1]!.name) : null,
          prIds: s.prs,
          unresolvedPrNumbers: [],
          unmatchedCommits: 0,
        })),
      },
    ],
    prs: [1, 2, 3].map((n) => ({
      id: n, repoId: 1, number: n, title: `change ${n}`, url: `https://github.com/acme/api/pull/${n}`, isBot: false, mergedAt: day(n), ticketIdents: [ident(`ACME-${n}`)],
    })),
    tickets: [
      ticket('ACME-1', 'Monthly report export', 'Done', true),
      ticket('ACME-2', 'Refund reasons in the export', 'In Progress', false),
      ticket('ACME-3', 'Export column order', 'Done', true),
    ],
  };
  return {
    workspaceId: 1,
    configured: true,
    hasReleasableRepos: true,
    releaseSuffix: '-rc',
    hotfixSuffix: '-hotfix',
    latestRelease: null,
    latestReleaseTagAt: null,
    check: foldReleaseCheck(input),
  };
}

test('Releases: holders first, "Do this next" names titles and statuses, a ticket opens the story tray', async ({ page }) => {
  await installMockApi(page);
  const body = releasesCheck();
  // Registered after the mock, so it wins.
  await page.route(
    (url) => url.pathname.endsWith('/api/releases'),
    (route) => (route.request().method() === 'GET' ? route.fulfill({ json: body }) : route.fallback()),
  );
  await page.goto('/app/?workspace=1&view=sprint&sprintTab=releases');
  const view = page.getByTestId('releases-view');
  await expect(view).toBeVisible();

  // The ticket list (★) comes first, then Holding the release, then "Do this next".
  const holders = view.getByTestId('release-holders');
  const plan = view.getByTestId('release-plan');
  const list = view.getByTestId('release-tickets');
  await expect(holders).toContainText('ACME-2');
  const [h, p, l] = await Promise.all([holders.boundingBox(), plan.boundingBox(), list.boundingBox()]);
  expect(l!.y).toBeLessThan(h!.y);
  expect(h!.y).toBeLessThan(p!.y);

  // No ladders and no AI panel.
  await expect(view.getByTestId('release-ladders')).toHaveCount(0);
  await expect(view.getByTestId('release-blockers')).toHaveCount(0);

  // One card, the best step: finish ACME-2, then ACME-2 and ACME-3 (the cards above the ★) can be released.
  const step = plan.getByTestId('release-move');
  await expect(step).toHaveCount(1);
  const work = step.getByTestId('release-work-chip');
  await expect(work).toHaveText(/ACME-2\s*Refund reasons in the export\s*· In Progress/);
  await expect(step.getByTestId('release-step-ticket')).toHaveText([/ACME-2.*In Progress/, /ACME-3\s*Export column order\s*· Done/]);
  // The card names no tags.
  await expect(step).not.toContainText('api v2');

  // A ticket opens the drawer, not a tab.
  await work.click();
  const tray = page.getByTestId('sprint-story-tray');
  await expect(tray).toBeVisible();
  await expect(tray).toContainText('ACME-2');
  await expect(page).toHaveURL(/sprintStory=/);
  // The drawer shows no ticket as written: no column, no row.
  await expect(tray.getByTestId('story-view-body')).toHaveAttribute('data-ticket', 'none');
  await expect(tray.getByTestId('story-ticket-rail')).toHaveCount(0);
  await expect(tray.getByTestId('story-ticket-expand')).toHaveCount(0);
  await page.screenshot({ path: process.env.RELEASES_SHOT ?? 'test-results/releases-do-these-first.png' });
});
