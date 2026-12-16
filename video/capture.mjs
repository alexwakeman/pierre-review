// Captures the stills the video is cut from, off the ISOLATED demo stack
// (`pnpm demo` at the repository root: seeded acme/* data, no real GitHub data).
//
//   pnpm demo                      (repository root, leave it running)
//   node video/capture.mjs         (CHROMIUM_PATH names a browser where Playwright has none)
//
// Every still is the real app. `boxes` in public/shots/shots.json are the on-screen
// rectangles (CSS px, relative to the still) of the elements a scene points at, read
// from the page, so a highlight sits on the real element and moves with the UI.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ctx, launch, open } from '../scripts/lib/demo-browser.mjs';

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'public', 'shots');
mkdirSync(OUT, { recursive: true });

const WIDTH = 1280;
const SCALE = 2;
const OVERLAY = '[data-testid="pinned-pr-overlay"]';
const meta = {};
const browser = await launch();

/** Rectangles of named locators, relative to `clip`'s origin. A missing one is skipped, loudly. */
async function boxesOf(named, clip) {
  const out = {};
  for (const [name, loc] of Object.entries(named)) {
    const b = await loc.boundingBox().catch(() => null);
    if (!b) {
      console.warn(`  ⚠ no box for "${name}"`);
      continue;
    }
    out[name] = { x: b.x - clip.x, y: b.y - clip.y, w: b.width, h: b.height };
  }
  return out;
}

async function still(name, height, go, { main = false } = {}) {
  const c = await ctx(browser, { width: WIDTH, height, scale: SCALE });
  const p = await c.newPage();
  try {
    const named = (await go(p)) ?? {};
    await p.waitForTimeout(1800);
    // `main`: the content pane only (the sidebar is cropped off), for the tall scrolling stills.
    let clip = { x: 0, y: 0, width: WIDTH, height };
    if (main) {
      const aside = await p.locator('aside, nav').first().boundingBox();
      const x = aside ? Math.round(aside.x + aside.width) : 0;
      clip = { x, y: 0, width: WIDTH - x, height };
    }
    await p.screenshot({ path: join(OUT, `${name}.png`), clip });
    meta[name] = { w: clip.width, h: clip.height, boxes: await boxesOf(named, clip) };
    console.log(`✅ ${name}  ${clip.width}×${clip.height}`);
  } finally {
    await c.close();
  }
}

const prTab = async (p, id, tab) => {
  await open(p, `?view=pr-detail:${id}`, OVERLAY);
  const pane = p.getByTestId('pinned-pr-overlay');
  await pane.getByRole('tab', { name: tab }).first().click();
  return pane;
};

// 1 · Every open pull request, grouped by ticket, one row selected (its summary pane shows).
await still('open', 720, async (p) => {
  const list = p.getByRole('listbox', { name: 'Open pull requests' });
  await open(p, '?view=activity', '[role="listbox"][aria-label="Open pull requests"]');
  await list.getByText('Refactor the upsert transaction boundaries').first().click();
  return {
    row: list.getByRole('option', { selected: true }).first(),
    land: p.getByText('Ready to merge').last(),
    threads: p.getByText(/untouched/).last(),
    criteria: list.getByRole('option', { selected: true }).getByText(/^Criteria/),
  };
});

// 2 · The AI review of PR #113: the verdict band, then the queue beside the open item.
await still(
  'review',
  1200,
  async (p) => {
    const pane = await prTab(p, 113, /^Review/);
    const queue = pane.getByTestId('review-queue').first();
    await queue.waitFor({ timeout: 15_000 });
    return {
      tab: pane.getByRole('tab', { name: /^Review/ }).first(),
      band: pane.getByTestId('review-verdict-band').first(),
      verdict: pane.getByText(/^\d+ blockers?, /).first(),
      queue,
      blocker: queue.getByRole('button', { name: /New columns have no migration/ }).first(),
      same: queue.getByRole('button', { name: /One INSERT per comment/ }).first(),
      item: pane.getByTestId('review-open-item').first(),
    };
  },
  { main: true },
);

// 3 · The ticket check: what the story delivers (the work summary), the state line, then each acceptance
// criterion against the code.
await still(
  'ticket',
  1000,
  async (p) => {
    const pane = await prTab(p, 113, /^PLAT-292/);
    const criteria = pane.getByTestId('story-criteria').first();
    await criteria.waitFor({ timeout: 15_000 });
    const row = (text) => criteria.locator('li[data-ledger-criterion]', { hasText: text }).first();
    return {
      tab: pane.getByRole('tab', { name: /^PLAT-292/ }).first(),
      summary: pane.getByTestId('story-work-summary').first(),
      state: pane.getByTestId('story-state-line').first(),
      criteria,
      ac1: row('A pull request, its review threads and its events'),
      ac2: row('A failure part-way through leaves'),
      ac3: row('The sync of a repository with 400 open pull requests'),
    };
  },
  { main: true },
);

// 4 · AI Fix on PR #114: the step bar, the headline, and the receipt (what it did, and the diff).
await still(
  'fix',
  1000,
  async (p) => {
    const pane = await prTab(p, 114, /^Fix/);
    const ledger = pane.getByTestId('ai-fix-ledger').first();
    await ledger.waitFor({ timeout: 15_000 });
    return {
      tab: pane.getByRole('tab', { name: /^Fix/ }).first(),
      steps: pane.getByRole('list', { name: 'Fix steps' }).first(),
      headline: pane.getByTestId('ai-fix-headline').first(),
      ledger,
      fixed: ledger.locator('[data-ledger-group="fixed"]').first(),
      left: ledger.locator('[data-ledger-group="left_on_purpose"]').first(),
      changes: pane.getByTestId('ai-fix-changes').first(),
      // The diff's own receipt line: which items this change fixes.
      note: pane.getByTestId('ai-fix-changes').getByText(/^Fixes F\d/).first(),
      push: pane.getByTestId('ai-fix-push-bar').first(),
    };
  },
  { main: true },
);

await browser.close();
writeFileSync(join(OUT, 'shots.json'), JSON.stringify({ scale: SCALE, shots: meta }, null, 2) + '\n');
console.log(`\nstills → video/public/shots/`);
