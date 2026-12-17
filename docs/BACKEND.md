# Backend runtime: startup, auth & the sync pipeline

> Split out of CLAUDE.md (2026-08) to keep the root memory file lean. This is the
> authoritative deep-dive for this area; CLAUDE.md keeps only the summary and the
> cross-cutting landmines. Add new detail HERE, not to CLAUDE.md. References to other
> sections of the old CLAUDE.md resolve via the doc map at the top of CLAUDE.md.

## Backend

### Startup & auth

`index.ts` runs migrations, prunes redundant events, sweeps the clone cache, ensures the local
account, builds the app, installs the worktree ledger, starts the agentic background work, binds
the platform (`bindPlatform`, `platform/context.ts` → `registerPlatform`), starts the tracker worker
and the scheduler, listens, then starts the worktree sweep in the background (§ Worktree cleanup). There is one synthesized account (id 1): `ensureLocalAccount()`
shells out to `gh api user` at startup, caches the identity on the `accounts` row (refreshed
~daily; non-fatal offline — you lose "my turn" triage). Right after it, the boot awaits
`renameLegacyLimnBotLabels` (stored "Limn · alice" bot names → "Ensemble · alice", once) and
`reconcileLimnFindingAuthors` (`db/limn-bots.ts`, DB only, never fails the boot): it moves stored
Ensemble finding comments to their poster's `limn:` bot (or back to the person), and writes their
severity labels ([CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) § Ensemble findings are bots). API calls use `gh auth token`
(`getAccessToken`); SQLite opens `journal_mode=WAL` + `foreign_keys=ON`. There is no sign-in,
no session and no hosted mode.

### One-shot model calls (`review/llm.ts` `cheapComplete`)

Every tool-less, one-shot model call (the platform's report narration, syntheses, bot themes,
Chronology pointers and Slack report via
`ctx.llm.complete`; core's sprint briefs, themes and Ask, story labels, docs ranking and the
docs-check shortlist) goes through `cheapComplete`, and every one takes THE ONE CREDENTIAL LADDER
(`ai/credentials.ts`), the same as the agent runs:

1. **the reader's Claude Code login** (default) → the Agent SDK, one tool-less turn, with
   `ANTHROPIC_API_KEY` removed from the run's `env` so the login pays;
2. else **`ANTHROPIC_API_KEY`** from the environment → the Anthropic API directly
   (`@anthropic-ai/sdk`, loaded through `ai/runtime.ts` `loadAnthropicSdk`).

"Use my API keys first" (Settings → AI, or `ENSEMBLE_AI_USE_API_KEY=true`/`false`, which wins) puts the key first. No caller passes a key or a route
(`SUMMARY_ANTHROPIC_API_KEY`, `apiKey`, `localRoute` are gone). With no credential the call throws
the one auth line; under `ENSEMBLE_AI_DISABLED` it throws "Claude is switched off here." Pinned by
`ai/credentials.test.ts`, `review/llm-ladder.test.ts` (incl. the platform clients) and
`review/auth.test.ts`. Same model (Haiku 5.5) both ways.

### Status for the agentic passes

Every agentic pass exposes enough state for the SPA's ONE status line: Claude Review (SSE progress),
Check threads (`GET /api/prs/:id/claude-review/thread-check` → `progress.phase` + `threadsSent` /
`threadsCarried`), the sprint passes (`SprintGraphResponse.briefs {current, pending}` for progress,
`passes {briefsRunning, themesRunning}` — the in-memory `db/sprint-pass-flights.ts` — and
`pathsStatus.state`), the docs check (its run's `status`). Sprint Ask is request/response — the mutation's pending state is the status.

### Sync pipeline (`src/sync/`)

Pulls PR activity from GitHub into the DB; fully idempotent. **See
[SYNC.md](SYNC.md)** for the full pipeline (triggers, two-phase backfill vs
incremental, fetch loop, cancel, rate limits). In brief:

- **Trigger** (`scheduler.ts`): `node-cron` at `config.syncCron` →
  `syncAllRepos()` (off via `config.disableScheduler`); also repo-add + the manual/deep
  `POST /api/repos/:id/sync`. The periodic pass is always-on.
- **Adaptive polling is THE sync strategy** (docs/REALTIME-SYNC.md;
  `config.syncAdaptive` defaults to **`true`**). The cron is a **tick**, not a
  cadence — `isDue()` gates each repo by activity bucket (hot <1h→20s, warm <6h→60s,
  cold→300s), and incremental syncs run a conditional REST probe first (a `304` costs no rate
  limit). A probe's `200` marks the repo DIRTY and it is walked at most once per
  `SYNC_MIN_WALK_INTERVAL_SEC` (60s) — as soon as the cap allows, never lost. Manual sync,
  the first-sync two-phase, backfills and the viewed-PR refresh are not capped. A 3h
  INSURANCE walk replaces the old 30-min floor (same `since` window, so it never caught CI
  finishing, a thread resolve or a trunk move). Those updatedAt-SILENT changes are found by
  the SETTLE SWEEP (`sync/settle-sweep.ts`): every 5 min (hot/warm) / 15 min (cold), one
  aliased ~1-point-per-repo read of every open PR's head, CI rollup and unresolved-thread
  count; only the PRs that differ are re-synced (≤20 per sweep), and a trunk move schedules
  the ≤25 merge-state recheck (docs/REALTIME-SYNC.md § The settle sweep). The unsettled-PR
  backstop (`sync/unsettled-prs.ts`) runs after every walk AND every sweep. ⚠ Only a `2xx` probe
  is a change: a failing probe (non-2xx status, which `ghRestGetConditional` reports rather than
  throws) marks nothing dirty and walks at most every 15 min+ (doubling); a limiter's 403/429
  calls `noteLimited`.
  **`syncCron`'s default keys off `syncAdaptive`: `*/10 * * * * *` adaptive, `*/5` not** — a
  slow tick would pin every repo to it and negate the hot bucket, so the two MUST move
  together. A tick never starts while the previous one runs (`syncAllRepos`' claim), and a
  probe holds a `probing` slot, not `running`, so it neither reads as "syncing" nor refuses a
  person's Sync.
  **Landmine: an explicitly-set `SYNC_CRON` wins**, so
  an install pinning `*/5` silently keeps the old cadence with adaptive on.
- **Plan** (`sync-manager.ts`): never-synced → **full backfill** (`since = now −
  backfillDays`, default 90), run **two-phase** (a fast ~14-day foreground pass, then the
  deep backfill in the background) so the board fills in seconds — **breadth-first** across
  repos queued together: every repo's foreground pass before any repo's backfill
  ([SYNC.md § Breadth-first first sync](SYNC.md#breadth-first-first-sync)); else **incremental** from
  `lastIncrementalSyncAt − syncOverlapMinutes` (default 20). Status in `syncState`; a
  process-local running/progress set feeds the live UI.
- **Fetch** (`sync-repo.ts` + `github/queries.ts`): one fat `REPO_ACTIVITY_QUERY` (25
  PRs/page, `updatedAt DESC`) walked until `updatedAt < since`; per-commit changed-file
  paths via REST (`commit-files.ts`), cached **permanently** (immutable SHAs).
- **Persist** (`upsert.ts`): `persistPr()` upserts the whole PR subtree in one
  `runTransaction`, stamping `accountId`. **Idempotency is structural** — entities upsert on
  their GitHub **node id**, events on a `dedupeKey`; conflict targets are **composite**
  (`(accountId, githubNodeId)` / `(accountId, dedupeKey)` / child `(prId, githubNodeId)`).
  Derived thread state computed here.
- **Per-account token** (`getAccessToken`) threaded into the fetch, never
  module-cached; per-account `try/catch` so one bad token doesn't abort the loop.
- **Default-branch snapshot** (`sync/branch-status.ts` + `github/branch-queries.ts`, called at
  the end of every repo sync, foreground pass included): trunk head + its CI rollup onto
  `repos`, the last 100 trunk commits (90-day horizon) into `branchCommits`. **STRICTLY NON-FATAL** — it is an
  informational readout, so a token that can walk the PRs but chokes on the branch history must
  never cost the caller the PR sync that just succeeded. **TWO-PHASE, and the split is a cost
  decision**: GitHub prices a GraphQL call from requested nodes, so phase 1
  (`history(first:100)` × `associatedPullRequests(first:3)` = 400 nodes) is **4 points** (the
  widening from 20 commits — 80 nodes, 1 point — is an accepted cost; it feeds the
  branch-trends charts), while nesting `statusCheckRollup.contexts(first:100)` under that
  history would be ~10100 nodes ⇒
  **~102 points on every walk of every repo, green or red**, on a call adaptive polling re-fires
  every 120s. So failing-check DETAIL is a SECOND query (`buildCommitChecksQuery` — aliased
  `object(oid:)` lookups, shas as GraphQL VARIABLES, only the alias names are generated and
  those are index-derived) issued only for the commits phase 1 reported as failure/error/**pending**
  (pending is in the set because GitHub keeps the rollup PENDING while other checks run after one
  already FAILED). ≈1 point per non-green commit, capped by `COMMIT_CHECKS_ALIAS_CAP`=10 — worst
  case 11 points for an all-red window, and the actual figure is LOGGED (`N non-green commit(s),
  M with retrievable checks, K rate-limit point(s)`) rather than asserted. `contexts(first:100)`
  must NOT be lowered: the connection has no failures-first ordering, so a smaller page can
  return 100 green contexts on a red commit — a caret with nothing behind it.

**Lean storage (default).** `config.persistBodies=false` by default
(`PERSIST_BODIES=true` stores everything — larger DB, fully-offline detail).
**Comment + review bodies are ALWAYS persisted**: `reviews.body`,
`reviewComments.body`, and `prComments.body` are stored unconditionally so the
consolidated Feed can render full markdown (and review bodies still drive
substantive-review detection). Only the truly bulky, regenerable text stays
**lean-gated** — under lean, sync neither persists nor fetches the **PR description**
(`pullRequests.body`; ⚠ a model prompt never reads it stored, it reads GitHub's live — docs/CLAUDE-REVIEW.md
§ The PR description is read live), the review-comment **`diffHunk`**, and the
**`checkRuns` JSON** (the `ciStatus` enum is kept); `reviewComments.excerpt` is always
kept too. The commit **`message`** is lean-STORED but no longer lean-FETCHED (migration 0219): the
walk reads it, with the git author/committer name and email, so the AI vendor detector can scan its
trailers, and stores only the verdict (`commits.ai_signals`, `pull_requests.ai_signals`;
docs/AI-ADOPTION-REPORT.md § Detection). `commits.message` is still written only on PERSIST_BODIES,
and names and emails are never stored. That gated text is **hydrated on demand** when a
PR/thread opens (`sync/hydrate-detail.ts` → `PR_DETAIL_QUERY`, matched by node id/sha) and
**browser-cached** in IndexedDB (`PersistQueryClientProvider`; `pr`/`thread` queries
`staleTime:Infinity`; `useDetailCache.ts` invalidates on a newer feed `updatedAt`, or when a
feed fetched AFTER the cached detail reports a different `ciStatus` — CI finishing never bumps
`updatedAt`. The pass is `reconcileDetailCache(qc)` and the CI test is `ciDetailOutdated`, whose
time condition is what makes it settle instead of refetching on every feed event; a CI-only change
invalidates `['pr', id]` but never the PR's threads. Pinned against a real QueryClient in
`apps/frontend/test/prHeaderCi.test.ts`).
Migration `0010` makes the two `body` columns nullable (they're now written non-null on
every sync).

**Post-write settle and the PR change signal.** GitHub finishes a write after it answers: a push
is attached to its PR asynchronously, mergeability and CI settle later, and none of it bumps
`updatedAt`. Three in-memory modules close that gap; the contract is
[docs/REALTIME-SYNC.md § Post-write settle](REALTIME-SYNC.md#post-write-settle):

- `sync/pr-settle.ts` — `schedulePrSettle`, the per-PR re-read ladder (~5/15/45/120s) with the
  writer's expectations (`headSha`, `headNot`, `notConflicting`, `mergeStateNot`, `ciNot`), and
  `notePrChangedForPr(s)`, which write routes AWAIT before replying. Its front door for a push is
  `settlePrAfterWrite` in `sync/resync-after-write.ts` (resync, verify the head inside ~7s, hand
  off the rest).
- `sync/unsettled-prs.ts` — the backstop after every walk and settle sweep (merge state stored unknown, CI stuck
  `pending`) and `noteMergeLanded`'s trunk-moved recheck of a repo's other open PRs.
- `sync/pr-change-signal.ts` — `notePrChanged`, surfaced as `Repo.lastPrChangeAt` on
  `GET /api/repos`. Never a `sync_state` cursor.

`persistPr`'s `prev` read now also selects `headSha`, `ciStatus`, `mergeable`, `mergeStateStatus`,
`reviewDecision`, `inMergeQueue`, `mergeQueueEntryState` and `updatedAt`, and the exported
`boardVisibleMoved` decides from it whether to call `notePrChanged` once the transaction commits.
Two rules: ⚠ a first sighting counts ONLY for an OPEN PR (the deep backfill's merged PRs would
otherwise cascade a refetch on every SPA poll), and ⚠ a moved `updatedAt` counts (it stands in for
new reviews, comments, replies and commits, which are child rows). The merge-queue pair counts
only when the response carried it.

### Worktree cleanup (the ledger and the sweep)

Every agentic run that reads code (Claude Review, chat, AI Fix and Plan first, Check threads, the
replies pass, the CI review, the ticket review, diagrams, update-from-trunk)
checks a PR out into its own worktree, `<cloneDir>/<owner__name>/.worktrees/<sha>-<pid>-<n>`, made
ONLY by `review/clone-manager.ts` `addWorktree` and removed by the run's own `finally`. A crash, a
kill or a failed `git worktree remove` leaves a full checkout behind. Two pieces collect them:

- **The ledger** — `worktree_ledger` (migration 0146), one row per checkout: path, clone, repo,
  `kind` (`WorktreeKind`, `review/worktree-owner.ts`), `prId` / `ticket` / `runId`, the creating
  `pid` + a per-boot `instance` token, `pinReason` (`'running'` until the run lets go), created /
  last-used / released / removed, `removeReason`, `bytesReclaimed`. Account-scoped (`accountId`,
  NULL when the run named none; on `accountScopedTables()`); closed rows are deleted after 30 days.
  The OWNER is named by the run's manager around its call — `withWorktreeOwner({kind, accountId,
  prId, runId}, () => …)` — an AsyncLocalStorage `addWorktree` reads, so no signature below the
  manager (nor the platform contract) carries it. A checkout made with no owner in scope is ledgered
  as `'other'`. The writes go through a seam the boot installs (`installWorktreeLedger` →
  `setWorktreeLedgerHooks`), so the git helpers never open the DB in a unit test; every write is
  best-effort and never fails a run.
- **The sweep** — `review/worktree-gc.ts` `runWorktreeSweep`, with the policy pure in
  `review/worktree-gc-policy.ts` (`decideLedgered`, `decideOrphan`; the ORDER of the rules is the
  policy, read the header). Keep: in use by a job in this process (`liveWorktrees` — identity,
  never age); made by another LIVE Ensemble process and not idle (`WORKTREE_IDLE_DAYS`, 3); holding a
  fix the reader has not pushed (`ai_fixes` succeeded with a patch, not pushed — kept until pushed
  or discarded, at most `WORKTREE_PIN_DAYS`, 14), or a story build's repository the reader has not
  pushed. "Implement story" ledgers two kinds: `story_plan` (the plan pass's read-only checkouts,
  runId = `story_builds.id`; running while the session is `assessing` / `planning`, never holding
  work) and `story_build` (each repository's KEPT write tree, runId = `story_build_repos.id`: kept
  while `ready` with a patch — `storyBuildRepoStates`; docs/STORY-BUILD.md § The builder). Remove:
  PR merged / closed / gone; the run let go;
  the run's row is over; the creating process has exited; idle. A directory with NO ledger row
  (older builds, a failed write) goes after `WORKTREE_TTL_HOURS` (6) by its mtime. Removal is
  `git worktree remove --force` under the repo lock, an rm of what is left, then one `git worktree
  prune` per clone touched; the log line names the count, the reasons and the MB reclaimed.
  - ⚠ **Nothing outside the clone cache.** A path is removed only when its REAL path is exactly
    `<cloneDir>/<clone>/.worktrees/<entry>` (`isCacheWorktreePath`) and it is not a symlink.
  - ⚠ **No ledger, no sweep.** If the ledger cannot be read the sweep stops: carrying on would judge
    every ledgered tree by age alone and remove unpushed work.
  - **When:** once after `listen` (never awaited, bounded by `WORKTREE_SWEEP_MAX_MS`), and when a
    run makes a worktree — at most once per `WORKTREE_SWEEP_MIN_GAP_MIN` (10), fire-and-forget. One
    at a time.
  - The trees it keeps for a reason no clock sees (unpushed, another process) go into
    `heldWorktrees` (`clone-hygiene.ts`), which the LRU's `hasFreshWorktrees` honours.
  - ⚠ The boot hygiene sweep (`sweepCloneCache`, awaited before listen) **no longer deletes stale
    worktree directories** — it ran before the ledger is read and would have deleted unpushed work.
    It still repairs credentials, tightens permissions, prunes dead records and drops the
    resolver's fetch refs.

Settings → AI → **Disk space** reads `GET /api/storage/clones` (`CloneStorageResponse`: the shared
clones, the checkouts on disk, what the sweep freed in 30 days — `null` when unreadable, never 0);
one walk of the clone cache, cached for a minute. Tests: `worktree-gc-policy.test.ts` (each rule),
`worktree-gc.test.ts` (real git: removal, prune, bytes, refusal outside the cache, the ledger end to end).

---

### The repo Code tab (`repo-code/browse.ts`, `repo-code/local-source.ts`, `api/routes/repo-code.ts`)

A repo's default branch, file by file, for the repo console's Code tab. Routes: docs/API.md.

- **THE READER'S OWN CLONE FIRST, when it holds the synced head** (`local-source.ts`
  `localSourceFor`; `source: 'local'`, `localPath` on the wire). Found by the workspace session's
  discovery (`sandbox/workspace/discover.ts` `discoverReaderClones`, through `~/.claude/projects`:
  a clone Claude Code never opened is not found), accepted only by the sandbox's
  `checkLocalSource` (COMPLETE: not shallow, not partial, has the commit). Discovery reads the disk
  synchronously (bounded) and is kept `FOUND_TTL_MS` (5 min) per repo; a (repo, commit) verdict
  `CHECK_TTL_MS` (1 min). ⚠ **READ, NEVER WRITTEN**: only `ls-tree` / `cat-file` against its git dir
  (`--git-dir`, so neither the working tree nor the index is looked at: uncommitted work never
  shows), under the sandbox's hardened source environment (`readerPlace` = `sourceGitEnv()` +
  `SOURCE_GIT_CONFIG`: no global/system config, hooks, fsmonitor, lazy fetch, optional locks or
  replace objects). A missing body there is an error, never a download; any failure falls back to
  the cache. Pinned by `local-source-real.test.ts` (mtimes, `git status`, hook marks).
- **Else Ensemble's OWN clone cache, never the DB.** The cache is blobless
  (`ensureClone`), so the listing (`git ls-tree -r`) needs no download. Every read runs with
  `GIT_NO_LAZY_FETCH=1`, hooks and fsmonitor off: git's own lazy fetch would go through `origin`,
  which carries no credential by design, so a private body would fail and a public one would
  download silently. The ONE download is `fetchObjectsIntoClone` (clone-manager): the missing body
  by object id, under the reader's token, once; it is local from then on.
- **The commit is the SYNCED default-branch head** (`repos.default_branch_head_sha`), so the tab
  matches the trunk strip. When the cache holds it the listing is immediate. Otherwise a background
  copy (`prepareDefaultBranch`: `ensureClone`, then a BLOBLESS fetch — `fetchRefIntoClone({blobless:
  true})` — into `refs/pierre/browse/default`, under the repo lock) runs and the route answers
  `preparing`; a cold clone of a large repository outlasts Fastify's 60s request timeout. If the
  synced head is not on GitHub any more (or not synced yet), the fetched tip is shown.
- **One copy per repo per process**, in memory (`jobs`): claimed with a re-check after the last
  `await`; a ready copy is reused for `READY_TTL_MS` (10 min) while the synced head does not move; a
  failure is reported ONCE, as git's own `fatal:` line with the credential masked (`gitReason` —
  never the command line, which names local folders), then forgotten so Try again copies afresh.
- **The cache's LRU can evict the clone at any time** (`CLONE_CACHE_MAX_BYTES`). A listing that
  fails to read forgets its copy; a file read whose commit is gone throws `CommitNotCachedError`
  (→ 409, the SPA reloads the listing).
- Paths are matched EXACTLY (`--literal-pathspecs` + an equality check on the `ls-tree` record): a
  glob-shaped name reads literally; a folder or submodule is `missing`. Over ~1 MB
  (`MAX_FILE_CONTENT_BYTES`, checked with `cat-file -s` before the body is read) or a NUL byte →
  refused. Tests: `browse.test.ts` (fast, pure), `browse-real.test.ts` (slow, a scratch origin + a
  blobless clone), `local-source.test.ts` (the TTLs), `local-source-real.test.ts` (slow, the
  reader's clone), `api/routes/repo-code.test.ts`.

## ⚠ A local write stamp can DELETE the event it exists to record (`markPrReopenedLocally`)

**The rule.** A GitHub-write route stamps its row locally so the SPA's re-read from the local DB
reflects the write immediately (CLAUDE.md § Conventions). But `sync/upsert.ts`'s
`lifecycleTransitions` decides what to emit by comparing the **PRE-UPSERT** row against GitHub — so
a stamp that writes the POST state can erase the transition the next walk would have narrated.
Before stamping a state, check whether any event is derived from the state you are overwriting.

**Where it bites.** `pr_reopened` is emitted only when the pre-upsert row reads `closed`. The moment
`POST /api/prs/:id/reopen` stamps `state: 'open'`, every subsequent sync sees `prev.state === 'open'`
and the branch never runs again — **permanently**. A reopen done through Pierre would be missing
from the timeline and the feed forever, while the same reopen done on github.com still appears. So
`markPrReopenedLocally` writes the `events` row **itself**, inside `runTransaction`, with the SAME
`pr_reopened:<prNodeId>` dedupe key and `(accountId, dedupeKey)` conflict target the sync would have
used — the two writers stay idempotent against each other if a walk ever does reach the branch.

⚠ **The asymmetry is why this is easy to miss.** The CLOSE direction has no such problem: `pr_closed`
comes off the state branch (`pr.state === 'CLOSED' && closedAt`), not off `prev`, so
`markPrClosedLocally` is a one-line `.set()` and costs nothing. Writing the reopen stamp as its
one-line inverse type-checks, passes every existing test, and silently deletes the event.

Two more things the reopen stamp does that its mirror does not:

- ⚠ **It NULLs `closedAt`.** `db/automation-output.ts` computes `prs_closed_unmerged` as
  `mergedAt IS NULL` inside a `closedAt` WINDOW and never consults `state`, so a reopened PR that
  keeps its old close stamp is reported as abandoned churn until a full walk rewrites the column.
  `db/pr-liveness.ts` will not fix it either — that sweep only ever WRITES `closedAt`, never nulls it.
- ⚠ **It sets `mergeStateStatus: 'unknown'`, never a guess.** GitHub recomputes mergeability
  asynchronously after a reopen and the stored value predates the close; anything else lets
  `mergeVerdict()`, the Merge button, the Pending card and `db/triage.ts`'s `READY_MERGE_STATES`
  assert a landing verdict from a stale computation. Same write, same reason, as the close stamp.

The update is account-scoped in its OWN predicate (`eq(pullRequests.accountId, accountId)`) rather
than inheriting the route's check, and the events insert derives `repoId`/`nodeId` from that scoped
UPDATE's `.returning()`, so it cannot reach another account's repo. Route contract, permission rule
and failure codes: [API.md](API.md).

---

## ⚠ `req.raw.on('close')` is NOT a client-disconnect signal on a POST — watch the REPLY socket

**The rule.** On a POST, a client-disconnect abort must be wired to **`reply.raw`** (or the
hijacked `raw` after `reply.hijack()`), never to `req.raw`. Every billed-loop route in this
codebase has the same shape — a long run whose `shouldStop`/`aborted` flag exists so a client
that goes away stops costing money — and getting this wrong turns the whole route into a silent
no-op.

**Why.** A request's `'close'` event fires when the **REQUEST** is complete. For a POST that
means *the moment Fastify finishes reading the JSON body* — before the handler has done anything
at all, and while the client is still sitting there waiting for the response. So:

```ts
// ❌ permanently true before the first iteration
let aborted = false;
req.raw.on('close', () => { aborted = true; });
await runBilledLoop(…, { shouldStop: () => aborted });
```

The run breaks out of its very first iteration and every `send()` is suppressed.

**The failure mode is SILENT, not loud.** Nothing throws, nothing logs, no status code changes:

- the (since removed) annotations run routes returned **`generated: 0` inside a normal `200`** — indistinguishable
  from "everything was already cached";
- the digest **Regenerate** SSE twin returned a 200 with an **empty body** and no progress at
  all, even though the digests really were being generated behind it.

A route that looks like a no-op with no error anywhere is exactly what this produces.

### The verification

Measured with a standalone Fastify probe (2026-07-30), both directions, on the same server:

```
POST:  reqClosed = true    replyClosed = false     <- client still waiting
GET :  reqClosed = false   replyClosed = false
```

`reply.raw`'s `'close'` is the signal that was actually wanted: it stays false while the client
is waiting for the response and fires when the client goes away. That is why the fix is a
one-line swap rather than a redesign.

### What was fixed, and what must NOT be "fixed"

Fixed at four sites: the platform's annotations run routes (**JSON and SSE**), the
digest-regenerate SSE, and the per-item resolution-check route. (All four are gone: the others were REMOVED 2026-10-18, the annotations run route — the impact
note's — on 2026-10-30.)

⚠ **The `…/stream` endpoints that are GETs are unaffected and must not be changed.** Claude
Review and AI Fix stream over a **GET with no body**, correctly using the hijacked `raw`; a
GET's `req.raw` does not close early (see the probe above), so "harmonising" them would be a
change with no upside and a real risk of reintroducing the asymmetry.

**Any NEW POST that wants a client-disconnect abort needs this** — it is the shape every billed
loop here uses.

## My Turn — the ball rule

**MY TURN = the reader owes an action on this PR, and nothing they have done since the last RELATED
event discharges it.** Derived on every read from `reviews`, `review_comments`, `pr_comments`,
`commits` and the mention scanner's `pr_mentions` (plus, for the promotions below, the PR's own
merge and CI columns and `repos`' default-branch columns). Nothing about a CARD is stored: there is
no "done" state and no tombstone. A card appears when the state says so and vanishes when the state
says so. What IS stored is the reader's ONE switch, the survey (§ The fixed shape and the one
switch), and — since migration `0069` — a per-SUBJECT dismissal whose only power is to
hide what happened BEFORE it (§ Dismissals and one card per PR).

**My Turn = a person is waiting on you** (redesigned 2026-11-06). Three FIXED groups, in this order,
then the opt-in survey, then "Older":

| Group | Types |
|---|---|
| **Waiting on you** | `review_request`, `mention`, `thread`, `thread_reply`, `comment_reply` |
| **Re-review** | `pushed_since` |
| **Your PRs** — always on | `pr_approved`, `own_ready`, `own_ci_red`, `own_conflicts`, `own_thread` |
| **New PRs** — only with the survey on | `watched_repo_pr` |
| **Older** — collapsed | any card whose clock (`since`) is more than `MY_TURN_OLDER_DAYS` (14) old; still counted |

The order and grouping are code (`MY_TURN_ORDER`, `MY_TURN_GROUP_OF`, `myTurnGroupOf` in
`packages/shared/src/pending-rules.ts`). **A draft never summons** and **a muted repository leaves My
Turn entirely**: both are dropped from the seeds (`getMyTurn`'s open-PR list and `getThreadTurns`'
query), so the list, every count, the brief and the notifications move together.

### External repos on My Turn and the boards

An EXTERNAL repo's PRs reach My Turn, Open PRs and the Pending board ONLY as PROJECT PRs
([DATA-MODEL.md](DATA-MODEL.md) § External repos). Like the mute, it is a SEED filter: every PR select in
`getMyTurn` (and `getThreadTurns`) and the board's open-PR select in `getWorkspaceInsights` read
`prInBoardScope(watchedRepoIds, projectPrIds)`, never a filter over built cards. The account-wide read
(notifications, CLI) narrows through `accountBoardScope` only when the account has an external repo. The
fold's SURVEYS (metrics, the bot signal, red trunks, review counts, coupling) keep the WATCHED list.

### The first-onboarding lookback (`db/my-turn-floor.ts`, migration `0154`)

Every rule that reads the ONBOARDING FLOOR (S2, S3c, S3d, S5, S6; the table below) reads it through
ONE map built in `getMyTurn` by `myTurnFloorOf`: the repo's add time (`repos.createdAt`), or, for a
repo of the account's **first onboarding** (`repos.first_onboarding`), that time minus
`FIRST_ONBOARDING_LOOKBACK_DAYS` (7, `pending-rules.ts`). So the first landing on Pending shows the
last week's open business — a reply, a mention, a push since your review — instead of an empty
board, while a repo added later still starts clean at its add time.

- **The mark is written ONCE, at insert, by the reader's add** (`POST /api/repos` →
  `upsertRepo(…, { firstRun })`, `firstOnboardingFor`, inside the insert's transaction): true when
  the account has no repos yet, or when the request says `firstRun` (the first-run screen sends it
  for every repo of its batch — it adds them one at a time) AND every repo the account already has
  carries the mark. A walk's upsert never passes the option, the conflict update never touches the
  column, and once any repo was added another way no later add is marked (until the account is
  back to no repos). Existing repos were left 0 by the migration: an install that had repos is past
  its first landing.
- The same mark opens Pending's summary window (`PENDING_SUMMARY_DAYS` from the earliest marked
  add; docs/FRONTEND.md § Pending on the first landing). Pinned by `db/pending-first-landing.test.ts`.

### Everything Ensemble does on your behalf is not you (2026-11-08)

The owner's rule: **Ensemble's whole cycle is bot activity, and a PR the reader never PERSONALLY touched is
never My Turn.** Ensemble's reviews, findings, replies, story checks, pushes and merges are stored under
the poster's `limn:` bot, the person in a `limn_*_by_user_id` column (CLAUDE-REVIEW.md § Ensemble's
actions are bots), so every "what did you last do" clock (`lastActionClocks`), the comment-reply
candidates, the approval-answers-a-thread rule and the Feed's participation (`feed/my-turn.ts`) see
only what the reader did in person. ⚠ Never OR `limn_posted_by_user_id` / `limn_merged_for_user_id`
back into them. Like every bot action, an Ensemble action never returns the ball either.

- **Threads.** The reader's thread set is the reader ALONE: a person replying to the reader's Ensemble
  finding does NOT summon them. An Ensemble-rooted thread the reader replied in, in person, is S3(d) like
  any other. (On the reader's OWN PR their Ensemble's untouched finding is still not an "unanswered
  thread" — `ownPrNoteOpeners`.)
- **A review request only Ensemble answered still stands** (`db/limn-discharged-requests.ts`). GitHub
  drops the request when Ensemble's review is submitted under the reader's login. The `review_request`
  card is kept when the reader's newest request event is a `requested` one, no `review_requests`
  row exists, an Ensemble review posted for them came at or after it, and no review of theirs in person
  did; its clock is the request. The Feed counts it as `requested`.
- **A PR Ensemble OPENED for the reader is "Your PRs"** (`prOwnerId` / `trueAuthorId`:
  `limn_opened_for_user_id`, else the author): its CI, conflicts, approval, readiness and threads,
  Waiting on others, the ownership tests on the Pending cards, and the Feed's `authored`. It is never
  a "New PR". Nothing Ensemble does on it counts as the reader acting.

### Removed types (2026-11-06)

`your_pr` ("new activity on your PR"), `claude_review` ("New AI review by your Ensemble") and
`ai_approved_merged` ("Merged after your Ensemble approved") are gone from the fold, the wire, the board
and the CLI: none is a person waiting on you. A new AI review is the AI reviews tab's own badge
(below). `getUnseenOwnAiReviews` and `getApprovedThenMerged` were deleted; `claude_reviews.seen_at`
is still written by the AI Review tab (`markClaudeReviewSeen`) and served as `ClaudeReview.seenAt`,
and `accounts.approved_merged_since` is DORMANT (kept, never dropped). A stored dismissal or setting
that names a removed type is ignored on read.

### The AI reviews list — the newest AI review per PR (`db/ai-reviews-seen.ts`)

The tab (labelled **AI reviews**, key `claude`, `kinds: ['ai_review']`) is a STABLE REFERENCE list:
one `ai_review` card (`AiReviewCard`) per PR of the workspace, open or closed — its NEWEST AI review:

- the reader's own Ensemble: a finished full review (`kind IS NULL`, `succeeded`, not a router skip) at
  its finish time. A Claude + Codex pair is ONE review, on its first half, with the pair's one
  verdict (`pair_consolidation.verdict`), both halves' findings and the later finish;
- a teammate's Ensemble: an imported `kind = 'teammate'` row with a poster, at its post time.

Newest first, at most `AI_REVIEWS_LIST_CAP` (100) rows (`buildAiReviewCards`, then
`listNewestFirst`). `findingCount` leaves out praise and merged-away repeats. `ranByUserId` is null
for the reader's own Ensemble, else the teammate (in `users[]`).

⚠ **LOOKING NEVER REMOVES A ROW.** The workspace's **`workspaces.ai_reviews_seen_at`** stamp
(migration 0167; NULL = never looked) only says which rows are newer than the reader's last look:
the tab's badge is `PendingTab.newTotal` (`countNewAiReviews`), and the SPA tags those rows "New"
against the stamp its visit STARTED with (docs/FRONTEND.md § The AI reviews list). The ONE writer is
`markAiReviewsSeen` (`POST /api/attention/ai-reviews/seen`): it stamps the newest review time the
reader's list showed, clamped to now, and **never moves back**. The SPA sends it only while the tab is
on screen, and only when the newest row is newer than the response's own stamp — so the refetch the
POST starts sends nothing (no loop). Per WORKSPACE, server-side. (The "Seen today 14:32" blocks under
New are a per-browser ledger in the SPA, keyed by review id — docs/FRONTEND.md § The AI reviews list;
the server knows only the one stamp.)

⚠ **LIVE BOARD ONLY, COUNTED ONLY IN ITS TAB.** `buildPendingBoard` appends the cards AFTER
`getWorkspaceInsights` (`live` only) and sets `kindTotals.ai_review`; the daily brief, Slack, the
sprint report, `myTurn*` and the notifications never see one. Unscored (`DO_NEXT_UNSCORED_KINDS`), so
never "Do next"; a read-only tab (`pendingTabIsReference`), so it never keeps the board from reading
as empty. DB only: no GitHub call, no model.

### Dismissals and one card per PR (`db/my-turn-dismissals.ts`)

**A dismissal sets a subject down until something new happens on it** — for the item the reader
cannot act on now, or ever. It is built so that it cannot repeat the retired Done button's failure
(below), which stored "I dealt with this" and never expired:

- The SUBJECT is a pull request — never a card: one PR can
  hold several jobs, and dismissing the one on screen must not surface the next.
- `getMyTurn` passes EVERY candidate item through `MyTurnDismissalFilter.keep` BEFORE anything else
  looks at it — in particular before the fixed-precedence claim, or a dismissed review request would
  claim the PR and swallow the newer mention that should bring it back. An item is hidden only while
  its OWN clock (the section's `since`; a thread's `lastReplyAt`) is at or before `dismissed_at`. Anything later shows, ALONE: a new reply comes back as a reply, not as the review
  request that was set down. An item with no clock cannot prove it is newer and stays hidden.
- ⚠ **A subject with NO item at all DISCHARGES its row** (`dischargeable`, then
  `dischargeMyTurnDismissals`) — you acted, it closed, the request was withdrawn. So a later summons
  starts fresh. Without it, a re-requested review (clocked by the PR's FIRST request, which never
  moves) would arrive already dismissed — exactly the weeks-long hiding 0060 cites. Only subjects the
  read could have seen are discharged (a workspace fold has not looked at other workspaces' repos);
  a closed PR is dead wherever it lives. ⚠ A GET therefore sometimes DELETEs — bounded, indexed, and
  only when there is something to drop.
- Everything downstream reads the result, so the board, the brief's counts, the badges, the browser
  notification and the CLI all stop showing a dismissed item together. A dismissed PROMOTION goes
  back to its home tab (the promoted sets are built from the filtered sections) — the job still
  exists; it is only off the reader's plate. `MyTurnResponse.dismissed` lists subjects wholly hidden
  by a live dismissal (a subject with a newer item showing is back on the plate, and is not listed).

**Every My turn card has Dismiss** — the row's ✕ (on hover, the selected row, or always on touch),
the panel's button and `e` — all the same `PUT /api/my-turn/dismissals/pr/:id`.

**One card per PR, on the board only** (`onePerPr`, `getMyTurn(…, { onePerPr: true })`, passed only
by `getWorkspaceInsights`). With it the fixed claim is skipped, every section is built in full, and
each PR keeps ONE item: the lowest index in the FIXED type order (`MY_TURN_ORDER` — Waiting on you
types, then Re-review, then Your PRs, then the survey), then the OLDEST clock, then the item's own
id. Applied before the promoted sets, so an own-work item that loses to another job on its PR (your
unanswered thread on your own red PR) stays on its home tab. ⚠ **`GET /api/my-turn` does NOT pass
it** and keeps the fixed precedence: the notification watcher diffs item ids, and a deduplicated
list would flip the winner whenever a PR's top job cleared, announcing the runner-up as "new".

### What the predecessor did, and why it was wrong

`getAddedRepoActionablePrIds` tested exactly: *the repo has a `createdAt`, the PR opened at or after
it, the author is a non-bot who is not you, and the PR is open and non-draft.* It joined `reviews`,
`pr_comments`, `review_comments`, `commits`, `events` and `pr_views` **zero times**. The card was
therefore a fact about the PR's **creation**, and creation never un-happens — so it could not
self-clear while the PR stayed open. A PR the reader had approved eleven days earlier still rendered
"New PR from @robin-dunn". The **Done** button existed to compensate manually, and on this one
section the dismissal was **sticky forever** (no timestamp comparison, unlike the other four), whose
undo was fully built in the backend and mounted nowhere in the SPA.

⚠ **`repos.createdAt` was never the missing predicate.** It is an ONBOARDING FLOOR — its own comment
says "adding a repo with 400 open PRs dumps all 400 into My Turn on day one". Per-repo, viewer-blind,
evaluated once and monotonic. "Have I acted" is per-PR, per-viewer and time-ordered. They share only
a `>=` operator.

### The summons — what puts the ball in your court

Each rule is one card type (`MyTurnCardReason`) and one section of `MyTurnResponse`. "Human" means an
author id that is known, is not you, and is not in the global automation set (below).

| # | Rule | Type · section | Clock (`since`) |
|---|---|---|---|
| S1 | A review is outstanding from you (`review_requests` row with `user_id = me`) | `review_request` · `awaitingReview` | when it was requested |
| S2 | A PR in a repo you added, OPENED at or after its floor, that you have **never touched** (`mineLast == null`). **Only with the survey on** ("Also show new PRs nobody asked you about") — a survey of the workspace, not a summons | `watched_repo_pr` · `watchedRepoPrs` | `openedAt` |
| S3a | The newest **human** comment in a thread you opened is not yours, and the thread is unresolved. A bot reply never counts | `thread` · `threadsAwaiting` (`getThreadTurns`) | that comment |
| S3b | You had the last human word in a thread you opened, and it has gone **`likely_addressed`** | `thread` (`awaitingKind: 'likely_addressed'`) | your comment |
| S3c | A human **commit** after your last action AND at or after the repo's floor — new code makes your review stale. The PR's own age does not matter: a PR opened before the repo was added qualifies once a person pushes to it after the floor | `pushed_since` · `pushedSince` (`NewPrBall.kind === 'commits_after'`) | the newest such commit |
| S3d | In a thread SOMEBODY ELSE opened that you commented in, the newest human comment is someone else's, after your newest comment there, unresolved | `thread_reply` · `threadReplies` (`getThreadTurns`) | that comment |
| S5 | Your newest action on the PR is a **PR-level comment** or a **review with a non-blank body**, and a human commented at PR level after it | `comment_reply` · `commentReplies` | the FIRST such comment (when the ball came back) |
| S6 | A human **@-mentioned** you on an open PR after your last action on it | `mention` · `mentions` | `pr_mentions.mentioned_at` |

A red default branch is NOT a My Turn type (removed 2026-11-04: it showed under both lenses and is
not something the reader owes). It is the `ci_failing` trunk arm in Needs fixing, the trunk strip and
the brief's red-trunk line — informational, as CLAUDE.md § Merge says.

- **S3c, S5 and S6 are `direct`**, like every rule but S2: each needs you to have been involved.
  S2 alone keeps the maintainer test (`'maintained'` / `'none'`).
- **The onboarding floor reaches the new sources.** S3d, S5 and S6 need the summoning event at or
  after the repo's floor (its `createdAt`, a week earlier for a first-onboarding repo — § The
  first-onboarding lookback); without it, adding a repo and its 90-day backfill would surface two
  months of old replies and mentions at once. S2 and S3c read it in `getAddedRepoActionablePrIds`,
  per half: S2 by the PR's open time, S3c by the COMMITS it counts (narrowed once, so the count,
  the listed commits, the clock and `GET /api/my-turn/pushed-since/:prId` agree).
- **S6 reads a clock the scanner stamps** (`sync/mention-scan.ts`, [SYNC.md](SYNC.md) § "@mention
  derivation"): the newest mention of you by a human on each PR. A row with a NULL `mentioned_at`
  (the scanner has not restamped it since migration `0068`) shows no card — under-notifying is the
  safe direction. A new mention shows within one scan tick (5 min).
- **Your APPROVAL discharges S3a, S3b and S3d.** An `approved` review of yours on the PR STRICTLY
  later than the thread card's clock means you read the reply and approved without answering — done.
  Applied to the seeds inside `getThreadTurns` (`approvedSince`). Only `approved` counts (a
  `commented` review is not a verdict), and a human reply after the approval has a later clock, so
  it brings the thread back. ⚠ REPLY cards only: a `likely_addressed` card on your own thread is
  a commit after YOUR comment, so an approval later than that comment may still precede the fix —
  it is never dropped by an approval. Pinned by `db/my-turn-approval.test.ts`.
- **A draft never summons** — no type reads a draft PR (they include automation-authored PRs: a
  colleague can name you on a Dependabot PR).
- **One PR, one summons.** The PR-grained types claim PRs in a FIXED precedence —
  `review_request > pr_approved > mention > comment_reply > pushed_since > watched_repo_pr`
  — and each drops what an earlier type claimed. Thread-grained and own-work cards coexist with
  everything (each is a different job); the board then keeps one card per PR (`onePerPr`).

### What does NOT return the ball

⚠ **RELATEDNESS, NOT RECENCY.** A human comment that is not an answer to you does **not** summon
you back: a PR-level comment after your review, a comment in a thread you never wrote in. This is
the difference between the rule as specified and a naive "anything after me" rule, and it is what
stops a teammate's side-comment re-summoning you. ⚠ **S5 is narrow on purpose**: it fires only when
your LAST action on the PR was itself something said on the conversation — a PR-level comment, or a
review with a non-blank body (`lastActionClocks.mineLastHasBody`). A bare approval or a bodiless
`commented` review is not. It can still fire on a courtesy "thanks, merged" after your "LGTM";
Dismiss is the escape, not a wider or cleverer rule.

⚠ **NO BOT ACTION EVER RETURNS THE BALL — INCLUDING A PUSH.** This **deliberately diverges** from
Chronology (`db/pr-intervals.ts`), which counts *every* commit regardless of author because a push is
code arriving whoever's name is on it. That is right for an aggregate flow measure and wrong for a
personal summons: a formatting bot's push is not a reason to re-read a PR. Both rules are correct for
their own question — **do not "fix" one to match the other.**

⚠ Bot-ness resolves through the **global AUTOMATION set** — `globalAutomationUserIds()`
(`db/automation-ids.ts`): `users.isBot` ∪ `users.github_type = 'Bot'` ∪ the `AUTOMATION_VENDORS`
logins and prefixes. `getMyTurn` reads it ONCE and hands it to every rule, and the mention scanner
builds from the same set, so a mention it stamps is one the ball rule honours. Why not `users.isBot`
alone: S3d, S5 and S6 read OTHER people's comments, and on the dev DB five accounts GitHub types as
a Bot but `isBot` misses wrote **112 PR comments on 82 open PRs** (google-cla 73, socket-security
24, plat-github-action 12, gitguardian 2, jit-ci 1) — each would have summoned you as "a person
commented after you". The wider set also stops Copilot and plat-github-action pushes returning the
ball (S3c), and stops a PR opened by a GitHub-typed Bot being a "New PR" (S2). `users.isBot` itself
is unchanged.

⚠ It is still **never `hiddenBotUserIds`**, which REQUIRES a `workspaceId` — and `getMyTurn` also
runs **unscoped** for the notification watcher. So a workspace's manual "this is a human" cannot
reach it; accepted, because every member is an account GitHub types as an App or a known vendor
login. A commit or comment with a null author is *not* a human (unproven must not summon).

### Discharge

Any action of yours at or after the summoning moment: a review of **any** state (a bare `commented`
review counts), a review comment, a PR comment, or a commit (`lastActionClocks`). The thread types
(S3a, S3b, S3d) clear when you comment in that thread or it is resolved. Every type clears when the
PR closes. The promotions below clear on STATE, not on your action: the build goes green, the
conflict is resolved, the PR stops being ready, the thread gets a reply or a later commit, the
branch goes green.
⚠ `pr_views` is NOT an action — `markPrViewed` stamps on pane open, so reading it here would clear
cards on hover.

⚠ **`events` is NOT usable for this.** It looks free and is **lossy**: `sync/upsert.ts` emits
`review_submitted` only when `isSubstantiveReview` passes, so bodiless `commented` reviews produce no
row at all — precisely the actions this rule must see.

### Where the test goes, and why it must go there

⚠ **FILTER THE SEED LIST, NEVER THE BUILT ARRAY.** `myTurnTotal = ranked.length` is taken *after* seed
assembly and *before* the 50-slice. Removing seeds moves numerator and denominator together and every
cap disclosure stays arithmetically true; removing cards after the slice — or on the client — leaves
`myTurnTotal` stale and over-claims "50 of 148".

⚠ It belongs **inside `getMyTurn`** — its section gates and its helpers (`getAddedRepoActionablePrIds`,
`getThreadTurns`, `lastActionClocks`) — so the board, the browser notification, the brief count and
the CLI move together. (`getAddedRepoActionablePrIds` once had a second caller,
`getActionableActivityIds`; it was deleted with the dismissals table.)

### Two adjacent bugs the Done button was hiding

⚠ **`getThreadsAwaiting` (now `getThreadTurns`) had no `state = 'open'` predicate.** With dismissals removed it returned 31
threads, every one on a PR that had already merged or closed — each previously hand-dismissed.
Deleting the button without this makes the board strictly worse.

*(History: a "Claude review ready" My Turn type lived here from 2026-09 — first on the ball rule,
then SEEN-based from 2026-11-04 — and was removed 2026-11-06, § Removed types.)*

### The card must explain itself

"New PR from @x" is true only of S2. A row kept by S3c reads **"You approved · @robin-dunn pushed 2
commits since"**, and its section chip says **"Pushed since"**. `MyTurnCard.ball` carries the FACT and
the SPA picks the WORDS — a chip keyed on `reason` alone said "New PR" directly beside that detail,
the card contradicting itself in two adjacent elements. ⚠ An **absent** `ball` falls back to the
section label, never to a guess: the field is trailing-optional for wire tolerance, and an older
response must not have "Pushed since" invented over a PR nobody has touched. (S3c is now its own
`pushed_since` type with its own chip, so the chip no longer depends on `ball`; `ball` still carries
the pusher and your last action for the detail line.)

### What the card shows under its detail line (display only)

Two facts ride the card so the reader need not open the PR. Both are folded from data the fold
already holds or reads in one batched select, so **the board still fetches nothing on mount**, and
both are **display only**: never in `detail` (Slack prints it), a work-plan fact, a payload hash or
a model payload.

- **The reply** (`MyTurnCard.reply`) on the three reply-type cards: `thread` (only when somebody
  replied), `thread_reply` and `comment_reply`. Only the answer, never the thread. ⚠ **Never on a
  `likely_addressed` thread** — its stored comment is the viewer's OWN, so showing it as "the reply"
  would be false. The server caps the body at `MY_TURN_REPLY_MAX_CHARS` (1,500; cut on a word
  boundary by `capMyTurnReply`, flagged `truncated`); the SPA renders it through `Markdown`, clamped
  to about four lines with a local "Show more", and a cut body offers "Open thread" / "Open PR".
  `CommentReplyItem.replyBody` carries the capped body for `comment_reply` (the thread sections
  already carry `lastReplyBody`).
- **What was pushed** (`NewPrBall.commits`) on `pushed_since`: the newest `PUSHED_COMMITS_SHOWN`
  (5) of EXACTLY the commits `humanCommitsAfter` counts — `lastActionClocks` keeps those commit ids
  as it counts them, and `getAddedRepoActionablePrIds` reads `(sha, message_headline, author,
  committedAt)` for the survivors' newest five in ONE `inArray` select (the wide clocks read stays
  headline-free). "and N more" is `humanCommitsAfter − commits.length`. ⚠ `headline: null` is "not
  synced yet" and renders as such, never as an empty line. The SPA shows them behind a CLOSED
  disclosure, "N commits since you approved / last reviewed / last commented / last pushed" (the
  anchor is the reader's last ACTION — `lastActionClocks.mineLast` — never a view, so never "since
  you last looked"). Opening it fetches `GET /api/my-turn/pushed-since/:prId` (`db/my-turn-pushed-since.ts`):
  EVERY counted commit, by running the same `lastActionClocks` on the one PR, so the list and the
  count cannot disagree; the inline five show while it loads.

`commits.message_headline` (migration `0072`) is GitHub's `messageHeadline`, SELECTED ON
EVERY WALK (not lean-gated like `message`, which stays the full body for PR detail), capped at 200
chars and written ONLY when the key was received (`persistPr` spreads `{}` otherwise). Commits
stored before the column existed are filled by `sync/backfill-commit-headlines.ts` after every walk
(both the manual and the scheduled tail): open PRs with a headline-less commit, most recently
active first, 40 per run in `nodes(ids:)` batches of 20 (`commits(last: 100) { oid messageHeadline
}`, about one point each), writing only rows still NULL. A commit older than a PR's last 100 is never
returned, so each PR is asked at most once per PROCESS (an in-memory set) — budget-aware and strictly
non-fatal like its siblings.

### Heading facts (board only, display only)

The Pending cards lead with what happened ("@alice mentioned you: …"). The server's `detail`
strings stay as they are (Slack and notifications print them), so the SPA builds the headings from
optional facts that `db/my-turn-card-facts.ts` adds to the cards:

| Field | Card | From (synced rows only) |
|---|---|---|
| `mentionedById`, `mentionExcerpt` | `mention` | the `pr_mentions` author; their comment in `pr_comments` / `review_comments` / `reviews` that matches `mentionsLogin` on the TYPED lines (quote-replies do not count), at the stamped time, else their newest match |
| `comment` (`MyTurnCommentRef`) | `mention`, `comment_reply` | WHICH comment the card is about, so a click lands on it: the mention's matched row above (`pr_comment` / `review` by id; a review comment as `review_comment` + its thread's id, `path` and live `line`, one batched `review_threads` read over the hit threads); for `comment_reply` the first person's PR comment after yours (`CommentReplyItem.replyCommentId`, already in the fold — no read). Absent ⇒ the SPA opens Activity as before |
| `threadPath`, `threadLine` | `thread`, `thread_reply`, `own_thread` | the thread row the section already carries |
| `committerId` | `thread` with a `likely_addressed` ball | the author of the FIRST commit after your comment whose `commit_files` list holds the path (the `derive-thread-state.ts` predicate), passing over bots (`globalAutomationUserIds`), you and unattributed commits — the ball rule's exclusions |
| `firstComment` | `own_thread`, `untouched_thread` (+ `line`) | the thread's oldest stored review comment (one body read per thread; a blank one moves on to the next) |
| `requesterId` | `review_request` | `review_request_events.requester_user_id` of the NEWEST stored event naming you, when it is a `requested` one (`reviewRequesters`). Absent when that newest event is a withdrawal, the requester is NULL (pre-`0081` row, ghost) or is you, or the PR's history is at the selection's 25-event cap (the real newest request may be past it). The card qualifies only on a personal request (`review_requests.user_id`), so team requests are not read. The SPA heads the card "<name> asked you to review" and drops the action line's "by <author>" when the author asked |

Quotes are `CardExcerpt`s: plain text (markdown and HTML stripped), at most
`CARD_EXCERPT_MAX_CHARS` (200), cut on a word, `truncated` when cut. A mention deep in a long
comment is brought into view with a leading "…".

- ⚠ **They ride `withFailingChecks`** — only `GET /api/attention` asks (`withBoardFacts` in
  `getWorkspaceInsights`). The brief, the work plan and every narration payload never pay for these reads.
- ⚠ **Read AFTER the board LISTS, for the listed cards only.** The board folds UNCAPPED, so reading
  over every built card read ~1,600 comment bodies per load on a real workspace to decorate ~50.
  `buildPendingBoard` passes a `BoardFactsSink`; the fold registers its jobs and the board runs them
  with the ids `rankPendingTabs` listed. With no sink (a capped caller, the tests) they run inside
  `finish()` over every built card. Either way they cannot add, drop or re-count a
  card (`my-turn-card-facts.test.ts` pins ids, details and totals as the same with or without them).
  Never in a `detail`, a payload hash, the work-plan hash or a model payload.
- ⚠ **Absent is "not known"**: no excerpt found, no stored touching commit (the heuristic also fires
  on an outdated thread or a bot marker), an unmapped author. The SPA drops that clause.
- **No `requesterId` for `review_request`.** The review-request history stores who was ASKED, not
  who asked: `REVIEW_REQUEST_HISTORY_NODE` selects no `actor`. Adding it needs the selection, a
  column on `review_request_events` and a backfill.

### The fixed shape and the one switch

Nothing about My Turn's types, groups, order or ranking is a setting any more (2026-11-06). The
reader has ONE switch, in Settings → Pending → My Turn: **"Also show new PRs nobody asked you
about"** (the survey, S2). PER ACCOUNT: one account is one reader, in every workspace.

- **Storage.** `accounts.my_turn_settings` is `{ show: { watched_repo_pr: true } }` when the survey
  is on and NULL when off ([DATA-MODEL.md](DATA-MODEL.md)). Every reader resolves it through ONE
  shared function, `resolveMyTurnSettings` (`packages/shared/src/my-turn-settings.ts`), which reads
  only `show.watched_repo_pr === true` — an older blob's type switches, order and weights are
  IGNORED (never migrated), and garbage resolves to off. The server-side read is
  `getMyTurnSettings` (`db/my-turn-settings.ts`), straight from `accounts`, never from the
  local-account cache. The one writer is `PUT /api/me/my-turn-settings` ([API.md](API.md)), whose
  setter refreshes the local-account cache and stores NULL when off.
- **The survey is REMOVED, not hidden, while off.** Its section is not computed, so the list, every
  count, the brief, the notifications and the CLI shrink together. `configKey` (on `GET
  /api/my-turn`) changes with it, so the notification watcher re-baselines instead of announcing the
  backlog.
- **Your PRs are always in My Turn and MOVE from their home tab**: `own_ci_red` (a red build),
  `own_conflicts` (a conflict, in a repo you can push to), `own_ready` (GitHub will merge it now, or
  once the branch is updated) and `own_thread` (a review thread with no reply and no later commit for
  a day — or one an Ensemble, yours or a teammate's, holds STILL OPEN at the PR's current head with no
  reply from you since: `own.stillOpen`, `db/still-open-threads.ts`, docs/CLAUDE-REVIEW.md
  § Still-open points). Each is `direct`.
  - ⚠ **A PROMOTED CARD MOVES, IT IS NEVER LISTED TWICE.** `getWorkspaceInsights` builds
    `promotedCi` / `promotedConflicts` / `promotedReady` / `promotedThreads`
    from the one `getMyTurn` result (after `onePerPr`), and each home builder (`ci_failing` your-PR
    arm, `merge` / `update_branch`, `conflicts`, `untouched_thread`) drops those ids from its SEED
    list before its `kindTotals`. Needs fixing, Ready to land and Unanswered threads therefore hold
    everyone else's PRs — and yours only when My Turn does not (its repo is muted, or the item lost
    one card per PR).
  - **The population is the home card's exactly**: your own open PR, non-draft, with an activity
    event inside `maxQuietDays`, classified by the same functions (`db/pending-classify.ts`:
    `isRedCiStatus`, `isConflicting`, `forwardKindOf`). `own_conflicts` keeps the `conflicts` write
    gate; a thread you started on your own PR stays on its home tab.
  - ⚠ **A PR carrying a dependency tool's marker is never promoted**, even under your own login
    (a Snyk fix pushed with your token): it is a dependency PR and lives in the Dependencies tab.
  - `own_ready` takes `pr_approved`'s claim: the ready card carries the approval standing and the
    Merge button, so one job is one card.
- **The Pending mute removes a repository from My Turn** (db/pending-mute.ts): `getMutedPendingRepoIds`
  is read once and its repos are dropped from the open-PR list and the thread query. Other tabs are
  unaffected — your own red build in a muted repo goes back to Needs fixing.
- **"Only a bot reviewed this" is not a Pending item.** The `bot_only_review` kind is REMOVED
  (2026-11-20) from `InsightKind`, `PENDING_KIND_RANK` (the later kinds moved up one) and
  `DO_NEXT_UNSCORED_KINDS`; a PR only a bot reviewed is normal practice. No card, count, Slack line
  or ⌘K entry names it. `bot_signal` is the one bot kind the fold still emits, and the attention
  route still filters it out.
- **The ranking is fixed.** Every scored Pending tab uses `DO_NEXT_RULES.weights` (proximity 50,
  stall 30, relevance 20); `rankPendingTabs` still returns them as `rules` with the fixed type order
  and `myTurnOff`. My turn itself is NOT ordered by score: `listTab` sorts it by group
  (`tabGroupRank` → `myTurnGroupOf`, "Older" last), then LONGEST WAITING FIRST (the oldest `since`),
  then `compareScored`. The cap per list group then cuts from the end, so "Older" goes first.
- **The brief counts a promoted red build once**: `ciFailing` counts only the `ci_failing` cards
  that were not promoted (every red trunk stays on the `trunkRed` line). A save drops the account's
  cached roll-up counts (`clearDailyBriefCountsFor`).

## Waiting on others, and the review target (CORE)

The Pending board's eighth tab, **Waiting on others** (`waiting`, kind `waiting_on_others`), lists the
reader's own open PRs where it is SOMEONE ELSE's turn, and says who has it and for how long in
WORKING hours ("With sam · 6h"). It is READ-ONLY information.

| Piece | Where |
|---|---|
| The wait fold | `db/review-waits.ts` `reviewWaitsFor` (one fold, three readers) |
| The cards and the notes | `getWorkspaceInsights` — the (3b) block (`withWaiting`) and `noteReviewTargets` in `finish()` |
| The tab | `PENDING_TABS` `{ key: 'waiting', byWait: true }`; `db/pending-tabs.ts` `listByWait` |
| The PR pane | `GET /api/prs/:id/review-waits` (`getPrReviewWaits`), `GET /api/prs/:id/reviewer-candidate` (`getReviewerCandidate`) |
| Tests | `db/waiting-on-others.test.ts`, `db/flow-detail.test.ts` (the headline), `rate-limit.test.ts`, `apps/frontend/test/reviewWaits.test.ts` |

- **Who is listed.** The reader's own open, non-draft PRs (the board's `openPrs`: an activity event
  inside `maxQuietDays`), not a dependency PR, with at least one OUTSTANDING request (`review_requests`
  — GitHub drops a row the moment that person reviews, so a row IS "asked and not reviewed since") to
  a PERSON or a GitHub TEAM. A request to automation (the workspace's bot union) or to the author is
  not a holder; a PR whose only holders are bots is not listed.
- ⚠ **NOT THE READER'S TURN, BY THE BALL RULE.** A PR with ANY My Turn card in the same fold (one
  per PR on the board — a mention, a reply, new activity…) or a live dismissal (`myTurnDismissed`) is
  left out: the reader owes something there. So is a PR where a PERSON (not a bot, not the reader)
  asked for changes after both the last push and the newest request — the author's move. A muted
  repository's PRs have no My Turn card, so they can be listed here: the reader's own ball rule
  decides.
- **"Waiting for a teammate's Ensemble to review"** (2026-11-10). `limnVerdictWait: true` on a row whose
  head the reader's own Ensemble review is posted at and no teammate's Ensemble has reviewed, when a teammate's
  Ensemble ran an AUTO review in the workspace within 14 days (`db/teammate-verdict-wait.ts`; AI on only).
  A label beside the ref, never a holder, a count or a score (docs/TEAM-REVIEW.md § 4).
- **The clock.** Per holder: the NEWEST stored `requested` event naming them (a re-request — and a
  Nudge — restarts it), else the PR's `firstReviewRequestedAt`, else `openedAt`, clamped to the PR's
  life; a team is matched to its events by slug (`teamSlugOf`, and `owner/slug` for a locally stamped
  team). The history keeps 25 events per PR, so a very busy PR can fall back to an EARLIER clock: an
  over-statement, never an invented zero. `workHours` is `buildWorkingCalendar` over the PR's
  workspace settings (Chronology's calendar). Holders are sorted longest wait first; the card's
  `waitHours` is the first.
- **THE REVIEW TARGET IS CHRONOLOGY'S FIRST-LOOK BUDGET** (`budgets.firstLook.good`, per workspace,
  default 4 working hours) — there is no second setting. `overReviewTarget {targetHours, waitedHours}`
  rides a card while its longest outstanding request has waited LONGER than it: on `waiting_on_others`,
  on `stalled_review` (the longest outstanding request) and on a My Turn `review_request` (the request
  of YOU). Board only (set under `withFailingChecks`), display only: never in `detail`, a score, a hash
  or a count, and no card is added or dropped by it.
- ⚠ **COUNTED NOWHERE BUT ITS OWN TAB.** The cards are built only when `buildPendingBoard` runs LIVE
  (`withWaiting`) — so the Slack snapshot (a TEAM digest; `waiting` is a PERSONAL tab there), the
  daily brief, the work plan, chat and every `/api/pro/*` payload never see one, and no `myTurn*`
  total moves (`waiting-on-others.test.ts` pins both). The tab's `total` is `kindTotals.
  waiting_on_others`. The first-landing "every tab is empty" test ignores it (`boardIsEmpty`): it is
  information, and the empty board lists those same PRs with what blocks each.
- **UNSCORED, LONGEST WAIT FIRST.** The Do next score ranks what the READER can do next; here there
  is nothing to do but wait (or nudge). `listByWait` sorts by `waitHours`, then PR id, capped per list
  group like every tab; no `scores` entry; `listedCardIds` (the work plan's population) never holds one.
- **Nudge / Ask someone else** are CLICKS only, through the existing `POST /api/prs/:id/request-reviewers`
  (re-checks write access; STAMPS `review_requests`, then `notePrChangedForPr` cascades; plus one
  settle read so a Nudge's new request event arrives). Nudge re-asks the same PERSON (GitHub's
  re-request; not verified against live GitHub that an already-pending request re-notifies — the API
  call is the one the "Re-request review" button makes). A TEAM gets no Nudge: `review_requests`
  stores GitHub's team NAME, not the slug `team_reviewers` needs. Ask someone else fetches its one
  candidate on the click (`getReviewerCandidate`: the Suggested row's pipeline, people only, minus the
  author, the reader and anyone asked, least loaded first by the `reviewer_load` review-debt rule),
  names them, and asks only on the reader's confirm. It adds a reviewer; it removes nobody.

## The Dependencies tab — dependency automation and security (CORE)

The last Pending tab (`deps` in `PENDING_TABS`) holds two card kinds: **`security`** and
**`dependency_bump`**. Deterministic, no model, no new route and no new table
(the four `pull_requests` columns it reads are in [DATA-MODEL.md](DATA-MODEL.md) § `pull_requests` —
dependency + security signals). Built in `getWorkspaceInsights` (`db/queries.ts`), ranked in
`db/pending-tabs.ts`, scored in `db/work-plan.ts`.

### A dependency PR is listed ONLY there

A **dependency PR** is an open PR whose resolved author role is `'dependency'`
(`authorAutomationFor(…).role`, below): a dependency bot opened it, or a person's PR carries a
dependency tool's own marker (`pull_requests.dependency_vendor`). The fold resolves the set ONCE
(`depPrIds`, right after the open-PR select) and every other PR kind drops those PRs from its SEED
list, **before its `kindTotals` is taken** — so each total is exactly its cards, and one PR never
shows the same merge state in two tabs.

| Kind | Dependency PRs |
|---|---|
| `ci_failing` (the `your_pr` arm) | excluded — the Dependencies card says "CI failing" |
| `merge` / `update_branch` | excluded — the Dependencies card carries the merge actions |
| `conflicts` | excluded — the Dependencies card carries the same resolver entry |
| `stalled_review`, `reviewer_routing` | excluded — the card says "Needs review" |
| `untouched_thread` | excluded — filtered from `threadRows` before the total |
| `my_turn` | **KEPT.** A review requested of you on a Dependabot PR is a direct summons and wins. `getMyTurn` reads no `depPrIds`, so a thread you started on one, or a marker PR under your own account, also stays — except that the own-work PROMOTIONS skip a marker PR (§ My Turn — Settings), which would otherwise be listed twice |
| `reviewer_load` | **KEPT.** It counts a person's review queue the way GitHub holds it, and is a strip about people, not a PR card |

`rg -a "depPrIds.has" apps/backend/src/db/queries.ts` shows the six exclusion sites plus the builder.

### One card per PR

For each PR in the open-PR population (the board's one admission floor, below):

- **a dependency PR** gets a `security` card when its own markers fix a known advisory
  (`security_fix` set) or a live automation alert names one, and a `dependency_bump` card
  otherwise. It carries its merge fields and, on the board, its merge actions. Never both kinds.
- **a person's PR** gets a `security` card (`dependencyUpdate: false`, `depState: null`, `fix: null`)
  only for a live alert, and KEEPS its other cards: the alert is an extra job, not the PR's home.

Card facts, all read off the synced row:

- `depState` (`dependencyPrState`, `db/dependency-cards.ts`), first match wins: `conflicts` →
  `ci_red` → `behind` → `ready` → `needs_review` → `blocked` → `unknown`. NULL columns are NOT
  OBSERVED and fall to `unknown`, never to `ready`. ⚠ **A red build GitHub would still merge is
  `ready`**, not `ci_red`: `unstable` means only NON-required checks are red, and `unstable` is
  mergeable (`READY_MERGE_STATES`, `mergeVerdict`). So a ready dependency PR and a person's `merge`
  card print one sentence for one state: the `ready` detail IS
  `mergeCardDetail('merge', mss, 0, inMergeQueue)`. ⚠ While GitHub's merge queue holds the PR
  (`inMergeQueue === true`; null claims nothing), every state except `conflicts` and `ci_red` says
  `MERGE_QUEUE_CARD_DETAIL` ("In the merge queue. GitHub merges it from here.") — the same sentence
  `mergeCardDetail` gives a queued `merge` / `update_branch` card. Its 4th argument is REQUIRED at
  every caller (the card emitters, My Turn's `own_ready` seed, this `readyDetail` and both
  work-plan `reason` sites), or a queued PR's card and its ranked row say different things.
- `severity`: `high` when a tool's marker or alert names an advisory, `warn` for Dependabot's
  inferred fix with no alert behind it, `info` for a bump.
- `relevance` (direct / maintained / none, the merge block's three tiers) feeds the ranker weight
  and the colour only, never an ownership claim. ⚠ **NOT MUTED**: the Pending mute reaches `my_turn`
  only.
- `viewerCanPush` is a VISIBILITY gate for the merge controls. There is no write gate on the kind
  (the merge/routing precedent), unlike `conflicts`.
- `advisoryIds` is every id the fix and the alerts name, canonical, deduplicated, fix ids first,
  complete up to the 50-id safety cap. `detail` ("Fixes GHSA-… and 2 more") counts the FIX's own
  ids only, never an alert's: the PR may not fix what a tool flagged. `alerts` is the newest 3;
  `alertCount` is the whole population behind the "+N".

### Who opened it — the author resolution

ONE resolution feeds the card's byline, its side of the People / Automation lens and its
Dependencies-tab membership, so the three cannot disagree. It is read ONCE per fold
(`resolveAuthorAutomationInputs`), and `prRef` stays synchronous.

- **The SET** is `hiddenBotUserIds`, widened: `users.isBot` ∪ the review-bot logins ∪ every
  account GitHub TYPES a Bot (`users.github_type = 'Bot'` — the Apps whose login GraphQL returns
  without `[bot]`: 7 such users on the dev DB, who wrote 112 PR comments on open PRs) ∪ every
  `AUTOMATION_VENDORS` login and prefix ∪ the workspace's automated rows. ⚠ A manual "this is a
  human" still removes the actor from EVERY half. The same set drives the Timeline's `excludeBots`
  and the Feed's people/bots split: measured, 34 events from five accounts became hidden there (Copilot,
  lumberbot-app, ImgBotApp, diffray-bot, orbisai0security).
- **The KIND** is `classificationKindForUser`, now seeded from the non-review vendors too
  (renovate, snyk-io, imgbot…), so a byline names the tool instead of a nameless "Bot". The
  REVIEW_BOTS seed still wins; a STORED kind beats the new seed, and only a NULL stored kind takes
  it. ⚠ **EXACT LOGINS ONLY** (`exactAutomationVendorUsers`): this map is also the bot drill-downs'
  "is this id classified here" gate, which then resolves the login, so a prefix match
  (`semgrep-code-<org>`) would hand a workspace another org's name. A prefixed login still counts as
  automation and still gets its role; only its brand waits for a workspace row.
  `classificationKindForUserForAccount` is unchanged: it feeds the cross-org benchmark.
- **The ROLE** is `authorAutomationFor` (`db/dependency-cards.ts`, pure): (1) a dependency
  tool's marker on the PR ⇒ `{role: 'dependency', kind: the tool, source: 'account' | 'marker'}` —
  the marker wins the role even over an automated author with another role (Socket Fix and Frogbot
  run as `github-actions`); (2) an author outside the set ⇒ null, a person; (3) otherwise the
  manual role, the login vocabularies, a non-`review` stored role, a review-bot kind, and last
  `code_agent`. ⚠ **The last resort is `code_agent`, NOT `resolveActorLanes`' `quality_gate`**: an
  unknown automation that OPENS a PR writes code. Different question, deliberate divergence.
- `authorIsBot` / `authorBotKind` keep their meaning, a claim about the ACCOUNT. `automation` is a
  claim about the PR, which a marker can make of a person's account.
- `ci_failing` carries the same four author fields: the viewer on `your_pr`, the LANDING PR's
  author on `trunk`, and none (the people side) when no PR resolved. So the lens has ONE predicate
  for every card, `pendingAuthorSideOf` in `packages/shared/src/pending-rules.ts`.
- ⚠ **The review standings and the failing-check names are ONE fold** (`foldPrFacts`, which
  replaced `foldStandings`), called at BOTH sites — the my_turn seed rows (drafts and ultra-stale
  PRs included) and `openPrs` — so no card can gain one fact and miss the other. The PR-side names
  come from the newest `ci_status_events` row for the PR's CURRENT head (`db/failing-checks.ts`),
  used only when that row is red. `prRef` spreads `failingChecks` / `failingCheckTotal` only while
  the row is red AND its `headSha` equals the head the names were read at; the head itself never
  reaches the card. The names fold runs only under `{ withFailingChecks: true }`, which
  `GET /api/attention` alone passes: the daily brief (×12 under rollup), the work plan and the narration
  payloads pay for no extra read, and the names never enter a `detail`, a work-plan fact or
  `insightsHash`. `getBranchStatus` and the trunk arms share ONE trunk reader,
  `trunkHeadFailingChecks` (`db/branch-queries.ts`).
- ⚠ **Pending and Reports can disagree on an actor.** The kind seed reaches `resolveActorLanes`
  (measured: 7 events moved lane, from ImgBotApp and orbisai0security), but `github_type = 'Bot'`
  does not, so Copilot's coding agent and `plat-github-action` are automation on Pending and people
  in the Reports lanes. `resolveActorLanes` was deliberately left alone.

Two small modules hold what more than one fold asks:

- **`db/pending-classify.ts`** — "is this build red?" (`RED_CI_STATUSES`, `isRedCiStatus`) and
  "does it conflict?" (`isConflicting`), spelled once for the home cards and the Dependencies cards.
  Pure: no `db/client`, no `db/triage`.
- **`db/automation-ids.ts`** — the global readers (`githubTypeBotUserIds`, `automationVendorUserIds`,
  `exactAutomationVendorUsers`, and their union with `users.isBot`, `globalAutomationUserIds` — the
  My Turn ball rule's automation set). Ids only, used as membership tests; `users` is global. A
  separate module so My Turn's mention scanner (`db/pr-mentions.ts`) can reach them without
  importing `queries.ts`.

### Security alerts are derived on read

`deriveSecurityAlerts(prIds, automatedIds, kindOf)` (`db/security-alerts.ts`) folds the stored
comment rows of open PRs into live alerts. The rules are the detector's (`evaluateSecurityAlerts`,
`sync/security-detect.ts`); the file only reads candidates. Nothing is stored.

- ⚠ **TENANCY IS THE ID LIST.** `pr_comments`, `reviews` and `review_comments` carry no
  `account_id`. Every read is keyed by `pr_id IN (prIds)`, and the only caller passes the fold's
  account-scoped `openPrIds`. Never export a variant that takes ids from a request.
  `verify:isolation` checks it directly: the reader answers for the ids it is handed, even when
  another account's PR carries the same comment.
- ⚠ **THE SQL PRE-FILTER MAY BE LOOSER THAN THE EVALUATOR, NEVER STRICTER.** It is built from
  `SECURITY_ALERT_PREFILTER`, because a tool's "all clear" (Socket's "All alerts resolved") names no
  advisory and must still reach the evaluator: the latest row decides. The evaluator re-applies
  every literal EXACT-CASE, because SQLite's `LIKE` is case-blind.
- **Comments and reviews are narrowed to the tools' own accounts**, with the same looseness: an
  author-gated rule reads only its tool's login; an author-free rule (Frogbot, Checkmarx, which post
  through `github-actions` or a person's token) reads any row carrying its marker
  (`AUTHOR_FREE_ALERT_MARKERS`, held to the rules by `pending-deps.test.ts`). **Threads are not
  narrowed**: the `reviewer` fallback reads every automated root carrying any literal, which no narrower `LIKE` can promise. Measured on Erxes (83 active PRs, 5.2 MB of comment text,
  99.8% of it automation's own): all literals over every comment and review took ~65 ms of a
  ~400 ms fold; the narrowed reads take ~10 ms; threads stay ~60 ms. Gating on the automated
  authors instead was slower.
- **Latest row, per tool.** On comments and reviews, the tool's LATEST row per (PR, rule, author)
  decides — per sticky comment, because Socket keeps two on one PR (the alerts report and the
  dependency overview). A later clear from the same tool retracts the alert. Unsubmitted
  (`pending`) reviews are skipped.
- **Thread roots only.** A thread alert comes from the thread's FIRST comment (the earliest
  `(created_at, id)` of the whole thread, from one extra read on `rc_thread_idx`, no correlated
  subquery), never a reply. It clears when the thread is resolved or `likely_addressed`.
- A row with no author never alerts: every alert names who raised it.

### Ranking, the floor and the brief

- **Strict group, then score.** `tabGroupRank` puts every `security` card before every
  `dependency_bump`; each group is ordered by the Do next score. Both kinds are scored for the
  board and are NEVER work-plan rows (the `conflicts` precedent): a dependency PR starts from the
  base its state names (`DEPENDENCY_STATE_BASE`; a `ready` one splits on approval like a `merge`
  card), and a person's flagged PR from `security_alert` (0.55). There is no security bonus: the
  strict group already orders security first.
- **Split totals.** `rankPendingTabs` counts `authorTotals`, `kindAuthorTotals` and (My turn)
  `relevanceAuthorTotals` off the uncapped cards with `pendingAuthorSideOf`, so
  `people + automation === total` by construction. The list cap is per LIST GROUP
  (`listGroupOf`: kind × My turn's "Only yours" side × who opened it), so every view is its own
  true top 50.
- **The board's one admission floor applies** (open, non-draft, an event within `maxQuietDays` =
  90). Measured on the dev DB: 716 of 1,438 open non-draft PRs pass it, and it holds out 8 security
  items (7 fix PRs in drizzle-orm and erxes, and a Socket alert on erxes#7643) and 7 bumps, all in
  repos the viewer only READS. Exempting security would be a one-predicate change plus a separate
  id set, or every other kind would re-admit the quiet PRs.
- **The brief** gains one line, `security` = `kindTotals.security` (uncapped, like the other survey
  lines), which opens the board isolated to `security`. It is templated and is not among the work plan
  narration's inputs, so no stored brief re-bills. `dependency_bump` is counted by no line: an
  update is housekeeping.

Measured on the dev DB when built (workspaces 1–8): `dependency_bump` 7 / 9 / 0 / 0 / 0 / 3 / 9 / 1
and `security` 0 / 0 / 1 / 0 / 2 / 0 / 0 / 0, every one a `dependabot[bot]` PR (the three security
cards are erxes#7874, inferred, and jupyter/notebook #8021 / #8022, proven). The platform workspace's Waiting on review
went from 17 to 8 and Ready to land from 9 to 4. Live comment alerts on active PRs: 0 — the two
CodeRabbit thread roots naming an advisory sit in resolved threads. No active PR is opened by
non-dependency automation, so the People / Automation lens is offered on no tab yet.

Tests: `db/pending-deps.test.ts` (the fold, throwaway DB), `db/dependency-cards.test.ts` (the pure
helpers), `verify:isolation` (the alert reader and the backfill worklist).

## Moved from CLAUDE.md (2026-10-26)

Verbatim text taken out of CLAUDE.md to keep it under its size budget. CLAUDE.md keeps a
shorter form of each rule; this is the full wording.

### Removed 2026-10-22 (the full list)

**Removed 2026-10-22:** cloud mode (`DEPLOYMENT_MODE`, OAuth/GitHub App sign-in, sessions, the
webhook receiver, `DELETE /api/me/account`), Postgres (`schema.pg.ts`, `migrations-pg`, parity
tests), the Pro entitlement layer (capabilities, 402s, `ProBadge`/`ProLockPanel`, `MeResponse.pro`,
apiVersion), credits / Track usage, Stripe billing and the cloud benchmark collection. Their
tables stay dormant, never dropped. Do not reintroduce any of them.

### My Turn is the ball rule

- **MY TURN IS THE BALL RULE, STATE-DERIVED** ([docs/BACKEND.md](BACKEND.md) § My Turn): a
  card exists only while the reader owes an action not taken since the last RELATED event. ⚠ The
  one stored thing is a per-SUBJECT DISMISSAL timestamp (`my_turn_dismissals`), applied inside
  `getMyTurn`, discharged once nothing is left. ⚠ **No bot action returns the ball, including a
  push** (deliberately unlike Chronology); bot-ness via `globalAutomationUserIds`, NEVER
  `hiddenBotUserIds`. ⚠ **Filter the SEED list, never the built array.** A card says WHY
  (`MyTurnCard.ball`). One card per PR on the board (`onePerPr`), except Claude reviews.
