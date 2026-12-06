import { expect, test } from '@playwright/test';
import type { TeamPolicyAcceptBody, TeamPolicyResponse } from '@pierre-review/shared';
import { installMockApi } from './mock-api.js';

// Settings → Team policy, version 2 (docs/TEAM-POLICY.md § Accepting a file): the team rules file's changes are
// listed in words and apply only on Accept, naming THAT file's hash; Export builds a file on a press.
const RULES_HASH = 'b'.repeat(64);
const base = (accepted: boolean): TeamPolicyResponse => ({
  workspaceId: 1,
  applied: true,
  notAppliedReason: null,
  repos: [
    {
      repoId: 1,
      repo: 'acme/web',
      state: 'ok',
      policy: {
        version: 2,
        automation: { auto_review: true },
        ai: {},
        review: { effort: 'high' },
        dependencies: { switches: {} },
        relatedRepos: { 'acme/web': ['acme/api'] },
        tracker: null,
      },
      rules: ['Auto review is on.', 'Review effort: high.', 'acme/web is related to acme/api.'],
      errors: [],
      commitOid: 'a1b2c3d4e5f6',
      readAt: '2026-12-01T10:00:00.000Z',
      fileHash: RULES_HASH,
      hasSettings: true,
    },
  ],
  clash: { repoId: 1, repo: 'acme/web', usable: true },
  teamRules: {
    repoId: 1,
    fileHash: RULES_HASH,
    accepted,
    changes: accepted
      ? []
      : [
          { key: 'automation.auto_review', words: 'Auto review turns on.', enabling: true },
          { key: 'review.effort', words: "Reviews of this workspace's PRs run at high effort.", enabling: true },
        ],
    related: [{ repo: 'acme/web', related: [{ repo: 'acme/api', state: 'not_synced' }] }],
  },
});

test('team rules: the changes in words, Accept names the file, Export on a press', async ({ page }) => {
  await installMockApi(page);
  let state = base(false);
  const accepts: TeamPolicyAcceptBody[] = [];
  let exports = 0;
  await page.route(/\/api\/team-policy(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state) }));
  await page.route(/\/api\/team-policy\/accept/, async (route) => {
    accepts.push(route.request().postDataJSON() as TeamPolicyAcceptBody);
    state = base(true);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state) });
  });
  await page.route(/\/api\/team-policy\/export/, async (route) => {
    exports += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ workspaceId: 1, json: '{\n  "version": 2\n}\n' }) });
  });
  await page.goto('/app/?workspace=1&view=activity');
  await page.getByRole('button', { name: /^Search or jump/ }).click();
  await page.keyboard.type('Settings: Team policy');
  await page.keyboard.press('Enter');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const panel = settings.getByTestId('team-policy-accept');
  await expect(panel.getByText('Auto review turns on.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Add to workspace' })).toBeVisible();
  expect(exports).toBe(0);
  await page.screenshot({ path: test.info().outputPath('team-policy.png') });

  await panel.getByRole('button', { name: 'Accept' }).click();
  await expect(panel.getByText(/You accepted acme\/web’s team rules/)).toBeVisible();
  expect(accepts).toEqual([{ repoId: 1, fileHash: RULES_HASH }]);

  await settings.getByRole('button', { name: 'Export as team config' }).click();
  await expect(settings.getByTestId('team-policy-export').locator('pre')).toContainText('"version": 2');
  expect(exports).toBe(1);
});
