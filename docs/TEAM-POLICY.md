# Team policy

A file a team commits to a repository's default branch, `.ensemble/policy.json`, that sets rules for
that repository's PRs on every copy of Ensemble. The first ORGANISATION FEATURE: a copy applies it only
while it holds a valid licence key or is in its 30-day evaluation (docs/LICENSING.md).

Format and readers: `packages/shared/src/team-policy.ts`. Store: `apps/backend/src/db/team-policy.ts`.
User docs: `apps/landing/src/docs/pages/settings/team-policy.tsx`.

## The rules

1. **Two kinds of key (version 2, 2026-12-06; "can only restrict" was version 1's rule).**
   - RESTRICTIONS — `false` on an automation or a dependency switch, `"ai": {"approve": false}`, a
     `trusted_bots` list, a `review.effort` below the reader's — apply AT ONCE to that repository's PRs,
     from ANY member repo's file (shared `restrictiveTeamPolicy`; `effectiveRepoTeamPolicy` returns only these).
   - ENABLING AND SETTING keys — `true`, dependency switches on, `related_repos`, `tracker`, a higher
     effort — come ONLY from the workspace's TEAM RULES repository (`workspace_policy_choices`), and only
     after THIS reader accepted that exact file (§ Accepting a file). A changed file asks again.
   - Never in the file: sign-ins, credentials, the spend budget, the run-profile provider, My Turn mutes and
     dismissals. ⚠ The spend budget stays THE limit: nothing in a file raises it, and every automatic run
     still asks `automaticRunAllowed`. `ai.approve: true` still passes `verdictGate` (impact levels, leftovers).
2. **Strict.** An unknown key, a wrong type, a bad login or a missing `"version"` makes the WHOLE file
   invalid, with every problem listed in words. An invalid file is not applied (a typo never silently
   drops a rule) and Settings shows why. A newer version than the copy reads is invalid with "Update
   Ensemble". Version 1 is still read: its new-in-2 keys are unknown to it, and its `true` is dropped
   (it never switched anything on).
3. **Per repository, per PR.** A policy applies to the PRs of the repository it is committed to. The
   workspace settings stay as they are; the readers below override them for that repo's PRs.
4. **An organisation feature, never silent.** Without a key or a running evaluation, nothing is applied,
   and Settings → Team policy says "This copy does not apply team policies: it needs a licence key",
   with "Enter a key" and (once) "Start the 30-day evaluation". Team size does not matter: a small team
   asks for a free key. ⚠ This is a deliberate fail-open on a copy without a key — the same behaviour
   as before the feature existed. GitHub's branch protection remains the hard control.

## The file (version 2)

```json
{
  "version": 2,
  "automation": {
    "auto_review": true,
    "auto_post": true,
    "auto_verdict": false,
    "auto_fix": false,
    "auto_push": false,
    "auto_resolve": true,
    "dependencies": true
  },
  "ai": { "approve": false },
  "review": { "effort": "high" },
  "dependencies": {
    "trusted_bots": ["dependabot[bot]"],
    "auto_merge": true, "auto_approve": false, "resolve_conflicts": true, "ai_fix": false
  },
  "related_repos": { "acme/web": ["acme/api"] },
  "tracker": { "kind": "jira", "site": "https://acme.atlassian.net", "project_keys": ["WEB"] },
  "note": "Why these rules exist (shown in Settings, never interpreted)."
}
```

`$schema` is allowed and ignored. At most 16 KB. `related_repos` is one-directional (`acme/web`'s reviews
read `acme/api`), at most 50 keys × 8 repos, lower-cased. `tracker` names kind, site and project keys; ⚠
NEVER a token (each reader connects their own; a moved site drops a saved token, as in Settings). Version 1
is the same shape without `review`, `related_repos`, `tracker`, `auto_verdict` and the dependency switches.

There is NO Pending key: the Pending board has no shareable per-workspace rule (its floors and caps are
code, `pending-rules.ts`; the only per-workspace Pending setting is the reader's own mute).

## Accepting a file

- `repo_team_policies.file_hash` (migration 0222) is the sha256 of the file's text; `team_policy_acceptances`
  holds one row per `(account, repo, file hash)` the reader accepted (named composite FK onto
  `repos (id, account_id)`; erased and exported with the account; `verify:isolation`).
- `acceptedTeamRules(account, workspace)` is THE reader: the chosen repo's version-2 policy when its CURRENT
  hash has an acceptance row and the copy unlocks organisation features; else null.
- `POST /api/team-policy/accept { repoId, fileHash }`: 409 when the stored hash differs (the reader accepts
  what they SAW), 403 without a key, 400 for a non-member. It sets the team rules repo, records the row, then
  `team-policy/config.ts` `applyTeamConfig` writes each change through that setting's ONE writer
  (`setWorkspaceAutoReview`, `setDependencyAutomation`, `writeWorkspaceTracker` — lazy). Bots the workspace
  has not seen cannot be marked trusted; the list still restricts at run time.
- READ AT RUN TIME, never written: `related_repos` (`acceptedRelatedRepos` → `relatedRepoScope` ADDS them,
  never replacing the reader's relations; also the peer lookup allow-list) and a raised `review.effort`
  (`teamEffortForPr` → `RunReviewArgs.teamEffort` → shared `teamEffortLevel`: raise to the team rules', then
  lower to the repo's own — a restriction wins; `REVIEW_EFFORT` and a run's named effort win over both). A
  changed or withdrawn file stops them at once.
- `teamPolicyChanges(policy, snapshot)` lists every change in words with `enabling`; Settings shows them
  before Accept, and again (with Accept) when an accepted file's settings drifted from the workspace's.

## Export

`GET /api/team-policy/export` → shared `exportTeamPolicy(readTeamConfigSnapshot(…))`: a valid version-2 file
of the workspace's shareable settings. Only switches that are ON (an export never forbids anything for
others; write `false` by hand), trusted bots only while a dependency switch is on, the effort when set, the
tracker without a token, the relations both ways. Round trip pinned: export → parse → apply → export is
identical (`db/team-policy-v2.test.ts`).

## Reading it

The default-branch snapshot (`sync/branch-status.ts`) carries a `teamPolicy: object(expression:
"HEAD:.ensemble/policy.json")` alias in its phase-1 query, so it costs no extra request.
`teamPolicyObservation` turns the answer into what `recordRepoTeamPolicy` may act on:

| GitHub said | Stored |
|---|---|
| a partial response, or no repository | nothing changes (`undefined`) |
| `teamPolicy: null` on a clean response | the row is DELETED (a positive "no file") |
| a Blob with text | parsed; the policy, or the problems |
| a Tree, a binary or truncated Blob | one problem ("not a file", "could not be read as text") |

`repo_team_policies` (migration 0220; `file_hash` 0222): one row per `(account_id, repo_id)`, named composite FK onto
`repos (id, account_id)`; erased with the account and exported. Whether a copy APPLIES the policy is
decided on read, never stored.

## Where it is enforced

Every check reads `effectiveRepoTeamPolicy` / `effectivePrTeamPolicy` (null = no file, an invalid file,
or no key and no evaluation). Read through the caller's `AgentContext` like the external-repo gate: a
fake context reads no policy, so mocked tests drive their path. `db/team-policy-gate.test.ts` pins
every point by source scan.

| Rule | Where |
|---|---|
| `auto_review` | `startAutoItem` (the auto lane: tick, "Run auto reviews now", retries); `startRepliesCheck` / `startCoverCheck` (auto); `startThreadCheck` (auto); `readWorkspaceAutoPostForPr.autoReviewOn` |
| `auto_post` | `readWorkspaceAutoPostForPr` → `settings.enabled = false`. A "Review and post" press still posts (the press is the consent) |
| `auto_resolve` | `readWorkspaceAutoPostForPr` → `settings.resolveOwnPrs = false` |
| `auto_verdict` | `readWorkspaceAutoPostForPr` → `settings.autoVerdict = false` (every automatic post a COMMENT) |
| `review.effort` (lower) | `teamEffortForPr` → `RunReviewArgs.teamEffort.lowerTo` (`review/agent.ts`) |
| `ai.approve` | `readWorkspaceAutoPostForPr.policyNoApprove` → `verdictGate` holds APPROVE as COMMENT, `heldReason: 'team_policy'` (auto-post and the replies outcome) |
| `auto_fix` | `readWorkspaceAutoFixSettingsForPr.enabled` (the queue, the start, the panel) |
| `auto_push` | `readWorkspaceAutoFixSettingsForPr.settings.autoPush`; `pushFixHeld` refuses every AUTOMATIC fix push ("Push automatically", "Push when done", dependency fixes); `maybeStartLoop` does not start Implement story's loop when any target repo's policy forbids it |
| `dependencies`, `trusted_bots`, the dependency switches | `beginDependencyAction` (approve → `auto_approve`, rebase / conflict fix → `resolve_conflicts`, AI fix → `ai_fix`, the merge arm → `auto_merge`), via `dependencyActionAllowedByPolicy(…, switch)`; the auto-merge runner disarms a POLICY-armed intent the policy no longer allows |

A reader's own press (Review, Post, Push, Merge, Approve) is never refused by a policy.

## Different rules in different repositories

There is no conflict to resolve: a policy governs only its own repository's PRs, and a PR has one repo.

- Multi-PR work reads each PR's own policy: the ticket review's auto-post calls
  `readWorkspaceAutoPostForPr` per member PR; dependency automation and auto fix are per PR.
- WORK THAT SPANS REPOSITORIES is the one place policies can clash (today: Implement story's loop,
  `maybeStartLoop`). ONE resolver, `effectiveMultiRepoTeamPolicy` → shared `resolvePolicyClash`: the
  targets' policy when they agree (`sameTeamPolicyRules`, the note ignored); when they differ, the
  strictest rule from each (`strictestTeamPolicy`, the LOWEST effort too) PLUS the TEAM RULES repo
  (`workspace_policy_choices`, migration 0221; workspaces are teams): its restrictions join the strictest,
  and its ENABLING values (`true`) are taken only where no restriction switches the same thing off.
  ⚠ A RESTRICTION ALWAYS WINS. A chosen repo whose file is now invalid adds nothing.
  Settings → Team policy → "Team rules" (shown from one valid policy); the
  write accepts only a member repo of that workspace (`setWorkspaceClashChoice`; named composite FKs;
  `verify:isolation`). The loop's notice says which decided. A future multi-repo writer uses the same
  resolver.
- Copies converge at their next sync of the repo (the snapshot reads the file each walk); until then
  two copies may hold different commits of it (`commit_oid` says which).
- No organisation-wide file yet (§ Not yet): the same rules everywhere means the same file in each repo.

## In the app

- `PUT /api/team-policy/clash?workspace=<id>` `{ repoId | null }` saves the workspace's team rules repo.
- `POST /api/team-policy/accept` and `GET /api/team-policy/export` (above). All four routes are DB only.

- `GET /api/team-policy?workspace=<id>` → `TeamPolicyResponse` (docs/API.md § Team policy). DB only.
- Settings → **Team policy** (`TeamPolicySection`, a workspace tab): per repo the rules in words
  (`describeTeamPolicy`), the note and the commit, or the problems; the not-applied line; "Team rules"; the
  accept panel (the changes, Accept, the related repositories with "Add to workspace" / "Move to this
  workspace" for one this workspace does not have); "Export as team config" (Copy, Download).
- `TeamPolicyNote` under Settings → AI Review → Auto review and Settings → Dependencies names the repos
  whose applied policy switches something OFF (restrictions only).
- A licence write invalidates `['team-policy']`.

## Not yet

- **Allowed AI providers and a per-run spend cap.** A run's provider is chosen in about fifteen places
  and its cap in several, per run kind (`ai/run-choice.ts`, `ai/run-profile.ts`, `review/agent.ts`,
  `sandbox/session/fix.ts`). A rule enforced in some of them would promise more than it does. They come
  with one check every run kind passes.
- An organisation-wide policy (one file for every repo of a GitHub organisation).
