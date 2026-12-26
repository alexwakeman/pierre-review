// The SQLite schema (via better-sqlite3) — the app's only schema.
//
// Multi-tenancy: every GitHub entity is owned by an `accounts` row. There is
// exactly ONE synthesized account (id 1, isLocal=true). `accountId` is
// denormalized onto the tables that anchor list/feed isolation (repos,
// pullRequests, events, claudeReviews); everything else reaches its account
// transitively via repoId/prId. `users` and `commitFiles`
// stay GLOBAL (non-sensitive actor metadata / content-addressed cache).
import {
  sqliteTable,
  text,
  integer,
  real,
  blob,
  index,
  uniqueIndex,
  foreignKey,
} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import type {
  StoryBuildScreen,
  StoryBuildScreensTicketState,
  StoryBuildEndToEndTicket,
  StoryBuildHotfixBranch,
  HotfixPortClaim,
  BlastRadiusConfig,
  SprintStatusAutoOrder,
  SprintStatusSettings,
  TicketLinkBlocker,
  SprintBriefCriterion,
  SprintTheme,
  SprintBriefStoredReference,
  BranchCheckRun,
  CheckRun,
  ClaudeReviewFollowUpRecord,
  ClaudeAutoPostRecord,
  ClaudeTeamClaimRecord,
  ClaudeReviewPairConsolidation,
  ClaudeNotApproved,
  TeammateLiftRecord,
  TeammateReviewRecord,
  ClaudeCiFailuresRecord,
  CiAutoPostRecord,
  SonarIssue,
  SonarPostRecord,
  SequenceDiagramMember,
  DesignDiagram,
  FlowDiagram,
  ReferenceDocCrawl,
  ReferenceDocWikiState,
  ReferenceDocSummaryCache,
  ReferenceDocFigures,
  ReferenceDocSectionEntry,
  ReviewDocReference,
  ClaudeReviewOpenPoints,
  ReviewPeerRead,
  ReferenceDocCitation,
  StoryDocsAlignmentResult,
  StoryDocsCriterion,
  StoryDocsShortlistEntry,
  SonarQualityGate,
  FindingAutoResolveRecord,
  ClaudeFindingReminder,
  FindingPushbackRecord,
  ClaudeReviewChatPin,
  ClaudeReviewChatExplanation,
  StoredAutoFixSettings,
  StoredAutoPostSettings,
  TicketAutoPostRecord,
  ClaudeReviewCiState,
  ClaudeThreadAssessment,
  ClaudeReviewTicket,
  ClaudeTicketAssessment,
  FlowSettings,
  Label,
  StoredMyTurnSettings,
  ReviewRouteReason,
  StoredPrFile,
  StoredTicketPrCard,
  StoryCriterionLabel,
  StoryLevelLabels,
  SprintSource,
  TicketAssessment,
  AiBudgetSettings,
  AiUsageReading,
  AiRunProfiles,
  AiFixChangeReport,
  CheckRunReport,
  StoryBuildCandidate,
  StoryBuildCoverage,
  StoryBuildDocs,
  StoryBuildDocsDecisions,
  StoryBuildMessage,
  StoryBuildPlan,
  SandboxRepoStat,
  FeatureSettings,
  ToolSwitches,
  BuildPlanDecision,
  BuildPlanRevision,
  LimnActionKind,
  LimnActionOrigin,
} from '@pierre-review/shared';

// A tenant. Local mode synthesizes exactly one row (id 1, isLocal=true) from
// `gh api user`; cloud mode creates one per signed-in GitHub user. Replaces the
// old singleton `local_user` table.
export const accounts = sqliteTable('accounts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  // GitHub user node id (the stable GraphQL id) — the login can change, this can't.
  githubUserId: text('github_user_id').notNull().unique(),
  githubLogin: text('github_login').notNull(),
  // The user's GitHub display name (the `name` field from `gh api user` / OAuth
  // `GET /user`). Nullable — GitHub `name` can be unset; the UI falls back to the
  // login. Shown wherever the signed-in identity appears (header, greeting).
  displayName: text('display_name'),
  avatarUrl: text('avatar_url'),
  // DORMANT: the sealed per-user token of the retired hosted mode. Never written now —
  // the token comes live from `gh auth token`. Kept so existing databases need no migration.
  accessTokenEnc: text('access_token_enc'),
  isLocal: integer('is_local', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .default(sql`(unixepoch())`),
  lastLoginAt: integer('last_login_at', { mode: 'timestamp' }),
  // DORMANT: the retired hosted mode's activity stamp (it gated scheduled sync). Never
  // written now; kept so existing databases need no migration.
  lastActiveAt: integer('last_active_at', { mode: 'timestamp' }),
  // Last time this account VIEWED the Activity Feed — a server-side "seen" marker (the
  // successor to the removed per-item "Done"). Makes "new My Turn since you were last here"
  // server-truth, consistent across devices/sessions (vs the old client-only localStorage
  // heuristic). Bumped by POST /api/activity/feed/mark-seen; null until the first view,
  // so nothing counts as "new" until a baseline exists. One column, O(1) — no growth.
  feedLastSeenAt: integer('feed_last_seen_at', { mode: 'timestamp' }),
  // Billing plan: 'free' (default) or 'pro'. Set ONLY by the Stripe webhook
  // (api/routes/billing.ts) — never by the OAuth upsert, so re-login can't reset
  // a paid plan. Local accounts ignore it (isLocal is always fully entitled).
  plan: text('plan').notNull().default('free'),
  // Stripe customer id (cus_…), captured from checkout.session.completed so later
  // subscription webhooks can resolve the account. Null until first checkout.
  stripeCustomerId: text('stripe_customer_id'),
  // THE COMMERCIAL LICENCE (licence/, migration 0218; docs/LICENSING.md). `licenceKey` is the signed
  // key the reader pasted into Settings → Licence, stored as typed and verified OFFLINE on every read
  // (licence/key.ts) — never sent anywhere. `licenceEvaluationEndsAt`: the end of the ONE 30-day
  // evaluation the reader may start when the reminder first shows; `licenceReminderSnoozedUntil`:
  // "Remind me later" after it. Both quiet the reminder; the key and the evaluation also unlock the
  // organisation features (team policy, `orgFeaturesUnlockedFor`). The count never blocks anything.
  licenceKey: text('licence_key'),
  licenceEvaluationEndsAt: integer('licence_evaluation_ends_at', { mode: 'timestamp' }),
  licenceReminderSnoozedUntil: integer('licence_reminder_snoozed_until', { mode: 'timestamp' }),
  // Per-account monthly SUMMARY-AI credit allowance override (metered cloud plan). null =
  // use the plan default (2,500 for a paid cloud account); local/unlimited accounts ignore
  // it entirely. A forward hook for top-ups / alternate plans without another migration.
  aiCreditAllowance: integer('ai_credit_allowance'),
  // CLOUD-ONLY, opt-in (default OFF): whether this account contributes de-identified,
  // aggregate weekly review-bot outcome stats to the cross-org benchmark network (see
  // `benchmarkContributions`). Consent is a distinct PURPOSE from running the dashboard,
  // so it must be explicit + reversible; withdrawing (set false) deletes the account's
  // contributions. Local accounts never contribute (never phone home) — always false.
  benchmarkOptIn: integer('benchmark_opt_in', { mode: 'boolean' }).notNull().default(false),
  // The LARGE-PR FLAG's threshold: how many lines of CODE churn (additions + deletions over the
  // PR's non-documentation, non-config files — see db/code-loc.ts) make a pull request "large"
  // enough to warn about. ONE PER-ACCOUNT SETTING, deliberately not per-workspace: there is no
  // inheritance chain to resolve and therefore no "which grain am I reading?" question.
  // NULL = use the product default (1,500). Two states, nothing else — a stored value is always
  // a positive integer the user typed (the route rejects anything else), so a reader that sees
  // null knows the user never expressed an opinion, rather than guessing at a sentinel.
  largePrCodeLocThreshold: integer('large_pr_code_loc_threshold'),
  // DORMANT since 2026-11-06: the My Turn "Merged after your Limn approved" type it gated was
  // removed. Nothing reads or writes it; kept, never dropped.
  approvedMergedSince: integer('approved_merged_since', { mode: 'timestamp' }),
  // BLAST RADIUS reading settings: `{sensitivity, surfacesOff[], overrides?}` — the dial, the
  // per-account surface opt-out, and (stored, honoured, no UI in v1) numeric overrides. Same
  // ACCOUNT grain and same two-state rule as the threshold above: NULL means the user has never
  // expressed an opinion, and the SPA applies the product defaults. JSON rather than six columns
  // because the shape is a settings blob with one writer (PUT /api/me/blast-radius-config, which
  // validates it) and nothing joins or filters on any field inside it.
  //
  // ⚠ THE DEFAULTS ARE NOT MIRRORED HERE. `packages/shared`'s BLAST_THRESHOLDS is an 18-number
  // table across three dial positions and `shared` is types-only on this side (PACKAGING), so
  // the SPA resolves — `/api/me` echoes this column RAW, nulls and all.
  blastRadiusConfig: text('blast_radius_config', { mode: 'json' }).$type<BlastRadiusConfig>(),
  // MY TURN settings — the one switch, "Also show new PRs nobody asked you about", stored as
  // `{ show: { watched_repo_pr: true } }` when on and NULL when off. An older blob (type switches,
  // an order, weights) is IGNORED on read, never migrated. One writer (PUT
  // /api/me/my-turn-settings), resolved by packages/shared `resolveMyTurnSettings`. ACCOUNT grain.
  myTurnSettings: text('my_turn_settings', { mode: 'json' }).$type<StoredMyTurnSettings>(),
  // THE CLAUDE SPEND BUDGET (packages/shared ai-budget.ts, ai/budget.ts). ACCOUNT grain = one per
  // machine: the Claude login / API key it guards is the machine's, never a workspace's. NULL =
  // never set (off, the SPA suggests the defaults). One writer: PUT /api/ai/budget (validated).
  aiBudgetSettings: text('ai_budget_settings', { mode: 'json' }).$type<Partial<AiBudgetSettings>>(),
  // The LATEST subscription usage reading (the subscription type, and Claude's five_hour, seven_day
  // and per-model seven_day_* windows: utilisation 0–100 + reset), folded from the Agent SDK's
  // rate-limit events and the usage probe. Names the subscription, anchors the week and the 5-hour
  // window, and feeds the header's account figures — never blocks. Persisted so a restart keeps it;
  // any older shape is normalised on read. Machine state.
  aiBudgetReading: text('ai_budget_reading', { mode: 'json' }).$type<AiUsageReading>(),
  // 0128. THE AI PROVIDER CHOICE (Settings → AI): 'claude' | 'codex' | 'auto'. NULL = never chosen
  // (reads as 'auto'). An explicitly set LIMN_AI_PROVIDER wins over it (ai/provider-setting.ts).
  aiProvider: text('ai_provider'),
  // 0130. THE EFFORT for agentic runs (Settings → AI): 'low' | 'medium' | 'high' | 'xhigh' | 'max'.
  // NULL = never chosen (Default: each provider's own depth). An explicitly set REVIEW_EFFORT wins
  // over it (ai/effort.ts).
  aiEffort: text('ai_effort'),
  // 0206. THE AI RUN PROFILES (Settings → AI; shared ai-run-profiles.ts, ai/run-profile.ts): per surface —
  // the review per vendor {enabled, model, effort}, AI Fix and Implement story {provider, model, effort}
  // (+ Implement's review rounds). NULL or a missing field = as before (`ai_effort`, the default provider,
  // the usual models). REVIEW_EFFORT still wins over every effort in it.
  aiRunProfiles: text('ai_run_profiles', { mode: 'json' }).$type<AiRunProfiles>(),
  // 0184. "USE MY API KEYS FIRST" (Settings → AI): true ⇒ ANTHROPIC_API_KEY (and OPENAI_API_KEY, where
  // Codex may use it) ahead of the sign-in. NULL = never chosen (off). An explicitly set
  // LIMN_AI_USE_API_KEY wins over it (ai/credentials.ts). Only the tick is stored, never a key.
  aiUseApiKey: integer('ai_use_api_key', { mode: 'boolean' }),
  // 0153. SETTINGS → FEATURES (shared features.ts): which sidebar destinations show. OVERRIDES ONLY,
  // `{feed?, reports?, sprint?, bots?}` booleans; NULL = every default applies. One writer: PUT
  // /api/me/feature-settings (compacted). Visibility only — nothing else reads it.
  featureSettings: text('feature_settings', { mode: 'json' }).$type<FeatureSettings>(),
  // 0153. The account had repositories BEFORE Features existed (stamped once by the migration): every
  // destination's default is "shown", so an existing install looks as it did. A new install is 0.
  featuresExistingInstall: integer('features_existing_install', { mode: 'boolean' }).notNull().default(false),
  // 0199. SETTINGS → FEATURES, THE TOOL SWITCHES (shared tool-switches.ts): AI and Bot comment analysis.
  // OVERRIDES ONLY, `{ai?, botAnalysis?}` booleans; NULL = every default. One writer: PUT
  // /api/me/tool-switches. Mirrored in memory by ai/tool-switches.ts for the synchronous gates.
  toolSwitches: text('tool_switches', { mode: 'json' }).$type<ToolSwitches>(),
  // 0154. When the reader dismissed Pending's one-time "Review your PR with Claude" card
  // (db/pending-first-landing.ts). NULL = never; once set, the card never shows again.
  reviewSuggestionDismissedAt: integer('review_suggestion_dismissed_at', { mode: 'timestamp' }),
});

export const repos = sqliteTable(
  'repos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id),
    owner: text('owner').notNull(),
    name: text('name').notNull(),
    githubNodeId: text('github_node_id').notNull(),
    // The repo's GitHub "About" description, captured each activity sync. Grounding for the
    // workspace-purpose sprint-chat preset — the app's only repo-purpose text (READMEs are
    // never fetched or stored). Null until a sync populates it or when unset on GitHub.
    description: text('description'),
    // The repo's default branch (GraphQL defaultBranchRef.name), captured each
    // activity sync. Used to scope the "maintainer" inference to PRs merged into
    // the default branch. Null until a sync populates it.
    defaultBranch: text('default_branch'),
    // The viewer's permission on the repo (GraphQL Repository.viewerPermission,
    // enum RepositoryPermission: ADMIN/MAINTAIN/WRITE/TRIAGE/READ), captured each
    // activity sync. Drives whether the viewer may approve a PR (WRITE+). Null
    // until a sync populates it (or when GitHub returns null).
    viewerPermission: text('viewer_permission'),
    backfillUntil: integer('backfill_until', { mode: 'timestamp' }),
    // ---- Default-branch status ("is trunk green?") ----
    // A snapshot of the repo's DEFAULT BRANCH head, distinct from `defaultBranch` above
    // (which is just the name and has been here since the maintainer inference). All four
    // are nullable — a freshly added repo has none until the branch sync runs, and rendering
    // "unknown" is correct there. `defaultBranchName` is deliberately separate from
    // `defaultBranch` rather than reusing it: the latter is written by the ACTIVITY sync from
    // GraphQL defaultBranchRef.name, and conflating the two would make either sync silently
    // clobber the other's freshness expectations.
    defaultBranchName: text('default_branch_name'),
    defaultBranchHeadSha: text('default_branch_head_sha'),
    // Same enum as pullRequests.ciStatus (the shared CiStatus union).
    defaultBranchCiStatus: text('default_branch_ci_status', {
      enum: ['success', 'failure', 'pending', 'error', 'expected', 'unknown'],
    }),
    // When the branch snapshot was last refreshed (OUR observation time, not the commit time
    // — that lives on the branch_commits rows).
    defaultBranchUpdatedAt: integer('default_branch_updated_at', { mode: 'timestamp' }),
    // When the repo was added to this account. LOAD-BEARING beyond bookkeeping: it is My Turn's
    // clock. An open, non-draft PR by a human other than you qualifies for the "New PRs" section
    // only when `openedAt >= createdAt`, so adding a repo with 400 open PRs does not dump them
    // all into My Turn on day one. (It replaced `inbox_watch_started_at`, dropped in 0046 along
    // with the whole "watched" concept — a Workspace IS the scope now, and a second visibility
    // axis on top of it was just confusing.)
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    // 0154. THE FIRST-ONBOARDING MARK (docs/BACKEND.md § My Turn — The first-onboarding lookback):
    // true when the repo was added while the account had no repos, or in that same first-run batch.
    // Its My Turn floor is `createdAt` minus FIRST_ONBOARDING_LOOKBACK_DAYS (db/my-turn-floor.ts),
    // and the earliest such `createdAt` starts Pending's summary window. Written ONCE at insert
    // (sync/upsert.ts `upsertRepo`), never by the conflict update.
    firstOnboarding: integer('first_onboarding', { mode: 'boolean' }).notNull().default(false),
    // 0155. When the repo's default-branch tree was last looked at for docs folders to OFFER
    // (reference-docs/repo-offers.ts; docs/REFERENCE-DOCS.md § Docs offered from your repositories).
    // NULL = never. Looked at again after DOCS_OFFER_RESCAN_DAYS.
    docsOfferScannedAt: integer('docs_offer_scanned_at', { mode: 'timestamp' }),
    // 0158. The docs-offer look at the tree last FAILED (docs/REFERENCE-DOCS.md § A repository whose
    // files can't be read): when, and why ('no_access' | 'empty' | 'not_found' | 'unavailable'). Not
    // looked at again for DOCS_OFFER_FAILURE_RETRY_HOURS; cleared by the next look that succeeds. The
    // PR sync never reads them.
    docsOfferFailedAt: integer('docs_offer_failed_at', { mode: 'timestamp' }),
    docsOfferFailure: text('docs_offer_failure'),
    // ---- Does this repo use GitHub Issues? (migration 0094; docs/TRACKERS.md § Automatic default) ----
    // true = issues are ENABLED and at least one issue was linked to a PR in the last 90 days; the
    // tracker worker asks GitHub at most once a day per repo, and only for repos in a workspace
    // with NO tracker choice stored. NULL = never answered. ⚠ Written only on a POSITIVE answer
    // from GitHub (a nulled selection leaves it as it was); `checked_at` stamps every attempt.
    usesGithubIssues: integer('uses_github_issues', { mode: 'boolean' }),
    githubIssuesCheckedAt: integer('github_issues_checked_at', { mode: 'timestamp' }),
    // ---- TAGS (migration 0195; docs/RELEASES.md) ----
    // What the last COMPLETE tag read saw, as `tagSignature` (sync/repo-tags.ts): the tag count plus
    // the newest tag's name and target. The settle sweep reads the same three facts for ~nothing and
    // starts a tag sync when they differ — a tag push is updatedAt-silent. NULL = never read.
    tagsSignature: text('tags_signature'),
    tagsSyncedAt: integer('tags_synced_at', { mode: 'timestamp' }),
    // 0200. DORMANT since 0201 (scoring became opt-in): kept, never read.
    botScoringExcluded: integer('bot_scoring_excluded', { mode: 'boolean' }).notNull().default(false),
    // 0201. BOT COMMENT SCORING, OPT-IN (Repos & workspaces → the repo's panel): the scoring worker scores
    // only these repos' bot comments (sync/ml-enrichment.ts). Default false; labels already stored stay.
    botScoringEnabled: integer('bot_scoring_enabled', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => ({
    // Composite uniques so two accounts can watch the same GitHub repo (each
    // gets its own row). The upsert conflict targets these.
    ownerNameUx: uniqueIndex('repos_account_owner_name').on(
      t.accountId,
      t.owner,
      t.name,
    ),
    nodeUx: uniqueIndex('repos_account_node').on(t.accountId, t.githubNodeId),
    accountIdx: index('repos_account_idx').on(t.accountId),
    // NOT a lookup index — `id` is already the primary key, so this is redundant for reads. It
    // exists solely as the PARENT KEY of `workspace_repos`' composite FK
    // `(repo_id, account_id) → repos(id, account_id)`, which is what makes tenancy structural for
    // a table whose repo ids arrive in a request body. Both dialects require a unique index
    // over the parent key columns before such an FK is legal (Postgres accepts a plain unique
    // index — it does NOT need a named UNIQUE constraint; verified on 16.13). Drop it and the FK
    // becomes unexpressible, so a cross-account write goes back to being one handler's predicate.
    // `workspaces_id_account` is the exact same trick for the workspace half of those FKs.
    idAccountUx: uniqueIndex('repos_id_account').on(t.id, t.accountId),
  }),
);

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  githubLogin: text('github_login').notNull().unique(),
  githubNodeId: text('github_node_id').unique(),
  displayName: text('display_name'),
  avatarUrl: text('avatar_url'),
  isBot: integer('is_bot', { mode: 'boolean' }).notNull().default(false),
  // Set when a user toggles is_bot by hand; auto-detection won't override it.
  isBotOverridden: integer('is_bot_overridden', { mode: 'boolean' })
    .notNull()
    .default(false),
  // GitHub GraphQL __typename of the actor ('Bot' | 'User' | 'Organization' | …),
  // captured during sync. Plain text (no enum — the __typename set varies). Feeds the
  // bot-triage classifier (a 'Bot' typename is a hard automated-reviewer signal).
  // Nullable; stays GLOBAL like the rest of `users`.
  githubType: text('github_type'),
  // The GitHub App slug behind this actor's comments (`performed_via_github_app.slug`,
  // REST-only), captured by the app-attribution probe (sync/app-attribution.ts) which used
  // to receive and DISCARD it. A bot's App identity is a global fact about the actor, so it
  // lives on the global `users` table. (Its one reader, the removed Bot Tuning Advisor's
  // discovery tier, is gone; the column is still written.) Nullable: null = never observed (a PAT/OAuth
  // poster has no app), and an observed slug is never cleared by a later app-less comment.
  appSlug: text('app_slug'),
});

export const pullRequests = sqliteTable(
  'pull_requests',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    githubNodeId: text('github_node_id').notNull(),
    // Denormalized tenant owner (== repos.accountId) so list/feed isolation is a
    // single indexed predicate instead of a join to repos.
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repos.id),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    body: text('body'),
    authorId: integer('author_id').references(() => users.id),
    // Who actually merged the PR (GraphQL `mergedBy`), distinct from the author.
    // Drives the "has merge rights / maintainer" inference. Null for non-merged
    // PRs and until a (deep) sync backfills it on already-synced merged PRs.
    mergedById: integer('merged_by_id').references(() => users.id),
    // LIMN'S WORK IS BOT WORK (migration 0180). A PR Limn MERGED (an auto-merge landing, a
    // Dependencies merge, a merge-queue enqueue) stores the poster's `limn:<login>` bot in
    // `mergedById` and the person here; a PR Limn OPENED (Implement, AI Fix on a new branch, the
    // conflict resolver) stores the bot in `authorId` and the person in `limnOpenedForUserId`.
    // "Is this my PR" reads `trueAuthorId(pullRequests)`. NULL on every other PR.
    limnMergedForUserId: integer('limn_merged_for_user_id').references(() => users.id),
    limnOpenedForUserId: integer('limn_opened_for_user_id').references(() => users.id),
    // The branch this PR targets (GraphQL `baseRefName`). The maintainer
    // inference only counts merges into the repo's default branch, so a merge
    // into a feature/integration branch doesn't elevate the merger. Null until a
    // (deep) sync backfills it on already-synced PRs.
    baseRefName: text('base_ref_name'),
    // The PR's SOURCE branch (GraphQL `headRefName`), e.g. `feature/PROJ-123-foo`. The standard
    // carrier of a Jira/Linear ticket key — read by the Pro ticket-link enricher (compute-on-read).
    // Null until a sync backfills it on already-synced PRs.
    headRefName: text('head_ref_name'),
    // The head branch lives in a FORK (GraphQL `isCrossRepository`, migration 0163). Read by the
    // stacked-PR fold (db/pr-stacks.ts): a fork's branch name is not a branch of THIS repo, so a PR
    // from a fork is never the parent of a stack. NULL = not observed yet (a row synced before the
    // column, or a response that did not carry it) — written only from a received boolean.
    isCrossRepository: integer('is_cross_repository', { mode: 'boolean' }),
    state: text('state', { enum: ['open', 'merged', 'closed'] }).notNull(),
    isDraft: integer('is_draft', { mode: 'boolean' }).notNull().default(false),
    openedAt: integer('opened_at', { mode: 'timestamp' }).notNull(),
    firstReviewAt: integer('first_review_at', { mode: 'timestamp' }),
    // Earliest review-request time (first ReviewRequestedEvent), null if never requested — the
    // clock start for "review pickup time" (request→first review). Distinct from openedAt.
    firstReviewRequestedAt: integer('first_review_requested_at', { mode: 'timestamp' }),
    // When this PR's review-request HISTORY (`review_request_events`, migration 0066) was last
    // written from a response that CARRIED the selection. NULL = we have never received it, which
    // Chronology reports as "not known" rather than as "never requested" — the two read the same
    // in the events table and must not on screen. Also the backfill's worklist predicate.
    reviewRequestsSyncedAt: integer('review_requests_synced_at', { mode: 'timestamp' }),
    lastCommitAt: integer('last_commit_at', { mode: 'timestamp' }),
    mergedAt: integer('merged_at', { mode: 'timestamp' }),
    closedAt: integer('closed_at', { mode: 'timestamp' }),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
    // ---- v1.1: CI / mergeability / labels (head-commit derived) ----
    headSha: text('head_sha'),
    // When Limn SAW `headSha` move (migration 0182): stamped by sync/upsert.ts only when the synced
    // head differs from the stored one (an insert: `openedAt`). Never the commit's committedAt. The
    // automatic story check's grace window counts from it (review/ticket-review/auto-plan.ts).
    // NULL = not known (synced before 0182) — read as no change.
    headSeenAt: integer('head_seen_at', { mode: 'timestamp' }),
    // When this PR's current burst of pushes began (migration 0182): kept while each head move comes
    // less than the grace window (shared TICKET_AUTO_GRACE_MS) after the last, else restarted. The
    // story check's 20-minute ceiling counts from it. NULL = not known.
    headBurstAt: integer('head_burst_at', { mode: 'timestamp' }),
    ciStatus: text('ci_status', {
      enum: ['success', 'failure', 'pending', 'error', 'expected', 'unknown'],
    }),
    mergeable: text('mergeable', {
      enum: ['mergeable', 'conflicting', 'unknown'],
    }),
    mergeStateStatus: text('merge_state_status', {
      enum: [
        'clean',
        'dirty',
        'unstable',
        'blocked',
        'behind',
        'has_hooks',
        'unknown',
      ],
    }),
    // GitHub's overall review decision (GraphQL PullRequest.reviewDecision, lowercased).
    // `mergeStateStatus: 'blocked'` says protection is unmet but never WHY; this names the
    // review half of that ('review_required' / 'changes_requested'), which is what lets the
    // merge verdict render a reason instead of a shrug. Null when the repo requires no
    // review, or until a sync backfills it on already-synced PRs.
    reviewDecision: text('review_decision', {
      enum: ['approved', 'changes_requested', 'review_required'],
    }),
    // ---- GitHub's native merge QUEUE, as a SYNCED fact ----
    //
    // ⚠ NULL MEANS "NOT OBSERVED", NOT "NOT QUEUED". Both columns stay null on every PR
    // synced before they landed, and on any walk whose response did not carry the selection.
    // `false` is a positive statement from GitHub; null is the absence of one, and no surface
    // may read the two as the same thing. sync/upsert.ts owns that three-state write.
    //
    // WHY THIS HAD TO BECOME STORED. GitHub's MergeStateStatus enum has NO QUEUED member
    // (github/mutations.ts records the same fact where it explains why the queue verbs fork to
    // GraphQL), so a queued PR reports its underlying state ('clean' and 'unknown' have both been
    // seen on live queued PRs) and nothing in that status says "queued". That was survivable
    // while the only reader was the click-gated merge control, which fetches live. The Pending
    // board is NOT allowed to fetch on mount (fifty cards resolving their own state is ~150
    // GitHub calls to paint a screen), so a card can only know a PR is queued if a column says
    // so.
    inMergeQueue: integer('in_merge_queue', { mode: 'boolean' }),
    // GitHub's MergeQueueEntryState, lowercased like every other stored enum on this table.
    // Null when the PR has no entry (a positive `inMergeQueue: false` clears it) and null when
    // nothing was observed — same rule as above.
    //
    // `unmergeable` is the value that earns this column: GitHub EJECTS an entry whose checks
    // failed, so without it a PR silently disappears from the queue and the reader is told
    // nothing. With it, "it was removed from the queue" is a sentence someone can act on.
    //
    // The volatile halves of the entry — position and estimatedTimeToMerge — are deliberately
    // NOT here and stay live-only in GET /api/prs/:id/merge-options. A stored position is
    // wrong the moment it is written (the queue reorders as other PRs land), and nothing but
    // the merge control renders either one.
    mergeQueueEntryState: text('merge_queue_entry_state', {
      enum: ['awaiting_checks', 'locked', 'mergeable', 'queued', 'unmergeable'],
    }),
    labels: text('labels', { mode: 'json' }).$type<Label[]>(),
    // Per-job CI checks on the head commit (CheckRuns + StatusContexts).
    checkRuns: text('check_runs', { mode: 'json' }).$type<CheckRun[]>(),
    // ---- Diff size (GraphQL additions/deletions/changedFiles + files connection) ----
    // Small metadata (not bulky text), so ALWAYS stored — independent of lean mode —
    // and served straight from the DB for the PR-detail LOC label + "Changes" tab.
    additions: integer('additions').notNull().default(0),
    deletions: integer('deletions').notNull().default(0),
    changedFiles: integer('changed_files').notNull().default(0),
    // Per-file breakdown (capped at 100 files by the sync query). Nullable; the
    // API resolves it to [] and computes each file's GitHub deep link on read.
    files: text('files', { mode: 'json' }).$type<StoredPrFile[]>(),
    // ---- BLAST RADIUS: what the code churn CONSISTS of (migration 0064) ----
    // 'comments' | 'formatting' | 'code', read from the DIFF — see db/change-shape.ts. Knowing
    // this needs a GitHub call per PR, so it is fetched only for the narrow population where it
    // could change the level (measured: 1.7% of open PRs). NULL is "we did not look" and is the
    // common case BY DESIGN; it must never be read as 'code' or as trivial.
    contentKind: text('content_kind', { enum: ['comments', 'formatting', 'code'] }),
    // The head sha the classification was computed against. ⚠ LOAD-BEARING: a diff read is only
    // true of the commit it read. A PR that has since been pushed to carries a `content_kind`
    // describing code that is no longer there, so every reader compares this against `head_sha`
    // and treats a mismatch as NULL. Storing the verdict without the sha is how a stale
    // "comments only" survives a force-push that added a schema change.
    contentKindSha: text('content_kind_sha'),
    // ---- DEPENDENCY + SECURITY SIGNALS (migration 0067) — read from the PR's own title / branch /
    // labels / FULL bodyText at sync (sync/security-detect.ts). ⚠ Derived, small, NO BODIES (lean
    // storage). ⚠ All four are written together or not at all: a response that did not carry
    // `bodyText` (null/undefined) writes NOTHING; a classified PR writes all four, NULLs included —
    // a positive statement. `security_checked_at` NULL is "never classified" and is the backfill's
    // worklist (sync/backfill-pr-security.ts).
    // The tool whose OWN marker is on the PR (a `DependencyMarkerVendor`). CONTENT ONLY, never
    // the author login — a Snyk fix opened under a person's token still carries Snyk's marker.
    dependencyVendor: text('dependency_vendor'),
    // 'proven' = the tool's own security marker; 'inferred' = Dependabot's ecosystem-named group
    // with its truncation note. NULL = not a known-advisory fix, including every ordinary bump
    // whose release notes quote a CVE.
    securityFix: text('security_fix', { enum: ['proven', 'inferred'] }),
    // Canonical advisory ids named by the vendor-selected fields; NULL when there are none.
    advisoryIds: text('advisory_ids', { mode: 'json' }).$type<string[]>(),
    securityCheckedAt: integer('security_checked_at', { mode: 'timestamp' }),
    // ---- AI VENDOR SIGNALS (migration 0219; docs/AI-ADOPTION-REPORT.md § Detection) — the AI coding
    // tools the PR's OWN fields name (title, FULL bodyText, markdown body when fetched, branch,
    // author), read at sync by shared `detectAiPrSignals` (sync/upsert.ts `aiPrColumnsFor`). JSON
    // `[{vendor, source}]` — VERDICTS ONLY, never text (lean storage). Three-state like the security
    // columns: written only from a response that carried `bodyText`; NULL = never scanned, `[]` =
    // scanned clean. `ai_signals_version` is the detector version of this scan AND of the commits'
    // scan in the same payload; below `AI_SIGNALS_VERSION` (or NULL) is the backfill's worklist
    // (sync/backfill-ai-signals.ts). Read ONLY through db/ai-signals.ts `getPrAiSignals`.
    aiSignals: text('ai_signals'),
    aiSignalsVersion: integer('ai_signals_version'),
    aiSignalsCheckedAt: integer('ai_signals_checked_at', { mode: 'timestamp' }),
    // ---- GITHUB ISSUES LINKS (migration 0089; docs/TRACKERS.md § GitHub Issues) ----
    // The issues this PR CLOSES, as GitHub states them (`closingIssuesReferences`: "Fixes #12",
    // "Closes owner/repo#12", or a Development-panel link), as lower-cased `owner/repo#12` keys in
    // GitHub's order. Read ONLY for PRs in a workspace whose tracker is GitHub Issues, by the tracker
    // worker's targeted `nodes(ids:)` step (tracker/github/links.ts) — never by the repo walk, so a
    // workspace on any other tracker pays nothing. ⚠ NULL is "never read", NOT "closes nothing":
    // `[]` is GitHub's positive statement, and the worker neither prunes nor reads a PR whose links
    // are NULL. Written only from a response that carried the selection.
    closingIssues: text('closing_issues', { mode: 'json' }).$type<string[]>(),
    closingIssuesCheckedAt: integer('closing_issues_checked_at', { mode: 'timestamp' }),
    // ---- LINEAR LINKS (migration 0090; docs/TRACKERS.md § Linear) ----
    // The Linear issues this PR is ATTACHED to (Linear's GitHub integration, read with
    // `attachmentsForURL` on the PR's URL), as upper-cased `ENG-123` keys in Linear's order, and the
    // Linear workspace root they were read against. Read ONLY for PRs in a workspace whose tracker is
    // Linear with a saved key (tracker/linear/links.ts). ⚠ NULL is "never read" — and, unlike GitHub's
    // closing issues, an addition to key detection, so an unread PR still shows detected tickets. A
    // root that is not the workspace's current one is "never read" too.
    linearLinks: text('linear_links', { mode: 'json' }).$type<string[]>(),
    linearLinksRoot: text('linear_links_root'),
    linearLinksCheckedAt: integer('linear_links_checked_at', { mode: 'timestamp' }),
    // ---- RELEASES (migration 0195; docs/RELEASES.md) ----
    // The commit this PR landed as on its base branch (GraphQL `mergeCommit { oid }`): the squash
    // commit, the merge commit, or the last rebased commit. (The release ranges once mapped commits to
    // PRs through it; the one history pass reads each commit's PRs from GitHub instead.) ⚠ Cleared only on a positive
    // statement: an oid is written when one arrives; null only for a PR GitHub says is NOT merged
    // (sync/upsert.ts `mergeCommitOidToWrite`). NULL on a merged PR = not observed yet.
    mergeCommitOid: text('merge_commit_oid'),
  },
  (t) => ({
    repoIdx: index('pr_repo_idx').on(t.repoId),
    // A commit → PR lookup by landed commit, a batch of shas within one repo.
    mergeCommitIdx: index('pr_account_repo_merge_commit_idx').on(t.accountId, t.repoId, t.mergeCommitOid),
    openedIdx: index('pr_opened_idx').on(t.openedAt),
    accountIdx: index('pr_account_idx').on(t.accountId),
    // Drives getUserStats (the contributor popover) from the person rather than the account.
    authorIdx: index('pr_author_idx').on(t.authorId),
    // Serves resolving a PR NUMBER to a local id within a repo — the branch strip's
    // commit → PR link, which looks up a batch of numbers on a route the Activity console
    // hits on every mount. Without it the planner narrows to the repo via `pr_repo_idx` and
    // then SCANS that repo's whole PR set, so the cost tracks tenant size rather than the
    // handful of numbers asked for (the same trap the author indexes fixed).
    accountRepoNumberIdx: index('pr_account_repo_number_idx').on(
      t.accountId,
      t.repoId,
      t.number,
    ),
    nodeUx: uniqueIndex('pr_account_node').on(t.accountId, t.githubNodeId),
    // NOT a lookup index (`id` is the primary key). It exists solely as the PARENT KEY of
    // `my_turn_dismissals`' composite FK `(pr_id, account_id) → pull_requests(id, account_id)` —
    // the `repos_id_account` trick, for a PR id that arrives in a request path.
    idAccountUx: uniqueIndex('pull_requests_id_account').on(t.id, t.accountId),
  }),
);

// Outstanding review requests on a PR. GitHub removes a request once the
// reviewer submits, so presence here == still awaiting. Re-derived each sync
// (delete + reinsert per PR). `userId` null for team requests (teamName set).
export const reviewRequests = sqliteTable(
  'review_requests',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id),
    userId: integer('user_id').references(() => users.id),
    teamName: text('team_name'),
  },
  (t) => ({
    prIdx: index('rr_pr_idx').on(t.prId),
    userIdx: index('rr_user_idx').on(t.userId),
  }),
);

// ── REVIEW-REQUEST HISTORY (migration 0066 / pg 0053) ────────────────────────────────────────
// Every ReviewRequestedEvent / ReviewRequestRemovedEvent on a PR's timeline — who was asked (a
// person, or a team), when, and when a request was withdrawn. `review_requests` above holds only
// the OUTSTANDING requests and GitHub drops a request from it the moment the person reviews, so
// "was a person or a team asked, and how long until anyone looked" was unanswerable for a merged
// PR. This table is that history. Read by Chronology (`db/pr-intervals.ts` + `db/flow-detail.ts`).
//
// A PR CHILD, like `review_requests`: it reaches its account through `pr_id` and carries no
// `account_id`, so it is deleted by `deletePrSubtree` and `deleteRepo` (both — a child table missed
// by either FK-fails that sweep), and the account erasure reaches it through the repo loop.
//
// Immutable once written: GitHub's events do not change, so the upsert is DO NOTHING on the
// node id. The first 25 events per PR are kept (the GraphQL selection's cap): the question these
// answer is about the FIRST request, which is always inside it.
export const reviewRequestEvents = sqliteTable(
  'review_request_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id),
    githubNodeId: text('github_node_id').notNull(),
    kind: text('kind', { enum: ['requested', 'removed'] }).notNull(),
    occurredAt: integer('occurred_at', { mode: 'timestamp' }).notNull(),
    // 'user' covers GitHub Users AND Bots (a Copilot review request is a Bot): who is a PERSON is
    // decided on READ through the lane resolver, never frozen here. 'unknown' = the token could
    // not see the reviewer (a team needs org visibility) — a request, but not a person or a team.
    reviewerKind: text('reviewer_kind', { enum: ['user', 'team', 'unknown'] }).notNull(),
    reviewerUserId: integer('reviewer_user_id').references(() => users.id),
    teamSlug: text('team_slug'),
    // WHO ASKED (migration 0081 / pg 0068) — the request event's `actor`, set on 'requested' rows
    // only. NULL = not known: a row written before 0081, a ghost actor, or a removal. Filled in
    // place on a later read that CARRIED the selection (the one column that is not immutable-once-
    // written, because it arrived after the rows did). Read by the my_turn review_request card's
    // heading fact ("Robin asked you to review").
    requesterUserId: integer('requester_user_id').references(() => users.id),
  },
  (t) => ({
    prNodeUx: uniqueIndex('review_request_events_pr_node').on(t.prId, t.githubNodeId),
  }),
);

// Per-PR "last viewed" state for incremental review. One row per PR. Implicitly
// per-account (prId is account-specific).
export const prViews = sqliteTable('pr_views', {
  prId: integer('pr_id')
    .primaryKey()
    .references(() => pullRequests.id),
  lastViewedSha: text('last_viewed_sha'),
  lastViewedAt: integer('last_viewed_at', { mode: 'timestamp' }).notNull(),
});

export const reviewThreads = sqliteTable(
  'review_threads',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    githubNodeId: text('github_node_id').notNull(),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id),
    path: text('path').notNull(),
    line: integer('line'),
    isResolved: integer('is_resolved', { mode: 'boolean' }).notNull(),
    isOutdated: integer('is_outdated', { mode: 'boolean' })
      .notNull()
      .default(false),
    derivedState: text('derived_state', {
      enum: ['resolved', 'likely_addressed', 'replied_unresolved', 'untouched'],
    }).notNull(),
    // Deterministic "how sure are we it was addressed?" grade computed alongside derivedState
    // (sync/derive-thread-state.ts). Additive to the 4-state contract — advisory only.
    addressedConfidence: text('addressed_confidence', {
      enum: ['none', 'low', 'medium', 'high'],
    })
      .notNull()
      .default('none'),
    // Compact machine tag explaining the grade (e.g. 'outdated+commit', 'bot-marker:coderabbit').
    addressedReason: text('addressed_reason'),
    // GitHub login of whoever resolved the thread (from `resolvedBy`), null when unresolved —
    // lets us distinguish a bot self-resolve from a human resolve.
    resolvedByLogin: text('resolved_by_login'),
    // When we FIRST OBSERVED the thread flip unresolved→resolved (sync-observation time, ~5min
    // granularity — GitHub's thread type exposes no resolve timestamp). Stamped only on a witnessed
    // transition; a thread already resolved the first time we see it (backfill) stays null (unknown
    // resolution time). Powers the resolution-latency trend. NOT a lean-gated field.
    resolvedAt: integer('resolved_at', { mode: 'timestamp' }),
    originalCommenterId: integer('original_commenter_id').references(
      () => users.id,
    ),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    prIdx: index('thread_pr_idx').on(t.prId),
    nodeUx: uniqueIndex('thread_pr_node').on(t.prId, t.githubNodeId),
    // "Which threads did this actor open?" — the per-repo reviewer FOOTPRINT counts
    // (`RepoReviewerFootprint.threads`, on every bot listing) and migration 0042's backfill CTE
    // both union on this column, and it had no index at all: every one of those was a full scan
    // of `review_threads`. Added in 0042 (pg 0029).
    originalCommenterIdx: index('thread_original_commenter_idx').on(t.originalCommenterId),
  }),
);

export const reviewComments = sqliteTable(
  'review_comments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    githubNodeId: text('github_node_id').notNull(),
    threadId: integer('thread_id')
      .notNull()
      .references(() => reviewThreads.id),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id),
    authorId: integer('author_id').references(() => users.id),
    // ALWAYS persisted (the Feed renders full comment markdown) — lean storage stopped
    // gating comment/review bodies; only the PR description, diffHunk, commit message and
    // checkRuns stay hydration-only. Nullable for legacy rows written during the 2026-06
    // lean window (hydrated on demand). `excerpt` keeps a short (~160 char) preview for
    // the lean triage path (getMyTurn) and graceful UI degradation.
    body: text('body'),
    excerpt: text('excerpt'),
    diffHunk: text('diff_hunk'),
    // GitHub numeric id (fullDatabaseId) for the #discussion_r<id> deep link.
    databaseId: text('database_id'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    // LIMN FINDINGS ARE BOTS (migration 0151; docs/CLAUDE-REVIEW.md § Limn findings are bots). A
    // comment that is a Limn finding (shared `limnFindingPost`) is stored under the per-poster bot
    // user `limn:<login>` in `authorId`, and the person who posted it is kept HERE. NULL on every
    // other comment. Every "is this my own post" check reads `coalesce(this, author_id)`
    // (db/limn-bots.ts `trueAuthorId`).
    limnPostedByUserId: integer('limn_posted_by_user_id').references(() => users.id),
    // GitHub's id of the REVIEW this comment belongs to (`pullRequestReview.databaseId`; migration
    // 0180). Every inline comment and reply sits in one; an empty review whose every comment is
    // Limn's is Limn's reply wrapper (db/limn-bots.ts `limnReviewVerdict`). NULL until synced.
    reviewDatabaseId: text('review_database_id'),
  },
  (t) => ({
    threadIdx: index('rc_thread_idx').on(t.threadId),
    authorIdx: index('rc_author_idx').on(t.authorId),
    nodeUx: uniqueIndex('rc_pr_node').on(t.prId, t.githubNodeId),
    limnPosterIdx: index('rc_limn_poster_idx').on(t.limnPostedByUserId),
  }),
);

export const prComments = sqliteTable(
  'pr_comments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    githubNodeId: text('github_node_id').notNull(),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id),
    authorId: integer('author_id').references(() => users.id),
    // ALWAYS persisted (the Feed renders full markdown) — see reviewComments.body; nullable
    // only for legacy rows from the 2026-06 lean window.
    body: text('body'),
    // GitHub numeric id (fullDatabaseId) for the #issuecomment-<id> deep link.
    databaseId: text('database_id'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    // The person who posted a Limn finding; `authorId` holds the `limn:<login>` bot. See
    // reviewComments.limnPostedByUserId.
    limnPostedByUserId: integer('limn_posted_by_user_id').references(() => users.id),
  },
  (t) => ({
    prIdx: index('prc_pr_idx').on(t.prId),
    authorIdx: index('prc_author_idx').on(t.authorId),
    nodeUx: uniqueIndex('prc_pr_node').on(t.prId, t.githubNodeId),
    limnPosterIdx: index('prc_limn_poster_idx').on(t.limnPostedByUserId),
  }),
);

export const reviews = sqliteTable(
  'reviews',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    githubNodeId: text('github_node_id').notNull(),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id),
    authorId: integer('author_id').references(() => users.id),
    state: text('state', {
      enum: ['approved', 'changes_requested', 'commented', 'dismissed', 'pending'],
    }).notNull(),
    body: text('body'),
    // GitHub numeric id (fullDatabaseId) for the #pullrequestreview-<id> deep link.
    databaseId: text('database_id'),
    submittedAt: integer('submitted_at', { mode: 'timestamp' }).notNull(),
    // LIMN'S WORK IS BOT WORK (migration 0180; docs/CLAUDE-REVIEW.md § Limn's actions are bots). A
    // review Limn posted (a summary, an approval, the empty wrapper GitHub makes around a reply) is
    // stored under the poster's `limn:<login>` bot in `authorId`; the person is kept HERE. NULL on
    // every other review. "Is this my own review" reads `trueAuthorId(reviews)`.
    limnPostedByUserId: integer('limn_posted_by_user_id').references(() => users.id),
    // THE DISMISSAL (migration 0183), from the PR timeline's ReviewDismissedEvent: when, by whom (the
    // Limn bot for a "Limn withdrew…" one) and GitHub's message. NULL = no dismissal seen. Set only
    // from a received event, never cleared.
    dismissedAt: integer('dismissed_at', { mode: 'timestamp' }),
    dismissedByUserId: integer('dismissed_by_user_id').references(() => users.id),
    dismissalMessage: text('dismissal_message'),
  },
  (t) => ({
    prIdx: index('rv_pr_idx').on(t.prId),
    authorIdx: index('rv_author_idx').on(t.authorId),
    limnPosterIdx: index('rv_limn_poster_idx').on(t.limnPostedByUserId),
    nodeUx: uniqueIndex('reviews_pr_node').on(t.prId, t.githubNodeId),
  }),
);

export const commits = sqliteTable(
  'commits',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sha: text('sha').notNull(),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id),
    authorId: integer('author_id').references(() => users.id),
    committerId: integer('committer_id').references(() => users.id),
    message: text('message'),
    // GitHub's `messageHeadline` (first line, <= 200 chars). Fetched on EVERY walk, not lean-gated,
    // and written only when received: NULL is "not synced yet". Read by My Turn's "Pushed since"
    // card (migration 0072 / pg 0059).
    messageHeadline: text('message_headline'),
    committedAt: integer('committed_at', { mode: 'timestamp' }).notNull(),
    // AI VENDOR SIGNALS from this commit's author / committer (login, name, email) and FULL message
    // (trailers, "Generated with X"), read at sync by shared `detectAiCommitSignals` (migration 0219).
    // JSON `[{vendor, source}]`, verdicts only: the message is still stored only on PERSIST_BODIES
    // and names / emails never are. NULL = not scanned, `[]` = scanned clean.
    aiSignals: text('ai_signals'),
    // A commit Limn made (an AI Fix, a conflict resolution, a branch update, an Implement push;
    // migration 0180): `authorId` holds the poster's `limn:<login>` bot and the person is HERE.
    limnPushedByUserId: integer('limn_pushed_by_user_id').references(() => users.id),
  },
  (t) => ({
    prIdx: index('commit_pr_idx').on(t.prId),
    shaPrUx: uniqueIndex('commit_sha_pr_ux').on(t.sha, t.prId),
  }),
);

// SHA -> string[] of changed paths. Cached forever (SHAs are immutable). Stays
// GLOBAL — content-addressed, identical across tenants.
// ---- BLAST RADIUS: the per-repo CO-CHANGE index (P2) ----
//
// "Which files in this repository does everything else change with?" — the cross-file dependency
// reading the blast-radius fold uses, derived ENTIRELY from data already stored (`pull_requests.
// files` on MERGED pull requests). A real import graph would need file CONTENTS, i.e. a GitHub
// fetch per file, and no board is allowed to do that.
//
// One row per (account, repo). ⚠ Denormalized `accountId` even though it is reachable via
// repoId, like every other anchor table — and it MUST therefore be in `accountScopedTables()`.
// The row is derived, so erasing it loses nothing but a rebuild.
//
// ⚠ IT STORES ONLY THE HUBS, not every path. A path missing from `hubs` is below the bar by
// construction, so the map stays small (measured: 84 paths across 7 real repositories) and no
// consumer has to hold a 50,000-entry object to ask one question.
export const repoFileCoupling = sqliteTable(
  'repo_file_coupling',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repos.id),
    // The degree a path had to reach to be stored: max(this repo's p90, HUB_MIN_DEGREE).
    // ⚠ BOTH HALVES ARE LOAD-BEARING. A p90 alone is exceeded by a tenth of paths BY
    // CONSTRUCTION, so a repository with no coupling at all still manufactures "hubs" — measured,
    // a config repo published 77 of them, eight per-environment copies of one service's .env. The
    // absolute floor took that repo to zero while leaving `redis.go` and `bevy_render/src/lib.rs`
    // standing. Stored per row because it is what the number on screen is compared against.
    hubBar: integer('hub_bar').notNull(),
    // Merged pull requests that CONTRIBUTED (after the per-PR file cap). Below the coverage
    // floor no row is written at all — the index stays silent rather than guessing.
    prCount: integer('pr_count').notNull(),
    // path -> co-change degree, for paths at or above `hubBar` only.
    hubs: text('hubs', { mode: 'json' }).$type<Record<string, number>>().notNull(),
    builtAt: integer('built_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountRepoUx: uniqueIndex('rfc_account_repo').on(t.accountId, t.repoId),
  }),
);

export const commitFiles = sqliteTable('commit_files', {
  sha: text('sha').primaryKey(),
  paths: text('paths', { mode: 'json' }).$type<string[]>().notNull(),
  fetchedAt: integer('fetched_at', { mode: 'timestamp' })
    .notNull()
    .default(sql`(unixepoch())`),
});

// Unified events log -- what the timeline reads.
export const events = sqliteTable(
  'events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    // Denormalized tenant owner (== the repo's accountId) — the lean timeline
    // feed filters on this directly.
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repos.id),
    actorId: integer('actor_id').references(() => users.id),
    prId: integer('pr_id').references(() => pullRequests.id),
    type: text('type', {
      enum: [
        'pr_opened',
        'pr_merged',
        'pr_closed',
        'pr_reopened',
        'pr_ready_for_review',
        'review_submitted',
        'review_comment',
        'pr_comment',
        'commit_pushed',
        // A review was dismissed (migration 0183; TYPE-level only, no CHECK): refTable 'reviews'.
        'review_dismissed',
      ],
    }).notNull(),
    occurredAt: integer('occurred_at', { mode: 'timestamp' }).notNull(),
    refTable: text('ref_table'),
    refId: integer('ref_id'),
    // Stable identity for idempotent upserts: e.g. "pr_opened:<prNodeId>".
    dedupeKey: text('dedupe_key').notNull(),
  },
  (t) => ({
    timeIdx: index('events_time_idx').on(t.occurredAt),
    repoTimeIdx: index('events_repo_time_idx').on(t.repoId, t.occurredAt),
    actorIdx: index('events_actor_idx').on(t.actorId),
    accountIdx: index('events_account_idx').on(t.accountId),
    // Correlated "does this PR have an event since <cutoff>" EXISTS lookups (getWorkspaceInsights
    // open-PR staleness, getOpenPrs, new-since checks, feed joins) filter by pr_id — WITHOUT
    // this they fall back to events_account_idx and scan every account event per PR (O(open PRs
    // × events)). Composite so the occurred_at bound resolves inside the index too.
    prTimeIdx: index('events_pr_idx').on(t.prId, t.occurredAt),
    // Composite so the same dedupeKey can exist once per account (two accounts
    // watching the same repo share GitHub node ids). Upsert conflict target.
    dedupeUx: uniqueIndex('events_account_dedupe').on(t.accountId, t.dedupeKey),
  }),
);

// ---- CI status history (DORA-ish CI metrics) ----
// Append-only log of a PR head's CI-state TRANSITIONS, recorded during sync when a PR's
// CI rollup / failing-check set / head SHA changes vs the last row. The current
// pull_requests.ciStatus is only a snapshot (and checkRuns is lean-gated), so this table
// is what makes real CI failure-RESOLUTION time + failure-reason-by-stage-over-time
// computable. `failingChecks` = the names of the checks failing at that observation (the
// stage-level reasons). `observedAt` is when WE saw it (may lag the actual CI event by up
// to a sync interval).
export const ciStatusEvents = sqliteTable(
  'ci_status_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repos.id),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id),
    headSha: text('head_sha').notNull(),
    status: text('status', {
      enum: ['success', 'failure', 'pending', 'error', 'expected', 'unknown'],
    }).notNull(),
    failingChecks: text('failing_checks', { mode: 'json' }).$type<string[]>(),
    observedAt: integer('observed_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    accountPrObservedIdx: index('cse_account_pr_observed').on(
      t.accountId,
      t.prId,
      t.observedAt,
    ),
    accountRepoObservedIdx: index('cse_account_repo_observed').on(
      t.accountId,
      t.repoId,
      t.observedAt,
    ),
  }),
);

// Append-only AI-spend ledger. Every billable AI operation (LLM completion or Agent-SDK
// run) records ONE row here, so month-to-date usage can be summed across features — the
// per-feature cost columns (claude_reviews / repo_digests / sprint_reports / ai_* in the
// Pro submodule) upsert-overwrite and can't be summed. Read by the spend budget (ai/budget.ts)
// and Reports → AI usage (db/ai-usage-report.ts — tokens, with Claude's cost in ONE unit: US$ on an
// API key, a share of a week on a subscription). `seam` splits summary (cheap completions) vs agent
// (Agent-SDK runs). No FK on pr_id/repo_id — the ledger must survive PR/repo pruning.
export const aiUsage = sqliteTable(
  'ai_usage',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id),
    seam: text('seam', { enum: ['summary', 'agent'] }).notNull(),
    // Which feature spent it: digest / sprint_report / ai_analysis / ci_analysis /
    // claude_review / ai_fix. Free-text so a new feature needs no migration.
    feature: text('feature').notNull(),
    model: text('model').notNull(),
    costUsd: real('cost_usd').notNull(),
    // Nullable: a cancelled run (or a provider that reports no token figure) has none.
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    prId: integer('pr_id'),
    repoId: integer('repo_id'),
    occurredAt: integer('occurred_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    // Which AI provider spent it (ai/provider.ts; migration 0127). Every fold that sums `cost_usd`
    // for the spend budget filters on it — a budget is per provider. Every row before 0127 is Claude's.
    provider: text('provider').notNull().default('claude'),
    // A subscription run's rise in its provider's weekly window, in percent, when the provider
    // reports one (docs/CODEX-PLAN.md § 8.1). Null for Claude, whose share is costed from US$.
    sharePct: real('share_pct'),
  },
  (t) => ({
    accountOccurredIdx: index('au_account_occurred').on(t.accountId, t.occurredAt),
  }),
);

// ---- Auto-merge intents ("arm it and walk away") ----------------------------------------
// One row per (account, PR) recording a STANDING INTENT to merge once the blockers clear.
// Pierre-side, not GitHub's native auto-merge, so it works on repos that don't enable it and
// can offer a rebase-from-trunk step GitHub can't.
//
// The safety property lives in `expectedHeadOid`: arming is consent to merge THAT code. A new
// push moves the head, the watcher notices the mismatch, and the row goes to
// 'disarmed_head_moved' rather than merging commits the user never looked at. `expiresAt` is
// the second backstop — an intent that never becomes mergeable dies rather than lingering.
//
// FKs cascade so a repo/PR delete (deleteRepo) and an account erasure clean up automatically.
export const autoMergeRequests = sqliteTable(
  'auto_merge_requests',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id, { onDelete: 'cascade' }),
    // shared MergeMethod: 'merge' | 'squash' | 'rebase'.
    mergeMethod: text('merge_method', {
      enum: ['merge', 'squash', 'rebase'],
    }).notNull(),
    // Whether to bring a merely-behind branch up to date first, and how. 'none' = wait.
    updateStrategy: text('update_strategy', {
      enum: ['rebase', 'merge', 'none'],
    }).notNull(),
    // The head SHA at arming time — the consent anchor (see above).
    expectedHeadOid: text('expected_head_oid').notNull(),
    // ---- TWO CONSENT/BOOKKEEPING ANCHORS THAT USED TO LIVE IN PROCESS MEMORY ----------------
    //
    // Both were module-level Maps in `merge/auto-merge-runner.ts`. A Map is fine for a hint; it
    // is NOT fine for a fact the watcher DISARMS on, because a restart turns "I know why this
    // happened" into "something unexplained happened" — and the safe direction for an unexplained
    // head move is to disarm. Under `pnpm dev` that is every file save; in cloud it is every
    // deploy.
    //
    // The base branch the user was looking at when they armed. The head pin cannot see a
    // retarget (PATCH pulls/{n} with a new `base` leaves head.sha alone), so the watcher needs a
    // second anchor — and it was reading the SYNCED `pull_requests.base_ref_name` at RUN time,
    // which is not what the user consented to: any sync that corrects that column between arming
    // and a tick reads as a retarget and disarms. NULL on rows armed before this column existed;
    // the guard falls back to the synced ref for those, exactly as before.
    expectedBaseRef: text('expected_base_ref'),
    // The head SHA an in-flight `update-branch` was issued AGAINST. GitHub's update-branch
    // returns 202 with no handle to poll, so the resulting head move lands on a later tick and
    // `isOurUpdateMerge` needs this to tell it apart from a human push. NULL means no update is
    // in flight — which is also the honest answer after a restart that happened before one.
    updateIssuedAgainstOid: text('update_issued_against_oid'),
    // Set at arm time when the base branch had a merge queue: the watcher's terminal action
    // is then "add to the queue", not a direct merge (GitHub refuses PUT .../merge on a
    // queue-protected branch). Re-checked live each tick — a queue disabled after arming
    // falls back to the direct merge.
    viaMergeQueue: integer('via_merge_queue', { mode: 'boolean' }).notNull().default(false),
    // Armed by the workspace's dependency auto-merge setting rather than a click (migration 0093 /
    // pg 0080). NULL/false = a person armed it. A policy intent lands only on a fully green head
    // (mergeStateStatus clean / has_hooks — never 'unstable'), and the UI says it was armed
    // automatically.
    armedByPolicy: integer('armed_by_policy', { mode: 'boolean' }),
    // When the WATCHER added the PR to the merge queue; null until then (and always null for
    // direct-merge intents). Load-bearing for attribution: a PR that merges while this is set
    // resolves 'merged' (the watcher's doing — the toast fires); one a human queued resolves
    // 'disarmed_blocked' like any outside merge.
    enqueuedAt: integer('enqueued_at', { mode: 'timestamp' }),
    // shared ArmedMergeState.
    state: text('state', {
      enum: [
        'armed',
        'merged',
        'disarmed_head_moved',
        'disarmed_blocked',
        'expired',
        'failed',
      ],
    }).notNull(),
    armedAt: integer('armed_at', { mode: 'timestamp' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
    lastCheckedAt: integer('last_checked_at', { mode: 'timestamp' }),
    // Why it is in its current state ('required reviews missing', 'head moved abc→def').
    lastReason: text('last_reason'),
    // shared ArmedMergePhase — the MACHINE-READABLE half of `lastReason`, written by the same
    // watcher call that writes the prose so the two can never disagree. It describes a LIVE
    // intent only: every terminal outcome is already a `state` member, and duplicating them
    // here would give a finished card two sources of truth, so the watcher nulls the phase on
    // every resolve. Null also means "we can't honestly characterise this wait" (an unknown
    // merge state, an unconfirmable base) — the client falls back to `lastReason` there.
    phase: text('phase', {
      enum: [
        'pending_first_check',
        'waiting_conflicts',
        'waiting_behind',
        'updating_rebase',
        'updating_merge',
        'awaiting_checks',
        'awaiting_review',
        'blocked_protection',
        'enqueuing',
        'queued',
        // Limn's own per-repo hold — NOT GitHub's merge queue. See ArmedMergePhase in shared.
        'queued_local',
        'merging',
        'retrying',
        // The back-off: checks failed, no GitHub call until the synced CI is green again.
        'checks_failed',
      ],
    }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    // One armed request per PR per tenant — the upsert conflict target. Re-arming a PR
    // OVERWRITES the previous row (including a terminal one), so history is not kept here;
    // an armed intent is current state, not a log.
    accountPrUx: uniqueIndex('amr_account_pr').on(t.accountId, t.prId),
    accountIdx: index('amr_account_idx').on(t.accountId),
    // The watcher's scan: "every still-armed row", cheapest as an indexed state probe.
    stateIdx: index('amr_state_idx').on(t.state),
  }),
);

// ---- Dependency auto-merge: PRs the reader took back (migration 0093 / pg 0080) ----------
// One row per (account, PR) whose auto-merge intent a PERSON cancelled. The dependency setting
// (`workspaces.dependency_auto_merge`) never arms a PR with a row here, whatever its head does
// next: a cancel is a "no" the policy must not overrule. A child of `pull_requests` (cascade),
// in `accountScopedTables()` and both delete paths.
export const autoMergePolicySkips = sqliteTable(
  'auto_merge_policy_skips',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // No single-column FK: the COMPOSITE declaration below (tenancy as a constraint).
    prId: integer('pr_id').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountPrUx: uniqueIndex('amps_account_pr').on(t.accountId, t.prId),
    prAccountFk: foreignKey({
      name: 'amps_pr_account_fk',
      columns: [t.prId, t.accountId],
      foreignColumns: [pullRequests.id, pullRequests.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- Dependency automation: what it did (migration 0147) ----------------------------------
// One row per (account, PR, head, action) the dependency automation TOOK — an approval, a request
// for the bot to rebase, an AI conflict run. CLAIMED (inserted as 'running') BEFORE the GitHub
// write, so a second tick cannot write twice; a failure is recorded ('failed' + `detail`) and NEVER
// retried at that head. It is also the log Pending → Dependencies shows ("What automation did").
// `resultSha` is the commit an AI run pushed: the head that must be GREEN (not merely not red)
// before the automation approves or arms it. A child of `pull_requests` (composite FK, cascade), in
// `accountScopedTables()` and both delete paths.
export const dependencyAutomationActions = sqliteTable(
  'dependency_automation_actions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // No single-column FK: the COMPOSITE declaration below (tenancy as a constraint).
    prId: integer('pr_id').notNull(),
    headSha: text('head_sha').notNull(),
    // 0162 added 'ai_fix', 'arm_merge', 'merge_landed' (plain text, no CHECK).
    action: text('action', {
      enum: ['approve', 'rebase_request', 'ai_resolve', 'ai_fix', 'arm_merge', 'merge_landed'],
    }).notNull(),
    // 0162 added 'skipped': a teammate's Limn holds the head (`limn/deps`). Not an attempt — a later
    // claim at the same head TAKES the row over (`claimAction`).
    state: text('state', { enum: ['running', 'done', 'failed', 'skipped'] }).notNull(),
    detail: text('detail'),
    resultSha: text('result_sha'),
    // 'skipped' rows (migration 0162): the teammate's GitHub login, and whether their line said they
    // HANDLED this head (a finished action) rather than are handling it now.
    teammateLogin: text('teammate_login'),
    teammateHandled: integer('teammate_handled', { mode: 'boolean' }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    // THE CLAIM: one action of a kind per head, ever.
    claimUx: uniqueIndex('daa_account_pr_head_action').on(t.accountId, t.prId, t.headSha, t.action),
    accountCreatedIdx: index('daa_account_created_idx').on(t.accountId, t.createdAt),
    prAccountFk: foreignKey({
      name: 'daa_pr_account_fk',
      columns: [t.prId, t.accountId],
      foreignColumns: [pullRequests.id, pullRequests.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- Default-branch commits ("is trunk green?") -----------------------------------------
// The recent commits on each repo's DEFAULT branch, with the CI state observed for each. Not
// derivable from `commits`, which is PR-scoped (a commit merged via squash never appears
// there under its trunk SHA). Small and bounded: the branch sync keeps only a recent window
// per repo. `accountId` is denormalized for isolation exactly like events/pullRequests.
//
// `authorUserId` is a nullable link to the global `users` row when the commit author maps to
// a GitHub account; `authorName`/`authorAvatarUrl` carry the raw git identity for the many
// trunk commits (merge commits, bot pushes, non-GitHub emails) that don't.
export const branchCommits = sqliteTable(
  'branch_commits',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    sha: text('sha').notNull(),
    messageHeadline: text('message_headline').notNull(),
    authorUserId: integer('author_user_id').references(() => users.id),
    authorName: text('author_name'),
    authorAvatarUrl: text('author_avatar_url'),
    committedAt: integer('committed_at', { mode: 'timestamp' }).notNull(),
    // Same enum as pullRequests.ciStatus; nullable because a just-pushed commit has no
    // status yet (distinct from an explicit 'unknown').
    ciStatus: text('ci_status', {
      enum: ['success', 'failure', 'pending', 'error', 'expected', 'unknown'],
    }),
    // The checks that were FAILING on this commit (state 'failure' | 'error' only) — never the
    // passing contexts, so a green commit stores NULL and its row stays exactly as small as it
    // is today. Same object the PR checks UI renders, plus the workflow name, so the two
    // surfaces speak ONE vocabulary.
    //
    // NOT lean-gated (unlike pullRequests.checkRuns, which is): this is names-only metadata,
    // capped per commit by the writer, and there is NO hydrate-on-demand path for a trunk
    // commit — it belongs to no PR, so gating it would simply delete the feature in cloud
    // rather than make it lazy. Follows the ci_status_events.failing_checks precedent, which is
    // written unconditionally for the same reason.
    //
    // NOTE: the SAME column name as ci_status_events.failing_checks but a DIFFERENT shape (that
    // one is string[] — bare names for the CI metrics log; this one is the full render payload).
    // The $type<>() makes the difference a compile-time fact at every call site.
    failingChecks: text('failing_checks', { mode: 'json' }).$type<
      BranchCheckRun[]
    >(),
    // The PR this commit landed from (GraphQL Commit.associatedPullRequests), or null for a
    // direct push to trunk. Stored as a plain NUMBER, deliberately NOT a pull_requests FK:
    //  (a) the PR is often not synced when the commit is observed (squash-merged before the
    //      backfill window, or the repo was added later),
    //  (b) a stored id would go stale the moment that PR's subtree is re-synced, and
    //  (c) a real FK would drag this table into BOTH delete paths.
    // The read layer resolves the number to a local id per request, scoped by
    // (accountId, repoId) — a PR number is unique only WITHIN a repo.
    prNumber: integer('pr_number'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    // Idempotent upsert target — a re-sync of the same window must update CI state in place,
    // not duplicate the commit.
    accountRepoShaUx: uniqueIndex('bc_account_repo_sha').on(
      t.accountId,
      t.repoId,
      t.sha,
    ),
    // The read: one repo's window, newest first.
    accountRepoTimeIdx: index('bc_account_repo_time').on(
      t.accountId,
      t.repoId,
      t.committedAt,
    ),
    accountIdx: index('bc_account_idx').on(t.accountId),
  }),
);

// ---- Default-branch ("trunk") CI TRANSITION log ----
// The trunk twin of `ciStatusEvents`, and it exists for exactly the reason that table does:
// `branch_commits.ciStatus` is UPDATED IN PLACE by the branch snapshot's upsert, so a commit
// that turns red hours after it landed carries no record of WHEN it turned red — the only
// timestamps on that row are `committedAt` (git commit time) and `createdAt` (first insertion).
// Presenting either as "trunk CI failed at" would be a quiet lie, so the observation gets its
// own append-only row here.
//
// Written by `sync/branch-status.ts` at the end of every repo walk, ONLY on a transition (the
// status / head sha / failing-check name set differs from this repo's last row) and ONLY on a
// POSITIVE statement from GitHub — an `unknown` rollup, which is also what `graphqlTolerant`
// yields when a partial response NULLs the selection, records nothing. Strictly non-fatal: a
// failure here must never cost the branch snapshot that just succeeded.
//
// `observedAt` is when WE saw it, never GitHub's completion time (the branch query selects no
// `completedAt`), so any UI wording must say "detected", not "failed at".
//
// Bounded by its OWN per-repo trim, not by the retention sweep: `pruneOldData` anchors everything
// to a parent PR's `updatedAt`, and a trunk row has no PR. ⚠ That trim is HYBRID, like
// `branch_commits`' — the newest TRUNK_CI_EVENT_WINDOW rows ∪ everything inside FEED_WINDOW_DAYS
// (`staleTrunkCiEventIds`) — because a pure count bound silently evicted the failure rows the Feed
// reads on repos that sync faster than the read window elapses, and a pure age bound would wipe a
// dormant repo's whole log. FKs CASCADE so a repo delete / account erasure cleans up regardless
// (both also delete explicitly, so the guarantee never rests on `foreign_keys=ON`).
//
// NOTE: `failing_checks` is `BranchCheckRun[]` here — the SAME shape as `branch_commits`
// (the trunk vocabulary), and deliberately NOT the bare `string[]` of `ci_status_events`.
// The $type<>() makes the difference a compile-time fact at every call site.
export const trunkCiStatusEvents = sqliteTable(
  'trunk_ci_status_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    // The default branch this observation is about, as GitHub named it at the time. Nullable
    // because a partial response can null `defaultBranchRef.name` while still carrying the
    // target's oid + rollup — the branch NAME is display sugar, the sha is the identity.
    branchName: text('branch_name'),
    headSha: text('head_sha').notNull(),
    status: text('status', {
      enum: ['success', 'failure', 'pending', 'error', 'expected', 'unknown'],
    }).notNull(),
    failingChecks: text('failing_checks', { mode: 'json' }).$type<BranchCheckRun[]>(),
    observedAt: integer('observed_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    // The read (the Feed builder) and the trim: one repo's log, newest first.
    accountRepoObservedIdx: index('tcse_account_repo_observed').on(
      t.accountId,
      t.repoId,
      t.observedAt,
    ),
    accountIdx: index('tcse_account_idx').on(t.accountId),
  }),
);

export const syncState = sqliteTable('sync_state', {
  repoId: integer('repo_id')
    .primaryKey()
    .references(() => repos.id),
  lastFullSyncAt: integer('last_full_sync_at', { mode: 'timestamp' }),
  lastIncrementalSyncAt: integer('last_incremental_sync_at', {
    mode: 'timestamp',
  }),
  lastSyncStatus: text('last_sync_status'),
  lastSyncError: text('last_sync_error'),
  // Set while a completed FULL walk still owes the one-time CI-history backfill (migration 0156;
  // sync/ci-history-pending.ts). Cleared once it ran; NULL = nothing owed.
  ciHistoryPendingAt: integer('ci_history_pending_at', { mode: 'timestamp' }),
});

// ---- Claude Review (agentic PR review) ----
// One row per review run. Re-reviewing a PR inserts a new row (history kept,
// keyed by head SHA via cr_pr_sha_idx). Claude's summary/verdict are read-only
// reference; the user authors `userBody`/`userVerdict` which is what gets posted.
// Local-only feature (force-disabled in cloud), but `accountId` is stamped for
// consistency (always the local account).
export const claudeReviews = sqliteTable(
  'claude_reviews',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id),
    headSha: text('head_sha').notNull(),
    status: text('status', {
      enum: ['queued', 'running', 'succeeded', 'failed', 'cancelled'],
    }).notNull(),
    // The model id the run was stored with. Deliberately NO drizzle `enum:` — the column has
    // always been plain text in the database (no CHECK, no pg enum), and a TS-only enum made the
    // row type lie about rows from a RETIRED model (the old Opus 4.8's runs are still here). The
    // offered list lives once, in packages/shared `CLAUDE_REVIEW_MODELS`, which the generate route
    // validates against; retiring a model no longer edits the schema.
    model: text('model').notNull(),
    // Which AI provider ran it ('claude' | 'codex'; migration 0128). NULL on older rows reads as
    // Claude unless `model` is a Codex id (packages/shared `aiRunProvider`). `model` is what RAN.
    provider: text('provider'),
    // The reasoning effort the run used ('low' … 'max', the provider's own word; migration 0130).
    // NULL on older rows and until the run starts.
    effort: text('effort'),
    // Null until the agent decides whether it explored the worktree.
    scope: text('scope', { enum: ['diff_only', 'worktree'] }),
    // The deterministic router's decision (skip/diff_only/worktree) + its inputs,
    // recorded BEFORE the agent runs (or when the user forces a mode). `scope` above
    // is the AGENT's self-report; a row with reviewMode 'diff_only' but scope
    // 'worktree' is the agent flagging it needed a deeper review. Null on pre-routing
    // rows. See review/routing.ts.
    reviewMode: text('review_mode', { enum: ['skip', 'diff_only', 'worktree'] }),
    routeReason: text('route_reason', { mode: 'json' }).$type<ReviewRouteReason>(),
    // Claude's output (read-only; never edited in place).
    summary: text('summary'),
    verdict: text('verdict', {
      enum: ['COMMENT', 'REQUEST_CHANGES', 'APPROVE'],
    }),
    // The user-authored review body + verdict that actually get posted.
    userBody: text('user_body'),
    userVerdict: text('user_verdict', {
      enum: ['COMMENT', 'REQUEST_CHANGES', 'APPROVE'],
    }),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    // Cache-token split (a multi-turn run's input is mostly cache reads — the hidden
    // cost driver the plain input_tokens column hid). Null when not captured.
    cacheReadTokens: integer('cache_read_tokens'),
    cacheCreationTokens: integer('cache_creation_tokens'),
    numTurns: integer('num_turns'),
    // Full (noise-stripped) diff size in chars + whether the diff-size cap truncated
    // the prompt — for A/B cost comparison of capped vs uncapped runs.
    diffBytes: integer('diff_bytes'),
    diffCapped: integer('diff_capped', { mode: 'boolean' }),
    error: text('error'),
    // Noise files (lockfiles/generated) stripped from the diff before review.
    excludedFiles: text('excluded_files', { mode: 'json' }).$type<string[]>(),
    // GitHub review id + when it was posted (null until posted).
    postedReviewId: text('posted_review_id'),
    postedAt: integer('posted_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    finishedAt: integer('finished_at', { mode: 'timestamp' }),
    // The optional user stories the run was given — stored at QUEUE time so a failed or
    // cancelled run still prefills the panel. An ARRAY since several tickets (no migration: a run
    // from before stored ONE object, and readers go through shared `storedList`). Null when none
    // was given. Migration 0070 (pg 0057).
    ticket: text('ticket', { mode: 'json' }).$type<ClaudeReviewTicket | ClaudeReviewTicket[]>(),
    // The server-validated assessment against `ticket` — an ARRAY index-aligned with it (one
    // object on older runs). Each element also holds its `posted` record once that ticket's
    // analysis was posted as a PR comment. Null without a ticket or on a run that did not succeed.
    ticketAssessment: text('ticket_assessment', { mode: 'json' }).$type<ClaudeTicketAssessment | ClaudeTicketAssessment[]>(),
    // What this run found about the PREVIOUS succeeded review's findings (addressed / partly /
    // not / no longer applies / not checked), with the prior review id + head. Null when there was
    // no earlier review with findings to check.
    followUp: text('follow_up', { mode: 'json' }).$type<ClaudeReviewFollowUpRecord>(),
    // WHO STARTED THE RUN: 'manual' (a click) or 'auto' (the Pro per-workspace auto-review sweeper,
    // for a newly opened human PR). Core because the AI reviews tab labels an auto run (an auto
    // run is owned like a manual one). Migration 0071 (pg 0058); existing rows are 'manual'.
    trigger: text('trigger', { enum: ['manual', 'auto'] }).notNull().default('manual'),
    // Every OTHER open review thread on the PR (people and other review bots — never Limn's own
    // posted findings, which the follow-up covers) and what the run found: is the comment right,
    // and has the code dealt with it. Null on runs from before the field, or a run that did not
    // succeed / skipped. Migration 0076 (pg 0063).
    threadAssessments: text('thread_assessments', { mode: 'json' }).$type<ClaudeThreadAssessment[]>(),
    // THE COMMENT HALF OF THE AUTO RE-REVIEW KEY: the newest qualifying review-thread comment (not
    // Limn's own) this run saw when it loaded the threads. A newer one re-triggers an auto review on
    // the same head. Null ⇒ read the row's `created_at` (older rows, or a run that failed before
    // loading threads). Migration 0076 (pg 0063).
    commentsThrough: integer('comments_through', { mode: 'timestamp' }),
    // FAILED CI ON THE REVIEWED HEAD: the head's CI state when the run looked and, per failing
    // check, Claude's diagnosis (or the server's 'not_checked' and why). Null on runs from before
    // the field, a skip, a run that did not succeed, or one whose checks could not be read.
    // Migration 0077 (pg 0064).
    ciFailures: text('ci_failures', { mode: 'json' }).$type<ClaudeCiFailuresRecord>(),
    // WHAT AUTO-POSTING DID WITH THIS RUN (migration 0087 / pg 0074): written once, by the claim in
    // review/claude-review/auto-post.ts (`status: 'posting'` BEFORE any GitHub call, so a crash
    // mid-post can never lead to a retry), then settled to posted / partial / failed / skipped.
    // NULL = auto-posting never looked at this run (a manual run, or the switch was off).
    autoPost: text('auto_post', { mode: 'json' }).$type<ClaudeAutoPostRecord>(),
    // The REFERENCE-LIBRARY passages the run used (docs/REFERENCE-DOCS.md § Use in reviews), each
    // server-checked: the link names a built section of the workspace's library and the quote is in it.
    // NULL = the run did not read the library (switch off, empty library, older row). Migration 0117
    // (pg 0104).
    docReferences: text('doc_references', { mode: 'json' }).$type<ReviewDocReference[]>(),
    // The OPEN POINTS of the PR's tickets the run was given, each with the code the reviewer tied to it
    // (docs/CLAUDE-REVIEW.md § Open points; shared `ClaudeReviewOpenPoints`). Never part of the verdict
    // or the counts. NULL = the tickets had none (or an older row). Migration 0171.
    openPoints: text('open_points', { mode: 'json' }).$type<ClaudeReviewOpenPoints>(),
    // THE PUSH SUMMARY (docs/CLAUDE-REVIEW.md § Push summaries; shared `PrPushSummary`): a FULL review's
    // short summary of the pushes it covers — from `pushSummaryFromSha` EXCLUSIVE (the previous full
    // review's head; NULL = the PR's first commit) to this row's `headSha`. Model text, plain text only.
    // NULL = none asked (an unmoved head, a replies pass, an older row). Migration 0172.
    pushSummary: text('push_summary'),
    pushSummaryFromSha: text('push_summary_from_sha'),
    // DORMANT (2026-11-01): the review plan was measured, did not help, and was removed. Never written
    // or read; kept because migration 0150 added it.
    coverage: text('coverage', { mode: 'json' }),
    // The other code the run READ, read-only (docs/CLAUDE-REVIEW.md § Related repos): ticket peers and
    // related repos' companion changes, only those that were checked out. NULL = none (or an older
    // row). Migration 0131.
    peersRead: text('peers_read', { mode: 'json' }).$type<ReviewPeerRead[]>(),
    // A FROM-SCRATCH run (`GenerateReviewBody.fresh`): it read no earlier review — no follow-up, no
    // settled list, no carried thread judgements. true on such a run; NULL otherwise (migration 0133).
    fresh: integer('fresh', { mode: 'boolean' }),
    // "REVIEW AND POST" (migration 0161): a MANUAL run the reader started with "Review and post" —
    // posted under the auto-post rules when it (a pair: both halves) ends. true on such a run (both
    // halves of a pair); NULL otherwise ("Review only", every auto run).
    postOnFinish: integer('post_on_finish', { mode: 'boolean' }),
    // WHAT THE TEAM CLAIM DID FOR THIS RUN (migration 0134; review/claude-review/team-claim.ts): the
    // GitHub status line it posted ("Marked on GitHub"), or why it ran without one. NULL = no claim
    // was attempted (a manual run, or before team claims were always on).
    teamClaim: text('team_claim', { mode: 'json' }).$type<ClaudeTeamClaimRecord>(),
    // A CLAUDE + CODEX PAIR (migration 0135; docs/CLAUDE-REVIEW.md § Claude + Codex): `pairId` = the
    // FIRST run's id, on both halves; `pairRole` 'first' | 'second'; `pairDropped` = the second run's
    // findings dropped in code as repeats of the first's. NULL on every ordinary run.
    pairId: integer('pair_id'),
    pairRole: text('pair_role', { enum: ['first', 'second'] }),
    pairDropped: integer('pair_dropped'),
    // THE PAIR'S ONE REVIEW (migration 0137; review/claude-review/pair-consolidate.ts): on the pair's
    // FIRST row only, written ONCE when the pair ends — the consolidated summary, the code verdict,
    // each kept finding's source, the merged-away duplicates and the half that did not finish.
    // NULL on every other row, on a pair still running, and on a pair from before the column (read as
    // the two halves joined in code).
    pairConsolidation: text('pair_consolidation', { mode: 'json' }).$type<ClaudeReviewPairConsolidation>(),
    // A REPLIES PASS (review/claude-review/replies-check.ts): 'replies' on a run that judged only
    // people's replies on Limn's own posted findings; NULL on every full review (migration 0136).
    // ⚠ Every "the latest review" / "a run at this head" reader filters `kind IS NULL`.
    // 'teammate' (migration 0160; db/teammate-reviews.ts): a review a TEAMMATE'S Limn posted to GitHub,
    // imported read-only. Never a run of the reader's: every own-runs reader excludes it.
    kind: text('kind', { enum: ['replies', 'teammate'] }),
    // A REPLIES PASS's not-approved reason (migration 0145; review/claude-review/replies-outcome.ts):
    // `{heldReason, text}`, written when the pass ends while the workspace's auto verdict is on and
    // the outcome is not an approval. NULL on every full review (its reason rides `auto_post`, or is
    // computed on read).
    verdictReason: text('verdict_reason', { mode: 'json' }).$type<ClaudeNotApproved>(),
    // A TEAMMATE'S POSTED REVIEW (`kind = 'teammate'`, migration 0160; db/teammate-reviews.ts): the
    // teammate who posted it, the GitHub review's node id (the import's key; a partial unique index on
    // (account_id, pr_id, source_review_node_id) in the .sql), and what its hidden marker said. NULL on
    // every run of the reader's own.
    sourceUserId: integer('source_user_id').references(() => users.id),
    sourceReviewNodeId: text('source_review_node_id'),
    teammate: text('teammate', { mode: 'json' }).$type<TeammateReviewRecord>(),
    // On a TEAMMATE review only (migration 0164; review/claude-review/teammate-lift.ts): the reader's
    // Limn's ONE attempt to dismiss this teammate's standing Request changes. Claimed NULL →
    // 'dismissing' BEFORE the GitHub write, settled 'dismissed' / 'failed'; never retried. The import
    // never writes it.
    teammateLift: text('teammate_lift', { mode: 'json' }).$type<TeammateLiftRecord>(),
    // SEEN (migration 0168; docs/BACKEND.md § My Turn): when the reader first had this run on screen
    // in the PR's AI Review tab after it finished (a pair: every half is stamped). NULL = not seen,
    // so the run can be a `claude_review` My Turn card. One writer, `markClaudeReviewSeen`; set once.
    seenAt: integer('seen_at', { mode: 'timestamp' }),
  },
  (t) => ({
    prIdx: index('cr_pr_idx').on(t.prId),
    prShaIdx: index('cr_pr_sha_idx').on(t.prId, t.headSha),
    accountIdx: index('cr_account_idx').on(t.accountId),
    // Parent key of `claude_review_chat_messages`' composite tenancy FK (migration 0073 / pg
    // 0060). `id` is the primary key, so this is never a lookup index.
    idAccountUx: uniqueIndex('claude_reviews_id_account').on(t.id, t.accountId),
  }),
);

// One row per line-level finding. Claude's wording is read-only; only `included`
// (the user's tick) mutates. `anchored` false ⇒ couldn't map onto an addable diff
// line, so it can't post as an inline comment.
export const claudeReviewFindings = sqliteTable(
  'claude_review_findings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    reviewId: integer('review_id')
      .notNull()
      .references(() => claudeReviews.id),
    path: text('path').notNull(),
    line: integer('line'),
    side: text('side', { enum: ['LEFT', 'RIGHT'] })
      .notNull()
      .default('RIGHT'),
    severity: text('severity', {
      enum: ['blocker', 'warning', 'nit', 'question', 'praise'],
    }).notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    // The user's reworded version of the finding (markdown). When set and the
    // finding is included, this is posted verbatim instead of `body`.
    editedBody: text('edited_body'),
    suggestion: text('suggestion'),
    // The unified-diff hunk this finding covers, captured at review time, to show
    // the code in context in the UI. Null for older runs / unanchored findings.
    diffHunk: text('diff_hunk'),
    anchored: integer('anchored', { mode: 'boolean' }).notNull().default(true),
    // Whether the finding's file is part of the PR diff. true ⇒ an unanchored finding
    // posts inline on the file's first change; false ⇒ outside the diff → posts as a
    // standalone PR-level comment. Defaults true (back-compat: pre-existing findings).
    fileInDiff: integer('file_in_diff', { mode: 'boolean' }).notNull().default(true),
    included: integer('included', { mode: 'boolean' }).notNull().default(false),
    postedAt: integer('posted_at', { mode: 'timestamp' }),
    githubCommentId: text('github_comment_id'),
    // How a posted comment was attached: 'inline' (a review comment on a diff line)
    // or 'pr_comment' (a standalone PR-level issue comment, for an unanchored
    // finding posted individually). Null until posted; drives the correct GitHub
    // permalink (#discussion_r vs #issuecomment).
    postedCommentKind: text('posted_comment_kind', {
      enum: ['inline', 'pr_comment'],
    }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    // When this finding RE-RAISES a still-open finding from the previous review: that finding's
    // id. ⚠ A SOFT REFERENCE, NO FK, ON PURPOSE: it always points at a finding of the SAME PR, and
    // retention.ts + deleteRepo (queries.ts) delete a PR's findings in ONE
    // `inArray(reviewId, …)` statement — an FK would add delete-ordering risk for no safety the
    // writer (the plugin, which only links ids it just loaded for this PR) does not already give.
    // Migration 0070 (pg 0057).
    priorFindingId: integer('prior_finding_id'),
    // The specialist angle that raised it on a DEEP (worktree) review — `ClaudeFindingLens`:
    // 'design' | 'tests' | 'impact' | 'accessibility' | 'security' | 'performance'. NULL is a
    // general finding (every diff-only finding and every row before migration 0075 / pg 0062).
    lens: text('lens'),
    // A LEGACY STORY FINDING: made by the server from the run's user-story assessment, never by the
    // model — and no longer written at all (stories moved to the ticket review, review/ticket-review/;
    // these rows are read-only history). `story_index` is the ticket's 0-based
    // position on the run; `story_ref` the criterion's ref ('AC2') or a not-done item's ('M1').
    // Both NULL on an ordinary finding and on every row before migration 0079 / pg 0066. Read
    // together: a row has both or neither.
    storyIndex: integer('story_index'),
    storyRef: text('story_ref'),
    // true = auto-posting put this finding on GitHub (migration 0087 / pg 0074); NULL/false = a
    // person did, or it is not posted. Display only ("Posted automatically").
    postedAuto: integer('posted_auto', { mode: 'boolean' }),
    // AUTO RESOLVE (migration 0091 / pg 0078): a Limn-posted inline finding whose thread a later
    // review's follow-up judged addressed / no longer applies is replied to and resolved, ONCE.
    // `autoResolve` is the FindingAutoResolveRecord, claimed by compare-and-set from NULL before
    // any GitHub write and never retried; `autoResolvedAt` is set when the resolve went through.
    autoResolvedAt: integer('auto_resolved_at', { mode: 'timestamp' }),
    autoResolve: text('auto_resolve', { mode: 'json' }).$type<FindingAutoResolveRecord>(),
    // PUSHBACK (migration 0092 / pg 0079): when a later AUTO review disagrees with a person's reply
    // on this finding's thread, the ONE reply it posted there. FindingPushbackRecord, claimed by
    // compare-and-set from NULL before any GitHub write — at most one per thread, ever, never retried.
    pushback: text('pushback', { mode: 'json' }).$type<FindingPushbackRecord>(),
    // REMINDER (migration 0110 / pg 0097): the latest "Post reminder" of this already-posted finding —
    // ClaudeFindingReminder. Display + dedupe only: posted-state.ts counts its comment as claimed, so it
    // is never read as another finding's post. NULL = none.
    reminder: text('reminder', { mode: 'json' }).$type<ClaudeFindingReminder>(),
    // The reference-library sections this finding rests on, server-checked (migration 0117 / pg 0104).
    // NULL = none.
    docCitations: text('doc_citations', { mode: 'json' }).$type<ReferenceDocCitation[]>(),
    // A CLAUDE + CODEX PAIR'S DUPLICATE (migration 0137): the id of the finding kept in this one's
    // place when the pair was consolidated (the other half made the same point). A soft reference to
    // a finding of the same pair (no FK, like `prior_finding_id`). A merged-away finding stays here
    // but is NEVER shown, posted, counted in a verdict or sent to AI Fix; the next follow-up of its
    // provider follows up the kept one instead. NULL on every other finding.
    mergedInto: integer('merged_into'),
    // A TEAMMATE'S POSTED FINDING (migration 0160): the GitHub comment's node id it was rebuilt from —
    // the import's key (partial unique (review_id, source_comment_node_id) in the .sql). NULL otherwise.
    sourceCommentNodeId: text('source_comment_node_id'),
    // SAME ISSUE (migration 0224; docs/CLAUDE-REVIEW.md § Same issue): the other items of this run the
    // reviewer said describe the same defect — keys ('thread:<id>', 'finding:<earlier finding id>')
    // resolved by the server from the refs the run was shown, unknown ones dropped. NULL = none named.
    sameIssue: text('same_issue', { mode: 'json' }).$type<string[]>(),
  },
  (t) => ({ reviewIdx: index('crf_review_idx').on(t.reviewId) }),
);

// ---- Claude Review chat (CORE table, written by the Pro plugin) ----
// One row per chat MESSAGE about one succeeded review: a general thread (`finding_id` NULL) and
// one thread per finding. The transcript a model sees is REBUILT SERVER-SIDE from these rows on
// every turn, so a client can never inject a prior "assistant" turn. Chat is never carried across
// reviews: a new review of the same PR starts empty, and an older review's threads stay with it.
// ⚠ BOTH DELETE PATHS (deleteRepo in queries.ts, deletePrSubtree in retention.ts) delete these
// rows BEFORE the findings and runs they reference, plus eraseAccountData + accountScopedTables().
// `review_id` arrives in a request PATH, so tenancy is STRUCTURAL: a composite FK against
// claude_reviews(id, account_id). Migration 0073 (pg 0060). Twin: schema.pg.ts.
export const claudeReviewChatMessages = sqliteTable(
  'claude_review_chat_messages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    reviewId: integer('review_id').notNull(),
    // NULL = the review's general thread; else the finding this thread is about (a finding of
    // THIS review — the route checks it before any write).
    findingId: integer('finding_id').references(() => claudeReviewFindings.id, {
      onDelete: 'cascade',
    }),
    role: text('role', { enum: ['user', 'assistant'] }).notNull(),
    content: text('content').notNull(),
    // Assistant rows only: the model that answered, what the turn cost, its tokens.
    model: text('model'),
    // Which AI provider ran it ('claude' | 'codex'; migration 0128). NULL on older rows reads as
    // Claude unless `model` is a Codex id (packages/shared `aiRunProvider`). `model` is what RAN.
    provider: text('provider'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    // "EXPLAIN THESE" turns (migration 0095 / pg 0082). `pins` on a USER row: the findings / story
    // items the reader sent to the chat — references plus the label the server built from the stored
    // rows (never client text). `explanations` on the ASSISTANT row: one card per pin, validated
    // against those pins before it is stored. Both NULL on a plain question and answer.
    pins: text('pins', { mode: 'json' }).$type<ClaudeReviewChatPin[]>(),
    explanations: text('explanations', { mode: 'json' }).$type<ClaudeReviewChatExplanation[]>(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    threadIdx: index('crcm_thread_idx').on(t.reviewId, t.findingId, t.id),
    accountIdx: index('crcm_account_idx').on(t.accountId),
    reviewAccountFk: foreignKey({
      name: 'crcm_review_account_fk',
      columns: [t.reviewId, t.accountId],
      foreignColumns: [claudeReviews.id, claudeReviews.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- Ticket review (CORE, local-only like the rest of Claude Review) ----
// One review per TICKET, across every pull request that names it — the user-story half Claude
// Review used to do inside each PR's own run (`claude_reviews.ticket` / `ticket_assessment` / the
// `story_*` finding columns, now LEGACY and read-only). Three tables, migration 0080 (pg 0067):
//
//   ticket_reviews         one row per run, history kept (no unique on the ident). `fingerprint`
//                          is what the run judged — sha256 over the version, the story's hash and
//                          every member's (pr, head, state) — and "is it current?" compares it with
//                          one rebuilt from the synced heads (review/ticket-review/fingerprint.ts).
//   ticket_review_members  the EXACT PR set a run judged. Drives currency and "which runs is this
//                          PR on" (index (account_id, pr_id)).
//   ticket_review_items    one row per unmet / partly met criterion or missing item — what can be
//                          posted. `prior_item_id` links a re-raise to the previous run's item so
//                          it is never posted twice.
//
// `workspace_id` is the workspace of the PR that STARTED the run (the daily cap counts against it).
// No FK on it: a deleted workspace re-homes its repos, and its old runs simply stop counting.
// `origin_pr_id`, `owner_pr_id`, `posted_pr_id` and `prior_item_id` are SOFT references (no FK) —
// the delete paths null `owner_pr_id` for a deleted PR and leave history otherwise intact.
//
// Run and item ids arrive in request PATHS, so the children's tenancy is STRUCTURAL: composite FKs
// against ticket_reviews(id, account_id); a member's PR likewise against pull_requests(id,
// account_id). ⚠ BOTH DELETE PATHS (deleteRepo, retention's deletePrSubtree) clear member rows for
// the deleted PRs and then any run left with no members (db/ticket-review-prune.ts), plus
// eraseAccountData + accountScopedTables(). Twin: schema.pg.ts.
export const ticketReviews = sqliteTable(
  'ticket_reviews',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    // '<provider>:<root>#<KEY>' (shared `parseTicketIdent`). An older 'manual:<prId>:<sha8>' row is a
    // pasted story from before that feature was removed: dormant, never listed or re-checked.
    ticketIdent: text('ticket_ident').notNull(),
    // Display only.
    ticketKey: text('ticket_key'),
    ticketTitle: text('ticket_title'),
    // The story exactly as judged (fenced into the prompt). Null on a run refused before reading it.
    ticketSnapshot: text('ticket_snapshot', { mode: 'json' }).$type<ClaudeReviewTicket>(),
    // sha256(title | description | acceptance criteria) of the snapshot.
    ticketHash: text('ticket_hash'),
    // sha256(TICKET_REVIEW_VERSION | ticket_hash | sorted "prId:headSha:state"). Null until prepared.
    fingerprint: text('fingerprint'),
    // How many open + merged PRs named the ticket when the run was prepared (a `too_many_prs`
    // refusal states it).
    prCount: integer('pr_count'),
    originPrId: integer('origin_pr_id'),
    trigger: text('trigger', { enum: ['manual', 'auto', 'cascade'] }).notNull().default('manual'),
    status: text('status', {
      enum: ['queued', 'running', 'succeeded', 'failed', 'cancelled'],
    }).notNull(),
    // Stored model id. No drizzle `enum:` for the same reason as claude_reviews.model.
    model: text('model').notNull(),
    // Which AI provider ran it ('claude' | 'codex'; migration 0128). NULL on older rows reads as
    // Claude unless `model` is a Codex id (packages/shared `aiRunProvider`). `model` is what RAN.
    provider: text('provider'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    error: text('error'),
    // TicketReviewRefusal — server-written, never the model's.
    refused: text('refused'),
    startedAt: integer('started_at', { mode: 'timestamp' }),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    alignment: text('alignment'),
    summary: text('summary'),
    // The server-validated TicketAssessment. Null unless the run succeeded.
    assessment: text('assessment', { mode: 'json' }).$type<TicketAssessment>(),
    // What auto-posting did with this run (migration 0087 / pg 0074) — review/ticket-review/
    // auto-post.ts. Also holds the posted "Not asked for" entries, which have no item row.
    autoPost: text('auto_post', { mode: 'json' }).$type<TicketAutoPostRecord>(),
    // The ticket's people comments this run was given (migration 0142; docs/TRACKERS.md § Ticket
    // comments): their ids, how many and a hash. NOT in `fingerprint` — a new comment never makes a
    // run stale; the state route counts the comments not in `ids` ("n new comments since this check").
    // NULL on a run from before comments were read.
    commentsSeen: text('comments_seen', { mode: 'json' }).$type<{ ids: string[]; count: number; hash: string }>(),
    // Why the automatic sweeper queued it (migration 0182): 'first' | 'pushed' | 'joined' | 'left' |
    // 'merged' | 'story_edited'. NULL = a manual run, or a row from before 0182.
    cause: text('cause'),
  },
  (t) => ({
    accountIdentIdx: index('tr_account_ident_created_idx').on(t.accountId, t.ticketIdent, t.createdAt),
    // The per-workspace daily cap on automatic runs.
    accountWsIdx: index('tr_account_ws_created_idx').on(t.accountId, t.workspaceId, t.createdAt),
    // Parent key of the two children's composite tenancy FKs (`id` is the PK — never a lookup).
    idAccountUx: uniqueIndex('ticket_reviews_id_account').on(t.id, t.accountId),
  }),
);

export const ticketReviewMembers = sqliteTable(
  'ticket_review_members',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    ticketReviewId: integer('ticket_review_id').notNull(),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // Composite FK below (no single-column one).
    prId: integer('pr_id').notNull(),
    repoId: integer('repo_id').notNull(),
    headSha: text('head_sha').notNull(),
    prState: text('pr_state', { enum: ['open', 'merged'] }).notNull(),
    // false = the server could not prepare a checkout (its criteria read `unclear`, never `not_met`).
    checkedOut: integer('checked_out', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => ({
    accountPrIdx: index('trm_account_pr_idx').on(t.accountId, t.prId),
    reviewIdx: index('trm_review_idx').on(t.ticketReviewId),
    reviewAccountFk: foreignKey({
      name: 'trm_review_account_fk',
      columns: [t.ticketReviewId, t.accountId],
      foreignColumns: [ticketReviews.id, ticketReviews.accountId],
    }).onDelete('cascade'),
    prAccountFk: foreignKey({
      name: 'trm_pr_account_fk',
      columns: [t.prId, t.accountId],
      foreignColumns: [pullRequests.id, pullRequests.accountId],
    }).onDelete('cascade'),
  }),
);

export const ticketReviewItems = sqliteTable(
  'ticket_review_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    ticketReviewId: integer('ticket_review_id').notNull(),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // 'AC3' | 'M1'
    ref: text('ref').notNull(),
    status: text('status', { enum: ['not_met', 'partly_met', 'missing'] }).notNull(),
    // The criterion's text / the missing item's title.
    title: text('title').notNull(),
    // Claude's explanation ('' when none).
    body: text('body').notNull(),
    ownerPrId: integer('owner_pr_id'),
    path: text('path'),
    line: integer('line'),
    postedPrId: integer('posted_pr_id'),
    postedCommentId: text('posted_comment_id'),
    postedAt: integer('posted_at', { mode: 'timestamp' }),
    // true = auto-posting posted it (migration 0087 / pg 0074); carried with the posting.
    postedAuto: integer('posted_auto', { mode: 'boolean' }),
    priorItemId: integer('prior_item_id'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    reviewIdx: index('tri_review_idx').on(t.ticketReviewId),
    // AI Fix's "ticket items this PR owns".
    accountOwnerIdx: index('tri_account_owner_idx').on(t.accountId, t.ownerPrId),
    reviewAccountFk: foreignKey({
      name: 'tri_review_account_fk',
      columns: [t.ticketReviewId, t.accountId],
      foreignColumns: [ticketReviews.id, ticketReviews.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- Ticket review CONTRIBUTION CARDS (migration 0086, pg 0073) ----
// One row per (account, PR, head commit): a model-written, verdict-free description of what that
// PR's head does (shared `TicketPrCard`: summary, interfaces, criteria it moves forward, loose
// ends) plus the changed files at that head (server-written). Written by a ticket review — its own
// run for every member it read as a diff (`source = 'story_check'`), or the cheap per-PR pre-pass
// for the overflow beyond TICKET_REVIEW_MAX_DIFFS (`'prepass'`, with that card's own cost). A later
// run reads a member whose current head has a card AS THE CARD. Currency is `head_sha` equality
// with the PR's synced head: a merged PR's head never moves, so its card holds for good.
// ⚠ Card availability NEVER enters the ticket fingerprint (review/ticket-review/fingerprint.ts).
// Re-writing the same head replaces the card (upsert on the unique below).
// Tenancy: a composite FK against pull_requests(id, account_id). ⚠ BOTH DELETE PATHS clear rows for
// the deleted PRs (db/ticket-review-prune.ts), plus eraseAccountData + accountScopedTables().
// Twin: schema.pg.ts.
export const ticketReviewPrCards = sqliteTable(
  'ticket_review_pr_cards',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // Composite FK below (no single-column one).
    prId: integer('pr_id').notNull(),
    headSha: text('head_sha').notNull(),
    card: text('card', { mode: 'json' }).$type<StoredTicketPrCard>().notNull(),
    source: text('source', { enum: ['story_check', 'prepass'] }).notNull(),
    // Stored model id (no drizzle `enum:`, like ticket_reviews.model).
    model: text('model').notNull(),
    // Which AI provider ran it ('claude' | 'codex'; migration 0128). NULL on older rows reads as
    // Claude unless `model` is a Codex id (packages/shared `aiRunProvider`). `model` is what RAN.
    provider: text('provider'),
    // A pre-pass card's own spend; null for a card written inside a ticket review's run (that run's
    // cost holds it).
    costUsd: real('cost_usd'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountPrHeadUx: uniqueIndex('trpc_account_pr_head_ux').on(t.accountId, t.prId, t.headSha),
    prAccountFk: foreignKey({
      name: 'trpc_pr_account_fk',
      columns: [t.prId, t.accountId],
      foreignColumns: [pullRequests.id, pullRequests.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- CI review (CORE, local-only like the rest of Claude Review) ----
// A separate Claude run that explains why checks FAILED on a PR's head — split out of the PR review's
// own run (`claude_reviews.ci_failures`, now LEGACY and read-only). Two tables, migration 0082
// (pg 0069):
//
//   ci_reviews       one row per run, history kept. A run is keyed by (pr, head, sorted failing
//                    check names): `failing_key` is the set the run READ live from GitHub,
//                    `trigger_key` the SYNCED set that started it (they differ only while the sync
//                    lags) — "is it current?" and "is it due?" accept either
//                    (review/ci-review/currency.ts).
//   ci_review_items  one row per failing check: Claude's cause, or the server's not-checked reason.
//
// `workspace_id` is the workspace of the PR's repo when the run started (the daily cap counts
// against it). No FK on it, like ticket_reviews.
//
// Run ids arrive in request PATHS, so the child's tenancy is STRUCTURAL: a composite FK against
// ci_reviews(id, account_id); the run's PR likewise against pull_requests(id, account_id).
// ⚠ BOTH DELETE PATHS (deleteRepo, retention's deletePrSubtree) clear these rows for the deleted PRs
// (db/ci-review-prune.ts), plus eraseAccountData + accountScopedTables(). Twin: schema.pg.ts.
export const ciReviews = sqliteTable(
  'ci_reviews',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    // Composite FK below (no single-column one).
    prId: integer('pr_id').notNull(),
    repoId: integer('repo_id').notNull(),
    headSha: text('head_sha').notNull(),
    // sha256 of the sorted failing check names the run read (null until read).
    failingKey: text('failing_key'),
    // The same over the SYNCED names that started it (null on a manual run).
    triggerKey: text('trigger_key'),
    // The sorted failing check names the run read.
    failingChecks: text('failing_checks', { mode: 'json' }).$type<string[]>(),
    trigger: text('trigger', { enum: ['manual', 'auto'] }).notNull().default('manual'),
    status: text('status', {
      enum: ['queued', 'running', 'succeeded', 'failed', 'cancelled'],
    }).notNull(),
    // Stored model id. No drizzle `enum:` for the same reason as claude_reviews.model.
    model: text('model').notNull(),
    // Which AI provider ran it ('claude' | 'codex'; migration 0128). NULL on older rows reads as
    // Claude unless `model` is a Codex id (packages/shared `aiRunProvider`). `model` is what RAN.
    provider: text('provider'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    error: text('error'),
    // CiReviewRefusal — server-written, never the model's.
    refused: text('refused'),
    // The head's CI as the run read it.
    ciState: text('ci_state', { mode: 'json' }).$type<ClaudeReviewCiState>(),
    summary: text('summary'),
    // CI AUTO-POSTING (migration 0091 / pg 0078): what posting this AUTO run's causes did —
    // CiAutoPostRecord. NULL = never claimed; claimed by compare-and-set from NULL to 'posting'
    // BEFORE any GitHub write, never retried.
    autoPost: text('auto_post', { mode: 'json' }).$type<CiAutoPostRecord>(),
    startedAt: integer('started_at', { mode: 'timestamp' }),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountPrIdx: index('cir_account_pr_created_idx').on(t.accountId, t.prId, t.createdAt),
    // The per-workspace daily cap on automatic runs.
    accountWsIdx: index('cir_account_ws_created_idx').on(t.accountId, t.workspaceId, t.createdAt),
    // Parent key of the item table's composite tenancy FK (`id` is the PK — never a lookup).
    idAccountUx: uniqueIndex('ci_reviews_id_account').on(t.id, t.accountId),
    prAccountFk: foreignKey({
      name: 'cir_pr_account_fk',
      columns: [t.prId, t.accountId],
      foreignColumns: [pullRequests.id, pullRequests.accountId],
    }).onDelete('cascade'),
  }),
);

export const ciReviewItems = sqliteTable(
  'ci_review_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    ciReviewId: integer('ci_review_id').notNull(),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // 'F1'… — the ref Claude saw; null when not shown to Claude.
    ref: text('ref'),
    checkName: text('check_name').notNull(),
    jobId: integer('job_id'),
    step: text('step'),
    // The check's details page. NEVER a log download URL.
    url: text('url'),
    sent: integer('sent', { mode: 'boolean' }).notNull().default(false),
    carried: integer('carried', { mode: 'boolean' }).notNull().default(false),
    status: text('status', { enum: ['diagnosed', 'not_checked'] }).notNull(),
    notCheckedReason: text('not_checked_reason'),
    cause: text('cause'),
    explanation: text('explanation'),
    category: text('category'),
    fixableInPr: integer('fixable_in_pr', { mode: 'boolean' }),
    path: text('path'),
    line: integer('line'),
    suggestion: text('suggestion'),
    relatedFiles: text('related_files', { mode: 'json' }).$type<Array<{ path: string; line: number | null }>>(),
    // Claude's 0-100 confidence in `cause` (migration 0091 / pg 0078). NULL = not reported.
    confidence: integer('confidence'),
    assessedAtHead: text('assessed_at_head').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    reviewIdx: index('ciri_review_idx').on(t.ciReviewId),
    reviewAccountFk: foreignKey({
      name: 'ciri_review_account_fk',
      columns: [t.ciReviewId, t.accountId],
      foreignColumns: [ciReviews.id, ciReviews.accountId],
    }).onDelete('cascade'),
  }),
);

// STILL-OPEN POSTS (migration 0170; docs/CLAUDE-REVIEW.md § Still-open points). The CLAIM RECORD
// for every GitHub write a posted review makes about an earlier point it holds open: ONE row per
// claim, inserted (compare-and-set: the unique `(account_id, claim_key)` refuses a second) BEFORE the
// write, then settled `posted` / `failed`. NEVER retried. The keys:
//   reply:<thread node>:<head>   one "Still open:" reply per thread per head
//   reopen:<thread node>         unresolve a resolved thread — once per thread, EVER
//   escalate:<thread node>       a new inline thread continuing it (warning / blocker) — once, ever
//   read:<thread node>:<head>    the LIVE read before those writes FAILED: nothing was written, and
//                                nothing is tried again on that thread at that head (status `failed`)
// Tenancy: the composite FK onto pull_requests (cascade), like claude_thread_checks.
export const claudeStillOpenPosts = sqliteTable(
  'claude_still_open_posts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // Composite FK below (no single-column one).
    prId: integer('pr_id').notNull(),
    // review_threads.id (soft: sync may re-create a thread row; the node id is the identity).
    threadId: integer('thread_id'),
    threadNodeId: text('thread_node_id').notNull(),
    claimKey: text('claim_key').notNull(),
    // `read` (no migration: a plain text column) records a failed live read — nothing was written.
    action: text('action', { enum: ['reply', 'reopen', 'escalate', 'read'] }).notNull(),
    // The run that judged the point open (a pair: its second half) and the head it read.
    reviewId: integer('review_id').notNull(),
    headSha: text('head_sha').notNull(),
    status: text('status', { enum: ['posting', 'posted', 'failed'] }).notNull(),
    // The reason posted (one line) and the point's severity when known.
    reason: text('reason'),
    severity: text('severity'),
    // The reply's / new comment's GitHub databaseId once GitHub took it.
    commentId: text('comment_id'),
    error: text('error'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' }),
  },
  (t) => ({
    claimUx: uniqueIndex('csop_account_claim').on(t.accountId, t.claimKey),
    accountPrIdx: index('csop_account_pr_idx').on(t.accountId, t.prId),
    prAccountFk: foreignKey({
      name: 'csop_pr_account_fk',
      columns: [t.prId, t.accountId],
      foreignColumns: [pullRequests.id, pullRequests.accountId],
    }).onDelete('cascade'),
  }),
);

// CHECK THREADS (migration 0122 / pg 0109; docs/CLAUDE-REVIEW.md § Check threads). ONE row per light,
// threads-only Claude pass over a PR: judges ONLY the threads that changed since their last judgement
// and stores the WHOLE reconciled set (changed + carried) — the thread cards read the newer of this
// and the latest Claude review per thread (review/claude-review/thread-judgements.ts). Tenancy is
// the composite FK onto pull_requests (cascade), exactly like ci_reviews.
export const claudeThreadChecks = sqliteTable(
  'claude_thread_checks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // The per-workspace daily cap on automatic checks.
    workspaceId: integer('workspace_id').notNull(),
    // Composite FK below (no single-column one).
    prId: integer('pr_id').notNull(),
    repoId: integer('repo_id').notNull(),
    headSha: text('head_sha').notNull(),
    trigger: text('trigger', { enum: ['manual', 'auto'] }).notNull().default('manual'),
    status: text('status', {
      enum: ['queued', 'running', 'succeeded', 'failed', 'cancelled'],
    }).notNull(),
    // Stored model id. No drizzle `enum:` for the same reason as claude_reviews.model.
    model: text('model').notNull(),
    // Which AI provider ran it ('claude' | 'codex'; migration 0128). NULL on older rows reads as
    // Claude unless `model` is a Codex id (packages/shared `aiRunProvider`). `model` is what RAN.
    provider: text('provider'),
    // How many threads were shown to Claude (the changed set, within the cap).
    threadsSent: integer('threads_sent'),
    // ClaudeThreadAssessment[] — the WHOLE reconciled set. Set on success only.
    threadAssessments: text('thread_assessments', { mode: 'json' }).$type<ClaudeThreadAssessment[]>(),
    // The newest qualifying review comment this check covered (the auto re-review key's comment half).
    commentsThrough: integer('comments_through', { mode: 'timestamp' }),
    // ThreadCheckRefusal — server-written (no model ran).
    refused: text('refused'),
    error: text('error'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    startedAt: integer('started_at', { mode: 'timestamp' }),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountPrIdx: index('ctc_account_pr_created_idx').on(t.accountId, t.prId, t.createdAt),
    accountWsIdx: index('ctc_account_ws_created_idx').on(t.accountId, t.workspaceId, t.createdAt),
    prAccountFk: foreignKey({
      name: 'ctc_pr_account_fk',
      columns: [t.prId, t.accountId],
      foreignColumns: [pullRequests.id, pullRequests.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- AI Fix (CORE since migration 0074 / pg 0061) ----
// Created by the private plugin (plugin migrations 0002 / 0003 / 0024) and ADOPTED IN PLACE by
// 0074's CREATE … IF NOT EXISTS — same name, same columns, same index names, and NO foreign keys
// (SQLite cannot add one to an existing table without a rebuild, so a fresh and an adopted install
// would differ). Tenancy is the query layer's `account_id` predicate plus verify:isolation; no id
// arrives in a request body. Both delete paths (deleteRepo, retention's deletePrSubtree) and
// eraseAccountData + accountScopedTables() cover it. (Its sibling, review memory's
// `review_learnings`, was DROPPED by 0075 / pg 0062.)
//
// aiFixes — one agentic fix run (history kept; a re-run is a new row). ⚠ An ADOPTED table may
// carry eight more columns than this declares (plugin 0003's `resolved_*` / `resolve_error`, the
// removed rebase artifact). Drizzle names only what it knows, so they are never read or written.
export const aiFixes = sqliteTable(
  'ai_fixes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').notNull(),
    repoId: integer('repo_id').notNull(),
    prId: integer('pr_id').notNull(),
    // The Claude review this fix was seeded from, if any.
    sourceReviewId: integer('source_review_id'),
    // The commit the patch applies onto (the live PR head at generate time).
    baseSha: text('base_sha').notNull(),
    // 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'planned' (a plan open, no build yet)
    status: text('status').notNull(),
    model: text('model').notNull(),
    // Which AI provider ran it ('claude' | 'codex'; migration 0128). NULL on older rows reads as
    // Claude unless `model` is a Codex id (packages/shared `aiRunProvider`). `model` is what RAN.
    provider: text('provider'),
    // AiFixSeed: 'ci_analysis' | 'review' | 'plain' | 'comments'
    seed: text('seed').notNull(),
    prompt: text('prompt'),
    summary: text('summary'),
    commitMessage: text('commit_message'),
    // The captured unified-diff patch (includes new files; binary-safe).
    patch: text('patch'),
    // JSON string[] of changed paths.
    filesChanged: text('files_changed'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    error: text('error'),
    pushedBranch: text('pushed_branch'),
    pushedPrNumber: integer('pushed_pr_number'),
    pushedPrUrl: text('pushed_pr_url'),
    pushedAt: integer('pushed_at', { mode: 'timestamp' }),
    // 0205 — the commit the push left on the branch (AiFixPushResult.commitSha; the merge path: the fix on
    // top of the merge). NULL on rows pushed before 0205 and on every unpushed row.
    pushedCommitSha: text('pushed_commit_sha'),
    // 0205 — the push was not a press: "Push when done", "Push automatically" or the Dependencies policy.
    // 0 on a pressed push and on every row pushed before 0205.
    pushedAutomatically: integer('pushed_automatically', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    finishedAt: integer('finished_at', { mode: 'timestamp' }),
    // LEGACY: written only by the REMOVED 'comments' seed (the picked-comments basket). Kept so old
    // rows keep their data; nothing reads or writes them now.
    commentTargets: text('comment_targets'),
    commentVerdicts: text('comment_verdicts'),
    // 0078. Who started the run ('manual' | 'auto'); NULL on older rows reads as 'manual'.
    trigger: text('trigger'),
    // 0190 — PUSH WHEN DONE (docs/CLAUDE-REVIEW.md § AI Fix "Push when done"): the reader's tick at start (ON by
    // default in the SPA). A MANUAL fix whose build turn leaves work, a valid report with nothing unaddressed,
    // on the reader's OWN PR, closes and is pushed through the Push button's path (coding/ai-fix/auto-push.ts
    // `maybePushWhenDone`). Otherwise the session stays open and says why.
    pushWhenDone: integer('push_when_done', { mode: 'boolean' }).notNull().default(false),
    // 0078. seed === 'review': JSON AiFixReviewItem[] — the items the run was given, refs and all,
    // written at insert (`included: false` = left out for the prompt budget). NULL otherwise.
    reviewItems: text('review_items'),
    // 0078. JSON AiFixChangeReport — the agent's per-change report, validated (refs checked
    // against the shown set, text clipped). Written on success; NULL before and on older rows.
    changeReport: text('change_report'),
    // 0113 — PLAN MODE (a manual fix may plan first; docs/CLAUDE-REVIEW.md § AI Fix "Plan mode").
    // JSON AiFixPlan, the latest revision. NULL = the run never planned.
    plan: text('plan'),
    // JSON AiFixPlanMessage[] — the steering chat, oldest first.
    planTranscript: text('plan_transcript'),
    // AiFixPlanStatus: 'planning' | 'plan_ready' | 'approved' | 'discarded' | 'failed'. NULL = no
    // plan (every older row, every auto fix). While a plan is open the row's `status` is 'planned'.
    planStatus: text('plan_status'),
    planRevision: integer('plan_revision'),
    // JSON { kind, text } — the frozen, fenced seed every pass re-reads. Server-only, never on the wire.
    planSeed: text('plan_seed'),
    // The planning passes' spend, summed (the build's own spend stays in cost_usd).
    planCostUsd: real('plan_cost_usd'),
    // 0128. What the LATEST planning pass ran on (a plan and its build may run on different
    // providers when the choice changed between them). NULL = never planned, or an older row.
    planProvider: text('plan_provider'),
    planModel: text('plan_model'),
    // 0130. The reasoning effort the build and the latest planning pass used. NULL = older row.
    effort: text('effort'),
    planEffort: text('plan_effort'),
    // 0148. "Run tests" (coding/checks/): JSON AiFixChecks — the names the reader ticked (written at
    // insert, so a plan's build runs the same), then what ran and how it went. NULL = no tests asked.
    checks: text('checks'),
    // 0177 — THE WORKSPACE SESSION (docs/SANDBOX.md § AI Fix sessions). NULL session_phase = a row of
    // the removed shell-less fixer (history). `status` is DERIVED from the phase (`aiFixStatusForPhase`).
    sessionPhase: text('session_phase'),
    sandboxRef: text('sandbox_ref'),
    agentRef: text('agent_ref'),
    runtime: text('runtime'),
    sessionJson: text('session_json', { mode: 'json' }).$type<Record<string, unknown>>(),
    lastActiveAt: integer('last_active_at', { mode: 'timestamp' }),
    // 1 = an auto fix / dependency automation's fix (closes after its one build turn).
    unattended: integer('unattended', { mode: 'boolean' }),
    // The workspace whose Settings → Sandbox booted it (Resume reuses it). No FK.
    workspaceId: integer('workspace_id'),
    // 0178 — the "Resolve merge conflicts" item (docs/SANDBOX.md § AI Fix sessions, "The merge"). JSON
    // FixMergeState (sandbox/session/fix-merge.ts), and the agent's commits as a base64 git bundle.
    // NULL = the run had no merge.
    mergeJson: text('merge_json', { mode: 'json' }).$type<Record<string, unknown>>(),
    mergeBundle: text('merge_bundle'),
    // 0207 — AI FIX'S OWN REVIEW LOOP (docs/CLAUDE-REVIEW.md § AI Fix → The review loop; coding/ai-fix/loop.ts).
    // loop_state NULL (never ran) | 'reviewing' | 'fixing' | 'done' | 'stopped'; loop_round the current round
    // (1-based for the whole fix: a reader's follow-up runs the loop again and the numbers go on);
    // loop_first_round the first round of the current run; loop_rounds N (Settings → AI → AI Fix, read at the
    // run's start); loop_stop why it ended (shared `AiFixLoopStop`); loop_base_sha the PR base commit the
    // rounds review against; loop_review_id the claude_reviews row the closing review became at the PUSHED
    // head (markLoopReviewOnPr; soft, no FK).
    loopState: text('loop_state'),
    loopRound: integer('loop_round').notNull().default(0),
    loopFirstRound: integer('loop_first_round').notNull().default(0),
    loopRounds: integer('loop_rounds'),
    loopStop: text('loop_stop'),
    loopBaseSha: text('loop_base_sha'),
    loopReviewId: integer('loop_review_id'),
    loopFinishedAt: integer('loop_finished_at', { mode: 'timestamp' }),
    // 0210 — THE SIBLING STATE the fix was built against (docs/SANDBOX.md § AI Fix sessions → Scope): JSON
    // FixSiblingState[] (coding/ai-fix/sibling-stale.ts), one per open PR of the same ticket read at its head —
    // its head SHA, the overlaid AI Fix (or null) and its patch hash, the sibling's built fix ids then. Written with
    // each stored patch (never by a boot or Resume alone). Staleness is computed on read. NULL = no sibling was read.
    siblingStateJson: text('sibling_state_json', { mode: 'json' }).$type<unknown[]>(),
  },
  (t) => ({
    prCreatedIdx: index('af_account_pr_created').on(t.accountId, t.prId, t.createdAt),
    statusIdx: index('af_account_status').on(t.accountId, t.status),
    sessionPhaseIdx: index('af_account_session_phase').on(t.accountId, t.sessionPhase),
  }),
);

// ---- AI Fix's own review loop (migration 0207; docs/CLAUDE-REVIEW.md § AI Fix → The review loop) ----
// The Build loop's shape (story_build_reviews …) keyed by the FIX: (account_id, fix_id, round). `ai_fixes` has
// no `(id, account_id)` unique (an ADOPTED table, see above), so `fix_id` is SOFT (no FK): every read and
// write is account-scoped, both delete paths prune these rows with the fix's (db/ai-fix-loop-prune.ts) and the
// erasure deletes them explicitly. Build's tables are untouched.
//
// ai_fix_loop_reviews — ONE row per code-review RUN of a round (one provider half). `head_sha` is the LOCAL
// commit reviewed (refs/pierre/local/ai-fix-loop/<fixId>/r<round>, never pushed); `work_key` names the work it
// is (the patch's hash, or the checked merge result) so the push can tell whether the closing review covers
// what it pushed. Status: 'running' | 'succeeded' | 'failed' | 'skipped' | 'cancelled'.
export const aiFixLoopReviews = sqliteTable(
  'ai_fix_loop_reviews',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    fixId: integer('fix_id').notNull(),
    round: integer('round').notNull(),
    repoId: integer('repo_id').notNull(),
    baseSha: text('base_sha').notNull(),
    headSha: text('head_sha').notNull(),
    localRef: text('local_ref'),
    workKey: text('work_key'),
    provider: text('provider'),
    model: text('model'),
    effort: text('effort'),
    pairRole: text('pair_role'),
    // The round's place in ITS loop run (> rounds = the closing review) and that run's N, fixed at the run's start.
    step: integer('step'),
    rounds: integer('rounds'),
    status: text('status').notNull(),
    reviewMode: text('review_mode'),
    summary: text('summary'),
    verdict: text('verdict'),
    followUp: text('follow_up', { mode: 'json' }).$type<Record<string, unknown>>(),
    pairConsolidation: text('pair_consolidation', { mode: 'json' }).$type<Record<string, unknown>>(),
    failureReason: text('failure_reason'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
  },
  (t) => ({
    runUx: uniqueIndex('ai_fix_loop_reviews_run').on(t.fixId, t.round, t.provider),
    idAccountUx: uniqueIndex('ai_fix_loop_reviews_id_account').on(t.id, t.accountId),
    accountIdx: index('ai_fix_loop_reviews_account_idx').on(t.accountId, t.fixId, t.round),
  }),
);

// ai_fix_loop_findings — the findings of one loop review run, plus the fix agent's answer (`response` 'fixed' |
// 'answered' | 'pushed_back' | 'not_reported', its text and the round it answered). `prior_finding_id` /
// `merged_into` are SOFT.
export const aiFixLoopFindings = sqliteTable(
  'ai_fix_loop_findings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    reviewId: integer('review_id').notNull(),
    fixId: integer('fix_id').notNull(),
    round: integer('round').notNull(),
    severity: text('severity').notNull(),
    path: text('path').notNull(),
    line: integer('line'),
    side: text('side').notNull().default('RIGHT'),
    title: text('title').notNull(),
    body: text('body').notNull(),
    suggestion: text('suggestion'),
    diffHunk: text('diff_hunk'),
    anchored: integer('anchored', { mode: 'boolean' }).notNull().default(false),
    fileInDiff: integer('file_in_diff', { mode: 'boolean' }).notNull().default(false),
    priorFindingId: integer('prior_finding_id'),
    lens: text('lens'),
    mergedInto: integer('merged_into'),
    ref: text('ref'),
    response: text('response'),
    responseText: text('response_text'),
    responseRound: integer('response_round'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    reviewIdx: index('ai_fix_loop_findings_review_idx').on(t.reviewId),
    accountIdx: index('ai_fix_loop_findings_account_idx').on(t.accountId, t.fixId, t.round),
    reviewAccountFk: foreignKey({
      name: 'ai_fix_loop_findings_review_account_fk',
      columns: [t.reviewId, t.accountId],
      foreignColumns: [aiFixLoopReviews.id, aiFixLoopReviews.accountId],
    }).onDelete('cascade'),
  }),
);

// ai_fix_loop_story_checks — the round's story check, only when the PR's ticket criteria are in the fix (the
// ticket review's assessment; `claims` the agent's criterion notes shown, `claim_verdicts` the checker's word
// on each "not applicable" note).
export const aiFixLoopStoryChecks = sqliteTable(
  'ai_fix_loop_story_checks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    fixId: integer('fix_id').notNull(),
    round: integer('round').notNull(),
    status: text('status').notNull(),
    provider: text('provider'),
    model: text('model'),
    assessment: text('assessment', { mode: 'json' }).$type<Record<string, unknown>>(),
    claims: text('claims', { mode: 'json' }).$type<Array<Record<string, unknown>>>(),
    claimVerdicts: text('claim_verdicts', { mode: 'json' }).$type<Array<Record<string, unknown>>>(),
    failureReason: text('failure_reason'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
  },
  (t) => ({
    roundUx: uniqueIndex('ai_fix_loop_story_checks_round').on(t.fixId, t.round),
    accountIdx: index('ai_fix_loop_story_checks_account_idx').on(t.accountId, t.fixId),
  }),
);

// ai_fix_loop_ac_responses — the fix agent's answer per criterion ('AC3') or missing item ('M1') after a round's
// review: 'fixed' | 'not_applicable' | 'cannot_meet' | 'answered' | 'pushed_back' | 'not_reported'.
export const aiFixLoopAcResponses = sqliteTable(
  'ai_fix_loop_ac_responses',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    fixId: integer('fix_id').notNull(),
    round: integer('round').notNull(),
    ref: text('ref').notNull(),
    response: text('response').notNull(),
    text: text('text'),
  },
  (t) => ({
    refUx: uniqueIndex('ai_fix_loop_ac_responses_ref').on(t.fixId, t.round, t.ref),
    accountIdx: index('ai_fix_loop_ac_responses_account_idx').on(t.accountId, t.fixId),
  }),
);

// ---- Local branch reviews (CORE, migration 0209; docs/CLAUDE-REVIEW.md § Reviewing a local branch) ----
// local_reviews — ONE row per run of `ensemble mcp` / `ensemble review` (a code review of a branch nobody pushed
// yet, + its story check; or the story check alone). `local_ref` is the pinned bundle head
// (refs/pierre/local/local-review/<id>/head, dropped when the run ends). ⚠ ONE RUN IN FLIGHT per (account,
// repo, branch): the partial unique index `local_reviews_one_running` (… WHERE status = 'running') lives in the
// .sql only. `reviewers` / `assessment` / `answers` are JSON (shapes: local-review/persist.ts).
export const localReviews = sqliteTable(
  'local_reviews',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id').notNull(),
    workspaceId: integer('workspace_id').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull(),
    branch: text('branch').notNull(),
    baseRef: text('base_ref'),
    baseSha: text('base_sha').notNull(),
    headSha: text('head_sha').notNull(),
    localRef: text('local_ref'),
    includeUncommitted: integer('include_uncommitted', { mode: 'boolean' }).notNull().default(false),
    uncommittedChanges: integer('uncommitted_changes', { mode: 'boolean' }).notNull().default(false),
    subjects: text('subjects', { mode: 'json' }).$type<string[]>(),
    providerChoice: text('provider_choice'),
    effortChoice: text('effort_choice'),
    reviewers: text('reviewers', { mode: 'json' }).$type<Array<Record<string, unknown>>>(),
    summary: text('summary'),
    verdict: text('verdict'),
    pairConsolidation: text('pair_consolidation', { mode: 'json' }).$type<Record<string, unknown>>(),
    ticketKey: text('ticket_key'),
    ticketIdent: text('ticket_ident'),
    ticketTitle: text('ticket_title'),
    ticketUrl: text('ticket_url'),
    ticketNote: text('ticket_note'),
    storyStatus: text('story_status'),
    storyProvider: text('story_provider'),
    storyModel: text('story_model'),
    storyFailure: text('story_failure'),
    assessment: text('assessment', { mode: 'json' }).$type<Record<string, unknown>>(),
    claims: text('claims', { mode: 'json' }).$type<Array<Record<string, unknown>>>(),
    claimVerdicts: text('claim_verdicts', { mode: 'json' }).$type<Array<Record<string, unknown>>>(),
    answers: text('answers', { mode: 'json' }).$type<Array<Record<string, unknown>>>(),
    priorReviewId: integer('prior_review_id'),
    failureReason: text('failure_reason'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
  },
  (t) => ({
    idAccountUx: uniqueIndex('local_reviews_id_account').on(t.id, t.accountId),
    branchIdx: index('local_reviews_branch_idx').on(t.accountId, t.repoId, t.branch, t.id),
  }),
);

// local_review_findings — the findings of one local review run (`half` 0/1: which provider half raised it), plus
// the agent's answer from a LATER run of the same branch (`response` 'fixed' | 'answered' | 'pushed_back',
// `response_review_id` the run that carried it). `prior_finding_id` / `merged_into` are SOFT.
export const localReviewFindings = sqliteTable(
  'local_review_findings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    localReviewId: integer('local_review_id').notNull(),
    half: integer('half').notNull().default(0),
    provider: text('provider'),
    severity: text('severity').notNull(),
    path: text('path').notNull(),
    line: integer('line'),
    side: text('side').notNull().default('RIGHT'),
    title: text('title').notNull(),
    body: text('body').notNull(),
    suggestion: text('suggestion'),
    diffHunk: text('diff_hunk'),
    anchored: integer('anchored', { mode: 'boolean' }).notNull().default(false),
    fileInDiff: integer('file_in_diff', { mode: 'boolean' }).notNull().default(false),
    priorFindingId: integer('prior_finding_id'),
    lens: text('lens'),
    mergedInto: integer('merged_into'),
    response: text('response'),
    responseText: text('response_text'),
    responseReviewId: integer('response_review_id'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    reviewIdx: index('local_review_findings_review_idx').on(t.accountId, t.localReviewId),
    reviewAccountFk: foreignKey({
      name: 'local_review_findings_review_account_fk',
      columns: [t.localReviewId, t.accountId],
      foreignColumns: [localReviews.id, localReviews.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- Workspaces (CORE) ----
// A named grouping of an account's repos, and the ONE scope this app has. Exactly one row per
// account carries is_default: it is auto-created, RENAMEABLE, NOT deletable, and new repos land
// in it. Everything the old `teams` table did, minus the many-to-many and minus the four scope
// sentinels ('all' / 'none' / 'teams' / a set) that made "which repos am I looking at" a
// five-branch question with three independent parsers.
export const workspaces = sqliteTable(
  'workspaces',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    // Exactly one true row per account. ensureDefaultWorkspace() is the ONLY writer of `true`;
    // createWorkspace always writes false and deleteWorkspace refuses a true row. That invariant
    // is ALSO enforced by a PARTIAL UNIQUE INDEX created in the .sql migrations (not here — see
    // the note under the table), so two concurrent ensureDefaultWorkspace() calls cannot both
    // insert.
    isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
    // ── THE WORKSPACE HALF OF THE PENDING MUTE (migration 0058 / pg 0045) ────────────────────
    // TRUE ⇒ every repo in this workspace stops claiming the reader's turn: `getMyTurn` forces
    // `relevance: 'none'` (hence `personal: false`) on every one of its rows, so the Pending card
    // relabels to the neutral "Review or reply", the browser notification stops firing and every
    // `myTurnPersonal` figure drops it — while the row itself, and the broad `myTurn` count,
    // are untouched. Muting routes work; it never deletes it.
    //
    // ⚠ IT IS NOT THE `repos.inbox_watch` AXIS THAT MIGRATION 0046 DROPPED. That column decided
    // whether a repo's work was VISIBLE at all, which made "which of the two is this screen
    // obeying — membership or watch?" a live question on every surface. This one changes no
    // screen's population: Feed, Timeline, Activity, Bots and the Pending board all still cover
    // a muted repo in full, and the ONE thing that moves is the OWNERSHIP CLAIM a card makes and
    // the counts that claim feeds. There is still exactly one visibility axis, and it is
    // membership.
    //
    // ⚠ A UNION WITH `pending_muted_repos`, NOT A PARENT OF IT. See that table.
    pendingMuted: integer('pending_muted', { mode: 'boolean' }).notNull().default(false),
    // ── CHRONOLOGY'S WORKING HOURS AND WAIT BUDGETS (migration 0065 / pg 0052) ──────────────
    // OVERRIDES ONLY: NULL until someone changes something, then just the fields they changed.
    // Every reader resolves through `resolveFlowSettings` (packages/shared/src/flow-settings.ts),
    // so a later change to a product default reaches every workspace that never overrode it —
    // the `accounts.blast_radius_config` precedent. Per WORKSPACE, because two teams in two
    // zones in one account work different hours.
    flowSettings: text('flow_settings', { mode: 'json' }).$type<FlowSettings>(),
    // CHRONOLOGY'S VIEW (migration 0181): who moves the ball — 'people' or 'people_bots' (shared
    // `FlowActorView`). NULL = the default (`resolveFlowActorView`). A reading setting, per WORKSPACE,
    // no inheritance; it changes what is measured, never what is stored. db/flow-settings.ts.
    flowView: text('flow_view'),
    // Activity → This Sprint: which story issues this workspace raised (migration 0102 / pg 0089).
    // DORMANT since 2026-10-12 (the sprint checks left This sprint with the chips): never read or
    // written; kept rather than rebuilding the table to drop a column.
    sprintChecks: text('sprint_checks', { mode: 'json' }).$type<unknown>(),
    // Activity → This Sprint: the workspace's STATUS LAYOUT override (migration 0103 / pg 0090).
    // OVERRIDES ONLY (`SprintStatusSettings` = {buckets, mergedColumn, showCancelled}: named status buckets, each with
    // a stage meaning; stored retired {sections} / {order, deliveredFrom} values are converted on
    // read, no migration); NULL = the
    // automatic layout (`sprint_reads.status_order_json` + category + name + PR evidence).
    // The ONE reader / writer is db/sprint-status-settings.ts.
    sprintStatuses: text('sprint_statuses', { mode: 'json' }).$type<SprintStatusSettings>(),
    // ── AUTO CLAUDE REVIEW (migration 0074 / pg 0061; moved off the plugin's
    // pro_workspace_settings, whose columns are dormant now) ─────────────────────────────────
    // NULL/false = off. `autoReviewEnabledAt` is when it was last switched ON — the floor the
    // sweeper reviews from (only PRs OPENED at or after it), so a first sync, a backfill or a new
    // repo can never make an old PR look new. Re-stamped on every off -> on; cleared on off. The
    // ONE writer is `setWorkspaceAutoReview` (review/claude-review/auto-settings.ts).
    // THE WORKSPACE'S REVIEW EFFORT (migration 0222): used in place of the reader's Settings → AI → Review level for
    // this workspace's PRs (`RunReviewArgs.workspaceEffort`). NULL = the reader's level. Set in Settings → AI Review or
    // by a team config. ⚠ Never which AI agent runs.
    reviewEffort: text('review_effort'),
    autoReviewEnabled: integer('auto_review_enabled', { mode: 'boolean' }),
    autoReviewEnabledAt: integer('auto_review_enabled_at', { mode: 'timestamp' }),
    // AUTO AI FIX (migration 0083 / pg 0070): may a succeeded AUTO review of the reader's OWN PR
    // prepare a review-seeded fix? OFF by default since 0084 / pg 0071 (only a stored true is on;
    // pushed only when `autoFixSettings.autoPush` is on). Read by `maybeStartAutoFix`
    // (coding/ai-fix/auto-fix.ts); the ONE writer is `setWorkspaceAutoReview`. It only matters
    // while auto review is on.
    autoFixEnabled: integer('auto_fix_enabled', { mode: 'boolean' }).notNull().default(false),
    // AUTO REVIEW DAILY CAP (migration 0085 / pg 0072). ⚠ DORMANT since 2026-11-24: never read or
    // written — the daily count was removed and the AI spend budget's quotas are the limit. Kept.
    autoReviewDailyCap: integer('auto_review_daily_cap'),
    // AUTO-POSTING (migration 0087 / pg 0074): may a SUCCEEDED AUTO review (and an auto ticket
    // review) post its output to GitHub without a click? NULL/false = OFF — the default for every
    // workspace, existing and new; nullable with no default, so no workspace insert has to name it.
    // `autoPostSettings` is OVERRIDES ONLY ({ scope?, kinds? }) — NULL = the product defaults,
    // resolved through `resolveAutoPostSettings` (review/claude-review/auto-settings.ts). The ONE
    // writer is `setWorkspaceAutoReview`; the reader is review/claude-review/auto-post.ts.
    autoPostEnabled: integer('auto_post_enabled', { mode: 'boolean' }),
    autoPostSettings: text('auto_post_settings', { mode: 'json' }).$type<StoredAutoPostSettings>(),
    // AUTO FIX SETTINGS (migration 0091 / pg 0078): what an auto fix always includes and whether a
    // succeeded one is pushed. OVERRIDES ONLY ({ include?, autoPush? }) — NULL = the defaults,
    // resolved through `resolveAutoFixSettings` (review/claude-review/auto-settings.ts), whose
    // `setWorkspaceAutoReview` is the ONE writer.
    autoFixSettings: text('auto_fix_settings', { mode: 'json' }).$type<StoredAutoFixSettings>(),
    // AUTOMATIC DESIGN DIAGRAMS (migration 0126): may a succeeded Claude review (manual or auto)
    // queue its design diagrams (review/diagrams/trigger.ts)? ON by default — only a stored false
    // is off. Off stops only the automatic draw; Draw / Redraw still works. The ONE writer is
    // `setWorkspaceAutoReview` (review/claude-review/auto-settings.ts).
    autoDiagramsEnabled: integer('auto_diagrams_enabled', { mode: 'boolean' }).notNull().default(true),
    // STORY CHECKS READ EVERY REPOSITORY (migration 0211; docs/CLAUDE-REVIEW.md § Ticket review → Outside
    // the ticket): a story check also reads this workspace's other repositories at their default branch and
    // open same-branch PRs not linked to the ticket. NULL = ON (only a stored false is off). The ONE
    // writer is `setWorkspaceAutoReview`; the reader is review/ticket-review/outside.ts.
    storyCheckAllRepos: integer('story_check_all_repos', { mode: 'boolean' }),
    // TEAM CLAIMS (migration 0134; docs/CLAUDE-REVIEW.md § Team claims): "Mark auto reviews on
    // GitHub". An auto review posts a commit status (limn/review-claude | limn/review-codex) on the
    // PR's head so teammates' Limn skips a commit someone is already reviewing with the same
    // provider. NULL/false = OFF, the default. The ONE writer is `setWorkspaceAutoReview`.
    teamClaimsEnabled: integer('team_claims_enabled', { mode: 'boolean' }),
    // ⚠ DORMANT since 2026-11-05 (migration 0165): gated the removed PUSH path of "withdraw Limn's
    // approval" (docs/CLAUDE-REVIEW.md § Withdrawing Limn's approval). Never read or written; kept,
    // never dropped.
    withdrawApprovalOnPush: integer('withdraw_approval_on_push', { mode: 'boolean' }),
    // WHO RUNS AUTO REVIEWS (migration 0135): NULL = the default provider (Settings → AI); 'both' =
    // Claude then Codex as one pair (docs/CLAUDE-REVIEW.md § Claude + Codex). The ONE writer is
    // `setWorkspaceAutoReview` (review/claude-review/auto-settings.ts).
    autoReviewProviders: text('auto_review_providers'),
    // THE AUTO VERDICT'S TWO RULES (migration 0145; docs/CLAUDE-REVIEW.md § Auto-posting → AUTO
    // VERDICT), OVERRIDES ONLY. `pairVerdictStrictness`: NULL = 'strict' (a Claude + Codex pair approves
    // only when both approved), 'relaxed' (one approved and neither asked for changes).
    // `approveLeftovers`: NULL = 'nits_questions' (nits and questions may remain open on an approve),
    // 'nits', 'none'. The ONE writer is `setWorkspaceAutoReview` (review/claude-review/auto-settings.ts).
    pairVerdictStrictness: text('pair_verdict_strictness'),
    approveLeftovers: text('approve_leftovers'),
    // DEPENDENCY AUTO-MERGE (migration 0093 / pg 0080): may the server arm "merge when ready" on
    // every open dependency-automation PR in this workspace's repos (merge/dependency-policy.ts)?
    // ⚠ ON BY DEFAULT since migration 0193: NULL reads ON, OFF is an explicit false (`!== false`);
    // nullable with no default, so no insert has to name it. The setting IS the consent, so a bot's
    // new head is re-armed; a reader's cancel is recorded in `auto_merge_policy_skips` and never
    // overridden.
    dependencyAutoMerge: integer('dependency_auto_merge', { mode: 'boolean' }),
    // DEPENDENCY AUTOMATION (migration 0147; docs/MERGE-CI-TRUNK.md § Dependency automation). ⚠ Every
    // switch is ON BY DEFAULT since migration 0193: NULL reads ON, OFF is an explicit false
    // (`dependencySwitchOn`). `dependencyAutoApprove`: approve a TRUSTED dependency
    // bot's PR (`workspace_reviewers.dependency_trusted`) once its CI is green, under the reader's
    // account. `dependencyAutoResolve`: on a conflict, ask that bot to rebase, then fall back to an AI
    // run through the in-app resolver. The POLICY gates all three switches (merge included):
    // `dependencyMaxLevel` NULL = 'major' (every size) | 'minor' | 'patch'; `dependencySecurityOnly`
    // NULL/false = every update; `dependencyEcosystems` a JSON array of `DependencyEcosystem`, NULL =
    // every ecosystem. The ONE writer is `setDependencyAutomation` (merge/dependency-automation.ts).
    dependencyAutoApprove: integer('dependency_auto_approve', { mode: 'boolean' }),
    dependencyAutoResolve: integer('dependency_auto_resolve', { mode: 'boolean' }),
    // "Fix dependency PRs with AI" (migration 0162), NULL = ON (0193), false = OFF: an unattended AI Fix on a
    // TRUSTED bot's PR whose CI failed (proven live), pushed to its branch; also runs the conflict
    // steps of `dependencyAutoResolve`. merge/dependency-automation.ts.
    dependencyAutoFix: integer('dependency_auto_fix', { mode: 'boolean' }),
    dependencyMaxLevel: text('dependency_max_level'),
    dependencySecurityOnly: integer('dependency_security_only', { mode: 'boolean' }),
    dependencyEcosystems: text('dependency_ecosystems', { mode: 'json' }).$type<string[]>(),
    // REFERENCE DOCS IN REVIEW (migration 0116 / pg 0103; docs/REFERENCE-DOCS.md): may Claude Review
    // read this workspace's reference library? NULL/false = OFF, the default; nullable with no
    // default, so no insert has to name it. The ONE reader/writer is reference-docs/store.ts.
    docsInReview: integer('docs_in_review', { mode: 'boolean' }),
    // 0140. When this workspace's reference library was last USED (listed, read, asked, or read by a
    // review). The wiki refresh's demand gate: only libraries used in the last 7 days are re-checked.
    docsUsedAt: integer('docs_used_at', { mode: 'timestamp' }),
    // 0167. When the reader last LOOKED at Pending → "AI reviews" in this workspace: the list holds
    // the AI reviews newer than it (NULL = never looked; the list covers the last
    // `AI_REVIEWS_FIRST_LOOK_DAYS` days). Never moves back. The ONE reader/writer is
    // db/ai-reviews-seen.ts.
    aiReviewsSeenAt: integer('ai_reviews_seen_at', { mode: 'timestamp' }),
    // RELEASES (migration 0195; docs/RELEASES.md § Terms and settings): the RELEASE suffix (a
    // release tag is `<version tag><release suffix>`) and the HOTFIX suffix (a hotfix tag ends in
    // it). NULL = not set, and there is NO default: the Releases tab and the hotfix option do
    // nothing until BOTH are set. Validated by shared `validateReleaseSettings`; the ONE reader /
    // writer is db/release-settings.ts. Per workspace, no inheritance. A set suffix ALWAYS starts
    // with the fixed hyphen (`-rc`; the reader types `rc` — migration 0199 prefixed older values).
    releaseSuffix: text('release_suffix'),
    hotfixSuffix: text('hotfix_suffix'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountNameUx: uniqueIndex('workspaces_account_name').on(t.accountId, t.name),
    accountIdx: index('workspaces_account_idx').on(t.accountId),
    // NOT a lookup index — `id` is already the PK. It is the PARENT KEY of the composite FKs on
    // workspace_repos and workspace_reviewers, exactly as `repos_id_account` is for those tables'
    // repo FKs. Both dialects require a unique index over the parent-key columns before such an
    // FK is legal (Postgres accepts a plain unique index; it does not need a named constraint).
    // Drop it and both composite FKs become unexpressible.
    idAccountUx: uniqueIndex('workspaces_id_account').on(t.id, t.accountId),
  }),
);

// THE PARTIAL UNIQUE INDEX ON `is_default` LIVES IN THE MIGRATIONS, NOT HERE. Drizzle index
// predicates are DDL-only metadata that nothing in this repo consumes (core sqlite migrations are
// hand-written and the pg baseline is not regenerated for this change), so declaring it in the
// table config above would buy nothing — but the CONSTRAINT ITSELF is required, because
// `ensureDefaultWorkspace` runs on effectively every request and two concurrent calls for an
// account with no default would otherwise both SELECT nothing and both INSERT. Both dialects
// enforce it, one literal apart:
//   sqlite (0044):   CREATE UNIQUE INDEX … `workspaces_one_default` ON `workspaces` (`account_id`)
//                    WHERE `is_default` = 1;
//   postgres (0031): CREATE UNIQUE INDEX … workspaces_one_default ON workspaces (account_id)
//                    WHERE is_default;
// With it in place, `ensureDefaultWorkspace` is `INSERT … ON CONFLICT DO NOTHING` then re-SELECT
// — the loser of a race reads the winner's row instead of 500ing.

// EXACTLY ONE WORKSPACE PER REPO, AS A DATABASE FACT. The unique on (account_id, repo_id) is what
// makes that structural: assigning a repo elsewhere is an UPSERT on that key, i.e. a MOVE, and no
// code path can produce a second membership row. `repo_id` alone would do (repos.id is a global
// PK) — account_id rides in the key so the isolation predicate and the conflict target are the
// same columns, the same discipline the old repo_reviewers used.
//
// WHY A TABLE AND NOT A `repos.workspace_id` COLUMN. SQLite cannot ADD a CONSTRAINT to an
// existing table and cannot cheaply make an existing column NOT NULL; a NOT NULL FK column on
// `repos` therefore means rebuilding `repos` (create-copy-drop-rename) under `foreign_keys=ON`,
// with every child FK in the schema pointing at it mid-flight. That is a large, irreversible
// risk for a column, and it is exactly why 0042 created `repo_reviewers` fresh rather than
// altering anything. A join table arrives fully constrained on day one.
//
// THE RESIDUAL RISK, and it is real: a repo with NO membership row is invisible to every
// workspace-scoped read. It is closed on both sides —
//   • WRITE: sync/upsert.ts `upsertRepo` inserts the membership row in the SAME runTransaction
//     as the repo row, ON CONFLICT (account_id, repo_id) DO NOTHING so re-adding an existing repo
//     never moves it out of the workspace a human put it in.
//   • READ: `ensureRepoMemberships(accountId)` (queries.ts) diffs the account's repo ids against
//     its membership repo ids IN JS (the portable anti-join `getUnassignedRepoIds` already used)
//     and inserts the missing ones into Default. It is called from `listWorkspaces` and from
//     `resolveWorkspaceScope`, i.e. on every page load and every scoped request.
//     ⚠ IT IS A WRITE ON ESSENTIALLY EVERY GET, so the insert MUST carry
//     `ON CONFLICT (account_id, repo_id) DO NOTHING` (concurrent requests WILL race the unique).
//     It writes the membership row and NOTHING else — there is no second visibility column left
//     to touch (`repos.inbox_watch` was dropped in 0046), which is one of the things that made
//     collapsing to a single axis worth doing: a repair pass can no longer have a side effect.
//
// THE WORKSPACE CASCADE IS A SAFETY NET, NOT THE DELETE PATH. `deleteWorkspace` MOVES the
// workspace's repos to Default inside its transaction BEFORE deleting the row, so the cascade
// finds nothing to do. It exists so account erasure and a hand-run `DELETE FROM workspaces`
// cannot leave orphan membership rows.
export const workspaceRepos = sqliteTable(
  'workspace_repos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // No single-column FKs: both are the COMPOSITE declarations below.
    workspaceId: integer('workspace_id').notNull(),
    repoId: integer('repo_id').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    // ── EXTERNAL REPOS (migration 0188; docs/DATA-MODEL.md § External repos) ─────────────────────
    // shared `WorkspaceRepoMode`: 'watched' (the default — everything this file says about a
    // member) or 'external' — a repo the team changes but does not maintain (an infrastructure
    // platform's config repo). An external repo is cloned by Implement / AI Fix, linked to tickets
    // and related repos, but its PRs are NOT watched: only its PROJECT PRs (db/external-repos.ts —
    // an allowlisted ticket key, or an author who maintains a WATCHED repo here) reach Open PRs and
    // Pending, nothing of it reaches Reports, and NO automatic action ever runs on it.
    // ⚠ READ ONLY THROUGH db/external-repos.ts and `resolveWorkspaceScope` — never a raw filter.
    // A MOVE to another workspace KEEPS it (no mover writes it): a repo the reader marked external
    // must never start getting automatic actions as a side effect of a move or a workspace delete.
    mode: text('mode').notNull().default('watched'),
  },
  (t) => ({
    // One workspace per repo, structurally. Also the upsert conflict target for
    // assignReposToWorkspace.
    accountRepoUx: uniqueIndex('workspace_repos_account_repo').on(t.accountId, t.repoId),
    accountWorkspaceIdx: index('workspace_repos_account_workspace_idx').on(
      t.accountId,
      t.workspaceId,
    ),
    repoIdx: index('workspace_repos_repo_idx').on(t.repoId),
    // Tenancy as a constraint. `workspaceId` arrives in a REQUEST BODY, so a plain
    // `REFERENCES workspaces(id)` would accept (account 2, workspace 10) where workspace 10
    // belongs to account 1 — both halves individually valid. NAMED so Postgres quotes it in the
    // violation message and a grep for the name finds a live constraint. (SQLite parses and
    // stores the name but never reports it — its error is the bare "FOREIGN KEY constraint
    // failed" and `PRAGMA foreign_key_list` has no name column — so on that side it is
    // documentation that at least matches the stored DDL.)
    workspaceAccountFk: foreignKey({
      name: 'workspace_repos_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
    repoAccountFk: foreignKey({
      name: 'workspace_repos_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- EXTRA External memberships (migration 0191; docs/DATA-MODEL.md § External repos) ----
//
// A repo has ONE home row in `workspace_repos` (Maintained or External there — every per-repo
// "which workspace is this repo in" join keeps reading that one row) and may be EXTERNAL in any
// number of OTHER workspaces through this table: listed under that workspace's repos, usable by its
// builds and fixes, and its PROJECT PRs on that workspace's boards. ⚠ Never a row for the home
// workspace (every writer in queries.ts deletes it on a move). ⚠ READ ONLY THROUGH
// db/external-repos.ts (`externalRepoIds`, `extraExternalMemberships`) — never a raw join.
export const workspaceExternalRepos = sqliteTable(
  'workspace_external_repos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    repoId: integer('repo_id').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountWsRepoUx: uniqueIndex('workspace_external_repos_account_ws_repo').on(t.accountId, t.workspaceId, t.repoId),
    accountRepoIdx: index('workspace_external_repos_account_repo_idx').on(t.accountId, t.repoId),
    workspaceAccountFk: foreignKey({
      name: 'workspace_external_repos_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
    repoAccountFk: foreignKey({
      name: 'workspace_external_repos_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- STORY CHAT (CORE) — migration 0192; docs/STORY-CHAT.md ----
//
// Quick, read-only questions about one story. A chat belongs to (account, workspace, ticket ident); its turns are
// kept so a chat can be read and continued later. The live agent is memory only (story-chat/live.ts).
// Limn's OWN record: never an import of the reader's Claude or Codex sessions.
export const storyChats = sqliteTable(
  'story_chats',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    /** Shared `trackerTicketIdent`. */
    ticketIdent: text('ticket_ident').notNull(),
    /** The first question, shortened. */
    title: text('title').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    idAccountUx: uniqueIndex('story_chats_id_account').on(t.id, t.accountId),
    accountTicketIdx: index('story_chats_account_ws_ticket_idx').on(t.accountId, t.workspaceId, t.ticketIdent, t.updatedAt),
    workspaceAccountFk: foreignKey({
      name: 'story_chats_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

export const storyChatTurns = sqliteTable(
  'story_chat_turns',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    chatId: integer('chat_id').notNull(),
    question: text('question').notNull(),
    answer: text('answer'),
    /** 'running' | 'done' | 'failed' | 'stopped'. */
    status: text('status').notNull(),
    error: text('error'),
    provider: text('provider'),
    model: text('model'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    finishedAt: integer('finished_at', { mode: 'timestamp' }),
  },
  (t) => ({
    chatIdx: index('story_chat_turns_chat_idx').on(t.chatId, t.id),
    chatAccountFk: foreignKey({
      name: 'story_chat_turns_chat_account_fk',
      columns: [t.chatId, t.accountId],
      foreignColumns: [storyChats.id, storyChats.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- The REPO half of the Pending mute (CORE, free) — migration 0058 / pg 0045 ----
//
// PRESENCE IS THE FACT: one row per (account, repo) the reader has muted for Pending, no
// `muted` boolean and no "considered, not muted" row, so every reader is a single indexed
// existence check. The effective answer for a repo is
//
//     muted  ==  its workspace's `workspaces.pending_muted`  OR  a row here
//
// ⚠ TWO INDEPENDENT FACTS, OR-ed — NOT AN INHERITANCE CHAIN, and the difference is the whole
// design. `null`-means-inherit is a named bug class here (`workspace_reviewers.monthly_cents`,
// the Slack target, the sprint cadence): it needs a resolver, and "which grain am I reading?"
// becomes a question every call site answers separately. There is no resolver — there is one
// union, computed once in db/pending-mute.ts. Un-muting a workspace does not un-mute a repo the
// user muted by name, and muting a workspace does not overwrite (or silently adopt) the repo
// rows underneath it.
//
// ⚠ NO `workspace_id` COLUMN, DELIBERATELY. A repo belongs to EXACTLY ONE workspace
// (`workspace_repos`, UNIQUE (account_id, repo_id)); copying that fact onto this row would give
// the account two answers to "which workspace is this repo in", and A FACT LIVES AT EXACTLY ONE
// GRAIN. The consequence is intended: moving a repo to another workspace carries its mute with
// it, which is the honest reading of "I muted that repository". The Settings screen scopes the
// LIST it shows by membership; the stored fact stays repo-grained.
//
// ⚠ THIS IS NOT THE DROPPED `repos.inbox_watch` AXIS (migration 0046), and it is not a column on
// `repos` for exactly that reason. `inbox_watch` decided whether a repo's work was VISIBLE, i.e.
// a SECOND scope competing with membership. Nothing here changes any screen's population: a
// muted repo is fully live on Feed, Timeline, Activity, Bots and the Pending board. What changes
// is whether its rows may CLAIM THE READER'S TURN and interrupt them.
export const pendingMutedRepos = sqliteTable(
  'pending_muted_repos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // No single-column FK: it is the COMPOSITE declaration below.
    repoId: integer('repo_id').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    // One row per muted repo — and the upsert conflict target for the settings write.
    accountRepoUx: uniqueIndex('pending_muted_repos_account_repo').on(t.accountId, t.repoId),
    // Tenancy as a constraint, not a convention: `repoId` arrives in a REQUEST BODY, so a plain
    // `REFERENCES repos(id)` would accept (account 2, repo 10) where repo 10 belongs to account
    // 1 — both halves individually valid. NAMED, and the hand-written migrations spell the same
    // name; Postgres quotes it in the violation message, SQLite stores it but never reports it.
    repoAccountFk: foreignKey({
      name: 'pending_muted_repos_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- Related repos (CORE, free) — migration 0131 ----
//
// Repos of ONE workspace the reader reviews together (a frontend and its backend): a deep review of a
// PR in one reads the companion change in the other, read-only (docs/CLAUDE-REVIEW.md § Related
// repos). SYMMETRIC, stored BOTH WAYS (two rows per pair) so every read is one indexed lookup by
// `repo_id`. Off by default: no rows.
//
// ⚠ BOTH REPOS MUST BE MEMBERS OF `workspace_id` NOW. A move out of the workspace deletes the repo's
// rows (`dropRepoRelations`, called by every membership writer and by `deleteRepo`), and every reader
// joins membership anyway, so a row a path forgot to delete is never READ. All three ids arrive in a
// request, so all three are COMPOSITE FKs against `(id, account_id)`.
export const repoRelations = sqliteTable(
  'repo_relations',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    repoId: integer('repo_id').notNull(),
    relatedRepoId: integer('related_repo_id').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    pairUx: uniqueIndex('repo_relations_pair').on(t.accountId, t.workspaceId, t.repoId, t.relatedRepoId),
    repoIdx: index('repo_relations_account_repo_idx').on(t.accountId, t.repoId),
    workspaceAccountFk: foreignKey({
      name: 'repo_relations_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
    repoAccountFk: foreignKey({
      name: 'repo_relations_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
    relatedRepoAccountFk: foreignKey({
      name: 'repo_relations_related_repo_account_fk',
      columns: [t.relatedRepoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- Sandbox "Always allow" hosts (CORE) — migration 0173 ----
//
// The hosts a reader allowed for every sandbox session of ONE workspace (docs/SANDBOX.md § The
// allow-list): a denied host's "Always allow in this workspace" button, or Settings → Workspace →
// Sandbox. PRESENCE IS THE FACT: one row per rule, the rule normalised by the proxy's own parser
// (`validateReaderRule`), so the unique index never holds two spellings of one host. The session's
// effective list is the UNION of the built-in defaults, these rows and its own "Allow for this session"
// hosts (in memory only); nothing here is inherited across workspaces. `workspace_id` arrives in a
// request, so it is a COMPOSITE FK against (id, account_id); a deleted workspace takes its rows with it.
export const sandboxAllowedHosts = sqliteTable(
  'sandbox_allowed_hosts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    rule: text('rule').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    ruleUx: uniqueIndex('sandbox_allowed_hosts_rule').on(t.accountId, t.workspaceId, t.rule),
    workspaceAccountFk: foreignKey({
      name: 'sandbox_allowed_hosts_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- Sandbox workspace settings (CORE) — migration 0174 ----
//
// Settings → Workspace → Sandbox (docs/SANDBOX.md § The workspace mirror): ONE row per (account,
// workspace), nothing inherited. NO ROW = every default. The ONE reader/writer is
// db/sandbox-settings.ts. `memory_projects_json` NULL = the default (every project found with
// memories); a JSON array is the reader's ticks (absolute folders). Resource columns NULL = Limn's
// default. `workspace_id` arrives in a request: COMPOSITE FK against (id, account_id), cascade.
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId].
export const sandboxWorkspaceSettings = sqliteTable(
  'sandbox_workspace_settings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    localFolder: text('local_folder'),
    memoryProjectsJson: text('memory_projects_json'),
    userClaudeMd: integer('user_claude_md', { mode: 'boolean' }).notNull().default(true),
    userSkills: integer('user_skills', { mode: 'boolean' }).notNull().default(false),
    startDir: text('start_dir'),
    globalProxyEnv: integer('global_proxy_env', { mode: 'boolean' }).notNull().default(false),
    cpus: integer('cpus'),
    memoryGb: integer('memory_gb'),
    diskGb: integer('disk_gb'),
    /** Migration 0175: the picked compose files, JSON `SandboxServiceStackChoice[]`; NULL = none. */
    servicesJson: text('services_json'),
    /** Migration 0208: AI Fix loads every workspace repository (read only). NULL = on; false = the narrow set. */
    fixAllRepos: integer('fix_all_repos', { mode: 'boolean' }),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountWsUx: uniqueIndex('sandbox_workspace_settings_account_ws').on(t.accountId, t.workspaceId),
    workspaceAccountFk: foreignKey({
      name: 'sandbox_workspace_settings_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- My Turn dismissals (CORE, free, both modes) ----
// "Take this off my plate for now." One row per dismissed SUBJECT — a pull request, or a repo for a
// red default branch — never per card: a PR can hold several My Turn jobs, and dismissing the one
// on screen must not surface the next. Read ONLY inside `getMyTurn` (db/my-turn-dismissals.ts).
//
// ⚠ NOT THE TABLE MIGRATION 0060 DROPPED, though it has the same name. That one backed a "Done"
// button that NEVER EXPIRED — a PR whose ball came back stayed hidden behind it for weeks. This one
// holds one timestamp and the fold does the rest: an item whose clock is LATER than `dismissed_at`
// shows again, and a subject with no My Turn item at all (acted on, closed, request withdrawn)
// discharges its row, so the next summons starts fresh. It never outlives the thing it dismissed.
//
// Exactly one of `pr_id` / `repo_id` is set (the writer's rule; both routes name one). Both are
// COMPOSITE FKs against `(id, account_id)`, so a cross-account pair fails in the database.
export const myTurnDismissals = sqliteTable(
  'my_turn_dismissals',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // No single-column FKs: both are the COMPOSITE declarations below.
    prId: integer('pr_id'),
    repoId: integer('repo_id'),
    dismissedAt: integer('dismissed_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    // The upsert targets — one row per subject. NULLs are distinct in both dialects, so a trunk row
    // (pr_id NULL) never collides with another trunk row on the PR index, and vice versa.
    accountPrUx: uniqueIndex('my_turn_dismissals_account_pr').on(t.accountId, t.prId),
    accountRepoUx: uniqueIndex('my_turn_dismissals_account_repo').on(t.accountId, t.repoId),
    prAccountFk: foreignKey({
      name: 'my_turn_dismissals_pr_account_fk',
      columns: [t.prId, t.accountId],
      foreignColumns: [pullRequests.id, pullRequests.accountId],
    }).onDelete('cascade'),
    repoAccountFk: foreignKey({
      name: 'my_turn_dismissals_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- Bot-Triage Platform (WS1 / WS6) ----
// THE BOT OBJECT: one row per (account, WORKSPACE, actor). It replaces BOTH `repo_reviewers`
// (the judgement, per repo) and `account_reviewers` (identity + price, per account).
//
// WHY ONE TABLE NOW. The two-table split existed because judgement and identity lived at
// DIFFERENT grains: "not a bot on web" had to not blank CodeRabbit's brand colour on api and
// infra. With one workspace as the only scope, both facts are about the same key — so a second
// table would key on the identical three columns and be joined at every call site, i.e. this
// table with extra steps. "CodeRabbit in 6 repos of a workspace" is ONE row: one judgement, one
// price, one brand colour.
//
// ⚠ WHAT MUST NOT BE LOST WITH THE SPLIT: the two PROVENANCE FLAGS stay separate columns and are
// honoured INDEPENDENTLY. `source` owns automated/role/confidence/reasons; `identity_source` owns
// kind/label. A classification pass that respects only one of them either reverts a human's vendor
// correction or freezes auto-detection. Inside one row this is a narrowed `set:` object, not a
// table boundary, so it is code discipline now and it is pinned by tests.
//
// ⚠ `monthly_cents` IS NEVER IN ANY DERIVED **UPDATE**. It is the one column no classifier can
// regenerate, so exactly ONE writer touches it and it names exactly ONE row:
//   `setReviewerCost` — an UPDATE keyed on (account_id, workspace_id, author_user_id). The price
//   is per WORKSPACE, like every other attribute on this row: editing it in workspace A leaves
//   A's siblings alone and they may hold different numbers. There is no fan-out and no INSERT
//   seed. A newly created row's price is simply NULL until someone sets it, and the column
//   appears in no other `set:` object anywhere in the codebase.
// NULL = no price set, 0 = "recorded as free". Nothing inherits; there is no chain behind a `??`.
// Storage is integer CENTS in both dialects (pg `numeric` has no sqlite twin and node-postgres
// returns it as a STRING; REAL is a float64 that cannot hold money); the WIRE is DOLLARS,
// converted only at the store boundary, clamped to MAX_MONTHLY_CENTS. The ROUNDING RULE is fixed
// and identical in both dialects — cents = floor(usd × 100 + 0.5) evaluated in IEEE-754 binary64.
//
// ⚠ RENDERING RULE, and it is the client's job because no schema can enforce it: within ONE
// workspace there is exactly one row per actor, so a total there is a plain sum. ACROSS
// workspaces it must never be summed — six workspaces each listing a $120 CodeRabbit is either
// six subscriptions or one seen six ways, and the app must not assert which. Compare-workspaces
// shows the figures side by side and does not total them.
//
// WHY `workspace_reviewers` AND NOT `workspace_bots`: a row may legitimately say
// `automated: false` — a human someone corrected off the bot list — so "bots" would be a lie for
// a real, load-bearing subset of the table. The name states the KEY, exactly as the table names
// it replaces did: reviewers, per workspace.
//
// ⚠ THE WORKSPACE CASCADE IS FAR MORE DANGEROUS HERE than on workspace_repos: it would destroy
// every manual judgement, every manual vendor name and every `monthly_cents` in the workspace —
// money the user typed — while the repos survive. `deleteWorkspace` therefore ALSO re-homes the
// reviewer rows to Default before deleting the workspace row. Under the old model deleting a team
// touched no classification at all, so this is a NEW failure mode and it must be closed in code,
// not in copy.
export const workspaceReviewers = sqliteTable(
  'workspace_reviewers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // NOTE THE MISSING `.references()`: this column's foreign key is the COMPOSITE one declared
    // in the table config below, `(workspace_id, account_id) → workspaces(id, account_id)`.
    workspaceId: integer('workspace_id').notNull(),
    // No cascade: `users` is GLOBAL storage shared by every account and is never deleted.
    authorUserId: integer('author_user_id')
      .notNull()
      .references(() => users.id),
    // ── JUDGEMENT (owned by `source`) ──
    automated: integer('automated', { mode: 'boolean' }).notNull(),
    // ReviewerRole — 'review' | 'quality_check' | 'dependency' | 'code_agent' | 'release' |
    // 'housekeeping'. Just a FLAG ON THIS OBJECT, orthogonal to `kind` (vendor identity): a login
    // keeps its brand while being marked a linter. `automated` stays TRUE for every automation
    // role, so exclusion + the feed are unaffected; only the SCORING sets (behaviour, dedup,
    // benchmark, ROI) narrow, and they narrow to EXACTLY 'review' — never "not quality_check",
    // which would re-admit all four newer roles. NOT NULL DEFAULT 'review' so a row written by an older code path
    // still means something. Migration 0053 re-derives it for every row whose `source` is not
    // 'manual' — the stored value beats the login seed on read, so a widened vocabulary in code
    // does nothing for an actor that has already been classified.
    role: text('role').notNull().default('review'),
    confidence: text('confidence').notNull(), // ClassificationConfidence — 'high'|'medium'|'low'
    source: text('source').notNull(), // ClassificationSource; 'manual' is never re-derived
    reasonsJson: text('reasons_json', { mode: 'json' }).$type<string[]>(),
    // ── IDENTITY (owned by `identity_source`) ──
    // Vendor identity — drives BOT_VENDOR_META / automatedReviewerMeta() colour + brand name.
    // NULL when this actor is not automated in this workspace.
    kind: text('kind'), // AutomatedReviewerKind | null
    label: text('label'), // human-set display name; null ⇒ brand name ⇒ login
    // Provenance of `kind` + `label` ONLY — 'auto' (the classifier derived them) | 'manual' (a
    // human named this thing and the classifier must leave it alone). IT IS NOT THE SAME FIELD AS
    // `source`, and keeping the two apart is what stops a vendor correction reverting a
    // judgement (and vice versa) now that they share a row.
    identitySource: text('identity_source', { enum: ['auto', 'manual'] })
      .notNull()
      .default('auto'),
    // ── PRICE (owned by nothing derived; one writer only) ──
    monthlyCents: integer('monthly_cents'),
    // How `monthly_cents` is READ: 'flat' = the whole workspace subscription; 'per_seat' = a
    // per-seat unit price, multiplied on read by the workspace's derived human seat count.
    // The product (seats × cents) is NEVER stored — it can exceed int4 and would go stale.
    // Written ONLY by `setReviewerCost`, exactly like `monthly_cents` (same one-writer rule,
    // same standalone cost route; never in any derived UPDATE, never in the PATCH body).
    costModel: text('cost_model', { enum: ['flat', 'per_seat'] })
      .notNull()
      .default('flat'),
    // ── TRUST (migration 0147; one writer, `setDependencyAutomation`) ──
    // The reader marked this DEPENDENCY bot as belonging to the project: Settings → Dependencies may
    // approve its PRs and resolve their conflicts. true = trusted, false = NOT trusted (the reader's
    // untick, stored explicitly so it wins). NULL = untouched, RESOLVED on read by
    // `dependencyTrustedOf` (merge/dependency-rules.ts): trusted for dependabot[bot] and renovate[bot]
    // (GitHub App logins: the `[bot]` suffix is reserved), untrusted for every other bot. Like the
    // price, nothing derived ever writes it (no detection UPDATE names it, no INSERT seeds it).
    dependencyTrusted: integer('dependency_trusted', { mode: 'boolean' }),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    // The upsert conflict target for EVERY writer. A stale target type-checks perfectly and
    // raises "no unique or exclusion constraint matching the ON CONFLICT specification" at
    // RUNTIME, in both dialects, only when a row is actually written.
    accountWorkspaceAuthorUx: uniqueIndex('workspace_reviewers_account_workspace_author').on(
      t.accountId,
      t.workspaceId,
      t.authorUserId,
    ),
    // Listing one workspace's reviewers (Bots Monitoring → Classification).
    accountWorkspaceIdx: index('workspace_reviewers_account_workspace_idx').on(
      t.accountId,
      t.workspaceId,
    ),
    // Reaching every row of ONE actor across the account's workspaces.
    accountAuthorIdx: index('workspace_reviewers_account_author_idx').on(
      t.accountId,
      t.authorUserId,
    ),
    // ── TENANCY AS A CONSTRAINT, NOT A CONVENTION ────────────────────────────────────────
    // `workspace_id` arrives in a REQUEST BODY rather than from sync. A plain
    // `workspace_id → workspaces(id)` FK accepts (account 2, workspace 10) where workspace 10
    // belongs to account 1 — both halves are individually valid — so the only thing between that
    // and a row written into another tenant's workspace would be one hand-written predicate in
    // one handler. The composite FK makes the PAIR itself the thing that must exist, and it needs
    // the `workspaces_id_account` unique index that exists for exactly this purpose.
    //
    // THE `name` IS REAL, NOT DECORATION — the hand-written migrations SPELL IT (`CONSTRAINT
    // "workspace_reviewers_workspace_account_fk" FOREIGN KEY …`) in both dialects, so the
    // declaration and the emitted DDL say the same thing. In Postgres the name is what the
    // violation message quotes; SQLite stores it but never reports it.
    workspaceAccountFk: foreignKey({
      name: 'workspace_reviewers_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// NOTE: `repo_reviewers` (account, repo, author) and `account_reviewers` (account, author) were
// the TWO-GRAIN bot store this replaces — the judgement per repo, the identity + price per actor.
// Both are DROPPED by migration 0045 / pg 0032, which folds them onto `workspace_reviewers`
// above. The split existed only because those facts sat at different grains; with the workspace
// as the one scope they are facts about the same key. Leaving either table behind would leave a
// second, differently-keyed answer to the same question in every database — the exact failure
// `bot_review_classification` was dropped to avoid. Don't reintroduce a schema binding for either.

// NOTE: the `bot_mute_rules` table (migration 0029) backed a removed feature — the
// Pierre-only "hide" mute + the standing auto-resolve cron. Both were dropped; resolving
// likely-addressed bot threads is now strictly user-initiated + confirm-gated (see
// bot-triage/resolve.ts). The table is left orphaned in existing DBs (no drop migration);
// don't reintroduce a schema binding for it.

// NOTE: `teams` + `team_repos` (the many-to-many grouping a repo could sit in 0..N of) are what
// `workspaces` + `workspace_repos` above replace. Both are DROPPED by migration 0044 / pg 0031,
// which preserves the team IDS as workspace ids (a URL, a bookmark, a persisted filter and a
// plugin cache row all carry the number) and gives every repo exactly one membership row. The
// four scope sentinels those tables needed ('all' / 'none' / 'teams' / a set) are gone with them:
// there is one workspace id and no parsers. Don't reintroduce a schema binding for either.

// ── Cross-org benchmark network (CORE, cloud-only, opt-in) ──────────────────────────────
// Phase 0 of the neutral review-bot benchmark: de-identified, AGGREGATE-ONLY weekly outcome
// stats per known vendor, contributed by opted-in cloud accounts (see accounts.benchmarkOptIn),
// so a later paid feature can show "your CodeRabbit is 38% acted-on vs a 45% peer median".
// NO raw text / logins / repo names / PR titles ever land here — counts only. `in_house` /
// `pierre` are EXCLUDED at collection (not comparable across orgs / identifying). Written ONLY
// by the firewalled weekly rollup (sync/benchmark-rollup.ts) from each account's OWN data, so
// collection stays accountId-scoped; the CROSS-account read is the future serving job (Phase 1),
// which applies k-anonymity (K>=5). Serving (percentiles/cohorts) lives in the Pro plugin later.
export const benchmarkContributions = sqliteTable(
  'benchmark_contributions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // A known review-bot vendor kind (shared ReviewBotKind). Never in_house/pierre.
    vendorKind: text('vendor_kind').notNull(),
    // ISO-week start (UTC Monday 00:00) the aggregates cover.
    weekStart: integer('week_start', { mode: 'timestamp' }).notNull(),
    // Deterministic weekly outcome aggregates — counts only.
    threads: integer('threads').notNull().default(0),
    comments: integer('comments').notNull().default(0),
    // "acted-on" = resolved | likely_addressed | a human replied after the bot (the same
    // heuristic the ROI panel uses; approximate — the UI says so).
    actedOn: integer('acted_on').notNull().default(0),
    untouched: integer('untouched').notNull().default(0),
    humanFollow: integer('human_follow').notNull().default(0),
    // Oldest still-untouched thread age (days) in the week; null when none untouched.
    oldestUntouchedDays: integer('oldest_untouched_days'),
    // Covariate: the account's active-contributor size bucket at contribution time
    // ('1' | '2-5' | '6-20' | '21-50' | '51-200' | '200+'), so cohorts can condition on size.
    orgSizeBucket: text('org_size_bucket').notNull(),
    // RESERVED for FUTURE ML-derived aggregate distributions (category mix / severity mix /
    // precision-by-category) — populated by the SAME rollup once the classifier ships, still
    // aggregate-only JSON. Null in Phase 0. Forward hook so ML enrichment needs no new migration.
    mlMetrics: text('ml_metrics'),
    // Contribution-format version so the row shape can evolve unambiguously.
    schemaVersion: integer('schema_version').notNull().default(1),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    // One row per (account, vendor, week) — the idempotent upsert target. accountId-first so
    // uniqueness is per-tenant (two accounts contribute the same vendor+week independently).
    uniq: uniqueIndex('bench_contrib_uniq').on(t.accountId, t.vendorKind, t.weekStart),
    accountIdx: index('bench_contrib_account_idx').on(t.accountId),
    // Serving-side cohort scans (Phase 1): all accounts' rows for a vendor across weeks.
    cohortIdx: index('bench_contrib_cohort_idx').on(t.vendorKind, t.weekStart),
  }),
);

// ── Cross-workspace full-text search index (CORE, no AI) ────────────────────────────────
// One row per searchable text unit — a PR (title + description), a review body, a review-comment,
// or a PR-comment — so a team lead can "pinpoint where certain text exists" across every repo on
// the account. Populated inside persistPr() (delete-by-prId then insert, so removed comments drop out) and
// backfilled from already-stored data at startup (sync/search-backfill.ts). Denormalized `accountId`
// is the tenant anchor: EVERY search filters on it, so cross-account isolation stays one indexed
// predicate (mirroring events/pullRequests). Matching is PORTABLE case-insensitive SUBSTRING
// (`lower(body) LIKE …`), so the identical query runs on SQLite and Postgres — substring is the
// right semantics for "find this exact text" (a Postgres `pg_trgm` GIN index is a drop-in
// accelerator, see the migration note). `threadId` lets a review-comment hit deep-link straight to
// its thread. Rebuilt per-PR, so no unique index is needed. FKs cascade so a repo/PR delete cleans up.
export const searchIndex = sqliteTable(
  'search_index',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id, { onDelete: 'cascade' }),
    kind: text('kind', {
      enum: ['pr', 'review', 'review_comment', 'pr_comment'],
    }).notNull(),
    // The entity id within its kind (prId / reviewId / reviewCommentId / prCommentId) — builds the
    // in-app anchor for the hit.
    refId: integer('ref_id').notNull(),
    // For review_comment rows: the owning reviewThreads.id, so a hit deep-links to the thread.
    // Null for the other kinds.
    threadId: integer('thread_id'),
    // Who wrote this unit (users.id) — powers "search by person" (matched via the users join) and
    // the author chip on a result. Nullable (ghost / deleted authors).
    authorId: integer('author_id').references(() => users.id),
    // The searchable text (PR rows carry title + description; the others carry the body).
    body: text('body').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    accountRepoIdx: index('search_account_repo_idx').on(t.accountId, t.repoId),
    prIdx: index('search_pr_idx').on(t.prId),
  }),
);

// ── ML severity/category labels for BOT-authored text (CORE, free tier, no LLM) ──────────
// One row per classified target. Written ONLY by the background enrichment worker
// (sync/ml-enrichment.ts), which POSTs batches to the `severity-api` microservice from the
// sibling `pierre-ml` repo. Read by the per-PR badge index and the Bots severity rollup.
// Full contract: docs/ML-SEVERITY.md.
//
// WHY THE ROW DENORMALISES accountId / repoId / prId / authorUserId, when `targetId` already
// names a row that could be joined for all four: `target_kind` is polymorphic across THREE
// tables, so every scoped read would otherwise be a three-way UNION of joins — including the
// Bots rollup, which groups by author across a whole workspace. These are SNAPSHOT facts about
// an immutable parent (a comment never changes PR or author), not a second writable copy of a
// live fact, so the "one fact, one grain" rule is not in play. accountId is additionally the
// tenant anchor every read filters on, per the project-wide rule.
//
// TARGET IDS ARE NOT FOREIGN KEYS. `target_id` lives in three different id spaces
// (reviewComments.id / prComments.id / reviews.id) so no single FK can express it — the same
// shape the dormant `pr_comment_annotations` table used. Cleanup rides the CASCADING pr_id FK
// instead: deleting a PR (deleteRepo, the retention sweep) takes its labels with it, which is
// why this table is deliberately absent from both hand-written delete paths (the `search_index`
// precedent). Its own comments can only be deleted WITH their PR, so nothing dangles.
export const mlCommentLabels = sqliteTable(
  'ml_comment_labels',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id, { onDelete: 'cascade' }),
    // MlLabelTargetKind — 'review_comment' | 'pr_comment' | 'review'.
    targetKind: text('target_kind', {
      enum: ['review_comment', 'pr_comment', 'review'],
    }).notNull(),
    // The target's own primary key WITHIN its kind. Not globally unique — which is exactly why
    // the unique index below carries target_kind.
    targetId: integer('target_id').notNull(),
    // The bot that wrote the labelled text (users.id). Denormalised so the Bots rollup is one
    // GROUP BY rather than a three-way union back to the source tables.
    authorUserId: integer('author_user_id')
      .notNull()
      .references(() => users.id),
    // MlSeverity, lowercased at the wire boundary ('nit'|'minor'|'major'|'critical').
    severity: text('severity', {
      enum: ['nit', 'minor', 'major', 'critical'],
    }).notNull(),
    // 0..3, nit → critical. The service's own ordinal, stored so ordering/thresholding is an
    // indexed integer comparison instead of a CASE over the enum.
    severityOrd: integer('severity_ord').notNull(),
    severityProb: real('severity_prob').notNull(),
    // ── THE VENDOR'S OWN CLAIM, kept BESIDE ours — never folded into it. ──────────────────
    // The severity the review bot declared for itself in its own markup (CodeRabbit's
    // "Major" badge and friends), parsed by the service's deterministic marker reader.
    // NULLABLE because most comments carry no vendor badge at all, and because an older
    // severity-api build omits the field entirely (the client reads it defensively → null).
    //
    // It is stored to be SHOWN NEXT TO ours ("CodeRabbit: Major · Pierre: Minor"), and for no
    // other purpose. On the 300-comment `gold_v2_sample` adjudication our model scores 0.700
    // exact / 0.303 ordinal MAE against the vendor badge's 0.474 / 0.697 — so this column is
    // materially LESS accurate than the one next to it. Nothing may derive, correct or
    // fall back to it: the disagreement is the product.
    vendorSeverity: text('vendor_severity', {
      enum: ['nit', 'minor', 'major', 'critical'],
    }),
    // How sure the marker reader is that it read a real vendor badge rather than inferred one
    // from prose. Advisory metadata ABOUT the column above, not about our own severity.
    vendorSeverityConfidence: text('vendor_severity_confidence', {
      enum: ['high', 'medium', 'low'],
    }),
    // MlCategory[] — multi-label, never empty.
    categories: text('categories', { mode: 'json' }).$type<string[]>().notNull(),
    // The service returns a probability for ALL eight categories; kept whole so a later
    // threshold change is a re-read rather than a re-score of the entire corpus.
    categoryProbs: text('category_probs', { mode: 'json' })
      .$type<Record<string, number>>()
      .notNull(),
    isSummary: integer('is_summary', { mode: 'boolean' }).notNull(),
    // Which backends served it, verbatim. Lacking 'modernbert-onnx' means the marker fallback
    // answered — a degraded deployment that must be VISIBLE, not silently lower quality.
    backend: text('backend').notNull(),
    modelVersion: text('model_version').notNull(),
    // sha256 of the exact text sent to the service. Comment bodies are MUTABLE (every sync
    // re-upserts them), so a boolean "enriched" flag or the row id would both go stale
    // invisibly; the hash is what lets a re-score be decided without a second model call.
    bodyHash: text('body_hash').notNull(),
    // The SOURCE comment's createdAt, copied so the Bots rollup can window without a
    // three-way union back to the polymorphic parents (and so the worker can order a
    // re-score newest-first). Immutable on the parent, so it never diverges.
    targetCreatedAt: integer('target_created_at', { mode: 'timestamp' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    // THE conflict target for every writer. accountId first so uniqueness is per tenant, and
    // target_kind is load-bearing: the three id spaces overlap freely.
    accountTargetUx: uniqueIndex('mcl_account_target').on(
      t.accountId,
      t.targetKind,
      t.targetId,
    ),
    // The per-PR badge index (one query serves every card on a PR).
    accountPrIdx: index('mcl_account_pr_idx').on(t.accountId, t.prId),
    // The Bots rollup: one workspace's repos, grouped by bot.
    accountRepoAuthorIdx: index('mcl_account_repo_author_idx').on(
      t.accountId,
      t.repoId,
      t.authorUserId,
    ),
  }),
);

// ── "@you" on a PR — the source of My Turn's @mention cards (CORE, no AI) ─────────────────────
// PRESENCE IS THE FACT: a row means "this account's viewer login is @mentioned somewhere on this
// PR" (a PR comment, a review body, or an inline review comment). There is no `mentioned` boolean
// and no row for "scanned, found nothing" — absence is the answer. The row also carries WHEN the
// newest such mention was made and by whom (`mentioned_at`), because the card clears when the
// viewer acts after that moment.
//
// WHY A TABLE AND NOT A COLUMN ON pull_requests. The fact is DERIVED and re-derivable, it is
// about a (tenant, PR) pair rather than about the PR, and it is sparse — 12 rows out of 8.5k PRs
// on this repo's own dev account. Widening the hottest table in the schema by a column that is
// false 99.9% of the time, and that every sync upsert would then have to carry, buys nothing.
//
// WRITTEN ONLY BY sync/mention-scan.ts, which re-derives the FULL set per account per tick and
// diffs it against what is stored — so an edited-away mention, a deleted comment, a renamed
// account and a 90-day backfill all converge within one tick with no write path needing a hook
// (the sync/ml-enrichment.ts precedent). `login` is the provenance of the derivation, not a
// second copy of `accounts.github_login`: it records which login this row was matched FOR, so a
// reader can refuse rows derived under a login the account no longer has instead of trusting a
// row the scan has not caught up with yet.
export const prMentions = sqliteTable(
  'pr_mentions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // Denormalised from the PR — a snapshot of an immutable parent fact (a PR never changes
    // repo), and what makes `deleteRepo` one indexed predicate rather than a join.
    repoId: integer('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    prId: integer('pr_id')
      .notNull()
      .references(() => pullRequests.id, { onDelete: 'cascade' }),
    // The viewer login this row was derived from, stored lowercased (matching is
    // case-insensitive, so the stored form has to be canonical or a reader's equality test
    // would depend on how GitHub happened to spell the login that day).
    login: text('login').notNull(),
    // The NEWEST mention of `login` on this PR by a person who is not the viewer and not
    // automation (the global automation set). NULL = the scanner has not stamped this row yet —
    // the reader shows NO card for it (under-notifying is the safe direction). Rewritten by every
    // scan tick. No FK on the author: a display hint the scanner rewrites, over a global table.
    mentionedAt: integer('mentioned_at', { mode: 'timestamp' }),
    mentionedByUserId: integer('mentioned_by_user_id'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    // THE conflict target — one row per (tenant, PR), which is exactly the presence semantics.
    accountPrUx: uniqueIndex('prm_account_pr').on(t.accountId, t.prId),
    // deleteRepo deletes by repo; the retention sweep and deletePrSubtree delete by PR id, which
    // is NOT a prefix of the unique above.
    accountRepoIdx: index('prm_account_repo_idx').on(t.accountId, t.repoId),
    prIdx: index('prm_pr_idx').on(t.prId),
  }),
);

// ════════════════════════════════════ THE ISSUE TRACKER (CORE) ════════════════════════════════════
// Moved out of the private plugin at apiVersion 23 (migration 0088 / pg 0075) — the tracker is FREE
// and runs in the public `npx limn-review` install. Contract: docs/TRACKERS.md.

// ── workspace_trackers: ONE tracker per workspace ─────────────────────────────────────────────────
// provider ('jira' | 'github' | 'linear' | 'notion'), the base URL links are built on, the project-key
// allowlist, the match scope, and — for Jira and Linear — the API credential.
//
// ⚠ `auth_token` IS A CREDENTIAL — the provider's API token (Jira: an API token with `auth_email`,
// or a Server / Data Center personal access token without; Linear: a personal API key). ONE slot per
// workspace because there is ONE tracker per workspace; it belongs to ONE site and is cleared when
// the base URL's site changes (a Jira host; a Linear workspace, `linear.app/<key>`).
// Stored `sealed:v1:<iv:tag:ct>` when the process can seal (ENCRYPTION_KEY — always in cloud),
// `plain:<token>` on a local install without a key (the same trust as that machine's `gh` token). NEVER on the wire (`hasToken` only), never logged, NEVER in
// the account export (export-account.ts names this table's columns, never `select()`).
//
// Tenancy is STRUCTURAL: `workspace_id` arrives in a request PATH, so the named composite FK makes
// the (workspace, account) PAIR the thing that must exist, exactly like workspace_reviewers.
// Deleting the workspace deletes its tracker (cascade) — a tracker is a fact about that team.
//
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId].
export const workspaceTrackers = sqliteTable(
  'workspace_trackers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // The composite FK below, not a `.references()`.
    workspaceId: integer('workspace_id').notNull(),
    // TrackerProvider | 'none' | null. 'none' = the workspace CHOSE no tracker; NULL = no choice
    // stored, so the AUTOMATIC default applies (GitHub Issues when a repo uses it, else none —
    // tracker/settings.ts `effectiveTrackerRow`, migration 0094). A missing row reads like NULL.
    provider: text('provider'),
    baseUrl: text('base_url'),
    // Comma-joined, normalised project prefixes; null = no allowlist (heuristic detection).
    projectKeys: text('project_keys'),
    // 'title' | 'title_branch'; null reads as 'title_branch' (the behaviour before the setting).
    matchScope: text('match_scope'),
    // Jira Cloud signs in with email + API token (HTTP Basic); null = Bearer (Server / Data Center).
    authEmail: text('auth_email'),
    authToken: text('auth_token'),
    // NOTION ONLY (migration 0144; docs/TRACKERS.md § Notion): the property mapping as JSON (shared
    // `NotionTrackerMapping` — the database id, the Unique ID property + prefix, status / assignee /
    // sprint / type / criteria / blocked-by properties). Not a secret; cleared when the database URL
    // moves to another database. NULL = not mapped (a Notion workspace then reads nothing).
    notionConfig: text('notion_config'),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountWorkspaceUx: uniqueIndex('workspace_trackers_account_workspace').on(t.accountId, t.workspaceId),
    workspaceAccountFk: foreignKey({
      name: 'workspace_trackers_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// ── tracker_tickets: ONE ROW PER (account, pull request, detected key) ───────────────────────────
// The tracker is read when a pull request is RECEIVED into Limn — first synced, or its title / head
// branch changes so the detected key set changes — and refreshed on a TTL while the PR is open, by
// the pull-based worker in tracker/worker.ts. Every consumer (the PR pane's story panel, the Open
// PRs ticket row and stacks, the ticket review) reads these rows and makes NO tracker call.
//
//   • `provider` + `api_root` + `issue_key` ARE THE TICKET'S IDENTITY — the ident
//     `<provider>:<api_root>#<issue_key>`. `api_root` is the provider's CANONICAL site root (Jira:
//     shared `jiraApiRoot`); a row whose root no longer matches the workspace's tracker is treated
//     as never read.
//   • `state` remembers a refusal (`not_found` / `no_access` / `failed`) so it is not hammered;
//     `next_check_at` is when the worker may ask again. A transient failure on a row that once read
//     keeps its content (state stays `ok`) and only moves `next_check_at`.
//   • `candidates_json` is every custom text field on the ticket (Jira), so the story panel's
//     "Criteria from → Change" picker opens with no call, and a field-setting change re-derives
//     `acceptance_criteria` for every stored ticket of that issue type at once.
//   • `changed_at` moves ONLY when MEMBERSHIP or STORY TEXT moves (tracker/store.ts
//     `storyOrMembershipMoved`) and feeds the ticket review's sweeper.
//
// This is the generalisation of the plugin's `pro_pr_jira_tickets` (plugin 0038/0039), whose rows a
// boot-time MOVE copies here once (tracker/legacy-import.ts). No FKs, like the table it replaces:
// pruned in BOTH delete paths, listed in `accountScopedTables()`.
//
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, prId, issueKey].
export const trackerTickets = sqliteTable(
  'tracker_tickets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').notNull(),
    workspaceId: integer('workspace_id').notNull(),
    prId: integer('pr_id').notNull(),
    // TrackerProvider. 'jira' for every row the plugin wrote.
    provider: text('provider').notNull().default('jira'),
    issueKey: text('issue_key').notNull(),
    // Where detection found it ('title' | 'branch') and its position in detection order.
    detectedFrom: text('detected_from').notNull(),
    detectOrder: integer('detect_order').notNull(),
    apiRoot: text('api_root').notNull(),
    url: text('url').notNull(),
    // 'ok' | 'not_found' | 'no_access' | 'failed'
    state: text('state').notNull(),
    errorCode: text('error_code'),
    title: text('title'),
    description: text('description'),
    acceptanceCriteria: text('acceptance_criteria'),
    acFieldId: text('ac_field_id'),
    acFieldName: text('ac_field_name'),
    // 'setting' | 'default' — whether the workspace's field choice or the name match picked it.
    acFieldSource: text('ac_field_source'),
    issueTypeId: text('issue_type_id'),
    issueTypeName: text('issue_type_name'),
    statusName: text('status_name'),
    // 'new' | 'indeterminate' | 'done', null when the tracker sent another.
    statusCategory: text('status_category'),
    assigneeName: text('assignee_name'),
    assigneeAccountId: text('assignee_account_id'),
    assigneeAvatarUrl: text('assignee_avatar_url'),
    candidatesJson: text('candidates_json'),
    omittedCandidates: integer('omitted_candidates').notNull().default(0),
    // Last SUCCESSFUL read; null until one.
    fetchedAt: integer('fetched_at', { mode: 'timestamp' }),
    // Last attempt, successful or not.
    checkedAt: integer('checked_at', { mode: 'timestamp' }).notNull(),
    // When the worker may read it again. Epoch 0 = due now (a forced refresh / field change).
    nextCheckAt: integer('next_check_at', { mode: 'timestamp' }).notNull(),
    changedAt: integer('changed_at', { mode: 'timestamp' }),
    // When this PR first joined the ticket (migration 0182): the row's FIRST insert only, never in the
    // upsert's update set (tracker/store.ts `upsertTicketRow`). NULL = a row from before 0182.
    linkedAt: integer('linked_at', { mode: 'timestamp' }),
    // The TICKET's own created / resolved instants as the tracker gave them (Jira `created` /
    // `resolutiondate`, GitHub Issues `createdAt` / `closedAt`, Linear `createdAt` / `completedAt`;
    // migration 0098, pg 0085). The label run buckets stories by the created week. NULL on a row
    // read before 0098 (filled on its next read; tracker/dates-backfill.ts nudges merged ones) or
    // when the tracker said none. Neither moves `changed_at` (not story text).
    issueCreatedAt: integer('issue_created_at', { mode: 'timestamp' }),
    issueResolvedAt: integer('issue_resolved_at', { mode: 'timestamp' }),
    // The tracker LINKS this ticket waits on (migration 0103 / pg 0090): Jira "is blocked by" /
    // "depends on" issuelinks, Linear "blocks" relations, each with the linked issue's key, title and
    // status (shared `TicketLinkBlocker[]`, read in the same issue read). NULL = never read (an older
    // row, or GitHub Issues — no links); [] = none. Not story text: does not move `changed_at`.
    blockedByJson: text('blocked_by_json', { mode: 'json' }).$type<TicketLinkBlocker[]>(),
    // The tracker's own status id (Jira `status.id`, Linear state id) — maps a board's column order.
    statusId: text('status_id'),
  },
  (t) => ({
    accountPrKeyUx: uniqueIndex('tracker_tickets_account_pr_key').on(t.accountId, t.prId, t.issueKey),
    accountWsTypeIdx: index('tracker_tickets_account_ws_type').on(t.accountId, t.workspaceId, t.issueTypeId),
    // Every PR on one ticket (one site), and the "changed since" read.
    accountSiteKeyIdx: index('tracker_tickets_account_site_key').on(
      t.accountId,
      t.provider,
      t.apiRoot,
      t.issueKey,
    ),
    accountChangedIdx: index('tracker_tickets_account_changed').on(t.accountId, t.changedAt),
    prIdx: index('tracker_tickets_pr').on(t.prId),
  }),
);

// ── tracker_ticket_comments: THE DISCUSSION UNDER A TICKET (migration 0141) ───────────────────────
// ONE ROW PER (account, provider, api_root, issue_key, comment_id) — per TICKET, never per PR (a ticket
// named by five PRs has its comments once). Written by the ticket worker from the SAME issue read
// (tracker/comments.ts `writeTicketComments`; docs/TRACKERS.md § Ticket comments): the newest
// TICKET_COMMENTS_KEPT (20) are upserted and the ticket's others deleted. A read that did not carry
// comments (undefined) or FAILED leaves the stored ones alone; `[]` — the tracker's positive "none" —
// clears them.
//
//   • `body` is markdown (Jira wiki markup / ADF converted), cut to TICKET_COMMENT_BODY_MAX (4000).
//   • `is_bot` — an automation's comment (Jira app accounts and automation names, GitHub bots by
//     `__typename` and the automation vocabulary, Linear integrations). STORED, never shown, never
//     given to a model.
//   • ⚠ NOT story text: nothing here moves `tracker_tickets.changed_at`, the story hash or a ticket
//     review fingerprint.
//
// No FKs (like tracker_tickets). Rows whose ticket no longer has ANY `tracker_tickets` row are deleted
// by the worker's key prune and by BOTH PR delete paths (db/ticket-comments-prune.ts); erased with the
// account (`accountScopedTables()`).
//
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, provider, apiRoot, issueKey,
// commentId].
export const trackerTicketComments = sqliteTable(
  'tracker_ticket_comments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').notNull(),
    provider: text('provider').notNull(),
    apiRoot: text('api_root').notNull(),
    issueKey: text('issue_key').notNull(),
    // The tracker's own id (Jira comment id, GitHub / Linear node id).
    commentId: text('comment_id').notNull(),
    authorName: text('author_name').notNull().default(''),
    authorId: text('author_id'),
    isBot: integer('is_bot', { mode: 'boolean' }).notNull().default(false),
    body: text('body').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }),
    // When Limn last read it.
    fetchedAt: integer('fetched_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    ticketCommentUx: uniqueIndex('tracker_ticket_comments_ticket_comment').on(
      t.accountId,
      t.provider,
      t.apiRoot,
      t.issueKey,
      t.commentId,
    ),
  }),
);

// ── pro_jira_ac_fields: WHICH JIRA FIELD HOLDS THE ACCEPTANCE CRITERIA ───────────────────────────
// ADOPTED IN PLACE from the plugin (its migration 0038) — same name, same columns, same index name,
// so an install where the plugin created it keeps its rows untouched (the ai_fixes precedent). One
// row per (account, workspace, Jira site, issue type): the reader's choice from the story panel's
// "Change" control. No row = the default rule (`defaultAcCandidate`). Jira-specific by nature.
//
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId, apiRoot,
// issueTypeId].
export const jiraAcFields = sqliteTable(
  'pro_jira_ac_fields',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').notNull(),
    workspaceId: integer('workspace_id').notNull(),
    apiRoot: text('api_root').notNull(),
    issueTypeId: text('issue_type_id').notNull(),
    fieldId: text('field_id').notNull(),
    fieldName: text('field_name').notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    accountWsSiteTypeUx: uniqueIndex('pro_jira_ac_fields_account_ws_site_type').on(
      t.accountId,
      t.workspaceId,
      t.apiRoot,
      t.issueTypeId,
    ),
  }),
);

// ── tracker_open_points_fields: WHERE AN ISSUE TYPE'S OPEN POINTS ARE READ (migration 0171) ──────
// One row per (account, workspace, tracker site, issue type) the reader set in Settings → Integrations
// (tracker/open-points-settings.ts; docs/TRACKERS.md § Open points). No row = 'auto' (a field named
// like "Open points", else the description's section). `mode` 'field' names `field_id`/`field_name`;
// 'none' = the description only. Open points themselves are DERIVED ON READ from the stored ticket
// (tracker/open-points.ts) — never stored. No FKs (like pro_jira_ac_fields); erased with the account.
//
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId, apiRoot,
// issueTypeId].
export const trackerOpenPointsFields = sqliteTable(
  'tracker_open_points_fields',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').notNull(),
    workspaceId: integer('workspace_id').notNull(),
    apiRoot: text('api_root').notNull(),
    issueTypeId: text('issue_type_id').notNull(),
    // 'field' | 'none'
    mode: text('mode').notNull(),
    fieldId: text('field_id'),
    fieldName: text('field_name'),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    accountWsSiteTypeUx: uniqueIndex('tracker_open_points_fields_account_ws_site_type').on(
      t.accountId,
      t.workspaceId,
      t.apiRoot,
      t.issueTypeId,
    ),
  }),
);

// ── workspace_setting_events: WHEN A WORKSPACE SETTING CHANGED (migration 0096 / pg 0083) ────────
// APPEND-ONLY history of real changes to the settings that can move how work flows — auto review,
// auto fix, auto-posting, working hours and budgets, dependency auto-merge, the issue tracker. One
// row per change, written by each setting's ONE writer (db/workspace-setting-events.ts
// `recordWorkspaceSettingEvent`) only when the stored value actually moved. Read by Chronology's
// "Over time" charts as event markers (db/flow-trend.ts).
//
// ⚠ GOING FORWARD ONLY: there was no history before this table, so the page states the first row's
// date as the start of settings history. `kind` is a `WorkspaceSettingEventKind` (packages/shared).
// `workspace_id` arrives in a request path, so its FK is the named COMPOSITE one. Listed in
// `accountScopedTables()`.
export const workspaceSettingEvents = sqliteTable(
  'workspace_setting_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // The composite FK below, not a `.references()`.
    workspaceId: integer('workspace_id').notNull(),
    kind: text('kind').notNull(),
    summary: text('summary').notNull(),
    occurredAt: integer('occurred_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountWsTimeIdx: index('workspace_setting_events_account_ws_time_idx').on(
      t.accountId,
      t.workspaceId,
      t.occurredAt,
    ),
    workspaceAccountFk: foreignKey({
      name: 'workspace_setting_events_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// story_reports (migration 0097, pg 0084) — ONE row per agentic story-report run across 10-20
// stories code picked. Tenancy: the named COMPOSITE FK onto `workspaces (id, account_id)`; a
// workspace delete cascades. Listed in `accountScopedTables()` and erased with the account.
// ⚠ DORMANT since 2026-10-18: the agentic story report (Reports → Stories) was REMOVED. Nothing
// reads or writes this table any more (only erasure clears it); kept, never dropped
// (docs/DATA-MODEL.md). The JSON columns are typed `unknown` — their shapes left `shared` with it.
export const storyReports = sqliteTable(
  'story_reports',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // The composite FK below, not a `.references()`.
    workspaceId: integer('workspace_id').notNull(),
    // 'reporting' | '30' | '60' | '90'.
    windowChoice: text('window_choice').notNull(),
    fromAt: integer('from_at', { mode: 'timestamp' }).notNull(),
    toAt: integer('to_at', { mode: 'timestamp' }).notNull(),
    rangeJson: text('range_json', { mode: 'json' }).$type<unknown>().notNull(),
    model: text('model').notNull(),
    // queued | running | succeeded | failed | cancelled
    status: text('status').notNull(),
    fingerprint: text('fingerprint').notNull(),
    pickedJson: text('picked_json', { mode: 'json' }).$type<unknown>().notNull(),
    populationJson: text('population_json', { mode: 'json' }).$type<unknown>().notNull(),
    reportJson: text('report_json', { mode: 'json' }).$type<unknown>(),
    droppedJson: text('dropped_json', { mode: 'json' }).$type<unknown>(),
    // An error code; never a stack.
    error: text('error'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
  },
  (t) => ({
    accountWsWindowIdx: index('story_reports_account_ws_window_idx').on(
      t.accountId,
      t.workspaceId,
      t.windowChoice,
      t.createdAt,
    ),
    workspaceAccountFk: foreignKey({
      name: 'story_reports_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// STORY LABELS (Reports → Stories; migration 0099, pg 0086). ONE row per (story ident,
// rubric version, hash of the text the labeller was SENT): Haiku 5.5's answers to a FIXED rubric
// (shared `STORY_RUBRIC_VERSION`) — per numbered criterion (`criteria_json`, `StoryCriterionLabel[]`,
// one entry per `extractCriteria` line, in order) and per story (`story_json`, `StoryLevelLabels`).
// A label is CURRENT only while both its rubric version and its `text_hash` match today's text, so an
// edited ticket or a rubric bump relabels from scratch and the old row simply stops counting. Written
// ONLY by the local agentic label run (review/story-labels/); read by db/story-health.ts.
// No workspace column: a ticket's story is one fact per ACCOUNT (the ident already names the site).
// Listed in `accountScopedTables()` and erased with the account.
export const storyLabels = sqliteTable(
  'story_labels',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // shared `trackerTicketIdent` — `<provider>:<root>#<key>`.
    ident: text('ident').notNull(),
    // sha256 hex of the title + description + numbered criteria the labeller was sent.
    textHash: text('text_hash').notNull(),
    rubricVersion: integer('rubric_version').notNull(),
    criteriaJson: text('criteria_json', { mode: 'json' }).$type<StoryCriterionLabel[]>().notNull(),
    storyJson: text('story_json', { mode: 'json' }).$type<StoryLevelLabels>().notNull(),
    criteriaCount: integer('criteria_count').notNull(),
    model: text('model').notNull(),
    // Which provider answered (migration 0129); `model` is the model that RAN. NULL on older rows.
    provider: text('provider'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    identityUx: uniqueIndex('story_labels_identity_ux').on(t.accountId, t.ident, t.rubricVersion, t.textHash),
  }),
);

// ── REPORTS → THIS SPRINT (migration 0100, pg 0087) ──────────────────────────────────────────────
// Five tables for the "This sprint" tab (packages/shared/src/sprint-stories.ts is the wire contract;
// docs/TRACKERS.md § The sprint list read, docs/CLAUDE-REVIEW.md § Sprint assessment). Every one
// carries its own `account_id`, is listed in `accountScopedTables()` and erased with the account.
// Every `workspace_id` / `repo_id` that arrives in a request is a NAMED COMPOSITE FK against
// `(id, account_id)`, so a cross-account pair fails in the database.

// sprint_reads — ONE row per (account, workspace): what the stored sprint list IS (`source_json`, a
// `SprintSource`), when it was read, and when the tab was last OPENED. ⚠ THE FIRST TRACKER READ THAT
// IS NOT TRIGGERED BY A RECEIVED PULL REQUEST, so it is DEMAND-GATED: the worker reads a workspace's
// sprint only while `viewed_at` is within SPRINT_VIEW_TTL_DAYS, at most every SPRINT_READ_INTERVAL_MS
// (`next_read_at`; epoch 0 = due now). A failure keeps the last good list and records `error_code`.
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId].
export const sprintReads = sqliteTable(
  'sprint_reads',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // The composite FK below, not a `.references()`.
    workspaceId: integer('workspace_id').notNull(),
    // TrackerProvider the list was read from; null before the first read.
    provider: text('provider'),
    // The tracker SITE (`apiRoot`) the list was read from (migration 0101 / pg 0088); with
    // `provider`, the GET spots a workspace that moved tracker since. null before the first read.
    apiRoot: text('api_root'),
    sourceJson: text('source_json', { mode: 'json' }).$type<SprintSource>(),
    // Last SUCCESSFUL read; null until one.
    readAt: integer('read_at', { mode: 'timestamp' }),
    // Last attempt, successful or not.
    checkedAt: integer('checked_at', { mode: 'timestamp' }),
    nextReadAt: integer('next_read_at', { mode: 'timestamp' }).notNull(),
    // The last attempt's failure CODE (a JiraFetchErrorCode or 'no_tracker'); null = fine.
    errorCode: text('error_code'),
    truncated: integer('truncated', { mode: 'boolean' }).notNull().default(false),
    // When GET /api/sprint-graph last served this workspace — the demand gate.
    viewedAt: integer('viewed_at', { mode: 'timestamp' }).notNull(),
    // The AUTOMATIC status order the read found (migration 0103 / pg 0090; shared
    // `SprintStatusAutoOrder`): Jira board columns, Linear workflow states, GitHub Open/Closed. NULL =
    // not readable — the page falls back to category order. A failed order read never fails the read.
    statusOrderJson: text('status_order_json', { mode: 'json' }).$type<SprintStatusAutoOrder>(),
    // The current sprint's own dates as the TRACKER gave them (migration 0111 / pg 0098): the Jira
    // sprint's startDate/endDate, the Linear cycle's startsAt/endsAt, the GitHub milestone's dueOn (end
    // only). Written on every successful read (null = the tracker gave none, or the status fallback).
    // The page header, the pace and the sprint builder's day facts read them; never a tracker call on a view.
    sprintStartsAt: integer('sprint_starts_at', { mode: 'timestamp' }),
    sprintEndsAt: integer('sprint_ends_at', { mode: 'timestamp' }),
    // ⚠ DORMANT since migration 0120 / pg 0107: the retired SPRINT STORY pass's last attempt (migration
    // 0111 / pg 0098). The sprint builder keeps its attempt on its own `sprint_paths` row. Nothing
    // writes or reads these three columns now.
    storyAttemptAt: integer('story_attempt_at', { mode: 'timestamp' }),
    storyAttemptHash: text('story_attempt_hash'),
    storyAttemptError: text('story_attempt_error'),
    // THE SPRINT-SOURCE PROBE (migration 0157; tracker/sprint/probe.ts, docs/TRACKERS.md § The
    // sprint-source probe): for a GitHub Issues workspace with no sprint read yet, the tracker worker
    // asks GitHub — on its own cadence, never on a view — whether a current Projects iteration or an
    // open milestone with a due date exists. `probeCheckedAt` = when it last asked (NULL = never);
    // `probeSourceJson` = what it found (an 'iteration' or dated 'milestone' `SprintSource`; NULL =
    // nothing). Read ONLY by `hasSprintSource` (db/feature-gates.ts), and only while `readAt` is NULL.
    // A probe may create the row (`viewedAt` / `nextReadAt` = epoch 0): the demand gate is unchanged.
    probeCheckedAt: integer('probe_checked_at', { mode: 'timestamp' }),
    probeSourceJson: text('probe_source_json', { mode: 'json' }).$type<SprintSource>(),
  },
  (t) => ({
    accountWorkspaceUx: uniqueIndex('sprint_reads_account_workspace').on(t.accountId, t.workspaceId),
    workspaceAccountFk: foreignKey({
      name: 'sprint_reads_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// sprint_tickets — ONE row per (account, workspace, ticket ident): a ticket the sprint read returned,
// with its text, WHETHER OR NOT it has a pull request (`tracker_tickets` is keyed on pr_id and cannot
// hold these). `in_sprint` is false once a later read no longer returns it (rows not seen for 90 days
// are pruned by the read). `next_check_at` is DORMANT since the write-back left (2026-10-12): the
// list read refreshes every row.
// `ident` is shared `trackerTicketIdent(provider, api_root, issue_key)`.
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId, ident].
export const sprintTickets = sqliteTable(
  'sprint_tickets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    ident: text('ident').notNull(),
    provider: text('provider').notNull(),
    apiRoot: text('api_root').notNull(),
    issueKey: text('issue_key').notNull(),
    url: text('url'),
    title: text('title').notNull(),
    // MARKDOWN (the reader's conversion, as in tracker_tickets).
    description: text('description').notNull().default(''),
    acceptanceCriteria: text('acceptance_criteria').notNull().default(''),
    acFieldId: text('ac_field_id'),
    acFieldName: text('ac_field_name'),
    candidatesJson: text('candidates_json'),
    omittedCandidates: integer('omitted_candidates').notNull().default(0),
    issueTypeId: text('issue_type_id'),
    issueTypeName: text('issue_type_name'),
    statusName: text('status_name'),
    // 'new' | 'indeterminate' | 'done', null when the tracker sent another.
    statusCategory: text('status_category'),
    assigneeName: text('assignee_name'),
    assigneeAvatarUrl: text('assignee_avatar_url'),
    // Jira project key / Linear team key / GitHub owner/repo — the repo suggestion's "same project".
    projectKey: text('project_key'),
    epicKey: text('epic_key'),
    epicTitle: text('epic_title'),
    // JSON string[] of component names (Jira) / label names (Linear); null = none read.
    componentsJson: text('components_json'),
    // The sprint / cycle / milestone name this ticket was read under (null for the status fallback).
    sprintName: text('sprint_name'),
    inSprint: integer('in_sprint', { mode: 'boolean' }).notNull().default(true),
    firstSeenAt: integer('first_seen_at', { mode: 'timestamp' }).notNull(),
    lastSeenAt: integer('last_seen_at', { mode: 'timestamp' }).notNull(),
    fetchedAt: integer('fetched_at', { mode: 'timestamp' }).notNull(),
    nextCheckAt: integer('next_check_at', { mode: 'timestamp' }).notNull(),
    // The tracker's own last-updated instant, when it sent one.
    issueUpdatedAt: integer('issue_updated_at', { mode: 'timestamp' }),
    // As on tracker_tickets (migration 0103 / pg 0090): the blocking links and the status id.
    blockedByJson: text('blocked_by_json', { mode: 'json' }).$type<TicketLinkBlocker[]>(),
    statusId: text('status_id'),
    // When the reader last SAVED this ticket's candidate repos (migration 0104 / pg 0091; PUT
    // /api/sprint-stories/repos). NULL = never saved: the CONFIDENT suggestions are the accepted set
    // by default. Set even when the saved set is EMPTY — that is what tells "none" from "never chosen".
    // Insert-only from the reader's write; the sprint read's upsert never touches it. ⚠ DORMANT since
    // 2026-10-18 (the repo picker went with "Check against code"); kept, never dropped.
    reposSavedAt: integer('repos_saved_at', { mode: 'timestamp' }),
  },
  (t) => ({
    accountWsIdentUx: uniqueIndex('sprint_tickets_account_ws_ident').on(t.accountId, t.workspaceId, t.ident),
    accountIdentIdx: index('sprint_tickets_account_ident').on(t.accountId, t.ident),
    workspaceAccountFk: foreignKey({
      name: 'sprint_tickets_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// sprint_ref_tickets — the STATUS of tickets a workspace's sprint tickets NAME (their text's keys and
// links, their tracker links without a status) that Limn holds nowhere else (not a sprint ticket, not a
// read PR ticket): key, title, status. Written ONLY by the sprint read (tracker/sprint/ref-status.ts,
// one batched search per read, ≤ SPRINT_REF_LOOKUP_MAX keys) and REPLACED by each successful lookup
// (keys no longer named, or not found, are deleted) — never by a view. Read by `knownTicketsFor` as
// its last source, so "FIN-343 (Done)" shows where "status unknown" did (migration 0106 / pg 0093).
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId, ident].
export const sprintRefTickets = sqliteTable(
  'sprint_ref_tickets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    // shared `trackerTicketIdent(provider, api_root, issue_key)`.
    ident: text('ident').notNull(),
    provider: text('provider').notNull(),
    apiRoot: text('api_root').notNull(),
    issueKey: text('issue_key').notNull(),
    title: text('title'),
    statusName: text('status_name'),
    // 'new' | 'indeterminate' | 'done', null when the tracker sent another.
    statusCategory: text('status_category'),
    url: text('url'),
    readAt: integer('read_at', { mode: 'timestamp' }).notNull(),
    // THE SPRINT GRAPH (migration 0107 / pg 0094): a referenced ticket is read WITH its text, so its
    // brief can name what IT depends on — the ghost chain (tracker/sprint/ref-status.ts). `depth` = hops
    // from the sprint (1 = named by a sprint ticket; ≤ SPRINT_GHOST_DEPTH_MAX).
    description: text('description'),
    acceptanceCriteria: text('acceptance_criteria'),
    issueTypeName: text('issue_type_name'),
    assigneeName: text('assignee_name'),
    assigneeAvatarUrl: text('assignee_avatar_url'),
    blockedByJson: text('blocked_by_json', { mode: 'json' }).$type<TicketLinkBlocker[]>(),
    depth: integer('depth').notNull().default(1),
  },
  (t) => ({
    accountWsIdentUx: uniqueIndex('sprint_ref_tickets_account_ws_ident').on(t.accountId, t.workspaceId, t.ident),
    accountKeyIdx: index('sprint_ref_tickets_account_key').on(t.accountId, t.issueKey),
    workspaceAccountFk: foreignKey({
      name: 'sprint_ref_tickets_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// sprint_briefs — THE SPRINT GRAPH's per-ticket BRIEF (migration 0107 / pg 0094): a Haiku pass after
// each sprint read writes, per sprint ticket and per ghost, a summary, the acceptance criteria itemised
// (derived from the description when the ticket has none) and the references to other tickets (the
// rubric-4 relation vocabulary, each quote VERIFIED). ONE row per (account, workspace, ident), replaced
// by each new brief; CURRENT while `text_hash` = today's text hash and `brief_version` =
// SPRINT_BRIEF_VERSION. Written ONLY by review/sprint-briefs/ (local, agentic); read by db/sprint-graph.ts.
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId, ident].
export const sprintBriefs = sqliteTable(
  'sprint_briefs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    ident: text('ident').notNull(),
    textHash: text('text_hash').notNull(),
    briefVersion: integer('brief_version').notNull(),
    summary: text('summary').notNull(),
    /** One line, ≤ SPRINT_BRIEF_CAPS.oneLiner (SPRINT_BRIEF_VERSION 5; sqlite 0123). NULL on older rows. */
    oneLiner: text('one_liner'),
    criteriaJson: text('criteria_json', { mode: 'json' }).$type<SprintBriefCriterion[]>().notNull(),
    criteriaDerived: integer('criteria_derived', { mode: 'boolean' }).notNull().default(false),
    referencesJson: text('references_json', { mode: 'json' }).$type<SprintBriefStoredReference[]>().notNull(),
    model: text('model').notNull(),
    // Which provider answered (migration 0129); `model` is the model that RAN. NULL on older rows.
    provider: text('provider'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountWsIdentUx: uniqueIndex('sprint_briefs_account_ws_ident').on(t.accountId, t.workspaceId, t.ident),
    workspaceAccountFk: foreignKey({
      name: 'sprint_briefs_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// sprint_code_judgements — "WILL THIS TICKET NEED CODE?" (migration 0132; docs/CLAUDE-REVIEW.md § Sprint
// code judgements). One row per (account, workspace, ticket ident): a cheap one-shot's yes/no + one short
// reason for a NOT-STARTED sprint ticket with no pull request. CURRENT while `text_hash` = today's hash of
// the ticket's text AND `judge_version` = SPRINT_CODE_JUDGE_VERSION, so it re-runs only when the text
// changes. Written ONLY by review/sprint-code/manager.ts; read by the sprint graph fold. Tenancy via the
// named composite FK onto `workspaces (id, account_id)`.
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId, ident].
export const sprintCodeJudgements = sqliteTable(
  'sprint_code_judgements',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    ident: text('ident').notNull(),
    textHash: text('text_hash').notNull(),
    judgeVersion: integer('judge_version').notNull(),
    needsCode: integer('needs_code', { mode: 'boolean' }).notNull(),
    reason: text('reason'),
    model: text('model').notNull(),
    provider: text('provider'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountWsIdentUx: uniqueIndex('sprint_code_judgements_account_ws_ident').on(t.accountId, t.workspaceId, t.ident),
    workspaceAccountFk: foreignKey({
      name: 'sprint_code_judgements_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// sprint_themes — THE SPRINT GRAPH's THEMES (migration 0108 / pg 0095): ONE sprint-wide Haiku call after
// the brief pass names 3–8 short themes and puts each sprint ticket in exactly one. ONE row per
// (account, workspace), replaced by each new pass; CURRENT while `input_hash` = today's hash of the sprint
// tickets' keys + brief summaries AND `theme_version` = SPRINT_THEME_VERSION. Written ONLY by
// review/sprint-themes/ (local, agentic); read by db/sprint-graph.ts. Tenancy via the named composite
// FK onto `workspaces (id, account_id)`.
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId].
export const sprintThemes = sqliteTable(
  'sprint_themes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    inputHash: text('input_hash').notNull(),
    themeVersion: integer('theme_version').notNull(),
    themesJson: text('themes_json', { mode: 'json' }).$type<SprintTheme[]>().notNull(),
    assignmentsJson: text('assignments_json', { mode: 'json' }).$type<Array<{ ident: string; theme: string }>>().notNull(),
    model: text('model').notNull(),
    // Which provider answered (migration 0129); `model` is the model that RAN. NULL on older rows.
    provider: text('provider'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountWsUx: uniqueIndex('sprint_themes_account_ws').on(t.accountId, t.workspaceId),
    workspaceAccountFk: foreignKey({
      name: 'sprint_themes_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// sprint_story — THE SPRINT STORY (migration 0109 / pg 0096). ⚠ DORMANT since migration 0120 / pg 0107:
// the Haiku story pass that wrote it was REPLACED by the sprint builder (`sprint_paths` below). Nothing
// writes or reads it; the rows stay (still erased with the account). Was: a headline + storylines per
// (account, workspace). Tenancy via the named composite FK onto `workspaces (id, account_id)`.
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId].
export const sprintStory = sqliteTable(
  'sprint_story',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    inputHash: text('input_hash').notNull(),
    storyVersion: integer('story_version').notNull(),
    storyJson: text('story_json', { mode: 'json' }).$type<{ headline: string; focus?: string; storylines: unknown[] }>().notNull(),
    model: text('model').notNull(),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountWsUx: uniqueIndex('sprint_story_account_ws').on(t.accountId, t.workspaceId),
    workspaceAccountFk: foreignKey({
      name: 'sprint_story_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// sprint_paths — THE SPRINT BUILDER'S CRITICAL PATHS (migration 0120 / pg 0107; docs/CLAUDE-REVIEW.md §
// Sprint paths): ONE agentic Sonnet 5.6 pass after the theme pass writes up to 5 critical paths and 3
// call-outs over a code-built map of the sprint (db/sprint-paths.ts). ONE row per (account, workspace),
// holding the last stored answer (`paths_json` — ticket KEYS only; idents are resolved on read — with
// `input_hash` + `paths_version`, its spend and `written_at`), the last ATTEMPT (`attempt_*`: when, for
// which input hash, the failure code or NULL) and today's run count against SPRINT_PATHS_DAILY_CAP
// (`runs_day` 'YYYY-MM-DD' UTC + `runs_today`). A row may exist with NO paths (an attempt or a counted
// run came first). Written ONLY by review/sprint-paths/ (local, agentic); read by db/sprint-graph.ts.
// It REPLACED `sprint_story` (dormant since, kept for its rows). Tenancy via the named composite FK
// onto `workspaces (id, account_id)`.
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId].
export const sprintPaths = sqliteTable(
  'sprint_paths',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    inputHash: text('input_hash'),
    pathsVersion: integer('paths_version'),
    pathsJson: text('paths_json', { mode: 'json' }).$type<{ paths: unknown[]; callouts: unknown[] }>(),
    model: text('model'),
    // Which AI provider ran it ('claude' | 'codex'; migration 0128). NULL on older rows reads as
    // Claude unless `model` is a Codex id (packages/shared `aiRunProvider`). `model` is what RAN.
    provider: text('provider'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    writtenAt: integer('written_at', { mode: 'timestamp' }),
    attemptAt: integer('attempt_at', { mode: 'timestamp' }),
    attemptHash: text('attempt_hash'),
    attemptError: text('attempt_error'),
    runsDay: text('runs_day'),
    runsToday: integer('runs_today').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountWsUx: uniqueIndex('sprint_paths_account_ws').on(t.accountId, t.workspaceId),
    workspaceAccountFk: foreignKey({
      name: 'sprint_paths_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// sprint_view_snapshots — "SINCE YOU LAST LOOKED" (migration 0112 / pg 0099; db/sprint-signals.ts).
// ONE row per (account, workspace) with TWO slots: `current_json` (what the latest view of This Sprint saw:
// each sprint ticket's stage + the merged pull requests on sprint tickets) and `baseline_json` (the
// previous VISIT's last view). Every GET /api/sprint-graph refreshes CURRENT; it rolls CURRENT into
// BASELINE first only when `current_at` is older than SPRINT_VISIT_GAP_MS. Written and read only by
// db/sprint-signals.ts. Tenancy via the named composite FK onto `workspaces (id, account_id)`.
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, workspaceId].
export const sprintViewSnapshots = sqliteTable(
  'sprint_view_snapshots',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    currentJson: text('current_json', { mode: 'json' }).$type<unknown>().notNull(),
    currentAt: integer('current_at', { mode: 'timestamp' }).notNull(),
    baselineJson: text('baseline_json', { mode: 'json' }).$type<unknown>(),
    baselineAt: integer('baseline_at', { mode: 'timestamp' }),
  },
  (t) => ({
    accountWsUx: uniqueIndex('sprint_view_snapshots_account_ws').on(t.accountId, t.workspaceId),
    workspaceAccountFk: foreignKey({
      name: 'sprint_view_snapshots_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// sprint_ticket_repos — the repos a reader ACCEPTED as candidates for one ticket (only accepted rows;
// a suggestion is computed on read and never stored). `repo_id` arrives in a REQUEST BODY (PUT
// /api/sprint-stories/repos), so tenancy is STRUCTURAL: the named composite FK onto
// `repos (id, account_id)` (the `repos_id_account` parent key), and the workspace one likewise.
// ⚠ Every `onConflictDoUpdate` / `onConflictDoNothing` on this table targets exactly
// [accountId, workspaceId, ident, repoId].
// ⚠ DORMANT since 2026-10-18: "Check against code" and its repo picker were REMOVED with the sprint
// drawer. Nothing reads or writes this table any more (only the delete paths and erasure clear it);
// kept, never dropped (docs/DATA-MODEL.md).
export const sprintTicketRepos = sqliteTable(
  'sprint_ticket_repos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    ident: text('ident').notNull(),
    // No single-column FK: it is the COMPOSITE declaration below.
    repoId: integer('repo_id').notNull(),
    // 'suggested' (accepted with one click) | 'manual' (picked from the list).
    via: text('via').notNull(),
    acceptedAt: integer('accepted_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    identityUx: uniqueIndex('sprint_ticket_repos_identity').on(t.accountId, t.workspaceId, t.ident, t.repoId),
    repoAccountFk: foreignKey({
      name: 'sprint_ticket_repos_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
    workspaceAccountFk: foreignKey({
      name: 'sprint_ticket_repos_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// sprint_assessments — ONE row per "Check against code" run (local-only, Sonnet 5.6). `fingerprint` =
// sha256(ticket text hash + sorted "repoId:defaultBranchHeadSha"), from SYNCED columns only, so
// currency is a DB read; `repos_json` names the repos and the commits the checkout actually read.
// `body_json` is the server-VALIDATED `submit_assessment` body (paths verified), set only on
// 'succeeded'. queued → running → succeeded | failed | cancelled; the terminal write is a
// compare-and-set on queued/running. Interrupted runs are swept to failed('interrupted') at boot.
// ⚠ DORMANT since 2026-10-18: "Check against code" and its repo picker were REMOVED with the sprint
// drawer. Nothing reads or writes this table any more (only the delete paths and erasure clear it);
// kept, never dropped (docs/DATA-MODEL.md).
export const sprintAssessments = sqliteTable(
  'sprint_assessments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    ident: text('ident').notNull(),
    model: text('model').notNull(),
    status: text('status').notNull(),
    // SprintAssessMode ('plan' | 'verify'), from the ticket's stage at start; NULL before format 5.
    mode: text('mode'),
    // SprintAssessmentPhase while queued/running.
    phase: text('phase'),
    fingerprint: text('fingerprint').notNull(),
    textHash: text('text_hash').notNull(),
    reposJson: text('repos_json', { mode: 'json' })
      .$type<Array<{ repoId: number; fullName: string; sha: string | null }>>()
      .notNull(),
    bodyJson: text('body_json', { mode: 'json' }).$type<unknown>(),
    droppedJson: text('dropped_json', { mode: 'json' }).$type<unknown>(),
    // HISTORICAL (dormant table — "Check against code" was removed 2026-10-18): what was a
    // SprintAssessmentErrorCode, a type no longer in shared; never a stack.
    error: text('error'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
  },
  (t) => ({
    accountWsIdentIdx: index('sprint_assessments_account_ws_ident_idx').on(
      t.accountId,
      t.workspaceId,
      t.ident,
      t.createdAt,
    ),
    workspaceAccountFk: foreignKey({
      name: 'sprint_assessments_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);


// ── SonarCloud (migration 0114 / pg 0101; docs/SONARCLOUD.md) ────────────────────────────────────
// workspace_sonar — ONE row per workspace: the SonarCloud organization, the SEALED write-only token
// (tracker/secret.ts's `sealed:v1:` / `plain:` forms) and per-repo project-key OVERRIDES
// (`{ "<repoId>": "<key>" }`; a repo absent from the map uses `<owner>_<repo>`). `workspace_id`
// arrives in a request PATH, so its FK is the named COMPOSITE one onto `workspaces (id, account_id)`.
// FIGMA (migration 0213; docs/IMPLEMENT-UI-PLAN.md § 3): ONE row per workspace, the SEALED write-only Figma
// personal access token (tracker/secret.ts forms). Read only on the host, by `ensemble-ticket figma`.
export const workspaceFigma = sqliteTable(
  'workspace_figma',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    authToken: text('auth_token'),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountWorkspaceUx: uniqueIndex('workspace_figma_account_workspace').on(t.accountId, t.workspaceId),
    workspaceAccountFk: foreignKey({
      name: 'workspace_figma_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

export const workspaceSonar = sqliteTable(
  'workspace_sonar',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    organization: text('organization'),
    authToken: text('auth_token'),
    projectKeys: text('project_keys', { mode: 'json' }).$type<Record<string, string>>(),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountWorkspaceUx: uniqueIndex('workspace_sonar_account_workspace').on(t.accountId, t.workspaceId),
    workspaceAccountFk: foreignKey({
      name: 'workspace_sonar_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// sonar_snapshots — ONE row per (account, PR, head): what SonarCloud said about that head, so every
// read (the review tab, the prompt, AI Fix's seed, the comment) is a DB read. `post` is the ONE PR
// comment's record, CLAIMED (compare-and-set from NULL) before the GitHub write and never retried.
// No FK on pr_id (the tracker_tickets precedent): BOTH delete paths (deleteRepo, retention's
// deletePrSubtree) and the erasure delete it explicitly.
export const sonarSnapshots = sqliteTable(
  'sonar_snapshots',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').notNull(),
    prId: integer('pr_id').notNull(),
    headSha: text('head_sha').notNull(),
    // SonarSnapshotState.
    state: text('state').notNull(),
    message: text('message'),
    projectKey: text('project_key'),
    qualityGate: text('quality_gate', { mode: 'json' }).$type<SonarQualityGate>(),
    issues: text('issues', { mode: 'json' }).$type<SonarIssue[]>(),
    totalIssues: integer('total_issues').notNull().default(0),
    totalHotspots: integer('total_hotspots').notNull().default(0),
    fetchedAt: integer('fetched_at', { mode: 'timestamp' }).notNull(),
    post: text('post', { mode: 'json' }).$type<SonarPostRecord>(),
  },
  (t) => ({
    accountPrHeadUx: uniqueIndex('sonar_snapshots_account_pr_head').on(t.accountId, t.prId, t.headSha),
  }),
);

// ---- SEQUENCE (now DESIGN) DIAGRAMS (migrations 0115/0118/0119 / pg 0102/0105/0106;
// docs/CLAUDE-REVIEW.md § Design diagrams) ----
// ONE row per RUN (since migration 0118 / pg 0105): kind 'pr' (subject = the PR id) or 'story'
// (subject = the tracker ident). A Redraw at the same fingerprint is a NEW row, so the last good
// diagram stays shown while it runs and after it fails; an older head's diagram reads "not current".
// No FK on pr_id (the sonar_snapshots precedent): both delete paths and the erasure take it. Story
// rows carry pr_id NULL; both delete paths take the ones whose `members` name a deleted PR
// (db/sequence-diagram-prune.ts).
export const sequenceDiagrams = sqliteTable(
  'sequence_diagrams',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').notNull(),
    // SequenceDiagramKind.
    kind: text('kind').notNull(),
    subject: text('subject').notNull(),
    // 'pr' rows: the PR. 'story' rows: NULL.
    prId: integer('pr_id'),
    // 'story' rows: the ticket's display key.
    ticketKey: text('ticket_key'),
    fingerprint: text('fingerprint').notNull(),
    headSha: text('head_sha'),
    members: text('members', { mode: 'json' }).$type<SequenceDiagramMember[]>(),
    // SequenceDiagramTrigger.
    trigger: text('trigger').notNull(),
    // SequenceDiagramStatus.
    status: text('status').notNull(),
    model: text('model').notNull(),
    // Which AI provider ran it ('claude' | 'codex'; migration 0128). NULL on older rows reads as
    // Claude unless `model` is a Codex id (packages/shared `aiRunProvider`). `model` is what RAN.
    provider: text('provider'),
    title: text('title'),
    caption: text('caption'),
    // 'design' on every design-era row (stamped at queue time); a Mermaid type on retired rows.
    diagramType: text('diagram_type'),
    // The retired Mermaid source — kept, never written.
    source: text('source'),
    // The validated design grid (succeeded design-era rows; migration 0119).
    // 'flow' rows: the FlowDiagram; 'design' rows: the older DesignDiagram grid (read, never written).
    design: text('design', { mode: 'json' }).$type<FlowDiagram | DesignDiagram>(),
    // SequenceDiagramRefusal — server-written.
    refusal: text('refusal'),
    error: text('error'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    startedAt: integer('started_at', { mode: 'timestamp' }),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
  },
  (t) => ({
    // One row PER RUN (migration 0118 / pg 0105): a redraw at the same fingerprint is a new row, so a
    // failed redraw never clears the last good diagram. Not unique.
    subjectFpIdx: index('sequence_diagrams_subject_fp_idx').on(t.accountId, t.kind, t.subject, t.fingerprint),
    // The latest row per subject, and the daily cap (review-triggered rows since a UTC day start).
    accountCreatedIdx: index('sequence_diagrams_account_created').on(t.accountId, t.createdAt),
  }),
);

// ---- REFERENCE DOCS (migration 0116 / pg 0103; docs/REFERENCE-DOCS.md) ----
// reference_docs — ONE row per uploaded document in a workspace's library: its metadata, the
// latest build's status + progress, and (from the last SUCCESSFUL build) its summary, topics and
// section list. The TEXT lives as markdown files under `<docsDir>/<accountId>/<workspaceId>/`;
// INDEX.md is rebuilt from these rows after every change. `built_at` non-null = a built version is
// on disk (and listed in INDEX.md), even while a rebuild runs or after one fails. `workspace_id`
// arrives in request bodies and query strings, so its FK is the named COMPOSITE one.
export const referenceDocs = sqliteTable(
  'reference_docs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    // ReferenceDocSourceKind.
    sourceKind: text('source_kind').notNull(),
    sourceName: text('source_name').notNull(),
    sourceUrl: text('source_url'),
    byteSize: integer('byte_size').notNull().default(0),
    // ReferenceDocStatus.
    status: text('status').notNull(),
    progress: integer('progress').notNull().default(0),
    stage: text('stage'),
    error: text('error'),
    sectionCount: integer('section_count').notNull().default(0),
    sections: text('sections', { mode: 'json' }).$type<ReferenceDocSectionEntry[]>(),
    summary: text('summary'),
    topics: text('topics', { mode: 'json' }).$type<string[]>(),
    // A crawl's settings + what the last build read (ReferenceDocCrawl); NULL = one page or a file.
    crawl: text('crawl_json', { mode: 'json' }).$type<ReferenceDocCrawl>(),
    // 0140. A wiki page tree (sourceKind 'wiki'): provider, site, root page, depth and the refresh
    // state (last check, unreachable since). NULL for every other source.
    wiki: text('wiki_json', { mode: 'json' }).$type<ReferenceDocWikiState>(),
    // 0140. The incremental build's summary cache: section content hash → its one-line summary, plus
    // the document summary and topics, from the last successful build (wiki documents).
    summaryCache: text('summary_cache_json', { mode: 'json' }).$type<ReferenceDocSummaryCache>(),
    // 0143. The latest build's figures (ReferenceDocFigures): described / outlined / kept / pending and
    // the one sentence when they could not be described here. NULL = the build met no figure.
    figures: text('figures_json', { mode: 'json' }).$type<ReferenceDocFigures>(),
    pageCount: integer('page_count'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    // 0128. What the last build ran on (provider + the model id that ran). NULL on older rows (Claude).
    provider: text('provider'),
    model: text('model'),
    numTurns: integer('num_turns'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    buildStartedAt: integer('build_started_at', { mode: 'timestamp' }),
    builtAt: integer('built_at', { mode: 'timestamp' }),
  },
  (t) => ({
    workspaceSlugUx: uniqueIndex('reference_docs_workspace_slug').on(t.accountId, t.workspaceId, t.slug),
    // 0140. The target of reference_doc_wiki_pages' composite FK.
    idAccountUx: uniqueIndex('reference_docs_id_account').on(t.id, t.accountId),
    workspaceAccountFk: foreignKey({
      name: 'reference_docs_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- WIKI SOURCES (migration 0140; docs/REFERENCE-DOCS.md § Wiki sources) ----
// reference_doc_wiki_pages — ONE row per page of a wiki document's tree (the root included): where it
// sits in the tree, the wiki's version / last-edit time, and a hash of its CONVERTED markdown, so a
// refresh re-reads only the pages whose version moved and rebuilds only when a hash moved. The page's
// markdown itself is cached on disk beside the document's source. Written ONLY after a successful
// build (or a check that found nothing to rebuild), so a failed or skipped refresh never advances it.
// Upserted on (doc_id, page_id); `doc_id` is guarded by the named COMPOSITE FK onto
// `reference_docs (id, account_id)` and the rows go with their document.
export const referenceDocWikiPages = sqliteTable(
  'reference_doc_wiki_pages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    docId: integer('doc_id').notNull(),
    pageId: text('page_id').notNull(),
    parentPageId: text('parent_page_id'),
    // 0 = the root page.
    depth: integer('depth').notNull().default(0),
    // Reading order within the document (0 = the root).
    position: integer('position').notNull().default(0),
    title: text('title').notNull(),
    // The wiki's own page version (Confluence); NULL where the wiki has none (it has a last-edit time).
    version: integer('version'),
    lastEditedAt: integer('last_edited_at', { mode: 'timestamp' }),
    // sha256 of the page's converted markdown.
    contentHash: text('content_hash'),
    lastFetchedAt: integer('last_fetched_at', { mode: 'timestamp' }),
    // The last read's failure CODE for this page (its last good text is kept); NULL = fine.
    lastError: text('last_error'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    docPageUx: uniqueIndex('reference_doc_wiki_pages_doc_page').on(t.docId, t.pageId),
    accountDocIdx: index('reference_doc_wiki_pages_account_doc').on(t.accountId, t.docId),
    docAccountFk: foreignKey({
      name: 'reference_doc_wiki_pages_doc_account_fk',
      columns: [t.docId, t.accountId],
      foreignColumns: [referenceDocs.id, referenceDocs.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- FULL-TEXT SEARCH (migration 0152; docs/REFERENCE-DOCS.md § Retrieval) ----
// reference_doc_chunks — a built document's section text in passages of ≤ 220 words, each prefixed with
// "Document › trail › section" and the section's summary (reference-docs/chunks.ts). DERIVED from the
// files on disk: rewritten whole by every build, rebuilt at boot when missing. ⚠ Its FTS5 index
// `reference_doc_chunks_fts` and the three triggers that keep it in step exist ONLY in the .sql
// migration (Drizzle cannot declare them); query it through reference-docs/retrieve.ts.
export const referenceDocChunks = sqliteTable(
  'reference_doc_chunks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    docId: integer('doc_id').notNull(),
    // The document's `built_at` these passages were cut from (a rebuild replaces them).
    builtAt: integer('built_at', { mode: 'timestamp' }).notNull(),
    // Library-relative: `<slug>/sections/NN-name.md` — the citation unit.
    sectionPath: text('section_path').notNull(),
    // The nearest heading's anchor at or above the passage; NULL = the section's top.
    anchor: text('anchor'),
    // Reading order within the document.
    ordinal: integer('ordinal').notNull(),
    // The passage as indexed (prefix + text).
    text: text('text').notNull(),
  },
  (t) => ({
    scopeIdx: index('reference_doc_chunks_scope').on(t.accountId, t.workspaceId, t.docId),
    docIdx: index('reference_doc_chunks_doc').on(t.docId, t.accountId),
    docAccountFk: foreignKey({
      name: 'reference_doc_chunks_doc_account_fk',
      columns: [t.docId, t.accountId],
      foreignColumns: [referenceDocs.id, referenceDocs.accountId],
    }).onDelete('cascade'),
    workspaceAccountFk: foreignKey({
      name: 'reference_doc_chunks_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- DOCS OFFERED FROM THE REPOSITORIES (migration 0155; docs/REFERENCE-DOCS.md § Docs offered) ----
// reference_doc_repo_offers — ONE row per (workspace, repository, folder) that looks like a docs
// collection. `state`: 'offered' (waiting for the reader), 'declined' ("Not now" — the workspace's
// card hides for DOCS_OFFER_SNOOZE_DAYS from the latest `decided_at`, then offers it again) or 'added'
// (a document was queued, `doc_id`; or the scan found it already in the library — kept after that
// document is removed so the CARD does not offer it again; the wizard's "From your repositories" lists
// it once it is out of the library). ⚠ NOTHING IS BUILT FROM A ROW until the reader presses Add: a build
// spends AI. The scan updates the counts of an existing row and NEVER its state (save an open folder now
// in the library → 'added').
export const referenceDocRepoOffers = sqliteTable(
  'reference_doc_repo_offers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    repoId: integer('repo_id').notNull(),
    path: text('path').notNull(),
    docCount: integer('doc_count').notNull(),
    wordEstimate: integer('word_estimate').notNull(),
    pageCount: integer('page_count').notNull(),
    tooLarge: integer('too_large', { mode: 'boolean' }).notNull().default(false),
    // 'offered' | 'declined' | 'added'.
    state: text('state').notNull().default('offered'),
    docId: integer('doc_id'),
    detectedAt: integer('detected_at', { mode: 'timestamp' }).notNull(),
    decidedAt: integer('decided_at', { mode: 'timestamp' }),
  },
  (t) => ({
    folderUx: uniqueIndex('reference_doc_repo_offers_folder').on(t.accountId, t.workspaceId, t.repoId, t.path),
    scopeIdx: index('reference_doc_repo_offers_scope').on(t.accountId, t.workspaceId, t.state),
    workspaceAccountFk: foreignKey({
      name: 'reference_doc_repo_offers_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
    repoAccountFk: foreignKey({
      name: 'reference_doc_repo_offers_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// workspace_wiki_credentials — a wiki credential per (workspace, provider): Confluence's site, the
// Atlassian account email and the API token, SEALED like a tracker token (tracker/secret.ts) and
// never returned. A Confluence page on the workspace's JIRA host is read with the Jira credential
// instead, so most workspaces need no row here. `workspace_id` arrives in a request PATH: named
// COMPOSITE FK onto `workspaces (id, account_id)`.
export const workspaceWikiCredentials = sqliteTable(
  'workspace_wiki_credentials',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    // WikiProviderId.
    provider: text('provider').notNull(),
    siteUrl: text('site_url'),
    authEmail: text('auth_email'),
    authToken: text('auth_token'),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    workspaceProviderUx: uniqueIndex('workspace_wiki_credentials_workspace_provider').on(t.accountId, t.workspaceId, t.provider),
    workspaceAccountFk: foreignKey({
      name: 'workspace_wiki_credentials_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// reference_doc_figure_descriptions (migration 0143; docs/REFERENCE-DOCS.md § Figures) — the CACHE of
// AI image descriptions, keyed by the image's sha256 within the ACCOUNT, so a refresh or a rebuild never
// describes an unchanged image again (and a logo on every page is described once). `description` is
// the model's words (one line) or 'DECORATIVE'. Read only for hashes the document itself holds, so one
// document's text cannot reach another's description. In accountScopedTables(), erased, exported.
export const referenceDocFigureDescriptions = sqliteTable(
  'reference_doc_figure_descriptions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    imageHash: text('image_hash').notNull(),
    description: text('description').notNull(),
    provider: text('provider'),
    model: text('model'),
    costUsd: real('cost_usd'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    accountHashUx: uniqueIndex('reference_doc_figure_descriptions_account_hash').on(t.accountId, t.imageHash),
  }),
);

// reference_doc_chat_messages — the docs chat: one row per question and per answer, grouped by a
// server-minted `conversation_id`. The transcript a turn re-sends is REBUILT from these rows.
export const referenceDocChatMessages = sqliteTable(
  'reference_doc_chat_messages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    conversationId: text('conversation_id').notNull(),
    // 'user' | 'assistant'.
    role: text('role').notNull(),
    content: text('content').notNull(),
    // 0128. Assistant rows: what answered (provider + model id). NULL on user rows and older rows.
    provider: text('provider'),
    model: text('model'),
    citations: text('citations', { mode: 'json' }).$type<ReferenceDocCitation[]>(),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    conversationIdx: index('reference_doc_chat_conversation').on(t.accountId, t.workspaceId, t.conversationId),
    workspaceAccountFk: foreignKey({
      name: 'reference_doc_chat_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- CHECK A STORY AGAINST THE DOCS (migration 0121 / pg 0108; docs/REFERENCE-DOCS.md § Check a story
// against the docs) ----
// story_docs_alignments — ONE row per RUN (a click): a Haiku shortlist of library sections, then a
// Sonnet read of only those documents, checked against the story's text and acceptance criteria. A
// re-run is a NEW row, so the last good result stays shown while it runs and after it fails.
// `workspace_id` arrives in request bodies, so its FK is the named COMPOSITE one; the rows go with the
// workspace (their links point into THAT workspace's library — never re-homed to Default).
export const storyDocsAlignments = sqliteTable(
  'story_docs_alignments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    // The tracker ticket ident (never a manual one).
    ident: text('ident').notNull(),
    ticketKey: text('ticket_key'),
    // StoryDocsAlignmentStatus.
    status: text('status').notNull(),
    fingerprint: text('fingerprint').notNull(),
    storyHash: text('story_hash').notNull(),
    criteriaHash: text('criteria_hash').notNull(),
    libraryHash: text('library_hash').notNull(),
    // STORY_DOCS_ALIGNMENT_VERSION when the run was queued.
    version: integer('version').notNull(),
    // StoryDocsCriteriaSource.
    criteriaSource: text('criteria_source').notNull(),
    // The criteria checked: as given at queue time, or Claude's (derived) at success.
    criteriaJson: text('criteria_json', { mode: 'json' }).$type<StoryDocsCriterion[]>(),
    shortlistJson: text('shortlist_json', { mode: 'json' }).$type<StoryDocsShortlistEntry[]>(),
    // Set only on success.
    resultJson: text('result_json', { mode: 'json' }).$type<StoryDocsAlignmentResult>(),
    error: text('error'),
    shortlistModel: text('shortlist_model'),
    model: text('model'),
    // Which AI provider ran it ('claude' | 'codex'; migration 0128). NULL on older rows reads as
    // Claude unless `model` is a Codex id (packages/shared `aiRunProvider`). `model` is what RAN.
    provider: text('provider'),
    // Both model calls, US$.
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    startedAt: integer('started_at', { mode: 'timestamp' }),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
  },
  (t) => ({
    // The newest row (and the newest succeeded row) per story.
    subjectIdx: index('story_docs_alignments_subject_idx').on(t.accountId, t.workspaceId, t.ident, t.id),
    // The daily cap (rows since a UTC day start).
    accountCreatedIdx: index('story_docs_alignments_account_created').on(t.accountId, t.createdAt),
    workspaceAccountFk: foreignKey({
      name: 'story_docs_alignments_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- "IMPLEMENT STORY" (migration 0149; docs/STORY-BUILD.md) ----
// story_builds — ONE row per SESSION (one ticket, one reader click). Status: shared `StoryBuildStatus`.
// ONE OPEN SESSION PER TICKET is the partial unique `story_builds_one_open` in the .sql ONLY (drizzle
// predicates are inert). `workspace_id` arrives in a request body, so its FK is the named COMPOSITE one;
// a session stays with the workspace it started in (never re-homed). `seed_json` is the frozen, fenced
// prompt input: NEVER on the wire (like `ai_fixes.plan_seed`).
export const storyBuilds = sqliteTable(
  'story_builds',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    // The tracker ticket ident (never a manual one).
    ident: text('ident').notNull(),
    ticketKey: text('ticket_key').notNull(),
    ticketTitle: text('ticket_title'),
    // StoryBuildStatus.
    status: text('status').notNull(),
    // StoryBuildPhase while a pass runs; null otherwise.
    phase: text('phase'),
    error: text('error'),
    // What the plan passes ran on (`ranOn`); NULL until the first pass starts.
    provider: text('provider'),
    model: text('model'),
    effort: text('effort'),
    wantDiagram: integer('want_diagram', { mode: 'boolean' }).notNull().default(false),
    wantDocs: integer('want_docs', { mode: 'boolean' }).notNull().default(false),
    // The story inputs (review/story-docs/inputs.ts resolveStoryDocsInputs): StoryDocsCriteriaSource.
    storyHash: text('story_hash'),
    criteriaSource: text('criteria_source'),
    criteriaJson: text('criteria_json', { mode: 'json' }).$type<StoryDocsCriterion[]>(),
    coverageJson: text('coverage_json', { mode: 'json' }).$type<StoryBuildCoverage>(),
    // Backend-only (coding/story-build/persist.ts StoryBuildSeed). Never on the wire.
    seedJson: text('seed_json', { mode: 'json' }).$type<Record<string, unknown>>(),
    candidatesJson: text('candidates_json', { mode: 'json' }).$type<StoryBuildCandidate[]>(),
    planJson: text('plan_json', { mode: 'json' }).$type<StoryBuildPlan>(),
    planRevision: integer('plan_revision').notNull().default(0),
    transcriptJson: text('transcript_json', { mode: 'json' }).$type<StoryBuildMessage[]>(),
    // The planned FlowDiagram; older rows hold the DesignDiagram grid (served apart by its shape).
    designJson: text('design_json', { mode: 'json' }).$type<FlowDiagram | DesignDiagram>(),
    // StoryBuildDocsStatus.
    docsStatus: text('docs_status').notNull().default('none'),
    docsJson: text('docs_json', { mode: 'json' }).$type<StoryBuildDocs>(),
    docsDecisionsJson: text('docs_decisions_json', { mode: 'json' }).$type<StoryBuildDocsDecisions>(),
    docsError: text('docs_error'),
    docsCostUsd: real('docs_cost_usd'),
    // Frozen at Accept.
    acceptedRevision: integer('accepted_revision'),
    acceptedDocsJson: text('accepted_docs_json', { mode: 'json' }).$type<StoryBuildDocsDecisions>(),
    // The assess + plan passes, summed across revisions, US$.
    planCostUsd: real('plan_cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    // A WORKSPACE SESSION (migration 0176; docs/SANDBOX.md § Sessions). NULL phase ⇒ an old plan/build row.
    // SandboxSessionPhase; `status` is DERIVED from it (shared `sandboxSessionStatus`).
    sessionPhase: text('session_phase'),
    runtime: text('runtime'),
    // The session's resource id (the `limn.session` label); NULL once the sandbox is torn down.
    sandboxRef: text('sandbox_ref'),
    // The agent's own conversation id (Claude session / Codex thread), sandbox-internal.
    agentRef: text('agent_ref'),
    // The shown state (sandbox/session/state.ts SessionStateJson): boot steps, notes, conversation. No secret.
    sessionJson: text('session_json', { mode: 'json' }).$type<Record<string, unknown>>(),
    buildCostUsd: real('build_cost_usd'),
    lastActiveAt: integer('last_active_at', { mode: 'timestamp' }),
    // PLAN FIRST (migration 0179): "Implement with docs", and the approved plan revision (story_build_plans.id;
    // NO FK — readers re-scope it by (build_id, account_id)).
    withDocs: integer('with_docs', { mode: 'boolean' }).notNull().default(false),
    approvedPlanId: integer('approved_plan_id'),
    approvedAt: integer('approved_at', { mode: 'timestamp' }),
    // PUSH AUTOMATICALLY (migration 0185): the reader's opt-in; THE CLAIM (compare-and-set before any GitHub
    // write, never cleared: once per build); why the automatic push did not land (one sentence).
    autoPush: integer('auto_push', { mode: 'boolean' }).notNull().default(false),
    autoPushClaimedAt: integer('auto_push_claimed_at', { mode: 'timestamp' }),
    autoPushError: text('auto_push_error'),
    // THE REVIEW LOOP (migration 0186; docs/STORY-BUILD.md § The review loop): with `auto_push` on, the build
    // is pushed, reviewed and fixed for at most `loop_rounds` rounds, then the PR opens. `loop_claimed_at` is
    // the start claim (compare-and-set, once per build); state / round / pause are written at every step.
    // Always WRITTEN at start (clampLoopRounds; absent ⇒ Settings → AI, default STORY_BUILD_LOOP_ROUNDS_DEFAULT = 5). The column
    // default 3 is the migration-0186 value and is never relied on.
    loopRounds: integer('loop_rounds').notNull().default(3),
    loopState: text('loop_state'),
    loopRound: integer('loop_round').notNull().default(0),
    loopPause: text('loop_pause'),
    loopError: text('loop_error'),
    // While paused: the step Continue goes back to; NULL otherwise.
    loopResume: text('loop_resume'),
    loopClaimedAt: integer('loop_claimed_at', { mode: 'timestamp' }),
    loopFinishedAt: integer('loop_finished_at', { mode: 'timestamp' }),
    // APPROVE AUTOMATICALLY (migration 0187; docs/STORY-BUILD.md § Approve automatically): the reader's opt-in;
    // when Limn approved the plan itself (every open point as Agree); when the reader closed the ticket step.
    autoApprovePlan: integer('auto_approve_plan', { mode: 'boolean' }).notNull().default(false),
    planAutoApprovedAt: integer('plan_auto_approved_at', { mode: 'timestamp' }),
    ticketReviewDoneAt: integer('ticket_review_done_at', { mode: 'timestamp' }),
    // BUILD END TO END (migration 0189; docs/STORY-BUILD.md § Build end to end): the reader's one-click start
    // (plan approved automatically, the review loop, then the ticket). When the loop has opened the PRs, Limn
    // updates the Jira ticket from the approved plan and comments on it under the reader's login — CLAIMED
    // (`e2e_ticket_claimed_at`, compare-and-set) before the first write, NEVER retried; the outcome is
    // `e2e_ticket_json` (shared `StoryBuildEndToEndTicket`).
    endToEnd: integer('end_to_end', { mode: 'boolean' }).notNull().default(false),
    e2eTicketClaimedAt: integer('e2e_ticket_claimed_at', { mode: 'timestamp' }),
    e2eTicketJson: text('e2e_ticket_json', { mode: 'json' }).$type<StoryBuildEndToEndTicket>(),
    // HOTFIX (migration 0196; docs/STORY-BUILD.md § Hotfix builds): "Treat as a hotfix" at Start. Each repository
    // with a latest release is fixed there and the fix PORTED to the default branch; the review loop and
    // "Build end to end" are refused for it.
    hotfix: integer('hotfix', { mode: 'boolean' }).notNull().default(false),
    // HOW TO TEST AFTER A BUILD (migration 0204; docs/STORY-BUILD.md § How to test after a build): the story
    // chat's "How to test" asked once per version of the stored work. `how_to_test_key` is the claim (the
    // work's hash, compare-and-set); `how_to_test_chat_id` the chat (NO FK, re-scoped by account);
    // `how_to_test_seen_at` when the reader opened or dismissed it from the build tab.
    howToTestKey: text('how_to_test_key'),
    howToTestChatId: integer('how_to_test_chat_id'),
    howToTestSeenAt: integer('how_to_test_seen_at', { mode: 'timestamp' }),
    // SCREENS (migration 0214; docs/SANDBOX.md § The browser): the build report's screens (a self-report),
    // each with the sha256 of the screenshots copied out into `story_build_shots`. NULL = none reported.
    screensJson: text('screens_json', { mode: 'json' }).$type<StoryBuildScreen[]>(),
    // The reader's ONE "Post screenshots to the ticket" press (migration 0215): claimed before the first Jira write.
    screensTicketJson: text('screens_ticket_json', { mode: 'json' }).$type<StoryBuildScreensTicketState>(),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    startedAt: integer('started_at', { mode: 'timestamp' }),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
  },
  (t) => ({
    // The parent key `story_build_repos` points its composite FK at.
    idAccountUx: uniqueIndex('story_builds_id_account').on(t.id, t.accountId),
    // The newest session per ticket.
    subjectIdx: index('story_builds_subject_idx').on(t.accountId, t.workspaceId, t.ident, t.id),
    accountCreatedIdx: index('story_builds_account_created').on(t.accountId, t.createdAt),
    workspaceAccountFk: foreignKey({
      name: 'story_builds_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// story_build_shots — the screenshots a build report named, copied out of the sandbox AFTER the host checked
// each is a PNG under its caps (migration 0214; docs/SANDBOX.md § The browser). Bytes in the row (capped per
// build), keyed by sha256 within a build; cascades from the build; erased with the account. Never a path.
export const storyBuildShots = sqliteTable(
  'story_build_shots',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    buildId: integer('build_id').notNull(),
    sha256: text('sha256').notNull(),
    png: blob('png', { mode: 'buffer' }).notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    buildShaUx: uniqueIndex('story_build_shots_build_sha').on(t.accountId, t.buildId, t.sha256),
    buildAccountFk: foreignKey({
      name: 'story_build_shots_build_account_fk',
      columns: [t.buildId, t.accountId],
      foreignColumns: [storyBuilds.id, storyBuilds.accountId],
    }).onDelete('cascade'),
  }),
);

// story_build_repos — ONE row per repository in a session. Status: shared `StoryBuildRepoStatus`. The
// worktree is LEDGERED (kind 'story_build', runId = this id) and kept for Retry / Re-run checks; the
// patch is stored after every pass, so a swept tree is re-made from `base_sha` + `patch`.
// `stacked_on_pr_id` carries NO FK (readers re-scope it by account).
export const storyBuildRepos = sqliteTable(
  'story_build_repos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    buildId: integer('build_id').notNull(),
    repoId: integer('repo_id').notNull(),
    // `R1`… — the candidate ref the plan named.
    ref: text('ref').notNull(),
    // The plan's build order (0-based): repositories build SEQUENTIALLY in this order.
    buildOrder: integer('build_order').notNull().default(0),
    include: integer('include', { mode: 'boolean' }).notNull().default(true),
    status: text('status').notNull(),
    baseRef: text('base_ref').notNull(),
    baseSha: text('base_sha').notNull(),
    stackedOnPrId: integer('stacked_on_pr_id'),
    branch: text('branch'),
    worktreePath: text('worktree_path'),
    patch: text('patch'),
    // A session's patch (migration 0176): its sha256, its numbers, and the repository's sandbox path.
    patchSha: text('patch_sha'),
    statJson: text('stat_json', { mode: 'json' }).$type<SandboxRepoStat>(),
    sandboxPath: text('sandbox_path'),
    filesChangedJson: text('files_changed_json', { mode: 'json' }).$type<string[]>(),
    summary: text('summary'),
    commitMessage: text('commit_message'),
    changeReportJson: text('change_report_json', { mode: 'json' }).$type<AiFixChangeReport>(),
    checksWantedJson: text('checks_wanted_json', { mode: 'json' }).$type<string[]>(),
    checksJson: text('checks_json', { mode: 'json' }).$type<CheckRunReport>(),
    prTitle: text('pr_title'),
    prBody: text('pr_body'),
    pushedBranch: text('pushed_branch'),
    pushedPrNumber: integer('pushed_pr_number'),
    pushedPrUrl: text('pushed_pr_url'),
    pushedCommitSha: text('pushed_commit_sha'),
    pushedAt: integer('pushed_at', { mode: 'timestamp' }),
    pushError: text('push_error'),
    // The code beside push_error (`BRANCH_EXISTS`, …; migration 0185); NULL = none.
    pushErrorCode: text('push_error_code'),
    // THE REVIEW LOOP (migration 0186): the branch the loop pushed (no PR yet), its last pushed commit and
    // tree, and the target's own end (NULL | 'pr_opened' | 'manual_push' | 'stopped').
    loopBranch: text('loop_branch'),
    loopPushedSha: text('loop_pushed_sha'),
    loopPushedTree: text('loop_pushed_tree'),
    loopPushedAt: integer('loop_pushed_at', { mode: 'timestamp' }),
    loopEnded: text('loop_ended'),
    // HOTFIX (migration 0196; docs/STORY-BUILD.md § Hotfix builds). `hotfix_tag` = the latest release the
    // release checkout starts at (NULL on an ordinary build and on a read-only repository); `read_only` = no
    // release yet, its changes are refused at extraction. `main_*` = THE MAIN FIX (the default-branch checkout
    // in the same sandbox): its base, path, patch and push record, beside the row's own (the RELEASE FIX).
    hotfixTag: text('hotfix_tag'),
    readOnly: integer('read_only', { mode: 'boolean' }).notNull().default(false),
    mainBaseRef: text('main_base_ref'),
    mainBaseSha: text('main_base_sha'),
    mainSandboxPath: text('main_sandbox_path'),
    mainPatch: text('main_patch'),
    mainPatchSha: text('main_patch_sha'),
    mainStatJson: text('main_stat_json', { mode: 'json' }).$type<SandboxRepoStat>(),
    mainFilesChangedJson: text('main_files_changed_json', { mode: 'json' }).$type<string[]>(),
    mainCommitMessage: text('main_commit_message'),
    // NULL (not built yet) | 'ready' | 'skipped' (no change) | 'failed' | 'pushed'.
    mainStatus: text('main_status'),
    mainError: text('main_error'),
    mainPushedBranch: text('main_pushed_branch'),
    mainPushedPrNumber: integer('main_pushed_pr_number'),
    mainPushedPrUrl: text('main_pushed_pr_url'),
    mainPushedCommitSha: text('main_pushed_commit_sha'),
    mainPushedAt: integer('main_pushed_at', { mode: 'timestamp' }),
    mainPushError: text('main_push_error'),
    mainPushErrorCode: text('main_push_error_code'),
    // Push's record of `hotfix/<tag>` (shared StoryBuildHotfixBranch): created or found, moved, the PRs on it.
    hotfixBranchJson: text('hotfix_branch_json', { mode: 'json' }).$type<StoryBuildHotfixBranch>(),
    // THE PORT REPORT (migration 0198): the agent's claim for this repository (same | adapted | not_needed,
    // the reason, the evidence), as the host checked and clipped it; NULL = no report. Untrusted model text.
    portReportJson: text('port_report_json', { mode: 'json' }).$type<HotfixPortClaim>(),
    provider: text('provider'),
    model: text('model'),
    effort: text('effort'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    error: text('error'),
    startedAt: integer('started_at', { mode: 'timestamp' }),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
  },
  (t) => ({
    // The ON CONFLICT target for a session's repository rows.
    buildRepoUx: uniqueIndex('story_build_repos_build_repo').on(t.buildId, t.repoId),
    accountIdx: index('story_build_repos_account_idx').on(t.accountId, t.buildId),
    buildAccountFk: foreignKey({
      name: 'story_build_repos_build_account_fk',
      columns: [t.buildId, t.accountId],
      foreignColumns: [storyBuilds.id, storyBuilds.accountId],
    }).onDelete('cascade'),
    repoAccountFk: foreignKey({
      name: 'story_build_repos_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// story_build_plans — ONE row per PLAN REVISION of a story session (migration 0179; docs/STORY-BUILD.md
// § Plan first). `plan_json` is the HOST-VERIFIED revision (shared BuildPlanRevision without revision /
// createdAt); `decisions_json` is this revision's answers (carried forward by id + fingerprint);
// `replies_json` the replies sent FROM it. The unique `(build_id, revision)` is the ON CONFLICT target.
export const storyBuildPlans = sqliteTable(
  'story_build_plans',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    buildId: integer('build_id').notNull(),
    revision: integer('revision').notNull(),
    source: text('source').notNull(),
    planJson: text('plan_json', { mode: 'json' }).$type<Omit<BuildPlanRevision, 'revision' | 'createdAt'>>().notNull(),
    rawSha: text('raw_sha').notNull(),
    decisionsJson: text('decisions_json', { mode: 'json' }).$type<Record<string, { decision: BuildPlanDecision; fingerprint: string; at: string }>>(),
    repliesJson: text('replies_json', { mode: 'json' }).$type<Array<{ contentionId: string | null; text: string; at: string }>>(),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    buildRevisionUx: uniqueIndex('story_build_plans_build_revision').on(t.buildId, t.revision),
    idAccountUx: uniqueIndex('story_build_plans_id_account').on(t.id, t.accountId),
    accountIdx: index('story_build_plans_account_idx').on(t.accountId, t.buildId, t.revision),
    buildAccountFk: foreignKey({
      name: 'story_build_plans_build_account_fk',
      columns: [t.buildId, t.accountId],
      foreignColumns: [storyBuilds.id, storyBuilds.accountId],
    }).onDelete('cascade'),
  }),
);

// story_build_prs — ONE row per PLANNED pull request, created at Approve (migration 0179). Status: shared
// `StoryBuildPrStatus`. `branch` is the sandbox branch and the push branch (the ticket key, `<KEY>`, `-2`, `-3`). The
// patch, `tip_sha` and `tree_sha` are computed on the HOST from verified commits, never the sandbox's diffs.
export const storyBuildPrs = sqliteTable(
  'story_build_prs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    buildId: integer('build_id').notNull(),
    repoId: integer('repo_id').notNull(),
    planId: integer('plan_id').notNull(),
    prKey: text('pr_key').notNull(),
    position: integer('position').notNull(),
    stackIndex: integer('stack_index').notNull(),
    dependsOnJson: text('depends_on_json', { mode: 'json' }).$type<string[]>(),
    criteriaJson: text('criteria_json', { mode: 'json' }).$type<string[]>(),
    title: text('title').notNull(),
    contains: text('contains').notNull(),
    branch: text('branch').notNull(),
    status: text('status').notNull(),
    tipSha: text('tip_sha'),
    treeSha: text('tree_sha'),
    patch: text('patch'),
    patchSha: text('patch_sha'),
    statJson: text('stat_json', { mode: 'json' }).$type<SandboxRepoStat>(),
    filesChangedJson: text('files_changed_json', { mode: 'json' }).$type<string[]>(),
    commitMessage: text('commit_message'),
    summary: text('summary'),
    // The build report's word on this PR (a self-report): its status and the checks the agent says it ran.
    checksJson: text('checks_json', { mode: 'json' }).$type<{ status: 'done' | 'partly' | 'not_done'; checks: Array<{ command: string; result: 'passed' | 'failed' | 'not_run'; note: string | null }> }>(),
    error: text('error'),
    pushedBranch: text('pushed_branch'),
    pushedPrNumber: integer('pushed_pr_number'),
    pushedPrUrl: text('pushed_pr_url'),
    pushedCommitSha: text('pushed_commit_sha'),
    pushedAt: integer('pushed_at', { mode: 'timestamp' }),
    prTitle: text('pr_title'),
    prBody: text('pr_body'),
    pushError: text('push_error'),
    // The code beside push_error (`BRANCH_EXISTS`, …; migration 0185); NULL = none.
    pushErrorCode: text('push_error_code'),
    // THE REVIEW LOOP (migration 0186): the branch the loop pushed (no PR yet), its last pushed commit and
    // tree, and the target's own end (NULL | 'pr_opened' | 'manual_push' | 'stopped').
    loopBranch: text('loop_branch'),
    loopPushedSha: text('loop_pushed_sha'),
    loopPushedTree: text('loop_pushed_tree'),
    loopPushedAt: integer('loop_pushed_at', { mode: 'timestamp' }),
    loopEnded: text('loop_ended'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    buildKeyUx: uniqueIndex('story_build_prs_build_key').on(t.buildId, t.prKey),
    idAccountUx: uniqueIndex('story_build_prs_id_account').on(t.id, t.accountId),
    accountIdx: index('story_build_prs_account_idx').on(t.accountId, t.buildId, t.position),
    buildAccountFk: foreignKey({
      name: 'story_build_prs_build_account_fk',
      columns: [t.buildId, t.accountId],
      foreignColumns: [storyBuilds.id, storyBuilds.accountId],
    }).onDelete('cascade'),
    repoAccountFk: foreignKey({
      name: 'story_build_prs_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
    planAccountFk: foreignKey({
      name: 'story_build_prs_plan_account_fk',
      columns: [t.planId, t.accountId],
      foreignColumns: [storyBuildPlans.id, storyBuildPlans.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- THE REVIEW LOOP (migration 0186; docs/STORY-BUILD.md § The review loop) ----
// story_build_loop_pushes — ONE row per GitHub write of the loop, CLAIMED (inserted) BEFORE the write; the
// unique `(build_id, round, step, target_kind, target_id, attempt)` makes the insert the compare-and-set.
// Never retried automatically: `attempt` grows only on the reader's Continue.
export const storyBuildLoopPushes = sqliteTable(
  'story_build_loop_pushes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    buildId: integer('build_id').notNull(),
    round: integer('round').notNull(),
    // 'branch' | 'fix' | 'open'
    step: text('step').notNull(),
    // 'repo' (story_build_repos.id) | 'pr' (story_build_prs.id)
    targetKind: text('target_kind').notNull(),
    targetId: integer('target_id').notNull(),
    attempt: integer('attempt').notNull().default(1),
    branch: text('branch').notNull(),
    parentSha: text('parent_sha'),
    expectTree: text('expect_tree'),
    claimedAt: integer('claimed_at', { mode: 'timestamp' }).notNull(),
    pushedSha: text('pushed_sha'),
    prNumber: integer('pr_number'),
    prUrl: text('pr_url'),
    doneAt: integer('done_at', { mode: 'timestamp' }),
    error: text('error'),
    errorCode: text('error_code'),
  },
  (t) => ({
    stepUx: uniqueIndex('story_build_loop_pushes_step').on(t.buildId, t.round, t.step, t.targetKind, t.targetId, t.attempt),
    accountIdx: index('story_build_loop_pushes_account_idx').on(t.accountId, t.buildId),
    buildAccountFk: foreignKey({
      name: 'story_build_loop_pushes_build_account_fk',
      columns: [t.buildId, t.accountId],
      foreignColumns: [storyBuilds.id, storyBuilds.accountId],
    }).onDelete('cascade'),
  }),
);

// story_build_reviews — ONE row per code-review RUN of the loop (round, target, provider). The same columns and
// JSON as `claude_reviews` (`follow_up` = ClaudeReviewFollowUpRecord, `pair_consolidation` on the 'first' row);
// ids are BUILD-LOCAL (never a claude_reviews id). Status: 'queued' | 'running' | 'succeeded' | 'failed' |
// 'skipped' | 'cancelled'.
export const storyBuildReviews = sqliteTable(
  'story_build_reviews',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    buildId: integer('build_id').notNull(),
    round: integer('round').notNull(),
    targetKind: text('target_kind').notNull(),
    targetId: integer('target_id').notNull(),
    repoId: integer('repo_id').notNull(),
    branch: text('branch').notNull(),
    baseSha: text('base_sha').notNull(),
    headSha: text('head_sha').notNull(),
    provider: text('provider'),
    model: text('model'),
    effort: text('effort'),
    pairRole: text('pair_role'),
    status: text('status').notNull(),
    reviewMode: text('review_mode'),
    summary: text('summary'),
    verdict: text('verdict'),
    followUp: text('follow_up', { mode: 'json' }).$type<Record<string, unknown>>(),
    pairConsolidation: text('pair_consolidation', { mode: 'json' }).$type<Record<string, unknown>>(),
    failureReason: text('failure_reason'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
  },
  (t) => ({
    runUx: uniqueIndex('story_build_reviews_run').on(t.buildId, t.round, t.targetKind, t.targetId, t.provider),
    idAccountUx: uniqueIndex('story_build_reviews_id_account').on(t.id, t.accountId),
    accountIdx: index('story_build_reviews_account_idx').on(t.accountId, t.buildId, t.round),
    buildAccountFk: foreignKey({
      name: 'story_build_reviews_build_account_fk',
      columns: [t.buildId, t.accountId],
      foreignColumns: [storyBuilds.id, storyBuilds.accountId],
    }).onDelete('cascade'),
    repoAccountFk: foreignKey({
      name: 'story_build_reviews_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// story_build_review_findings — the findings of one loop review run (the claude_review_findings columns that
// matter here), plus the build agent's response to it (`response` 'fixed' | 'answered' | 'pushed_back' |
// 'not_reported', its text and the round it answered). `prior_finding_id` / `merged_into` are SOFT (no FK).
export const storyBuildReviewFindings = sqliteTable(
  'story_build_review_findings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    reviewId: integer('review_id').notNull(),
    buildId: integer('build_id').notNull(),
    round: integer('round').notNull(),
    severity: text('severity').notNull(),
    path: text('path').notNull(),
    line: integer('line'),
    side: text('side').notNull().default('RIGHT'),
    title: text('title').notNull(),
    body: text('body').notNull(),
    suggestion: text('suggestion'),
    diffHunk: text('diff_hunk'),
    anchored: integer('anchored', { mode: 'boolean' }).notNull().default(false),
    fileInDiff: integer('file_in_diff', { mode: 'boolean' }).notNull().default(false),
    priorFindingId: integer('prior_finding_id'),
    lens: text('lens'),
    mergedInto: integer('merged_into'),
    ref: text('ref'),
    response: text('response'),
    responseText: text('response_text'),
    responseRound: integer('response_round'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    reviewIdx: index('story_build_review_findings_review_idx').on(t.reviewId),
    accountIdx: index('story_build_review_findings_account_idx').on(t.accountId, t.buildId, t.round),
    reviewAccountFk: foreignKey({
      name: 'story_build_review_findings_review_account_fk',
      columns: [t.reviewId, t.accountId],
      foreignColumns: [storyBuildReviews.id, storyBuildReviews.accountId],
    }).onDelete('cascade'),
  }),
);

// story_build_story_checks — ONE story check per loop round, across every target (the ticket review's
// assessment; members carry BUILD-LOCAL target ids as `prId`). `claims` = the build agent's criterion notes
// shown this round, `claim_verdicts` = the checker's word on each "not applicable" note.
export const storyBuildStoryChecks = sqliteTable(
  'story_build_story_checks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    buildId: integer('build_id').notNull(),
    round: integer('round').notNull(),
    status: text('status').notNull(),
    provider: text('provider'),
    model: text('model'),
    assessment: text('assessment', { mode: 'json' }).$type<Record<string, unknown>>(),
    members: text('members', { mode: 'json' }).$type<Array<Record<string, unknown>>>(),
    claims: text('claims', { mode: 'json' }).$type<Array<Record<string, unknown>>>(),
    claimVerdicts: text('claim_verdicts', { mode: 'json' }).$type<Array<Record<string, unknown>>>(),
    failureReason: text('failure_reason'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    numTurns: integer('num_turns'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
  },
  (t) => ({
    roundUx: uniqueIndex('story_build_story_checks_round').on(t.buildId, t.round),
    buildAccountFk: foreignKey({
      name: 'story_build_story_checks_build_account_fk',
      columns: [t.buildId, t.accountId],
      foreignColumns: [storyBuilds.id, storyBuilds.accountId],
    }).onDelete('cascade'),
  }),
);

// story_build_ac_responses — the build agent's answer per criterion ('AC3') or missing item ('M1') after a
// round's review: 'fixed' | 'not_applicable' | 'answered' | 'pushed_back' | 'not_reported'.
export const storyBuildAcResponses = sqliteTable(
  'story_build_ac_responses',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    buildId: integer('build_id').notNull(),
    round: integer('round').notNull(),
    ref: text('ref').notNull(),
    response: text('response').notNull(),
    text: text('text'),
  },
  (t) => ({
    refUx: uniqueIndex('story_build_ac_responses_ref').on(t.buildId, t.round, t.ref),
    buildAccountFk: foreignKey({
      name: 'story_build_ac_responses_build_account_fk',
      columns: [t.buildId, t.accountId],
      foreignColumns: [storyBuilds.id, storyBuilds.accountId],
    }).onDelete('cascade'),
  }),
);

// team_claim_lines — THE TEAM-CLAIM LEDGER (migration 0138; docs/CLAUDE-REVIEW.md § Team claims →
// Releasing stale lines). ONE row per GitHub status line Limn holds or has released on a PR head, so a
// line this machine posted is never left pending by a restart, a dropped run or a failed final write:
//   whose 'mine'     a claim this machine made. Written as 'claiming' BEFORE the pending line is posted,
//                    'pending' once it is up, 'finished' when the success line ("reviewed") is up,
//                    'released' when the release line ("didn't finish · free to claim"), a Clear, a
//                    newer claim at the same head, or GitHub's refusal ended it.
//   whose 'teammate' a teammate's expired line this machine released ("Released: bob's claim
//                    expired"), recorded so it is posted ONCE. Always 'released'.
// The reconciler (review/claude-review/team-claim-release.ts) releases every 'claiming' / 'pending'
// row whose run is not queued or running in this process. No FK on pr_id (the sonar_snapshots
// precedent): BOTH delete paths (deleteRepo, retention's deletePrSubtree) delete its rows EXCEPT this
// machine's OPEN ones (a pending line on GitHub still needs its release; the row carries owner/name);
// the erasure deletes everything.
export const teamClaimLines = sqliteTable(
  'team_claim_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').notNull(),
    prId: integer('pr_id').notNull(),
    repoId: integer('repo_id'),
    // The repo's owner/name when the row was written: an open line is still released after its PR or
    // repo left Limn (the delete paths keep OPEN 'mine' rows for exactly that).
    owner: text('owner'),
    name: text('name'),
    headSha: text('head_sha').notNull(),
    // 'claude' | 'codex' — the status context (`limn/review-<provider>`); 'story' — the story check's
    // `ensemble/story-check` (review/ticket-review/story-claim.ts; `reviewId` stays NULL).
    provider: text('provider').notNull(),
    // The run the claim was for (NULL until its row is written, and on a teammate's line).
    reviewId: integer('review_id'),
    whose: text('whose', { enum: ['mine', 'teammate'] }).notNull().default('mine'),
    state: text('state', { enum: ['claiming', 'pending', 'finished', 'released'] }).notNull(),
    // The GitHub login the line names (NULL on a row backfilled from before the ledger: the
    // account's login is used).
    login: text('login'),
    // A success line that could not be written when the run finished: the reconciler posts IT
    // instead of the release line.
    finalDescription: text('final_description'),
    finalTargetUrl: text('final_target_url'),
    releaseAttempts: integer('release_attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    // The reconciler's read (open rows).
    stateIdx: index('team_claim_lines_state').on(t.state),
    // One head's rows (supersede, Clear, the tab's "Clear" offer).
    prHeadIdx: index('team_claim_lines_account_pr_head').on(t.accountId, t.prId, t.headSha),
  }),
);

// 0159. A TEAMMATE'S LINE THIS LIMN STOOD DOWN FOR (docs/CLAUDE-REVIEW.md § Team claims → The
// teammate's line on the tab): one row per (account, PR, head, provider) — the last `limn/review-<p>`
// line by someone else that made this machine skip its auto review there. The AI Review tab says
// "Robin Dunn reviewed this commit with Claude · no comments" from it, after a reload or a restart
// (the skip memory itself is in process). `kind` 'reviewing' (their pending line) | 'reviewed'
// (their success line); `description` = their line as GitHub shows it. Written by team-claim.ts on a
// skip and by the reconciler when it re-reads the head. No FK on pr_id: BOTH delete paths delete its
// rows (db/team-claim-lines-delete.ts), the erasure deletes everything.
export const teamClaimSeen = sqliteTable(
  'team_claim_seen',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').notNull(),
    prId: integer('pr_id').notNull(),
    headSha: text('head_sha').notNull(),
    provider: text('provider').notNull(),
    kind: text('kind', { enum: ['reviewing', 'reviewed'] }).notNull(),
    login: text('login').notNull(),
    description: text('description'),
    lineAt: integer('line_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    prHeadProviderUx: uniqueIndex('team_claim_seen_account_pr_head_provider').on(t.accountId, t.prId, t.headSha, t.provider),
  }),
);

// 0166. AN AUTO REVIEW THIS LIMN SKIPPED, SAID ON THE PR (docs/CLAUDE-REVIEW.md § Team claims → The
// skipped line): one row per (account, PR, head, provider, reason) — the claim, written BEFORE the
// GitHub write, so the line "Cleared by alex: auto review skipped · AI budget used" goes out at most
// ONCE and a failed write is never retried. `reason` 'budget' | 'daily_cap' | 'usage_limit' |
// 'not_ready'; `state` 'posting' (claimed) → 'posted' | 'failed' (GitHub refused; `last_error`) |
// 'not_needed' (another line already sits on the head). No FK on pr_id: BOTH delete paths delete its
// rows (db/team-claim-lines-delete.ts), the erasure deletes everything.
export const teamClaimSkipLines = sqliteTable(
  'team_claim_skip_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').notNull(),
    prId: integer('pr_id').notNull(),
    headSha: text('head_sha').notNull(),
    provider: text('provider').notNull(),
    reason: text('reason').notNull(),
    state: text('state', { enum: ['posting', 'posted', 'failed', 'not_needed'] }).notNull(),
    description: text('description'),
    lastError: text('last_error'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    keyUx: uniqueIndex('team_claim_skip_lines_key').on(t.accountId, t.prId, t.headSha, t.provider, t.reason),
  }),
);

// 0193. THE DEPENDENCY CLAIM LEDGER (merge/deps-claim-ledger.ts; docs/MERGE-CI-TRUNK.md § Team claims
// for dependency work). ONE row per `limn/deps` commit status this machine holds or released — the
// dependency automation's twin of `team_claim_lines`, with the same rules:
//   whose 'mine'     a claim this machine made: 'claiming' BEFORE its pending line is posted, 'pending'
//                    once it is up, 'finished' / 'released' once its final line is up. An ARMED merge
//                    ('arm_merge') stays 'armed' while its intent is armed: the reconciler renews its line
//                    (`last_posted_at`) and posts the release line when the intent ends unlanded. An
//                    'ai_pushed' row is the line on the commit an AI run PUSHED (`head_sha` = that commit).
//   whose 'teammate' a teammate's expired pending line this machine released ("Cleared by alex: robin's
//                    claim expired"), recorded so it is posted ONCE. Always 'released'.
// `final_description`: a line that could not be written when the action ended — the reconciler posts IT.
// No FK on pr_id: BOTH delete paths keep this machine's OPEN rows (db/team-claim-lines-delete.ts); the
// erasure deletes everything.
export const depsClaimLines = sqliteTable(
  'deps_claim_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').notNull(),
    prId: integer('pr_id').notNull(),
    repoId: integer('repo_id'),
    owner: text('owner'),
    name: text('name'),
    headSha: text('head_sha').notNull(),
    // 'approve' | 'rebase_request' | 'ai_resolve' | 'ai_fix' | 'arm_merge' | 'ai_pushed'
    action: text('action').notNull(),
    whose: text('whose', { enum: ['mine', 'teammate'] }).notNull().default('mine'),
    state: text('state', { enum: ['claiming', 'pending', 'armed', 'finished', 'released'] }).notNull(),
    login: text('login'),
    lastDescription: text('last_description'),
    finalDescription: text('final_description'),
    lastPostedAt: integer('last_posted_at', { mode: 'timestamp' }),
    releaseAttempts: integer('release_attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    stateIdx: index('deps_claim_lines_state').on(t.state),
    prHeadIdx: index('deps_claim_lines_account_pr_head').on(t.accountId, t.prId, t.headSha),
  }),
);

// 0194. THE STORY-BUILD CLAIM LEDGER (coding/story-build/build-claim-ledger.ts; docs/TEAM-REVIEW.md §
// Implement and Fill gaps, docs/STORY-BUILD.md § The team claim). ONE row per commit status a story build
// of this machine holds or released, the same rules as `deps_claim_lines`:
//   kind 'build'   the `ensemble/build` claim on the head of the ticket branch (`branch`, `<KEY>`) in ONE
//                  repository: 'claiming' BEFORE the placeholder branch and its pending line are written,
//                  'pending' while the build's session runs (renewed: `last_posted_at`), 'finished' /
//                  'released' once its final line is up. `head_sha` FOLLOWS the branch: the placeholder
//                  commit first, then each commit this machine pushes onto that branch.
//   kind 'review'  the review loop's `ensemble/review-<provider>` line on the branch head it reviews
//                  (`provider`), exactly as an auto review's.
//   whose 'teammate'  a teammate's expired build line this machine released (by Clear), posted ONCE.
// `final_description`: a line that could not be written when the build ended — the reconciler posts IT.
// No FK on build_id: a deleted build must still let the reconciler release its line; the erasure
// deletes everything.
export const storyBuildClaimLines = sqliteTable(
  'story_build_claim_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').notNull(),
    buildId: integer('build_id'),
    workspaceId: integer('workspace_id'),
    ident: text('ident'),
    kind: text('kind', { enum: ['build', 'review'] }).notNull(),
    context: text('context').notNull(),
    owner: text('owner').notNull(),
    name: text('name').notNull(),
    branch: text('branch'),
    headSha: text('head_sha').notNull(),
    provider: text('provider'),
    whose: text('whose', { enum: ['mine', 'teammate'] }).notNull().default('mine'),
    state: text('state', { enum: ['claiming', 'pending', 'finished', 'released'] }).notNull(),
    login: text('login'),
    lastDescription: text('last_description'),
    finalDescription: text('final_description'),
    lastPostedAt: integer('last_posted_at', { mode: 'timestamp' }),
    releaseAttempts: integer('release_attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    stateIdx: index('story_build_claim_lines_state').on(t.state),
    buildIdx: index('story_build_claim_lines_account_build').on(t.accountId, t.buildId),
  }),
);

// 0139. THIS DATABASE'S OWN FACTS (key → value) — never an account's, so not account-scoped and not
// erased with one. `instance_id`: a random id written once (db/instance-id.ts) that names this
// database file wherever it is moved; the reference-docs janitor's ownership marker.
export const instanceMeta = sqliteTable('instance_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

// 0146. THE WORKTREE LEDGER (docs/BACKEND.md § Worktree cleanup). One row per per-run checkout
// `addWorktree` made under `<cloneDir>/<owner__name>/.worktrees/`, naming what it was FOR (kind, PR,
// ticket, run) and which process made it, so the sweep (review/worktree-gc.ts) can tell a tree a
// running job or unpushed work still needs from one a crashed run left behind. A row outlives its
// directory (`removedAt` + `bytesReclaimed`) for 30 days, then the sweep deletes it.
// `accountId` is NULL when the creating run named no account; the clone cache itself is the machine's.
export const worktreeLedger = sqliteTable(
  'worktree_ledger',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id'),
    // The worktree's absolute path — the identity (one per run: `<sha>-<pid>-<n>`).
    path: text('path').notNull(),
    cloneDir: text('clone_dir').notNull(),
    owner: text('owner').notNull(),
    name: text('name').notNull(),
    // WorktreeKind (review/worktree-owner.ts): 'review' | 'chat' | 'fix' | 'plan' | … | 'other'.
    kind: text('kind').notNull(),
    prId: integer('pr_id'),
    // A ticket review's / diagram's ticket ident, when the run was for a ticket.
    ticket: text('ticket'),
    // The owning run's row id (an ai_fixes id for 'fix' / 'plan'; a claude_reviews id for 'review').
    runId: integer('run_id'),
    headSha: text('head_sha'),
    // The creating process: its pid, and a random token minted at boot (a pid is reused, a token is not).
    pid: integer('pid').notNull(),
    instance: text('instance').notNull(),
    // Held: 'running' while its run is in flight (cleared when the run lets go), 'unpushed' while it
    // holds work the reader may still push. NULL = nothing holds it.
    pinReason: text('pin_reason'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp' }).notNull(),
    // The run's own clean-up asked for removal (its `finally`); the sweep finishes it if that failed.
    releasedAt: integer('released_at', { mode: 'timestamp' }),
    removedAt: integer('removed_at', { mode: 'timestamp' }),
    // WorktreeRemoveReason — why the sweep (or the run) removed it.
    removeReason: text('remove_reason'),
    bytesReclaimed: integer('bytes_reclaimed'),
  },
  (t) => ({
    pathUq: uniqueIndex('worktree_ledger_path').on(t.path),
    // The sweep's read: every row still on disk.
    openIdx: index('worktree_ledger_removed').on(t.removedAt),
  }),
);

// limn_actions — THE LIMN PROVENANCE LEDGER (migration 0180; docs/CLAUDE-REVIEW.md § Limn's actions
// are bots). ONE row per GitHub write Limn made (or tried) under a person's account: a review, a
// comment, a reply, a push, a merge, an enqueue, a PR it opened, a resolve, a reaction… Written by
// the write functions themselves (`github/mutations.ts`, `review/post-review.ts`, `coding/git.ts`
// push, the team-claim status) when the caller names a Limn origin (`LimnWriteOrigin`): CLAIMED
// ('claimed') before the call, 'done' with GitHub's ids after it, 'failed' when it threw (a failed
// write may still have landed — the row is kept). Sync's attribution reads it (db/limn-bots.ts):
// a stored row whose GitHub id or sha is here is Limn's, whatever its body says.
//   kind        shared LimnActionKind.          claim_key   the writer's own idempotency key.
//   origin      'auto' (a run nobody pressed) · 'policy' (Dependencies) · 'reader_pressed'
//               (the reader pressed a button that posts Limn's words or lands Limn's work).
//   on_behalf_user_id   the person whose account Limn wrote as.
//   source_table / source_id   the Limn run that caused it (claude_reviews, ai_fixes, …), if any.
// pr_id is NULL while the PR is not stored yet (a PR Limn just opened); `pr_number` names it.
// Tenancy: composite FKs onto repos and pull_requests (id, account_id), cascade; in
// `accountScopedTables()` and both delete paths (deleteRepo, deletePrSubtree).
export const limnActions = sqliteTable(
  'limn_actions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // No single-column FKs: the COMPOSITE declarations below (tenancy as a constraint).
    repoId: integer('repo_id').notNull(),
    prId: integer('pr_id'),
    prNumber: integer('pr_number'),
    kind: text('kind').$type<LimnActionKind>().notNull(),
    claimKey: text('claim_key').notNull(),
    status: text('status', { enum: ['claimed', 'done', 'failed'] }).notNull(),
    origin: text('origin').$type<LimnActionOrigin>().notNull(),
    githubNodeId: text('github_node_id'),
    githubDatabaseId: text('github_database_id'),
    commitSha: text('commit_sha'),
    reviewDatabaseId: text('review_database_id'),
    onBehalfUserId: integer('on_behalf_user_id').references(() => users.id),
    sourceTable: text('source_table'),
    sourceId: integer('source_id'),
    detail: text('detail'),
    at: integer('at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    claimUx: uniqueIndex('limn_actions_claim').on(t.accountId, t.kind, t.claimKey),
    prIdx: index('limn_actions_pr_idx').on(t.accountId, t.prId),
    dbIdIdx: index('limn_actions_dbid_idx').on(t.accountId, t.githubDatabaseId),
    reviewDbIdIdx: index('limn_actions_review_dbid_idx').on(t.accountId, t.reviewDatabaseId),
    shaIdx: index('limn_actions_sha_idx').on(t.accountId, t.commitSha),
    nodeIdx: index('limn_actions_node_idx').on(t.accountId, t.githubNodeId),
    repoAccountFk: foreignKey({
      name: 'limn_actions_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
    prAccountFk: foreignKey({
      name: 'limn_actions_pr_account_fk',
      columns: [t.prId, t.accountId],
      foreignColumns: [pullRequests.id, pullRequests.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- RELEASES (migration 0195; docs/RELEASES.md) ------------------------------------------------
//
// FIVE tables, all account-scoped with composite FKs (tenancy as a constraint), all in
// `accountScopedTables()` and erased explicitly; the repo-anchored ones in `deleteRepo` too.
//
//   repo_tags                one row per (account, repo, tag name): what the tag points at.
//   repo_tag_ranges          DORMANT since migration 0202 (the increments are derived from
//                            `release_history_commits`).
//   releases                 one row per reader press of "Create release…".
//   release_items            one row per (release, repo): the release tag and the pre-release.
//   release_ticket_comments  one row per (release, ticket): the tracker comment.

// The repo's git tags, synced as part of the default-branch snapshot step (sync/repo-tags.ts) —
// STRICTLY NON-FATAL, the newest REPO_TAGS_READ_CAP by the tagged commit's date. A tag PUSH is
// updatedAt-silent, so the settle sweep notices it (`repos.tags_signature`).
//   sha             the COMMIT the tag points at (an annotated tag is peeled one level).
//   tag_object_oid  the annotated tag object's oid; NULL for a lightweight tag.
//   committed_at    the tagged commit's date — the order "newest version tag" means.
//   tagged_at       the annotated tag's tagger date (the tie-break "by tag creation"); NULL for a
//                   lightweight tag.
//   on_default_branch  the tagged commit is an ancestor of (or equal to) the default branch head.
//                   NULL = not known yet. `ancestry_head_sha` is the head it was checked against:
//                   true is final for that sha (until the tag moves); false is re-checked when the
//                   head moves. ⚠ DORMANT since migration 0202: on the default branch is DERIVED on
//                   read from the history pass (`release_history_commits`); only a tag move still
//                   clears these. Kept, never dropped.
//   previous_sha / moved_at  the tag was MOVED to another commit (re-pushed with --force): the sha
//                   it pointed at before, and when Ensemble saw the move.
export const repoTags = sqliteTable(
  'repo_tags',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id').notNull(),
    name: text('name').notNull(),
    sha: text('sha').notNull(),
    tagObjectOid: text('tag_object_oid'),
    committedAt: integer('committed_at', { mode: 'timestamp' }),
    taggedAt: integer('tagged_at', { mode: 'timestamp' }),
    onDefaultBranch: integer('on_default_branch', { mode: 'boolean' }),
    ancestryHeadSha: text('ancestry_head_sha'),
    previousSha: text('previous_sha'),
    movedAt: integer('moved_at', { mode: 'timestamp' }),
    firstSeenAt: integer('first_seen_at', { mode: 'timestamp' }).notNull(),
    lastSeenAt: integer('last_seen_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    nameUx: uniqueIndex('repo_tags_account_repo_name').on(t.accountId, t.repoId, t.name),
    shaIdx: index('repo_tags_account_repo_sha_idx').on(t.accountId, t.repoId, t.sha),
    repoAccountFk: foreignKey({
      name: 'repo_tags_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// A tag's range INCREMENT (was sync/tag-ranges.ts, removed): the PRs merged into the default branch in
// (base, tag], where base is the tag before it on the default branch (by committed date, then
// name). Suffix-free on purpose — the release check sums increments from the baseline up to a
// version tag, so a new release (a new baseline) or a changed suffix needs no recompute.
//   base_tag_name / base_sha  NULL for the OLDEST tag Ensemble knows: its range is every PR in the
//                   synced history merged into the default branch no later than the tag's commit
//                   (method 'history'), so older PRs are not checked.
//   method          'compare' (REST compare base...tag) | 'history' (no base: the stored PRs).
//   pr_numbers      the PRs, by NUMBER (a PR the walk has not stored yet still counts). Resolved to
//                   local ids within (account, repo) on read (db/repo-tags.ts).
//   commit_count / unmatched_commits  commits in the range, and how many matched no PR (direct pushes).
//   truncated       the compare had more commits than Ensemble reads (TAG_RANGE_MAX_COMMITS).
//   moved_from_sha  the tag MOVED since the last computation: the sha the old range was for.
// Recomputed only when the tag's sha or its base's sha changes.
// ⚠ DORMANT since 2026-11-15 (migration 0202, the one history pass): no writer, no reader — a tag's
// increment is derived from `release_history_commits` on read. Kept, never dropped; still erased.
export const repoTagRanges = sqliteTable(
  'repo_tag_ranges',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id').notNull(),
    tagName: text('tag_name').notNull(),
    sha: text('sha').notNull(),
    baseTagName: text('base_tag_name'),
    baseSha: text('base_sha'),
    method: text('method', { enum: ['compare', 'history'] }).notNull(),
    prNumbers: text('pr_numbers', { mode: 'json' }).$type<number[]>().notNull(),
    commitCount: integer('commit_count').notNull().default(0),
    unmatchedCommits: integer('unmatched_commits').notNull().default(0),
    truncated: integer('truncated', { mode: 'boolean' }).notNull().default(false),
    movedFromSha: text('moved_from_sha'),
    computedAt: integer('computed_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    tagUx: uniqueIndex('repo_tag_ranges_account_repo_tag').on(t.accountId, t.repoId, t.tagName),
    repoAccountFk: foreignKey({
      name: 'repo_tag_ranges_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// One row per press of "Create release…" (docs/RELEASES.md § Releases tab). `notes_markdown` is the
// whole document (a section per repo); `release_suffix` the suffix in force when it was made.
//   state  'writing' (the writes are running) · 'done' (every step worked) · 'partial' (some
//          failed) · 'failed' (nothing was written) · 'stopped' (Confirm's re-check found a change).
export const releases = sqliteTable(
  'releases',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    createdByUserId: integer('created_by_user_id').references(() => users.id),
    createdByLogin: text('created_by_login'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    releaseSuffix: text('release_suffix').notNull(),
    notesMarkdown: text('notes_markdown').notNull().default(''),
    state: text('state', { enum: ['writing', 'done', 'partial', 'failed', 'stopped'] }).notNull(),
    finishedAt: integer('finished_at', { mode: 'timestamp' }),
  },
  (t) => ({
    workspaceIdx: index('releases_account_workspace_idx').on(t.accountId, t.workspaceId, t.createdAt),
    // The PARENT KEY of the two child tables' composite FKs (the `repos_id_account` trick).
    idAccountUx: uniqueIndex('releases_id_account').on(t.id, t.accountId),
    workspaceAccountFk: foreignKey({
      name: 'releases_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// One row per (release, repo). Two GitHub writes, each CLAIMED (compare-and-set on its state)
// BEFORE the call and NEVER retried: the annotated release tag, then the pre-release on it.
//   *_state  'pending' → 'claimed' → 'done' | 'failed'; a tag whose name already exists is
//            'refused' (never moved); a pre-release whose tag did not land is 'skipped'.
// ⚠ UNIQUE (account, repo, release_tag_name) across releases: a second press can never write the
// same tag again — the claim is the row.
export const releaseItems = sqliteTable(
  'release_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    releaseId: integer('release_id').notNull(),
    repoId: integer('repo_id').notNull(),
    /** The version tag released, or (basis 'prs') the release point's name, `#539`. */
    versionTag: text('version_tag').notNull(),
    sha: text('sha').notNull(),
    /** What it was cut on (migration 0212): 'tags' / 'prs'; NULL = before 0212 (tags). */
    basis: text('basis', { enum: ['tags', 'prs'] }),
    releaseTagName: text('release_tag_name').notNull(),
    notesMarkdown: text('notes_markdown').notNull().default(''),
    tagState: text('tag_state', { enum: ['pending', 'claimed', 'done', 'failed', 'refused'] })
      .notNull()
      .default('pending'),
    tagObjectOid: text('tag_object_oid'),
    prereleaseState: text('prerelease_state', {
      enum: ['pending', 'claimed', 'done', 'failed', 'skipped'],
    })
      .notNull()
      .default('pending'),
    githubReleaseId: integer('github_release_id'),
    githubReleaseUrl: text('github_release_url'),
    error: text('error'),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    releaseRepoUx: uniqueIndex('release_items_account_release_repo').on(t.accountId, t.releaseId, t.repoId),
    // ⚠ The tag-name UNIQUE is PARTIAL — only a live row (pending / claimed / done) holds the name, so
    // a failed or refused write does not block a later press. It lives in migration 0197 ONLY
    // (`release_items_account_repo_tag_live`); this is its plain lookup index.
    tagNameIdx: index('release_items_account_repo_tag_idx').on(t.accountId, t.repoId, t.releaseTagName),
    releaseAccountFk: foreignKey({
      name: 'release_items_release_account_fk',
      columns: [t.releaseId, t.accountId],
      foreignColumns: [releases.id, releases.accountId],
    }).onDelete('cascade'),
    repoAccountFk: foreignKey({
      name: 'release_items_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// One row per (release, ticket): the tracker comment on a shipped ticket (a ticket whose repos ALL
// tagged). CLAIMED before the tracker write, NEVER retried.
//   state  'pending' → 'claimed' → 'posted' | 'failed'; 'skipped' when the ticket did not ship
//          whole or the tracker cannot take a comment yet (`error` says which).
export const releaseTicketComments = sqliteTable(
  'release_ticket_comments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    releaseId: integer('release_id').notNull(),
    ticketKey: text('ticket_key').notNull(),
    trackerKind: text('tracker_kind'),
    state: text('state', { enum: ['pending', 'claimed', 'posted', 'failed', 'skipped'] })
      .notNull()
      .default('pending'),
    commentId: text('comment_id'),
    error: text('error'),
    claimedAt: integer('claimed_at', { mode: 'timestamp' }),
    postedAt: integer('posted_at', { mode: 'timestamp' }),
  },
  (t) => ({
    releaseTicketUx: uniqueIndex('release_ticket_comments_account_release_ticket').on(
      t.accountId,
      t.releaseId,
      t.ticketKey,
    ),
    releaseAccountFk: foreignKey({
      name: 'release_ticket_comments_release_account_fk',
      columns: [t.releaseId, t.accountId],
      foreignColumns: [releases.id, releases.accountId],
    }).onDelete('cascade'),
  }),
);

// ---- THE RELEASE SCAN'S ONE HISTORY PASS (migration 0202; docs/RELEASES.md § Implementation → One
// history pass). Four tables, account-scoped, composite FKs, in `accountScopedTables()`, erased
// explicitly (the repo / workspace cascades take them too).
//
// One row per (account, repo): where the walk of the default branch's FIRST-PARENT history stands
// (sync/release-history.ts). The DEEP segment walks back from the first head ever read; a TIP segment
// walks a newer head down to `top_sha` (the newest head whose chain is stored). Cursors are GraphQL
// `history` cursors pinned to the segment's start commit, so an interrupted pass resumes where it
// stopped. `seq` bases order the commits: deep = 0, each tip = the previous `max_base` + SEQ_SPAN.
//   deep_expected_sha  the next first-parent commit the deep walk looks for; NULL = it reached the root.
//   *_estimate         GitHub's `history` totalCount (the deep one `since` the newest release tag's
//                      date when there is one), for the progress bar only.
export const releaseHistoryScans = sqliteTable(
  'release_history_scans',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id').notNull(),
    topSha: text('top_sha').notNull(),
    maxBase: integer('max_base').notNull().default(0),
    deepStartSha: text('deep_start_sha').notNull(),
    deepCursor: text('deep_cursor'),
    deepExpectedSha: text('deep_expected_sha'),
    deepNextIdx: integer('deep_next_idx').notNull().default(0),
    deepEstimate: integer('deep_estimate'),
    tipStartSha: text('tip_start_sha'),
    tipStopSha: text('tip_stop_sha'),
    tipCursor: text('tip_cursor'),
    tipExpectedSha: text('tip_expected_sha'),
    tipNextIdx: integer('tip_next_idx').notNull().default(0),
    tipBase: integer('tip_base'),
    tipEstimate: integer('tip_estimate'),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    repoUx: uniqueIndex('release_history_scans_account_repo').on(t.accountId, t.repoId),
    repoAccountFk: foreignKey({
      name: 'release_history_scans_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// One row per FIRST-PARENT commit of the default branch the history pass walked: its place (`seq`,
// larger = newer) and the PRs merged into the default branch it came from (`pr_numbers`, by number;
// [] = a direct push). Which tag a commit belongs to is DERIVED on read (releases/history-fold.ts), so
// a new or moved tag needs no GitHub call.
export const releaseHistoryCommits = sqliteTable(
  'release_history_commits',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id').notNull(),
    sha: text('sha').notNull(),
    seq: integer('seq').notNull(),
    prNumbers: text('pr_numbers', { mode: 'json' }).$type<number[]>().notNull(),
    committedAt: integer('committed_at', { mode: 'timestamp' }),
  },
  (t) => ({
    shaUx: uniqueIndex('release_history_commits_account_repo_sha').on(t.accountId, t.repoId, t.sha),
    seqIdx: index('release_history_commits_account_repo_seq_idx').on(t.accountId, t.repoId, t.seq),
    repoAccountFk: foreignKey({
      name: 'release_history_commits_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// THE LIGHT RECORD of a PR in a release range: what the history pass read with the commit (no full
// PR sync). Enough for ticket detection (title + head branch, THE detection rule), the bot rule and
// the notes. A PR also stored in `pull_requests` keeps its full row; this one is per (repo, number).
//   is_bot  GitHub typed the author a Bot, or the login is known automation (sync/bot-detection.ts).
export const releaseRangePrs = sqliteTable(
  'release_range_prs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id').notNull(),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    headRefName: text('head_ref_name'),
    authorLogin: text('author_login'),
    isBot: integer('is_bot', { mode: 'boolean' }).notNull().default(false),
    mergedAt: integer('merged_at', { mode: 'timestamp' }),
    mergeSha: text('merge_sha'),
    url: text('url').notNull(),
    seenAt: integer('seen_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    numberUx: uniqueIndex('release_range_prs_account_repo_number').on(t.accountId, t.repoId, t.number),
    repoAccountFk: foreignKey({
      name: 'release_range_prs_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// A ticket's STATUS read in a BATCH (tracker/ticket-status.ts), per (account, workspace, ident) — no PR
// needed (`tracker_tickets` is keyed per PR). The release check reads it beside the PR rows and the
// sprint rows; the freshest successful read wins.
//   state     'ok' | 'not_found' | 'no_access' | 'failed'
//   attempts  failed reads in a row (a transient failure is "checking" until RELEASE_TICKET_FAILS_MAX, then "could not be read").
//   issue_type_name / assignee_name   the ticket's type and assignee from the same read (migration 0203;
//             the Releases ticket detail). NULL = not given, or a row read before 0203.
export const trackerTicketStatus = sqliteTable(
  'tracker_ticket_status',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    provider: text('provider').notNull(),
    apiRoot: text('api_root').notNull(),
    issueKey: text('issue_key').notNull(),
    ident: text('ident').notNull(),
    state: text('state', { enum: ['ok', 'not_found', 'no_access', 'failed'] }).notNull(),
    statusName: text('status_name'),
    statusCategory: text('status_category'),
    title: text('title'),
    url: text('url'),
    issueTypeName: text('issue_type_name'),
    assigneeName: text('assignee_name'),
    attempts: integer('attempts').notNull().default(0),
    fetchedAt: integer('fetched_at', { mode: 'timestamp' }),
    checkedAt: integer('checked_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    identUx: uniqueIndex('tracker_ticket_status_account_ws_ident').on(t.accountId, t.workspaceId, t.ident),
    workspaceAccountFk: foreignKey({
      name: 'tracker_ticket_status_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// RELEASABLE REPOSITORIES (migration 0199; docs/RELEASES.md § Releasable repos; § Automatic candidate). One row
// per (account, workspace, repo) the reader ticked "Released from this workspace" in Settings → Releases:
// ONLY these are folded by the release check, tagged, ranged by the tag sync, and offered as hotfix
// bases. No row = not released from this workspace (the default), ignored entirely. Unticking deletes
// the row. Read through db/release-repos.ts only, intersected with the workspace's CURRENT membership
// (home + External): a row of a repo that left is inert.
//   start_tag_name / start_tag_sha / start_set_by_login / start_set_at   DORMANT since 2026-11-15 (the
//                   reader's "Start from this tag" was removed: the check finds its starting point
//                   itself). Never read or written; kept, never dropped.
export const workspaceReleaseRepos = sqliteTable(
  'workspace_release_repos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    repoId: integer('repo_id').notNull(),
    startTagName: text('start_tag_name'),
    startTagSha: text('start_tag_sha'),
    startSetByLogin: text('start_set_by_login'),
    startSetAt: integer('start_set_at', { mode: 'timestamp' }),
    /** "Release from" (migration 0212): NULL = auto, 'tags', 'prs' (shared `releaseBasisOf`). */
    releaseBasis: text('release_basis', { enum: ['tags', 'prs'] }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    workspaceRepoUx: uniqueIndex('workspace_release_repos_account_ws_repo').on(t.accountId, t.workspaceId, t.repoId),
    repoIdx: index('workspace_release_repos_account_repo_idx').on(t.accountId, t.repoId),
    workspaceAccountFk: foreignKey({
      name: 'workspace_release_repos_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
    repoAccountFk: foreignKey({
      name: 'workspace_release_repos_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// "EXPLAIN WHAT'S BLOCKING" (migration 0217) — DORMANT: the feature was REMOVED 2026-12-04 (This Sprint →
// Releases lost its AI summary). Nothing writes or reads it; kept, never dropped, and still erased. ONE row per
// (account, workspace): the last report a reader's press wrote over the release check, the hash of the
// input it was written from, and what ran. Tenancy via the named composite FK onto
// `workspaces (id, account_id)`. ⚠ Every `onConflictDoUpdate` targets exactly [accountId, workspaceId].
export const releaseBlockerReports = sqliteTable(
  'release_blocker_reports',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    inputHash: text('input_hash').notNull(),
    /** Shared `ReleaseBlockersReport` minus its run facts (those are the columns below). */
    reportJson: text('report_json', { mode: 'json' }).$type<unknown>().notNull(),
    model: text('model'),
    provider: text('provider'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    writtenAt: integer('written_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    accountWsUx: uniqueIndex('release_blocker_reports_account_ws').on(t.accountId, t.workspaceId),
    workspaceAccountFk: foreignKey({
      name: 'release_blocker_reports_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// ⚠ DORMANT since 2026-12-06 (replaced by the team config, `workspaceTeamConfigs`): never read or written,
// still erased. WAS: THE TEAM POLICY (migration 0220). ONE row per (account, repo): the
// `.ensemble/policy.json` read from the repo's DEFAULT BRANCH by the default-branch snapshot. No row =
// GitHub said there is no file (or it was never read). ⚠ The row is DELETED only on a positive
// statement from GitHub that the file is absent; a failed read leaves it as it was. Whether a copy
// APPLIES it is decided on read (shared `orgFeaturesUnlocked`), never stored.
export const repoTeamPolicies = sqliteTable(
  'repo_team_policies',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id').notNull(),
    /** Shared `TeamPolicy` when the file parsed; null when it did not. */
    policyJson: text('policy_json', { mode: 'json' }).$type<unknown>(),
    /** The parser's problems, in words; [] when the file parsed. */
    errorsJson: text('errors_json', { mode: 'json' }).$type<string[]>().notNull(),
    /** The default-branch commit the file was read at. */
    commitOid: text('commit_oid'),
    readAt: integer('read_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    accountRepoUx: uniqueIndex('repo_team_policies_account_repo').on(t.accountId, t.repoId),
    repoAccountFk: foreignKey({
      name: 'repo_team_policies_repo_account_fk',
      columns: [t.repoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// THE TEAM CONFIG (migration 0222; docs/TEAM-CONFIG.md). ONE row per (account, workspace): the GitHub file that
// defines the workspace (its name, repos and settings), loaded by the reader from a link. `appliedHash` is the
// sha256 of the text last APPLIED (its settings written through each setting's own writer); `seen*` is the
// latest read (the periodic check, "Check now"). A seen hash that differs from the applied one is a change
// the reader is asked about; `autoAppliedHash` is the seen version whose switch-OFF changes were applied
// without asking (once per version). Settings are STARTING settings: the reader may change any of them later.
// ⚠ Never a token: the file is read with the reader's own `gh` login.
export const workspaceTeamConfigs = sqliteTable(
  'workspace_team_configs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    /** The link as the reader pasted it. */
    url: text('url').notNull(),
    owner: text('owner').notNull(),
    repo: text('repo').notNull(),
    /** A branch or tag name, or a commit sha (`refKind`). */
    ref: text('ref').notNull(),
    refKind: text('ref_kind').notNull(),
    path: text('path').notNull(),
    appliedHash: text('applied_hash'),
    appliedAt: integer('applied_at', { mode: 'timestamp' }),
    /** The version last applied, as text: a newer version's changes are listed against it. */
    appliedText: text('applied_text'),
    seenHash: text('seen_hash'),
    /** The latest read's text (≤ 64 KB), so a change can be shown without another read. */
    seenText: text('seen_text'),
    /** The latest read's problem in words (no access, gone, not a file); null when it read. */
    checkError: text('check_error'),
    checkedAt: integer('checked_at', { mode: 'timestamp' }),
    /** The ETag of the latest read: the periodic check asks "changed?" for free. */
    etag: text('etag'),
    /** The version whose switch-off changes were applied at once (once per seen version). */
    autoAppliedHash: text('auto_applied_hash'),
  },
  (t) => ({
    accountWsUx: uniqueIndex('workspace_team_configs_account_ws').on(t.accountId, t.workspaceId),
    workspaceAccountFk: foreignKey({
      name: 'workspace_team_configs_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// ⚠ DORMANT since 2026-12-06 (the team config replaced per-repo policies): never read or written, still erased.
// WAS: WHEN REPOSITORIES' TEAM POLICIES DIFFER (migration 0221). ONE row
// per (account, workspace): the repo whose rules the workspace ADDS to the strictest rule from each when the
// repos a piece of work spans clash (it can only tighten). No row = nothing added. Both ids are guarded by named
// composite FKs (the repo id arrives in a request BODY); deleting the repo or the workspace drops the row.
export const workspacePolicyChoices = sqliteTable(
  'workspace_policy_choices',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    clashRepoId: integer('clash_repo_id').notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    accountWsUx: uniqueIndex('workspace_policy_choices_account_ws').on(t.accountId, t.workspaceId),
    workspaceAccountFk: foreignKey({
      name: 'workspace_policy_choices_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
    repoAccountFk: foreignKey({
      name: 'workspace_policy_choices_repo_account_fk',
      columns: [t.clashRepoId, t.accountId],
      foreignColumns: [repos.id, repos.accountId],
    }).onDelete('cascade'),
  }),
);

// "CONFIRMED BY HAND" (migration 0223; docs/DATA-MODEL.md § criterion_confirmations). ONE row per (account,
// workspace, ticket, criterion WORDS): the reader's own statement that they checked an acceptance criterion
// the story check could not judge. NEVER a check result: no computed "met" count, verdict or gate reads it,
// and nothing is written to the tracker or GitHub. Tied to the criterion's FOLDED WORDS (shared
// `criterionConfirmationKey`), never its ref (refs renumber): reworded words stop matching. Withdrawing
// DELETES the row. `ticketReviewId` is provenance only (no FK: a pruned run leaves the statement standing).
export const criterionConfirmations = sqliteTable(
  'criterion_confirmations',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: integer('workspace_id').notNull(),
    ticketIdent: text('ticket_ident').notNull(),
    criterionKey: text('criterion_key').notNull(),
    /** The criterion's ref and words when confirmed (display only). */
    ref: text('ref').notNull(),
    criterionText: text('criterion_text').notNull(),
    /** The local account's GitHub login at the time. */
    login: text('login'),
    ticketReviewId: integer('ticket_review_id'),
    confirmedAt: integer('confirmed_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => ({
    accountWsTicketKeyUx: uniqueIndex('criterion_confirmations_account_ws_ticket_key').on(t.accountId, t.workspaceId, t.ticketIdent, t.criterionKey),
    workspaceAccountFk: foreignKey({
      name: 'criterion_confirmations_workspace_account_fk',
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [workspaces.id, workspaces.accountId],
    }).onDelete('cascade'),
  }),
);

// ticket_work_summaries — THE STORY'S WORK SUMMARY (migration 0225; docs/DATA-MODEL.md
// § ticket_work_summaries). One short paragraph (≤ 3 sentences, plain English, no repo or PR named)
// saying what a story delivers. ONE row per (account, ticket ident): written by
// review/work-summary/manager.ts the first time an agent looks at the story's CURRENT text (ticket
// review, the sprint brief pass, the docs check, the story chat); read by `GET /api/ticket-story`
// only while `text_hash` equals today's hash of the stored text (db/work-summaries.ts).
// ⚠ Every `onConflictDoUpdate` on this table targets exactly [accountId, ident].
export const ticketWorkSummaries = sqliteTable(
  'ticket_work_summaries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    ident: text('ident').notNull(),
    textHash: text('text_hash').notNull(),
    summary: text('summary').notNull(),
    // Which provider answered; `model` is the model that RAN.
    provider: text('provider'),
    model: text('model').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    accountIdentUx: uniqueIndex('ticket_work_summaries_account_ident').on(t.accountId, t.ident),
  }),
);
