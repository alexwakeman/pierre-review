// Demo data seeder — populates a THROWAWAY sqlite DB with a small, fictional
// team's activity (acme/web-app + acme/api + acme/infrastructure) for the
// README / landing-page screenshots. No real GitHub data, no PII. Dates are
// relative to "now": the recent curated PRs (101–116) fill the last ~8 days,
// a MID-RANGE band (120–134) spans 9–29 days ago, and three STALE open PRs
// (140–142) sit 20–28 days back — so the timeline shot at the 30-day preset
// shows a full month of activity with no empty horizontal gaps AND the
// open-PR strip reports a non-zero "stalled" count.
//
// The local account (id 1) is pinned to "Morgan Diaz" so the My Turn triage
// panel resolves: PRs awaiting Morgan's review and two #113 threads Morgan
// opened that someone else replied to. PR #113 also carries review threads (for
// the PR-detail shot) and a finished Claude Review run (for the Claude shot);
// PR #114 (acme/infrastructure) has failing CI plus a seeded AI CI-analysis and
// a succeeded AI Fix run (for the AI Analysis & Fix shot).
//
// The three repos are split across TWO workspaces — "Platform" (the DEFAULT, and
// so what the SPA lands on: acme/api + acme/infrastructure) and "Web"
// (acme/web-app). See the "workspaces" block for why the split falls where it
// does. A third, "Admin" (acme/admin-console, one open PR of Morgan's), is created
// with the tracker seeds: its sprint is a GitHub Projects iteration, and its
// Pending board is empty (the first-landing empty state and review suggestion).
//
// The seeder also applies the platform's own migrations (src/platform/migrations, with
// pro_migrations bookkeeping, so the backend's boot-time run is a no-op) and seeds the platform
// tables: sprint_reports, pro_settings, ai_fixes.
//
// It also seeds ONE stored "Check review" result — an `addressed` verdict on a
// real estate thread, written by hand but hashed by the plugin's own reader, so
// the Haiku-backed feature is filmable on a stack with no API key. See
// scripts/seed-addressed-check.ts; it says so at length.
//
// The demo stack (`pnpm demo`) needs every surface populated, so three siblings run at the end, each through the product's own code:
//   • seed-demo-tracker.ts   a fictional Jira site (acme.atlassian.net) behind Platform: the PR
//                            ticket worker, the sprint read, briefs, themes and critical paths.
//   • seed-demo-agentic.ts   the code behind the main PRs (scripts/lib/demo-diffs.mjs), finished
//                            Claude Reviews, a review chat, Check threads, a CI review, AI Fix and a
//                            plan, ticket reviews, designs, the reference library and a docs check.
//   • seed-demo-platform.ts  settings through the real routes (with their Chronology markers), merge
//                            state, bot themes / Chronology pointers / impact
//                            notes. A model is never called: every answer is written at its seam.
// The current sprint (seed-periods.ts SPRINT_DAYS_IN) is pinned eight days in, so "this sprint so
// far" always has a week of work in it.
//
// Run against a throwaway DB (NEVER the real one):
//   pnpm --filter @pierre-review/backend seed:demo
//   (≡ DATABASE_URL=/tmp/pierre-demo.sqlite DISABLE_SCHEDULER=true tsx scripts/seed-demo.ts)
//
// ONE-COMMAND FLOWS (scripts/demo-stack.mjs, from the repo root) — these wrap
// everything below, gh-free PATH included:
//   pnpm demo    seed + boot the isolated demo stack (:4100/:5273), keep running
//   pnpm shots   seed → Pro shots → restart OSS → free shots → teardown
//
// Manual recipe: to (re)capture the landing screenshots from this data, run an
// ISOLATED stack against the demo DB so your real :4000/:5173 dev server is
// untouched, then drive scripts/capture-shots.mjs. NOTE: start the backend with
// `gh` OFF its PATH so ensureLocalAccount() can't overwrite the seeded "Morgan
// Diaz" identity with your real GitHub user (which empties the My Turn triage).
// Full recipe + the shot list in apps/landing/README.md ("Product screenshots"):
//   1. backend  : (gh off PATH) \
//                 DATABASE_URL=/tmp/pierre-demo.sqlite PORT=4100 DISABLE_SCHEDULER=true \
//                 ANTHROPIC_API_KEY=dummy \
//                 node_modules/.bin/tsx src/index.ts   (from apps/backend)
//   2. frontend : BACKEND_PORT=4100 node_modules/.bin/vite --port 5273  (from apps/frontend)
//   3. capture  : node scripts/capture-shots.mjs       (all shots → apps/landing/public/shots/)
import { existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { config } from '../src/config.js';

if (!config.dbPath || config.dbPath.includes('pierre-review.sqlite')) {
  console.error(
    'Refusing to run: set DATABASE_URL to a throwaway path (not the real DB).',
  );
  process.exit(1);
}
// Delete any stale DB BEFORE importing client.ts (it opens the connection at
// module load, so importing first would leave us deleting an open file).
for (const suffix of ['', '-shm', '-wal']) {
  rmSync(config.dbPath + suffix, { force: true });
}

const { runMigrations } = await import('../src/db/run-migrations.js');
const { closeDb, db, schema } = await import('../src/db/client.js');
const { eq } = await import('drizzle-orm');
const { limnReviewMarker } = await import('@pierre-review/shared');

await runMigrations();

const now = new Date();
const day = (n: number): Date => new Date(now.getTime() - n * 86_400_000);
const min = (n: number): Date => new Date(now.getTime() - n * 60_000);
// A commit SHA for a fictional commit: 40 hex characters, stable per seed string. Real GitHub SHAs
// are hex, and some routes validate that (SonarCloud's `?head=` must match /^[0-9a-f]{7,64}$/).
const hexSha = (seed: string): string => createHash('sha1').update(`acme-demo:${seed}`).digest('hex');

// ---- account (id 1 = "me" = Morgan Diaz) -----------------------------------
const ME = 1; // users.id for Morgan Diaz
await db
  .update(schema.accounts)
  .set({
    githubUserId: 'U_demo_morgan',
    githubLogin: 'morgan-diaz',
    // displayName must be set (and lastLoginAt fresh) so ensureLocalAccount() treats
    // the row as "fresh" and SKIPS the `gh api user` refresh — otherwise a server
    // started against this demo DB overwrites Morgan with the host's real GitHub
    // identity and the My Turn triage (which targets users.id 1 = Morgan) goes empty.
    displayName: 'Morgan Diaz',
    avatarUrl: null,
    isLocal: true,
    lastLoginAt: now,
    // Settings → Features: the demo is an EXISTING install, so every destination shows, and the
    // Timeline (off by default for everyone) is switched on, as a reader who uses it would have.
    featuresExistingInstall: true,
    featureSettings: { timeline: true },
  })
  .where(eq(schema.accounts.id, 1))
  .execute();

// ---- users (global) --------------------------------------------------------
await db
  .insert(schema.users)
  .values([
    { id: 1, githubLogin: 'morgan-diaz', githubNodeId: 'U_morgan', displayName: 'Morgan Diaz', isBot: false },
    { id: 2, githubLogin: 'priya-nair', githubNodeId: 'U_priya', displayName: 'Priya Nair', isBot: false },
    { id: 3, githubLogin: 'lena-fischer', githubNodeId: 'U_lena', displayName: 'Lena Fischer', isBot: false },
    { id: 4, githubLogin: 'tom-becker', githubNodeId: 'U_tom', displayName: 'Tom Becker', isBot: false },
    { id: 5, githubLogin: 'sam-carter', githubNodeId: 'U_sam', displayName: 'Sam Carter', isBot: false },
    { id: 6, githubLogin: 'wei-zhang', githubNodeId: 'U_wei', displayName: 'Wei Zhang', isBot: false },
    { id: 7, githubLogin: 'dependabot', githubNodeId: 'U_dep', displayName: 'dependabot', isBot: true },
    // A third-party AI review bot (login classified by reviewBotKind → vendor 'coderabbit'),
    // so the demo shows "the calm layer above your review bot": the PrDetail bot chip, the
    // feed bot lens + vendor tag, and the Insights bot signal-to-noise card.
    { id: 8, githubLogin: 'coderabbitai', githubNodeId: 'U_coderabbit', displayName: 'CodeRabbit', isBot: true },
    // A SECOND vendor review bot (login classified by reviewBotKind → vendor 'copilot'),
    // githubType 'Bot'. Drives the cross-bot DEDUP demo on #113 (Copilot + CodeRabbit both
    // flag the same lines) and a distinct vendor slice in the Bot-ROI analytics.
    { id: 9, githubLogin: 'copilot-pull-request-reviewer', githubNodeId: 'U_copilot', displayName: 'Copilot', isBot: true, githubType: 'Bot' },
    // An IN-HOUSE review agent posing as a plain User (isBot:false, githubType 'User', NOT a
    // known vendor login). It's detected as 'in_house' by the review-body FINGERPRINT (a
    // "## Summary by Acme CI" banner + a uniform ⚠️/🛠️/🧹 severity taxonomy) and confirmed by
    // a manual classification override — so the demo shows in-house / allowlist detection,
    // not just vendor-login matching.
    { id: 10, githubLogin: 'acme-ci', githubNodeId: 'U_acmeci', displayName: 'Acme CI', isBot: false, githubType: 'User' },
    // The per-poster LIMN BOTS (docs/CLAUDE-REVIEW.md § Limn findings are bots). Sync creates these
    // on first sight of a poster's finding (`ensureLimnBotUser`, the same values); they are named
    // here only so their ids stay fixed for the demo's `bot-detail:<id>` tabs. Their comments are
    // re-attributed by the product's own `reconcileLimnFindingAuthors` below, never by hand.
    { id: 40, githubLogin: 'limn:morgan-diaz', githubNodeId: null, displayName: 'Limn · morgan-diaz', isBot: true, isBotOverridden: true },
    { id: 41, githubLogin: 'limn:priya-nair', githubNodeId: null, displayName: 'Limn · priya-nair', isBot: true, isBotOverridden: true },
  ])
  .execute();

const CODERABBIT = 8;
const COPILOT = 9;
const ACME_CI = 10;

// ---- repos -----------------------------------------------------------------
const WEB = 1;
const API = 2;
const INFRA = 3;
/** acme/admin-console — the Admin workspace's one repo (seeded with This Sprint's GitHub iteration). */
const ADMIN = 9;
await db
  .insert(schema.repos)
  .values([
    // `createdAt` is My Turn's clock, not decoration: an open PR only enters the "New PRs"
    // section when `openedAt >= createdAt`, so backdating it keeps every curated PR inside the
    // window (the newest curated activity is ~14 days old) AND inside the Feed's 14-day one.
    // There is no second visibility axis to set — a repo in a workspace is fully live.
    //
    // ⚠ IT IS ALSO THE PERIOD-COVERAGE CLOCK (db/period-metrics.ts getPeriodCoverage:
    // "tracked" = repos.createdAt <= the period's start). The old day(40) value silently
    // disqualified every completed 14-day period except the two newest — the Reports forecast
    // (which needs 4 coverage-complete periods) refused everywhere. 112 days is chosen to sit
    // strictly between the start of completed period −7 (~110d ago) and period −8 (~123d ago)
    // for ANY seed time-of-day: periods −1…−7 read "3 of 3 repos tracked" while −8 legitimately
    // fails coverage — so the coverage-honesty rendering ("repos onboarded mid-window") also
    // has something real to show.
    // viewerPermission=ADMIN so write-gated UI (approve, AI Fix push controls) renders.
    { id: WEB, accountId: 1, owner: 'acme', name: 'web-app', githubNodeId: 'R_web', defaultBranch: 'main', createdAt: day(112), viewerPermission: 'ADMIN' },
    { id: API, accountId: 1, owner: 'acme', name: 'api', githubNodeId: 'R_api', defaultBranch: 'main', createdAt: day(112), viewerPermission: 'ADMIN' },
    // Its files could not be read for the docs offers (migration 0158): the repo page's status panel
    // and the docs wizard's "From your repositories" say so ("… can't be offered: no access.").
    { id: INFRA, accountId: 1, owner: 'acme', name: 'infrastructure', githubNodeId: 'R_infra', defaultBranch: 'main', createdAt: day(112), viewerPermission: 'ADMIN' },
  ])
  .execute();
await db
  .insert(schema.syncState)
  .values([
    { repoId: WEB, lastFullSyncAt: day(7), lastIncrementalSyncAt: min(8), lastSyncStatus: 'ok' },
    { repoId: API, lastFullSyncAt: day(7), lastIncrementalSyncAt: min(8), lastSyncStatus: 'ok' },
    { repoId: INFRA, lastFullSyncAt: day(7), lastIncrementalSyncAt: min(8), lastSyncStatus: 'ok' },
  ])
  .execute();

// ---- workspaces ------------------------------------------------------------
// A repo belongs to EXACTLY ONE workspace (`workspace_repos`, UNIQUE (account_id, repo_id)), so
// assigning is a MOVE, never an add. The demo ships TWO of them for two reasons: the rail's
// "Compare workspaces" line is gated on `workspaces.length >= 2` and would otherwise be
// unreachable (⇒ a missing landing screenshot), and every workspace-SCOPED surface — Insights,
// flow metrics, Bot ROI, the Detected-reviewers table — only visibly narrows when there is
// something to narrow away from.
//
// THE SPLIT IS CHOSEN SO THE EXISTING SHOTS STAY WHOLE. The SPA lands on the DEFAULT workspace
// (WorkspaceSelector falls back to the `isDefault` row), so the default keeps acme/api +
// acme/infrastructure — every repo a workspace-scoped shot depends on: #113's threads and its
// Claude run (api), #114's failing CI + AI Fix and #116's bot-only review (infrastructure), and
// ALL of the bot activity (CodeRabbit + Copilot on api, Acme CI on infrastructure). acme/web-app
// has no bot footprint whatsoever, so moving it out costs no bot surface at all, while its 42 PRs
// make the second Compare row substantive rather than a zero-filled placeholder. The PR-detail
// shots that live in the other workspace are addressed by id (`?pr=`), which is account-scoped —
// and the per-PR bot panels derive their judgement scope from the PR's OWN repo, not the selected
// workspace, so they render there too.
//
// What a wrong split would cost is PRICE, and it is worth stating because a known vendor login
// stays automated in every workspace off the login seed, so nothing looks broken: move acme/api
// into Web and the ROI panel still lists CodeRabbit and Copilot, now reporting NO PRICE. Money is
// a plain per-workspace column with ONE writer and no fan-out, so it lives only where its row does
// — verified by moving repo 2 across and watching $30/$19 become null.
//
// The default row is RENAMED rather than left as "Default": the default is renameable (it is only
// un-deletable), and "Platform" beside "Web" reads like an org somebody actually set up.
const { ensureDefaultWorkspace, createWorkspace, renameWorkspace, assignReposToWorkspace } =
  await import('../src/db/queries.js');
const PLATFORM_WS = await ensureDefaultWorkspace(1);
await renameWorkspace(PLATFORM_WS, 1, 'Platform');
const WEB_WS = (await createWorkspace(1, 'Web')).id;
// Memberships are written EXPLICITLY rather than left to `ensureRepoMemberships`' lazy repair:
// the repair would put all three in the default on the first request, which is both the wrong
// split and non-deterministic (it depends on which request lands first).
await assignReposToWorkspace(PLATFORM_WS, 1, [API, INFRA]);
await assignReposToWorkspace(WEB_WS, 1, [WEB]);
/** The third workspace, "Admin" — created with its repo in the tracker block below. */
let ADMIN_WS = 0;

// ---- pull requests ---------------------------------------------------------
// id == number for clarity (?pr=<id> opens the PR).
interface PrSeed {
  id: number;
  repoId: number;
  authorId: number;
  title: string;
  state: 'open' | 'merged' | 'closed';
  openedDaysAgo: number;
  closedDaysAgo?: number;
  mergedById?: number;
  ci?: 'success' | 'failure' | 'pending' | 'error';
  mergeable?: 'mergeable' | 'conflicting' | 'unknown';
  mss?: 'clean' | 'dirty' | 'blocked' | 'unstable';
  labels?: { name: string; color: string }[];
  // runId/jobId: a GitHub Actions check (its `url` the job page), so the pane offers re-run and View log.
  checks?: { name: string; state: 'success' | 'failure' | 'pending' | 'neutral' | 'skipped' | 'error' | 'unknown'; url: string | null; runId?: number; jobId?: number }[];
  // Source branch (headRefName). Ticket-key-shaped names (PLAT-292-…, INFRA-231-…)
  // light up the Pro Jira/Linear ticket-link detection in PR detail.
  head?: string;
  // Diff size [additions, deletions, changedFiles] — drives the PR-detail header
  // and the Claude Review router hint. Story PRs pin values consistent with their
  // seeded runs (#113 is small enough to route diff_only); everything else gets a
  // deterministic id-derived fallback so nothing reads "0 files · 0 lines".
  size?: [number, number, number];
  // The branch it targets (default 'main'). A base that is another open PR's head makes a STACK
  // (docs/FRONTEND.md § PR chips) — #150–#152 below.
  base?: string;
  // Store a per-file breakdown matching `size`, so the code-line count (and the "Large" chip) is known.
  withFiles?: string[];
}

const PRS: PrSeed[] = [
  { id: 101, repoId: WEB, authorId: 4, title: 'Fix layout shift on the open-PR strip', state: 'open', openedDaysAgo: 6, ci: 'success', mergeable: 'mergeable', mss: 'clean', labels: [{ name: 'ui', color: '1f6feb' }], checks: [{ name: 'build', state: 'success', url: null }, { name: 'lint', state: 'success', url: null }, { name: 'e2e', state: 'success', url: null }] },
  { id: 102, repoId: WEB, authorId: 1, title: 'Extract the timeline lane packer', state: 'merged', openedDaysAgo: 8, closedDaysAgo: 3, mergedById: 4, labels: [{ name: 'refactor', color: 'a371f7' }] },
  { id: 110, repoId: WEB, authorId: 2, title: 'Persist detail-pane height to localStorage', state: 'merged', openedDaysAgo: 7, closedDaysAgo: 5, mergedById: 1 },
  // FLAKY (docs/MERGE-CI-TRUNK.md § Flaky checks): Morgan's own PR, red on ONE check that passed and
  // then failed on the same head (the CI log rows below) — the Pending board's ci_failing card shows
  // "Flaky" and "Re-run failed jobs"; the PR's Checks row shows "1 flaky". Its checks are GitHub
  // Actions jobs (run ids), so the re-run has a run to ask for.
  { id: 117, repoId: WEB, authorId: 1, title: 'Retry the timeline fetch on a dropped connection', state: 'open', openedDaysAgo: 1, ci: 'failure', mergeable: 'mergeable', mss: 'blocked', size: [38, 6, 2], labels: [{ name: 'ui', color: '1f6feb' }], checks: [{ name: 'build', state: 'success', url: 'https://github.com/acme/web-app/actions/runs/1187330017/job/28712000101', runId: 1_187_330_017, jobId: 28_712_000_101 }, { name: 'lint', state: 'success', url: 'https://github.com/acme/web-app/actions/runs/1187330017/job/28712000102', runId: 1_187_330_017, jobId: 28_712_000_102 }, { name: 'e2e (playwright)', state: 'failure', url: 'https://github.com/acme/web-app/actions/runs/1187330017/job/28712000103', runId: 1_187_330_017, jobId: 28_712_000_103 }] },
  { id: 112, repoId: WEB, authorId: 3, title: 'Keyboard nav for the open-PR strip', state: 'open', openedDaysAgo: 5, ci: 'pending', mergeable: 'mergeable', mss: 'blocked', labels: [{ name: 'a11y', color: '0e8a16' }], checks: [{ name: 'build', state: 'success', url: null }, { name: 'e2e', state: 'pending', url: null }] },
  { id: 103, repoId: WEB, authorId: 7, title: 'Bump vite from 5.4.2 to 5.4.8', state: 'merged', openedDaysAgo: 2, closedDaysAgo: 2, mergedById: 1, labels: [{ name: 'dependencies', color: '0366d6' }] },
  { id: 104, repoId: API, authorId: 6, title: 'Cache changed-file paths per commit', state: 'merged', openedDaysAgo: 6, closedDaysAgo: 4, mergedById: 1, labels: [{ name: 'perf', color: 'd93f0b' }] },
  { id: 105, repoId: API, authorId: 5, title: 'Add review-request webhook handler', state: 'open', openedDaysAgo: 4, ci: 'success', mergeable: 'conflicting', mss: 'dirty', checks: [{ name: 'build', state: 'success', url: null }, { name: 'test', state: 'success', url: null }] },
  { id: 106, repoId: API, authorId: 1, title: 'Backfill mergedBy on historical PRs', state: 'merged', openedDaysAgo: 5, closedDaysAgo: 2, mergedById: 5 },
  { id: 111, repoId: API, authorId: 5, title: 'Stream sync progress over SSE', state: 'open', openedDaysAgo: 5, ci: 'success', mergeable: 'mergeable', mss: 'clean', labels: [{ name: 'enhancement', color: 'a2eeef' }], checks: [{ name: 'build', state: 'success', url: null }, { name: 'test', state: 'success', url: null }, { name: 'typecheck', state: 'success', url: null }] },
  { id: 113, repoId: API, authorId: 2, title: 'Refactor the upsert transaction boundaries', state: 'open', openedDaysAgo: 3, ci: 'success', mergeable: 'mergeable', mss: 'clean', head: 'PLAT-292-upsert-transaction-boundaries', size: [54, 18, 2], labels: [{ name: 'sync', color: 'fbca04' }, { name: 'needs-review', color: 'b60205' }], checks: [{ name: 'build', state: 'success', url: null }, { name: 'test', state: 'success', url: null }, { name: 'typecheck', state: 'success', url: null }] },
  // acme/infrastructure — #114 is the AI-fix story: an open PR with a failing
  // `terraform plan` check (+ a seeded CI analysis and a succeeded AI Fix run when
  // the pro submodule is present).
  { id: 114, repoId: INFRA, authorId: 6, title: 'Terraform: right-size the EKS node-group autoscaling', state: 'open', openedDaysAgo: 2, ci: 'failure', mergeable: 'mergeable', mss: 'blocked', head: 'INFRA-231-eks-autoscaling-limits', size: [21, 9, 1], labels: [{ name: 'terraform', color: '5319e7' }, { name: 'infra', color: '0e8a16' }], checks: [{ name: 'terraform plan', state: 'failure', url: null }, { name: 'tflint', state: 'success', url: null }, { name: 'checkov', state: 'success', url: null }] },
  { id: 115, repoId: INFRA, authorId: 3, title: 'Helm: split ingress values per environment', state: 'merged', openedDaysAgo: 7, closedDaysAgo: 4, mergedById: 1, labels: [{ name: 'helm', color: '1d76db' }] },
  { id: 116, repoId: INFRA, authorId: 5, title: 'Add CloudWatch alarms for queue depth and DLQ age', state: 'open', openedDaysAgo: 4, ci: 'success', mergeable: 'mergeable', mss: 'clean', head: 'INFRA-244-cloudwatch-queue-alarms', labels: [{ name: 'monitoring', color: 'd93f0b' }], checks: [{ name: 'terraform plan', state: 'success', url: null }, { name: 'tflint', state: 'success', url: null }] },
  // Morgan's own PR, waiting on Wei and the platform team for two days — Pending → "Waiting on
  // others" (over the 4h review target, so its Nudge / Ask someone else show). Nobody has said
  // anything on it since, so nothing on it is Morgan's turn.
  { id: 118, repoId: API, authorId: 1, title: 'Retry webhook deliveries with backoff', state: 'open', openedDaysAgo: 3, ci: 'success', mergeable: 'mergeable', mss: 'blocked', head: 'PLAT-301-webhook-retry-backoff', checks: [{ name: 'build', state: 'success', url: null }, { name: 'test', state: 'success', url: null }] },

  // ---- MID-RANGE curated band (ids 120–134) ------------------------------
  // Fills the 9–29-day span so the 30-day board reads as a full month of work
  // with no empty horizontal gaps. Mostly merged, a few closed-unmerged, one
  // dependabot PR (#133). Wired exactly like the entries above: the commit +
  // event loops below pick these up from `prRows` automatically, and their
  // reviews are appended to REVIEWS (ids 8–22). Child-entity ids stay clear of
  // the curated (≤116 / reviews 1–7 / threads 1–5) and history (≥200 / ≥5000)
  // ranges. lastCommitAt for merged PRs = close instant (see prRows mapping).
  // acme/web-app
  { id: 120, repoId: WEB, authorId: 2, title: 'Virtualize the open-PR strip cards', state: 'merged', openedDaysAgo: 12, closedDaysAgo: 10, mergedById: 4, labels: [{ name: 'perf', color: 'd93f0b' }] },
  { id: 121, repoId: WEB, authorId: 3, title: 'Lazy-load the Insights charts', state: 'merged', openedDaysAgo: 16, closedDaysAgo: 14, mergedById: 1 },
  { id: 122, repoId: WEB, authorId: 4, title: 'Add a custom date-range preset', state: 'merged', openedDaysAgo: 22, closedDaysAgo: 20, mergedById: 2, labels: [{ name: 'ui', color: '1f6feb' }] },
  { id: 123, repoId: WEB, authorId: 5, title: 'Improve dark-mode contrast on markers', state: 'closed', openedDaysAgo: 26, closedDaysAgo: 24 },
  { id: 124, repoId: WEB, authorId: 1, title: 'Cache PR detail in IndexedDB', state: 'merged', openedDaysAgo: 28, closedDaysAgo: 26, mergedById: 3, labels: [{ name: 'perf', color: 'd93f0b' }] },
  // acme/api
  { id: 125, repoId: API, authorId: 6, title: 'Add an index on events(repo_id, occurred_at)', state: 'merged', openedDaysAgo: 10, closedDaysAgo: 9, mergedById: 1, labels: [{ name: 'perf', color: 'd93f0b' }] },
  { id: 126, repoId: API, authorId: 5, title: 'Cancel in-flight syncs cleanly', state: 'merged', openedDaysAgo: 14, closedDaysAgo: 12, mergedById: 6 },
  { id: 127, repoId: API, authorId: 2, title: 'Two-phase backfill for new repos', state: 'merged', openedDaysAgo: 19, closedDaysAgo: 17, mergedById: 4, labels: [{ name: 'sync', color: 'fbca04' }] },
  { id: 128, repoId: API, authorId: 4, title: 'Add overlap window to incremental sync', state: 'closed', openedDaysAgo: 23, closedDaysAgo: 21 },
  { id: 129, repoId: API, authorId: 1, title: 'Scope every getter to accountId', state: 'merged', openedDaysAgo: 27, closedDaysAgo: 25, mergedById: 5, labels: [{ name: 'security', color: 'b60205' }] },
  // acme/infrastructure
  { id: 130, repoId: INFRA, authorId: 3, title: 'Pin the K8s node AMI and roll the node groups', state: 'merged', openedDaysAgo: 11, closedDaysAgo: 9, mergedById: 6, labels: [{ name: 'infra', color: '0e8a16' }] },
  { id: 131, repoId: INFRA, authorId: 6, title: 'Terraform: move state locking to DynamoDB', state: 'merged', openedDaysAgo: 15, closedDaysAgo: 13, mergedById: 3, labels: [{ name: 'terraform', color: '5319e7' }] },
  { id: 132, repoId: INFRA, authorId: 5, title: 'Add Grafana dashboards for API latency', state: 'merged', openedDaysAgo: 21, closedDaysAgo: 19, mergedById: 1, labels: [{ name: 'monitoring', color: 'd93f0b' }] },
  { id: 133, repoId: INFRA, authorId: 7, title: 'Bump aws-sdk from 3.540.0 to 3.556.0', state: 'merged', openedDaysAgo: 24, closedDaysAgo: 23, mergedById: 1, labels: [{ name: 'dependencies', color: '0366d6' }] },
  { id: 134, repoId: INFRA, authorId: 3, title: 'Enable VPC flow logs for the private subnets', state: 'closed', openedDaysAgo: 29, closedDaysAgo: 27 },

  // ---- STALE open PRs (ids 140–142, one per repo) ------------------------
  // Opened 20–28d ago, still open, last commit far in the past (the prRows
  // mapping sets lastCommitAt = openedDaysAgo − 3 for open PRs → 17–25d ago,
  // well past config.stallThresholdDays = 3). Each carries ≥1 untouched /
  // replied_unresolved thread (STALE_THREADS below) so isStalled() trips. NO
  // review request from Morgan, CI green, no conflicts, non-Morgan author → the
  // triage cascade lands on reasonTag 'stalled' (OpenPrsStrip "N stalled" > 0).
  { id: 140, repoId: WEB, authorId: 4, title: 'Rework the timeline clustering thresholds', state: 'open', openedDaysAgo: 20, ci: 'success', mergeable: 'mergeable', mss: 'clean', labels: [{ name: 'ui', color: '1f6feb' }], checks: [{ name: 'build', state: 'success', url: null }, { name: 'e2e', state: 'success', url: null }] },
  { id: 141, repoId: API, authorId: 5, title: 'Migrate the sync scheduler to a job queue', state: 'open', openedDaysAgo: 25, ci: 'success', mergeable: 'mergeable', mss: 'clean', labels: [{ name: 'sync', color: 'fbca04' }], checks: [{ name: 'build', state: 'success', url: null }, { name: 'test', state: 'success', url: null }] },
  // ---- PR CHIPS (docs/FRONTEND.md § PR chips) ---------------------------------
  // A 3-PR STACK on acme/api: #151 targets #150's branch, #152 targets #151's. Only #150 can merge
  // (into main); #151 and #152 read "Lands after #150" / "#151" and show no Merge.
  { id: 150, repoId: API, authorId: 2, title: 'Sync cursors: add the cursor table', state: 'open', openedDaysAgo: 3, ci: 'success', mergeable: 'mergeable', mss: 'clean', head: 'sync-cursors-1-table', size: [88, 4, 3], checks: [{ name: 'build', state: 'success', url: null }, { name: 'test', state: 'success', url: null }] },
  { id: 151, repoId: API, authorId: 2, title: 'Sync cursors: write a cursor after each page', state: 'open', openedDaysAgo: 3, ci: 'success', mergeable: 'mergeable', mss: 'clean', head: 'sync-cursors-2-writer', base: 'sync-cursors-1-table', size: [142, 31, 4], checks: [{ name: 'build', state: 'success', url: null }, { name: 'test', state: 'success', url: null }] },
  { id: 152, repoId: API, authorId: 2, title: 'Sync cursors: resume a walk from its cursor', state: 'open', openedDaysAgo: 2, ci: 'pending', mergeable: 'mergeable', mss: 'blocked', head: 'sync-cursors-3-resume', base: 'sync-cursors-2-writer', size: [97, 22, 3], checks: [{ name: 'build', state: 'success', url: null }, { name: 'test', state: 'pending', url: null }] },
  // A LARGE PR on acme/web-app: 1,630 code lines, over the default limit of 1,500.
  { id: 153, repoId: WEB, authorId: 3, title: 'Rewrite the filter bar as one state machine', state: 'open', openedDaysAgo: 4, ci: 'success', mergeable: 'mergeable', mss: 'blocked', head: 'filter-bar-state-machine', size: [1240, 390, 8], withFiles: ['src/components/FilterBar.tsx', 'src/store/filters.ts', 'src/store/filterMachine.ts', 'src/hooks/useUrlState.ts', 'src/components/FilterChips.tsx', 'src/components/RepoPicker.tsx', 'src/lib/filterUrl.ts', 'test/filterMachine.test.ts'], checks: [{ name: 'build', state: 'success', url: null }, { name: 'e2e', state: 'success', url: null }] },
  { id: 142, repoId: INFRA, authorId: 6, title: 'Terraform: migrate remote state to S3 + DynamoDB', state: 'open', openedDaysAgo: 28, ci: 'success', mergeable: 'mergeable', mss: 'clean', head: 'INFRA-260-remote-state-migration', labels: [{ name: 'terraform', color: '5319e7' }], checks: [{ name: 'terraform plan', state: 'success', url: null }, { name: 'tflint', state: 'success', url: null }] },
];

// ⚠ THE CURRENT REPORTING WEEK ALWAYS HOLDS A MERGE. Chronology → Over time reads the Platform
// workspace's weeks (Monday 00:00 in its zone, set by seed-demo-platform.ts) and its last marker
// ("acme/api joined", the seed's own moment) says "N merged so far · Not counted until the week ends"
// Whole-day dating (`day(n)`) leaves that week empty
// early in the week (#106, the newest measured merge, lands 2 days back: Sunday, seen from a Monday),
// and the popover then reads "Nothing merged that week". So when #106's usual moment falls before the
// week began, it lands inside the week instead: at max(week start + 5 min, now − 2 h), never after
// now. From Wednesday on (and later on Tuesday) nothing moves.
const { localWeeksEndingAt } = await import('../src/db/working-hours.js');
const PLATFORM_FLOW_TZ = 'Europe/London'; // seed-demo-platform.ts's flow-settings timeZone
const reportingWeekStart = localWeeksEndingAt(now.getTime(), PLATFORM_FLOW_TZ, 1)[0]!.startMs;
const IN_WEEK_MERGE_PR = 106;
const inWeekMergeAt = (usual: Date): Date =>
  usual.getTime() >= reportingWeekStart
    ? usual
    : new Date(Math.min(now.getTime(), Math.max(reportingWeekStart + 5 * 60_000, now.getTime() - 2 * 3_600_000)));

const prRows = PRS.map((p) => {
  const opened = day(p.openedDaysAgo);
  const usualClose = p.closedDaysAgo != null ? day(p.closedDaysAgo) : null;
  const closed = usualClose != null && p.id === IN_WEEK_MERGE_PR ? inWeekMergeAt(usualClose) : usualClose;
  const lastCommit = p.state === 'merged' ? closed : day(Math.max(1, p.openedDaysAgo - 3));
  const [additions, deletions, changedFiles] = p.size ?? [
    20 + ((p.id * 37) % 220),
    4 + ((p.id * 13) % 60),
    1 + ((p.id * 7) % 9),
  ];
  return {
    additions,
    deletions,
    changedFiles,
    id: p.id,
    githubNodeId: `PR_${p.id}`,
    accountId: 1,
    repoId: p.repoId,
    number: p.id,
    title: p.title,
    body: `Demo PR — ${p.title}.`,
    authorId: p.authorId,
    mergedById: p.state === 'merged' ? (p.mergedById ?? p.authorId) : null,
    baseRefName: p.base ?? 'main',
    headRefName: p.head ?? null,
    // Seeded PRs are never forks (a fork's branch is never a stack's parent).
    isCrossRepository: false,
    // Split evenly across the named files (the last takes the remainder), so the stored breakdown
    // sums to the size columns.
    files:
      p.withFiles != null
        ? p.withFiles.map((path, i, all) => {
            const share = (n: number): number =>
              i === all.length - 1 ? n - Math.floor(n / all.length) * (all.length - 1) : Math.floor(n / all.length);
            return { path, additions: share(additions), deletions: share(deletions) };
          })
        : null,
    state: p.state,
    isDraft: false,
    openedAt: opened,
    firstReviewAt: p.state === 'open' ? day(Math.max(1, p.openedDaysAgo - 1)) : closed,
    lastCommitAt: lastCommit,
    mergedAt: p.state === 'merged' ? closed : null,
    closedAt: p.state === 'merged' ? closed : null,
    updatedAt: lastCommit ?? opened,
    headSha: hexSha(`${p.id}head`),
    // A merged PR passed CI to land — default it to green (unless the seed pins a status).
    // Drives the Flow-metrics "Merge CI success %" tile, which counts merged-in-sprint PRs
    // by ciStatus; without this the recent merges (which set no `ci`) read as 0% success.
    ciStatus: p.ci ?? (p.state === 'merged' ? 'success' : null),
    mergeable: p.mergeable ?? null,
    mergeStateStatus: p.mss ?? null,
    labels: p.labels ?? null,
    // runId/jobId are only set for real GitHub Actions checks (parsed from the
    // detailsUrl during sync); most of the demo's synthetic checks aren't loggable.
    checkRuns: p.checks
      ? p.checks.map((c) => ({ ...c, runId: c.runId ?? null, jobId: c.jobId ?? null }))
      : null,
  };
});
await db.insert(schema.pullRequests).values(prRows).execute();

// ---- review requests (drive "awaiting your review") ------------------------
await db
  .insert(schema.reviewRequests)
  .values([
    { prId: 111, userId: ME }, // Sam's PR — awaiting Morgan
    { prId: 111, userId: 6 }, //  also Wei → "also requested 1"
    { prId: 112, userId: ME }, // Lena's PR — awaiting Morgan
    { prId: 112, userId: 4 }, //  also Tom → "also requested 1"
    { prId: 113, teamName: 'platform' }, // a team request, shown in detail
    { prId: 116, userId: ME }, // Sam's infra PR — awaiting Morgan
    { prId: 118, userId: 6 }, // Morgan's own PR — waiting on Wei ("Waiting on others")
    { prId: 118, teamName: 'platform' }, //  and on the platform team
  ])
  .execute();
// The request history behind #118's wait (db/review-waits.ts dates a wait from the newest request
// event naming that reviewer): Wei two days ago, the team a little before.
await db
  .insert(schema.reviewRequestEvents)
  .values([
    { prId: 118, githubNodeId: 'RRE_118_wei', kind: 'requested', occurredAt: day(2), reviewerKind: 'user', reviewerUserId: 6, requesterUserId: ME },
    { prId: 118, githubNodeId: 'RRE_118_platform', kind: 'requested', occurredAt: day(2.5), reviewerKind: 'team', teamSlug: 'platform', requesterUserId: ME },
  ])
  .execute();

// ---- review threads + comments on #113 -------------------------------------
interface ThreadSeed {
  id: number;
  path: string;
  line: number;
  resolved: boolean;
  derived: 'resolved' | 'likely_addressed' | 'replied_unresolved' | 'untouched';
  opener: number;
  createdDaysAgo: number;
  comments: { author: number; body: string; daysAgo: number }[];
}

// daysAgo values are fractional so the files sort the way the shot wants:
// upsert.ts (the threads Morgan opened, surfaced in My Turn) newest → first.
const THREADS: ThreadSeed[] = [
  {
    id: 1, path: 'src/sync/upsert.ts', line: 88, resolved: false, derived: 'replied_unresolved', opener: ME, createdDaysAgo: 1.6,
    comments: [
      { author: ME, body: 'Can we batch these inserts? We do one INSERT per row inside the loop.', daysAgo: 1.6 },
      { author: 2, body: 'Batched in the latest push — now a single multi-row upsert.', daysAgo: 0.7 },
    ],
  },
  {
    id: 2, path: 'src/sync/upsert.ts', line: 142, resolved: false, derived: 'replied_unresolved', opener: ME, createdDaysAgo: 1.7,
    comments: [
      { author: ME, body: 'Should this run inside the same transaction as the PR upsert?', daysAgo: 1.7 },
      { author: 2, body: 'Good catch — moved it under runTransaction.', daysAgo: 0.6 },
    ],
  },
  {
    id: 4, path: 'src/db/queries.ts', line: 210, resolved: false, derived: 'untouched', opener: 5, createdDaysAgo: 2.4,
    comments: [
      { author: 5, body: 'Is the EXISTS subquery indexed? Could be slow on large event tables.', daysAgo: 2.4 },
    ],
  },
  {
    id: 5, path: 'src/db/queries.ts', line: 224, resolved: false, derived: 'likely_addressed', opener: 6, createdDaysAgo: 2.5,
    comments: [
      { author: 6, body: 'Consider batching these per-PR lookups into one query.', daysAgo: 2.5 },
    ],
  },
  {
    id: 3, path: 'src/sync/scheduler.ts', line: 40, resolved: true, derived: 'resolved', opener: 3, createdDaysAgo: 2.6,
    comments: [
      { author: 3, body: 'nit: pull this 5-minute interval into a named constant.', daysAgo: 2.6 },
      { author: 2, body: 'Done — extracted SYNC_INTERVAL_MS.', daysAgo: 2.1 },
    ],
  },
  // CodeRabbit (a third-party AI review bot) left 6 inline comments on this PR — the exact
  // firehose Pierre triages. Mix of states so the demo shows the chip ("CodeRabbit · 6 · 3
  // unresolved"), the acted-on rate (50%), and the bulk-resolve of the 2 likely-addressed.
  {
    id: 6, path: 'src/db/queries.ts', line: 318, resolved: false, derived: 'untouched', opener: CODERABBIT, createdDaysAgo: 2.3,
    comments: [
      { author: CODERABBIT, body: '_⚠️ Potential issue_ — `botUserIds()` runs a full-table scan on every feed request. Consider caching the id set or gating it behind `excludeBots`.', daysAgo: 2.3 },
    ],
  },
  {
    id: 7, path: 'src/sync/upsert.ts', line: 91, resolved: false, derived: 'untouched', opener: CODERABBIT, createdDaysAgo: 2.3,
    comments: [
      { author: CODERABBIT, body: '_🛠️ Refactor suggestion_ — the `case when` for `is_bot` duplicates the override logic already in `setUserBot`. Extract a shared helper to avoid drift.', daysAgo: 2.3 },
    ],
  },
  {
    id: 8, path: 'src/db/queries.ts', line: 341, resolved: false, derived: 'replied_unresolved', opener: CODERABBIT, createdDaysAgo: 2.3,
    comments: [
      { author: CODERABBIT, body: '_🧹 Nitpick_ — `emptyCounts()` allocates a new object per PR in the loop; hoist a frozen zero-count and clone only when writing.', daysAgo: 2.3 },
      { author: ME, body: 'Micro-opt — leaving as-is for readability; the loop is bounded by open PRs.', daysAgo: 1.9 },
    ],
  },
  {
    id: 9, path: 'src/sync/derive-thread-state.ts', line: 52, resolved: false, derived: 'likely_addressed', opener: CODERABBIT, createdDaysAgo: 2.4,
    comments: [
      { author: CODERABBIT, body: '_⚠️ Potential issue_ — a renamed file will read as `untouched` because the commit-file match is path-exact. Worth a comment noting the known false-negative.', daysAgo: 2.4 },
    ],
  },
  {
    id: 10, path: 'src/sync/upsert.ts', line: 60, resolved: false, derived: 'likely_addressed', opener: CODERABBIT, createdDaysAgo: 2.4,
    comments: [
      { author: CODERABBIT, body: '_🛠️ Refactor suggestion_ — prefer `onConflictDoUpdate` here over the read-modify-write; it removes a round-trip and the race window.', daysAgo: 2.4 },
    ],
  },
  {
    id: 11, path: 'src/db/schema.sqlite.ts', line: 127, resolved: true, derived: 'resolved', opener: CODERABBIT, createdDaysAgo: 2.5,
    comments: [
      { author: CODERABBIT, body: '_🧹 Nitpick_ — `is_bot_overridden` has no index but is filtered in the upsert. Negligible at this scale; flagging for completeness.', daysAgo: 2.5 },
      { author: 2, body: 'Acknowledged — not worth an index here.', daysAgo: 2.2 },
    ],
  },
  // Copilot (a SECOND vendor review bot) left its own inline comments on #113 — the exact
  // cross-bot overlap Pierre triages. TWO of them land on the SAME (path,line) as a
  // CodeRabbit thread → the WS4 dedup rollup "2 bots flagged this line":
  //   • thread 20 @ src/db/queries.ts:318 == CodeRabbit thread 6 (both "potential issue") →
  //     a CONSENSUS cluster.
  //   • thread 21 @ src/sync/upsert.ts:60 == CodeRabbit thread 10 (refactor vs nitpick) →
  //     a CONFLICT cluster (the bots disagree on severity).
  // The other two are standalone, with a mix of derivedState so Copilot's acted-on rate
  // differs from CodeRabbit's in the Bot-ROI panel.
  {
    id: 20, path: 'src/db/queries.ts', line: 318, resolved: false, derived: 'likely_addressed', opener: COPILOT, createdDaysAgo: 2.2,
    comments: [
      { author: COPILOT, body: '**Potential issue** — `botUserIds()` scans the whole users table on every feed request. Consider caching the id set or gating it behind `excludeBots`.', daysAgo: 2.2 },
    ],
  },
  {
    id: 21, path: 'src/sync/upsert.ts', line: 60, resolved: false, derived: 'untouched', opener: COPILOT, createdDaysAgo: 2.2,
    comments: [
      { author: COPILOT, body: '🧹 Nitpick — this cast is redundant; the value is already typed as `BotId` at this point.', daysAgo: 2.2 },
    ],
  },
  {
    id: 22, path: 'src/api/routes/timeline.ts', line: 44, resolved: false, derived: 'replied_unresolved', opener: COPILOT, createdDaysAgo: 2.1,
    comments: [
      { author: COPILOT, body: '**Suggestion** — the `from`/`to` bounds are parsed twice; hoist the parse above the query builder.', daysAgo: 2.1 },
      { author: ME, body: 'Fair — will fold that in with the next pass.', daysAgo: 1.8 },
    ],
  },
  {
    id: 23, path: 'src/db/queries.ts', line: 12, resolved: true, derived: 'resolved', opener: COPILOT, createdDaysAgo: 2.3,
    comments: [
      { author: COPILOT, body: '🛠️ Refactor — this import block can be collapsed now that `sql` is unused.', daysAgo: 2.3 },
      { author: 2, body: 'Done — dropped the dead import.', daysAgo: 2.0 },
    ],
  },
];

await db
  .insert(schema.reviewThreads)
  .values(
    THREADS.map((t) => ({
      id: t.id,
      githubNodeId: `RT_${t.id}`,
      prId: 113,
      path: t.path,
      line: t.line,
      isResolved: t.resolved,
      isOutdated: false,
      derivedState: t.derived,
      originalCommenterId: t.opener,
      createdAt: day(t.createdDaysAgo),
    })),
  )
  .execute();

let commentId = 1;
const reviewCommentRows = THREADS.flatMap((t) =>
  t.comments.map((c) => {
    const body = c.body;
    return {
      id: commentId,
      githubNodeId: `RC_${commentId++}`,
      threadId: t.id,
      prId: 113,
      authorId: c.author,
      body,
      excerpt: body.length > 160 ? `${body.slice(0, 159)}…` : body,
      diffHunk: `@@ -${t.line},3 +${t.line},4 @@`,
      databaseId: `${1_000_000 + t.id * 10 + 0}`,
      createdAt: day(c.daysAgo),
    };
  }),
);
await db.insert(schema.reviewComments).values(reviewCommentRows).execute();

// ---- stale-PR review threads (ids 300+) ------------------------------------
// Each stale open PR (140–142) needs ≥1 untouched / replied_unresolved thread
// so buildThreadCounts → isStalled() fires. Dedicated id band (threads 300+,
// comments 300+) clear of the curated (1–5 / 1–10) and history (≥5000) ranges.
// Comments (and thread creation) are dated to each PR's early life (≥17d ago),
// so there is no recent activity — the PR reads as genuinely stale.
interface StaleThreadSeed {
  id: number;
  prId: number;
  path: string;
  line: number;
  derived: 'untouched' | 'replied_unresolved';
  opener: number;
  createdDaysAgo: number;
  comments: { author: number; body: string; daysAgo: number }[];
}
const STALE_THREADS: StaleThreadSeed[] = [
  {
    id: 300, prId: 140, path: 'src/components/Timeline/clustering.ts', line: 64, derived: 'untouched', opener: 2, createdDaysAgo: 18,
    comments: [{ author: 2, body: 'These thresholds feel arbitrary — can we derive them from the visible span?', daysAgo: 18 }],
  },
  {
    id: 301, prId: 140, path: 'src/components/Timeline/clustering.ts', line: 128, derived: 'replied_unresolved', opener: 3, createdDaysAgo: 18.2,
    comments: [
      { author: 3, body: 'Does this still cluster correctly at the 90-day preset?', daysAgo: 18.2 },
      { author: 4, body: 'Need to double-check that case before this is ready.', daysAgo: 17.5 },
    ],
  },
  {
    id: 302, prId: 141, path: 'src/sync/scheduler.ts', line: 52, derived: 'untouched', opener: 1, createdDaysAgo: 23,
    comments: [{ author: 1, body: 'How does the job queue handle a worker dying mid-sync? Needs a retry story.', daysAgo: 23 }],
  },
  {
    id: 303, prId: 142, path: 'terraform/backend.tf', line: 12, derived: 'untouched', opener: 3, createdDaysAgo: 26,
    comments: [{ author: 3, body: 'We should migrate the existing state before flipping the backend, or applies will fail.', daysAgo: 26 }],
  },
];
await db
  .insert(schema.reviewThreads)
  .values(
    STALE_THREADS.map((t) => ({
      id: t.id,
      githubNodeId: `RT_${t.id}`,
      prId: t.prId,
      path: t.path,
      line: t.line,
      isResolved: false,
      isOutdated: false,
      derivedState: t.derived,
      originalCommenterId: t.opener,
      createdAt: day(t.createdDaysAgo),
    })),
  )
  .execute();

let staleCommentId = 300;
const staleCommentRows = STALE_THREADS.flatMap((t) =>
  t.comments.map((c) => ({
    id: staleCommentId,
    githubNodeId: `RC_${staleCommentId++}`,
    threadId: t.id,
    prId: t.prId,
    authorId: c.author,
    body: c.body,
    excerpt: c.body.length > 160 ? `${c.body.slice(0, 159)}…` : c.body,
    diffHunk: `@@ -${t.line},3 +${t.line},4 @@`,
    databaseId: `${1_200_000 + t.id * 10}`,
    createdAt: day(c.daysAgo),
  })),
);
await db.insert(schema.reviewComments).values(staleCommentRows).execute();

// ---- cross-PR bot-triage threads (ids 30+) ---------------------------------
// Two automated-reviewer surfaces that live on OTHER PRs than #113:
//   • Acme CI (in-house, id 10) left 3 inline notes on #116 (acme/infrastructure) whose
//     bodies carry a uniform ⚠️/🛠️/🧹 severity taxonomy → the review-body FINGERPRINT
//     classifies it 'in_house'. Combined with its approval (REVIEWS #25, no human review)
//     #116 becomes the "only a bot reviewed this" example.
//   • CodeRabbit left one OLD (>7d) likely_addressed thread on the stale #141 (acme/api) →
//     an auto-resolve CANDIDATE for the seeded 'auto_resolve' mute rule (7-day age gate).
// Own id band (threads 30+, comments 400+) clear of the #113 (1–23), stale (300+) and
// history (≥5000) ranges. Each row carries repoId so the review_comment events below
// attribute to the right repo/PR (the #113 loop hardcodes prId 113).
interface BotThreadSeed {
  id: number; prId: number; repoId: number; path: string; line: number; resolved: boolean;
  derived: 'resolved' | 'likely_addressed' | 'replied_unresolved' | 'untouched';
  opener: number; createdDaysAgo: number;
  comments: { author: number; body: string; daysAgo: number }[];
}
const BOT_THREADS: BotThreadSeed[] = [
  {
    id: 30, prId: 116, repoId: INFRA, path: 'terraform/eks/node-groups.tf', line: 22, resolved: false, derived: 'likely_addressed', opener: ACME_CI, createdDaysAgo: 3.2,
    comments: [{ author: ACME_CI, body: '⚠️ Potential issue — `min_size` (6) exceeds `max_size` (4); Terraform rejects the inverted range before it can plan.', daysAgo: 3.2 }],
  },
  {
    id: 31, prId: 116, repoId: INFRA, path: 'terraform/eks/node-groups.tf', line: 40, resolved: false, derived: 'untouched', opener: ACME_CI, createdDaysAgo: 3.2,
    comments: [{ author: ACME_CI, body: '🛠️ Refactor — extract the repeated `scaling_config` block into a shared module so the bounds live in one place.', daysAgo: 3.2 }],
  },
  {
    id: 32, prId: 116, repoId: INFRA, path: 'modules/monitoring/alarms.tf', line: 15, resolved: false, derived: 'replied_unresolved', opener: ACME_CI, createdDaysAgo: 3.3,
    comments: [
      { author: ACME_CI, body: '🧹 Nitpick — align the alarm-threshold constants for readability.', daysAgo: 3.3 },
      { author: 5, body: 'Will tidy in a follow-up.', daysAgo: 2.9 },
    ],
  },
  {
    id: 40, prId: 141, repoId: API, path: 'src/sync/scheduler.ts', line: 120, resolved: false, derived: 'likely_addressed', opener: CODERABBIT, createdDaysAgo: 22,
    comments: [{ author: CODERABBIT, body: '_🛠️ Refactor suggestion_ — the retry backoff duplicates the sync-loop helper; extract a shared `withBackoff` wrapper.', daysAgo: 22 }],
  },
];
await db
  .insert(schema.reviewThreads)
  .values(
    BOT_THREADS.map((t) => ({
      id: t.id,
      githubNodeId: `RT_${t.id}`,
      prId: t.prId,
      path: t.path,
      line: t.line,
      isResolved: t.resolved,
      isOutdated: false,
      derivedState: t.derived,
      originalCommenterId: t.opener,
      createdAt: day(t.createdDaysAgo),
    })),
  )
  .execute();
let botCommentId = 400;
const botCommentRows = BOT_THREADS.flatMap((t) =>
  t.comments.map((c) => ({
    id: botCommentId,
    githubNodeId: `RC_${botCommentId++}`,
    threadId: t.id,
    prId: t.prId,
    repoId: t.repoId,
    authorId: c.author,
    body: c.body,
    excerpt: c.body.length > 160 ? `${c.body.slice(0, 159)}…` : c.body,
    diffHunk: `@@ -${t.line},3 +${t.line},4 @@`,
    databaseId: `${1_300_000 + t.id * 10}`,
    createdAt: day(c.daysAgo),
  })),
);
await db
  .insert(schema.reviewComments)
  .values(botCommentRows.map(({ repoId: _repoId, ...rest }) => rest))
  .execute();

// ---- reviews (approvers + review markers) ----------------------------------
// Claude's #113 review summary — extracted so the SAME string is both the read-only
// claudeReviews.summary AND the userBody Morgan posted (→ provenance 'ai_verbatim').
const CLAUDE_113_SUMMARY =
  'The transaction refactor is mostly solid. Two issues worth addressing before merge: the per-row inserts in `upsert.ts` should be batched, and a follow-up write escapes the transaction so a mid-run crash can half-persist a PR. The rest are nits and a question about indexing.';
interface ReviewSeed { id: number; prId: number; author: number; state: 'approved' | 'changes_requested' | 'commented'; daysAgo: number; body?: string; databaseId?: string }
// Priya's posted Limn review of #114: 3h ago, after Morgan's own run (5h ago).
const PRIYA_114_DAYS = 3 / 24;
const REVIEWS: ReviewSeed[] = [
  { id: 1, prId: 102, author: 4, state: 'approved', daysAgo: 3, body: 'LGTM — clean extraction.' },
  { id: 2, prId: 104, author: 1, state: 'approved', daysAgo: 4, body: 'Nice, the cache is a big win.' },
  { id: 3, prId: 106, author: 5, state: 'approved', daysAgo: 2, body: 'Approved.' },
  { id: 4, prId: 113, author: 5, state: 'commented', daysAgo: 1, body: 'A few questions inline.' },
  { id: 5, prId: 111, author: 6, state: 'commented', daysAgo: 2, body: 'Left some notes.' },
  { id: 6, prId: 115, author: 1, state: 'approved', daysAgo: 4.2, body: 'Per-env values layout is much cleaner — nice.' },
  { id: 7, prId: 114, author: 4, state: 'commented', daysAgo: 1.2, body: 'The min_size bump looks unintentional — see the failing plan diff.' },
  // MID-RANGE band reviews (ids 8–22): an approving review just before each
  // merge, and a commented / changes_requested review on the closed-unmerged
  // ones. daysAgo sits between each PR's open and close so review_submitted
  // events (emitted from REVIEWS below) land inside the PR's lifetime.
  { id: 8, prId: 120, author: 4, state: 'approved', daysAgo: 10.5, body: 'Nice — the strip is smooth now even with hundreds of PRs.' },
  { id: 9, prId: 121, author: 1, state: 'approved', daysAgo: 14.5, body: 'Charts only load when the panel opens now. LGTM.' },
  { id: 10, prId: 122, author: 2, state: 'approved', daysAgo: 20.5, body: 'Custom range works well.' },
  { id: 11, prId: 123, author: 4, state: 'commented', daysAgo: 25, body: 'Superseded by the theme-token work — closing.' },
  { id: 12, prId: 124, author: 3, state: 'approved', daysAgo: 26.5, body: 'IndexedDB cache is a solid win for detail loads.' },
  { id: 13, prId: 125, author: 1, state: 'approved', daysAgo: 9.5, body: 'Index makes the feed query much snappier.' },
  { id: 14, prId: 126, author: 6, state: 'approved', daysAgo: 12.5, body: 'Cancellation is clean now.' },
  { id: 15, prId: 127, author: 4, state: 'approved', daysAgo: 17.5, body: 'Two-phase backfill fills the board fast — great.' },
  { id: 16, prId: 128, author: 1, state: 'changes_requested', daysAgo: 22.5, body: 'The overlap window double-counts events near the boundary — let’s revisit.' },
  { id: 17, prId: 129, author: 5, state: 'approved', daysAgo: 25.5, body: 'Every getter is account-scoped now. Approved.' },
  { id: 18, prId: 130, author: 6, state: 'approved', daysAgo: 9.5, body: 'AMI pin + rolling update looks right.' },
  { id: 19, prId: 131, author: 3, state: 'approved', daysAgo: 13.5, body: 'DynamoDB state locking is the right call.' },
  { id: 20, prId: 132, author: 1, state: 'approved', daysAgo: 19.5, body: 'Dashboards are useful. Merging.' },
  { id: 21, prId: 133, author: 1, state: 'approved', daysAgo: 23.5, body: 'Routine SDK bump, CI green.' },
  { id: 22, prId: 134, author: 5, state: 'commented', daysAgo: 28, body: 'Flow logs got folded into the VPC module rewrite — closing this one.' },
  // CodeRabbit's top-level review on #113 (it posts a COMMENTED review + inline threads) —
  // gives the feed a "CodeRabbit reviewed" row with the vendor tag.
  { id: 23, prId: 113, author: CODERABBIT, state: 'commented', daysAgo: 2.3, body: '**CodeRabbit summary** — 6 comments across 4 files. 2 potential issues, 2 refactor suggestions, 2 nitpicks. See the inline threads.' },
  // Copilot's top-level review on #113 (COMMENTED; pairs with its inline dedup threads 20–23).
  { id: 24, prId: 113, author: COPILOT, state: 'commented', daysAgo: 2.2, body: '**Copilot review** — a few suggestions inline on the query and upsert paths.' },
  // Acme CI's review on #116 — an APPROVAL carrying a fingerprintable in-house banner
  // (🤖 "generated by an AI review agent"). It is #116's ONLY review (no human), which
  // drives the "only a bot reviewed this" governance card + the ChecksTab caution.
  { id: 25, prId: 116, author: ACME_CI, state: 'approved', daysAgo: 3.1, body: [
    '## Summary by Acme CI',
    '',
    '🤖 Automated review · generated by an AI review agent.',
    '',
    'Scanned 2 files · 3 findings (1 potential issue, 1 refactor, 1 nitpick). See the inline comments.',
  ].join('\n') },
  // Morgan POSTED Pierre's Claude review on #113 VERBATIM — its databaseId matches
  // claudeReviews(id 1).postedReviewId, so getReviewerProvenanceForPr resolves this review
  // to "Pierre · Claude · verbatim" on the ChecksTab Reviewers list (userBody===summary).
  { id: 26, prId: 113, author: ME, state: 'commented', daysAgo: 0.012, databaseId: 'PRR_demo113', body: CLAUDE_113_SUMMARY },
  // TEAMMATES' POSTED LIMN REVIEWS (docs/CLAUDE-REVIEW.md § Teammates' reviews). Each body ends in the
  // hidden summary marker; their finding comments are in the Limn findings block below, and the
  // product's own import (`importTeammateReviews`) turns each into a read-only review in AI Review.
  //  • #114: Priya's Limn posted an auto review of Wei's change (metadata marker, REQUEST_CHANGES),
  //    AFTER Morgan's own run (5h ago, seed-demo-agentic.ts), so hers is the newest and LEADS the one
  //    merged review (team-view.ts). Two of her points are Morgan's too ("You and Priya"), two are hers
  //    alone (one with no severity), and one she resolved (it must not show).
  { id: 27, prId: 114, author: 2, state: 'changes_requested', daysAgo: PRIYA_114_DAYS, databaseId: 'PRR_demo114priya', body: [
    'The node group cannot scale as written: `max_size` is below `min_size`, so `terraform plan` fails. The new variable is also never read.',
    '',
    limnReviewMarker('demo114p', { headSha: hexSha('114head'), run: 'auto', pair: false, runs: [{ provider: 'claude', model: 'claude-opus-5-6', effort: 'medium' }], verdict: 'REQUEST_CHANGES', limnVersion: '0.1.173' }),
  ].join('\n') },
  //  • #111: Sam's Limn reviewed his OWN pull request at its first commit (an author may only
  //    comment). Morgan's later review follows up on it (seed-demo-agentic.ts, teammate-anchor.ts).
  { id: 28, prId: 111, author: 5, state: 'commented', daysAgo: 3.5, databaseId: 'PRR_demo111sam', body: [
    'The stream works, but every page of a large backfill sends a frame, and nothing tells the browser when the sync ends.',
    '',
    limnReviewMarker('demo111s', { headSha: hexSha('111c1'), run: 'manual', pair: false, runs: [{ provider: 'claude', model: 'claude-opus-5-6', effort: 'medium' }], verdict: 'COMMENT', limnVersion: '0.1.171' }),
  ].join('\n') },
  //  • #141: Lena posted with an OLD Limn — the bare legacy marker, no metadata: no model label,
  //    and the head is inferred from the commits.
  { id: 29, prId: 141, author: 3, state: 'commented', daysAgo: 9, databaseId: 'PRR_demo141lena', body: [
    'The queue moves the scheduler’s retries into the job table, which is the right place. Check that a job left running by a crash is picked up again after a restart.',
    '',
    '<!-- pierre:claude-review v=1 -->',
  ].join('\n') },
];
await db
  .insert(schema.reviews)
  .values(
    REVIEWS.map((r) => ({
      id: r.id,
      githubNodeId: `RV_${r.id}`,
      prId: r.prId,
      authorId: r.author,
      state: r.state,
      body: r.body ?? null,
      databaseId: r.databaseId ?? `${2_000_000 + r.id}`,
      submittedAt: day(r.daysAgo),
    })),
  )
  .execute();

// ---- PR (issue-level) comments ---------------------------------------------
await db
  .insert(schema.prComments)
  .values([
    { id: 1, githubNodeId: 'PC_1', prId: 113, authorId: 4, body: 'Left a couple of thoughts on the transaction boundaries — otherwise looks great.', databaseId: '3000001', createdAt: day(1) },
    { id: 2, githubNodeId: 'PC_2', prId: 105, authorId: 1, body: 'Heads up: this conflicts with main after #106 landed.', databaseId: '3000002', createdAt: day(1) },
    { id: 3, githubNodeId: 'PC_3', prId: 114, authorId: 1, body: '`terraform plan` is red on the staging workspace — looks like the autoscaling bounds got inverted in the last push.', databaseId: '3000003', createdAt: day(0.9) },
  ])
  .execute();

// ---- commits ---------------------------------------------------------------
let commitDbId = 1;
const commitRows: { id: number; sha: string; prId: number; authorId: number; committerId: number; message: string; committedAt: Date }[] = [];
for (const p of prRows) {
  const first = p.openedAt;
  const second = p.lastCommitAt ?? p.openedAt;
  commitRows.push({ id: commitDbId++, sha: second.getTime() !== first.getTime() ? hexSha(`${p.id}c1`) : p.headSha, prId: p.id, authorId: p.authorId!, committerId: p.authorId!, message: `${p.title}`, committedAt: first });
  if (second.getTime() !== first.getTime()) {
    commitRows.push({ id: commitDbId++, sha: p.headSha, prId: p.id, authorId: p.authorId!, committerId: p.authorId!, message: `Address review feedback`, committedAt: second });
  }
}
await db.insert(schema.commits).values(commitRows).execute();

// ---- events (the timeline feed) --------------------------------------------
let evId = 1;
const events: {
  id: number; accountId: number; repoId: number; actorId: number | null; prId: number | null;
  type: 'pr_opened' | 'pr_merged' | 'pr_closed' | 'review_submitted' | 'review_comment' | 'pr_comment' | 'commit_pushed';
  occurredAt: Date; refTable: string | null; refId: number | null; dedupeKey: string;
}[] = [];
const ev = (
  repoId: number, actorId: number | null, prId: number | null, type: typeof events[number]['type'],
  occurredAt: Date, refTable: string | null = null, refId: number | null = null,
): void => {
  const id = evId++;
  events.push({ id, accountId: 1, repoId, actorId, prId, type, occurredAt, refTable, refId, dedupeKey: `${type}:${prId}:${id}` });
};

for (const p of prRows) {
  ev(p.repoId, p.authorId, p.id, 'pr_opened', p.openedAt);
  if (p.state === 'merged' && p.mergedAt) ev(p.repoId, p.mergedById ?? p.authorId, p.id, 'pr_merged', p.mergedAt);
}
for (const c of commitRows) {
  const pr = prRows.find((p) => p.id === c.prId)!;
  ev(pr.repoId, c.authorId, c.prId, 'commit_pushed', c.committedAt, 'commits', c.id);
}
for (const r of REVIEWS) {
  const pr = prRows.find((p) => p.id === r.prId)!;
  ev(pr.repoId, r.author, r.prId, 'review_submitted', day(r.daysAgo), 'reviews', r.id);
}
for (const rc of reviewCommentRows) {
  ev(API, rc.authorId, 113, 'review_comment', rc.createdAt, 'review_threads', rc.threadId);
}
for (const rc of staleCommentRows) {
  const pr = prRows.find((p) => p.id === rc.prId)!;
  ev(pr.repoId, rc.authorId, rc.prId, 'review_comment', rc.createdAt, 'review_threads', rc.threadId);
}
for (const rc of botCommentRows) {
  ev(rc.repoId, rc.authorId, rc.prId, 'review_comment', rc.createdAt, 'review_threads', rc.threadId);
}
ev(API, 4, 113, 'pr_comment', day(1), 'pr_comments', 1);
ev(API, 1, 105, 'pr_comment', day(1), 'pr_comments', 2);
ev(INFRA, 1, 114, 'pr_comment', day(0.9), 'pr_comments', 3);

// ---- Limn findings posted by two people (threads 60+, comments 460+, pr_comment 60) ----------
// Limn posts AI Review findings under the reader's own account. A finding comment (the finding
// marker + a severity or reminder lead) is a BOT comment: one bot per poster, "Limn · morgan-diaz"
// and "Limn · priya-nair", beside CodeRabbit and Copilot in Bots Monitoring. Stored here exactly as
// sync first sees them — under the PERSON — and moved to the bot by the product's own reconcile
// (end of this block), which also writes their severity badges from the lead line.
{
  const { findingCommentBody, prLevelFindingBody, FINDING_COMMENT_MARKER } = await import('../src/review/post-review.js');
  const LIMN_THREADS: Array<{
    id: number; prId: number; path: string; line: number; poster: number; daysAgo: number; body: string; resolved?: boolean;
  }> = [
    { id: 60, prId: 105, path: 'src/api/routes/webhooks.ts', line: 41, poster: ME, daysAgo: 1.6,
      body: findingCommentBody({ severity: 'warning', body: 'The signature check compares strings with `===`, so its timing leaks how many bytes matched. Use `crypto.timingSafeEqual` on the two buffers.', editedBody: null, suggestion: null }) },
    { id: 61, prId: 105, path: 'src/api/routes/webhooks.ts', line: 77, poster: ME, daysAgo: 1.6,
      body: findingCommentBody({ severity: 'nit', body: '`evt` reads better as `event` here; the handler below already uses the long name.', editedBody: null, suggestion: null }) },
    { id: 62, prId: 111, path: 'src/api/routes/sync-activity.ts', line: 23, poster: 2, daysAgo: 2.4,
      body: findingCommentBody({ severity: 'question', body: 'Does the stream close when the client disconnects? Nothing here listens for `close` on the reply socket.', editedBody: null, suggestion: null }) },
    { id: 63, prId: 111, path: 'src/api/routes/sync-activity.ts', line: 58, poster: 2, daysAgo: 0.8,
      body: [
        `**Reminder:** first raised on ${day(2.4).getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][day(2.4).getUTCMonth()]} ${day(2.4).getUTCFullYear()}.`,
        'Each progress frame is written without a back-pressure check, so a slow client buffers the whole sync in memory.',
        FINDING_COMMENT_MARKER,
      ].join('\n\n') },
    // Priya's posted review of #114 (REVIEWS #27): inline findings (thread roots). The first line is
    // the title the import reads, so Morgan's twin of it ("max_size is below min_size") matches.
    { id: 64, prId: 114, path: 'terraform/eks/node-groups.tf', line: 20, poster: 2, daysAgo: PRIYA_114_DAYS,
      body: findingCommentBody({ severity: 'warning', body: '`max_size` is below `min_size`.\n\n`max_size` (4) is below `min_size` (6). EKS rejects the scaling config, which is the error the plan reports. INFRA-231 asks for 2 to 8.', editedBody: null, suggestion: null }) },
    // Sam's posted review of his own #111 at its first commit (REVIEWS #28): an inline warning.
    { id: 65, prId: 111, path: 'src/api/routes/sync-activity.ts', line: 56, poster: 5, daysAgo: 3.5,
      body: findingCommentBody({ severity: 'warning', body: 'Nothing unsubscribes when the browser closes the stream, so every closed tab keeps its listener and heartbeat. Listen for `close` on the reply socket.', editedBody: null, suggestion: null }) },
    // Priya's #114 again (appended, so the comment ids above keep their numbers). Hers alone, still open.
    { id: 66, prId: 114, path: 'terraform/eks/node-groups.tf', line: 21, poster: 2, daysAgo: PRIYA_114_DAYS,
      body: findingCommentBody({ severity: 'warning', body: '`desired_size` is reset on every apply.\n\nThe autoscaler changes the node count, and the next `terraform apply` puts it back to 4. Add `ignore_changes = [scaling_config[0].desired_size]` to a `lifecycle` block.', editedBody: null, suggestion: null }) },
    // Hers alone, posted with no severity lead (read as "no severity").
    { id: 67, prId: 114, path: 'terraform/eks/node-groups.tf', line: 25, poster: 2, daysAgo: PRIYA_114_DAYS,
      body: ['The `workload` label does not keep other pods off this group.', 'Add a matching taint, or the sync workers share their nodes with everything else.', FINDING_COMMENT_MARKER].join('\n\n') },
    // Hers, RESOLVED on GitHub since: it is not in the merged review.
    { id: 68, prId: 114, path: 'terraform/eks/variables.tf', line: 35, poster: 2, daysAgo: PRIYA_114_DAYS, resolved: true,
      body: findingCommentBody({ severity: 'nit', body: 'Say "nodes" in the description.\n\n"Upper bound for the worker node group autoscaler" does not say what is counted.', editedBody: null, suggestion: null }) },
  ];
  await db
    .insert(schema.reviewThreads)
    .values(
      LIMN_THREADS.map((t) => ({
        id: t.id, githubNodeId: `RT_${t.id}`, prId: t.prId, path: t.path, line: t.line,
        isResolved: t.resolved === true, isOutdated: false, derivedState: t.resolved === true ? ('resolved' as const) : ('untouched' as const),
        originalCommenterId: t.poster, createdAt: day(t.daysAgo),
      })),
    )
    .execute();
  const limnCommentRows = LIMN_THREADS.map((t, i) => ({
    id: 460 + i, githubNodeId: `RC_limn_${t.id}`, threadId: t.id, prId: t.prId, authorId: t.poster,
    body: t.body, excerpt: t.body.length > 160 ? `${t.body.slice(0, 159)}…` : t.body,
    diffHunk: `@@ -${t.line},3 +${t.line},4 @@`, databaseId: `${1_350_000 + t.id}`, createdAt: day(t.daysAgo),
  }));
  await db.insert(schema.reviewComments).values(limnCommentRows).execute();
  // A PR-level finding: its file is outside #111's diff, so Priya's review posted it as a comment.
  const prLevelBody = prLevelFindingBody(
    { severity: 'blocker', path: 'src/sync/scheduler.ts', line: 12, body: 'The scheduler starts a second tick while the first still runs, so two walks can write the same PR at once.', editedBody: null, suggestion: null },
    { outsideDiffNote: true },
  );
  await db
    .insert(schema.prComments)
    .values({ id: 60, githubNodeId: 'PC_limn_60', prId: 111, authorId: 2, body: prLevelBody, databaseId: '3000060', createdAt: day(2.4) })
    .execute();
  // The PR-level blockers of the two teammates' posted reviews (REVIEWS #27 and #28), a few seconds
  // after each summary, as GitHub stamps them.
  const teammatePrLevel = [
    { id: 61, prId: 114, poster: 2, daysAgo: PRIYA_114_DAYS - 5 / 86_400,
      body: prLevelFindingBody({ severity: 'blocker', path: 'terraform/eks/variables.tf', line: 33, body: '`worker_max_nodes` is not used.\n\nIt is declared, but `node-groups.tf` still hard-codes the bound, so changing the variable does nothing.', editedBody: null, suggestion: null }) },
    { id: 62, prId: 111, poster: 5, daysAgo: 3.5 - 5 / 86_400,
      body: prLevelFindingBody({ severity: 'blocker', path: 'src/sync/sync-manager.ts', line: 210, body: 'Nothing sends a last frame when the sync ends, so the progress bar stays at its last value. Send a `done` event after the walk.', editedBody: null, suggestion: null }) },
  ];
  await db
    .insert(schema.prComments)
    .values(teammatePrLevel.map((c) => ({ id: c.id, githubNodeId: `PC_limn_${c.id}`, prId: c.prId, authorId: c.poster, body: c.body, databaseId: `${3_000_000 + c.id}`, createdAt: day(c.daysAgo) })))
    .execute();
  for (const c of teammatePrLevel) {
    const pr = prRows.find((p) => p.id === c.prId)!;
    events.push({ id: evId++, accountId: 1, repoId: pr.repoId, actorId: c.poster, prId: c.prId, type: 'pr_comment', occurredAt: day(c.daysAgo), refTable: 'pr_comments', refId: c.id, dedupeKey: `pr_comment:PC_limn_${c.id}` });
  }
  // Events keyed as sync keys them (`<type>:<node id>`), so the reconcile moves their actor too.
  for (const rc of limnCommentRows) {
    events.push({ id: evId++, accountId: 1, repoId: prRows.find((p) => p.id === rc.prId)!.repoId, actorId: rc.authorId, prId: rc.prId, type: 'review_comment', occurredAt: rc.createdAt, refTable: 'review_threads', refId: rc.threadId, dedupeKey: `review_comment:${rc.githubNodeId}` });
  }
  events.push({ id: evId++, accountId: 1, repoId: API, actorId: 2, prId: 111, type: 'pr_comment', occurredAt: day(2.4), refTable: 'pr_comments', refId: 60, dedupeKey: 'pr_comment:PC_limn_60' });
}
await db.insert(schema.events).values(events).execute();
{
  const { reconcileLimnFindingAuthors } = await import('../src/db/limn-bots.js');
  const r = await reconcileLimnFindingAuthors(1);
  console.log(`  limn findings: ${JSON.stringify(r)}`);
}

// ---- what Morgan has opened before (pr_views) — the sidebar's BLUE dot -----
// acme/api's status panel then reads both colours: red (#111 waits for Morgan's review, #105 has
// merge conflicts) and blue (new since Morgan last opened #113 — Tom's comment and the review
// thread replies — and #111 — Sam's follow-up commit). #105 was opened after everything on it, and
// Morgan's own comment there would not count anyway, so it adds nothing.
await db
  .insert(schema.prViews)
  .values([
    { prId: 113, lastViewedSha: null, lastViewedAt: day(2.5) },
    { prId: 111, lastViewedSha: null, lastViewedAt: day(4.5) },
    { prId: 105, lastViewedSha: null, lastViewedAt: day(0.5) },
  ])
  .execute();

// ---- Claude Review run + findings on #113 ----------------------------------
await db
  .insert(schema.claudeReviews)
  .values({
    id: 1,
    accountId: 1,
    prId: 113,
    headSha: hexSha('113head'),
    status: 'succeeded',
    model: 'claude-sonnet-5-6',
    scope: 'diff_only',
    summary: CLAUDE_113_SUMMARY,
    verdict: 'COMMENT',
    // Morgan POSTED this run to GitHub, keeping Claude's summary VERBATIM (userBody ===
    // summary) → provenance 'ai_verbatim'. postedReviewId matches REVIEWS #26's databaseId,
    // so getReviewerProvenanceForPr joins them and lights up the ChecksTab badge.
    userBody: CLAUDE_113_SUMMARY,
    userVerdict: 'COMMENT',
    postedReviewId: 'PRR_demo113',
    postedAt: min(17),
    costUsd: 0.0842,
    inputTokens: 48213,
    outputTokens: 3104,
    numTurns: 6,
    excludedFiles: ['pnpm-lock.yaml'],
    createdAt: min(20),
    finishedAt: min(18),
  })
  .execute();

await db
  .insert(schema.claudeReviewFindings)
  .values([
    { id: 1, reviewId: 1, path: 'src/sync/upsert.ts', line: 88, side: 'RIGHT', severity: 'warning', title: 'Batch the per-row inserts', body: 'Each row triggers its own `INSERT` inside the loop, so a PR touching many files becomes N round-trips. Collapse into a single multi-row upsert.', diffHunk: '@@ -84,6 +84,9 @@ async function persistRows(rows) {\n   for (const row of rows) {\n+    await tx.insert(table).values(row)\n+      .onConflictDoUpdate({ target: table.nodeId, set: row })\n+      .execute();\n   }', anchored: true, included: true },
    { id: 2, reviewId: 1, path: 'src/sync/upsert.ts', line: 142, side: 'RIGHT', severity: 'blocker', title: 'Follow-up write escapes the transaction', body: '`saveReviewState()` runs *after* `runTransaction` returns, so a crash between the two leaves the PR persisted without its reviews. Move it inside the `tx` callback.', diffHunk: '@@ -138,7 +138,7 @@ await runTransaction(async (tx) => {\n   await persistPr(tx, pr);\n });\n-await saveReviewState(pr);\n+// should be inside the tx above', suggestion: 'await runTransaction(async (tx) => {\n  await persistPr(tx, pr);\n  await saveReviewState(tx, pr);\n});', anchored: true, included: true },
    { id: 3, reviewId: 1, path: 'src/db/queries.ts', line: 210, side: 'RIGHT', severity: 'nit', title: 'Name the magic interval', body: 'The literal `5 * 60 * 1000` appears here and in `scheduler.ts`. Extract a shared `SYNC_INTERVAL_MS` constant.', anchored: true, included: false },
    { id: 4, reviewId: 1, path: 'src/db/queries.ts', line: 224, side: 'RIGHT', severity: 'question', title: 'Is the correlated EXISTS indexed?', body: 'On large `events` tables this `EXISTS` could scan. Is `events(pr_id, actor_id)` covered by an index?', anchored: true, included: false },
    { id: 5, reviewId: 1, path: 'README.md', line: null, side: 'RIGHT', severity: 'praise', title: 'Good fixture coverage', body: 'Nice fixture-based tests for the new transaction path — they make the behaviour change easy to verify.', anchored: false, included: false },
  ])
  .execute();

// ---- teammates' posted Limn reviews → read-only reviews in AI Review (what a walk of the PR does) ----
// After the explicit claude_reviews id 1 above: the import's rows take the next ids.
{
  const { importTeammateReviews } = await import('../src/db/teammate-reviews-import.js');
  for (const prId of [114, 111, 141]) {
    console.log(`  teammate reviews #${prId}: ${JSON.stringify(await importTeammateReviews(1, prId))}`);
  }
}

// ---- bot-triage: the bot object ----
// A BOT IS A PER-WORKSPACE OBJECT — ONE row per (account, workspace, actor) in
// `workspace_reviewers`, carrying the judgement, the vendor identity AND the price together. The
// two-table split (`repo_reviewers` for the judgement, `account_reviewers` for identity + cost)
// is GONE: it existed only because those facts lived at different grains, and with one workspace
// as the only scope they key on the identical three columns. So the demo now shows CodeRabbit
// ONCE per workspace, not once per repo.
//
// ⚠ THE TWO PROVENANCE FLAGS STAY INDEPENDENT INSIDE THE ROW, and the demo data is what makes
// that visible: Acme CI carries `identity_source: 'manual'` (a human named it "In-house AI") next
// to `source: 'behavioral'` (detection still owns the automated/role verdict). A classification
// pass must refresh the second and leave the first alone; a shared `set:` object would clobber the
// human's name on the next sync.
//
// The two vendor rows are exactly what `classifyReviewer` itself would persist for a known vendor
// login (source 'vendor_login', NOT 'manual'), so auto-detection is unaffected.
//
// Acme CI deliberately carries NO price — the in-house agent has no vendor bill, and it keeps the
// "no cost set" state on screen next to two priced rows. Money is integer CENTS in both dialects
// (the wire unit is dollars).
//
// All three rows land in the PLATFORM workspace and nowhere else, because that is exactly what
// detection itself would produce: every bot footprint in this fixture is in acme/api or
// acme/infrastructure, and acme/web-app (the Web workspace) has none. Seeding a row where the
// actor has never reviewed would fabricate a judgement — and, since price is per workspace with no
// fan-out writer, a second price for a subscription nobody bought.
const demoWorkspaceId = PLATFORM_WS;

await db
  .insert(schema.workspaceReviewers)
  .values([
    {
      accountId: 1,
      workspaceId: demoWorkspaceId,
      authorUserId: ACME_CI,
      automated: true,
      role: 'review',
      confidence: 'high',
      source: 'behavioral',
      reasonsJson: ['behaves like an automated reviewer (regular, high-volume, off-hours)'],
      kind: 'in_house',
      label: 'In-house AI',
      identitySource: 'manual',
      monthlyCents: null,
      updatedAt: now,
    },
    {
      accountId: 1,
      workspaceId: demoWorkspaceId,
      authorUserId: CODERABBIT,
      automated: true,
      role: 'review',
      confidence: 'high',
      source: 'vendor_login',
      reasonsJson: ['login "coderabbitai" is a known CodeRabbit review bot'],
      kind: 'coderabbit',
      label: 'CodeRabbit',
      identitySource: 'auto',
      monthlyCents: 3000, // $30/month
      updatedAt: now,
    },
    {
      accountId: 1,
      workspaceId: demoWorkspaceId,
      authorUserId: COPILOT,
      automated: true,
      role: 'review',
      confidence: 'high',
      source: 'vendor_login',
      reasonsJson: ['login "copilot-pull-request-reviewer" is a known Copilot review bot'],
      kind: 'copilot',
      label: 'Copilot',
      identitySource: 'auto',
      monthlyCents: 1900, // $19/month
      updatedAt: now,
    },
  ])
  .execute();

// ===========================================================================
// HISTORICAL ACTIVITY (weeks 3–14) — populates the Insights/analytics charts
// (getRepoAnalytics, window = 84 days / 12 weeks) AND the completed 14-day
// periods behind Insights → Reports (see the COHORTS note). NONE of this touches
// the curated board: every PR below is MERGED/CLOSED with both openedAt AND its
// close instant strictly OLDER than 16 days ago, so the default 14-day timeline
// and the hero screenshots are unaffected. All ids are in a high, non-colliding
// range (PRs ≥ 200; reviews/threads/comments/commits/events ≥ 5000).
//
// Determinism: a fixed-seed mulberry32 PRNG (NO Math.random) so re-running the
// seeder produces byte-identical screenshots.
// ===========================================================================

// --- seeded PRNG (xmur3 seed → mulberry32) ---------------------------------
function xmur3(str: string): () => number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  };
}
function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seedFn = xmur3('pierre-review-demo-history-v1');
const rng = mulberry32(seedFn());
const rand = (): number => rng();
const randInt = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));
const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!;
// Right-skewed weighted choice over [value, weight] pairs.
const weighted = <T>(pairs: readonly (readonly [T, number])[]): T => {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [v, w] of pairs) {
    r -= w;
    if (r <= 0) return v;
  }
  return pairs[pairs.length - 1]![0];
};
const HOUR = 3_600_000;
const DAY_MS = 86_400_000;

// --- distributions ---------------------------------------------------------
// LOC size buckets, right-skewed: mostly S/M, some L, few XL, few XS. We pick a
// bucket, then a (additions, deletions, changedFiles) inside it.
type SizeBucket = 'XS' | 'S' | 'M' | 'L' | 'XL';
const SIZE_WEIGHTS: readonly (readonly [SizeBucket, number])[] = [
  ['XS', 6],
  ['S', 34],
  ['M', 38],
  ['L', 16],
  ['XL', 6],
];
const sizeFor = (b: SizeBucket): { additions: number; deletions: number; changedFiles: number } => {
  // loc = additions + deletions, kept inside the bucket's [lo, hi).
  const ranges: Record<SizeBucket, [number, number, number, number]> = {
    // [locLo, locHi, filesLo, filesHi]
    XS: [2, 9, 1, 2],
    S: [12, 49, 1, 5],
    M: [60, 199, 2, 12],
    L: [220, 499, 5, 22],
    XL: [520, 1400, 14, 60],
  };
  const [lo, hi, fLo, fHi] = ranges[b];
  const loc = randInt(lo, hi);
  // Skew toward additions but keep some deletions.
  const delFrac = 0.15 + rand() * 0.45;
  const deletions = Math.max(0, Math.min(loc - 1, Math.round(loc * delFrac)));
  const additions = loc - deletions;
  return { additions, deletions, changedFiles: randInt(fLo, fHi) };
};

// First-review latency buckets (hours), spread so the latency dist + cycle-time
// breakdown + TTFR trend all populate. ~15% never reviewed (handled below).
const LATENCY_WEIGHTS: readonly (readonly [[number, number], number])[] = [
  [[0.2, 1], 10], // <1h
  [[1, 4], 22], // 1–4h
  [[4, 24], 30], // 4–24h
  [[24, 72], 24], // 1–3d
  [[72, 200], 14], // >3d
];

const reviewTitlesByRepo: Record<number, readonly string[]> = {
  [WEB]: [
    'Memoize the timeline lane packer',
    'Fix focus-mode scroll jitter on rebuild',
    'Debounce the repo-search picker',
    'Persist per-row collapse to localStorage',
    'Virtualize the open-PR strip',
    'Tidy the zebra-tint repo ranking',
    'Add keyboard shortcuts to the detail pane',
    'Cache PR detail in IndexedDB',
    'Show maintainer shield in PR context',
    'Cluster event markers at coarse zoom',
    'Improve dark-mode contrast on markers',
    'Handle empty timeline gracefully',
    'Reduce forced reflows in the sync modal',
    'Flatten the thread-list grouping',
    'Wire the Now action to recenter',
    'Trim the focus popover to one PR',
    'Fix off-by-one in lane assignment',
    'Add a custom date-range preset',
    'Round avatar fallbacks consistently',
    'Lazy-load the Insights charts',
  ],
  [API]: [
    'Batch per-row upserts in the sync loop',
    'Add an index on events(repo_id, occurred_at)',
    'Tighten the maintainer-merge inference',
    'Backfill baseRefName on old PRs',
    'Cancel in-flight syncs cleanly',
    'Add overlap window to incremental sync',
    'Cache commit changed-files permanently',
    'Hydrate detail on demand under lean mode',
    'Dedupe events on a composite key',
    'Skip idle accounts in the periodic sync',
    'Two-phase backfill for new repos',
    'Stream sync progress over SSE',
    'Guard against octokit query var clash',
    'Make body columns nullable for lean storage',
    'Add a health endpoint',
    'Fix rate-limit backoff jitter',
    'Scope every getter to accountId',
    'Persist diff size on the PR row',
    'Compute triage fields on read',
    'Add the substantive-review event filter',
  ],
  [INFRA]: [
    'Terraform: extract a reusable VPC module',
    'Pin the K8s node AMI and roll the node groups',
    'Helm: bump ingress-nginx and tidy the values',
    'Split the CI pipeline into build and deploy stages',
    'Add PagerDuty routing for high-severity alerts',
    'Tighten IAM roles for the deploy runner',
    'S3 lifecycle rules for stale build artifacts',
    'Autoscale the worker pool on queue depth',
    'Rotate the RDS credentials via secrets manager',
    'Terraform: move state locking to DynamoDB',
    'Add Grafana dashboards for API latency',
    'Cache Docker layers in the CI pipeline',
    'K8s: set resource requests on the sync jobs',
    'Alert on certificate expiry 30 days out',
    'Migrate cron jobs to EventBridge schedules',
    'Add a canary deploy step to the release workflow',
    'Terraform: tag every resource with cost-center',
    'Enable VPC flow logs for the private subnets',
    'Right-size the staging RDS instance',
    'Add OIDC auth for the GitHub Actions deploys',
  ],
};

interface HistPr {
  id: number;
  repoId: number;
  authorId: number;
  title: string;
  state: 'merged' | 'closed';
  openedAt: Date;
  closeAt: Date; // mergedAt or closedAt
  firstReviewAt: Date | null;
  lastCommitAt: Date;
  mergedById: number | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  longLived: boolean;
}

const HUMAN_AUTHORS = [1, 2, 3, 4, 5, 6] as const; // exclude dependabot from "normal" weighting
const REVIEWERS = [1, 2, 3, 4, 5, 6] as const;

// Place commit/review/event timestamps on a realistic work-hours pattern:
// busier Tue–Thu, 9–18 UTC, lighter weekends/nights. We nudge a base instant
// toward a "work moment" within a day or two of it.
const WORKDAY_WEIGHTS: readonly (readonly [number, number])[] = [
  [0, 2], // Sun
  [1, 7], // Mon
  [2, 10], // Tue
  [3, 11], // Wed
  [4, 9], // Thu
  [5, 6], // Fri
  [6, 2], // Sat
];
const WORKHOUR_WEIGHTS: readonly (readonly [number, number])[] = [
  [9, 8],
  [10, 12],
  [11, 11],
  [12, 7],
  [13, 9],
  [14, 12],
  [15, 11],
  [16, 9],
  [17, 6],
  [18, 4],
  [8, 3],
  [19, 2],
  [20, 1],
  [22, 1],
];
// Snap a Date to a nearby work-hours moment, staying within [floor, base].
const workMoment = (base: Date, floor: Date): Date => {
  const targetDow = weighted(WORKDAY_WEIGHTS);
  const targetHour = weighted(WORKHOUR_WEIGHTS);
  // Walk back up to 3 days from `base` to land on the chosen weekday.
  const b = new Date(base.getTime());
  for (let i = 0; i < 4; i++) {
    if (b.getUTCDay() === targetDow) break;
    b.setUTCDate(b.getUTCDate() - 1);
  }
  b.setUTCHours(targetHour, randInt(0, 59), randInt(0, 59), 0);
  let ms = b.getTime();
  if (ms > base.getTime()) {
    // Overshot: step back a whole day and re-snap the hour into the work band so
    // the fallback doesn't inherit `base`'s (uniform-random) clock hour.
    b.setUTCDate(b.getUTCDate() - 1);
    b.setUTCHours(weighted(WORKHOUR_WEIGHTS), randInt(0, 59), randInt(0, 59), 0);
    ms = b.getTime();
  }
  if (ms > base.getTime()) ms = base.getTime() - randInt(1, 6) * HOUR;
  if (ms < floor.getTime()) ms = floor.getTime() + randInt(1, 4) * HOUR;
  return new Date(ms);
};

// --- generate the historical PRs across weeks 3–12 (16d → 84d ago) ---------
const histPrs: HistPr[] = [];
let histPrId = 200;
const titleCursor: Record<number, number> = { [WEB]: 0, [API]: 0, [INFRA]: 0 };

// 12 weekly cohorts ending at ~16d ago and reaching back to ~100d ago. A gentle
// upward trend (older weeks slightly quieter) reads well on the throughput chart.
// Two cohorts more than the 84-day analytics window needs, ON PURPOSE: the Insights
// "Reports" tab compares completed 14-day periods (ending 11d ago, cadence from the
// seeded pro_settings), and its forecast wants a series of non-empty periods behind
// the newest completed one. 100 days of opens populates periods −1…−6 solidly and
// leaves −7 legitimately THIN (a couple of PRs → low-sample flags) — the honesty
// rendering the feature ships is worth demoing, not seeding away.
const COHORTS = 12;
for (let w = 0; w < COHORTS; w++) {
  // w=0 is the OLDEST cohort (~week 12), w=COHORTS-1 the most recent (~week 3).
  const weekEndDaysAgo = 16 + w * 7; // newest cohort opens ~16–23d ago (>16d close, see below)
  const weekStartDaysAgo = weekEndDaysAgo + 7;
  // Opened per week ramps from ~5 (oldest) to ~8 (most recent).
  const opensThisWeek = 5 + Math.round((w / (COHORTS - 1)) * 3) + (rand() < 0.4 ? 1 : 0);
  for (let k = 0; k < opensThisWeek; k++) {
    // Weighted three-way split across the repos (web-heavy, infra lightest).
    const repoId = weighted([
      [WEB, 45],
      [API, 35],
      [INFRA, 20],
    ] as const);
    // ~12% dependabot PRs (bots), else a weighted human author.
    const isDep = rand() < 0.12;
    const authorId = isDep ? 7 : pick(HUMAN_AUTHORS);

    // openedAt somewhere inside this cohort's week.
    const openedDaysAgo = weekStartDaysAgo - rand() * 7;
    const openedAt = day(openedDaysAgo);

    // Lifetime: most close within a few days; a few long-lived (2–4 weeks) to
    // keep the backlog/stalled lines non-zero. Clamp so closeAt is STILL >16d ago.
    const longLived = rand() < 0.16;
    const lifeDays = longLived ? 14 + rand() * 14 : 0.4 + rand() * 6;
    let closeDaysAgo = openedDaysAgo - lifeDays;
    if (closeDaysAgo < 16.5) closeDaysAgo = 16.5 + rand() * 1.5; // never inside 16d
    const closeAt = day(closeDaysAgo);

    // ~85% merged, ~15% closed-unmerged.
    const merged = rand() < 0.85;
    const state: 'merged' | 'closed' = merged ? 'merged' : 'closed';
    const mergedById = merged ? pick(REVIEWERS.filter((u) => u !== authorId)) ?? 1 : null;

    // size
    const sz = sizeFor(weighted(SIZE_WEIGHTS));

    // first review: ~85% reviewed (dependabot less often). Latency from the dist,
    // but never after the close instant.
    const reviewed = (isDep ? rand() < 0.55 : rand() < 0.85);
    let firstReviewAt: Date | null = null;
    if (reviewed) {
      const [loH, hiH] = weighted(LATENCY_WEIGHTS);
      const lat = (loH + rand() * (hiH - loH)) * HOUR;
      let frMs = openedAt.getTime() + lat;
      // keep strictly before close (and at least a little before)
      const ceiling = closeAt.getTime() - HOUR;
      if (frMs > ceiling) frMs = openedAt.getTime() + Math.max(HOUR, (ceiling - openedAt.getTime()) * (0.3 + rand() * 0.5));
      if (frMs <= openedAt.getTime()) frMs = openedAt.getTime() + HOUR;
      firstReviewAt = new Date(frMs);
    }

    // lastCommitAt: long-lived PRs go stale (old last commit) to drive "stalled";
    // others commit up to near their close.
    let lastCommitAt: Date;
    if (longLived) {
      // last commit shortly after open → stale by week's end.
      lastCommitAt = new Date(openedAt.getTime() + (1 + rand() * 3) * DAY_MS);
    } else {
      lastCommitAt = new Date(
        openedAt.getTime() + Math.max(HOUR, (closeAt.getTime() - openedAt.getTime()) * (0.5 + rand() * 0.4)),
      );
    }

    histPrs.push({
      id: histPrId++,
      repoId,
      authorId,
      title:
        reviewTitlesByRepo[repoId]![titleCursor[repoId]!++ % reviewTitlesByRepo[repoId]!.length]!,
      state,
      openedAt,
      closeAt,
      firstReviewAt,
      lastCommitAt,
      mergedById,
      additions: sz.additions,
      deletions: sz.deletions,
      changedFiles: sz.changedFiles,
      longLived,
    });
  }
}

// --- rows: pull_requests ---------------------------------------------------
const histPrRows = histPrs.map((p) => ({
  id: p.id,
  githubNodeId: `PR_${p.id}`,
  accountId: 1,
  repoId: p.repoId,
  number: p.id,
  title: p.title,
  body: `Demo PR — ${p.title}.`,
  authorId: p.authorId,
  mergedById: p.mergedById,
  baseRefName: 'main',
  state: p.state,
  isDraft: false,
  openedAt: p.openedAt,
  firstReviewAt: p.firstReviewAt,
  lastCommitAt: p.lastCommitAt,
  mergedAt: p.state === 'merged' ? p.closeAt : null,
  closedAt: p.closeAt,
  updatedAt: p.closeAt,
  headSha: hexSha(`${p.id}head`),
  ciStatus: 'success' as const,
  mergeable: 'mergeable' as const,
  mergeStateStatus: 'clean' as const,
  labels: null,
  checkRuns: null,
  additions: p.additions,
  deletions: p.deletions,
  changedFiles: p.changedFiles,
}));
await db.insert(schema.pullRequests).values(histPrRows).execute();

// --- rows: reviews / threads / comments / commits / events -----------------
let hReviewId = 5000;
let hThreadId = 5000;
let hCommentId = 5000;
let hCommitId = 5000;
let hEventId = 5000;

const histReviewRows: {
  id: number; githubNodeId: string; prId: number; authorId: number;
  state: 'approved' | 'changes_requested' | 'commented' | 'dismissed' | 'pending';
  body: string | null; databaseId: string; submittedAt: Date;
}[] = [];
const histThreadRows: {
  id: number; githubNodeId: string; prId: number; path: string; line: number;
  isResolved: boolean; isOutdated: boolean;
  derivedState: 'resolved' | 'likely_addressed' | 'replied_unresolved' | 'untouched';
  originalCommenterId: number; createdAt: Date;
}[] = [];
const histCommentRows: {
  id: number; githubNodeId: string; threadId: number; prId: number; authorId: number;
  body: string; excerpt: string; diffHunk: string; databaseId: string; createdAt: Date;
}[] = [];
const histCommitRows: {
  id: number; sha: string; prId: number; authorId: number; committerId: number; message: string; committedAt: Date;
}[] = [];
const histEventRows: {
  id: number; accountId: number; repoId: number; actorId: number | null; prId: number | null;
  type:
    | 'pr_opened' | 'pr_merged' | 'pr_closed' | 'pr_reopened' | 'pr_ready_for_review'
    | 'review_submitted' | 'review_comment' | 'pr_comment' | 'commit_pushed';
  occurredAt: Date; refTable: string | null; refId: number | null; dedupeKey: string;
}[] = [];

let evCounter = 0;
const pushEvent = (
  repoId: number, actorId: number | null, prId: number, type: typeof histEventRows[number]['type'],
  occurredAt: Date, refTable: string | null = null, refId: number | null = null,
): void => {
  const id = hEventId++;
  histEventRows.push({
    id, accountId: 1, repoId, actorId, prId, type, occurredAt, refTable, refId,
    dedupeKey: `${type}:${prId}:${evCounter++}`,
  });
};

// Verdict mix: mostly approved, regular changes_requested, some commented, rare
// dismissed. (getRepoAnalytics counts approved/changes_requested/commented/dismissed.)
const VERDICTS: readonly (readonly ['approved' | 'changes_requested' | 'commented' | 'dismissed', number])[] = [
  ['approved', 58],
  ['changes_requested', 22],
  ['commented', 16],
  ['dismissed', 4],
];

// Thread derived-state mix: more resolved/likely than untouched.
const THREAD_STATE_WEIGHTS: readonly (readonly [
  'resolved' | 'likely_addressed' | 'replied_unresolved' | 'untouched', number,
])[] = [
  ['resolved', 40],
  ['likely_addressed', 28],
  ['replied_unresolved', 20],
  ['untouched', 12],
];

const THREAD_PATHS = [
  'src/index.ts', 'src/app.ts', 'src/db/queries.ts', 'src/sync/upsert.ts',
  'src/sync/sync-repo.ts', 'src/api/routes/timeline.ts', 'src/lib/ui.ts',
  'src/components/Timeline/lanes.ts', 'README.md', 'src/config.ts',
] as const;

for (const p of histPrs) {
  // ----- reviews: 1–3 per PR, by distinct reviewers (never the author) -----
  const reviewerPool = REVIEWERS.filter((u) => u !== p.authorId);
  const nReviews = p.firstReviewAt ? randInt(1, 3) : (rand() < 0.25 ? 1 : 0);
  const usedReviewers = new Set<number>();
  for (let i = 0; i < nReviews && usedReviewers.size < reviewerPool.length; i++) {
    let reviewer = pick(reviewerPool);
    let guard = 0;
    while (usedReviewers.has(reviewer) && guard++ < 8) reviewer = pick(reviewerPool);
    usedReviewers.add(reviewer);
    const verdict = weighted(VERDICTS);
    // submittedAt: from firstReviewAt onward, before close, inside the window.
    const base = (p.firstReviewAt ?? p.openedAt).getTime();
    const span = Math.max(HOUR, p.closeAt.getTime() - base);
    let subMs = base + (i === 0 ? 0 : rand() * span);
    if (subMs > p.closeAt.getTime()) subMs = p.closeAt.getTime() - randInt(1, 4) * HOUR;
    const submittedAt = workMoment(new Date(subMs), p.openedAt);
    const rid = hReviewId++;
    histReviewRows.push({
      id: rid, githubNodeId: `RV_${rid}`, prId: p.id, authorId: reviewer,
      state: verdict, body: null, databaseId: `${2_500_000 + rid}`, submittedAt,
    });
    pushEvent(p.repoId, reviewer, p.id, 'review_submitted', submittedAt, 'reviews', rid);
  }

  // ----- review threads: 0–4 per PR -----
  const nThreads = weighted([
    [0, 14],
    [1, 30],
    [2, 28],
    [3, 18],
    [4, 10],
  ] as const);
  for (let i = 0; i < nThreads; i++) {
    const tid = hThreadId++;
    const derivedState = weighted(THREAD_STATE_WEIGHTS);
    const opener = pick(reviewerPool);
    // createdAt within the open window (after open, before close), in the chart window.
    const span = Math.max(HOUR, p.closeAt.getTime() - p.openedAt.getTime());
    const createdAt = workMoment(
      new Date(p.openedAt.getTime() + (0.2 + rand() * 0.6) * span),
      p.openedAt,
    );
    histThreadRows.push({
      id: tid, githubNodeId: `RT_${tid}`, prId: p.id, path: pick(THREAD_PATHS),
      line: randInt(8, 320), isResolved: derivedState === 'resolved', isOutdated: rand() < 0.1,
      derivedState, originalCommenterId: opener, createdAt,
    });
    // one comment per thread (charts don't need more, but it keeps events richer)
    const body = pick([
      'Could we simplify this branch?',
      'Is this covered by a test?',
      'nit: rename for clarity.',
      'This allocates on the hot path — worth caching?',
      'Edge case: what if the array is empty?',
      'Consider extracting a helper here.',
    ] as const);
    const cid = hCommentId++;
    histCommentRows.push({
      id: cid, githubNodeId: `RC_${cid}`, threadId: tid, prId: p.id, authorId: opener,
      body, excerpt: body, diffHunk: `@@ -10,3 +10,4 @@`, databaseId: `${1_500_000 + cid}`,
      createdAt,
    });
    pushEvent(p.repoId, opener, p.id, 'review_comment', createdAt, 'review_threads', tid);
  }

  // ----- commits: 1–4, spread across work-hours weekdays for the heatmap -----
  const nCommits = weighted([
    [1, 26],
    [2, 36],
    [3, 24],
    [4, 14],
  ] as const);
  for (let i = 0; i < nCommits; i++) {
    const cid = hCommitId++;
    // spread commits between open and lastCommit, then snap to a work moment.
    const lo = p.openedAt.getTime();
    const hi = Math.max(lo + HOUR, p.lastCommitAt.getTime());
    const frac = nCommits === 1 ? rand() : i / (nCommits - 1);
    const committedAt = workMoment(new Date(lo + frac * (hi - lo)), p.openedAt);
    histCommitRows.push({
      id: cid, sha: i === nCommits - 1 ? hexSha(`${p.id}head`) : hexSha(`${p.id}c${i}`), prId: p.id, authorId: p.authorId, committerId: p.authorId,
      message: i === 0 ? p.title : pick(['Address review feedback', 'Fix lint', 'Add tests', 'Tidy up']),
      committedAt,
    });
    pushEvent(p.repoId, p.authorId, p.id, 'commit_pushed', committedAt, 'commits', cid);
  }

  // ----- lifecycle events -----
  // The PR ROW keeps its exact open/close instants (the size/cycle/backlog charts
  // depend on them); the EVENTS for the heatmap are snapped to nearby work moments
  // so weekday×hour reads as a real work-hours pattern rather than uniform noise.
  // (openedAt floors at openedAt − a few days so the snapped opener stays sane.)
  const openedEvAt = workMoment(p.openedAt, new Date(p.openedAt.getTime() - 3 * DAY_MS));
  pushEvent(p.repoId, p.authorId, p.id, 'pr_opened', openedEvAt);
  const closeEvAt = workMoment(p.closeAt, new Date(p.closeAt.getTime() - 3 * DAY_MS));
  if (p.state === 'merged') {
    pushEvent(p.repoId, p.mergedById ?? p.authorId, p.id, 'pr_merged', closeEvAt);
  } else {
    pushEvent(p.repoId, p.authorId, p.id, 'pr_closed', closeEvAt);
  }
}

if (histReviewRows.length) await db.insert(schema.reviews).values(histReviewRows).execute();
if (histThreadRows.length) await db.insert(schema.reviewThreads).values(histThreadRows).execute();
if (histCommentRows.length) await db.insert(schema.reviewComments).values(histCommentRows).execute();
if (histCommitRows.length) await db.insert(schema.commits).values(histCommitRows).execute();
if (histEventRows.length) await db.insert(schema.events).values(histEventRows).execute();

// ===========================================================================
// CI STATUS EVENTS (the ci_status_events transition log — a CORE table). Written
// during real sync in persistPr whenever a PR's CI status flips; getTeamMetrics
// walks it per-PR in time order (a failure opens a red streak whose failingChecks
// tally into the by-stage breakdown; the next success closes it → a recovery
// duration bucketed weekly). Without any rows the Flow-metrics panel shows
// "No CI recoveries yet" / "No CI failures recorded yet".
//
// The panel bounds this log at windowStart = the sprint's fromMs (~11 days), so a
// recovery only registers when BOTH its failure AND its closing success land inside
// the sprint. We seed a dense RECENT cluster (last ~10 days, both weekly buckets,
// all three repos, durations 0.5h–36h) that feeds the panel, plus a sparser OLD
// history (weeks 3–10) for narrative realism. #114 keeps an OPEN failure (no
// closing success) — the live "CI red now" story. Deterministic (fixed offsets).
// ===========================================================================
const hAgo = (h: number): Date => new Date(now.getTime() - h * 3_600_000);
const repoOfPr = new Map<number, number>();
for (const p of prRows) repoOfPr.set(p.id, p.repoId);
for (const p of histPrRows) repoOfPr.set(p.id, p.repoId);

interface CiCycle {
  prId: number;
  stage: string; // the failing check name (tells a per-repo story)
  failHrsAgo: number;
  successHrsAgo: number | null; // null → still red (open failure)
}
// RECENT cluster — inside the sprint window. successHrsAgo < failHrsAgo; failures kept
// ≤ ~10d so both events sit inside the ~11-day window. Spread across both weekly buckets
// (bucket boundary ≈ 4.5d ago) and all three repos; durations 0.5h → 36h.
const RECENT_CYCLES: CiCycle[] = [
  // bucket 0 (older half of the sprint, ~4.5–11d ago)
  { prId: 130, stage: 'terraform plan', failHrsAgo: 240, successHrsAgo: 204 }, // 36h — the long one
  { prId: 120, stage: 'e2e (playwright)', failHrsAgo: 240, successHrsAgo: 228 }, // 12h
  { prId: 125, stage: 'unit tests', failHrsAgo: 228, successHrsAgo: 216 }, // 12h
  { prId: 102, stage: 'lint', failHrsAgo: 168, successHrsAgo: 156 }, // 12h
  { prId: 104, stage: 'integration tests', failHrsAgo: 156, successHrsAgo: 150 }, // 6h
  // bucket 1 (recent half, ~0–4.5d ago)
  { prId: 116, stage: 'checkov', failHrsAgo: 96, successHrsAgo: 84 }, // 12h
  { prId: 112, stage: 'typecheck', failHrsAgo: 72, successHrsAgo: 60 }, // 12h
  { prId: 113, stage: 'build', failHrsAgo: 60, successHrsAgo: 59.5 }, // 0.5h — the fast one
  { prId: 111, stage: 'integration tests', failHrsAgo: 48, successHrsAgo: 24 }, // 24h
  // #114 — still red: a failure with no closing success (drives the by-stage tally + the
  // "CI red now" chip's failing stage; the red-now COUNT comes from pullRequests.ciStatus).
  { prId: 114, stage: 'terraform plan', failHrsAgo: 48, successHrsAgo: null },
];
// OLD history — resolved cycles in weeks 3–10 (16–70d ago), on the historical PR cohort,
// so the transition log reads as a real multi-week record. Outside the sprint window, so
// they don't touch the panel; purely for realism / any wider-window read.
const OLD_CYCLES: CiCycle[] = [
  { prId: 200, stage: 'e2e (playwright)', failHrsAgo: 70 * 24, successHrsAgo: 70 * 24 - 8 },
  { prId: 205, stage: 'unit tests', failHrsAgo: 61 * 24, successHrsAgo: 61 * 24 - 3 },
  { prId: 214, stage: 'terraform plan', failHrsAgo: 52 * 24, successHrsAgo: 52 * 24 - 20 },
  { prId: 223, stage: 'build', failHrsAgo: 43 * 24, successHrsAgo: 43 * 24 - 5 },
  { prId: 234, stage: 'lint', failHrsAgo: 33 * 24, successHrsAgo: 33 * 24 - 2 },
  { prId: 247, stage: 'checkov', failHrsAgo: 24 * 24, successHrsAgo: 24 * 24 - 14 },
  { prId: 258, stage: 'typecheck', failHrsAgo: 19 * 24, successHrsAgo: 19 * 24 - 6 },
];

let cseId = 1;
const ciStatusEventRows: {
  id: number; accountId: number; repoId: number; prId: number; headSha: string;
  status: 'success' | 'failure'; failingChecks: string[] | null; observedAt: Date;
}[] = [];
for (const c of [...RECENT_CYCLES, ...OLD_CYCLES]) {
  const repoId = repoOfPr.get(c.prId);
  if (repoId == null) continue; // skip if a referenced PR isn't seeded
  const headSha = hexSha(`${c.prId}head`);
  ciStatusEventRows.push({
    id: cseId++, accountId: 1, repoId, prId: c.prId, headSha,
    status: 'failure', failingChecks: [c.stage], observedAt: hAgo(c.failHrsAgo),
  });
  if (c.successHrsAgo != null) {
    ciStatusEventRows.push({
      id: cseId++, accountId: 1, repoId, prId: c.prId, headSha,
      status: 'success', failingChecks: null, observedAt: hAgo(c.successHrsAgo),
    });
  }
}
// #117 — FLAKY: the same head went green, then `e2e (playwright)` failed on it (a re-run). The
// flaky rule (db/flaky-checks.ts) reads exactly this: a `success` row and a red row at ONE head.
if (repoOfPr.has(117)) {
  const headSha = hexSha('117head');
  ciStatusEventRows.push(
    { id: cseId++, accountId: 1, repoId: repoOfPr.get(117)!, prId: 117, headSha, status: 'failure', failingChecks: ['e2e (playwright)'], observedAt: hAgo(5) },
    { id: cseId++, accountId: 1, repoId: repoOfPr.get(117)!, prId: 117, headSha, status: 'success', failingChecks: null, observedAt: hAgo(4) },
    { id: cseId++, accountId: 1, repoId: repoOfPr.get(117)!, prId: 117, headSha, status: 'failure', failingChecks: ['e2e (playwright)'], observedAt: hAgo(2) },
  );
}
await db.insert(schema.ciStatusEvents).values(ciStatusEventRows).execute();

// ===========================================================================
// BOT REVIEW HISTORY + THE CODERABBIT SPIKE WEEK + ML SEVERITY LABELS
//
// Three Train A–C marquees need bot data with a SHAPE, not just a presence:
//
//   • The daily brief's `botAnomalies` line and the per-bot depth tab's anomaly
//     rings run a median±MAD self-baseline over 12 rolling weekly buckets of
//     bot events (db/daily-brief.ts briefBotAnomalies / weeklyAnomalies:
//     z ≥ 3, minScale 2, TRAILING bucket only for the brief). So CodeRabbit
//     gets a steady ~6–7-events/week baseline for weeks 1–5 and a ~26-event
//     TRAILING week (the spike, on open PRs #105/#111): z ≈ (26−7)/2 ≈ 9.5 —
//     unmistakably flagged. Copilot and Acme CI get flat baselines that keep
//     their trailing weeks unremarkable (z < 1), so exactly ONE bot rings.
//
//   • The period vector's bot metrics (`bot_review_comments`,
//     `bot_comments_per_merged_pr`) deliberately begin only ~6 weeks back —
//     the bots read as onboarded mid-history, so completed periods −1/−2
//     carry solid counts, −3 is partial and older periods are genuine zeros:
//     the Reports forecast for the bot metrics stays honest-thin while the
//     human metrics forecast cleanly.
//
//   • `ml_comment_labels` rows (the free ML severity columns + the Inflation
//     verdict) are seeded for EVERY bot-authored comment, the way the
//     enrichment worker would have. ⚠ `targetKind`/`targetId` span THREE id
//     spaces (review_comment / pr_comment / review) — each label below is
//     built beside its source row, never from a bare id. CodeRabbit's rows
//     carry `vendorSeverity` with an over-call lean (its badge says major,
//     ours says minor) plus one under-call, so the Inflation column reads a
//     real nonzero split; Copilot and Acme CI badge NOTHING (vendor null
//     everywhere) → they render '—' / "badges nothing", the omitted-and-named
//     state.
//
// Deterministic (no PRNG): hand tables + fixed cycles, so re-running the
// seeder is byte-identical. Id bands: threads 700+, review comments 700+,
// pr_comments 4, events 4000+ — clear of curated (≤116/1–23/30–40/300+/400+)
// and history (≥5000) ranges.
// ===========================================================================
type SeedSev = 'nit' | 'minor' | 'major' | 'critical';
const SEV_ORD: Record<SeedSev, number> = { nit: 0, minor: 1, major: 2, critical: 3 };
const sevAbove = (s: SeedSev): SeedSev =>
  s === 'nit' ? 'minor' : s === 'minor' ? 'major' : 'critical';

interface BotHistItem {
  botId: number;
  prId: number;
  repoId: number;
  daysAgo: number;
  path: string;
  line: number;
  body: string;
  derived: 'resolved' | 'likely_addressed' | 'untouched';
  ours: SeedSev;
  vendor: SeedSev | null;
  cats: string[];
}

// Host-PR picker: any Platform (api/infrastructure) PR already open at the
// instant, preferring one still open (or closed <2d before) so the comment sits
// inside a plausible review window. Pool order is insertion order → deterministic.
const platformHostPrs = [...prRows, ...histPrRows].filter(
  (p) => p.repoId === API || p.repoId === INFRA,
);
const hostPrAt = (daysAgo: number, salt: number): { id: number; repoId: number } => {
  const t = now.getTime() - daysAgo * DAY_MS;
  const alive = platformHostPrs.filter(
    (p) =>
      p.openedAt.getTime() <= t &&
      (p.closedAt == null || p.closedAt.getTime() + 2 * DAY_MS >= t),
  );
  const pool = alive.length > 0 ? alive : platformHostPrs.filter((p) => p.openedAt.getTime() <= t);
  const pick = pool[salt % Math.max(1, pool.length)] ?? platformHostPrs[0]!;
  return { id: pick.id, repoId: pick.repoId };
};

// Per-bot marker'd body pools (marker ↔ severity stays consistent, like the real bots).
const BOT_VOICES: Record<number, { body: string; ours: SeedSev; cats: string[] }[]> = {
  [CODERABBIT]: [
    { body: '_⚠️ Potential issue_ — this query re-reads the whole table inside the loop; hoist it above the iteration.', ours: 'major', cats: ['performance'] },
    { body: '_🛠️ Refactor suggestion_ — the repeated guard clause can move into a shared helper to avoid drift.', ours: 'minor', cats: ['maintainability_refactor'] },
    { body: '_🧹 Nitpick_ — inconsistent naming: `repoID` here vs `repoId` elsewhere in the module.', ours: 'nit', cats: ['nitpick', 'style_readability'] },
  ],
  [COPILOT]: [
    { body: '**Potential issue** — the early return here skips the cleanup path below it.', ours: 'major', cats: ['correctness_bug'] },
    { body: '**Suggestion** — parse the bounds once above the query builder instead of twice.', ours: 'minor', cats: ['maintainability_refactor'] },
    { body: '🧹 Nitpick — this cast is redundant; the value is already narrowed.', ours: 'nit', cats: ['nitpick'] },
  ],
  [ACME_CI]: [
    { body: '⚠️ Potential issue — the retry loop has no upper bound; a persistent failure spins forever.', ours: 'major', cats: ['correctness_bug'] },
    { body: '🛠️ Refactor — duplicate scaling bounds; extract them into one module-level constant.', ours: 'minor', cats: ['maintainability_refactor'] },
    { body: '🧹 Nitpick — align these threshold constants for readability.', ours: 'nit', cats: ['nitpick', 'style_readability'] },
  ],
};
const BOT_PATHS: Record<number, string[]> = {
  [CODERABBIT]: ['src/db/queries.ts', 'src/sync/upsert.ts', 'src/api/routes/feed.ts', 'src/sync/sync-repo.ts'],
  [COPILOT]: ['src/api/routes/timeline.ts', 'src/db/triage.ts', 'src/sync/scheduler.ts'],
  [ACME_CI]: ['terraform/eks/node-groups.tf', 'modules/monitoring/alarms.tf', 'terraform/vpc/main.tf'],
};
const BH_STATES = ['resolved', 'likely_addressed', 'untouched'] as const;

// ---- baseline weeks 1–5 (bands [7w, 7w+7) days ago) ------------------------
// CodeRabbit 6/7/6/7/6 (+1 from curated thread 40 in week 3 → 6,7,7,7,6),
// Copilot 4/5/4/5/4, Acme CI 2/3/2/3/2. Trailing curated events: CR 7, CP 5,
// ACI 4 — so with the 19-event spike ONLY CodeRabbit's trailing bucket is
// anomalous against its own median (7): z ≈ 9.5 vs CP 0.25 / ACI 0.75.
const BASELINE_WEEKS: Record<number, number[]> = {
  [CODERABBIT]: [6, 7, 6, 7, 6],
  [COPILOT]: [4, 5, 4, 5, 4],
  [ACME_CI]: [2, 3, 2, 3, 2],
};
const botHistItems: BotHistItem[] = [];
let bhSalt = 0;
for (const botId of [CODERABBIT, COPILOT, ACME_CI]) {
  const weeks = BASELINE_WEEKS[botId]!;
  for (let w = 0; w < weeks.length; w++) {
    const count = weeks[w]!;
    for (let i = 0; i < count; i++) {
      const daysAgo = 7 * (w + 1) + ((i + 0.5) * 7) / count; // spread inside the band
      const host = hostPrAt(daysAgo, bhSalt);
      const voice = BOT_VOICES[botId]![(w + i) % 3]!;
      // CodeRabbit badges ~2/3 of its findings, leaning OVER (vendor one step above ours)
      // every third badge — this is what feeds the Pro inflation weekly history. The other
      // two bots never badge (vendor null → the '—' state).
      const vendor: SeedSev | null =
        botId === CODERABBIT
          ? bhSalt % 3 === 0
            ? sevAbove(voice.ours)
            : bhSalt % 3 === 1
              ? voice.ours
              : null
          : null;
      botHistItems.push({
        botId,
        prId: host.id,
        repoId: host.repoId,
        daysAgo,
        path: BOT_PATHS[botId]![(w + i) % BOT_PATHS[botId]!.length]!,
        line: 20 + ((bhSalt * 13) % 240),
        body: voice.body,
        derived: BH_STATES[(w + i) % BH_STATES.length]!,
        ours: voice.ours,
        vendor,
        cats: voice.cats,
      });
      bhSalt++;
    }
  }
}

// ---- the spike week: CodeRabbit floods #105 and #111 ------------------------
// 18 inline comments over the trailing 7 days, nit-heavy (a noisy week reads as
// noise, not as a burst of real findings): mostly untouched, badge-happy, with
// exactly one critical the badge UNDER-calls — so the Inflation drill-down has
// both directions to show. Hand-written so the two curated PRs read coherently.
interface SpikeSeed {
  prId: number;
  daysAgo: number;
  path: string;
  line: number;
  body: string;
  derived: 'resolved' | 'likely_addressed' | 'untouched';
  ours: SeedSev;
  vendor: SeedSev | null;
  cats: string[];
}
const SPIKE: SpikeSeed[] = [
  // #105 (api — webhook handler), 9 comments
  { prId: 105, daysAgo: 6.6, path: 'src/api/routes/webhooks.ts', line: 34, body: '_⚠️ Potential issue_ — the signature check reads the raw body AFTER json parsing; verify against the exact bytes received.', derived: 'likely_addressed', ours: 'major', vendor: 'major', cats: ['security', 'correctness_bug'] },
  { prId: 105, daysAgo: 6.1, path: 'src/api/routes/webhooks.ts', line: 61, body: '_⚠️ Potential issue_ — webhook secrets are interpolated into this log line; redact before logging.', derived: 'resolved', ours: 'critical', vendor: 'major', cats: ['security'] },
  { prId: 105, daysAgo: 5.4, path: 'src/api/routes/webhooks.ts', line: 90, body: '_🧹 Nitpick_ — prefer early return over the nested `else` here.', derived: 'untouched', ours: 'nit', vendor: 'major', cats: ['nitpick', 'style_readability'] },
  { prId: 105, daysAgo: 4.8, path: 'src/sync/sync-repo.ts', line: 122, body: '_🧹 Nitpick_ — `handlerFn` shadows the import of the same name.', derived: 'untouched', ours: 'nit', vendor: 'minor', cats: ['nitpick'] },
  { prId: 105, daysAgo: 4.1, path: 'src/api/routes/webhooks.ts', line: 118, body: '_🛠️ Refactor suggestion_ — the delivery-id dedupe map grows unbounded; cap or TTL it.', derived: 'likely_addressed', ours: 'minor', vendor: 'major', cats: ['performance', 'maintainability_refactor'] },
  { prId: 105, daysAgo: 3.3, path: 'src/api/routes/webhooks.ts', line: 141, body: '_🧹 Nitpick_ — this comment restates the code; drop it.', derived: 'untouched', ours: 'nit', vendor: 'minor', cats: ['nitpick'] },
  { prId: 105, daysAgo: 2.6, path: 'src/sync/sync-repo.ts', line: 87, body: '_🛠️ Refactor suggestion_ — hoist the repeated `config.` reads into locals for readability.', derived: 'untouched', ours: 'nit', vendor: null, cats: ['nitpick', 'style_readability'] },
  { prId: 105, daysAgo: 1.7, path: 'src/api/routes/webhooks.ts', line: 155, body: '_⚠️ Potential issue_ — a replayed delivery with the same id is accepted after restart; persist the dedupe set.', derived: 'untouched', ours: 'minor', vendor: 'major', cats: ['correctness_bug'] },
  { prId: 105, daysAgo: 0.9, path: 'src/api/routes/webhooks.ts', line: 172, body: '_🧹 Nitpick_ — trailing whitespace in the template literal.', derived: 'untouched', ours: 'nit', vendor: 'nit', cats: ['nitpick'] },
  // #111 (api — SSE progress), 9 comments
  { prId: 111, daysAgo: 6.4, path: 'src/api/routes/sync-activity.ts', line: 48, body: '_🛠️ Refactor suggestion_ — the SSE serializer duplicates the one in claude-review routes; extract a shared writer.', derived: 'resolved', ours: 'minor', vendor: 'minor', cats: ['maintainability_refactor'] },
  { prId: 111, daysAgo: 5.8, path: 'src/api/routes/sync-activity.ts', line: 75, body: '_🧹 Nitpick_ — `retry:` interval of 100ms is aggressive; consider 1000ms.', derived: 'untouched', ours: 'nit', vendor: 'major', cats: ['nitpick', 'performance'] },
  { prId: 111, daysAgo: 5.0, path: 'src/sync/sync-manager.ts', line: 204, body: '_⚠️ Potential issue_ — the progress counter is read outside the lock; a concurrent tick can report a stale total.', derived: 'likely_addressed', ours: 'minor', vendor: 'minor', cats: ['correctness_bug'] },
  { prId: 111, daysAgo: 4.4, path: 'src/api/routes/sync-activity.ts', line: 96, body: '_🧹 Nitpick_ — inline the single-use `formatLine` helper.', derived: 'untouched', ours: 'nit', vendor: 'minor', cats: ['nitpick'] },
  { prId: 111, daysAgo: 3.7, path: 'src/sync/sync-manager.ts', line: 233, body: '_🧹 Nitpick_ — `progressPct` is computed twice in this branch.', derived: 'untouched', ours: 'nit', vendor: null, cats: ['nitpick', 'performance'] },
  { prId: 111, daysAgo: 2.9, path: 'src/api/routes/sync-activity.ts', line: 120, body: '_🛠️ Refactor suggestion_ — close the stream in a `finally`; an early throw currently leaks the reply.', derived: 'likely_addressed', ours: 'major', vendor: 'major', cats: ['correctness_bug', 'maintainability_refactor'] },
  { prId: 111, daysAgo: 2.1, path: 'src/api/routes/sync-activity.ts', line: 134, body: '_🧹 Nitpick_ — prefer `const` for `lastEventId`; it is never reassigned.', derived: 'untouched', ours: 'nit', vendor: 'minor', cats: ['nitpick', 'style_readability'] },
  { prId: 111, daysAgo: 1.3, path: 'src/sync/sync-manager.ts', line: 260, body: '_🧹 Nitpick_ — this TODO references a ticket that is already closed.', derived: 'untouched', ours: 'nit', vendor: 'minor', cats: ['nitpick', 'documentation'] },
  { prId: 111, daysAgo: 0.5, path: 'src/api/routes/sync-activity.ts', line: 150, body: '_🧹 Nitpick_ — the heartbeat comment says 15s but the constant is 30s.', derived: 'untouched', ours: 'nit', vendor: 'minor', cats: ['nitpick', 'documentation'] },
];
const repoOfPrId = (prId: number): number => repoOfPr.get(prId) ?? API;
for (const s of SPIKE) {
  botHistItems.push({
    botId: CODERABBIT,
    prId: s.prId,
    repoId: repoOfPrId(s.prId),
    daysAgo: s.daysAgo,
    path: s.path,
    line: s.line,
    body: s.body,
    derived: s.derived,
    ours: s.ours,
    vendor: s.vendor,
    cats: s.cats,
  });
}

// ---- rows: threads + comments + events for the bot history ------------------
let bhThreadId = 700;
let bhCommentId = 700;
let bhEventId = 4000;
const bhThreadRows = botHistItems.map((it) => ({
  id: bhThreadId++,
  githubNodeId: `RT_${bhThreadId - 1}`,
  prId: it.prId,
  path: it.path,
  line: it.line,
  isResolved: it.derived === 'resolved',
  isOutdated: false,
  derivedState: it.derived,
  originalCommenterId: it.botId,
  createdAt: day(it.daysAgo),
}));
const bhCommentRows = botHistItems.map((it, i) => ({
  id: bhCommentId++,
  githubNodeId: `RC_${bhCommentId - 1}`,
  threadId: bhThreadRows[i]!.id,
  prId: it.prId,
  authorId: it.botId,
  body: it.body,
  excerpt: it.body.length > 160 ? `${it.body.slice(0, 159)}…` : it.body,
  diffHunk: `@@ -${it.line},3 +${it.line},4 @@`,
  databaseId: `${1_400_000 + bhCommentId - 1}`,
  createdAt: day(it.daysAgo),
}));
await db.insert(schema.reviewThreads).values(bhThreadRows).execute();
await db.insert(schema.reviewComments).values(bhCommentRows).execute();

// One bot-authored PR (issue-level) comment — the THIRD ml-label id space, and a
// feed row under the bot lens. CodeRabbit's usual config tip, trailing week.
await db
  .insert(schema.prComments)
  .values([
    { id: 4, githubNodeId: 'PC_4', prId: 113, authorId: CODERABBIT, body: '> [!TIP]\n> CodeRabbit can collapse resolved threads automatically — set `reviews.collapse_resolved: true` in `.coderabbit.yaml`.', databaseId: '3000004', createdAt: day(2.25) },
  ])
  .execute();

interface BhEventRow {
  id: number;
  accountId: number;
  repoId: number;
  actorId: number;
  prId: number;
  type: 'review_comment' | 'pr_comment';
  occurredAt: Date;
  refTable: string;
  refId: number;
  dedupeKey: string;
}
const bhEventRows: BhEventRow[] = botHistItems.map((it, i) => ({
  id: bhEventId++,
  accountId: 1,
  repoId: it.repoId,
  actorId: it.botId,
  prId: it.prId,
  type: 'review_comment',
  occurredAt: day(it.daysAgo),
  refTable: 'review_threads',
  refId: bhThreadRows[i]!.id,
  dedupeKey: `review_comment:${it.prId}:bh${bhThreadRows[i]!.id}`,
}));
bhEventRows.push({
  id: bhEventId++,
  accountId: 1,
  repoId: API,
  actorId: CODERABBIT,
  prId: 113,
  type: 'pr_comment',
  occurredAt: day(2.25),
  refTable: 'pr_comments',
  refId: 4,
  dedupeKey: 'pr_comment:113:bh4',
});
await db.insert(schema.events).values(bhEventRows).execute();

// ---- ml_comment_labels — every bot-authored comment gets the label the -----
// ---- enrichment worker would have written ----------------------------------
// ⚠ THREE id spaces: review_comment → reviewComments.id · pr_comment →
// prComments.id · review → reviews.id. Every row below is built beside its
// source row so kind and id can never cross.
interface LabelSeed {
  repoId: number;
  prId: number;
  targetKind: 'review_comment' | 'pr_comment' | 'review';
  targetId: number;
  authorUserId: number;
  ours: SeedSev;
  vendor: SeedSev | null;
  cats: string[];
  isSummary: boolean;
  body: string;
  createdAt: Date;
}
const labelSeeds: LabelSeed[] = [];

// (a) the curated #113 bot threads — hand-matched to their bodies. CodeRabbit's
// badges lean OVER (threads 7/8/9): its "potential issue"/"refactor" framing
// outranks what the text supports. Copilot (threads 20–23) badges nothing.
const CURATED_113: Record<number, { ours: SeedSev; vendor: SeedSev | null; cats: string[] }> = {
  6: { ours: 'major', vendor: 'major', cats: ['performance'] },
  7: { ours: 'minor', vendor: 'major', cats: ['maintainability_refactor'] },
  8: { ours: 'nit', vendor: 'minor', cats: ['nitpick', 'performance'] },
  9: { ours: 'minor', vendor: 'major', cats: ['correctness_bug'] },
  10: { ours: 'minor', vendor: 'minor', cats: ['maintainability_refactor'] },
  11: { ours: 'nit', vendor: 'nit', cats: ['nitpick', 'performance'] },
  20: { ours: 'major', vendor: null, cats: ['performance'] },
  21: { ours: 'nit', vendor: null, cats: ['nitpick'] },
  22: { ours: 'minor', vendor: null, cats: ['style_readability'] },
  23: { ours: 'minor', vendor: null, cats: ['maintainability_refactor'] },
};
for (const rc of reviewCommentRows) {
  const spec = CURATED_113[rc.threadId];
  if (!spec) continue;
  if (rc.authorId !== CODERABBIT && rc.authorId !== COPILOT) continue; // human replies stay unlabelled
  labelSeeds.push({
    repoId: API,
    prId: 113,
    targetKind: 'review_comment',
    targetId: rc.id,
    authorUserId: rc.authorId,
    ours: spec.ours,
    vendor: spec.vendor,
    cats: spec.cats,
    isSummary: false,
    body: rc.body,
    createdAt: rc.createdAt,
  });
}
// (b) the cross-PR bot threads (#116 Acme CI ×3, #141 CodeRabbit ×1).
const CURATED_BOT: Record<number, { ours: SeedSev; vendor: SeedSev | null; cats: string[] }> = {
  30: { ours: 'major', vendor: null, cats: ['correctness_bug'] },
  31: { ours: 'minor', vendor: null, cats: ['maintainability_refactor'] },
  32: { ours: 'nit', vendor: null, cats: ['nitpick', 'style_readability'] },
  40: { ours: 'minor', vendor: 'minor', cats: ['maintainability_refactor'] },
};
for (const rc of botCommentRows) {
  const spec = CURATED_BOT[rc.threadId];
  if (!spec) continue;
  if (rc.authorId !== ACME_CI && rc.authorId !== CODERABBIT) continue;
  labelSeeds.push({
    repoId: rc.repoId,
    prId: rc.prId,
    targetKind: 'review_comment',
    targetId: rc.id,
    authorUserId: rc.authorId,
    ours: spec.ours,
    vendor: spec.vendor,
    cats: spec.cats,
    isSummary: false,
    body: rc.body,
    createdAt: rc.createdAt,
  });
}
// (c) the generated bot history + spike comments — the spec rode the item.
for (const [i, it] of botHistItems.entries()) {
  labelSeeds.push({
    repoId: it.repoId,
    prId: it.prId,
    targetKind: 'review_comment',
    targetId: bhCommentRows[i]!.id,
    authorUserId: it.botId,
    ours: it.ours,
    vendor: it.vendor,
    cats: it.cats,
    isSummary: false,
    body: it.body,
    createdAt: bhCommentRows[i]!.createdAt,
  });
}
// (d) the bot REVIEW BODIES (#113 CodeRabbit/Copilot, #116 Acme CI) — targetKind
// 'review', isSummary TRUE (a walkthrough is not a finding; excluded from every
// severity count but present so the badge row renders on the review header).
for (const rv of [
  { id: 23, prId: 113, repoId: API, author: CODERABBIT, daysAgo: 2.3, body: REVIEWS.find((r) => r.id === 23)!.body! },
  { id: 24, prId: 113, repoId: API, author: COPILOT, daysAgo: 2.2, body: REVIEWS.find((r) => r.id === 24)!.body! },
  { id: 25, prId: 116, repoId: INFRA, author: ACME_CI, daysAgo: 3.1, body: REVIEWS.find((r) => r.id === 25)!.body! },
]) {
  labelSeeds.push({
    repoId: rv.repoId,
    prId: rv.prId,
    targetKind: 'review',
    targetId: rv.id,
    authorUserId: rv.author,
    ours: 'nit',
    vendor: null,
    cats: ['documentation'],
    isSummary: true,
    body: rv.body,
    createdAt: day(rv.daysAgo),
  });
}
// (e) the bot PR comment (id 4) — targetKind 'pr_comment', a tip → summary-like.
labelSeeds.push({
  repoId: API,
  prId: 113,
  targetKind: 'pr_comment',
  targetId: 4,
  authorUserId: CODERABBIT,
  ours: 'nit',
  vendor: null,
  cats: ['documentation'],
  isSummary: true,
  body: 'CodeRabbit config tip',
  createdAt: day(2.25),
});

await db
  .insert(schema.mlCommentLabels)
  .values(
    labelSeeds.map((l) => ({
      accountId: 1,
      repoId: l.repoId,
      prId: l.prId,
      targetKind: l.targetKind,
      targetId: l.targetId,
      authorUserId: l.authorUserId,
      severity: l.ours,
      severityOrd: SEV_ORD[l.ours],
      // Deterministic per-target wobble so the badges don't all read one number.
      severityProb: 0.62 + ((l.targetId * 7) % 30) / 100,
      vendorSeverity: l.vendor,
      vendorSeverityConfidence: l.vendor == null ? null : ('high' as const),
      categories: l.cats,
      categoryProbs: {},
      isSummary: l.isSummary,
      backend: 'modernbert-onnx',
      modelVersion: 'sev-2026-08-01',
      bodyHash: createHash('sha256').update(l.body).digest('hex'),
      targetCreatedAt: l.createdAt,
    })),
  )
  .execute();

// ===========================================================================
// THE ESTATE — five more repositories, six more people, seven more bots and a
// few hundred more pull requests (scripts/seed-estate.ts). Everything above this
// line is hand-curated and addressed by id from the screenshot scripts; this is
// the SCALE around it, without which the multi-repo rollups and the bot-volume
// surfaces have nothing to roll up.
// ===========================================================================
const { seedEstate } = await import('./seed-estate.js');
const estate = await seedEstate({
  db,
  schema,
  now,
  day,
  platformWs: PLATFORM_WS,
  webWs: WEB_WS,
  coderabbit: CODERABBIT,
  copilot: COPILOT,
  acmeCi: ACME_CI,
  dependabot: 7,
});
console.log(
  `  estate: ${estate.repoIds.length} repos, ${estate.prIds.length} pull requests`,
);

// ===========================================================================
// PLATFORM-TABLE SEEDING. Applies the platform's own migrations EXACTLY the way the backend
// boot does (src/platform/migrate.ts, incl. the pro_migrations bookkeeping — so the boot-time
// migration is a no-op), then seeds demo-quality rows into those tables so the marketing
// shots show rich state: sprint_reports, pro_settings, ai_fixes (#114).
// ===========================================================================
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PRO_DIR = join(REPO_ROOT, 'apps', 'backend', 'src', 'platform');
let proSeeded = false;

if (existsSync(join(PRO_DIR, 'migrations'))) {
  // 1. The plugin's migrations, via the REAL core migrator (pro_migrations bookkeeping
  //    included). This is the one sanctioned raw-$client DDL path.
  const { runPluginMigrations } = await import('../src/platform/migrate.js');
  await runPluginMigrations(join(PRO_DIR, 'migrations'));

  // The plugin tables aren't in the core drizzle schema, so seed them through the raw
  // better-sqlite3 handle (script-only; the app itself always goes through drizzle).
  interface RawStmt { run(...args: unknown[]): unknown; get(...args: unknown[]): unknown }
  const raw = (db as unknown as { $client: { prepare(sql: string): RawStmt } }).$client;
  const sec = (d: Date): number => Math.floor(d.getTime() / 1000);
  const hoursAgo = (h: number): number => sec(new Date(now.getTime() - h * 3_600_000));

  // 2. pro_settings — a populated Settings modal: 14-day sprint, daily Slack digest at 9
  //    with a placeholder webhook, manual AI updates, Jira ticket links.
  //
  //    The sprint START is anchored 11 days ago (snapped to UTC midnight) so "now" always
  //    sits MID-SPRINT with history behind it. This matters for the Flow-metrics panel:
  //    getTeamMetrics bounds every current-sprint figure (merges / lead time / merge-CI% /
  //    CI recovery) at windowStart = the sprint's fromMs, so a barely-started sprint (the
  //    old "this week's Monday" anchor, ~1 day in) left them all empty. Eleven days in
  //    gives ~2 weekly buckets AND leaves ~2–3 days of head-room before the sprint
  //    auto-rolls to the next window (re-seed right before capturing shots per the recipe
  //    above). The 14-day cadence is unchanged.
  const sprintStart = new Date(now);
  sprintStart.setUTCHours(0, 0, 0, 0);
  sprintStart.setUTCDate(sprintStart.getUTCDate() - 8); // = seed-periods.ts SPRINT_DAYS_IN
  raw
    .prepare(
      `INSERT INTO pro_settings (account_id, sprint_cadence_days, sprint_start_at,
         slack_webhook_url, slack_cadence, slack_hour1, slack_hour2, slack_timezone,
         ai_update_mode, ai_interval_minutes, issue_provider, issue_base_url,
         bot_inhouse_detect, bot_auto_tag, bot_login_allowlist, bot_deep_detect,
         bot_ai_tiebreak, bot_tag_pierre, bot_pierre_footer, bot_slack_digest,
         bot_auto_resolve, bot_auto_resolve_days, bot_cost_json,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      1, 14, sec(sprintStart),
      'https://hooks.slack.com/services/T0000000/B0000000/demoDemoDemoDemoDemoDemo',
      'daily', 9, 16, 'Europe/London',
      'manual', 30, 'jira', 'https://acme.atlassian.net',
      // bots: in-house detection ON, auto-tag high-confidence ON, allowlist matches acme-ci,
      // deep-detect + AI tie-break OFF, Pierre marker + footer ON, Slack bot digest ON,
      // standing auto-resolve ON at a 7-day gate.
      //
      // bot_cost_json is NULL. It used to seed `[{"kind":…}]` entries, which are the LEGACY
      // kind-keyed shape `parseCost` drops on read — so the demo's cost column was empty either
      // way. Per-bot cost now lives on `workspace_reviewers.monthly_cents` (seeded above for
      // CodeRabbit + Copilot), which is per WORKSPACE — the same grain as every other attribute
      // on the bot row, so editing a price in one workspace leaves the others alone — and
      // CORE/free. There is no write path to this blob any more; it survives only as a
      // read-time fallback.
      1, 1, 'acme-ci,*-ci', 0,
      0, 1, 1, 1,
      1, 7, null,
      hoursAgo(48), hoursAgo(2),
    );

  // 4. sprint_reports — ONE cross-repo report. The stored insights_hash must match
  //    what the live GET recomputes (structural hash of the current Insight cards +
  //    the day-quantized sprint window — see src/platform/insights/sprint-report.ts
  //    insightsHash/windowKey; replicated here so the report is NOT flagged stale).
  const { getWorkspaceInsights, resolveWorkspaceScope } = await import('../src/db/queries.js');
  // Replicate src/platform/settings/store.ts `currentSprintWindow` EXACTLY so the
  // stored insights_hash matches what the plugin recomputes live (else a stale chip):
  // the auto-rolling window [start + k·cadence, +cadence) that contains `now`.
  const cadenceMs = 14 * DAY_MS;
  const k = Math.max(0, Math.floor((now.getTime() - sprintStart.getTime()) / cadenceMs));
  const windowFromMs = sprintStart.getTime() + k * cadenceMs;
  const window = { fromMs: windowFromMs, toMs: windowFromMs + cadenceMs };
  // Scope: an undefined `?workspace=` resolves to the account's DEFAULT — here "Platform"
  // (acme/api + acme/infrastructure) — which is the same path a bare page load takes, and the
  // same workspace the SPA lands on. That equality is what keeps the stored hash matching: a
  // report seeded at one scope and recomputed at another reads as permanently stale.
  const insights = await getWorkspaceInsights(
    1,
    window,
    await resolveWorkspaceScope(1, undefined),
  );
  const cardHash = createHash('sha256')
    .update(
      insights.cards
        .map((c) => {
          switch (c.kind) {
            case 'stalled_review':
              // ⚠ The TEAM names are part of the plugin's spelling too — a team-only stalled card
              // has an empty reviewer-id list, so dropping them here made two cards hash alike and
              // the seeded report read permanently "stale". Mirror the plugin exactly.
              return `stalled:${c.prId}:${[...c.requestedReviewerIds].sort((a, b) => a - b).join(',')}:${[...c.requestedTeamNames].sort().join(',')}`;
            case 'untouched_thread':
              return `thread:${c.threadId}`;
            case 'ci_failing':
              return `ci:${c.arm}:${c.repoId}:${c.headSha ?? c.prId ?? ''}`;
            case 'reviewer_load':
              return `load:${c.reviewerId}:${c.pendingCount}`;
            case 'reviewer_routing':
              return `route:${c.prId}:${c.suggestedReviewers
                .map((s) => (s.kind === 'team' ? `t:${s.teamSlug ?? ''}` : `u:${s.login ?? s.userId ?? ''}`))
                .sort()
                .join(',')}`;
            default:
              return '';
          }
        })
        .sort()
        .join('|'),
    )
    .digest('hex');
  const windowKey = `${insights.sprint.from.slice(0, 10)}..${insights.sprint.to.slice(0, 10)}`;
  const insightsHash = createHash('sha256').update(`${cardHash}|${windowKey}`).digest('hex');

  const SPRINT_SUMMARY = [
    '**Flow is healthy this sprint: merges are up and lead time is down, but first reviews are arriving later and one CI board is red.**',
    '',
    '- Merged PRs: 14 (up vs last sprint) — throughput trending up.',
    '- Lead time: 2.1d (down from 2.9d) — smaller PRs are landing faster.',
    '- Review latency: 18h (up from 11h) — first reviews are arriving later; watch the queue.',
    '- CI health: 1 PR red for ~2d — `terraform plan` on acme/infrastructure is the failing stage.',
    '',
    '**Action items**',
    '',
    'acme/api',
    '- acme/api#113 — Five review threads on the transaction boundaries; two still unresolved and awaiting replies.',
    '- acme/api#111 — Waiting 5 days on a requested review from @morgan-diaz.',
    '- acme/api#105 — Conflicting with main; needs a rebase before it can merge.',
    '',
    'acme/infrastructure',
    '- acme/infrastructure#114 — CI red for 2 days on `terraform plan`; the autoscaling bounds are inverted and the fix is one line.',
    '- acme/infrastructure#116 — Waiting 4 days on a requested review from @morgan-diaz.',
    '',
    'acme/web-app',
    '- acme/web-app#112 — Blocked on a pending e2e run; keyboard navigation is otherwise ready.',
  ].join('\n');
  raw
    .prepare(
      `INSERT INTO sprint_reports (account_id, insights_hash, model, summary,
         cost_usd, input_tokens, output_tokens, sprint_from, sprint_to, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      1, insightsHash, 'claude-haiku-5-5', SPRINT_SUMMARY,
      0.0044, 8931, 512, Math.floor(window.fromMs / 1000), Math.floor(window.toMs / 1000),
      hoursAgo(2),
    );

  // 5. ai_fixes — one succeeded, not-yet-pushed fix run on #114 (the failing infra PR) with a
  //    small readable patch.
  raw
    .prepare(
      `INSERT INTO ai_fixes (account_id, repo_id, pr_id, base_sha, status, model, seed,
         summary, commit_message, patch, files_changed, cost_usd, input_tokens,
         output_tokens, num_turns, created_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      1, INFRA, 114, hexSha('114head'), 'succeeded', 'claude-sonnet-5-6', 'ci_analysis',
      'Corrected the inverted autoscaling bounds on `module.workers`: `min_size` back to 2 and `max_size` up to 8, keeping `desired_size = 4` inside the valid range. `terraform plan` validates cleanly with this patch applied.',
      'fix(eks): correct worker node-group autoscaling bounds (min 2, max 8)',
      [
        'diff --git a/terraform/eks/node-groups.tf b/terraform/eks/node-groups.tf',
        'index 3f1c2ab..9d4e7c1 100644',
        '--- a/terraform/eks/node-groups.tf',
        '+++ b/terraform/eks/node-groups.tf',
        '@@ -18,8 +18,8 @@ module "workers" {',
        '   scaling_config {',
        '-    min_size     = 6',
        '-    max_size     = 4',
        '+    min_size     = 2',
        '+    max_size     = 8',
        '     desired_size = 4',
        '   }',
        ' }',
      ].join('\n'),
      JSON.stringify(['terraform/eks/node-groups.tf']),
      0.0317, 15204, 1088, 4, hoursAgo(2), hoursAgo(2),
    );

  proSeeded = true;
}

console.log('Seeded demo data into', config.dbPath);
console.log('  repos: acme/web-app (1), acme/api (2), acme/infrastructure (3)');
console.log(
  `  workspaces: Platform (${PLATFORM_WS}, DEFAULT) ← api + infrastructure ·`,
  `Web (${WEB_WS}) ← web-app · Admin ← admin-console`,
);
console.log('  me: Morgan Diaz (account 1 → users.id 1)');
console.log('  bot-triage: 3 workspace_reviewers rows (one per actor) in Platform;');
console.log('    CodeRabbit(8) $30 + Copilot(9) $19 priced, Acme CI(10) in-house with NO price;');
console.log('    #113 Copilot/CodeRabbit dedup, #116 bot-only review');
console.log('  PR-detail / Claude shot: ?pr=113 · AI-fix shot: ?pr=114 (failing CI)');
console.log('  curated PRs:', PRS.length, `(ids 101–116 recent + 120–134 mid-range + 140–142 stale)`);
console.log('  open PRs:', prRows.filter((p) => p.state === 'open').map((p) => p.id).join(', '));
console.log('  stale open PRs (one per repo): 140 (web), 141 (api), 142 (infra)');
console.log(
  proSeeded
    ? '  pro tables: sprint_reports (1), pro_settings (1), ai fix on #114'
    : '  pro tables: SKIPPED (src/platform/migrations not found)',
);
console.log(
  `  history: ${histPrs.length} PRs (ids ${histPrs[0]?.id}–${histPrs[histPrs.length - 1]?.id}),`,
  `${histReviewRows.length} reviews, ${histThreadRows.length} threads,`,
  `${histCommitRows.length} commits, ${histEventRows.length} events (weeks 3–14)`,
);
console.log(
  `  bot history: ${botHistItems.length} bot review comments (threads 700+, weeks 1–6 baseline`,
  `+ the ${SPIKE.length}-comment CodeRabbit spike on #105/#111) · ${labelSeeds.length} ml_comment_labels`,
  `(review_comment/pr_comment/review; CodeRabbit badges w/ over-call lean, Copilot & Acme CI badge nothing)`,
);

// Period reports need the PLUGIN's tables, so this runs AFTER the pro-migration
// block above — on a fresh database those tables do not exist until it has run.
if (proSeeded) {
  // Period reports — the Reports pane's stored artifact. Computed from the real
  // core fold over the seeded estate (scripts/seed-periods.ts), so the figures on
  // the report agree with the figures on every other screen.
  const { seedPeriodReports } = await import('./seed-periods.js');
  const periodRows = await seedPeriodReports({
    db,
    now,
    workspaces: [
      { id: PLATFORM_WS, name: 'Platform', repoIds: [API, INFRA, 6, 7, 8], narrate: true },
      { id: WEB_WS, name: 'Web', repoIds: [WEB, 4, 5], narrate: false },
    ],
  });
  console.log(`  period reports: ${periodRows} rows (14-day sprints + calendar months, newest narrated)`);

}

// ===========================================================================
// THE ISSUE TRACKER + THIS SPRINT (scripts/seed-demo-tracker.ts): a fictional Jira site read
// through the real tracker worker and sprint read, then briefs, themes and critical paths.
// ===========================================================================
{
  const { seedDemoTracker } = await import('./seed-demo-tracker.js');
  const t = await seedDemoTracker({ db, schema, now, workspaceId: PLATFORM_WS });
  console.log(
    `  this sprint: ${t.sprintTickets} Jira tickets + ${t.ghosts} outside it, ${t.briefs} briefs, ${t.themes} themes, ${t.paths} critical paths`,
  );
  // The Web workspace's tracker is NOTION (scripts/seed-demo-notion.ts): a fictional "Web tasks"
  // database read through the real worker and sprint list, so a Notion workspace is in the demo.
  const { seedDemoNotion } = await import('./seed-demo-notion.js');
  const n = await seedDemoNotion({ db, schema, now, workspaceId: WEB_WS });
  console.log(`  notion (Web): ${n.tickets} PR tickets, ${n.sprintTickets} in the current sprint`);
  // A THIRD workspace, "Admin" (acme/admin-console, repo 9): no tracker chosen, so GitHub Issues is
  // its automatic default, and its sprint is the CURRENT iteration of a GitHub Projects board
  // (scripts/seed-demo-github-iteration.ts; docs/TRACKERS.md § GitHub Projects iterations). Its one
  // pull request is Morgan's, waiting on review (Pending's first landing, below).
  await db
    .insert(schema.repos)
    .values({
      id: ADMIN,
      accountId: 1,
      owner: 'acme',
      name: 'admin-console',
      githubNodeId: 'R_admin_console',
      description: 'The admin console: members, roles and the audit log',
      defaultBranch: 'main',
      // Added ten days ago in a FIRST ONBOARDING (docs/FRONTEND.md § Pending on the first landing):
      // inside PENDING_SUMMARY_DAYS, so Pending shows its one-line summary in every workspace.
      createdAt: day(10),
      firstOnboarding: true,
      viewerPermission: 'ADMIN',
      usesGithubIssues: true,
    })
    .execute();
  // Morgan's own open PR here, waiting on Priya's review: nothing on Admin's Pending board needs
  // Morgan, so the empty board lists it with what blocks it — and, as no review has run on it, it is
  // the PR the one-time AI review suggestion names (the demo's /api/attention overlay, since the
  // demo account has run reviews elsewhere).
  const ADMIN_PR = 9001;
  await db
    .insert(schema.pullRequests)
    .values({
      id: ADMIN_PR,
      githubNodeId: `PR_${ADMIN_PR}`,
      accountId: 1,
      repoId: ADMIN,
      number: 14,
      title: 'Show who changed a role in the audit log',
      body: 'Demo PR — Show who changed a role in the audit log.',
      authorId: ME,
      baseRefName: 'main',
      headRefName: 'audit-log-role-changes',
      state: 'open',
      isDraft: false,
      openedAt: min(90),
      lastCommitAt: min(95),
      updatedAt: min(90),
      headSha: hexSha(`${ADMIN_PR}head`),
      ciStatus: 'success',
      mergeable: 'mergeable',
      mergeStateStatus: 'blocked',
      reviewDecision: 'review_required',
      additions: 64,
      deletions: 9,
      changedFiles: 3,
    })
    .execute();
  await db.insert(schema.reviewRequests).values({ prId: ADMIN_PR, userId: 2 }).execute();
  await db
    .insert(schema.events)
    .values({ accountId: 1, repoId: ADMIN, actorId: ME, prId: ADMIN_PR, type: 'pr_opened', occurredAt: min(90), dedupeKey: `pr_opened:PR_${ADMIN_PR}` })
    .execute();
  await db.insert(schema.syncState).values({ repoId: ADMIN, lastFullSyncAt: day(7), lastIncrementalSyncAt: min(8), lastSyncStatus: 'ok' }).execute();
  ADMIN_WS = (await createWorkspace(1, 'Admin')).id;
  await assignReposToWorkspace(ADMIN_WS, 1, [ADMIN]);
  const { seedDemoGithubIteration } = await import('./seed-demo-github-iteration.js');
  const it = await seedDemoGithubIteration({ now, workspaceId: ADMIN_WS });
  console.log(`  github iteration (Admin, workspace ${ADMIN_WS}): ${it.source}, ${it.sprintTickets} issues`);
}

// ===========================================================================
// THE AGENTIC RUNS (scripts/seed-demo-agentic.ts): Claude Reviews, a review chat, Check threads,
// a CI review, AI Fix + a plan, ticket reviews, designs, the reference library and its chat, and a
// story's docs check — each stored by the product's own pipeline with a written answer at its seam.
// ===========================================================================
{
  const { seedDemoAgentic } = await import('./seed-demo-agentic.js');
  const a = await seedDemoAgentic({ db, schema, now, platformWs: PLATFORM_WS });
  console.log(`  agentic runs: ${JSON.stringify(a)}`);
}

// ===========================================================================
// DOCS OFFERED FROM THE REPOSITORIES (docs/REFERENCE-DOCS.md § Docs offered from your repositories):
// the product's own scan over fictional trees (its GitHub reads answered here), in Platform — acme/api's
// docs/ and acme/infrastructure's runbooks/ are offered, and infrastructure's docs/ is too large to add in
// one go (it points at the wizard). Nothing is built: the card waits for the reader's Add, on Docs and
// on Pending.
// ===========================================================================
{
  const { scanRepoForDocOffers } = await import('../src/reference-docs/repo-offers.js');
  const f = (path: string, words: number) => ({ path, type: 'blob' as const, sha: hexSha(`tree:${path}`), size: words * 6 });
  const trees: Record<string, ReturnType<typeof f>[]> = {
    'acme/api': [
      f('README.md', 600),
      ...['overview', 'authentication', 'errors', 'pagination', 'webhooks', 'rate-limits', 'versioning', 'idempotency'].map((n) => f(`docs/${n}.md`, 900)),
      f('src/server.ts', 4000),
    ],
    'acme/infrastructure': [
      ...['database-failover', 'rotate-secrets', 'scale-workers', 'restore-backup', 'incident-comms', 'dns-cutover'].map((n) => f(`runbooks/${n}.md`, 700)),
      ...Array.from({ length: 130 }, (_, i) => f(`docs/modules/module-${String(i + 1).padStart(3, '0')}.md`, 400)),
    ],
  };
  const source = {
    defaultBranch: async () => 'main',
    listTree: async (owner: string, repo: string) => ({ entries: trees[`${owner}/${repo}`] ?? [], truncated: false }),
  };
  for (const repoId of [API, INFRA]) {
    const res = await scanRepoForDocOffers(1, repoId, { source, token: 'demo', force: true, now: () => now.getTime() });
    console.log(`  docs offers (repo ${repoId}): ${res}`);
  }
  // acme/infrastructure's LATER look failed (no access; the successful one dated 3 days back): the repo page says Limn can't read its files,
  // while the offers from the earlier successful look stand (docs/REFERENCE-DOCS.md § A repository whose
  // files can't be read). Stamped AFTER the scan — stamped before, the 24 h back-off skips the scan (even
  // forced) and infrastructure's offers never exist.
  await db
    .update(schema.repos)
    .set({ docsOfferScannedAt: day(3), docsOfferFailedAt: min(360), docsOfferFailure: 'no_access' })
    .where(eq(schema.repos.id, INFRA))
    .execute();
}

// ===========================================================================
// THE AI USAGE LEDGER (scripts/seed-demo-ai-usage.ts): Reports → AI usage. One ledger row per run
// seeded above (the agentic seed stubs `recordAiUsage`), #116's earlier auto re-reviews, and twelve
// weeks of history in the Platform workspace.
// ===========================================================================
{
  const { seedDemoAiUsage } = await import('./seed-demo-ai-usage.js');
  const u = await seedDemoAiUsage({ db, schema, now, workspaceId: PLATFORM_WS });
  console.log(`  ai usage: ${JSON.stringify(u)}`);
}

// ===========================================================================
// AI VENDOR SIGNALS (scripts/seed-demo-ai-signals.ts): every seeded PR scanned, a rising mix of AI
// coding tools by person, so the AI adoption report has data. After every PR and commit above.
// ===========================================================================
{
  const { seedDemoAiSignals } = await import('./seed-demo-ai-signals.js');
  const a = await seedDemoAiSignals({ db, schema, now });
  console.log(`  ai signals: ${JSON.stringify(a)}`);
}

// ===========================================================================
// SETTINGS, MERGE STATE AND THE WRITTEN SUMMARIES (scripts/seed-demo-platform.ts) — last, because
// the summaries hash what everything above wrote.
// ===========================================================================
{
  const { seedDemoPlatform } = await import('./seed-demo-platform.js');
  const p = await seedDemoPlatform({ db, schema, now, platformWs: PLATFORM_WS, webWs: WEB_WS });
  console.log(`  platform: ${JSON.stringify(p)}`);
}

await closeDb();
