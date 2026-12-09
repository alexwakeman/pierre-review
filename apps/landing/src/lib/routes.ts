import { FREE_TEAM_SIZE, NPM_PACKAGE, SITE_NAME } from './site';
import { LOWEST_PRICE_GBP, formatGbp } from './licence';
import { COMPARE_PAGES, comparePath } from './compare';

// The landing site's route table and its per-route SEO copy — ONE source of truth,
// read by two consumers that must never disagree:
//
//   • the client (App.tsx maps path → page component; each page calls
//     useSeo(seoFor(path)) to set the live document head), and
//   • the build-time prerenderer (prerender.mjs), which bakes the same title /
//     description / canonical into the static HTML it writes for each route.
//
// Before this existed the copy lived inline in each page's useSeo() call and the
// only HTML a non-JS client ever received was the empty #root shell — so the
// title and description a crawler saw were the HOME page's, on every URL. Keeping
// the copy here means the prerendered head and the hydrated head cannot drift.
//
// The product name comes from lib/site.ts, never a literal, so a rename does not
// have to be re-applied across nine strings here.
//
// The site lives at ensemble.ac (moved from limn-review.com on 2026-11-15, which had moved from
// pierre-review.com on 2026-10-23; both old domains 301 here through REDIRECT_HOSTS).

export const SITE_URL = 'https://ensemble.ac';
export const OG_IMAGE = `${SITE_URL}/og-image.png`;
/** What the social card shows (scripts/make-og-image.mjs draws it). index.html carries the same
 *  words for the dev server: change both together. */
export const OG_IMAGE_ALT = `${SITE_NAME}: AI code review that knows your tickets and your docs. Beside the words, two banded quarter-circles, one warm and one cool.`;

export type RouteSeo = {
  title: string;
  description: string;
  /** Robots directive. Defaults to "index, follow"; the 404 page opts out. */
  robots?: string;
};

/**
 * Canonical routes. Order is the order they are prerendered in.
 *
 * THE CONTENT PAGES: home, Ensemble review, Build, Automation, Dashboard, Reporting, Review
 * bots, Pricing, Security and trust, Compare (and one page per product it compares with, from
 * lib/compare.ts), Licence activation, Contact and About; then the three legal ones (and the
 * docs, whose routes come from the docs manifest).
 *
 * 2026-12: "Everything else" was split into /dashboard, /reporting and /bots, because one URL
 * and one title could not say what three subjects were about. /everything-else is now an
 * ALIAS of /reporting (App.tsx, prerender.mjs) and NOT a redirect: /reporting 301'd to
 * /everything-else#reporting for a month, browsers keep a 301, and a redirect back would loop
 * for them.
 *
 * ⚠ A DESCRIPTION IS AT MOST 160 CHARACTERS and a title at most 70 (test/seo.test.ts): a
 * search result cuts the rest off. Say the page's subject first.
 *
 * /contact is load-bearing: an organisation where more than FREE_TEAM_SIZE people use
 * Ensemble needs a licence, and this is where it asks when it cannot buy on /pricing.
 * /licence is a tool for someone who has bought, so it is `noindex` and out of the sitemap.
 *
 * Legacy aliases for the removed routes are handled in App.tsx and by the prerenderer, which
 * copies the surviving page's HTML so an old inbound link lands on something readable with a
 * canonical pointing at the new page. They are deliberately ABSENT here — they would be
 * duplicate content in the sitemap.
 */
export const ROUTE_SEO: Record<string, RouteSeo> = {
  '/': {
    title: `${SITE_NAME} — AI code review that knows your tickets and your docs`,
    description: `AI code review on your own Claude and Codex: each pull request checked against its ticket and your docs, then fixed. Free for up to ${FREE_TEAM_SIZE} people.`,
  },
  '/ensemble-review': {
    title: `Ensemble review — AI code review with no bot seat · ${SITE_NAME}`,
    description: `Your own Claude or Codex reviews every pull request on your machine, checked against its ticket. Teammates each run their own; each commit is reviewed once.`,
  },
  '/build': {
    title: `Build — one click from ticket to pull request · ${SITE_NAME}`,
    description: `One click turns a ticket into a reviewed pull request: ${SITE_NAME} refines the story, builds it in a sandbox on your machine, reviews it in rounds and opens it.`,
  },
  '/automation': {
    title: `Automation — dependency updates, merged without you · ${SITE_NAME}`,
    description: `Dependabot and Renovate pull requests handled on your machine: approved, fixed, conflicts resolved and merged when checks pass. Each update is handled once.`,
  },
  '/dashboard': {
    title: `Pull request dashboard — every open PR, grouped by ticket · ${SITE_NAME}`,
    description: `Every open pull request across your repositories on one screen, grouped by ticket, with its review, CI, threads and whether it can land. Runs on your machine.`,
  },
  '/reporting': {
    title: `Reporting — pull request and code review metrics · ${SITE_NAME}`,
    description: `Pull request metrics per sprint or month: where every open hour goes, which wait is over budget and where the work is. Counted on your machine. No scorecards.`,
  },
  '/bots': {
    title: `Review bots — what their comments are worth · ${SITE_NAME}`,
    description: `Which CodeRabbit, Copilot and other review bot comments your team acted on, how serious each was and what it cost, beside the same bot in similar repositories.`,
  },
  '/pricing': {
    title: `Pricing — free for up to ${FREE_TEAM_SIZE} people, from ${formatGbp(LOWEST_PRICE_GBP)} a year · ${SITE_NAME}`,
    description: `Free for individuals and organisations where up to ${FREE_TEAM_SIZE} people use ${SITE_NAME}. Above that, one licence a year from ${formatGbp(LOWEST_PRICE_GBP)} plus VAT. Your AI provider bills your usage.`,
  },
  '/trust': {
    title: `Security and trust · ${SITE_NAME}`,
    description: `${SITE_NAME} runs on your own computers and sends nothing to its maker. Where your data goes, what the AI agents can do, and how to report a security problem.`,
  },
  '/compare': {
    title: `AI code review tools compared: ${SITE_NAME}, CodeRabbit, Copilot and more`,
    description: `Where each AI code review runs, what it installs on GitHub, how you pay and when it reviews: ${SITE_NAME} beside CodeRabbit, Copilot, Claude, Codex and open source.`,
  },
  // One page per product /compare covers (lib/compare.ts): the question "X or Ensemble?" has
  // its own URL, title and table.
  ...Object.fromEntries(
    COMPARE_PAGES.map((p) => [comparePath(p.slug), { title: p.title, description: p.description }]),
  ),
  '/licence': {
    title: `Activate your licence · ${SITE_NAME}`,
    description: `Paste the licence key from your purchase email and get the ${SITE_NAME} key for Settings → Licence. The app checks it on your computer and never contacts us.`,
    robots: 'noindex, follow',
  },
  '/contact': {
    title: `Contact — licences, questions and bug reports · ${SITE_NAME}`,
    description: `Ask for a licence for more than ${FREE_TEAM_SIZE} users, ask a question or report a bug. ${SITE_NAME} is free for individuals and for organisations of up to ${FREE_TEAM_SIZE} users.`,
  },
  '/about': {
    title: `About ${SITE_NAME} — who makes it and how it runs`,
    description: `What ${SITE_NAME} is, who makes it, and how it runs on your own Claude plan or API key, with what Anthropic's terms say about each.`,
  },
  '/privacy': {
    title: `Privacy policy — ${SITE_NAME}`,
    description: `What this website collects (the contact form and, if you accept them, analytics), why, and for how long. The ${SITE_NAME} app sends nothing to us.`,
  },
  '/cookies': {
    title: `Cookie policy — ${SITE_NAME}`,
    description: `The two analytics cookies this site sets if you agree to them, what they do, how long they last, and a one-click control to change your choice.`,
  },
  '/terms': {
    title: `Terms and conditions — ${SITE_NAME}`,
    description: `The terms for this website and the ${SITE_NAME} software: the licence in short, what you are responsible for, AI output, and why the software is provided as is.`,
  },
};

/** Every route the prerenderer emits static HTML for. */
export const PRERENDER_PATHS = Object.keys(ROUTE_SEO);

/** The routes a search engine may index: the ones public/sitemap.xml must list (prerender.mjs checks). */
export const INDEXABLE_PATHS = PRERENDER_PATHS.filter((p) => !(ROUTE_SEO[p]?.robots ?? '').includes('noindex'));

export const NOT_FOUND_SEO: RouteSeo = {
  title: `Page not found — ${SITE_NAME}`,
  description: `That page does not exist. Head back to the ${SITE_NAME} home page.`,
  robots: 'noindex, follow',
};

/** The SEO record for a path, with the path folded in for canonical/og:url. */
export function seoFor(path: string): RouteSeo & { path: string } {
  return { ...(ROUTE_SEO[path] ?? NOT_FOUND_SEO), path };
}
