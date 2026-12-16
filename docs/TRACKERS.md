# Issue trackers — the tracker seam (CORE)

The issue tracker links the tickets a pull request names, reads each ticket when the PR arrives,
and feeds every surface that shows a ticket: the PR pane's ticket chips and story panel, the Open
PRs ticket row and ticket stacks (with their "Merged (n)" panel), the ticket modal, the ticket
review's members and story, and a deep PR review's "Related PRs". It is **CORE**: it lived in
the private Pro plugin until the plugin's apiVersion 23 (2026-10), and this document is the contract
since the move. Code: `apps/backend/src/tracker/`.

> Phases. Phase 1: the seam, Jira as the first adapter, Linear kept link-only. Phase 2: the GitHub
> Issues adapter (§ GitHub Issues below). Phase 3: the Linear reader (§ Linear below). Phase 4: Notion
> (§ Notion below), where the tickets are the pages of one database. Each slots in by
> adding an adapter (`tracker/registry.ts`), its key shape in shared `parseTicketIdent`, and its name
> to shared `TRACKER_PROVIDERS_AVAILABLE`. Nothing else should need to change.

## The seam (`tracker/types.ts`)

ONE tracker per workspace (`workspace_trackers`), ONE adapter per provider
(`TrackerProvider = 'jira' | 'github' | 'linear' | 'notion'`). An adapter answers five questions:

| Concern | Member | Jira | GitHub Issues | Linear | Notion |
|---|---|---|---|---|---|
| IDENTITY | `siteRoot(baseUrl)`, `isKey(key)`, `normalizeKey(raw)` | shared `jiraApiRoot` (the ONE fold) | fixed `https://github.com`; key `owner/repo#12` | shared `linearSiteRoot`: `https://linear.app/<urlKey>`; key `ENG-123` | shared `notionDatabaseRoot`: `https://www.notion.so/<database id>`; key = the Unique ID, `ENG-123` |
| LINKING | `detect(cfg, pr)`, `browseUrl(base, key)`, optional `linker` | `PREFIX-123` in title (+ branch with an allowlist) → `{base}/browse/KEY` | the issues the PR CLOSES (`linker` reads them; `required`) → `…/owner/repo/issues/12` | the issues the PR is ATTACHED to (`linker`, not `required`) ∪ Jira-style detection → `{root}/issue/KEY` (stored rows keep Linear's own URL) | Jira-style detection, the Unique ID prefix as the allowlist → `https://www.notion.so/KEY` (stored rows keep the page URL) |
| FETCH | `reader.fetchTicket(call, key)` | REST v2 `issue/KEY?fields=*all&expand=names,schema` (+ its comments, § Ticket comments) | one GraphQL call per issue (+ `comments(last: 20)`) | one GraphQL POST per issue to the fixed `api.linear.app` (+ `comments(last: 20)`) | a database query on the Unique ID, the page's blocks, its comments (fixed `api.notion.com`) |
| PEERS | not per-adapter | stored rows sharing `(provider, api_root, issue_key)` | same | same | same |
| CREDENTIAL | `reader.credential` | `'token'` (sealed, per workspace) | `'none'` — the account's GitHub token | `'token'` — a personal API key, the same sealed slot | `'token'` — an internal integration token, the same sealed slot |

Everything else is written ONCE over the seam: the stored tickets (`tracker/store.ts`), the
worker (`tracker/worker.ts`), the PR chips (`tracker/enricher.ts`), the routes
(`tracker/routes.ts`, `links.ts`, `merged.ts`), the ticket review's source
(`tracker/peers.ts` via `tracker/ticket-source.ts`) and the credential at rest
(`tracker/secret.ts`). The modules take ONE context argument, `TrackerContext`
(`tracker/context.ts`) — the `AgentContext` precedent: built from direct core imports
(`tracker/runtime.ts`), never `ProContext`; tests hand in an in-memory SQLite and a fake seal.

- ⚠ **A provider with no adapter is "no tracker".** The settings PUT accepts only
  `TRACKER_PROVIDERS_AVAILABLE` (`['jira', 'github', 'linear', 'notion']`); a stored value naming another provider reads
  as `provider: null` (`tracker/settings.ts` `liveProvider`). The Settings picker lists the same
  shared array — never a hard-coded list.
- ⚠ **Only a READING provider is walked.** The worker's population is workspaces whose adapter has
  a `reader` and the credential it needs; a link-only workspace gets chips and nothing else.

## Identity — one ident per ticket

`<provider>:<root>#<KEY>` (shared `ticketIdent`). `root` is the adapter's canonical site root, so
the same site and key are the same ticket across workspaces, repos and callers. **Jira idents are
unchanged from the plugin era** (`jira:<apiRoot>#<KEY>`, `jiraTicketIdent`), so every stored
ticket review, member, item and card kept its key — nothing was migrated.

- ⚠ **`jiraApiRoot` is the ONE derivation of a Jira root** (shared `claude-review.ts`): the server
  runs it on the workspace's base URL, the SPA on a ticket's browse link. A second copy that drifts
  by one character splits one ticket into two idents.
- `parseTicketIdent` accepts a provider ONLY when its key shape is set (`TICKET_KEY_SHAPE`; Jira's
  today). `isTrackerIdent(parsed)` is the test every consumer uses — never `kind === 'jira'`, so a
  new provider needs no consumer change.

## Linking — detection

`tracker/detect.ts` (the plugin's `issue-links/extract.ts`). Exactly two places are ever read: the
PR **title** and the **head branch**. ⚠ Commit messages are not scanned and never were; the PR body
is not stored under lean storage and is not a source either.

- A configured **project-key allowlist** makes detection exact; without it, precision heuristics
  apply (uppercase in the title, a denylist of look-alikes, version tags dropped) and the branch is
  NOT scanned (`eng-123` is indistinguishable from `node-18`).
- **Match scope** `'title' | 'title_branch'` (NULL = `'title_branch'`, the behaviour before the
  setting): narrows an allowlisted setup to the title. Inert without keys — the Settings control
  is disabled and says why.
- ⚠ **The workspace is the PR's own.** A repo belongs to exactly one workspace; a repo with NO
  membership row, or another account's repo, has NO tracker — absent, never a neighbour's.
- `detectForAccess` is the ONE rule; the PR chips, the ticket routes, the Open PRs batch and the
  worker all call it. It also appends the tickets a person added by hand (§ Adding a ticket by hand).

## Adding a ticket by hand — the Story check's paste box

A ticket that is not in the PR's title, branch or links can be ADDED by a person: the Story check's
paste box (`components/TicketPasteBox.tsx`, the ONLY way in, COLLAPSED by default behind its
"Add tickets" ChevronIcon disclosure; typing a story's text by hand was removed 2026-11-10) takes one or more ticket links or keys — `PROJ-123`, `owner/repo#12`, `#12` (an issue in
the PR's own repo), `…/browse/KEY`, a Jira board `?selectedIssue=KEY`, a Jira Cloud issue view `…/projects/P/issues/KEY`, `github.com/o/r/issues/12`,
`linear.app/<ws>/issue/KEY`. Parser: shared `ticket-refs.ts` (`parseTicketRef`, `splitTicketRefs`),
run by the SPA for chips and again by the server. Route: `POST /api/prs/:id/tracker-ticket/resolve
{refs, link}` (`tracker/manual-links.ts`, `[search, read]` tier, ≤ `TICKET_REFS_MAX` (10) refs). A hand-added
ticket the detection would not name carries `TicketRef.manual` and is removable from the PR pane's Ticket
row (`DELETE /api/prs/:id/tracker-ticket/manual?key=`, deletes only the `'manual'` row).

- ⚠ **Decided against the PR's OWN workspace tracker.** A link for another provider or another
  site/Linear workspace is `other_tracker` with a sentence — refused BEFORE any call, never read with
  this workspace's credential. Roots compare through the shared folds (`jiraApiRoot`,
  `linearSiteRoot`, `GITHUB_TRACKER_ROOT`). The project allowlist does NOT apply: a person named it.
- `link: false` reads each ticket once (`adapter.reader.fetchTicket`) for the chip, stores nothing.
  `link: true` writes a placeholder `tracker_tickets` row with **`detected_from = 'manual'`** (no
  migration: the column is free text) and reads exactly those keys through `syncOnePrNow` (forced keys
  now rank FIRST in the worker's queue, so an existing row cannot lose its one slot to a new key). A
  ticket that does not read `ok` is DELETED again — a typo never becomes one of the PR's tickets. At
  most `MANUAL_LINKS_PER_PR` (20) per PR.
- ⚠ **Detection UNIONS the manual rows** (`DetectInput.manualKeys`, filled by `manualKeysOf` from rows
  on the workspace's CURRENT provider + site; `detectPrTickets` reads them itself). So a hand-added
  ticket is the PR's everywhere — chips, the Open PRs row, `resolvePrTickets`, the ticket review's
  members and its `{prId, ident}` start — and the worker's prune KEEPS it and refreshes it on its TTL.
  A key both detected and hand-added stays `'manual'`, so a later title edit cannot prune it. A manual
  row left on another site after a tracker change is not a ticket and is pruned like any other.
- This widens "not a tracker proxy" deliberately and only this far: a key a PERSON named, on the
  workspace's own site, with its own credential, capped and rate-limited. There is no "unlink" yet.

## Fetch on receipt — the stored tickets and the worker

**A tracker is read when a PR is RECEIVED, never when it is VIEWED.** The worker stores each
detected ticket in `tracker_tickets`; every consumer reads the row. The exceptions are the sprint list read
(§ The sprint list read) and the re-read a PR REVIEW RUN makes for its tickets' open points (§ Open
points); neither is ever triggered by a view.

- **`tracker_tickets`** — one row per `(account_id, pr_id, issue_key)` (the conflict target):
  provider, workspace, site (`api_root`), browse URL, `detected_from` + `detect_order`, title,
  description and acceptance criteria (markdown), the criteria field and its source
  (`setting`/`default`), issue type, status + category, assignee, every candidate text field
  (`candidates_json`), the read state (`ok`/`not_found`/`no_access`/`failed`, `error_code`,
  `fetched_at`, `checked_at`, `next_check_at`) and `changed_at`. No FKs; pruned in BOTH delete
  paths; in `accountScopedTables()`.
- **`pro_jira_ac_fields`** — the criteria field per `(account, workspace, site, issue type)`.
  ADOPTED IN PLACE from the plugin (same name, columns and index). Jira-specific by nature.
- **The worker** (`tracker/worker.ts`) is PULL-BASED: each pass re-derives "open PRs in a reading
  workspace" → detection → a ticket is DUE with no row, a row from another site/provider, or a past
  `next_check_at`. A key the PR no longer names has its row deleted. **TTLs**: 30 min after a good
  read, 10 min after a transient failure (content kept, state stays `ok`), 6 h after
  `not_found`/`no_access` (content cleared).
- **Merged PRs** keep the rows they had when open (never refreshed or pruned); a PR that merged
  before the worker saw it gets its rows ONCE (90-day window, missing-only, one read per ticket —
  copied from a stored row of the same ticket when one exists). The per-repo window is scanned once
  per process; a repo walk re-opens it at most every 30 min.
- **Bounds**: 40 tickets per account per pass, 200 per tick, 4 at a time, each key once per
  workspace per pass. **Triggers**: the `*/2` tick (`sync/scheduler.ts`), a kick after every repo
  walk (`sync/repo-synced-hooks.ts`, registered by `startTracker`), a kick on a settings save, and a
  targeted kick from `POST /api/ticket-links` for listed PRs with no row.
- ⚠ **Budgets are pre-empted, never surfaced**: a 401 / 403 / refused address / redirect backs the
  WORKSPACE off for 30 min (a 429 for 5), keyed on a fingerprint of (provider, site, email, token),
  so a new token ends it at once. A person pressing Refresh bypasses it. Logs carry account +
  workspace + the error CODE only.
- **The criteria field is chosen in Settings → Integrations** ("Acceptance criteria field",
  `components/settings/JiraAcFieldSettings.tsx`, `tracker/ac-field-settings.ts`, 2026-11-06): one row
  per issue type with stored tickets, a menu of their text fields, "Ensemble picks" = the name match. The
  story view and the Story check show "Criteria section: <field> · Change in Settings" — the per-ticket
  picker is gone (`PUT …/tracker-ticket/ac-field` stays for API callers). ⚠ The field is the ticket's
  OWN criteria section, NOT the check's criteria: the story check derives its criteria from the WHOLE
  ticket (title, description and this section; [CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) § Ticket review).
- **The criteria field is server-side**: `deriveAc` = the workspace's field for the issue type when
  the ticket has it, else the STRONG name match, else none — ONE rule for the worker, the route and
  the re-derivation. "None of these" stays a per-tab choice, never stored.
- `changed_at` moves ONLY when membership or story text moves (`storyOrMembershipMoved`); a status
  or assignee change is not a change (the ticket review would re-bill for nothing).
- `linked_at` (migration `0182`) is when the PR JOINED the ticket: written by the row's FIRST insert
  only, never by an update (`upsertTicketRow`). `ticketMembers` returns it and `changed_at` per member
  — the automatic story check's grace window restarts on both ([CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) §
  The automatic story check's clock).

## Open points — what the ticket left undecided (`tracker/open-points*.ts`, 2026-11-06)

Decisions, content or designs not final when the ticket was written ("Content depends on UCD
confirming"). A PR review is told about them and names the code that depends on each, so the
developer and their agent can chase it; they never move a verdict ([CLAUDE-REVIEW.md](CLAUDE-REVIEW.md)
§ Open points).

- **DERIVED ON READ, NEVER STORED** (`open-points.ts` `deriveOpenPoints`, ONE pure rule over what the
  worker already stores — the text-field `candidates_json` and the description): (1) the issue type's
  open-points FIELD — the field chosen in Settings, or with "Ensemble picks" ('auto') the field whose NAME
  reads "Open points" / "Open questions" (an exact name first); (2) when no field gives a point, or the
  type is set to "Description only" ('none'), an open-points SECTION of the description: a heading,
  bold label or "Label:" line reading Open points / Open questions / Outstanding / TBC / TBD / To be
  confirmed / Unresolved / Pending decisions, up to the next heading or short label. List items are
  points (a continuation line joins its item), else paragraphs; "None", "N/A" and code fences are
  skipped; ≤ 20 points of ≤ 400 characters. Every point carries its `source` (`field` /
  `description`) and the field's name. ⚠ The description is UNTRUSTED: LINEAR scans, one line at a
  time, anchored patterns with no nested quantifiers, input capped first (a test pins a hostile line).
  GitHub Issues and Linear have no field: their description's section is read.
- **THE SETTING** (`tracker_open_points_fields`, migration `0171`; `open-points-settings.ts`, the ONE
  reader/writer): per (account, workspace, site, issue type), `mode` `field` (+ `field_id`/`field_name`)
  or `none`; no row = 'auto'. Settings → Integrations → "Ticket fields" (`JiraAcFieldSettings.tsx`)
  shows an "Open points" menu beside "Criteria" on each issue-type row (`JiraAcFieldTypeRow.openPoints`:
  mode, the chosen field, the field in use). `PUT /api/workspaces/:id/tracker/open-points-fields`
  writes it: DB only, nothing re-derived or marked due (the next read derives under the new choice).
  Erased with the account; in `accountScopedTables()`.
- **SHOWN** on `GET /api/prs/:id/tracker-ticket` as `JiraTicketDetails.openPoints` (stored row, DB only).
- ⚠ **A REVIEW RUN READS THE TICKETS AGAIN — the deliberate exception to "read when received".** Open
  points change while a ticket is in flight, and a review naming a settled point as open misleads. So a
  PR review RUN (manual or auto — never a view) calls `openPointsForPr(…, {refresh: true})`
  (`open-points-pr.ts`, through `ticket-source.ts`, LAZY): the PR's detected keys (≤
  `CLAUDE_REVIEW_MAX_TICKETS`) are re-read through the worker's own `syncOnePrNow` (`force: false`: the
  workspace backoff is honoured), except a row read in the last `OPEN_POINTS_FRESH_MS` (2 min — a pair's
  second half, a quick re-run). ⚠ NON-FATAL: a failed read keeps the stored content (state `ok` +
  `error_code`), the points come from that copy and are marked `fresh: false`; the review says "from
  Ensemble's stored copy". Never throws. The TICKET review does not use open points yet.
- ⚠ **A WORKSPACE SESSION'S START READS ITS TICKET AGAIN — the same exception, for one ticket**
  (`open-points-ticket.ts` `refreshTicketForSession`, called LAZILY by `sandbox/workspace/ticket.ts`;
  [SANDBOX.md](SANDBOX.md) § The workspace mirror). A session is a RUN the reader started, never a view.
  With PRs: `openPointsForPr(…, {refresh: true})` on at most TWO of the ticket's PRs (open first), the
  ticket's own key picked. With none (a not-started ticket): the workspace's sprint list read, marked due
  and run now (the `POST /api/sprint-stories/refresh` path, waited for ≤ 20 s), the points derived from
  the refreshed `sprint_tickets` row under the workspace's choice. Never throws; a failed read is the
  stored copy (`fresh: false`).

## Ticket comments — read in the same issue read (`tracker/comments.ts`, `tracker_ticket_comments`)

The discussion under a ticket: people clarify a criterion, drop one, add one. The worker reads it in the
SAME issue read it already makes, stores it per TICKET, and the ticket review and the story docs check
are given it as discussion — never as the story.

- **READ, NO NEW CALL** (`FetchedTicket.comments`, `FetchedTicketComment`): **Jira** — `fields.comment`
  from the `fields=*all` answer (wiki markup / ADF bodies → markdown through `jira/text.ts`). Only when
  Jira cut the field short (`total` > the comments sent) does the reader make ONE more call,
  `/issue/KEY/comment?startAt=<total-20>&maxResults=20`, for the newest page; an answer with no comment
  field, or that extra call failing, leaves the comments UNKNOWN (never the oldest page, which would
  prune newer stored ones). **GitHub Issues** — `comments(last: 20)` in the one issue query (still 1
  point). **Linear** — `comments(last: 20)` on `issue(id:)` (≈ 40 complexity points). **Notion** — the one
  extra read `GET /v1/comments?block_id=<page>` (≤ 5 pages of 100; more than that, or a refused read —
  the integration lacks "read comments" — leaves them UNKNOWN), rich text → markdown. Bodies are markdown.
- **STORED PER TICKET** (`tracker_ticket_comments`, migration `0141`): `(account_id, provider,
  api_root, issue_key, comment_id)` — a ticket on five PRs has its comments once. The worker writes once
  per ticket per read (`writeTicketComments`): the newest `TICKET_COMMENTS_KEPT` (20) are upserted, each
  body cut to `TICKET_COMMENT_BODY_MAX` (4000), and the ticket's other rows deleted. A merged PR's copy
  from a stored sibling makes no read and writes no comments (they are already the ticket's).
- **THE SPRINT LIST READ WRITES THEM TOO (Jira).** Its `fields=*all` search already carries
  `fields.comment`: `toJiraSprintTicket` keeps it ONLY when WHOLE (`jiraCommentPage(…).complete`), and
  `storeSprintList` writes it per ticket. A thread cut short is left unknown — the list read never makes
  the extra `/comment` call. GitHub Projects, Linear and Notion lists carry none (`undefined`, nothing
  written); the check-time re-read below covers them.
- **FRESH AT EVERY STORY CHECK** (`tracker/comments-refresh.ts` `refreshTicketComments`, through the
  ticket source's `refreshComments`). Before a ticket review runs (manual, automatic, sprint-refresh
  started), the ticket is read from the tracker ONCE and ONLY its comments are written. The story text,
  status and fields of that answer are thrown away: a merged ticket's story stays as it merged (it is in
  the fingerprint; moving it would re-bill), an open one's is the worker's job, and `changed_at` never
  moves. The run's workspace first, then the ticket's other member workspaces: the first whose tracker
  is the ticket's site. At most once per ticket per `COMMENTS_FRESH_MS` (2 min, in memory). A workspace
  in the worker's backoff is not read; any failure keeps the stored copy. Never throws, never inside a
  transaction. The next "a run, never a view" exception after open points.
- ⚠ **POSITIVE-ANSWER RULE.** `comments: undefined` (not in the answer) writes nothing; `[]` (the
  tracker's "none") clears; a FAILED read — transient or refused — never touches them. A comment write
  failure is logged and never fails the ticket. When the last PR stops naming a ticket (the worker's key
  prune), its PRs are deleted (BOTH delete paths, `db/ticket-comments-prune.ts`) or the sprint read prunes
  a long-unseen sprint ticket, comments of tickets that NO `tracker_tickets` row AND no `sprint_tickets` row
  of the account names are deleted (a sprint ticket with no PR keeps the comments the sprint read wrote).
  Erased with the account.
- **BOTS** are STORED with `is_bot` and left out of every prompt and every list a person reads: Jira
  `author.accountType === 'app'` (Automation for Jira, Connect / Forge apps) or an automation NAME (shared
  `isAutomationCommentName`, for Server / Data Center); GitHub `author.__typename === 'Bot'`, a `[bot]`
  login, or a login the automation or review-bot vocabulary claims (`isAutomationCommentLogin`); Linear
  a comment with no `user` (an integration's); Notion an author whose `GET /v1/users/{id}` says `type: 'bot'`
  (cached an hour; a refused user read is an unknown person, not a bot) or an automation NAME.
- **WHERE THEY GO.** `ticketComments(account, ident)` (peers.ts, the ticket source) → the ticket review
  (`review/ticket-review/prompts.ts`) and the story docs check (`review/story-docs/`) get a nonce-fenced
  `TICKET COMMENTS` block, oldest first, `Author, YYYY-MM-DD:` per comment (the ticket review heads
  each with its ref, `[C3] Author, YYYY-MM-DD:` — C1 is the oldest — so a "Met outside code changes"
  verdict can cite one; [CLAUDE-REVIEW.md](CLAUDE-REVIEW.md) § Met outside code changes), at most
  `TICKET_COMMENTS_PROMPT_CHARS` (6000) — the NEWEST kept when cut, the lead line saying how many older
  were left out — and in the untrusted-text collision scan. The system prompts say: discussion, not the
  ticket; a comment may clarify or change scope when it says so plainly; a later one outweighs an earlier
  one; cite author and date when a verdict relies on one; never a requirement on its own. The sprint
  ticket checks start the same ticket review, so they get them too. The sprint briefs do NOT (their text
  hash is the sprint read's; comments would re-bill them).
- ⚠ **NOT STORY TEXT.** Comments are outside `storyOrMembershipMoved` (`changed_at`), the story hash, the
  ticket review's fingerprint and the docs check's `storyHash`. A run stores what it was given instead
  (`ticket_reviews.comments_seen {ids, count, hash}`, migration `0142`), and
  `TicketReviewState.newComments` counts the people comments since — "2 new comments since this check".
- ⚠ **A PERSON'S NEW COMMENT MAKES THE CHECK STALE ONLY WHILE IT HAS A CRITERION NOT DONE** — ONE rule,
  `newCommentsMakeStale` (tracker/comments.ts): the latest succeeded check did not see a current people
  comment AND one of its criteria is not done (shared `criterionDone`: unmet, partly met, unclear — a
  comment may settle it). A check whose criteria are all done only shows the note. Read by the states
  route (`staleBecause: ['new_comments']`), the sweeper (auto-inputs.ts: `needsRun`, a `commented` change
  that restarts the 2-minute grace window, cause `commented`), This Sprint's cards (`stale`) and its
  Refresh. The sweeper finds such tickets through `listChangedTicketIdents` (people comments stored since
  its last tick). A check from before comments were read is never made stale by them.
- **SHOWN** in the STORY VIEW, open (`components/TicketComments.tsx` `StoryComments`, the Story
  section's last block — the ticket tab, the PR's Story tab, This Sprint's tray): "Comments (n)", the
  newest 3 then "Show all n", "New since the check". They ride the story view's stored read
  `GET /api/ticket-story` (`comments`, every tracker, a ticket with no PR too) — no request of their own
  (docs/FRONTEND.md § The Story section). A Story check block's "Ticket" disclosure still shows them
  collapsed from `GET /api/prs/:id/tracker-ticket` (`JiraTicketDetails.comments`, click-gated); the story
  view's "As written in …" disclosure leaves that copy out.
- **A NEW ADAPTER** (as Notion did) plugs in by returning `FetchedTicket.comments` from its
  `reader.fetchTicket` — `{id, authorName, authorId, isBot, body (markdown), createdAt, updatedAt}`,
  `isBot` by its own rule, `undefined` when its answer did not carry them. Nothing else changes: the
  worker stores them under the ticket's `(provider, api_root, issue_key)`.

## The story's work summary — made from the STORED text, never a tracker read

`GET /api/ticket-story`'s `workSummary` (docs/CLAUDE-REVIEW.md § Work summaries) is keyed on the
ticket text AS STORED: the sprint row the story view reads, else the newest successfully read
`tracker_tickets` row. Making one never reads the tracker; a text change the worker or the sprint read
stores turns it null until an agent next looks at the story. Comments are NOT in its hash.

## The sprint list read — the ONE read not triggered by a received PR (`tracker/sprint/`)

⚠ **A deliberate exception to "read when received".** This Sprint needs the tickets of the
tracker's CURRENT sprint, and most of them have no PR yet, so no PR can trigger their read. The rule
it keeps: **a view still never calls a reader.** `GET /api/sprint-graph` only stamps
`sprint_reads.viewed_at` and kicks; the read runs in the worker.

- **Demand-gated**: a workspace is read only while `viewed_at` is within `SPRINT_VIEW_TTL_DAYS` (7),
  at most every `SPRINT_READ_INTERVAL_MS` (20 min, `next_read_at`), only when its tracker READS (the worker's population, including the automatic GitHub
  default), its call prepares (`prepareTrackerCall`) and the worker has not backed it off. ≤ 5
  workspaces per tick, at the end of `runTrackerTick`; `POST /api/sprint-stories/refresh` marks it due
  and kicks.
- **Providers** (`SPRINT_LISTERS`): Jira `project in (<keys>) AND sprint in openSprints()` through
  `jiraGetJson` (`/rest/api/3/search/jql`, one retry on Server's `/rest/api/2/search` after a 404),
  sprint names from the `gh-sprint` field; Linear each team's `activeCycle`; GitHub Issues the
  CURRENT GitHub Projects iteration (§ GitHub Projects iterations), else the nearest-due open milestone
  across the workspace's repos (never an overdue one; ≤ 20 repos per pass, `truncated` when cut); Notion the workspace's mapped current-sprint rule (§ Notion). Project keys /
  team keys are the ones seen on this workspace's stored `tracker_tickets` (+ the tracker's
  `project_keys`); none → `no_projects`.
- **The sprint's DATES** (migration `0111`, `sprint_reads.sprint_starts_at / _ends_at`): read
  off the same answers, never a second call — the Jira sprint field's `startDate` / `endDate` (Cloud
  objects; Server's `…[startDate=…,endDate=<null>,…]` string, `sprintsOf`), Linear's `activeCycle {
  startsAt endsAt }`, a GitHub iteration's `startDate` + `duration` (the end = the day after its last,
  midnight UTC), a GitHub milestone's `dueOn` as the END only. Several active sprints / cycles →
  the one holding the most read tickets (`busiestSprintDates`, ties to the earliest start). Written on
  every good read (the status fallback, or none given, clears them). The page header ("14 Oct – 27 Oct ·
  day 1 of 14") and the pace's and the sprint builder's day facts read them; the cadence window is only the fallback.
- **Fallback** when the tracker has no sprint concept or none is active: To do + In progress tickets
  touched in the workspace's reporting window (`getReportingWindow`), else the trailing 14 days. The
  `source` says which (`sprint` / `cycle` / `iteration` / `milestone` / `status_fallback` + reason).
  ⚠ Jira's JQL says `updated >= -<N>m` (a relative duration), never a date literal: Jira reads a
  literal in the token owner's profile time zone.
- **Storage**: `sprint_tickets` (keyed `(account, workspace, ident)` — they cannot live in
  `tracker_tickets`, which is keyed on a PR). A ticket the read no longer returns flips `in_sprint`
  false; one unseen for 90 days is deleted with its accepted repos. A failure records `error_code` and
  keeps the last good list (5 min retry after a rate limit, else 20 min). A workspace the worker has
  BACKED OFF is recorded the same way, with the worker's code — never skipped silently, or a first
  read would show "Reading…" for ever. After a good read the BRIEF pass runs (`review/sprint-briefs/`,
  local + AI only; docs/CLAUDE-REVIEW.md § Sprint briefs). `sprint_reads` remembers the
  `provider` + `api_root` it read; a workspace that moved tracker or site since is reset on the next
  view (no source, no read time, due now). It also stores the automatic status order (§ The status
  order) and each ticket's blocking links + status id (§ Blocking links).
- **Referenced tickets and GHOST CHAINS** (`tracker/sprint/ref-status.ts`, `sprint_ref_tickets`,
  sqlite `0106` + `0107` + `0094`): the sprint's fold (`GET /api/sprint-graph`) carries the
  tickets a sprint ticket depends on, runs alongside, builds on or replaces — inside the sprint or not —
  and follows the chain outside it (A → B → C); the Critical path view draws the ones a path names in
  "Outside the sprint". So after storing the list the read asks the tracker for them **WITH THEIR
  TEXT** (description, the workspace's criteria field, type, assignee, links):
  - **Depth 1** (`sprintReferencedKeys`, pure): every key the in-sprint rows NAME — every tracker link,
    plus shared `ticketMentionsInText` over description + criteria (a link on this site always, a bare
    key only in a project the workspace reads or the ticket's own) — minus the sprint's own keys,
    ≤ `SPRINT_REF_LOOKUP_MAX` (200). All of them, so a ticket named only as context still has its status
    and title (and the story view its text).
  - **Depth 2–3**: what a GHOST points at through an EDGE (a blocking link, or its CURRENT brief's
    depends_on / concurrent / builds_on / supersedes reference) that nothing stores yet — the graph
    fold's `missing` (`db/sprint-graph-fold.ts`, the SAME fold the page draws), bounded so the graph
    never holds more than `SPRINT_GHOST_MAX` (60) ghosts, ≤ `SPRINT_GHOST_DEPTH_MAX` (3) hops. A ghost's
    references come from its brief, written AFTER the read, so the brief pass asks for the next hop
    itself (`expandSprintGhosts` through the `setSprintGhostExpander` seam, mode `missing`: only keys
    nothing stores, never a delete) — still the read's pipeline, ⚠ never a view.
  - **The call**: Jira only (Linear, GitHub Issues and Notion look nothing up) — JQL `key in ("A-1",…)`, `fields=*all&expand=names,schema` (the same fold
    as the sprint list), `SPRINT_REF_CHUNK` (40) keys per call through `jiraGetJson` (404 → the v2
    search). ⚠ Jira answers 400 for the WHOLE query when one key does not exist, so a 400 chunk is
    BISECTED down to the lone bad key, which is dropped — `SPRINT_REF_CALLS_MAX` (16) calls per lookup.
    Linear and GitHub Issues look nothing up (not built; their sprint tickets still link to each other).
  - **The store**: a FULL lookup that finished REPLACES the workspace's rows (`depth` = hops from the
    sprint); one cut short keeps what it could not re-read; a failure never fails the read.
    `knownTicketsFor` reads them as its LAST source.

## A local branch review's ticket — "the reader asked" (`local-review/run.ts`, 2026-11-19)

⚠ **A second, LABELLED exception to "read when received".** `ensemble mcp` / `ensemble review`
(docs/CLAUDE-REVIEW.md § Reviewing a local branch) check a branch nobody pushed yet against its ticket, so no
PR can have triggered the read. The ticket is read ONLY on that reader's request — the `ticket` argument, else
the workspace's own detection (`extractTicketKeys` with its `project_keys` on the branch name and the commit
subjects; without project keys only upper-case keys in a subject, never the branch, and the run says "pass the
ticket") — through `sandbox/workspace/ticket.ts readSessionTicket` (the session's FRESH read, then the story
view's fold), on the workspace's site (`db/stories.ts workspaceSite` → `trackerTicketIdent`). It WRITES nothing
to the tracker and nothing to `ticket_reviews`; a view still never calls a reader.

## GitHub Projects iterations — GitHub Issues' first sprint source (`tracker/sprint/github.ts`)

A team that plans in GitHub Projects (v2) keeps its sprint in an ITERATION field, not a milestone. The
GitHub lister tries, in order: (1) the current iteration, (2) the nearest-due open milestone, (3) the
status fallback. `source.kind` says which (`iteration` / `milestone` / `status_fallback`).

- **WHICH ITERATION.** The SCAN (`LimnSprintIterationScan`, one query per repo, the same ≤ 20 repos):
  each repo's `SPRINT_ITERATION_SCAN_ISSUES` (50) most recently updated issues, open or closed, with
  `projectItems(first: 5, includeArchived: false)` and their iteration field values. A value is CURRENT
  when its `[startDate, startDate + duration days)` holds today (UTC day). Several current → the one on
  the most distinct scanned issues (key: project + field + iteration), ties to the earliest start, then
  the first seen (`pickIteration`, pure). A closed project never counts. None current → milestones.
- **ITS TICKETS** (`LimnSprintIterationItems`): the picked project's items, pages of 50, each item's
  `fieldValueByName(<the field>)`. Kept: items in THAT iteration, not archived, whose content is an
  ISSUE in one of THIS workspace's repos (a PR, a draft, another workspace's or another org's issue is
  left out — the scope is the workspace), open AND closed (a closed issue is the sprint's done work),
  folded by the same `toGithubSprintTicket`, `sprintName` = the iteration's title. Nothing of this
  workspace's left in it → milestones.
- **BOUNDS.** ≤ 20 scan queries + ≤ `SPRINT_ITERATION_ITEMS_MAX` (500) items (10 pages) per read, on the
  read's own cadence only (a view never reads). More items, or `SPRINT_TICKETS_MAX` tickets, → the read
  says `truncated`. A token without the scope costs ONE query: the scan stops at the first refusal.
- **SOURCE + DATES.** `{kind: 'iteration', provider: 'github', name, project, field, startsOn, endsOn,
  repos}` (`startsOn`/`endsOn` YYYY-MM-DD, `endsOn` the day after the last); the stored dates are the
  iteration's (`dates`), so the header reads "26 Oct – 8 Nov · day 7 of 14". Titled by the iteration's
  own name (`sprintSourceTitle`).
- ⚠ **THE SCOPE.** Projects need `read:project`, which `gh auth login` does not grant. A missing scope
  (`INSUFFICIENT_SCOPES`, or a message naming `read:project` — thrown with no data or returned beside
  partial data), FORBIDDEN, NOT_FOUND or an HTTP 403 / 404 on a Projects call is NEVER an error: the
  read falls back to milestones SILENTLY (`projectsGraphql`, which returns the refusal instead of
  throwing; a rate limit is still the reader's 429, a 401 still `unauthorized`, anything else still
  transient). Only a missing scope is REMEMBERED: the milestone / status-fallback source carries
  `projectsAccess: 'needs_scope'`, and This Sprint shows ONE muted line — "Run `gh auth refresh -s
  read:project` to use your GitHub Projects iterations." with a copy button (shared
  `needsGithubProjectsScope`, `GITHUB_PROJECTS_SCOPE_COMMAND`). Nothing is stored about the token; the
  next read after `gh auth refresh` simply finds the iteration.
- **SETTINGS → FEATURES.** A stored `iteration` source counts as a sprint source
  (`db/feature-gates.ts` `isSprintSource`), so This Sprint's default turns on for a new install —
  before any read too, through the probe below.
- **THE DEMO.** The third workspace, Admin (`acme/admin-console`, no tracker chosen → GitHub Issues by
  default), reads "Sprint 14" of a fictional "Admin roadmap" board through the real read, the GraphQL
  faked at `TrackerContext.github` (`scripts/seed-demo-github-iteration.ts`).

## The sprint-source probe — This Sprint appears by itself (`tracker/sprint/probe.ts`)

Settings → Features shows This Sprint on a new install once a sprint source exists (`hasSprintSource`).
A GitHub milestone or iteration is seen by the sprint read — which runs only once the tab is OPENED —
so a GitHub-Issues-only install would never show the tab by itself. The PROBE asks GitHub, cheaply and
in the background, whether there is anything to show. ⚠ **A view never triggers it**: it runs only at
the end of the worker's `runTrackerTick`, after the sprint read tick; `GET /api/me` and
`GET /api/sprint-graph` read its stored answer, never GitHub.

- **Who**: a workspace whose EFFECTIVE tracker is GitHub Issues (stored, or the automatic default) with
  NO successful sprint read (`sprint_reads.read_at` NULL — once a read exists, its source is the
  answer), of an account that is not an existing install (whose defaults show everything anyway); its
  call prepares and the worker has not backed it off.
- **How often**: once per workspace per `SPRINT_PROBE_INTERVAL_MS` (6 h, `probe_checked_at`), never
  probed first; ≤ `SPRINT_PROBE_WORKSPACES` (2) workspaces per tick; ≤ 20 repos each (repos that use
  Issues first).
- **What**: cheapest first, stopping at the first hit — each repo's open milestones (the read's
  `LimnSprintMilestones`; one due today or later counts, undated and overdue ones do not), then each
  repo's iteration SCAN (the read's `LimnSprintIterationScan`; a CURRENT iteration counts). A token
  without `read:project` ends the iteration half SILENTLY — milestones only. No ticket is listed.
- **Stored** (migration `0157`): `sprint_reads.probe_checked_at` + `probe_source_json` (the
  `iteration` or dated `milestone` source, or NULL). The probe may CREATE the row with `viewed_at` =
  epoch 0, so the demand gate is unchanged. A failed probe (rate limit, network) stamps the attempt and
  keeps the last answer. `hasSprintSource` counts the answer only while `read_at` is NULL.

## Blocking links — read in the same issue read (`blocked_by_json`)

The links a ticket WAITS ON, stored on both `tracker_tickets` and `sprint_tickets` as
`blocked_by_json` (shared `TicketLinkBlocker[]`: the linked issue's key, title, status + category, the
relation phrase from THIS ticket's side, and an https browse URL; ≤ 20). Migration migration `0103`. They feed the "Blocked" story issue (docs/CLAUDE-REVIEW.md § Story issues). No extra call:

- **Jira** — `fields.issuelinks` from the `fields=*all` answer the reader and the sprint list already
  make (`blockedByOf`, `jira/client.ts`). A link carries the OTHER issue on one side: `inwardIssue` →
  the phrase is `type.inward` ("is blocked by"), `outwardIssue` → `type.outward` ("depends on"). Kept
  iff shared `isBlockingRelation(phrase)` (the ONE predicate: "is blocked by", "depends on", "requires",
  "waits on"…; never "blocks", "is depended on by", "relates to"). Jira inlines the linked issue's
  summary and status, so the link needs nothing more.
- **Linear** — `inverseRelations` (another issue's relation TO this one) with `type: "blocks"`: the
  other issue blocks this one. 20 per issue on the one-issue read, 10 on the sprint list (complexity).
- **GitHub Issues** — none (`blockedBy: null`); a GitHub ticket is "Blocked" only from its text.
- **Notion** — the mapped "Blocked by" relation (to the same database): ≤ 10 linked pages read
  (`GET /v1/pages/{id}`) for their Unique ID, title and status; a linked page of another database is
  skipped. No relation mapped → `null`.
- ⚠ **POSITIVE-ANSWER RULE** (`store.ts` `linkColumns`, shared by the worker and the sprint read): an
  answer without the field leaves the stored value; `[]` clears it; a refused read clears it with the
  rest of the content. A link change is NOT story text — `changed_at` does not move.
- A linked blocker whose status category is `done` is kept (shown as finished) but never raises the
  issue; the fold decides that, not the read.
- `status_id` (both tables) stores the tracker's own status id (Jira `status.id`, Linear state id) —
  a board's column order is written in ids. GitHub has none.

## The status order and buckets — This sprint's columns (`sprint_reads.status_order_json`)

Statuses are per project and per tracker, so nothing hard-codes a name. The sprint list read stores the
AUTOMATIC order (shared `SprintStatusAutoOrder`) with the list. Every status sits in ONE **bucket**; a
bucket has an id, a name (≤ 24 characters) and a **meaning** — one of the six stages Not started, In
progress, Code review, Product review, Complete, Cancelled (`SPRINT_STAGES`; Code review's id stays
`in_review`, because stored settings and snapshots carry it). A ticket's `stage` is its bucket's meaning,
so every reader of `stage` works whatever the buckets are.

- ⚠ **ONLY COMPLETE MEANS DONE** (owner, 2026-11-15). Cancelled (`'cancelled'`, after Complete) is work
  closed WITHOUT being delivered — "Won't do", "Duplicate", GitHub's "Closed as not planned". It is never
  counted as complete (pace, briefs, Releases) and never as live work (pace `live`, open dependencies,
  chains, "waiting"). Every reader asks shared `sprintStageIsComplete` (`=== 'done'`) or
  `sprintStageIsOpen` (neither), never a category.
- **Automatic** (`buckets: null`): six buckets, one per stage (id = the stage, named
  `SPRINT_STAGE_LABEL`), each status in the bucket of its automatic stage (below). "Won't do" is a
  done-category status whose name reads as cancelled, so it lands in Cancelled.
- **The workspace's buckets** (`workspaces.sprint_statuses` = `{version, buckets, mergedColumn}`,
  `db/sprint-status-settings.ts`, `PUT /api/sprint-stories/statuses`, edited from This Sprint's gear):
  1–10 buckets in reading order; meanings must be NON-DECREASING (two Code review buckets are fine, a Not
  started bucket after a Complete one is not — so Cancelled buckets follow the Complete ones or come
  last, said as "Cancelled buckets come last, so “X” cannot come after “Y”."); a status in at most one bucket; ≤ 60 statuses in all.
  Every refusal is ONE plain sentence from shared `sprintBucketsProblem`, which the editor runs before
  Save and the route returns as the 400's `message`. ⚠ Placement beats category. ⚠ A status no bucket
  names (new on the board since) keeps its automatic stage and joins the FIRST bucket with that
  meaning; with none, the bucket of the nearest EARLIER meaning (never more progress than the status
  shows), else the nearest later one; either way it is `auto: true` and the editor marks it "not placed
  yet".
- **Product review is a first-class bucket** (since 2026-10-19; it replaced the DERIVED "Merged, not
  signed off" column, id `merged`, which is gone — `merged` is still refused as a bucket id). It holds
  QA, UAT, PO and other sign-offs: the statuses the workspace places there, and automatically the names
  that read that way. Columns are now exactly the buckets (`sprintColumnsOf`; `SprintColumn` lost
  `derived`).
- **The merge rule** (`mergedColumn`, default on — the key kept its old name): a ticket whose bucket
  means Code review and that has ≥ 1 merged PR and none open (closed unmerged ones ignored) is DRAWN in
  the FIRST Product review bucket (`mergeRuleTarget`); with no such bucket, it stays put. ⚠ Only Code
  review moves — an In progress ticket with everything merged stays In progress (user decision; the old
  derived column took both). ⚠ Its `stage` and `bucketId` stay its status's; only
  `SprintGraphNode.column` moves, computed ONCE in the graph fold (`sprintColumnOf`). The pace's
  `productReview` counts both kinds; Out of step no longer lists such a ticket as "in code review with its
  code already merged".
- **Stored values are converted on read, no migration**: `{sections}` (per-stage lists) and the older
  `{order, deliveredFrom}` become buckets named `SPRINT_STAGE_LABEL`; ⚠ any stored value WITHOUT
  `version: SPRINT_STATUS_SETTINGS_VERSION` (saved before Product review) is read with a Product review
  bucket added after its last Code review bucket (else after the last In progress one, else before the
  first Complete one; not when it already has ten buckets or the name is taken), which takes that Code
  review bucket's statuses whose names read as Product review; a Code review bucket named exactly "In
  review" reads as "Code review" (`withProductReview`). Nothing is written until the reader saves; a
  saved value carries the version, so a Product review bucket the reader removed stays removed.
  ⚠ **Cancelled the same way** (`SPRINT_STATUS_SETTINGS_VERSION` 3, since 2026-11-15): a stored value
  of an OLDER version (2, or none — after its Product review) is read with a Cancelled bucket APPENDED
  after the last Complete bucket (`withCancelled`; id `cancelled`, numbered when taken), holding the
  Complete buckets' statuses whose names read as cancelled — only when it has ≤ 9 buckets and no bucket
  is already called "Cancelled"; otherwise those statuses stay in Complete. Read-time only; Save stores
  version 3, after which a removed Cancelled bucket stays removed (a cancelled-named status no bucket
  names then joins the nearest earlier bucket, Complete). Only the new shape may be POSTED. The default (`SPRINT_STATUS_SETTINGS_DEFAULT`, `{buckets: null, mergedColumn: true, showCancelled: false}`) is stored as NULL.
  ⚠ **THE CANCELLED COLUMN IS HIDDEN BY DEFAULT** (`showCancelled`, version 4, owner 2026-11-23): the
  Cancelled bucket still EXISTS (it holds its statuses, so a cancelled ticket keeps `stage: 'cancelled'`
  and counts as it did — pace, `isClosed`, the release check, never Complete); only
  `SprintStatusLayout.columns` leaves it out (`drawnColumnsOf`) and the board draws no card for it
  (`lib/laneBoard.ts` `onDrawnColumns`). ⚠ Removing the bucket instead would move cancelled statuses
  into Complete. The settings stored NULL for "automatic" could not tell default from chosen, so the
  version decides: a value stamped 3 reads `showCancelled` ON only when its SAVED buckets include a
  Cancelled one (the reader saved that column); automatic, version < 3 (Cancelled only added at read
  time) and the retired shapes read OFF; version 4 stores the switch. The sprint paths' input lists
  EVERY bucket (`sprintColumnsOf(statusLayout.buckets)`), so the switch never moves its hash.
- "Coding begins" / "Coding ends" = the first status of the first In progress / Code review bucket
  (else the first Product review one), derived.

- **Jira** (`tracker/sprint/jira.ts`): the board of the active sprints holding the most tickets
  (`boardId` on a Cloud sprint object, `rapidViewId=` in an old Server string) →
  `GET /rest/agile/1.0/board/{id}/configuration` (`columnConfig.columns[].statuses[].id`, column
  order) + `GET /rest/api/2/status` (id → name + category). Two calls per list read, through
  `jiraGetJson`; unknown ids are dropped. The status fallback has no board → null.
- **Linear**: the teams' workflow `states` (read in the teams query) by type (triage / backlog /
  unstarted → started → completed / canceled), then `position`; several teams concatenate, active-cycle
  teams first, names deduped. A `canceled`-type state carries `cancelled: true` on the stored order, so
  it is Cancelled whatever its name (an order stored before that is read by name).
- **GitHub Issues**: Open, then the closed names. The closed state reason IS stored, in the status name
  (`githubStatus`: "Closed", "Closed as not planned", "Closed as duplicate"), so "not planned" and
  "duplicate" read as Cancelled by name and a plain "Closed" stays Complete. Projects v2 status is NOT
  stored on tickets, so it is not read.
- **Notion** (`notion_status`): a `status` property's options in GROUP order (To-do → In progress →
  Complete, each group's own option order); a mapped `select`'s options by their mapped category, then
  Notion's order. From the database schema — one call, `{ fresh: true }`.
- ⚠ **AN ORDER FAILURE NEVER FAILS THE LIST.** A failed board read returns `statusOrder: undefined`
  (the stored order stands) and a code that is logged; `null` (no board) clears it, and the page falls
  back to category then name.
- **The automatic stage**: category `new` → Not started; `done` → Cancelled when the tracker marks the
  state cancelled (Linear) or its NAME reads as cancelled (shared `SPRINT_CANCELLED_STATUS_RE`, only ever
  asked of a done status: won't do / wont do / won't fix / will not do, cancelled / canceled, rejected,
  declined, duplicate(d), abandoned, obsolete, not doing, not planned, invalid), else Complete. Jira and
  Notion are by name. A status the layout does not know falls back the same way. An in-progress status is
  Product review when its NAME reads as QA / test / sign-off / release (`SPRINT_PRODUCT_REVIEW_STATUS_RE`,
  checked first: "Ready for QA", "In Test", "UAT", "In PO Review", "Awaiting Deployment", "Release"…);
  else Code review when its name reads as review (`SPRINT_REVIEW_STATUS_RE`: "Code Review", "In
  Review", "Ready for review") or it sits at or after the PR-evidence
  boundary — the first in-progress status where at least 60% of the tickets with a PR have every PR
  merged and none open, with at least 2 such tickets (`SPRINT_DELIVERED_MIN_*`); else In progress. Evidence = `tracker_tickets` (state `ok`, this workspace and site) ⨝
  `pull_requests`, closed-unmerged PRs ignored; a ticket's status is the sprint row's where it is in the
  sprint, else the freshest of its stored rows and any out-of-sprint sprint row — and ⚠ only when read
  AT OR AFTER its last merge (the worker stops re-reading a merged ticket, so an older "In Code Review"
  would drag the split earlier). The boundary is found over the AUTOMATIC order
  (`db/sprint-status-layout.ts` `inferReviewFrom`, `loadSprintStatusEvidence`).

## The status change — A TRACKER WRITE (`tracker/status-change.ts`)

Ensemble writes to a tracker in exactly THREE places, each a reader's press: this one and the build plan's
ticket update (§ The ticket update, which passes THIS gate), both Jira; and the assignee change (§ The
assignee change), on Jira, GitHub Issues and Linear. The status change is
**the Jira status transition the reader picks** from
the story view's status chip (`components/Ticket/TicketStatusPicker.tsx`, mounted by the story view's
one stack header — so the story TAB and This Sprint's story TRAY share it). Jira only; GitHub Issues,
Linear and Notion show the status chip as before (⚠ Notion is READ-ONLY: nothing calls a Notion write). Nothing else writes — no worker, no automation, no retry,
no confirm step (the reader picks the status by name, and it changes AT ONCE). The old per-ticket
write-back (`tracker/write/`, `tracker_writes`) stays removed (2026-10-12, migration `0107`).

- **The list** — `GET /api/ticket-status/transitions?workspace=&ident=` → `TicketTransitionsResponse`.
  Made when the picker OPENS, never on mount (`useTicketTransitions`, `enabled: open`, `gcTime: 0`):
  `GET /rest/api/2/issue/{key}/transitions?expand=transitions.fields` (v2, like every other call, so
  Server / Data Center work too). Only what can be made without Jira's own form is listed:
  `isAvailable: false` is dropped, and so is any transition with a REQUIRED field that has no default
  (Ensemble fills no fields). Jira lists NOTHING both when the workflow has nowhere to go and when the token
  may not transition, so an empty list costs ONE more call (`/rest/api/2/mypermissions?…
  &permissions=TRANSITION_ISSUES`) → `canTransition: false` → "Your Jira token cannot change this
  issue." (shared `TICKET_STATUS_NO_PERMISSION`); a failed or silent check is `null` → "Jira offers no
  other status from here." The SPA also hides a transition into the CURRENT status.
- **The change** — `POST /api/ticket-status?workspace=` `{ident, transitionId}` →
  `TicketStatusChangeResponse`: `POST …/transitions {transition:{id}}` (`jiraPostJson`, the same guard
  as every Jira call), then **SETTLE**: `GET …/issue/{key}?fields=status` and write the status Jira
  reports (name, category, and the status id only when sent) to every stored row of the ticket IN THIS
  ACCOUNT — `tracker_tickets` on that site (every PR, every workspace), `sprint_tickets` and
  `sprint_ref_tickets` by ident. `changed_at` does not move (a status is not story text). A failed
  re-read answers `status: null` (the change WAS made) and marks the PR rows due (`next_check_at` = 0),
  so the worker reads them at its next pass. The SPA writes the answer into the story view's two
  caches at once, then refetches `ticket-prs`, `ticket-story`, the sprint graph + token, `ticket-links`
  and `jira-ticket`.
- ⚠ **STILL NOT A TRACKER PROXY.** Both routes refuse (`404 TicketNotFound`, before any Jira call) an
  ident that does not parse, names another site than the workspace's Jira, or names a ticket Ensemble holds
  NO row for in this account (a PR's `tracker_tickets` row, or this workspace's `sprint_tickets` /
  `sprint_ref_tickets` row). A workspace whose tracker is not Jira → `400 NotJira`. `transitionId` is
  schema-checked (`^[A-Za-z0-9_-]{1,64}$`).
- **Refusals are our own sentence**, `502 {error:'JiraError', code, message}`: 403 → "Your Jira token
  cannot change this issue."; a POST's 400 (Jira's answer for a refused transition) → "Jira refused this
  change."; everything else → `jiraErrorMessage`. The SPA keeps it as one line beside the chip until the
  next pick. The log carries account, workspace, code and HTTP status — never Jira's body.
- **Rate tier** `[search, read]` on both (they spend the customer's Jira quota). `verify:isolation`
  pins the settle (a key both accounts hold moves only the caller's rows) and the gate (a ticket only
  the other account holds → 404).


## The ticket update — THE OTHER TRACKER WRITE (`tracker/ticket-update.ts`; + Build end to end's comment)

Owner decisions 2026-11-08 (it replaces "Ensemble does NOT update the tracker" in STORY-BUILD.md § Plan
first) and 2026-11-12 (THE WHOLE TICKET): after planning, the plan panel's ticket review
(`StoryBuild/TicketUpdatePanel.tsx` `TicketReview`) shows the WHOLE ticket — description AND acceptance
criteria — seeded with the plan's draft, else the current text; the reader edits it, sees what changes,
and writes it with ONE **Update ticket** press. Jira only; on GitHub Issues, Linear and Notion the boxes
stay editable and copyable ("Updating the ticket works with Jira only. Copy the text instead.").

- **Where the criteria live** — ONE rule, `tracker/ac-location.ts` (`acLocationOf` pure, `storedTicketText`
  over the stored rows: the TEXT from the freshest row — `tracker_tickets` of any workspace (the same
  ticket) or this workspace's `sprint_tickets` row; the LOCATION only from THIS workspace's freshest row,
  since the AC field choice is per workspace (no row here ⇒ the description alone decides):
  a custom field (or another tracker's own place: `<p>:sub_issues`, `notion:property`) ⇒ `field`; else an
  AC section in the stored description (shared `findAcSection`: an ATX heading or a bold label line —
  Jira's `*Acceptance Criteria:*` — named "Acceptance criteria" / "AC", else, only when no such section
  exists, "Criteria" / "Definition of done"; "Acceptance testing" is not one) ⇒ `description` + its heading; else a GitHub / Linear / Notion body rule
  (`<p>:heading`, `<p>:task_list`, cut out of the stored description) ⇒ `description`; else `none`. The
  planning agent is told it (TICKET.md "Acceptance criteria as written in the ticket", docs/SANDBOX.md §
  The ticket) and the panel labels the box by it. ⚠ The READ side (`tracker/ac.ts`: "Acceptance criteria"
  as a heading or a bold / colon label) is a separate rule and stays as it is: broadening it would move
  stored criteria.
- **The layout** — shared `ticket-layout.ts`: `ticketLayoutOf` (headings in order, the list style —
  numbered / bulleted / checklist / GIVEN-WHEN-THEN / table / paragraphs / mixed — and GIVEN / WHEN /
  THEN), `compareTicketLayout` (a dropped or moved heading, a changed list style, lost GIVEN / WHEN /
  THEN; ≤ 6 plain lines). The agent is told to keep it; the host stores the check on the revision
  (`ticketUpdate.layoutProblems`, plan-verify.ts) and the panel runs the SAME fold live on the reader's
  edit. ⚠ It is ADVICE, never a gate: a plan is never refused for it and the button never disables.
- `GET /api/ticket-update/current?workspace=&ident=` → `TicketUpdateCurrent {workspaceId, ident, jira,
  description, acceptanceCriteria, acLocation, readAt}` — the stored copy (markdown), DB only; criteria in
  the description answer the section's body. No stored row in this account → `404`. Tier `read`.
- `POST /api/ticket-update?workspace=` `{ident, description, acceptanceCriteria}` → `TicketUpdateResponse
  {…, updated, criteriaField, criteriaWritten: 'field' | 'description' | null}`. Each field is the WHOLE
  new text (markdown) or `null` (leave it); the SPA sends ONLY the fields that differ from the current
  text; both null → `400 NothingToUpdate`. ⚠ The body schema is a TYPE UNION (`['string','null']`),
  never `anyOf`: Fastify's coercion turns a null into `""` under `anyOf`, which would blank the field.
- **The gate is the status change's** (`statusGate`, its not-Jira sentence swapped): this workspace's
  Jira site, a ticket Ensemble holds a row for in this account, a usable token — refused before Jira is called.
- **The description** is markdown in Ensemble (`jiraWikiToMarkdown` on read), so it goes back as wiki markup
  (`jira/text.ts markdownToJiraWiki`; the round trip is pinned by `jira/md-wiki.test.ts`).
- **The criteria go where the ticket keeps them**:
  - **a custom field** — its FORMAT is read at press time from `GET /rest/api/2/issue/{key}/editmeta`
    (`criteriaFieldFormat`): a `…:textarea` custom field or a system string field ⇒ `markdownToJiraWiki`
    (the stored criteria are markdown, `jira/candidates.ts candidateText` — the old VERBATIM write put
    markdown into Jira and was a bug); a one-line `…:textfield` ⇒ `plainOneLine` (markers stripped, one
    line), over 255 characters ⇒ `400 CriteriaTooLong` (`TICKET_UPDATE_FIELD_ONE_LINE`); any other type,
    or a field not on the edit screen ⇒ `400 CriteriaFieldNotEditable` (`TICKET_UPDATE_FIELD_NOT_EDITABLE`).
    Both refusals come BEFORE the PUT. REST v2 takes wiki strings for rich-text fields on Cloud and
    Server alike, so Ensemble never writes ADF (only a move to REST v3 would need it).
  - **the description** — with a description sent in the same press: spliced into its criteria section
    (shared `spliceAcSection`: the heading or label line kept, the body replaced, fenced code skipped) and
    the whole description written from the reader's text. CRITERIA ONLY: ⚠ never rebuilt from Ensemble's
    stored copy (lossy markdown: `jiraWikiToMarkdown` drops colours, panels, images and table-cell
    breaks); ONE live `GET …/issue/{key}?fields=description`, and `jira/text.ts spliceWikiAcSection`
    replaces ONLY the criteria block of that wiki text (`findWikiAcSection`: the same section rule over
    `hN.` headings and `*Label:*` lines, `{code}` / `{noformat}` skipped) — every other byte kept. A
    description Jira does not answer as text ⇒ `400 CriteriaFieldNotEditable`, before the PUT.
    `criteriaWritten: 'description'`.
  - **nowhere** — appended to the description under `## Acceptance criteria` / `h2. Acceptance criteria`
    (the same two ways). `NoCriteriaField`
    (`TICKET_UPDATE_NO_CRITERIA_FIELD`) is no longer answered; the constant stays for old clients.
- ONE `PUT /rest/api/2/issue/{key}` `{fields}` (`jiraPutJson`, the same guard as every Jira call), then
  the PR rows are marked due (`next_check_at` = 0). The build's Approve and start reads the ticket live
  (`readSessionTicket`), so the build gets the new text. Refusals are the status change's sentences
  (403 → `TICKET_STATUS_NO_PERMISSION`, 400 → "Jira refused this change."). No worker, no automation,
  no retry (`retry: false`); the SPA asks once ("Replace the ticket's … in Jira?", naming only what
  changes). ⚠ The ONE other caller is "Build end to end" (STORY-BUILD.md § Build end to end): the reader's
  one press there is the consent, spent ONCE — its ticket step (`coding/story-build/end-to-end.ts`, claimed,
  never retried) calls the same writer, now the exported `writeTicketUpdate` (the route is a thin wrapper),
  with the same diff rule (shared `ticketUpdateBody`), and then posts ONE comment through `postTicketComment`
  (`POST /rest/api/2/issue/<key>/comment`, wiki markup, behind the same `statusGate`, under the reader's Jira
  login: the PRs, a short plain summary and the lines removed and added, in plain English — no tool name). The status is never changed there. The review loop itself never
  writes the tracker. Rate tier `[search, read]` (the editmeta / description read is inside the same press).
- **The draft is untrusted.** `markdownToJiraWiki` passes wiki markup through as typed, so plan-verify
  ESCAPES (`neutraliseNewWikiMarkup`, a backslash) every Jira mention (`[~accountid:…]`, `[~name]`) or
  macro (`{html}`, `{panel}`, `{color}`, `{include}`, `{iframe}`) in the agent's draft that the stored
  ticket text does not already hold, and adds one line to `layoutProblems` ("The draft had a Jira mention
  or Jira markup the ticket does not have. Ensemble writes it as plain text.").

## The assignee change — THE THIRD TRACKER WRITE (`tracker/assignee.ts`)

Owner decision 2026-11-10: the story view's assignee (`components/Ticket/TicketAssigneePicker.tsx`, mounted
by the one stack header's `TicketPeopleAndStatus`, so the story TAB and This Sprint's story TRAY share it)
is a menu of the people the tracker lets this ticket be assigned to, plus "Unassigned". **Jira, GitHub
Issues and Linear** (shared `TICKET_ASSIGN_PROVIDERS` / `canAssignTickets`). ⚠ **Notion has no picker**:
Ensemble writes nothing to Notion (an internal integration is usually read-only, and a people property offers
no list of who may hold it); the routes answer `400 CannotAssign` with that sentence.

- **The list** — `GET /api/ticket-assignees?workspace=&ident=` → `TicketAssignablesResponse` (`{id, name,
  detail, avatarUrl}`, sorted by name, ≤ `ASSIGNABLES_MAX` (500), `truncated`). Made when the picker OPENS,
  never on mount (`useTicketAssignables`, `enabled: open`). Kept IN MEMORY per (account, workspace,
  provider, site, scope) for `ASSIGNABLES_TTL_MS` (10 min), so reopening costs nothing; nothing is stored.
  - **Jira**: `GET /rest/api/2/user/assignable/search?project=<key prefix>` (plus `&username=` on Server /
    Data Center, which searches by it), pages of 100 until an EMPTY page (Cloud may answer fewer than
    `maxResults` while more exist), ≤ 5 pages. Inactive users and `accountType: 'app'` are dropped. The id
    is `acc:<accountId>` (Cloud) or `name:<username>` (Server). Scope = the project.
  - **GitHub Issues**: `repository.assignableUsers` (GraphQL, the account's token), ≤ 5 pages of 100.
    `name` = the LOGIN (what the reader stores as the assignee), `detail` = the full name. Scope = the repo.
  - **Linear**: `issue(id: KEY).team.members`, active only, ≤ 5 pages. `name` = the display name, else the
    full name (the reader's rule). Scope = the team key.
- **The change** — `POST /api/ticket-assignee?workspace=` `{ident, assigneeId}` (null = unassign; the body
  schema is a TYPE UNION, never `anyOf`) → `TicketAssignResponse {assignee}`. ⚠ A non-null id must be ON
  THE TRACKER'S LIST (the cached one, else read now), else `400 UnknownAssignee` before any write.
  - Jira: `PUT …/issue/{key}/assignee` (`jiraPutJson`) `{accountId}` / `{name}`; unassign sends
    `{accountId: null}` on Cloud (`*.atlassian.net`, `*.jira.com`) and `{name: null}` elsewhere. Then
    `GET …?fields=assignee`.
  - GitHub: one query for the issue's node id and current assignees, then ONE mutation document
    (`removeAssigneesFromAssignable` the others + `addAssigneesToAssignable` the pick). ⚠ The pick becomes
    the ONLY assignee (Ensemble shows one). The reader's own press: nothing is ledgered.
  - Linear: `issueUpdate(id: KEY, input: {assigneeId})`; the answer carries the new assignee.
- **SETTLE** (`writeTicketAssignee`): the assignee the tracker reported goes to every stored row of the
  ticket IN THIS ACCOUNT — `tracker_tickets` on that site (name, account id, avatar), `sprint_tickets` and
  `sprint_ref_tickets` by ident. `changed_at` does not move. A failed Jira re-read stores WHO WAS PICKED
  (the 2xx is the tracker's positive statement) and marks the PR rows due.
- **The gate** (`assignGate`) is the status change's, for any assigning provider: the workspace's EFFECTIVE
  tracker (the GitHub default included), the ident on its site, a row Ensemble holds in this account — else
  `404 TicketNotFound` before any call. Refusals are our own sentence (`502 TrackerError`): 403 → "Your
  Jira token / Your GitHub account / The saved Linear key cannot assign this issue."; a refused write →
  "<Tracker> refused this change."; else the reader's own `errorMessage`.
- **The SPA is OPTIMISTIC**: the pick shows at once in the story view's two caches (`ticket-prs`,
  `ticket-story`) and is put back on failure, the refusal one line beside the trigger; on success the
  sprint graph + token, `ticket-links` and `jira-ticket` refetch. The choices are one pure fold
  (`lib/ticketAssignees.ts` `assigneeChoices`: Unassigned first, then the current assignee; typing narrows
  by every word without case or accents; ≤ 50 drawn).
- `GET /api/ticket-prs`' ticket carries the freshest PR row's `assignee` (absent from an older server), so a
  ticket with PRs but no sprint row shows its assignee too (`storyViewTicket`: the LEAD row's, null included).
- Rate tiers: the GET `[search, read]`, the POST `[search, github_write]` (on GitHub Issues it is a GitHub
  write). `verify:isolation` pins the gate and the settle. No worker, no automation, no retry.

## The release comment — A FOURTH TRACKER WRITE, and Confirm's re-read (`releases/create.ts`)

Owner decision 2026-11-14 ([RELEASES.md](RELEASES.md) § Releases tab 5–6). "Create release…" in This
Sprint → Releases is the reader's press, and it does two tracker things:

- **Confirm's re-read — a deliberate exception to "read when received, never when viewed".** Before
  anything is written, EVERY ticket in the scope of the chosen candidates (the dialog's snapshot ∪ the
  scope now, a ticket the tracker could not give included) is read again from the tracker in ONE batch (§ Batched status reads — Jira: one search per 100 keys;
  `releases/create.ts` `rereadTicketStatuses`), so the rows the check reads are the tracker's answer at the
  press. A ticket that does not answer is a change; any change (a ticket left Complete, a PR opened for
  it, a moved candidate, a moved version tag on GitHub) stops Confirm and NOTHING is written. Only the press reads:
  the Releases tab and the dialog's preview read the stored rows (a view still never calls a reader).
- **Refresh's re-read** (`POST /api/releases/refresh`, `releases/refresh.ts`) — the same exception, the
  tab's Refresh press: the tickets that are not Complete, not read yet, or that the tracker could not give
  (not found, no access, failed), ≤ 500, in ONE batch (§ Batched status reads). Needed because the worker is
  MISSING-ONLY for a merged PR (it never TTL-refreshes one), so a ticket moved to Done after its PRs merged
  would otherwise wait for the scan's TTL. Tier `search`.
- **RELEASE-RANGE TICKETS — read in BATCHES when the scan RECEIVES the range** (owner decision 2026-11-15,
  the one history pass). A range can name merged PRs of ANY age, and most are only LIGHT records from the
  history read (`release_range_prs`, no `pull_requests` row), so the worker (keyed per PR) does not read
  them: its release priority set is REMOVED. THE detection rule (`detectKeysWithAccess` over
  `db/release-check.ts` `releasePrDetectInput` — the stored row when there is one, else the light record's
  title + head branch) names the keys; the scan reads the statuses of those not read yet, failed and due,
  or older than 10 min (`releaseTicketKeysOwed`) through § Batched status reads, into
  `tracker_ticket_status`. A ticket with no read yet is `not_read`: "checking" (its tag waits for it). A
  ticket the tracker could not give NEVER blocks (owner, 2026-11-16 — docs/RELEASES.md § Simple rule):
  `not_found` / `no_access` are LISTED under the tag ("FIN-123 not found") for the reader to check; a
  batched read that FAILED is retried and stays "checking" until 3 failures in a row
  (`RELEASE_TICKET_FAILS_MAX`), then is listed as "could not be read: the tracker did not answer" and stops
  blocking. A workspace whose tracker cannot read at all (no reader, no credential) lists a `not_read`
  ticket ("the tracker cannot read it") rather than checking forever.
- **Batched status reads** (`tracker/ticket-status.ts` `readTicketStatuses`) — many tickets' STATUS for one
  workspace with no PR in hand, through the workspace's access and `prepareTrackerCall` (the sealed token).
  A reader with the optional `readStatuses` reads in bulk — JIRA (`tracker/jira/statuses.ts`): `GET
  /rest/api/3/search/jql` (404 → `/rest/api/2/search` for the rest), JQL `key in (A-1, B-2, …)` with ≤ 100
  keys, `fields=status,summary,issuetype,assignee` (the type and assignee are stored for the Releases ticket
  detail, migration 0203), through `jiraGetJson`; Jira refuses the whole JQL (400) when
  one key does not exist, so the batch is SPLIT in two down to that key (`not_found`); a key absent from a
  good answer (moved project) is read on its own. 401 / 403 → `no_access`; any other failure → `failed`.
  Status names and categories go through the same `statusOf`; Done is decided by the workspace's stage
  buckets on read, as for every ticket. A reader with no bulk lookup (Linear, GitHub Issues, Notion) is read
  one by one through its `fetchTicket`, ≤ 40 a call, 4 at a time (the rest on the next scan). One row per
  `(account, workspace, ident)` (`state`, `status_name`, `status_category`, `title`, `url`, `attempts`,
  `fetched_at`, `checked_at`); the release check takes the freshest SUCCESSFUL read across the PR rows,
  these rows and the sprint rows (`bestTicketRead`). Never inside a transaction.
- **The comment** — one per shipped ticket whose repos ALL tagged in this release, through the same
  `postTicketComment` (`POST /rest/api/2/issue/<key>/comment`, wiki markup, behind `statusGate`, under the
  reader's Jira login). Exactly three lines (shared `releaseCommentWiki`): "Approved for release by <name>
  on 14 Nov 2026." · the ticket's repos and release tags (`api v2.4.0-rc · web v1.8.2-rc`) · "Release
  notes: <the GitHub pre-release link>". No product wording; every wiki character is escaped. Jira only:
  GitHub Issues, Linear and Notion tickets are recorded `skipped` with "comments on <tracker> are not
  supported yet". ⚠ CLAIMED (`release_ticket_comments.state` `pending → claimed`, compare-and-set)
  BEFORE the POST, the outcome recorded, NEVER retried; a ticket whose repo failed to tag gets `skipped`
  ("web was not tagged"). Pressing again posts nothing new (the tags are refused, so no ticket qualifies).
  Rate tier `[search, github_write]` on `POST /api/releases`.

## Created and resolved dates (`tracker/dates.ts`, `tracker/dates-backfill.ts`)

Every reader returns the ticket's OWN created / resolved instants on `FetchedTicket`
(`issueCreatedAt` / `issueResolvedAt`), and the worker stores them on `tracker_tickets`
(`issue_created_at` / `issue_resolved_at`, migration `0098`). The story label run buckets
stories by the CREATED week.

| Provider | Created | Resolved | Cost |
|---|---|---|---|
| Jira | `fields.created` | `fields.resolutiondate` | none — the issue read is already `?fields=*all` |
| GitHub Issues | `createdAt` | `closedAt` | two scalars on the existing issue query |
| Linear | `createdAt` | `completedAt` | two scalars on the existing issue query |
| Notion | the page's `created_time` | never read (Notion has no resolution date) — `undefined`, so nothing is cleared | none — on the page already read |

- **The positive-answer rule** (`trackerDate`, ONE parse for all three): a field ABSENT from the
  answer is `undefined` and its key is left out of the write, so the stored value stands; `null` means
  the tracker said there is none (an unresolved ticket) and clears the column; an UNPARSEABLE value is
  treated as not received, never as none. Jira's `+hhmm` offset is normalised before parsing.
- **Not story text**: neither column moves `changed_at` (`storyOrMembershipMoved` is unchanged), so a
  date arriving never re-runs the ticket review.
- **A copied row carries the source's dates** (`withoutIdentity`), like every other column.
- **THE TICKET-DATES NUDGE** (`tracker/dates-backfill.ts`). An OPEN PR's rows are re-read on their TTL
  and fill by themselves; a MERGED PR's rows are history (missing-only mode) and would stay dateless.
  So `runAccountPass`, ONLY on the cron tick's unscoped pass (`datesNudge`, passed by `runTrackerTick`
  alone — a repo-walk kick never nudges, because those passes sit outside `MAX_PER_TICK`) and ONLY
  when its own pass left nothing due (`pending === 0`, no forced keys), hands
  the worker at most `DATES_BACKFILL_BATCH` (6) tickets out of what remains of the pass budget: tickets
  whose 'ok' row on a PR merged in the last 90 days has no created date and was read more than a TTL
  ago. They go through the worker's ONE body (`syncPrTickets` with `datesOwed`): a stored sibling that
  already HAS the dates is copied (no call), else the ticket is read — under the same backoff and
  budget as any read. Ticks are two minutes apart, so the backlog drains at a walking pace, never a
  burst. ⚠ Each ticket is tried ONCE per process (`tried`, in memory): one whose tracker gives no
  created date is never looped on. Once a scan over EVERY reading repo finds nothing owed the account
  is DONE until restart or a settings change (`reopenDatesBackfill`); ⚠ a scan narrowed to one repo
  (`fullScope` false) never marks it done — one quiet repo says nothing about the others.

## Peers — the ticket review's source

`tracker/peers.ts`, read by the ticket review and a deep PR review through
`tracker/ticket-source.ts` (it was the plugin seam `AgenticProviders`; core always answers now). ⚠ **STORED ROWS ONLY** (`resolvePrTickets(…, { storedOnly: true })`) — these are view paths.

- `ticketsForPr(account, pr)` — the PR's readable tickets as clipped, validated stories.
- `ticketMembers(account, ident)` — every PR on the ticket: this account, the same provider + site,
  ANY workspace, state `ok`; merged PRs included (the caller decides open/merged/closed).
- `ticketStory(account, ident)` — ⚠ **ONE story per ticket for every caller**: the FRESHEST stored
  row across every PR on it (newest `fetched_at`, then id). Never "the first member's row".
- `listChangedTicketIdents(account, since)` — feeds the sweeper.
- ⚠ `ticket-source.ts` imports its reader LAZILY: `tracker/runtime.ts` opens the database client at
  import time, and a test that statically imported the chain before pointing `DATABASE_URL` at a
  throwaway file once wrote into the developer's real database.

## Automatic default — GitHub Issues when a repo uses it

A workspace with **no stored tracker choice** (no `workspace_trackers` row, or `provider` NULL) uses
**GitHub Issues** when at least one of its repos uses it, else no tracker. A **stored choice always
wins, "None" included** — a chosen None is stored as the literal `'none'` (`NONE_PROVIDER`;
`maybeAdapterFor('none')` is null, so it reads as no tracker), because NULL means "no choice"
(migration migration `0094` turned only an ALL-NULL pre-existing row — the one a None save alone writes — into `'none'`; a NULL provider beside any other stored value, e.g. a legacy-moved match scope, stays unchosen, and `tracker/legacy-import.ts` leaves its NULL providers NULL so both upgrade orders agree).

- **A repo "uses GitHub Issues"** when issues are ENABLED and at least one issue was linked to a PR
  in the last 90 days: `repos.uses_github_issues` (+ `github_issues_checked_at`), written by
  `tracker/github/issues-usage.ts`. ONE GraphQL call per repo (`repository.hasIssuesEnabled` +
  `search(type: ISSUE)` returning only `issueCount` for `repo:o/n is:issue linked:pr
  updated:>=<90d>`; 1 point, no paging), from the tracker tick, at most once a day, ≤ 10 repos per
  tick, and ONLY for repos in an unchosen workspace. ⚠ `pull_requests.closing_issues` cannot be the
  source: it is read only for workspaces that ALREADY use GitHub Issues. ⚠ The column is written only
  on a POSITIVE answer (a nulled selection leaves it); a low budget stamps nothing.
- **ONCE PER WORKSPACE ADD, TOO** (`checkReposGithubIssuesUsage`, kicked by `kickGithubIssuesCheck`
  in `tracker/index.ts`): a repo that JOINS a workspace — `POST /api/workspaces/:id/repos`, a PATCH's
  added repos, and the repos a PATCH re-homes to Default — is asked NOW, whatever its last answer's
  age and whatever the target's tracker choice, so the automatic default is right at once instead of
  after the daily tick. A brand-new repo (which lands in Default with no answer) is asked once after
  its FIRST walk (the repo-synced hook, `onlyUnasked`). A newly-true answer kicks that account's
  ticket pass. Same positive-answer and low-budget rules; fire-and-forget, never fails the route.
- ⚠ **ONE RESOLVER.** `readWorkspaceTrackerRow` (`tracker/settings.ts`) returns the EFFECTIVE row
  (`effectiveTrackerRow`), so the enricher, the worker, the ticket routes, the merged panel, the
  closing-issues step and the SPA's `useTrackerOn` all agree. The worker's population
  (`readingWorkspaces`) is a set query and adds `autoDetectedWorkspaces`. Only the WRITER (and the
  fold itself) reads the stored row (`readStoredTrackerRow`) — a patch that names no provider must
  leave an unchosen workspace automatic, never freeze today's detection into a choice.
- **The wire** (`GET`/`PUT /api/workspaces/:id/tracker`) carries the effective `issue.provider`,
  `providerChosen` (false = automatic) and `githubIssuesRepos` (the workspace's repos that use it,
  sent whatever the choice). Settings preselects the effective provider, labels the option "GitHub
  Issues (detected)" and, when it was picked automatically, says which repo caused it. Saving None
  from there stores `'none'`.

## GitHub Issues (phase 2) — `tracker/github/`

A workspace whose tracker is GitHub Issues needs NOTHING typed in: no base URL, no project keys, no
token (shared `TRACKER_PROVIDER_FIELDS`; the Settings section prints one sentence). The adapter has a
fixed site (`fixedBaseUrl`), so read a tracker's base URL through `trackerBaseUrl(issue)`, never
`issue.baseUrl` — the stored Jira URL is ignored but KEPT, so switching to GitHub and back keeps the
Jira token (the token is dropped only when the stored URL itself moves to another host).

- **LINKING IS EXACT.** A PR's tickets are GitHub's `closingIssuesReferences` — "Fixes #12",
  "Closes owner/repo#12" (cross-repository included) or a Development-panel link. A bare "#12" is
  not a ticket; the PR title and branch are not read at all. The adapter's `linker`
  (`github/links.ts`) reads them and stores them on the PR: `pull_requests.closing_issues`
  (+ `closing_issues_checked_at`, migration migration `0089`).
- ⚠ **COST: ZERO FOR EVERY OTHER WORKSPACE.** The links are NOT a field on the repo walk's query
  (shared by every workspace). The worker runs the linker first in each pass, for PRs in a GitHub
  Issues workspace only: `nodes(ids:)` over ≤ 50 PRs with one `closingIssuesReferences(first: 10)`
  each — 1 point per batch, ≤ 200 PRs per pass. A PR is due when never read, when GitHub's
  `updatedAt` passed the last read, or every 30 min while open (a Development-panel link may not move
  `updatedAt`). Merged PRs are read once.
- ⚠ **NULL IS "NEVER READ", NOT "CLOSES NOTHING".** `[]` is GitHub's statement. A PR whose links are
  NULL is neither pruned nor read by the worker, the PR pane shows NO ticket row (never "No ticket
  found"), and the Open PRs row omits it and answers `titlesComplete: false`, which kicks the worker.
  A node GitHub did not return, or returned with the selection nulled, is left as it was.
- **IDENTITY.** Every GitHub row is stored on ONE site, `api_root = 'https://github.com'`, with
  `issue_key = 'owner/repo#12'` (lower-cased; shared `githubIssueKey` / `canonicalTicketKey`), so
  every "same site" comparison in the worker, routes and peers holds unchanged and one PR may close
  issues in several repositories. The IDENT names the repository in its root —
  `github:https://github.com/owner/repo#12`; ⚠ the two spellings meet ONLY in shared
  `trackerTicketIdent` (row → ident) and `trackerTicketRow` (ident → row). `parseTicketIdent` accepts
  a GitHub ident only with a numeric key and a `https://github.com/<owner>/<repo>` root. Every key a
  request carries goes through the adapter's `normalizeKey` (Jira upper-cases, GitHub lower-cases).
- **FETCH** (`github/reader.ts`): one GraphQL call per issue with the ACCOUNT's token
  (`TrackerContext.github`, resolved per call through `getAccessToken` — no cache): title, body
  (markdown), state + reason (→ status `Open` / `Closed…`, category `new` / `done`), issue type, the
  first assignee, ≤ 50 sub-issues. Labels are not read (nothing shows them).
- **ACCEPTANCE CRITERIA** (`github/ac.ts`), first that has something: SUB-ISSUES (`- [x] Title (#n)`
  per sub-issue) → a TASK LIST in the body → an "Acceptance criteria" SECTION (heading or bold label)
  → none (the whole body is the story). Code fences never count; criteria taken from the body are cut
  out of the description. They travel as ONE strong candidate (`github:sub_issues` /
  `github:task_list` / `github:heading`), so `deriveAc` picks them on a read and on a merged PR's copy
  alike; there is no field to change (the SPA hides "Change"; the ac-field route refuses the id).
- **PRIVATE / INACCESSIBLE ISSUES**: NOT_FOUND → state `not_found`; FORBIDDEN or an SSO wall →
  `no_access` (a new transport code that is a statement about the TICKET, never a workspace
  backoff — one private repository does not stop the rest). Both are STORED, and the ticket route
  answers our sentence "Can't read this issue. …", which the modal and story disclosure print — never
  "no story".
- ⚠ **RATE LIMITS ARE PRE-EMPTED**: the linker and the reader skip on `isBudgetLow` (hard-limited, or
  under the walks' 100-point floor) and feed `noteBudget` from each response; a limit becomes an HTTP
  429 inside the worker — a 5-minute workspace backoff, no row written, read on a later pass.
- **PEERS** need nothing new: every PR whose stored rows share `(github, https://github.com,
  owner/repo#12)` — the stack, across repos and workspaces of this account. `closedByPullRequests-
  References` is NOT read (it would only find PRs in repos the workspace does not track).
- `ClaudeReviewTicketSource` stays `'jira'` for a GitHub-read story: it means "read from the
  tracker", and the key + link say which.

## Linear (phase 3) — `tracker/linear/`

A Linear workspace asks for three things (shared `TRACKER_PROVIDER_FIELDS`): the **workspace URL**
(`https://linear.app/acme` — an IDENTITY, never fetched), an optional **team-key allowlist** + match
scope (detection, exactly as Jira), and a **personal API key** (write-only, sealed — § Credential).
Linear OAuth is NOT built; pasting a personal key is the only route.

- **IDENTITY.** The root is the Linear WORKSPACE (Linear's API calls it the organisation):
  `https://linear.app/<urlKey>`, lower-cased — shared `linearSiteRoot`, the ONE fold, run on the
  Settings URL, on Linear's issue URLs and on a chip's link alike. The key is the team key + number,
  upper-cased (`ENG-123`); the ident is `linear:https://linear.app/acme#ENG-123` and `parseTicketIdent`
  accepts a Linear ident only with that root shape. A row is `(linear, https://linear.app/acme,
  ENG-123)`, so peers, stacks and the ticket review need nothing new.
  - ⚠ **A KEY FOR ANOTHER LINEAR WORKSPACE IS REFUSED, NOT STORED.** A personal key belongs to ONE
    Linear workspace. The reader checks every issue's URL folds to the workspace's root; a mismatch is
    `bad_url` — workspace-wide, a 30-minute backoff, no row — because storing it would key another
    workspace's ticket under this one's ident. The connection check names the key's workspace and
    says when it is not the saved URL (`matchesBaseUrl`). Moving the URL to another Linear workspace
    drops the saved key (the "site" of a Linear URL is the workspace, not the host).
- **LINKING, BEST FIRST.** (1) The issues Linear's GitHub integration ATTACHED the PR to —
  `attachmentsForURL(url: "https://github.com/<owner>/<repo>/pull/<n>")`. That integration reads the
  branch (`alex/eng-123-…`), the title, magic words in the BODY ("Fixes ENG-123") and links made in
  Linear, so it sees what lean storage never keeps. (2) Then the keys detection finds in the title and
  branch, with the allowlist + match scope, exactly as Jira. `detect` is the UNION, links first
  (`from: 'link'`). The links are stored on the PR — `pull_requests.linear_links` (+ `linear_links_root`,
  `linear_links_checked_at`; migration migration `0090`).
  - ⚠ **THE LINKS ADD; THEY NEVER GATE** (`linker.required = false`, unlike GitHub's). NULL ("never
    read", or read against another root) is simply "detection alone": the PR pane never goes blank, a
    workspace without the integration still links by key, and a link-only Linear workspace (no key)
    behaves exactly as it did before phase 3.
  - Issues Linear returns from any other workspace are dropped; at most 10 per PR.
- ⚠ **COST: ZERO FOR EVERY OTHER WORKSPACE, AND FOR A LINEAR WORKSPACE WITH NO KEY.** The worker runs
  the linker per WORKSPACE (each has its own key and root), only for a Linear workspace whose call
  prepared. ONE request carries ≤ 25 aliased `attachmentsForURL(first: 10)` fields (≈ 22 complexity
  points each), ≤ 200 PRs per pass. A PR is due when never read on this root, when GitHub's
  `updatedAt` passed the last read, or every 30 min while open (a link made in Linear does not move the
  PR); a merged PR is read once. Steady state, a workspace with 100 open PRs costs ≈ 8 link requests an
  hour plus one issue read per ticket per 30 min — far inside Linear's per-key budget.
- **FETCH** (`linear/client.ts`): one `issue(id: "ENG-123")` query per ticket (≈ 240 complexity
  points with 50 children, 20 relations and 20 comments): identifier, title, description (markdown), url, state
  `{id, name, type}`, assignee, project name, ≤ 50 children (+ `hasNextPage`), ≤ 20 inverse relations
  (§ Blocking links). Status category from the state TYPE:
  backlog/unstarted/triage → `new`, started → `indeterminate`, completed/canceled → `done`. Linear has
  no issue types (`issue_type_*` NULL). The project is appended to the description as one line
  (`Linear project: …`) — context for the ticket review. ⚠ The CYCLE is deliberately NOT read: it rolls
  over every few weeks for carried work, and a story-text change re-bills the ticket review
  (`storyOrMembershipMoved`) exactly as a status change would. Priority and labels are not read
  (nothing shows them). The stored `url` is Linear's own (with its slug).
- **ACCEPTANCE CRITERIA** — the SHARED rule (`tracker/ac.ts`, GitHub's too, one copy): CHILD ISSUES
  (`- [x] Title (ENG-124)`, completed ticked, CANCELED left out, "… and more sub-issues" past 50) → a
  TASK LIST in the description (issue-form / first-person groups dropped) → an "Acceptance criteria"
  SECTION → none. One strong candidate `linear:<source>`, so `deriveAc` picks it; no field to change
  (the SPA hides "Change"; the ac-field route refuses the id).
- **THE CALL** goes to ONE FIXED HOST, `https://api.linear.app/graphql`, as a POST through the same
  transport as Jira's (`jira/fetch.ts` `nodeTransport`, which takes an optional body): no redirects, a
  10 s timeout, a 5 MiB cap. The key is sent as
  `Authorization: <key>` — ⚠ never `Bearer` (Linear 400s an API key sent that way).
- **ERRORS.** `AUTHENTICATION_ERROR` / 401 → `unauthorized` (workspace backoff 30 min; route sentence
  "Linear rejected this key. Save a new personal API key in Settings."); "Entity not found" →
  `not_found`; `FORBIDDEN` on the issue → `no_access` (both STORED per ticket, 6 h); a key for another
  workspace → `bad_url` (above).
  - ⚠ **RATE LIMITS ARE PRE-EMPTED, NEVER SURFACED.** Linear meters per user (an API key: 2,500
    requests and 3,000,000 complexity points an hour, ≤ 10,000 per query). Each answer's
    `x-ratelimit-*-remaining` headers feed a per-KEY budget in memory; under 25 requests or 25,000
    points the next call throws a 429 without calling, until Linear's reset. `RATELIMITED` (HTTP 400
    or 429) is the same 429. A 429 — from the reader or the linker — is a 5-minute WORKSPACE backoff
    with no row written. A person pressing Refresh bypasses the backoff, not the budget.
- **SETTINGS.** Settings → Issue tracker: "Workspace URL", "Team keys", "Where to look", and — once
  Linear is SAVED with a URL — the **Linear API key** block (`LinearApiAccess.tsx`): a password field,
  "Saved" + Replace / Remove, and **Check connection** (`GET …/tracker/linear-check`: `viewer` +
  `organization`, one call, click-gated). The PUT refuses a value that is not shaped like a personal
  key (`lin_api_…`) with a sentence, so a pasted GitHub or Jira token is never sealed and sent.

## Notion (phase 4) — `tracker/notion/`

A team whose tickets are the pages of ONE Notion database. A Notion workspace asks for three things
(shared `TRACKER_PROVIDER_FIELDS`): the **database URL** (an IDENTITY, never fetched), an **internal
integration token** (write-only, sealed — § Credential; shape `ntn_…` or the older `secret_…`,
`NOTION_TOKEN_RE`, so a pasted Linear or GitHub token is refused with a sentence), and the **property
mapping** (below). No key list: the Unique ID prefix IS the allowlist. Shared vocabulary:
`packages/shared/src/notion-tracker.ts` (deliberately not `notion.ts` — the reference-docs Notion source
is a different feature). ⚠ **READ-ONLY**: no Notion write exists; the status picker stays Jira-only.

- **IDENTITY.** The root is the DATABASE: `https://www.notion.so/<32-hex id>` (shared
  `notionDatabaseRoot`, the ONE fold — any notion.so / `*.notion.site` URL, the last path segment's
  trailing id, dashed or not, `?v=` ignored). The key is the page's **Unique ID with its prefix**,
  upper-cased (`ENG-123`); the ident is `notion:https://www.notion.so/<id>#ENG-123`, and
  `parseTicketIdent` accepts a Notion ident only with that root shape (`NOTION_ROOT_RE`).
  - ⚠ **A DATABASE WITHOUT A PREFIXED UNIQUE ID IS REFUSED.** That key is what branches and PR titles
    name; without it a page has nothing detection can find. The schema read answers `refusal` (one
    sentence, `NOTION_NO_PREFIX_MESSAGE`) and no suggestion; the PUT refuses a mapping without one
    (`notionMappingProblem`). The prefix must fit detection: 2–10 letters/digits, starting with a letter.
  - **THE LINK** is `https://www.notion.so/ENG-123` (Notion opens a page by its prefixed Unique ID);
    a read row keeps the page's own URL. ⚠ Neither names the DATABASE, so the SPA cannot fold a Notion
    link into an ident (`ticketIdentForLink` answers null): `POST /api/ticket-links` sends
    `TicketLink.ident` wherever the link fold cannot name it (Notion only, today), and
    `cardTickets` prefers it. `TicketRef.ident` (PR detail) was already the server's.
- **LINKING.** The prefix-key rule (`detectPrefixKeys`) with the mapping's prefix as `project_keys` —
  `mergeTracker` writes it on every save of a Notion row (and NULLs it with no mapping), so detection is
  exact and may read the branch (`eng-123-…`) under the match scope. No mapping → nothing is detected.
- **PASTE** (§ Adding a ticket by hand): `notion.so/ENG-123` is a loose `url` ref on the Notion root;
  a PAGE link (`notion.so/acme/Title-<32 hex>`) parses as `notion_page` and the server reads the page
  (`GET /v1/pages/{id}`, `notionPageKeys`) for its database and Unique ID — a page of another database
  is `other_tracker`, one the integration cannot see `not_found`.
- **THE MAPPING** (`workspace_trackers.notion_config`, JSON `NotionTrackerMapping`, migration `0144`;
  property ids — Notion's stable `id`, the filter key — with the name they had when saved):
  `uniqueId {property, prefix}` (required) · `status` — a `status` property (its GROUPS To-do / In
  progress / Complete → `new` / `indeterminate` / `done`, read from the schema, cached 10 min) or a
  `select` with a per-option category (an unlisted option is To do) · `assignee` (people, the first) ·
  `sprint` — a `relation` to a Sprints database + its date property, a `select` + the current option,
  or a `date` (range) on each page · `issueType` (select) · `criteria` (rich text; else the shared
  `tracker/ac.ts` rule over the page body — `notion:task_list` / `notion:heading`) · `blockedBy` (a
  relation to the same database). ⚠ A mapping belongs to ONE database: moving the URL to another
  database clears it (the token is the integration's and stays); a mapping for another database than
  the URL is refused; `prepareTrackerCall` refuses an unmapped Notion workspace (`NoNotionMapping`) —
  except the Settings schema read (`allowUnmapped`). `TrackerCall.notion` carries it to the reader.
- **SETTINGS** (`components/settings/NotionTrackerSetup.tsx`, under Settings → Integrations once Notion
  is SAVED with a database URL): the token (Saved / Replace / Remove), **Read database** (click-gated:
  `GET …/tracker/notion-schema` — the database, + ≤ 3 related databases for the Sprints choice, with
  the saved token; a guessed mapping, or the saved one when it is for this database), the mapping form,
  Save (`PUT …/tracker {notion}`).
- **FETCH** (`notion/reader.ts`): (1) `POST /v1/databases/{db}/query` filtered on the Unique ID number,
  page size 1 — a key with another prefix is `not_found` before any call; (2) the properties per the
  mapping; (3) the body, `GET /v1/blocks/{id}/children` → markdown (`notion/blocks.ts`: headings,
  paragraphs, lists, to-dos, code, quotes, callouts, toggles, tables, dividers; the rest skipped;
  ≤ 20 calls, 400 blocks, 3 levels — a cut body ends with one line saying so); (4) blockers; (5)
  comments (§ Ticket comments). Created = `created_time`; no resolved date.
- **THE CALL** (`notion/client.ts`) goes to ONE FIXED HOST, `https://api.notion.com/v1`, through the
  Jira transport (no redirects, 10 s, 5 MiB), `Authorization: Bearer <token>`, `Notion-Version:
  2022-06-28` (pinned: the databases query API; Notion's 2025 versions move queries to data sources).
- ⚠ **RATE LIMITS ARE PRE-EMPTED, NEVER SURFACED.** Notion allows ≈ 3 requests a second per
  integration: calls with one token are spaced `NOTION_MIN_GAP_MS` (340 ms) apart, the slot claimed
  synchronously so concurrent calls queue. The lane (`waitNotionSlot`) is SHARED with the Notion wiki
  source, so one integration used for both is paced once, and a 429 either meets holds both off. A 429 records `Retry-After` (seconds, default 60 s, ≤ 15 min)
  and every call before then throws the same 429 WITHOUT calling; the worker turns it into the 5-minute
  workspace backoff, no row written. 401 → `unauthorized` (30-minute backoff); 403 → `forbidden`; 404
  (also Notion's answer for a page not shared with the integration) → `not_found`, stored per ticket.
- **THE SPRINT LIST** (`sprint/notion.ts`, source `{kind: 'sprint', provider: 'notion'}`): `relation`
  — the Sprints pages whose date range holds TODAY (start ≤ today ≤ end; no end = that day; ≤ 5), then
  the pages whose relation CONTAINS one, the sprint names their titles, the dates the busiest one's;
  `select` — the chosen option, no dates; `date` — pages whose own range holds today (started within
  90 days), the busiest range as the dates. No sprint mapped → the status fallback `no_sprint_concept`;
  nothing current → `none_active` (To-do + In-progress options, edited in the window). Each page's body
  and blockers are read (comments are left to the per-ticket reader and the story check's re-read). Ghost
  lookups: none (Jira only).

## Attachments for a workspace session — `ensemble-ticket` (`tracker/artifacts.ts`, `tracker/ticket-artifacts.ts`)

The ONE tracker read made for a running Implement session's AGENT, never for a view: the ticket's attachments
(Jira: `issue/<KEY>?fields=attachment`, then each file), on the host, with the workspace's credential, when the
session starts and when the agent asks for a file. READ ONLY. Nothing is stored in `tracker_tickets`: the manifest
lives in the session only. The rules (site check before the credential, the credential-free media hop, caps) are in
[SANDBOX.md](SANDBOX.md) § The ticket relay. Other providers: links only, for now.

## Credential — the sealed per-workspace token

`workspace_trackers.auth_token` (with `auth_email`). Jira: email set → HTTP Basic
`email:apiToken` (Cloud); no email → `Bearer <PAT>` (Server / Data Center). Linear: a personal API
key, sent bare as `Authorization: <key>`. Notion: an internal integration token, `Bearer <token>` (the wire's `jira` block is the workspace's ONE credential
block, named for its first provider — `jira.token` / `jira.hasToken` / `jira.clearToken`).

- ⚠ **WRITE-ONLY.** No route returns it (`hasToken` only); saving without a token keeps it;
  `clearToken` removes it; and pointing the base URL at a different SITE removes it — a different
  host, or for Linear a different workspace (`linear.app/acme` → `linear.app/other`) — so a token typed
  for one site is never sent to another.
- **Sealed whenever the process can seal**: `sealed:v1:<iv:tag:ct>` (core `auth/crypto.ts`,
  AES-256-GCM, when the operator set ENCRYPTION_KEY); `plain:<token>` without a key,
  the same trust as that machine's `gh` token. Both prefixes stay readable; an unopenable `sealed:`
  value reads as `unreadable` ("save it again"), never sent as garbage.
- The account export carries the tracker row with the token reduced to `hasToken`
  (`db/export-account.ts`); erasure deletes all three tables.

## The build's screenshots — A TRACKER WRITE (`tracker/ticket-screens.ts`, `coding/story-build/screens.ts`; 2026-11-21)

"Post screenshots to <KEY>" in the build tab's **Screens** block (docs/SANDBOX.md § The browser): the reader's ONE
press, Jira or Linear (offered when the ticket is one of those and the build report's screens have screenshots;
`screens.ts` `screensPostable`).

- **CLAIMED before the first write** (`story_builds.screens_ticket_json`, migration 0215: compare-and-set from NULL):
  a second press answers `409 AlreadyPosted`. A failure BEFORE anything was written releases the claim (the reader may
  press again); a failure AFTER (an attachment already uploaded) is recorded and NEVER retried — the line says some
  screenshots may be on the ticket already.
- **What it writes**, under the reader's own Jira login, behind the same `statusGate` as every tracker write (the
  workspace reads Jira; the ticket is one Ensemble holds): at most 10 screenshots, each one ATTACHMENT
  (`POST …/issue/<key>/attachments`, multipart, `X-Atlassian-Token: no-check`; `jira/fetch.ts` `jiraPostFile`, the
  same guard, no redirect) named by Ensemble (`ensemble-<build>-<n>.png`, never the agent's name); then ONE COMMENT
  (wiki) that shows them inline (`!name|thumbnail!`, using the names Jira stored) with each screen's name and the
  agent's verdict, SAID AS THE AGENT'S. The agent's words go through `wikiPlain` (one line, no markup or mention
  characters, capped): its text cannot mention anyone or embed anything.
- A failure is a sentence Ensemble wrote; the log carries the code only. The ticket is marked due for a read.
- **"Build end to end"** puts the screenshots in its ticket step's ONE comment instead (STORY-BUILD.md § Build end to
  end, item 3): the same upload (`uploadTicketShots`), the same claim, so a build's screenshots reach the ticket once.
- **Linear** (2026-11-21; `tracker/linear/upload.ts`), behind `assignGate` (the gate of Ensemble's other Linear write:
  the workspace reads Linear, the ticket is one Ensemble holds), with the workspace's Linear key: per screenshot
  `fileUpload(contentType, filename, size)` → a SIGNED upload address, Linear's upload headers and the `assetUrl`;
  the bytes are PUT to that address through the guarded transport (https, public addresses, no redirect) WITHOUT the
  Linear key, with Linear's headers except any that carry a credential or steer the connection; then the issue's id
  by its key and ONE `commentCreate` (markdown: `screensTicketMarkdown`, the agent's words through `mdPlain` — no
  link, image, emphasis, code or `@` mention characters — and each picture as `![name](assetUrl)`, an address that
  cannot break out of it). The same claim, the same never-retried rule: an uploaded file counts as written.
  "Build end to end" has no Linear ticket step, so its screenshots go by the button.
- Other trackers: not offered yet. GitHub Issues has no supported image upload; Notion is not built.

## Copying a tracker — "Copy from another workspace" (`tracker/copy.ts`)

Settings → Issue tracker offers "Copy from another workspace" when at least one OTHER workspace of the
account has a tracker SET UP (a stored live provider with somewhere to link, `isIssueConfigured`; the
automatic GitHub Issues default does not count — it is derived per workspace). Nothing shows otherwise.

- **Server-side, the token never moves through the client.** `POST …/tracker/copy` writes the source's
  STORED `workspace_trackers` row onto this workspace column for column (`copyStoredTracker`, through
  the same upsert as the PUT): provider, base URL, project keys, where to look, email, Notion mapping and
  `auth_token` in its stored form — a `sealed:v1:` value is copied as ciphertext under the same process
  key, never opened. The base URL travels with it, so "a token belongs to one site" still holds.
- **The per-issue-type choices** REPLACE this workspace's: the criteria field (`pro_jira_ac_fields`;
  every stored ticket whose choice moved re-derives from its stored candidates, no tracker call, and is
  marked due) and the open-points source (`tracker_open_points_fields`, through its own reader and
  writer; open points are derived on read, so nothing re-derives).
  ⚠ A new per-workspace tracker setting must join `copyFieldChoices`, or a copy leaves it behind.
  This Sprint's status buckets (`workspaces.sprint_statuses`) are NOT copied — they are This Sprint's
  setting, with their own writer.
- **One tracker per workspace.** When this workspace already has one set up the SPA asks first, and the
  server refuses without `replace: true` (`409 TrackerExists`).
- Both ids are the account's (`ownedWorkspaceId`, path AND body → `404`). The copy writes the `tracker`
  setting event when the provider or site moved, and kicks the worker like a save — so `search` tier.
  Later edits in either workspace never reach the other.

## Outbound calls — the SSRF guard (`tracker/jira/fetch.ts`)

Every call to a customer-named host goes through ONE helper — never a bare `fetch`. (Linear's and
Notion's hosts are FIXED, never customer-named; their calls ride the same transport for the same
no-redirect, timeout and size rules — § Linear, § Notion.) GET only — the ONE exception on a customer-named host is `jiraPostJson`, the
status transition (§ The status change), with every rule below unchanged (a 2xx with no body is fine) — a 10 s
timeout, a 5 MiB cap, **no redirects** (a 3xx is an error; following it would forward the
Authorization header), JSON only. http and LAN hosts are allowed (an on-prem Jira is normal; the
policy flag is `{ cloud: false }`). The STRICT policy (`{ cloud: true }`: https only, and the host
must resolve to PUBLIC addresses, checked at CONNECT time through the socket's own `lookup`, which
closes DNS rebinding) is what SonarCloud's fixed host is called with. Details: [SECURITY.md](SECURITY.md).

## Routes (`tracker/routes.ts`; contracts in [API.md](API.md))

| Route | What | Tier |
|---|---|---|
| `GET /api/workspaces/:id/tracker` | the workspace's tracker (`hasToken`, never the token); 404 if not yours | `read` |
| `PUT /api/workspaces/:id/tracker` | partial patch `{issue?, jira?}`; kicks the worker | `search` |
| `GET /api/workspaces/:id/tracker/copy-sources` | the other workspaces with a tracker set up (DB only) | `read` |
| `POST /api/workspaces/:id/tracker/copy` | copy one here, token sealed; kicks the worker (§ Copying a tracker) | `search` |
| `GET /api/workspaces/:id/tracker/jira-fields` | the Settings connection check (one Jira call) | `search` |
| `GET /api/workspaces/:id/tracker/linear-check` | the Linear connection check (one Linear call) | `search` |
| `GET /api/workspaces/:id/tracker/notion-schema` | the Notion mapping read (the saved database + ≤ 3 related ones) | `search` |
| `GET /api/prs/:id/tracker-ticket?key=` | one detected ticket's STORED row (read once if never reached) | `search` |
| `POST /api/prs/:id/tracker-ticket/refresh` | re-read now (backoff bypassed) | `search` |
| `PUT /api/prs/:id/tracker-ticket/ac-field` | the criteria field for the ticket's issue type | `search` |
| `GET`/`PUT /api/workspaces/:id/tracker/ac-fields` | Settings: the criteria field per issue type (DB only) | `read` |
| `PUT /api/workspaces/:id/tracker/open-points-fields` | Settings: the open-points field per issue type (DB only; § Open points) | `read` |
| `POST /api/ticket-links` | the Open PRs ticket row, ONE request per board | `search` |
| `GET /api/ticket-merged-prs?workspace=&keys=` | the stacks' "Merged (n)" panel, DB-only | `read` |
| `GET /api/ticket-status/transitions?workspace=&ident=` | Jira's allowed transitions, on the picker's open (§ The status change) | `search` |
| `POST /api/ticket-status?workspace=` | a tracker write: make the picked Jira transition, then settle | `search` |
| `POST /api/ticket-update?workspace=` | the other tracker write: the build plan's edited ticket update (§ The ticket update) | `search` |
| `GET /api/ticket-update/current?workspace=&ident=` | the ticket as Ensemble holds it, for the plan panel's ticket review (§ The ticket update), DB only | `read` |

⚠ **NOT A TRACKER PROXY.** The ticket routes address a PULL REQUEST (ownership → 404), re-run
detection on it and answer only for a key detection found. Every failure is a 502 carrying a
sentence we wrote, never the tracker's body, URL or header. Ownership of `workspace_trackers` is ALSO
structural — the named composite FK `workspace_trackers_workspace_account_fk`.
`verify:isolation` covers every route and table (both accounts share a site AND a key, so a dropped
account predicate has something to leak).

## The move from the plugin (2026-10)

- **Migration** migration `0088`: creates `workspace_trackers` and `tracker_tickets`,
  adopts `pro_jira_ac_fields`. It copies NO data — the source tables are the plugin's, absent on a
  fresh or plugin-less install, and SQLite cannot test for a table in SQL.
- **The boot-time MOVE** (`tracker/legacy-import.ts`, run by `startTracker` AFTER the platform binds,
  so the platform's migrations have run): tests each source table and column for existence, copies
  `pro_workspace_settings.issue_*`/`jira_email`/`jira_token` → `workspace_trackers` and
  `pro_pr_jira_tickets` → `tracker_tickets` (provider `'jira'`) with ON CONFLICT DO NOTHING, and in
  the SAME transaction NULLs those columns / deletes those rows. A MOVE, so it runs every boot with
  no marker: a second boot finds nothing, a token is never at rest in two places, and a value
  cleared in core is never resurrected. The token moves in its stored form — nobody re-enters it.
- **Plugin side**: `src/jira/` and `src/issue-links/` deleted; plugin (now platform) migrations
  `0038`/`0039` stripped to `SELECT 1;` (an install that ran them keeps what they made; a fresh
  install no longer grows the old table, and 0039's bare `ALTER` would otherwise fail);
  the tracker columns on `pro_workspace_settings` are DORMANT (undeclared, never read or written).
- **Contract**: `ProContext.registerPrDetailEnricher`, `registerAgenticProviders`,
  `registerRepoSyncedHook` and `host.sealSecret`/`openSecret` are gone.
- **SPA**: The Open PRs "Group by ticket" view and ticket row show wherever THIS workspace has a
  tracker (`useTrackerOn`); the PR pane's slim story check reads `PrDetail.tickets != null`;
  Settings → Issue tracker is always shown, and the Jira API access block is not behind
  `me.ai.enabled` — the token feeds non-AI surfaces too.
