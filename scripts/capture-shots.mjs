// Landing-page product screenshots, captured from the ISOLATED demo stack
// (seeded acme/* data — no real GitHub data, no PII).
//
// WHAT CHANGED, AND WHY. The previous version photographed whole 1600px browser
// windows. At the width a marketing column actually renders them that produced
// pictures of an application rather than pictures of a FEATURE: the thing being
// described was forty pixels tall somewhere in the middle, and the reader could
// not see it. Every shot here is now a CROP OF ONE ELEMENT, taken at a viewport
// narrow enough that the element's own text is large in the frame. A shot exists
// to make one claim legible; if you cannot read the claim in the thumbnail, the
// shot has failed.
//
// TWO PASSES against the SAME seeded DB, selected by SHOT_SET (default `pro`):
//
//   PRO  (default) — the full stack (PRO_DIGEST_ENABLED; the agentic features are core and on locally)
//   FREE (SHOT_SET=free) — the same database with PRO_DISABLED=true, which is how
//        the visible-but-locked panes get photographed honestly: the free tier is
//        not a cropped screenshot of the paid one, it is a different screen.
//
//   HOME (SHOT_SET=home) — the three screens the landing's home page shows
//        (apps/landing/src/components/board/Screens.tsx), each as a WHOLE window, wide and
//        phone. These are not element crops: the band shows one large picture at a time, and
//        its job is "this is the app", so the frame is the app's own.
//
// Run:  node scripts/capture-shots.mjs                 (all PRO shots)
//       SHOT_SET=free node scripts/capture-shots.mjs   (all FREE shots)
//       SHOT_SET=home node scripts/capture-shots.mjs   (the home page's screens)
//       node scripts/capture-shots.mjs pending-board.png   (one shot)
// Against a running `pnpm demo`. CHROMIUM_PATH names the browser where Playwright has none.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// The viewport, the theme, the reduced-motion setting and the localStorage seed
// live in scripts/lib/demo-browser.mjs.
import { ctx as demoCtx, launch, open as demoOpen } from './lib/demo-browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(HERE, '..', 'apps', 'landing', 'public');
const SHOTS = join(PUBLIC, 'shots');
mkdirSync(SHOTS, { recursive: true });
const SHOT_SET = (process.env.SHOT_SET ?? 'pro').toLowerCase();
const ONLY = process.argv[2];
const out = (n) => join(SHOTS, n);
const results = [];

const browser = await launch();

const ctx = (opts) => demoCtx(browser, opts);
const open = (page, query, ready, opts) => demoOpen(page, query, ready, opts);

/**
 * Crop one element, with a little breathing room so the shot does not look
 * guillotined, clamped to the page so the clip never runs off the canvas.
 */
async function crop(page, locator, file, { pad = 14, maxHeight = 1400 } = {}) {
  await locator.first().waitFor({ state: 'visible', timeout: 20_000 });
  await locator.first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const box = await locator.first().boundingBox();
  if (!box) throw new Error('no bounding box');
  const vw = page.viewportSize().width;
  const x = Math.max(0, box.x - pad);
  const y = Math.max(0, box.y - pad);
  await page.screenshot({
    path: out(file),
    clip: {
      x,
      y,
      width: Math.min(vw - x, box.width + pad * 2),
      height: Math.min(maxHeight, box.height + pad * 2),
    },
  });
}

async function shot(name, fn) {
  if (ONLY && name !== ONLY) return;
  const t0 = Date.now();
  try {
    await fn();
    results.push(`✅ ${name}  ${Date.now() - t0}ms`);
  } catch (err) {
    results.push(`❌ ${name} — ${err.message}`);
  }
}

// Open the Activity console on a given rail entry.
async function console_(page, rail, extra = '', ready) {
  await open(page, `?view=activity&activityRepo=${rail}${extra}`, ready);
}

// ===========================================================================
// PRO pass
// ===========================================================================
async function proShots() {
  // ---- the worklist ------------------------------------------------------
  await shot('pending-board.png', async () => {
    // The board fills the window's height, so a tall window is mostly empty space under My turn.
    const c = await ctx({ height: 700 });
    const p = await c.newPage();
    await console_(p, 'attention');
    await p.waitForTimeout(2500);
    await crop(p, p.getByTestId('attention-view'), 'pending-board.png', { maxHeight: 1250 });
    await c.close();
  });

  await shot('pending-card.png', async () => {
    const c = await ctx({ height: 760 });
    const p = await c.newPage();
    await console_(p, 'attention');
    await p.waitForTimeout(2500);
    // One item, close up: its side panel names why it is here, the review standing and the
    // actions. (Selecting a row writes nothing. The old crop took the first `li` on the board,
    // which became a line of the docs offer once the cards turned into rows.)
    await p.getByRole('listbox', { name: 'Pending items' }).getByRole('option').first().click();
    await crop(p, p.getByTestId('pending-panel'), 'pending-card.png', { pad: 10, maxHeight: 760 });
    await c.close();
  });

  // ---- the stream --------------------------------------------------------
  await shot('feed.png', async () => {
    const c = await ctx({ height: 1150 });
    const p = await c.newPage();
    await console_(p, 'feed', '', '[data-testid="feed-view"]');
    await p.waitForTimeout(2500);
    await crop(p, p.getByTestId('feed-view'), 'feed.png', { maxHeight: 1250 });
    await c.close();
  });

  await shot('flow-metrics.png', async () => {
    const c = await ctx({ height: 1150 });
    const p = await c.newPage();
    await console_(p, 'insights');
    await p.getByTestId('insights-view').waitFor({ timeout: 15_000 });
    await p.waitForTimeout(3200);
    await crop(p, p.getByTestId('workspace-flow-metrics'), 'flow-metrics.png', { maxHeight: 1150 });
    await c.close();
  });

  await shot('repo-rows.png', async () => {
    const c = await ctx({ height: 1000 });
    const p = await c.newPage();
    await console_(p, 'insights');
    await p.waitForTimeout(3200);
    await crop(p, p.getByTestId('repo-activity-charts'), 'repo-rows.png', { maxHeight: 900 });
    await c.close();
  });

  await shot('reach.png', async () => {
    const c = await ctx({ width: 900, height: 1000 });
    const p = await c.newPage();
    await console_(p, 'insights');
    await p.waitForTimeout(3200);
    await crop(p, p.getByTestId('workspace-reach'), 'reach.png', { maxHeight: 900 });
    await c.close();
  });

  // ---- paid manager surfaces --------------------------------------------
  await shot('period-report.png', async () => {
    const c = await ctx({ height: 1250 });
    const p = await c.newPage();
    await console_(p, 'insights');
    await p.getByTestId('period-reports').waitFor({ timeout: 15_000 });
    await p.waitForTimeout(3000);
    await crop(p, p.getByTestId('period-reports'), 'period-report.png', { maxHeight: 1350 });
    await c.close();
  });

  await shot('chronology.png', async () => {
    const c = await ctx({ height: 1150 });
    const p = await c.newPage();
    await console_(p, 'insights', '&insightsTab=bottlenecks');
    await p.getByTestId('bottlenecks-panel').waitFor({ timeout: 15_000 });
    await p.waitForTimeout(2500);
    await crop(p, p.getByTestId('bottlenecks-panel'), 'chronology.png', { maxHeight: 1200 });
    await c.close();
  });

  // ---- bots --------------------------------------------------------------
  await shot('bot-roi.png', async () => {
    const c = await ctx({ height: 1150 });
    const p = await c.newPage();
    await console_(p, 'bots', '&botsTab=roi');
    await p.getByTestId('bot-roi-panel').waitFor({ timeout: 15_000 });
    await p.waitForTimeout(3000);
    await crop(p, p.getByTestId('bot-roi-panel'), 'bot-roi.png', { maxHeight: 1150 });
    await c.close();
  });

  await shot('bot-settings.png', async () => {
    const c = await ctx({ height: 1050 });
    const p = await c.newPage();
    // Settings → Bots (it was Bots Monitoring → Classification): opened from the account menu.
    await open(p, '?view=activity');
    await p.locator('button[title^="Signed in as"]').first().click();
    await p.getByRole('menuitem', { name: 'Settings' }).click();
    const dialog = p.getByRole('dialog', { name: 'Settings' });
    await dialog.getByRole('tab', { name: 'Bots', exact: true }).click();
    await p.getByTestId('bot-classification-card').first().waitFor({ timeout: 15_000 });
    await p.waitForTimeout(2200);
    await crop(p, dialog, 'bot-settings.png', { maxHeight: 1050 });
    await c.close();
  });

  await shot('benchmark.png', async () => {
    const c = await ctx({ height: 1150 });
    const p = await c.newPage();
    await console_(p, 'bots', '&botsTab=benchmark');
    await p.getByTestId('benchmark-panel').waitFor({ timeout: 20_000 });
    await p.waitForTimeout(3500);
    await crop(p, p.getByTestId('benchmark-panel'), 'benchmark.png', { maxHeight: 1200 });
    await c.close();
  });

  await shot('pr-detail.png', async () => {
    // The shared Timeline has no bottom pane any more (a bar opens a popover, then the PR's own
    // tab), so the shot is the PR tab itself.
    const c = await ctx({ height: 1100 });
    const p = await c.newPage();
    await open(p, '?view=pr-detail:113', '[data-testid="pinned-pr-overlay"]');
    await p.waitForTimeout(2500);
    await crop(p, p.getByTestId('pinned-pr-overlay'), 'pr-detail.png', { maxHeight: 1150 });
    await c.close();
  });

  // The PR's review threads, in the Review tab (there is no Threads tab): the list with a reviewer's
  // thread open beside it. The repository README embeds this one.
  await shot('pr-threads.png', async () => {
    // Wide enough that the list and the open item sit side by side.
    const c = await ctx({ width: 1600, height: 1100 });
    const p = await c.newPage();
    await open(p, '?view=pr-detail:113&prTab=ai_review', '[data-testid="pinned-pr-overlay"]');
    const pane = p.getByTestId('pinned-pr-overlay');
    await pane.getByTestId('review-queue').first().getByText(/^Is the EXISTS subquery/).first().click();
    await p.waitForTimeout(2500);
    await crop(p, pane, 'pr-threads.png', { maxHeight: 1150 });
    await c.close();
  });

  // ⚠ NO `pr-changes` SHOT. The Changes tab hydrates its patches from GitHub on
  // demand, and the demo's repositories do not exist there — so against this
  // database it correctly renders "inline diffs aren't available for this PR".
  // That is the honest output, and it is not a picture of the feature. Do not
  // re-add this shot without first giving the demo a real diff to render.
  // ⚠ THERE IS NO `bot-severity` SHOT OF THE "BOT ACTIVITY" TAB. That tab compares
  // each vendor's timing on one pull request against its own baseline; it is
  // DETERMINISTIC and prints "no AI" on its own face. It shipped under a caption
  // claiming it showed the model's severity grades, on a page about the models —
  // a picture contradicting its own caption. The grader's output is these two.

  // The grade in aggregate: what the whole workspace's bots are flagging, by
  // severity and category. This is the model's output at the scale it matters.
  await shot('severity-strip.png', async () => {
    const c = await ctx({ width: 1180, height: 900 });
    const p = await c.newPage();
    await console_(p, 'bots', '&botsTab=roi');
    await p.getByTestId('bot-roi-panel').waitFor({ timeout: 20_000 });
    await p.waitForTimeout(3000);
    // The heading's own card. (`.filter({ hasText }).last()` took the INNERMOST match, the
    // heading's line alone, so the picture was a strip of text with no figures in it.)
    await crop(
      p,
      p
        .getByRole('heading', { name: 'What the bots are flagging' })
        .locator('xpath=ancestor::div[contains(@class,"rounded-ui")][1]'),
      'severity-strip.png',
      { maxHeight: 620 },
    );
    await c.close();
  });

  // The grade on individual comments: the drill-down behind one of those tiles,
  // which lists real bot comments each carrying the severity it was given.
  await shot('severity-findings.png', async () => {
    const c = await ctx({ width: 1180, height: 1050 });
    const p = await c.newPage();
    await console_(p, 'bots', '&botsTab=roi');
    await p.getByTestId('bot-roi-panel').waitFor({ timeout: 20_000 });
    await p.waitForTimeout(2800);
    await p
      .getByRole('button', { name: /high severity/i })
      .first()
      .click({ timeout: 8000 });
    await p.getByTestId('bot-flagging-overlay').waitFor({ timeout: 20_000 });
    await p.waitForTimeout(2500);
    await crop(p, p.getByTestId('bot-flagging-overlay'), 'severity-findings.png', {
      maxHeight: 1100,
    });
    await c.close();
  });

  // The social preview card (og-image.png) is NOT a screenshot of the app: it is the landing's
  // hero, rendered by scripts/make-og-image.mjs.
}

// ===========================================================================
// FREE pass — the SAME database with the plugin forced off. The point is that
// the free tier is a real screen, not a cropped paid one.
// ===========================================================================
async function freeShots() {
  await shot('free-reports.png', async () => {
    const c = await ctx({ height: 1150 });
    const p = await c.newPage();
    await console_(p, 'insights');
    await p.getByTestId('insights-view').waitFor({ timeout: 15_000 });
    await p.waitForTimeout(3200);
    await crop(p, p.getByTestId('insights-view'), 'free-reports.png', { maxHeight: 1250 });
    await c.close();
  });


}

// ===========================================================================
// HOME pass — the landing home page's three screens, wide (1440x900) and phone (430x720),
// at 2x. File names and sizes are read by apps/landing/src/components/board/Screens.tsx:
// change a viewport here and its width/height there.
// ===========================================================================
const HOME_WIDE = { width: 1440, height: 900 };
const HOME_PHONE = { width: 430, height: 720 };

async function homeShots() {
  /** One screen at both sizes: `go` opens it, then the whole window is photographed. */
  const pair = async (name, go) => {
    for (const [suffix, size] of [
      ['', HOME_WIDE],
      ['-phone', HOME_PHONE],
    ]) {
      const file = `home-${name}${suffix}.png`;
      await shot(file, async () => {
        const c = await ctx(size);
        const p = await c.newPage();
        await go(p, suffix === '-phone');
        await p.waitForTimeout(2500);
        await p.screenshot({ path: out(file) });
        await c.close();
      });
    }
  };
  /** PR #113's own tab, on the named tab. */
  const prTab = async (p, tab) => {
    await open(p, '?view=pr-detail:113', '[data-testid="pinned-pr-overlay"]');
    await p.getByTestId('pinned-pr-overlay').getByRole('tab', { name: tab }).first().click();
  };

  // Every open pull request, grouped by ticket. Wide: one row selected, so its summary pane
  // (can it land, checks, threads, the AI verdict) is in the picture too.
  await pair('open', async (p, phone) => {
    const list = p.getByRole('listbox', { name: 'Open pull requests' });
    await open(p, '?view=activity', '[role="listbox"][aria-label="Open pull requests"]');
    if (!phone) await list.getByText('Refactor the upsert transaction boundaries').first().click();
  });

  /** Phone only: bring a line of the PR tab (text, a pattern or `{ testId }`) to just under its pinned title and tab row. */
  const scrollTo = async (p, text) => {
    const pane = p.getByTestId('pinned-pr-overlay');
    const h = (typeof text === 'object' && text.testId ? pane.getByTestId(text.testId) : pane.getByText(text, { exact: true })).first();
    await h.waitFor({ timeout: 15_000 });
    await h.evaluate((el) => {
      el.scrollIntoView({ block: 'start' });
      for (let n = el.parentElement; n; n = n.parentElement) {
        if (n.scrollTop > 0) {
          n.scrollTop -= 58; // the pinned rows' height at this width
          break;
        }
      }
    });
  };

  // The ticket check: the state line (one mark, the overall verdict, "2 of 3 criteria met"), then each
  // acceptance criterion marked met, not met, or can't tell. It leads the tab at both sizes.
  // On a phone the PR's header fills the first screen, so scroll to the state line.
  await pair('ticket', async (p, phone) => {
    await prTab(p, /^PLAT-292/);
    await p.getByTestId('pinned-pr-overlay').getByRole('heading', { name: 'Acceptance criteria', exact: true }).first().waitFor({ timeout: 15_000 });
    // The state line's box, not its headline: at this width its marks sit on their own row above.
    if (phone) await scrollTo(p, { testId: 'story-state-line' });
  });

  // The AI review: the verdict band, then the queue in its four groups beside the open item.
  // On a phone the PR's header fills the first screen, so scroll to the verdict.
  await pair('review', async (p, phone) => {
    await prTab(p, /^Review/);
    await p.getByTestId('pinned-pr-overlay').getByText(/^\d+ blockers?,/).first().waitFor({ timeout: 15_000 });
    if (phone) await scrollTo(p, 'Request changes');
  });
}

if (SHOT_SET === 'free') await freeShots();
else if (SHOT_SET === 'home') await homeShots();
else await proShots();

await browser.close();
console.log(`\n${SHOT_SET.toUpperCase()} shots → apps/landing/public/shots/`);
for (const r of results) console.log('  ' + r);
const failed = results.filter((r) => r.startsWith('❌')).length;
if (failed) {
  console.error(`\n${failed} shot(s) failed`);
  process.exit(1);
}
