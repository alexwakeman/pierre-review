import { test, expect, type Page } from '@playwright/test';
import type { PrDetail, PrFileDiff, PrFilesResponse, RepoCodeFileResponse, RepoCodeTreeResponse } from '@pierre-review/shared';
import { installMockApi, prDetailFor } from './mock-api.js';

// A REPO PAGE'S CODE TAB (Activity/RepoCodeView.tsx; docs/FRONTEND.md § The Code tab).
//
//   • The listing answers `preparing` while the server copies the repository; the tab says so and
//     asks again until it is ready.
//   • The root README opens first. A Markdown file RENDERS by default, with the Changes tab's
//     "Plain text" / "Rendered" toggle and the SAME remembered choice; it is untrusted (no script).
//     A relative link to a file on the branch opens it here (its GitHub address stays the href),
//     Back returns; one to a folder with no README opens that folder in the file list (scrolled to,
//     the file still open); one to a file the branch lacks prints as text. A non-Markdown file has
//     no toggle.
//   • "Wrap lines" is the Changes tab's switch: off, a long line scrolls sideways.
//   • A file whose commit left the cache (409) offers Reload, which asks for the listing again.
//   • "Go to file" filters by name: the rail becomes the list of matches; Enter opens the best one,
//     Escape clears and the tree comes back.
//   • A PR's Changes tab opens a changed file here, on the default branch: a modified file by its
//     path, a renamed one by its OLD path, never an added one. A path the branch does not have
//     opens the README, and the tab says so.
//   • ⚠ Opening or closing a folder NEVER moves the file list: only a reveal (a new file picked) may
//     scroll it. A big tree, the README (selected) below every folder, folders opened one by one.
//   • A listing read from the reader's own clone says so ("From your clone", the folder on hover);
//     one from Ensemble's copy says nothing.

const REPO_ID = 10; // mock-api's acme/web
const SHA = 'a'.repeat(40);
const LONG = `const long = '${'x'.repeat(400)}';`;

const FILES: Record<string, string[]> = {
  'README.md': [
    '# Acme web',
    '',
    'Read [the guide](https://example.com/guide) and [setup](./docs/setup.md#run).',
    '',
    'See [the missing page](./nope.md) and [the docs folder](./docs).',
    '',
    '<script>window.__pwned = true</script>',
  ],
  'docs/setup.md': ['# Setup', '', 'Run it.'],
  'src/app.ts': ['export const a = 1;', LONG],
};

type CodeOpts = { preparingFirst?: boolean; goneFor?: string; local?: boolean; files?: Record<string, string[]> };

async function installCodeRoutes(page: Page, opts: CodeOpts = {}): Promise<{ treeReads: () => number }> {
  let treeReads = 0;
  const FILES_NOW = opts.files ?? FILES;
  await installMockApi(page);
  // The repo page opens on its Activity tab, whose charts read `/api/insights/:id/analytics`. The
  // mock answers that with `{}`, and the charts throw on it (no fixture yet; no other spec opens a
  // repo page). A failed read leaves the panel out, which is all this spec needs.
  await page.route(
    (url) => url.pathname === `/api/insights/${REPO_ID}/analytics`,
    (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"NotMocked","message":"not mocked"}' }),
  );
  await page.route(
    (url) => url.pathname === `/api/repos/${REPO_ID}/code/tree`,
    (route) => {
      treeReads += 1;
      const preparing = opts.preparingFirst === true && treeReads === 1;
      const body: RepoCodeTreeResponse = preparing
        ? { status: 'preparing', repoId: REPO_ID }
        : {
            status: 'ready',
            repoId: REPO_ID,
            branch: 'main',
            sha: SHA,
            files: Object.keys(FILES_NOW),
            total: Object.keys(FILES_NOW).length,
            truncated: false,
            githubUrl: 'https://github.com/acme/web',
            source: opts.local === true ? 'local' : 'cache',
            localPath: opts.local === true ? '/home/dev/code/web' : null,
          };
      return route.fulfill({ status: preparing ? 202 : 200, contentType: 'application/json', body: JSON.stringify(body) });
    },
  );
  await page.route(
    (url) => url.pathname === `/api/repos/${REPO_ID}/code/file`,
    (route) => {
      const path = new URL(route.request().url()).searchParams.get('path') ?? '';
      if (path === opts.goneFor) {
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'NotCached', message: 'This commit is no longer on this computer. Reload the file list.' }),
        });
      }
      const lines = FILES_NOW[path] ?? null;
      const body: RepoCodeFileResponse = { path, sha: SHA, lines, refused: lines == null ? 'missing' : null, bytes: 10 };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    },
  );
  return { treeReads: () => treeReads };
}

async function openCode(page: Page, opts: CodeOpts = {}): Promise<{ treeReads: () => number }> {
  const got = await installCodeRoutes(page, opts);
  await page.goto(`/app/?view=activity&activityRepo=${REPO_ID}`);
  await page.getByRole('tab', { name: 'Code' }).click();
  return got;
}

const filePane = (page: Page) => page.getByTestId('repo-code-file');

test.describe('Repo page: the Code tab', () => {
  test('says it is copying, then lists the files and opens the README rendered', async ({ page }) => {
    const { treeReads } = await openCode(page, { preparingFirst: true });
    await expect(page.getByTestId('repo-code-preparing')).toBeVisible();
    await expect(page.getByTestId('repo-code')).toBeVisible({ timeout: 10_000 });
    expect(treeReads()).toBeGreaterThanOrEqual(2);

    const rendered = filePane(page).getByTestId('markdown-rendered');
    await expect(rendered.getByRole('heading', { name: 'Acme web' })).toBeVisible();
    await expect(rendered.getByRole('link', { name: 'the guide' })).toHaveAttribute('href', 'https://example.com/guide');
    // A link to a file the branch does not have prints as text; the script never runs.
    await expect(rendered.getByRole('link', { name: 'the missing page' })).toHaveCount(0);
    await expect(rendered).toContainText('the missing page');
    expect(await page.evaluate(() => (window as unknown as { __pwned?: boolean }).__pwned)).toBeUndefined();
    await expect(filePane(page).getByTestId('markdown-view-toggle')).toHaveText('Plain text');
    await expect(page.getByTestId('repo-code-source')).toHaveCount(0);
  });

  test('a listing from the reader’s clone says so, with the folder on hover', async ({ page }) => {
    await openCode(page, { local: true });
    const note = page.getByTestId('repo-code-source');
    await expect(note).toHaveText('From your clone');
    await expect(note).toHaveAttribute('title', '/home/dev/code/web');
  });

  test('a relative Markdown link opens the file here, and Back returns', async ({ page }) => {
    await openCode(page);
    const link = filePane(page).getByTestId('markdown-rendered').getByRole('link', { name: 'setup' });
    await expect(link).toHaveAttribute('href', `https://github.com/acme/web/blob/${SHA}/docs/setup.md`);
    await link.click();
    await expect(filePane(page)).toContainText('docs/setup.md');
    await expect(filePane(page).getByTestId('markdown-rendered').getByRole('heading', { name: 'Setup' })).toBeVisible();
    // The tree shows where it is.
    await expect(page.getByRole('button', { name: 'setup.md', pressed: true })).toBeVisible();
    const back = filePane(page).getByTestId('repo-code-back');
    await expect(back).toHaveText('README.md');
    await back.click();
    await expect(filePane(page).getByTestId('markdown-rendered').getByRole('heading', { name: 'Acme web' })).toBeVisible();
    await expect(filePane(page).getByTestId('repo-code-back')).toHaveCount(0);
  });

  test('a link to a folder with no README opens the folder in the file list', async ({ page }) => {
    await openCode(page);
    const folder = page.getByRole('button', { name: /^docs\/?/ });
    await expect(folder).toHaveAttribute('aria-expanded', 'false');
    await filePane(page).getByTestId('markdown-rendered').getByRole('link', { name: 'the docs folder' }).click();
    await expect(folder).toHaveAttribute('aria-expanded', 'true');
    await expect(folder).toBeFocused();
    await expect(page.getByRole('button', { name: 'setup.md' })).toBeVisible();
    // The README is still the open file.
    await expect(filePane(page).getByTestId('markdown-rendered').getByRole('heading', { name: 'Acme web' })).toBeVisible();
  });

  test('toggles Markdown to plain text and back, and remembers the choice', async ({ page }) => {
    await openCode(page);
    const toggle = filePane(page).getByTestId('markdown-view-toggle');
    await toggle.click();
    await expect(filePane(page).getByTestId('markdown-rendered')).toHaveCount(0);
    await expect(filePane(page).getByTestId('code-lines')).toContainText('# Acme web');
    await expect(toggle).toHaveText('Rendered');

    // Another Markdown file opens the same way.
    await page.getByRole('button', { name: /^docs\/?$/ }).click();
    await page.getByRole('button', { name: 'setup.md' }).click();
    await expect(filePane(page)).toContainText('docs/setup.md');
    await expect(filePane(page).getByTestId('code-lines')).toContainText('# Setup');

    // A non-Markdown file has no toggle.
    await page.getByRole('button', { name: /^src\/?$/ }).click();
    await page.getByRole('button', { name: 'app.ts' }).click();
    await expect(filePane(page)).toContainText('src/app.ts');
    await expect(filePane(page).getByTestId('markdown-view-toggle')).toHaveCount(0);

    // Back to rendered, and it stays across a reload.
    await page.getByRole('button', { name: 'README.md' }).click();
    await filePane(page).getByTestId('markdown-view-toggle').click();
    await expect(filePane(page).getByTestId('markdown-rendered')).toBeVisible();
    await page.reload();
    await page.getByRole('tab', { name: 'Code' }).click();
    await expect(filePane(page).getByTestId('markdown-rendered')).toBeVisible();
  });

  test('Wrap lines off scrolls a long line sideways; on wraps it', async ({ page }) => {
    await openCode(page);
    await page.getByRole('button', { name: /^src\/?$/ }).click();
    await page.getByRole('button', { name: 'app.ts' }).click();
    const code = filePane(page).getByTestId('code-lines');
    await expect(code).toContainText('export const a');
    const sideways = (): Promise<boolean> => code.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    const wrap = page.getByRole('switch', { name: 'Wrap lines' });
    if (!(await wrap.isChecked())) await wrap.click();
    await expect(wrap).toBeChecked();
    await expect.poll(sideways).toBe(false);
    await wrap.click();
    await expect(wrap).not.toBeChecked();
    await expect.poll(sideways).toBe(true);
  });

  test('a file whose commit left the cache offers Reload, which lists the files again', async ({ page }) => {
    const { treeReads } = await openCode(page, { goneFor: 'src/app.ts' });
    await expect(page.getByTestId('repo-code')).toBeVisible();
    await page.getByRole('button', { name: /^src\/?$/ }).click();
    await page.getByRole('button', { name: 'app.ts' }).click();
    await expect(filePane(page)).toContainText('Reload the file list.');
    const before = treeReads();
    await filePane(page).getByRole('button', { name: 'Reload' }).click();
    await expect.poll(treeReads).toBeGreaterThan(before);
  });

  test('Go to file lists matches; Enter opens the best one; Escape brings the tree back', async ({ page }) => {
    await openCode(page);
    const box = page.getByRole('combobox', { name: 'Go to file' });
    await box.fill('app');
    const results = page.getByTestId('go-to-file-results');
    await expect(results.getByRole('option')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'README.md' })).toHaveCount(0);
    await box.press('Enter');
    await expect(filePane(page)).toContainText('src/app.ts');
    await expect(filePane(page).getByTestId('code-lines')).toContainText('export const a');

    await box.fill('nothing-like-this');
    await expect(results).toContainText('No file matches.');
    await box.press('Escape');
    await expect(box).toHaveValue('');
    await expect(results).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'README.md' })).toBeVisible();
  });
});

test.describe('Repo page: a large file list', () => {
  // 40 folders of 30 files; the README sits below every folder, so opening one pushes it down.
  const BIG: Record<string, string[]> = { 'README.md': ['# Big', '', 'See [folder 35](dir35/).'] };
  for (let d = 0; d < 40; d += 1) {
    for (let f = 0; f < 30; f += 1) BIG[`dir${String(d).padStart(2, '0')}/file${f}.ts`] = ['x'];
  }
  const rail = (page: Page) => page.getByRole('navigation', { name: 'Files' }).locator('xpath=..');
  const dirRow = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}/?`) });

  test('opening and closing folders never moves the list', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openCode(page, { files: BIG });
    await expect(filePane(page)).toContainText('README.md');
    await rail(page).evaluate((el) => (el.scrollTop = 0));
    await expect.poll(() => rail(page).evaluate((el) => el.scrollTop)).toBe(0);

    for (const name of ['dir02', 'dir05', 'dir01', 'dir30']) {
      await dirRow(page, name).scrollIntoViewIfNeeded();
      const top = await rail(page).evaluate((el) => el.scrollTop);
      const y = (await dirRow(page, name).boundingBox())!.y;
      await dirRow(page, name).click();
      await expect(page.getByRole('button', { name: 'file29.ts' }).first()).toBeVisible();
      await page.waitForTimeout(150);
      expect(await rail(page).evaluate((el) => el.scrollTop)).toBe(top);
      expect((await dirRow(page, name).boundingBox())!.y).toBe(y);
    }
    // Closing one moves nothing either.
    const top = await rail(page).evaluate((el) => el.scrollTop);
    const y = (await dirRow(page, 'dir30').boundingBox())!.y;
    await dirRow(page, 'dir30').click();
    await page.waitForTimeout(150);
    expect(await rail(page).evaluate((el) => el.scrollTop)).toBe(top);
    expect((await dirRow(page, 'dir30').boundingBox())!.y).toBe(y);
  });

  test('a link to a folder far down opens it and brings it into view', async ({ page }) => {
    await openCode(page, { files: BIG });
    await rail(page).evaluate((el) => (el.scrollTop = 0));
    await filePane(page).getByTestId('markdown-rendered').getByRole('link', { name: 'folder 35' }).click();
    await expect(dirRow(page, 'dir35')).toHaveAttribute('aria-expanded', 'true');
    await expect(dirRow(page, 'dir35')).toBeInViewport();
  });

  test('picking a file far down still brings it into view', async ({ page }) => {
    await openCode(page, { files: BIG });
    await rail(page).evaluate((el) => (el.scrollTop = 0));
    const box = page.getByRole('combobox', { name: 'Go to file' });
    await box.fill('dir39 file29');
    await box.press('Enter');
    await box.press('Escape');
    const row = page.getByRole('button', { name: 'file29.ts', pressed: true });
    await expect(row).toBeInViewport();
  });
});

test.describe('Changes tab → the Code tab', () => {
  const PR_ID = 101;
  const PATCH = ['@@ -1,1 +1,1 @@', '-x', '+y'].join('\n');

  async function openChanges(page: Page): Promise<void> {
    await installCodeRoutes(page);
    const base = prDetailFor(PR_ID);
    const f = (path: string, status: PrFileDiff['status'], previousPath?: string): PrFileDiff => ({
      path,
      status,
      additions: 1,
      deletions: 1,
      patch: PATCH,
      githubUrl: `https://github.com/acme/web/pull/1/files#diff-${path}`,
      blobUrl: `https://github.com/acme/web/blob/deadbeef/${path}`,
      ...(previousPath != null ? { previousPath } : {}),
    });
    const files: PrFileDiff[] = [
      f('src/app.ts', 'modified'),
      f('docs/install.md', 'renamed', 'docs/setup.md'),
      f('src/brand-new.ts', 'added'),
      f('src/gone.ts', 'modified'),
    ];
    const detail: PrDetail = { ...base, headSha: 'b'.repeat(40) };
    const body: PrFilesResponse = { files, truncated: false, nextPage: null, headSha: detail.headSha };
    await page.route(
      (url) => url.pathname === `/api/prs/${PR_ID}`,
      (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) }),
    );
    await page.route(
      (url) => url.pathname === `/api/prs/${PR_ID}/files`,
      (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
    );
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=changes`);
  }
  const block = (page: Page, path: string) => page.locator(`[data-file-block="${path}"]`);

  test('a modified file opens on the default branch; an added file offers nothing', async ({ page }) => {
    await openChanges(page);
    await expect(block(page, 'src/brand-new.ts')).toBeVisible();
    await expect(block(page, 'src/brand-new.ts').getByTestId('open-in-code')).toHaveCount(0);
    await block(page, 'src/app.ts').getByTestId('open-in-code').click();
    await expect(page.getByTestId('repo-code')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Code' })).toHaveAttribute('aria-selected', 'true');
    await expect(filePane(page)).toContainText('src/app.ts');
    await expect(filePane(page).getByTestId('code-lines')).toContainText('export const a');
  });

  test('a renamed file opens under its old name', async ({ page }) => {
    await openChanges(page);
    await block(page, 'docs/install.md').getByTestId('open-in-code').click();
    await expect(filePane(page)).toContainText('docs/setup.md');
    await expect(page.getByTestId('repo-code-not-on-branch')).toHaveCount(0);
  });

  test('a path the branch does not have opens the README and says so', async ({ page }) => {
    await openChanges(page);
    await block(page, 'src/gone.ts').getByTestId('open-in-code').click();
    await expect(page.getByTestId('repo-code-not-on-branch')).toHaveText('src/gone.ts isn’t on main. Showing the README.');
    await expect(filePane(page)).toContainText('README.md');
  });
});
