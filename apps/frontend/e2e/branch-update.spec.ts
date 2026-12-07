import { test, expect, type Page } from '@playwright/test';
import type { PrDetail, PrMergeOptions, UpdateBranchBody, UpdateBranchResult } from '@pierre-review/shared';
import { fixtures, installMockApi, prDetailFor } from './mock-api.js';

// "Rebase on main" / "Merge main in" (docs/FRONTEND.md § Updating a branch), from the row menu on
// Pending and on Open PRs:
//   • a right-click opens the menu and only THEN reads the live merge options (the one GitHub read)
//   • the two items name the real base branch, and show only when the branch is behind
//   • choosing one posts the strategy, and the toast says it landed
//   • a branch that is up to date gets no items

function mergeOptions(over: Partial<PrMergeOptions> = {}): PrMergeOptions {
  return {
    allowedMethods: ['merge', 'squash'],
    defaultMethod: 'merge',
    mergeable: true,
    mergeStateStatus: 'behind',
    conflicts: false,
    behind: true,
    blocked: false,
    behindBy: 3,
    baseRef: 'main',
    canUpdateBranch: true,
    canRebaseUpdate: true,
    mergeQueue: null,
    autoMerge: { allowedByRepo: true, armed: null },
    ...over,
  };
}

/** Serve one PR's merge options and record its update-branch posts. */
async function mockPr(page: Page, prId: number, options: PrMergeOptions): Promise<{ optionReads: () => number; updates: UpdateBranchBody[] }> {
  let reads = 0;
  const updates: UpdateBranchBody[] = [];
  await page.route(
    (url) => url.pathname === `/api/prs/${prId}/merge-options`,
    (route) => {
      reads += 1;
      return route.fulfill({ json: options });
    },
  );
  await page.route(
    (url) => url.pathname === `/api/prs/${prId}/update-branch`,
    (route) => {
      const body = route.request().postDataJSON() as UpdateBranchBody;
      updates.push(body);
      const result: UpdateBranchResult = { ok: true, headSha: 'a'.repeat(40), strategy: body.strategy ?? 'rebase' };
      return route.fulfill({ json: result });
    },
  );
  return { optionReads: () => reads, updates };
}

test.describe('Pending row menu', () => {
  async function gotoDependencies(page: Page): Promise<void> {
    await installMockApi(page);
    await page.goto('/app/?view=activity&activityRepo=attention');
    await expect(page.getByTestId('attention-view')).toBeVisible();
    await page.getByRole('tab', { name: /Dependencies/ }).click();
  }
  const bump = (page: Page) => page.getByRole('option', { name: /Bump eslint/ });

  test('right-click offers Rebase on main and Merge main in, read only on open', async ({ page }) => {
    await gotoDependencies(page);
    const pr = await mockPr(page, 202, mergeOptions());
    await expect(bump(page)).toBeVisible();
    // Nothing on the board reads merge options to paint.
    expect(pr.optionReads()).toBe(0);

    await bump(page).click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Pull request #82' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Overview' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /^Rebase on main/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /^Merge main in/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /^Rebase on main/ })).toContainText('3 behind');
    expect(pr.optionReads()).toBe(1);
    // Behind: never Merge.
    await expect(menu.getByRole('menuitem', { name: 'Merge', exact: true })).toHaveCount(0);

    await menu.getByRole('menuitem', { name: /^Merge main in/ }).click();
    await expect(menu).toHaveCount(0);
    await expect.poll(() => pr.updates).toEqual([{ strategy: 'merge' }]);
    await expect(page.getByTestId('branch-update-toast')).toHaveAttribute('title', /Merged main into #82/);
  });

  test('an up-to-date branch gets no update items; a row about a PR still gets the menu', async ({ page }) => {
    await gotoDependencies(page);
    const pr = await mockPr(page, 202, mergeOptions({ behind: false, behindBy: 0, canUpdateBranch: false, mergeStateStatus: 'clean' }));
    await bump(page).click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Pull request #82' });
    await expect(menu.getByRole('menuitem', { name: 'Changes' })).toBeVisible();
    await expect.poll(() => pr.optionReads()).toBe(1);
    await expect(menu.getByRole('menuitem', { name: /Checking for new commits/ })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: /^Rebase on/ })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: /^Merge .* in/ })).toHaveCount(0);
    expect(pr.updates).toEqual([]);
  });

  test('Shift+F10 opens it on the selected row', async ({ page }) => {
    await gotoDependencies(page);
    await mockPr(page, 202, mergeOptions());
    await bump(page).click();
    await page.getByRole('listbox', { name: 'Pending items' }).focus();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu', { name: 'Pull request #82' })).toBeVisible();
  });
});

test.describe('Open PRs row menu', () => {
  test('names the real base branch: a stacked PR rebases on its parent\'s branch', async ({ page }) => {
    await installMockApi(page);
    // The reader can push to the repo (the fixture's default sends no write set).
    const openPrs = { ...fixtures.OPEN_PRS, writableRepoIds: [fixtures.REPO.id] };
    await page.route(
      (url) => url.pathname === '/api/open-prs',
      (route) => route.fulfill({ json: openPrs }),
    );
    const pr = await mockPr(page, 101, mergeOptions({ baseRef: 'feature/auth', behindBy: 1 }));
    await page.goto('/app/?view=activity');
    const row = page.getByRole('option', { name: /Inbox: add login form/ });
    await expect(row).toBeVisible();
    await row.click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Pull request #101' });
    const rebase = menu.getByRole('menuitem', { name: /^Rebase on feature\/auth/ });
    await expect(rebase).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /^Merge feature\/auth in/ })).toBeVisible();
    await rebase.click();
    await expect.poll(() => pr.updates).toEqual([{ strategy: 'rebase' }]);
    await expect(page.getByTestId('branch-update-toast')).toHaveAttribute('title', /Rebased #101 on feature\/auth/);
  });
});

test.describe('PR pane: Show actions', () => {
  async function openPane(page: Page, options: PrMergeOptions, over: Partial<PrDetail> = {}) {
    await installMockApi(page);
    const detail: PrDetail = { ...prDetailFor(101), state: 'open', viewerCanPush: true, ...over };
    await page.route(
      (u) => u.pathname === '/api/prs/101',
      (r) => r.fulfill({ json: detail }),
    );
    const pr = await mockPr(page, 101, options);
    await page.goto('/app/?view=pr-detail:101');
    return pr;
  }

  test('the two buttons sit beside Merge, not inside it, and read nothing until revealed', async ({ page }) => {
    const pr = await openPane(page, mergeOptions());
    const reveal = page.getByRole('button', { name: 'Show actions' });
    await expect(reveal).toBeVisible();
    expect(pr.optionReads()).toBe(0);
    await reveal.click();
    const control = page.getByTestId('branch-update-control');
    await expect(control).toContainText('3 commits behind main');
    await expect(control.getByRole('button', { name: 'Rebase on main' })).toBeVisible();
    await expect(control.getByRole('button', { name: 'Merge main in' })).toBeVisible();
    await control.getByRole('button', { name: 'Rebase on main' }).click();
    await expect.poll(() => pr.updates).toEqual([{ strategy: 'rebase' }]);
    // The Merge panel no longer offers an update.
    await page.getByRole('button', { name: /^Merge/ }).first().click();
    await expect(page.getByLabel('How to bring in the base branch')).toHaveCount(0);
  });

  test('a draft still gets the update; an up-to-date branch gets nothing', async ({ page }) => {
    await openPane(page, mergeOptions({ behind: false, behindBy: 0, canUpdateBranch: false }), { isDraft: true });
    await page.getByRole('button', { name: 'Show actions' }).click();
    await expect(page.getByRole('button', { name: 'Hide actions' })).toBeVisible();
    await expect(page.getByTestId('branch-update-control')).toHaveCount(0);
  });
});
