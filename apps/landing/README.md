# @pierre-review/landing

Public marketing site for Ensemble (ensemble.ac). Built independently — it shares no
runtime code with the timeline SPA — and served at `/` by the small site service in
[`apps/site`](../site/README.md), which also serves the contact form's API.

**Ensemble is local-only and 100% free.** There is no hosted app, no sign-in and no paid tier,
so the site's call to action is the npm command (`npx ensemble-review`). There is no hosted demo:
the product pictures are clickable HTML mocks (below), plus three real screenshots on the home page
(§ Screenshots). The one limit — free for individuals and for
organisations where no more than three people use it; more users than that need a licence — is stated in the home page's "Free for small teams" tiers, in the closing
block on every page, on `/contact` and in `/terms`, always from `FREE_TEAM_SIZE` in
`src/lib/site.ts` (which mirrors the Ensemble License at the repository root).

## Structure

A small, dependency-free multi-page site (React + Vite; Tailwind only for its preflight reset). The content routes are in the
table; `lib/routes.ts` `ROUTE_SEO` is the one list (title, description, robots), and the docs add theirs from the docs manifest.

**2026-12 restructure.** "Everything else" (one URL for three subjects) became three pages: `/dashboard`, `/reporting` and `/bots`.
Compare gained one page per product (`/compare/<slug>`, from `lib/compare.ts`). `/teams` 301s to `/ensemble-review` and
`/how-we-measure` to `/bots#how-we-measure` (`apps/site` `MOVED`, mirrored in `App.tsx`).
⚠ **`/everything-else` is an ALIAS of `/reporting`, never a redirect.** `/reporting` 301'd to `/everything-else#reporting` for a
month and a browser keeps a 301, so a redirect back would loop. Its old sections are forwarded in the browser
(`App.tsx` `FRAGMENT_MOVED`: `#open-prs` → `/dashboard`, `#how-we-measure` → `/bots#how-we-measure`).

| Route | Page | Focus |
|---|---|---|
| `/` | `pages/Home.tsx` | "AI code review that knows your tickets and your docs", written for a team lead: the hero (ONE h1 holding the name and the claim, one line of facts — where it runs, no bot seat, the free size — the command and what it needs, three points; on its right two banded quarters meeting, their bands drawn in on page load, inner first, then one swell from the centre outward, and under them the product: one ticket's story check, `TicketCheckMock short`; below the words under 961px), then "Inside the app" (`Screens`: one list, one entry shown at a time: on wide screens a short silent tour video first, then three real screenshots, § Screenshots), then review as an ensemble (`EnsembleStory`: the team circle tells one pull request’s life in five steps, played once in view, Replay; finished picture under reduced motion) scrolling over the pinned Ring, who uses it today and what it changed (`InUse`: first-party, and it says so, then the one measured result on the site, from that same team, the figure beside the account and how it was measured, at `/#proof`; no person or client is named, by the builder's choice), the six "Why Ensemble" tiles (`WhyEnsemble`: what a lead asks about a tool that runs on people's own machines), the build flow (`BuildStory`: Build end to end in nine steps, from the press to the updated ticket and How to test; same engine and caption card as `EnsembleStory`, `components/board/story/`), dependency updates, the six questions (`Faq`, the words of the page's FAQ structured data), then the close scrolling over the same ring pinned again, coming apart (Scene `reverse`) |
| `/build` | `pages/Build.tsx` | How a ticket becomes a pull request, by hand and automatically; the story check; the Ticket design example; verifying the results |
| `/ensemble-review` | `pages/EnsembleReview.tsx` | How each teammate's local agent joins one review with no server between them — GitHub's status lines, Claude + Codex, thread judgements, the licence above the free size |
| `/automation` | `pages/Automation.tsx` | Everything the dependency automation does, and how it claims each pull request once per team |
| `/dashboard` | `pages/Dashboard.tsx` | The pull request dashboard, which needs no AI account: a workspace's Open pull requests grouped by ticket (`#open-prs`, the clickable `OpenPrsMock` with its drawer), Pending (`PendingListMock`), three tiles, the questions and the close |
| `/reporting` | `pages/Reporting.tsx` | Reporting and metrics: flow metrics, period reports, Chronology (its text links to the measured result on the home page, `/#proof`), over time, where the work is, This Sprint, and a pointer to `/bots`. `/everything-else`, `/for-managers`, `/pro`, `/insights` and `/reviews` are aliases |
| `/bots` | `pages/Bots.tsx` | What your review bots are worth (`BotsWorth`: severity, cost per acted-on comment, the peer benchmark), then how each number is measured (`HowWeMeasureSection`, `#how-we-measure`). `/how-it-works` is an alias |
| `/pricing` | `pages/Pricing.tsx` | Free up to three people, the licence bands (`lib/licence.ts`), what a licence covers, the questions (`Faq layout="pricing"`), who you buy from |
| `/trust` | `pages/Trust.tsx` | Security and trust: where data goes, no data processor, what the agents can do, certifications (none, and it says so) |
| `/compare` | `pages/Compare.tsx` | Ensemble beside the hosted reviews (CodeRabbit, Copilot code review, Claude Code Review, Codex code review) and the open-source ones (PR-Agent, Kodus, Claude Code Action). ⚠ Every fact about another product lives in `lib/compare.ts` with its source and the date it was checked; read the rules at the top of that file first |
| `/compare/<slug>` | `pages/CompareVendor.tsx` | One product beside Ensemble, one page per entry of `COMPARE_PAGES` (`lib/compare.ts`): the table, the worked example where prices allow one, where the other product is stronger, sources |
| `/licence` | `pages/Licence.tsx` | Licence activation for someone who has bought. `noindex`, and out of the sitemap |
| `/about` | `pages/About.tsx` | Who makes Ensemble (facts the site already states: the company, one builder who answers, the builder's own team) and running on a Claude plan |
| `/contact` | `pages/Contact.tsx` | **Also the licence path** for organisations with more than three users, and where `/pricing` resolves. The only page that talks to a server (`POST /api/contact` → a Slack webhook) |
| `/docs` and `/docs/**` | `docs/DocsApp.tsx` + `docs/pages/**` | **The user documentation** (below): every screen of the app, AI review, AI Fix, Implement story, merging, every Settings tab, one page per integration, security, licence, FAQ, troubleshooting, the changelog |
| `/privacy` · `/cookies` · `/terms` | `pages/{Privacy,Cookies,Terms}.tsx` | Legal. Linked from the footer (on `/docs`, the one legal line at the bottom: there is no footer there) and the consent banner. Terms summarise the Ensemble License and defer to it |

**THE DESIGN IS ONE DARK "BOARD OF TILES"**, on every page. `src/board.css` holds the
tokens (the dark ground, the SPECTRUM and its five colour runs, and the four voice tiles still named
lapis / verdigris / madder / gold), the self-hosted
Albert Sans face, the shared header (`.lb-nav`) and footer (`.lb-foot`), and the tile grid; its
header comment lists the classes. Every page renders a root `<div className="lb <page>">`
with `useReveal` (`components/board/useReveal.ts`, which lifts `.rise` tiles in as they
scroll into view and leaves everything visible without JS) and keeps its own rules in a
page-scoped file under that root: `pages/reporting.css`, `teams.css`,
`how-we-measure.css`, `contact.css`, `legal.css`, and `components/chrome.css` for the 404, the
cookie banner and the lightbox. The home page's sections are `components/board/*` (layout in
`pages/home.css`).

**EVERY OTHER PICTURE IS DRAWN IN CODE** from one motif, the banded quarter-circle
(`components/arcs/`: `geometry.ts` holds the measured band geometry, the spectrum and the runs;
`Arcs.tsx` draws a composition; `Ring.tsx` draws the home page's ring (one disc broken into its 64 band lines, each travelling through 3D space into place), and each time the lines close its bands ripple like the voice tiles' corners, `ringWave.ts`); `pieces.tsx` holds Orchestra and Combo;
each quarter a layer moved on the compositor by CSS scroll-driven animations as the reader scrolls down,
`arcMotion.ts` the fallback where those are unsupported, off under reduced motion). On the home page the
ring is two SCENES (`Scene.tsx`): pinned full width for one screen while the page scrolls over it, coming
together and fading up right after the hero (which has its own still picture), and after "Dependency updates" coming apart (`reverse`), each dimming
as the next section covers it. No photographs. The header's mark (`public/mark.svg`), every favicon and app icon and
`public/og-image.png` are generated (`node scripts/make-favicons.mjs`, `node scripts/make-og-image.mjs`):
the mark from `packages/shared/src/brand-mark.ts`, the one definition the app's Wordmark also draws. The voice tiles carry a quarter in their corner
(`assets/arcs/corner.svg`, the same geometry). When one comes fully into view (once per page view) a ripple runs through
that quarter's bands from the corner outward, three times, each gentler (`cornerWave.ts`: the mask is swapped for the
tile's own animated copy of `corner.svg`, so nothing else restyles; off under reduced motion).

**PRODUCT PICTURES ARE HTML MOCKS, NOT SCREENSHOTS** — on every page; the site holds no picture of the Ensemble UI. They are built from one kit,
`components/mock/` (`kit.tsx`: MockFrame, MockTabs, Segmented, Act, PrRow, Chip, FindingRow,
CheckRow, CourtBar, MiniTable, Diff, Log, Stat, and the settings controls Section / Field /
SelectBox / CheckLine / TextBox; the mocks themselves in `home.tsx`, `reports.tsx`, `teams.tsx`, and
`setup.tsx` for the docs' Getting started pages;
`mock.css` + `live.css`), and every word, number and state comes from ONE file,
`src/mock/acme.ts` (the fictional Acme team: PAY-142, #612, acme/payments …). Each mock is real
text with an `aria-label` summary and restacks under 961px.

**THE MOCKS ARE CLICKABLE.** A `live` MockFrame is `role="group"`; its tabs are a real tablist
(arrow keys, Home/End), its buttons run (Fix → diff → Push → "Pushed to …", Re-run failed jobs →
"Re-run requested.", Merge when ready → "Armed — merging when ready"), its rows open, and its
settings selects and checkboxes change what the section shows. There is no "Try it" label; the title
bar shows "Reset" once something changed (in the browser only). The FIRST state is what the
prerendered HTML shows, complete without JS; the client's fresh `createRoot` render (no hydration)
starts from the same state. A "working…" step lasts under a second and is skipped
under `prefers-reduced-motion`.

### The mocks mirror the app

When a user-visible change lands in `apps/frontend` that a mock shows (labels, tabs, chips,
flows), update `src/mock/acme.ts` and the mock in the same commit. Chip, tab and button words
are the app's own; never invent a feature for a mock.

| Mock (`components/mock/…`) | Page | Mirrors (`apps/frontend/src/…`) |
|---|---|---|
| `home.tsx` PendingListMock | `/ensemble-review`, the Pending docs; `/teams` (PendingListMock opened on Waiting on others) | `components/Activity/AttentionView.tsx`, `pendingTabs.ts` (TAB_LABEL), `pendingLabels.ts`, `ReviewWaitActions.tsx` (Nudge), `PendingFlaky.tsx`, `PendingAiReviews.tsx` (AI reviews: the newest review per PR, New since the last look, then one "Seen …" block per earlier visit) |
| `home.tsx` ReviewMock (PR tabs) | `/ensemble-review` | `components/PrDetail.tsx` (TAB_LABELS), `ChecksTab.tsx` (the Overview's order), `pr/ReviewDecisionPill.tsx` ("Review required"), `ClaudeReviewTab.tsx`, `ClaudeReviewBand.tsx` (the verdict, the counts, the meta row with no ticket, Re-review / Fix from this review, the segmented bar), `ClaudeReviewQueue.tsx` + `lib/reviewQueue.ts` (the source chips, shown only when the list mixes sources, the five groups Blocker / To fix / Question / Minor / Done with their marks, rows indented, Done closed; no row names the reader's own AI; the open item with Add to chat; "Same issue": a set is one row with "+1 same", counted once in the band, its members listed under the open item, `foldSameIssue` / `SameIssueList`), `lib/teamReview.ts` (`closedReason`), `ClaudeReviewChat.tsx` (Chat about this review, collapsed, its count), `AiFixTab.tsx` |
| `home.tsx` FixMock | `/ensemble-review` | `components/AiFixTab.tsx` (the push bar: Commit message, Send to, Push), `components/ui/StepBar.tsx` + `lib/aiFixView.ts` (Choose · Setup · Plan · Fix · Check · Push and each step's fact, Plan skipped as Plan first is off; the Fixed group), `components/AiFix/FixPicker.tsx` (sections, rows, a same-issue set as one row that ticks every member, the presets, the run bar), `FixLedger.tsx` (the finished groups, and the running ones: Working on · Fixed · Waiting), `FixLoopSection.tsx` (the review rounds), `components/sandbox/SessionView.tsx` (Pushed to) |
| `teams.tsx` ClaimLinesMock | `/teams` | `components/CheckList.tsx` (the "Ensemble" label, "passed" / "running"), the `ensemble/review-*` and `ensemble/story-check` line words (`review/claude-review/team-claim.ts`), `Activity/OpenPrsAiReview.tsx` ("Reviewed by @…"), `components/TeamClaimLine.tsx` |
| `teams.tsx` TeamStandingMock | `/teams` | `components/TeamReviewLayout.tsx` ("Latest review by each person"), `lib/teamReview.ts` (`standingRow`, the grid of "Reviews on this PR"), `lib/claudeReviewColumn.ts` (`CLAUDE_VERDICT_LABEL`, `shortDayTime`) |
| `reports.tsx` FlowMetricsMock | `/reporting` | `Activity/WorkspaceFlowMetrics`, `Activity/MetricsDetail.tsx` |
| `reports.tsx` PeriodReportMock | `/reporting` | `Activity/PeriodReportsPanel.tsx` + `PeriodSeriesChart.tsx` (Grain, Show as) |
| `reports.tsx` ChronologyMock, OverTimeMock | `/reporting` | `Activity/BottlenecksPanel.tsx` (the People + bots / People view in the meta line), `ChronologyTrend.tsx` (Show markers) |
| `reports.tsx` WhereWorkMock | `/reporting` | `charts/RepoRows` in `WorkspaceFlowMetrics` |
| `reports.tsx` BotsSeverityMock, BenchmarkMock | `/bots`, the Bots Monitoring docs | Bots Monitoring: `Activity/BotRoiPanel.tsx` (the ROI table columns, incl. "First review"), the peer benchmark |
| `build.tsx` CriteriaMapMock | `/build` | `Ticket/StoryLedger.tsx` ("Acceptance criteria": rows not Met start open; an opened row shows how the code meets it, per PR, and the reason; criterion 6 confirmed by hand, with its hand line, Ask how to test and Withdraw, and after Withdraw Can't tell with Confirm by hand) |
| `build.tsx` TicketDesignMock, TicketCheckMock (also the home hero, `short`), LoopBodyMock | `/build`, `/` | `components/FlowDiagram.tsx` (the lanes "Open as lanes" draws, `Ticket/StorySidePanel.tsx`), the story view (`Ticket/StoryViewBody.tsx`: the work summary on top, the Design button, the collapsed "Ticket as written" column on the right, not in `short`), its state line (`Ticket/StoryStateLine.tsx`: one verdict mark, the count, "reviewed … ago", the automatic check's ⓘ, Re-check) and ledger (`Ticket/CriterionMark.tsx` incl. `HandMark`, `Ticket/StoryLedger.tsx`: Acceptance criteria, Also asked for, Not asked for, Docs check with its button after the heading; criterion 6 Confirmed by hand, its clause said apart on the state line), the loop's PR body (`coding/story-build/loop/pr-body.ts`) |
| `openPrs.tsx` OpenPrsMock | `/dashboard#open-prs` | `components/Activity/OpenPrsRows.tsx` (the ticket groups, the Review / CI / Threads / AI review columns, the drawer: Can it land, Checks, Reviews, Threads, AI review, Tickets, Pull request), `lib/ui.ts` `mergeVerdict` (the "Can it land" words) |
| `setup.tsx` AddReposMock | `/docs/getting-started/add-repositories` | `components/Activity/FirstRunOnboarding.tsx` |
| `setup.tsx` WorkspacesMock | `/docs/getting-started/workspaces` | `components/Activity/WorkspaceManager.tsx` |
| `reports.tsx` SprintLanesMock (`initialView="releases"` on `/docs/this-sprint/releases`) | `/reporting`, `/docs/this-sprint/overview`, `/docs/this-sprint/releases` | `Activity/SprintView.tsx`, `SprintBoards.tsx`, `sprintRailModel.ts` (the four tabs); the Releases tab: `Sprint/ReleasesView.tsx`, `Sprint/releasesModel.ts` (`repoLatestNote`, `repoProgress`), `Sprint/releaseTicketsModel.ts` (`repoStripText`, `ticketList`, `ticketWindow`, `releaseHolders`, `ticketMark`, `ticketCardLine`, `repoTagWords`, `noTicketGroupWords`, `ticketCardPrLines`); "Do this next" (one card): `Sprint/ReleasePath.tsx`, `Sprint/releaseGraphModel.ts` (`releaseSteps`, `ticketGraphBadges`); the story drawer: `Sprint/SprintStoryTray.tsx` (no ticket as written) |

**THE SITE WAS FIVE FEATURE-AREA PAGES** (`/features`, `/bots`, `/pro`, `/pricing`,
`/how-it-works`) plus an arcade game, and they were removed together. The two role pages
that replaced them (For developers, For managers) were in turn replaced by Getting started
and Reporting and metrics, and Getting started then folded into the docs' Getting started
section (`/docs/getting-started/…`). Organising by feature
area meant a developer and an engineering manager read the same five pages and neither found
the half addressed to them.

⚠ **`pnpm dev` here needs the site service for the contact form.** Vite proxies `/api` to
`http://127.0.0.1:4300` (`LANDING_API_TARGET` overrides it) — run
`pnpm --filter @pierre-review/site dev` beside it. Without the proxy a bare
`fetch('/api/contact/ticket')` hits Vite's SPA fallback — 200, with HTML — and the form reads
that as "not configured" and renders its unavailable state, which looks exactly like a working
failure path rather than a missing server.

⚠ **The old URLs are aliased, not deleted.** `App.tsx` maps each of them to whichever page
now carries its content — `/everything-else`, `/for-managers`, `/pro`, `/insights` and `/reviews` to `/reporting`, `/how-it-works` to `/bots` — and the header's `ALIAS_OF` (`components/Nav.tsx`) marks the matching link — and `prerender.mjs` (`ALIASES`) writes the same mapping to disk so an old
inbound link gets real HTML with a canonical pointing at the surviving page. Change both
tables together.

⚠ **`/getting-started` is a 301, not an alias.** The page was folded into the docs, so
`apps/site` (`src/app.ts` `MOVED_TO_DOCS`) answers `/getting-started`, `/for-developers` and
`/features` with a permanent redirect to `/docs/getting-started/install-and-run`, before the
landing loads. `App.tsx` keeps the same table (`MOVED_TO_DOCS`) for `vite dev`, where no site
server stands in front. Change both together. `prerender.mjs` also writes `dist/404.html`, which `apps/site` serves with a
404 status for any unknown path.

- **Routing** (`src/router.tsx`): a ~80-line client router (`useRoute`, `navigate`, `Link`)
  — no router dependency. `apps/site` serves each route's prerendered page, so deep-links /
  reloads of every route work. `Link` full-navigates API/external URLs and
  client-routes the rest.
- **Shared UI**: `Nav.tsx` is the sticky header + mobile drawer; `Footer.tsx` the site
  footer (every page but `/docs`, which ends on its own legal line); `legal.tsx` the shell the three legal pages share; `CookieBanner.tsx` the consent
  banner.
- **Per-page SEO** (`src/lib/seo.ts`): `useSeo({ title, description, path })` sets the
  document title, meta description, canonical and Open Graph / Twitter tags on mount.
  The copy is `lib/routes.ts` `ROUTE_SEO`: a title of at most 70 characters, a description of at most 160
  (`test/seo.test.ts`). `index.html` carries the home page's for the dev server.
- **Structured data** (`src/lib/structured-data.ts`): JSON-LD per route, built from the constants the pages
  read and written by `prerender.mjs` between the `ld:start` / `ld:end` markers: the company and the site on
  every page, the software and its GBP offers on `/` and `/pricing`, the questions on `/` only, a breadcrumb
  on each docs page. Never hand-write it in `index.html`.
- **The sitemap** (`public/sitemap.xml`) lists the indexable marketing routes with a `lastmod`; the build
  appends the docs routes. ⚠ `prerender.mjs` FAILS THE BUILD when it and `INDEXABLE_PATHS` differ, so add or
  remove a route's entry in the same change, and set `lastmod` to the day the page's words changed.
- **Language**: British English, declared (`<html lang="en-GB">`, `og:locale en_GB`). The market is the UK first.

Everything is mobile-first; the app itself is desktop-only today (called out on the site),
so the marketing pages are the phone-friendly surface.

## The docs (`/docs`)

The user documentation lives in `src/docs/` (its own chunk: the marketing pages never load it).
**How to write and keep it current: [`src/docs/CONTRIBUTING.md`](src/docs/CONTRIBUTING.md).**
The rule: a user-visible change updates its docs page and `CHANGELOG.md`'s Unreleased in the same
commit; a removed feature removes its docs.

- **One file per page**, `src/docs/pages/<section>/<slug>.tsx` (`meta` + a hook-free body), listed
  in reading order in ONE manifest, `src/docs/manifest.ts`, which also maps the app's sidebar
  destinations, pull request tabs, Settings tabs, Pending / Reports / Bots Monitoring tabs to their
  pages (`APP_COVERAGE`).
- **The layout** (`DocsApp.tsx`, `docs.css`): a left-hand contents list whose sections stay
  collapsed until pressed (the current section opens by itself), a drawer below 961px, search over
  titles and summaries, breadcrumbs, "On this page", previous / next, "Edit this page" and
  "Report a problem". The header shows the current Ensemble version (`apps/backend/package.json`,
  read at build time) and links to the changelog.
- **The changelog** (`/docs/changelog`) is `CHANGELOG.md` at the repository root, parsed at build
  time. The release workflow moves its Unreleased entries under the new version
  (`docs/RELEASE.md` § The changelog), and `deploy-site.yml` rebuilds the site after every release.
- **Pictures are HTML mocks** from `src/docs/kit.tsx` (which re-exports the mock kit below), never
  screenshots.
- **Prerendered**: `prerender.mjs` writes every docs route with its own title and description, and
  adds each to `dist/sitemap.xml`.
- **Tested**: `test/docs.test.ts` (`pnpm --filter @pierre-review/landing test`, run by CI, the
  release and the site deploy).

The docs sections mirror the app:

| Docs section | The app (`apps/frontend/src/…`) |
|---|---|
| Open pull requests, Pending, This Sprint, Timeline, Docs library, Feed, Reports, Bots Monitoring | the sidebar's destinations (`components/shell/nav.ts` `DESTINATIONS`), each area's tabs |
| The pull request view | `components/PrDetail.tsx` `TAB_LABELS` (one page per tab) |
| Settings | `components/settings/settingsTabs.ts` `SETTINGS_TABS` (one page per tab) |
| AI review, Story checks, AI Fix, Implement story, Merging | the AI Review / AI Fix / Ticket tabs, the story view, the merge controls and the conflict resolver |
| Integrations | one page per vendor: GitHub, Claude, Codex, Jira, GitHub Issues, Linear, Notion, Confluence, SonarCloud, Slack, Docker and microsandbox |

## Google Analytics (fill in later)

GA4 is wired but silent until you provide a Measurement ID (`G-XXXXXXXXXX`). Either:

- set `VITE_GA_ID` at build time (e.g. `apps/landing/.env` → `VITE_GA_ID=G-XXXXXXXXXX`), or
- paste it into `GA_MEASUREMENT_ID` in `src/lib/analytics.ts`.

While empty, gtag.js is never loaded and nothing is tracked. Once set, `initAnalytics()`
(called from `App.tsx` on mount, and only with a stored consent grant) loads gtag and `trackPageView()` fires a page_view on every
client-side route change (`App.tsx`).

## Favicons

Generated from the brand mark into `public/` (`favicon-16/32/48.png`,
`apple-touch-icon.png`, `icon-192/512.png`, referenced from `index.html` +
`site.webmanifest`). To regenerate from a new source image with `sips`:

```sh
sips -c 130 130 logo.png --out /tmp/sq.png            # crop to a centred square
for s in 16 32 48 180 192 512; do sips -z $s $s /tmp/sq.png --out public/icon-$s.png; done
# then rename: favicon-16/32/48.png, apple-touch-icon.png (180), icon-192/512.png
```

## Social preview card

`public/og-image.png` (2400x1260) is the hero as a card, not an app screenshot. Its claim is the hero's
and the home title's ("AI code review that knows your tickets and your docs"): change the three together. After a change to
the hero's words or picture, run `node scripts/make-og-image.mjs` (`CHROMIUM_PATH=…` to use a Chrome
other than Playwright's own).

## Screenshots

**The home page shows three real screenshots** ("Inside the app", `components/board/Screens.tsx`):
Open pull requests, a pull request's Ticket tab and its AI Review tab, each as a whole window, wide
(1440x900) and phone (430x720), at 2x: `public/shots/home-{open,ticket,review}[-phone].png`. A team
lead wants to see the product itself before reading how it works; everywhere else the pictures stay
mocks (above), and the docs never show an image (`test/docs.test.ts`).

- **Taken from the demo stack only**, the fictional `acme/*` data, never real GitHub data, and the
  band says so in words. With `pnpm demo` running: `SHOT_SET=home node scripts/capture-shots.mjs`
  (`CHROMIUM_PATH=…` to use a Chrome other than Playwright's own).
- ⚠ **A screenshot goes stale silently.** When one of those three screens changes in the app, run
  the capture again in the same commit and look at all six files.
- The capture hides one thing the demo stack adds (`scripts/lib/demo-browser.mjs`): the PR tab's
  "Not refreshed" note, which shows only because that stack has no GitHub to re-read. Nothing else
  is retouched.
- Captions and alt text live in `Screens.tsx`; a caption must hold for BOTH sizes of its picture.
  The image sizes there are the capture's (`HOME_WIDE`, `HOME_PHONE`): change them together.

### The tour video

**The list's first entry, on screens wider than 960px only**, is "The tour": a short silent video
in the picture's place (`Film` in `Screens.tsx`), `public/media/ensemble-tour.mp4` and its poster
`ensemble-tour-poster.jpg`. It is the landing cut of the intro video in [`video/`](../../video/README.md)
(Remotion), made from real screenshots of the same demo stack. Nothing in it is generated or redrawn.

- **To remake it**: `cd video && pnpm render:landing` writes both files. ⚠ It goes stale as the
  screenshots do: when a screen it shows changes (AI Review, Ticket, AI Fix, Open pull requests),
  run `node video/capture.mjs` and render again in the same commit.
- **Its words are the hero's** (`Hero.tsx` POINTS and facts): change them together (`video/src/Root.tsx`).
- **It never starts unasked under reduced motion or without script**: there it is a plain video with
  the browser's controls. Otherwise it plays muted, ONCE, only while its tab is picked and it is
  on screen, and stops on its last frame (the three facts, held). The caption's button reads Pause,
  Play, then Play again once it has ended. ⚠ It never loops.
- ⚠ **960px and under has no tour** (its text would be too small to read), and the tour's input is
  still the one checked in the HTML. So the CSS hides the tour's tab and figure there and shows
  "Every pull request" while that input is checked (`home.css`, the end of § screens); with script
  the first screen's input is then checked for real. Keep both halves when touching either.
- **A phone fetches nothing of the video** (no poster attribute in the HTML; the poster is a CSS
  background inside the wide media query; `preload="none"`), **and a wide screen fetches no
  screenshot until a tab is picked**: the first screen's picture is in the HTML with its phone source
  only (`picture.only-phone`).
- `apps/site` serves `.mp4` with byte ranges (`static.ts`), which Safari needs to play it.

The other files in `public/shots/` belong to `pnpm shots` (the default set of
`scripts/capture-shots.mjs`, run by `scripts/demo-stack.mjs`): no page uses them; the repository
README embeds three (`pending-board.png`, `pr-detail.png`, `pr-threads.png`: check its captions when
one of them is retaken). The earlier walkthrough clip and its pipeline are gone; the tour video above replaced it.

## Reading the copy

`node scripts/dump-copy.mjs [out.md]` writes every word the site renders — in page
order, with the per-route `<title>` and meta description — to one markdown file, for
proofreading. It reads `apps/landing/dist`, so **build first**; what comes out is what a
reader actually gets rather than a hand transcription that drifts from it.

`scripts/capture-landing.mjs` screenshots the built landing pages at desktop + mobile widths
(into `scripts/.ui-artifacts/landing/`) and reports horizontal-overflow — handy for checking
responsive regressions.

## Commands

`pnpm --filter @pierre-review/landing {dev,build,preview,typecheck,test}` — dev server on `:5174`;
`test` is the docs test.
