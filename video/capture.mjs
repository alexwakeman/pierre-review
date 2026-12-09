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

// 2 · The AI review of PR #113, top to bottom.
await still(
  'review',
  2800,
  async (p) => {
    const pane = await prTab(p, 113, /^AI Review/);
    return {
      tab: pane.getByRole('tab', { name: /^AI Review/ }).first(),
      summary: pane.getByRole('heading', { name: 'Summary', exact: true }).first(),
      verdict: pane.getByText('One blocker remains').first(),
      threads: pane.getByRole('heading', { name: 'Review threads' }).first(),
      thread: pane.getByText('Can we batch these inserts?').first(),
      findings: pane.getByRole('heading', { name: /^Findings/ }).first(),
      blocker: pane.getByText('New columns have no migration').first(),
    };
  },
  { main: true },
);

// 3 · The ticket check: each acceptance criterion against the code.
await still(
  'ticket',
  1500,
  async (p) => {
    const pane = await prTab(p, 113, /^Ticket/);
    return {
      tab: pane.getByRole('tab', { name: /^Ticket/ }).first(),
      ac1: pane.getByText('A pull request, its review threads and its events').first(),
      ac2: pane.getByText('A failure part-way through leaves').first(),
      ac3: pane.getByText('The sync of a repository with 400 open pull requests').first(),
      met: pane.getByText('2 of 3 met').first(),
    };
  },
  { main: true },
);

// 4 · AI Fix on PR #114: the sandbox session and what it fixed.
await still(
  'fix',
  1500,
  async (p) => {
    const pane = await prTab(p, 114, /^AI Fix/);
    return {
      tab: pane.getByRole('tab', { name: /^AI Fix/ }).first(),
      lint: pane.getByText('0 issue(s) found').first(),
      valid: pane.getByText('Success! The configuration is valid.').first(),
      what: pane.getByText('What to fix').first(),
      edit: pane.getByText('Edit(terraform/eks/node-groups.tf)').first(),
      done: pane.getByText(/Build turn 1: Done/).first(),
      result: pane.getByText('The node group now scales between').first(),
    };
  },
  { main: true },
);

await browser.close();
writeFileSync(join(OUT, 'shots.json'), JSON.stringify({ scale: SCALE, shots: meta }, null, 2) + '\n');
console.log(`\nstills → video/public/shots/`);
