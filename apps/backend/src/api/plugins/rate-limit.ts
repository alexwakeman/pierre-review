import type { FastifyInstance, FastifyRequest } from 'fastify';
import { config } from '../../config.js';

// ---------------------------------------------------------------------------
// Per-instance request rate limiting.
//
// The point is NOT generic DoS protection — the server listens on loopback — it is
// COST. Several routes here spend real money on someone else's meter on every call:
// an Anthropic completion, an agentic review, a GitHub GraphQL backfill. Those are
// already individually capped (a per-run USD ceiling, a concurrency gate, a credit
// meter, a payload-hash cache), but nothing stopped a caller from issuing the same
// capped request in a loop and multiplying it. This is that missing outer bound.
//
// Hand-rolled rather than @fastify/rate-limit for the same reason as the security
// headers: a new runtime dependency would have to be added to the curated release
// manifest (scripts/build-release.mjs) and the pinned lockfile, and the useful part
// of that plugin is ~40 lines. There is no Redis here and no need for one: the app is
// a single process. The per-run USD caps remain the hard ceilings.
// ---------------------------------------------------------------------------

interface Bucket {
  /** Window start, ms since epoch. */
  start: number;
  count: number;
}

interface Tier {
  /** Human-readable name, used in the log line + the 429 body. */
  name: string;
  /** Max requests per window. */
  limit: number;
  /** Window length in ms. */
  windowMs: number;
}

// A fixed window (not a sliding one) is deliberate: it is O(1) in memory per key,
// and the worst case — 2× the limit across a window boundary — is irrelevant when
// the limits are this far above normal human use.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// ---- The tiers ----
//
// Sized so a person driving the UI hard never sees a 429, while a script in a loop
// hits one within seconds. Every number is overridable via env for a deployment that
// needs to tune (RATE_LIMIT_<TIER>_PER_MIN).
function tier(name: string, perWindow: number, windowMs: number): Tier {
  const raw = process.env[`RATE_LIMIT_${name.toUpperCase().replace(/-/g, '_')}`];
  const n = raw ? Number.parseInt(raw, 10) : NaN;
  return {
    name,
    limit: Number.isFinite(n) && n > 0 ? n : perWindow,
    windowMs,
  };
}

const TIERS = {
  // Anthropic-spending generation. A sprint report, a period report, a themes
  // rebuild, an agentic review or fix. The most
  // expensive thing in the app and the tightest bucket.
  ai: tier('ai', 20, MINUTE),
  // A second, longer window on the same routes: 20/min would still be 1200/hour.
  aiHourly: tier('ai_hourly', 120, HOUR),
  // Writes that hit the GitHub API — posting a review, resolving threads, approving,
  // merging, commenting. Bounded by the tenant's GitHub quota, which is shared and
  // exhaustible, so worth a bucket of its own.
  githubWrite: tier('github_write', 60, MINUTE),
  // Sync triggers. A full backfill is minutes of GraphQL; adding a repo starts one.
  sync: tier('sync', 20, MINUTE),
  // Live GitHub repo search — one upstream call per keystroke burst.
  search: tier('search', 60, MINUTE),
  // GET /api/prs/:id. Looks like a plain read, but under lean storage (the DEFAULT in both
  // modes) each call runs PR_DETAIL_QUERY against GitHub to hydrate the bodies — so a loop
  // over PR ids converts HTTP requests 1:1 into GraphQL requests and drains the tenant's
  // 5,000 points/hour, breaking their sync and write actions for the rest of the hour. A
  // person opens a handful of PRs a minute; 60 leaves enormous headroom while keeping the
  // hourly worst case inside the GitHub budget. Paired with the 60s hydration cache +
  // in-flight coalescing in sync/hydrate-detail.ts, which make repeats free.
  prDetail: tier('pr_detail', 60, MINUTE),
  // Everything else under /api. A generous blanket backstop that also catches a
  // runaway polling loop in the frontend before it becomes a support ticket.
  read: tier('read', 600, MINUTE),
} as const;

// ---- Route → tier classification ----
//
// Matched on the raw path, cheapest checks first. Kept as explicit predicates rather
// than a regex table so each decision is readable and greppable from the route file
// it refers to.
function tierFor(method: string, path: string): readonly Tier[] {
  const mutating = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';

  // ---- "Set up AI": POST /api/ai/runtime/install (LOCAL ONLY) ----
  // FOLLOWING THE TOKEN: no model dollars and no GitHub quota — it runs `npm install` of the pinned
  // AI runtime, ~110 MB of the user's own bandwidth and minutes of a child process. The work is
  // single-flight inside ai/runtime.ts (a second POST joins the running download rather than
  // starting one), so the bucket only bounds how many SSE relays a loop can open. `sync` is the
  // matching shape: "minutes of network work, started by a click". EXACT `===`: `/api/ai` is a
  // family other routes may join, and none of them should inherit this decision.
  if (path === '/api/ai/runtime/install') return [TIERS.sync];
  // "Set up" for local bot-comment scoring: the same shape (npm install + ~150 MB of model files
  // over the user's own bandwidth, single-flight in ml/runtime.ts), the same bucket, spelled exactly.
  if (path === '/api/ml/install') return [TIERS.sync];
  // THE CODEX SIGN-IN (api/routes/ai-codex.ts, LOCAL ONLY): a POST starts (or cancels, or signs out)
  // a `codex app-server` process that talks to OpenAI's sign-in service — no model, no GitHub, but a
  // child process and a network round trip per press. Single-flight in ai/codex/login.ts; `sync` is
  // the "process + network, started by a click" bucket. The GET is the SPA's poll: read, DB-free.
  if (mutating && (path === '/api/ai/codex/login' || path === '/api/ai/codex/login/cancel' || path === '/api/ai/codex/logout')) {
    return [TIERS.sync];
  }
  // THE CLAUDE SPEND BUDGET: GET/PUT /api/ai/budget (ai/budget.ts). FOLLOWING THE TOKEN: no model
  // call and no GitHub call. The PUT is one validated UPDATE of one column; the GET (the header's usage
  // item polls it every ~2 minutes) reads the ledger and may START the usage probe in the background,
  // which is single-flight and at most once per 5 minutes inside ai/budget.ts — a loop cannot
  // multiply it. `read`, decided rather than inherited; EXACT `===`.
  if (path === '/api/ai/budget') return [TIERS.read];
  // REPORTS → AI USAGE: GET /api/ai/usage-report (api/routes/ai-usage-report.ts). FOLLOWING THE TOKEN:
  // the ledger and the run tables read back — no model, no GitHub, and it never starts the usage
  // probe. `read`, decided; EXACT `===`.
  if (path === '/api/ai/usage-report') return [TIERS.read];
  // THE SANDBOX RUNTIME STATUS: GET /api/sandbox/runtime (api/routes/sandbox-settings.ts). FOLLOWING THE
  // TOKEN: no model, no GitHub — two or three local CLI processes (`docker version`, `docker info`), and
  // the answer is cached RUNTIME_STATUS_TTL_MS server-side so a loop cannot multiply them. `read`,
  // decided; EXACT `===` (`/api/sandbox` is a family other routes may join).
  if (path === '/api/sandbox/runtime') return [TIERS.read];
  // THE RUNNING SANDBOXES + "STOP ALL": GET /api/sandbox/running, POST /api/sandbox/stop-all (same file).
  // FOLLOWING THE TOKEN: no model, no GitHub — a few local CLI processes (`docker ps`, `docker rm`) for
  // this install's labelled sandboxes; the SPA reads them on the reader's click only. `read`, decided;
  // EXACT `===`.
  if (path === '/api/sandbox/running' || path === '/api/sandbox/stop-all') return [TIERS.read];
  // THE AI PROVIDER CHOICE: PUT /api/ai/provider (api/routes/ai-provider.ts). One validated UPDATE of
  // one column, held in memory — no model, no GitHub, no process. `read`, decided; EXACT `===`.
  if (path === '/api/ai/provider') return [TIERS.read];
  // THE EFFORT LEVEL: PUT /api/ai/effort (same file, same shape: one validated UPDATE of one column,
  // held in memory — no model, no GitHub, no process). `read`, decided; EXACT `===`.
  if (path === '/api/ai/effort') return [TIERS.read];
  // THE RUN PROFILES: PUT /api/ai/run-profiles (same file, same shape: one validated UPDATE of one JSON
  // column, held in memory — no model, no GitHub, no process). `read`, decided; EXACT `===`.
  if (path === '/api/ai/run-profiles') return [TIERS.read];
  // "USE MY API KEYS FIRST": PUT /api/ai/api-key (same file, same shape: one boolean column, held in
  // memory — no model, no GitHub, no process). `read`, decided; EXACT `===`.
  if (path === '/api/ai/api-key') return [TIERS.read];
  // DISK SPACE: GET /api/storage/clones (api/routes/storage.ts). A walk of the local clone cache,
  // cached for a minute inside review/worktree-gc.ts — no model, no GitHub. `read`, decided; EXACT `===`.
  if (path === '/api/storage/clones') return [TIERS.read];

  // ---- Workspace CRUD: `read`, RECORDED rather than inherited ----
  //
  // The six surviving routes (list / create / rename+reassign / delete / move-one-repo-in /
  // PUT :id/pending-mute) are pure local database work: a membership upsert on (account_id,
  // repo_id), a rename, a re-home of repos and reviewer rows to Default, and — since the Pending
  // mute — one boolean UPDATE on `workspaces` plus a bounded delete/insert over
  // `pending_muted_repos` inside the workspace's own membership. Nothing behind any of them calls
  // GitHub and nothing behind them calls an LLM — assignment still writes ONE membership row and
  // nothing else (`repos.inbox_watch` is dropped; there is no second visibility column left to
  // set, and the mute is not one: it changes no screen's population, only whether a row may claim
  // the reader's turn), and the sync scheduler picks the repo up on its own cron rather than on
  // this request. So `read` is the same
  // answer the fall-through at the bottom of this function would give, and it is spelled out
  // anyway: the two documented mistakes in this file were both a route whose tier was never
  // decided, only inherited. An explicit line makes the next reader's question "is this still
  // true?" instead of "did anyone look?".
  //
  // Written as an exact match plus a `/`-terminated prefix, NOT a bare
  // `startsWith('/api/workspaces')` and emphatically not `startsWith('/api/workspace')`:
  // the `/api/workspace-metrics` family is a SIBLING vocabulary, and a loose prefix over two
  // sibling vocabularies is precisely how one silently swallows the other.
  // ⚠ THREE WORKSPACE ROUTES SPEND THE CUSTOMER'S TRACKER QUOTA, so they are decided ABOVE the
  // `read` line below, by exact shape (tracker/routes.ts):
  //   PUT /api/workspaces/:id/tracker              saving a tracker or token KICKS the ticket
  //                                                worker for the account (up to 40 reads);
  //   GET /api/workspaces/:id/tracker/jira-fields  the Settings connection check — one call to
  //                                                the customer's Jira with the saved token.
  //   GET /api/workspaces/:id/tracker/linear-check the Linear connection check — one call to
  //                                                Linear with the saved key.
  //   GET /api/workspaces/:id/tracker/notion-schema the Notion mapping read — the saved database's
  //                                                schema (+ ≤ 3 related databases) with the saved token.
  // All four take the 60/min `search` bucket, the "one upstream call per request" tier. The plain
  // `GET …/tracker` is DB-only and stays on `read` with the rest of the family.
  if (method === 'PUT' && /^\/api\/workspaces\/\d+\/tracker$/.test(path)) return [TIERS.search, TIERS.read];
  // POST …/tracker/copy ("Copy from another workspace", tracker/copy.ts) is DB-only itself, but like
  // the PUT it KICKS the ticket worker with the copied token → `search`. Its GET …/copy-sources is a read.
  if (method === 'POST' && /^\/api\/workspaces\/\d+\/tracker\/copy$/.test(path)) return [TIERS.search, TIERS.read];
  if (!mutating && /^\/api\/workspaces\/\d+\/tracker\/(jira-fields|linear-check|notion-schema)$/.test(path)) {
    return [TIERS.search, TIERS.read];
  }
  // SONARCLOUD (sonar/routes.ts): "Test connection" calls SonarCloud with the saved token (one call
  // for the organization + one per repo, ≤ 20) — a THIRD-PARTY quota, so `search`. GET/PUT
  // `…/sonar` are DB-only and fall to `read` on the next line, decided rather than inherited.
  if (method === 'POST' && /^\/api\/workspaces\/\d+\/sonar\/check$/.test(path)) return [TIERS.search, TIERS.read];
  // FIGMA (figma/routes.ts): "Test token" calls Figma's API with the saved token (one call). `…/figma` GET/PUT are
  // DB-only and fall to `read`.
  if (method === 'POST' && /^\/api\/workspaces\/\d+\/figma\/check$/.test(path)) return [TIERS.search, TIERS.read];
  // WIKI CREDENTIALS (reference-docs/wiki/routes.ts): "Test connection" is one read of the customer's
  // Confluence with the saved token → `search`. GET/PUT `…/wiki-credentials` are DB-only → `read` below.
  if (method === 'POST' && /^\/api\/workspaces\/\d+\/wiki-credentials\/check$/.test(path)) return [TIERS.search, TIERS.read];
  // RUN AUTO REVIEWS NOW / RETRY (review/claude-review/auto-settings.ts): one press can queue up to a
  // day's cap of agentic model runs on the reader's own Claude or Codex — `ai` + `aiHourly`, decided
  // ABOVE the family's `read` line, by exact shape. The GET/PUT `…/auto-review` stay `read`.
  if (method === 'POST' && /^\/api\/workspaces\/\d+\/auto-review\/sweep$/.test(path)) return [TIERS.ai, TIERS.aiHourly];
  // SANDBOX SETTINGS (api/routes/sandbox-settings.ts): GET/PUT `…/sandbox`, POST `…/sandbox/check`
  // (BOUNDED walks of the reader's Claude projects and clones, git config read as text), GET
  // `…/sandbox/compose-files` and `…/sandbox/project-skills` (`git ls-tree` in Limn's OWN clone cache,
  // lazy fetch OFF: local processes, no network) and the "Always allow" hosts — DB + local disk, no GitHub, no model. `read` on the next
  // line, decided (rate-limit.test.ts).
  if (path === '/api/workspaces' || path.startsWith('/api/workspaces/')) return [TIERS.read];

  // ---- Per-account settings writes: `read`, RECORDED rather than inherited ----
  //
  // POST /api/me/large-pr-threshold — the large-PR flag's code-churn threshold. One schema-
  // validated UPDATE of one integer column on one row. No GitHub call, no model call, no fold:
  // following the token, there is no token. `read` is the same answer the fall-through at the
  // bottom of this function would give, and it is spelled out anyway for this file's stated
  // reason — the two documented mistakes here were both a route whose tier was never decided,
  // only inherited.
  //
  // EXACT `===`. `/api/me` is a family with an export, an account deletion and a data-subject
  // GET in it, so a `startsWith('/api/me/')` would sweep all of them into one bucket — and a
  // `startsWith('/api/me')` is worse still: it ALSO matched `/api/mention-candidates` (deleted
  // 2026-10-22), and will match the next sibling spelled that way. That is this file's recorded near-miss failure, one character away.
  if (path === '/api/me/large-pr-threshold') return [TIERS.read];

  // PUT /api/me/blast-radius-config — the blast-radius reading settings. Same shape and same
  // answer as the threshold above: one schema-validated UPDATE of one column on one row, no
  // GitHub call and no model call. Recorded rather than inherited for the same reason, and with
  // the same EXACT `===` for the same near-miss.
  if (path === '/api/me/blast-radius-config') return [TIERS.read];

  // PUT /api/me/my-turn-settings — the My Turn settings (types shown, their order, the Do next
  // weights). The same shape and the same answer again: one validated UPDATE of one column on one
  // row plus an in-process cache drop, no GitHub call and no model call. Recorded, with the same
  // EXACT `===` for the same near-miss.
  if (path === '/api/me/my-turn-settings') return [TIERS.read];
  // PUT /api/me/tool-switches — Settings → Features, AI and Bot comment analysis. One UPDATE; downloads
  // nothing (the install routes do, after the reader confirms). No GitHub, no model.
  if (path === '/api/me/tool-switches') return [TIERS.read];

  // GET /api/my-turn/pushed-since/:prId — the expanded "N commits since you …" list on a Pushed
  // since card. FOLLOWING THE TOKEN: two DB reads over synced `commits`/`reviews`/comments, no
  // GitHub call, no model. Recorded, EXACT pattern, so a future live variant is not inherited.
  if (/^\/api\/my-turn\/pushed-since\/\d+$/.test(path)) return [TIERS.read];

  // PUT /api/me/feature-settings — Settings → Features (which sidebar destinations show). One
  // validated UPDATE plus DB-only reads; no GitHub, no model. Recorded, EXACT `===`.
  if (path === '/api/me/feature-settings') return [TIERS.read];

  // POST /api/me/review-suggestion/dismiss — Pending's one-time AI review card, dismissed for good.
  // One UPDATE of one account column; no GitHub, no model (the card's Run goes through the review
  // start route, which keeps its own tier). Recorded, EXACT `===`.
  if (path === '/api/me/review-suggestion/dismiss') return [TIERS.read];

  // PUT / DELETE /api/my-turn/dismissals/:kind/:id — dismiss or bring back one My Turn entry. One
  // ownership read and one upsert/delete on a tiny table; no GitHub call, no model call. Recorded
  // rather than inherited, and spelled with the `/`-terminated prefix: `/api/my-turn` itself (the
  // inbox GET) is a sibling that must keep its own decision.
  if (path.startsWith('/api/my-turn/dismissals/')) return [TIERS.read];

  // ---- Period reports (must sit ABOVE the /api/pro/ AI-tier catch-all) ----
  // (The stored period-report family — `…/insights/reports`, `…/reports/:periodKey`,
  // `…/reports/:periodKey/generate` — and `…/insights/month-to-date` were REMOVED 2026-11-08 with
  // the AI write-up. Their paths now 404 wherever the catch-all below tiers them.)
  // GET /api/pro/insights/period-series — THE Reports chart: one metric scan and one lane scan per
  // period (≤ 12 each), live on every read, DB only. DECIDED, not inherited: the `/api/pro/`
  // catch-all's GET→`read` branch would park it on the 600/min blanket bucket.
  if (!mutating && path === '/api/pro/insights/period-series') {
    return [TIERS.search, TIERS.read];
  }

  // ---- Bot behaviour depth (must sit ABOVE the /api/pro/ AI-tier catch-all) ----
  // GET /api/pro/bot-behaviour — the workspace behaviour rollup, MOVED from core's
  // /api/bot-behaviour behind the `botDepth` entitlement (plan P0.2). DECIDED, not inherited from
  // the /api/pro/ catch-all's GET→read branch: per request it computes every bot's TTFR /
  // follow-up / week×hour heatmap plus trends, anomalies, overlap and the ML label fold over the
  // whole window — the same shape of cost as the flagging/volume family
  // beside it (this process's event loop and this database, not GitHub quota and not Anthropic),
  // so it borrows the same 60/min `search` bucket rather than the 600/min blanket one. (In core
  // it sat on the blanket `read` fall-through — that was the inherited tier this file warns
  // about, corrected in the move.) The SPA fires it once per Bots view on the 5-min sync cadence.
  if (!mutating && path === '/api/pro/bot-behaviour') return [TIERS.search, TIERS.read];

  // ---- The peer-cohort benchmark (must sit ABOVE the /api/pro/ AI-tier catch-all) ----
  // GET /api/pro/bot-benchmark — the plugin's projection of the bundled distribution artifact.
  //
  // FOLLOWING THE TOKEN, NOT THE SENTENCE. "This route is DB-only" is not even true in the
  // reassuring direction here: it touches no database, no GitHub and no Anthropic, which makes the
  // naive read "it is free, put it on the 600/min blanket". It is not free, and the cost sits
  // somewhere unusual — THE RESPONSE BODY IS THE WORK. MEASURED against today's corpus: the
  // manifest alone is 16 KB, a 24-cell request of refused cells is 44 KB, and a FITTED cell is
  // ~10 KB, so a capped request at full panel size is ~260 KB of JSON.stringify on the event loop
  // and straight onto the socket (no @fastify/compress is registered in this backend, so the JSON
  // size IS the wire size for whatever the edge does not gzip). At 600/min that is ~150 MB/min
  // from one account; at 60/min it is 15 MB/min — the same order as the flagging/volume/behaviour
  // reads beside it, and the same shape of cost, so the same bucket by the identical argument.
  //
  // The CELL CAP bounds the work per request; this tier bounds the request count. Complementary,
  // neither a substitute — and the cap is part of THIS decision, not a separate nicety: without
  // it a single request can name every cell in the artifact and the arithmetic above is wrong by
  // an order of magnitude.
  //
  // EXACT `===`, never a prefix. The family has one member and must keep one: a `startsWith`
  // on `/api/pro/bot-b…` is one sibling away from swallowing `/api/pro/bot-behaviour`, which is
  // the near-miss failure this file has already recorded three times.
  //
  // ⚠ STANDING INVARIANT, WRITTEN BEFORE THE FOLD EXISTS: if this route ever grows a customer-side
  // PLACEMENT leg (a per-repo × vendor read of the tenant's own PRs), the tier must be re-decided
  // IN THAT SAME CHANGE. `/api/attention` moved its tier only after the fold had landed.
  //
  // THE FOLD LANDED, AND IT LANDED AS A SIBLING PATH RATHER THAN A LEG — so the invariant is
  // honoured by the line BELOW, decided here, in the same change. Both stay EXACT `===` matches
  // (see the near-miss note above); an `===` on the parent cannot swallow the child, and a
  // `startsWith` on either would be one sibling away from the failure this file has recorded three
  // times.
  if (!mutating && path === '/api/pro/bot-benchmark') return [TIERS.search, TIERS.read];

  // GET /api/pro/bot-benchmark/placement — the CUSTOMER side: the caller's own (repository ×
  // vendor) metric vector, folded over the corpus's populations, placed in an activity band and
  // compared against the cell.
  //
  // FOLLOWING THE TOKEN. Its parent route's cost is its RESPONSE BODY; this one's cost is a
  // DATABASE FOLD, and the two arguments are unrelated — which is exactly why the tier is spelled
  // separately instead of being read across from the line above. Per request it reads, for up to
  // BOT_BENCHMARK_MAX_PLACEMENT_REPOS (12) repositories: one windowed merged-PR count, up to
  // `walk_budget` (≤150) pull-request rows, and every review thread, review comment, PR comment
  // and review body hanging off them — then folds thirteen metrics per (repository × automated
  // reviewer) pair. That is the same shape of cost as the flagging/volume/bot-behaviour family
  // beside it (this process's event loop and this database, not GitHub quota and not Anthropic),
  // so it takes the same 60/min `search` bucket by the identical argument, and emphatically NOT
  // the `/api/pro/` catch-all's 600/min GET→read branch, which is what it would silently inherit.
  //
  // The REPOSITORY CAP bounds the work per request; this tier bounds the request count.
  // Complementary, neither a substitute — and the cap is part of THIS decision, not a separate
  // nicety: without it one request folds an entire workspace and the arithmetic above is wrong by
  // whatever a tenant's repository count happens to be.
  //
  // It must NEVER grow a GENERATION leg — there
  // is no model anywhere in this feature and its anomaly sentences are templated.
  if (!mutating && path === '/api/pro/bot-benchmark/placement') {
    return [TIERS.search, TIERS.read];
  }

  // ---- Synthesis (must sit ABOVE the /api/pro/ AI-tier catch-all) ----
  // ONE endpoint, two verbs, two costs (plan P2.1):
  //   POST /api/pro/synthesis  the generate path — one Haiku call behind a payload-hash $0 cache,
  //                            plus the input fold below. The catch-all's `generates` branch
  //                            would land it on `ai` anyway; spelled here so the family's two
  //                            tiers are DECIDED together (this file's failure mode is a tier
  //                            nobody re-examined).
  //   GET  /api/pro/synthesis  the free cached read — but it recomputes the payload hash from
  //                            `getSynthesisInput`, i.e. it re-runs the drill-down's own
  //                            population fold (the flagging kind's ≤50k-row label scan, the
  //                            volume kind's merged-PR walk). That is the flagging/volume/
  //                            bot-behaviour shape of cost — this process's event loop and this
  //                            database, not GitHub and not Anthropic — so it borrows the same
  //                            60/min `search` bucket, NOT the catch-all's 600/min GET→read
  //                            branch. It must NEVER grow a generation leg.
  if (path === '/api/pro/synthesis') {
    if (mutating) return [TIERS.ai, TIERS.aiHourly];
    return [TIERS.search, TIERS.read];
  }

  // ---- Chronology pointers (must sit ABOVE the /api/pro/ AI-tier catch-all) ----
  // The synthesis shape and costs exactly: POST is one Haiku call behind a payload-hash $0 cache
  // (the `ai` pair); the free GET re-runs the whole Chronology fold (`getFlowCourts` — the lane
  // resolver plus chunked action scans over every merge in the window) plus the exemplar text
  // reads to recompute the hash for its `stale` probe, so it takes `search`, never the
  // catch-all's 600/min GET→read branch. The GET must never grow a generation leg.
  if (path === '/api/pro/flow-pointers') {
    if (mutating) return [TIERS.ai, TIERS.aiHourly];
    return [TIERS.search, TIERS.read];
  }

  // ---- The Slack digest family (must sit ABOVE the /api/pro/ AI-tier catch-all) ----
  // TWO paths under one prefix with OPPOSITE costs, which is exactly the shape the catch-all gets
  // wrong: it tiers on the VERB, so both of these are mutating and both would land on the 20/min
  // `ai` bucket — right for one of them and wrong for the other.
  //
  //   PUT/DELETE
  //   /api/pro/slack/target       ONE workspace's delivery config (plugin 0030; narrowed to a
  //                               single workspace when the picker was removed). A `?workspace=`
  //                               resolution plus ONE upsert or ONE delete on one small table. No
  //                               model, no GitHub: following the token, there is no token.
  //                               `read`, decided — it is a SETTINGS WRITE, and the file already
  //                               records that a settings write is a settings write at every depth
  //                               (the `/api/pro/settings/workspace` note below). ⚠ THE PATH IS
  //                               SINGULAR NOW. The plural `/targets` is DELETED; a stale client
  //                               calling it 404s, which is the catch-all's problem, not a tier's.
  //   POST /api/pro/slack/test    "Send test" — and it is NOT a probe. It runs the SAME billed
  //                               path the cron does: `refreshSprintReport` (one Haiku call unless
  //                               the payload hash is unchanged), then an outbound POST to a user-supplied host. It stays
  //                               on `ai` + `aiHourly` — where the catch-all would have put it
  //                               anyway, spelled here so the family's two tiers are DECIDED
  //                               together rather than one of them being inherited. ⚠ It takes ONE
  //                               `?workspace=` and must never fan out over the whole selection: a
  //                               test button that generated twelve reports would be the most
  //                               expensive control in the app.
  //
  // Anchored on exact paths. A `startsWith('/api/pro/slack')` would be one sibling away from
  // swallowing whatever this family grows next — the near-miss failure this file has recorded
  // three times.
  if (path === '/api/pro/slack/target') return [TIERS.read];
  if (mutating && path === '/api/pro/slack/test') return [TIERS.ai, TIERS.aiHourly];

  // ---- The issue tracker's PR routes (CORE since apiVersion 23 — tracker/routes.ts) ----
  // GET /api/prs/:id/tracker-ticket answers a STORED row, but a ticket the worker never reached is
  // read ONCE from the customer's tracker with the workspace's saved token — a THIRD-PARTY quota
  // (Jira Cloud rate limits per user) and up to a 10s wait. `POST …/refresh` re-reads it now and
  // `PUT …/ac-field` saves the criteria field and re-reads it: one upstream call each. Following
  // the token: theirs, not ours, so the 60/min `search` bucket. Anchored at BOTH ends, so a sibling
  // `/api/prs/:id/*` route is not swept in — and the segment is `tracker-ticket`, never a prefix of
  // `ticket-reviews` (the ticket review's own, `read`-tier family below).
  // ---- SonarCloud's PR routes (sonar/routes.ts), anchored at BOTH ends ----
  //   GET  /api/prs/:id/sonar          the STORED snapshot, no SonarCloud call        → read
  //   POST /api/prs/:id/sonar/refresh  reads SonarCloud now (issues, hotspots, gate, rules,
  //                                    flagged lines — up to ~100 calls on THEIR quota;
  //                                    + ONE GitHub REST read when SonarCloud analysed
  //                                    another sha, to check it is the head's merge commit) → search
  //   POST /api/prs/:id/sonar/post     ONE GitHub comment                            → github_write
  if (!mutating && /^\/api\/prs\/\d+\/sonar$/.test(path)) return [TIERS.read];
  if (method === 'POST' && /^\/api\/prs\/\d+\/sonar\/refresh$/.test(path)) return [TIERS.search, TIERS.read];
  if (method === 'POST' && /^\/api\/prs\/\d+\/sonar\/post$/.test(path)) return [TIERS.githubWrite];
  // ---- SEQUENCE DIAGRAMS (review/diagrams/routes.ts, LOCAL ONLY), anchored at BOTH ends ----
  //   GET  /api/prs/:id/sequence-diagrams          stored rows, no model                → read
  //   POST /api/prs/:id/sequence-diagrams/redraw   queues ONE Sonnet 5.6 agent run         → ai + ai_hourly
  //   GET  /api/sequence-diagrams/story            stored rows, no model                → read
  //   POST /api/sequence-diagrams/story/redraw     queues ONE Sonnet 5.6 agent run         → ai + ai_hourly
  if (!mutating && /^\/api\/prs\/\d+\/sequence-diagrams$/.test(path)) return [TIERS.read];
  if (method === 'POST' && /^\/api\/prs\/\d+\/sequence-diagrams\/redraw$/.test(path)) return [TIERS.ai, TIERS.aiHourly];
  if (!mutating && path === '/api/sequence-diagrams/story') return [TIERS.read];
  if (method === 'POST' && path === '/api/sequence-diagrams/story/redraw') return [TIERS.ai, TIERS.aiHourly];

  // ---- REFERENCE DOCS (reference-docs/routes.ts, LOCAL ONLY), anchored at BOTH ends ----
  //   POST   /api/docs/upload           stores a file (≤ 25 MB) + queues ONE Sonnet 5.6 build  → ai + ai_hourly
  //   POST   /api/docs/url              queues ONE build (which fetches the page)            → ai + ai_hourly
  //   POST   /api/docs/:id/rebuild      queues ONE build                                     → ai + ai_hourly
  //   POST   /api/docs/chat             ONE Sonnet 5.6 agent answer                            → ai + ai_hourly
  //   POST   /api/docs/story-alignment  ONE Haiku shortlist + ONE Sonnet 5.6 read of a story   → ai + ai_hourly
  //   GET    /api/docs/story-alignment  the stored runs (DB + disk)                          → read
  //   GET    /api/docs/search           full-text search of the library (DB only)            → read
  //   everything else (list, tree, section, stream, cancel, delete, chats, settings)         → read
  // The upload's bytes ride the same `ai` bucket: twenty 25 MB files a minute is far past a person
  // adding reference material, and a script hits the hourly window long before the disk notices.
  if (method === 'POST' && (path === '/api/docs/upload' || path === '/api/docs/url' || path === '/api/docs/chat' || path === '/api/docs/story-alignment')) {
    return [TIERS.ai, TIERS.aiHourly];
  }
  if (method === 'POST' && /^\/api\/docs\/\d+\/rebuild$/.test(path)) return [TIERS.ai, TIERS.aiHourly];
  // WIKI SOURCES (reference-docs/wiki/routes.ts): adding a Confluence page and "Refresh now" read the
  // CUSTOMER'S Confluence quota with the saved token (a page, its tree, a CQL search) and may run the
  // build's model → search + ai + ai_hourly. (The credentials routes sit with the workspace family above.)
  if (method === 'POST' && (path === '/api/docs/wiki' || /^\/api\/docs\/\d+\/refresh$/.test(path))) {
    return [TIERS.search, TIERS.ai, TIERS.aiHourly];
  }
  // THE ADD-DOCUMENTS WIZARD (same file): the two COUNTS read the source and run no model —
  //   POST /api/docs/wiki/preflight     the root + its page tree, on the customer's Confluence / Notion
  //   POST /api/docs/github/preflight   the repository + its file tree, on the reader's GitHub quota
  // → search + read; adding a GitHub folder (`POST /api/docs/github`) reads GitHub AND queues a build
  // → search + ai + ai_hourly. Spelled EXACTLY here, above the family's `read` line: these GitHub reads
  // never reach the `hitsGithub` alternation below (that is the GitHub WRITE bucket, and this family
  // returns first).
  // The wizard's "From your repositories" (`POST /api/docs/offers/check`, reference-docs/repo-offers-routes.ts)
  // looks at up to DOCS_FROM_REPOS_SCAN_MAX repositories' trees on the reader's GitHub quota (a stored scan
  // is reused) and runs no model → search + read, like the preflights. EXACT `===`.
  if (
    method === 'POST' &&
    (path === '/api/docs/wiki/preflight' || path === '/api/docs/github/preflight' || path === '/api/docs/offers/check')
  )
    return [TIERS.search, TIERS.read];
  // THE DOCS OFFERS' ADD (reference-docs/repo-offers-routes.ts): each chosen folder is read on GitHub and
  // its build queued, exactly as `POST /api/docs/github` → search + ai + ai_hourly. Its "Not now"
  // (`/api/docs/offers/dismiss`) is DB only and falls to the family's `read` line.
  if (method === 'POST' && (path === '/api/docs/github' || path === '/api/docs/offers/add')) return [TIERS.search, TIERS.ai, TIERS.aiHourly];
  if (path === '/api/docs' || path.startsWith('/api/docs/')) return [TIERS.read];
  if (/^\/api\/workspaces\/\d+\/docs-settings$/.test(path)) return [TIERS.read];
  if (!mutating && /^\/api\/prs\/\d+\/tracker-ticket$/.test(path)) return [TIERS.search, TIERS.read];
  if (method === 'POST' && /^\/api\/prs\/\d+\/tracker-ticket\/refresh$/.test(path)) {
    return [TIERS.search, TIERS.read];
  }
  if (method === 'PUT' && /^\/api\/prs\/\d+\/tracker-ticket\/ac-field$/.test(path)) {
    return [TIERS.search, TIERS.read];
  }
  // POST …/tracker-ticket/resolve — the Story check's paste box: up to TICKET_REFS_MAX tickets a
  // person named, each read from the customer's tracker (or GitHub, for GitHub Issues) with the
  // workspace's credential. Their quota, so `search`. Exact segment `resolve`.
  if (method === 'POST' && /^\/api\/prs\/\d+\/tracker-ticket\/resolve$/.test(path)) {
    return [TIERS.search, TIERS.read];
  }
  // POST /api/ticket-links — the Open PRs cards' ticket row, ONE request per board: DB-only
  // detection plus the STORED ticket rows; a detected ticket with no row kicks the background
  // worker, which spends the customer's tracker quota — so `search`, not `read`. A POST only
  // because it carries a list of PR ids. EXACT `===`.
  if (path === '/api/ticket-links') return [TIERS.search, TIERS.read];
  // GET /api/ticket-merged-prs — the stacks' "Merged (n)" panel: DB-only (stored rows joined to
  // pull_requests), no tracker call. `read`, DECIDED rather than inherited.
  if (!mutating && path === '/api/ticket-merged-prs') return [TIERS.read];
  // GET /api/ticket-prs — the ticket tab: stored ticket rows joined to PRs, DB-only.
  if (!mutating && path === '/api/ticket-prs') return [TIERS.read];
  // GET /api/releases — This Sprint → Releases: the release check over stored tags, ranges and ticket
  // rows (db/release-check.ts). DB only, never a GitHub or tracker call. `read`, DECIDED; EXACT `===`
  // (the release WRITES will be their own paths with their own tiers).
  if (!mutating && path === '/api/releases') return [TIERS.read];
  // GET /api/releases/:id — one stored release (its notes and step results). DB only.
  if (!mutating && /^\/api\/releases\/\d+$/.test(path)) return [TIERS.read];
  // POST /api/releases/refresh — Refresh: re-reads the held tickets from the tracker (the customer's
  // quota, as every tracker call → `search`). No GitHub call.
  if (method === 'POST' && path === '/api/releases/refresh') return [TIERS.search];
  // POST /api/releases/older-tags — "Show 50 more": raises one repo's older band (in memory) and starts
  // the background scan, which reads more history (GitHub quota) and their tickets (tracker quota).
  // "Network work started by a click" → `sync`. EXACT `===`.
  if (method === 'POST' && path === '/api/releases/older-tags') return [TIERS.sync];
  // POST /api/releases/preview — the "Create release…" dialog: a model summary per story when AI is on
  // (model dollars, the reader's click) → `ai` + `ai_hourly`; no GitHub or tracker call.
  if (method === 'POST' && path === '/api/releases/preview') return [TIERS.ai, TIERS.aiHourly];
  // POST /api/releases — Confirm: re-reads every ticket from the tracker (the customer's quota, as every
  // tracker call → `search`) and writes release tags, pre-releases and tracker comments (`github_write`).
  if (method === 'POST' && path === '/api/releases') return [TIERS.search, TIERS.githubWrite];
  // A TRACKER WRITE (tracker/status-change.ts): GET /api/ticket-status/transitions (one or two
  // Jira calls, on the picker's open) and POST /api/ticket-status (the transition + its re-read) both
  // spend the customer's Jira quota with the saved token → `search`, as every other tracker call.
  // EXACT `===`, method-checked.
  if (!mutating && path === '/api/ticket-status/transitions') return [TIERS.search, TIERS.read];
  if (method === 'POST' && path === '/api/ticket-status') return [TIERS.search, TIERS.read];
  // The other tracker write (tracker/ticket-update.ts): the plan's ticket update — an editmeta read
  // and one Jira PUT, the same spend as a transition. Its GET …/current is the stored copy, DB only.
  if (method === 'POST' && path === '/api/ticket-update') return [TIERS.search, TIERS.read];
  if (!mutating && path === '/api/ticket-update/current') return [TIERS.read];
  // The assignee picker (tracker/assignee.ts): GET /api/ticket-assignees lists the tracker's
  // assignable people (Jira / Linear quota with the saved token, or the reader's GitHub quota) on
  // the picker's open → `search`. POST /api/ticket-assignee is a WRITE on that tracker — on GitHub
  // Issues a GitHub write — so `search` + `github_write`. EXACT `===`, method-checked.
  if (!mutating && path === '/api/ticket-assignees') return [TIERS.search, TIERS.read];
  if (method === 'POST' && path === '/api/ticket-assignee') return [TIERS.search, TIERS.githubWrite];

  // ---- AI generation ----
  // (The annotations routes — the blast-radius impact note — are REMOVED, 2026-10-30.)
  //
  // Two shapes: the Pro plugin's /api/pro/* generators, and the Claude Review
  // family, which for back-compat kept the pre-plugin paths (/api/prs/:id/
  // claude-review, /api/claude-reviews/*, /api/claude-findings/*) and so does NOT
  // sit under /api/pro/. Both are matched here.
  // Claude Review CHAT (`/api/claude-reviews/:reviewId/chat`), matched EXPLICITLY so a later edit
  // to the family rules below cannot quietly move it: every POST is one billed agent turn (`ai`),
  // the GET is a stored-history read.
  // TICKET REVIEW (review/ticket-review/routes.ts), matched EXPLICITLY by exact path — it sits
  // outside both families above and below, so the verb alone would park its reads on `ai`:
  //   POST /api/ticket-reviews                          starts agent runs        → ai + ai_hourly
  //   POST /api/ticket-reviews/states                   batched DB + plugin rows → read
  //   POST /api/ticket-reviews/:id/post                 one GitHub comment       → github_write
  //   POST /api/ticket-reviews/:id/cancel               stops a queued/running run → read
  //   GET  …/:id, …/:id/stream, /api/prs/:id/ticket-reviews                      → read
  //   GET/POST/DELETE …/:id/confirmations[/:cid]  "Confirmed by hand", DB only   → read
  if (path === '/api/ticket-reviews' && mutating) return [TIERS.ai, TIERS.aiHourly];
  if (path === '/api/ticket-reviews/states') return [TIERS.read];
  if (mutating && /^\/api\/ticket-reviews\/\d+\/post$/.test(path)) return [TIERS.githubWrite];
  if (path.startsWith('/api/ticket-reviews')) return [TIERS.read];
  // STORY LABEL RUN (Reports → Stories; path kept from the retired Story health), EXACT paths:
  //   POST /api/story-health/label          starts ONE label run (≤150 Haiku calls) → ai + ai_hourly
  //   POST /api/story-health/label/cancel   stops spend, spends nothing             → read
  //   GET  /api/story-health/label          the account's run (memory)              → read
  if (path === '/api/story-health/label' && mutating) return [TIERS.ai, TIERS.aiHourly];
  if (path === '/api/story-health/label/cancel') return [TIERS.read];
  if (path === '/api/story-health/label') return [TIERS.read];
  // THIS SPRINT (Activity → This Sprint), matched EXPLICITLY by exact path, FOLLOWING THE TOKEN:
  //   POST /api/sprint-stories/refresh               kicks a third-party tracker read  → search + read
  //                                                  … and, with AI on (local), may start ≤ 3 ticket
  //                                                  checks (agent runs)                 → search + ai + ai_hourly
  //   POST /api/sprint-graph/ask                     ONE Haiku completion per turn       → ai + ai_hourly
  //   GET  /api/sprint-graph, GET …/token, PUT …/statuses, GET /api/ticket-story       → read
  // ("Check against code" — POST /api/sprint-stories/assess and its assessments/repos routes — is
  // REMOVED; nothing answers those paths any more.)
  if (mutating && path === '/api/sprint-stories/refresh') {
    return config.aiEnabled ? [TIERS.search, TIERS.ai, TIERS.aiHourly] : [TIERS.search, TIERS.read];
  }
  if (mutating && path === '/api/sprint-graph/ask') return [TIERS.ai, TIERS.aiHourly];
  // REPORTS → DOWNLOAD REPORT (docs/AI-ADOPTION-REPORT.md § Routes), matched EXACTLY, FOLLOWING THE TOKEN:
  //   GET  /api/reports/ai-adoption              DB only, but one request runs the period metrics,
  //                                              Chronology and the bot analytics twice each, the usage
  //                                              ledger four times and a merged-PR scan with its
  //                                              signals and approvals                → search + read
  //   POST /api/reports/ai-adoption/commentary   ONE completion per slide (≤ 8 per download, under
  //                                              the 20/min `ai` bucket)              → ai + ai_hourly
  if (!mutating && path === '/api/reports/ai-adoption') return [TIERS.search, TIERS.read];
  if (mutating && path === '/api/reports/ai-adoption/commentary') return [TIERS.ai, TIERS.aiHourly];
  if (
    path === '/api/sprint-graph' ||
    path === '/api/sprint-graph/token' ||
    path === '/api/sprint-stories/statuses' ||
    path === '/api/ticket-story'
  ) {
    return [TIERS.read];
  }
  // CI REVIEW (review/ci-review/routes.ts), matched EXPLICITLY by exact path for the same reason:
  //   POST /api/ci-reviews          starts an agent run (reads the head's checks + logs) → ai + ai_hourly
  //   POST /api/ci-reviews/states   batched DB read of the SYNCED head + failing names   → read
  //   GET  …/:id, …/:id/stream, /api/prs/:id/ci-review                                  → read
  if (path === '/api/ci-reviews' && mutating) return [TIERS.ai, TIERS.aiHourly];
  if (path === '/api/ci-reviews/states') return [TIERS.read];
  if (path.startsWith('/api/ci-reviews')) return [TIERS.read];
  // "Post reply" on a follow-up reply status: ONE GitHub thread reply (+ a resolve), no model.
  if (mutating && /^\/api\/claude-reviews\/\d+\/follow-up\/\d+\/reply$/.test(path)) return [TIERS.githubWrite];
  // "Mark resolved" on a PR-level follow-up item: ONE GitHub hide of the finding comment, no model.
  if (mutating && /^\/api\/claude-reviews\/\d+\/follow-up\/\d+\/resolve$/.test(path)) return [TIERS.githubWrite];
  // TEAM CLAIMS "Clear" (review/claude-review/routes.ts): ONE commit-status write, no model. Spelled
  // EXACTLY here, before the Claude Review family below would park it on the AI bucket (the
  // `hitsGithub` alternation further down is never reached by a `/claude-review` path).
  if (mutating && /^\/api\/prs\/\d+\/claude-review\/team-claim\/clear$/.test(path)) return [TIERS.githubWrite];
  // SEEN (db/queries.ts `markClaudeReviewSeen`): the AI Review tab showed a finished run — one
  // UPDATE of one column; no GitHub, no model. `read`, EXACT, so it never lands on the AI bucket
  // the `/claude-review` family's generic POST rule below would give it.
  if (mutating && /^\/api\/prs\/\d+\/claude-review\/seen$/.test(path)) return [TIERS.read];
  // AI FIX — the WORKSPACE SESSION (coding/ai-fix/routes.ts, LOCAL ONLY; paths: shared AI_FIX_SESSION_API).
  // Spelled out so the family cannot drift with the /api/pro/ catch-all below, which would park the
  // teardown and the stream on `ai`, FOLLOWING THE TOKEN:
  //   POST /api/pro/prs/:id/ai-fix/plan                       boots a sandbox + a plan turn   → ai + ai_hourly
  //   POST /api/pro/prs/:id/ai-fix/start-now                  a waiting press starts now      → ai + ai_hourly
  //   POST /api/pro/ai-fixes/:fixId/(message|plan/message)    one agent turn                  → ai + ai_hourly
  //   POST /api/pro/ai-fixes/:fixId/plan/approve · …/resume   a build turn / a sandbox boot   → ai + ai_hourly
  //   POST …/discard · …/plan/discard · …/network/allow       a teardown / one allow-list row → read
  //   GET  …/session/stream                                   attaches to a running session   → read
  // (The start, POST /api/pro/prs/:id/ai-fix, is a generating POST of the catch-all: ai + ai_hourly.)
  if (mutating && /^\/api\/pro\/prs\/\d+\/ai-fix\/(plan|start-now)$/.test(path)) return [TIERS.ai, TIERS.aiHourly];
  if (mutating && /^\/api\/pro\/ai-fixes\/\d+\/(message|plan\/message|plan\/approve|resume)$/.test(path))
    return [TIERS.ai, TIERS.aiHourly];
  if (/^\/api\/pro\/ai-fixes\/\d+\/(discard|plan\/discard|network\/allow|session\/stream)$/.test(path)) return [TIERS.read];
  // IMPLEMENT STORY — the WORKSPACE SESSION (sandbox/session/routes.ts + coding/story-build/routes-build.ts,
  // LOCAL ONLY; paths: shared STORY_BUILD_API + SANDBOX_SESSION_API). The whole family DECIDED here, by
  // exact shape, FOLLOWING THE TOKEN — it sits under no prefix the rules below would catch, so without
  // these lines every route (the agent turns AND the GitHub pushes) would fall to the 600/min blanket:
  //   POST /api/story-builds                               boots a sandbox + the agent, and writes the
  //                                                        team claim (a branch + one status)  → ai + ai_hourly + github_write
  //   GET /api/story-builds/claim                          the team claim, read live from GitHub → pr_detail
  //   POST /api/story-builds/claim/clear                   Clear: one status                    → github_write
  //   POST …/:id/messages · …/:id/build · …/:id/resume     one agent turn / a sandbox boot     → ai + ai_hourly
  //   POST …/:id/plan/reply · …/:id/plan/approve            a plan revision turn / the build turn → ai + ai_hourly
  //   POST …/:id/repos/:repoId/push · …/:id/push · …/:id/prs/:prId/push   branch push + PR create → github_write
  //   GET list / :id / stream / diff / repos/:repoId/diff / prs/:prId/diff / plan · POST interrupt /
  //   network/allow / discard / plan/decisions / auto-push → read
  //   (auto-push only stores the reader's opt-in; the push it arms runs once, on the host, after a build turn)
  //   (a HOTFIX build's push is the same route: the hotfix branch, two PRs and one PR-body edit → github_write)
  //   GET /api/story-builds/hotfix-bases → read (DB only: the synced tags)
  //   POST …/:id/auto-approve · …/:id/ticket-review · GET /api/story-builds/active → read (DB only: the
  //   automatic approval's build turn is started by the plan turn's end and asks the spend gate itself)
  //   POST …/:id/how-to-test/seen → read (DB only: the "How to test" question itself is asked by the build
  //   turn's end, an automatic run that asks the spend gate itself)
  //   POST …/:id/loop/continue   THE REVIEW LOOP's Continue: may start reviews, a fix turn AND pushes
  //                              → ai + ai_hourly + github_write
  //   GET …/:id/loop · POST …/:id/loop/settings · …/:id/loop/stop → read (DB only; the loop's own automatic
  //   runs ask the spend gate, never a route)
  // ⚠ The pushes are spelled EXACTLY here: the `hitsGithub` alternation further down is anchored to
  // `/api/prs/\d+/` and only reached by the Claude Review / `/api/pro/` family, so it never sees them.
  // STORY CHAT (story-chat/routes.ts; docs/STORY-CHAT.md). FOLLOWING THE TOKEN:
  //   POST /api/story-chats/ask       one model run (a question)                          → ai + ai_hourly
  //   POST /api/story-chats/prepare   git fetches of the story's PR heads (GitHub quota) and a
  //                                   local agent process, no model call; the open story view
  //                                   repeats it as a keep-alive every few minutes             → sync
  //   everything else (list, detail, stop, close, delete): DB and memory only              → read
  if (path === '/api/story-chats' || path.startsWith('/api/story-chats/')) {
    if (mutating && path === '/api/story-chats/ask') return [TIERS.ai, TIERS.aiHourly];
    if (mutating && path === '/api/story-chats/prepare') return [TIERS.sync];
    return [TIERS.read];
  }
  // REVIEW A LOCAL BRANCH (local-review/routes.ts; docs/CLAUDE-REVIEW.md § Reviewing a local branch). FOLLOWING
  // THE TOKEN:
  //   POST /api/local-reviews            one review run (one or two model halves + the story check) AND git work:
  //                                      a bundle of up to 25 MB fetched (fsck) into the clone cache, and the
  //                                      base fetched FROM GITHUB by its sha when the cache lacks it   → ai + ai_hourly + sync
  //   GET list / GET :id (a long-poll ≤ 50 s) / POST :id/cancel: DB and memory only                 → read
  // ⚠ Spelled EXACTLY here (the GitHub-touching start included): the `hitsGithub` alternation further down is
  // anchored to `/api/prs/\d+/` and never sees this family.
  if (path === '/api/local-reviews' || path.startsWith('/api/local-reviews/')) {
    if (mutating && path === '/api/local-reviews') return [TIERS.ai, TIERS.aiHourly, TIERS.sync];
    return [TIERS.read];
  }
  if (path === '/api/story-builds' || path.startsWith('/api/story-builds/')) {
    // The start also writes the TEAM CLAIM on GitHub (a placeholder branch + one status).
    if (mutating && path === '/api/story-builds') return [TIERS.ai, TIERS.aiHourly, TIERS.githubWrite];
    // THE TEAM CLAIM: the story view's live read of the ticket branch (GitHub quota) and Clear (one status).
    if (!mutating && path === '/api/story-builds/claim') return [TIERS.prDetail];
    if (mutating && path === '/api/story-builds/claim/clear') return [TIERS.githubWrite];
    if (mutating && /^\/api\/story-builds\/\d+\/(messages|build|resume)$/.test(path)) return [TIERS.ai, TIERS.aiHourly];
    // Plan first: a Reply is a revision turn, Approve the build turn. Agree / Keep the story are DB only (read).
    if (mutating && /^\/api\/story-builds\/\d+\/plan\/(reply|approve)$/.test(path)) return [TIERS.ai, TIERS.aiHourly];
    // Plan first: one planned PR's push (`prs/:prId/push`) is the same GitHub write.
    if (mutating && /^\/api\/story-builds\/\d+\/(repos\/\d+\/|prs\/\d+\/)?push$/.test(path)) return [TIERS.githubWrite];
    // The review loop's Continue: the reader's press may start reviews, a fix turn and pushes.
    if (mutating && /^\/api\/story-builds\/\d+\/loop\/continue$/.test(path)) return [TIERS.ai, TIERS.aiHourly, TIERS.githubWrite];
    // "Post screenshots to the ticket": a TRACKER write (Jira attachments + one comment), the ticket update's tier.
    if (mutating && /^\/api\/story-builds\/\d+\/screens\/post$/.test(path)) return [TIERS.search, TIERS.read];
    return [TIERS.read];
  }
  if (/^\/api\/claude-reviews\/[^/]+\/chat$/.test(path)) {
    return mutating ? [TIERS.ai, TIERS.aiHourly] : [TIERS.read];
  }
  const isClaudeReviewPath =
    path.includes('/claude-review') ||
    path.startsWith('/api/claude-reviews') ||
    path.startsWith('/api/claude-findings');
  if (isClaudeReviewPath || path.startsWith('/api/pro/')) {
    // A GET is a cheap read of a stored result (poll status, load history) — only
    // the generation verbs spend. `/refresh` and `/generate` are POSTs; so are the
    // review/fix starts. The one GET that generates is a `…/stream` SSE subscribe,
    // which attaches to an already-started run, so it stays a read.
    // ⚠ THE SETTINGS EXEMPTIONS ARE A LIST, NOT A SUFFIX. `endsWith('/settings')` covered
    // `PUT /api/pro/settings` and nothing beneath it, so `PUT /api/pro/settings/workspace` — the
    // per-workspace sprint cadence, one DB upsert, no model and no GitHub quota — would have landed
    // on the 20/min AI bucket purely because of where its path sits. A settings write is a settings
    // write at every depth; the "follow the token" rule cuts BOTH ways.
    const isSettingsWrite =
      path === '/api/pro/settings' || path.startsWith('/api/pro/settings/');
    const generates =
      mutating &&
      !path.endsWith('/cancel') &&
      !path.endsWith('/key') &&
      !path.endsWith('/budget') &&
      // The Open PRs table's batched latest-run read: a POST only because a list of ids does not
      // fit a query string. One DB query, no model, no GitHub — so `read`, exact path only.
      path !== '/api/claude-review/states' &&
      // The thread cards' batched Claude-judgement read: the same shape, DB-only.
      path !== '/api/claude-review/thread-judgements' &&
      !isSettingsWrite;
    if (generates) return [TIERS.ai, TIERS.aiHourly];
    return [TIERS.read];
  }

  // ---- GitHub-quota spenders ----
  if (path.startsWith('/api/repos/search')) return [TIERS.search, TIERS.read];
  if (path === '/api/repos/suggested') return [TIERS.search, TIERS.read];
  // (GET /api/workspace-metrics/compare — the old N × getWorkspaceMetrics comparison whose cost
  // multiplied by workspace count, which is what earned it the `search` tier — was DELETED with
  // the Compare rail entry (C4); the Reports "By workspace" axis that inherited it was removed
  // 2026-10-26. Its two siblings `/api/workspace-metrics` and `/api/workspace-metrics/detail` remain
  // ordinary single-window reads on the `read` fall-through — they do not multiply by anything.)
  // (GET /api/bot-severity — the standalone ML-severity rollup — was REMOVED on the C7 cut list;
  // its `search` tier entry left with it.)
  // (GET /api/bot-analytics/vendor/<key>/comments and …/prs — the per-bot drill-downs — were
  // REMOVED 2026-11-20; the comments route's `search` entry left with them.)
  // GET /api/bot-analytics/flagging — the "what the bots are flagging" drill-down. Per request it
  // re-runs the strip's WHOLE 50k-row label scan (the page offset is a JS slice over a fold of a
  // JSON column that no portable SQL predicate can express, so there is no cheaper page to fetch)
  // or the window's whole thread scan plus the ±3-line clustering, and then hydrates a page of
  // comment BODIES on top. An IntersectionObserver fires it repeatedly as the user scrolls — so
  // `search`, never the 600/min blanket. Anchored at both ends: `/api/bot-analytics` itself is an
  // ordinary read and must keep falling through. (`/api/bot-analytics/bot-only-prs` was REMOVED
  // 2026-11-20.)
  if (!mutating && /^\/api\/bot-analytics\/flagging$/.test(path)) {
    return [TIERS.search, TIERS.read];
  }
  // GET /api/bot-analytics/volume[/scatter] — the bot-comment-volume family. Per request each
  // walks EVERY merged PR in the window (up to 5000) plus three grouped comment counts over that
  // population, then folds the whole thing in JS. Same shape of cost as its neighbour above —
  // this process's event loop, not GitHub quota and not Anthropic — so the same 60/min bucket
  // rather than the 600/min blanket one. Anchored at BOTH ends with the sub-path spelled out, so
  // `/api/bot-analytics` itself keeps falling through to `read`. (The `/prs` drill-down was removed 2026-11-20.)
  if (!mutating && /^\/api\/bot-analytics\/volume(\/scatter)?$/.test(path)) {
    return [TIERS.search, TIERS.read];
  }
  // GET /api/prs/<id>/ml-labels — the per-PR badge index. Two indexed reads over
  // ml_comment_labels, no model call, no GitHub. `read` is right, and it is RECORDED here rather
  // than inherited from the fall-through: it sits inside the /api/prs/<id>/ family whose other
  // members are GitHub-hydrating, so the next person to widen `prGithubGet` should have to see
  // that this one was decided, not defaulted.
  if (!mutating && /^\/api\/prs\/\d+\/ml-labels$/.test(path)) return [TIERS.read];
  // GET /api/prs/<id>/push-summaries — the stored Limn push summaries (docs/CLAUDE-REVIEW.md § Push
  // summaries): one indexed read over claude_reviews, no model, no GitHub. `read`, RECORDED for the
  // same reason as the label index above.
  if (!mutating && /^\/api\/prs\/\d+\/push-summaries$/.test(path)) return [TIERS.read];
  // GET /api/ml-status — the enrichment worker's live state, POLLED every few seconds while a
  // sync round is open so the progress UI can represent the model pass. Its in-memory half is
  // free, but its backlog half is a bot-set resolve plus three unlabelled-count joins PER
  // WORKSPACE, so it belongs in the same 60/min `search` bucket, not the blanket read one. The
  // route caches the scan for a few seconds precisely because the tier bounds request COUNT and
  // not the work each request does — the two are complementary, neither is a substitute.
  if (path.startsWith('/api/ml-status')) return [TIERS.search, TIERS.read];
  // GET /api/daily-brief — the free counts strip (plan P3.1/P3.3). No GitHub, no LLM, but one
  // call folds the consolidated feed + the insights cards + the resolve backlog, and `?rollup=1`
  // multiplies that by the account's workspace count — the compare-route cost shape, so the same
  // DELIBERATE 60/min `search` bucket rather than the 600/min blanket. The route's 5-min TTL
  // cache bounds the work per request; the tier bounds request COUNT — complementary, neither a
  // substitute (the ml-status rationale verbatim).
  if (!mutating && path.startsWith('/api/daily-brief')) return [TIERS.search, TIERS.read];
  // GET /api/attention — the Pending board. RE-TIERED off the 600/min blanket `read` when it
  // absorbed the ranked head: one request now runs `getWorkspaceInsights` (including the
  // maintained-repo resolution, which the merge-card emitter makes effectively unconditional)
  // AND `rankPendingTabs` (`scoreCards`) on top of it — the approvals fold, the untouched-thread group-by and a
  // narrow PR select. Same cost shape as the daily brief above, same 60/min bucket.
  // ⚠ "This route is DB-only" is exactly the sentence this file exists to distrust: the fold
  // moved into it, so the tier moves with it. The board mounts on navigation and refetches on a
  // 5-minute cadence, so request COUNT is genuinely bounded and 60/min is comfortable.
  if (!mutating && path === '/api/attention') return [TIERS.search, TIERS.read];
  // POST /api/attention/liveness — the board's batched GitHub sweep. The sibling GET above is
  // DB-only; this one is not, and the tier follows the TOKEN, not the URL family. One call is two
  // `nodes(ids:)` GraphQL requests (measured 2 points, ~7s wall for a 90-PR board), so it is
  // exactly the `POST /api/reactions/lookup` shape — a mutating VERB carrying a target LIST with a
  // GET's cost — and takes the same 60/min `prDetail` bucket the other client-driven
  // GitHub-hydrating reads do. The SPA sweeps on mount, on focus and on a 60s interval, which is
  // ~2/min: 60 leaves room for several tabs while a script in a loop hits the wall in seconds.
  //
  // Spelled as an EXACT match, ABOVE the `if (mutating)` block, for the reason this file has now
  // recorded four times: it would otherwise fall through to the 600/min blanket `read` bucket,
  // and it is NOT in the `hitsGithub` alternation below because that regex is anchored to
  // `/api/prs/\d+/` — adding `liveness` there would match nothing and merely look like coverage.
  // (`githubWrite` would also be the wrong bucket regardless: this route writes nothing to
  // GitHub, it reads.)
  if (mutating && path === '/api/attention/liveness') return [TIERS.prDetail, TIERS.read];
  // POST /api/attention/ai-reviews/seen — "AI reviews" was looked at (db/ai-reviews-seen.ts).
  // FOLLOWING THE TOKEN: one UPDATE of one column; no GitHub, no model. `read`, decided rather than
  // inherited; EXACT `===`.
  if (mutating && path === '/api/attention/ai-reviews/seen') return [TIERS.read];
  // GET /api/flow-findings — the Chronology tab (deterministic, no model and no GitHub). DECIDED,
  // not inherited: "this
  // route is DB-only" is the sentence this file exists to distrust, and one call here runs the
  // lane resolver, the shared first-human-review fold (two
  // capped candidate walks), a thread-path scan, an in-window review scan, a merged-PR walk plus
  // its approving reviews, an open-PR snapshot with the approvals fold, and the round-trip
  // comment join. That is strictly the daily-brief / attention shape of cost — this event loop
  // and this database — so it takes the same 60/min `search` bucket rather than the 600/min
  // blanket. The tab mounts on navigation and refetches on the sync cadence, so request COUNT is
  // genuinely bounded; the engine's own scan caps bound the work per request. Complementary,
  // neither a substitute.
  if (!mutating && path === '/api/flow-findings') return [TIERS.search, TIERS.read];
  // GET /api/flow-trend — Chronology "Over time" (PAID `periodReports`, deterministic): the same
  // ledger walk as /api/flow-findings over 26 weeks, plus four grouped first-seen scans. DB-only,
  // and heavier than the panel, so the same `search` bucket.
  if (!mutating && path === '/api/flow-trend') return [TIERS.search, TIERS.read];
  // ---- Emoji reactions: BOTH routes reach GitHub, and NEITHER lives under /api/prs/<id>/ ----
  //
  // Spelled as two EXACT string matches, above the mutating block, for the reason this file has
  // now recorded three times: a tier that is inherited rather than decided is silently wrong,
  // and both of these would otherwise land on the 600/min blanket `read` bucket. They are NOT
  // in the `hitsGithub` alternation below because that regex is anchored to `/api/prs/\d+/` —
  // adding `reactions` there would match nothing and merely look like coverage.
  //
  //   POST /api/reactions/lookup — the batched read. A mutating VERB with GET-shaped cost (the
  //     `POST /api/prs/:id/refresh` precedent): it carries a target LIST in a body and converts
  //     1:1 into a GraphQL `nodes(ids:)` call, so it belongs on the same 60/min bucket as the
  //     other client-driven GitHub-hydrating reads. Client-side batching means one screenful of
  //     comments is ONE request, so 60/min is far above any human use — while a script looping
  //     it is exactly what drains the tenant's 5,000 points/hour.
  //   POST /api/reactions — the toggle. A GitHub write like any other: `github_write`.
  //
  // Exact matches rather than a `/api/reactions` prefix so the two cannot be swept into one
  // bucket if a third route is ever added under this family.
  if (path === '/api/reactions/lookup') return [TIERS.prDetail, TIERS.read];
  if (path === '/api/reactions') return [TIERS.githubWrite];
  // GET /api/prs/<id> plus the sub-routes that ALSO hydrate live from GitHub rather than reading
  // already-synced rows:
  //   `/merge-options`            repo merge config + mergeability + the merge-queue GraphQL probe
  //                               — up to five upstream calls, strictly MORE than the detail route
  //   `/files`                    the Changes tab's patches (one REST page per `?page=` click)
  //   `/files/content`            one file's raw text at the PR head or merge base (a gap marker's
  //                               "Show N hidden lines") — 1 REST call, +2 for the merge base cold
  //   `/files/diff`               "Load full diff" for a file GitHub sent no patch for: both sides
  //                               of the file plus the merge base — up to 4 REST calls
  //   `/checks/<jobId>/logs`      an Actions job log: a REST call that 302s to a signed blob we
  //                               then range-fetch, so up to two upstream requests and megabytes
  //   `/suggested-reviewers`      CODEOWNERS via REST (`ghRestGetContentRaw`) + the team-history
  //                               GraphQL probe. TTL-cached per (account, repo), but a COLD cache
  //                               spends quota, and a cache that only sometimes saves you is not a
  //                               reason to sit on the blanket bucket.
  //
  // This used to be anchored to the bare id "because the sub-routes are DB-only reads" — true when
  // written, quietly false later, which left the most GitHub-expensive GETs in the PR family on the
  // 600/min blanket bucket. The earlier fix of that mistake then repeated it in miniature by
  // asserting in this very comment that `suggested-reviewers` "really is DB-only": it calls
  // `getAccessToken` on line 35 of github/reviewer-suggest.ts. When in doubt, follow the token.
  // Genuinely DB-only and correctly left on `read`: `/bot-behaviour`, `/bot-dedup`,
  // `/mention-candidates`, `/claude-review` (retrieval).
  //   `/reviewer-candidate`       "Ask someone else": the same suggestion pipeline as
  //                               `/suggested-reviewers` (CODEOWNERS + team history), on a click.
  // A repo's Code tab (api/routes/repo-code.ts): `/code/tree` can start a CLONE + a blobless fetch
  // of the default branch (the first copy of a repository), and `/code/file` downloads one file
  // body the blobless cache lacks, both under the reader's token. Following the token: the detail
  // bucket, like the Changes tab's whole-file reads. Spelled exactly.
  if (!mutating && /^\/api\/repos\/\d+\/code\/(tree|file)$/.test(path)) {
    return [TIERS.prDetail, TIERS.read];
  }
  const prGithubGet =
    /^\/api\/prs\/\d+(\/(merge-options|files|files\/content|files\/diff|suggested-reviewers|reviewer-candidate|checks\/[^/]+\/logs))?$/;
  if (!mutating && prGithubGet.test(path)) {
    return [TIERS.prDetail, TIERS.read];
  }
  // GET /api/prs/<id>/review-waits — the PR pane's review waits against the target: two indexed
  // selects and a calendar fold, no GitHub, no model. `read`, DECIDED (spelled exactly) rather than
  // inherited from the blanket.
  if (!mutating && /^\/api\/prs\/\d+\/review-waits$/.test(path)) return [TIERS.read];
  // GET /api/prs/<id>/askable-people — the PR pane's "Someone else" picker: who authored or merged a
  // PR in the workspace, grouped in two selects. No GitHub, no model. `read`, DECIDED (spelled
  // exactly); asking rides the existing `request-reviewers` write (github_write).
  if (!mutating && /^\/api\/prs\/\d+\/askable-people$/.test(path)) return [TIERS.read];
  // GET /api/threads/<id> hydrates the same way.
  if (!mutating && /^\/api\/threads\/\d+$/.test(path)) return [TIERS.prDetail, TIERS.read];
  // POST /api/prs/<id>/refresh — the PrDetail live poll (~every 5s while a PR pane is
  // visible) + its manual Refresh button. A mutating VERB (POST so the cross-origin guard
  // applies) with GET-shaped cost: a quiet tick is one free conditional REST 304, a changed
  // or floor-forced one is a syncOnePr walk + a hydration bust — the same GitHub-cost
  // profile as GET /api/prs/:id, so it shares the `prDetail` bucket (the 5s cadence is
  // 12/min of the 60, leaving room for a second tab plus the user's own detail traffic).
  // NOT `githubWrite` (it writes nothing to GitHub) and NOT the blanket `read` (it can
  // spend a GraphQL walk per call) — spelled EXACTLY, per this file's twice-documented
  // failure mode of a tier inherited instead of decided.
  // POST /api/prs/resolve — the Review tab's PR references → local ids. DB-only (two
  // account-scoped reads, no GitHub, no model), one batch per pane: `read`, DECIDED rather than
  // inherited. EXACT `===` so no future `/api/prs/resolve-*` sibling can ride it.
  if (mutating && path === '/api/prs/resolve') return [TIERS.read];
  // POST /api/prs/tab-summaries — the open-tabs hover card's ONE batch. DB-only (three
  // account-scoped reads, no GitHub, no model): `read`, DECIDED and spelled EXACTLY.
  if (mutating && path === '/api/prs/tab-summaries') return [TIERS.read];
  if (mutating && /^\/api\/prs\/\d+\/refresh$/.test(path)) {
    return [TIERS.prDetail, TIERS.read];
  }
  // PUT /api/repos/:id/bot-scoring — switch a repo's bot comment scoring on or off (Repos & workspaces).
  // One UPDATE of one column, no GitHub, no model: `read`, anchored at both ends.
  if (mutating && /^\/api\/repos\/\d+\/bot-scoring$/.test(path)) return [TIERS.read];
  // GET /api/repos/:id/overview — the repo's panel in Repos & workspaces: grouped counts, DB only.
  if (!mutating && /^\/api\/repos\/\d+\/overview$/.test(path)) return [TIERS.read];
  if (mutating && (path === '/api/repos' || /^\/api\/repos\/\d+\/sync$/.test(path))) {
    return [TIERS.sync];
  }
  // ---- The team config (docs/TEAM-CONFIG.md) ----
  // Preview and "Check now" read the linked file from GitHub (a few contents calls): the search bucket.
  // Apply, Accept and Retry may add repositories and start their first syncs: the sync bucket. Move, the
  // unlink and the reads are DB only.
  if (mutating && (path === '/api/team-config/preview' || path === '/api/team-config/check')) return [TIERS.search, TIERS.read];
  if (mutating && (path === '/api/team-config/apply' || path === '/api/team-config/accept' || path === '/api/team-config/retry')) {
    return [TIERS.sync];
  }
  // "Raise a pull request": a branch, a commit and a pull request on the reader's GitHub.
  if (mutating && path === '/api/team-config/export/pr') return [TIERS.githubWrite];
  // ---- The merge-conflict resolver (CORE / free, BOTH MODES) ----
  // SEVEN paths under one prefix with FOUR different costs, which is the exact shape this file
  // gets wrong when it guesses. ⚠ SEVEN ROUTES, FOUR BUCKETS — the edit route reuses the file
  // read's `[search, read]` verbatim, and three reads share `[read]`, so the counts do not track
  // each other and adding a route does not add a cost. Each is anchored at BOTH ends: the segment
  // is `conflicts` (PLURAL — `conflict` matches nothing, the `comments`/`/comment` trap one
  // vocabulary over), and `/conflicts` is a PREFIX of `/conflicts/commit` and of
  // `/conflicts/edit`, so an unanchored match would hand the open, the commit, the edit, the file
  // read and the stream one bucket — right for one of the five it would swallow.
  // ⚠ Do NOT add `conflicts` to the `hitsGithub` alternation below: that regex is unanchored
  // and would swallow all seven.
  //
  //   POST …/conflicts          starts a CLONE (ensureClone + two fetches + merge-tree):
  //                             disk, CPU and GitHub bandwidth, minutes cold. Same shape as
  //                             POST /api/repos, so the same 20/min `sync` bucket — NOT
  //                             githubWrite (it writes nothing upstream), emphatically not
  //                             the 600/min blanket.
  //   POST …/conflicts/commit   a real `git push`. githubWrite, like every other write here.
  //   POST …/conflicts/edit     the ONE route in the app that accepts typed file content: a
  //                             string scan and a Map write, no git and no GitHub. Cheap — and
  //                             the 600/min blanket is still WRONG for it, because what it
  //                             spends is not CPU, it is RETAINED MEMORY in a process every
  //                             tenant shares (a per-session budget caps the total, but the
  //                             bucket is what stops somebody arriving at it). 60/min is more
  //                             saves than any reader makes; same reasoning as the file read
  //                             beside it, different resource.
  //   GET  …/conflicts/files/N  an in-memory read whose RESPONSE BODY IS THE WORK — a
  //                             three-pane model of one source file. The bot-benchmark
  //                             argument verbatim, so the same 60/min bucket.
  //   GET  …/conflicts          the manifest: a Map lookup. `read`, RECORDED not inherited.
  //                             ⚠ IT IS ALSO THE RECOVERY CHANNEL. When a proxy cuts the SSE
  //                             stream at its request cap, the SPA polls this instead
  //                             (hooks/useConflictSession.ts), every 2s while a job runs and
  //                             every 8s otherwise — 30/min worst case against 600, for one
  //                             overlay a reader has open. Do NOT tighten this bucket to fit the
  //                             Map lookup it looks like: it is what stops a commit's outcome
  //                             becoming unknowable.
  //   GET  …/conflicts/stream   an SSE subscribe onto an already-started job — a read.
  //   DELETE …/conflicts        a Map.delete. `read` — DECIDED, not inherited from the POST
  //                             line, which it would otherwise match.
  if (method === 'POST' && /^\/api\/prs\/\d+\/conflicts$/.test(path)) return [TIERS.sync];
  if (method === 'DELETE' && /^\/api\/prs\/\d+\/conflicts$/.test(path)) return [TIERS.read];
  if (mutating && /^\/api\/prs\/\d+\/conflicts\/commit$/.test(path)) return [TIERS.githubWrite];
  if (mutating && /^\/api\/prs\/\d+\/conflicts\/edit$/.test(path)) return [TIERS.search, TIERS.read];
  if (!mutating && /^\/api\/prs\/\d+\/conflicts\/files\/\d+$/.test(path)) {
    return [TIERS.search, TIERS.read];
  }
  if (!mutating && /^\/api\/prs\/\d+\/conflicts(\/stream)?$/.test(path)) return [TIERS.read];
  if (mutating) {
    // Writes that reach GitHub: thread replies/resolves, PR and inline review comments,
    // approvals, closes and reopens, CI re-runs, reviewer requests, merges, merge-queue
    // enqueue/dequeue, auto-merge arm/disarm, branch updates, bulk bot-thread resolves.
    //
    // Every route is listed by its EXACT path segment, because the alternation is matched
    // against the real path and nothing else corrects a spelling mistake here — the failure
    // is silent. This list previously read `comments`/`reviews` (plural) while the routes are
    // `/comment` and `/review-comment`, and omitted `close`, `ci/rerun` and
    // `request-reviewers` outright, so FIVE GitHub-write routes sat on the 600/min blanket
    // `read` bucket. `review-comment` is now the most upstream-expensive write in the family:
    // it fetches the head sha and the file patches to anchor the line, posts, then resyncs the
    // PR and forces a fresh PR_DETAIL_QUERY so the new thread is visible immediately.
    //
    // `merge-queue` and `auto-merge` are spelled out even though `merge` would prefix-match
    // the first (the alternation has no trailing anchor): relying on that coincidence is how
    // a later tightening of the regex silently drops two GitHub-write routes onto the
    // 600/min read tier. `review-comment` is spelled out for the same reason rather than
    // leaning on a `reviews?` prefix. `reopen` is listed for the same reason and one more:
    // `close` does NOT prefix-match it, so there is no coincidence to fall back on at all —
    // omit it and the reopen route silently takes the 600/min `read` bucket while spending a
    // GitHub REST write per call. Arming auto-merge is a DB write, but disarm/arm both
    // re-check mergeability against GitHub and the watcher merges on the account's quota, so
    // it belongs in the same bucket as an explicit merge.
    //
    // Deliberately NOT here: `/dismiss` and `/mark-viewed` (pure local bookkeeping).
    //
    // `/api/dependencies/merge-all` is Pending → Dependencies' "Merge or arm all": up to one
    // merge (or a live probe + arm) per listed PR, sequentially, on the account's quota. Spelled
    // EXACTLY; its dry run hits no GitHub but shares the bucket rather than a second rule.
    // `withdraw-approval` (dismiss the viewer's own APPROVED review: a live reviews list + one REST
    // dismissal) is spelled out — `approve` is ANCHORED after the id and does not prefix-match it.
    const hitsGithub =
      path === '/api/dependencies/merge-all' ||
      path.startsWith('/api/threads/') ||
      path.startsWith('/api/bot-threads/') ||
      /^\/api\/prs\/\d+\/(review-comment|comments?|approve|withdraw-approval|request-changes|close|reopen|ci\/rerun|request-reviewers|merge-queue|merge|auto-merge|update-branch|resolve-bot-threads|reviews)/.test(
        path,
      );
    if (hitsGithub) return [TIERS.githubWrite];
  }

  // Everything else, deliberately including the two cross-account GETs `GET /api/auto-merge`
  // (the armed-intent list) and `GET /api/branch-status` (default-branch health): both are pure
  // DB reads off already-synced rows — no GitHub call, no LLM — so the blanket 600/min backstop
  // is the right bucket. If either ever grows a live GitHub fetch it must move to
  // `search`/`prDetail` like the other hydrating reads.
  //
  // The five workspace-scoped CONTENT routes (`/api/timeline`, `/api/activity`,
  // `/api/activity/feed`, `/api/open-prs`, `/api/branch-status`) stay here too. Taking
  // `?workspace=` did not change what they cost: the resolver's membership repair
  // (`ensureRepoMemberships`, a write on essentially every GET) is a local anti-join plus an
  // `ON CONFLICT DO NOTHING` insert of at most the account's unassigned repos, which is cheaper
  // than the feed query it precedes and reaches nothing upstream.
  //
  // `GET /api/bot-reviewers` (its lazy pass classifies any actor with a footprint in the workspace
  // and no stored row) and the two `DELETE /api/bot-reviewers/:userId/{judgement,identity}` resets
  // (each re-derives in the same request) all run `classifyReviewer`, and they stay on `read`.
  //
  // ⚠ THAT USED TO BE A KNOWN COMPROMISE AND IS NOW SIMPLY CORRECT — kept written down because the
  // reasoning is what would have to be re-derived. `classifyReviewer`'s last resort for the
  // medium-confidence band was an opt-in Haiku tie-break (`review/llm.ts cheapComplete`), i.e. a
  // real LLM leg on a `read`-tier route; it was tolerated because the setting gating it defaulted
  // OFF. That code PATH NO LONGER EXISTS — the setting and the tie-break were deleted together, and
  // `sync/reviewer-classify.ts` no longer imports the LLM seam at all — so these three routes are
  // now purely DB-bound and `read` is the right bucket rather than the acceptable one. The rule
  // that produced the earlier caution still stands: FOLLOW THE TOKEN. If anything ever puts a
  // model call or a GitHub fetch back inside `classifyReviewer`, these three need a tier in the
  // SAME change — not as a follow-up.
  return [TIERS.read];
}

// ---- Storage ----
//
// One map per tier, keyed by "<tier>:<account-or-ip>". Swept on an interval so a
// churn of distinct IPs cannot grow it without bound (which would itself be the DoS
// this plugin exists to prevent). MAX_KEYS is a hard backstop: past it, the whole map
// is dropped rather than allowed to consume memory — losing a window of accounting is
// strictly better than an OOM.
const MAX_KEYS = 50_000;
const buckets = new Map<string, Bucket>();

function sweep(now: number): void {
  if (buckets.size > MAX_KEYS) {
    buckets.clear();
    return;
  }
  for (const [k, b] of buckets) {
    // Anything older than the longest window is dead regardless of tier.
    if (now - b.start > HOUR * 2) buckets.delete(k);
  }
}

/** Consume one token. Returns null when allowed, or the seconds to wait when not. */
function consume(key: string, t: Tier, now: number): number | null {
  const existing = buckets.get(key);
  if (!existing || now - existing.start >= t.windowMs) {
    buckets.set(key, { start: now, count: 1 });
    return null;
  }
  existing.count += 1;
  if (existing.count <= t.limit) return null;
  return Math.max(1, Math.ceil((existing.start + t.windowMs - now) / 1000));
}

/**
 * The bucket key: the account id (there is exactly one local account, so this is always the
 * account key in practice). The client IP is the fallback for a request with no account.
 */
function keyFor(req: FastifyRequest, t: Tier): string {
  const accountId = req.account?.id;
  return accountId != null ? `${t.name}:a${accountId}` : `${t.name}:i${req.ip}`;
}

/**
 * Registers the limiter. MUST be registered AFTER registerAccountContext so
 * `req.account` is resolved and buckets can be keyed per tenant rather than per IP.
 *
 * RATE_LIMIT_DISABLED=true turns it off entirely (an escape hatch for a first-run
 * bulk backfill, a load test, or a self-hosted single-user instance that would
 * rather not have the ceiling).
 */
export function registerRateLimit(app: FastifyInstance): void {
  if (process.env.RATE_LIMIT_DISABLED === 'true') {
    app.log.warn('rate limiting DISABLED (RATE_LIMIT_DISABLED=true)');
    return;
  }

  let lastSweep = 0;

  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0] ?? req.url;
    if (!path.startsWith('/api/')) return;
    // The health probe must never 429.
    if (path === '/api/health') return;

    const now = Date.now();
    if (now - lastSweep > 5 * MINUTE) {
      lastSweep = now;
      sweep(now);
    }

    for (const t of tierFor(req.method.toUpperCase(), path)) {
      const retryAfter = consume(keyFor(req, t), t, now);
      if (retryAfter != null) {
        req.log.warn(
          { path, method: req.method, tier: t.name, limit: t.limit, accountId: req.account?.id },
          'rate limit exceeded',
        );
        reply.header('Retry-After', String(retryAfter));
        // ⚠ THE UNIT COMES FROM THE TIER, NOT FROM A LITERAL. The generic arm used to be
        // hard-coded `${t.limit}/min`, which was true of every tier at the time and stopped
        // being true the moment one took an hour window (`ai_hourly`), which made a self-
        // contradicting sentence ("limit 120/min … try again in 3597s").
        const per = t.windowMs >= HOUR ? 'hour' : 'minute';
        await reply.code(429).send({
          error: 'TooManyRequests',
          message:
            t.name === 'ai' || t.name === 'ai_hourly'
              ? `Too many AI requests (limit ${t.limit} per ${per}). Try again in ${retryAfter}s.`
              : `Too many requests (limit ${t.limit} per ${per}). Try again in ${retryAfter}s.`,
          retryAfter,
        });
        return;
      }
    }
  });

  app.log.info(
    { ai: TIERS.ai.limit, read: TIERS.read.limit },
    'rate limiting active',
  );
}

/** Exposed for the unit test. */
export const __testing = { TIERS, tierFor, consume, buckets };
