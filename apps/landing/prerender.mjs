// Build-time prerenderer for the marketing site.
//
// WHY THIS EXISTS
// The landing page is a client-rendered React SPA. Before this script, every URL
// on ensemble.ac returned the same ~7.8 KB shell whose entire <body> was an
// empty #root plus a splash caret — so anything that does not execute JavaScript
// (an AI agent fetching the page, a link unfurler, a text browser, a crawler on a
// render budget) saw a site with no content and no way to tell /pricing from
// /privacy. The <head> metadata was good, but metadata is a summary of content,
// not a substitute for it.
//
// WHAT IT DOES
// After `vite build` produces the client bundle, this runs each route through
// react-dom/server and writes real HTML to dist/<route>/index.html, with the
// route's own title/description/canonical baked into the head. The result is a
// site that is fully readable with JS disabled and still behaves as an SPA once
// the bundle loads.
//
// WHY NOT HYDRATE
// main.tsx keeps using createRoot(), not hydrateRoot(). Hydration would save a
// re-render but demands the server and client trees match exactly — and several
// components here deliberately differ: CookieBanner renders nothing until it has
// read localStorage, so the static HTML omits them and the
// browser tree includes them. A mismatch degrades to a client render anyway, but
// noisily. Static markup + a fresh client render is the same end state with no
// failure mode.
//
// The SSR bundle is a build artifact only: it is written outside dist/ and deleted
// on the way out, so nothing extra ships.

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, 'dist');
const ssrDir = join(here, '.ssr-build');

const SEO_MARKERS = ['<!-- seo:start -->', '<!-- seo:end -->'];
const APP_MARKERS = ['<!-- app:start -->', '<!-- app:end -->'];
// The structured data (JSON-LD): per route, from src/lib/structured-data.ts.
const LD_MARKERS = ['<!-- ld:start -->', '<!-- ld:end -->'];

const log = (msg) => console.log(`  prerender: ${msg}`);

/** Replace everything between two marker comments (markers included). */
function replaceBetween(html, [start, end], replacement, label) {
  const a = html.indexOf(start);
  const b = html.indexOf(end);
  if (a === -1 || b === -1 || b < a) {
    throw new Error(
      `index.html is missing the ${label} markers (${start} … ${end}). ` +
        `prerender.mjs rewrites those regions — restore them or the built site ` +
        `silently reverts to an empty, contentless shell on every route.`,
    );
  }
  return html.slice(0, a) + replacement + html.slice(b + end.length);
}

const escapeAttr = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const escapeText = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The full per-route <head> SEO block: title, description, canonical, OG, Twitter. */
function seoBlock({ title, description, robots = 'index, follow', url, image, imageAlt, siteName }) {
  const t = escapeAttr(title);
  const d = escapeAttr(description);
  return [
    `<title>${escapeText(title)}</title>`,
    `<meta name="description" content="${d}" />`,
    `<meta name="robots" content="${escapeAttr(robots)}" />`,
    // Canonical + og:url are per-route. Serving one canonical for all nine URLs
    // (the old behaviour for any non-JS crawl) tells a search engine the whole
    // site is one page.
    `<link rel="canonical" href="${escapeAttr(url)}" />`,
    `<meta property="og:type" content="website" />`,
    // The site is written in British English, for a UK company.
    `<meta property="og:locale" content="en_GB" />`,
    `<meta property="og:site_name" content="${escapeAttr(siteName)}" />`,
    `<meta property="og:title" content="${t}" />`,
    `<meta property="og:description" content="${d}" />`,
    `<meta property="og:url" content="${escapeAttr(url)}" />`,
    `<meta property="og:image" content="${escapeAttr(image)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${escapeAttr(imageAlt)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${t}" />`,
    `<meta name="twitter:description" content="${d}" />`,
    `<meta name="twitter:image" content="${escapeAttr(image)}" />`,
    `<meta name="twitter:image:alt" content="${escapeAttr(imageAlt)}" />`,
  ]
    .map((line) => `    ${line}`)
    .join('\n');
}

/** The route's JSON-LD as a script element. */
const ldBlock = (json) => `<script type="application/ld+json">\n${json}\n    </script>`;

/** The shell with one route's head (SEO block, structured data) and body. */
function page(template, { seo, ld, body }) {
  let html = replaceBetween(template, SEO_MARKERS, seoBlock(seo), 'seo');
  html = replaceBetween(html, LD_MARKERS, ldBlock(ld), 'ld');
  return replaceBetween(html, APP_MARKERS, body, 'app');
}

// ---- 1. Bundle the app for Node ------------------------------------------------
// A separate SSR build (not the client bundle) so imports resolve for Node and the
// CSS/asset pipeline is skipped. Vite writes index.js next to the entry name.
log('building SSR bundle');
rmSync(ssrDir, { recursive: true, force: true });
execFileSync(
  'npx',
  ['vite', 'build', '--ssr', 'src/entry-server.tsx', '--outDir', '.ssr-build', '--logLevel', 'warn'],
  { cwd: here, stdio: 'inherit' },
);

const {
  render,
  ROUTE_SEO: SITE_ROUTE_SEO,
  NOT_FOUND_SEO,
  PRERENDER_PATHS: SITE_PATHS,
  INDEXABLE_PATHS,
  DOC_ROUTE_SEO,
  DOC_PATHS,
  SITE_URL,
  OG_IMAGE,
  OG_IMAGE_ALT,
  SITE_NAME,
  structuredData,
  prepare,
} = await import(join(ssrDir, 'entry-server.js'));
// The docs are their own chunk; load it once so render() stays synchronous.
await prepare();

// The marketing pages, then the docs (/docs and every page in the docs manifest).
const ROUTE_SEO = { ...SITE_ROUTE_SEO, ...DOC_ROUTE_SEO };
const PRERENDER_PATHS = [...SITE_PATHS, ...DOC_PATHS];

// ---- 2. Render each route into the built shell ---------------------------------
const template = readFileSync(join(dist, 'index.html'), 'utf8');
// What the social card shows, in words (src/lib/routes.ts OG_IMAGE_ALT; index.html carries
// the same sentence for the dev server).
const IMAGE_ALT = OG_IMAGE_ALT;

let smallest = Infinity;
const written = [];

for (const path of PRERENDER_PATHS) {
  const seo = ROUTE_SEO[path];
  const url = path === '/' ? `${SITE_URL}/` : `${SITE_URL}${path}`;

  const body = render(path);
  // A render that produces almost nothing means the route resolved to a blank or
  // errored component. Failing here beats shipping an empty page that looks fine
  // in a browser (where JS fills it in) and is empty to everything else.
  if (body.length < 1000) {
    throw new Error(`route ${path} rendered only ${body.length} bytes — expected real content`);
  }

  const html = page(template, {
    seo: { ...seo, url, image: OG_IMAGE, imageAlt: IMAGE_ALT, siteName: SITE_NAME },
    ld: structuredData(path),
    body,
  });

  // '/' is dist/index.html; '/contact' is dist/contact/index.html — the layout
  // apps/site resolves a route from, with or without a trailing slash.
  const outFile = path === '/' ? join(dist, 'index.html') : join(dist, path.slice(1), 'index.html');
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, html);

  smallest = Math.min(smallest, html.length);
  written.push(path);
  if (!path.startsWith('/docs/')) log(`${path.padEnd(14)} → ${(html.length / 1024).toFixed(1)} KB`);
}

// ---- 3. Guardrails --------------------------------------------------------------
// The failure this whole script exists to prevent is silent: a broken prerender
// still produces a site that works perfectly in a browser. These assertions are
// what turn that into a build failure.
// TWO SEPARATE FAILURES, so both get their own assertion.
//
// The first is the loop breaking: a route that threw, was skipped, or silently
// wrote nothing. Comparing against PRERENDER_PATHS catches that however many
// routes there happen to be, so it never needs editing.
//
// The second is a route DISAPPEARING FROM ROUTE_SEO — a bad merge, an
// over-eager tidy — which the first assertion cannot see, because the list it
// checks against would shrink with it. That is what the hard-coded floor is
// for, and it is the reason this number must be changed by hand whenever the
// route list does. It was 10; the restructure took the site to six,
// /how-we-measure took it to seven, /contact to eight, and /teams to nine; folding
// Getting started into the docs took it to eight; the 2026-11 restructure took it to nine
// (home, Build, Ensemble review, Automation, Everything else, contact, the three legal ones); /about
// took it to ten. 2026-12: Everything else became Dashboard, Reporting and Review bots, and
// Compare gained a page per product, which with Pricing, Trust, Compare and Licence makes 21.
if (written.length !== PRERENDER_PATHS.length) {
  throw new Error(
    `prerendered ${written.length} routes but PRERENDER_PATHS has ${PRERENDER_PATHS.length} — ` +
      `a route was skipped: ${PRERENDER_PATHS.filter((p) => !written.includes(p)).join(', ')}`,
  );
}
// The docs: ~120 pages from the docs manifest. Same reasoning as the floor below — a manifest
// that lost its sections would shrink DOC_PATHS with it. Lower this by hand when pages go.
if (DOC_PATHS.length < 100) {
  throw new Error(`only ${DOC_PATHS.length} docs routes — expected at least 100 (the docs manifest lost pages?)`);
}
log(`docs           → ${DOC_PATHS.length} pages`);
if (written.length - DOC_PATHS.length < 21) {
  throw new Error(
    `only ${written.length - DOC_PATHS.length} site routes prerendered — expected at least 21. ` +
      `If you deliberately removed a route, lower this floor in the same change.`,
  );
}
// The floor is on the FINAL html, and it has to clear the un-prerendered shell by
// a real margin to mean anything. It is MEASURED from the shell (index.html plus Vite's
// asset tags), never a fixed number: a fixed 8000 once sat below the shell and could never
// fire, and a fixed 12000 failed the build the day the shell lost its hand-written JSON-LD.
// The shortest real page (/licence) clears it by more than a kilobyte.
const floor = template.length + 2500;
if (smallest < floor) {
  throw new Error(`smallest page is ${smallest} bytes (floor ${floor}) — prerendered content is missing`);
}

// Legacy inbound links. The five feature-area pages, the arcade and then the two role
// pages (/for-developers, /for-managers) were retired, and every one of those URLs is in somebody's bookmarks, in a
// search index, and in the sitemap Google fetched last week. They are deliberately
// NOT in ROUTE_SEO — they would be duplicate content there — but each still writes
// real HTML: a copy of whichever surviving page now carries its content, whose
// canonical already points at that page, which is exactly the signal a search engine
// needs to collapse the duplicate. (/for-developers and /features, Getting started's old
// aliases, are not here: apps/site 301s them to the docs with /getting-started.) This mirrors
// the alias table in App.tsx; change
// both together.
//
// ⚠ /everything-else IS AN ALIAS, NOT A 301 (2026-12, when it was split into /dashboard,
// /reporting and /bots). /reporting 301'd to /everything-else#reporting for a month and
// browsers keep a 301: a redirect from /everything-else back to /reporting would loop for
// every one of them. As a copy of the Reporting page it ends that chain on the right words.
const ALIASES = {
  'everything-else': 'reporting',
  'for-managers': 'reporting',
  pro: 'reporting',
  insights: 'reporting',
  reviews: 'reporting',
  'how-it-works': 'bots',
};
for (const [alias, target] of Object.entries(ALIASES)) {
  mkdirSync(join(dist, alias), { recursive: true });
  cpSync(join(dist, target, 'index.html'), join(dist, alias, 'index.html'));
}
log(`aliased ${Object.keys(ALIASES).length} legacy routes → the surviving pages`);

// The not-found page. apps/site answers an unknown path with dist/404.html and a 404
// status, so a dead link gets the real "page not found" content (noindex) rather than
// the home page's HTML under a 404. Rendered from a path no route claims, which is
// exactly how App.tsx falls through to its NotFound component.
{
  const body = render('/__not-found__');
  const html = page(template, {
    seo: { ...NOT_FOUND_SEO, url: `${SITE_URL}/`, image: OG_IMAGE, imageAlt: IMAGE_ALT, siteName: SITE_NAME },
    ld: structuredData('/__not-found__'),
    body,
  });
  writeFileSync(join(dist, '404.html'), html);
  log(`404 page        → ${(html.length / 1024).toFixed(1)} KB`);
}

// The sitemap: public/sitemap.xml lists the marketing pages by hand (each with the date its
// words last changed); every docs route is added here from the manifest, so a new docs page is
// in the sitemap without anyone remembering it.
//
// ⚠ THE HAND-WRITTEN LIST IS CHECKED AGAINST THE ROUTE TABLE. /about was a route for weeks
// and never in the sitemap, which nothing noticed. An indexable route missing from it, or an
// entry that is no longer an indexable route (a removed page, a `noindex` one), fails the build.
//
// ⚠ NO <lastmod> ON THE DOCS. It was today's date on all of them at every build, which says
// "everything changed" each time, and a search engine stops reading a date that is never
// true. No date is honest; a wrong one is not.
{
  const file = join(dist, 'sitemap.xml');
  const xml = readFileSync(file, 'utf8');
  if (!xml.includes('</urlset>')) throw new Error('dist/sitemap.xml has no </urlset>');
  const urlOf = (p) => (p === '/' ? `${SITE_URL}/` : `${SITE_URL}${p}`);
  const listed = new Set([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]));
  const wanted = new Set(INDEXABLE_PATHS.map(urlOf));
  const missing = [...wanted].filter((u) => !listed.has(u));
  const extra = [...listed].filter((u) => !wanted.has(u));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `public/sitemap.xml does not match the indexable routes in src/lib/routes.ts.` +
        (missing.length > 0 ? ` Missing: ${missing.join(', ')}.` : '') +
        (extra.length > 0 ? ` Not an indexable route: ${extra.join(', ')}.` : ''),
    );
  }
  const entries = DOC_PATHS.map(
    (p) =>
      `  <url>\n    <loc>${SITE_URL}${p}</loc>\n    <changefreq>weekly</changefreq>\n    <priority>${p === '/docs' ? '0.8' : '0.6'}</priority>\n  </url>`,
  ).join('\n');
  writeFileSync(file, xml.replace('</urlset>', `${entries}\n</urlset>`));
  log(`sitemap        → +${DOC_PATHS.length} docs routes`);
}

rmSync(ssrDir, { recursive: true, force: true });
log(`done — ${written.length} routes + ${Object.keys(ALIASES).length} aliases + 404`);
