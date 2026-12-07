# Team config

A **team config** is one JSON file, anywhere on GitHub, that defines a **workspace**: its name, its
repositories and its settings. A reader pastes the file's link in **Settings → Team config**; Ensemble reads
it with the reader's own `gh` login, shows what it will do, and on **Apply** creates the workspace (or tops up
an existing one), adds its repositories and writes its settings. It replaced the per-repository team policy
(`.ensemble/policy.json`, read during sync) on 2026-12-06: one link per workspace, so two repositories can no
longer carry two different rule files for one workspace.

The ONE key-gated feature (docs/LICENSING.md): preview, apply, accept and the checks need a licence key or the
30-day evaluation (`orgFeaturesUnlockedFor`). Settings already applied stay when the licence lapses.

Code: shared `packages/shared/src/team-config.ts` (format, link, changes, export, wire) · backend
`team-config/` (`service.ts` read/preview/apply/accept/check, `load.ts` the repo load, `settings.ts` the
writers and the export, `platform-settings.ts` the platform seam) · `api/routes/team-config.ts` · SPA
`components/settings/TeamConfigSection.tsx`, `components/TeamConfigLoadingToast.tsx`, `hooks/useTeamConfig.ts`.

## The rules

- **Starting settings, never locks.** Each setting is written once, through its ONE writer, and is then the
  reader's to change. Nothing re-applies silently.
- **Repositories are only ever added.** A repository the file drops stays in the workspace and is listed as
  "not in the config". A repository living in another workspace **moves only when the reader ticks it**
  (Preview, "Move all", or "Move here" afterwards). An External repository living elsewhere gets an External
  row here instead (no move).
- **A newer version is listed as changes**, against the version last APPLIED (never against the current
  settings, which are the reader's): a change that switches something OFF applies at once, once per seen
  version (`autoAppliedHash`); anything else waits for **Accept** of exactly that version (`seenHash`, 409 when
  a newer one was read meanwhile). A key the new version drops changes nothing.
- **Not in the format:** which AI runs (Claude or Codex, models, run profiles, the Claude + Codex pair),
  sign-ins, tokens, the spend budget, My Turn mutes and dismissals. The review **effort** is in it.
- **Strict.** An unknown key, a wrong type or an unknown value makes the whole file invalid, with every
  problem listed. A newer `version` says "update Ensemble".

## The file (version 2)

```json
{
  "version": 2,
  "workspace": { "name": "Payments", "repos": ["acme/payments-api", { "repo": "acme/shared-ui", "external": true }] },
  "auto_review": { "enabled": true, "auto_fix": false, "diagrams": true, "story_checks_all_repos": true },
  "auto_post": { "enabled": true, "scope": "mine", "kinds": { "nits": false }, "auto_verdict": true,
                 "resolve_own_threads": true, "approve_impact": { "low": true }, "approve_leftovers": "nits_questions" },
  "auto_fix": { "include": { "conflicts": false }, "auto_push": false },
  "review": { "effort": "high" },
  "dependencies": { "auto_merge": true, "auto_approve": false, "resolve_conflicts": false, "ai_fix": false,
                    "max_level": "minor", "security_only": false, "ecosystems": null, "trusted_bots": ["dependabot[bot]"] },
  "tracker": { "kind": "jira", "site": "https://acme.atlassian.net", "project_keys": ["PAY"], "match_scope": "title_branch" },
  "related_repos": { "acme/payments-web": ["acme/payments-api"] },
  "reporting": { "working_hours": { "time_zone": "Europe/London", "days": [1, 2, 3, 4, 5], "start": "09:00", "end": "17:30" },
                 "wait_budgets": { "first_look": { "good": 4, "ok": 8 } }, "sprint": { "cadence_days": 14, "start_date": "2026-01-05" },
                 "comparison": "sprint", "hourly_cost_usd": 95, "chronology": "people_bots" },
  "sandbox": { "allowed_hosts": ["registry.acme.dev"] },
  "reference_docs": { "in_review": true, "urls": ["https://docs.acme.dev/api"] },
  "bots": [{ "login": "coderabbitai[bot]", "automated": true, "role": "review", "kind": "coderabbit", "monthly_usd": 24, "cost_model": "per_seat" }],
  "note": "Agreed by the payments team."
}
```

Every key but `version` and `workspace` is optional: absent = not set by the file. Lists are lower-cased and
de-duplicated. Limits: 100 repos, 100 bots, 50 hosts, 50 doc URLs, 50 related keys × 8, 64 KB.

**Version 1** (the old `.ensemble/policy.json`) still loads from a link: its `false` values become starting
settings for the CURRENT workspace (`ai.approve: false` → no approve impact level; `dependencies: false` →
the four dependency switches off); its `true` values set nothing; it names no workspace and no repos.

## The link

Any `https://github.com/<o>/<r>/blob/<ref>/<path>` (or `raw/`), or `https://raw.githubusercontent.com/<o>/<r>/
<ref>/<path>` (also with `refs/heads/`). Only github.com. The ref may hold slashes, so each split is tried
against the contents API (`teamConfigRefCandidates`, ≤ 6 reads). A 40-hex ref is a **commit**: a pinned
version, never checked again. The canonical link is stored per `(account, workspace)` in
`workspace_team_configs` (migration 0222) with the applied and the latest-read text.

## Apply

1. **Preview** (`POST /api/team-config/preview`) reads the file and plans: the workspace (matched by the
   **same link** first, then by **exact name**, else created; a version-1 file → the current workspace), the
   repos to add, already here, to move (tickable), External elsewhere, and the settings in words (on a linked
   workspace: the changes since the version applied).
2. **Apply** (`POST /api/team-config/apply`, naming the previewed `fileHash`; 409 when the file changed)
   creates the workspace if needed, stores the link, moves only the ticked repos, writes the settings
   (`applyTeamConfigSettings`: `setWorkspaceAutoReview` incl. the workspace review effort,
   `setDependencyAutomation`, `writeWorkspaceTracker` (lazy import), flow settings and view, the platform's
   sprint/comparison/cost store through `registerTeamConfigPlatformSettings`, `addSandboxAllowedHost`,
   `writeDocsInReview` + URL docs, `setWorkspaceReviewer` / `setReviewerCost`), and starts the repo load.
   Problems are returned in words; one failed area never stops the others.

## Loading

`load.ts`: one background job per (account, workspace), one repository at a time. A repo not in Ensemble is
looked up with the reader's login (`REPO_ID_QUERY`), capped at 100 per account, `upsertRepo`-ed, moved here and
queued for its first sync (`enqueueSyncForRepo`). After the list: the related repositories (they need the
repos) and the bots; a bot not seen yet is retried on each `onRepoWalked`.

The state is DERIVED on read (`repoProgress`) from the repo row, its membership and `getSyncStatus`:
`waiting · adding · first_sync · backfilling · paused (rate limit, resumeAt) · ready · failed · no_access ·
elsewhere`. Only "adding / could not be added" lives in memory, so a restart loses only a failure's reason.
`loadingOf` counts backfilling as ready. Settings shows each repo (Retry, Move here); the ONE toast cluster
shows "Loading <name>: n of m repos ready" from `GET /api/team-config/loading` (one read at boot, polled every
4 s only while something loads).

## Checks

A linked branch file is read again (contents API with `If-None-Match`, a free 304) when the file's repository
syncs here (`registerRepoSyncedHook`), else every 15 minutes (`registerScheduledJob`), at most once a minute
per config, licensed accounts only, and on "Check now". A rate limit is silent; a missing file, lost access or
an invalid new version is shown (`checkError`) and nothing changes. A new valid version: switch-offs applied
once; when only switch-offs (or removals) changed, it becomes the applied version.

## Export

`GET /api/team-config/export` builds a version-2 file from the workspace: its name, repos (External marked),
every setting above, related repos (each pair once), trusted bots, URL docs, and the bots a person classified,
named or priced, with its sha256 (`fileHash`) and the workspace's repositories (home and External). Round trip
pinned: `parseTeamConfig(exportTeamConfig(c))` gives `c`. Settings shows the file (Copy, Download).

**Raise a pull request** (`team-config/export-pr.ts`, `POST /api/team-config/export/pr`): on the reader's press,
propose the file as `.ensemble/workspace.json` (`TEAM_CONFIG_REPO_PATH`) in one of the workspace's repositories.
A new branch off the default branch, one commit (contents API; an existing file is replaced with its blob sha),
one pull request, all as the READER (origin `'reader'`: no ledger, no marker; listed in
`write-origin.test.ts` READER_BUTTONS). Nothing is merged, nothing changes in Ensemble; the repo's sync is
queued so the PR shows up.

- ⚠ The press names the `fileHash` it saw: a workspace changed since → 409 `Changed` (the SPA re-exports).
- ⚠ The repo must be one of the named workspace's (home or External) → else 404, before any GitHub call.
- No push access (GitHub's `permissions.push`) → 403 `NoWriteAccess`; the same file already on the default
  branch → 409 `Unchanged`.
- Idempotent per content: the branch is `ensemble/workspace-config-<hash8>`; a second press finds its OPEN pull
  request and returns it (`existing: true`). A branch left by a closed one is never moved: a fresh suffixed
  branch is made.
- The answer carries `linkAfterMerge` (the file on the default branch), the link to share once it merges.
- No licence needed (like the export); loading the file needs one. Tier `githubWrite`.

## Not yet

Allowed AI providers and a per-run spend cap. Wiki and uploaded reference docs (only URLs travel).
