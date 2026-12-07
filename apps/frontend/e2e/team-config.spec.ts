import { expect, test } from '@playwright/test';
import type {
  TeamConfigApplyBody,
  TeamConfigApplyResponse,
  TeamConfigExportPrBody,
  TeamConfigExportPrResponse,
  TeamConfigExportResponse,
  TeamConfigPreviewResponse,
  TeamConfigResponse,
} from '@pierre-review/shared';
import { installMockApi } from './mock-api.js';

// Settings → Team config (docs/TEAM-CONFIG.md): paste a GitHub link, Preview lists what Apply will do (the
// workspace, the repos, the moves to tick, the settings in words), Apply sends only the ticked moves, then each
// repository's loading state shows and the toast counts them.
const HASH = 'c'.repeat(64);
const URL = 'https://github.com/acme/platform/blob/main/ensemble/team.json';

const PREVIEW: TeamConfigPreviewResponse = {
  source: { url: URL, owner: 'acme', repo: 'platform', ref: 'main', refKind: 'branch', path: 'ensemble/team.json' },
  version: 2,
  fileHash: HASH,
  workspace: { action: 'create', workspaceId: null, name: 'Payments', matchedBy: null },
  repos: {
    toAdd: ['acme/payments-api'],
    alreadyHere: [],
    toMove: [
      { repoId: 1, repo: 'acme/web', fromWorkspaceId: 1, fromWorkspace: 'Default' },
      { repoId: 2, repo: 'acme/api', fromWorkspaceId: 1, fromWorkspace: 'Default' },
    ],
    externalElsewhere: [],
  },
  settings: ['Auto review: on.', 'Review effort: high.'],
  note: 'Agreed by the payments team.',
};

const linked = (loading: boolean): TeamConfigResponse => ({
  workspaceId: 1,
  licensed: true,
  config: {
    source: PREVIEW.source,
    appliedAt: '2026-12-06T10:00:00.000Z',
    checkedAt: '2026-12-06T10:00:00.000Z',
    checkError: null,
    note: PREVIEW.note,
    pending: [],
    autoApplied: [],
    seenHash: null,
    repos: [
      { repo: 'acme/api', repoId: 2, mode: 'watched', state: 'elsewhere', percent: null, resumeAt: null, message: null },
      { repo: 'acme/payments-api', repoId: 9, mode: 'watched', state: loading ? 'first_sync' : 'ready', percent: loading ? 40 : null, resumeAt: null, message: null },
      { repo: 'acme/web', repoId: 1, mode: 'watched', state: 'ready', percent: null, resumeAt: null, message: null },
    ],
    notInConfig: [],
    loading: loading ? { ready: 1, total: 2 } : null,
  },
});

test('team config: preview, tick one move, apply, then the repositories load', async ({ page }) => {
  await installMockApi(page);
  let state: TeamConfigResponse = { workspaceId: 1, licensed: true, config: null };
  const applies: TeamConfigApplyBody[] = [];
  await page.route(/\/api\/team-config(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state) }));
  await page.route(/\/api\/team-config\/loading/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ workspaces: state.config?.loading != null ? [{ workspaceId: 1, name: 'Payments', ...state.config.loading }] : [] }),
    }),
  );
  await page.route(/\/api\/team-config\/preview/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PREVIEW) }));
  await page.route(/\/api\/team-config\/apply/, async (route) => {
    applies.push(route.request().postDataJSON() as TeamConfigApplyBody);
    state = linked(true);
    const out: TeamConfigApplyResponse = { state, problems: [] };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) });
  });

  await page.goto('/app/?workspace=1&view=activity');
  await page.getByRole('button', { name: /^Search or jump/ }).click();
  await page.keyboard.type('Settings: Team config');
  await page.keyboard.press('Enter');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const load = settings.getByTestId('team-config-load');
  await load.getByRole('textbox').fill(URL);
  await load.getByRole('button', { name: 'Preview' }).click();

  const preview = settings.getByTestId('team-config-preview');
  await expect(preview.getByText('Creates the workspace Payments.')).toBeVisible();
  await expect(preview.getByText('Adds acme/payments-api.')).toBeVisible();
  await expect(preview.getByText('Review effort: high.')).toBeVisible();
  await preview.getByTestId('team-config-moves').getByRole('checkbox').first().check();
  await page.screenshot({ path: test.info().outputPath('team-config-preview.png') });
  await preview.getByRole('button', { name: 'Apply' }).click();

  expect(applies).toEqual([{ url: URL, fileHash: HASH, moveRepoIds: [1] }]);
  const repos = settings.getByTestId('team-config-repos');
  await expect(repos.getByText('1 of 2 ready')).toBeVisible();
  await expect(repos.getByText('First sync · 40%')).toBeVisible();
  await expect(repos.getByRole('button', { name: 'Move here' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('team-config-loading.png') });
  await settings.getByRole('button', { name: /^Close/ }).first().click();
  await expect(page.getByTestId('team-config-loading-toast')).toBeVisible({ timeout: 10_000 });
});

test('team config: export shows the file, then raises a pull request in the picked repository', async ({ page }) => {
  await installMockApi(page);
  const EXPORTED: TeamConfigExportResponse = {
    workspaceId: 1,
    json: '{\n  "version": 2,\n  "workspace": { "name": "Payments", "repos": ["acme/payments-api"] }\n}\n',
    fileHash: 'd'.repeat(64),
    repos: [
      { repoId: 7, repo: 'acme/payments-api', external: false },
      { repoId: 8, repo: 'acme/shared-ui', external: true },
    ],
  };
  const raised: TeamConfigExportPrBody[] = [];
  await page.route(/\/api\/team-config\/export(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(EXPORTED) }));
  await page.route(/\/api\/team-config\/export\/pr/, async (route) => {
    raised.push(route.request().postDataJSON() as TeamConfigExportPrBody);
    const out: TeamConfigExportPrResponse = {
      repo: 'acme/shared-ui',
      number: 42,
      url: 'https://github.com/acme/shared-ui/pull/42',
      branch: 'ensemble/workspace-config-dddddddd',
      existing: false,
      linkAfterMerge: 'https://github.com/acme/shared-ui/blob/main/.ensemble/workspace.json',
    };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) });
  });

  await page.goto('/app/?workspace=1&view=activity');
  await page.getByRole('button', { name: /^Search or jump/ }).click();
  await page.keyboard.type('Settings: Team config');
  await page.keyboard.press('Enter');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const exp = settings.getByTestId('team-config-export');
  await exp.getByRole('button', { name: 'Export this workspace' }).click();
  await expect(exp.getByTestId('team-config-export-json')).toContainText('"Payments"');
  await expect(exp.getByRole('button', { name: 'Copy' })).toBeVisible();

  const pr = exp.getByTestId('team-config-export-pr');
  await pr.getByRole('combobox', { name: 'Repository' }).click();
  await page.getByRole('option', { name: 'acme/shared-ui (External)' }).click();
  await pr.getByRole('button', { name: 'Raise a pull request', exact: true }).click();
  await expect(pr.getByTestId('team-config-export-pr-done')).toContainText('pull request #42');
  await expect(pr.getByRole('link', { name: 'pull request #42' })).toHaveAttribute('href', 'https://github.com/acme/shared-ui/pull/42');
  expect(raised).toEqual([{ repoId: 8, fileHash: 'd'.repeat(64) }]);
  await page.screenshot({ path: test.info().outputPath('team-config-export-pr.png') });
});
