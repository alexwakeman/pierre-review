import { and, eq } from 'drizzle-orm';
import { codexHome } from '../ai/codex/home.js';
import { eraseCodexHistory } from '../ai/codex/rollouts.js';
import { removeAccountDocs } from '../reference-docs/library.js';
import { db, runTransaction, schema } from './client.js';
import { deleteRepo } from './queries.js';
import { readEnv } from '../env-name.js';

// ---------------------------------------------------------------------------
// Right to erasure (UK/EU GDPR Art. 17, CCPA "right to delete").
//
// A privacy policy that promises deletion and a codebase with no delete path is worse than
// having neither — so this is the machinery behind that promise, not a soft "deactivate".
// It removes the account row, its sealed GitHub token, every repository it added, every PR
// subtree under those repositories, and every account-keyed row in between.
//
// Two design rules:
//
//  1. REUSE deleteRepo per repository rather than hand-rolling a second cascade. Almost none
//     of the core schema declares `ON DELETE CASCADE` (the workspace tables and
//     auto_merge_requests are the exceptions), so the FK-safe delete order is intricate and has
//     already been got wrong twice (ci_status_events was missing from both delete paths at one
//     point, which 500'd repo deletion). One implementation, one place to fix. Where a cascade
//     DOES exist, this file still deletes explicitly and child-first: SQLite enforces FKs only
//     under `foreign_keys=ON` while Postgres enforces them immediately, and an erasure promise
//     must not depend on which dialect is running.
//
//  2. Enumerate the account-level tables EXPLICITLY and keep this list next to the schema in
//     review. A table added later that carries `accountId` and is not listed here becomes a
//     silent erasure leak — data that survives a deletion the user was told was complete.
//     `eraseAccountData` is covered by a test that asserts every accountId-bearing table is
//     empty afterwards, so the omission fails CI rather than shipping.
//
// The `users` and `commitFiles` tables are deliberately NOT touched: they are global,
// deduplicated across tenants (a GitHub login is the same person for everyone, an immutable
// commit's file list is the same list), so deleting rows there would corrupt other accounts'
// data. `users` holds only what GitHub publishes on a public profile — login, display name,
// avatar — and never anything the erasing user contributed.
// ---------------------------------------------------------------------------

const {
  accounts,
  repos,
  aiUsage,
  workspaces,
  workspaceRepos,
  workspaceExternalRepos,
  workspaceReviewers,
  benchmarkContributions,
  searchIndex,
  autoMergeRequests,
  autoMergePolicySkips,
  dependencyAutomationActions,
  limnActions,
  branchCommits,
  trunkCiStatusEvents,
  mlCommentLabels,
  prMentions,
  pendingMutedRepos,
  myTurnDismissals,
  repoFileCoupling,
  repoRelations,
  sandboxAllowedHosts,
  sandboxWorkspaceSettings,
} = schema;

/**
 * A plugin-owned erasure hook, mirroring `registerRetentionHandler`. `@pierre/pro` owns its
 * own tables (repo_digests, pro_settings, …) and core cannot name
 * them across the open-core boundary — so the plugin registers a handler here and core calls
 * it as part of the same erasure. Empty in OSS, where those tables do not exist.
 */
export type AccountErasureHandler = (args: {
  accountId: number;
}) => Promise<void> | void;
const erasureHandlers: AccountErasureHandler[] = [];
export function registerAccountErasureHandler(h: AccountErasureHandler): void {
  erasureHandlers.push(h);
}

export interface EraseResult {
  reposDeleted: number;
}

/**
 * Irreversibly delete everything belonging to one account. Returns how many repositories
 * were removed. Safe to call for an id that no longer exists (returns 0).
 */
export async function eraseAccountData(accountId: number): Promise<EraseResult> {
  // 1. Per-repository subtrees first, via the single canonical cascade. Sequential rather
  //    than parallel: each call opens its own transaction, and on SQLite a second concurrent
  //    write transaction would contend on the database lock.
  const repoRows = await db
    .select({ id: repos.id })
    .from(repos)
    .where(eq(repos.accountId, accountId))
    .execute();
  let reposDeleted = 0;
  for (const r of repoRows) {
    if (await deleteRepo(r.id, accountId)) reposDeleted += 1;
  }

  // 2. Plugin-owned tables, BEFORE the account row disappears — a handler may want to read
  //    the account while resolving its own rows. A plugin failure must not abort the core
  //    erasure: the user asked to be deleted, and leaving them half-deleted because an
  //    optional plugin threw is the worse outcome. Logged by the caller.
  for (const handler of erasureHandlers) {
    await handler({ accountId });
  }

  // 3. Account-level core tables, then the account itself. One transaction so an account can
  //    never be left present-but-stripped (or absent-but-referenced) if this fails midway.
  await runTransaction(async (tx) => {
    // Workspaces and everything keyed to one, CHILD BEFORE PARENT. All three tables carry
    // `accountId`, so each delete is a single indexed predicate and none of them depends on
    // another's result set — but the ORDER still matters and is not belt-and-braces alone:
    //
    //   workspace_reviewers ─┐
    //                        ├─ composite FK (workspace_id, account_id) → workspaces(id, account_id)
    //   workspace_repos ─────┘   ON DELETE CASCADE
    //
    // Postgres checks FKs immediately, so deleting `workspaces` first would rely entirely on the
    // cascade firing; SQLite only enforces them at all with `foreign_keys=ON`. Deleting the
    // children explicitly, first, makes the erasure independent of both — the cascades then find
    // nothing to do, which is exactly the property the checklist below asserts.
    //
    // `workspace_reviewers` is the one that must never be left to a cascade: it holds the manual
    // judgements, the human-set vendor names and `monthly_cents` — a price the user typed — so a
    // row surviving here survives an erasure the user was told was complete.
    await tx
      .delete(workspaceReviewers)
      .where(eq(workspaceReviewers.accountId, accountId))
      .execute();
    // Membership rows for surviving repos are already gone with their repos (the repo half of
    // the composite FK cascades), but a workspace whose repos were all deleted, and any row the
    // repo loop above could not reach, still carries this account's id.
    await tx.delete(workspaceRepos).where(eq(workspaceRepos.accountId, accountId)).execute();
    // The EXTRA External memberships (migration 0191) — same shape, same reason.
    await tx.delete(workspaceExternalRepos).where(eq(workspaceExternalRepos.accountId, accountId)).execute();
    // RELEASES (migration 0195): child before parent (both children's composite FKs point at
    // `releases`, which points at `workspaces`), then the synced tags and their ranges. The repo and
    // workspace cascades normally take them; explicit so the guarantee depends on neither.
    await tx.delete(schema.releaseTicketComments).where(eq(schema.releaseTicketComments.accountId, accountId)).execute();
    await tx.delete(schema.releaseItems).where(eq(schema.releaseItems.accountId, accountId)).execute();
    await tx.delete(schema.releases).where(eq(schema.releases.accountId, accountId)).execute();
    await tx.delete(schema.repoTagRanges).where(eq(schema.repoTagRanges.accountId, accountId)).execute();
    await tx.delete(schema.repoTags).where(eq(schema.repoTags.accountId, accountId)).execute();
    // The one history pass (migration 0202): its walk, commits, light PR records and batched ticket statuses.
    await tx.delete(schema.releaseHistoryCommits).where(eq(schema.releaseHistoryCommits.accountId, accountId)).execute();
    await tx.delete(schema.releaseHistoryScans).where(eq(schema.releaseHistoryScans.accountId, accountId)).execute();
    await tx.delete(schema.releaseRangePrs).where(eq(schema.releaseRangePrs.accountId, accountId)).execute();
    await tx.delete(schema.trackerTicketStatus).where(eq(schema.trackerTicketStatus.accountId, accountId)).execute();
    // Releasable repositories (migration 0199).
    await tx.delete(schema.workspaceReleaseRepos).where(eq(schema.workspaceReleaseRepos.accountId, accountId)).execute();
    // The workspace's choice when team policies differ (migration 0221).
    await tx.delete(schema.workspacePolicyChoices).where(eq(schema.workspacePolicyChoices.accountId, accountId)).execute();
    // The workspaces' team configs (migration 0222).
    await tx.delete(schema.workspaceTeamConfigs).where(eq(schema.workspaceTeamConfigs.accountId, accountId)).execute();
    // "Confirmed by hand" on acceptance criteria (migration 0223).
    await tx.delete(schema.criterionConfirmations).where(eq(schema.criterionConfirmations.accountId, accountId)).execute();
    // The stories' work summaries (migration 0225).
    await tx.delete(schema.ticketWorkSummaries).where(eq(schema.ticketWorkSummaries.accountId, accountId)).execute();
    // Team policies read from each repo (migration 0220).
    await tx.delete(schema.repoTeamPolicies).where(eq(schema.repoTeamPolicies.accountId, accountId)).execute();
    // "Explain what's blocking" reports (migration 0217; DORMANT since the feature was removed 2026-12-04).
    await tx.delete(schema.releaseBlockerReports).where(eq(schema.releaseBlockerReports.accountId, accountId)).execute();
    // Story chats (migration 0192): turns first (their FK names the chat), then the chats.
    await tx.delete(schema.storyChatTurns).where(eq(schema.storyChatTurns.accountId, accountId)).execute();
    await tx.delete(schema.storyChats).where(eq(schema.storyChats.accountId, accountId)).execute();
    // The REPO half of the Pending mute (migration 0058 / pg 0045). Deleted BEFORE `workspaces`
    // only for tidiness — it has no FK to a workspace at all (a repo belongs to exactly one
    // workspace already, so copying that fact onto the mute row would give the account two
    // answers to it). Its composite FK to `repos` cascades and the repo loop above has normally
    // taken it; explicit for the same reason as every other entry here — the guarantee must not
    // depend on which dialect enforces FKs, nor on the repo loop having succeeded. The row is a
    // preference the user expressed by hand.
    await tx
      .delete(pendingMutedRepos)
      .where(eq(pendingMutedRepos.accountId, accountId))
      .execute();
    // Related repos (migration 0131). Every composite FK cascades; explicit for the same
    // dialect-agnostic reason, and BEFORE `workspaces`.
    await tx.delete(repoRelations).where(eq(repoRelations.accountId, accountId)).execute();
    // Sandbox "Always allow" hosts (migration 0173). The workspace FK cascades; explicit, BEFORE
    // `workspaces`, for the same dialect-agnostic reason — each row is a host the user typed or allowed.
    await tx.delete(sandboxAllowedHosts).where(eq(sandboxAllowedHosts.accountId, accountId)).execute();
    // Sandbox workspace settings (migration 0174): a local folder path and memory choices the user
    // saved. The workspace FK cascades; explicit, BEFORE `workspaces`, for the same reason.
    await tx.delete(sandboxWorkspaceSettings).where(eq(sandboxWorkspaceSettings.accountId, accountId)).execute();
    // My Turn dismissals (migration 0069 / pg 0056). Both composite FKs cascade and the repo loop
    // has normally taken every row; explicit for the same dialect-agnostic reason.
    await tx
      .delete(myTurnDismissals)
      .where(eq(myTurnDismissals.accountId, accountId))
      .execute();
    await tx.delete(workspaces).where(eq(workspaces.accountId, accountId)).execute();

    // Claude Review chat messages (migration 0073 / pg 0060). The repo loop has normally taken them
    // with their runs; explicit because each row is text this user typed or paid to have written.
    await tx
      .delete(schema.claudeReviewChatMessages)
      .where(eq(schema.claudeReviewChatMessages.accountId, accountId))
      .execute();
    // Ticket reviews (migration 0080 / pg 0067), children first. The repo loop has normally taken
    // the member rows (and with them every run that only those repos' PRs held); a run with a PR in
    // a repo the loop could not reach, or one refused before it had members, is still here.
    await tx
      .delete(schema.ticketReviewItems)
      .where(eq(schema.ticketReviewItems.accountId, accountId))
      .execute();
    await tx
      .delete(schema.ticketReviewMembers)
      .where(eq(schema.ticketReviewMembers.accountId, accountId))
      .execute();
    await tx
      .delete(schema.ticketReviews)
      .where(eq(schema.ticketReviews.accountId, accountId))
      .execute();
    // Ticket review contribution cards (migration 0086 / pg 0073): model text describing the user's
    // PRs. The repo loop has normally taken them with their PRs; explicit, like every agentic table.
    await tx
      .delete(schema.ticketReviewPrCards)
      .where(eq(schema.ticketReviewPrCards.accountId, accountId))
      .execute();
    // CI reviews (migration 0082 / pg 0069), items first. The repo loop has normally taken them with
    // their PRs; explicit, like every agentic table.
    await tx
      .delete(schema.ciReviewItems)
      .where(eq(schema.ciReviewItems.accountId, accountId))
      .execute();
    await tx.delete(schema.ciReviews).where(eq(schema.ciReviews.accountId, accountId)).execute();
    // Check threads runs (migration 0122 / pg 0109) — the stored thread judgements. Cascades from
    // the PR; explicit, like every agentic table.
    await tx
      .delete(schema.claudeThreadChecks)
      .where(eq(schema.claudeThreadChecks.accountId, accountId))
      .execute();
    // Still-open claim records (migration 0170). Cascades from the PR; explicit, like every agentic table.
    await tx
      .delete(schema.claudeStillOpenPosts)
      .where(eq(schema.claudeStillOpenPosts.accountId, accountId))
      .execute();
    // AI Fix runs (patches of the user's code + the prompts they were built from). Core since
    // migration 0074 / pg 0061 — the plugin's erasure hook used to own them.
    // AI Fix's own review loop (migration 0207): findings first (they point at the runs), then the rest.
    await tx.delete(schema.aiFixLoopFindings).where(eq(schema.aiFixLoopFindings.accountId, accountId)).execute();
    await tx.delete(schema.aiFixLoopReviews).where(eq(schema.aiFixLoopReviews.accountId, accountId)).execute();
    await tx.delete(schema.aiFixLoopStoryChecks).where(eq(schema.aiFixLoopStoryChecks.accountId, accountId)).execute();
    await tx.delete(schema.aiFixLoopAcResponses).where(eq(schema.aiFixLoopAcResponses.accountId, accountId)).execute();
    await tx.delete(schema.aiFixes).where(eq(schema.aiFixes.accountId, accountId)).execute();
    // Local branch reviews (migration 0209): findings first (they point at the runs).
    await tx.delete(schema.localReviewFindings).where(eq(schema.localReviewFindings.accountId, accountId)).execute();
    await tx.delete(schema.localReviews).where(eq(schema.localReviews.accountId, accountId)).execute();
    // THE ISSUE TRACKER (core since migration 0088 / pg 0075 — the plugin's erasure hook used to own
    // these): the stored tickets (story text from the customer's tracker), the acceptance-criteria
    // field choices, and the workspace tracker rows — which hold the customer's internal tracker
    // hostname AND the sealed API token. No FKs on the first two, so the explicit deletes are the
    // whole guarantee; workspace_trackers cascades from workspaces too, and is explicit anyway.
    await tx.delete(schema.trackerTickets).where(eq(schema.trackerTickets.accountId, accountId)).execute();
    // The tickets' comments (migration 0141): people's words from the tracker. No FKs.
    await tx
      .delete(schema.trackerTicketComments)
      .where(eq(schema.trackerTicketComments.accountId, accountId))
      .execute();
    await tx.delete(schema.jiraAcFields).where(eq(schema.jiraAcFields.accountId, accountId)).execute();
    // Where each issue type's open points are read (migration 0171). No FKs.
    await tx.delete(schema.trackerOpenPointsFields).where(eq(schema.trackerOpenPointsFields.accountId, accountId)).execute();
    await tx.delete(schema.workspaceTrackers).where(eq(schema.workspaceTrackers.accountId, accountId)).execute();
    // SonarCloud (migration 0114 / pg 0101): the workspace rows hold the SEALED token; the snapshots
    // hold third-party analysis of the account's code. No FK on the snapshots, so this is the whole
    // guarantee; workspace_sonar cascades from workspaces too, and is explicit anyway.
    await tx.delete(schema.sonarSnapshots).where(eq(schema.sonarSnapshots.accountId, accountId)).execute();
    // The team-claim ledger (migration 0138): GitHub logins and heads. No FK, so this is the whole guarantee.
    await tx.delete(schema.teamClaimLines).where(eq(schema.teamClaimLines.accountId, accountId)).execute();
    // The teammate lines the AI Review tab names (migration 0159): GitHub logins. No FK.
    await tx.delete(schema.teamClaimSeen).where(eq(schema.teamClaimSeen.accountId, accountId)).execute();
    // The skipped lines (migration 0166): heads and providers. No FK.
    await tx.delete(schema.teamClaimSkipLines).where(eq(schema.teamClaimSkipLines.accountId, accountId)).execute();
    // The `limn/deps` ledger (migration 0193): GitHub logins and heads. No FK.
    await tx.delete(schema.depsClaimLines).where(eq(schema.depsClaimLines.accountId, accountId)).execute();
    // The story-build claim ledger (migration 0194): GitHub logins, heads and ticket keys. No FK.
    await tx.delete(schema.storyBuildClaimLines).where(eq(schema.storyBuildClaimLines.accountId, accountId)).execute();
    // The worktree ledger (migration 0146): which PR / ticket a checkout on disk was for. No FK. The
    // directories themselves become unledgered orphans the worktree sweep collects by age.
    await tx.delete(schema.worktreeLedger).where(eq(schema.worktreeLedger.accountId, accountId)).execute();
    await tx.delete(schema.workspaceSonar).where(eq(schema.workspaceSonar.accountId, accountId)).execute();
    // Figma (migration 0213): the workspace rows hold the SEALED token. Cascades from workspaces too; explicit anyway.
    await tx.delete(schema.workspaceFigma).where(eq(schema.workspaceFigma.accountId, accountId)).execute();
    // Sequence diagrams (migration 0115 / pg 0102): no FKs, so this is the whole guarantee (story rows
    // carry no pr_id and are reached ONLY here).
    await tx.delete(schema.sequenceDiagrams).where(eq(schema.sequenceDiagrams.accountId, accountId)).execute();
    // Reference docs (migration 0116 / pg 0103): the library's rows and the docs chat (questions a
    // person typed, answers they paid for). Both cascade from workspaces too, and are explicit anyway.
    // The FILES (the markdown tree and the stored uploads) are removed after the transaction below.
    await tx.delete(schema.referenceDocChatMessages).where(eq(schema.referenceDocChatMessages.accountId, accountId)).execute();
    // Wiki sources (migration 0140): the page rows (before their documents — composite FK) and the
    // sealed wiki credential. Both cascade too, and are explicit anyway.
    await tx.delete(schema.referenceDocWikiPages).where(eq(schema.referenceDocWikiPages.accountId, accountId)).execute();
    // Full-text passages (migration 0152): derived from the files, before their documents (composite FK).
    // The FTS5 index follows by trigger. They cascade too, and are explicit anyway.
    await tx.delete(schema.referenceDocChunks).where(eq(schema.referenceDocChunks.accountId, accountId)).execute();
    await tx.delete(schema.workspaceWikiCredentials).where(eq(schema.workspaceWikiCredentials.accountId, accountId)).execute();
    // Figure descriptions (migration 0143): the account's image-description cache.
    await tx.delete(schema.referenceDocFigureDescriptions).where(eq(schema.referenceDocFigureDescriptions.accountId, accountId)).execute();
    // Docs offers (migration 0155): cascade from workspaces and repos too, and are explicit anyway.
    await tx.delete(schema.referenceDocRepoOffers).where(eq(schema.referenceDocRepoOffers.accountId, accountId)).execute();
    await tx.delete(schema.referenceDocs).where(eq(schema.referenceDocs.accountId, accountId)).execute();
    // Story docs checks (migration 0121 / pg 0108): cascade from workspaces too, and are explicit anyway.
    await tx.delete(schema.storyDocsAlignments).where(eq(schema.storyDocsAlignments.accountId, accountId)).execute();
    // "Implement story" sessions (migration 0149): the reader's plans, chat, docs decisions and the
    // patches built from them. Both cascade (workspaces / repos / the session), and are explicit anyway —
    // repositories first, then their sessions (composite FK). The worktrees on disk are ledgered and
    // collected by the worktree sweep.
    // Plan first (0179): the planned PRs, then the plan revisions, before the repository rows and builds.
    // The review loop (0186): its pushes, the agent's criterion answers, the story checks, the findings,
    // then the review runs (findings point at reviews), all before the builds.
    await tx.delete(schema.storyBuildLoopPushes).where(eq(schema.storyBuildLoopPushes.accountId, accountId)).execute();
    await tx.delete(schema.storyBuildAcResponses).where(eq(schema.storyBuildAcResponses.accountId, accountId)).execute();
    await tx.delete(schema.storyBuildStoryChecks).where(eq(schema.storyBuildStoryChecks.accountId, accountId)).execute();
    await tx.delete(schema.storyBuildReviewFindings).where(eq(schema.storyBuildReviewFindings.accountId, accountId)).execute();
    await tx.delete(schema.storyBuildReviews).where(eq(schema.storyBuildReviews.accountId, accountId)).execute();
    // The build report's screenshots (migration 0214): cascade from story_builds too; explicit anyway.
    await tx.delete(schema.storyBuildShots).where(eq(schema.storyBuildShots.accountId, accountId)).execute();
    await tx.delete(schema.storyBuildPrs).where(eq(schema.storyBuildPrs.accountId, accountId)).execute();
    await tx.delete(schema.storyBuildPlans).where(eq(schema.storyBuildPlans.accountId, accountId)).execute();
    await tx.delete(schema.storyBuildRepos).where(eq(schema.storyBuildRepos.accountId, accountId)).execute();
    await tx.delete(schema.storyBuilds).where(eq(schema.storyBuilds.accountId, accountId)).execute();
    // Workspace settings history (migration 0096 / pg 0083) — cascades from workspaces too, and is
    // explicit anyway.
    await tx
      .delete(schema.workspaceSettingEvents)
      .where(eq(schema.workspaceSettingEvents.accountId, accountId))
      .execute();
    // The story report (migration 0097 / pg 0084; DORMANT since 2026-10-18) — model prose about the
    // account's own tickets.
    // Cascades from workspaces too, and is explicit anyway.
    await tx.delete(schema.storyReports).where(eq(schema.storyReports.accountId, accountId)).execute();
    // Story labels (migration 0099 / pg 0086) — model answers about the account's tickets.
    await tx.delete(schema.storyLabels).where(eq(schema.storyLabels.accountId, accountId)).execute();
    // Activity → This Sprint (migration 0100 / pg 0087): the sprint list and its ticket text (from the
    // customer's tracker), the accepted candidate repos, the assessments (model prose about the
    // tickets and code paths) and the sprint graph's briefs (model prose about the tickets, migration
    // 0107 / pg 0094). All cascade from workspaces too, and are explicit anyway. Order is free.
    await tx.delete(schema.sprintBriefs).where(eq(schema.sprintBriefs.accountId, accountId)).execute();
    await tx.delete(schema.sprintThemes).where(eq(schema.sprintThemes.accountId, accountId)).execute();
    // The "needs code" judgements (migration 0132) — model answers about the tickets.
    await tx.delete(schema.sprintCodeJudgements).where(eq(schema.sprintCodeJudgements.accountId, accountId)).execute();
    await tx.delete(schema.sprintStory).where(eq(schema.sprintStory.accountId, accountId)).execute();
    // The sprint builder's critical paths (migration 0120 / pg 0107) — model prose about the tickets.
    await tx.delete(schema.sprintPaths).where(eq(schema.sprintPaths.accountId, accountId)).execute();
    await tx.delete(schema.sprintViewSnapshots).where(eq(schema.sprintViewSnapshots.accountId, accountId)).execute();
    await tx.delete(schema.sprintAssessments).where(eq(schema.sprintAssessments.accountId, accountId)).execute();
    await tx.delete(schema.sprintTicketRepos).where(eq(schema.sprintTicketRepos.accountId, accountId)).execute();
    await tx.delete(schema.sprintRefTickets).where(eq(schema.sprintRefTickets.accountId, accountId)).execute();
    await tx.delete(schema.sprintTickets).where(eq(schema.sprintTickets.accountId, accountId)).execute();
    await tx.delete(schema.sprintReads).where(eq(schema.sprintReads.accountId, accountId)).execute();
    // The AI spend ledger (token/credit counts — no prompt text).
    await tx.delete(aiUsage).where(eq(aiUsage.accountId, accountId)).execute();
    // Any aggregate rows contributed to the cross-org benchmark. Consent was the basis for
    // these, so withdrawal-by-deletion must remove them too.
    await tx
      .delete(benchmarkContributions)
      .where(eq(benchmarkContributions.accountId, accountId))
      .execute();
    // Full-text search rows are keyed by (accountId, …) and are copies of comment/PR text.
    await tx.delete(searchIndex).where(eq(searchIndex.accountId, accountId)).execute();
    // ML severity/category labels. Their FKs cascade from repos/pull_requests, so the repo loop
    // above has normally taken them already — explicit for the same reason as every other entry
    // here: the guarantee must not depend on which dialect enforces FKs, or on the repo loop
    // having succeeded. Each row is a machine judgement ABOUT this account's bot comments.
    await tx
      .delete(mlCommentLabels)
      .where(eq(mlCommentLabels.accountId, accountId))
      .execute();
    // "@you" mention rows (migration 0056 / pg 0043). Same reasoning as the labels above — the
    // repo loop and the cascading repo/PR FKs normally take them, and this makes the guarantee
    // independent of both. Each row records that a named person typed THIS user's login on a
    // specific PR, which is exactly the kind of trace an erasure promise covers.
    await tx.delete(prMentions).where(eq(prMentions.accountId, accountId)).execute();
    // Standing auto-merge intents. Their FKs cascade from pull_requests, so deleteRepo above
    // has already taken most of them — but a row is only as safe as the repo loop that ran,
    // and an intent naming a PR id is a record of what this user was about to ship. Explicit.
    await tx
      .delete(autoMergeRequests)
      .where(eq(autoMergeRequests.accountId, accountId))
      .execute();
    // Dependency auto-merge skips (migration 0093 / pg 0080) — same reasoning.
    await tx
      .delete(autoMergePolicySkips)
      .where(eq(autoMergePolicySkips.accountId, accountId))
      .execute();
    // Dependency automation's claimed actions (migration 0146) — same reasoning.
    await tx
      .delete(dependencyAutomationActions)
      .where(eq(dependencyAutomationActions.accountId, accountId))
      .execute();
    // The Limn provenance ledger (migration 0180) — same reasoning.
    await tx.delete(limnActions).where(eq(limnActions.accountId, accountId)).execute();
    // Default-branch commit snapshots (author names, commit subjects) — same reasoning: the
    // repo cascade normally clears them, this makes the guarantee independent of it.
    await tx.delete(branchCommits).where(eq(branchCommits.accountId, accountId)).execute();
    // The trunk CI transition log (migration 0052 / pg 0039). Same reasoning again: the repo
    // loop and the cascade normally clear it, and this makes the guarantee independent of both.
    // Unlike `ci_status_events` it is NOT anchored to a PR, so the time-based retention sweep
    // can never reach it either — the only bounds are its own per-repo trim and this delete.
    await tx
      .delete(trunkCiStatusEvents)
      .where(eq(trunkCiStatusEvents.accountId, accountId))
      .execute();

    // Finally the account: identity + the AES-256-GCM sealed GitHub token.
    await tx.delete(accounts).where(eq(accounts.id, accountId)).execute();
  });

  // 4. The reference library ON DISK (`<docsDir>/<accountId>/`): the markdown tree and the original
  //    uploads. After the rows, so a failure here leaves files the boot janitor removes — never rows
  //    pointing at deleted files.
  removeAccountDocs(accountId);

  // 5. Codex's session files ("rollouts": prompts, pull-request text, diffs) AND its own sqlite state
  //    (a second copy of every thread: state_/thread_history_/logs_/memories_ .sqlite + -wal/-shm) in
  //    Limn's OWN Codex home (ai/codex/rollouts.ts `eraseCodexHistory`). Limn runs locally, so that
  //    home serves this one account; the sign-in, config.toml and installation_id stay (the machine's;
  //    `limn ai logout codex` removes the sign-in).
  //    ⚠ A test run never touches the REAL home: under vitest only an explicit LIMN_DATA_DIR is erased.
  const underTest = process.env.VITEST === 'true' && !readEnv(process.env, 'DATA_DIR');
  if (!underTest) eraseCodexHistory(codexHome());

  return { reposDeleted };
}

/**
 * Every core table that carries an `accountId`, with its column — the checklist
 * `eraseAccountData` is tested against. Exported so the test iterates THIS list rather than a
 * copy of it, which is what makes "a new accountId table was added and not erased" a test
 * failure instead of a silent leak.
 */
export function accountScopedTables(): {
  name: string;
  count: (accountId: number) => Promise<number>;
}[] {
  const { pullRequests, events, claudeReviews } = schema;
  const rows = [
    { name: 'accounts', col: accounts.id, table: accounts },
    { name: 'repos', col: repos.accountId, table: repos },
    { name: 'pullRequests', col: pullRequests.accountId, table: pullRequests },
    { name: 'events', col: events.accountId, table: events },
    { name: 'claudeReviews', col: claudeReviews.accountId, table: claudeReviews },
    // Claude Review chat messages (migration 0073 / pg 0060) — the questions a person typed and the
    // answers they paid for. deleteRepo takes them with their runs; erased explicitly below too.
    {
      name: 'claudeReviewChatMessages',
      col: schema.claudeReviewChatMessages.accountId,
      table: schema.claudeReviewChatMessages,
    },
    // Ticket reviews (migration 0080 / pg 0067) — the runs, the PR sets they judged and the items
    // a person may post. Each carries its own accountId; all three are erased explicitly above.
    { name: 'ticketReviews', col: schema.ticketReviews.accountId, table: schema.ticketReviews },
    {
      name: 'ticketReviewMembers',
      col: schema.ticketReviewMembers.accountId,
      table: schema.ticketReviewMembers,
    },
    {
      name: 'ticketReviewItems',
      col: schema.ticketReviewItems.accountId,
      table: schema.ticketReviewItems,
    },
    // Contribution cards (migration 0086 / pg 0073) — one per (PR, head); erased explicitly above.
    {
      name: 'ticketReviewPrCards',
      col: schema.ticketReviewPrCards.accountId,
      table: schema.ticketReviewPrCards,
    },
    // CI reviews (migration 0082 / pg 0069) — the runs and their per-check items. Both carry their
    // own accountId; both are erased explicitly above.
    { name: 'ciReviews', col: schema.ciReviews.accountId, table: schema.ciReviews },
    { name: 'ciReviewItems', col: schema.ciReviewItems.accountId, table: schema.ciReviewItems },
    // Check threads runs (migration 0122 / pg 0109); erased explicitly above.
    { name: 'claudeThreadChecks', col: schema.claudeThreadChecks.accountId, table: schema.claudeThreadChecks },
    // Still-open claim records (migration 0170); erased explicitly above.
    { name: 'claudeStillOpenPosts', col: schema.claudeStillOpenPosts.accountId, table: schema.claudeStillOpenPosts },
    { name: 'aiUsage', col: aiUsage.accountId, table: aiUsage },
    // Adopted from the plugin (migration 0074 / pg 0061) with AI Fix's fixer. No FKs, so nothing
    // cascades: the explicit delete above is the whole guarantee. (`reviewLearnings`, review
    // memory's table, sat here until migration 0075 / pg 0062 DROPPED it.)
    { name: 'aiFixes', col: schema.aiFixes.accountId, table: schema.aiFixes },
    // AI Fix's own review loop (migration 0207), erased explicitly above.
    { name: 'aiFixLoopReviews', col: schema.aiFixLoopReviews.accountId, table: schema.aiFixLoopReviews },
    { name: 'aiFixLoopFindings', col: schema.aiFixLoopFindings.accountId, table: schema.aiFixLoopFindings },
    { name: 'aiFixLoopStoryChecks', col: schema.aiFixLoopStoryChecks.accountId, table: schema.aiFixLoopStoryChecks },
    { name: 'aiFixLoopAcResponses', col: schema.aiFixLoopAcResponses.accountId, table: schema.aiFixLoopAcResponses },
    // Local branch reviews (migration 0209), erased explicitly above.
    { name: 'localReviews', col: schema.localReviews.accountId, table: schema.localReviews },
    { name: 'localReviewFindings', col: schema.localReviewFindings.accountId, table: schema.localReviewFindings },
    // The issue tracker (migration 0088 / pg 0075). All three carry their own accountId and are
    // erased explicitly above; `workspaceTrackers` holds a credential.
    { name: 'trackerTickets', col: schema.trackerTickets.accountId, table: schema.trackerTickets },
    // Ticket comments (migration 0141), erased explicitly above.
    { name: 'trackerTicketComments', col: schema.trackerTicketComments.accountId, table: schema.trackerTicketComments },
    { name: 'jiraAcFields', col: schema.jiraAcFields.accountId, table: schema.jiraAcFields },
    // The open-points field per issue type (migration 0171), erased explicitly above.
    { name: 'trackerOpenPointsFields', col: schema.trackerOpenPointsFields.accountId, table: schema.trackerOpenPointsFields },
    { name: 'workspaceTrackers', col: schema.workspaceTrackers.accountId, table: schema.workspaceTrackers },
    // SonarCloud (migration 0114 / pg 0101), erased explicitly above; `workspaceSonar` holds a credential.
    { name: 'sonarSnapshots', col: schema.sonarSnapshots.accountId, table: schema.sonarSnapshots },
    // The team-claim ledger (migration 0138), erased explicitly above.
    { name: 'teamClaimLines', col: schema.teamClaimLines.accountId, table: schema.teamClaimLines },
    // The teammate lines (migration 0159), erased explicitly above.
    { name: 'teamClaimSeen', col: schema.teamClaimSeen.accountId, table: schema.teamClaimSeen },
    // The skipped lines (migration 0166), erased explicitly above.
    { name: 'teamClaimSkipLines', col: schema.teamClaimSkipLines.accountId, table: schema.teamClaimSkipLines },
    // The `limn/deps` ledger (migration 0193), erased explicitly above.
    { name: 'depsClaimLines', col: schema.depsClaimLines.accountId, table: schema.depsClaimLines },
    // The story-build claim ledger (migration 0194), erased explicitly above.
    { name: 'storyBuildClaimLines', col: schema.storyBuildClaimLines.accountId, table: schema.storyBuildClaimLines },
    // The worktree ledger (migration 0146), erased explicitly above.
    { name: 'worktreeLedger', col: schema.worktreeLedger.accountId, table: schema.worktreeLedger },
    { name: 'workspaceSonar', col: schema.workspaceSonar.accountId, table: schema.workspaceSonar },
    // Figma (migration 0213), erased explicitly above; it holds a credential.
    { name: 'workspaceFigma', col: schema.workspaceFigma.accountId, table: schema.workspaceFigma },
    // The build report's screenshots (migration 0214), erased explicitly above.
    { name: 'storyBuildShots', col: schema.storyBuildShots.accountId, table: schema.storyBuildShots },
    // Sequence diagrams (migration 0115 / pg 0102), erased explicitly above.
    { name: 'sequenceDiagrams', col: schema.sequenceDiagrams.accountId, table: schema.sequenceDiagrams },
    // Reference docs (migration 0116 / pg 0103), erased explicitly above (their files too).
    { name: 'referenceDocs', col: schema.referenceDocs.accountId, table: schema.referenceDocs },
    {
      name: 'referenceDocChatMessages',
      col: schema.referenceDocChatMessages.accountId,
      table: schema.referenceDocChatMessages,
    },
    // Wiki sources (migration 0140), erased explicitly above; `workspaceWikiCredentials` holds a credential.
    { name: 'referenceDocWikiPages', col: schema.referenceDocWikiPages.accountId, table: schema.referenceDocWikiPages },
    // Full-text passages (migration 0152), erased explicitly above. Derived, so not exported.
    { name: 'referenceDocChunks', col: schema.referenceDocChunks.accountId, table: schema.referenceDocChunks },
    // Docs offers (migration 0155), erased explicitly above.
    { name: 'referenceDocRepoOffers', col: schema.referenceDocRepoOffers.accountId, table: schema.referenceDocRepoOffers },
    // Figure descriptions (migration 0143), erased explicitly above.
    {
      name: 'referenceDocFigureDescriptions',
      col: schema.referenceDocFigureDescriptions.accountId,
      table: schema.referenceDocFigureDescriptions,
    },
    {
      name: 'workspaceWikiCredentials',
      col: schema.workspaceWikiCredentials.accountId,
      table: schema.workspaceWikiCredentials,
    },
    // Story docs checks (migration 0121 / pg 0108), erased explicitly above.
    { name: 'storyDocsAlignments', col: schema.storyDocsAlignments.accountId, table: schema.storyDocsAlignments },
    // "Implement story" (migration 0149), erased explicitly above.
    { name: 'storyBuilds', col: schema.storyBuilds.accountId, table: schema.storyBuilds },
    { name: 'storyBuildRepos', col: schema.storyBuildRepos.accountId, table: schema.storyBuildRepos },
    { name: 'storyBuildPlans', col: schema.storyBuildPlans.accountId, table: schema.storyBuildPlans },
    { name: 'storyBuildPrs', col: schema.storyBuildPrs.accountId, table: schema.storyBuildPrs },
    // The review loop (migration 0186), erased explicitly above.
    { name: 'storyBuildLoopPushes', col: schema.storyBuildLoopPushes.accountId, table: schema.storyBuildLoopPushes },
    { name: 'storyBuildReviews', col: schema.storyBuildReviews.accountId, table: schema.storyBuildReviews },
    { name: 'storyBuildReviewFindings', col: schema.storyBuildReviewFindings.accountId, table: schema.storyBuildReviewFindings },
    { name: 'storyBuildStoryChecks', col: schema.storyBuildStoryChecks.accountId, table: schema.storyBuildStoryChecks },
    { name: 'storyBuildAcResponses', col: schema.storyBuildAcResponses.accountId, table: schema.storyBuildAcResponses },
    // Chronology's settings history (migration 0096 / pg 0083), erased explicitly above.
    {
      name: 'workspaceSettingEvents',
      col: schema.workspaceSettingEvents.accountId,
      table: schema.workspaceSettingEvents,
    },
    // The story report's runs (migration 0097 / pg 0084), erased explicitly above.
    { name: 'storyReports', col: schema.storyReports.accountId, table: schema.storyReports },
    // Story labels (migration 0099 / pg 0086), erased explicitly above.
    { name: 'storyLabels', col: schema.storyLabels.accountId, table: schema.storyLabels },
    // Activity → This Sprint (migration 0100 / pg 0087), erased explicitly above.
    { name: 'sprintReads', col: schema.sprintReads.accountId, table: schema.sprintReads },
    { name: 'sprintTickets', col: schema.sprintTickets.accountId, table: schema.sprintTickets },
    { name: 'sprintRefTickets', col: schema.sprintRefTickets.accountId, table: schema.sprintRefTickets },
    { name: 'sprintTicketRepos', col: schema.sprintTicketRepos.accountId, table: schema.sprintTicketRepos },
    { name: 'sprintAssessments', col: schema.sprintAssessments.accountId, table: schema.sprintAssessments },
    { name: 'sprintBriefs', col: schema.sprintBriefs.accountId, table: schema.sprintBriefs },
    { name: 'sprintThemes', col: schema.sprintThemes.accountId, table: schema.sprintThemes },
    { name: 'sprintCodeJudgements', col: schema.sprintCodeJudgements.accountId, table: schema.sprintCodeJudgements },
    { name: 'sprintStory', col: schema.sprintStory.accountId, table: schema.sprintStory },
    { name: 'sprintPaths', col: schema.sprintPaths.accountId, table: schema.sprintPaths },
    { name: 'sprintViewSnapshots', col: schema.sprintViewSnapshots.accountId, table: schema.sprintViewSnapshots },
    // `myTurnDismissals` sat here until migration 0060 / pg 0047 DROPPED the table. It is named
    // rather than silently absent because this list is a checklist, and a checklist that shortens
    // with no explanation reads as an omission — the exact failure this function guards against.
    // THE WORKSPACE TRIO (migrations 0044/0045). FOUR entries left here when they arrived —
    // `repoReviewers`, `accountReviewers`, `teams`, `teamRepos` — and THREE replaced them. The net
    // drop of one is correct and intended: the two bot tables collapsed onto a single
    // (account, workspace, actor) row. It is written out because an off-by-one in a checklist is
    // exactly how a table gets missed.
    { name: 'workspaces', col: workspaces.accountId, table: workspaces },
    // workspaceRepos carries its OWN accountId (not only workspaceId/repoId) — it must be on the
    // checklist, or a membership row could survive an erasure carrying this account's id.
    { name: 'workspaceRepos', col: workspaceRepos.accountId, table: workspaceRepos },
    // The EXTRA External memberships (migration 0191): a repo External in more than one workspace.
    { name: 'workspaceExternalRepos', col: workspaceExternalRepos.accountId, table: workspaceExternalRepos },
    // RELEASES (migration 0195): the synced tags, their ranges, and every release the reader made.
    { name: 'repoTags', col: schema.repoTags.accountId, table: schema.repoTags },
    { name: 'repoTagRanges', col: schema.repoTagRanges.accountId, table: schema.repoTagRanges },
    { name: 'releases', col: schema.releases.accountId, table: schema.releases },
    { name: 'releaseItems', col: schema.releaseItems.accountId, table: schema.releaseItems },
    { name: 'releaseTicketComments', col: schema.releaseTicketComments.accountId, table: schema.releaseTicketComments },
    // Releasable repositories (migration 0199).
    { name: 'workspaceReleaseRepos', col: schema.workspaceReleaseRepos.accountId, table: schema.workspaceReleaseRepos },
    // The workspace's choice when team policies differ (migration 0221).
    { name: 'workspacePolicyChoices', col: schema.workspacePolicyChoices.accountId, table: schema.workspacePolicyChoices },
    // Team policies read from each repo (migration 0220).
    { name: 'repoTeamPolicies', col: schema.repoTeamPolicies.accountId, table: schema.repoTeamPolicies },
    // The workspaces' team configs (migration 0222).
    { name: 'workspaceTeamConfigs', col: schema.workspaceTeamConfigs.accountId, table: schema.workspaceTeamConfigs },
    // "Confirmed by hand" on acceptance criteria (migration 0223).
    { name: 'criterionConfirmations', col: schema.criterionConfirmations.accountId, table: schema.criterionConfirmations },
    // The stories' work summaries (migration 0225).
    { name: 'ticketWorkSummaries', col: schema.ticketWorkSummaries.accountId, table: schema.ticketWorkSummaries },
    // "Explain what's blocking" reports (migration 0217; DORMANT since the feature was removed 2026-12-04).
    { name: 'releaseBlockerReports', col: schema.releaseBlockerReports.accountId, table: schema.releaseBlockerReports },
    // The one history pass (migration 0202).
    { name: 'releaseHistoryScans', col: schema.releaseHistoryScans.accountId, table: schema.releaseHistoryScans },
    { name: 'releaseHistoryCommits', col: schema.releaseHistoryCommits.accountId, table: schema.releaseHistoryCommits },
    { name: 'releaseRangePrs', col: schema.releaseRangePrs.accountId, table: schema.releaseRangePrs },
    { name: 'trackerTicketStatus', col: schema.trackerTicketStatus.accountId, table: schema.trackerTicketStatus },
    // Story chats (migration 0192): the reader's questions and the answers.
    { name: 'storyChats', col: schema.storyChats.accountId, table: schema.storyChats },
    { name: 'storyChatTurns', col: schema.storyChatTurns.accountId, table: schema.storyChatTurns },
    // The bot object, now one grain. It holds the human judgements, the human-set vendor names
    // and `monthly_cents` — the one column no classifier can regenerate — so this is the entry
    // whose omission would cost the user data they entered by hand.
    { name: 'workspaceReviewers', col: workspaceReviewers.accountId, table: workspaceReviewers },
    {
      name: 'benchmarkContributions',
      col: benchmarkContributions.accountId,
      table: benchmarkContributions,
    },
    { name: 'searchIndex', col: searchIndex.accountId, table: searchIndex },
    {
      name: 'autoMergeRequests',
      col: autoMergeRequests.accountId,
      table: autoMergeRequests,
    },
    {
      name: 'autoMergePolicySkips',
      col: autoMergePolicySkips.accountId,
      table: autoMergePolicySkips,
    },
    {
      name: 'dependencyAutomationActions',
      col: dependencyAutomationActions.accountId,
      table: dependencyAutomationActions,
    },
    { name: 'limnActions', col: limnActions.accountId, table: limnActions },
    { name: 'branchCommits', col: branchCommits.accountId, table: branchCommits },
    // The trunk CI transition log. On the checklist rather than in the KNOWN_UNCHECKED
    // exemption that `ci_status_events` sits in, because this one has NO parent PR: neither the
    // retention sweep nor `deletePrSubtree` can ever reach it, so `deleteRepo` + this delete are
    // the ONLY things that bound it.
    {
      name: 'trunkCiStatusEvents',
      col: trunkCiStatusEvents.accountId,
      table: trunkCiStatusEvents,
    },
    { name: 'mlCommentLabels', col: mlCommentLabels.accountId, table: mlCommentLabels },
    // "@you was mentioned on this PR" (migration 0056 / pg 0043).
    { name: 'prMentions', col: prMentions.accountId, table: prMentions },
    // The REPO half of the Pending mute (migration 0058 / pg 0045). The WORKSPACE half is a
    // COLUMN on `workspaces`, already on this checklist, so there is nothing separate to count
    // for it — the row it lives on is deleted.
    { name: 'pendingMutedRepos', col: pendingMutedRepos.accountId, table: pendingMutedRepos },
    // Related repos (migration 0131) — the pairs the user chose.
    { name: 'repoRelations', col: repoRelations.accountId, table: repoRelations },
    // Sandbox "Always allow" hosts (migration 0173) — hosts the user allowed for a workspace's sessions.
    { name: 'sandboxAllowedHosts', col: sandboxAllowedHosts.accountId, table: sandboxAllowedHosts },
    // Sandbox workspace settings (migration 0174) — the local folder and the memory choices.
    { name: 'sandboxWorkspaceSettings', col: sandboxWorkspaceSettings.accountId, table: sandboxWorkspaceSettings },
    // My Turn dismissals (migration 0069 / pg 0056) — one timestamp per dismissed PR or red branch.
    { name: 'myTurnDismissals', col: myTurnDismissals.accountId, table: myTurnDismissals },
    // The blast-radius co-change index (migration 0063 / pg 0050). Purely DERIVED — erasing it
    // loses nothing but a rebuild — and it is on the checklist anyway, because the rule is "does
    // the table carry an accountId", not "is the data precious". A derived table left behind
    // still holds this account's file PATHS.
    { name: 'repoFileCoupling', col: repoFileCoupling.accountId, table: repoFileCoupling },
  ];
  return rows.map(({ name, col, table }) => ({
    name,
    count: async (accountId: number) => {
      const found = await db
        .select({ id: col })
        .from(table)
        .where(and(eq(col, accountId)))
        .execute();
      return found.length;
    },
  }));
}
