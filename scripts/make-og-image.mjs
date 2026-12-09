#!/usr/bin/env node
// Render the landing's social preview card (apps/landing/public/og-image.png, 2400x1260: the
// 1200x630 Open Graph size at 2x). Run by hand after a change to the hero's words or picture:
//
//     node scripts/make-og-image.mjs
//
// WHY A CARD, NOT A SCREENSHOT. The landing shows no product screenshots (every picture of the app
// is a clickable HTML mock), so the preview a link unfurls to is the hero itself: the same claim,
// the same picture, the same tiles, fonts and spectrum as the board (apps/landing/src/board.css).
// The picture is drawn by the landing's own arc geometry (components/arcs/geometry.ts, imported with
// Node's type stripping) and the mark by packages/shared brand-mark.ts, so neither can drift.
// ⚠ The words here are the hero's (components/board/Hero.tsx). Change them in the same commit.
//
// Everything is inlined as data: URLs, so the page needs no server and no network.

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { quartersToSvg } from '../apps/landing/src/components/arcs/geometry.ts';
import { FREE_TEAM_SIZE } from '../apps/landing/src/lib/site.ts';
import { brandMarkSvg } from '../packages/shared/src/brand-mark.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const landing = join(root, 'apps', 'landing');
const data = (path, type) => `data:${type};base64,${readFileSync(join(landing, path)).toString('base64')}`;

const font = (w) => `@font-face { font-family: 'Albert Sans'; font-weight: ${w};
  src: url(${data(`src/fonts/albert-sans-latin-${w}-normal.woff2`, 'font/woff2')}) format('woff2'); }`;

// The hero's own picture (components/board/Hero.tsx): two banded quarters meeting, warm beside
// cool, assembled. Drawn by the landing's arc geometry, so the card cannot drift from the page.
// ⚠ Keep PAIR in step with Hero.tsx.
const R = 480;
const PAIR = [
  { cx: 0, cy: R, R, corner: 'bl', run: 'ember', dx: 0, dy: 0 },
  { cx: 2 * R, cy: 0, R, corner: 'tr', run: 'dusk', dx: 0, dy: 0 },
];
function pairSvg() {
  return quartersToSvg(`0 0 ${2 * R} ${R}`, PAIR);
}

// The card is the hero's layout: the words top left on the page's ground, the picture bottom right.
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
${font(400)} ${font(500)} ${font(600)}
* { box-sizing: border-box; margin: 0; }
html, body { width: 1200px; height: 630px; background: #0f1012; }
body { position: relative; padding: 52px 60px; display: flex; flex-direction: column;
  font-family: 'Albert Sans', system-ui, sans-serif; color: #f1f1ef; overflow: hidden; }
.art { position: absolute; right: 40px; bottom: 40px; width: 560px; height: 280px; }
.art svg { width: 100%; height: 100%; display: block; }
.kick { font-size: 30px; font-weight: 600; display: flex; align-items: center; gap: 14px; }
.kick svg { width: 40px; height: 40px; }
h1 { font-size: 58px; line-height: 1.04; font-weight: 600; letter-spacing: -0.035em; margin-top: 40px; max-width: 1000px; }
.lead { font-size: 26px; line-height: 1.35; color: #dcdad5; margin-top: 24px; max-width: 520px; }
.foot { margin-top: auto; display: flex; align-items: center; gap: 22px; }
code { font: 500 22px ui-monospace, SFMono-Regular, Menlo, monospace; background: #24252a; color: #f1f1ef;
  padding: 12px 18px; }
.url { font-size: 22px; color: #a9a69f; }
</style></head><body>
<div class="art">${pairSvg()}</div>
<p class="kick">${brandMarkSvg(4)}<span>Ensemble</span></p>
<h1>Automated code review that knows your tickets and your docs.</h1>
<p class="lead">Runs on your team’s own machines. No bot seat. Free for up to ${FREE_TEAM_SIZE} people.</p>
<div class="foot"><code>npx ensemble-review</code><span class="url">ensemble.ac</span></div>
</body></html>`;

// CHROMIUM_PATH: a Chrome binary other than the one this Playwright downloaded.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2 });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const out = join(landing, 'public', 'og-image.png');
  await page.screenshot({ path: out });
  console.log(`wrote ${out}`);
} finally {
  await browser.close();
}
