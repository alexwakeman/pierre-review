import { test, expect, type Page } from '@playwright/test';
import type { AiFix, AiFixPickerPreview, SandboxRuntimeStatus } from '@pierre-review/shared';
import { AI_FIX_PREVIEW_MERGE, AI_FIX_PREVIEW_SAME_ISSUE, aiFixAutoPush, aiFixBuilt, aiFixLooping, aiFixMerged, aiFixRunning, aiFixStale, aiFixStoppedSaid, aiFixDoneSaid, fixtures, installMockApi, SANDBOX_RUNTIME_NONE } from './mock-api.js';

// AI FIX ON THE WORKSPACE SESSION (docs/SANDBOX.md § AI Fix sessions; docs/FRONTEND.md § The AI Fix tab)
// against the mocked API (mock-api.ts keeps the PR's fix per page). The picker stays; Start fix boots the
// session and runs the fix at once (the mock answers with the finished first build turn); the reader sees
// the conversation and the rail (What to fix, Repositories: only the PR's repository is pushed), asks
// for more in the same session, and pushes to the PR's branch. Plan first opens the session in chat mode
// and waits for Start fix. With no container runtime the picker stays and the run row is one line.

const PR_ID = fixtures.PRS[0]!.id;

async function openAiFix(
  page: Page,
  o: { aiFix?: AiFix | null; runtime?: SandboxRuntimeStatus; preview?: AiFixPickerPreview; onStart?: (prId: number) => AiFix } = {},
): Promise<void> {
  await installMockApi(page, {
    aiFix: o.aiFix ?? null,
    ...(o.runtime != null ? { runtime: o.runtime } : {}),
    ...(o.preview != null ? { aiFixPreview: o.preview } : {}),
    ...(o.onStart != null ? { aiFixOnStart: o.onStart } : {}),
  });
  const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
  await page.route(
    (u) => u.pathname.endsWith('/api/me'),
    (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me) }),
  );
  await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=ai_fix`);
}

test.describe('AI Fix in the sandbox', () => {
  test('Start fix runs at once in the session; follow up, then push to the PR branch', async ({ page }) => {
    await openAiFix(page);
    const start = page.locator('[data-ai-fix-action="start"]');
    await expect(start).toHaveText('Start fix');
    // The picker: one row per item; the first is shown in the reading pane.
    await expect(page.getByRole('button', { name: /test: csv\.spec\.ts fails on an empty report/ })).toBeVisible();
    await start.click();

    const session = page.getByTestId('fix-session');
    await expect(session).toBeVisible();
    await expect(page.getByTestId('ai-fix-session-status')).toContainText('Fixed. Review the changes and push them, or ask for more.');
    // The receipt: every asked item in its group (C1 fixed, C2 left on purpose with the agent's reason).
    const ledger = page.getByTestId('ai-fix-ledger');
    await expect(ledger.locator('[data-ledger-group="fixed"]')).toContainText('C1');
    await expect(ledger.locator('[data-ledger-group="left_on_purpose"]')).toContainText('The import is used by a type');
    // The terminal sits behind "Open the log".
    await expect(page.getByTestId('fix-session-conversation')).toHaveCount(0);
    await page.getByRole('button', { name: 'Open the log' }).click();
    await expect(page.getByTestId('fix-session-conversation')).toContainText('Ran npm test: 42 passed');
    await expect(page.getByTestId('fix-session-conversation')).toContainText('You · Build turn');
    // The rail (which repository is pushed, the network) sits behind the ONE run-details control.
    await expect(page.getByTestId('ai-fix-run-details')).toContainText('1 blocked');
    await page.getByTestId('ai-fix-run-details').click();
    const repos = page.getByTestId('fix-session-repos');
    await expect(repos.locator('[data-repo="acme/web"]')).toContainText('Pushes to feature/e2e-branch');
    await expect(repos.locator('[data-repo="acme/api"]')).toContainText('Read only. Edits here are left out.');
    await expect(page.getByTestId('fix-session-network')).toContainText('1 blocked');
    // The result: the left-out line, the diff and the pinned push bar.
    await expect(page.getByTestId('ai-fix-left-out')).toContainText('Edits in acme/api are left out. AI Fix pushes only acme/web.');
    await expect(page.getByText('Not built or tested here.')).toHaveCount(0);

    // A follow-up is one more turn in the SAME session.
    await page.getByRole('textbox', { name: 'Message the agent (it can change the code)' }).fill('Also handle a null row.');
    await page.locator('[data-ai-fix-action="send"]').click();
    await expect(page.getByTestId('fix-session-conversation')).toContainText('Also handle a null row.');
    await expect(page.getByTestId('fix-session-conversation')).toContainText('Build turn 2: Done');

    await page.getByRole('button', { name: 'Push', exact: true }).click();
    await expect(page.getByText('Pushed to')).toBeVisible();
    await expect(page.getByTestId('fix-session')).toHaveCount(0);
  });

  test('while the fix runs, each item shows what the agent says: working on, fixed, left on purpose, waiting', async ({ page }) => {
    await openAiFix(page, { aiFix: aiFixRunning(PR_ID) });
    await expect(page.getByRole('heading', { name: 'Fixing 5 items · 1 fixed, 1 left on purpose' })).toBeVisible();
    const ledger = page.getByTestId('ai-fix-ledger');
    await expect(ledger).toHaveAttribute('data-ledger-state', 'running');
    const group = (g: string) => ledger.locator(`[data-ledger-group="${g}"]`);
    await expect(group('working')).toContainText('C1');
    await expect(group('working')).toContainText('Working on');
    await expect(group('fixed')).toContainText('C2');
    await expect(group('left_on_purpose')).toContainText('F1');
    await expect(group('left_on_purpose')).toContainText('The second read is the header check; it reads one row.');
    await expect(group('waiting').locator('[data-ledger-row]')).toHaveCount(2);
    await expect(group('waiting')).toContainText('F2');
    await expect(group('waiting')).toContainText('T1');
    await expect(group('left_out')).toContainText('F3');
    // The groups in order; no diff while it runs, and no receipt yet.
    await expect(ledger.locator('[data-ledger-group]')).toHaveCount(5);
    expect(await ledger.locator('[data-ledger-group]').evaluateAll((els) => els.map((e) => e.getAttribute('data-ledger-group')))).toEqual(['working', 'fixed', 'left_on_purpose', 'waiting', 'left_out']);
    await expect(page.getByTestId('ai-fix-changes')).toHaveCount(0);
    await expect(page.getByTestId('ai-fix-result')).toHaveCount(0);
  });

  test('a fix stopped with no report keeps what the agent said, marked as said during the run', async ({ page }) => {
    await openAiFix(page, { aiFix: aiFixStoppedSaid(PR_ID) });
    await expect(page.getByText('The fix was stopped or discarded. Nothing was pushed.')).toBeVisible();
    const ledger = page.getByTestId('ai-fix-ledger');
    await expect(ledger).toHaveAttribute('data-ledger-state', 'finished');
    await expect(ledger.locator('[data-ledger-group="fixed"]')).toContainText('C2');
    await expect(ledger.locator('[data-ledger-group="fixed"]')).toContainText('Said during the run');
    await expect(ledger.locator('[data-ledger-group="left_on_purpose"]')).toContainText('The second read is the header check');
    // C1 was only "working on": with no report it reads nothing reported, like F2 and T1.
    await expect(ledger.locator('[data-ledger-group="nothing_reported"] [data-ledger-row]')).toHaveCount(3);
    await expect(page.getByTestId('ai-fix-ledger-said')).toContainText('No report for 2 items: shown as said during the run.');
  });

  test('⚠ a finished fix with no report counts nothing said during the run as fixed', async ({ page }) => {
    await openAiFix(page, { aiFix: aiFixDoneSaid(PR_ID) });
    await expect(page.getByTestId('ai-fix-headline')).toHaveText('0 of 6 fixed');
    await expect(page.getByTestId('ai-fix-result')).toContainText('2 as said during the run, 3 with nothing reported, 1 left out');
    const ledger = page.getByTestId('ai-fix-ledger');
    await expect(ledger.locator('[data-ledger-group="fixed"]')).toContainText('Said during the run');
    await ledger.locator('[data-ledger-group="fixed"] button').first().click();
    await expect(page.getByTestId('ai-fix-ledger-nochange')).toContainText('said during the run that it fixed this. No report says which files changed.');
  });

  test('Plan first opens the session in chat mode and waits for Start fix', async ({ page }) => {
    await openAiFix(page);
    await page.getByText('Plan first', { exact: true }).click();
    const start = page.locator('[data-ai-fix-action="start"]');
    await expect(start).toHaveText('Make a plan');
    await start.click();
    await expect(page.getByTestId('ai-fix-session-status')).toContainText('The plan is ready. Talk to the agent, then press Start fix.');
    await expect(page.getByTestId('fix-session-conversation')).toContainText('C2: I will not change it');
    // No result yet: nothing changed.
    await expect(page.getByRole('button', { name: 'Push', exact: true })).toHaveCount(0);
    await page.locator('[data-ai-fix-action="build"]').click();
    await expect(page.getByTestId('ai-fix-session-status')).toContainText('Fixed.');
    await expect(page.getByRole('button', { name: 'Push', exact: true })).toBeVisible();
  });

  test('with no container runtime, the picker stays and the run row is one line with How to set up', async ({ page }) => {
    await openAiFix(page, { runtime: SANDBOX_RUNTIME_NONE });
    await expect(page.getByRole('button', { name: /test: csv\.spec\.ts fails on an empty report/ })).toBeVisible();
    const line = page.getByTestId('ai-fix-runtime-line');
    await expect(line).toHaveAttribute('data-available', 'false');
    await expect(line).toContainText('No container runtime is installed.');
    await expect(line.getByRole('button', { name: 'How to set up a container runtime' })).toBeVisible();
    await expect(page.locator('[data-ai-fix-action="start"]')).toHaveCount(0);
  });

  test('a closed fix keeps its changes: Resume, and Discard asks once', async ({ page }) => {
    const built = aiFixBuilt(PR_ID);
    await openAiFix(page, { aiFix: { ...built, session: { ...built.session!, live: false, resumable: true, agentState: null } } });
    // Said ONCE, on the session's status line; Resume and Discard sit beside the step bar.
    await expect(page.getByTestId('ai-fix-session-status')).toContainText('The sandbox is closed.');
    await expect(page.getByRole('button', { name: 'Push', exact: true })).toBeVisible();
    await expect(page.getByTestId('ai-fix-session-buttons').locator('[data-ai-fix-action="discard"]')).toBeVisible();
    await page.getByTestId('ai-fix-session-buttons').locator('[data-ai-fix-action="resume"]').click();
    await expect(page.getByTestId('fix-session-composer')).toBeVisible();

    await page.locator('[data-ai-fix-action="discard"]').click();
    await expect(page.getByText('Stop the agent and remove the sandbox? Nothing is pushed.')).toBeVisible();
    await page.locator('[data-ai-fix-action="discard-confirm"]').click();
    await expect(page.getByTestId('fix-session')).toHaveCount(0);
    await expect(page.getByText('The fix was stopped or discarded. Nothing was pushed.')).toBeVisible();
  });

  test('a conflicting PR: the merge item is ticked first; the result shows the checked merge apart from the fix', async ({ page }) => {
    await openAiFix(page, { preview: AI_FIX_PREVIEW_MERGE, onStart: (id) => aiFixMerged(id) });
    const mergeRow = page.getByRole('region', { name: 'Merge conflicts' });
    await expect(mergeRow).toContainText('Resolve merge conflicts with main');
    await expect(mergeRow.getByRole('checkbox', { name: 'Include in the fix: Resolve merge conflicts with main' })).toBeChecked();
    await expect(page.getByTestId('ai-fix-run-bar')).toContainText('3 ticked · all fit in one fix');
    // The old separate conflict run is gone: no "Also resolve" box.
    await expect(page.getByText(/Also resolve merge conflicts/)).toHaveCount(0);
    // "Push when done" is ON by default, and the start says so.
    await expect(page.getByTestId('ai-fix-push-when-done').getByRole('checkbox')).toBeChecked();
    const startReq = page.waitForRequest((r) => r.url().endsWith(`/api/pro/prs/${PR_ID}/ai-fix`) && r.method() === 'POST');
    await page.locator('[data-ai-fix-action="start"]').click();
    const startBody = (await startReq).postDataJSON();
    expect(startBody.include).toEqual(['conflict:merge', 'ci:1', 'ci:2']);
    expect(startBody.pushWhenDone).toBe(true);

    const merge = page.getByTestId('ai-fix-merge');
    await expect(merge).toHaveAttribute('data-merge-status', 'valid');
    await expect(page.getByTestId('ai-fix-merge-check')).toContainText('Its parents are the PR head (ddddddd) and main (eeeeeee).');
    await expect(page.getByTestId('ai-fix-resolution')).toContainText('How the conflicts were resolved');
    await expect(page.getByTestId('ai-fix-resolution')).toContainText('the API caps it at 100');
    await expect(page.getByTestId('ai-fix-changes')).toContainText('Fixes on top of the merge');
    await page.getByTestId('ai-fix-run-details').click();
    await expect(page.getByTestId('fix-session-repos').locator('[data-repo="acme/web"]')).toContainText('main merged · 1 file changed');
    // A fix with the merge pushes only to the PR's own branch.
    await expect(page.getByText('New branch + open a PR')).toHaveCount(0);
    const pushReq = page.waitForRequest((r) => r.url().endsWith('/push') && r.method() === 'POST');
    await page.getByRole('button', { name: 'Push', exact: true }).click();
    expect((await pushReq).postDataJSON().target).toBe('existing');
    await expect(page.getByText('Pushed to')).toBeVisible();
  });

  test('the picker: a section heading clears and ticks its section, the pinned run bar counts it, a row opens in the pane', async ({ page }) => {
    await openAiFix(page, { preview: AI_FIX_PREVIEW_MERGE });
    const bar = page.getByTestId('ai-fix-run-bar');
    await expect(bar).toContainText('3 ticked · all fit in one fix');
    // The run bar is pinned under the list.
    expect(await bar.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
    const ci = page.getByRole('region', { name: 'CI failures' });
    await ci.getByRole('checkbox', { name: 'Clear every item in CI failures' }).click();
    await expect(ci.getByRole('checkbox', { name: /^Include in the fix:/ }).first()).not.toBeChecked();
    await expect(ci).toContainText('0 of 2');
    await expect(bar).toContainText('1 ticked · all fit in one fix');
    await ci.getByRole('checkbox', { name: 'Tick every item in CI failures' }).click();
    await expect(ci).toContainText('2 of 2');
    await expect(bar).toContainText('3 ticked');
    // Picking a row shows it in the reading pane (not a stack of cards).
    await ci.getByRole('button', { name: /lint: unused import in ReportHeader\.tsx/ }).click();
    await expect(page.getByTestId('fix-picker-pane')).toContainText('lint: unused import in ReportHeader.tsx');
    // Start sends what is ticked.
    const startReq = page.waitForRequest((r) => r.url().endsWith(`/api/pro/prs/${PR_ID}/ai-fix`) && r.method() === 'POST');
    await ci.getByRole('checkbox', { name: 'Include in the fix: test: csv.spec.ts fails on an empty report' }).click();
    await expect(bar).toContainText('2 ticked');
    await bar.locator('[data-ai-fix-action="start"]').click();
    expect((await startReq).postDataJSON().include).toEqual(['conflict:merge', 'ci:2']);
  });

  test('the picker: a same-issue set is one row; its tick box ticks every member; the pane names the other', async ({ page }) => {
    await openAiFix(page, { preview: AI_FIX_PREVIEW_SAME_ISSUE });
    const bar = page.getByTestId('ai-fix-run-bar');
    // The count stays a count of items.
    await expect(bar).toContainText('3 ticked');
    const findings = page.getByRole('region', { name: /findings$/ });
    await expect(findings).toContainText('+1 same');
    // The thread is a member of the finding's row, not a row of its own.
    await expect(page.getByRole('region', { name: /Threads .* says need a fix/ })).toHaveCount(0);
    const tick = findings.getByRole('checkbox', { name: 'Include in the fix: An empty report writes no header row' });
    await tick.click();
    await expect(bar).toContainText('1 ticked');
    await tick.click();
    await expect(bar).toContainText('3 ticked');
    // The pane says which items are the same issue; pressing one shows it.
    const pane = page.getByTestId('fix-picker-pane');
    const same = pane.getByTestId('same-issue');
    await expect(same).toContainText('Reviewer thread');
    await same.getByRole('button', { name: /An empty export has no header line/ }).click();
    await expect(pane.getByTestId('same-issue')).toContainText('AI finding');
    // Start names every member's key.
    const startReq = page.waitForRequest((r) => r.url().endsWith(`/api/pro/prs/${PR_ID}/ai-fix`) && r.method() === 'POST');
    await bar.locator('[data-ai-fix-action="start"]').click();
    expect([...(await startReq).postDataJSON().include].sort()).toEqual(['ci:2', 'finding:1', 'thread:41']);
  });

  test('a finished fix: the receipt, then the pinned push bar with the commit message, where it goes and a new branch name', async ({ page }) => {
    await openAiFix(page, { aiFix: aiFixBuilt(PR_ID) });
    // The step bar heads the tab.
    await expect(page.getByRole('list', { name: 'Fix steps' })).toBeVisible();
    // Picking a fixed item shows its files only.
    const ledger = page.getByTestId('ai-fix-ledger');
    await ledger.locator('[data-ledger-group="fixed"]').getByRole('button', { name: /C1/ }).click();
    await expect(page.getByTestId('ai-fix-changes')).toContainText('Show every change');
    const bar = page.getByTestId('ai-fix-push-bar');
    await expect(bar).toBeVisible();
    expect(await bar.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
    await expect(bar).toContainText('Commit message');
    await expect(bar.getByRole('group', { name: 'Send to' })).toBeVisible();
    await bar.getByText('New branch + pull request').click();
    const name = bar.getByRole('textbox', { name: 'New branch' });
    await expect(name).not.toHaveValue('');
    await name.fill('');
    await expect(bar.getByText('Name the new branch.')).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Push + open PR' })).toBeDisabled();
    await name.fill('fix/e2e-csv');
    const pushReq = page.waitForRequest((r) => r.url().endsWith('/push') && r.method() === 'POST');
    await bar.getByRole('button', { name: 'Push + open PR' }).click();
    const body = (await pushReq).postDataJSON();
    expect(body.target).toBe('new');
    expect(body.branch).toBe('fix/e2e-csv');
  });

  test('Push when done: while the push runs there is no Push', async ({ page }) => {
    await openAiFix(page, { aiFix: aiFixAutoPush(PR_ID, 'pushing') });
    await expect(page.getByTestId('ai-fix-pushing')).toContainText('Pushing to feature/e2e-branch…');
    await expect(page.getByRole('button', { name: 'Push', exact: true })).toHaveCount(0);
  });

  test('Push when done landed: "Pushed to <branch> · <sha>", pushed automatically, no Push', async ({ page }) => {
    await openAiFix(page, { aiFix: aiFixAutoPush(PR_ID, 'pushed') });
    const pushed = page.getByTestId('ai-fix-pushed');
    await expect(pushed).toContainText('Pushed to feature/e2e-branch');
    await expect(pushed.getByRole('link', { name: 'c0ffee0' })).toHaveAttribute('href', /\/commit\/c0ffee0{34}$/);
    await expect(pushed).toContainText('Pushed automatically');
    await expect(page.getByRole('button', { name: 'Push', exact: true })).toHaveCount(0);
  });

  test('a fix built against an older state of the same ticket\'s other PR says so in one line and keeps Push', async ({ page }) => {
    await openAiFix(page, { aiFix: aiFixStale(PR_ID) });
    await expect(page.getByTestId('ai-fix-push-line')).toHaveText('#12 changed after this fix was built.');
    await expect(page.getByRole('button', { name: 'Push', exact: true })).toBeVisible();
  });

  test('a failed automatic push says why and keeps Push', async ({ page }) => {
    await openAiFix(page, { aiFix: aiFixAutoPush(PR_ID, 'failed') });
    await expect(page.getByTestId('ai-fix-push-line')).toHaveText('Automatic push failed: the branch moved since the fix was made.');
    await expect(page.getByRole('button', { name: 'Push', exact: true })).toBeVisible();
  });

  test('the review loop: while round 2 reviews there is no Push, and Stop is offered', async ({ page }) => {
    await openAiFix(page, { aiFix: aiFixLooping(PR_ID, 'reviewing') });
    const loop = page.getByTestId('ai-fix-loop');
    // The round is said ONCE: the session's status line (no second copy in the loop section or the footer).
    await expect(page.getByTestId('ai-fix-session-status')).toContainText('Reviewing, round 2 of 5. Nothing is pushed until the review ends.');
    await expect(loop.getByTestId('ai-fix-loop-progress')).toHaveCount(0);
    await expect(page.getByText(/Reviewing, round 2 of 5/)).toHaveCount(1);
    const rounds = loop.getByTestId('ai-fix-loop-round');
    await expect(rounds).toHaveCount(2);
    await expect(rounds.nth(0)).toContainText('Round 1');
    await expect(rounds.nth(0)).toContainText('3 found · 1 fixed · 1 pushed back · 1 cannot meet');
    await expect(rounds.nth(1)).toContainText('Reviewing');
    // A review still running has no counts yet (unknown is never zero).
    await expect(rounds.nth(1)).not.toContainText('found');
    await expect(page.getByRole('button', { name: 'Push', exact: true })).toHaveCount(0);
    const stop = page.waitForRequest((r) => r.url().endsWith('/ai-fix/cancel') && r.method() === 'POST');
    await loop.getByTestId('ai-fix-loop-stop').click();
    await stop;
  });

  test('the review loop stopped on a criterion the agent cannot meet: it stays not met, with the reason, and Push is back', async ({ page }) => {
    await openAiFix(page, { aiFix: aiFixLooping(PR_ID, 'ended') });
    const loop = page.getByTestId('ai-fix-loop');
    await expect(loop.getByTestId('ai-fix-loop-stop-line')).toHaveText('Stopped: only criteria the agent says cannot be done are open.');
    await expect(loop.getByTestId('ai-fix-loop-cannot-meet')).toContainText('Not met: the agent says this cannot be done: The PDF library is not in this repository.');
    await expect(loop.getByTestId('ai-fix-loop-stop')).toHaveCount(0);
    // Round 1's answers behind its toggle.
    await loop.getByTestId('ai-fix-loop-round').nth(0).getByRole('button').click();
    await expect(loop).toContainText('Pushed back: The name matches the module.');
    await expect(page.getByRole('button', { name: 'Push', exact: true })).toBeVisible();
  });

  test('a merge that fails Ensemble’s check offers no Push and says why', async ({ page }) => {
    await openAiFix(page, { aiFix: aiFixMerged(PR_ID, 'invalid') });
    await expect(page.getByTestId('ai-fix-merge')).toHaveAttribute('data-merge-status', 'invalid');
    await expect(page.getByTestId('ai-fix-merge-check')).toContainText('Nothing will be pushed: conflict markers are left in src/reports/limits.ts.');
    await expect(page.getByTestId('ai-fix-session-status')).toContainText('The merge did not pass Ensemble’s check, so nothing can be pushed.');
    await expect(page.getByRole('button', { name: 'Push', exact: true })).toHaveCount(0);
  });
});

test.describe('The auto fix queue', () => {
  test('the AI Review tab says what the next auto fix waits for, lists the auto fixes, and the toast shows one running', async ({ page }) => {
    const until = new Date(Date.now() + 10 * 60_000 + 30_000).toISOString();
    await installMockApi(page, {
      autoFixPanel: {
        prId: PR_ID,
        on: true,
        queue: { prId: PR_ID, headSha: 'h', status: 'waiting', reason: 'ci_running', line: 'Waiting for the CI jobs to finish.', until, fixId: null, source: null, at: new Date().toISOString() },
        history: [
          { id: 2, status: 'running', sourceReviewId: null, items: 1, addressed: null, unaddressed: null, commitMessage: null, pushedAt: null, pushedBranch: null, error: null, createdAt: '2026-11-12T10:00:00.000Z', finishedAt: null },
          { id: 1, status: 'succeeded', sourceReviewId: 7, items: 3, addressed: 3, unaddressed: 0, commitMessage: 'Handle an empty report', pushedAt: '2026-11-12T09:00:00.000Z', pushedBranch: 'feature/e2e-branch', error: null, createdAt: '2026-11-12T08:50:00.000Z', finishedAt: '2026-11-12T08:58:00.000Z' },
        ],
      },
      autoFixActive: {
        workspaceId: fixtures.WORKSPACE.id,
        fixes: [{ fixId: 2, prId: PR_ID, prNumber: fixtures.PRS[0]!.number, prTitle: fixtures.PRS[0]!.title, repoFullName: 'acme/api', status: 'running', failed: false, pushedAt: null, createdAt: '2026-11-12T10:00:00.000Z' }],
      },
    });
    const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
    await page.route(
      (u) => u.pathname.endsWith('/api/me'),
      (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me) }),
    );
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=ai_review`);
    const panel = page.getByTestId('auto-fix-queue');
    await expect(panel.getByTestId('auto-fix-queue-line')).toHaveText('Waiting for the CI jobs to finish (up to 11 min).');
    await expect(panel.getByTestId('auto-fix-queue-line')).toHaveAttribute('data-reason', 'ci_running');
    await panel.getByTestId('auto-fix-history-toggle').click();
    const rows = panel.getByTestId('auto-fix-history-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Fixing');
    await expect(rows.nth(0)).toContainText('From the CI review');
    await expect(rows.nth(1)).toContainText('Pushed');
    await expect(rows.nth(1)).toContainText('3 of 3 points addressed');
    await expect(rows.nth(1)).toContainText('Handle an empty report');
    // The toast: one auto fix running.
    const circle = page.getByTestId('auto-fix-toast');
    await expect(circle).toContainText('Auto fixes');
    await expect(circle).toContainText('1 running');
  });
});

test.describe('The fix start queue', () => {
  test('every sandbox busy: the tab says the fix waits in line and starts by itself; Cancel takes it out', async ({ page }) => {
    await installMockApi(page, { aiFix: null, aiFixWaiting: { position: 2, queuedAt: new Date().toISOString(), trigger: 'manual' } });
    const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
    await page.route(
      (u) => u.pathname.endsWith('/api/me'),
      (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me) }),
    );
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=ai_fix`);
    const line = page.getByTestId('ai-fix-waiting');
    await expect(line).toContainText('Waiting for a free sandbox (2nd in line). It starts by itself.');
    // The picker waits too: no second start while this one is in line.
    await expect(page.locator('[data-ai-fix-action="start"]')).toHaveCount(0);
    const cancel = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/pro/prs/${PR_ID}/ai-fix/cancel`));
    await line.getByRole('button', { name: 'Cancel' }).click();
    await cancel;
    await expect(line).toHaveCount(0);
  });

  test('behind the fix of another PR of the same ticket: the tab says whose, and Start now starts it at once', async ({ page }) => {
    await installMockApi(page, { aiFix: null, aiFixWaiting: { position: 1, queuedAt: new Date().toISOString(), trigger: 'manual', blockedBy: { prNumber: 12 } } });
    const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
    await page.route(
      (u) => u.pathname.endsWith('/api/me'),
      (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me) }),
    );
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=ai_fix`);
    const line = page.getByTestId('ai-fix-waiting');
    await expect(line).toContainText('Waiting for the fix of #12 (same ticket).');
    const now = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/pro/prs/${PR_ID}/ai-fix/start-now`));
    await line.getByTestId('ai-fix-start-now').click();
    await now;
    await expect(line).toHaveCount(0);
  });

  test('a refused Start now says why and the fix keeps waiting', async ({ page }) => {
    await installMockApi(page, {
      aiFix: null,
      aiFixWaiting: { position: 1, queuedAt: new Date().toISOString(), trigger: 'manual', blockedBy: { prNumber: 12 } },
      aiFixStartNowRefusal: { status: 429, body: { error: 'RateLimited', message: 'Too many AI runs in a short time. Try again in a minute.' } },
    });
    const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
    await page.route(
      (u) => u.pathname.endsWith('/api/me'),
      (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me) }),
    );
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=ai_fix`);
    const line = page.getByTestId('ai-fix-waiting');
    await line.getByTestId('ai-fix-start-now').click();
    await expect(page.getByTestId('ai-fix-start-now-error')).toContainText('Too many AI runs');
    await expect(line).toContainText('Waiting for the fix of #12 (same ticket).');
  });

  test('an auto fix waiting behind the same ticket gets no Start now', async ({ page }) => {
    await installMockApi(page, { aiFix: null, aiFixWaiting: { position: 1, queuedAt: new Date().toISOString(), trigger: 'auto', blockedBy: { prNumber: 12 } } });
    const me = { ...fixtures.ME_RESPONSE, ai: { ...fixtures.ME_RESPONSE.ai, enabled: true } };
    await page.route(
      (u) => u.pathname.endsWith('/api/me'),
      (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me) }),
    );
    await page.goto(`/app/?view=pr-detail:${PR_ID}&prTab=ai_fix`);
    await expect(page.getByTestId('ai-fix-waiting')).toContainText('Waiting for the fix of #12 (same ticket).');
    await expect(page.getByTestId('ai-fix-start-now')).toHaveCount(0);
  });
});
