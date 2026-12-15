# Data model & derived thread state

> Split out of CLAUDE.md (2026-08) to keep the root memory file lean. This is the
> authoritative deep-dive for this area; CLAUDE.md keeps only the summary and the
> cross-cutting landmines. Add new detail HERE, not to CLAUDE.md. References to other
> sections of the old CLAUDE.md resolve via the doc map at the top of CLAUDE.md.

### Derived thread state — the heart of the app

`derive-thread-state.ts` classifies each review thread into one of four states,
computed during sync and **stored** on `reviewThreads.derivedState`:

| State | Meaning |
|---|---|
| `resolved` | marked resolved on GitHub |
| `likely_addressed` | a commit touched the thread's file _after_ the last comment — **a heuristic** |
| `replied_unresolved` | someone replied, but it's unresolved and no later commit touched the file |
| `untouched` | no reply, no follow-up commit |

`likely_addressed` is intentionally fuzzy (false positives from unrelated edits; false
negatives from renames/deletes) — **the UI communicates that uncertainty**; covered by
fixture tests (see Conventions).

### Data model (`src/db/schema.sqlite.ts` is authoritative; the platform's tables live in `src/platform/**/schema.sqlite.ts`)

SQLite only (Postgres was removed 2026-10-22 — [MIGRATIONS.md](MIGRATIONS.md)). Multi-account
isolation as above (`accountId` denormalized onto the anchor tables;
`users` + `commitFiles` global). The core entities:

- **`accounts`** — the owner of everything. There is exactly one (`id 1`, `isLocal=true`,
  synthesized from `gh api user`); every query still filters by `accountId`, and
  `verify:isolation` still proves it. `accessTokenEnc`, `lastActiveAt`, `plan`,
  `stripeCustomerId`, `aiCreditAllowance` and `benchmarkOptIn` are DORMANT (§ Dormant tables).
  Replaces the old `localUser` singleton. Also holds the reader's account-grained settings as overrides-only
  JSON (`blast_radius_config`, `my_turn_settings` — § `accounts.my_turn_settings` below — and
  `feature_settings`, Settings → Features, beside the one-time `features_existing_install` stamp — §
  `accounts.feature_settings` below), and the machine's AI choices: `ai_provider` (0128), `ai_effort`
  (0130; since the run profiles the FALLBACK level a profile that says nothing reads, and what the compat
  `PUT /api/ai/effort` writes), `ai_use_api_key` (0184) and **`ai_run_profiles`** (0206, JSON, shared
  `AiRunProfiles`: the review per vendor `{enabled, model, effort}`, `fix` and `build` `{provider, model,
  effort}` + `build.rounds`; every field optional, missing = as before; NULL = never chosen; one writer
  `PUT /api/ai/run-profiles`, validated by `parseAiRunProfiles` on write AND on the boot's load —
  docs/CLAUDE-REVIEW.md § The run profiles). Machine grain, like the spend budget: never per workspace.
- **`repos`** — the account's repos (`accountId`; unique `(accountId, owner, name)` and
  `(accountId, githubNodeId)`). The `repos_id_account` unique index is NOT a lookup index — it is
  the PARENT KEY of the composite `(repo_id, account_id)` FK on `workspace_repos`.
  **`createdAt` (when the repo was ADDED) is LOAD-BEARING, not bookkeeping: it is My Turn's clock.**
  An open, non-draft PR by a human other than you enters the "New PRs" and "Pushed since" sections
  only when `openedAt >= repos.createdAt` **for its own repo**, so adding a repo with 400 open PRs
  does not dump all 400 into My Turn on day one; a reply in somebody else's thread, a PR comment
  or a mention only summons you when it was written at or after the same moment. ⚠ The cutoff is **per repo** — a
  single global one passes a one-repo fixture and is wrong the moment a second repo is added later
  (pinned, with that exact case, by `db/my-turn-new-prs.test.ts`).
  **`description`** (TEXT, nullable) is the repo's GitHub "About" text, captured by the activity
  sync like `defaultBranch`/`viewerPermission` — the app's ONLY stored repo-purpose text (READMEs
  are never fetched; PR bodies are lean), added as grounding for the (since removed)
  sprint chat's "About this Workspace" preset. ⚠ Its write follows the three-state partial-response policy AND
  the tolerant-partial caveat: a `graphqlTolerant`-salvaged page nulls an ERRORED field with the
  key still present, so `sync-repo.ts` degrades the whole field to `undefined` (preserve) whenever
  `onPartial` fired — only a CLEAN response may clear a stored description.
  **There is NO second visibility axis.** `inbox_watch` / `inbox_watch_started_at` — a per-repo
  "watched" toggle that quietly narrowed the Feed, recent activity, My Turn and the per-repo digest
  collection to a subset of the added repos — were DROPPED in migration `0046` . With
  Workspaces the **Workspace IS the scope**, and a second axis on top of it only made it ambiguous
  which of the two a given screen was obeying. **Every repo in a workspace is fully live**: Feed,
  Activity, My Turn and Bots all cover it. The one property the watch window really bought is the
  `createdAt` cutoff above, which is why that survived the column that used to carry it
  (`inbox_watch_started_at`).
- **`workspaces`** + **`workspaceRepos`** — **the app's ONE scope** (CORE, `accountId`-scoped).
  A workspace is a named grouping of an account's repos; it replaced `teams`/`team_repos` and the
  five-branch `TeamScope` union (`'all' | 'none' | 'teams' | number | number[]`) with a plain
  workspace id. Exactly one row per account carries `isDefault` — auto-created, **RENAMEABLE, NOT
  deletable**, and every new repo lands in it. That invariant is a DATABASE fact: a PARTIAL UNIQUE
  INDEX `workspaces_one_default ON workspaces(account_id) WHERE is_default` (created in the `.sql`
  migrations, not the drizzle config — drizzle index predicates are metadata nothing here consumes),
  which is what lets `ensureDefaultWorkspace` be `INSERT … ON CONFLICT DO NOTHING` + re-SELECT
  instead of a SELECT-then-INSERT that 500s the loser of a race. `workspaces_id_account` is the
  parent key of the composite workspace FKs, exactly as `repos_id_account` is for the repo ones.
  - **`workspaceRepos` is unique on `(accountId, repoId)`** — a repo is in **EXACTLY ONE**
    workspace, as a database fact, so assignment is an **UPSERT on that key, i.e. a MOVE**, and no
    code path can produce a second membership row. There is no `removeRepoFromWorkspace`: "remove"
    is "move to Default". It is a JOIN TABLE and not a `repos.workspace_id` column because SQLite
    cannot ADD a constraint to an existing table nor cheaply make a column NOT NULL — a NOT NULL FK
    on `repos` means rebuilding `repos` under `foreign_keys=ON` with every child FK in flight.
  - **Tenancy is STRUCTURAL on both FKs**: `workspace_id` and `repo_id` both arrive in REQUEST
    BODIES, so both are COMPOSITE against `(id, account_id)` and NAMED
    (`workspace_repos_workspace_account_fk` / `workspace_repos_repo_account_fk`) so the violation
    message is greppable. A cross-account `(account, workspace)` or `(account, repo)` pair fails in
    the DATABASE, in every code path.
  - ⚠ **A repo with NO membership row is invisible to every workspace-scoped read** — no PRs, no
    feed rows, no bots, silently. Closed on both sides: `sync/upsert.ts` `upsertRepo` inserts the
    membership row in the SAME `runTransaction` as the repo row (`ON CONFLICT DO NOTHING`, so a
    re-sync never moves a repo out of the workspace a human put it in), and
    `ensureRepoMemberships(accountId)` repairs the diff from `listWorkspaces` /
    `resolveWorkspaceScope` — i.e. on effectively every request. Because it is **a WRITE on
    essentially every GET**, its insert MUST carry `ON CONFLICT (account_id, repo_id) DO NOTHING`
    (concurrent requests race the unique). It writes **membership and nothing else** — repairing a
    membership is not a user gesture, so it must never look like one to anything downstream.
  - **The `workspaces` cascade is a safety net, not the delete path.** `deleteWorkspace` re-homes
    the workspace's repos AND its `workspace_reviewers` rows to Default *inside its transaction*
    before deleting the row, so the cascade finds nothing to do. Step two is not optional — see the
    landmine under **One bot object** below.
- **`workspaces.pendingMuted`** + **`pendingMutedRepos`** — **THE PENDING MUTE** (CORE,
  migration `0058`). "Stop these Pending items claiming my turn." A muted repo's
  my-turn rows are downgraded to `relevance: 'none'` (hence `personal: false`) inside `getMyTurn`,
  at the ONE place `personal` is folded from `relevance` — so the Pending card relabels to the
  neutral "Review or reply", the browser notification stops, and every `myTurnPersonal` figure drops
  it into the broad "review or reply" population. Read through `db/pending-mute.ts`
  (`getMutedPendingRepoIds`), written only by `PUT /api/workspaces/:id/pending-mute`.
  - ⚠ **IT IS NOT THE `inbox_watch` AXIS DROPPED IN `0046`, and the next reader will assume it is.**
    That column decided whether a repo's work was VISIBLE AT ALL — a second scope competing with
    membership, which is exactly why it went. **Nothing here changes any screen's population**: a
    muted repo is fully live on Feed, Timeline, Activity, Bots and the Pending board, and the broad
    `myTurn` count is unchanged. What changes is whether a row may **CLAIM THE READER'S TURN and
    interrupt them**. Membership is still the only visibility axis. (It is not the orphaned
    `bot_mute_rules` table either — that one HID threads and auto-resolved them on a timer.)
  - ⚠ **TWO INDEPENDENT FACTS, OR-ed. NEVER A CHAIN**:
    `muted(repo) == its workspace's pending_muted OR a pending_muted_repos row`. Workspace grain
    alone cannot silence one noisy repo; repo grain alone makes silencing a 20-repo workspace twenty
    clicks. There is NO resolver and no `null`-means-inherit — clearing either half neither reveals
    nor overwrites the other (the `hiddenBotUserIds` shape, not the `monthly_cents` one).
  - ⚠ **`pending_muted_repos` HAS NO `workspace_id`, DELIBERATELY** — a repo belongs to exactly one
    workspace already, and a fact lives at exactly one grain. The consequence is intended: a repo
    moved between workspaces carries its mute with it. `listWorkspaces` intersects the rows with each
    workspace's membership to build `Workspace.mutedRepoIds`, and the WRITER scopes its
    delete/insert to the named workspace's membership — without that, saving one workspace's settings
    screen would clear every mute set in every other workspace.
  - PRESENCE IS THE FACT on the repo half (no `muted` column, no "considered" row). Tenancy is
    STRUCTURAL: `repo_id` arrives in a request body, so the FK is the NAMED composite
    `pending_muted_repos_repo_account_fk` against `repos (id, account_id)`.
  - Scope: **`my_turn` rows only.** `ci_failing` has no `relevance` field at all, and the two FORWARD
    kinds (`merge` / `update_branch`) carry `relevance` for the ranker weight and the severity accent
    rather than as an ownership claim — they are exempt from the relevance lens, counted by no brief
    line and fire no notification, so muting them would re-colour "you can land this now" cards and
    suppress nothing. Pinned in `db/pending-mute.test.ts`.
- **`users`** — GitHub actor metadata (`githubLogin` unique, `isBot`, `displayName`,
  `avatarUrl` — selected for `... on Bot` too, so an App bot carries its vendor logo (Feed → Bot
  classification's card logo; coalesced, never cleared), `githubType` — the GraphQL author `__typename`, fed to the bot classifier;
  `appSlug` — the `performed_via_github_app.slug` the app-attribution probe persists,
  fill-or-update and never cleared by a later app-less comment; no reader since the Bot Tuning
  Advisor was removed); **global**.
- **`pullRequests`** — PR metadata, state, draft, timestamps, CI/mergeable, etc.; carries
  `accountId`, unique `(accountId, githubNodeId)`. `reviewDecision` (`approved` |
  `changes_requested` | `review_required` | null) is GitHub's OVERALL review verdict — the
  thing that lets a `blocked` merge state say WHICH half of branch protection is unmet (see
  **Merge, CI logs & trunk status**). `mergeStateStatus` deliberately does NOT model GitHub's
  `DRAFT` value (it maps to `unknown`): draft-ness is already `isDraft`, and folding it in
  would leave a draft reporting `draft` with no idea whether it is otherwise clean. Four small
  derived columns say whether it is a dependency tool's PR and whether it fixes a known advisory —
  see **`pull_requests` — dependency + security signals** below. `inMergeQueue` +
  `mergeQueueEntryState` are GitHub's merge-queue membership, THREE-state (`null` = not observed,
  never "not queued"). They have two writers: the walk's own fold, which OMITS the keys when a
  response did not carry the selection, and `db/pr-merge-queue-stamp.ts`, which every merge-queue
  write path calls with a positive answer and which raises the PR change signal when it changes
  the row. `markPrMergedLocally` clears both. Contract: docs/MERGE-CI-TRUNK.md § Merge queue.
- **`reviews`** — submitted reviews (`state`: approved / changes_requested / commented /
  dismissed / pending). A reviewer's *standing* decision is their latest non-`commented` review.
- **`reviewThreads`** + **`reviewComments`** — inline threads (stored `derivedState`) +
  comments; **`prComments`** — issue-level. Under lean storage the `body` is nullable (null
  when lean); `reviewComments.excerpt` always holds a short preview.
- **`commits`** (`sha`+`prId`) + **`commitFiles`** (`sha` → changed paths, cached). ⚠ `commitFiles`
  is **GLOBAL** (content-addressed by sha, no `accountId`), so every reader must reach it through
  shas already proven to belong to the account — never by a bare path predicate. Two readers do
  this today: the addressing-commit resolution in `queries.ts` and `db/person-period.ts`'s
  person-evidence path-area fold (which joins through the account-scoped commit shas of an
  already-capped authored-PR set, which is also what bounds its scan). `verify:isolation` seeds
  two accounts with a decoy path bucket so a dropped join leaks rather than finding nothing.
- **`events`** — the timeline feed; `accountId`, unique `(accountId, dedupeKey)`, typed
  (`pr_opened`/`pr_merged`/`pr_closed`/`review_submitted`/`review_comment`/`pr_comment`/
  `commit_pushed`/`review_dismissed`). Only *substantive* reviews emit an event (an empty `commented` review is
  suppressed so it doesn't duplicate inline markers). `review_dismissed` (migration `0183`) is one
  GitHub ReviewDismissedEvent: dedupeKey `review_dismissed:<event node id>`, refTable `reviews`, the
  actor the person who dismissed it (the Ensemble bot for Ensemble's own "Ensemble withdrew…" / lift messages).
- **`reviews.dismissed_at` / `dismissed_by_user_id` / `dismissal_message`** (migration `0183`): when,
  by whom and why a review was dismissed, from the PR walk's `reviewDismissals` (the newest 10
  ReviewDismissedEvents). Set only from a received event, never cleared; NULL = none seen. The
  reviews API reports only DISMISSED, so this is the one record of a withdrawal's time and reason.
- **`reviewRequests`** — *ephemeral* pending requests (`userId` or `teamName`, surfaced as
  `requestedReviewers`); re-derived each sync (GitHub drops the request once a review lands).
- **`prViews`** — last-viewed SHA + ts per PR ("new since you looked"); **`syncState`** —
  per-repo sync bookkeeping.
  ⚠ **`myTurnDismissals` IS GONE** (dropped in migration `0060`, with the routes, the wire
  types and the SPA's "Done" button). It was the manual compensation for a My Turn fold that had no
  "have I acted" predicate; that predicate now exists — see
  [docs/BACKEND.md](BACKEND.md) § My Turn — the ball rule — so a card clears itself and there is
  nothing left for a dismissal to mean. ⚠ The identifier **`watched_repo_pr`** survives in
  `MyTurnCardReason`, the card ids, the ranker and four test files; it is a legacy string, not a
  surviving concept (nothing is "watched" — every repo the account has added qualifies), and the wire
  field is likewise still `MyTurnResponse.watchedRepoPrs`. Renaming either is a breaking wire change
  for no behaviour.
- **`claudeReviews`** + **`claudeReviewFindings`** — the **Claude Review** feature (see
  below; carries `accountId`). One run per row (re-review = new row; history kept, keyed by
  `(prId, headSha)`); Claude's `summary`/`verdict` read-only, the user's
  `userBody`/`userVerdict` are what post. Each run records its `reviewMode`/`routeReason`;
  findings carry `anchored`/`included` + the agent's wording. **Not** in the lean timeline;
  loaded on demand. Three JSON columns (migration `0070`): `ticket` (the optional user
  story, stored at QUEUE time, with its AC1..n split), `ticketAssessment` and `followUp` (what the
  run found about the previous succeeded review's comments). `claudeReviewFindings.priorFindingId`
  is a SOFT reference (no FK, always the same PR) to the earlier finding a finding re-raises.
  `model` is plain `text` with NO drizzle `enum:` in either schema, so a run from a retired model
  (the old Opus 4.8) reads back with its id intact; the offered list lives only in `packages/shared`
  `CLAUDE_REVIEW_MODELS`. Contracts: docs/CLAUDE-REVIEW.md.
- **`workspaces.autoDiagramsEnabled`** (`auto_diagrams_enabled`, migration `0126`, `integer DEFAULT 1
  NOT NULL`) — may a succeeded Claude review (manual or auto) queue its design diagrams? **ON by
  default**; only a stored false is off (`autoReviewOf`, `diagramsSwitchedOnForPr`). Off stops only
  the automatic draw (review/diagrams/trigger.ts); Draw / Redraw still works. The ONE writer is
  `setWorkspaceAutoReview`; docs/CLAUDE-REVIEW.md § Design diagrams.
- **`workspaces.storyCheckAllRepos`** (`story_check_all_repos`, migration `0211`, nullable integer, no
  default) — "Story checks read every repository" (Settings → AI review). **ON by default**: NULL reads on,
  only a stored false is off (`autoReviewOf`, `review/ticket-review/outside.ts` `storyCheckAllReposOn`).
  On, every story check also reads the workspace's other repositories at their default branch (≤ 12,
  related first, the rest named) and open same-branch PRs not linked to the ticket; off = the ticket's PRs
  only. The ONE writer is `setWorkspaceAutoReview`; docs/CLAUDE-REVIEW.md § Ticket review → OUTSIDE THE
  TICKET.
- **WITHDRAWING ENSEMBLE'S APPROVAL** (docs/CLAUDE-REVIEW.md § Auto-posting): the claim and outcome of
  each withdrawal ride the approving run's `claudeReviews.autoPost` JSON (`approvalWithdrawal`).
  ⚠ `workspaces.withdrawApprovalOnPush` (`withdraw_approval_on_push`, migration `0165`) is **DORMANT
  since 2026-11-05**: it gated the PUSH path, which was removed (GitHub's own "dismiss stale
  approvals" rule does that per repo). Never read or written; kept, never dropped.
- **TEAM CLAIMS** (migration `0134`, docs/CLAUDE-REVIEW.md § Team claims): `workspaces.teamClaimsEnabled`
  (`team_claims_enabled` — ⚠ DORMANT since 2026-11-10: claims are always on; never read or written,
  kept, never dropped) and `claudeReviews.teamClaim` (`team_claim`, JSON
  `ClaudeTeamClaimRecord {context, state: 'marked'|'unmarked', reason, lastLine, at}`: the GitHub status
  line an AUTO run posted, or why it ran without one; NULL = no claim attempted — a manual run, or the
  switch off). A SKIPPED auto run (a teammate's Ensemble holds the head) writes NO run row: the skip lives in
  memory (team-claim.ts, per provider) and, for the AI Review tab, in `teamClaimSeen` (`team_claim_seen`,
  migration `0159`: one row per `(accountId, prId, headSha, provider)` — kind `reviewing|reviewed`, the
  teammate's login and line; no FK, both delete paths and the erasure delete it).
- **AI REVIEWS "SINCE YOU LAST LOOKED"** (`workspaces.aiReviewsSeenAt`, migration `0167`;
  docs/BACKEND.md § The AI reviews list): per (account, workspace), when the reader last looked at
  Pending → AI reviews; NULL = never (the last 7 days). Moved only by `markAiReviewsSeen`, never back.
- **THE SKIPPED LINE** (`teamClaimSkipLines`, `team_claim_skip_lines`, migration `0166`;
  docs/CLAUDE-REVIEW.md § Team claims → The skipped line): one row per `(accountId, prId, headSha,
  provider, reason)` (unique `team_claim_skip_lines_key`) — an auto review this Ensemble did not start
  (reason `budget|daily_cap|usage_limit|not_ready`) and said so on the head; `state
  'posting'|'posted'|'failed'|'not_needed'`, `description`, `lastError`. Inserted BEFORE the GitHub
  write (once, never retried). No FK on `pr_id`: both delete paths (`db/team-claim-lines-delete.ts`) and
  the erasure delete it; in `accountScopedTables()`.
- **TEAMMATES' POSTED REVIEWS** (migration `0160`, docs/CLAUDE-REVIEW.md § Teammates' reviews): a
  review a teammate's Ensemble posted to GitHub is a `claudeReviews` row with `kind = 'teammate'`,
  `sourceUserId` (the teammate), `sourceReviewNodeId` (the GitHub review; partial unique with
  `(accountId, prId)`) and `teammate` (JSON `TeammateReviewRecord`); its findings carry
  `sourceCommentNodeId` (partial unique with `reviewId`). ⚠ Not a run of the reader's: every own-runs
  reader filters `kind IS NULL` or `ownRunsOnly` (`db/teammate-reviews.ts`). The PR AUTHOR'S such review
  may anchor a run's follow-up (`follow_up.teammate`; docs/CLAUDE-REVIEW.md § The author's own review).
  `teammateLift` (migration `0164`, JSON `TeammateLiftRecord`) on such a row is the reader's Ensemble's ONE
  claimed attempt to dismiss its standing Request changes (docs/CLAUDE-REVIEW.md § Lifting a
  teammate's block — with the teammate's consent, or `why: 'away'` when their Ensemble is away); the
  import never writes it.
- **THE PUSH SUMMARY** (`claudeReviews.pushSummary` + `pushSummaryFromSha`, migration `0172`): a FULL
  review's ≤ 600-char plain-text summary of the pushes it covers, from `pushSummaryFromSha` EXCLUSIVE
  (NULL = the PR's first commit) to the row's `headSha`. NULL on replies passes, unmoved heads and older
  rows. One reader: `db/push-summaries.ts` (docs/CLAUDE-REVIEW.md § Push summaries).
- **"REVIEW AND POST"** (`claudeReviews.postOnFinish`, migration `0161`): true on a MANUAL run the
  reader started with "Review and post" (both halves of a pair), NULL otherwise. The run is posted by
  the auto-post path when it (its pair) ends; the outcome is its `autoPost` record, as for an auto run.
- **THE TEAM-CLAIM LEDGER** (`teamClaimLines`, `team_claim_lines`, migration `0138`; docs/CLAUDE-REVIEW.md
  § Team claims → Releasing stale lines): one row per status line this machine holds or released —
  `(accountId, prId, repoId, owner, name, headSha, provider, reviewId?, whose 'mine'|'teammate', state
  'claiming'|'pending'|'finished'|'released', login, finalDescription, finalTargetUrl, releaseAttempts,
  lastError, createdAt, updatedAt)`. ⚠ Written 'claiming' BEFORE the pending line is posted; the
  reconciler releases every OPEN ('claiming' / 'pending') row of ours whose run is not in this
  process. A teammate row is always 'released' (posted once). Not a log of every line (renewals write
  nothing). No FK on `pr_id`: both delete paths take its rows EXCEPT this machine's OPEN ones (their
  lines still need releasing, from the row's own `owner`/`name`; `db/team-claim-lines-delete.ts`), the
  erasure takes all; in `accountScopedTables()`. The reconciler reads only rows with `releaseAttempts`
  under the cap.
- **THE STORY-BUILD CLAIM LEDGER** (`storyBuildClaimLines`, `story_build_claim_lines`, migration `0194`;
  docs/STORY-BUILD.md § The team claim): the same contract for a story build's lines — `(accountId, buildId,
  workspaceId, ident, kind 'build'|'review', context, owner, name, branch, headSha, provider, whose, state
  'claiming'|'pending'|'finished'|'released', login, lastDescription, finalDescription, lastPostedAt,
  releaseAttempts, lastError, createdAt, updatedAt)`. ⚠ Written 'claiming' BEFORE the line (and a build's
  placeholder) goes up. Kind `build`: the `ensemble/build` claim; `headSha` is '' until the placeholder is made,
  then FOLLOWS the ticket branch (every commit this machine pushes onto it); `lastPostedAt` is the renewal
  clock. Kind `review`: the review loop's `ensemble/review-<provider>` line at one branch head (`provider`). A
  teammate row (`whose 'teammate'`, always 'released') is a Clear or a take of their lapsed claim, posted once.
  The heads of this machine's OPEN build rows are left out of the fold (`ownBuildHeads`). No FK on `buildId`;
  in `accountScopedTables()`, erased with the account.
- **THE DEPENDENCY CLAIM LEDGER** (`depsClaimLines`, `deps_claim_lines`, migration `0193`;
  docs/MERGE-CI-TRUNK.md § Team claims for dependency work → The ledger and its reconciler): the same
  contract for the `ensemble/deps` lines — `(accountId, prId, repoId, owner, name, headSha, action
  ∈ approve|rebase_request|ai_resolve|ai_fix|arm_merge|ai_pushed (+ 'release' on a teammate row), whose,
  state 'claiming'|'pending'|'armed'|'finished'|'released', login, lastDescription, finalDescription,
  lastPostedAt, releaseAttempts, lastError, createdAt, updatedAt)`. ⚠ Written 'claiming' BEFORE the line
  is posted (`recordDepsClaimIntent`, which supersedes our older open row of the same PR, head and
  action). 'armed' = an armed merge's line, renewed (`lastPostedAt`) and released by the reconciler
  (`merge/deps-claim-release.ts`); an 'ai_pushed' row's `headSha` is the PUSHED commit.
  `finalDescription` = a line GitHub did not take, posted by the reconciler. `lastDescription` = the last
  line posted (it says whether a rebase ask is already "open to teammates"). No unique index (no upsert).
  No FK on `pr_id`: both delete paths keep this machine's OPEN rows ('claiming' / 'pending' / 'armed'),
  the erasure takes all; in `accountScopedTables()`.
- **AUTO-POSTING columns** (migration `0087`, all nullable, no defaults, no new table —
  docs/CLAUDE-REVIEW.md § Auto-posting): `workspaces.autoPostEnabled` (⚠ since 2026-11-04 NULL reads
  ON, only a stored false is off — no migration; before, NULL/false = off) + `workspaces.autoPostSettings`
  (JSON `StoredAutoPostSettings`, OVERRIDES ONLY — `{scope?, kinds?, autoVerdict?, …}`; `autoVerdict`
  absent reads ON since 2026-11-04 — folded by `resolveAutoPostSettings`; the ONE writer is
  `setWorkspaceAutoReview`); `claudeReviews.autoPost` / `ticketReviews.autoPost` (JSON
  `ClaudeAutoPostRecord` / `TicketAutoPostRecord` — what auto-posting did with that run; written by a
  compare-and-set from NULL BEFORE any GitHub call, so a run is claimed exactly once; a record left at
  `posting` counts its ids as possibly posted for every later run; the ticket record also holds the
  posted "Not asked for" entries, which have no item row); `claudeReviewFindings.postedAuto` /
  `ticketReviewItems.postedAuto` (true = posted automatically — display only; a ticket item's flag is
  carried with its inherited posting). A person's post never writes the flag.
- **`claudeReviewChatMessages`** — the Claude Review CHAT (migration `0073`): one row
  per message about ONE succeeded run, `role` `'user' | 'assistant'`, `findingId` NULL for the run's
  general thread or a finding OF THAT RUN. Carries `accountId`, with a composite FK
  `(reviewId, accountId) → claudeReviews(id, accountId)`. Assistant rows record `model`, `costUsd`
  and tokens. Never carried across runs. Joins BOTH delete paths, ahead of the findings it FKs.
  Contract: docs/CLAUDE-REVIEW.md § Chat about a review.
- **`ticketReviewPrCards`** — ticket review CONTRIBUTION CARDS (migration `0086`): one row
  per `(accountId, prId, headSha)` (unique `trpc_account_pr_head_ux`, the `saveCards` upsert target —
  a re-write of the same head REPLACES the card). `card` is JSON `StoredTicketPrCard`: the model-written,
  verdict-free body (`summary`, `interfaces`, `criteria`, `looseEnds`) plus `changedFiles` (server-
  written, storage only — not on the wire). `source` `'story_check' | 'prepass'`, `model` plain text,
  `cost_usd` set only for a pre-pass card (a story-check card's cost is its run's). Currency is
  `head_sha` = the PR's synced head (a merged PR's card holds for good); ⚠ it never enters the ticket
  fingerprint. Tenancy: composite FK `trpc_pr_account_fk (pr_id, account_id) → pull_requests`. Joins BOTH
  delete paths (via `db/ticket-review-prune.ts`), `eraseAccountData` and `accountScopedTables()`.
  Contract: docs/CLAUDE-REVIEW.md § Ticket review.
- **`autoMergeRequests`** — one standing "merge when ready" intent per `(accountId, prId)`
  (that pair is the unique/upsert target, so re-arming OVERWRITES — this is current state, not a
  log; disarm DELETEs rather than adding a "cancelled" state). Carries `mergeMethod`,
  `updateStrategy`, the consent anchor `expectedHeadOid`, `viaMergeQueue` (the base had a merge
  queue at arm time — the watcher ENQUEUES instead of direct-merging), `enqueuedAt` (when the
  WATCHER enqueued; the attribution record — merged-while-set resolves 'merged', a human's queue
  entry never does, and disarm-with-it-set also dequeues; reset by every re-arm), `state`
  (`ArmedMergeState`), `expiresAt`, `lastCheckedAt`, `lastReason`, `armedByPolicy` (0093: the dependency auto-merge setting armed it — it lands like a click's, once REQUIRED
  checks pass, `unstable` included; NULL/false = a person). FKs cascade from
  `accounts`/`pullRequests`. Both
  exported (Art. 15 — it records an action the user asked the server to take) and erased.
- **`autoMergePolicySkips`** (`auto_merge_policy_skips`, 0093) — one row per
  `(accountId, prId)` whose auto-merge intent a PERSON cancelled; the dependency setting never
  re-arms it. Composite FK `amps_pr_account_fk (pr_id, account_id) → pull_requests`. Joins both
  delete paths, `eraseAccountData` and `accountScopedTables()`. `workspaces.dependency_auto_merge`
  (same migration) is the setting itself — ⚠ since migration 0193 NULL = ON and OFF = an explicit false
  (the migration set every NULL to 1, the owner's decision); the one writer
  `setDependencyAutoMerge` (merge/dependency-policy.ts).
- **`dependencyAutomationActions`** (`dependency_automation_actions`, 0147, 0162) — one row per
  (account, PR, head, action ∈ approve / rebase_request / ai_resolve / ai_fix / arm_merge /
  merge_landed) the dependency automation TOOK (`ai_resolve` = the conflict run — since 2026-11-07 an
  unattended AI Fix session with the MERGE item, the name kept for the log and the cap); unique `daa_account_pr_head_action` IS the claim
  (inserted `running` before the GitHub write; settled `done` / `failed` + `detail`, never retried).
  `skipped` (0162) = a teammate's `ensemble/deps` line held the head (`teammate_login`,
  `teammate_handled`): not an attempt, so the claim's `onConflictDoUpdate … setWhere state =
  'skipped'` TAKES IT OVER (an `arm_merge` row: any non-running state). `merge_landed` is written
  only from the auto-merge watcher's merged outcome. `result_sha` = the commit an AI conflict run or
  AI fix pushed (that head must be GREEN before it is approved or armed). Boot
  marks leftover `running` rows failed. Composite FK to `pull_requests(id, account_id)`; both delete
  paths, `eraseAccountData`, `accountScopedTables()`. Also the "What automation did" log. Siblings:
  `workspaces.dependency_auto_approve` / `_auto_resolve` / `_auto_fix` (0162) / `_max_level` / `_security_only` /
  `_ecosystems` (NULL = ⚠ ON since 0193, off is an explicit false (`dependencySwitchOn`) / `major` / every
  update / every ecosystem) and `workspace_reviewers.dependency_trusted` — the reader's trust mark on a
  DEPENDENCY bot, written only by `setDependencyAutomation` (like the price: no derived writer names it):
  true / false (an untick, stored so it wins) / NULL = untouched, RESOLVED on read by `dependencyTrustedOf`
  — trusted for `dependabot[bot]` and `renovate[bot]` only (`DEFAULT_TRUSTED_DEPENDENCY_BOT_LOGINS`).
- **`branchCommits`** — the recent commits on each repo's DEFAULT branch (`accountId`
  denormalized; unique `(accountId, repoId, sha)`; trimmed to `BRANCH_COMMIT_WINDOW`=100 per
  repo in the same transaction as the upsert. COUNT bound only — a writer-side age bound was
  tried and REVERTED: it deleted a dormant repo's entire set every sync; the 90-day horizon
  lives in `getBranchTrends`' read filter instead. The branch-status strip still reads only
  the 10 most recent merged-PR groups (`READ_PR_CAP`; commits consolidated by `prNumber`,
  direct pushes chart-only); the full window feeds `GET /api/branch-trends`). **Not derivable from `commits`**, which is
  PR-scoped — a squash-merged PR never appears there under the SHA that landed on trunk. Plus
  four nullable `repos` columns for the head snapshot (`defaultBranchName` /
  `defaultBranchHeadSha` / `defaultBranchCiStatus` / `defaultBranchUpdatedAt`, the last being
  OUR observation time, not a commit time). `defaultBranchName` is kept separate from the older
  `defaultBranch` on purpose — that one is written by the activity sync for maintainer
  inference, and sharing it would make the two syncs clobber each other's freshness. Two later
  columns answer "why is that dot red / where did this come from": `failingChecks`
  (`BranchCheckRun[]`, FAILURES ONLY so a green commit stores null — **not** lean-gated, since a
  trunk commit belongs to no PR and so has no hydrate-on-demand path to be lazy into; same
  column NAME as `ciStatusEvents.failingChecks` but a different shape, which `$type<>()` makes a
  compile-time fact) and `prNumber` (a plain number, deliberately NOT a `pullRequests` FK — the
  PR is often unsynced when the commit is observed, a stored id would go stale on the next PR
  re-sync, and a real FK would drag this table into both delete paths). In
  `accountScopedTables()` + explicitly erased; NOT in the Art. 15 export (unlike
  `autoMergeRequests`) — if that was a decision rather than an omission it isn't recorded anywhere.
  The head row's `failingChecks` has ONE reader function, `trunkHeadFailingChecks`
  (`db/branch-queries.ts`), shared by `/api/branch-status` and the Pending red-trunk cards. A row
  keeps at most 20 failing runs (`MAX_FAILING_CHECKS_PER_COMMIT`), so a count read from it is a
  floor at 20.
- **`ciStatusEvents`** — the per-PR CI **transition log** (`accountId` denormalized; bare-name
  `failingChecks: string[]`), written by `persistPr` in the same transaction as
  `pull_requests.ci_status` and NOT lean-gated (it reads the fresh GraphQL contexts, not the stored
  `checkRuns`). ⚠ **A log, not a snapshot.** Its one current-state reader (`prFailingChecks`,
  `db/failing-checks.ts`, the Pending cards' failing-check names) takes the NEWEST row whose
  `headSha` equals the PR's CURRENT head — `observedAt` desc, then `id` desc, because the CI-history
  backfill synthesizes rows at commit time — and uses it only when that row is red. It keys on the
  `(prId, headSha)` pair in JS, because the `IN × IN` query over-matches. Two caveats:
  `checkContextState` maps CANCELLED to neutral, so a cancelled-only failure stores `[]`; and the
  writer does not follow the partial-response policy, so a tolerant response with nulled contexts
  but a red rollup also writes `[]`. Both degrade to "no names", never "0 failing" — and a token
  without checks read may therefore show no names at all. The number of names a
  row holds is bounded by the sync's `contexts(first: 100)` read.
- **`trunkCiStatusEvents`** — the default-branch CI **transition log** (`accountId` denormalized;
  migration `0052`), the trunk twin of `ciStatusEvents`. It has to exist because
  `branchCommits.ciStatus` is updated IN PLACE by the snapshot's idempotent upsert, so a commit
  that turns red hours after it landed carries no record of WHEN — the only timestamps on that row
  are `committedAt` and `createdAt`, and presenting either as "trunk CI failed at" would be a lie.
  `observedAt` is OUR observation time (the branch query selects no `completedAt`), so UI copy says
  **"detected"**, never "failed at". `failingChecks` is `BranchCheckRun[]` — the `branchCommits`
  shape, deliberately NOT `ciStatusEvents`' bare `string[]`, with `$type<>()` making the difference
  a compile-time fact. Written by `sync/branch-status.ts` only on a TRANSITION (status / head sha /
  failing-name set differs from this repo's last row) and only on a POSITIVE statement from GitHub
  — an `unknown` rollup, which is what `graphqlTolerant` yields when a partial response NULLs the
  selection, records nothing — outside the snapshot transaction, strictly non-fatal. A pure head
  move while trunk is GREEN and nothing is failing is not a transition either, so a hot repo's log
  is not dominated by rows that state nothing. ⚠ **Retention is HYBRID, not a count trim**: the
  newest `TRUNK_CI_EVENT_WINDOW`=200 rows per repo **∪** everything inside the Feed's read window
  (`FEED_WINDOW_DAYS`, imported from `db/queries.ts` so retention can never drift below the read),
  via the pure exported `staleTrunkCiEventIds`. Each half alone is wrong: a pure count bound evicted
  the very failure rows `getTrunkCiFailureFeedItems` reads on the most active repos (invisibly — the
  Feed just stops showing trunk failures), and a pure age bound deletes a dormant repo's entire log
  so every next observation reads as a first observation forever. Same shape as `branchCommits`'
  trim, opposite failure modes. `pruneOldData` is anchored to a parent PR's `updatedAt` and a trunk
  row has no PR, so its absence there is STRUCTURAL. Both FKs cascade, but it is ALSO deleted
  explicitly in `deleteRepo` (by `repoId`) and `eraseAccountData` so the guarantee never depends on
  SQLite's `foreign_keys=ON`; it is on the `accountScopedTables()` checklist. **No backfill** — the
  only writer appends at the end of a full walk, so the trunk half of the CI feed stays blank until
  each repo's next full walk (`sync/backfill-ci-history.ts` synthesizes only the PR-side rows).
- **`workspaceReviewers`** — the **Bot-Triage** table (CORE, `accountId`-scoped). **THE BOT OBJECT:
  ONE row per `(accountId, workspaceId, authorUserId)`**, carrying three independent facts:
  - **JUDGEMENT** (provenance: `source`) — `automated`, `role` (`ReviewerRole` — **SIX** members,
    NOT NULL default `'review'`; see "The automation vocabulary" below), `confidence`, `source`,
    `reasonsJson`.
  - **IDENTITY** (provenance: `identitySource`) — `kind`, `label`.
  - **PRICE** (no provenance; exactly one writer) — `monthlyCents` + `costModel`.

  Unique `(accountId, workspaceId, authorUserId)` — **the conflict target of every writer** — plus
  `(accountId, workspaceId)` / `(accountId, authorUserId)` listing indexes and the named composite
  FK `workspace_reviewers_workspace_account_fk` against `workspaces(id, account_id)`. `authorUserId`
  has a plain, cascade-less FK to `users`, which is GLOBAL storage shared by every account and never
  deleted.

  **Why ONE table now.** It replaced `repo_reviewers` (judgement, per repo) + `account_reviewers`
  (identity + price, per account). That split existed because the two facts lived at DIFFERENT
  grains: "not a bot on `web`" had to not blank CodeRabbit's brand colour on `api` and `infra`. With
  a workspace as the only scope both facts are about the same key, so a second table would key on
  the identical three columns and be joined at every call site — this table with extra steps.
  "CodeRabbit across the six repos of a workspace" is ONE row: one judgement, one price, one brand
  colour. There is no fold, no union, no inheritance, no deduplication and no `resolveJudgements`.

  ⚠ **THE HISTORICAL BUG, kept here because it is what stops someone re-splitting the table — and
  because the merge means it can now come back INSIDE one row.** When `kind`/`label` sat on
  per-repo rows, clicking "Not a bot" in ONE repo nulled the kind, identity resolution picked that
  row up, and CodeRabbit lost its brand colour and vendor name in **every repo the user never
  touched**, with no surface able to undo it. What used to prevent that was a TABLE BOUNDARY. It is
  now **two independent provenance columns honoured by NARROWED `set:` OBJECTS** — code discipline,
  pinned by tests (`db/workspace-reviewer.test.ts` asserts all six directions in PAIRS):
  - `source` owns `automated`/`role`/`confidence`/`reasonsJson`; `identitySource` owns
    `kind`/`label`. A classification pass that respects only one of them either reverts a human's
    vendor correction or freezes auto-detection.
  - `sync/reviewer-classify.ts` `persist` therefore **must not** use one shared `values` object for
    the insert and the `set:` (the pattern that is correct for a single-grain table): it builds the
    `set:` per workspace, adding the judgement half only when `existing.source !== 'manual'` and the
    identity half only when `existing.identitySource !== 'manual'`, and skips the statement entirely
    when neither half may be written.
  - `persistHumanJudgement`'s values object contains **no `kind`/`label` at all**, so a human "this
    is a bot" cannot rename the vendor as a side effect. Under the merged table that is the only
    thing stopping it.

  **`monthlyCents`** (INTEGER, nullable) is the bot's monthly price, moved out of the
  plugin's account-wide `pro_settings.bot_cost_json` blob. INTEGER CENTS on purpose: REAL is a
  float64 that can't hold money; the WIRE is DOLLARS, converted only at the store boundary. **TWO states, not three** — NULL = "no price
  set", `0` = "recorded as free"; nothing inherits, so there is no chain behind a `??`.
  - ⚠ **PRICE IS PER WORKSPACE, and this was a deliberate product decision that OVERRULES the old
    "you buy ONE subscription from a vendor" argument.** Bots are configured at the Workspace level
    — *all* attributes, price included. Editing CodeRabbit's price in workspace A leaves B
    byte-identical, and B may legitimately hold a different number or none. That divergence is
    intended, not drift: there is **no fan-out writer, no INSERT seed and no cross-workspace
    coupling of any kind**. A row `persist` creates comes up with `monthlyCents = null` until
    someone prices it. Do not re-derive the old account-wide behaviour from first principles.
  - ⚠ **Exactly ONE writer names the column**: `setReviewerCost`, an UPDATE keyed on
    `(accountId, workspaceId, authorUserId)` — one row. `monthlyCents` appears in **no other `set:`
    or UPDATE object anywhere**, and in `reviewer-classify.ts` it does not appear at all, neither in
    a `set:` nor as a derived INSERT value. Clearing a price is a **column write, never a row
    delete** — the row also carries the judgement and the identity.
  - **`costModel`** (TEXT `'flat'|'per_seat'`, NOT NULL default `'flat'`) says how `monthlyCents`
    is READ, never a second price: `flat` = the whole workspace subscription (every pre-existing
    row's meaning, preserved by the default); `per_seat` = a per-seat UNIT price multiplied **on
    read** by the workspace's derived human seat count (`workspaceHumanSeatCount`: distinct human
    PR authors over the workspace's membership repos, trailing **fixed 30 days** — a price is
    invoice-shaped and must not float with the viewed analytics window; exclusions route through
    `automatedReviewerUserIds` ∪ global `isBot`, with a manual-human judgement winning both
    directions). ⚠ **The product (seats × cents) is NEVER stored** — it can exceed int4 and goes
    stale the moment a contributor opens a PR; the wire carries `costMonthlyUsd` as the EFFECTIVE
    monthly with the unit preserved in `costUnitMonthlyUsd`. Ownership is `monthlyCents`'s,
    verbatim: same single writer (`setReviewerCost`, one UPDATE), same standalone cost route,
    never in the PATCH body, never in any derived write; clearing the price resets the model to
    `'flat'` in that same UPDATE.
    ⚠ **THE BENCHMARK READS THIS PAIR TOO** — the Bots → Benchmark tab's cost block
    (`platform/bots/benchmark/{collect,cost}.ts`) selects `monthly_cents` + `cost_model` on
    the SAME single-workspace-predicate read that fetches the judgement beside them, and resolves
    `per_seat` through the host seam `ProHostQueries.workspaceHumanSeatCount?` — core's own
    function, so there is still exactly ONE multiplier in the product and the Benchmark cannot quote
    a different monthly figure for the same bot than the ROI table does. It is a READ ONLY: nothing
    in the platform writes either column, and `null` never becomes `0` on the way past. A per-seat
    price the seam cannot resolve is EXCLUDED from the figure and disclosed, never read as the unit.
  - ⚠ **Never sum cost ACROSS workspaces on one screen.** Six workspaces each listing a $120
    CodeRabbit is either six subscriptions or one seen six ways and **the app must not assert
    which** — Compare-workspaces shows the figures side by side and does not total them. WITHIN one
    workspace there is exactly one row per actor, so a total there is a plain sum;
    `monthlyCostTotal`'s dedupe-by-`userId` is then a trivially-satisfied standing invariant and is
    kept as the cheap guard that it was never handed two workspaces' rows.
  - ⚠ The value is **CLAMPED to the int4 cents ceiling** (`$21,474,836.47`) in the query layer AND
    bounded by the route schema, so every fold can assume a 32-bit cents value (SQLite's 64-bit
    integers would accept more).

  The platform's `pro_settings` still HAS its 11 `bot_*` columns, and **NONE of them is live any
  more**. `bot_cost_json` is a deprecated READ-only legacy source (`ProSettingsUpdate.bots.cost` was
  REMOVED, there is no write path left); `bot_slack_digest` was the last live one and went DORMANT
  in platform migration **0033**, when the "Review bots" Slack block became a property of the DELIVERY
  (`workspace_slack_targets.bot_digest`, one row per (account, workspace)) — a single account flag
  had been deciding the CONTENT of N independently-scheduled messages about N different teams' bots
  ever since platform 0030 made the digest per-workspace; the migration copied the account value onto
  every existing target row. The other NINE are **DORMANT** — present in every database, dropped from the drizzle schema modules and from the
  wire, never selected and never written, with **no migration**: `bot_auto_resolve*` backed the
  removed mute feature; `bot_inhouse_detect` / `bot_auto_tag` / `bot_login_allowlist` /
  `bot_deep_detect` / `bot_ai_tiebreak` backed the removed "Detection" settings (which had no
  consumer — CORE's classifier cannot read a plugin table); `bot_tag_pierre` / `bot_pierre_footer`
  backed the removed "Ensemble attribution" settings (the marker is now unconditional). The
  policy columns `ai_update_mode` / `ai_interval_minutes` are dormant on the same terms. See
  **Bot-Triage Platform** below. (The old `botMuteRules` table / `/api/bot-mute-rules` mute +
  auto-triage-cron feature was **removed** — see the note below; migration `0029` still creates
  the now-orphaned `bot_mute_rules` table in existing DBs but no code binds it.)

Conventions: timestamps are unix-epoch integers (`mode:'timestamp'`), read as `Date` (one hand-rolled epoch
comparison in `getTimeline` uses `tsBound` to bridge). Node IDs are the stable identity;
reads are **accountId-scoped**; **triage fields are computed on read** (`triage.ts`:
`reasonTag`, `reviewRequestedFromMe`, `newSinceLastViewed`, approvals, `isStalled`) — not
stored.




## `ml_comment_labels` (CORE — ML severity/category on bot text)

One row per classified target. Written ONLY by the background enrichment worker
(`sync/ml-enrichment.ts`), which batches text to the `severity-api` microservice from the
`packages/ml` submodule; read by the per-PR badge index and the Bots severity rollup. Full
contract: [ML-SEVERITY.md](ML-SEVERITY.md).

- `target_kind` ∈ `review_comment | pr_comment | review` (the review **body**), `target_id` is
  that entity's own PK **within its kind**. THREE DIFFERENT ID SPACES — which is why the unique
  `mcl_account_target` is `(account_id, target_kind, target_id)` and why every lookup, server or
  client, must carry the kind. `target_id` is deliberately NOT a foreign key (no single FK can
  express three parents).
- `severity` (`nit|minor|major|critical`) + `severity_ord` (0–3) + `severity_prob`;
  `categories` (multi-label, never empty) + `category_probs` (all eight keys);
  `is_summary` (a PR walkthrough rather than a finding — a separate axis, NOT a category).
- `backend` / `model_version` are verbatim from the service. A `backend` lacking
  `modernbert-onnx` means the ONNX model did not load and the marker heuristic answered — a
  degraded deployment that the Bots panel surfaces rather than hiding.
- `body_hash` is sha256 of the text ACTUALLY SENT (trimmed + capped). Comment bodies are
  mutable, so a boolean "enriched" flag would go stale invisibly. ⚠ Stored but not yet compared
  — see the known gap on re-scoring.
- `account_id` / `repo_id` / `pr_id` / `author_user_id` are DENORMALISED so a scoped read is one
  indexed predicate rather than a three-way UNION back to the polymorphic parents. They are
  snapshot facts about an immutable parent, not a second writable copy of a live fact.
- All three id FKs **cascade**, so the table is deliberately in NEITHER `deleteRepo` nor
  `deletePrSubtree` (the `search_index` precedent). It IS in `accountScopedTables()` and is
  deleted explicitly in `eraseAccountData`.
- The **rollup counts only actors the workspace CURRENTLY calls bots** — a label whose author
  has since been marked human is stored but excluded.




## Ensemble finding bots — `limn:` users and `limn_posted_by_user_id` (CORE; migration `0151`)

An Ensemble finding comment is a bot comment ([CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) § Ensemble findings are
bots). Two storage facts carry it:

- **`users` rows with login `limn:<login>`**, one per poster: `is_bot = 1`, `is_bot_overridden = 1`,
  `github_node_id` NULL, display name "Ensemble · <login>". Global like every user. ⚠ The login is never
  sent to GitHub, and the node-id branch of the user resolver never matches it. ⚠ The `limn:` prefix
  STAYS after the rename (it is stored, never shown); an older install's stored "Limn · <login>" names
  (and untouched auto `workspace_reviewers.label`s) are rewritten once by `renameLegacyLimnBotLabels`.
- **`review_comments.limn_posted_by_user_id` / `pr_comments.limn_posted_by_user_id`** (nullable FK
  to `users`, indexed): set ONLY on an Ensemble finding, to the person who posted it; `author_id` is then
  the bot. NULL everywhere else. ⚠ A check about "did this person post it" reads
  `coalesce(limn_posted_by_user_id, author_id)` (`db/limn-bots.ts` `trueAuthorId`), never
  `author_id` alone.
- The bot's `workspace_reviewers` row: kind `'pierre'`, role `'review'`, `source 'fingerprint'`,
  `identity_source 'auto'`, per workspace where it appears.

No new account-scoped table, so `accountScopedTables()` is unchanged (the columns ride
`review_comments` / `pr_comments`, erased with their PRs).

## `limn_actions` and the `limn_*` provenance columns (CORE; migration `0180`)

EVERY row Ensemble writes under a person's account is a bot row ([CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) §
Ensemble's actions are bots), not only findings.

- **`limn_actions`** — the provenance ledger, ONE row per GitHub write Ensemble made or tried: `kind`
  (shared `LimnActionKind`: review, review_wrapper, pr_comment, review_comment, reply, push, merge,
  enqueue, dequeue, open_pr, resolve, reaction, request_reviewers, branch_update, dismiss, status,
  pr_body, close, reopen, rerun), `claim_key` (unique with `(account_id, kind)` — every upsert targets
  it), `status` (`claimed` before the call · `done` · `failed`, kept), `origin` (`auto` · `policy` ·
  `reader_pressed`), GitHub's `github_node_id` / `github_database_id` / `review_database_id` /
  `commit_sha`, `on_behalf_user_id`, `source_table` + `source_id` (the run), `pr_number`, `at`.
  `pr_id` is NULL while a PR Ensemble opened is not stored yet; sync links it (`linkLimnActionsToPr`).
  Composite FKs onto `repos` and `pull_requests` `(id, account_id)`, cascade; in
  `accountScopedTables()`, `deleteRepo` (every repo row, unlinked ones too) and `deletePrSubtree`.
  Written ONLY by `github/write-origin.ts` (`limnWrite`, `recordLimnWrite`, `recordLimnPush`).
- **`reviews.limn_posted_by_user_id`**, **`commits.limn_pushed_by_user_id`**,
  **`pull_requests.limn_merged_for_user_id`** / **`limn_opened_for_user_id`** (nullable FKs to
  `users`): the person behind an Ensemble review / commit / merge / opened PR; `author_id` / `merged_by_id`
  then hold the `limn:` bot. Read through `trueAuthorId(table)` / `trueMergerId` (`db/true-author.ts`).
  Written by sync (`config.limnAttributeAll`, on by default) and by `reattributeLimnRows`.
- **`review_comments.review_database_id`**: GitHub's id of the review a comment belongs to (the
  wrapper rule). Written on every walk when GitHub sent the key.

## `review_request_events` (CORE — who was asked to review, and when)

Every `ReviewRequestedEvent` / `ReviewRequestRemovedEvent` on a PR's timeline (first 25 per PR):
`kind` (`requested` | `removed`), `occurred_at`, `reviewer_kind` (`user` | `team` | `unknown`),
`reviewer_user_id` (users AND bots — who is a PERSON is decided on read through the lane resolver)
and `team_slug`. It exists because `review_requests` holds only OUTSTANDING requests and GitHub
drops one the moment the person reviews, so "was a person or a team asked, and how soon did anyone
look" was unanswerable for a merged PR. Read by Chronology (docs/BOTTLENECKS.md § Asking for a review).

- **A PR CHILD WITH NO `account_id`** (the `review_requests` precedent): it reaches its account
  through `pr_id`, so it is NOT in `accountScopedTables()` — it is in BOTH delete paths
  (`deletePrSubtree`, `deleteRepo`) and the account erasure reaches it through the repo loop.
- **Immutable**: unique `(pr_id, github_node_id)`, written `onConflictDoNothing` by
  `persistReviewRequestHistory` (sync/upsert.ts), shared by `persistPr` and the backfill.
- ⚠ **`pull_requests.review_requests_synced_at` IS THE "WE RECEIVED IT" FACT.** Stamped only from a
  response that carried the selection; an EMPTY list is a positive statement and is stamped, a
  missing or nulled selection writes nothing. NULL is "not known", never "nobody was asked", and it
  is the backfill's worklist.
- **`requester_user_id` — WHO ASKED** (migration `0081`): the request event's `actor`
  (users AND bots), set on `requested` rows only (a withdrawal's actor is not stored). NULL = not
  known: a row written before `0081`, GitHub's ghost actor, or a removal. ⚠ **The one column that is
  NOT immutable-once-written**: it arrived after the rows did, so a response that CARRIED the
  `actor` selection fills it in place (`onConflictDoUpdate` on that column alone); a response
  without the key omits it (partial-response rule), and a received `null` writes NULL. Read by the
  Pending `review_request` card's `requesterId` heading fact (docs/BACKEND.md § Heading facts).
  `0081` un-stamps OPEN PRs whose requests lack it, so the backfill re-reads each once.

## `workspaces.flow_settings` (CORE — Chronology's working hours and budgets)

JSON (`text` json) holding OVERRIDES ONLY: NULL until someone changes
something, then just those fields. Every reader resolves through `resolveFlowSettings`
(`packages/shared/src/flow-settings.ts`), so a later change to a product default reaches every
workspace that never overrode it — the `accounts.blast_radius_config` precedent. Per WORKSPACE
because two teams in two zones in one account work different hours. Written only by
`PUT /api/workspaces/:id/flow-settings`, which replaces the whole set.

## `workspaces.flow_view` (CORE — Chronology's view, migration `0181`)

`text`, NULL = the default. `'people'` or `'people_bots'` (shared `FlowActorView`): who moves the ball
on Reports → Chronology — people only, or people plus Ensemble and the AI review bots
([BOTTLENECKS.md](BOTTLENECKS.md) § Two views). A READING setting per workspace, no inheritance; it
changes what is measured, never what is stored. Read once per request by `db/flow-settings.ts`
`getWorkspaceFlowView`, written only by `PUT /api/workspaces/:id/flow-view` (`setWorkspaceFlowView`).
Exported with the workspace; erased with it.

## `accounts.my_turn_settings` (CORE — Settings → Pending → My Turn)

JSON (`text` json, migration `0068`). Since 2026-11-06 it holds ONE switch, "Also show new PRs nobody
asked you about": `{"show": {"watched_repo_pr": true}}` when on, NULL when off. Every reader resolves
through `resolveMyTurnSettings` (`packages/shared/src/my-turn-settings.ts`), which reads ONLY
`show.watched_repo_pr === true`: a row written earlier — with type switches, an `order` and `weights`
— is read for that one key and its other keys are IGNORED (not migrated; the first save rewrites the
row). Per ACCOUNT, not per workspace: one account is one reader. Written only by
`PUT /api/me/my-turn-settings`; exported with the account; erased with the `accounts` row. Contract:
[BACKEND.md](BACKEND.md) § My Turn — The fixed shape and the one switch.

`accounts.approved_merged_since` (migration `0169`) is DORMANT since the same day: it gated the
removed "Merged after your Ensemble approved" My Turn type. Nothing reads or writes it; never dropped.

## `repos.first_onboarding` + `accounts.review_suggestion_dismissed_at` (CORE — Pending's first landing)

Migration `0154`. `repos.first_onboarding` (integer boolean, NOT NULL default 0) marks a repo added
while the account had no repos, or in that same first-run batch; written ONCE at insert by the
reader's add (`upsertRepo`'s `added` option), never by a walk or the conflict update. It moves the
repo's My Turn floor `FIRST_ONBOARDING_LOOKBACK_DAYS` before `createdAt` (`db/my-turn-floor.ts`) and
the earliest marked `createdAt` starts Pending's summary window. `accounts.review_suggestion_dismissed_at`
(timestamp, nullable) is when the reader dismissed Pending's one-time AI review card. Both ride
their rows' existing export and erasure (no new table). docs/BACKEND.md § My Turn — The
first-onboarding lookback; docs/FRONTEND.md § Pending on the first landing.

## `accounts.feature_settings` + `accounts.features_existing_install` (CORE — Settings → Features)

Migration `0153`. `feature_settings` is JSON holding OVERRIDES ONLY — `{timeline?, feed?, reports?,
sprint?, bots?}` booleans, whether each sidebar destination shows; NULL = every default applies.
`features_existing_install` (integer boolean, NOT NULL default 0) is stamped ONCE by the migration for an
account that already had repos, and is never written again: its defaults show everything except the
Timeline, which defaults OFF for every account (no migration: `timeline` was never stored before, so an
absent key already means off). Both are
resolved by shared `resolveFeatures` with the DB-only facts from `db/feature-gates.ts` (a finished
backfill; a sprint source). Visibility only — nothing else reads them. Written only by `PUT
/api/me/feature-settings`; exported with the account; erased with the `accounts` row (no new table, so
`accountScopedTables()` is unchanged). docs/FRONTEND.md § Features shown.

## `my_turn_dismissals` (CORE — Pending → My turn → "Dismiss")

One row per dismissed SUBJECT — `pr_id`, a pull request. (`repo_id` served the retired red-default-
branch type; migration 0168 deleted its rows and the column stays, dormant.) One column of substance, `dismissed_at`, stored ROUNDED UP
to the whole second (`dismissalInstant` — SQLite keeps whole seconds, and a truncated write would
land up to 999ms early and fail to hide an item from just before the press). Unique
`(account_id, pr_id)` and `(account_id, repo_id)` are the upsert targets; both ids are COMPOSITE FKs
against `(id, account_id)` — `pull_requests_id_account` was added in the same migration solely as
that parent key — so a cross-account pair fails in the database. ⚠ **Same name as the table 0060
dropped, different contract**: read ONLY inside `getMyTurn`, where an item is hidden only while its
own clock is at or before `dismissed_at`, and a subject with no My Turn item left DISCHARGES its row
(`MyTurnDismissalFilter.dischargeable` — only for subjects the read's scope covers; a closed PR
anywhere). Written by `PUT`/`DELETE /api/my-turn/dismissals/:kind/:id`; deleted by both delete paths
and `eraseAccountData`; in `accountScopedTables()`. Not in the account export, like the Pending mute.
Contract: [BACKEND.md](BACKEND.md) § My Turn — dismissals and one card per PR.

## `pr_mentions` (CORE — "@you was mentioned on this PR")

One row per `(account, PR)` where a PERSON other than the viewer `@`-mentions the viewer's login in
a PR comment, a review body or an inline review comment. It feeds My Turn's **`mention` card type**
(S6 in [BACKEND.md](BACKEND.md) § My Turn — the ball rule), which asks *"did somebody type your
name, and have you acted since?"* — a summons **even in a repo the viewer only READS**. (It used to
be the mention arm of the "New PRs" relevance flag; that arm is gone, and a mention is its own
card.) Written ONLY by `sync/mention-scan.ts` (`db/pr-mentions.ts` `syncAccountMentions`); read by
a join inside `getMyTurn`.

- **`mentioned_at` / `mentioned_by_user_id`** (migration `0068`) are the NEWEST
  qualifying mention's time and author — a person, not the viewer, not in the global automation set
  (`globalAutomationUserIds`). The card clears when the viewer acts after `mentioned_at`, and comes
  back when a newer mention restamps it. ⚠ **NULL is "not stamped yet", never "no mention"**: rows
  written before `0068` stay NULL until the scanner's next tick restamps them, and a NULL row shows
  no card (under-notifying is the safe direction). No FK on `mentioned_by_user_id`: it is a display
  hint the scanner rewrites every tick, and `users` rows are global and never deleted.
- **PRESENCE PLUS THE CLOCK IS THE WHOLE FACT.** There is no `mentioned` boolean and no "scanned,
  found nothing" row. Absence is the SAFE answer: a deployment whose scanner has never run shows no
  mention cards and nothing else changes.
- **WHY A TABLE, NOT A COLUMN ON `pull_requests`.** The fact is derived, re-derivable and about a
  `(account, PR)` pair rather than about the PR; it is sparse (12 rows out of 8.5k PRs on this
  repo's own dev account). Widening the hottest table in the schema — and every sync upsert that
  writes it — for a column that is false 99.9% of the time buys nothing.
- **`login` is PROVENANCE, not a denormalised copy of `accounts.github_login`** (stored
  lowercased). It records which login the row was matched FOR, which is what lets the read refuse
  rows derived under a login the account no longer has. See the invalidation rules in
  [SYNC.md](SYNC.md) § "@mention derivation".
- **The match is a WORD BOUNDARY, and the SQL is only a prefilter.** `lower(body) LIKE '%@login%'`
  matches `@alexwakeman` when the login is `alex`, and `bob@alex.com` for anyone; `mentionsLogin`
  (a regex with explicit leading/trailing classes) is the authority on every row the scan returns.
  ⚠ Dropping that confirmation leaves a scanner that still finds every true mention and silently
  invents a pile of false ones — pinned by the case table in `db/pr-mentions.test.ts`.
- The FKs cascade from `accounts`/`repos`/`pull_requests`, and unlike `ml_comment_labels` the row
  is ALSO deleted explicitly in **`deleteRepo`** (by `repo_id`), **`deletePrSubtree`** (by
  `pr_id`) and **`eraseAccountData`**, and it is on the `accountScopedTables()` checklist. A
  surviving row does not merely waste space: it goes on asserting that somebody is waiting on the
  viewer in a PR that no longer exists.
- **Deliberately NOT in the account export.** It is fully re-derivable from `prComments` /
  `reviews` / `reviewComments`, which the export already carries verbatim — the same standing as
  `ml_comment_labels` and `search_index`. (Recorded here because `branchCommits`' absence from
  that export was an omission nobody wrote down; this one is a choice.)

## `pull_requests` — branches and stacks (CORE)

`head_ref_name` / `base_ref_name` are synced on every walk (GraphQL `String!`). `is_cross_repository`
(migration `0163`) is NULL until a walk RECEIVES it (never cleared by a response without it). Together
with `repos.default_branch` they derive STACKS on read (`db/pr-stacks.ts`, nothing stored): a PR whose
base is another OPEN, same-repo, non-fork PR's head — never the default branch, exactly one such PR,
no cycles — lands after it. [FRONTEND.md](FRONTEND.md) § PR chips.

## `pull_requests` — dependency + security signals (CORE)

Four small DERIVED columns (migration `0067`), read at sync by
`sync/security-detect.ts` from the PR's title, branch, labels and FULL `bodyText`:

| Column | Holds |
|---|---|
| `dependency_vendor` | the dependency or remediation tool whose OWN marker is on the PR (a `dependabot/` branch, a `[Snyk] ` title, a tool's boilerplate sentence, Checkmarx's `cx-ai-agent` label), or NULL |
| `security_fix` | `'proven'` (the tool's own security marker), `'inferred'` (a Dependabot group named after an ecosystem, whose body was cut short), or NULL |
| `advisory_ids` | JSON array of the advisory ids the tool's own text names (title, branch, the body before the release notes), canonical form; NULL when there are none |
| `security_checked_at` | when the classification was written; NULL = never classified |

- **CONTENT ONLY, NEVER THE AUTHOR.** `dependency_vendor` records a marker, not who opened the PR:
  a Snyk fix under a person's token still carries Snyk's marker. Whether the AUTHOR is automation
  is resolved on read, per workspace.
- **NO BODIES.** Lean storage holds: the body is read in memory during the sync and only the verdict
  is kept. ⚠ Never classified from `search_index` — it caps the body at 4,000 characters, and
  Dependabot's security footer is the LAST line of a body that runs to 65 KB.
- ⚠ **THE WRITE IS THREE-STATE, AND THE FOUR COLUMNS MOVE TOGETHER.** `bodyText` is `String!`, so a
  null is a partial response and an absent key a response that never carried it — both write
  nothing. A string, even `''`, is a positive statement, and the classification is written whole,
  NULLs included. ONE helper, `securityColumnsFor` (`sync/upsert.ts`), serves both writers —
  `persistPr` and the backfill — so a walk and a backfill cannot store one PR two ways.
- **`security_checked_at` NULL is the backfill's worklist**: open PRs with an automated author or a
  tool's branch/title marker ([SYNC.md](SYNC.md) § PR security-signal backfill). A person's PR with
  no marker is never fetched, so its NULL means "not classified", never "classified clean".
- ⚠ **KNOWN ADVISORIES ONLY, AND THE MARKER DECIDES.** `security_fix` comes from a tool's own
  marker, never from an id regex: 6 of 153 stored Dependabot bodies are plain bumps whose release
  notes cite a CVE, and 12 of the 19 real Dependabot security PRs name no id at all. Ids are
  extracted only once `security_fix` is set, from an ALLOW-list (`ADVISORY_ID_PATTERNS`) that
  leaves out CWE, MAL, Trivy misconfiguration and distro ids on purpose.
- ⚠ **`'inferred'` NEEDS A BODY THAT WAS CUT SHORT** — Dependabot's own truncation note, or fewer
  named dependencies than the title counts. The second sign is measured, not a guess: GitHub cuts
  the markdown at 65,536 characters, sometimes inside an HTML tag, and the text rendering then
  swallows everything after it, the note included (erxes#7874). A COMPLETE body with no security
  footer is a positive statement that the group is a version update.
- No new table, so erasure, both delete paths and the account export already cover the columns.

## `pull_requests.ai_signals` + `commits.ai_signals` — AI vendor signals (CORE; migration `0218`)

Which AI coding tools touched a PR, for the AI adoption report ([AI-ADOPTION-REPORT.md](AI-ADOPTION-REPORT.md)
§ Detection). Read at sync by the ONE shared detector (`packages/shared/src/ai-vendor-detect.ts`) while the text
is in hand; only the VERDICT is stored.

| Column | Holds |
|---|---|
| `pull_requests.ai_signals` | JSON `[{vendor, source}]` from the PR's OWN title, `bodyText` (and markdown `body` on PERSIST_BODIES), head branch and author; NULL = never scanned, `[]` = scanned clean |
| `pull_requests.ai_signals_version` | the detector version (`AI_SIGNALS_VERSION`) of that scan AND of its commits' scan in the same payload |
| `pull_requests.ai_signals_checked_at` | when it was scanned (timestamp) |
| `commits.ai_signals` | JSON from that commit's author, committer (login, git name, git email) and FULL message; NULL = not scanned, `[]` = clean |

- **NO TEXT.** The commit message is now FETCHED on every walk but still STORED only on `PERSIST_BODIES`; git
  names and emails are never stored. The columns hold vendor ids and source ids only.
- ⚠ **THREE-STATE, BOTH WRITERS THROUGH ONE HELPER** (`sync/upsert.ts` `aiPrColumnsFor` / `aiCommitColumnsFor`,
  used by `persistPr` and `sync/backfill-ai-signals.ts`). The PR's three columns are written only when the
  payload carried `title`, `bodyText` AND every commit's `message` (the version vouches for the commits too);
  a commit's only when its `message` arrived. Otherwise the key is omitted, never cleared. Detection runs
  BEFORE `runTransaction`.
- **`ai_signals_version` NULL or below `AI_SIGNALS_VERSION` is the backfill's worklist** (open, or merged in the
  last 90 days) — [SYNC.md](SYNC.md) § AI-signals backfill.
- **READ ONLY THROUGH `db/ai-signals.ts` `getPrAiSignals`**: PR ∪ commits ∪ Ensemble's own pushes ON READ
  (`ai_fixes.pushed_at`; `story_build_prs.pushed_pr_number` / `loop_pushed_sha`, resolved within
  `(accountId, repoId)`). ⚠ Never from `limn_actions` 'push' or `commits.limn_pushed_by_user_id` — those also
  cover branch updates and hand-made conflict resolutions, which are not AI.
- ⚠ An Ensemble-Run trailer in the FETCHED message does NOT feed `commitIsLimn` on a lean install (rule (d) of
  db/limn-bots.ts still reads the message only on `PERSIST_BODIES`); `upsert-ai-signals.test.ts` pins it.
- Columns on existing tables: erasure (`pull_requests` is in `accountScopedTables()`, `commits` goes with its PR),
  `deleteRepo`, retention cleanup and the account export (`pull_requests` is exported whole) already cover them.
  No new FK, index or delete path.

## The issue tracker — `workspace_trackers`, `tracker_tickets`, `pro_jira_ac_fields` (CORE)

Core since migration `0088`; the contract is [TRACKERS.md](TRACKERS.md).

- **`workspace_trackers`** — ONE row per `(account_id, workspace_id)`: `provider` (a
  `TrackerProvider`; a value with no adapter reads as none), `base_url`, `project_keys`
  (comma-joined, normalised), `match_scope` (NULL = `title_branch`), `auth_email`, and the
  CREDENTIAL `auth_token` (`sealed:v1:` / `plain:` — never on the wire, never logged, exported as
  `hasToken` only), and `notion_config` (migration `0144`: Notion's property mapping as JSON, shared
  `NotionTrackerMapping`; not a secret, exported; cleared when the database URL moves to another
  database; a Notion row's `project_keys` is written from its Unique ID prefix). Named composite FK
  `workspace_trackers_workspace_account_fk` (the id arrives in a request PATH) ON DELETE cascade — a
  tracker is a fact about that workspace.
- **`tracker_tickets`** — ONE row per `(account_id, pr_id, issue_key)`: the ticket as the worker last
  read it (provider, site `api_root`, title, description, criteria + its field, issue type, status +
  category, assignee, candidate fields, read state and TTL, `changed_at`). The ticket's IDENTITY is
  `(provider, api_root, issue_key)` → the ident `<provider>:<api_root>#<KEY>`. No FKs: BOTH delete
  paths prune it by PR, and it is in `accountScopedTables()`. ⚠ A GitHub Issues row is
  `api_root = 'https://github.com'`, `issue_key = 'owner/repo#12'`, and its ident names the repo in
  the root (`github:https://github.com/owner/repo#12`) — convert ONLY through shared
  `trackerTicketIdent` / `trackerTicketRow`.
- **`tracker_ticket_comments`** (migration `0141`) — ONE row per `(account_id, provider, api_root,
  issue_key, comment_id)`: a ticket's comment, per TICKET (never per PR): author name + id, `is_bot`,
  markdown `body` (≤ 4000), `created_at` / `updated_at`, `fetched_at`. The newest 20 per ticket; the
  worker's ONE writer `writeTicketComments` (`tracker/comments.ts`) upserts on that composite target and
  deletes the ticket's others — only on a read that carried comments (`[]` clears; a failed read keeps).
  No FKs: rows of a ticket no `tracker_tickets` row names are pruned by the worker's key prune and BOTH
  delete paths (`db/ticket-comments-prune.ts`); in `accountScopedTables()`. ⚠ NOT story text — never
  moves `changed_at` or any hash ([TRACKERS.md](TRACKERS.md) § Ticket comments).
- **`ticket_reviews.assessment.outside`** (JSON inside the existing `assessment`, no column, 2026-11-19) —
  `TicketOutsideContext {sources, leftOut}`: the code OUTSIDE the ticket's PRs a run read (refs `X1`…, each
  `{kind, repoId, repo, prId, number, sha, read}`) and the workspace repositories it left out past the cap.
  A criterion's `outside` and an `expectedIn.outsideRepo` are server-built from it. ⚠ CONTEXT, never in
  `fingerprint`: a push to some default branch never makes a run stale. An item's `noPrIn` is computed on
  read from its criterion's / missing item's `expectedIn.outsideRepo` (persist.ts `withNoPrIn`), never
  stored.
- **`ticket_reviews.comments_seen`** (migration `0142`) — `{ids, count, hash}` of the people comments a
  run was given. Outside the `fingerprint`; feeds `TicketReviewState.newComments`. NULL on older runs
  and on a dormant pasted-story run (a `manual:` ident, a feature removed 2026-11-10: its rows and
  `ticket_snapshot` stay, never listed or re-checked; no column was dropped).
- **THE AUTOMATIC STORY CHECK'S STORED CLOCK** (migration `0182`; [CLAUDE-REVIEW.md](CLAUDE-REVIEW.md)
  § The automatic story check's clock). `pull_requests.head_seen_at` — when Ensemble SAW the synced head
  move (`sync/upsert.ts`, only when a KNOWN stored head differs; an insert stamps `opened_at`; never the
  commit's committedAt). `pull_requests.head_burst_at` — where the PR's current run of pushes began
  (kept while each move is under `TICKET_AUTO_GRACE_MS` after the last). `tracker_tickets.linked_at` —
  when the PR JOINED the ticket: the row's FIRST insert only, never in `upsertTicketRow`'s update set.
  `ticket_reviews.cause` — why the sweeper queued the run (`first` · `pushed` · `joined` · `left` ·
  `merged` · `story_edited`). All NULL on older rows, read as "no change" / "not known". Never in a
  fingerprint.
- **`pull_requests.closing_issues` / `closing_issues_checked_at`** (migration `0089`) — the
  issues a PR closes, as GitHub states them (`owner/repo#12` keys), read only for GitHub Issues
  workspaces by the tracker worker. ⚠ NULL = never read, `[]` = closes nothing.
- **`pro_jira_ac_fields`** — ADOPTED from the plugin (name kept): the criteria field per
  `(account_id, workspace_id, api_root, issue_type_id)`. Erased with the account.
- ⚠ The plugin-era copies (`pro_workspace_settings.issue_*`/`jira_*`, `pro_pr_jira_tickets`) are
  MOVED and cleared at boot, never read again; the columns are dormant.

## `story_builds.screens_json` + `story_build_shots` — the build report's screens (CORE; migration `0214`)

`screens_json`: the newest build report's `screens` (a SELF-REPORT: name, address, what the agent compared it with,
verdict, note) with each copied screenshot's sha256, name and size; NULL = none reported. `story_build_shots`: the
screenshots' PNG bytes, unique per `(account_id, build_id, sha256)`, the named composite FK onto
`story_builds (id, account_id)` (cascade). Written only by `coding/story-build/screens.ts` (checked PNGs from the
agent's browser folder, capped); read only by `GET /api/story-builds/:id/shots/:sha`. Erased with the account; the
export carries the screens, not the bytes.

`screens_ticket_json` (migration `0215`): the reader's one "Post screenshots to the ticket" press —
`{claimedAt, postedAt?, attachments?, error?}`, claimed (compare-and-set from NULL) before the first Jira write; NULL
again after a failure that wrote nothing. Wire: `StoryBuild.screensTicket`.

## `workspace_figma` — the workspace's Figma token (CORE; migration `0213`)

ONE row per workspace (unique `(account_id, workspace_id)`, the named COMPOSITE FK onto `workspaces (id,
account_id)`): `auth_token`, the SEALED write-only Figma personal access token (tracker/secret.ts forms, as
`workspace_sonar`). No row = no token. Read only on the host by `ensemble-ticket figma` (docs/SANDBOX.md § The
ticket relay) and the Settings "Test token". Erased with the account (`accountScopedTables()`); exported as
`hasToken` only.

## `repo_relations` — related repos (CORE; migration `0131`)

Repos of ONE workspace the reader reviews together; a deep review of a PR in one reads the matching
change in the other ([CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) § Related repos). Keyed `(account_id,
workspace_id, repo_id, related_repo_id)`, three NAMED composite FKs against `workspaces` / `repos (id,
account_id)`. ⚠ **SYMMETRIC, STORED BOTH WAYS**, written and deleted together (`db/related-repos.ts`).
⚠ **Both repos must be members of `workspace_id` now**: every membership writer and `deleteRepo` drop a
moved repo's rows (`dropRepoRelations`) and every reader joins membership. Off by default (no rows).
`claude_reviews.peers_read` (same migration) records what a run read beside the PR (`ReviewPeerRead[]`;
NULL = nothing or an older row).

## External repos — `workspace_repos.mode` (CORE; migration `0188`)

How a workspace treats one member: `'watched'` (the default, every pre-existing row) or `'external'`
(shared `WorkspaceRepoMode`) — a repo the team CHANGES but does not MAINTAIN (an infrastructure
platform's config repo). Set in Manage repos & workspaces (`PUT /api/workspaces/:id/repos/:repoId/mode`,
the ONE writer `setRepoMembership`). ⚠ **READ ONLY THROUGH `db/external-repos.ts` and
`resolveWorkspaceScope`** — a second spelling of "is this repo external" is the second visibility axis
0046 removed (`repos.inbox_watch`).

- **Scope.** `resolveWorkspaceScope` (and `getWorkspaceRepoIds`) return WATCHED members by default, so
  Timeline, Feed, Activity, Bots, Reports, Chronology, the trunk strip, Slack's digest, dependency
  automation and the auto-review candidates leave an external repo out with no code of their own.
  `members: 'all'` — only the build and fix paths (Implement's session start, AI Fix) and the board's
  liveness sweep — includes it.
- **Project PRs.** `projectPrs: true` adds `BotScope.projectPrIds`: the external repos' OPEN PRs that
  pass `isProjectPr` — the owner (`prOwnerId`) maintains a WATCHED repo of the workspace (merged into its
  default branch, the `getMergers` proxy; bots excluded; the reader always counts; ⚠ the external repo's
  OWN mergers never count), OR a stored `tracker_tickets` key of this workspace whose prefix is in the
  tracker's project-key ALLOWLIST (a GitHub Issues key: an issue in a WATCHED repo). No allowlist ⇒ the
  ticket rule never fires. Computed on READ, never stored (the maintainer set moves). Open PRs, the
  Pending board (incl. AI reviews), the daily brief and My Turn opt in; their PR selects go through
  `prInBoardScope(repoIds, projectPrIds)`. The ACCOUNT-WIDE `getMyTurn` (notifications, CLI) narrows to
  every watched repo + every workspace's project PRs when the account has an external repo
  (`accountBoardScope`), unchanged otherwise.
- **No automatic action.** `automationAllowedForPr/Repo` is asked by every automatic path (pinned by
  `db/external-automation-gate.test.ts`); `readWorkspaceAutoPostForPr` reads auto-post, auto verdict and
  "Resolve my Ensemble threads" OFF and `autoReviewOn` false, so every automatic GitHub write that reads it is
  off. A reader's press is never refused ("Review and post" posts as COMMENT).
- **Sync light** ([SYNC.md](SYNC.md) § External repos), not in ML scoring, and `sprintProjectKeys` reads
  keys from WATCHED repos only.
- A MOVE (and a workspace delete's re-home) KEEPS the mode: no mover writes it, so a repo marked external
  never starts getting automatic actions as a side effect.

### A repo in more than one workspace — `workspace_external_repos` (CORE; migration `0191`)

A repo has ONE HOME row in `workspace_repos` (UNIQUE `(account_id, repo_id)`, unchanged): Maintained
(stored `'watched'`) or External there. It may ALSO be External in any number of OTHER workspaces: one
`workspace_external_repos` row per `(account_id, workspace_id, repo_id)` (unique), composite FKs to
`workspaces` and `repos`, cascading. ⚠ Never a row for the home workspace (every writer deletes it on a
move). ⚠ READ ONLY THROUGH `db/external-repos.ts` (`externalRepoIds(account, ws)`,
`extraExternalRepoIdsIn`, `extraExternalMemberships`) plus `listWorkspaces` and `getWorkspaceRepoIds(…,
'all')`.

- **Why a second table and not a wider unique.** Every per-repo "which workspace is this repo in" read
  (auto-settings, trackers, related repos, `workspaceScopeForRepo`, the automation gate, sync's pinned-cold
  set) keeps reading the ONE home row, unchanged. So a repo's automation follows its HOME: Maintained
  anywhere ⇒ automation as that workspace sets it; External at home ⇒ none. An extra row only adds the repo
  to a workspace's External members: listed (`Workspace.repoIds` + `externalRepoIds`), cloned by the build
  paths (`members: 'all'`, `sandboxWorkspaceRepos`), its project PRs on that workspace's boards (by THAT
  workspace's rule), never in its Reports.
- **THE ONE WRITER, `setRepoMembership(account, ws, repo, mode | null)`** (queries.ts):
  `'watched'` here = home: set the mode; elsewhere: the home MOVES here Maintained and the old home keeps
  the repo as an extra External row (Maintained in one workspace at most). `'external'` elsewhere: add an
  extra row. `null`: an extra row goes; the home: the OLDEST extra row becomes the home (External); no other
  membership ⇒ `'last_membership'` (the route 409s; the client removes the repo from Ensemble instead).
  `assignReposToWorkspace` (a move of the home), `rehomeReposToDefault` and `deleteWorkspace` delete the
  target's extra row for the repos they move; `deleteWorkspace` drops the deleted workspace's extra rows.

## Releases — tags, tag ranges, releases (CORE; migration `0195`)

[RELEASES.md](RELEASES.md). New columns: `pull_requests.merge_commit_oid` (the commit a PR landed as —
GraphQL `mergeCommit { oid }`; cleared only on a positive statement: `sync/upsert.ts`
`mergeCommitOidToWrite` writes null only for a PR GitHub says is not merged; indexed with
`(account_id, repo_id)`), `workspaces.release_suffix` / `hotfix_suffix` (NULL = not set, NO default; a set
one ALWAYS starts with the fixed hyphen — `-rc`, the reader types `rc`; migration `0199` prefixed older
values; ONE reader/writer `db/release-settings.ts`, validated by shared `validateReleaseSettings`) and
`repos.tags_signature` / `tags_synced_at` (what the last complete tag read saw; the settle sweep compares).

- **`repo_tags`** — one row per `(account_id, repo_id, name)`: `sha` (the tagged COMMIT, annotated tags
  peeled one level), `tag_object_oid` (NULL = lightweight), `committed_at` (the order "newest" means),
  `tagged_at` (the tie-break), `on_default_branch` / `ancestry_head_sha` (DORMANT since migration 0202:
  no longer written by ancestry checks — on the default branch is DERIVED on read from the history pass;
  only a tag move still clears them), `previous_sha` / `moved_at` (a MOVED tag),
  `first_seen_at` / `last_seen_at`. ONE writer `sync/repo-tags.ts` (insert `onConflictDoNothing` on the
  unique, then updates by id); reader `db/repo-tags.ts` `getRepoTags`.
- **`repo_tag_ranges`** — ⚠ DORMANT since migration 0202 (the one history pass): no writer, no reader; kept,
  never dropped, still erased. Was: one row per `(account_id, repo_id, tag_name)`: the INCREMENT (base, tag] —
  `base_tag_name` / `base_sha` (the tag before it on the default branch; NULL for the oldest, `method
  'history'`), `pr_numbers` (JSON, by NUMBER; resolved to ids within `(account, repo)` on read by
  `getTagRanges`), `commit_count`, `unmatched_commits`, `truncated`, `moved_from_sha`, `computed_at`.
  Suffix-free: the release check sums increments from its baseline.
- **`release_history_scans`** (migration 0202) — one row per `(account_id, repo_id)`: where the history pass
  stands — `top_sha` (the newest head whose chain is stored), `max_base` (the newest segment's seq base),
  the DEEP segment (`deep_start_sha`, `deep_cursor`, `deep_expected_sha` — NULL = reached the root,
  `deep_next_idx`, `deep_estimate`) and the TIP segment (`tip_start_sha` … `tip_base`, `tip_estimate`; NULL
  = none). Composite FK to repos (cascade). ONE writer `sync/release-history.ts` (`onConflictDoUpdate` on
  the unique on a restart).
- **`release_history_commits`** (migration 0202) — one row per first-parent commit walked, unique `(account_id,
  repo_id, sha)`: `seq` (larger = newer; deep `-idx`, a tip `max_base + 1e9 - idx`), `pr_numbers` (JSON; [] =
  a direct push), `committed_at`. Which tag a commit belongs to is derived on read (`releases/history-fold.ts`).
  ONE writer `sync/release-history.ts`; reader `db/release-check.ts`.
- **`release_range_prs`** (migration 0202) — the LIGHT record of a range PR, unique `(account_id, repo_id,
  number)`: `title`, `head_ref_name`, `author_login`, `is_bot` (GitHub typed it a Bot, or a known automation
  login), `merged_at`, `merge_sha`, `url`, `seen_at`. Its id is the release check's PR id; a PR also stored in
  `pull_requests` lends its row (`prId`). ONE writer `sync/release-history.ts`.
- **`tracker_ticket_status`** (migration 0202) — a ticket's status read in a BATCH, unique `(account_id,
  workspace_id, ident)`: `provider`, `api_root`, `issue_key`, `state` (`ok`·`not_found`·`no_access`·`failed`),
  `status_name`, `status_category`, `title`, `url`, `issue_type_name` / `assignee_name` (migration 0203: the
  Releases ticket detail; NULL = not given or read before 0203), `attempts` (failed reads in a row; at 3 the release check
  stops "checking" and lists the ticket as "could not be read"), `fetched_at`,
  `checked_at`. Composite FK to workspaces (cascade; `deleteWorkspace` deletes its rows). ONE writer
  `tracker/ticket-status.ts`; reader `db/release-check.ts`.
- **`releases`** — one row per "Create release…" press: `workspace_id` (composite FK; `deleteWorkspace`
  re-homes rows to Default first), `created_by_user_id` / `created_by_login`, `created_at`,
  `release_suffix` (in force then), `notes_markdown`, `state` (`writing`·`done`·`partial`·`failed`·
  `stopped`), `finished_at`. Unique `(id, account_id)` is the children's FK parent.
- **`release_items`** — one row per `(release, repo)`: `version_tag` (with `basis` `'prs'`: the release
  point's name, `#539`), `sha`, `release_tag_name`, `basis` (migration 0212: `'tags'` / `'prs'`; NULL = before it, tags),
  `notes_markdown` (the pre-release body), `tag_state` (`pending`→`claimed`→`done`|`failed`|`refused`),
  `tag_object_oid`, `prerelease_state` (…|`skipped`), `github_release_id` / `_url`, `error`. ⚠ PARTIAL
  UNIQUE `(account_id, repo_id, release_tag_name) WHERE tag_state IN ('pending','claimed','done')` across
  releases (migration 0197, in the .sql ONLY) — the claim that a tag is written once; a `failed` /
  `refused` row holds no name, so a later press is a new claim on a new row.
- **`release_ticket_comments`** — one row per `(release, ticket_key)`: `tracker_kind`, `state`
  (`pending`→`claimed`→`posted`|`failed`|`skipped`), `comment_id`, `error`, `claimed_at`, `posted_at`.
- **`workspace_team_configs`** (migration `0222`; docs/TEAM-CONFIG.md) — one row per `(account_id,
  workspace_id)`: the GitHub file that defines the workspace (`url`, `owner`, `repo`, `ref`, `ref_kind`
  `branch`·`tag`·`commit`, `path`), the version APPLIED (`applied_hash`, `applied_at`, `applied_text`), the latest
  read (`seen_hash`, `seen_text`, `check_error`, `checked_at`, `etag`) and `auto_applied_hash` (the seen version
  whose switch-offs were applied once). Changes are listed against `applied_text`, never against the current
  settings. Composite FK to `workspaces` (cascade). Written only by `team-config/service.ts`. Erased and exported.
  Never a token: the file is read with the reader's `gh` login.
- **`criterion_confirmations`** (migration `0223`; docs/FRONTEND.md § The story view → Confirmed by hand;
  docs/API.md § Criterion confirmations) — "Confirmed by hand": the reader's own statement that they checked one
  acceptance criterion. ONE row per `(account_id, workspace_id, ticket_ident, criterion_key)` (unique index
  `criterion_confirmations_account_ws_ticket_key`): `criterion_key` is the criterion's FOLDED WORDS (shared
  `criterionConfirmationKey`) — never the ref, which renumbers between checks; a reworded criterion no longer
  matches (shows nothing), the same words coming back match again. `ref` + `criterion_text` are as confirmed
  (display only), `login` the local account's GitHub login then (NULL if unknown), `ticket_review_id` the check
  it was confirmed on (PROVENANCE ONLY, no FK: a pruned run leaves the statement), `confirmed_at`. Withdrawing
  DELETES the row; confirming twice keeps the first. ⚠ **NEVER A CHECK RESULT**: no "met" count, verdict, gate,
  auto-post, `all_met` or Slack/Reports figure reads it; nothing is written to the tracker or GitHub. Composite FK
  to `workspaces` (cascade). ONE reader/writer `db/criterion-confirmations.ts`. Erased and exported.
- **`workspaces.review_effort`** (migration `0222`) — the workspace's review effort (`AiEffort`; NULL = each
  reader's Settings → AI level; `REVIEW_EFFORT` still wins). ONE writer `setWorkspaceAutoReview`; ONE reader
  `db/workspace-effort.ts`. Never which agent runs.
- **`workspace_policy_choices`** (`0221`), **`repo_team_policies`** (`0220`) — ⚠ DORMANT since 2026-12-06: the per-repository team policy (`.ensemble/policy.json`
  read during sync) was replaced by the team config. Never read or written; kept, still erased.
- **`release_blocker_reports`** (migration `0217`) — ⚠ DORMANT since 2026-12-04 ("Explain what's blocking"
  was removed: nothing reads or writes it; kept, still erased). One row per `(account_id, workspace_id)`: the last
  "Explain what's blocking" report (`report_json`: headline, steps, repos, dropped), `input_hash` (sha256 of
  the prompt version + the input text; no clock), `model` / `provider` / `cost_usd` / `input_tokens` /
  `output_tokens`, `written_at`. Composite FK to `workspaces` (cascade). Erased and in
  `accountScopedTables()`.
- **`workspace_release_repos`** (migration `0199`) — one row per `(account_id, workspace_id, repo_id)`
  the reader ticked "Released from this workspace" (Settings → Releases; default: none). ONLY these are
  folded by the release check, tagged, ranged by the tag sync and offered as hotfix bases; no row = ignored
  entirely. `created_at`. `release_basis` (migration 0212, "Release from"): NULL = auto, `'tags'`, `'prs'` —
  read ONLY through shared `releaseBasisOf` (auto = merged pull requests while the repo has no version tag). ⚠ `start_tag_name` / `start_tag_sha` / `start_set_by_login` / `start_set_at` are
  DORMANT since 2026-11-15 (the reader's "Start from this tag" was removed: the check finds its own starting
  point) — never read or written, kept, never dropped. Composite FKs to `workspaces` and `repos`, both
  cascading; `deleteWorkspace` deletes the workspace's rows (a tick is that workspace's choice, never
  re-homed); `deleteRepo` deletes the repo's. Unticking deletes the row. ONE reader/writer
  `db/release-repos.ts`; every read is intersected with the
  workspace's CURRENT membership (home + External), so a row of a repo that left is inert.

All six carry `account_id`, composite FKs `(…, account_id)` with cascade, sit in `accountScopedTables()`
and are erased explicitly; `deleteRepo` deletes a repo's tags, ranges, release items and ticks. The three
release tables have ONE writer, `releases/create.ts` (Confirm): rows inserted in one `runTransaction`
(an item whose tag name an earlier release already holds is `onConflictDoNothing` — that press owns
it), then each state moved by compare-and-set from `pending` before its network call, never back. A
`stopped` Confirm writes NO row (the enum value stays unused for now); `comment_id` is not filled yet.

## `worktree_ledger` — which run a checkout on disk belongs to (CORE; migration `0146`)

One row per per-run checkout `addWorktree` made under `<cloneDir>/<owner__name>/.worktrees/`: the
owner (`kind`, `pr_id`, `ticket`, `run_id`), the creating process (`pid` + a per-boot `instance`
token), `pin_reason`, created / last-used / released / removed, and on close `remove_reason` +
`bytes_reclaimed`. MACHINE bookkeeping, not product data: `account_id` is NULLABLE, nothing joins it
into a product read, and no FK points at it. It is on `accountScopedTables()` and erased with the
account; it is NOT in the data export. Closed rows are deleted after 30 days (they feed Settings →
AI → Disk space's "freed" figure). Every write is best-effort and never fails a run. The sweep that
reads it and its rules: [BACKEND.md](BACKEND.md) § Worktree cleanup.

## `story_builds` + `story_build_repos` — "Implement story" (CORE; migration `0149`)

`story_builds`: ONE row per session (one sprint ticket, one click) — status (shared `StoryBuildStatus`), the
frozen inputs (`coverage_json`, `candidates_json`, and `seed_json`, NEVER on the wire nor exported), spend,
and the dormant plan/docs columns of the removed flow (below). ONE OPEN SESSION PER TICKET via the partial unique
`story_builds_one_open` (in the `.sql` only). `story_build_repos`: ONE row per repository — base (+ the PR it
stacks on), branch, build order, the patch and change report, the push. Composite FKs onto the
session and `repos (id, account_id)`; `deleteRepo` deletes a repository's rows and keeps the session. The
ONE wire mapper is `coding/story-build/persist.ts toStoryBuild`. [STORY-BUILD.md](STORY-BUILD.md).

**A WORKSPACE SESSION is the same row** (migration `0176`; [SANDBOX.md](SANDBOX.md) § Sessions):
`session_phase` (shared `SandboxSessionPhase`; NULL = a row of the old plan/build flow), and `status` is
DERIVED from it (`sandboxSessionStatus`), never written apart — so `story_builds_one_open` and the sprint
mark hold unchanged. `runtime`, `sandbox_ref` (the `limn.session` label; NULL once torn down), `agent_ref`
(sandbox-internal), `session_json` (the shown state: boot steps, notes, conversation, network log — no
secret, no patch), `build_cost_usd` (chat turns go to `plan_cost_usd`), `last_active_at`. Each mirrored
repository gets a `story_build_repos` row; after every build-mode turn its work is stored in `patch` (+
`patch_sha`, `stat_json`), exactly where the old build stored it, so the old diff and push routes work;
`sandbox_path` is where it sits in the sandbox. `seed_json` keeps the old v1 shape (Push reads the
story's title and URL from it).

**PLAN FIRST** (migration `0179`; [STORY-BUILD.md](STORY-BUILD.md) § Plan first): `story_builds.with_docs`
("Implement with docs"), `approved_plan_id` (the approved `story_build_plans.id`; NO FK, re-scoped by
`(build_id, account_id)`) and `approved_at`. `story_build_plans`: ONE row per plan REVISION — `revision`
(unique `(build_id, revision)`), `source` (opening · reply · message · repair), `plan_json` (the
HOST-VERIFIED shared `BuildPlanRevision` without revision/createdAt; evidence excerpts are the host's own
text), `raw_sha` (an identical resubmission makes no revision), `decisions_json` (`{ [contentionId]:
{ decision, fingerprint, at } }` — carried to the next revision only by id AND fingerprint) and
`replies_json` (the replies sent from it): the decision log. `story_build_prs`: ONE row per PLANNED pull
request, written at Approve in the same transaction as `approved_plan_id` — `pr_key` (unique `(build_id,
pr_key)`), `position`, `stack_index`, `branch`, criteria, depends-on, status (shared `StoryBuildPrStatus`),
and the HOST-computed patch (against the PR before it) / `tip_sha` / `tree_sha` (written after every build
turn from the verified bundle; never the sandbox's own diff; a pushed row is never rewritten), the build
report's `summary` and `checks_json` (`{status, checks}`, a self-report) and the push record (`pushed_*`,
`push_error`; Push checks the commit's tree against `tree_sha`). Both have unique `(id, account_id)` and named
composite FKs onto `story_builds (id, account_id)` (+ `repos` and `story_build_plans` for the PR rows),
cascade; both are in `accountScopedTables()`, erased before `story_build_repos`, and exported (the PR
patch cut like a repository's); `deleteRepo` deletes a repository's PR rows explicitly.

**PUSH AUTOMATICALLY + THE RENAME** (migration `0185`; [STORY-BUILD.md](STORY-BUILD.md) § Push automatically,
§ Push): `story_builds.auto_push` (the reader's opt-in, default 0 = off), `auto_push_claimed_at` (THE
CLAIM — compare-and-set `WHERE auto_push = 1 AND status = 'ready' AND … IS NULL` before any GitHub write;
NEVER cleared, so once per build) and `auto_push_error` (one sentence; NULL otherwise; the boot reconcile
writes it for a claim a restart cut off) — wire `autoPush` / `autoPushAt` / `autoPushError`, plus the
NEVER-stored `autoPushRunning` (the in-process flag). `story_build_repos.push_error_code` + `story_build_prs.push_error_code`: the code beside
`push_error` (`BRANCH_EXISTS` ⇒ the tab offers a new branch name), wire `pushErrorCode`; cleared with
`push_error` on a landed push.
Since 0186 the switch `auto_push` runs THE REVIEW LOOP (below); the old automatic push is retired, its
columns kept (the loop's start claim also stamps `auto_push_claimed_at`).

**HOW TO TEST AFTER A BUILD** (migration `0204`; [STORY-BUILD.md](STORY-BUILD.md) § How to test after a build):
`story_builds.how_to_test_key` (THE CLAIM: the sha-256 of the stored work the story chat's "How to test" was
asked for, compare-and-set; a failed ask puts the previous value back), `how_to_test_chat_id` (the `story_chats`
row holding the answer; NO FK, re-scoped by account on read) and `how_to_test_seen_at` (the reader opened or
dismissed the build tab's pointer; reset by a new ask) — wire `howToTest: {chatId, seen} | null`.

**HOTFIX BUILDS** (migration `0196`; [STORY-BUILD.md](STORY-BUILD.md) § Hotfix builds). `story_builds.hotfix`
(0/1, written at the claim). Per `story_build_repos` row: `hotfix_tag` (the latest release the RELEASE checkout
starts at; NULL on an ordinary build and on a read-only repository), `read_only` (no release yet: its change is
refused at extraction, it is never pushed), and THE MAIN FIX beside the row's own patch (the release fix):
`main_base_ref` / `main_base_sha` (the default branch at the start, pinned by `refs/pierre/story-build/<id>/main/<repoId>`,
which shares the repository's sweep key), `main_sandbox_path`, `main_patch` (+ `main_patch_sha`, `main_stat_json`,
`main_files_changed_json`, `main_commit_message`), `main_status` (NULL | ready | skipped | failed | pushed),
`main_error`, the PR 2 push record `main_pushed_*` + `main_push_error` / `main_push_error_code`, and
`hotfix_branch_json` (shared `StoryBuildHotfixBranch`: `hotfix/<tag>` made or found, moved past the release, the
open PRs already on it). The row's `status` is `ready` when either fix has a change, `pushed` once every fix with a
change has its PR. No new table: the erase and export cover the columns with their rows.
`port_report_json` (migration `0198`; shared `HotfixPortClaim`): THE PORT REPORT — the agent's word on the port to the
default branch (`same` / `adapted` / `not_needed`, a one-line reason, evidence paths), host-checked and clipped,
replaced after each build turn whose report file reads; NULL = no report (never inferred). Untrusted model text. The
contradiction flag and the files comparison are DERIVED on read (shared `hotfixPortOf`), never stored.

**THE REVIEW LOOP** (migration `0186`; [STORY-BUILD.md](STORY-BUILD.md) § The review loop). On
`story_builds`: `loop_rounds` (N, default 3, 1..6), `loop_state` (shared `StoryBuildLoopState`; NULL =
never ran), `loop_round`, `loop_pause` (`StoryBuildLoopPause`), `loop_error` (one sentence), `loop_resume`
(the step Continue returns to), `loop_claimed_at` (THE START CLAIM — compare-and-set `WHERE auto_push = 1
AND status = 'ready' AND loop_claimed_at IS NULL`; never cleared, once per build) and `loop_finished_at`.
Per TARGET (`story_build_repos` and `story_build_prs` alike): `loop_branch` (pushed, no PR yet),
`loop_pushed_sha`, `loop_pushed_tree`, `loop_pushed_at`, `loop_ended` (NULL | `pr_opened` |
`manual_push` | `stopped`); `status` stays `ready` until the PR opens. Five account-scoped tables, every one
with a named composite FK onto `story_builds (id, account_id)` (cascade), in `accountScopedTables()`, erased
before `story_builds` and exported; ids are BUILD-LOCAL (never a `claude_reviews` or `pull_requests` id):
- `story_build_loop_pushes` — ONE row per GitHub write (`step` `branch` round 0 · `fix` round k · `open`),
  INSERTED BEFORE THE WRITE: the unique `(build_id, round, step, target_kind, target_id, attempt)` is the
  claim. `parent_sha` / `expect_tree` let Continue ADOPT a write that landed before a restart; `attempt` grows
  only on a reader's Continue. Never retried automatically; an unanswered row is marked `INTERRUPTED` at boot.
- `story_build_reviews` — ONE row per code-review run (round, target, provider; unique on those): the
  `claude_reviews` columns (status, mode, summary, verdict, `follow_up`, `pair_consolidation`, cost and
  tokens), `pair_role` for a pair's halves. Composite FK onto `repos (id, account_id)` too; unique `(id,
  account_id)` is the parent key for the findings.
- `story_build_review_findings` — the run's findings (the `claude_review_findings` shape) plus `ref` (`F<n>`
  as shown to the agent), `merged_into` (a pair's duplicate), and the agent's `response` (shared
  `StoryBuildLoopResponse`), `response_text`, `response_round`. Composite FK onto `story_build_reviews (id,
  account_id)`.
- `story_build_story_checks` — ONE per round (unique `(build_id, round)`): status, provider/model, the
  `assessment`, `members`, the agent's `claims` and the reviewer's `claim_verdicts` (not applicable: accepted
  or rejected + why — build-scoped, never a shared criterion status).
- `story_build_ac_responses` — the agent's answer per criterion (`AC<n>` / `M<n>`) and round (unique
  `(build_id, round, ref)`); `not_reported` placeholders are written when REVIEW.md is.

## `story_builds.end_to_end` + `e2e_ticket_*` — Build end to end (CORE; migration `0189`)

`end_to_end` (bool, default 0): the reader started the build with "Build end to end" (implies
`auto_approve_plan` + `auto_push`). `e2e_ticket_claimed_at`: the CLAIM on its one ticket step (update +
comment), compare-and-set from NULL before the first Jira write, never retried. `e2e_ticket_json`: what it
did (shared `StoryBuildEndToEndTicket`: `at`, `updated[]`, `commented`, `skipped: 'not_jira'`, `error`).
Erased with the build row. [STORY-BUILD.md](STORY-BUILD.md) § Build end to end.

## `ai_fixes` — AI Fix runs (CORE)

ONE row per fix run (history kept; a re-run is a new row), account-scoped, in `accountScopedTables()` and
both delete paths. `push_when_done` (migration `0190`, bool, default 0): a MANUAL fix's "Push when done" tick
([CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) § Push when done). `pushed_commit_sha` (migration `0205`, text): the commit the
push left on the branch (the merge path: the fix on top of the merge); NULL while unpushed and on rows pushed
before `0205`. `pushed_automatically` (`0205`, bool, default 0): the push was not a press (Push when done, Push
automatically, the Dependencies policy). Both written ONLY by `markFixPushed`. **Since migration `0177` a run IS a workspace session** ([SANDBOX.md](SANDBOX.md) § AI Fix
sessions): `session_phase` (shared `SandboxSessionPhase`; NULL = a row of the removed shell-less fixer, read
as history), and `status` is DERIVED from it (shared `aiFixStatusForPhase`), never written apart. `sandbox_ref`
(NULL once torn down), `agent_ref`, `runtime`, `session_json` (boot steps, conversation, repositories, the
left-out edits, the PR facts Resume needs — no secret, no patch), `last_active_at`, `unattended` (an auto fix
or dependency automation's fix), `workspace_id` (the workspace that booted it; no FK). `prompt` holds the
frozen task text; `patch` is the PR repository's only; chat turns add to `plan_cost_usd`, build turns to
`cost_usd`. **Since `0178`, the MERGE item** ([SANDBOX.md](SANDBOX.md) § AI Fix sessions, "The merge"):
`merge_json` (JSON `FixMergeState`: base ref + tip, merge base, PR head, conflicted files, `status`
pending/valid/invalid/missing + `reason`, the checked merge and result shas, the resolution diff ≤ 1 MB;
NULL = no merge) and `merge_bundle` (the agent's commits as a base64 git bundle ≤ 4 MB, kept only while the
merge is VALID and unpushed; cleared on push, discard and a failed close). With a merge, `patch` is the fix
ON TOP of the merge. The plan columns (`plan`, `plan_transcript`, `plan_status`, …) and `checks` are history only.
**Since `0210`, `sibling_state_json`** (JSON `FixSiblingState[]`, `coding/ai-fix/sibling-stale.ts`): one entry
per open PR of the same ticket the fix read at its head — `{prId, number, repoId, headSha, overlayFixId,
overlayPatchHash, builtFixIds, at}` (`overlayFixId` = the sibling's built, unpushed AI Fix laid on that head, soft,
no FK; NULL = the head alone; `builtFixIds` = the sibling's built, unpushed fixes at that read). Written WITH EACH
STORED PATCH (`storeFixTurn`), never by a boot or a Resume alone; a sibling that failed to mirror keeps its earlier
entry; NULL = no sibling read (older rows, dependency fixes). STALENESS and "builds on an unpushed fix" are DERIVED
on read (`fixSiblingFacts`, against `pull_requests.head_sha` and the siblings' `ai_fixes` rows), never stored ([CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) § The fix start queue). `ai_fixes` is not in the data
export (unchanged); erasure deletes the rows as before.

The plan, docs and Accept columns (`plan_json`, `transcript_json`, `design_json`, `docs_*`, `accepted_*`,
the repository rows' `checks_*` and `worktree_path`) are DORMANT since the plan/build flow was removed
(2026-11-07, [STORY-BUILD.md](STORY-BUILD.md) § Rows from the old flow): only its old rows carry them, and
`coding/story-build/legacy.ts` settles and discards those rows.


### `ai_fixes.loop_*` and `ai_fix_loop_*` — AI Fix's own review loop (migration `0207`)

docs/CLAUDE-REVIEW.md § AI Fix → The review loop. On `ai_fixes`: `loop_state` (NULL never ran · `reviewing` ·
`fixing` · `done` · `stopped`), `loop_round` (1-based for the whole fix; a reader's follow-up starts a new run and
the numbers go on), `loop_first_round`, `loop_rounds` (N, read from Settings → AI → AI Fix when a run starts),
`loop_stop` (shared `AiFixLoopStop`), `loop_base_sha` (the PR base commit the rounds review against),
`loop_review_id` (the `claude_reviews` row the CLOSING review became at the PUSHED head; soft) and
`loop_finished_at`. While the loop works the row's `status` reads `running` (the ONE exception to "derived from
the phase", `fix.ts` `statusNow`).

Four tables keyed `(account_id, fix_id, round)`, the Build loop's shape (`story_build_reviews` …) — Build's own
tables are untouched: `ai_fix_loop_reviews` (one row per provider half: `head_sha` = the LOCAL commit reviewed,
`local_ref` under `refs/pierre/local/ai-fix-loop/<fixId>/r<k>`, `work_key` = the work it reviewed — the patch's
sha256 or `merge:<result sha>` — which the push compares before importing; `step` / `rounds` = the round's place in
ITS loop run and that run's N, fixed at the run's start, since a reader's follow-up runs are contiguous; unique
`(fix_id, round, provider)`),
`ai_fix_loop_findings` (the findings + the agent's `response` / `response_text` / `response_round`; FK to its run
`(review_id, account_id)` cascade), `ai_fix_loop_story_checks` (unique `(fix_id, round)`) and
`ai_fix_loop_ac_responses` (`fixed` · `not_applicable` · `cannot_meet` · `answered` · `pushed_back` ·
`not_reported`; unique `(fix_id, round, ref)`). ⚠ `fix_id` is SOFT (`ai_fixes` has no `(id, account_id)` unique):
every query is account-scoped; both PR-keyed delete paths prune them with the fix (`db/ai-fix-loop-prune.ts`,
BEFORE the `ai_fixes` delete); the erasure deletes them explicitly and `accountScopedTables()` lists them.

### `local_reviews` and `local_review_findings` — local branch reviews (migration `0209`)

docs/CLAUDE-REVIEW.md § Reviewing a local branch (`ensemble mcp` / `ensemble review`). CORE.
`local_reviews` is ONE ROW PER RUN: `repo_id`, `workspace_id` (the repository's HOME workspace when it ran),
`kind` (`review` · `story`), `status` (`running` · `succeeded` · `failed` · `cancelled`), `branch`, `base_ref` /
`base_sha` / `head_sha` (the reviewed commit — a snapshot of uncommitted changes when `uncommitted_changes`),
`local_ref` (`refs/pierre/local/local-review/<id>/head`, dropped when the run ends), `subjects` (JSON),
`provider_choice` / `effort_choice` (the reader's per-run choice, NULL = Settings), `reviewers` (JSON, one entry
per provider half: provider, model, effort, status, failure, `pairRole`, its follow-up record), `summary` /
`verdict` / `pair_consolidation` (the ONE consolidated review), the ticket (`ticket_key`, `ticket_ident`,
`ticket_title`, `ticket_url`, or `ticket_note`: why there is none), the story check (`story_status`,
`story_provider`, `story_model`, `story_failure`, `assessment`, `claims`, `claim_verdicts`), `answers` (JSON: the
answers the start carried, as used), `prior_review_id` (soft), `failure_reason`, the summed `cost_usd` /
`input_tokens` / `output_tokens`. Unique `(id, account_id)`; index `(account_id, repo_id, branch, id)`.
⚠ **ONE RUN IN FLIGHT per (account, repo, branch)** is the PARTIAL unique index `local_reviews_one_running …
WHERE status = 'running'`, in the `.sql` only (the start's insert IS the claim). A restart fails `running` rows.
`local_review_findings`: one row per finding of a run, `half` (0/1: which provider half raised it — the shared
loop core reads a half as run `id * 2 + half`, never stored), the finding columns of the loop tables,
`merged_into` (the pair), and the agent's LATER answer (`response` `fixed` · `answered` · `pushed_back`,
`response_text`, `response_review_id` = the run that carried it). FK `(local_review_id, account_id)` →
`local_reviews (id, account_id)` cascade. Both carry `account_id` (cascade from `accounts`), are erased explicitly
and listed in `accountScopedTables()`, and are in the account export (`localReviews`, `localReviewFindings`).
No `claude_reviews` / `ticket_reviews` row is ever written for a local review.
## `sandbox_allowed_hosts` — the sandbox's "Always allow" hosts (CORE; migration `0173`)

ONE row per host rule a reader allowed for every sandbox session of ONE workspace — a denied host's
"Always allow in this workspace" button, or Settings → Sandbox ([SANDBOX.md](SANDBOX.md) §
The allow-list). PRESENCE IS THE FACT; the rule is stored normalised (`validateReaderRule`), unique
`(account_id, workspace_id, rule)`. Per workspace, nothing inherited. The ONE reader/writer is
`db/sandbox-allowed-hosts.ts`; a session reads it once at start (`startEgress`) and adds to it on a
click. Composite FK onto `workspaces (id, account_id)`, cascade; erased and exported with the account.

## `sandbox_workspace_settings` — Settings → Sandbox (CORE; migrations `0174`, `0175`, `0208`)

ONE row per (account, workspace), unique `(account_id, workspace_id)` — the one upsert uses that EXACT
target. NO ROW = every default. Columns: `local_folder` (DORMANT since 2026-11-10: the reader's clones are
found through their Claude projects; never read or written, kept, exported),
`memory_projects_json` (NULL = the default, every related project found with memories; else a JSON array of
the ticked project folders), `user_claude_md` (default on), `user_skills` (default off), `start_dir` (DORMANT
likewise: the agent starts where the default rule says),
`global_proxy_env` (default off), `cpus` / `memory_gb` / `disk_gb` (NULL = Ensemble's default), `services_json`
(migration `0175`; NULL = no compose files; else JSON `[{repo, file, egress}]`, the files Ensemble may run for a
session, [SANDBOX.md](SANDBOX.md) § Services), `fix_all_repos` (migration `0208`, integer bool; NULL = ON, the
default: an AI Fix loads every workspace repository read only, at most 12; `0` = the narrow set; [SANDBOX.md](SANDBOX.md)
§ AI Fix sessions → Scope). Per workspace,
nothing inherited; PUT replaces the whole row. The ONE reader/writer is `db/sandbox-settings.ts`
([SANDBOX.md](SANDBOX.md) § The workspace mirror). Composite FK onto `workspaces (id, account_id)`,
cascade; erased and exported with the account.

## `claude_still_open_posts` — the still-open claim record (CORE; migration `0170`)

ONE row per GitHub write a posted Ensemble review makes about an earlier point it holds open
([CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) § Still-open points): `claim_key` `reply:<thread node>:<head>`
(one "Still open:" reply per thread per head), `reopen:<thread node>` (unresolve — ONCE per thread,
ever), `escalate:<thread node>` (a new thread continuing it — once, ever). The unique `(account_id,
claim_key)` IS the compare-and-set: inserted `ON CONFLICT DO NOTHING` BEFORE the write, then `posted`
(+ `comment_id`) / `failed` (+ `error`); never retried. `thread_id` is soft (the node id is the
identity); `review_id` / `head_sha` name the judging run. Composite FK onto `pull_requests (id,
account_id)`, cascade (no delete-path entry); erased with the account and on `accountScopedTables()`.

## Claude + Codex pairs (CORE; migration `0135`)

A pair is TWO ordinary `claude_reviews` rows ([CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) § Claude + Codex):
`pair_id` = the FIRST half's id on both, `pair_role` `'first'` \| `'second'`, `pair_dropped` (second
half only) = its findings dropped as repeats of the first's. NULL on every ordinary run. Read as
`ClaudeReview.pair` / `ClaudeReviewSummary.pair` (`{pairId, role, otherReviewId, dropped?}`; the other
half is found by `pair_id`, so it is null until the second half's row exists). A pair's ONE automatic
post is recorded on the second half's `auto_post`, the first's carrying `viaPairReviewId`.
`workspaces.auto_review_providers` (same migration): NULL = auto reviews on the default provider,
`'both'` = a pair (`resolveAutoReviewProviders`, `review/claude-review/pair.ts`; one writer,
`setWorkspaceAutoReview`).

THE AUTO VERDICT'S TWO RULES (migration `0145`; [CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) § Auto-posting →
THE TWO RULES), both OVERRIDES ONLY on `workspaces`, one writer (`setWorkspaceAutoReview`), one reader
(`readVerdictRulesForPr`): `pair_verdict_strictness` (NULL = `'strict'`, `'relaxed'`) and
`approve_leftovers` (NULL = `'nits_questions'`, `'nits'`, `'none'`). `claude_reviews.verdict_reason`
(same migration, JSON `ClaudeNotApproved {heldReason, text}`): a REPLIES PASS's not-approved reason,
written when the pass ends while the auto verdict is on; NULL on every full review (its reason rides
`auto_post.verdict.reasonText` — with `auto_post.reasonPosted` / `reasonOnly` when it went to GitHub —
or is computed on read).

THE PAIR'S ONE REVIEW (migration `0137`; [CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) § Claude + Codex → One
review): `claude_reviews.pair_consolidation` on the pair's FIRST row only, written ONCE when the pair
ends (`savePairConsolidation`, one transaction with the marks below) — `ClaudeReviewPairConsolidation
{how ('pass'|'code'|'single'), summary, verdict (code-computed), sourceOf (kept finding id → 'claude' |
'codex' | 'both'), mergedFrom (dropped id → kept id), failedHalf {provider, reason} | null, at}`. NULL
on every other row, on a running pair and on a pair from before the column (read as the code fold).
`claude_review_findings.merged_into` = the kept finding's id on a merged-away duplicate (a soft
reference within the pair, no FK, like `prior_finding_id`; only an UNPOSTED finding is ever marked).
`claude_review_findings.same_issue` (migration `0224`): SAME ISSUE — JSON keys (`thread:<id>`,
`finding:<earlier finding id>`) of the run's other items the reviewer named as the same defect, resolved
and checked by the server against the refs the run was shown (`review/claude-review/same-issue.ts`;
unknown refs dropped, ≤ 8). NULL = none named (every row before the column). A thread judgement keeps its
own in the `thread_assessments` JSON (`sameIssue`). No accountId of its own: the row is reached through its
run, as every finding column. docs/CLAUDE-REVIEW.md § Same issue.
⚠ Every read of a run's findings leaves a marked one out (`isMergedAway`): the run read, the history
count, the Open PRs fold, My Turn's card; the follow-up follows up the kept one instead.

`claude_reviews.kind` (migration `0136`): `'replies'` on a REPLIES PASS — a run that judged only
people's replies on Ensemble's own posted findings ([CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) § The replies
pass): no findings, its `follow_up` items shaped like a review's, its `verdict` the outcome the
replies point to, its `auto_post` the record of that outcome's ONE review. NULL = a full review. ⚠ A
pass is NOT a review: every "latest review" / "run at this head" reader filters `kind IS NULL`.

`claude_reviews.seen_at` (migration `0168`): when the reader first had the finished run on screen in
the PR's AI Review tab (every half of a Claude + Codex pair is stamped). NULL = not seen; it rides
`ClaudeReview.seenAt`. (It once drove My Turn's "New AI review" card, removed 2026-11-06.) One writer,
`db/claude-review-seen.ts` `markClaudeReviewSeen` (`POST /api/prs/:id/claude-review/seen`), which
stamps only a NULL row. The migration stamped every run that had already succeeded.

## `workspace_setting_events` — when a workspace setting changed (CORE; migration `0096`)

APPEND-ONLY history read by Chronology's "Over time" markers (docs/BOTTLENECKS.md § Over time). One
row per REAL change — `kind` (`WorkspaceSettingEventKind`: `auto_review` · `auto_fix` · `auto_post` ·
`flow_settings` · `dependency_auto_merge` · `dependency_automation` · `tracker`), a short plain-English `summary`, `occurred_at`.
Written by each setting's ONE writer after the stored value moved (`setWorkspaceAutoReview`,
`setWorkspaceFlowSettings`, `setDependencyAutoMerge`, the tracker PUT) — a Save that changes nothing
writes nothing. ⚠ **Never fatal**: the setting is already stored, so a failed insert is logged and
swallowed. ⚠ The context-injected writers (auto review's `AgentContext`, the tracker's
`TrackerContext`) write through `db/setting-event-write.ts`, which takes the caller's executor and
imports NO database client — an import-time DB open is how test rows once leaked into the dev DB.
Named composite FK onto `workspaces (id, account_id)`, cascade; in `accountScopedTables()`.

⚠ **`workspace_repos.created_at` is now the JOIN date**: `assignReposToWorkspace` restamps it on a
real MOVE (a re-assignment to the same workspace keeps it), so the "repo joined" marker dates a moved
repo by its arrival. Nothing else reads the column.

## `story_reports` — the story report's runs (CORE; migration `0097`)

⚠ **DORMANT since 2026-10-18** — the agentic story report was REMOVED (UI, routes, agent). Never read
or written; still in `accountScopedTables()` + erasure (and `verify:isolation` still pins its composite
FK); kept, never dropped. Its JSON columns are typed `unknown` (the shapes left `shared`). A run left
`running` at removal stays so — nothing sweeps it. What it held:

One row per agentic story-report run (Reports → Stories; docs/CLAUDE-REVIEW.md § Story report):
`window_choice` (`reporting` · `30` · `60` · `90`), the span (`from_at`/`to_at` + `range_json`),
`model` (Haiku 5.5), `status` (queued · running · succeeded · failed · cancelled), the code-computed
picks and whole-window figures AS THEY WERE at start (`picked_json`, `population_json`), the
server-validated report (`report_json`, set only on succeeded) and what validation removed
(`dropped_json`), an error code (never a stack), and the run's cost / tokens / turns. The LATEST row
per (account, workspace, window_choice) is what the card shows. `fingerprint` is the currency input
(the window choice + picked idents + each pick's latest ticket review id and PR states) — nothing
derived from now. Named composite FK onto `workspaces (id,
account_id)`, cascade (a report is regenerable); in `accountScopedTables()` and erased explicitly.

## `story_labels` — the story labels (CORE; migration `0099`)

One row per (account, story `ident`, `rubric_version`, `text_hash`): Haiku 5.5's answers to the FIXED
story rubric (`review/story-labels/prompt.ts`, shared `STORY_RUBRIC_VERSION`) — `criteria_json`
(`StoryCriterionLabel[]`, one entry per `extractCriteria` line, `n` 1-based and in order: `testable`
+ `reason` when not) and `story_json` (`StoryLevelLabels`: `dependencies` — kind, what, owner,
ticketKey — and `gaps` — type, text), plus the call's model, cost and tokens. Rubric 1 rows (yes/no
answers) keep their old JSON shape but are never read: every reader filters on `STORY_RUBRIC_VERSION`. Written ONLY by the local
label run (`review/story-labels/manager.ts`, insert `ON CONFLICT DO NOTHING` on the unique). ⚠ A row
is CURRENT only while its `rubric_version` is today's AND its `text_hash` equals today's hash of the
text the labeller would be sent (`db/story-label-input.ts` — title, clipped description, the
numbered criteria, and the provider's text rule). An edited ticket or a rubric bump simply stops
counting the old row; nothing deletes it. Code folds these answers (with the ticket's tracker links)
into the three story issues (shared `story-issues.ts`); the issues are never stored. No workspace column: the ident already names the site, and a story is one
fact per account. Every read predicates on `account_id` (`currentLabelRowsFor`); in
`accountScopedTables()` and erased explicitly.

## This Sprint — six tables (CORE; migration `0100`, `0107`)

- **`workspaces.sprint_checks`** — DORMANT since 2026-10-12 (the checks left with This sprint's chips): never read or written; kept rather than rebuilding the table.
- **`sprint_reads`** — one per (account, workspace): the demand gate (`viewed_at`), `next_read_at`,
  the last good `source_json` + `read_at`, `error_code`, `truncated`, and the `provider` + `api_root`
  (migration `0101`) it was read from — a workspace that moved tracker or site since is
  reset on the next view (no source, no read time, due now). Plus the SPRINT-SOURCE PROBE's answer
  (migration `0157`): `probe_checked_at` + `probe_source_json` (an `iteration` or dated `milestone`
  source, or NULL), written by the tracker worker for a GitHub Issues workspace with no read yet (it
  may create the row with `viewed_at` = epoch 0), read only by `hasSprintSource` while `read_at` is
  NULL. docs/TRACKERS.md § The sprint-source probe.
- **`sprint_tickets`** — one per (account, workspace, `ident`): the sprint list's tickets, PR or not
  (they cannot live in `tracker_tickets`, keyed on a PR). Story text, status, assignee, project /
  epic / components, `sprint_name`, `in_sprint` (false once a read stops returning it),
  `first_seen_at` (insert-only), `next_check_at` (dormant since the write-back left),
  `repos_saved_at` (migration `0104`: the reader saved this ticket's repos — even an empty set;
  NULL = never, so the confident suggestions are the default; the read's upsert never sets it). Pruned
  90 days after `last_seen_at`, with its accepted repos.
- **`sprint_ref_tickets`** (migration `0106`; text + `depth` migration `0107`) — one per
  (account, workspace, `ident`): a ticket outside the sprint that the sprint NAMES (depth 1) or a GHOST
  CHAIN reaches (depth 2–3): key, title, status, description, criteria, type, assignee, links
  (`blocked_by_json`) and `depth`, written ONLY by the sprint read's batched lookups
  (`tracker/sprint/ref-status.ts`) and REPLACED by each finished full lookup; `knownTicketsFor`'s last
  source. Workspace via the named composite
  FK (cascade); in `accountScopedTables()` + erasure; `verify:isolation` checks `knownTicketsFor` reads.
- **`sprint_ticket_repos`** — ⚠ **DORMANT since 2026-10-18** ("Check against code" and its repo picker
  were removed with the sprint drawer; nothing reads or writes it — only `deleteRepo`, the sprint
  read's prune and erasure still DELETE its rows; kept, never dropped). It held the repos the reader
  ACCEPTED for a ticket, unique (account, workspace, ident, repo), with NAMED composite FKs onto
  `repos(id, account_id)` and `workspaces(id, account_id)` (still pinned by `verify:isolation`).
  `sprint_tickets.repos_saved_at` is dormant with it.
- **`sprint_assessments`** — ⚠ **DORMANT since 2026-10-18** (same removal; never read or written,
  still in `accountScopedTables()` + erasure; kept, never dropped). One row per "Check against code"
  run: status/phase/mode, the validated body (format 6), `fingerprint`, `repos_json`, cost. A run left
  `running` when the feature was removed stays so — nothing sweeps it any more.
- **`sprint_briefs`** (migration `0107`) — one per (account, workspace, `ident`): the Haiku BRIEF
  of a sprint ticket or ghost — `summary`, `one_liner` (≤ 90, the card face; migration `0123`,
  NULL on pre-v5 rows), `criteria_json` (`[{n, text}]`), `criteria_derived`,
  `references_json` (rubric-4 relations, verified quotes), model, cost — CURRENT while `text_hash` and
  `brief_version` match today's (`db/sprint-briefs.ts`). Written only by `review/sprint-briefs/`;
  replaced by each new brief.
- **`sprint_themes`** (migration `0108`) — ONE per (account, workspace): the sprint-wide Haiku
  THEMES — `themes_json` (`[{name}]`, 3–8) and `assignments_json` (`[{ident, theme}]`, every sprint
  ticket once), model, cost — CURRENT while `input_hash` (sprint keys + brief summaries) and
  `theme_version` match today's (`db/sprint-themes.ts`). Written only by `review/sprint-themes/`;
  replaced by each pass.
- **`sprint_code_judgements`** (migration `0132`) — one per (account, workspace, `ident`): the cheap
  "will this not-started ticket need code?" answer — `needs_code`, `reason` (≤ 120, no numerals, or
  NULL), model, provider, the row's share of the call's cost — CURRENT while `text_hash` (title, type,
  clipped description, criteria) and `judge_version` match today's (`db/sprint-code-judgements.ts`).
  Written only by `review/sprint-code/`; read by the sprint graph fold. Named composite FK
  `sprint_code_judgements_workspace_account_fk`; in `accountScopedTables()`, the erasure and the export.
- **`sprint_story`** (migration `0109`) — ⚠ DORMANT since migration `0120`: the retired
  Haiku sprint STORY (`story_json` `{headline, focus, storylines}`). Nothing writes or reads it; the rows
  stay and are still erased. `sprint_reads.story_attempt_*` is dormant with it.
- **`sprint_paths`** (migration `0120`) — ONE per (account, workspace): the SPRINT BUILDER's last
  stored answer — `paths_json` (`{paths: [{title, tickets, advice, risk}], callouts: [{title, tickets}]}`,
  ticket KEYS only; idents are resolved on read), `input_hash` + `paths_version` (CURRENT while both match
  today's, `db/sprint-paths.ts`), model, cost, `written_at` — plus the last ATTEMPT (`attempt_at / _hash /
  _error`, the backoff) and today's run count (`runs_day` + `runs_today`, the `SPRINT_PATHS_DAILY_CAP`).
  Every column but the keys and counters is nullable: an attempt or a counted run may come before any
  paths. Written only by `review/sprint-paths/` (+ `noteSprintPathsRun` / `recordSprintPathsAttempt`);
  ⚠ every `onConflictDoUpdate` targets exactly `[accountId, workspaceId]`. Same account FK, composite
  workspace FK, `accountScopedTables()`, erasure and `verify:isolation` as above.
- **`story_docs_alignments`** (migration `0121`) — "Check against docs" on a story: ONE ROW PER RUN
  (a click), keyed for reads by (account, workspace, ident). The run's input hashes (story, criteria, built
  library, version), the criteria it checked, the Haiku shortlist and — on success only — the GROUNDED result
  (`StoryDocsAlignmentResult`). No unique index. Same account FK, composite workspace FK (ON DELETE cascade —
  ⚠ NOT re-homed by `deleteWorkspace`: its links name that workspace's library), `accountScopedTables()`,
  erasure and `verify:isolation`. Written only by `review/story-docs/` (docs/REFERENCE-DOCS.md).
- **`reference_doc_wiki_pages`** (migration `0140`) — one row per page of a WIKI document (Confluence):
  version, last edit, converted-markdown hash, last fetch, last error. Unique `(doc_id, page_id)` (every
  upsert targets exactly it); named composite FK `(doc_id, account_id)` → `reference_docs (id,
  account_id)` ON DELETE cascade. ⚠ Written ONLY by `reference-docs/wiki/pages.ts` `commitWikiPages`,
  after a successful build (a failed or skipped refresh never advances a version). `accountScopedTables()`,
  erasure, export, `verify:isolation`.
- **`reference_doc_figure_descriptions`** (migration `0143`) — the AI image-description CACHE: one row per
  (account, image sha256) — `description` (one line, or `DECORATIVE`), `provider`, `model`, `cost_usd`.
  Unique `(account_id, image_hash)`, the upsert target. Read only for hashes the document itself holds
  (`reference-docs/figure-cache.ts`). In `accountScopedTables()`, erased, exported, checked by
  `verify:isolation`. Also new: `reference_docs.figures_json` (`ReferenceDocFigures`, the latest build's
  figures line) (docs/REFERENCE-DOCS.md § Figures).
- **`reference_doc_chunks`** (migration `0152`) — a built document's section text as passages of ≤ 220 words
  (prefix + text, section path, nearest anchor, ordinal, the `built_at` they were cut from), DERIVED from the
  files and rewritten whole by every build (`reference-docs/chunks.ts`). Named composite FKs onto
  `reference_docs (id, account_id)` and `workspaces (id, account_id)`, cascade. ⚠ Its FTS5 index
  `reference_doc_chunks_fts` and three triggers are in the `.sql` only. `accountScopedTables()`, erasure,
  `verify:isolation`; not exported (derived). Read only through `reference-docs/retrieve.ts`.
- **`reference_doc_repo_offers`** (migration `0155`) — a docs folder found in a workspace's repository and
  the reader's answer: `path`, `doc_count`, `word_estimate` (from the tree's sizes), `page_count`,
  `too_large`, `state` (`offered` · `declined` — "Not now": the workspace's card hides for
  `DOCS_OFFER_SNOOZE_DAYS` from the latest `decided_at`, then offers it again · `added`, with the queued
  `doc_id`, or found already in the library; kept after that document is removed), `detected_at`,
  `decided_at`. Unique `(account_id,
  workspace_id, repo_id, path)`; named composite FKs onto `workspaces` and `repos`, cascade. ⚠ The scan
  (`reference-docs/repo-offers.ts`) updates counts and NEVER `state` (save an open folder now in the
  library → `added`); only the reader's Add / Not now move it (`repo-offers-store.ts`, the Add CLAIMED by compare-and-set). `accountScopedTables()`, erasure,
  export, `verify:isolation`; `deleteRepo` clears it. Plus `repos.docs_offer_scanned_at` (when the
  repository's tree was last SUCCESSFULLY looked at; NULL = never), and (migration `0158`)
  `repos.docs_offer_failed_at` + `repos.docs_offer_failure` (the last failed look: when, and `no_access` /
  `empty` / `not_found` / `unavailable`; set and cleared together, cleared by the next success; a 24-hour
  back-off; never read by the PR sync). docs/REFERENCE-DOCS.md § Docs offered from your repositories, § A
  repository whose files can't be read.
- **`workspace_wiki_credentials`** (migration `0140`) — a SEALED wiki token per (account, workspace,
  provider), plus site + email; never returned (`hasToken`). Composite workspace FK, cascade. Read only
  through `reference-docs/wiki/credentials.ts` `resolveWikiCredential` (own token on the same host, else the
  Jira credential on the same host). `accountScopedTables()`, erasure, export without the token,
  `verify:isolation`. Also new on core rows: `reference_docs.wiki_json` / `.summary_cache_json` and
  `workspaces.docs_used_at` (docs/REFERENCE-DOCS.md § Wiki sources).
- **`sprint_view_snapshots`** (migration `0112`) — ONE per (account, workspace): "Since you last
  looked" on This Sprint — `current_json` / `current_at` (the latest view's snapshot: ident → stage, merged
  PR ids on sprint tickets) and `baseline_json` / `baseline_at` (the previous visit's last view). Every GET
  `/api/sprint-graph` refreshes current; it rolls current into baseline first only when `current_at` is
  older than `SPRINT_VISIT_GAP_MS` (30 min). Written and read only by `db/sprint-signals.ts`.
All nine carry `account_id` (cascade) and a composite FK onto `workspaces(id, account_id)`; all are
in `accountScopedTables()`, erased explicitly, and checked by `verify:isolation`. `tracker_writes` (the
write-back log) is DROPPED by migration `0107`.

`tracker_tickets.issue_created_at` / `issue_resolved_at` (migration `0098`): the ticket's own
created / resolved instants. ⚠ The table is ONE ROW PER (account, PR, key), so several rows can carry a
ticket's date; the story label run takes the freshest-READ non-null one (`createdDatesFor`). NULL = not read
since 0098, or the tracker said none — never "created at epoch". Not story text: never moves
`changed_at`.

Sqlite `0103` (status sections + blockers; no new table):

- **`tracker_tickets.blocked_by_json` / `sprint_tickets.blocked_by_json`** — the ticket's BLOCKING tracker
  links (`TicketLinkBlocker[]`: key, title, status, category, relation, url; ≤ 20), read in the same
  issue read. NULL = not read (GitHub Issues, an old row) — never "no blockers"; `[]` = the tracker said
  none. Done links are stored too (shown resolved, never raised). Not story text: never moves
  `changed_at`. Read through `parseTicketLinkBlockers` (tolerant) via `db/story-issue-input.ts`.
- **`tracker_tickets.status_id` / `sprint_tickets.status_id`** — the tracker's status id, so a board's
  column order (status ids) maps onto the tickets' status names.
- **`sprint_reads.status_order_json`** — the AUTOMATIC status order (`SprintStatusAutoOrder`: Jira board
  columns, Linear workflow states, or GitHub's Open → Closed), written by the sprint read; a failed read
  leaves the previous value. NULL → statuses by category, then name.
- **`workspaces.sprint_statuses`** — the per-workspace OVERRIDE (`SprintStatusSettings` =
  `{buckets: SprintBucket[] | null, mergedColumn: boolean}`; a bucket is `{id, name, meaning, statuses}`,
  meaning one of not_started / in_progress / in_review / done, non-decreasing; NULL = the default,
  automatic buckets with the merged column on), the ONE reader/writer `db/sprint-status-settings.ts`.
  Names match case-insensitively; placement beats category; a status no bucket names joins the first
  bucket of its automatic stage (else the nearest). Stored values of the RETIRED `{sections}` and
  `{order, deliveredFrom}` shapes are converted on read into four buckets (no migration). Contract:
  [TRACKERS.md](TRACKERS.md) § The status order and buckets.

## Dormant tables

DORMANT = never read or written, still declared in a schema module (core or platform), still
erased with the account and pruned by retention where they were, pinned by the isolation tests.
**Never drop them** — a drop is a migration every existing install must run, for no gain.

**Removed 2026-10-22 with the hosted mode, billing and the cloud benchmark collection** (no
migration):

| Table / column | Was |
|---|---|
| `accounts.access_token_enc` | the sealed per-user GitHub token of a signed-in hosted account |
| `accounts.last_active_at` | the hosted mode's activity stamp that gated scheduled sync for idle accounts |
| `accounts.plan`, `accounts.stripe_customer_id` | Stripe billing (`free`/`pro`, set by the Stripe webhook) |
| `accounts.ai_credit_allowance` | the monthly AI-credit allowance of the metered hosted plan (`db/credits.ts`, deleted) |
| `accounts.benchmark_opt_in` | consent to contribute to the cross-org benchmark |

`ai_usage` stays LIVE: `recordAiUsage` still records every model call's spend; only the credit
meter that read it is gone. Since `0127` each row names its `provider` (`'claude'` unless told
otherwise) and may carry a `share_pct`; the spend budget sums ONE provider's rows. Reports → AI usage
(`db/ai-usage-report.ts`) reads it back by feature, PR, story and week; a row with no `pr_id` and no
`repo_id` is machine-wide (counted in every workspace). The Postgres schema and its migrations were deleted outright
([MIGRATIONS.md](MIGRATIONS.md)).

**Removed 2026-10-18 and 2026-10-22: the one-shot Haiku features and the Reports chat** (platform
tables):

| Table | Was |
|---|---|
| `repo_digests` | the per-repo activity digest |
| `human_theme_reports` | the Feed "Discussion themes" |
| `comment_assessments` | the single-thread validity check |
| `addressed_checks` | the "was this addressed" check |
| `ai_pr_analyses` | the AI PR summary (and the older CI analysis) |
| `preset_reports` | the Insights preset prompts |
| `pinned_prompts` | the Reports chat's pinned prompts (DORMANT since 2026-10-22) |
| `sprint_chat_history` | the Reports chat's stored answers, "Ask about this period" (DORMANT since 2026-10-22) |

**Removed 2026-10-30: the blast-radius impact note** — `pr_comment_annotations` (its last live kind,
`impact`; the comment kinds `validity` / `addressed` / `simplify` went 2026-10-18) is now a DORMANT
table, still pruned and erased ([BLAST-RADIUS.md](BLAST-RADIUS.md) § The impact note (removed)).

DORMANT **rows** inside live tables: `pro_synthesis` kinds `brief` / `rollup` and, since 2026-10-22, `person` / `person_report`
(the 1:1 prep and People report narrations; their scope keys carry a `u:`/`pw:` tail no live kind
mints, so no live read can reach them).

Since 2026-10-22 the People report and 1:1 prep are gone with no table of their own to retire: core
`db/person-period.ts` stays wired behind the now caller-less `ProHostQueries.getPersonPeriod`, and core `db/automation-output.ts` (the `/api/bot-authoring`
fold) was deleted outright — it read only live tables.

## The automation vocabulary — `AUTOMATION_VENDORS`, `ReviewerRole`, `AutomatedReviewerKind`

Three vocabularies describe an automated actor, and they are **orthogonal axes, not one enum**:

| Axis | Type | Question | Provenance column |
|---|---|---|---|
| Judgement | `automated: boolean` + `ReviewerRole` | is it automation, and **what does it DO** | `source` |
| Identity | `AutomatedReviewerKind` (+ `label`) | **WHO** is it — the vendor brand | `identitySource` |
| Price | `monthlyCents` + `costModel` | what does it cost | (no provenance; one writer) |

All three live in ONE `workspace_reviewers` row — see **`workspaceReviewers`** above. Judgement and identity are edited
on Bots Monitoring → Classification; price through the separate `PUT …/cost`.

### `ReviewerRole` has SIX members, and EXACTLY ONE is the reviewer cohort

```
'review' | 'quality_check' | 'dependency' | 'code_agent' | 'release' | 'housekeeping'
```

What an automation DOES, chosen per workspace from a picker, mapping **1:1** onto an
`ActorLane` via `REVIEWER_ROLE_LANE` (see [PERIOD-REPORTING.md](PERIOD-REPORTING.md) § lanes).
The column is NOT NULL, default `'review'`.

⚠ **Every cohort test is `=== 'review'`, never `!== 'quality_check'`.** Those two spellings were
the same answer while there were exactly two roles, and became **silently wrong** at six: the
old spelling re-admits `dependency` / `code_agent` / `release` / `housekeeping` into the ROI,
behaviour, dedup and benchmark sets. Fixed at four sites — `narrowAutomatedIds`,
`getBotAnalytics`'s `isQualityCheck` (since removed with the section), `getBotOverlap`,
`bucketReviewers`. **`grep -n "quality_check'"` before adding a fifth.** The frontend bucket
`qualityChecks` (Settings → Bots) holds EVERY non-reviewer role — the name is historical. (The wire
field `BotAnalyticsResponse.qualityChecks` was REMOVED 2026-11-20: every Bots Monitoring read,
and the ML scoring worker, now takes the `'review'` set and measures nothing else.)

⚠ **The STORED role beats the login seed on read.** Widening a vocabulary in code therefore
does NOTHING for an actor already classified. Migration **`0053`** re-derives `role` for every
row whose `source <> 'manual'`, and a future vocabulary addition needs the same treatment.

### `AUTOMATION_VENDORS` is the ONE table the five per-family login sets are DERIVED from

`packages/shared/src/types.ts`:

```ts
export const AUTOMATION_VENDORS: Record<string, { kind: AutomatedReviewerKind; role: ReviewerRole }>
```

**One row per login, carrying BOTH facts.** `REVIEW_BOTS` owns the AI-reviewer family; this
owns every other kind of automation that touches a PR. It is ONE table rather than five login
sets plus a parallel login→kind map, because **a login has exactly one identity and one default
role, and those are facts about the same key**. Two tables keyed by login is precisely the "a
fact lives at ONE grain" trap this codebase has paid for before: the second one drifts and
nothing detects it.

Consequences worth stating:

- **The five families are disjoint BY CONSTRUCTION** — there is no predicate order to get
  wrong. `roleForBotLogin(login)` has exactly one answer per login (the vocabularies are
  asserted pairwise disjoint), which is why `db/actor-lanes.ts` makes ONE call instead of five
  ordered predicates.
- `role` is the **DEFAULT** role for the login; a human's choice always wins.
- `kind` is the vendor **identity**, orthogonal to role. A login may legitimately appear in
  `REVIEW_BOTS` too when the same brand does both jobs — and where it does, **the two tables
  MUST agree on the kind**; `bot-detection.test.ts` asserts that rather than leaving it to a
  reader.
- It is **hand-mirrored in `sync/bot-detection.ts`** (the backend cannot import shared at
  runtime — see [PERIOD-REPORTING.md](PERIOD-REPORTING.md) § three spellings). The **drift test
  compares it key-by-key AND value-by-value** — a key-only comparison would pass while a
  vendor's role silently changed.

⚠ **Why the `kind` column exists at all.** Before it, every automation that was not an AI
reviewer resolved to `kind: 'in_house'` via the classifier's githubType fallback — the bucket
literally labelled **"In-house AI"**. On the dev corpus that bucket held sonarqubecloud,
dependabot[bot], github-actions[bot], gitguardian, socket-security, google-cla and jit-ci:
**25 of 37 such rows**. Every one rendered as "In-house AI" with the same grey chip, so a user
could not tell their SonarQube from their CLA bot on the screen that exists to classify them.

Classifier step **1b** brands them. Migration **`0054`** re-derives `kind` for rows with
`identity_source <> 'manual'` and `kind IN ('in_house','vendor')`, **nulling the cached `label`**
so the brand name shows.

⚠ **`ReviewBotKind` must NEVER absorb the other families.** It is the AI-reviewer cohort: it
drives the review-bot badge and the peer-benchmark's vendor cells.

### Prefixes, the security vendors, and the marker-only kinds

- **`AUTOMATION_VENDOR_PREFIXES` — one vendor under MANY logins.** Semgrep's App installs per org
  as `semgrep-code-<org>` / `semgrepcode-<org>`, so an exact table misses every org. Prefixes are
  matched on the normalised login AFTER the exact table, through ONE lookup, `automationVendorFor`;
  `automationVendorKind`, `roleForAutomationLogin` and the backend's `roleForBotLogin` all delegate
  to it. ⚠ **The five derived login SETS stay exact-only**: they feed SQL `IN (…)` predicates, which
  cannot hold a prefix, so SQL reaches the prefixes through `automationVendorPrefixes()` and a
  `LIKE`. Mirrored in `sync/bot-detection.ts`, and the drift test covers the prefixes too.
- **Six logins joined for the dependency + security work**: `snyk-io` (the Snyk App; `snyk-bot` is
  the legacy User), `aikido-autofix` and `mend-for-github-com` → `dependency`; `endor-labs-pro` →
  `quality_check`; `step-security-bot` and `orbisai0security` → `code_agent`. Seven kinds came with
  them: `endor`, `aikido`, `mend`, `frogbot`, `checkmarx`, `step_security`, `orbisai`. None joins
  `ReviewBotKind` or `REVIEW_BOT_KINDS`. Migration `0067` re-derives role and kind for rows already
  stored under these logins — the `0053`/`0054` treatment, with the same three conditions.
- **Marker-only kinds: `frogbot` and `checkmarx`.** They have no login row: Frogbot and Checkmarx
  open PRs through `github-actions` or a person's token, and are recognised only from the PR's
  branch, title, body or label (`pull_requests.dependency_vendor`). So each has an explicit
  `KIND_ROLE_ENTRIES` row (`dependency`). Without it `roleForVendorKind` returns null, which means
  "legal in every role", and both vendors would appear in every role's picker.
- **The per-workspace kind map now has a NON-review seed.** `classificationKindForUser` also names
  the users whose login is EXACTLY an `AUTOMATION_VENDORS` login (renovate, snyk-io, imgbot…), so a
  Pending byline says "Renovate", not "Bot". The REVIEW_BOTS seed still wins, a STORED kind beats
  the new seed (only a NULL stored kind takes it), and a manual "human" removes the actor from
  both. ⚠ **Exact logins only, never a prefix**: the map is also the bot drill-downs' "is this id
  classified here" gate, which then resolves the login, and a `semgrep-code-<org>` login names
  another organisation.
  The automation SET that goes with it (`hiddenBotUserIds`, widened with `github_type = 'Bot'` and
  the vendor logins) is in [BACKEND.md](BACKEND.md) § The Dependencies tab.

## `REVIEW_BOT_KINDS` is an ALLOW-list

`REVIEW_BOT_KINDS` (shared `types.ts`) is the set of kinds that count as AI REVIEWERS — the
review-bot badge, `role: 'review'` seeding (`db/dependency-cards.ts`) and the peer benchmark's
vendor vocabulary. It is an ALLOW-list on purpose: the old deny-list
(`kind !== 'in_house' && kind !== 'pierre' && kind !== 'vendor'`) was correct only while
`ReviewBotKind` was the entire branded universe, and the moment `AutomatedReviewerKind` grew
quality-gate / dependency / code-agent / release / housekeeping brands every one of them would have
passed it. **A new kind is excluded until someone deliberately adds it here.** (Its sharpest
consumer, `getBenchmarkContributions` — whose rows LEFT the account for the cross-org cohort — was
removed with the cloud benchmark collection on 2026-10-22.)

## `vendorKindsForRole` always includes the STORED kind

```ts
vendorKindsForRole(role: ReviewerRole, current?: AutomatedReviewerKind | null): AutomatedReviewerKind[]
```

The Bots card asks for the **ROLE first**, then offers only that family's vendors plus the
generic escape hatches (In-house/custom, Other vendor). `roleForVendorKind` returns `null` for a
kind legal in every role, and **a kind with no entry is treated as `null` — permissive**,
because hiding a stored value from its own picker is how a user's saved vendor silently changes
on the next save.

⚠ **The `current` argument is NOT a convenience.** A `<select>` whose `value` is absent from its
options renders the **FIRST option** instead — so the card would *show* a vendor the row does
not hold, and the next save would *write* that wrong vendor. Role and identity are independently
owned halves (`source` vs `identitySource`), so a row legitimately carries a vendor from another
family: someone marks CodeRabbit a quality check without renaming it. The stored value has to
stay selectable.

⚠ **The role write sits behind an explicit "Apply role" BUTTON, not the select's `change`
event.** That write stamps `source: 'manual'`, which stops the classifier ever re-deriving the
row — and a `change` event is not a deliberate act: a scroll wheel, an arrow key, or the browser
restoring form state on reload all fire one. It happened during development and silently
re-roled a live row.

## `onConflictDoUpdate` inventory — the conflict target of every writer, per table

⚠ **When a unique index CHANGES, every `onConflictDoUpdate` on that table must change with it.**
A stale target **type-checks perfectly** and raises *"ON CONFLICT clause does not match any
PRIMARY KEY or UNIQUE constraint"* at **RUNTIME**, and **only when a row is actually written** — so an insert-only test never reaches the branch. The bot writers took this
hit twice in a row (`0042` re-keyed to three columns, `0045` re-keyed the three columns again).

**Before adding a writer: `grep -n onConflictDo` over `apps/backend/src` (core AND `platform/`)
and check every hit against its table's declared unique.**

| Table | Conflict target | Writers |
|---|---|---|
| `workspace_reviewers` | `[accountId, workspaceId, authorUserId]` (`workspace_reviewers_account_workspace_author`) | `sync/reviewer-classify.ts` `persist` + `persistHumanJudgement`; every `queries.ts` bot writer (manual classification ~9605); `deleteWorkspace`'s reviewer re-home (`onConflictDoNothing`, ~626) |
| `workspace_repos` | `[accountId, repoId]` — **the unique that makes an assignment a MOVE** | `assignReposToWorkspace` (~716), `upsertRepo`'s in-transaction membership insert, `ensureRepoMemberships` (both `onConflictDoNothing`) |
| `workspaces` | the `workspaces` uniques (incl. the **partial** one-`isDefault`-per-account index that lives in the `.sql` migrations — drizzle index predicates are inert metadata) | `ensureDefaultWorkspace` (`onConflictDoNothing`) |
| `repos` | `[accountId, githubNodeId]` | `upsertRepo` |
| `pull_requests` / `events` / children | `(accountId, githubNodeId)` · `(accountId, dedupeKey)` · child `(prId, githubNodeId)` | `sync/upsert.ts` (the whole PR subtree) |
| `review_request_events` | `[prId, githubNodeId]` — **`onConflictDoNothing`** (events are immutable), **`onConflictDoUpdate` of `requesterUserId` ALONE** when the `actor` selection arrived | `sync/upsert.ts` `persistReviewRequestHistory` (persistPr + the backfill) |
| `review_comments` / `pr_comments` / `reviews` | `[prId, githubNodeId]` | `sync/upsert.ts` + the post-write local stamps in `queries.ts` (~7897 / ~7931 / ~7979) |
| `commit_files` | `sha` (immutable content — a single-column target) | `sync/commit-files.ts` |
| `pr_views` | `prId` | `markPrViewed` (~5416), the bulk mark-all (~5447) |
| `auto_merge_requests` | `[accountId, prId]` — current state, not a log; re-arm OVERWRITES, disarm DELETEs | `armAutoMerge` (~14009) |
| `auto_merge_policy_skips` | `[accountId, prId]` (`amps_account_pr`) — **`onConflictDoNothing`** | `recordPolicySkip` (merge/dependency-policy.ts) |
| `dependency_automation_actions` | `[accountId, prId, headSha, action]` (`daa_account_pr_head_action`) — **`onConflictDoUpdate … setWhere state = 'skipped'`** (the claim takes over a teammate skip only; `arm_merge`: any non-running row), `onConflictDoUpdate` (a skip, refreshed only when the holder changes), `onConflictDoNothing` (`merge_landed`) | `claimAction`, `recordTeammateSkip`, `recordDependencyMergeLanded` (merge/dependency-automation.ts) |
| `ml_comment_labels` | `(account_id, target_kind, target_id)` (`mcl_account_target`) | `db/ml-labels.ts` (the enrichment worker's ONLY writer) |
| `pr_mentions` | `(account_id, pr_id)` (`prm_account_pr`), `onConflictDoUpdate` (restamps `login`, `repo_id`, `mentioned_at`, `mentioned_by_user_id`) | `db/pr-mentions.ts` `syncAccountMentions` (the mention scanner's ONLY writer) |
| `workspace_trackers` | `[accountId, workspaceId]` (`workspace_trackers_account_workspace`) | `tracker/settings.ts` `writeWorkspaceTracker` (the ONLY writer; seeds every column from the stored row, never deletes) + the boot-time move (`tracker/legacy-import.ts`, raw `ON CONFLICT DO NOTHING`) |
| `tracker_tickets` | `[accountId, prId, issueKey]` (`tracker_tickets_account_pr_key`) | `tracker/store.ts` `upsertTicketRow` (the worker's ONLY write; owns `changed_at`) + the boot-time move |
| `tracker_ticket_comments` | `[accountId, provider, apiRoot, issueKey, commentId]` (`tracker_ticket_comments_ticket_comment`) | `tracker/comments.ts` `writeTicketComments` (the worker, once per ticket per read) |
| `pro_jira_ac_fields` | `[accountId, workspaceId, apiRoot, issueTypeId]` (`pro_jira_ac_fields_account_ws_site_type`) | `tracker/store.ts` `writeAcFieldSetting` |
| `ticket_review_pr_cards` | `[accountId, prId, headSha]` (`trpc_account_pr_head_ux`), `onConflictDoUpdate` (replaces `card`, `source`, `model`, `cost_usd`, `created_at`) | `review/ticket-review/cards.ts` `saveCards` (the ONLY writer: pre-pass + story-check cards) |
| `worktree_ledger` | `[path]` (`worktree_ledger_path`), `onConflictDoUpdate` (overwrites the whole row and reopens it: a recycled pid reached the same per-run path) | `review/worktree-ledger.ts` `recordWorktreeCreated` (the ONLY insert; `recordWorktreeReleased` and the sweep's `closeRow` only UPDATE) |
| `accounts` | the account uniques | `auth/account.ts` (`ensureLocalAccount`) |
| `repos` head/trunk columns | `[accountId, githubNodeId]` / `branch_commits` composite | `sync/branch-status.ts`, `sync/sync-repo.ts` |
| `repo_tag_ranges` | `[accountId, repoId, tagName]` (`repo_tag_ranges_account_repo_tag`) | DORMANT since 0202 (no writer) |
| `release_history_scans` | `[accountId, repoId]` (`release_history_scans_account_repo`) | `sync/release-history.ts` (the ONLY writer) |
| `release_history_commits` | `[accountId, repoId, sha]` (`release_history_commits_account_repo_sha`) | `sync/release-history.ts` `storePage` (the ONLY writer) |
| `release_range_prs` | `[accountId, repoId, number]` (`release_range_prs_account_repo_number`) | `sync/release-history.ts` `storePage` (the ONLY writer) |
| `tracker_ticket_status` | `[accountId, workspaceId, ident]` (`tracker_ticket_status_account_ws_ident`) | `tracker/ticket-status.ts` `readTicketStatuses` (the ONLY writer) |

⚠ **`persist()` must NOT share one values object between the insert and the `set:`.** It did,
and that was correct while the table held one grain. With judgement + identity + price in one
row, a shared object overwrites a human's vendor name on every auto pass — and if `monthlyCents`
ever crept into it, every auto pass would silently wipe the price the user typed. It builds the
`set:` per workspace from the two stored provenance flags and **emits no statement when neither
half may be written**. It is a **READ-THEN-NARROW, not an `onConflictDoUpdate … WHERE`** — it was
written when `setWhere` was spelled differently per dialect, and the read-then-narrow keeps the
rule visible in one place.

## Reading the bot table — `resolveWorkspaceReviewers` and its helper roster

**Every read of `workspace_reviewers` needs an EXPLICIT workspace predicate.** With one row per
`(account, workspace, actor)` there is nothing to fold: the old `resolveJudgements` (per-repo,
unioned) and `resolveIdentities` (per-account) merged into ONE function the moment both facts
landed on the same key.

```ts
async function resolveWorkspaceReviewers(accountId, workspaceId): Promise<Map<number, ResolvedReviewer>>
```

ONE read of ONE row per actor in ONE workspace, served directly by
`workspace_reviewers_account_workspace_idx`. `ResolvedReviewer` carries
`{automated, role, manualHuman, confidence, source, reasons, kind, label, identitySource,
monthlyCents, costModel}` — where **`manualHuman` (`source === 'manual' && !automated`) is its
own field** because it is the one judgement that must beat a known vendor login.

**The helper roster over it — ALL of these take a `workspaceId`,** since every one of those
facts is per workspace:

| Helper | Answers |
|---|---|
| `automatedReviewerUserIds(accountId, workspaceId, role)` | the automated id set, `'review'` \| `'all'` |
| `classificationKindForUser(accountId, workspaceId)` | id → `AutomatedReviewerKind` (plus the exact vendor-login seed) |
| `classificationLabelMap(accountId, workspaceId)` | id → display label |
| `reviewerRoleForUser(accountId, workspaceId)` | id → `ReviewerRole` (stored) |
| `manualRoleUserIds(accountId, workspaceId)` | ids whose role was chosen BY A PERSON (automated rows only) |
| `manualHumanUserIds(accountId, workspaceId)` | ids a person vouched for as human |
| `reviewerCostForUser(accountId, workspaceId)` | id → resolved monthly cost (per-seat multiplied on READ) |

⚠ **The old failure is worth remembering when writing a NEW read.** Helpers that collapsed the
multi-row table one-row-per-author (`new Map(rows.map(…))`, `limit(1)`, no `ORDER BY`) returned
rows in **storage order**, which is not a contract (it flipped after any UPDATE on Postgres while
that existed) — so the same query could answer differently after an edit. Go through
`resolveWorkspaceReviewers`.

**The ONLY account-wide sweep was the cross-org benchmark** (removed 2026-10-22); its **two
explicitly named functions** remain, caller-less, rather than a null sentinel any ordinary read
could reach by accident:

- `automatedReviewerUserIdsForAccount(accountId, role)`
- `classificationKindForUserForAccount(accountId)`

Its union rule is the old multi-repo one, lifted: automated in ANY workspace ⇒ automated;
`role: 'review'` in any workspace ⇒ `'review'` (a login that lints one workspace and reviews
another belongs in the reviewer cohort); a manual "this is a human" only counts when **NO**
workspace calls the actor automated.

## Story chats (migration 0192)

`story_chats` (account, workspace, `ticket_ident`, `title` = the first question) and `story_chat_turns`
(question, answer, `status` running|done|failed|stopped, provider, model, cost, tokens), the
turns FK'd by `(chat_id, account_id)`. Ensemble's own record of the reader's questions — never an import of
their agent sessions. Erased and exported with the account. [STORY-CHAT.md](STORY-CHAT.md).

## `ticket_work_summaries` (migration 0225)

The story's WORK SUMMARY: one paragraph (≤ 3 sentences, no repo or PR named) saying what a ticket
delivers. ONE row per `(account_id, ident)` — the ticket ident (`trackerTicketIdent`), not per
workspace — with `text_hash` (sha256 of the trimmed title + description + acceptance criteria it was
made from), `summary`, `provider`, `model`, `created_at`. CURRENT only while `text_hash` matches today's
stored text; a newer text overwrites the row the next time an agent looks (⚠ every `onConflictDoUpdate`
targets `[accountId, ident]`). Written ONLY by `review/work-summary/manager.ts`; read ONLY by
`GET /api/ticket-story` (`db/work-summaries.ts`). Derived and regenerable: erased with the account
(`accountScopedTables()`), not exported. [CLAUDE-REVIEW.md § Work summaries](CLAUDE-REVIEW.md).
