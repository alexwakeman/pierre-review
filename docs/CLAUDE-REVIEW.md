# Claude Review (agentic PR review)

> Split out of CLAUDE.md (2026-08) to keep the root memory file lean. This is the
> authoritative deep-dive for this area; CLAUDE.md keeps only the summary and the
> cross-cutting landmines. Add new detail HERE, not to CLAUDE.md. References to other
> sections of the old CLAUDE.md resolve via the doc map at the top of CLAUDE.md.

## Claude Review (agentic PR review)

A **Claude Review** tab runs the **Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`)
against the selected PR, returns **structured JSON findings** (persisted per head SHA,
history kept), lets the user author their own review + tick which findings to post, then
posts **one** GitHub review (inline + body + verdict).
With Codex as the provider the same review runs on Codex instead (§ Codex, the second provider).

- **ON BY DEFAULT and ALWAYS VISIBLE.** Claude Review (with its follow-up, ticket check, auto
  review and chat) and AI Fix's fixer are core — no plan, no opt-in flag. They run on the user's
  OWN Claude Code login or `ANTHROPIC_API_KEY`; Ensemble stores no key and charges nothing. ONE switch,
  `config.aiEnabled` = `ENSEMBLE_AI_DISABLED !== 'true'`; `ENABLE_CLAUDE_REVIEW`,
  `PRO_ADVANCED_AI_ENABLED` and its alias `PRO_CLAUDE_REVIEW_ENABLED` are DELETED as gates (the
  manager's second-guard constant, once `CLAUDE_REVIEW_ENABLED`, is `AGENTIC_AI_ENABLED` =
  `config.aiEnabled`).
  - `ENSEMBLE_AI_DISABLED=true` is the kill switch for a team that forbids AI tooling: no agentic
    route registers (`registerAgenticRoutes`, `review/agentic.ts`), `cheapComplete` refuses on
    every rung, and `MeResponse.ai.enabled` is false, so every AI surface hides.
  - `MeResponse.ai` (top-level): `enabled`, `runtime` (the one-time SDK download,
    `ai/runtime.ts`), `auth` + `authMessage` (`detectClaudeAuth`'s pre-flight). No credential
    replaces the Run button with ONE line — `NO_CLAUDE_AUTH_MESSAGE`, "Sign in to Claude Code or
    set ANTHROPIC_API_KEY" — through the one `AiRunGate`, and never hides the feature. The run
    itself is the authoritative check.
  - Safety facts the copy may state, and nothing more: the reviewer reads code and cannot edit
    files, run commands or reach the web; the fixer edits files, has no shell, builds and tests
    nothing; nothing is posted or pushed until the reader presses the button — EXCEPT what a
    workspace's AUTO-POSTING covers (§ Auto-posting; on by default, AUTO runs only), AI Fix's Push
    automatically, and Implement / Fill gaps' opt-in "After the build: review and fix, then open the pull
    request" (docs/STORY-BUILD.md § The review loop: branch commits and the final PR only). Never promise
    subscription billing. Copy reads "your own Claude Code login or Anthropic API key", or names
    the ChatGPT sign-in when Codex is the provider (§ Codex, the second provider).

### The credential ladder

ONE ladder for EVERY model call Ensemble makes — the agent runs (Claude Review, AI Fix, the ticket /
CI reviews, diagrams, sprint paths, the docs build and chat, every chat) AND
the one-shot completions (`review/llm.ts` `cheapComplete`, which the sprint briefs/themes, story
labels, docs ranking, sprint Ask and every platform feature — period reports, synthesis,
Chronology pointers, bot themes, the Slack report —
go through). It lives in **`ai/credentials.ts`** and nowhere else:

1. **The local Claude Code login** (default) — `CLAUDE_CODE_OAUTH_TOKEN`, or a logged-in `claude`
   on disk (`hasClaudeLogin`, a heuristic over the credential files). Used through the Agent SDK;
   any `ANTHROPIC_API_KEY` is HIDDEN from that run, or the SDK would prefer it and silently meter.
2. **`ANTHROPIC_API_KEY`** from the environment — the alternative when there is no login. Agent
   runs hand it to the Agent SDK; one-shot completions call the Anthropic API directly (the SDK
   loaded through `ai/runtime.ts` `loadAnthropicSdk`).

"Use my API keys first" (Settings → AI; `accounts.ai_use_api_key`, migration 0184, held in memory by
`ai/credentials.ts` and written by `PUT /api/ai/api-key`) flips the order when a key is set; an explicitly
set `ENSEMBLE_AI_USE_API_KEY` (`true` / `false`) wins and locks the box. `MeResponse.ai.apiKeySetting` carries
the tick and WHETHER `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` are set, never a value. Codex: the box never
moves a ChatGPT sign-in onto the refused key route. `ENSEMBLE_AI_DISABLED=true` refuses
everything (checked by the callers; the ladder answers only "which credential"). Nothing is
stored; the ladder is read at call time, so an env change takes effect on the next call.

- Every Agent SDK `query` spreads **`agentAuthOptions()`** — the ladder's environment as the
  query's `env` option (`agentSdkEnv`: login → without `ANTHROPIC_API_KEY`; key → without
  `CLAUDE_CODE_OAUTH_TOKEN`) — so a login run never sees the key and two concurrent runs cannot
  race on `process.env`. `review/auth.ts` `applyClaudeReviewAuth` still mirrors the same choice
  onto `process.env` for anything else a run spawns, only when the caller says no other run shares
  the env.
- `detectClaudeAuth` (`review/auth.ts`) is the pre-flight view of the same ladder; the first real
  SDK auth error is the authoritative gate.
- ⚠ **`SUMMARY_ANTHROPIC_API_KEY`, the `apiKey` / `localRoute` / credential options and the
  key-only Reports/Bots clients are GONE** (2026-10-22): the platform uses one Haiku client over
  `cheapComplete`. Same model whichever rung answers.
- ⚠ **THE BYO KEY IS RETIRED.** The Settings form, `GET`/`PUT /api/claude-review/key`,
  `ReviewSeam.setLocalKey` and every reader of `~/.pierre-review/config.json`'s `anthropicApiKey`
  are gone; an already-stored value is left on disk **untouched and never read**. The per-review
  budget is the `REVIEW_BUDGET_USD` env var alone.
- Pinned by `ai/credentials.test.ts` (login, key, opt-in, none, disabled), `review/llm-ladder.test.ts`
  (incl. the platform clients) and `review/auth.test.ts`.

- **ALL OF IT IS CORE now** (`apps/backend/src/review/`). The security-sensitive half:
  `agent.ts` (the SDK run: an in-process MCP `submit_review` tool — `schema.ts` — captures
  structured output; read-only tools, `cwd` = a worktree, `bypassPermissions`,
  `settingSources:[]`, `maxTurns`/`maxBudgetUsd` caps, `AbortController` cancel), `submit-map.ts`,
  `model-options.ts`, `prepare.ts` (`gh pr diff` + `NOISE_GLOBS` stripping + per-file metrics +
  cap), `clone-manager.ts`, `post-review.ts` + `post-seam.ts`, `pricing.ts`, `chat-agent.ts`. The
  product half, moved back from the plugin into core (2026-10) and published under the Ensemble License 1.0:
  `claude-review/` (`manager.ts` — in-memory queue, one review/PR, `PRO_REVIEW_CONCURRENCY`, the
  auto lane, startup reconcile; `routing.ts`, `prompts.ts`, `follow-up.ts`, `ticket.ts`,
  `persist.ts`, `routes.ts`, `chat.ts`, `auto.ts`, `auto-settings.ts`, `specialists.ts`) and
  `../coding/ai-fix/` (the fixer).
  - ⚠ **REVIEW MEMORY IS DELETED** — capture (the review event bus `review/events.ts` and its one
    subscriber), retrieval, the "Reviewer preferences from past reviews" prompt block, the
    "From your past reviews in this repo (N signals)" panel's two routes
    (`GET /api/pro/prs/:id/review-learnings`, `GET /api/pro/claude-reviews/:reviewId/actions`), the
    shared types and the `review_learnings` table (DROPPED by migration `0075`; gone from
    both schemas, both delete paths, erasure, `accountScopedTables()` and `verify:isolation`). It
    never improved a review. Do not bring it back as a prompt block: the review prompt carries the
    PR, the optional user stories, the previous review's findings and the other reviewers' open
    threads, nothing about the reader.
  - ⚠ **They take ONE context argument, `AgentContext`** (`review/agent-context.ts`), built by
    `buildAgentContext` from DIRECT core imports — `ctx.review.*`, `ctx.coding.applyAndPush`
    (AI Fix's push; the fixer itself left with the sandbox), `ctx.github.*`, `ctx.db` / `ctx.schema`.
    It is not `ProContext` (the platform's context): those seams were DELETED from that contract. The argument stays
    because the tests pass a fake one and the queues carry it per item. Every SDK-bearing module is
    still reached through a lazy `await import()` inside the member that runs it.
  - Registration: routes in `buildApp` via `registerAgenticRoutes`; the process-level half
    (the auto-review sweeper, the crash-orphan reconciles) once at boot via
    `startAgenticBackground` (index.ts).
    - **No platform input.** The old plugin seam `ProContext.registerAgenticProviders?`
    (`review/plugin-providers.ts`) is GONE: the ticket review's members and
    story, and a deep review's "Related PRs", come from core's tracker through
    `tracker/ticket-source.ts` ([TRACKERS.md](TRACKERS.md) § Peers).
  - The URL paths never moved: the SPA client calls exactly what it called before.
- **Deterministic routing** (`claude-review/routing.ts`, tested): BEFORE the agent runs, a pure
  diff-metrics gate (`config.reviewRouting`) picks a `reviewMode` — `skip` / `diff_only`
  (tool-less, no clone) / `worktree` (full clone as context) — stored on `reviewMode` +
  `routeReason` (migration 0013). Conservative: `diff_only` only within every size/spread
  ceiling AND touching no exported contract (`API_PATH_PATTERNS`/`EXPORT_MARKERS`); ambiguity
  → `worktree`. ⚠ **THE ROUTER ALWAYS DECIDES**: the Quick / Deep choice is gone from the request
  (`GenerateReviewBody.mode` deleted; the route schema drops a stale `mode` key, it does not 400),
  from `startReview` and from `decideReviewMode`, so every new run records `requested: 'auto',
  decidedBy: 'router'`. Older rows keep the forced values they were started with.
- **Deep reviews consult specialists** — see § Deep-review specialists.
- **Line-anchoring is the load-bearing bug risk** (`buildAnchorIndex` in
  `post-review.ts`): a ticked finding posts inline on its `(path, line, side)` when that
  lands on an addable diff line; otherwise it **re-anchors to the file's first changed
  line** (so an off-by-a-line finding still posts inline) and only truly unplaceable
  ones fall back to the review body. Posting pins `commit_id` to the head SHA, 409s if
  it moved.
- **Frontend:** `ClaudeReviewTab.tsx` + `useClaudeReview.ts` (live progress over SSE,
  `…/stream`). Claude's output is **read-only** (Copy buttons); a separate "Review summary"
  textarea + verdict is what posts. Re-reviewing the same head SHA **warns but is allowed**.
  - **THE SUMMARY IS MARKDOWN, LED BY BULLETS** (`'summary'` in the system prompt, pinned by
    `prompts.test.ts`): ONE short plain-English sentence, then a "- " bullet per main issue, most
    serious first — and no list when there are no issues; no headings or tables. The ticket review's
    `summary` does NOT: at most three short sentences of 20 words, no list (§ Ticket review).
    Older plain-prose summaries render unchanged.
  - **PR references in every piece of model text link to that PR in Ensemble** — one batched, DB-only
    `POST /api/prs/resolve` (`read` tier, account-scoped, ≤ `PR_REF_RESOLVE_MAX` refs, 400 over)
    for whatever the screen cannot resolve itself. Contract in docs/FRONTEND.md § The agentic AI
    surfaces.
  The follow-up and user-story pieces live in `ClaudeReviewFollowUp.tsx` (three components, one
  mount each, pinned by `test/claudeReviewFollowUp.test.ts`) over the pure
  `lib/claudeReviewFollowUp.ts` (ordering, anchors, the draft ↔ request mapping, chip palette);
  the pieces that need markdown or an href — a Jira-read story (`JiraStoryView`, `JiraKeyLink`) —
  live in `ClaudeReviewTickets.tsx`, so the plain-text guard on `ClaudeReviewFollowUp.tsx` still
  holds.
  - ⚠ **THE SCREEN CARRIES NO DEPTH PICKER, NO BUDGET LINE AND NO MEMORY PANELS.** Depth is the
    router's call; the per-review budget is the `REVIEW_BUDGET_USD` env var ALONE (default $6.75) —
    `PUT /api/claude-review/budget`, the `config.json` override and `getLocalKeyStatus` are
    DELETED, and the SPA neither shows nor edits it. How a
    run went (tokens, turns, a capped diff, noise files left out) sits behind the "i" beside the
    meta line (`metaLine`: reviewed SHA · model label · cost). Explanations that earned a place are
    `InfoButton`s (`components/InfoModal.tsx`), never a paragraph.
  - **OUTDATED IS SAID TWICE, BRIEFLY**: beside Re-review ("Reviewed abc1234 · 2 newer commits",
    amber; Re-review turns blue) and as an "Outdated" chip in the review's header. Both read
    `ClaudeReview.head` through ONE `outdatedPhrase()`; `commitsSince: null` reads "the branch has
    changed since", `0` "history rewritten since"; an older server falls back to comparing SHAs.
  - ⚠ **A POSTED FINDING IS DONE.** `postedAt != null` (posted singly OR inside a submitted review —
    `markReviewPosted` stamps every included finding) removes Post, Reword and Ignore; only the
    "Posted" link, Copy and **"Post reminder"** remain (§ Auto-posting, "Reminders"). The post route matches it: `POST …/post` sends included findings
    with `postedAt == null` only, so a re-submitted review cannot post a comment twice
    (`post-review-skips-posted.test.ts`). There is NO per-finding "Ask Claude" — the review's one
    chat thread covers every finding. A finding from a deep-review specialist wears a small lens chip
    (`CLAUDE_FINDING_LENS_LABELS`).
  - **"Fix from this review"** (`FixFromReviewButton`, once a review has succeeded) sits in the
    tab's VERDICT BAND (`components/ClaudeReviewBand.tsx`), right of the verdict beside Re-review (there
    is no "Post…" since 2026-12-14), so it is at the top, never under the fixed bottom-right toast column. **"Reviews and
    actions"** — the Overview's Reviews and Actions rows (the SAME components,
    `components/pr/ReviewsRow.tsx` + `PrActionsRow.tsx`) — sits at the foot of the tab. A reader's own
    Approve / Request changes there simply replaces Claude's earlier auto verdict on GitHub; nothing
    else is dismissed.
  - **A posted inline finding links to its thread**: `ClaudeFinding.threadId` is computed on read
    (`github_comment_id = review_comments.database_id`, scoped to the review's PR; null until the
    comment syncs), and the jump opens and flashes that thread's pill in Changes. Others keep the
    path/line jump.
  - **Model picker** opens on `DEFAULT_CLAUDE_REVIEW_MODEL` and is NEVER re-seeded from the
    stored run (a run stored under a retired id, such as the old Opus 4.8, would otherwise be a
    select value with no option).
  - **No story input on the tab (REMOVED 2026-11-10).** The typed-story panel ("User stories
    (optional)", one tab per story, "+ Add story", "Input manually", the Jira pull into tabs and its
    "Criteria from · Change" picker) is gone, with `lib/storyTabs.ts`, `ClaudeReviewTicketPanel`, the
    `{prId, tickets}` start body and the `manual:` ticket review. Every story is READ FROM THE
    TRACKER: a ticket is added by its link or key in the Story check's paste box (§ Ticket review →
    Adding a ticket by link or key). The criteria field is the workspace's choice (Settings →
    tracker). A stored `manual:` run is dormant: never listed, chipped or re-checked.
  - **In `ClaudesReview`** (latest AND historic runs): the templated `followUpSentence` sits above
    Claude's summary. There is NO "Previous review" section (removed 2026-11-10): every finding is ONE
    QUEUE ROW (`components/ClaudeReviewQueue.tsx`; the groups are `lib/reviewQueue.ts`, the tab's own
    mapping `lib/reviewTabQueue.ts`) in one of five groups — **Blocker**, **To fix**, **Question** and
    **Minor** (the run's own and every still-open earlier one, by severity), then **Done** (found addressed or
    resolved; the group starts closed), whose open item says why it closed. Picking a row opens its
    card in the open item beside the list. What this run said about an EARLIER finding rides on that
    finding's own card (`EarlierFindingNote`, matched by its id, its re-raise's id
    or anyone who raised it too — `earlierNoteFor`): a status chip unless the row already says it
    (`earlierNoteChip`; Not checked is GREY, never amber), the ONE-LINE HOW (`followUpOneLine`: the
    item's `how`, else the explanation's first sentence, else the not-checked reason), the reply it
    judged with Post reply / Resolve, and "Post still open". An item no row shows (an older server, a
    finding the team fold leaves out) gets a `FollowUpRow` of its own in the same group (`oneLine`,
    `unplacedEarlier`); a finding settled earlier by an accepted reply shows who replied. The
    previous review's findings this run did not check say so in one line above the queue (`followUpLeftOutSentence`).
    A `FollowUpRow` anchor prefers the re-raising finding's (current) path and line, else the earlier
    path with its line DROPPED once the code moved since THAT comment was raised (`itemHeadMoved`). Then
    the **User stories** section
    (titled "User story" when there is one), ONE BLOCK PER STORY (`ClaudeReview.tickets`; sub-header =
    key, else "Story N", omitted for a lone keyless story · title · alignment chip ·
    `ticketCriteriaSentence`). ⚠ **LIKE FOR LIKE**: each not met / partly met criterion and each
    "Not done" item renders as THE SAME `FindingRow` card the Findings list uses (`renderFinding`,
    chip `storyItemChipLabel`: "AC2 · Partly met" / "Not done"), in AC order, and the Findings list
    LEAVES THOSE OUT (`placeStoryFindings` → `placed`), so each is on screen once; the Findings
    header says how many are "under User stories". Met criteria are one compact line (tick · ref ·
    text · path); "Not asked for" is a compact informational list. A run stored before story
    findings has no card to show, so its unmet rows fall back to read-only rows. A story finding
    no story can place keeps the `storyChipLabel` chip ("FIN-1040 · AC2") in the Findings list —
    see § User stories → story results are findings. A finding linked to
    a still-open earlier comment wears "Not addressed since last review" / "Partly addressed since
    last review" and sorts first within its severity; one that repeats a comment already posted on
    this same commit also wears a grey "Already posted" (`alreadyPostedReraiseIds`) and arrives
    ignored. Claude's explanations are prefixed
    "Claude:"; all model and user-story text renders as plain text (no Markdown, no href), and an
    anchor is a `<button>` into the Changes tab only when the file is in the PR.
- **Packaging (NO AI SDK in the npm manifest):** the AI SDKs (`@anthropic-ai/claude-agent-sdk`,
  `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk`, `zod`) are NOT dependencies of the published
  package; the first boot downloads exact pinned versions into `<dataDir>/ai-runtime` by itself
  (`ai/auto-install.ts`; Retry is `POST /api/ai/runtime/install`, or `ensemble ai install`), and ONE loader module,
  `apps/backend/src/ai/runtime.ts`, value-imports them. [PACKAGING.md](PACKAGING.md) owns the
  details and the guardrail. The product modules import no SDK themselves.

### The AI spend budget (on by default, one per machine)

A limit that PAUSES Ensemble's AUTOMATIC model runs before they use up the reader's Claude
allowance or API bill: TWO QUOTAS, a DAILY one and a WEEKLY one. ON BY DEFAULT on a subscription at
10% of the week a day and 50% a week (a NULL row reads as on); the reader may change either (1–100%)
or switch it off in Settings → AI spend, and a stored `enabled: false` stays off. ⚠ **THE QUOTAS ARE
THE ONLY LIMIT** (2026-11-24): every per-workspace / per-account daily COUNT of automatic runs (auto
reviews, Check threads, CI reviews, story checks, diagrams, docs checks) was removed; the per-subject
loop guards stay (retries per head, replies passes per PR, auto fixes per PR, diagram redraws per
subject). docs/REVIEW-TRIGGERS.md lists every start and its limits. On an API key a never-set row applies NO US$ cap (`budgetSettingsInForce`:
there is no allowance to take a share of) until the reader types one. ONE per account =
per machine (the login / key it guards is the machine's), never per workspace. Types, defaults and
the estimate table: `packages/shared/src/ai-budget.ts`; the decision, the reading and the gate:
`ai/budget.ts`; stored on `accounts.ai_budget_settings` + `accounts.ai_budget_reading` (migration
`0125`). Routes: `GET`/`PUT /api/ai/budget` ([API.md](API.md) § AI spend budget).

The credential route picks the mode (`decideAiBudget`, pure):

- **Subscription (the login): Ensemble's SHARE of the week and of the 5-hour session.**
  `weekSharePct` (whole number 1–100, default 50). Share = Ensemble's OWN `ai_usage.cost_usd` in the
  current week ÷ `SUBSCRIPTION_ESTIMATES[sub].week` (ESTIMATES with their source comment — Anthropic
  publishes no figure). Over when the share ≥ `weekSharePct`. The week is `[reset − 7 days, reset)`
  when Claude's weekly reset has been read and is still ahead (then `resumesAt` = the reset),
  otherwise the last 7 days (`resumesAt` = when enough spend rolls out).
  **The 5-hour share** is measured the same way against `SUBSCRIPTION_ESTIMATES[sub].fiveHour`
  (Pro 15, Max 5x 75, Ultra 200, Team 20 — internal, never shown), over `[reset − 5 h, reset)`
  when Claude's `five_hour` reset has been read and is ahead, else the rolling last 5 hours. Its
  setting `fiveHourSharePct` is NULL by default = it FOLLOWS `weekSharePct` ("5% a week → 5% a
  session" — a guess, stated as one); a number (1–50) sets it separately, `null` returns it to
  following. Over EITHER share pauses automatic runs: `limitedBy` names which (`'week'` when both),
  `resumesAt` is the later clearing, and the reason is "Ensemble has used its share of this 5-hour
  session." for the 5-hour one. ⚠ **The 5-hour window is DETECTED, never assumed** (Anthropic dropped
  it for some plans, 2026-11): shared `hasFiveHourWindow(reading, now)` is true only while a
  `five_hour` window was observed within `AI_FIVE_HOUR_WINDOW_RECENT_MS` (12 h — the ONE constant; a
  plan with the window reports it on every 5-minute probe, an idle one as an empty `five_hour` entry
  the probe parser still keeps). False ⇒ `fiveHourUsedSharePct` null, the 5-hour share NEVER pauses a
  run (Claude and Codex alike), `usage.fiveHourLimit` false, `account.fiveHour` and
  `limn.fiveHourSharePct` null — so the header, the popover and Settings show no 5-hour bar, setting
  or wording (unknown ⇒ hidden, never a fake 0%). The week shows whenever known. A stored separate
  `fiveHourSharePct` is kept. ⚠ **The US$ arithmetic is internal** — `status.subscription` carries
  only percentages, the subscription, `reviewsPerDay`, the window kinds and the resets (a test
  asserts no dollar field); US$ is for the API key alone. No "pause at N% of Claude's own figure":
  Claude's usage NEVER blocks. The pure rules (`decideAiBudget`, `aiUsageView`, `rollingSpend`)
  live in packages/shared; `ai/budget.ts` gathers the inputs.
- **Which subscription** — ONE rule, shared `resolveAiSubscription`: Claude's report of `pro` /
  `team` is used directly (a pick does not override it), and `ultra` reads as `max20x`; `max` needs
  the reader to pick Max 5x or Ultra (the picker offers only the pair, one line asks which). Anthropic
  renamed Max 20x to **Ultra** (2026-11): the label is "Ultra", the stored key stays `max20x`; `enterprise` / anything else /
  no report → the reader picks from all four. Until known: never blocks, `reason` asks for a pick.
- **The reading** gives the subscription type, the reset times and the header's account-wide
  figures — never a decision. It holds the `five_hour`, `seven_day` and per-model `seven_day_*`
  windows (≤ 8), each `{utilization 0–100, resetsAtMs, observedAtMs}`, merged window by window into
  ONE latest value persisted on `accounts.ai_budget_reading` (a week-only row from before still
  reads). Two sources: every agent run's `rate_limit_event` (ai/runtime.ts TAPS every Query — the
  windows named by `unifiedWindows` or `rateLimitType`; its utilisation is a 0–1 FRACTION, converted
  ×100 on that path, believed from the CLI's header parsing, unproven), and a probe through the Agent
  SDK's EXPERIMENTAL usage method (login route only, ≤ once per 5 min, single-flight, 20 s timeout,
  an input stream with no turns so no model call; its utilisation is ALREADY 0–100 — measured on a
  real Max login — and kept as-is). ⚠ **The probe NEVER blocks a request**: `GET /api/ai/budget`
  serves the cached reading and starts the probe in the background whatever the budget (the header
  shows Claude's own figures with the budget off); the gate starts it only while the budget is on. A
  failure keeps the last reading. ⚠ No shared "≤ 1 means a fraction" guess anywhere. Any throw or
  shape mismatch = no reading.
- **The header's usage view** (`usage` on the same response, shared `aiUsageView`): Claude's own
  windows (a window whose reset has passed is dropped; unknown is absent, never 0), Ensemble's runs and
  tokens in the budget's week, Ensemble's week / 5-hour shares on a known subscription (budget on or
  off), and on an API key the US$ for the week, the last 5 hours and today (since local midnight).
  `usage.limn` names each window it counted (`weekFrom`/`fiveHourFrom`, `window`/`fiveHourWindow`,
  `weekResetsAt`/`fiveHourResetsAt`): the PROVIDER's own week and session when its reset is known
  (Claude: the `rate_limit_event` tap and the usage probe; Codex: `account/rateLimits/read`, its
  300- and 10080-minute windows), else the rolling last 7 days / 5 hours — never a calendar week.
- **EVERY PROVIDER IN USE IS SHOWN** (2026-10-28). The plain `GET /api/ai/budget` (and the PUT) adds
  `others`: each provider other than the default that holds a credential or that Ensemble ran on in its
  week (`aiBudgetOthers`, shared `aiProviderWorthShowing`), with its OWN status and usage view — its
  reading, its ledger rows, the machine's one set of settings. Still the ONE `['ai-budget']` query;
  the header popover draws a block per provider. The probe runs for each signed-in provider under the
  same 5-minute floor. ⚠ The gate is unchanged: automatic runs ask the DEFAULT provider's budget.
  A signed-out default (route `none`) hands the header's figure to the first signed-in other and drops
  its own block when it has no runs this week (`headerUsageOf` / `usageDetailsOf`); no credential
  anywhere = no item. The ⓘ sits on the first block that shows an Ensemble share row (`hasLimnShare`),
  never on an API key block.
- **A bar with no limit set.** The popover's Ensemble share bars run to the reader's limit, or with the
  budget off to `AI_BUDGET_SHARE_MAX` (50%, the most Ensemble can be given; shared `limnShareScale`).
  There is no enforced 50% cap: with the budget off nothing pauses, and the ⓘ says so. An API key
  has no allowance, so its rows draw a bar only against a set weekly US$ budget.
- **A run's cost on a subscription is a share of the week, never US$.** Run payloads still carry
  their recorded `costUsd`; on the login route with a known subscription `usage.weekPctPerUsd` (a
  RATE, the one US$-named field a subscription carries) turns it into "0.3% of your week" /
  "<0.1% of your week" through the shared `runWeekShareText`, so the SPA never needs the estimate
  table. Unknown subscription ⇒ nothing; API key ⇒ US$ as before.
- **THE DAILY QUOTA** (`daySharePct`, 1–100, default 10 = the weekly 50% over 5 working days):
  Ensemble's spend since LOCAL MIDNIGHT on this machine (`todayFromMs`; the server is the reader's
  machine) as a share of the SAME weekly allowance — no provider has a daily limit of its own. Over ⇒
  `limitedBy: 'day'`, reason "Ensemble has used today's quota.", `resumesAt` = the next local midnight
  (a calendar day, DST-safe). The week still wins `limitedBy` when both are over. On Codex it is
  token-weighted like the week: today's Ensemble tokens ÷ the account's tokens over the week's span ×
  the week's `usedPercent`, counted INSIDE the account's span. On an API key it is `daySharePct` of
  `weeklyUsd` (`apiKey.dailyUsd` / `todayUsd`). Status: `subscription.daySharePct` /
  `dayUsedSharePct` / `dayResetsAt`; the header's usage view adds `limn.daySharePct`.
- **THE NEAR-QUOTA WARNING** (shared `aiQuotaWarning`, `AI_QUOTA_WARN_FRACTION` 0.8): the most pressing
  of the day and the week (reached before near, the week before the day); the 5-hour share is enforced
  but never warned about. The SPA's `AiBudgetToast` shows it in the ONE toast cluster with a bouncing
  "!" (`ExclaimIcon`, `motion-safe:animate-bounce`) and "Change quota" → Settings → AI spend.
- **The 5-hour share is HIDDEN** (2026-11-24): Settings no longer shows it; every save sends
  `fiveHourSharePct: null`, so it follows the weekly share. It is still enforced.
- **Reviews a day** (`reviewsPerDay`, shown beside the DAILY quota): `floor(daily share × weekly
  allowance ÷ cycle)`, cycle = the mean `claude_review` cost over 28 days (fallback $0.42) + the
  mean `sequence_diagram` cost (fallback $0.22) when ANY of the account's workspaces has
  `auto_diagrams_enabled`. Null when the subscription is unknown; never NaN / Infinity / negative
  (shared `reviewsPerDayFor` / `cycleCostUsd`).
- **API key.** A US$ budget per rolling 7 days (`weeklyUsd`, default 25) and the daily quota as a share
  of it; `status.apiKey {weeklyUsd, usedUsd, dailyUsd, todayUsd, dayResetsAt}`. `resumesAt` = when
  enough recorded spend rolls out (the week) or the next local midnight (the day). (The old `dailyUsd`
  SETTING stays retired: the daily figure is derived from `daySharePct`.)

Settings: `PUT` takes `{enabled, weekSharePct, daySharePct, fiveHourSharePct, subscription, weeklyUsd}` (API key:
no 5-hour setting is used); an unknown key — including
the retired `fiveHourPct` / `weekPct` / `dailyUsd` — is a 400, but a stored row still holding them is
read fine (ignored, dropped on the next write). The GET/PUT answer's `settings.weeklyUsd` is `null`
off the API-key route (`aiBudgetSettingsView`): no US$ figure on the wire for a subscription.

⚠ **Every AUTOMATIC model run asks the ONE gate first** (`allowAutomaticRun`, reached through
`review/budget-gate.ts` `automaticRunAllowed` on `AgentContext.aiBudget`, and `ProContext.aiBudget`
on the platform). Over budget the run is SKIPPED, never queued: auto review's sweep (first reviews,
re-reviews, Check threads — the settle clocks are kept) and its lane start (manager.ts, before the
row exists), auto fix (`over_budget` skip reason), the CI and ticket review sweepers (their cursors
are left alone, so nothing is missed), the design diagrams after an AUTO review, the sprint after-read chain
(briefs → themes → needs code → paths) after a SCHEDULED read, and the Slack digest's sprint summary (the send
still goes, with the stored summary). Logged once per pause. A run the reader STARTS is never
refused, nor what follows from it: the diagrams after a MANUAL review and the chain after the
reader's sprint Refresh (`noteManualSprintRead`, tracker/sprint/hooks.ts) skip the gate. In the SPA,
over budget, the RUN control inside `AiRunGate` takes a second press (`OverBudgetConfirm`); only the
Run control — the buttons marked `data-ai-run`, else the gate's only button — never an ⓘ, Discard
or other button beside it. A new automatic caller must go through the gate.

## Codex, the second provider

Every AI feature can run on Codex (OpenAI) instead of Claude. The DEFAULT provider (Settings → AI)
runs every AUTOMATIC run and every surface without a model menu; a MANUAL run with a model menu (AI
Review run + follow-up, AI Fix + Plan first) may pick any signed-in provider's model (§ The per-run
choice). Build history and the measurements behind each rule:
[CODEX-PLAN.md](CODEX-PLAN.md) and [CODEX-SPIKE.md](CODEX-SPIKE.md) (its "Plan changes" overrule
the plan). Phase 3 is complete: every agent kind runs on Codex and `codexRunnable()` is true.

### Reports → AI usage (the ledger read back)

Where Ensemble's own runs went: Reports → "AI usage" (`Activity/AiUsageView.tsx`, `GET /api/ai/usage-report`,
core `db/ai-usage-report.ts`; contract in [API.md](API.md)). It reads the SAME `ai_usage` ledger the
budget sums, plus `claude_reviews` / `ticket_reviews` for what the ledger lacks (status, trigger, diff
size, cache reads). It never runs a model and never starts the usage probe.

- ⚠ **TOKENS ARE THE MEASURE; THE COST IS CLAUDE'S, IN ONE UNIT.** API key → `usd`; a subscription of
  known kind → `week_pct`, converted ON THE SERVER with `usage.weekPctPerUsd` (the budget's own rate)
  before the response is built, so the wire carries no US$ on a subscription; unknown kind (e.g. a
  "max" not yet picked) → no unit, tokens only. Codex rows carry tokens only. The SPA words a summed
  cost through `lib/aiBudget.ts` `usageCostText` ("US$4.10" · "3.2% of a week"), beside `runCostText`.
- **Feature groups** are a pure map of the ledger's free-text `feature` (shared `aiUsageFeatureGroup`);
  a new feature lands in "Summaries" until it is mapped. Codex's specialists are `claude_review:<name>`.
- **Suggestions are code, not a model** (`foldAiUsageReport`): auto re-reviews past the second per PR,
  failed/stopped runs that spent tokens, large-diff reviews dominating, the deepest model against the
  standard one on the workspace's own runs, PRs reviewed by hand more than three times. Each states
  the fact, an estimated saving over the window, and the setting that changes it (Settings focus
  `auto-review` / `ai-effort`). ⚠ Auto runs the budget SKIPPED are not recorded anywhere, so the report
  cannot count them — do not invent the figure.

### The provider seam

- **THE WRITING RULES** (`ai/writing-rules.ts`, 2026-10-31): every word a model writes for a person
  follows ASD-STE100 Simplified Technical English and is brief — one idea per sentence, 20 words
  maximum (25 for a description), a summary in 2 sentences, a finding or point in 3, active voice,
  no filler, hedges or praise. Both providers append the block to the system prompt of EVERY
  `runAgent`, `complete` and `describeImage` (the exported provider objects, so Codex's direct
  specialist calls get it too). Prose only: code, quotes, identifiers and the output format are
  untouched, and a caller's tighter limit wins. Appended at the door, it leaves every runner's prompt —
  and the prompt goldens — byte-identical. `writing-rules.test.ts` pins it.
  ⚠ **REVIEWS GET THE REVIEW SET** (`writingStyleFor(spec.kind)`: `review` — specialists included —
  `ci_review`, `thread_check`, `review_chat`): the same technical-writing rules with NO length caps,
  and an explicit "never cut a finding, cause, evidence or fix to save words". Their findings feed AI
  Fix and the CI fix, and a first trial of the brief set on a review dropped both findings. The story
  check (`ticket_review`) and every other run or completion keep the brief set.

- **`ai/provider.ts`** is the ONE door for every model call. The agent runners call a provider's
  `runAgent(spec)` — the RUN's provider (`review/run-provider.ts` `runProvider(args.provider)`: the
  reader's per-run pick, else the default; a runner with no menu gets the default,
  `getActiveProvider()`); `review/llm.ts` `cheapComplete` (and so the platform's
  `ctx.llm`) calls `.complete(req)`. Only `ai/providers/claude.ts` and `ai/runtime.ts` touch an SDK
  (`provider-seam.test.ts`). The model in a spec is a ROLE (`deep` / `standard` / `fast`), with an
  optional exact id; each provider resolves it.
- **NO SESSION FILES** (2026-11-07): every Agent SDK `query()` sends `persistSession: false`
  (`ai/agent-isolation.ts` `NO_SESSION_FILES`, spread at each call site in `ai/providers/claude.ts`
  AND forced by the runtime's tapped `query`, `withoutSessionFiles`; `provider-seam.test.ts` pins
  both). Ensemble never resumes an SDK session, and the default wrote one folder per run under
  `~/.claude/projects` (its runs work in throw-away worktrees and temp dirs): ~2,000 folders /
  3.5 GB on one machine. Measured with a real run: with it, no folder; without it, one.
  ⚠ **THE OLD LITTER IS CLEANED ONCE** (`ai/session-litter.ts`): at boot (after listen, in the
  background, bounded at 2 minutes; a complete run writes `<dataDir>/claude-sessions-cleaned.json`,
  versioned by `SESSION_CLEANUP_VERSION`, so later boots do not rescan; a timed-out or failed run
  writes none and the next boot carries on) and as `ensemble ai clean-sessions [--dry-run]`. It deletes
  a folder ONLY when its name starts with the encoded data dir + `-` (also the legacy
  `~/.pierre-review`; refused when the data dir is `/`, the home dir or an ancestor of it or of the
  temp dir) or the encoded temp dir (`os.tmpdir()` and its realpath) + `-limn-` / `-pierre-` — the
  prefixes of every temp dir Ensemble's runs get. Never a symlink, never anything else
  (`$TMPDIR/stories-agent-*` and the reader's projects stay). Bump the version with any rule change.
- **`ai/provider-setting.ts`** answers "which provider?" for the registry and the pre-flight alike
  (it sits apart to avoid an import cycle). `ENSEMBLE_AI_PROVIDER` = `claude` | `codex` | `auto`
  (unset or unknown ⇒ `auto`). Without it, Settings → AI (`components/settings/AiProviderSection.tsx`,
  `PUT /api/ai/provider`) stores the choice in `accounts.ai_provider` (sqlite `0128`; read and written
  by `ai/provider-store.ts`, loaded at boot) and `aiProviderSetting()` holds it in memory, so a switch
  reaches the next run with no restart. ⚠ The environment WINS: the route answers `409` and the
  Settings control is disabled while `ENSEMBLE_AI_PROVIDER` is set. `activeProviderId()`:
  `codex` ⇒ Codex, `claude` ⇒ Claude, `auto` ⇒ `pickAutoProvider` — Claude when both are signed in
  and when neither is; Codex only when it ALONE is signed in (with ChatGPT) and can run every kind.
  An OpenAI API key alone never makes `auto` pick Codex.
- **ONE PROVIDER PER JOB.** A manager resolves the provider once (the run's own choice, else
  `activeProviderId()`), words its prompts for that provider and hands the SAME provider to the run,
  so a setting changed mid-job cannot split it.
- **The neutral run stream.** Both providers report a run the same way through `spec.onProgress`
  and `AgentRunResult.outcome`: a `step` per model step (worded activity lines, the step's text,
  the live token tally) and an `outcome` (subtype, final text, US$, turns, tokens). Runners read
  only this stream. The one Claude-only escape hatch is `spec.claude.onMessage` (the docs build's
  PDF page counter).
- **Per-kind pre-flight.** `detectClaudeAuth(kind)`, `ctx.llm.detectAuth(kind)` and
  `agenticRunReady(ctx, kind)` answer per run kind (`AiRunKind`: the 14 agent kinds plus
  `complete`). `/api/me` carries the map as `ai.kinds`, and Codex's own answers as
  `ai.providers.codex.kinds` whichever provider is active. Every `AiRunGate` names its `kind`.
- **Prompts.** Claude's prompts are byte-identical to before the seam (`prompt-golden.json`,
  `tickets-claude-prompts.json`; the fixer's `no-shell.test.ts` went with the shell-less fixer). Codex wording is made in two ways: tool
  references marked `{Read}` / `{submit_x}` and rendered per provider by `ai/prompt-tools.ts`
  (Codex gets `read_file`, `list_files`, `search`, `apply_patch`, "your final JSON answer"), and
  whole-sentence swaps in the finished prompt (`review/codex-wording.ts`, tested so no Claude-only
  word survives).
- **Labels: every run names what ACTUALLY ran.** An `ai_usage` row carries `provider` (sqlite
  `0127`). Every stored run row carries `provider` + the `model` that ran (sqlite `0128`:
  claude_reviews, claude_review_chat_messages, ticket_reviews, ticket_review_pr_cards, ci_reviews,
  claude_thread_checks, ai_fixes (+ `plan_provider`/`plan_model` for the latest planning pass),
  sprint_paths, sequence_diagrams, story_docs_alignments, reference_docs,
  reference_doc_chat_messages; platform `0042_ai_provider_labels.sql` for the six platform write-ups
  with a live writer). A queued row is labelled from the active provider; the run then stamps what
  ran (`markReviewRanOn`, `markFixRanOn`, … via `ai/provider.ts` `ranOn`). A NULL provider is an
  older row: Claude's unless its model is a Codex id (`aiRunProvider`).
  - ⚠ **A stored model fed into a NEW run goes through `requestModelOf`** (chat, the next plan pass
    or build, auto fix): a Codex id maps back to the Claude model of the same depth, so a provider
    switch between passes never sends a gpt id to Claude.
  - **One spelling on screen**: `packages/shared/src/ai-run-label.ts` `aiRunLabel` ("Claude Opus
    5.5", "Codex · GPT-6.1 Sol"; `components/AiRunLabel.tsx`); sentences about a stored run name
    `aiRunProviderName(run)` (`ai-provider-words.ts`, the same rule); sentences about the run about
    to start name the provider it WILL run on: on a surface with a model menu, the pick
    (`aiProviderName(modelPick.chosen.provider)`), and while it runs, the running row's provider
    (`aiRunProvider(row.provider, row.model)`, stamped at queue time) — "Running Codex review" for a
    Codex pick while Claude is the default; only a surface WITHOUT a menu names the default
    (`useAiProviderName`). The model pickers name what will run
    (`aiModelChoiceLabel`: "Codex · GPT-6.1 Sol (most thorough)"). Never word a provider by hand.
  - **In-situ comparison**: a Codex review of a head Claude already reviewed runs, and both stay in
    history, each labelled (`mixed-providers.test.ts`). Auto review's one-run-per-head counts either
    provider. ⚠ The two are NOT independent: a run anchors its "Previous review" on its OWN
    provider's latest run, and ALSO follows up the other provider's still-open findings, labelled as
    that provider's (§ Claude + Codex → CROSS-PROVIDER FOLLOW-UP, decided 2026-11-09, every run, auto
    and manual). The thread fold lets the newer run win and carries its provider.
  - Run cost follows the RUN's provider (`runCostText(…, provider)`): a Codex run on ChatGPT shows
    no figure, never US$. `useRunCostText()` judges a run of the OTHER provider (a per-run pick) by
    that provider's own reading (`['ai-budget', other]`, read only while it holds a credential), so a
    Claude Opus run on an API key shows its US$ while Codex is the default. Period reports still store the model ASKED for (it is part of the row's
    identity); the core one-shot tables (sprint briefs/themes, story labels) store a constant id.

### The per-run choice (decided 2026-10-26)

The user changed § 6's "one provider for every feature" for MANUAL runs: "for manual runs, I should
ideally be able to pick from any of the models available if I'm signed into both Claude and Codex.
I would pick a preference for auto-review in settings."

- **Settings → AI is the DEFAULT** ("Automatic runs and default: Auto / Claude / Codex";
  `ENSEMBLE_AI_PROVIDER` still wins, `auto` = Claude when both are signed in). ⚠ **Since 2026-11-18 the
  review, AI Fix and Implement story follow their RUN PROFILE instead** (§ The run profiles): auto
  review, auto fix, the CI and ticket runs, Check threads and the menus' opening choice read it, and the
  default provider is only what a profile that says nothing falls back to. The default still decides
  every scheduled one-shot and every surface with no profile (diagrams, the docs library, chats). ⚠ One exception: the
  Check threads run that starts IN PLACE of a manual review routed `skip` runs on that review's
  provider (the reader's pick, `startThreadCheckBesideManualReview(…, provider)`).
- **The menus** (`components/ModelPicker.tsx`, `lib/modelPick.ts`): the Claude Review run (and its
  re-review, the follow-up) and AI Fix (+ Plan first) list the models of EVERY provider that is set
  up, signed in and can run the kind (`aiRunnableProviders`: `me.ai.providers.claude.runtime/auth`,
  `me.ai.providers.codex.runtime/kinds`), the default's first, each labelled by `aiModelChoiceLabel`
  ("Claude Opus 5.6 (most thorough)", "Codex · GPT-6.1 Sol (most thorough)"). Codex offers the depths
  Claude's menu offers (`CODEX_PICKER_MODELS`: astra = deep, sol = standard; luna is not offered on
  these surfaces). One provider ready ⇒ the menu reads as it did. `AiRunGate anyProvider` is ready
  when ANY provider can run the kind; its `provider` is the pick, whose budget the meter and the
  over-budget confirm read (`GET /api/ai/budget?provider=`). A click is never refused by the budget.
  ⚠ A FOLLOW-UP gate (the review chat, another plan pass, the build of a plan) is `AiRunGate followUp`,
  NEVER `anyProvider`: the run goes to `useFollowUpProvider`'s provider and no other, so the button
  shows only when THAT provider can run the kind (`aiGateReadyFor`); a signed-out default with a
  signed-in Codex shows the default's sign-in line on a Claude review's chat, not an Ask that fails.
- **The request** carries `{ provider, model }`; `ai/run-choice.ts resolveManualRunChoice` validates
  it in the route: an unknown provider or a model no menu offers ⇒ 400; a NAMED provider with the
  other's model ⇒ 400 `ModelNotOnProvider` ("GPT-6.1 Sol runs on Codex, not Claude."); the provider
  not signed in or unable to run the kind ⇒ 400 `NoClaudeAuth` with its own sentence. No provider ⇒
  a Codex model's own provider, else the default (an older SPA's Claude model is a DEPTH, run on the
  default as before). The answer is the provider and the Claude model of the same depth, which every
  entry point takes. Since the run profiles, "the default" here is the SURFACE's profile (its vendor;
  `defaultModel` per provider: the profile's model on its own vendor, the usual depth on the other), and
  a pick changes the MODEL for one run — the run keeps the Settings effort for the vendor it runs on.
- **The run's provider, everywhere.** The review manager stores it on the job (`QueueItem.provider`,
  decided at queue time; auto runs read the default then) and hands it to `RunReviewArgs.provider`
  (`review/agent.ts` `runProvider(args.provider)`); AI Fix passes `StartFixInput.provider` to its
  prompts and `GenerateFixArgs.provider`. The queued row's label (`queuedRanOn`), `ranOn`, the ledger
  (`ai_usage.provider`, written by the provider that ran), the run's cost text, the follow-up chain
  (`loadPriorReviewForFollowUp(…, provider)`) and the thread carry (`priorAssessmentsForProvider`) all
  read the RUN's provider. `AgentRunSpec` needs no provider field: a spec is handed to the provider
  that runs it.
- **Follow-ups on a stored run** run on that run's provider while it is signed in, else the default
  (`followUpProvider`): the review chat on its review, another Plan-first pass and the build of a plan
  on the plan's provider. The SPA's gates and wording follow the same rule (`useFollowUpProvider`).

### Claude + Codex (decided 2026-10-27)

The user asked: "allow me to run reviews with BOTH codex and Claude if they're both available … they
must not duplicate. They can run sequentially with … Claude running first so one can feed into the next
to dedupe results." Then (2026-10-28): "a consolidated view in Ensemble so we don't have to switch between
views to see both … the outcome should be always merged as a final step … avoiding duplicates is
paramount … we should still get a review outcome if at least one agent ran ok." Code:
`review/claude-review/pair.ts` (the pure half), `manager.ts` (the two runs), `pair-consolidate.ts`
(the merge), `pair-view.ts` (the one view), `auto-post.ts` (the one post); migrations `0135`, `0137`.

**Changed 2026-11-01** (after the review eval, § Measuring reviews): the user asked to make the pair
the default and run the halves at the same time. One Claude and one Codex review, merged, found the
most (≈ 79% of known issues against 46% / 54% alone), and the published evidence says two INDEPENDENT
reviews find more than one told to skip what the other raised. So the halves now run TOGETHER, see
nothing of each other, and the pair is the DEFAULT wherever both providers can review.

- **Where it is offered.** MANUAL: the AI Review menu lists "Claude + Codex" last, only while BOTH
  providers can review, and then it is the DEFAULT pick (`lib/modelPick.ts` `resolveReviewModelPick`:
  nothing picked yet ⇒ the pair; a model picked from the menu runs alone); the request is
  `GenerateReviewBody.pair: true` (`model` / `provider` ignored; `400 PairUnavailable` unless both can
  review). AUTO: Settings → Workspace → Auto review → **Auto reviews use: Claude + Codex (the default) /
  <default provider> only** (`workspaces.auto_review_providers`,
  `WorkspaceAutoReviewSettings.autoReviewProviders`, the one writer `setWorkspaceAutoReview`). ⚠ NULL
  is the DEFAULT, now `'both'`; only a stored `'default'` runs one provider (`resolveAutoReviewProviders`
  / `storedAutoReviewProviders`). A stored NULL from before 2026-11-01 therefore reads as the pair.
  With `'both'` and only one provider able to review when a run STARTS, that one runs alone (an
  ordinary run, no pair; the setting shows "Only one is on and signed in, so it reviews alone.").
  ⚠ **Since 2026-11-18 (§ The run profiles) "able to review" means SWITCHED ON in Settings → AI →
  Review AND signed in** — ONE resolver, `ai/run-profile.ts` `reviewPairProviders` (`pair.ts`
  `pairProvidersReady` wraps it; auto review, the team-claim skip line and the Build loop's
  `seams.ts` pass `reviewProvidersEnabled()` as the order). `'default'` reads "<one vendor> only": the
  first vendor on and signed in, Claude before Codex (`reviewDefaultProvider`; no Review block stored ⇒
  the default provider, as before). Each half runs ITS vendor's Settings model and effort
  (`reviewRunModel`, the second half's at `startPairSecond`), so the halves may now DIFFER in effort:
  § Measuring reviews' pair numbers were taken at EQUAL effort.
- **TWO ORDINARY RUNS, LINKED.** Each half is its own `claude_reviews` row with its own label
  (`aiRunLabel`), its own provider's follow-up chain and thread carry, its own ledger row and its own
  budget reading — nothing about a run changes because it is half of a pair. They are linked by
  `pair_id` (the first half's id, on both) and `pair_role`; the wire carries `pair: {pairId, role,
  otherReviewId, dropped?}`. The providers are resolved ONCE, when the pair starts (`pairProvidersReady`):
  Claude first (`DEFAULT_CLAUDE_REVIEW_MODEL`), Codex second (the same depth: Sol).
- **AT THE SAME TIME** (2026-11-01). The second half starts as the first LAUNCHES (`launch` →
  `startPairSecond`), and the pair ENDS when the LAST half ends (`endPair`; each half sets `done` and
  reads its partner's in one synchronous step, so exactly one of them ends the pair). The first half
  keeps the PR's per-PR seat (`runningItems`: status, cancel, the stream); the second runs beside it
  (`pairPartners`) and takes the seat when the first ends first. While the second half's row is being
  written its slot is held (`startingPair`). A pair takes TWO review slots (it may overshoot
  `PRO_REVIEW_CONCURRENCY` by one). A half that fails or is stopped leaves the other's results standing.
  ⚠ **Stopping the pair stops BOTH halves** (and a second half not launched yet never starts:
  `pair.stopped`, named "it was stopped"). An AUTO pair asks the spend budget for its second half too
  (`automaticRunAllowed`; a reader's press is not asked) and runs the first alone when over.
- **NEITHER HALF SEES THE OTHER.** The pair block (`prompts.ts` `pushPairSection`) is no longer sent;
  the prompt seam keeps it. Older second halves (before 2026-11-01) were shown the first's findings.
- ⚠ **DEDUPED IN CODE, AT THE END.** When the pair is consolidated, every second-half finding that
  repeats a first-half one — same file, lines within `PAIR_LINE_SLACK` (5) or either one file-level,
  and `similarTitles` (the settled-by-reply identity), or the same earlier finding — is grouped with
  it, the first's kept (`pair-consolidate.ts` `pairRepeatGroups`), on BOTH paths: joined with the
  pass's groups (`joinDuplicateGroups`), or applied alone when the pass did not answer. Grouped means
  merged-away (`merged_into`), never deleted. `pair_dropped` is no longer written (older rows keep it).
- **ONE REVIEW: THE CONSOLIDATION STEP** (decided 2026-10-28; `pair-consolidate.ts`). When the pair
  ends — its LAST half succeeded, failed or was stopped, or the second never started — and BEFORE any hook
  (auto-post, Slack, auto fix, diagrams), the two halves become ONE review, stored ONCE on the pair's
  FIRST row (`claude_reviews.pair_consolidation`, migration 0137: `{how, summary, verdict, sourceOf,
  mergedFrom, failedHalf, at}`). The second half's run is still in its slot meanwhile (phase
  `merging`, "Merging the two reviews…"), and every read shows the pair as running (`isPairMerging`).
  - **Both succeeded ⇒ ONE QUICK PASS**, chosen over "the last runner merges" so neither agent run
    changes: one text-only one-shot through the provider seam (`ctx.llm.complete` = `cheapComplete`,
    the STANDARD role on the DEFAULT provider: Sonnet 5.6 / Terra; no agent, no files). Shown both
    halves' findings (id, provider, severity, `path:line`, title, a 300-character body) and both
    summaries and model verdicts, each in a nonce fence as untrusted data; capped at
    `PAIR_MERGE_INPUT_CAP` (24k characters — over it, no call); 90 s timeout. It answers strict JSON:
    `duplicateGroups` (sets of ids making the SAME point, each with the one to keep) and one short
    summary. ⚠ CODE VALIDATES IT (`parseConsolidation`): an unknown id, a finding in two groups, a kept
    id outside its group, a group of one, no summary (or over 2,000 characters), bad JSON ⇒ the whole
    answer is ignored. ⚠ CODE CHOOSES WHAT IS KEPT (`applyDuplicateGroups`): a finding already on
    GitHub (two posted ⇒ the group is left alone), else the model's pick unless another member is more
    severe — then the most severe, Claude's on a tie — so a blocker is never merged into a nit. The
    kept finding's source is `'both'` when its group spans the providers. Usage is recorded
    (`recordAiUsage`, feature `claude_review_merge`). An automatic pair's pass is part of the run the
    budget gate already allowed: not asked again.
  - **THE FALLBACK** (the pass threw, timed out, had no credential or no completion seam, was over
    its cap, or answered something invalid) ⇒ in code (`pair-view.ts codeConsolidation`): every
    finding kept except the code's repeat groups (above), the summaries joined (`**Claude:** … / **Codex:**
    …`). A consolidation failure never fails the pair.
  - **One half succeeded ⇒ that half IS the review** (`how: 'single'`): its findings, summary and
    verdict, and `failedHalf {provider, reason}` — the other's stored error's first sentence, "it was
    stopped", or why it never started (`notStartedHalf`: "the spend budget is used up", "a teammate's
    Ensemble is reviewing with Codex"). No pass. **Neither ⇒ nothing is written**: the pair failed.
  - ⚠ **THE VERDICT IS CODE** (`pairCodeVerdict` = `autoVerdictFor(pairVerdict(a, b, strictness), the
    kept findings, leftovers)`), never the model's — folded by the WORKSPACE'S rules
    (`readVerdictRulesForPr`, read once when the pair is consolidated: strict / relaxed, what may stay
    open; § Auto-posting → THE TWO RULES). This is also the manual pair's suggested verdict. A pair with
    no record yet (or one from before 0145) reads the defaults.
  - ⚠ **A MERGED-AWAY DUPLICATE** (`claude_review_findings.merged_into` = the kept id) stays stored
    but every read of a run's findings leaves it out (`getClaudeReviewById`, `isMergedAway`): it is
    never shown, posted (the single-finding route answers `409 MergedDuplicate`), counted in a verdict
    (auto-post, the replies-pass outcome, My Turn, the Open PRs column, the "unposted blockers of
    Ensemble's block" check that gates a lift) or sent to AI Fix. ⚠ **THE NEXT FOLLOW-UP**: a SINGLE run
    of its provider follows up the KEPT finding instead (`loadPriorReviewForFollowUp` carries it into
    that provider's chain), so a still-open point is re-raised against the kept finding
    (`priorFindingId` = the kept id), never as new. ⚠ **A PAIR HALF does NOT carry it** (`inPair`):
    the kept finding's own provider — the other half — judges it, so a pair has ONE judge per thread
    (two halves could otherwise auto-resolve and push back on one comment, or resolve it and re-raise
    it as a blocker). The next pair's second half drops a re-raise of the SAME earlier finding
    (`isPairRepeat`), and the next consolidation catches the rest.
  - ⚠ **CROSS-PROVIDER FOLLOW-UP** (decided 2026-11-09; before it each provider followed only its own
    chain, so a Codex finding was judged by nobody once Codex hit its usage limit — PR 221270's
    warning 2101). EVERY run that is NOT a pair half (auto and manual alike) anchors on its own
    provider's latest run as before, AND follows up the OTHER provider's still-open findings
    (`loadPriorReviewForFollowUp` → `loadProviderChain` for the other provider, read as a pair half
    reads it): each joins as carried with `raisedBy`, inline or PR-level alike. One is left out when
    this chain already lists it, an eligible finding here re-raises it, it re-raises one this chain
    lists (`priorFindingId`), or a run of THIS provider SETTLED it after the other provider's newest
    word on it (`latestJudgementsSinceByProvider` past the other chain's anchor, the newest judgement
    wins; settled = anything but `isStillOpenFollowUp`: addressed, no longer applies, reply accepted)
    — so a working chain on the other provider is not judged twice. ⚠ **NEVER DROPPED WHILE OPEN**
    (fixed 2026-11-09): one this provider last judged not / partly addressed (a cover pass's, a single
    run's) keeps coming, its latest judgement as `priorStatus` (the same-head lock keeps it). Before
    the fix ANY judgement dropped it, so a cover's `not_addressed` lost the finding for good once the
    own chain anchored on a pair half (pair → Codex fails + cover → pair → Codex fails → Claude
    alone; pinned in `replies-check-pipeline.test.ts` "the other provider's chain over many runs"). With no run of this provider yet, the other chain alone
    anchors the follow-up. They go LAST in the prompt (`selectPriorFindings`, under the same 40 /
    24k cap; one left over is `not_checked` and carried again), each fenced with "(raised by Codex in
    an earlier review, at head …)", plus ONE rule line only when such a finding is shown
    (`pushCrossProviderRule`), so `prompt-golden.json` holds. One raised at this very head keeps the
    other provider's answer (else `not_addressed`) in code, like an own one. ⚠ **THE CHECKER NEVER
    DISPUTES THE OTHER PROVIDER'S FINDING** (`isCrossDispute`): a `reply_disputed` on it is stored as
    plain `not_addressed` (no reply text) and auto pushback skips it. ⚠ **A STILL-OPEN ONE IS SAID ON
    GITHUB** (changed 2026-12-01, PR 250816: before, `stillOpenCandidates` / `prLevelStillOpenItems`
    skipped `raisedBy`, so a pair's approval was held by "1 earlier Codex point is still open" and NO
    thread said which): the plain "Still open:" reply / PR comment of § Still-open points, never a
    dispute. It MAY mark it addressed, and auto resolve may then close the thread
    or hide the PR comment. The stored item carries `raisedBy`; the AI review panel shows "Raised by
    Codex · checked by Claude" (`raisedByLine`) and never offers "Post still open" on it. ⚠ **A PAIR
    HALF CARRIES NOTHING THE OTHER PROVIDER RAISED** (`inPair`): no cross chain, and no carried item
    whose raising run was the other provider's (an earlier cross carry, a merged-away duplicate's kept
    finding) — one judge per thread.
  - ⚠ **A FAILED HALF IS COVERED — BEFORE THE POST** (decided 2026-11-09; the user's rule: in a
    pair where both halves succeed neither checks the other, but whenever only one provider ran,
    that one follows up every still-open finding the other left). When one half fails or never starts
    (`coverTarget`: not when the reader stopped the pair, nor when a teammate's Ensemble holds the other
    half), the half that succeeded runs a SHORT follow-up-only COVER PASS once the pair's seat is
    released (`startPairCover` → replies-check.ts `runCoverCheck`; `finishInterruptedPairs` does the
    same for a half a restart interrupted): `startCoverCheck`, through the replies lane, the same
    agent, tools, path guard and `submit_replies` (whose status gains the four code statuses; a
    replies pass stores those as `not_checked`). It plans the failed provider's chain minus what the
    survivor's provider SETTLED since (`planCoverCheck`; one it judged still open is checked again,
    its judgement as `priorStatus`), reconciles through the REVIEW's gate (`selectPriorFindings` +
    `reconcileFollowUp`, so same-head locks and the reply gate hold), and is stored as a `kind =
    'replies'` row with `followUp.cover = {provider}` (every "latest review" reader skips it; its
    items overlay the chain like a pass's). Never disputes, no pushback; auto resolve, and — since
    2026-12-01 — its still-open items ride the pair's post: `maybePostStillOpen` folds every succeeded
    cover row at the posted head after the posting run (`loadCoverRuns`) into its judgements, so the
    point that holds the verdict is said on its thread. An AUTO pair's cover asks the spend budget first
    (skipped, never queued, when over); it counts toward the per-PR 24-hour limit of automatic passes. Its
    row records the pair's start as its coverage, so it claims no reply the pair had not seen.
    Labelled "Checked Codex's findings" (`repliesRunLabel`); summary "Checked Codex's 3 open findings:
    1 dealt with, 2 still open." The failed provider is NOT re-run (usage limits are hours); when it
    next succeeds, its own chain takes the findings back.
    ⚠ **THE PAIR'S RUN-END HOOKS WAIT FOR IT** (changed 2026-11-09; before, the cover "changed no
    outcome" and ran after the post): `endPair` consolidates as before, then — with a cover due —
    holds `runEnded` (auto-post, Slack, Sonar, diagrams, auto fix) until the cover ends (ran, failed,
    cancelled; at most `COVER_WAIT_MAX_MS`, 30 min); both halves' `autoPosted` (the team claims' final
    lines) wait on that one post. What the cover left becomes the post's `cover` (`pairCoverHold`,
    auto-verdict.ts `PairCoverHold`, warning-or-above only): its still-open items are `open` — an
    earlier blocker ⇒ REQUEST_CHANGES, an earlier warning holds the approval (`withCoverHold` adds
    them to the run's earlier points, so a single half's COMMENT is never promoted over them); its
    `not_checked` ones, or — with no succeeded cover row (it failed, the budget gate skipped it, the
    lane was busy or refused it) — every warning-or-above finding of the failed provider not yet
    settled, are `unchecked`: they hold the APPROVAL only (never a request for changes), and an
    unchecked blocker also blocks lifting an Ensemble block. The pair always posts. The reason names them
    apart (`findingsNotApproved`'s `cover`): "Not approved: 2 earlier Codex points are still open." /
    "Not approved: 1 earlier Codex point was not checked." Both halves succeeded ⇒ no cover, no wait,
    no extra cost. Pinned by `pair-pipeline.test.ts` (the cover runs before the one post),
    `pair-auto-post.test.ts` (the verdict and reason) and `cross-provider-follow-up.test.ts`.
  - ⚠ A group whose POSTED member is milder than an unposted one is LEFT ALONE (both kept): the
    posted one can never be withdrawn and a blocker is never merged into something milder.
  - The merge pass's usage is recorded when the completion SETTLES — also after the 90 s timeout
    stopped waiting for it.
- **ONE VIEW** (`pair-view.ts buildPairView`, served by `getReviewView` for `GET
  /api/prs/:id/claude-review`, `GET /api/claude-reviews/:id`, AI Fix's seed, the review chat and the
  follow-up reply route): either half's id answers the pair as ONE `ClaudeReview` addressed by its
  LATEST half's id — status running while a half is or the pair is merging, else succeeded when either
  half did; one summary and verdict (the record's; an older pair or one interrupted mid-merge reads as
  the code fold); both succeeded halves' findings, each with `source` ('claude' | 'codex' | 'both');
  both halves' follow-up items once each; thread judgements, CI and stories from the latest succeeded
  half; cost and tokens summed; `pair.halves` (each half's provider, model, effort, status, cost),
  `pair.failedHalf`, `pair.how`, `pair.verdict`. Draft, verdict and posted state are the latest
  half's. ⚠ `autoPost` is the record of the half that OWNS it (`autoPostOfPair`: no
  `viaPairReviewId` — the first half when the second did not finish), and the GET's `autoFix` looks
  up every half's id: a failed second half must not hide the first half's auto-post or auto-fix line.
  Thread judgements come from ONE half, so the threads section names THAT half's provider, never
  "Claude + Codex". The tab's auto-verdict and lifted-block lines (`autoVerdictLine` /
  `autoLiftLine`) name the REVIEW's author through `reviewByName`: "Claude + Codex" for a pair, never
  its latest half's provider.
- **THE CHAT** (2026-10-28, chat.ts): a pair has ONE chat, keyed to the pair's FIRST row id
  (`chatStoreId` = `pair.pairId`, which always exists) whichever half's id it is asked through; reads
  take every id it may sit under (`chatThreadIds`: the first row, then each half — a chat stored under
  the latest half before 2026-10-28 still reads; nothing was moved). Its context is the CONSOLIDATED
  view: the merged summary and verdict, one line saying it is one review by both, and each finding's
  "Raised by: Claude | Codex | Claude + Codex" (an ordinary run's prompt is unchanged). It runs on the
  DEFAULT provider when that provider's half succeeded, else on the half that did (shared
  `pairChatProvider`; server `chatPreferredProvider`, SPA `chatPreferredProviderOf`), then the usual
  follow-up rule (signed out ⇒ the default). The header ("Ask Codex about this review") and each answer
  name the provider that answers. A per-finding chat works for either half's findings. The chat
  history lists a pair ONCE, under its view id.
- **ONE GITHUB POST FOR AN AUTO PAIR.** Nothing posts after the first half. When the pair ends (after
  the consolidation): both succeeded ⇒ `maybeAutoPostReview({reviewId: second, pairFirstReviewId:
  first})` sends ONE review holding the CONSOLIDATED findings (each comment names who raised it ON the
  one severity lead — "**Warning** · Codex", "**Warning** · Claude + Codex" for a merged one
  (`findingSourceLabel`), `PostReviewFinding.severityTag` → `limnSeverityLead`'s `tag`, § Severity
  labels; a finding with no label word falls back to a `_Raised by Codex._` line — and carries its own
  run's provider footer), ONE body (the pass's summary lead; joined in code, `**Claude:** <lead>` /
  `**Codex:** <lead>`; then `PAIR_AUTO_POST_FOOTER`, listed in `AUTO_POST_FOOTERS`), ONE verdict over
  the kept findings (`autoVerdictFor(pairVerdict(a, b, strictness), …, leftovers)`: strict = APPROVE
  only when both approved; relaxed = one approved and neither asked for changes; never with a blocker
  or warning left — § Auto-posting → THE TWO RULES). Not approved ⇒ the reason is the body's last line;
  with nothing else to post, the reason alone (§ THE REASON). ⚠ THE CLAIM covers the pair: compare-and-set on the SECOND half's
  `auto_post`, then on the first's (its record names the second, `viaPairReviewId`) — both BEFORE any
  write; a first half someone else claimed keeps its findings out; a failure is recorded on both and
  never retried. Only one half succeeded ⇒ that half posts alone, as any auto run — but only after the
  cover pass, whose leftovers hold its verdict (A FAILED HALF IS COVERED, above). Auto resolve and
  pushback run for both halves (each claims per thread; a kept finding of a merge is judged by one
  half only — see THE NEXT FOLLOW-UP above). The Slack signal, Sonar post, auto fix and
  design diagrams run ONCE, at the pair's end, on the second half when it succeeded, else the first.
  The Slack signal names "Claude + Codex" with the pair's one summary and verdict; auto fix is seeded
  from the CONSOLIDATED set (AI Fix reads the review through `getReviewView`).
- **MANUAL: ONE Post / Preview.** A manual pair is consolidated the same way, and is one review with
  one Post and one Preview: `POST /api/claude-reviews/:reviewId/post` with either half's id posts the
  consolidated findings (source on the severity lead, as above), the reader's draft (on the latest
  half) and verdict, and stamps each half's own findings; `409 PairIncomplete` while the pair runs.
  "Post both" / "Preview both" are gone; `…/post-pair` is kept as the same post. (Server side only: the
  SPA's "Post…" composer that called it was removed 2026-12-14 — § Auto-posting, "Review only".)
- **On screen** (`ClaudeReviewTab.tsx` `ClaudesReview`): ONE review under the header "Summary" (no
  run name since 2026-11-10; the reviews list names it "Claude + Codex", `PAIR_RUN_LABEL`); its ⓘ holds
  both models (`pairModelsLabel`) and each half's cost in its own provider's terms (`useRunCostText`: US$
  on a key, a share of the week on a subscription, never summed); one summary and verdict; ONE findings list ordered as any review, each finding with a
  quiet source chip ("Claude", "Codex", "Claude + Codex" — the lens chip's neutral 11px style, no
  colour per provider); a half that did not finish is one line under the header ("Codex didn't
  finish: you've hit your usage limit", `pairHalfFailedLine`). ⚠ The stored reason may already lead
  with the runner's own "Codex could not finish: …" (`execFailure`): `halfFailureReason` drops that
  lead so the line says it ONCE (PR 221272 read "Codex didn't finish: Codex could not finish: You’ve…"). How it was merged sits behind the header's ⓘ
  only. Reviews on this PR lists the pair as ONE row (§ The review tab's history). The progress
  line names the step: "Claude and Codex reviewing…" while both run (`ClaudeReviewStatusResponse.pair.both`),
  then the one still running ("Codex reviewing…"), then "Merging the two reviews…" (`pairRunningLabel`,
  the last half's `merging` phase).
- **USAGE LIMITS ARE A LOCKOUT** (2026-11-02, `ai/usage-lockout.ts`). Real: PR 199965 at `0a3526d2` —
  a teammate's Ensemble held the Claude half, so the auto review ran Codex alone, which answered "You've
  hit your usage limit … try again at 8:54 PM" three times a minute apart (runs 1056–1058; the retry
  rule saw "the default provider changed" and retried at once). Now a provider's usage-limit failure
  (`isUsageLockoutError`: "usage limit", "hit your … limit" (never "hit your rate limit"), "out of usage credits", "quota exceeded" —
  ⚠ NOT a plain rate limit, a 429 or an overload) LOCKS IT OUT until the reset the error names
  (`parseRetryAtMs`: "try again at 8:54 PM" as the next such local time, "try again in 45 minutes", an
  epoch, a dated time, an ISO-8601 time after the reset words) plus `LOCKOUT_RESET_GRACE_MS` (2 min — the
  reset is printed to the minute), else for `LOCKOUT_DEFAULT_MS` (1 h), never past `LOCKOUT_MAX_MS` (8 days).
  ⚠ A time of day at most `RESET_JUST_PASSED_MS` (15 min) BEFORE the failure is the reset happening NOW,
  never tomorrow's. Real (2026-11-23, run 2142): a weekly lock ended at 10:14:00, Codex refused a run at
  10:14:03 with "try again at 10:14 AM", and the roll-forward locked it out of automatic runs for 24 h.
  Noted where the failure is made: every Codex run kind (`codex.ts failureOf`) and every review run
  of either provider (`manager.ts`). IN MEMORY per process; the boot re-derives it from the failed
  review rows newer than each provider's latest success (`failedRunsSinceLastSuccess` →
  `restoreUsageLockouts`). While locked:
  - an AUTOMATIC review never starts on it (`automaticRunProviders`, read in `startAutoItem`): a pair
    runs its other half ALONE (an ordinary run); a single run whose default provider is locked moves
    to the other provider when that one is ready, else the item is dropped with NO row (a skip, not a
    failure — the sweeper re-derives it). ⚠ The SWEEP asks the gate with `provider: null` (the budget
    only): asking for the default would stop the whole sweep while the default is locked, and its items
    could never move to Claude. The pair's second half and Codex's specialists ask for THEIR provider;
  - ⚠ **THE DEFAULT MOVES** (2026-11-11; the owner: "if my Codex usage has run out … Ensemble should
    revert to the AI service that does have capacity — especially for reply checks"):
    `activeProviderId()` is the chosen provider (`chosenProviderId`: the setting / `auto` rule) unless
    it is locked out and the other is signed in, can run and is not locked (`withCapacity`, pure) —
    then the other. So every run that takes the DEFAULT (Check threads, the CI and ticket reviews,
    diagrams, the docs library, auto fix, a Claude model picked with no provider named) runs on the
    provider with capacity, and `MeResponse.ai.provider` says so. A model picked from a menu is NOT
    moved. Both locked ⇒ the chosen one, which the gate below skips;
  - ⚠ **A FOLLOW-UP ON A STORED RUN MOVES TOO** (`ai/run-choice.ts` `followUpProvider`): the stored
    run's provider unless it is locked out and the default has capacity. THE REPLIES PASS routes each
    thread through it, so a thread Codex raised is judged by Claude while Codex is locked out — as the
    OTHER provider's (never disputed, no pushback; § Cross-provider follow-up). Before, the owner was
    used whenever it was SIGNED IN, and the gate asked about the default, so every automatic pass on
    Codex's threads failed until its reset. The pass now asks the gate about each provider it RUNS on.
    The review chat follows the same rule;
  - every other automatic run on a locked provider is skipped by the ONE gate (`review/budget-gate.ts`
    `automaticRunAllowed(ctx, account, what, provider?)` refuses a locked provider, the default when
    none is named — which, above, is locked only when both are);
  - the retry rule does not retry a usage-limit failure of that provider (`AutoRetryInput.lockedUntilMs`,
    checked BEFORE "the default provider changed");
  - ⚠ **A MANUAL CLAUDE + CODEX REVIEW DROPS A LOCKED HALF** (2026-11-11, `startReview`), like a pressed
    auto pair: the provider with capacity runs alone (an ordinary run). Every provider locked ⇒ the pair
    as asked. The AI Review menu's DEFAULT is not the pair while either is locked (`resolveReviewModelPick`:
    the default provider's model; the pair stays in the menu).
  - ⚠ A READER'S PRESS IS NEVER BLOCKED (manual runs and a pressed auto item ignore the lock). The Run
    area (`AiRunGate`) shows one line per locked provider the run may use — "Codex is over its usage
    limit until 8:54 PM." (`lib/usageLockout.ts`, from `MeResponse.ai.providers.<p>.usageLockedUntil`).
- **A restart** fails every run it cut off; `finishInterruptedPairs` then ends each pair with a half
  among them whose OTHER half succeeded (either half, since they run together): consolidated in code
  and the run-end hooks on the half that succeeded. Both halves cut off ⇒ nothing to end.
- **Auto review's rules hold, per head.** A pair is one unit: any succeeded half settles the head
  ("re-reviews once per new HEAD"), the lane holds the PR from the pair's start to its end. Retries keep the existing rules unchanged and per row: the latest row at the head is the second
  half, so only when BOTH halves failed is the pair retried (as a pair again, by the workspace setting);
  each half's row counts towards `AUTO_RETRY_MAX_ATTEMPTS` (3), so a failed pair leaves one retry; the
  "default provider changed" and usage-reset tests read the second half's provider and error.
- **With team claims** (§ Team claims): each half of an AUTO pair claims ITS OWN provider's context
  (`ensemble/review-claude`, `ensemble/review-codex`) when that half starts. A half a teammate's Ensemble holds is a
  half that never started — no row: a held first half ⇒ Codex runs ALONE (an ordinary run, which
  claims its own context); a held second half ⇒ the pair ends on its first half. ⚠ **ON THE READER'S OWN
  PR a held first half stands the WHOLE pair down** (2026-11-11, `startAutoItem` → team-claim.ts
  `readerIsPrAuthor`; the owner: "my teammate has already run Claude, so I don't need to … if it's my PR,
  do nothing and flag the issues, plus do a replies check"): no Codex half alone, no row. The teammate's
  findings show on the AI Review tab (§ Teammates' reviews), the remembered skip holds the PR in the
  sweeper, and the reader's replies on their own Ensemble findings get a replies pass at the held head
  (auto.ts) — on Claude while Codex is locked out (above). On a teammate's PR nothing changes: the
  author's own Ensemble never holds a head, so the reader's Claude half runs and follows up the author's
  review (§ The author's own review), and auto-post's dedupe skips any point the author already posted. The combined post uses
  what ran. The first half's line is renewed until the PAIR ends, then each half's final line counts
  only its own findings in the one post (`finishAutoRunClaim`).
- **With the replies pass** (§ The replies pass): a pair is ONE review in two runs — the pass plans
  replies on BOTH halves' posted findings (each provider's chain), judges each thread on its owner's
  provider, and the outcome re-check counts the open findings of BOTH succeeded halves (the
  consolidated set: merged-away duplicates are never read).
- **Elsewhere the pair is one review too**: the Open PRs column (`getLatestReviewStates`: the pair's
  status and verdict, both halves' counts and "Earlier: …" items), the AI reviews tab (the pair's
  one verdict) and the history's finding counts all leave merged-away duplicates out.

### The finding check (tried 2026-11-01, REMOVED)

A fresh-context check of each blocker and warning after the run (one text-only completion each, on
the run's provider at medium effort, allowed only to downgrade a finding to a question), with the
reviewer told to raise what it could not confirm. In the eval it ran 49 times and changed nothing, and
the relaxed prompt did not lift Claude alone (43% vs 46%). The user removed it the same day: the
reviewer prompt is as before, and the pair is what improves recall.

### The run profiles (decided 2026-11-18)

The user asked for per-surface choices: "Settings → AI holds machine-wide profiles … Run menus open on
the Settings choice and can override the MODEL for one run". ONE stored object per machine,
`accounts.ai_run_profiles` (JSON, sqlite `0206`), shaped by shared `ai-run-profiles.ts`, written only by
`PUT /api/ai/run-profiles` (`parseAiRunProfiles` validates and compacts; the whole object replaces the
stored one), held in memory by `ai/run-profile.ts` and echoed as `MeResponse.ai.runProfiles` (every
surface RESOLVED + `stored` + `effortSource`):

- **REVIEW, per vendor {enabled, model, effort}.** Every review kind: the PR review and its follow-ups,
  the CI review, the story check (ticket review), Check threads, the replies pass and the Build loop's
  review rounds + story check. `reviewPairProviders(detect)` = the pair (on AND signed in);
  `reviewDefaultProvider(detect)` = "one vendor" (first on and signed in and NOT over its usage limit,
  Claude first — the same move as `withCapacity`; all locked ⇒ the first signed in; NO review block ⇒
  `activeProviderId()`, today); `reviewRunModel(p)` = the depth a review on `p` is queued with. At least
  one vendor stays on (the validator refuses none; the SPA locks the last switch, and the only one on
  that is signed in). The MODEL reaches the PR review, its follow-ups, the CI review and the story check
  (`reviewKindModel`: the queued default until a review block is stored, then that vendor's model, set at
  run start with the vendor) and the Build loop. ⚠ **Check threads and the replies pass keep their fixed
  model** (`THREAD_CHECK_MODEL`, `REPLIES_CHECK_MODEL`: short judgement passes over threads); they
  follow the profile's vendor and effort only.
- ⚠ **EVERY GATE ASKS THE RUN'S VENDOR**, never the default provider: the sweepers' readiness
  (`agenticRunReady(ctx, kind, provider)`, `singleReviewProvider(ctx)` for the single-run kinds), the
  routes' pre-flight (CI review, story check, Check threads), and the budget / usage-limit gate
  (`automaticRunAllowed(…, provider)`: the CI and ticket sweeps, auto fix with `fixChoice(...).provider`,
  dependency fixes, the fix manager). An auto fix resolves `fixChoice` ONCE and, with a choice stored,
  hands the start its vendor with the model, so the pair cannot drift while it waits in the start
  queue. A dependency fix follows the same rule (`dependencyFixChoice`: NULL ⇒ `DEFAULT_AI_FIX_MODEL`
  and the start's vendor, as before). The Build loop's imported review row on the new PR is stamped
  with the lead half's model and effort (`markReviewRanOn`), never a constant.
- **FIX {provider, model, effort}** (AI Fix, Plan first, auto fix, dependency fixes) via `fixChoice`;
  **BUILD {provider, model, effort, rounds}** (story_plan, story_build) via `buildChoice` and
  `buildLoopRounds` (default `STORY_BUILD_LOOP_ROUNDS_DEFAULT` = 5, 1..6; a start's `loopRounds` and the
  tab's control still win for one build). ⚠ **The FALLBACK** (only with a vendor STORED): that vendor
  not signed in or over its usage limit at run start ⇒ the other signed-in vendor at ITS usual model
  (`model: null`) and Default effort; the run row stores what ran. Neither can run ⇒ the stored one,
  whose pre-flight says why. No vendor stored ⇒ `activeProviderId()` (it moves off a locked provider).
- **Effort**: `ai/effort.ts` `surfaceEffortLevel(surface, provider)` = `REVIEW_EFFORT`, else the profile
  (review: that vendor's; fix / build: the block's when the run's vendor IS the block's, else Default),
  else — the field missing — the old single level (`accounts.ai_effort`). `agenticRunEffort(…, env,
  surface)` applies the diff-only step-down per vendor from that level. `resolveSandboxAgentChoice`
  takes `surface: 'fix' | 'build'`. Kinds the effort never reached (diagrams, chats, docs) still don't.
- ⚠ **NULL / missing = TODAY, exactly**: no block ⇒ the default provider, the usual models, the old
  level everywhere — and AUTO FIX keeps inheriting its review's depth (`auto-fix.ts`: only
  `fixChoice(...).configured` switches it to the profile's model). The SPA writes back ONE block per
  change (`lib/runProfiles.ts`), the others as stored, and never copies an env level in.
- **Compat**: `PUT /api/ai/effort` stays; it writes `ai_effort` AND drops every profile effort
  (`provider-store.ts` `withoutEfforts`), so the one level reaches every surface again. No Settings
  control sends it.
- **Menus**: `lib/modelPick.ts` `profileOpening` — AI Review opens on the pair (two on and signed in) or
  the one vendor at its model; AI Fix / Plan first and Implement's start on their profile while its
  vendor can run. Implement's start panel opens its rounds on `runProfiles.build.rounds`.

### The effort setting (decided 2026-10-26; superseded by § The run profiles)

⚠ **Since 2026-11-18 there is no single Effort control**: each review vendor, AI Fix and Implement story
has its own effort (§ The run profiles); the stored level below is the fallback a profile that says
nothing reads, and `PUT /api/ai/effort` the compat path. The rest of this section (the map, Default,
diff-only, precedence) still holds per surface and vendor.

The user compared Opus 5.5 (pinned at medium, 30 turns) with Codex GPT-6 Astra (high) on one PR and
asked to "make effort a setting". Settings → AI → **Effort** (`AiProviderSection.tsx` `EffortControl`,
`PUT /api/ai/effort`, `accounts.ai_effort`, sqlite `0130`) holds ONE level for both providers:
Default, Low, Medium, High, Extra high, Max.

- **It reaches EVERY review** (2026-11-01): the PR review (lead, specialists, follow-ups), the CI review,
  the story check (`ticket_review`) and Check threads, plus AI Fix, Plan first and Implement story, on
  both providers (`agenticRunEffort` passed as `claude.effort` and `codex.effort`). At Default each run
  sends exactly the level it sent before. Diagrams and chats keep their fixed depth.

- **The map is the identity** (`packages/shared/src/ai-effort.ts`). Claude's Agent SDK `effort` and
  Codex's `model_reasoning_effort` both take `low | medium | high | xhigh | max`: Opus 5.6 and Sonnet 5.6
  accept all five with adaptive thinking; the Codex CLI 0.164.0 enum is `none | minimal | low | medium
  | high | xhigh | max | ultra` (read from the binary), with Sol and Terra taking low … ultra and Luna
  low … max. `none`, `minimal` and `ultra` have no Claude counterpart and are not offered. So "High"
  is `high` on both, which is the fair comparison the user asked for.
- **Default (NULL) is today's behaviour, exactly**, because today's defaults are not one level:
  Claude medium (diff-only medium on Opus, low on Sonnet), Codex by depth (deep high, standard medium,
  fast low; diff-only one step lower). A chosen level runs at that level on a worktree run. Diff-only
  it runs one step lower, but NEVER below what Default runs that review at — unless the chosen level
  is itself lower, when it runs at the chosen level (`diffOnlyEffortAt`). ⚠ Without that floor,
  picking Medium (what Default already runs Opus at) dropped Opus's diff-only reviews to low.
- **Who it reaches** (`ai/effort.ts` `agenticRunEffort`, read ONCE at the run's start): the PR review
  (`review/agent.ts`: the lead, Claude's specialists through the SDK's per-agent `effort` — sent only
  when a level is chosen — and Codex's Ensemble-run specialists), its follow-up re-reviews (same runner),
  AI Fix and Plan first (`coding/ai-fix/manager.ts` decides it, `GenerateFixArgs.effort` /
  `GeneratePlanArgs.effort` carry it), and "Implement story"'s workspace session (`story_plan` chat turns, `story_build` build turns; read
  once by `sandbox/drivers/index.ts` `resolveSandboxAgentChoice`, docs/SANDBOX.md § Agent drivers). Claude gets it as `spec.claude.effort`
  (`sdkModelOptions(model, mode, effort)`), Codex as `spec.codex.effort`. Every other kind keeps
  `defaultRunEffort`. A provider switch never changes the level, only who reads it.
- **Precedence**: an explicitly set `REVIEW_EFFORT` (one of the five) WINS and locks the control
  ("Set by REVIEW_EFFORT"; the PUT answers 409). `REVIEW_DIFF_ONLY_EFFORT`, when set, decides every
  diff-only review on both providers, at Default too. ⚠ **Both env vars reach EXACTLY what the
  control reaches** (the review, AI Fix, Plan first, the workspace session) — `defaultRunEffort` reads no environment, so the
  CI review, ticket review, diagrams, Check threads and chats keep their fixed
  depth (Opus medium, as under the old pin). Before 2026-10-26 these two variables also moved
  Sonnet on every Claude kind; that was dropped so the label under the control is the whole story.
- ⚠ **The Opus 5.5 pin (`PINNED_EFFORT`) is GONE.** What stays fixed is real: both models always get
  `thinking: {type: 'adaptive'}` and are never sent disabled thinking, a thinking budget or a forced
  tool choice.
- **No turn limit**: a WORKTREE review has no turn limit on either provider (Codex never had one; the
  owner removed Claude's on 2026-10-26 so the two compare fairly) unless `REVIEW_MAX_TURNS` is set
  (`config.reviewMaxTurnsPinned`), which caps it at that number. The tool-less diff-only cap (6) and AI
  Fix's caps are unchanged. ⚠ `REVIEW_BUDGET_USD` ($6.75) still stops a run on an API key, and is not
  scaled by effort.
- **Stored and labelled**: the run stamps the effort it SENT with its provider and model
  (`AiRanOn.effort` → `claude_reviews.effort`, `ai_fixes.effort` / `plan_effort`), and
  `aiRunLabel(provider, model, effort)` adds it: "Claude Opus 5.6 · high", "Codex · GPT-6.1 Sol ·
  extra high". A NULL (older row, queued run) reads as before.

### The review tab's history

"Reviews on this PR" (the review history rail, `components/TeamReviewLayout.tsx` `ReviewHistoryRail`, rows from
`lib/teamReview.ts reviewsOnPr`; replaced the "Showing …" drop-down on 2026-11-04) lists EVERY review:
the reader's runs (all providers, all heads; `listClaudeReviewHistory` is uncapped) and every
teammate's posted review, newest first. A row is "<avatar> You · 3 Nov · 8a8ec14 · Request changes ·
Claude + Codex", each part in its own aligned column (no "Auto review", depth or cost — 2026-11-10); the
newest 10 show, "Show all n" opens the rest — the status ("Running", "Queued", "Failed") in place of the verdict
when not finished. A Claude + Codex pair is ONE row, addressed by its latest half's id (either half's
id shows it, `itemShows`); a replies pass reads "Replies checked". ONE row is NOW, found by IDENTITY
(`nowReviewKey`): the row holding the reader's latest FULL review (with none, the newest teammate
review) — never the first row, since a newer replies pass is listed above it. The tab shows the PR as
it stands there (§ Teammates' reviews → The tab's team layout). Any other row, a newer replies pass
included, opens that review READ-ONLY under a bar naming it, with "Back to now"; a past review shows
no live Story check or CI check (nothing can be started from it). **NEWEST ALWAYS SHOWS** (`nextShownReview` over
`newestReviewKey`): the next review that starts or lands — the reader's (a row appears the moment a
run is queued, auto or manual) or a teammate's newly imported one — takes over from a past review.
Editing and posting stay on now only. AI Fix keeps no per-PR run selector (only "Earlier fixes
pushed").

### The Codex runner

- **The CLI, run directly** (`ai/codex/run.ts`, argv from `ai/codex/config.ts`): `codex exec --json
  --strict-config --skip-git-repo-check -C <cwd> --output-schema <file> -m <model>`, the prompt on
  stdin. Not the SDK: it cannot pass `--strict-config` and hides stderr, where Codex writes its
  refusals. `--strict-config` makes an unknown `-c` key an error, so a typo cannot unlock anything.
  No `--ephemeral` (the retry needs the session file), no `--ignore-user-config` (the config is
  Ensemble's own), no `--dangerously-bypass-hook-trust`.
- **Locked settings**: ONE list, `LOCKED_SETTINGS`, written into Ensemble's `config.toml` AND passed as
  `-c` on every `codex exec` and app-server start: `approval_policy="never"`,
  `forced_login_method="chatgpt"`, no shell, no image reads, no web search, no history, no
  analytics, no subagents, `project_doc_max_bytes=0` (the only thing that keeps a PR's own
  `AGENTS.md` out of the prompt), `skills.include_instructions=false`, and every plugin, app,
  connector, memory and goal feature off. Writes use `sandbox_mode="workspace-write"` with the
  write roots only, no network, and `/tmp` and `$TMPDIR` excluded; everything else is `read-only`.
- **Reads: Ensemble's workspace MCP server** (`ai/codex/workspace-mcp.ts`, `workspace-files.ts`). With
  the shell off, `read_file`, `list_files` and `search` are the run's only way to see files. Every
  path is placed by the same rule as the Claude path guard (`realPathFor`) and refused outside the
  read roots. Globs and search use a linear-time matcher (`linear-regex.ts`). Node built-ins only,
  because Codex starts it by file path.
- **The PreToolUse hook** (`ai/codex/hook.ts`, rule in `hook-rule.ts`) is an ALLOW-list with matcher
  `.*`: write tools only inside the write roots, `mcp__workspace__*` only inside the read roots,
  `update_plan`; every other tool is denied. It fails closed. ⚠ Codex skips an untrusted hook
  WITHOUT A WORD, so every run (and every `complete()`) first writes the trust entry into Ensemble's
  home and refuses unless `verifyHookTrusted` sees it trusted with our hash AND it denies a canary
  call. The roots travel in `LIMN_CODEX_GUARD`, so the command and its hash are the same for every
  run.
- **Results.** Each result tool (`submit_review`, `submit_fix`, …) becomes ONE strict JSON Schema
  (`ai/result-schemas.ts`), built from the same zod shape the Claude tool uses. The final answer is
  mapped back to the tool's arguments, parsed against that shape and handed to the SAME handler,
  so every server-side check (`validateDesign`, the fix's shown-ref check, the digit gate, …)
  stays where it is. A rejected answer gets ONE retry on the same thread (`codex exec resume`);
  then the run fails.
- **Specialists are run by Ensemble**, not by Codex subagents (`ai/codex/specialists.ts`): up to the
  same cap, chosen in code (`pickCodexSpecialists`), each its own read-only run in parallel, before
  the lead; their reports reach the lead fenced, and a skipped or failed one is named. An automatic
  review asks the spend gate before each.
- **Writes are read from git**, never from the event stream (a refused patch emits nothing): the
  changed files are what `git status` shows in the write roots; a change outside them fails the run.
- **Effort**: the run profile's effort for the surface and vendor when one is set (the review, its
  specialists, AI Fix and Plan first; § The run profiles); otherwise the Default by depth: deep = high,
  standard = medium, fast = low, and a diff-only review one step lower (`ai/effort.ts`
  `defaultRunEffort`; `codexReviewEffort` for the chat and Check threads). Default agent timeout 45
  minutes; a stop signals the whole process group.
- **Clean-up.** Codex keeps every run twice in Ensemble's home (the rollout file and its own sqlite
  rows), and both hold PR text. Once a run's usage is recorded, its thread is queued
  (`ai/codex/threads.ts`): one app-server per drain calls `thread/delete`, the rollout file is
  removed whatever that answers, and the log rows go by `thread_id`. Anything older than a day is
  swept every six hours and at boot. Account erasure deletes the files (`rollouts.ts`).
- **What Codex cannot do here**: a PDF docs build refuses on Codex (it cannot read PDF pages).

### Sign-in, models and cost

- **Ensemble's own Codex home, `~/.ensemble/codex`** (`ai/codex/home.ts`). Every Codex process Ensemble starts
  gets `CODEX_HOME` pointed there. ⚠ The reader's `~/.codex` is never read or written, and its
  `auth.json` is never copied (a ChatGPT refresh token rotates, so two copies would sign one out).
  Sign in with `ensemble ai login codex` (`--device-auth` on a headless machine) or from Settings
  (`/api/ai/codex/login`, driven through `codex app-server`); `ensemble ai logout codex` signs out.
- **ChatGPT sign-in only.** The OpenAI API-key route is REFUSED ("Codex with an OpenAI API key is
  not available yet — sign in with ChatGPT") until `CODEX_PRICES_PER_MTOK` holds real prices,
  because an unpriced run would record US$ 0 and no US$ cap would trip. Codex itself enforces it
  (`forced_login_method="chatgpt"`), and Ensemble checks the sign-in KIND before every run; a sign-in
  whose kind is not yet confirmed does not run.
- **Models per role** (`CODEX_MODEL_FOR_ROLE`, pinned for `@openai/codex` 0.164.0): deep =
  `gpt-6.1-sol` (the default), standard = `gpt-6.1-terra`, fast = `gpt-6-luna`. ⚠ `gpt-6-astra` was
  deep until 2026-10-26: at High it spent a ChatGPT Plus 5-hour window in about two reviews, so the
  owner moved Codex to Sol and Terra. Stored Astra rows still label, and `requestModelOf` maps them
  to deep. A review on Opus runs deep, on
  Sonnet standard. A Claude model id passed through is never sent to Codex. Re-check the table on
  every CLI bump (`codex debug models`).
- **Usage and cost.** Codex reports tokens, never US$. On a ChatGPT sign-in a run costs US$ 0 and
  its tokens are recorded; the provider writes its own ledger row (`usageRecord`), so the caller
  writes none. A cancelled run records NULL tokens. Reasoning tokens are part of output tokens and
  are never added on top. Per-run `budget.usd` and turn caps are Claude's; a Codex run is bounded
  by its timeout.
- **The ChatGPT budget share is TOKEN-WEIGHTED** (`packages/shared/src/ai-budget.ts`
  `codexWindowSharePct`): Ensemble's tokens in the window ÷ the account's tokens in the window × the
  window's `usedPercent`. The windows (5-hour and weekly, whole percent, with resets) come from
  `account/rateLimits/read`, the account's tokens from `account/usage/read`, read by a background
  probe at most every 5 minutes. Both counts cover the SAME span. Unknown account tokens leave
  Ensemble's share unknown, which never blocks. The share is coarse (whole percent); the copy says so
  behind the ⓘ.
- **Install.** The Codex CLI is downloaded when the reader picks it (Settings → AI's Download, or
  `ensemble ai install codex`), into `~/.ensemble/ai-runtime`; a Codex not picked reads not installed everywhere; `ENSEMBLE_CODEX_PATH` points at a codex program of your own.
  See [PACKAGING.md](PACKAGING.md).

## Related repos (2026-10-26)

Repos of ONE workspace the reader reviews together — a frontend and its backend. A DEEP review of a PR
in one reads the matching change in each related repo, read-only, beside the ticket peers. Asked for
after a review of `ledger-metric-frontend#418` missed a bug only the backend branch of the same name
showed.

- **The setting** (Settings → Workspace → Related repos, `RelatedReposSection`; shown on
  `me.ai.enabled`). `GET /api/workspaces/:id/related-repos` → `{workspaceId, pairs}`; `PUT
  /api/workspaces/:id/related-repos/:repoId {relatedRepoIds}` REPLACES that repo's relations. Table
  `repo_relations` (migration `0131`), keyed `(account_id, workspace_id, repo_id, related_repo_id)`,
  three composite FKs. ⚠ **SYMMETRIC, STORED BOTH WAYS** (two rows per pair, written and deleted
  together). ⚠ **Both repos must be members of the row's workspace NOW**: a move out (`assignReposToWorkspace`,
  `rehomeReposToDefault`, `deleteWorkspace`) or `deleteRepo` drops the repo's rows
  (`dropRepoRelations`), and every reader joins membership anyway. At most
  `RELATED_REPOS_MAX_PER_REPO` (8) per repo, ⚠ ON BOTH SIDES: `setRelatedRepos` skips a partner that
  already has 8 relations of its own (Settings disables its box, "already has 8"; `partnerIsFull`),
  else nine repos each saving [A] gave A nine. Off by default (no rows). In the export and the erasure.
- **The map** (2026-11-02, `RelatedReposSection`; geometry + draft arithmetic pure in
  `settings/relatedReposGeometry.ts`, pinned by `test/relatedReposGeometry.test.ts`). Two columns of
  the workspace's repos: select one on the LEFT (a listbox; default the first with a relation, else
  the first; each row counts its stored links), click repos on the RIGHT (`aria-pressed` buttons; the
  selected repo itself and a full partner disabled, "already has 8"; when the selected repo's draft
reaches 8 the rest are disabled UNLABELLED and one line under Save says so — `blockReason`, never blame
the partner) to toggle the DRAFT. An `aria-hidden` SVG draws a
  cubic curve + arrowhead per link from the selected row's right edge to each partner's left edge:
  solid = stored, dashed accent = to add, faded dashed = to remove; hover on a row or a curve
  highlights that pair. Re-measured (rAF) on ResizeObserver, list scroll and row changes; a row
  scrolled out of its list pins its end to the list edge, faded (`clampToBand`). One line beside Save
  ("Not saved: 1 to add.") + Discard. ⚠ The save path is unchanged: ONE repo's full list per PUT, and
  selecting another repo drops an unsaved draft. A shared owner is left off the names. Below `md`
  (`PHONE_QUERY`): the old stacked checklist (picker → checkboxes) plus the pair list.
- **The match** (`review/claude-review/related-repos.ts` `relatedRepoPeersFor`), per related repo, the
  FIRST that holds: (1) an OPEN PR whose head branch has the same name → "Companion PR: same branch
  name"; (2) an OPEN PR whose title or branch carries one of this PR's ticket keys → "Companion PR:
  same ticket" (`sharedTicketKeys`, below); (3) a BRANCH of the same name with no PR (one REST read,
  `fetchBranchHeadSha`, only when 1 and 2 found nothing; never the default branch) → "Companion
  branch"; (4) the DEFAULT BRANCH → "Reference: default branch". Closed PRs and other accounts' rows
  never match. DB only apart from rule 3. Never throws.
- ⚠ **Rule 2's keys are GUARDED** (`sharedTicketKeys`). A lower-case branch key (`fin-1048-…`) is the
  same shape as an ordinary `fix-2-login` / `node-18` branch — the tracker's largest false-positive
  source. With the workspace tracker's project keys set (`workspace_trackers.project_keys`), only
  those prefixes count, in any case, title or branch (exact). Without them, the branch is read
  upper-cased but a shared key counts only when at least ONE of the two PRs writes it in upper case in
  its TITLE, as the tracker reads a title. So `fix-2-login` never matches `fix-2-timeout`, and the FIN
  case (`FIN-1048: …` in the frontend title, `fin-1048-…` as the backend branch) still does.
- **The peers** (`manager.ts` `reviewPeersFor`): related CHANGES (1–3) lead, with a ticket peer that
  sits IN a related repo beside them; then the other ticket peers as before, then default-branch
  REFERENCES; ONE cap, `TICKET_REVIEW_PEER_MAX_FOR_PR_REVIEW` (still 4: each peer is a full checkout
  plus prompt bytes, and a related repo is one peer at most). A related repo that already has a ticket
  peer is skipped by the walk — that PR is its companion change — and ⚠ that ticket peer is MOVED UP
  into the leading group, or the cap could drop it after the walk had skipped the repo, and the review
  read nothing from a repo the reader related. The walk is told the cap (`maxPeers`) and stops once
  the leading group is full, so no rule-3 GitHub read is spent on a change the cap would drop. Refs
  `X1…` in that order.
- **The checkout** (`review/peer-checkouts.ts` `checkOutPeers`, shared with the replies pass): a PR peer at its head (`prepPeerWorktrees`), a branch
  or default-branch peer at the branch tip (`prepDefaultBranchCheckouts`, `RunReviewArgs.peers[].kind`).
  All are READ roots: Claude's path guard and `additionalDirectories`, Codex's workspace MCP server and
  its PreToolUse guard (`roots`, never write roots; pinned in `codex-review-runs.test.ts`).
- **The prompt.** Ticket peers alone keep "## Related PRs on the same ticket" BYTE-IDENTICAL (golden
  `worktreeTicketPeers`, generated from the old builder). Any related-repo peer switches to "## Related
  code in other repositories" (golden `worktreeRelated`): one heading per peer naming its kind, the
  title / branch / ticket / files FENCED (`RELATED PR Xn` or `RELATED CODE Xn`) — ⚠ a branch name is
  other people's text and never sits in a heading — and one added rule: a default branch is the
  repository as it stands, read only to see what this PR calls or is called by.
- **What was read** (`claude_reviews.peers_read`, `RunReviewResult.peersCheckedOut`): only the peers
  that checked out; served as `ClaudeReview.alsoRead` (2026-11-03: no longer shown on the AI Review
  tab; `reviewPeerReadLabel` still words it, "acme/api#21, acme/infra @ fin-1048-…").
- **The replies pass reads them too** (2026-10-29): the SAME `reviewPeersFor` peers, checked out the
  same way, as read roots on both providers, under "## Related code in other repositories" (the same
  per-peer blocks, `pushRelatedPeerBlocks`; its own short intro, so the PR-review goldens are
  untouched). Plus the PRs a reply LINKS to — § The replies pass.
- **Not the ticket review.** It reads every PR on its ticket already (and the default branch of the
  merged members' repos); it does not use `reviewPeersFor` and is unchanged.

## Peers whatever the local setup (2026-12-06)

A review of `#760` called the matching backend PR `#591` "not part of this review": it had no tracker, no
related repos and no synced copy of the other repo, so `reviewPeersFor` (local state only) returned `[]`, and
the agent had no way to look. Now (fixture `review/peer-tools/__fixtures__/bmd-847-same-branch.json`):

- **GitHub discovery** (`review/peer-tools/discover.ts` `discoverGithubPeers`, via `manager.ts`
  `reviewPeerPlan`): ONLY when the local sources found no CHANGE. In order: the SAME HEAD BRANCH across the
  owner (`head:<branch>` search, `org:` then `user:`), the PRs the PR LINKS (timeline cross-references and
  connected events, links in the body and comments; a bare `#N` is skipped), then the TICKET KEYS in titles
  (`"KEY" in:title`, ≤ 2 keys). Same repo, closed PRs and repos outside the allow-list are skipped. Found PRs
  lead the peers (their repos' references dropped), checked out through the clone cache like a ticket peer,
  under ONE cap (`TICKET_REVIEW_PEER_MAX_FOR_PR_REVIEW`). Cached 10 min per (account, head). A rate-limited
  read STOPS the walk (pre-empted, never an error); nothing here throws.
- **The lookup tools**, on EVERY reviewer run (full review, follow-up, replies pass, cover check, Check
  runs): `find_related_prs`, `read_pr`, `read_file_at_ref` (`review/peer-tools/session.ts`). They run IN THE
  HOST with the reader's token (`github.ts` `hostPeerGithub` → `getAccessToken`); the agent never holds a
  token and `Bash` stays denied. ⚠ ALLOW-LIST: the reviewed PR's owner plus every repo this account syncs
  (plus the accepted team rules' `related_repos`), refused before any read. ⚠ CAPS: 12 calls per run, 24 000
  characters per answer, a diff 16 000, 100 files, 400 lines a file, 8 results a search. Every answer is
  FENCED with a per-run random tag (untrusted). Claude: an own-tool MCP server through the
  `ai/providers/claude.ts` seam (`AgentRunSpec.lookups`, in `ownServers`). Codex: the workspace MCP server
  lists them and forwards each call over a per-run private socket (`ai/codex/host-tools.ts`, a 0700 folder,
  a random token), and the PreToolUse hook allows exactly these names (`HOST_LOOKUP_TOOLS`); `LOCKED_SETTINGS`
  is untouched.
- **Recorded**: every PR or file read lands in `peers_read` with `source: 'on_demand'` (Check runs have no
  such column and record nothing).
- **Diff-only reviews** get a capped summary of each peer (3 000 characters of diff each, 10 000 in all) plus
  the tools, and at least 12 turns.
- **The prompt rule** (`PEER_LOOKUP_RULES`): never call another PR "not part of this review"; look it up,
  and say what was searched when nothing turned up (`peerSearchNote`). Goldens `systemWorktreeLookups`,
  `systemDiffOnlyLookups`, `worktreeDiscovered`; Codex wording through `ai/prompt-tools.ts`.
- **Replies and follow-ups**: a reply's link to a PR not stored here is fetched from GitHub
  (`replies-linked-prs.ts` `linkedFromGithub`) when allow-listed.
- No new route; automatic runs still ask `automaticRunAllowed` first.

## Reference docs in a review

When the PR's workspace has "Use reference docs in Claude Review" on and its library has a built
document, the PR review and the ticket review may READ the library
(a read-only path-guard root), get the navigation block in their system prompt, and report the passages
they relied on in `docReferences` (a PR finding also carries `docRefs`). The server checks every one (the
link names a built section; the quote is in it) and drops the rest. Off ⇒ prompts, tools and shapes are
byte-for-byte unchanged. Full contract: [REFERENCE-DOCS.md](REFERENCE-DOCS.md) § Use in reviews.

## SonarCloud in a review

When the PR's workspace has SonarCloud set up, a run takes (or reuses) the head's stored snapshot before
it builds the prompt and adds a fenced "SonarCloud analysis of this commit" block (the 25 most severe of
up to 50 items, as evidence, never to be copied). The tab lists each item as a row of its queue, and the
list's tools hold Refresh, Open in SonarCloud and a "Post SonarCloud findings" button (no section of
its own since 2026-12-14): ONE separate GitHub review per (PR, head) — inline threads on
changed lines, everything else in its summary body (docs/SONARCLOUD.md § Posting) — claimed before the write, never
retried; an auto review posts it under auto-posting's `sonar` kind. AI Fix seeds the same items as
`Q<n>`. Contract: [SONARCLOUD.md](SONARCLOUD.md).

## Open points (the ticket's undecided parts, 2026-11-06)

A ticket often ships with points not final when it was written ("Content depends on UCD confirming").
The PR review names the code that depends on each, so the developer and their agent can chase it.
⚠ **OPEN POINTS NEVER AFFECT THE OUTCOME**: no finding, no severity count, no verdict, no "approved"
rule reads them.

- **INPUT.** Before the prompt, the manager (`reviewOpenPointsFor`) asks the ticket source for the PR's
  open points WITH A RE-READ of its tickets (`openPointsForPr(…, {refresh: true})`; the deliberate
  exception to "read when received" — [TRACKERS.md](TRACKERS.md) § Open points). A failed re-read uses
  the stored copy (`fresh: false`). None ⇒ prompt, tool shape and stored row exactly as before.
- **THE PROMPT** (`prompts.ts` `pushOpenPointsSection`, user message): "## Open points on the ticket",
  one sentence that they are not findings and never move the verdict, one that asks for the code that
  depends on each, then each point nonce-fenced as `OPEN POINT OP<n> (<KEY>)` (in the nonce scan), ≤
  `OPEN_POINTS_PROMPT_MAX` (30). The closing line names `openPoints` among the fields. The words are
  PROVIDER-NEUTRAL (no tool names, no "leave it out"), so a Codex run sends them as they are; only the
  closing "call submit_review" line is swapped (`codex-wording.ts`). Golden: `worktreeOpenPoints`.
- **THE RESULT** (`schema.ts` `buildOpenPointsField`, added only with `RunReviewArgs.openPoints` —
  `ResultShapeOptions.openPoints`, so Codex's strict schema follows): `openPoints: [{ref, code: [{path,
  line?, note}]}]`. `open-points.ts` `reconcileOpenPoints` keeps EVERY point shown (so the reader sees
  it exists even with no code), only refs that were sent carry code (≤ 5 per point, notes clipped), and
  stores `claude_reviews.open_points` (`ClaudeReviewOpenPoints {fresh, readAt, points}`, migration
  `0171`). A pair: one section, each point with both halves' code (`mergeOpenPoints`, pair-view.ts).
- **SHOWN** as "Open points" with a "Not blocking" chip, after CI check (`ClaudeReviewOpenPoints.tsx`,
  section `open`): each point, its ticket key, the code (a link into Changes when the file is in the
  PR), "No code in this PR depends on it." otherwise, and a line when it came from the stored copy.
- **POSTED** in the review body, auto and manual alike (`openPointsPostBlock`): "#### Open points on the
  ticket (not blocking)", "Not decided when the ticket was written. They do not affect this review's
  outcome.", one bullet per point with its code. Auto: just before the footer
  (`withOpenPointsBeforeFooter`); manual: after the reader's body (`withOpenPointsBlock`). HTML comments
  are stripped from point text; the seam appends the marker as always. A run that posts nothing posts
  no open points.
- **NOT YET**: the TICKET review does not get open points.

## Push summaries (what each push changed, 2026-11-06)

Every FULL review (auto or manual; never a replies pass) writes ONE short summary of the pushes since
the previous full review on the PR: what changed, and how it bears on the earlier findings and the
review threads ("Adds the null check that thread R2 asks for."). ⚠ **NO EXTRA MODEL RUN** — it is a
field of the review's own result. Rapid consecutive pushes between two reviews are ONE range, so one
summary; commits are never summarised one by one. It never moves the verdict.

- **THE RANGE** (`push-summary.ts` `previousFullReviewHead`): from the head of the newest SUCCEEDED full
  review before this run (any provider, `kind IS NULL`), EXCLUSIVE, to this run's head. No earlier
  review ⇒ the first review summarises the whole PR (`fromSha` null).
- **WHEN IT IS ASKED** (`planPushes`, pure): not when the head did not move since that review. When the
  follow-up's "Changes since the previous review" diff starts at the same head, the section points at
  it (no second read); otherwise ONE compare read (`fetchCompareDiff`, the PR's files) whose diff is
  nonce-fenced as `PUSHED SINCE PREVIOUS REVIEW` (in the nonce scan). No diff, or the pushes changed
  none of the PR's files ⇒ not asked. A failure costs the summary only.
- **THE PROMPT** (`prompts.ts` `pushPushSummarySection`, user message): "## Push summary", the range,
  and one line of rules (at most two sentences or three or four '- ' bullets; not per commit; never the
  verdict). PROVIDER-NEUTRAL words; the closing line names `pushSummary`. Without it the prompt is
  byte-identical (golden unchanged); golden `worktreePushSummaryFirst` was ADDED deliberately.
- **THE RESULT** (`schema.ts` `buildPushSummaryField`, only with `RunReviewArgs.pushSummary` —
  `ResultShapeOptions.pushSummary`, so Codex's strict schema follows): `pushSummary: string | null`.
  `cleanPushSummary` keeps plain text: control characters out, ≤ 4 lines, ≤ `PUSH_SUMMARY_MAX_CHARS`
  (600). Stored on the run row: `claude_reviews.push_summary` + `push_summary_from_sha` (migration
  `0172`; the range ends at `head_sha`). No text ⇒ both NULL. A pair writes one per half; readers keep
  the newest per head (shared `newestPushSummaryPerHead`).
- **READ** by ONE core reader, `db/push-summaries.ts` — `GET /api/prs/:id/push-summaries` (the PR
  Activity tab) and the Feed's commit runs (`FeedItem.pushSummaries`). Shown: docs/FRONTEND.md § Push
  summaries. Not posted to GitHub.

## Data, not only code (2026-10-26)

An Opus-vs-Astra comparison on five LEDGER PRs found that every bug BOTH models missed was a DATA-lifecycle
bug: a value one side writes that the other side cannot read back ("30+" vs ">30"), stored values outside
a filtered list wiped on Save, 0 stored where "no value" was meant. The prompts pointed reviewers at CODE
contracts only. So (both providers — Codex renders the same text):

- The full-checkout system prompt's "Why you're here" has a "Follow the DATA" bullet: for each value
  written, stored or sent, find its readers and check they handle every value the writer can now
  produce; existing stored values must survive an edit that does not touch them; "no value" stays
  distinct from zero or "".
- The `impact` specialist carries the same rule (no seventh lens: a new lens is a schema/UI change).
- `FINDINGS_AND_FINISHING` (both modes) asks the lead to re-check every finding, its own and the
  specialists', before submitting, and to drop or turn into a 'question' any it cannot confirm (Opus
  had submitted one wrong finding).

`prompt-golden.json` pins the USER message only, so it did not change.

## The PR description is read live (2026-12-15)

Every prompt that shows the reviewed PR's description (the review's `## PR description`, the review
chat's PULL REQUEST block, and peer discovery's scan for linked PRs) takes it from GitHub at run time
through `review/live-pr-body.ts` (`livePrBody` / `withLivePrBody`), via the host's peer read
(`ctx.github.peerGithub(...).pr`, the reader's token, rate limit pre-empted). A failed or skipped read
falls back to the stored `pullRequests.body`; an empty description on GitHub is an answer ('').
Nothing is written back.

Why: under lean storage (the default; docs/BACKEND.md § Lean storage) the stored column is NULL, so a
teammate's review read "(no description provided)" and told the author "The PR description is empty".
A finding answered in the description could then never close on their machine, and their review never
approved (DEFRA/bng-metric-harness#302). Even with `PERSIST_BODIES=true` the stored copy is only as
fresh as the last walk.

## A deferral on a thread (2026-12-15)

The thread twin of the follow-up's `reply_accepted` + `acceptKind: 'deferred'` (§ Replies to Ensemble's
findings). A thread judgement (`ClaudeThreadAssessment`, the review's `threads` and the Check threads
pass's `submit_threads`, one item builder `buildThreadReportItem`) may carry `deferred: true`: the point
holds up and is not (or partly) addressed, a person's reply promises the fix later (a ticket, a follow-up
PR), and the reviewer accepts that.

- ⚠ **THE GATE IS IN CODE** (`threads.ts` `deferralAllowed`, applied in `reconcileThreads`): kept only on
  valid / partly_valid + not_addressed / partly_addressed, with a reply by a PERSON after the first comment
  (not automation, not a body with Ensemble's marker), and never when the first comment is an Ensemble
  BLOCKER (`limnFindingPost`). Anything else drops the flag and the judgement holds the point open as
  before. A carried judgement keeps it.
- **It settles the point everywhere the ONE rule is read**: `isStillOpenThread` and `isThreadToFix` are
  false, so it holds no verdict (`earlier-open.ts`), gets no "Still open:" reply (`still-open.ts`), is no
  AI Fix item, posts as `j=a` (`judgedOutcomeOfFollowUp`'s twin, `judgedOutcomeOfThread`), settles a
  teammate's finding in the team view, and shows **Fix later** in the app (`claudeThreadMarker.ts`), in
  the Done group.
- Why (DEFRA/bng-metric-frontend#611): a teammate's Ensemble warning was answered "this is BMD-1145, which
  this ticket blocks". The finding's own Ensemble accepted the deferral; every other reviewer's agreed in
  words but could only say valid + not_addressed, which held an earlier WARNING open, so none approved
  and each posted "Still open" at every head.
- Codex: the field is in the same zod shape, so the strict schema has it (false unless accepted).

## A fix that belongs in another repository (2026-12-16)

A deferral is judged by WHERE the fix can be made, not only by its severity. Two fields on every reply
judgement (the review's follow-up, the replies pass, the cover pass; `fixRepo` also on a thread judgement):
`fixRepo` — the OTHER repository ('owner/name') the change belongs in, null when it can be made here — and
`remedy` — ONE concrete change THIS pull request can make, null when none can. The rule is ONE sentence,
`follow-up.ts` `DEFERRAL_RULE`, in every prompt that judges a reply.

- ⚠ **THE GATE IS IN CODE** (`follow-up.ts` `judgeReplyReport`, fed the PR's `owner/name`):
  - an accepted deferral whose `fixRepo` names a repository OTHER than the PR's (`otherFixRepo`, case- and
    link-insensitive) is ACCEPTED AT ANY SEVERITY, a blocker included; it stores `fixRepo` and shows
    "Reply accepted: to be fixed in owner/name";
  - a blocker's later fix in THIS repository is still refused (`deferralRefused`), and the pushback now
    carries the reviewer's `remedy` ("One way to fix it in this pull request: …");
  - a DISPUTE WITH NO REMEDY whose `fixRepo` names another repository becomes that accepted deferral: a
    reviewer may not refuse a deferral without saying what this pull request can do;
  - with no known PR repository nothing counts as elsewhere (the old rule holds).
- The thread twin (`threads.ts` `deferralAllowed`, `elsewhere`) lets an Ensemble blocker defer the same way;
  the judgement keeps `fixRepo` and the Fix later pill says "To be fixed in owner/name".
- The code can check only that ANOTHER repository is named, not that the fix truly cannot be made here; the
  repository is printed on the reply and the review so a reader can challenge it.
- **One earlier point counts once** (`auto-verdict.ts` `onePerEarlierPoint`, in `countedOf` and
  `openFindingsReason`): both halves of a pair may re-raise the same earlier finding (`priorFindingId`); the
  most severe re-raise stands for it, so one point never reads "2 blockers are still open".
- Why (DEFRA/bng-library#169): a blocker about how the BACKEND edits stored values was answered "the backend
  PR that bumps its bng-library pin keeps unchanged values". Claude accepted it and the code refused it;
  Codex disputed it by asking for the backend work, naming nothing the library PR could change. It never
  approved, and each run said "2 blockers" for one point.

## No praise findings

A review posts only what the author should act on or answer. `praise` is OUT of `submit_review`'s
severity enum (`review/schema.ts`) and `mapSubmittedReview` drops any that arrives anyway. What is
good is ONE line of the summary: the lead sentence, the issue bullets (if any), then exactly one
`- Good: …` bullet. ⚠ `ClaudeFindingSeverity` KEEPS the `praise` member — older runs stored praise
rows and they are never deleted — but every read the SPA, the chat, posting and the counts go
through HIDES them (`isShownFinding` in `claude-review/persist.ts`: `getClaudeReviewById`, the
states fold, `getFindingPostContext` 404s one). Follow-up and the AI Fix seed already excluded
praise; My Turn's "unposted finding" test skips it. NOT applied to `ownPostedCommentsForPrs`: a
praise comment already on GitHub is still Ensemble's own comment. The ticket review never had praise.

## Models

- **Claude Opus 5.6 (`claude-opus-5-6`) is the DEFAULT and the first offered model**
  (`CLAUDE_REVIEW_MODELS[0] === DEFAULT_CLAUDE_REVIEW_MODEL`, pinned by a test). The picker always
  opens on it — it is NOT seeded from the stored run, or every already-reviewed PR would keep
  reopening on its old model. A request with no `model` runs it.
- **Opus 5.5 and Sonnet 5 were REPLACED by Opus 5.6 and Sonnet 5.6 (2026-12-26).** They left the union as
  Opus 4.8 did, but a STORED id maps to its successor (shared `REPLACED_CLAUDE_MODELS` /
  `currentClaudeModel`) wherever a new run is asked for by it: the run profiles' validator (⚠ the boot
  drops a WHOLE stored object it refuses, so an unmapped id would lose every AI setting the reader
  made) and `requestModelOf` (a chat, an auto fix or a resumed session on an old run keeps its depth).
  Finished runs keep the id that ran. **Replacing an offered model means adding a row there.**
- ⚠ **Opus 5.6 needs 30-day data retention**: an API organisation on zero data retention gets a 400.
  Sonnet 5.6 does not need it.
- **Opus 4.8 (`claude-opus-4-8`) is REMOVED, not just unoffered.** It is gone from the
  `ClaudeReviewModel` union, `CLAUDE_REVIEW_MODEL_LABELS`, the price table (`review/pricing.ts`
  `RATES`) and `EFFORT_CAPABLE_MODELS`. `claude_reviews.model` has NO drizzle `enum:` — it was always
  plain `text` (no CHECK), so no migration —
  and `ClaudeReview.model` / `ClaudeReviewSummary.model` are typed `string`. Stored 4.8 rows
  therefore read back verbatim and the SPA prints the raw id (labels are looked up only for the
  offered list). Nothing re-prices a stored run; an id outside `RATES` falls back to Sonnet 5.6 rates
  in the live estimate. Both generate routes (Claude Review and AI Fix) answer 400 for it.
  Retiring a model is now a shared-types + pricing + model-options edit, never a schema edit.
- **Opus's effort is no longer pinned** (2026-10-26, § The effort setting): every run is sent
  an explicit effort (never the API default) — the run profile's effort (§ The run profiles) for the
  review and AI Fix, else the Default (medium; diff-only medium on Opus, low on Sonnet); `REVIEW_EFFORT` /
  `REVIEW_DIFF_ONLY_EFFORT` move both models alike, on the review and AI Fix only. Both models always get
  `thinking: { type: 'adaptive' }`, which overrides any `MAX_THINKING_TOKENS=0` the environment
  might carry. ⚠ **Opus 5.6 and Sonnet 5.6 400 on `thinking: {type:'disabled'}`, on a thinking budget
  (`budget_tokens` / `maxThinkingTokens`) and on a forced `tool_choice`** — nothing in the review,
  coding or llm paths sends any of them (the review relies on the model CHOOSING `submit_review`).
  One table, `review/model-options.ts`, holds the effort-capable and adaptive sets for both
  `review/agent.ts` and `coding/agent.ts`.
- ⚠ **The Agent SDK BUNDLES ITS OWN Claude Code, and the API gates new models on THAT version** —
  the user's own `claude` CLI being current is irrelevant. SDK `0.3.N` ships Claude Code `2.1.N`;
  on 0.3.162 every Opus 5.5 run failed with `400 Claude Code 2.1.162 does not support this model;
  version 2.1.280 or newer is required`. It is now `^0.3.358` (Claude Code
  2.1.358), for Opus 5.6 and Sonnet 5.6. A new model in the picker needs a
  matching SDK bump (regenerate `pnpm-lock.yaml` under the pinned pnpm, and move the sandbox
  Dockerfile's `CLAUDE_CODE_VERSION` with it) and a restart of the
  backend — a running `tsx watch` keeps the old SDK loaded.
- **AI Fix inherits the offered list and opens on `DEFAULT_AI_FIX_MODEL` = `claude-opus-5-6`**
  (`packages/shared`, ONE spelling), read by the fixer picker (`AiFixTab`) and the core start route (`coding/ai-fix/routes.ts`). Its
  effort is Settings → AI → AI Fix's effort (§ The run profiles; Default medium), decided by the fix manager and carried to
  `coding/agent.ts`; the constant carries no effort of its own. `POST /api/pro/prs/:id/ai-fix` checks `model` IN THE HANDLER — there is no ajv
  body schema, because `removeAdditional` would strip `seed`/`reviewText`/`commentTargets`: absent or
  null → the default; a string in `CLAUDE_REVIEW_MODELS` → that model; anything else →
  `400 {error:'ModelNotOffered'}`. No stored fix row's model is ever re-run. Only the FIXER moved:
  the pane's summary stays on Haiku. Opus 5.5 was about 1.33× Sonnet 5's
  per-token price (Opus 5.6 is 2× Sonnet 5.6's), so `aiFixBudgetUsd` went from $3 to **$5**: the heaviest succeeded Sonnet 5 fix
  in the dev DB cost $2.34, about $3.12 at Opus 5.5 rates for the same tokens. An explicit
  `AI_FIX_BUDGET_USD` still beats the default. Pinned by `review/claude-review-ticket.test.ts`,
  `coding/ai-fix/routes.test.ts` and `apps/frontend/test/aiFixModelDefault.test.ts`.
- Price (live estimate only; the recorded cost is the SDK's own): Opus 5.6 is $4 in / $20 out per
  MTok, cache write $5, cache read $0.20; Sonnet 5.6 is $2 / $10, cache write $2.50, cache read $0.10.
- **THE OFFERED LIST IS TWO MODELS: Opus 5.6 and Sonnet 5.6.** Sonnet 4.6 and Haiku 4.5 went the
  way of Opus 4.8 — out of the `ClaudeReviewModel` union, the labels, `RATES` and
  `EFFORT_CAPABLE_MODELS` (and the Haiku-only turn multiplier, `REVIEW_HAIKU_TURN_MULTIPLIER`, is
  deleted). Nothing stored a model as a SETTING then (the run profiles do now, above): stored runs and
  fixes keep their id and print it raw, both generate routes 400 the two ids, and the review chat's
  `chatModelFor` already falls back to the default for a stored run on an unoffered model.
- The story report, once the one agentic run on Haiku 5.5, was REMOVED 2026-10-18 (§ Story report).

## Deep-review specialists

When the router picks `worktree`, the lead reviewer gets a catalogue of specialist sub-agents
(`claude-review/specialists.ts`, passed as the Agent SDK's `agents` option by `review/agent.ts`)
and decides which are worth consulting for THIS change:

| Lens / agent name | Asks |
|---|---|
| `design` | module boundaries, responsibilities, coupling, fit with existing patterns |
| `tests` | changed behaviour with no test, tests that assert nothing, missing edge cases |
| `impact` | consumers outside the diff: other packages/apps, callers, config, schemas, deploy files |
| `accessibility` | semantics, labels, keyboard, focus, contrast — OFFERED ONLY when a UI file changed (`.tsx/.jsx/.vue/.svelte/.astro/.html/.css/…`) |
| `security` | injection, missing authorisation/tenant checks, unsafe input, secrets |
| `performance` | queries in loops, unbounded work, blocking calls, wasted renders |

- **The lead decides, the code caps.** At most `CLAUDE_REVIEW_MAX_SPECIALISTS` (3, shared) dispatches
  per review. ⚠ **The cap is a PreToolUse hook** (`createDispatchGuard`), not a sentence in the
  prompt: the 4th dispatch is DENIED. A hook deny holds under `bypassPermissions`, where
  `canUseTool` would never be asked. The same guard denies any `subagent_type` outside the offered
  catalogue — the SDK's built-in agent types (`general-purpose` …) INHERIT every tool — and rewrites
  an allowed dispatch to the foreground (`run_in_background: false`), with no model override and no
  isolation, so a report is back before the lead submits. Both dispatch-tool spellings (`Agent`, and
  the older `Task`) are policed.
- **Specialists are read-only**: `tools: Read/Glob/Grep`, and `disallowedTools` names Bash, every
  write tool, the web tools, the dispatch tool and the whole `mcp__review` server (no
  `submit_review`). `model: 'inherit'` — a specialist runs on the review's own model.
  `SPECIALIST_MAX_TURNS` (12) each; their spend counts against the ONE `maxBudgetUsd` =
  `REVIEW_BUDGET_USD` (default $6.75, sized for a deep run's three specialists; no per-specialist
  add-on). Cap 3 and 12 turns are a COST choice: most PRs want design + tests + one more, and the
  lead tends to use what it is offered. A run that crosses its budget before `submit_review` fails with no
  findings and is billed anyway.
- **Diff-only never gets them.** `reviewToolPolicy` (agent.ts) offers specialists only when
  `mode === 'worktree'`; otherwise the dispatch tool is added to `disallowedTools` (so a diff-only
  run cannot reach a built-in agent either). Pinned by `claude-review/specialists.test.ts`.
- **Findings flow through the lead.** A specialist replies in plain text; the lead checks it against
  the code, drops what it cannot confirm, and submits the rest through `submit_review` with the
  finding's optional `lens` set. `lens` is stored on `claude_review_findings.lens` (migration `0075`, nullable, no backfill; a stored value outside `CLAUDE_FINDING_LENSES` reads as null)
  and rides `ClaudeFinding.lens` (labels: `CLAUDE_FINDING_LENS_LABELS`). null = a general finding.
- **A deep review always looks at the design**: the worktree system prompt (`systemPromptForMode(
  'worktree', offered)` appends the catalogue section) asks for a `lens: 'design'` finding for
  each design problem in the change as a whole, file-level when it is about the file — and NO
  finding when the design is sound (that goes in the summary's one "Good:" line, § No praise
  findings) — alongside the usual line-level findings. With no specialists offered the
  worktree prompt is byte-identical to before.
- Progress: a dispatch shows as "Asking the <lens> specialist", and a specialist's own steps are
  prefixed with its name (`describeAssistantBlocks` maps `parent_tool_use_id` → lens).
- Cost: a deep review that consults specialists costs more than one that does not — each specialist
  re-reads code in its own context. The per-review budget is the guard; nothing else meters it.

## Follow-up on the previous review

When a run starts for a PR that has an earlier succeeded review, the new run checks that review's
findings **that were posted to GitHub, or are still waiting to be posted** (not posted, not
ignored) and says, for each one, whether the current code deals with it. If there is none, there is
nothing to follow up: the run is an ordinary review, with no "Previous review" prompt section, no
`follow_up` record and no follow-up sentence. A FROM-SCRATCH run (§ From-scratch review) skips all
of this.

- **Which review.** The newest `claude_reviews` row for the same PR and account with
  `status='succeeded'`, an id below the current run's, and `review_mode IS NULL OR review_mode <>
  'skip'` (a skip run read no code). ⚠ The NULL arm is load-bearing: pre-routing rows have no
  mode, and `ne()` alone drops them. `persist.ts` `loadPriorReviewForFollowUp`, account-scoped
  through the repos join.
- **Which findings — POSTED, OR STILL WAITING TO BE POSTED** (`isFollowUpEligible`, the ONE
  selection point: the previous review's own findings and every carried one go through it, so the
  prompt, the stored `follow_up` items, the counts in the templated sentence and the SPA's
  Findings rows all agree). Never praise, never a legacy story finding. A finding is in when:
  - it was **POSTED** (`postedAt != null`, `isPostedForFollowUp`), whatever its `included` tick
    says now: an ignored-after-posting comment is still on the PR. ⚠ The signal is `postedAt`, NOT
    `githubCommentId`: Post review (`markReviewPosted`) stamps `postedAt` on its inline findings
    but stores no per-comment id (they ride the GitHub review), while the single-comment route
    (`markFindingPosted`) stamps both; or
  - it is **NOT POSTED YET and still INCLUDED** (`included === true`: the reader has not ignored
    it) and does NOT repeat a posted comment (`repeatsPosted`: its `priorFindingId` names a posted
    finding — that comment is followed up instead, carried, so a same-commit re-run never re-raises
    it as a new, included finding to post twice). ⚠ **Why (2026-10-27, PR 182520):** the rule used
    to be POSTED ONLY. A same-head re-run of a review whose five findings were all unposted — four
    the server's own left-out re-raises of posted comments (followed up through those comments), one
    NEW and still included — dropped the new one silently: not sent, not named, and the model did
    not happen to find it again, so it vanished from the newest run, the one the pane shows and Post
    review sends. Now it is sent (its fence says "Not posted to GitHub yet", and the lead sentence
    says some were not posted — the wording is unchanged when every sent finding was posted, so
    `prompt-golden.json` holds), locked `not_addressed` on the same head, and raised again
    INCLUDED (`isAlreadyOnThisCommit` needs a POSTED earlier finding). A carried, never-posted
    finding whose re-raise the reader IGNORED is not carried back: the ignore is the reader's latest
    word on it.
  ⚠ **NOTHING DROPS OUT SILENTLY: `follow_up.leftOut`.** Every OWN finding of the previous review
  that is not followed up is named on the stored record with its reason
  (`followUpLeftOutReason`): `ignored` (the reader ignored it before posting), `already_posted` (an
  unposted repeat of a comment on GitHub — the server's own left-out re-raise, or one the reader
  ticked; the posted one is followed up), `settled` (an earlier review accepted a reply on it, see
  below), `story`. Praise is not listed (not a shown finding). The pane prints one muted line
  (`followUpLeftOutSentence`, "Left out: 1 ignored, 4 repeated posted comments."), titles on hover.
  When NOTHING is followed up no record is stored, so nothing is named: every finding left out then
  was the reader's ignore, a settled or a story one. ⚠ The settled list and the backward-compatible
  unjudged-reply load stay POSTED ONLY (`isPostedForFollowUp`): both are about a reply on the
  finding's GitHub thread. The prompt uses the body the user saw: `editedBody` when non-blank, else
  `body` (the routes' `resolvedBody` rule). Follow-up records stored before 2026-10-27 have no
  `leftOut`; they are not rewritten, and the next run's carry-forward re-checks every id through
  the same rule.
- ⚠ **SETTLED BY A REPLY ⇒ OUT OF THE FOLLOW-UP, AND NEVER RAISED AGAIN** (`settled-by-reply.ts`,
  pure; loader `persist.ts` `loadSettledByReplyFindings`, over EVERY earlier succeeded review of the
  PR, account-scoped). A posted finding is settled ONLY when an earlier review ACCEPTED a person's
  reply on its thread (`reply_accepted`, § Replies to Ensemble's findings). Then: it is filtered out of
  `loadPriorReviewForFollowUp` (own AND carried, after the carry bookkeeping), so it is never a P
  item, never on the stored `follow_up` record, never an open earlier finding in the pane and
  never an AI Fix `P` seed item; the prompt lists it (up to 30) under **Settled in an earlier
  review**, one `---BEGIN SETTLED FINDING S<n> <nonce>---` fence each carrying the path, title and the
  reply as data (in the nonce-collision scan), telling the model not to raise it again; and the
  manager DROPS, in code, any new finding that repeats one (`dropSettledReraises`: same path, title
  equal once folded or word overlap ≥ `SETTLED_TITLE_SIMILARITY` 0.6). A finding LINKED to a
  still-open earlier one (`priorFindingId` set) is that one's re-raise and is kept. The review READ
  carries the same list as `ClaudeReview.settledEarlier` (succeeded runs only, DB-only, minus any id
  the run's own follow-up still lists), and the tab shows it in the closed "Addressed, settled or no
  longer applies" group: the reply's author + excerpt and how it was accepted ("not an issue" / "to
  be handled later"), marked "settled in an earlier review".
  ⚠ **RETIRED (2026-10): "resolved + someone else replied + code unchanged ⇒ settled on sight".**
  Resolving is a click, so a RESOLVED thread with a person's reply is now JUDGED exactly like an open
  one (§ Replies to Ensemble's findings). ⚠ **A thread resolved with NO reply is unchanged** — followed up
  on the code and re-raised as before. ⚠ **Backward compatibility:** a finding the retired rule
  settled in an earlier run left the chain WITHOUT being judged, and nothing would bring it back.
  `persist.ts` `loadUnjudgedReplyFindings` (pure rule `unjudgedReplyCandidateIds`) finds earlier
  posted findings with no closing follow-up status (`addressed`, `no_longer_applies`,
  `reply_accepted`) as their NEWEST item, not continued by a later POSTED re-raise and not already in
  this run's follow-up or settled — oldest first, at most `UNJUDGED_REPLY_MAX` (20). The manager
  attaches their threads and keeps only those RESOLVED WITH A REPLY, as CARRIED items, so each is
  judged once on the next run and then follows the ordinary chain. Old runs' stored records are not
  rewritten. Pinned by `settled-by-reply.test.ts` (the rules) and `settled-by-reply-pipeline.test.ts`
  (end to end through the manager).
- **CARRY-FORWARD.** Every item the previous run recorded as `not_checked` names an older finding;
  those are re-loaded (ids from our own stored JSON, re-scoped to this PR + account by the query),
  re-checked for eligibility (so an unposted one drops out) and marked `carried`. Without it, a comment Claude skipped — or one
  over the cap — would silently drop out of the chain one review later. The same load also carries
  a still-open item (not / partly addressed) that no ELIGIBLE (posted) finding of that run raises
  again, when its earlier finding is itself eligible — the re-raise saved ignored because it was
  already on the commit (below), or one the reader never posted. The original comment, which IS
  on the PR, is followed up instead; once the re-raise is posted, the chain runs through it.
- **THE OTHER PROVIDER'S CHAIN** joins after this one (§ Claude + Codex → CROSS-PROVIDER FOLLOW-UP):
  its still-open findings come carried, `raisedBy` the other provider, last in the prompt; never on a
  pair half. A carried item whose raising run was the other provider's keeps `raisedBy` on every
  later run.
- ⚠ **"HAS THE CODE MOVED?" IS PER FINDING.** Each loaded finding carries the head of the review
  that RAISED it (`PriorFindingForFollowUp.headSha`; the carried query selects `cr.headSha`), and
  `findingHeadMoved` compares THAT with this run's head. The plan-level `headMoved` (previous
  review vs now) drives only the compare call: a carried finding is older, so on a same-head
  re-run it would tell the model "nothing changed, answer not_addressed" and copy a stale line and
  an applyable suggestion onto its re-raise. The prompt scopes that sentence to the previous
  review's own findings when a carried one is older and marks each carried block
  `(from an earlier review, at head <sha>)`; each stored item records its own `headMoved`.
- **Caps and fences** (`follow-up.ts`): at most 40 earlier findings and ~24k characters in the
  block, own findings first (blocker → warning → question → nit, then id), carried ones after; the
  rest are `not_checked` with `sent:false, ref:null`. Each finding sits inside a
  `---BEGIN PREVIOUS FINDING P<n> <nonce>---` fence; the nonce is random per run and re-rolled while
  any fenced text contains it (`pickReviewNonce`). The earlier text was written by a model reading
  this same attacker-influenced PR, so it is data.
- **Changes since the previous review.** Only when the head moved: ONE
  `ctx.github.fetchCompareDiff(priorHead…head, paths: changedFiles ∪ the sent findings' paths)` call
  (never throws; wrapped anyway). The filter is client-side, so the extra paths cost nothing, and
  they matter: a push that REVERTS a flagged file drops it out of `changedFiles`, and filtering on
  those alone hid the revert. A clipped patch ends `…(shortened)` so a cut is not read as "the rest
  did not change". Nothing stored, patches clamped to 8k per file and 30k in total, NONCE-FENCED like the
  other blocks (compare's own contract: patches are attacker-authored) and included in the nonce
  collision scan. `filesTruncated` is stated. `ok:false` (force-push, 404, rate limit) degrades to
  "judge against the full diff". The prompt says whether the head moved; when it did not, it
  tells the model the honest answer is mostly `not_addressed`. ⚠ SUPERSEDED for the same-head
  case (2026-10): when this run's head IS the previous review's head, the status is now decided in
  code — see § Only new commits change a judgement. (The old reason not to — the run's head is the
  synced DB head while `gh pr diff` is live — still applies in principle; the product chose
  stability over that edge.) The prompt tells the
  model to LEAVE OUT a ref whose code it cannot see (a file cut from a capped diff_only prompt, or a
  deep-review finding outside the diff) rather than guess — it then records `not_checked` and is
  carried to the next review, instead of a guessed "addressed" dropping out of the chain.
- **Reconcile — NEVER INVENT "ADDRESSED".** `reconcileFollowUp`: unknown refs dropped, a duplicate
  ref keeps its first report, any sent ref not reported is `not_checked`. Stored on
  `claude_reviews.follow_up` with the prior review id, its head, `headMoved` and
  `changesSinceShown`.
- **Raise again.** Every `not_addressed` / `partly_addressed` earlier finding becomes a finding in
  the new review, linked by `claude_review_findings.prior_finding_id` (a SOFT reference, no FK —
  same PR, and retention/deleteRepo delete a PR's findings in one statement). The model is asked
  to raise it with `priorRef`; a finding's `priorRef` links only when its item is open, first
  finding per ref wins. An open item it did not raise gets a SYNTHESIZED finding ("Raised in the
  last review and not addressed yet." — "an earlier review" for a carried one — + Claude's
  explanation + the earlier body): when the code has not moved since THAT finding was raised it
  copies the anchor, hunk and suggestion; when it moved the line is dropped, so posting re-anchors
  to the file's first change rather than asserting a stale line. The next review sees the
  re-raised finding as one of its own, so the chain continues.
- ⚠ **ALREADY ON THIS COMMIT ⇒ SAVED IGNORED.** A re-raise (linked or synthesized) of an earlier
  finding that was POSTED, on a head that has not moved since it was raised
  (`isAlreadyOnThisCommit`), is saved with `included: false`. Findings are otherwise included by
  default, and Post review sends every included finding with no duplicate check, so a same-commit
  re-run (the "Run anyway" path, e.g. to add a user story) would put the same inline comments on
  the same lines of the same commit a second time. The item stores `priorPosted` and the finding
  wears "Already posted"; the reader can still un-ignore it. On a moved head it stays included, but
  ⚠ since 2026-10-14 it is still NOT POSTED AGAIN by hand: its chain is on GitHub, so it carries
  `earlierPost` and reads as posted (§ Auto-posting, "What is already on GitHub") — except as an explicit,
  marked REMINDER ("Reminders").
- **The sentence is TEMPLATED** (`followUpSentence` in shared, e.g. "Last review's 5 comments:
  3 addressed, 1 partly addressed, 1 not addressed.", or "Last review's 3 comments and 2 older
  ones: …" when some were carried — a carried comment is not the last review's) from the
  server-validated statuses — a
  code-derived figure; Claude's explanations are shown separately, as Claude's text. On the wire,
  each follow-up item carries a DERIVED `reraisedFindingId` (the finding whose `priorFindingId`
  matches), and findings carry `priorFindingId`.

### From-scratch review (`fresh`)

`POST /api/prs/:id/claude-review {fresh: true}` starts a run that uses NO earlier review: it
reviews as if it were the first run on the PR (manager.ts `QueueItem.fresh`).

- **What it skips:** the follow-up (`loadPriorReviewForFollowUp` — no "Previous review" section, no
  `follow_up` record, no re-raise, no `priorFindingId` link), the settled-by-reply list and its
  repeat-dropping (`loadSettledByReplyFindings`), the backward-compatible unjudged-reply load, and
  every carried thread judgement (`loadPriorRunForCarry` and `currentThreadAssessmentsForPrs` →
  `planThreadReview(…, null)`). Other reviewers' open threads are still SHOWN and judged afresh.
- **What it keeps:** everything else — routing, specialists, peers, SonarCloud, the reference
  library, the CI review beside a manual run. A `skip`-routed fresh run is an ordinary skip (it
  reads no code); the Check threads run it starts carries its own judgements as usual.
- **Stored** on the run: `claude_reviews.fresh` (migration 0133; true, else NULL), served as
  `ClaudeReview.fresh` / `ClaudeReviewSummary.fresh`; not shown on the tab (its "From scratch" chip was
  removed 2026-11-10). There is no SPA control yet: the route takes it.
- ⚠ **The NEXT ordinary run follows up the fresh run** (the newest succeeded one), so comments
  posted from runs BEFORE the fresh one leave the follow-up chain — that is the point of starting
  over. Auto review never sets it.
- `fresh` is validated on the RAW body: only a JSON boolean (`"true"`, `1`, `null` → 400), because
  Fastify's validator coerces types.

### The author's own review (2026-11-03)

When the PR AUTHOR'S Ensemble reviewed their own PR and posted it (imported as a `kind = 'teammate'` row,
§ Teammates' reviews), the reader's run follows up on THAT review. The author cannot approve their own
PR, so the reader's Ensemble checks each of the author's findings is dealt with, raises anything new, and
may still approve under the workspace's auto verdict. Code: `review/claude-review/teammate-anchor.ts`,
wired in `manager.ts` beside `loadPriorReviewForFollowUp`; test `teammate-anchor-pipeline.test.ts`.

- **When.** A non-fresh run (auto or manual) whose latest full review at or before its head
  (`latestFullReviewAtOrBefore`, `beforeReviewId` = this run) is a teammate row whose poster
  (`source_user_id`) is the PR's `author_id`, with at least one eligible finding
  (`isFollowUpEligible`: an imported finding is POSTED). A newer review of the reader's own anchors as
  before. A NON-author teammate's posted review never anchors; while its Request changes stands, its
  findings join as carried items (§ Teammates' reviews → A teammate's standing block). A
  kept-in-Ensemble review posted nothing, so there is nothing to import: a normal review.
- **What is sent.** The author's findings as the previous review's own (head = their review's head),
  then the reader's own previous review (`loadPriorReviewForFollowUp`, with its carries) as CARRIED, once
  per id; settled ids are out of both (`mergeAuthorAnchor`). On the same head every author finding is
  locked `not_addressed` like any previous review's.
- **The prompt is unchanged**: the same "Previous review" section and wording. A run that does not
  anchor here builds the same bytes as before (prompts.ts untouched; `prompt-golden.json`).
- **The record**: `follow_up.priorReviewId` = the teammate row, plus `follow_up.teammate {userId,
  login}`. The tab heads the section "@carol-dev’s review" (`followUpSectionTitle`) and offers no
  Post reply / Resolve on it.
- ⚠ **NEVER A WRITE ON THE AUTHOR'S THREADS.** Auto resolve, the automatic pushback and "Post reply"
  find a thread's owner through `loadThreadOwners(…, { ownOnly: true })`, which never returns a
  teammate row: Ensemble does not reply on or resolve a teammate's thread (the author's Ensemble resolves its
  own). The judgements show on the reader's tab; the verdict counts them (a re-raise the server left
  out because the comment is already on GitHub still counts).
- **No duplicate comments**: auto-post's dedupe reads the teammate's findings as on GitHub (§
  Teammates' reviews), and so does the MANUAL post's `earlierPost` (`reconcilePostedState` loads the
  teammate rows' posted findings into the chain walk; only the reader's own runs are ever stamped).
- **Writes are decided PER ITEM** (`followUpItemWritable`): the author's items show no Post reply /
  Resolve; the reader's own CARRIED items keep them.
- **The severity chip** (`limn-finding-severity.ts`) reads a teammate's labelled findings; an
  UNLABELLED one (`teammate.unlabelled`) gets no chip — GitHub shows no label.
- **Replies on the author's threads** are judged as on the reader's own (`attachFindingThreads`); a
  Ensemble-marked reply by any login (the author's Ensemble pushback) is Ensemble context, never a person's answer
  (`humanReplies`).
- **The next run** follows up the reader's run as usual: its items carry the author's findings
  forward by id (they share one id space).

### Replies to Ensemble's findings (accept, or push back once)

When someone REPLIES on the GitHub thread of one of Ensemble's own posted findings — whether the
thread is still open OR was resolved after the reply — the re-review judges the reply instead of
re-raising the finding blind. Other
reviewers' threads are unchanged (next section). Code: `claude-review/finding-replies.ts` (loader +
which replies count), `follow-up.ts` (`judgeReplyReport`, the gate), `auto-resolve.ts` +
`auto-pushback.ts` (the GitHub writes).

- **Which replies.** The finding's thread is found through its first INLINE-posted ancestor along
  `prior_finding_id` (`loadThreadOwners`, shared with auto resolve) and the ONE matcher
  (`finding-thread.ts`). Every comment after the root counts when it has text and its author is a
  known login that is NOT automation (`users.is_bot`, `github_type='Bot'`, the login seeds). A
  Ensemble-posted reply (the account's login AND the `<!-- pierre:claude-review` marker — a "Post reply"
  from the tab or an earlier auto reply) is KEPT as context, marker stripped and labelled "posted
  from Ensemble", so the conversation reads whole; only the OTHER replies can be judged
  (`judgeableReplies`, which gates both statuses and picks the quoted reply). The reader's OWN
  unmarked replies count. The last 5, each clipped to 1,500 characters, ride INSIDE that finding's
  nonce fence as data (and in the collision scan). A read failure costs the replies only.
  ⚠ An automatic pushback SKIPS a RESOLVED thread (nothing claimed); a manual "Post reply" may still
  post there.
- ⚠ **A RESOLVED thread with a reply is judged, not settled on sight** (it used to be — § Follow-up,
  SETTLED BY A REPLY). `PriorFindingForFollowUp.thread` carries `isResolved` + `resolvedBy`
  (`review_threads.resolved_by_login`, null when not synced); the finding's fence says "The thread was
  resolved on GitHub by @who." (or without the name), and the prompt says resolving alone does not
  settle it. ⚠ **COST: such a finding goes LAST in `selectPriorFindings`** (after every open one, own
  then carried; `isResolvedWithReplies`), so its replies (up to 5 × 1,500 characters) never crowd an
  open finding out of the 40-item / 24k cap; one that does not fit is `not_checked` and carried like
  any other. ⚠ **The same-head lock never decides one nobody has judged** (`lockFor`, follow-up.ts):
  unreported, an un-judged resolved-with-reply finding is `not_checked` (carried, not raised again,
  not counted) rather than the lock's `not_addressed`, which would count it in the verdict without
  anyone reading the reply; a reported code status is still overruled by the lock, and a carried one
  with an earlier judgement locks as before. Outcomes: `reply_accepted` ⇒ settled from then on (no reply is posted: auto resolve skips
  a resolved thread, and "Reply and resolve" is not offered); `reply_disputed` ⇒ OPEN like any
  pushback — raised again, carried, counted in the auto verdict at its severity, an AI Fix `P` item —
  and the row wears **"Resolved on GitHub"** beside "Pushed back"; NO automatic pushback, a manual
  "Post reply" still posts.
- **Two statuses, only on an item that had replies**: `reply_accepted` (+ `acceptKind`
  `not_valid` — the reply shows the finding was wrong — or `deferred` — a reasonable promise to fix
  it later, a follow-up PR or a ticket — and a one-sentence acknowledgement) and `reply_disputed`
  (+ a short, specific pushback). The prompt says a deferral is reasonable only for a non-critical
  issue, never for a real bug, security or data-loss problem.
- ⚠ **THE GATE IS IN CODE** (`judgeReplyReport`): a reply status on an item with no replies, or an
  acceptance with no valid kind, is treated as unreported (`not_checked`, or the same-head lock); a
  `deferred` acceptance of a BLOCKER becomes `reply_disputed` with a templated pushback
  (`deferralRefused: true`); `not_valid` is accepted at any severity; empty text gets a templated
  one (≤ 600 chars). A reply status MAY override the same-head lock — a reply is new evidence even
  when the code has not moved. A carried `reply_disputed` locks as `not_addressed`.
- **Accepted ⇒ settled from then on** — the ONLY rule feeding `loadSettledByReplyFindings`
  (`acceptedReplyFindings`, over every earlier succeeded run's `follow_up`): out of later
  follow-ups, listed under "Settled in an earlier review" ("Accepted: …") in the prompt and in the
  tab's closed group (`settledEarlier`, who replied + excerpt + how), and a re-raise is
  dropped in code — in the same run too (`dropAcceptedReraises`: its `priorRef`, or same path +
  similar title). ⚠ A NEW reply or new commits do NOT unsettle it (kept simple: the author was told
  it was accepted).
- **Disputed stays OPEN** exactly like `not_addressed`: raised again (synthesized lead "the reply on
  GitHub did not settle it"), carried, counted in the auto verdict at its severity (a disputed
  blocker ⇒ `REQUEST_CHANGES`), and an AI Fix `P` seed item.
- **GitHub writes — AUTO runs only** (except the own-PR resolve below), same claim-before-write /
  never-retry / footer + marker rules: accepted + auto-posting on ⇒ auto resolve (always on) posts the
  acknowledgement, then resolves (outcome `reply_accepted` + `acceptKind`; an already-resolved
  thread is a no-op). On the reader's OWN PR a MANUAL pass resolves too, under "Resolve my Ensemble
  threads when addressed" (§ Auto-posting → Resolve my Ensemble threads); its pushback stays auto-only. Disputed + auto-posting on
  ⇒ `auto-pushback.ts` posts ONE reply (footer + `PUSHBACK_REPLY_MARKER`), never resolves, recorded
  on the owner row's `claude_review_findings.pushback` (`FindingPushbackRecord`, migration `0092`). ⚠ **AT MOST ONE PUSHBACK PER THREAD, EVER**: the record is claimed from NULL, and a
  pushback marker already on the thread (posted by hand) blocks it too. A later run may still accept.
- **Manual runs (or the switches off)** post nothing: the finding's row in Findings shows the reply's
  author + excerpt and the text as a draft, with "Post reply" ("Reply and resolve" for an accepted
  one; plus "Resolve" through the ordinary `/resolve` route). ⚠ **"Post reply" goes through ITS OWN
  ROUTE, `POST /api/claude-reviews/:reviewId/follow-up/:priorFindingId/reply`
  (`manual-reply.ts`, `github_write` tier), never the plain thread-reply route** — it builds the
  body (text + Ensemble's marker, the pushback one for a pushback; no auto footer) and CLAIMS the same
  owner-row record the auto run claims (`pushback`, or `auto_resolve` with `manual: true`) BEFORE
  writing, under a synchronous in-process slot. So a second click, a remount, a later run
  disputing the same thread, or an auto run racing it can never post twice: whoever claims first
  writes, the other gets a 409 (the auto run skips). An accepted reply is answered AND resolved.
- ⚠ **An unclear failure is never offered again.** Every writer stores `refused: true` only when
  GitHub CLEARLY turned the reply down (a GraphQL error answer, or a 4xx other than 401/429 —
  `isClearReplyRefusal`); a 5xx / network error may have posted, so the row says "Couldn't confirm
  the reply posted" and offers nothing. Only a clearly refused record may be re-claimed, and only
  by hand. The prompt's "already pushed back" line uses the same rule (`pushbackMayBePosted`).
- The row reads the thread OWNER's record, which an earlier run may have written: a record whose
  `byReviewId` is another review says "Ensemble already pushed back / replied on this thread earlier"
  and hides this run's (never posted) text. The wire carries `threadId` / `threadFindingId` on the
  item (stored at run time) and, derived on read, `threadResolved`, `autoResolve`, `pushback`.
- Open PRs cards: "Earlier: N fixed · N settled · N still open" — accepted is settled, disputed is
  open.

#### PR-level findings: a PR comment, no thread (2026-11-09)

**Why (PR FINCO/ledger-metric-template#12, local 221266):** a Codex blocker that could not be placed on a
line was posted as a PR COMMENT. The author answered it (and the story check) in ONE later PR comment
that neither linked nor quoted it. The next review re-judged the blocker on the code alone, repeated
the claim the reply rebutted, and said only "Not approved: a blocker is still open." Every rule above
read threads; a PR comment has none. Now a PR-level finding has the same lifecycle.

- **Owner.** `loadPrLevelOwners` (`finding-replies.ts`): the first POSTED finding up
  `prior_finding_id` of EITHER kind (`loadThreadOwners` with `anyKind`), kept when it was posted as a
  PR comment (`posted_comment_kind = 'pr_comment'`). Its `github_comment_id` is the identity. No
  schema change.
- **Replies = the PR conversation after it** (`loadFindingConversations`, pure fold
  `reply-text.ts` `buildConversationPool`): every later PR comment AND non-empty review body by a
  person — never automation, never Ensemble's (a `limn:` attribution or ANY login's marker), the reader's
  own unmarked ones count — after the finding comment's GitHub time. ONE pool per PR with refs
  `C1…Cn` (oldest first), so a comment answering two findings is sent ONCE (`### PR conversation`,
  its own nonce fence). Per finding: the ones that LINK (`issuecomment-<id>`) or QUOTE it (title or
  first line, ≥ 12 characters) first, then newest; at most 5, 1,500 characters each.
  `PriorFindingForFollowUp.conversation`. The rules and pool appear ONLY when a finding lists a
  comment, so every other prompt is byte-identical (`prompt-golden.json` unchanged).
- ⚠ **THE GATE NEEDS A CITATION.** GitHub does not thread PR comments, so a reply status on a
  PR-level finding stands ONLY with `replyRef` naming one of ITS listed comments (`judgeReplyReport`;
  `submit_review` `followUp[].replyRef`, `submit_replies` `replyRef`, both providers — Codex's strict
  schema derives from the same zod shape). No ref, or another finding's, ⇒ unreported. A deferred
  blocker is still refused. The item stores `replyRef`, `reply {author, excerpt, url}` and
  `prComment {findingId, commentId, url}`.
- **It starts a replies pass** like a reply on a thread: `newestPrLevelReplyTimes`
  (db/review-threads-for-review.ts) — a person's PR comment or review body after one of Ensemble's PR-level
  findings (own or a teammate's imported one) — is folded into `newestOwn` (`foldPrLevelReply`, never
  a Check threads input). Same settle, per-PR 24-hour limit and budget gate; the pass runs on the
  owner's provider; coverage counts the comment's time.
- **GitHub writes** (`pr-level-writes.ts`), each a NEW PR comment that links the finding and carries
  `<!-- pierre:claude-review-followup on=<finding comment id> act=still_open|ack -->` (Ensemble-posted for
  every reader; any Ensemble's marker counts as said). Claim before write, never retried by a run, own
  findings only (`ownOnly`; a teammate's are judged and shown, never written on):
  - **Addressed / no longer applies / accepted** — under the auto-resolve switches (path A or B):
    ONE acknowledgement ("Addressed in abc1234: <how>", or the answer to the reply), THEN the finding
    comment is HIDDEN as RESOLVED (`minimizeIssueComment`, ledger kind `resolve`). Recorded on the
    owner's `auto_resolve` (`minimized: true`).
  - **Still open / disputed** — ONE "**Still open:** <reason>" PR comment, **AT MOST ONCE PER
    FINDING, EVER**: the owner's `pushback` record (shared by the pushback of a disputed reply on an
    auto run, `still-open.ts` on a posted review, and the tab's buttons) and any Ensemble's
    `act=still_open` marker.
- **The panel.** A PR-level row shows "PR comment" (the finding's comment), "@who commented: …"
  (linked), the status chip and the how, with "Post reply" / "Post still open" (the same route) and
  **"Mark resolved"** — the hide alone, `POST /api/claude-reviews/:reviewId/follow-up/:priorFindingId/resolve`
  (`manual-reply.ts` `markPrLevelResolved`, `github_write` tier).
- Pinned by `pr-level-findings-pipeline.test.ts` (the 221266 shape: one PR comment answering two
  findings) and `pr-level-findings.test.ts`.

### The replies pass (judge just the replies, 2026-10-27)

**THE TEAM HOLD** (user decision 2026-11-09, PR 221270): the pass's APPROVE is HELD — a COMMENT with
the reason, through the usual held-approval path — when a teammate's Ensemble review posted AFTER the full
review the outcome rests on judged a point this pass settled (`j=<id>:n` or `:o` on the finding
comment of an accepted reply) as still open, and no newer teammate judgement settled it
(replies-pass.ts `teammateStillOpenHold`, `heldReason: 'team_open'`: "Not approved: robin-dunn’s Ensemble
judged a point still open."). Two machines disagreeing about one thread never leave an approval in
force on the word of one of them.

A reply on one of Ensemble's posted findings used to wait for the next full review. A REPLIES PASS judges
JUST the replies, cheaply, at the current head. Pure half `claude-review/replies-pass.ts`; I/O
`replies-check.ts` (+ `-agent`, `-prompt`, `-schema`, `-routes`); the outcome `replies-outcome.ts`.

- **What it judges.** The findings the NEXT full review would follow up (`loadPriorReviewForFollowUp`
  over the latest full review: own + carried, minus the settled), with their threads
  (`attachFindingThreads`), whose newest JUDGEABLE reply (`judgeableReplies`: a person, not
  automation, not Ensemble-marked) is newer than the finding's latest judgement (`judgedThroughFor`: the
  full review's start or `comments_through`, else a later pass that gave it a REPLY status —
  `not_checked` is not a judgement). Nothing to judge ⇒ refused `nothing_to_check`, no row, no model.
  ⚠ **A CLAUDE + CODEX PAIR judged each finding in ONE half**: a finding's base is the half whose
  provider chain listed it (`pairBaseRuns`), never the later half's start — the Codex half follows up
  only Codex's findings, so a reply on a Claude thread that landed while the Claude half ran is still
  judged. The sweeper's candidate read applies the same rule to a pair's coverage of own-finding
  replies (`pairOwnCoveredMs`: the pair's EARLIER-reaching half).
  ⚠ **EACH PROVIDER'S CHAIN, ALWAYS** (2026-11-09): the plan reads both providers' chains (each as a
  pair half reads it), after a single run too, so a reply on a Codex comment after a Claude-only run
  is judged. After a single run a finding the full review itself sent to the model takes the full
  review as its base; any other takes its own chain's run. A thread whose owner's provider cannot run
  is judged by the default as the OTHER provider's (`raisedBy`): it may be accepted, never disputed
  (a dispute is stored as `not_addressed`). A COVER PASS (§ Claude + Codex) is a row of this lane too.
- **A MOVED head a teammate's claim holds (2026-11-09).** The full review of the new head is skipped
  for the claim, so a reply the reader wrote after the push would wait for the next push. The sweeper
  instead asks `startRepliesCheck` at that head (auto.ts, the re-review loop's `heldByTeammate` branch,
  `teamClaimRepliesDue`: at most once per head per settle wait) — the same per-PR 24-hour limit, holds and
  ONE budget gate; the pass plans from the DB and refuses with no row when no reply waits. The pass
  never needed the same head: it reads the code at the current head. Pinned by
  `team-claim-replies.test.ts`.
- **Who starts it.** AUTO: the sweeper (auto.ts `commentBurstRoute` → `'replies'`) when a same-head
  reply on an Ensemble finding is newer than what the full reviews AND the replies passes at that head
  covered (the candidate read's `repliesCoveredMs`), on a workspace with auto review on, after the
  comment settle, 2 quiet minutes (`AUTO_COMMENT_SETTLE_MS`, 2026-11-24; pushes keep 5) (one pass covers a burst on several threads). ⚠ **A RESOLVED THREAD on an
  Ensemble finding still counts** (2026-11-24, PR 244582): "fixed" and then a resolve within the settle
  wait used to hide the reply, so no pass ran and the held verdict never moved
  (`newestReviewCommentTimes`, and the loader's `newestOwnThreadCommentAt`); any other resolved
  thread still never moves the trigger. ⚠ The other half of the
  burst (any other thread) goes to Check threads as before (`newestOtherCommentAtMs`); a same-head
  burst no longer starts a FULL review. At most `REPLIES_PASS_AUTO_DAILY_CAP` (5) AUTOMATIC passes
  per PR per rolling 24 h, counted in the DB (rows); the ONE automatic budget gate is asked first
  (skipped, never queued). A refusal or the cap settles that half IN MEMORY (`repliesSettled`) so it
  is not asked every minute. ⚠ A pass's coverage (`comments_through`, `passCoverageMs`) stays just
  below the oldest reply it LEFT OUT over the 20-thread / 48k cap, so the next tick routes another
  pass for those (the per-PR cap still bounds them). MANUAL: `POST /api/prs/:id/claude-review/replies`
  (the route stays; the tab's "Check replies" button was REMOVED 2026-11-10, so the SPA no longer
  starts a pass by hand — it runs by itself, and a full review judges the replies too). ⚠ Never while a FULL
  review of the PR is queued or running (`reviewHeldForPr` — it judges the replies itself; refused
  `review_in_progress`, re-checked at launch), never on a closed PR.
- **PR-level findings** (§ Replies → PR-level findings) are judged in the same pass: a person's PR
  comment after one starts it, its block lists the PR conversation refs, and `replyRef` is required.
- **The run.** Per thread, the PROVIDER of the run that OWNS it (the first inline-posted finding up
  the chain, or a PR-level finding's owner; `threadCheckProvider`: the owner's when it is switched ON in
  Settings → AI → Review and can still run, else Review's one vendor — never a vendor switched off); one agent run
  per provider group, Claude first, one after the other in the ONE shared review slot. STANDARD depth
  (`claude-sonnet-5-6`; Codex resolves the role to Terra), that vendor's Review effort (§ The run profiles; `agenticRunEffort`),
  read-only: Read/Glob/Grep in the PR's read-only worktree behind the path guard (no checkout ⇒ the
  finding's hunk), Bash denied (`repliesCheckToolPolicy`), connectors isolated. Per thread the prompt
  carries the finding (severity, title, body, path:line), the code around that line AT THE CURRENT
  HEAD (±15 lines, read from the checkout, never outside it), the conversation (the loader's rules:
  last 5 replies, 1,500 characters each, Ensemble's own marked as context) and whether Ensemble already
  pushed back — every block NONCE-FENCED as data. Result tool `submit_replies` (Codex: its strict
  schema in `ai/result-schemas.ts`): `reply_accepted` (+ `acceptKind`) / `reply_disputed` /
  `not_checked`, each through THE SAME GATE, `judgeReplyReport` (a deferred blocker is disputed…).
- **Related code** (2026-10-29; PR 188673 left a frontend warning `not_checked` because the reply's
  fix was in `ledger-metric-backend#556` and the pass read only the frontend). The pass now reads, READ
  ONLY, beside the PR's own worktree: (1) the RELATED REPOS' peers a full review of the PR reads
  (`reviewPeersFor`, refs `X1…`, § Related repos); (2) at most `REPLIES_LINKED_PR_MAX` (2) PULL
  REQUESTS A JUDGED REPLY LINKS TO (`replies-linked-prs.ts`, refs `L1…`): a GitHub PR URL,
  `owner/name#N`, `name#N` (the PR's owner) or `#N` (the PR's repo). ⚠ The reply is UNTRUSTED: a
  bounded prefix (`LINK_SCAN_CHARS`) read by patterns whose every quantifier is bounded (linear), at
  most `LINKS_PER_REPLY` per reply; a link counts only in the PR's OWN repo or a repo RELATED to it in
  its current workspace (`relatedRepoScope`, the one reading of the relation), only for a PR Ensemble has
  STORED, never the PR itself — Ensemble never fetches an arbitrary repository. Open ⇒ a worktree at its
  HEAD; merged ⇒ THE BRANCH IT WAS MERGED INTO (its stored `baseRefName`, `LinkedPr.mergedInto`,
  `linkedLandedBranch`), the DEFAULT BRANCH only when that base is unknown or IS the default branch;
  closed unmerged ⇒ ignored. ⚠ Never assume a merged PR reached the default branch: a stacked PR
  merged into its parent's branch, or a gitflow `develop`, did not, and checking out `main` would
  steer the agent to dispute a real fix (and an auto pass to post that pushback). The prompt says
  per linked PR which branch is checked out and whether it is the default branch; a base branch
  deleted after the merge fails to check out ⇒ null path ⇒ `not_checked`. Priority: the
  threads in send order (most severe first), each thread's newest reply first. Both sets go through
  the deep review's `checkOutPeers` (two separate calls, so a merged link's default branch never shares
  a related repo's feature-branch checkout), every path becomes a path-guard root and a Codex
  workspace-MCP root, and every cleanup runs in the pass's `finally`, success or failure. The prompt
  names each thread's linked refs INSIDE its fence ("Pull requests these replies link to: L1 (…#556)"),
  lists the linked PRs (title fenced) and the related code, then the "Related checkouts" paths; and
  one rule: a reply that says the issue is fixed elsewhere is VERIFIED in that checkout first —
  fixed ⇒ `reply_accepted` (`not_valid` when the fix means the finding does not apply here,
  `deferred` when it has not landed), not fixed ⇒ disputed, not visible ⇒ `not_checked`. Still
  `judgeReplyReport`'s gate. A failure to read or check out related code costs it, never the pass.
- **Stored as a run row**: `claude_reviews.kind = 'replies'` (migration 0136), `trigger` auto/manual,
  no findings, its `follow_up` items shaped EXACTLY like a review's (`priorReviewId` = the full
  review), labelled by `aiRunLabel` like any run ("Replies checked" in the history). So
  `acceptedReplyFindings` / `loadSettledByReplyFindings`, the thread cards' finding outcome, auto
  resolve, auto pushback and the manual "Post reply" read it with no special case. ⚠ It is NOT a
  review: every "latest review" / "run at this head" reader filters `kind IS NULL` —
  `getLatestClaudeReview` (the tab's `review`), `getLatestSucceededReviewId` (AI Fix),
  `listAllClaudeReviews`, `getUnseenOwnAiReviews` (My Turn), `hasReviewAtHead` /
  `isAutoReReviewSettled` / `isAutoRetryStillDue` / `getFailedAutoAtHead`, `loadPriorRunForCarry`,
  the candidate read (first review, re-review, retry, in flight). The Open PRs column
  shows the latest FULL review with later passes' items folded over its "Earlier:" counts
  (`overlayFollowUpItems`, newer wins, `not_checked` never overrides).
- ⚠ **THE CHAIN ANCHORS ON THE LATEST FULL REVIEW.** `loadPriorReviewForFollowUp` skips passes (a
  pass has no findings: following up on it would drop the review's), folds the passes after the
  anchor over its items for the carry bookkeeping, and the accepted ones leave through the settled
  list as before.
- **Writes — AUTO only, the existing switches and records:** accepted + auto-posting ⇒ auto resolve;
  disputed + auto-posting ⇒ auto pushback (AT MOST ONE PER THREAD, EVER). A MANUAL pass writes
  nothing: drafts and "Post reply" as today.
- **THE OUTCOME, BOTH WAYS** (`computeRepliesOutcome` + `repliesVerdict`, pure): ⚠ anchored like the
  pass — the latest SUCCEEDED non-skip full review (+ its pair partner), so a cancelled or failed run
  after it never hides it — and only AT THE PASS'S HEAD (a review of older commits yields no outcome).
  ⚠ An AUTOMATIC write rests only on AUTO runs (`restsOnAuto`): over a manual review, which auto-post
  never acts on, nothing posts and no block is lifted. Open = the latest full
  review's counted findings minus the settled ones (own id or any ancestor), plus the earlier
  blockers it left unjudged. A blocker this pass DISPUTED ⇒ REQUEST_CHANGES; this pass ACCEPTED one
  and no blocker or warning is left — nor a nit / question the workspace's `approveLeftovers` forbids,
  nor a pair half standing in the way (`repliesDissent`: a half that did NOT approve and RAISED NOTHING
  of its own — counted through the consolidation's `sourceOf`, so a merged 'both' finding counts for
  both — is a reluctance no reply can settle; strict: any such half holds it; relaxed: only one that
  asked for changes, or every half when none approved) ⇒ APPROVE; anything else ⇒ nothing changes.
  The newest row's `verdict` stores it (a manual pass: "Would approve." / "Would request changes.").
  ⚠ WHY NOT (`repliesNotApproved`, migration 0145): while the auto verdict is on, the reason is stored
  on the pass row (`claude_reviews.verdict_reason`, manual and auto) and shown in the tab's replies
  line (`ClaudeRepliesCheckRun.notApproved`; the auto-post record's reason wins). `held` = the old rule
  (no blocker, no warning) WOULD have approved and the leftovers rule or a pair half held it.
  AUTO with auto-posting on: `maybePostRepliesOutcome` runs it through the
  auto-post gates exactly (the `autoVerdict` switch, `autoPostEligibility`, the LIVE PR, the impact
  gate, the reader's standing review read live — a person's holds it, Ensemble's own block is superseded
  by an APPROVE and a second request is held `already_requested` — and the lift: no blocker left ⇒
  Ensemble's own block is dismissed when no APPROVE lands). ONE short review, no comments ("Replies
  checked: the remaining points are settled." / "Replies checked: “<title>” is still a blocker.") +
  the auto footer + the marker, CLAIMED on the pass row's `auto_post` (compare-and-set from NULL)
  before any write, never retried. ⚠ AN APPROVAL IT COMPUTED AND SOMETHING HELD (the leftovers rule, a
  pair half, or a gate — impact, own PR, a person's standing review) posts its REASON as ONE short
  COMMENT review (the reason + the footer naming whoever ran the review — `PAIR_AUTO_POST_FOOTER` for
  a pair — + the marker), at most ONCE per (PR, head) (`reasonPostedAtHead`; recorded `reasonPosted` +
  `reasonOnly`); any other held verdict is recorded `skipped` with why and nothing posts. Its
  `githubReviewId` + REQUEST_CHANGES make it Ensemble's own block for later lifts
  (`loadLimnAutoBlockIds`).
- **The tab**: `ClaudeReviewResponse.repliesCheck {unjudged, live, latest}` (DB-only + the in-memory
  phase): the status line + Cancel while a pass runs (the tab re-reads every 5 s), and "Replies check
  failed: <error>" when the newest pass failed (`RepliesCheckLine`, `repliesCheckFailedLine`). Nothing
  else (2026-11-10): a finished pass is a row in Reviews on this PR ("Replies checked"). Pinned by `replies-pass.test.ts`, `replies-check-pipeline.test.ts`,
  `auto-sweep.test.ts` and `threads-db.test.ts`.

## Other reviewers' threads (people and review bots)

Every run that reads code (diff-only or deep) also judges **every review thread on the PR —
RESOLVED ones too (2026-10-18) — that is not rooted on one of Ensemble's own posted findings** — comments from people and from other
review bots (CodeRabbit, Copilot, …). Ensemble's own posted findings stay in the follow-up above. After
a run the reader has the PR against the user stories, Claude's findings, the follow-up AND every
other open comment, so "Fix from this review" can produce one fix for all of it.

- **Loader (CORE, DB-only):** `db/review-threads-for-review.ts` `loadReviewThreadsForReview`,
  reached as `ctx.queries.loadReviewThreads` (absent ⇒ no thread block). Resolved threads are
  loaded too (`isResolved`) — resolving is a click, not evidence — and sent AFTER every unresolved
  one inside the same cap. ⚠ `newestCommentAt` (the auto re-review key) still counts UNRESOLVED
  threads only, and AI Fix's seed threads (`thread-candidates.ts`) filter resolved ones out. Per
  thread: path, line,
  outdated, the comments (author login, `authorIsBot` from the GLOBAL automation set
  `globalAutomationUserIds`, time, body), a github.com link, and how many synced commits are dated
  after its first and its latest comment — the "has the code moved since this comment" evidence.
- ⚠ **OWN-COMMENT EXCLUSION IS ONE PREDICATE**, `isLimnPostedComment`, shared by the loader and
  the auto re-review trigger. Ensemble posts AS THE READER, so TWO facts must hold together: the
  comment's author is the ACCOUNT'S OWN login (`accounts.github_login`, case-insensitive), AND it
  carries Ensemble's provenance. Provenance is the hidden `<!-- pierre:claude-review` marker — every
  finding comment, inline or PR-level, now ends with `<!-- pierre:claude-review-finding v=1 -->`
  (`FINDING_COMMENT_MARKER`, post-review.ts), which survives an edit on GitHub — or, for comments
  posted before that marker, a posted finding's `github_comment_id` or a text that STARTS WITH a
  posted finding's resolved body. ⚠ The marker under someone else's login (a teammate's own Ensemble,
  pasted text) is ANOTHER reviewer's comment; an unknown author is never own. The marker's
  `pierre:claude-review` prefix is deliberate — it is the 'pierre' fingerprint, so a single posted
  comment is attributed to Ensemble too. A thread rooted on such a comment is the
  follow-up's; a person's REPLY inside it still counts as a new comment for the trigger.
- **Prompt** (`claude-review/threads.ts` `pushReviewThreadsSection`): a "Review threads" section
  after the previous review, one `---BEGIN REVIEW THREAD Rn <nonce>---` fence per thread (the
  thread text is in the nonce-collision scan). Each thread shows its first comment and the newest
  ones (`THREAD_COMMENTS_SHOWN` = 6, each clipped to 1,500 characters, "(N more replies not shown)").
  People's threads go before bots', then oldest first. Caps: 40 threads and ~24k characters; the rest
  are `not_checked` with `sent:false, ref:null`. The model reports `threads: [{ref, validity, addressed,
  explanation, reason, draftReply?}]` — `reason` is ONE line, at most `THREAD_REASON_CHARS` (120),
  REQUIRED and `max`-capped by the tool schema (the ONE `buildThreadReportItem`, review/schema.ts,
  shared with Check threads), whitespace-collapsed and clipped again on reconcile; older stored
  rows read it as null. Each thread says `Resolved on GitHub: yes|no`. Validity `valid | partly_valid | not_valid | unclear`, addressed
  `addressed | partly_addressed | not_addressed | unclear`; `not_checked` is server-only. It is told
  to judge the comment on the code, not on who wrote it, to leave out a ref whose code it cannot see
  rather than guess, and NOT to repeat a thread as a finding (it is already on the PR).
  - **Diff-only vs deep.** Both routes get the block. A deep run may Read the file at a thread's
    path; a diff-only run sees only the diff, so a thread about code outside it should come back
    unreported (`not_checked`) rather than guessed. Expect more `not_checked` / `unclear` on
    diff-only runs, and validity judgements on cross-file claims to be weaker there.
- **Reconcile — NEVER INVENT "ADDRESSED"** (`reconcileThreads`): refs upper-cased, unknown refs and
  malformed entries dropped, the first report per ref wins, an unreported thread `not_checked`;
  explanation clipped to 1,000 characters, `draftReply` to 1,500, the stored excerpt (first comment)
  to 600. Output order: sent (R order), carried, over the cap.
- **Stored** on `claude_reviews.thread_assessments` (migration `0076`, nullable JSON, no
  backfill) and served verbatim as `ClaudeReview.threadAssessments` (`ClaudeThreadAssessment[]`;
  **null = the run did not assess threads** — an older row, a skip, a failed run — never `[]`), plus
  `ClaudeReview.threadAssessmentCounts` folded server-side by shared `threadAssessmentCounts`. The
  "still needs a fix" rule is ONE shared function, `isThreadToFix` (valid / partly valid AND not /
  partly addressed AND NOT resolved — `resolved` is stored on the assessment; absent = an older,
  unresolved-only row). `draftReply` is a suggestion only; nothing posts it.
- **The old plugin's Haiku per-thread annotations are REMOVED (2026-10-18)** (validity / addressed / simplify,
  the "Check review" button). This review's thread judgements are the ONE AI judgement of a thread;
  the BotTriageCard's "real issues" count reads them too.
- **AI Fix.** "Fix from this review" (the AI Review tab's verdict band) sends ONLY the review id
  (`GenerateFixBody.sourceReviewId`); the server builds the seed from the stored run, and the
  threads `isThreadToFix` keeps are its `T` items (see § AI Fix). One fix covers the findings and
  the other reviewers' comments.

### Ensemble findings are not review threads (2026-11-04)

A thread whose ROOT comment is an Ensemble finding — the reader's own post OR a teammate's Ensemble — is a
FINDING, and the Findings list already shows it (the reader's own through the follow-up, a
teammate's through § Teammates' reviews → One review). Listing it again under "Review threads" said
the same point twice (PR 591: two of Robin's Ensemble warnings in both lists).

- **Which threads** (`thread-judgements.ts` `limnFindingThreadIdsForPrs`, DB-only, account-scoped,
  one read per request): the thread's ROOT (oldest comment, then lowest id — the loader's order) has
  `limn_posted_by_user_id` set (sync's `limnFindingPost(body, {threadRoot:true})` verdict, stored
  under the `limn:` bot), or — a poster sync could not attribute — its body passes that same shared
  predicate. Never a client-side text guess.
- **Judged, not displayed.** The reader's OWN Ensemble threads are never sent to the model (the loader's
  `isLimnPostedComment`, above). A TEAMMATE'S still are — the review run and Check threads judge
  them like any other reviewer's thread — because the team fold settles the teammate finding from
  that judgement. Only the DISPLAY leaves them out: `GET /api/prs/:id/claude-review`
  (`currentThreadAssessments` + counts, and `review.threadAssessments` + counts) and
  `GET /api/claude-reviews/:reviewId` serve `shownThreadAssessments(…)`, so the Review threads
  section, its count pills and the rail's thread counts no longer list them. The STORED
  `thread_assessments` keep them.
- **Where the judgement shows instead**: the teammate finding's state in Findings
  (`foldAllTeamFindings` `stateOf`, fed `teamThreadJudgements(current)` — EVERY judgement, Ensemble
  threads included): `not_addressed` / `partly_addressed` keep it open (its severity's queue group);
  `addressed` moves it to the **Done** group, its open item saying "Your review found it addressed · <day>". ⚠ Each judgement is
  dated by the run that MADE it (`CurrentThreadAssessments.judgedAtByThread`: a later Check threads
  run's completion, else the review's finish) and names the review it stands on — so a Check
  threads run newer than the reader's review settles a teammate finding posted after that review
  (dated by the review alone, it was older than the raise and ignored), and a failed latest run no
  longer hides the judgements that still stand. `unclear` / `not_checked` change nothing.
- **Left as they were, on purpose**: the Changes tab's thread cards still wear the judgement on a
  teammate's Ensemble thread (`POST /api/claude-review/thread-judgements` — a label on the thread
  itself, not a second list); AI Fix's seed still offers a teammate's Ensemble thread judged to fix as a
  `T` item (its only way into a fix — the seed carries no teammate findings); Check threads' "Checking
  N threads" counts what it really sends; and the Open PRs / Pending / PR overview "N threads to fix"
  (`ClaudeReviewStateSummary.threadAssessments`) still counts them — those surfaces show only the
  reader's own findings, so nothing is said twice there.

### Only new commits change a judgement (same-head runs)

A run at the SAME head as the previous succeeded run — a comment-triggered auto re-review, or "Run
anyway" on the same commit — has no new code to judge. So the earlier answers carry forward IN
CODE, not by prompt:

- **Threads** (`planThreadReview`): per thread, against the head THAT judgement was made at
  (`assessedAtHead` — the follow-up's `findingHeadMoved` idea), never the previous run's head. A
  thread judged at this head with no newer comment is CARRIED whole (`carried: true`, not sent). One
  with a newer comment is sent (a reply may change its validity), but its `addressed` is LOCKED to
  the earlier answer whatever the model says. An earlier `not_checked` never carries.
- **Follow-up** (`selectPriorFindings` → `plan.locked`, applied in `reconcileFollowUp`): when the
  previous review's head is this head, a finding it raised here is `not_addressed` and a carried open
  item keeps the status the previous run gave it; stored with `statusCarried: true`. The findings are
  still SHOWN, so the model links its re-raise by `priorRef` rather than repeating the comment as a
  new, included finding; only the answer is fixed. A carried `not_checked` item was never judged, so
  the model still is. ⚠ This deliberately overrides the older "the server does NOT coerce statuses
  on an unmoved head" rule for the same-head case only (product decision, 2026-10).

### Check threads — a light, threads-only pass (2026-10-18)

`review/claude-review/thread-check.ts` (+ `-agent`, `-persist`, `-routes`). Registered by
`registerAgenticRoutes`. Wire: [API.md](API.md) § Check threads.

- **WHAT IT JUDGES: only the threads that CHANGED since their last judgement** — never judged, a
  comment newer than the judgement, a resolve or unresolve since, or new commits (judged at another
  head). "Changed" is exactly what `planThreadReview` SENDS against THE ONE FOLD
  (`currentThreadAssessmentsForPrs`, below), so a check and a same-head review agree on what is new.
  Nothing changed ⇒ refused `nothing_changed` ("Every thread already has a current judgement."),
  no thread ⇒ `no_threads`, and ⚠ only threads rooted on Claude's OWN posted findings ⇒
  `own_findings_only` (the loader's `ownThreadCount`; those are the follow-up's, never a check's) —
  no model (a click's refusal is only answered; an AUTO one is stored, so it covers the burst).
  `refusalFor` is the ONE rule. A thread with NO usable judgement — never judged, `not_checked`,
  judged at another head, or an old unresolved-only judgement of a thread resolved since — is always
  SENT (pinned in `thread-check.test.ts`).
- **A MANUAL review routed `skip`** (no textual change, so no thread block) starts a manual check in
  its place (`startThreadCheckBesideManualReview`, from `manager.ts`): every manual run gets its
  threads judged. Diff-only and deep runs judge them themselves. Auto runs unchanged
  (`manual-skip-threads.test.ts`).
- **THE RUN:** Sonnet 5.6; Read/Glob/Grep in the PR's read-only worktree behind the PATH GUARD (the
  diff alone when no checkout can be made); `Bash`, the write/web tools and the dispatch tools
  DENIED; connectors isolated; ONE tool `submit_threads` whose item is the review's. The prompt is
  `pushReviewThreadsSection` (nonce-fenced) + the fenced title. Reconcile is the review's
  (`reconcileThreads`: never invents "addressed", locks `addressed` at the same head). Caps:
  `THREAD_CHECK_BUDGET_USD` ($1), `THREAD_CHECK_MAX_TURNS` (20); no daily count (the AI quotas, since
  2026-11-24). One run per PR (claimed synchronously), the ONE
  shared `REVIEW_CONCURRENCY` slot (`registerReviewSlotPeer`; a PR-review click goes first).
- **STORED** in `claude_thread_checks` (migration `0122`): one row per run, the WHOLE
  reconciled set (changed + carried) in `thread_assessments`, `comments_through` = the newest
  qualifying comment it covered. Composite FK onto `pull_requests (id, account_id)` (cascade, like
  `ci_reviews`); erased; in `accountScopedTables()`; checked by `verify:isolation`.
- ⚠ **THE ONE FOLD** — `currentThreadAssessmentsForPrs` (thread-judgements.ts): the latest
  succeeded non-skip review's `thread_assessments`, with the newest succeeded check that finished
  AFTER it folded over it per thread (newer wins). Readers: the thread cards
  (`getThreadJudgements`), the Claude Review tab (`currentThreadAssessments` on
  `GET /api/prs/:id/claude-review`), the next REVIEW's carry (`manager.ts`, `beforeReviewId`), the
  next check's plan, and AI Fix's seed when the named review is the latest. Never read
  `review.threadAssessments` for "what Claude says now". ⚠ The tab's copy leaves Ensemble finding
  threads out (§ Ensemble findings are not review threads); the team fold reads them all.
- **AUTO** (when the workspace's auto review is on): a SAME-HEAD comment burst — the code has not
  moved — now starts a CHECK, not a full re-review (`commentBurstRoute`, auto.ts), under the same
  settle rule. ⚠ A reply on one of Ensemble's OWN posted findings newer than what the reviews (and the
  replies passes) at this head saw starts a REPLIES PASS instead (§ The replies pass; it used to keep
  the full review); the burst's other comments still come here. A check row at the head
  whose `comments_through` reaches the burst covers it (any status, one attempt per burst). A moved
  head still gets a full review.

### The judgement on the thread cards

Wherever a thread wears a state pill — the Review tab and every `ThreadCard` (Feed, Pending
expansions), the Timeline marker popover, the inline thread in the Changes diff — the LATEST judged
run's verdict REPLACES the derived-state pill AND the "Likely addressed" confidence marker with ONE
`--ai-*` marker: "Claude: addressed" / "partly addressed" / "not addressed" / "not valid" / "unsure"
(`not_valid` wins over any addressed answer). The ONE rule is `threadPillFor`
(`lib/claudeThreadMarker.ts`, pinned by `apps/frontend/test/claudeThreadMarker.test.ts`); the ONE
component is `ThreadStatePill` (`ThreadView/ClaudeThreadBadge.tsx`). ⚠ A RESOLVED thread keeps
"Resolved"; a thread the run did not judge (both halves `not_checked`, or absent), no judged run, or
judgements still loading keep the old pills — a missing judgement never makes a claim. ⚠ A judgement
whose `assessedAtHead` is not the PR's synced head is still shown, marked "earlier commit"; an
unknown synced head is never "moved". The run, commit and reason sit behind the ⓘ. ⚠ The data is ONE
batched `POST /api/claude-review/thread-judgements` per screen (`hooks/useClaudeThreadJudgements.ts`,
microtask-batched like reactions), keyed under `['claude-review', prId]` so a run finishing refreshes
it with the review's own invalidations — never a per-card fetch. "Latest" is the newest succeeded,
non-skip run with `thread_assessments`, with any later Check threads run folded over it (THE ONE
FOLD above; the response adds `checkId`, and `reviewId` is null for a check-only PR); a run in
flight, failed or skipped leaves the previous judgements standing. Each judgement now carries
`reason` (one line) and `resolved`; the SPA's two pills (validity + state) read them. The removed Haiku "addressed" check panel was an explicit, separate output and is
NOT replaced. ⚠ **(The Threads tab and its State chips are gone, 2026-12-15 — docs/FRONTEND.md.) Its State chips counted and filtered what the CARDS show**
(`threadStateBucket` / `threadStateBucketCounts`, same module): a thread wearing a Claude marker sits
under its own "Claude judged" chip (shown only when one exists), never under the derived state its
card no longer displays — a "Likely addressed" chip listing cards that read "Claude: not addressed"
contradicted itself. The file-group and Changes-tab count chips (`rollupCounts`) still count the
derived states.
- ⚠ **CLAUDE'S OWN FINDINGS ON THEIR THREADS (2026-10-19).** A thread rooted on one of Ensemble's posted
  findings is never a thread judgement, so its card used to show only "Resolved" — nothing of what
  the later reviews found. `getThreadJudgements` now adds, per such thread, the NEWEST succeeded
  review's follow-up item naming it (`item.threadId`; `not_checked` skipped, so an older word is not
  hidden) as a judgement with `finding: {status, acceptKind, replyAuthor, reviewId}`
  (`findingJudgementsFromFollowUps`); `validity`/`addressed` MIRROR it (`findingMirror`) for readers
  that know only those. A settled finding leaves later follow-ups, so the newest item IS its last
  word — it may come from an older review than the latest. The card wears ONE outcome pill
  (Addressed · Partly addressed · Not addressed · No longer applies · Reply accepted · Fix later ·
  Pushed back, `claudeFindingPill`) plus "Resolved" when GitHub says so, a templated reason line and
  Claude's explanation under More. A PR whose reviews only followed up findings is listed too.
- **THE ONE-LINE HOW ON THE PILL (2026-11-09).** A finding judgement's `reason` is the item's how
  (shared `judgementHowOf`: `how`, else the explanation's first sentence on an older row), so the
  line under "Not addressed · Resolved" says what is still needed. The templated line is the fallback
  only for a judgement with no words at all.
- ⚠ **THE NEWEST WORD MOVES THE PILL (owner decision 2026-11-09; docs/TEAM-REVIEW.md D5).** On a
  thread of the reader's own Ensemble finding, a teammate's Ensemble word (`j=`, imported) NEWER than the
  reader's newest own follow-up (its review's `finished_at` vs the teammate post) replaces the
  outcome (`teammateFindingJudgement`: addressed / no longer applies as is, still open or not
  addressed → `not_addressed`), with `finding.judgedBy` naming the teammate; the pill reads
  "Robin’s Ensemble: addressed" (`claudeFindingWords`), its line the teammate's how (or still-open reason),
  its head the teammate's; the reader's older explanation is dropped. Ties: the reader's own. Pinned
  by `thread-judgement-how.test.ts` and `apps/frontend/test/claudeThreadMarker.test.ts`.

### The one-line how (2026-11-09)

Every follow-up item and every thread judgement carries ONE line (≤ `JUDGEMENT_HOW_MAX` = 120
characters): addressed / no longer applies → HOW it was dealt with; not / partly addressed → the ONE
thing still needed; reply accepted → the accepted reason (reply disputed → what is still needed).

- **Asked of the model, both providers.** `submit_review`'s `followUp[].how` and `submit_replies`'
  `how` (optional, nullable, no `.max()` — a long line never rejects the whole call; the Codex strict
  schema is DERIVED from the same zod shape, `ai/result-schemas.ts`). The prompt's "Previous review"
  section and the replies prompt ask for it; a thread's `reason` description and prompt line now say the same.
  Neither section is in `prompt-golden.json`, so the golden is unchanged.
- **Stored** on `ClaudeFollowUpItemRecord.how` (no migration: part of the follow-up JSON), clipped by
  shared `oneLineHow`. A status the code LOCKED (same head) keeps the earlier run's how, carried on
  `priorStatus.how`; the model's how is kept only when it agreed with the lock. Absent on older rows:
  every reader falls back to the explanation's first sentence (`judgementHowOf`).
- **Shown** on the thread pill line (above) and as a bold line on the AI Review follow-up row
  (`FollowUpRow`, only when the field is set: an older row's explanation opens with the same sentence).
- **Posted** after "Addressed in abc1234:" (auto resolve, § Auto-posting), carried in `jr=` (§ Judgements
  travel with a post), and used as the "Still open:" reason (`stillOpenCandidates`).
- **Not addressed on a thread the reader resolved: Ensemble writes nothing by itself** (still-open.ts
  `resolvedByReader`, from `review_threads.resolved_by_login`; docs/TEAM-REVIEW.md D4). The row offers
  **Post still open** (`stillOpenPostable`), the same `POST …/follow-up/:priorFindingId/reply` route
  (manual-reply.ts `postStillOpenByHand`): ONE "Still open: \<how\>" reply with no footer, claimed in
  `claude_still_open_posts` (`reply:<thread>:<head>`, shared with the automatic still-open post) BEFORE
  the write, never retried, never a reopen. A second press is a 409.

## Same issue (2026-12-13)

One defect can reach the reader as several items: a finding and a teammate's raise of it, an earlier
finding still open, two bots' threads making one point. Items are LINKED as "the same issue" only when:

- **(a) the code already holds their identity** — shared `same-issue.ts` `reviewSameIssueEdges` /
  `pointSameIssueEdges`: a finding and the thread it was posted as (`threadId`), a finding and the earlier
  finding it raises again (`priorFindingId`), an earlier finding and the thread its comment started, the
  finding that owns that thread and this run's re-raise (`followUp.items[].threadId` / `threadFindingId` /
  `reraisedFindingId`), and every finding a team point merged (`alsoRaisedBy`, its `threadId`). The CI
  review and the ticket review store NO finding or thread they name, so a CI failure or a ticket gap is
  never linked (an honest gap, not a guess);
- **(b) the reviewer said so in a stored run** — `submit_review`'s `findings[].sameAs` (R and P refs) and
  every thread report's `sameAs` (R refs; `buildThreadReportItem`, so Check threads has it too). Optional,
  nullable, no `.max()` (a stray entry never rejects the call); ONE zod shape, so Codex's strict schema
  derives it. Asked in the system prompt's Findings bullets (`'sameAs'`, the ONE deliberate
  `prompt-golden.json` change: `systemWorktreeLookups` / `systemDiffOnlyLookups`) and in the "Review
  threads" section (not in the golden). The line names no Claude-only word, so `codex-wording.ts` needs no swap.

**The server checks every ref** (`claude-review/same-issue.ts`): only a ref THIS run sent survives —
`R<n>` → `thread:<review_threads.id>` (the thread plan's sent threads), `P<n>` → `finding:<earlier id>` (the
follow-up items shown) — resolved to a stable KEY; unknown, malformed, over-long, repeated and self refs are
dropped and the list is capped at `SAME_ISSUE_MAX` (8). Stored as keys: a finding's in
`claude_review_findings.same_issue` (JSON, migration 0224; NULL = none named), a thread judgement's in its
`thread_assessments` JSON (`sameIssue`; a carried or kept judgement keeps its own). The wire carries the key
only when there is one (`ClaudeFinding.sameIssue`, `ClaudeThreadAssessment.sameIssue`): **a run stored
before this shows no link it did not already hold by identity** — never a false "none".

**ONE closure** — shared `sameIssueSets` (union-find; a key no listed item carries still joins the items on
both sides). The SPA's queue folds sets from it (docs/FRONTEND.md § The AI Review tab → Same issue); the
fix's picker preview carries the server's sets (`AiFixPickerPreview.sameIssueSets`, review-seed.ts
`seedSameIssueSets`); and the fix seed tells the agent (§ AI Fix → Same issue). Nothing compares text.

**The picker and the seed read the SOURCE review's links plus the team points'** (ai-fix/manager.ts
`loadTeamPointEdges`: `loadTeamReviewView` → `allFindings` → `pointSameIssueEdges`, DB only, fails soft to no
extra link), so a point the reader and a teammate both raised folds there as it does in the tab. ⚠ ONE
difference stays: the tab reads the CURRENT thread judgements (a later Check threads run's `sameIssue`), the
picker and the seed the source review's own — the same judgements their thread items are built from.

## CI review (why checks failed — its own process)

⚠ **THE PR REVIEW NO LONGER DIAGNOSES CI.** The split (2026-10) made the CI review its own Claude
process (`src/review/ci-review/`), modelled on the ticket review: own tables, own claim, own lane,
own cap, own budget. New PR-review runs read no logs, carry no "CI failures" prompt section, and
`submit_review` has no `ciFailures` field (a stray one is stripped). `claude_reviews.ci_failures`
(migration `0077`) stays as READ-ONLY history: the SPA shows an old run's diagnosis only
when the PR has no CI review. ⚠ The SPA shows a CI diagnosis (either kind) ONLY for the PR's
CURRENT head — an earlier commit's is hidden whether the head is green or red
(`ciRunAtCurrentHead`, docs/FRONTEND.md). Wire contract: [API.md](API.md) § CI review.

- **Keyed per (PR, head commit, sorted failing check names).** `ci_reviews` (one row per run,
  history kept) + `ci_review_items` (one row per failing check), migration `0082`. Two keys
  per run (`currency.ts`): `failing_key` = sha256 of the names the run READ live; `trigger_key` = the
  SYNCED names that started an automatic run. Currency and "is it due?" accept EITHER, so a lagging
  sync never re-runs the same failures nor reads a fresh run as stale. `job_id` is a 64-bit SQLite
  integer (Actions job ids are past 2^31). Ownership is structural: composite FKs `(pr_id, account_id)` →
  `pull_requests` and `(ci_review_id, account_id)` → `ci_reviews`; both delete paths call
  `db/ci-review-prune.ts`; erasure + `accountScopedTables()` + `verify:isolation` cover both tables.
- **Reads (CORE, server-side, `AgentContext.ci`, all never-throw)** — `prepare.ts`
  `readCiInputs`: `readCommitChecks` (`github/commit-checks.ts`, ONE GraphQL read of the head's checks
  **by commit oid**, mapped through the ONE `checkRunsFrom`), then, only for failing Actions jobs,
  `readJobLog` with `full` (the WHOLE log, `tail: 0`, up to `MAX_LOG_BYTES` 8 MiB, read from the end
  when longer — the viewer still reads its 128 KiB tail page) and `readFailedStep` (GitHub's own
  first failed step). ⚠ The signed log blob URL never leaves `actions-logs.ts`: only excerpt TEXT
  enters the prompt, and only the check's details page (`CheckRun.url`) is stored. All three respect
  the account's rate budget (`isLimited` / `noteLimited`).
- **Refusals — no model runs, stored as `failed` + `refused`** (with the keys, so the sweeper does
  not try the same inputs again): `no_failures` (a re-run passed), `no_logs` (every failing check is
  outside GitHub Actions — ⚠ except a SONARCLOUD check with SonarCloud saved and an analysis of THIS
  head, whose analysis stands in for the log since 2026-11-11: docs/SONARCLOUD.md § The CI review), `logs_unavailable` (no failing job's log could be read),
  `checks_unreadable`, `head_unreadable` (the checkout failed). A THROWN run clears both keys and
  stays retryable; a restart orphan likewise. ⚠ A `no_failures` refusal judged nothing, so it keeps
  NO `trigger_key` (a check re-running at the live read fails again under the same name and must
  still be explained); `ciReviewDue` holds it only until the sync observes the failure AFTER the
  refusal finished, and the state stops saying "nothing is failing" at that point too. ⚠ A run whose
  PR head moved between queue and start drops its `trigger_key` (it was the OLD head's synced set).
- **The log PRE-SCAN and caps** (the ONE implementation, `claude-review/ci-failures.ts`
  `extractFailureExcerpt`): at most `CI_FAILURES_MAX` = 6 jobs read per run. The whole read log is
  scanned for CULPRIT lines in three classes (`culpritClass`, case-insensitive): SPECIFIC (`npm ERR!`,
  `error TS…`, `…Error:`, Traceback, `panicked at`, `found N vulnerabilities`, `Severity:
  high|critical`, a leading `FAIL`, ✕/✗, `not ok`, a non-exit-code `##[error]`), GENERIC (the words
  error / failed / assert / panic / fatal / critical / vulnerab / `exit code N` — as WORDS, never
  inside a path or name like `error-ex`) and WARNING. A "0 failed" / "found 0 vulnerabilities" line
  is no culprit; a line repeated verbatim is anchored once. The excerpt = the last 30 lines + the
  PRIMARY culprit (the first specific, else generic) with 8 before / 20 after and its step's
  `##[group]` header, then a 3-before / 6-after window on every other culprit — specific, generic,
  then warnings, each in log order — while the budget holds (overlaps merge; a window that does not
  fit is skipped). So an npm audit failure isolates its package and advisory from the middle of a long
  install log (fixtures: `claude-review/__fixtures__/ci-logs/`). Timestamps and ANSI stripped, each
  line ≤ 400 chars, ≤ 8,000 chars per check and ≤ 32,000 for the block.
- **The run** (`manager.ts`, `agent.ts`): a read-only worktree of the PR head (`prepareMemberWorktrees`,
  the path guard confines Read/Glob/Grep to it and the scratch cwd), the noise-stripped diff capped at
  `CI_REVIEW_DIFF_CHARS` (60,000), and one `---BEGIN CI FAILURE Fn <nonce>---` fence per failure
  carrying the check name (set by the PR's workflow file), the failed step and the excerpt — the
  title, diff, file names, names, steps and excerpts all in the nonce-collision scan. ⚠ **Bash is
  denied** outright (`ciToolPolicy`: the PR review's `DISALLOWED_TOOLS` + the dispatch tools). Its own
  `CI_REVIEW_BUDGET_USD` (default $2) and `CI_REVIEW_MAX_TURNS` (25), env only; the model is the
  default review model. The model calls `submit_ci_review` once with `{ summary, failures: [{ref,
  cause, explanation, category, fixableInPr, confidence, step?, path?, line?, suggestion?,
  relatedFiles?}] }`. `confidence` (0-100, "above 50 only when the log lines you cite show it") is
  rounded and clamped by `confidenceOf` and stored on `ci_review_items.confidence`; the CI check
  section prints it beside the check name; a carried item keeps its own.
- **Reconcile — NEVER INVENT A CAUSE** (`reconcile.ts` over `reconcileCiFailures`): every failing
  check gets exactly ONE item — `diagnosed`, or `not_checked` with a server reason (`not_reported`,
  `log_unavailable`, `over_cap`, `no_log`). Unknown refs and malformed entries dropped, the first
  VALID report per ref wins (the same test both folds apply). `path` is repository-relative or nothing
  (absolute, `..` and URLs refused; falls back to the first safe related file); a `not_checked` item
  carries no path, line or suggestion.
- **Carry-forward (automatic runs only):** an item explained at THIS head for the SAME job id by the
  previous succeeded run is copied with its path and suggestion — no log read, not re-sent. A set
  that GREW therefore costs one read and one diagnosis; with nothing new to read the run saves with
  NO model (`numTurns: 0`, the earlier summary). A click ("Check CI" / "Re-check") carries nothing.
- **Concurrency.** Claim `${accountId}:${prId}` taken SYNCHRONOUSLY; one FIFO lane (a click ahead of
  every automatic item; 20 automatic / 50 manual waiting at most); the ONE shared
  `REVIEW_CONCURRENCY` slot with PR and ticket reviews (`registerReviewSlotPeer` now takes any
  number of peers; `pumpReviewLane` pumps them all). A run in flight is never cancelled by a push.
- **The sweeper** (`sweep.ts`, a `* * * * *` pull, only where auto review can run): open, non-draft,
  RED PRs a PERSON opened (the global automation set) in auto-enabled workspaces; the failing set is
  the newest `ci_status_events` row AT the synced head. ⚠ **NO SETTLE AND NO CI HOLD** — a failing
  check is final, so a run is queued on the first tick that sees it; a set that grows later is a new
  key. The onboarding floor: only a failure OBSERVED at or after the workspace switched auto review
  on. No daily count (removed 2026-11-24): the AI quotas, asked once per account per tick.
- **Beside a manual review (2026-10-19)** (`with-review.ts` `startCiReviewBesideManualReview`, called
  by `POST /api/prs/:id/claude-review` after a successful MANUAL start — the tab's Run and the Open
  PRs Review button): when the synced rollup is red and `ciReviewDue` holds for the current head's
  failing set, the CI review starts through `startCiReview` as a click (`trigger: 'manual'`,
  `triggerKey` = the synced set, so the next click and the sweeper see it as taken). Every
  workspace, auto review on or off. ⚠ Still its own process: the PR review prompt reads no logs.
  "No Actions log" is the run's own stored `no_logs` refusal (no model). Awaited (DB reads only; never
  throws), so the SPA's refetch after the start already shows the CI section's existing status.
  Auto runs never come here. Pinned in `persist-db.test.ts`.
- **Currency** (`deriveCiReviewState`, DB-only — the synced head and failing names): `current`,
  `stale` (`pushed` | `checks_changed` | `now_passing`), `running`, `none`; plus `refused` when the
  newest attempt AT THE CURRENT HEAD refused. Served per PR and batched (`POST
  /api/ci-reviews/states`, one request per board — nothing fetches per card).
- **CI auto-posting** (`ci-review/auto-post.ts`, called by `manager.ts` when an AUTOMATIC CI run
  ends; it reads the status itself, never throws, never retries): only when the workspace's
  auto-posting is ON and its `ciFailures` kind on (default on); the PR passes the PR review's ONE
  `autoPostEligibility` (open, not draft, not a bot's, scope); the items are `diagnosed` with
  `confidence > 50` (null never posts), flaky/infra ones labelled "Likely flaky or an infrastructure
  problem"; ONE PR-level comment per (PR, head, `failing_key`) — an earlier run at the same head and
  key whose record is `posting`/`posted`/`partial`/`failed` makes this one `skipped` /
  `already_posted`, a changed set posts again. The live PR must be open, not draft, at the run's
  head (moved ⇒ `failed`, no post). ⚠ `ci_reviews.auto_post` is CLAIMED (CAS NULL → `posting`) BEFORE
  the write; then `posted` + `commentId`, or `failed` + the error; `settlePrAfterWrite` after a post.
  The body neutralises @-mentions and `<!--` in model/check text and ends with `AUTO_POST_FOOTER` +
  `<!-- pierre:claude-review-ci v=1 -->`, so `isLimnPostedComment` holds. The wire carries
  `CiReview.autoPost` (`CiAutoPostWire`); the CI check section says "Posted to the PR automatically."
  or "Couldn’t post automatically: …".
- **AI Fix:** the review seed's `C<n>` items are the `diagnosed` items of the latest succeeded CI
  review AT THE PR'S CURRENT SYNCED HEAD (`getDiagnosedCiItemsForPr`) — never the code review's legacy
  `ciFailures` (§ AI Fix). One judged `fixableInPr === true` is ticked by default and is the only kind
  an AUTO fix takes (`getFixableCiItemsForPr`). ⚠ **One judged NOT fixable in this PR is still
  offered** (2026-12-02): unticked, MANUAL ONLY (`SeedCandidate.manualOnly` — `isSelected` never picks
  it from the defaults or an auto fix's sections, only from the reader's keys), its block ending with
  `CI_NOT_IN_PR_LINE` (the CI check's judgement; make the smallest change here or say why not). Why:
  `fixableInPr` is the model's guess, and a common "not from this change" failure — an `npm audit`
  advisory that is on the base too — is still fixed by a lockfile change in the PR; before, such a
  PR's AI Fix tab offered nothing at all. A `not_checked` item is never offered (no cause to work
  from). **"Fix with AI"** (2026-10-30) sits under a CURRENT run's rows when any item is explained
  (`ciFixableCount`, the diagnosed count): it opens the AI Fix tab
  (`openAiFixForCi`) with ONLY the CI failures ticked — the latest AI review's picker when there is
  one, else THE CI-ONLY SEED (a `review` seed with no `sourceReviewId`: the C items alone, no
  threads, Sonar or ticket items; the fix row reads "Fix from the CI check"). Nothing starts until
  the tab's Start fix (`AiRunGate kind="fix"`). Not a revival of the removed `ci_analysis` seed (the
  OLD code review's free-text diagnosis): the items are the CI review's, nonce-fenced as data.

## Design diagrams (how data flows through a change — its own process)

A SEPARATE agentic process (`src/review/diagrams/`), never inside the PR review, the ticket review or
the CI review: own table, own claim, own lane, own cap, own budget. Routes in `registerAgenticRoutes`; the SPA
gates on `me.ai`. **Sonnet 5.6 always** (`DIAGRAM_MODEL`); nothing on
the wire picks the model. Wire contract: [API.md](API.md) § Design diagrams. It REPLACED the Mermaid
sequence diagrams (2026-10-17): those were stack-trace detailed (12 participants, 5000px wide); a
design is the stages, layers and patterns used to deliver the change, readable without zooming. The
table, the routes' paths, the queue and the `SEQUENCE_DIAGRAM_*` env names keep "sequence diagram".

- ⚠ **SINCE 2026-10-31 A RUN DRAWS A DATA-FLOW SEQUENCE, NOT A GRID** (`DESIGN_DIAGRAM_VERSION` 2).
  The grid was read as "areas of interest"; the reader needs the ORDER data is read, checked,
  transformed and written. **What a run produces — a `FlowDiagram`** (`packages/shared/src/
  sequence-diagrams.ts`, every cap spelled ONCE): `participants` (2–7 lanes, left to right in the order
  the data first reaches them; `kind` from `FLOW_LANES` — `ui` Screen · `api` API route · `service`
  Service · `queue` Queue / job · `db` Database · `store` File / cache · `external` Outside API;
  `label` ≤ 28; `change` new / changed / unchanged; story `pr`) and `steps` (2–16, numbered `n` = 1..n
  in process order; `from` → `to` participant ids; `kind` read · validate · transform · write · call ·
  emit · return; `label` ≤ 56 = WHAT data passes; story `pr`; `files` ≤ 4). Plus a title and a caption
  as before. **Validation** (`validate.ts`, inside the tool and again before storing): every cap; ids;
  steps numbered 1..n IN ORDER; every step names existing participants; a step to ITSELF only for a
  validate or a transform; a `write` must END at a queue / db / store / external participant; ⚠ **THE
  CHAIN RULE** — every step after the first starts at a participant an earlier step already reached,
  so the flow is ONE connected sequence (no orphan boxes); every participant is in a step; ⚠ every
  changed CODE file (`flowRelevantFile`: `isNonCodeFile` and `isTestFile` side by side, never folded)
  sits on a step when there are ≤ `FLOW_FILES_MUST_MAP` (8), else at least 8 do; story `pr` refs only
  the prompt's; plain text only; `files` FILTERED as before.
- ⚠ **NO DIAGRAM WHEN NO DATA MOVES — said plainly, never retried by the trigger.** (1) THE PRE-CHECK
  (`precheck.ts` `diagramPrecheck`, pure, on the diff the pipeline reads anyway, BEFORE any checkout or
  model, so FREE — a server refusal outside the cap): `no_code` (always), then the SOFT three a
  reader's own Draw skips — `tests_only`, `copy_only` (every changed code line differs only in string
  literals / JSX text / prose lines, `codeSkeleton`; a string holding SQL or a route stays code, and a
  words-only line is NOT prose when it carries an operator (`price * qty`) or is a query line (`FROM orders o`)) and
  `too_small` (< `FLOW_MIN_CODE_LINES` = 4 changed code lines, comments and blanks aside). (2) THE
  MODEL may decline: `submit_design`'s `noDiagram` (a reason finishing "No diagram: …", ≤ 120 chars,
  with empty participants and steps) is stored as refused `no_flow`, the reason in `caption` and served
  as the view's `refusalDetail` — a billed run, so it COUNTS against the cap. The pane says "No diagram:
  this change only edits copy." / "No diagram: <reason>." and keeps Draw. A refused row is a row at the
  fingerprint, so the next review at that head never redraws it. The PLANNED design (story build)
  takes `buildFlowShape` — no `noDiagram`; a decline there is refused.
- ⚠ **OLD ROWS**: rows queued now are stamped `diagram_type = 'flow'`; the older grid's `'design'` rows
  are STILL READ and served as `design` (never `flow`), drawn by `DesignGrid` with "Drawn in the
  earlier layout. Redraw it to see how data flows." The version bump made their fingerprints stale, so
  each current head draws once more as a flow after its next review.
- **THE PREVIOUS SHAPE — a `DesignDiagram` grid** (kept for those rows): `acts` (1–4 columns, the
  stages as a reader tells them, titles ≤ 24), `layers` (1–5 rows from the FIXED vocabulary
  `DESIGN_LAYERS`: `ui` UI · `api` API / route · `domain` Domain / service · `data` Data / store ·
  `external` External / integration · `tests` Tests / CI; canonical order), `cells` (≤ 14, at most
  ONE per (act, layer): a RESPONSIBILITY ≤ 40 chars, never a function name; `pattern` ≤ 24 or null;
  `change` new / changed / unchanged; `pr` 'PR1'… on story designs only; `files` ≤ 6) and `arrows`
  (≤ 8, between existing cells, labels ≤ 3 words / 24 chars). Plus a title (≤ 80) and a caption
  (≤ 2 sentences, ≤ 220). ⚠ **The layer vocabulary is PROVISIONAL** — the user is trialling it; a
  change to it bumps `DESIGN_DIAGRAM_VERSION`.
- **PROGRESS** (2026-10-31): the queue keeps each queued or running run's phase IN MEMORY (`manager.ts`
  `progress`, set on queue → `waiting`, on launch → `preparing` (diffs, pre-check, checkouts), from the
  agent's `onProgress` → `reading` with its tool-step count, or `checking` while its LATEST step sent a
  design (Claude's `submit_design`; Codex's final JSON answer — the same `onProgress`, so both providers
  report alike; a refused design goes back to `reading`), after the agent → `saving`; deleted when the
  run ends). The GET routes add it to an in-flight view as `progress` (`diagramProgress`). No column, no
  migration: a restart fails the run anyway (`reconcileOrphanedDiagrams`).
- **Two kinds.** `'pr'` — ONE design of how this PR's change is built, at its head.
  `'story'` — when the PR is on a TRACKER ticket (core tracker, STORED rows only via
  `tracker/ticket-source.ts`) with **more than one** open or
  merged PR, ONE design of the whole story across every participating repository — how the PRs fit
  together, each cell tagged with its PR, arrows free to cross repositories (at most
  `SEQUENCE_DIAGRAM_STORY_MAX_PRS` = 12 members, else refused `too_many_prs`; at most 3 tickets per PR).
- ⚠ **A ONE-PR TICKET SHOWS THAT PR'S OWN DESIGN** (2026-11-15). A story design still needs 2+ members
  (`too_few_prs`, unchanged; the fingerprint and the caps are untouched), so no second model run: the
  story read (`GET /api/sequence-diagrams/story`, `storySlot`) adds `soloPr` — the one live member —
  while `memberCount` is 1, and the story view's design (`useStoryDesign`'s `solo`, drawn by the story
  view's Design panel, `Ticket/StoryDetails.tsx`) reads THAT PR's slot (`GET /api/prs/:id/sequence-diagrams`: its newest succeeded 'pr' row, "Drawn for
  an earlier commit" when its head moved), headed "Pull request design" with the PR's ref, and the
  Design panel's Draw / Redraw design queues THAT PR's redraw (`POST /api/prs/:id/sequence-diagrams/redraw`).
  A story design stored back when the ticket had two PRs is not shown while it has one. A second PR
  joining switches the slot back to the story's.
- **The trigger** (`trigger.ts` `maybeDrawDiagramsAfterReview`): `claude-review/manager.ts` calls it
  fire-and-forget after EVERY SUCCEEDED review, manual or auto. It only QUEUES and never throws, so it
  can neither block nor fail the review. ⚠ **THE WORKSPACE SWITCH comes first**:
  `workspaces.auto_diagrams_enabled` (core `0126`, **ON by default** — only a stored false is off),
  edited in Settings → Auto Claude review as "Draw a design diagram after each review" and written
  through `GET`/`PUT /api/workspaces/:id/auto-review` as `autoReview.autoDiagramsEnabled`
  (`setWorkspaceAutoReview`, the ONE writer). Read per PR by `persist.ts` `diagramsSwitchedOnForPr`
  (through the repo's workspace membership; no membership ⇒ ON). Off ⇒ outcome `switched_off`: no
  budget read, nothing queued, nothing stored. It gates ONLY this automatic draw — the reader's own
  Draw / Redraw (`routes.ts` → `startDiagram`, `trigger: 'manual'`) still works. Skip rules (`fingerprint.ts` `diagramSkipReason`): no CODE
  (stored file list through `db/code-loc.ts`'s `isNonCodeFile` — docs/config/lockfile-only ⇒ none;
  unknown ⇒ the pipeline decides from the diff with the same classifier), a row already at this
  fingerprint (any status — a click redraws a failure), one in flight, or the AI quotas (the
  account-wide `SEQUENCE_DIAGRAM_DAILY_CAP` was removed 2026-11-24). A no-code change is STORED as a `refused/no_code` row (no model, no cost)
  so the pane can say why and the same head is never judged twice.
- ⚠ **A REDRAW IS LIMITED** (2026-10-28: one story drawn 11 times and one PR 9 times spent the cap of
  30 by 14:52; every later review drew nothing, silently, and FIN-1086 never got a story design). A
  subject drawn before — a story with the SAME pull requests (`persist.ts` `subjectDrawHistory`
  compares the newest drawn row's members) — is a REDRAW: at most `SEQUENCE_DIAGRAM_SUBJECT_DAILY_DRAWS`
  (2, its first draw included) counted review rows per subject per UTC day (`redraw_limit`). A first
  draw, and a story whose PRs changed (one joined or left), are never held by a count. A skip for a limit is LOGGED (`logTriggerLimits`) and
  kept in memory per subject at that fingerprint (`diagramAutoSkip`), served as the slot's
  `autoSkipped` (`redraw_limit`) while those inputs are live, so the pane says why
  ("Not redrawn: it was already redrawn today."). A succeeded TICKET review also asks for
  its story design (`maybeDrawStoryDiagramAfterTicketReview`): a PR's ticket link is read when the PR
  is received and can land after that PR's review ended, so the PR trigger saw a one-PR ticket.
- **Fingerprints** (clock-free): PR = sha256(version, prId, headSha) — only a push redraws it;
  story = sha256(version, ident, sorted `prId:headSha:state`) — a member pushed, merged, joined or
  left. ⚠ The ticket TEXT is deliberately NOT in it (rewording does not change the design). Both fold
  `SEQUENCE_DIAGRAM_VERSION` AND `DESIGN_DIAGRAM_VERSION` — the latter's arrival made every
  Mermaid-era fingerprint stale, so every current head draws once more as a design. Bump it when the
  prompt, the validator or the vocabulary changes what a run produces.
- **Storage** `sequence_diagrams` (migrations `0115` + `0118` + `0119`): ONE row per RUN — subject =
  the PR id or the ticket ident. ⚠ A Redraw at the same fingerprint is a NEW row, never a rewrite: the
  slot (`routes.ts` `slotFor`) shows the newest SUCCEEDED row under the newest run, so the good diagram
  stays up while a redraw runs and after it fails, is cancelled or is cut off by a restart (0115's
  rewrite cleared it). "Drawn at this head?" is any row at the fingerprint. An older head's diagram
  reads "Drawn for an earlier commit". No FK on `pr_id`: both delete paths take PR rows AND every story
  row whose `members` names a deleted PR (`db/sequence-diagram-prune.ts`, run before the PRs go — it
  finds the stories through their accounts and filters the JSON in code).
  `accountScopedTables()`, erasure, `verify:isolation`. ⚠ **ONLY DESIGN-ERA ROWS ARE READ**: every run
  queued now is stamped `diagram_type = 'design'` at INSERT and a succeeded one carries the `design`
  JSON column (`0119`); the slot reads take only stamped rows, and a succeeded one only with
  a design — so a stored Mermaid row is "No design yet" and the next review (or Redraw) draws a design.
  `source` is KEPT (no column drops) and never written.
- **The slot pool.** A registered PEER of the ONE `REVIEW_CONCURRENCY` (`registerReviewSlotPeer`): a
  diagram starts only when no PR-review click waits, a review-started diagram only when the PR-review
  auto lane is empty too. Claim `${account}:${kind}:${subject}`, taken synchronously. Spend is recorded
  (`recordAiUsage`, feature `sequence_diagram`); budget `SEQUENCE_DIAGRAM_BUDGET_USD` ($1.50), turns
  `SEQUENCE_DIAGRAM_MAX_TURNS` (30). A restart fails what it orphaned.
- **The pipeline.** PR: the synced head (moved since queued ⇒ `head_moved`) → the diff (unreadable ⇒
  `unreadable`) → THE PRE-CHECK (`no_code` / `tests_only` / `copy_only` / `too_small`; a manual run
  skips the last three) → a read-only worktree at the head. Story: the live members
  (changed since queued ⇒ `head_moved`) → every member's diff (the pre-check over them ALL) → a worktree per OPEN member + ONE
  default-branch checkout per repository for MERGED ones (the ticket review's approach) + the stored
  ticket text. Then the agent: Read/Glob/Grep + `submit_design` only, `Bash` and every write tool
  denied, the PreToolUse PATH GUARD over the checkouts, `ownToolsOnlyHook`. Every untrusted string
  (titles, file names, diffs, ticket text) is nonce-fenced.
- **The prompt** (`prompts.ts`) asks for the FLOW OF DATA as a numbered sequence — where it is read
  (which table, file, API), checked, transformed, written and what is sent on or returned, in order;
  "NOT a map of areas of interest"; ONE CHAIN; every changed code file on the step its code performs;
  and the decline paragraph. Story: one flow across the PRs, every new or changed participant and every
  step tagged with its PR, a step's `files` from THAT PR's changed files. ⚠ Claude's text is pinned by
  hash in `ai/codex/kinds/docs.test.ts` (re-taken deliberately for this change); Codex's wording goes
  through `ai/prompt-tools.ts`, its strict schema derived from the same zod shape.
- **Validation** (`validate.ts` `validateDesign`, run INSIDE the tool — a refusal lists EVERY problem
  with its fix, e.g. 'step 4 starts at "mail", which no earlier step reached; start each step where the
  data already is', at most 3 attempts — and AGAIN before storing, `acceptedAsPayload` round-trips it):
  the rules above. Plain text only: control characters stripped, anything tag-like (`<x`) or a URL /
  scheme REFUSED. ⚠ `files` is FILTERED server-side, never refused — kept only when the path is in the
  PR's changed files (story: the member the step's `pr` names, else any member, and a story step with
  no `pr` then takes the member owning its first kept file, so a click knows which PR to open).
- **The SPA** (docs/FRONTEND.md § Design diagrams) draws a flow with `components/FlowDiagram.tsx` (lanes
  across, numbered steps down, scrolling sideways inside the figure on a phone; an ordered list a screen
  reader reads step by step), an old row's grid with `components/DesignGrid.tsx`; every string as React
  text; a step with files opens its PR's Changes tab at that file.

## Starting from the Open PRs tab

The Open PRs cards (`OpenPrsCards`, Activity → Open PRs) carry a **Claude review** panel on every card
when — and only when — `MeResponse.ai.enabled` is on; without it there is no panel and no
request.

- **ONE read for the whole table**: `POST /api/claude-review/states` with the listed PR ids
  (`useClaudeReviewStates`), never a request per row. It polls every 5s only while a listed PR is
  queued or running; a start, and the tab's SSE `done`, invalidate it.
- **The panel** (each card's last block, `ClaudeReviewPanel`; layout in
  [FRONTEND.md](FRONTEND.md) § Open PRs; state from `lib/claudeReviewColumn.ts` `reviewCellFor`):
  no run → "Not reviewed" + **Review**; queued → **Queued**; running → **Reviewing…**; succeeded →
  the verdict pill and **Open review** (`openClaudeReview`), or "N newer commits" and **Re-review**
  when the PR has moved since that run; failed → "Review failed" +
  **Review**; cancelled → **Review**. A succeeded run adds the states route's `summary`: findings by
  severity, CI failures on the reviewed head and how many were explained (`summary.ci`, DB-only,
  from the stored `ci_failures`; absent when the run did not look), posted, design-lens count, story
  alignment, the previous review's findings fixed/still open, and other reviewers' threads to fix.
  AI Fix's state ("Fixing…" / "Fix ready") is a button that opens the AI Fix tab. Every control
  stops propagation (the card opens the PR). The header's Sort menu orders by state (needs-a-review
  first) and by findings (most severe first).
- **A click starts a run through the SAME route and queue as the tab** (`POST
  /api/prs/:id/claude-review`, default model, `auto` mode, no picker): `REVIEW_CONCURRENCY` run at
  once and the rest queue, so many clicks are many queued runs. ⚠ **ONE MUTATION KEY PER PR**
  (`claudeReviewStartKey`) for both surfaces, read through `useClaudeReviewStarting`, so the button
  disables the moment it is pressed and the tab sees the list's start in flight (and the reverse).
  Both starts bump `claudeReviewKickoff`, so the same "Claude reviews" toast appears. A `409`
  (already running, queue full) or any error shows under the button and re-enables it.
- **The user story, on click only** (`resolveListTicket`): a RE-REVIEW reuses the previous run's
  stored ticket; otherwise the PR's first FILLABLE Jira ticket (`PrDetail.tickets`, read through the
  shared `['pr', id]` cache entry) is read from the STORED tickets and filled exactly as the panel
  does — ONE helper, `fillDraftFromJira` (title + description, then the criteria from the field the
  server picked: the workspace's choice for the issue type, else the best strong name match, else
  none). ⚠ **The run starts EITHER
  WAY**: no ticket, no token, a Jira error, or a draft over a cap sends no story and the cell says
  so for a few seconds.
- **Auto review in the column.** The states route folds the manager's live hold over the stored
  runs, so a PR whose auto review waits in its lane (no row yet) reads **Queued** and an auto run in
  flight reads **Queued** / **Reviewing…** — no button either way, even over a start in flight
  (`heldByAutoReview`); the poll keeps running while any is queued. Queued, running and finished
  auto runs carry a small "Auto review" marker. A click that races the hold gets `409
  AutoReviewInProgress`: the start stays pending until the column has re-read (`onError` returns the
  invalidation), so the button never comes back while the hold lasts, and the message shows under
  the cell only for as long as the hold does.

## Reviewing a branch (the review loop, 2026-11-12)

Implement story's REVIEW LOOP (docs/STORY-BUILD.md § The review loop) reviews a pushed BRANCH that has no
PR yet with THIS machinery — the same runner, prompts, findings schema, provider pairing and follow-up —
and stores the result in its own `story_build_reviews` / `story_build_review_findings` rows, never in
`claude_reviews` (until the PR opens, below). Nothing is posted to GitHub. The seams:

- **ONE shared half** (`coding/review-loop/branch-review.ts runBranchReviewHalf`, docs/STORY-BUILD.md §
  Where the pieces live): repository, base, HEAD SOURCE, provider, prior findings in; a result out; no row,
  no GitHub write, no slot. Build's `loop/branch-review.ts` is an adapter (its pushed branch as the head);
  every later branch review (AI Fix's rounds, the local review) calls the same half.
- **The head source** (`review/clone-manager.ts BranchHeadSource`): either a REMOTE branch `{remoteRef,
  destRef, sha}` — fetched into the namespaced `destRef` only when `sha` is not in the clone cache (Build's
  loop pushed it first) — or a LOCAL PINNED REF `{localRef, sha}`: a commit Ensemble made itself in the
  clone cache and has NOT pushed. A local head is NEVER fetched (GitHub does not have it): the ref must be
  in the ONE namespace and point at `sha`, else a plain refusal; only a missing BASE is fetched.
- **The diff**: `localBranchDiff(owner, name, baseSha, head)` (three-dot in the clone cache, no gh; `head` a
  sha or a head source) and `review/prepare.ts prepareBranchReview` (`localRef` optional) — `prepareReview`'s
  tail is the shared `preparedFromDiff`, so a PR review is unchanged. It is on the `ctx.review` contract.
- **The checkout**: `RunReviewArgs.checkout` (a head source) makes `runReview` use `prepHeadWorktree`
  (`prepBranchWorktree` for a remote head; a detached worktree straight from the clone cache for a local
  one) instead of a PR head (`prNumber` 0, unused). Absent ⇒ exactly as before.
- **Local pinned refs** (`review/local-refs.ts`): ONE namespace, `refs/pierre/local/<kind>/<id>/<name>`.
  `git-ops.ts commitPatchToLocalRef` makes one: the patch's tree on the base (`treeOfPatch`, no fetch when
  the base is local), ONE commit by the reader with parent the base — `pushFastForward`'s commit minus the
  push — pinned there; an unchanged tree pins the base. Nothing is pushed and no team claim moves.
  ⚠ **ONE SWEEP RULE**: a ref is kept while its owner HOLDS it in this process (`holdLocalRefs`) or its
  kind's registered keeper (`registerLocalRefKeeper`, for a resumable row) keeps the id; a keeper that
  throws keeps its whole kind; a malformed ref is kept. Everything else goes — on DISCARD
  (`dropLocalRefs(owner, name, kind, id)`) and at BOOT (`sweepLocalRefs`, after listen, never awaited,
  bounded by a deadline and a delete cap). Owners: AI Fix's rounds (`ai-fix-loop`, a resumable fix keeps
  them) and the local review (`local-review`, kept only while its run is `running`).
- **The prompt**: `buildUserPrompt`'s optional `subject: {kind:'branch', branch}` changes the header
  ("branch X (no pull request yet)"), "What the branch is for", and the follow-up words: the replies are
  "The build agent's answers" (the agent's response to each finding, as a `FindingReply`), and prior
  findings pass `posted: true` so no "Not posted to GitHub" marker shows. Absent ⇒ BYTE-IDENTICAL
  (`prompt-golden.json`); the branch wording has its own golden (`prompt-golden-branch.json`). The system
  prompt's "a single GitHub pull request" is kept: the branch is about to become one.
- **The follow-up**: `selectPriorFindings`, `reconcileFollowUp`, `linkReraisedFindings`,
  `dropAcceptedReraises` run as in `runPipeline`. A same-head target is re-reviewed when the agent answered
  something, so its pushback is judged; `reply_accepted` settles a finding, `reply_disputed` keeps it open.
- **The pair**: halves at once, blind; `pair-consolidate.ts consolidateHalves` (DB-free; the merge pass,
  else `pairRepeatGroups`) marks duplicates `merged_into` and stores the same `pair_consolidation` record.
  No cover pass when one half fails (the other IS the review). Loop runs do not take a review slot.
- **Usage**: feature `story_loop_review` (`prId` NULL); the ONE budget gate is asked per run
  (`automaticRunAllowed`), except the step a reader's Continue resumes.
- **The story check** reuses the ticket review's `buildTicketReviewPrompt` → `runTicketReviewAgent` →
  `reconcileTicketReview` directly (`runPipeline` untouched). `PromptMember.label` renders a member as
  `repo branch X` instead of `#n`; the optional `claims` section lists the agent's notes on criteria
  (`not_applicable` / `answer`), and `buildSubmitTicketReviewShape(z, { notApplicable: true })` adds the
  `notApplicable` verdicts (`accepted` | `rejected` + why) — only on request, so the ticket goldens and the
  Codex schema are unchanged otherwise. Not applicable is BUILD-SCOPED: no shared criterion status.
  ONE reusable check, `coding/review-loop/story-check.ts runBranchStoryCheck` (targets with head sources);
  Build calls it with feature `story_loop_check` and the review vendor (`storyCheckProvider`), never a pair.
- **When the PR opens** (§ Auto review): `coding/review-loop/review-on-pr.ts markLoopReviewOnPr` writes the CLOSING
  review as ONE `claude_reviews` row at the PR head — `trigger 'manual'` (never the daily auto cap),
  `kind` NULL, the lead half's provider/model, the consolidated findings, NOT posted — so the first-review
  rule finds a row and auto review does not review that head again. A new head is reviewed as usual. A
  failed write is logged; auto review then reviews the PR.

## Reviewing a local branch (`ensemble mcp` / `ensemble review`, 2026-11-19)

The reader's coding agent — Claude Code, Codex — asks the RUNNING Ensemble to review the branch it is working
on, BEFORE anything is pushed, with the SAME branch review the loops use (§ Reviewing a branch). Two clients:

- **`ensemble mcp`** (`local-review/mcp-server.ts`): a stdio MCP server. Claude Code: `claude mcp add ensemble
  -- npx ensemble-review mcp`; Codex: `[mcp_servers.ensemble] command = "npx", args = ["ensemble-review",
  "mcp"]`, with `startup_timeout_sec = 60` (a first `npx` download outlasts the 10 s default) and
  `tool_timeout_sec = 120`. Hand-rolled newline JSON-RPC (initialize, ping, tools/list, tools/call), node: built-ins only,
  exactly as `ai/codex/workspace-mcp.ts` and for the same reasons: NO `@modelcontextprotocol/sdk` (only
  `ai/runtime.ts` may load an AI package; `scripts/build-release.mjs` walks the entry's imports and runs it from
  the release tree). ⚠ Stdout IS the protocol: nothing else prints there.
- **`ensemble review [--json] [--no-uncommitted] [--ticket KEY] [--base REF] [--provider p] [--effort e]
  [--story] [--list] [--id n]`** (`local-review/cli-review.ts`): the same, waiting in the terminal (Ctrl-C
  cancels the run); `--json` prints the tools' projection. Exit 0 when the run succeeded.

**Tools**: `review_local_branch` (start; `includeUncommitted`, `ticket`, `base`, `provider`, `effort`,
`answers[]`, `path`), `get_local_review` (status + findings + criteria; waits ≤ 50 s while it runs — a review
takes minutes and MCP clients time out tool calls), `list_local_reviews`, `cancel_local_review`, `check_story`
(the story check alone). Results are PLAIN JSON (`local-review/view.ts`, one projection for both clients):
file, line, severity, title, body, who raised it; the criteria with their status, `open`, `cannotMeet`; one
`next` line telling the agent what to do.

**The client** (`local-review/client.ts`, `snapshot.ts`) — the reader's own process, in the reader's repository:

- **Finds the backend** through `<dataDir>/server.lock` (`instance-lock.ts readInstanceLock`: a live pid's
  port) and calls `127.0.0.1:<port>` with a loopback Host and no Origin. No lock / a stale one / a refused
  connection ⇒ ONE line, "Ensemble is not running. Start it with: npx ensemble-review" — it never starts one
  (one backend per data dir; it owns the DB, the ledger and the clone cache). AI off ⇒ the routes are not
  registered, and their 404 — the app's own not-found message (`Route POST /api/…`, a space; Fastify's
  default has a colon: both are matched) — reads as ONE line naming `ENSEMBLE_AI_DISABLED` (the only way the
  routes are missing; the Settings → Features switch leaves them registered, and the start then refuses with
  the pre-flight's own sentence).
- **The scope**: `merge-base(HEAD, base)..HEAD` PLUS the uncommitted TRACKED changes (`git diff HEAD`'s paths:
  staged or not) unless opted out. UNTRACKED FILES ARE NEVER INCLUDED. The base: `--base`, else the upstream
  when it is ANOTHER origin branch (a stacked branch), else `origin/HEAD` (or origin/main, origin/master). It
  must be on a branch of origin (`for-each-ref --contains`), else a plain refusal; the server re-checks
  (below). Nothing to send (no commits, no changes) is a refusal too.
- **⚠ THE READER'S .git IS READ, NEVER WRITTEN.** Reads run with `store.ts`'s hardened env (`sourceGitEnv`: no
  system/global config, no lazy fetch, NO OPTIONAL LOCKS — no index refresh) and `SOURCE_GIT_CONFIG` (hooks
  off, no fsmonitor). The snapshot commit is built in a TEMP repository (`GIT_DIR`, `GIT_INDEX_FILE`,
  `GIT_OBJECT_DIRECTORY` there): HEAD's tree read into a temp index, the changed paths hashed in. ⚠ git
  FRESHENS (touches) an existing object it is asked to write — in an ALTERNATE too — so every blob and tree is
  written with NO alternate; the reader's objects are borrowed (`GIT_ALTERNATE_OBJECT_DIRECTORIES`) only by
  commands that read, and by the snapshot commit (new by its timestamp). `snapshot-real.test.ts` pins every
  file under `.git` (path, mtime, size, bytes), the refs, `git status` and `count-objects`.
- **Line endings and filters.** `core.autocrlf` / `core.eol` / `core.safecrlf` are read (`git config --get`,
  read-only) from EVERY scope — Git for Windows sets autocrlf in the SYSTEM config, which the hardened env
  hides — and passed as `-c` to the diff and the hashing, so the blobs are what the reader would commit. A
  changed path with a `filter` attribute (Git LFS, git-crypt) is LEFT AT HEAD's version and named in the start
  result (`leftOutFiltered`): the filter is the reader's program and LFS writes into `.git/lfs`, so it never
  runs.
- **Every spawned git** handles EPIPE on its stdin (a command that reads none may exit before the write is
  flushed; an unhandled one would kill `ensemble mcp`).
- **Sends** a git BUNDLE (base..head, one branch, ≤ 25 MB) with the branch name, the base ref, the commit
  subjects, the optional ticket / provider / effort / answers. NEVER a filesystem path.

**The server** (`local-review/run.ts`, routes in `local-review/routes.ts`, registered by
`registerAgenticRoutes`):

1. **The repository**: origin owner/name → this account's repo (any case), which must have a HOME workspace
   and a finished first sync (`sync_state.last_full_sync_at`), else a plain refusal. That workspace gives the
   review settings, the reference docs and the tracker.
2. **Who reviews** (before the claim): the reader's `provider` for this run, else Settings → AI → Review
   through THE ONE PAIR RESOLVER (`reviewPairProviders`: both on and signed in ⇒ the PAIR; else the review
   vendor). Nobody able to run ⇒ a refusal with the pre-flight's OWN sentence (`whyNoProvider`: switched off,
   not signed in, not installed, over its usage limit), never a fixed "not signed in". The story check: the review vendor (`storyCheckProvider`), never a
   pair. `effort` (one run only) stands in for the setting's level (`ai/effort.ts runEffortFor`; diff-only one
   step lower; REVIEW_EFFORT still wins); the story check keeps the setting's.
3. **THE CLAIM**: ONE RUN IN FLIGHT per (account, repository, branch) — the insert of a `running` row is the
   claim (partial unique index `local_reviews_one_running`); a second start returns the running id
   (`alreadyRunning`).
4. **THE INTAKE** (`clone-manager.ts fetchBundleIntoClone`, under the repo lock, OUTSIDE any transaction): the
   base fetched from GitHub by its sha when the cache lacks it (a base GitHub lacks is refused); the bundle
   must name ONE branch at `headSha`; its pack goes through `index-pack --fsck-objects --fix-thin` (not `git
   fetch <bundle>`: before git 2.46 a bundle fetch ignores `fetch.fsckObjects`), then the head's objects must
   connect (`rev-list --objects --missing=allow-promisor`, the clone being blobless) and it is pinned as
   `refs/pierre/local/local-review/<id>/head`. A refusal fails the run with the plain line (422 `bad_bundle`).
   ⚠ The start waits for the intake at most `intakeWaitMs` (20 s) — a first clone of the repository, or a
   sync holding the repo lock, can take minutes, and Codex times an MCP tool call out at 60 s by default — then
   answers with the id; the intake goes on behind it and a later refusal FAILS the run (read with get). ⚠
   From the claim on, EVERY failure (the intake, the answers' writes, the background run) finishes the row and
   releases the hold, the in-process entry and the ref (`giveUp`): a row left `running` would hold the branch
   and make every read wait its full long-poll. A cancel during the intake is honoured right after it (no
   answers written, no ticket read, no review) and at the top of the background run.
   The ref is HELD while the run reads it, dropped at its end; the kind's keeper keeps only `running` rows (a
   restart fails those first: `reconcileLocalReviewsOnStartup`).
5. **The review** (background): `runBranchReviewHalf` per provider with head `{localRef, sha}`, `byReader: true`,
   feature `local_review` (Codex's own ledger row too: `ledgerFeature`). A PAIR runs AT ONCE, blind, and is
   consolidated (`consolidateBranchPair`) into ONE review — one summary, one verdict, duplicates
   `merged_into`; a finding both raised reads `raisedBy: [claude, codex]`. One half failing never hides the
   other's findings.
6. **The story check** beside it, when a ticket resolves: the `ticket` argument, else `extractTicketKeys` —
   WITH the workspace's project keys on the branch name and each commit subject; WITHOUT them only upper-case
   keys in a subject (read as a PR title is), never the branch (the precision rule), and the note says "pass
   the ticket". The ticket is read through `readSessionTicket` (the story view's fold; the tracker read FRESH
   — the LABELLED "reader asked" exception, docs/TRACKERS.md). `runBranchStoryCheck` with feature
   `local_review_check`. No ticket ⇒ a `ticketNote`, the code review still runs; a story-only run fails with it.

**Follow-up**: a later start on the same branch may carry `answers[]` to the branch's latest succeeded run —
`F<finding id>` (`fixed` / `answered` / `pushed_back`) and `AC<n>` / `M<n>` (`fixed` / `not_applicable` /
`cannot_meet`, a reason required) — checked with THE review loop's validator (`validateReviewResponse`, the
shown refs being that run's open findings and criteria); an unknown ref is dropped and listed in
`ignoredAnswers`, reworded for THIS surface (`localAnswerProblems`: `answers[n]`, the open refs — never the
loop's REVIEW.md / `items`). Answers sent to a branch whose run is still going are not used, and
`ignoredAnswers` says so. `next` is for an AGENT (the tools, `--json`); the CLI's text ends with a line for a
PERSON. A story check that did not finish is said in `next`, never "Nothing to fix". A finding's answer lands on it and the next review judges it through `priorForTarget` (the
reply as `FindingReply`), exactly as the loops. A criterion's answer becomes a story-check claim
(`not_applicable` judged, the rest context); **`cannot_meet` stays NOT MET** and the criterion carries its
reason (`cannotMeet`), the review loop's vocabulary (`cannotMeetLine`).

**A READER'S CLICK, AND NOTHING ELSE.** Never asked of the spend gate (the specialists' start included); spend
recorded under `local_review` / `local_review_check` (Reports → AI usage: code review / story review). No
claude_reviews row, no ticket_reviews row, no post, no push, no team claim, no My Turn card, no Slack, NO AUTO
FIX — `run-db.test.ts` pins it (rows counted, the auto-fix and auto-post seams mocked and never reached).
Storage: `local_reviews` + `local_review_findings` (docs/DATA-MODEL.md); routes: docs/API.md § Local reviews;
the intake's security: docs/SECURITY.md § Local branch reviews.

## Ticket review (one review per ticket, across its PRs)

⚠ **A PR REVIEW NO LONGER CHECKS STORIES.** The split (2026-10) made two processes: the PR review
(code, tests, threads — everything above) and the TICKET review (`src/review/ticket-review/`):
does the SET of PRs naming one ticket deliver its acceptance criteria. New PR-review runs write no
`ticket`, `ticket_assessment` or story findings; `submit_review` has no `tickets` field; the start
route strips a stale `ticket`/`tickets` key. Wire contract: [API.md](API.md) § Ticket review.

- **Ticket comments** ([TRACKERS.md](TRACKERS.md) § Ticket comments): READ AGAIN from the tracker
  before every run (comments only — the story text stays as stored), then a tracker ticket's people
  comments ride the prompt in their own `TICKET COMMENTS` fence (oldest first, each headed `[C3]
  Author, YYYY-MM-DD:`, ≤ 6000 chars, newest kept), with a system-prompt rule (discussion, may change
  scope, cite author + date, never a requirement alone). Outside the fingerprint: a run stores
  `comments_seen`; the state's `newComments` says "n new comments since this check", and a person's new
  comment makes the check stale (`new_comments`) ONLY while it has a criterion not done.
- **Met outside code changes** (`met_outside_code`, label "Met outside code changes"): no PR delivers
  the criterion and it needs no code, but a PERSON's ticket comment says plainly the work was done
  outside the code (a setting, content, a manual step, a decision). The model names the comment's ref
  in `metByComment` ('C3'). ⚠ THE SERVER GUARANTEE (reconcile.ts): it survives only when the ref
  resolves to a comment IN THE PROMPT (`ticketCommentsBlock(…).shownRefs` — the people's comments only;
  bots never reach a prompt) and the model named no place for code (`expectedIn`); else `unclear`. A
  PR in `deliveredBy`/`evidence` makes it plain `met`. `metBy {commentId, author, createdAt}` is copied
  from the STORED comment, never model text. It is NOT demoted by the "met nobody can point at" rule.
  It is DONE — never an item, never posted, never a Fill gaps gap, the chip may go green — but every
  count names it apart ("4 met + 1 outside code of 6"). ONE predicate for "done / a gap": shared
  `criterionDone` / `criterionIsGap` (criterion-status.ts), and ONE count, `criterionCounts`; an
  unknown status is a gap. The SPA shows it as a done line with a comment mark and "Per Dana Lee's
  comment, <date>", a button that opens the ticket's Comments at that comment.
- **Keyed per TICKET, not per PR.** Ident `<provider>:<root>#<KEY>` — `jira:<apiRoot>#<KEY>` today,
  unchanged since the plugin era (members from core's stored tickets, `ticketMembers` — any workspace
  of the account on the same site; [TRACKERS.md](TRACKERS.md) § Peers). (A stored
  `manual:<prId>:<hash>` run is a typed story from before that feature was REMOVED, 2026-11-10: it
  parses as null, so it is never listed, chipped, re-checked or cascaded; its rows stay.) The apiRoot fold
  is shared `jiraApiRoot`, ONE copy the server and the SPA both call. Members are OPEN + MERGED PRs
  (a merged one is read at its final head); closed-unmerged drop out. Over `TICKET_REVIEW_MAX_PRS`
  (30; it was 8 before contribution cards) it REFUSES `too_many_prs` with the count, never samples.
- **Adding a ticket by link or key** (the DEFAULT story input): the Story check's paste box
  (collapsed by default behind "Add tickets", a ChevronIcon disclosure) turns
  pasted URLs/keys into chips, previews each (`POST /api/prs/:id/tracker-ticket/resolve`, `link:
  false`), and its Check links the readable ones (`link: true`, a `'manual'` stored row — [TRACKERS.md](TRACKERS.md)
  § Adding a ticket by hand) then starts ONE ticket review PER ticket with `{prId, ident}` — never a
  combined run (`hooks/useTicketRefs.ts`). The start route's "is this PR on that ticket" check also
  accepts the ticket's stored members (`ticketMembers`), so a hand-added ticket past the
  `CLAUDE_REVIEW_MAX_TICKETS` story cap still starts. There is no other way in: typing or pasting a
  story's TEXT was removed (2026-11-10), and with no tracker on the PR the box does not show. The
  start route refuses a `tickets` body (`400 Removed`) rather than strip it into "check every ticket".
- **Started by a sprint refresh** (`sprint-checks.ts`, 2026-10-20): a MANUAL press of This Sprint's
  Refresh (`POST /api/sprint-stories/refresh`, through the `startSprintTicketChecks` seam in
  `tracker/sprint/hooks.ts`, registered only from the agentic registration) starts the ticket review for
  at most `SPRINT_REFRESH_TICKET_CHECKS` (3) sprint tickets — never ghosts — that have ≥ 1 open or merged
  PR in the workspace and no CURRENT run (the server fingerprint). Skipped like the sweeper skips: queued
  / running / held, 0 or > `TICKET_REVIEW_MAX_PRS` members, no stored story, or a failed / refused attempt
  on the SAME fingerprint since the last success. ⚠ Also skipped (2026-11-11): ALL MET — the latest
  succeeded run found every criterion done (`latestAllMet`) and the stored `ticket_hash` still equals the
  live story's (a story edit re-opens it), the automatic check's own rule. Order: never checked first, then stale; newest member
  activity first within each (≤ 40 examined). Each goes through `startTicketReview(…, trigger: 'manual')`:
  a person pressed the button, so it is ahead of automatic items. No credential → `skipped: 'no_credential'`; the 202
  carries `ticketChecks {started, skipped}`. The cards read the latest SUCCEEDED run's verdicts from the DB
  on the graph GET (`db/sprint-ticket-checks.ts`: three batched queries; `stale` = a member PR gone /
  closed / pushed / merged since, or a new open / merged PR in the workspace — ⚠ a ticket-TEXT edit is
  NOT seen there).
- **Tables** `ticket_reviews` / `ticket_review_members` / `ticket_review_items` (migration `0080`), ownership STRUCTURAL via named composite FKs. Deleting a PR prunes its member rows and drops
  a run left with none (`db/ticket-review-prune.ts`, in BOTH delete paths).
- **Currency is a fingerprint**: sha256 of `TICKET_REVIEW_VERSION`, the story hash and the sorted
  `prId:headSha:state` of the members, recomputed from synced columns on every read
  (`deriveTicketReviewState`) — `stale` names why (`story_edited`, `pr_added`, `pr_left`,
  `pr_pushed`, `pr_merged`). Core's `tracker_tickets.changed_at` (migration `0088`; plugin `0039` before the tracker moved to core) moves only
  when the story text or membership moves (`storyOrMembershipMoved`), and feeds the sweeper.
- ⚠ **ONE STORY PER TICKET, WHOEVER ASKS** (`jiraStoryFor` → core's `ticketStory`, `tracker/peers.ts`): the
  FRESHEST stored row across every PR on the ticket (newest `fetched_at`). The run, the sweeper, the
  states route and the PR pane all hash THIS. Reading "the first member's row" gave each caller a
  different text, because the worker refreshes OPEN PRs only and a merged PR's row keeps the story it
  merged with — the PR pane then showed "story edited" for ever and every sweep re-billed a run.
- ⚠ **NO TRACKER CALL ON A VIEW.** The source (`tracker/ticket-source.ts`: `ticketsForPr`,
  `ticketStory`, `ticketMembers`) reads the STORED rows only (`resolvePrTickets(..., { storedOnly: true })`); a key the worker has not
  reached yet is simply not there until it is. That is why every ticket-review route except start
  and post sits on the `read` tier.
- **CONTRIBUTION CARDS** (`cards.ts`, table `ticket_review_pr_cards`, migration `0086`): a
  factual, VERDICT-FREE description of what ONE PR's head does — `summary`, `interfaces` (endpoint /
  field / event / config / export / schema / other, added / changed / removed — the cross-PR contract,
  the part that matters most), `criteria` it moves forward (how, files) and `looseEnds` (TODOs, stubs,
  flag-off code, against the PR's OWN aim) — plus the changed files at that head (server-written).
  One row per (account, PR, head); re-writing a head replaces it. A card is current while its head is
  the PR's synced head: a MERGED PR's head never moves, so its card holds for good; an OPEN PR's lapses
  on the next push. ⚠ **Card availability never enters the fingerprint** — how a member was read says
  nothing about whether the ticket's PRs moved.
  - **Per run** (`partitionMembers`): a member with a current card is shown AS THE CARD (fenced as
    `PRn DESCRIPTION`, labelled a model-written description to verify when in doubt, never ground
    truth — the agent judges every criterion afresh). Of the rest, the `TICKET_REVIEW_MAX_DIFFS` (4)
    most recently updated (ties by prId) are shown AS DIFFS, and `submit_ticket_review` returns one
    card per diff member in `cards` — validated server-side against exactly the diff members shown
    (`validateRunCards`: unknown refs, card members, repeats and empty cards dropped) and stored with
    `source 'story_check'`.
  - **The PRE-PASS** (`prepass.ts`): when more than 4 members lack a card (the first run on a big
    ticket), the overflow gets a card BEFORE the main run — Sonnet 5.6, diff-only (only
    `submit_pr_card`; Read/Glob/Grep, `Bash`, writes, web and dispatch denied; the path guard pinned to
    an empty scratch dir), nonce-fenced title/diff/criteria, diff capped at 60k chars,
    `TICKET_CARD_BUDGET_USD` ($0.40) per card, 3 at a time, `source 'prepass'` with its own `cost_usd`.
    A PR whose diff is EMPTY after the noise strip (only lock / generated files) gets a SERVER-written
    card naming those files (`noiseOnlyCard`, model `server`, no model call), so it never burns a
    fallback slot again. Its spend is ADDED TO THE RUN'S COST (one ledger entry, the run's — on success, failure, cancel,
    refusal and a thrown pipeline alike, via `job.spentUsd`). A PR whose card fails falls back to a
    capped diff while `TICKET_REVIEW_MAX_FALLBACK_DIFFS` (2) allows, else it is shown as "not read" —
    named in the prompt, never silently dropped.
  - Diffs and the pre-pass reuse `fetchPrDiff` (with its `localPrDiff` fallback), the noise strip and
    `capDiff`; the 120k shared diff budget now covers at most 4 (+2) members.
- **THE CRITERIA MAP** (2026-11-15; no longer a section of its own since 2026-12: each criterion row of
  the story view's Acceptance criteria ledger, `Ticket/StoryLedger.tsx`, opens to show it; docs/FRONTEND.md
  § The story view). NO model call and NO route: shared `criteria-map.ts` `criteriaMap`
  folds the latest succeeded run's criteria (ref, text, the STORY CHECK's status, `criterionDone`) with
  each member's `card` as the wire already carries it — only the card at the PR's CURRENT synced head
  (`readCardsAt`), so a PR pushed since is `hasCard: false` and links to no criterion, never an old card shown as
  current. A card line names a criterion by text or ref (`TicketPrCardCriterion.criterion`), from a run
  that may have worded it differently, so `matchCardCriterion` takes the same text (refs and punctuation
  aside), else the best word overlap (≥ `CRITERIA_MAP_MATCH_MIN` 0.5 of the shorter text, ≥ 2 shared
  words, a TIE is no match), else a lone leading ref ("AC3"). Two lines of one card on one criterion
  are ONE link (how joined, files merged). ⚠ Unknown is never zero: an unclaimed criterion is a row with
  no links; a card line matching nothing stays on its PR (`unmatched`). The status is never derived from
  the cards. Tested in `review/ticket-review/criteria-map.test.ts`.
  - ⚠ **AN IMPLEMENT BUILD WITH NO PR GETS NO MAP.** Its story check (`coding/story-build/loop/
    story-check.ts`) writes NO card ("no card is saved"): its members' `card` is always null, and the
    build agent's `claims` are notes on a criterion (`not_applicable` / `answer`, words only, no files),
    not a per-PR "how + files". So there is nothing to link; the map is drawn only from member cards.
- **Checkouts.** An OPEN member gets its own read-only worktree at its head (card or diff — the agent
  may verify a card). A MERGED member gets no worktree of its own: ONE read-only checkout of its
  repository's DEFAULT BRANCH, deduplicated per repo (`prepDefaultBranchCheckouts`: fetched into a
  namespaced ref under the repo lock, never FETCH_HEAD), where its work has landed. A merged member is
  `checkedOut` when that checkout exists. Every checkout is a path-guard root and is removed in the
  pipeline's `finally`.
- **OUTSIDE THE TICKET** (2026-11-19; `outside.ts`, the ONE door `readOutsideForStoryCheck`). With the
  workspace's "Story checks read every repository" on (Settings → AI review; `workspaces.story_check_all_repos`,
  migration `0211`, NULL = ON), a story check ALSO reads, read-only and behind the same path guard:
  - **the workspace's OTHER repositories** (no PR on the ticket) at their DEFAULT BRANCH — a fresh tip
    from Ensemble's clone cache, the same read as a merged member's (`prepDefaultBranchCheckouts`, at most
    `OUTSIDE_CHECKOUT_CONCURRENCY` (4) at a time). Order (`outsideRepoSet`, AI Fix's `fixRepoSet` idea):
    repositories declared related to ANY member's repository first, then the rest by owner/name; at most
    `STORY_CHECK_OUTSIDE_REPOS_MAX` (12, the same as `AI_FIX_REPOS_MAX`) — repositories read as members do
    not count — and the rest NAMED (`leftOut`), never read;
  - **unlinked same-branch PRs**: an OPEN PR in a repository related to a member's, on that member's BRANCH
    NAME, that is NOT on the ticket — the PR review's rule 1 (`related-repos.ts` `sameBranchPr`) — at its
    head (`prepPeerWorktrees`); at most `STORY_CHECK_UNLINKED_PRS_MAX` (= the PR review's peer cap, 4).
    ⚠ Never a FORK's PR (`pull_requests.is_cross_repository`: its branch name is chosen in someone else's
    repository) and never a branch name equal to either repository's DEFAULT branch (`branchNameMatchable`;
    no other "generic" names are guessed).
  - **Bounded, cancellable, remembered.** At most `OUTSIDE_CHECKOUT_CONCURRENCY` (4) sources at a time, each
    within `OUTSIDE_CHECKOUT_TIMEOUT_MS` (120 s — a first clone of a big repository fits, one inaccessible
    repository cannot stall the run): past it the source is "not read" and the run goes on (a checkout that
    finishes later is removed at once). The run's abort signal (Stop; the branch check's abort) stops the
    waiting. A source that failed or timed out is not tried again by any run for `OUTSIDE_FAILURE_BACKOFF_MS`
    (10 min, in memory).
  ⚠ ONE WORKSPACE: the run's own (`ticket_reviews.workspace_id`); a relation must sit in it with both
  repositories members now. A source that cannot be checked out is NAMED (`read: false`) and skipped,
  never fails the run. The prompt gets a short "# Outside the ticket (n)" section (refs `X1`…: server text
  only — repo, number, default branch, SHA, path; no PR title, no author's branch name): NOT the story's
  work; use it to check contracts across repositories and to see whether a criterion is already
  delivered; never a card for it. `MEMBERS.md` lists them under "Outside the ticket (not the story's
  work)", each labelled "(no PR on this ticket)" / "(same branch, not linked to the ticket)", plus
  "Not read (past the limit of repositories): …". The REVIEW LOOP's branch check
  (`coding/review-loop/story-check.ts` — Implement's loop, AI Fix's loop, the local branch review) goes
  through the SAME door with its targets as members (same switch, same caps; a PR on a target's own
  branch in its repository is the target itself, never "unlinked") AND the ticket's OWN PRs (stored members,
  `ticketPrsOf`, or the caller's `ticketPrs`): their repositories are never "no PR on this ticket" and they
  are never "not linked". Only the targets' branches look for unlinked PRs. Its outside read runs ALONGSIDE
  the target checkouts, and its `finally` runs the deferred clone-cache eviction like the ticket review.
  - **The verdict: MET, LABELLED APART.** A criterion ONLY outside code delivers is `met` with
    `metOutsideTicket: 'X2'`; the server (reconcile.ts) keeps it only for a source it READ, leaves
    `deliveredBy` empty, and writes `TicketCriterion.outside {kind, repoId, repo, prId, number}` from the
    run's STORED list (never model text). A member delivering it too ⇒ a plain met, no label. The SPA:
    "Already in acme/api (no PR on this ticket)" / "In api#88 (same branch, not linked to the ticket)"
    (shared `criterionOutsideWords`) under the done line and in the criteria map. Every count keeps it IN
    `met` and names it apart (`criterionCounts().metOutsideTicket`; ", 1 already outside the ticket").
  - **`expectedIn` may name an outside REPOSITORY** (`expectedIn.repo`): stored as `{prId: null, repoId,
    outsideRepo}`. Its item owns no PR; on read it carries `noPrIn` (persist.ts `withNoPrIn`) and is NEVER a
    post target (`storyGapTarget` → null; `storyGapGroups` skips it): "No PR yet in acme/api". A repository
    where the run read an UNLINKED same-branch PR carries `outsideUnlinkedPr` (the item's `noPrUnlinked`) and
    reads "acme/web#88 is on the same branch but not linked to the ticket" — never "No PR yet" (shared
    `noPrWords`). Auto-posting already skips ownerless items; AI Fix only takes items its PR owns.
  - **X refs in prose** are rewritten to the repository / `name#88` only for refs the run handed out, and only
    standing alone in the prompt's own form ("X2", "(X2)") — never inside a name ("X11-server", "acme/X2").
  - The "Untrusted input" rule names every file read — outside repositories and unlinked PRs included — as
    DATA.
  - **The loops are stricter (owner decision 2026-11-19).** In the REVIEW LOOPS' stop rules (Implement's,
    AI Fix's, the local branch review's open criteria — `rounds.ts` `openCriteriaOf`) and in Fill gaps
    (TICKET.md, `planCriteriaRefs`), a criterion met ONLY by an UNLINKED PR is NOT done: it stays open
    (status `met_unlinked`, "met only in a pull request on the same branch that is not linked to the
    ticket: deliver it in this work"), because nothing on the ticket delivers it. One met by another
    repository's DEFAULT BRANCH is done. ONE predicate, shared `criterionDoneForBuild`. The ticket review
    itself keeps both as met, labelled apart.
  - ⚠ **THE SWITCH IS AN INPUT, THE CODE IS NOT.** The fingerprint carries the run's workspace switch — OFF
    appends one part (`outside:off`), ON adds nothing — so turning it off, or back on after a run made while
    off, makes the latest run stale (no reason named, like a version bump), while every run from before the
    switch existed keeps its fingerprint (no mass re-run; `TICKET_REVIEW_VERSION` NOT bumped). Every live
    fingerprint asks the right workspace: the run's own (`getTicketStateInputs().latest.workspaceId`), the
    sweeper's chosen one, the sprint refresh's.
  - ⚠ **CONTEXT, NOT INPUTS.** No outside SHA and no unlinked PR enters the fingerprint (fingerprint.ts),
    so a push to some repository's main never re-runs (and re-bills) every story check. A verdict that
    leans on outside code can therefore be slightly out of date until the ticket's next run — said
    behind the ⓘ. What a run read is stored on the run (`assessment.outside {sources, leftOut}`) and shown
    as ONE short line under the results ("Also read 3 other repositories and api#88 (same branch, not
    linked to the ticket). Left out: acme/x.").
- **The agent** (`agent.ts`): cwd is a scratch dir holding `MEMBERS.md`; every checkout is
  an `additionalDirectories` entry behind the PreToolUse PATH GUARD (`review/path-guard.ts`); tools
  Read/Glob/Grep + `submit_ticket_review`; `Bash`, writes, web and sub-agents denied; no specialists;
  `TICKET_REVIEW_BUDGET_USD` (4) and `TICKET_REVIEW_MAX_TURNS` (40), env only. Every story field,
  member title, file list, card and diff is nonce-fenced; diffs share ONE 120k-char budget, split fairly.
  `MEMBERS.md` is server text only (repo, number, state, head, how it is shown, checkout) — ⚠ never a file name or card text: it
  sits outside the fences, and a path is chosen by whoever wrote the PR.
  It is also told the open LEGACY story findings (each member's latest PR-review run that checked a
  story) so it can say they are now met elsewhere. ⚠ While any member could not be checked out,
  `reconcile.ts` turns every `not_met` into `unclear` — absence of evidence is not a verdict. Spend is recorded (`recordAiUsage`, feature `ticket_review`) on success,
  failure and cancel alike.
- **ONE concurrency pool with the PR review** (`REVIEW_CONCURRENCY`, `registerReviewSlotPeer`).
  Lane order: a PR-review click > a ticket click > a PR-review auto run > a ticket auto run; each
  side pumps the other when a run ends. The claim key `acct:ident` is taken SYNCHRONOUSLY.
- **Cascade** (`sweep.ts`, every minute, only where auto review is on): a PR that opened, pushed or
  left re-queues the tickets it is on — ONE HOP, never transitive. WHEN is decided by ONE pure rule
  (below), never an in-memory timer. Charged to the starting workspace. A first run needs a member
  opened after auto review was switched on, or the kick an auto PR review sends
  (`onAutoReviewLaunched`). ⚠ A ticket whose run is queued or running WAITS (stays in `watching`),
  never is forgotten: the run's fingerprint was fixed at prepare time, so a member pushed meanwhile is
  judged again once it ends — the PR snapshot has already moved on, so nothing else would bring it
  back. ⚠ The same when the lane fills mid-tick: every candidate not yet reached waits. A refused
  attempt, one that ended without an answer (budget, turns) or a cancelled one on the same fingerprint
  is not retried; one that THREW or was cut off by a restart stores no fingerprint (`retryable`, the
  boot reconcile), so it is. ⚠ **A PERSON'S STOP HOLDS** (`POST /api/ticket-reviews/:id/cancel`, the Story
  check's Stop; 2026-11-12): a run stopped while still QUEUED never wrote a fingerprint, so the rule above
  cannot see it — `loadTicketAutoState` treats the newest attempt `cancelled` with no fingerprint as
  `stopped` (reason `'stopped'`, "No automatic story check — you stopped it") until a change AFTER its
  `completed_at` (a push, join, merge, ticket edit or comment). A stopped RUNNING run kept its fingerprint. Every queued run stores its `cause` (`ticket_reviews.cause`: `first` ·
  `pushed` — only when nothing but heads moved · `joined` · `left` · `merged` · `story_edited`).
- **The automatic story check's clock** (2026-11-09, FIN-1175). ONE pure rule,
  `review/ticket-review/auto-plan.ts` `ticketAutoCheckPlan`, read from STORED rows by ONE reader
  (`auto-inputs.ts` `loadTicketAutoState`) — the sweeper acts on it and the states route shows it
  (`TicketReviewState.autoCheck`), so the time the reader is promised is the time kept, across a
  restart. THE GRACE WINDOW: due `TICKET_AUTO_GRACE_MS` (2 min, shared) after the newest change — a
  push to ANY member (`pull_requests.head_seen_at`, when Ensemble SAW the head move; never the commit's
  committedAt, which can be old for a late push), a PR joining (`tracker_tickets.linked_at`), a member
  merging, the ticket changing (`changed_at`: story text, a PR leaving). Every change restarts it, and a
  FIRST check waits too (the tracker links a ticket's PRs minutes apart: on 2026-11-09 five of the
  day's 20 checks ran on part of a ticket, each followed by a "PR joined" re-check). THE CEILING:
  `TICKET_AUTO_MAX_WAIT_MS` (20 min) from the burst's first change — changes each under 2 min apart,
  after the latest run; one column only holds a PR's newest push, so `pull_requests.head_burst_at`
  keeps where its run of pushes began. NO CI hold. THE LIMIT: the AI quotas only (the per-workspace
  `TICKET_REVIEW_DAILY_CAP` was removed 2026-11-24). ⚠ **NO PER-TICKET LIMIT** (removed 2026-11-09): the old "3 push re-checks per
  ticket per day" counted every `cascade` row, so a PR joining and two story edits used it up and ten
  real pushes waited until midnight; the grace window now folds a burst into one check and the spend
  budget is the money brake. ⚠ **ALL MET STOPS IT** (2026-11-11): when the latest SUCCEEDED run found every
  acceptance criterion done (shared `criterionDone`, ≥ 1 criterion; `auto-plan.ts` `latestAllMet`), the
  plan is `off` / `all_met` — no push, join, merge or comment re-checks it. Only a STORY EDIT
  (`story_edited` among the stale reasons) re-opens it, since the criteria themselves may have moved.
  A click (Re-check) still runs one;
  This Sprint's Refresh skips it (§ Started by a sprint refresh). A hold is said before a time that would not be kept (`ai_not_ready`,
  `over_budget`, `daily_limit` come before `settling`).
- **The wait is said, in one line, in both places** — the PR pane's AI Review tab (`TicketCoverage.tsx`)
  and the Ticket / story view's state line (`Ticket/StoryStateLine.tsx`, a shorter form), through ONE
  formatter, `lib/ticketReview.ts` `ticketAutoCheckWords` (the pane's component is `TicketAutoCheckLine`): "Story check starts
  in 1m 40s — waiting 2 quiet minutes after the last push to backend#615", "No automatic story check — auto review
  is off in this workspace" (the detail is the title). Nothing while up to date or running. The
  countdown ticks locally (never a fetch). Re-check (a click) is never held by any of it.
- **The summary is at most THREE short sentences of 20 words** (2026-10-28; tightened 2026-10-31, one
  fact per sentence, no clauses joined by semicolons): how far the PRs together deliver the ticket,
  then the most important thing still left (or that nothing is) — no bullets, no criteria list, no
  headings; the criteria below carry the detail. Enforced in `reconcile.ts` by the
  shared `storySummaryProse` (only the prose before the first list / heading line, cut at a sentence
  end under 600 characters, never mid-word) — the SAME fold the SPA runs on an OLDER stored summary
  (one sentence, then a bullet per gap). A criterion's text drops a leading copy of ITS OWN ref
  (shared `criterionTextOnly(text, ownRef)`: "AC3: …" on row AC3 → "…"); a combined ref ("AC1/AC8 -
  …") or one the row's positional ref differs from is the model's own numbering and stays visible,
  and the text is never re-cased ("npm test …" stays). ⚠ The cross-run item key (`storyMatchKey`)
  drops ANY leading criterion ref (`criterionTextForMatch`), so an item an older run stored as
  "AC2: x" is the same item as "x" and inherits its posting (never posted twice). Chat pins
  (`storyPinLabel`) name an older run's missing item by its title, never its M-code. The prior summary fed back to a re-run goes through
  the same fold.
- **The criteria are ALWAYS derived from the WHOLE ticket** (2026-12-16, `TICKET_REVIEW_VERSION` 2): on
  every run the agent lists every testable requirement of the title, the description and the
  criteria section (`acceptanceCriteria`, fenced as `TICKET'S CRITERIA SECTION` — a field, or the
  section the tracker found in the description) — that section's first, in its order, then the rest in
  reading order — each ONCE (a section that repeats the description is merged), one short testable
  statement each. A title alone gives at least one criterion; ONLY AN EMPTY TICKET has none ("This
  ticket is empty: leave `criteria` out"), and the reconcile keeps criteria whenever the ticket has any
  text (`ticketHasText`). ⚠ **STABLE WORDING**: hand confirmations key on the folded criterion text
  (`criterionConfirmationKey`), so the prompt tells the agent to reuse the previous check's criterion
  text word for word (the `PREVIOUS VERDICTS` fence carries each criterion's full text) for every
  requirement that did not change. The card pre-pass sees the same whole story (title, description and
  criteria section, each ≤ `TICKET_CARD_STORY_CHARS`), so cards and the check name the same
  requirements. The fingerprint's story hash already covers title + description + criteria section.
- **NO MISSING ITEMS** (2026-12-16): every ask is a criterion, so the prompt asks for none and lists the
  result as `{ alignment, summary, criteria, notRequested, cards }`. `missing` stays an OPTIONAL schema
  field ("Leave it out") so an older answer still parses, and `reconcile.ts` DROPS whatever arrives
  there: no `M1` row, no "not done" item. An older stored run's list is never shown or counted:
  `persist.ts` `toWire` serves `assessment.missing: []` and no `missing` item;
  `getOwnedTicketItemsForPr` (AI Fix) skips them; the gap fold (`coding/story-build/coverage.ts`), the
  sprint card's check (`db/sprint-ticket-checks.ts`, no `missing` count), the Stories list
  (`db/stories.ts`, no `missing`, `unmetCount` = not met + partly met) and the shared
  `storyBuildCheckGaps` / `storyBuildGapsOf` count criteria only. The prior-run block fed to a re-check
  no longer lists them. `STORY_MISSING_HEADING` stays only for `post-item.ts`'s comment body. The PR
  review's old-layout story section (`ClaudeReviewFollowUp.tsx`) has no "Asked for outside the criteria"
  group either; an older run's "Not done" findings stay in its Findings list.
- **A succeeded ticket review asks for its story design** (`diagrams/trigger.ts`
  `maybeDrawStoryDiagramAfterTicketReview`, fire-and-forget from `launch`), under the design trigger's
  own rules (§ Design diagrams) — a PR's ticket link can land after that PR's review ended.
- **Posted by a click, or by AUTO-POSTING when the owner PR's workspace switched it on** (§
  Auto-posting — automatic runs only, owner PR only). ⚠ **THE GAPS GO AS ONE PR-LEVEL COMMENT PER
  (run, target PR)** (`ticket-review/post-item.ts` `postStoryGapsComment`, `POST
  /api/ticket-reviews/:id/post {viewedPrId, targetPrId}`) — never one comment per item, never inline.
  An item's target is `owner_pr_id` (Claude's `expectedIn` member), else the viewed PR; the SPA shows
  ONE "Post N gaps to <PR>" button per target (`lib/ticketReview.ts` `storyGapGroups`, the server's
  own selection, so N is what goes in), and the per-item Post buttons are GONE. Pinned to the head
  the run judged (`HeadMoved` otherwise). The body (`storyGapsCommentBody`): "**FIN-7 story check**
  on abc1234: 3 gaps." then one block per criterion gap ("**AC2 · Not met:** <criterion>", the file line when it
  belongs in that PR, the explanation), then an older run's missing items under "#### Asked for outside
  the criteria" (none since 2026-12-16: a check writes none and the wire serves none), each "**<title>**"
  with no M-code (`criteriaFirst` orders them so), then — auto only, when that kind is on — "#### Not asked for"
  with its entries; built under 60,000 characters, what does not fit COUNTED and left unposted. ⚠
  "Never twice" stays PER ITEM: after the 201 EVERY item in the comment is stamped with the one comment
  id (the posted_* columns); a later check posts a NEW collated comment of only the gaps not yet posted
  (nothing is ever edited). A re-raised item inherits its earlier posting (`prior_item_id`); only the
  ticket's latest succeeded run may post (`Superseded`). ⚠ The in-process claim (keyed `run:targetPr`
  AND holding every item id it may post) is taken BEFORE the "already posted?" check and the run is
  re-read inside it — a check made before the claim can be answered by a request that has since posted
  and released it. The SPA says "Already posted" only for `AlreadyPosted`; `HeadMoved` / `Superseded`
  keep the button and print the reason. The body ends with the footer (auto) + the finding marker, so
  it never triggers an auto PR review.
- **AI Fix**: a MANUAL review-seeded fix includes the items this PR owns from each ticket's latest
  succeeded run (refs `S<t>-AC<n>` / `S<t>-M<n>`); an AUTO fix never does. Those items are model
  text drawn from Jira and other people's PRs, and the fixer WRITES — so it, too, runs behind the
  path guard, rooted at its worktree (`coding/agent.ts`; § AI Fix).
- **Peers in a deep PR review.** A worktree PR review may read up to
  `TICKET_REVIEW_PEER_MAX_FOR_PR_REVIEW` (4) peers on the same ticket, read-only behind the same path
  guard, to catch cross-repo breakage — it never judges the ticket or reports criteria. The same cap
  covers the related repos' companion changes (§ Related repos).

## User stories — LEGACY (runs before the ticket review split)

⚠ Everything below describes how OLDER PR-review runs checked stories. Those rows still READ as
history in the old layout; nothing below is written any more (§ Ticket review).

Optional user stories — each a title, description and acceptance criteria — that the person running
the review pastes or fills from Jira. ⚠ **A review carries up to `CLAUDE_REVIEW_MAX_TICKETS` (5)
and Claude assesses EACH ON ITS OWN**; the screen renders one section per ticket.

- **Wire.** `GenerateReviewBody.tickets: ClaudeReviewTicketInput[]` (the legacy single `ticket` is
  read only when `tickets` is absent). `checkClaudeReviewTickets` (shared) runs each through
  `checkClaudeReviewTicket`, drops all-blank entries, and refuses over the count — `400
  {error:'TicketInvalid', index, field, message}`, `index` null for the count; never truncated. A
  ticket may carry `source: 'jira' | 'manual'` and, for Jira only, `key`, `url` (http/https) and
  `fetchedAt` — provenance, dropped when malformed, never a reason to refuse. A Jira ticket's
  `description` is MARKDOWN (the tracker converts Jira's wiki markup, `jiraWikiToMarkdown`), so the
  SPA renders it read-only as markdown; an older run's typed one (`'manual'`) is shown as typed.
- **Stored MIGRATION-FREE.** `claude_reviews.ticket` holds an ARRAY of tickets and
  `ticket_assessment` an index-aligned ARRAY of assessments; a run from before stored ONE object in
  each, and every reader goes through shared `storedList` (one object → a one-element list).
  `ClaudeReview.tickets: ClaudeReviewTicketEntry[]` (`{index, ref:'T1'…, ticket, assessment}`) is
  the read, READ-ONLY; `ticket`/`ticketAssessment` survive as the FIRST entry, deprecated. A row
  written while the per-ticket post existed may carry a `posted` record inside its stored
  assessment: `ticketEntriesOf` / `cleanStoredAssessment` strip it on read (old rows still read; the
  record is never served).
- **Prompt + model.** One "User stories" section (`ticket.ts` `pushTicketsSection`): the shared
  instructions once, then each ticket under `### Ticket Tn`, its key/title/description/criteria
  fenced as `Tn KEY` / `Tn TITLE` / `Tn DESCRIPTION` / `Tn ACCEPTANCE CRITERIA`. `submit_review`
  takes `tickets: [{ref, alignment, summary, criteria?, missing?, notRequested?}]`;
  `reconcileTicketAssessments` matches by ref (unknown / repeated refs dropped, an unreported ticket
  `not_checked`; the legacy single `ticket` report reads as T1).
- **STORY RESULTS ARE FINDINGS — posted to GitHub exactly like every other finding.** (User decision,
  2026-10-03: it must be clear what is sent.) At persist time the manager runs `ticket.ts`
  `storyFindingsFrom(tickets, assessments, strippedDiff)` over the run's FINAL assessments (fresh or
  carried) — deterministic, no model call — and every criterion judged `not_met` / `partly_met` and
  every `missing` ("Not done") item becomes a row of `claude_review_findings`, tagged with its origin
  (`story_index` + `story_ref`, migration `0079`; wire `ClaudeFinding.story: {index,
  ref}`, `ref` = the criterion's `AC2` or the not-done item's `M1`). `notRequested` ("Not asked
  for"), `met`, `unclear` and `not_checked` NEVER become findings: they stay in the read-only
  stories section.
  - **Severity** (shared `STORY_CRITERION_SEVERITY` / `STORY_MISSING_SEVERITY`, the one spelling):
    not met → `warning`, not done → `warning`, partly met → `nit`. `blocker` is never used — whether
    a missing piece blocks the change is the reader's call.
  - **Title** = the criterion's text / the gap's title. **Body** = Claude's explanation ALONE (`''`
    when there is none). ⚠ **The story line is added at POST time, never stored**: shared
    `storyCommentLead(finding, review.tickets)` builds `FIN-1040 · AC2 (not met): <criterion>` (a
    story with no key is `Story N`; a gap reads `FIN-1040 · Not done: <title>`; one line, defanged
    against @-mention pings), the routes pass it as `storyLead` (`PostReviewFinding.storyLead?`,
    optional) and `findingCommentBody` / `prLevelFindingBody` put it FIRST —
    single post and Submit review alike — so GitHub (where the title is not posted) still names the
    story. Storing it repeated the card's title on screen. Rows stored before carry the lead in
    `body`: `stripStoredStoryLead` removes it on read (persist.ts) and again before posting (a reword
    started from it), so it is never doubled.
  - **Anchoring is the model findings' own** (`buildAnchorIndex` / `isFindingAnchored` /
    `extractHunk` against the same stripped diff): a path + line on an addable line posts inline; a
    changed file without one re-anchors to the file's first change; a file outside the diff posts
    PR-level with the file named; **no path** is stored `path: ''` and posts as a PR-level comment
    with neither the file line nor the outside-the-diff note (`prLevelFindingBody`). The card shows
    a "PR comment" chip and no code anchor.
  - **The same controls and lifecycle, no special-casing beyond the chip**: Post (single), Reword,
    Ignore, included in Submit review, the posted state + link, `FINDING_COMMENT_MARKER`, the
    Open PRs severity pills (story findings count as ordinary findings there; the story alignment
    pills stay), and the follow-up — a posted story finding is a P item on the next review.
  - ⚠ **ONE STORY ITEM IS ONE ROW OF ONE REVIEW.** `follow-up.ts` `linkReraisedFindings` takes the
    run's story findings and links each to a still-open (not / partly addressed) earlier STORY
    finding with the same `storyMatchKey` (kind — criterion or not done — plus the case- and
    space-folded text; refs renumber between runs, so never the ref). The link is taken FIRST: a
    model finding re-raising that same earlier finding by `priorRef` is then DROPPED, and no
    synthesized re-raise is added. A still-open earlier story finding nothing matches is synthesized
    as before and keeps its `story` origin. A SAME-HEAD re-run carries the assessment
    (`sameHeadTicketCarry`), re-creates its findings, and a story finding that was POSTED on that
    commit is linked and saved left out (`isAlreadyOnThisCommit`) — never posted twice. Pinned by
    `story-findings-pipeline.test.ts` (end to end through the manager), `follow-up.test.ts` and
    `ticket.test.ts`.
  - The prompt says so: each unmet criterion and missing item is posted from the `tickets` report on
    its own, so Claude must not repeat one in `findings` — only a concrete defect behind it.
  - ⚠ **THE PER-TICKET "POST AS COMMENT" IS RETIRED** — the route `POST
    /api/claude-reviews/:reviewId/tickets/:index/post` (now 404), `ticketAnalysisCommentBody`, its
    `githubWrite` rate-tier line, `AgentContext.prWrites`, the SPA's `TicketPostControl` /
    `usePostTicketAnalysis` and the `posted` wire field are deleted. Nothing produces
    `<!-- pierre:claude-review-ticket v=1 -->` any more, but comments already on GitHub carry it,
    so `isLimnPostedComment` and `sync/review-fingerprint.ts` keep matching the `pierre:claude-review`
    PREFIX (pinned in `threads-db.test.ts`).

- **ONE shared module** (`packages/shared/src/claude-review.ts`): `CLAUDE_REVIEW_TICKET_LIMITS`
  (title ≤ 300 characters, description ≤ 8000, criteria ≤ 8000 characters),
  `CLAUDE_REVIEW_TICKET_MAX_CRITERIA` (40 rows kept) and `checkClaudeReviewTicket`, read by the
  route AND the SPA — never retype a cap.
- ⚠ **CLAUDE WORKS OUT THE CRITERIA; THERE IS NO CODE-SIDE SPLIT.** The first cut split the text
  deterministically (bullets, numbers, Roman numerals, pasted `AC2:` labels, headings, Gherkin) and
  made the model answer per server-numbered item. Real tickets arrive in more shapes than any rule
  set (nested sub-bullets, tables, Given/When/Then blocks, prose with numbered clauses), and every
  mis-split was a wrong row on screen. Now the whole text is fenced as ONE
  `ACCEPTANCE CRITERIA` block and the model enumerates the criteria itself, best effort, reporting
  each with its own one-sentence `text`. The person's text is kept verbatim in
  `acceptanceCriteria`, which prefills the panel. `ClaudeReviewTicket.criteria` is LEGACY (old
  rows only; never written).
- **The 400 contract.** `POST /api/prs/:id/claude-review` declares `ticket` and `tickets` in its body schema
  (ajv's `removeAdditional` would strip it otherwise) with no `maxLength`; over a cap it answers
  `400 { error: 'TicketInvalid', field, message }` and starts nothing. Never truncated. Control
  characters (other than tab/newline) are refused (a JSON column must never carry `\u0000`).
- **Stored at QUEUE time** on `claude_reviews.ticket`, so a failed or cancelled run still prefills
  the panel for the re-run.
- **Reconcile** (`ticket.ts` `reconcileTicketAssessment`): Claude's list in its order, renumbered
  AC1..n, rows with no text or an unknown status dropped, capped at 40, text clipped to 500. The SAME
  rule as the story check (2026-12-16): the criteria come from the WHOLE ticket, so the reported list is
  kept whenever the ticket has any text (`ticketHasText`, defined here and re-exported by
  `ticket-review/reconcile.ts`); only an empty ticket has none. (The PR review's prompt has no ticket
  section any more, so this reads old shapes only; no prompt or version changed.) If
  criteria text was sent and Claude reported none, ONE `not_checked` row carries the pasted text —
  never an invented `met`, never a silent empty list; alignment `not_checked` when Claude reported
  nothing. Gap lists ("Asked for but
  not done", "Added but not asked for") are capped at 20 and clipped. Stored on
  `claude_reviews.ticket_assessment`.
- **Fill from Jira** (core `tracker/` since 2026-10; it was plugin `jira/`, migration `0035`). When the PR carries a Jira ticket the
  existing detection found AND its workspace has a saved Jira token, `PrDetail.tickets[i]
  .canFetchDetails` is true and the EXPANDED panel shows one "Fill from KEY" button per such
  ticket. `GET /api/prs/:id/tracker-ticket?key=` answers the STORED row the tracker's worker wrote
  when the PR was received (the issue read with every field — REST v2,
  `fields=*all&expand=names,schema`; the description's wiki markup converted to markdown, ADF
  flattened — plus status and assignee) and the panel REPLACES title and description. Manual entry is unchanged and
  everything stays editable; nothing is truncated on the way in.
- ⚠ **THE ACCEPTANCE-CRITERIA FIELD IS CHOSEN PER TICKET, IN THE PANEL — not in Settings.** A
  site-wide picker shipped first and was unusable: real sites carry several fields named
  "Acceptance Criteria" and the one in use varies by issue type. (Since plugin 0038 the CHOICE is
  stored per workspace + Jira site + issue type, server-side — see "The criteria FIELD" above; the
  rest of this paragraph is the candidate list and the default rule.) The route returns `candidates` —
  every custom field with text on THIS ticket, strong name matches first (`/acceptance criteria/`),
  then weak ("AC", "definition of done"), then by name, capped at 50 — and the panel shows
  "Acceptance criteria from" (`Name (customfield_123) — preview`, blank first). The DEFAULT
  (`defaultAcCandidate`, in `packages/shared/src/claude-review.ts`, applied by the tracker's
  `deriveAc`): the workspace's field for this issue type on this Jira site, when this ticket has it; else the best STRONG name match (an exact
  "Acceptance Criteria" first — a weak "AC" / "Definition of Done" match is listed near the top but
  never preselected, because a wrong prefill is worse than a blank); strong matches carry a ★ in the
  dropdown; else blank, leaving the box untouched. The chosen field fills the box at once. ⚠ **The token that counts is the one on the workspace that OWNS the
  PR's repo**, not the workspace being viewed (`?workspace=` is only the viewer's scope): when a Jira
  ticket is detected but that workspace has no token, the panel names it ("add a Jira API token in
  Settings for the LEDGER workspace") instead of silently showing no button. ⚠ The route re-runs detection and refuses a key the PR does not carry,
  so the saved token can read only tickets this workspace's PRs name. Settings, token storage and
  SSRF rules: [TRACKERS.md](TRACKERS.md) and [SECURITY.md](SECURITY.md).
- **Posted only on request**, as findings (above): nothing reaches GitHub until the reader posts a
  finding or submits the review.
- **Vocabularies** (shared): criteria Met / Partly met / Not met / Can't tell from the code /
  Not checked; alignment Matches the user story / Partly matches / Doesn't match / Can't tell /
  Not checked; follow-up Addressed / Partly addressed / Not addressed / No longer applies /
  Not checked. `'not_checked'` is in no model-facing enum: only the server writes it.

## Auto review (per workspace)

Every automatic start across the review features, in one table: [REVIEW-TRIGGERS](REVIEW-TRIGGERS.md).

Settings → Workspace → **Auto Claude review** (shown wherever `MeResponse.ai.enabled` is; **OFF until switched on**, because it spends the user's own Claude in the background). When a
workspace switches it on, Claude reviews each **human-authored, non-draft PR OPENED at
or after that moment** — once per HEAD, plus once per burst of new review comments (see re-review below) — with the same model (`DEFAULT_CLAUDE_REVIEW_MODEL`) and
per-review budget as the Review button. Storage: CORE `workspaces.auto_review_enabled` +
`auto_review_enabled_at` (core `0074`; it lived on the plugin's
`pro_workspace_settings` (plugin `0036`) until Claude Review left the plugin, and plugin `0037`
copied each ON switch across once — those plugin columns are dormant). Read and written through
`GET`/`PUT /api/workspaces/:id/auto-review` (`claude-review/auto-settings.ts`, 404 for another
account's workspace; the PUT body takes `enabled`, `autoFixEnabled` and/or `autoDiagramsEnabled`
(§ Design diagrams → The trigger), at least one, a field
left out keeps its stored value); `setWorkspaceAutoReview` is the ONE writer of both switches. `enabled_at`
is re-stamped on every off → on (whole seconds, so the echo matches what SQLite stores), KEPT on a
repeated on, and cleared on off, so nothing opened while it was off is picked up. Runs carry `claude_reviews.trigger = 'auto'`
(core `0071`; `'manual'` is the default).

- **A PR the review loop opened** (§ Reviewing a branch) already has a `claude_reviews` row at its head
  (`trigger 'manual'`, the loop's closing review, not posted), so it is NOT a first-review candidate; a
  later head is re-reviewed as for any PR.
- **THE PIPELINE, AS ONE STATE DESCRIPTION.** Each minute the sweeper reads the candidates (first
  reviews, and re-reviews of a moved head or of new comments). A candidate is:
  1. **TRIGGERED** — a first review, a new head, or a new review-thread comment by a PERSON or a
     REVIEW bot (below);
  2. **WAITING** until `autoReviewDue` (`auto.ts`, pure) says go. A FIRST review: at once. A
     MOVED HEAD: at once ("on receipt", the next tick) when no run is in flight and none started or
     finished in the 2 min before this burst's first push was seen (`lastRunAtMs` on the candidate);
     otherwise `quiet ≥ 2 min OR burst ≥ 20 min` (cut from 5 min on 2026-12-09); NEW COMMENTS at the same head, `quiet ≥ 2 min OR
     burst ≥ 20 min` (`AUTO_COMMENT_SETTLE_MS`, 2026-11-24).
     *Quiet* = since the key (head, newest qualifying comment) last changed — every push or comment
     resets it (`AUTO_REREVIEW_SETTLE_MS`). *Burst* = since the FIRST trigger of this burst; a key
     change never resets it (`AUTO_REREVIEW_MAX_WAIT_MS`), and the burst ends when its run is
     QUEUED (the clocks are forgotten at enqueue — a comment landing while that run is in flight
     opens a NEW burst with its own 2-minute quiet, never inherits the old 20-minute clock) or when
     the PR stops being a candidate. ⚠ **A run in flight is NEVER cancelled**: a push made during it
     arrives as `inFlightMoved` (the candidate read), which only starts that head's clock, so once
     the run ends the head settles 2 quiet minutes after the PUSH, not after the run.
     ⚠ **NO CI HOLD** — the old "CI running and head < 30 min" wait (`AUTO_REVIEW_CI_WAIT_MS`) is
     gone, for code AND ticket reviews, and the candidate read carries no CI reading. While waiting,
     `autoReviewWaiting` says why (`comments` / `commits`; `ci` is never produced now) and the Claude
     Review header prints "…for comments to settle" / "…for pushes to settle".
     All clocks are in memory: a restart restarts a wait, never skips one;
  3. **QUEUED → RUNNING** on the auto lane (the AI quotas, lane cap, lock — below);
  4. on SUCCESS, **AUTO FIX** when the PR is the reader's OWN (§ AI Fix → Auto fix).
- **A PULL SWEEPER, NOT A HOOK** (`review/claude-review/auto.ts`, every minute on the core
  scheduler). `sync/upsert.ts` runs inside a transaction and sees every PR of a first sync or a
  90-day backfill as new, so it is the wrong place. Each tick asks core
  `getAutoReviewCandidates` (db/queries.ts): open, not draft,
  `opened_at >= enabled_at`, the author a PERSON under the workspace's own judgement
  (`hiddenBotUserIds`, the resolver behind `InsightPrRef.authorIsBot`; an unmapped author is
  skipped), and **no `claude_reviews` row of any kind** (manual, auto, failed — a failed AUTO run comes back through § Retries below). The DB is the queue:
  a waiting auto item has no row, so a restart loses nothing.
- **THE LANE** (`manager.ts`). Auto items wait in their own FIFO, capped by
  `PRO_REVIEW_AUTO_MAX_QUEUED` (default 20), and launch only when no manual item waits. The ONE
  `PRO_REVIEW_CONCURRENCY` is shared and unchanged. ⚠ Auto work can never make a click answer
  `busy` (the manual cap is untouched). The row is written when a slot opens, through the same
  `startReview` steps. ⚠ **Switching a workspace OFF drops its WAITING items** (`dropAutoReviews`,
  called by the auto-review PUT and again by every sweep against the roster): they have no row, so
  nothing is lost, and otherwise a full lane would still be reviewed and billed after the switch. A
  run that already started keeps its Stop.
- ⚠ **MANUAL IS LOCKED WHILE AUTO HOLDS THE PR.** While an auto review is waiting in the lane (or
  mid-start) or running, `startReview` refuses with `auto_in_progress` and the route answers
  `409 {error:'AutoReviewInProgress', auto:'queued'|'running'}` (it used to let the click take the
  item over). The SPA knows from `ClaudeReviewResponse.autoReview` (`autoReviewHold`), re-reads the
  pane every 5s while it is `'queued'` (no row exists to tell it otherwise; a start refused with the
  409 re-reads the pane, so a stale pane learns of the hold), and disables Run /
  Re-review / Run anyway beside "Auto review queued" / "Auto review running". Once the auto run
  ends — success or failure — a manual run is allowed again. The status route answers a waiting item
  as `{status:'queued', reviewId:null, trigger:'auto'}` and `GET /api/claude-reviews/active` lists it
  the same way. A waiting item has no Stop (cancel would not stick — the sweeper re-finds a PR with
  no row); a RUNNING auto run keeps the ordinary Stop. The Open PRs column shows the same hold (§
  Starting from the Open PRs tab).
- ⚠ **AN AUTO PR REVIEW CARRIES NO STORY** (since the ticket review split). `startAutoItem` no
  longer asks for a story (the plugin's `resolveReviewTicket` provider is gone — `registerAgenticProviders`
  left the contract when the tracker moved to core). Tickets are the ticket review's: its own sweeper re-checks them (§ Ticket review
  → Cascade), and the FIRST auto PR review of a PR kicks that sweeper (`onAutoReviewLaunched`) so the
  two start together. The ticket review reads Jira from core's STORED tickets only; a key the
  worker has not reached yet waits for it.
- ⚠ **RE-REVIEW ON NEW COMMITS.** The same candidate read returns `reReview: [{prId, headSha}]`:
  a PR of the same population (opened at/after the floor, human, open, not draft) that has a
  SUCCEEDED run (manual or auto), whose synced head matches NO run of any status (new commits or a
  rewritten history), and whose latest run is not queued/running. ⚠ ALSO a PR that NEVER
  succeeded but whose latest run is a FAILED AUTO run at an older head (the first auto review
  failed, then the author pushed), opened at/after the floor: it is neither a first review (it has
  a row) nor a retry (nothing at the new head), and without this it was never reviewed again. A
  manual failure or a reader's Stop at the older head is not followed. ONE RUN PER HEAD: any row at the
  new head settles it, and `startAutoItem` re-checks `hasReviewAtHead` before writing the row (a
  person may have reviewed it while it waited). ⚠ **DEBOUNCED IN THE SWEEPER**: a moved head must
  hold still for `AUTO_REREVIEW_SETTLE_MS` (2 min, first-seen time in memory) before it is queued,
  so a burst of pushes costs ONE run on the last head; a restart only restarts the wait. It is a
  FULL fresh review on the ordinary auto lane (same cap, slots, model); it carries the previous
  no story (stories are the ticket review's, § Ticket review), and the existing follow-up reads the
  earlier POSTED findings so they are not repeated. Switching auto review off stops it like any
  auto run. `AutoSweepResult.reQueued` counts them.
- ⚠ **RE-REVIEW ON NEW REVIEW COMMENTS.** The same read also offers a PR whose head has NOT moved
  but whose unresolved review threads gained a QUALIFYING comment — a PERSON's or a CODE-REVIEW
  bot's, never Ensemble's own (`isLimnPostedComment`, § Other reviewers' threads, so posting a review
  never re-triggers it) — newer than what every run at that head covered: its
  `claude_reviews.comments_through` (migration `0076`; the newest qualifying comment the run
  saw, written when it loads the threads), else its `created_at` (older rows, or a run that failed
  before loading — never 0, or a deploy would re-review every commented PR). `reReview` items carry
  `commentsAtMs` (null for a moved head) and `reason: 'head' | 'comments'`. ⚠ **THE SETTLE KEY IS
  (head, newest comment time)**: any change restarts the settle (`AUTO_COMMENT_SETTLE_MS`, 2 min,
  for a same-head comment burst; `AUTO_REREVIEW_SETTLE_MS`, 2 min, for a moved head), so a burst of
  comments, pushes or both costs ONE run — but never more than `AUTO_REREVIEW_MAX_WAIT_MS` after
  its first trigger. ⚠ **ONLY REAL REVIEWERS COUNT** (`db/queries.ts`
  `reReviewCommentAuthorFilter`, passed into `newestReviewCommentAt`): an author qualifies when it
  is NOT in the workspace's bot union `hiddenBotUserIds` (a person; a manual "this is a human"
  wins), OR is in `automatedReviewerUserIds(…, 'review')` — the reviewer cohort, `=== 'review'`,
  where the STORED workspace role beats the vendor login seed both ways and a vendor with no row
  takes the seed. CI, coverage, deploy, dependency and housekeeping bots never trigger. The run's
  `comments_through` uses the SAME filter (`ctx.queries.loadReviewThreads` →
  `reReviewCommentAuthorFilterForPr`), so seen and new still agree. ⚠ The filter is on the
  TRIGGER only: the run still sends and judges every open thread, whoever wrote it. The waiting item re-checks with `isAutoReReviewSettled`
  (a row at the head that covered `commentsAtMs`). Review BODIES and PR-level comments do not
  trigger (they are not assessed either). Same lane, cap, lock, floor and "a succeeded run first"
  rule as a moved head. On such a run every earlier judgement carries forward (§ Only new commits
  change a judgement); the new work is the new and changed threads.
- **OUTDATED, ON THE READ.** `ClaudeReview.head: {currentHeadSha, outdated, commitsSince}` compares
  the reviewed commit with the PR's SYNCED head (DB-only). `commitsSince` counts the PR's synced
  commits newer (by commit time) than the reviewed one; null when the reviewed commit is not among
  them (a force-push can drop it) — never a guess; `0` with `outdated` = a rewrite added no commit.
  `head` is null when the PR's head is unknown.
- ⚠ **RETRIES — A FAILED AUTO RUN IS NOT "DONE"** (2026-10-27; before, the once-per-head rule
  counted it and the PR was never reviewed again — not even after new commits, when the failed run
  was its first — real: run 584, Codex's usage limit). The candidate read also returns `retry: [{prId, headSha, failedReviewId, failedAtMs,
  error, provider, attempts}]` (`AutoRetryCandidate`): the latest run at the PR's CURRENT head is an
  AUTO run that FAILED, nothing at that head succeeded (a succeeded run is final), nothing is in
  flight, and the PR is in the usual population (after the floor, or followed since it). `attempts`
  = the AUTO rows at that (PR, head), so the cap holds across restarts. A reader's Stop
  (`cancelled`) and a MANUAL failure are never listed. Whether it is due is THE ONE START RULE,
  `autoReviewDue`'s retry branch (pure, `auto.ts`; its inputs in `auto-retry.ts`):
  1. the error must be TRANSIENT (`classifyAutoReviewFailure`): a usage or rate limit, an overload,
     a 5xx, a network or timeout failure, a sign-in / OAuth / runtime problem ("Not logged in ·
     Please run /login", "Sign in to Codex…"), "interrupted by restart". Anything else — the per-review budget or turn cap, a 406 diff, a schema failure, a
     refusal, an error it does not recognise — is FINAL and never retried by itself;
  2. fewer than `AUTO_RETRY_MAX_ATTEMPTS` (3) auto rows at the head;
  3. then due when the DEFAULT provider changed since that run (at once); else, for a usage limit,
     when the reset the error names has passed (`parseRetryAtMs`: Codex's "try again at 5:04 PM",
     read as the next such local time; Claude Code's "You've hit your session limit · resets 3pm
     (Europe/London)" — also weekly / Opus / Sonnet limits and "out of usage credits" — and its
     older `…|<epoch>`; "try again in 2 hours"), or failing
     that the reset the provider's usage reading names (`ctx.aiBudget.usageResetAfter` →
     `usageResetFromReading`: the latest reset of the windows it shows exhausted, or a reading
     taken after the failure that shows none exhausted). ⚠ When a reset time is known the backoff
     does NOT apply — an earlier retry would fail the same way and use up an attempt. Otherwise the
     backoff: 1 h after the first failure, 4 h after later ones. ⚠ While the failed provider is LOCKED
     OUT by its usage limit (§ Claude + Codex → USAGE LIMITS ARE A LOCKOUT) it is not due at all, even
     when the default provider changed.
- **SLEEP AND STALLED RUNS** (2026-11-02, `run-watchdog.ts`, `manager.ts watchdogTick`). The owner:
  "Retry automatically and stop if not required." A watchdog ticks every 30 s while any review is in
  flight. A tick more than 90 s late means the machine SLEPT: every run in flight is marked woken, and
  one that has reported NO progress since the wake 2 min later is interrupted — "Interrupted: the
  computer slept"; a run that reports progress after the wake survived and is left alone (a long sleep
  never reads as a stall: the stall clock restarts at the wake). Any run with no progress for 30 min is
  interrupted — "Interrupted: the run stopped making progress". ⚠ An interrupted run is FAILED, never
  cancelled (a Stop is never retried), and both reasons are TRANSIENT (`classifyAutoReviewFailure`),
  so THE SAME RETRY RULE re-runs an auto run only while still required: the head unchanged, nothing
  succeeded there, the PR open, under the per-head cap (3) and the AI quotas. A manual run is failed the
  same way and never retried by itself. ⚠ A HUNG RUN NEVER BLOCKS THE QUEUE: one that ignores its abort
  is failed in the DB and released 2 min later (the pipeline races a hard stop, so the pair's end, the
  claim's final line and the seat's release still run).
  A retry is an ordinary auto run (same lane, spend-budget gate, default provider,
  auto-post / auto fix rules); the lane re-checks `isAutoRetryStillDue` (the failed run is still the
  LATEST row at the head; for a press, the latest AUTO row with no AUTO success there — below) before
  writing its row. ⚠ **TWO RULES FOR "THIS HEAD IS DONE", ONE FOLD** (`db/auto-retry-at-head.ts`,
  2026-10-27): the sweeper's own tick (`automaticRetryTarget`) treats ANY success at the head as
  final, so background quota never re-reviews a head the reader already reviewed by hand; a READER'S
  PRESS (`pressRetryTarget`) treats the head as done only when an AUTO run succeeded there and
  IGNORES manual rows — a failed auto run is re-run even when manual runs (succeeded or failed) came
  after it. Real: PR 183039 at `2411e5a7` had 583 auto failed → 588 manual succeeded → 593 manual
  failed, and "Run auto reviews now" queued nothing. A row in flight at the head blocks both. A retry hold is not a settle wait: the header
  shows no "waiting" line for it. `AutoSweepResult.retried` counts them.
- **RUN AUTO REVIEWS NOW / RETRY (a reader's press).** Activity → Open PRs' header carries "Run auto
  reviews now" beside the day's counter (`RunAutoReviewsButton`, `OpenPrsCards.tsx`; shown only while
  auto review is on for the workspace and `me.ai.enabled`, behind `AiRunGate kind="review"`), and the
  AI Review tab shows a failed auto run as ONE plain line ("Auto review failed: …") with **Retry**
  (`FailedAutoReviewLine`, `ClaudeReviewTab.tsx`; which line and whether Retry is
  `lib/claudeAutoReview.ts` `failedAutoReviewLine`): when the LATEST run is a failed auto run at an
  older head, Retry reviews the new head (the sweeper also does that by itself after the settle
  wait); when the latest AUTO run at the CURRENT head failed and no AUTO run there succeeded —
  `ClaudeReviewResponse.failedAutoAtHead`, even with later manual rows — Retry re-runs it. A failed
  auto run at a head an AUTO run already reviewed shows its error without Retry. ⚠ WHAT THE BUTTON
  SHOWS ON, THE BACKEND LISTS: every press passes `pressed` to the candidate read (the press rule:
  manual rows at the head ignored); Retry also sends `prId`, passed as `pressPrId`, which waives the
  population floor (it moves when auto review is switched off and on) for that PR only. Nothing else
  is waived. Both call `POST /api/workspaces/:id/auto-review/sweep {prId?}`,
  which runs `runAutoReviewSweep(ctx, now, press)` for ONE workspace (and one PR): `autoReviewDue`
  with `pressed` waives the settle waits, the retry backoff, the attempt cap and the transient test;
  a run in flight still waits; the lane cap is never waived; the spend budget is not
  asked (the press is the reader's choice: `OverBudgetConfirm` takes two presses when over, and the
  queued items carry `pressed`, so `startAutoItem` skips its budget check). Runs are `trigger:'auto'`
  on the default provider. ⚠ NEVER TWO SWEEPS AT ONCE: the sweeper's own `sweeping` guard answers a
  press during a tick `busy`. A press never prunes the in-memory settle clocks (it is not a full
  pass). The answer is one plain line (`autoSweepResultLine`): "Queued 3 reviews." / "Nothing to
  review." / "The auto review queue is full — 0 queued." / "Retry queued.".
- **THE COST GUARD** is the AI quotas (§ The AI spend budget), asked once per account per tick and
  again when the lane starts an item (`startAutoItem`), so the overshoot past a quota is at most the
  runs already in flight. ⚠ **NO DAILY COUNT** (removed 2026-11-24): `workspaces.auto_review_daily_cap`
  (migration 0085) is DORMANT; the GET no longer returns `usage`; a PUT naming `dailyCap` is ignored (ajv strips it).
  The candidate read's `limit` is a PAGE (`AUTO_REVIEW_CANDIDATE_PAGE` 50 + the waiting items), never
  a quota. The Open PRs counter and `AutoReviewCapToast` are gone; the quota toast replaces them.
- ⚠ **IT NEVER RUNS WHERE CLAUDE REVIEW IS OFF.** `autoReviewAvailable` = `config.aiEnabled`; under
  ENSEMBLE_AI_DISABLED neither the job nor the auto-review routes are registered.
- **Who hears about it.** ⚠ **OWNERSHIP IS PRIMARY**: an auto run raises the My Turn "Claude
  review ready" card for the account whose workspace switched it on, exactly like a manual run —
  there is NO author / requested-reviewer audience test (an earlier cut had one and dropped auto
  runs with no viewer). The ball rule still clears it (docs/BACKEND.md § the ball rule). The progress
  banner ignores auto runs (`ActiveReview.trigger`).
- **It says it was auto.** "Auto review" is printed on the Pending card's chip
  (`MyTurnCard.trigger`, `AUTO_REVIEW_LABEL` in `Activity/pendingLabels.ts`), the Slack Pending line
  (`pending-blocks.ts` — since 2026-10 the digest omits the personal tabs, so it no longer prints
  this), the Open PRs column's marker (`ClaudeReviewPrState.trigger`), and in the
  Claude Review tab's header, running row and History options
  (`ClaudeReview`/`ClaudeReviewSummary.trigger`). The Feed's Claude item is not labelled.

### A teammate's verdict, first (2026-11-10)

The plain-English design is docs/TEAM-REVIEW.md § 4 ("A teammate's verdict"). An author's own Ensemble
review is never a verdict (GitHub forbids self-approval), so another Ensemble must give one.

- **THE MARKER'S `ov=`** (shared `limnReviewMarker` / `parseLimnReviewMarker`, `LimnReviewMeta.ownPrVerdict`).
  Auto-posting on the reader's OWN PR writes the verdict it WOULD have sent off the PR —
  `APPROVE` or `REQUEST_CHANGES` (`ownPrVerdictOf`): only with "Approve or request changes for me"
  on, and an APPROVE only at an impact level the workspace's `approveImpact` allows (unknown =
  high). A switched-off author or a held approve writes no `ov=`, so no teammate reads "would
  approve" the author's own settings would not have sent. The import keeps it on `TeammateReviewRecord.ownPrVerdict`. An older Ensemble ignores
  the key; a post without it still triggers the pick-up, it only sorts after a held APPROVE.
- **THE LIST** (`db/teammate-verdict-pickup.ts` `verdictPickupCandidates`, PURE; fed by
  `getAutoReviewCandidates` as `verdictNeeded`). Never the reader's own PR (`prOwnerId`; no proven
  reader ⇒ empty). `'author_review'`: an imported review by the PR's owner at the current head,
  posted at or after `auto_review_enabled_at`. `'moved'`: the head moved past every Ensemble review on
  the PR, all of them a teammate's, posted since the floor (the reader's own history stays the
  ordinary moved-head re-review). Settled by: any reader run at the head (any status — a failed auto
  run is § Retries'), a reader run in flight, a NON-author teammate's review at the head. Order: held
  APPROVE, other author reviews, moved heads; then `waitingSinceMs` ascending. These PRs are taken
  out of `prIds`, so nothing is offered twice.
- **THE SWEEPER** (`auto.ts`). Each workspace's pass starts `verdictNeeded` BEFORE first reviews,
  retries and re-reviews: the same start rule (`autoReviewDue`, settle reason `head`, the head's
  clock shared with the re-review loop — which then skips that PR), the team-claim hold, the ONE
  budget gate (over it, the due ones are said on the PR as "skipped · budget").
  At most `VERDICT_PICKUP_PER_TICK` (5) a tick across workspaces: this list grows with other people's
  PRs, so the per-tick bound stays. Prioritised means the quota is spent on these first.
- **THE LANE** (`manager.ts`): `enqueueAutoReview(…, {priority: true, why})` inserts ahead of every
  ordinary auto item (behind earlier priority items; manual items still go first).
  `autoReviewQueueWhy` → `ClaudeReviewResponse.autoReviewWhy` (the author's login resolved in the
  route): "Queued: needs a verdict (alex’s own review would approve)" (`autoReviewWhyLine`).
- **ONE TEAMMATE TAKES IT** through the ordinary team claim (§ Team claims): the author's lines are
  left out of the fold, the earliest live claim wins, a claimer silent past the 25-minute lease is
  taken over. Nothing new is written for coordination.
- **POSTING SCOPE.** Under "Which PRs: mine", `AutoPostPrFacts.authorLimnAtHead` (an imported
  review by the PR's owner at the head) or `limnMovedNoVerdict` (teammates' Ensemble reviews only at
  older heads, none by a non-author at the head: the `'moved'` case) makes the PR the reader's to
  answer, so the verdict reaches GitHub. ⚠ Without the second, a `'moved'` pick-up ran first, posted
  nothing for a reader not requested and not taking part, and its "reviewed" line still held the
  head, so the teammate who WOULD post stepped aside.
- **THE CATCH-UP GATE IS ONE FUNCTION** (`catchUpWaitsForSync`): the pass AND the AI-not-ready
  skipped lines ask it, so a boot before the runtime is installed says nothing on a head read
  before the break.
- **THE AUTHOR'S SIDE** (`db/teammate-verdict-wait.ts`). On the reader's own open PR: their posted
  review at the head, no teammate's Ensemble review there, AND a teammate's Ensemble AUTO review seen in the
  same workspace within `TEAMMATE_AUTO_SEEN_MS` (14 days). Then `ClaudeReviewResponse.teammateVerdictWait`
  and `WaitingOnOthersCard.limnVerdictWait` ("Waiting for a teammate’s Ensemble to review" — on the Pending
  "Waiting on others" row only; the AI Review tab no longer prints it, 2026-11-10). Without that
  evidence it says nothing: Ensemble cannot read a teammate's settings, so "no teammate has auto review
  on" is not knowable.

### Catch-up on return (2026-11-10)

- **WHEN.** The first tick after a boot, and any tick `AUTO_CATCH_UP_GAP_MS` (5 min) or more after
  the previous one (the machine slept, the process stalled) opens a catch-up (`catchUpOpensAt`, pure).
  A press is not a tick.
- **WHAT IT WAITS FOR.** Each workspace's pass is held — nothing queued, no clock touched,
  `AutoSweepResult.syncWait` — until `ctx.queries.workspaceHeadsFreshSince` (sync/heads-fresh.ts)
  says every repo of the workspace was checked since the catch-up opened: adaptive polling, GitHub
  answered (probe, walk, settle read) with no seen change left unwalked (`checkedCleanSince`); a
  pinned SYNC_CRON, `sync_state`'s last completed sync. Never longer than
  `AUTO_CATCH_UP_SYNC_WAIT_MAX_MS` (30 min: a repo that cannot sync must not stop auto review). A
  press does not wait. A host without the seam does not wait.
- **THEN NOTHING SPECIAL.** The DB is the queue: the candidate read covers every open PR however long
  the break, so moved heads and owed verdicts are found as usual, the verdicts first, oldest wait
  first, bounded by the per-tick pick-up cap and the lane, under the budget gate.

## Team claims (2026-10-27; ALWAYS ON since 2026-11-10)

For teams where more than one person runs Ensemble with auto review on the same repos. ⚠ **ALWAYS ON since
2026-11-10, NO SETTING** (the owner: "we should always be doing this, and it's not optional"): the
"Mark auto reviews on GitHub" switch is gone from Settings, the route and the wire, and
`workspaces.team_claims_enabled` is DORMANT (never read or written; `teamClaimsOnForPr` is deleted, and
so are the `'off'` outcomes of the claim, the manual reads and the skip lines). The `ensemble/deps` lines
(docs/MERGE-CI-TRUNK.md § Dependency automation) followed it: always on. ⚠ **A REFUSED WRITE NEVER
STOPS A REVIEW**: GitHub refusing the status (403/404, no write access) runs the review without a line,
as before, logs it ONCE per repo per process (`logRefusedOnce`, info level) and shows the reader
nothing. History: per workspace, ON
by default since 2026-11-02 (the owner: "Just on by default on all workspaces"; migration 0159 set every
existing workspace on, a switched-off one included, and only a stored false is off — NULL reads ON in
`autoReviewOf`, `setWorkspaceAutoReview` and `teamClaimsOnForPr`; ⚠ under vitest the real GitHub
adapter knows no login, so a test's auto run never reaches GitHub — claim tests pass a fake). Before:
OFF by default (`workspaces.team_claims_enabled`, migration 0134; Settings → Auto review, under the
auto-review switch, with an ⓘ). Code: `review/claude-review/team-claim.ts` (the one module), wired in
`manager.ts` `startAutoItem` / `launch` and `auto.ts` (the sweeper's hold); the ledger
`team-claim-ledger.ts` and the reconciler `team-claim-release.ts` (§ Releasing stale lines).

- **AUTO REVIEWS CLAIM** — the minute tick AND the reader's "Run auto reviews now" / Retry. A manual run
  never claims, never posts a pending line and is never held back (a click is never refused); see
  **MANUAL REVIEWS** below for the two light touches it does get. ⚠ A REPLIES PASS never claims either (it is not a review of a
  head; § The replies pass), and the Clear button's reads skip its rows (`kind IS NULL`).
- **A Claude + Codex pair claims per half**, each on its own provider's context, when that half starts
  (§ Claude + Codex → With team claims); a held half never starts, the other still runs.
  ⚠ A pair drops a half LOCKED OUT by its usage limit even on "Run auto reviews now", while the other
  can run (`startAutoItem` `pick`): it would fail at once. Only when every provider is locked does a
  press run anyway.
- **ONE CONTEXT PER PROVIDER FAMILY**, keyed by the RUN's provider: `ensemble/review-claude`,
  `ensemble/review-codex` (`teamClaimContext`). A teammate reviewing with Claude never holds the head for
  a Codex run. ⚠ **THE RENAME (Limn → Ensemble)**: lines are WRITTEN under `ensemble/` only; every read
  takes `ensemble/X` and the older `limn/X` as ONE context (shared `sameStatusContext`; `listLines`
  stamps each line's `context`), and a RELEASE goes on the context its settled line was read under
  (`releaseContextOf`), so a teammate's `limn/` claim is cleared where it lives. Limn reads no
  `ensemble/` line: a team on both names may double-review (docs/TEAM-REVIEW.md § 12).
- **THE LINES** (≤ 140 characters, plain English, naming the GitHub login):
  pending "alex is reviewing with Claude" (the claim, re-posted every 8 min while the run goes) →
  success "alex reviewed · 4 comments" (`target_url` = the auto-posted GitHub review, built from our
  own stored ids and validated), "· approved" / "· approved · 2 comments" / "· changes requested · 3
  comments" (the verdict GitHub took leads; a COMMENT adds nothing), "· no comments", or "alex reviewed
  · kept in Ensemble" → ⚠ **"kept in Ensemble" ONLY when the run put NOTHING on GitHub** (2026-11-05, gap 12;
  `reviewedLineSummary`): a review that went out — an approval with only nits, a reason-only comment, a
  pair's one review holding only the other half's findings — is a "reviewed" success that holds the
  commit, with this run's posted-finding count (0 ⇒ "no comments"). Before, any run with none of ITS
  findings posted read "kept in Ensemble", so teammates reviewed the commit again. A run with nothing to
  say at all still reads "no comments", posted or not. The fold still reads an old "kept in Ensemble" as
  free, and an older install's "kept in Limn" the same (`KEPT_PHRASES`). →
  on a failure, a Stop or a dropped run, SUCCESS "Cleared by alex: review didn't finish · free to
  claim" (the RELEASE line; ⚠ never 'error'/'failure' — red reads as broken CI — and, since 2026-10-28,
  never pending either: the owner chose pending-on-failure on 2026-10-27, and a pending line held every
  PR whose run died, so it was superseded). "Cleared by alex" (success) is the reader's Clear; "Cleared
  by alex: bob's claim expired" (success) is a teammate's stale line this machine released.
  ⚠ **EVERY FREE SUCCESS LINE STARTS "Cleared by "**: a teammate still on an older Ensemble reads any other
  success by someone else as "already reviewed", and would skip the commit for good. The fold also still
  reads a success "… free to claim" or "Released: …" (an unreleased 2026-10-28 build's wording) as free.
- **THE ONE FOLD** (`decideTeamClaim`, pure, unit-tested) over the context's history. WHO and WHEN come
  from GitHub (`creator.login`, `created_at`), never from the description; only the FREE phrases
  ("Cleared by" — every free success line —, "free to claim" — a success, or an older Ensemble's pending —
  and "Released:") are read back.
  The newest line settles it: a success by someone else ⇒ skip "already reviewed by @x" (mine, or a
  free line, is free) — ⚠ EXCEPT their "· kept in Ensemble" (2026-11-03): it put nothing on GitHub, so it
  is free (robin-dunn's kept-in-Ensemble Claude reviews held six PRs; our pair fell back to a locked-out
  Codex and nobody got a review); failure/error ⇒ free. Under a pending
  line, the claimants since the last settling line race: those whose NEWEST line is inside the
  25-minute lease are live, and the one whose FIRST line is earliest (created_at, then id) holds the
  head ⇒ skip "being reviewed by @x" (or mine ⇒ free to re-claim).
  ⚠ **THE PR AUTHOR'S OWN LINES ARE LEFT OUT OF THE FOLD** (2026-11-03; `decideTeamClaim`'s `author`,
  read from the synced PR by `prAuthorLogin` unless the target names it): the author cannot approve
  their own PR, so their Ensemble reviewing it — pending or done — never holds the head; the reader's run
  follows up on the author's posted review (§ Follow-up on the previous review → The author's own
  review). A non-author teammate's lines hold as before. When the reader IS the author nothing is left
  out. `staleTeammateLine` still sees the author's live line (it is never released as expired), and the
  reconciler's tab refresh folds with the author too, so no "Carol reviewed this commit" row is kept.
  ⚠ **A HOLDER WHOSE REVIEW IS ALREADY ON GITHUB HAS FINISHED** (2026-11-05; `decideTeamClaim`'s
  `posted`, `withPostedReviews`). Real: PR 207914 (FINCO/ledger-metric-backend#592, head 9fbcc68) —
  robin-dunn's Ensemble POSTED its review at 12:02 but never wrote its "reviewed" line, so our Ensemble waited
  for the lease until 12:27. Now a teammate's Ensemble review AT THIS HEAD for this provider that sync has
  already imported (`postedTeammateReviewsAtHead`: `claude_reviews.kind = 'teammate'`, the marker's own
  `h=` — never an inferred head —, `runs` naming the provider, a pair covering both; DB only, no GitHub
  call) counts as their success line when it was posted at or after their OPEN claim began (their
  pending lines since their own last settling line). It is placed after the later of the post and
  their newest line, so the fold reads "already reviewed by @x" — the SAME consequence as their real
  success line: our Ensemble stands down at once (it does not run, it does not wait), and the tab says
  "Robin Dunn reviewed this commit with Claude · posted on GitHub" (`postedReviewLine`). Chosen over
  "free" because their review IS the team's review of that head, exactly as if their final line had
  landed; over "keep waiting" because the review is provably done. Unchanged: the PR author's lines
  never hold (author first), the reader's own post is not read, a review posted before the claim began
  settles nothing, and any LATER line still wins (a Clear frees the head; a newer live claim holds it).
  It applies past the lease too, so the 30-minute "reviewed" recheck never turns it free, and
  `staleTeammateLine` takes `posted` too, so the reconciler never posts "claim expired" over a finished
  claim (it records their line as reviewed instead). The remembered "being reviewed" wait is cut short:
  the sweeper asks `teamClaimHeldHeadNow` (DB-aware: a holder whose review is imported stops holding)
  and `claimBeforeAutoRun` skips its no-read shortcut for such a skip, so the next tick re-reads the
  head ONCE and folds it as reviewed — within a sync walk of the post, not 25 minutes. Pinned by
  `team-claim.test.ts`.
- **MANUAL REVIEWS** (2026-11-05, gap 4; `team-claim-manual.ts`). Light, never a block:
  - **SEEN.** When a manual run starts (`startReview`, after it launches or queues), each of its
    providers' contexts is read once (`readTeammateLinesForManualRun`, the same fold with the author
    and posted reviews); a teammate's live claim or "reviewed" line for that model is stored in
    `team_claim_seen` (a free head forgets it), so the AI Review tab names it beside the run. The start
    waits for that read at most 1.5 s (`MANUAL_SEEN_WAIT_MS`), so the tab's refetch sees it. When the run
    ends, only a stored "is reviewing" line is read again (`refreshTeammateLinesAfterRun`).
  - **POSTED.** A review the READER posted — "Review and post" (`runEnded`, on the auto-post outcome) or
    the Post button (`postReviewHandler`, any run, an auto run kept in Ensemble included) — writes the same
    success line per model in it (`markPostedReviewLines`): "<login> reviewed · approved · 2 comments",
    `target_url` the posted review. Teammates' automatic runs then step aside for that model at that
    commit. ⚠ Never a pending line; never over a teammate's success or live claim (`teammateHolds`); never
    twice (our own non-free success already newest ⇒ 'already'); never on the reader's own PR (the
    author's lines hold nothing); only with team claims on; written ONCE, never retried, no ledger row.
- **CLAIM, THEN RE-READ.** Free ⇒ post the pending line, re-read, fold again. A loser stands down and
  re-posts the winner's description, so GitHub's displayed latest line names the winner.
- **THE TEAMMATE'S LINE ON THE TAB** (2026-11-02, migration 0159, `team-claim-seen.ts`). Real: PR
  199965 — our Ensemble stood down for robin-dunn's Claude review, then its Codex half claimed freely and
  FORGOT the Claude skip (the memory was one entry per PR), so the tab showed only Codex's failure and
  looked as if Claude never ran. Now the skip memory is PER PROVIDER, and every skip is also written to
  `team_claim_seen` (one row per (account, PR, head, provider): kind, login, their line's description),
  refreshed when the reconciler re-reads the head (their success ⇒ 'reviewed' with its line; a free line
  ⇒ the row goes), deleted by a Clear, and ⚠ deleted when this machine's own claim finds the head free
  (or its own) — or a stale "is reviewing" line would sit beside this machine's review for good. The GET serves the rows at the synced head as
  `ClaudeReviewResponse.teamClaimTeammates` (the name from the synced `users` table); the tab
  (`TeamClaimLine`, `teammateReviewLine`) says only "Robin Dunn is reviewing this commit with Claude"
  — after a reload and after a restart. A FINISHED teammate review ("… reviewed this commit with
  Claude · approved") is not printed (2026-11-10): Latest review by each person holds their verdict. Both delete paths and the erasure
  delete its rows.
- ⚠ **A SKIP IS NOT A FAILURE AND WRITES NO ROW** — no retry count, no failure, no daily-cap use. It is
  remembered IN MEMORY per PR (`teamClaimSkipFor`), shown on the AI Review tab ("Auto review skipped:
  being reviewed by @bob"; the "already reviewed by" form is not shown there since 2026-11-10) and the Open PRs panel ("Being reviewed by @bob",
  `ClaudeReviewStatesResponse.teamClaimSkips`). The sweeper holds such a PR (no lane place) until the
  holder's lease ends + 30 s ("reviewing") or 30 min ("reviewed"), unless the synced head moved; a
  reader's press reads GitHub afresh. A restart forgets it and re-reads once.
- **THE SKIPPED LINE** (2026-11-04, migration 0166, `team-claim-skip.ts`). When the reader's Ensemble does
  NOT start an auto review of a head it would otherwise review, for a reason other than a teammate's
  claim (already visible), it says so ONCE on that head, under the provider's own context, state
  **success** (green, settled — never pending, failure or error):
  "Cleared by alex: auto review skipped · AI budget used" / "· daily auto-review limit reached" /
  "· Codex over its usage limit until 15:40" (the reader's clock; the weekday when not today) /
  "· Claude not signed in" ("not set up" when the runtime is missing).
  - ⚠ **IT STARTS "Cleared by "** like every free success line, so every teammate's Ensemble — an older one
    too — reads it as FREE (it reviewed nothing); the fold also reads any success carrying " skipped · "
    as free (`isFreeLine`, so a future bare "alex skipped · …" stays free). An `ensemble/` or `limn/` context: never CI.
  - **WHEN.** The sweeper's tick: over the spend budget (asked once per account per tick) or AI not
    ready (`agenticRunReady`, once per tick), a READ-ONLY pass (`dueHeadsHeld`) lists the heads the tick
    would have started — first reviews, and MOVED heads whose start rule says go, read without touching
    a clock — never one waiting in the lane, held for a teammate, a retry, or a same-head comment burst
    (its head already carries this Ensemble's own line). (`daily_cap` lines are no longer written; old rows
    keep the reason.) At most
    `AUTO_SKIP_LINES_PER_TICK` (25) PRs a tick. The lane (`startAutoItem`): an item dropped before its row
    — AI went away, every provider over its usage limit (each locked provider's line, with its end), or
    the per-provider budget check — says so in the background (`postAutoSkipLinesLater`), again only
    for a first review or a moved head. The providers are the run's would-be ones (`autoProvidersForPr`:
    the workspace's pair when both can review, else the default); "not ready" names the default provider.
  - **A PRESS** ("Run auto reviews now" / Retry) never asks the budget and runs past a usage limit when
    every provider is locked: it runs normally and says nothing. A press while AI is not ready says nothing (the next tick does).
  - **ONCE, CLAIMED FIRST, NEVER RETRIED.** `team_claim_skip_lines`: one row per (account, PR, head,
    provider, reason), inserted (unique key, `ON CONFLICT DO NOTHING`) BEFORE the GitHub write; 'posted'
    / 'failed' (GitHub's error; never retried) / 'not_needed'. The context is READ first: posted only
    when it has no line at the head or its newest line is already free — a pending claim or anyone's
    "reviewed" line (ours too) is left alone ('not_needed'). Never where team claims are off for the
    workspace, never on a closed or draft PR, a PR whose synced head moved, a bot-authored PR
    (`globalAutomationUserIds`), or a head this account already has a review row at. No login known ⇒
    nothing written or recorded. Both delete paths and the erasure delete its rows.
  - **A LATER RUN REPLACES IT.** The skipped line is the reader's own, so `decideTeamClaim` reads it
    free: when the budget frees up (or the reader presses), the run claims the head with its pending
    "is reviewing" line and ends with "reviewed", as always.
- ⚠ **NEVER BLOCKS A RUN ON GITHUB.** History unreadable ⇒ run without a line (logged). A write GitHub
  refuses (403/404, no write access) ⇒ run without a line (`teamClaim.state 'unmarked'`, reason
  `no_access`); ⚠ a RATE LIMIT (GitHub answers primary and secondary limits with 403 too) is asked
  first (`claimErrorKind` → `isRateLimitError`): reason `error`, the account's rate budget told
  (`noteLimited`), and Clear answers 429 "GitHub rate limit reached"; others' lines read in step 1 are
  still honoured. A CLAIM's write is never retried (a renew is a new line); only the RELEASE of a line
  we posted is (below). The renew timer is cleared on every exit path (`launch`'s `finally`), and a
  claim posted before the row could be written is released ("free to claim").
- **THE FINAL LINE IS NEVER POSTED BLIND** (2026-11-05, gap 5; `finishTeamClaim` →
  `supersedingTeammate` → pure `teammateHolds`). A run that slept or crashed may end long after its
  lease. Before its "reviewed" or "didn't finish" line, the run's end reads the context: when the fold
  (as this Ensemble reads it, the author left out) says a teammate reviewed it (their success is newest) or
  holds the live claim, NOTHING is posted — the ledger row is closed with `lastError 'superseded'`
  ('finished' or 'released') and the record reads `lastLine 'superseded'`. A loser's stand-down line
  (pending, naming us, posted later) does not count: the fold still finds us earliest. A teammate's
  free line does not count either. An unreadable history posts as before (a pending line left behind is
  worse). The reconciler already read first; a Clear is the reader's own choice and does not read.
- **THE RECORD** on the run row (`claude_reviews.team_claim`; `lastLine 'unfinished'` = released,
  `'superseded'` = a teammate's line is newer, `state 'unmarked'` + `reason 'no_access'`). Served, NOT
  shown: the tab's "Marked on GitHub" line was removed 2026-11-10.
- **CLEAR** (`POST /api/prs/:id/claude-review/team-claim/clear {provider}`, tier `github_write`): shown
  when a pending Ensemble line sits on the PR's head — a teammate's live claim (the skip memory, else ⚠
  the STORED `team_claim_seen` "is reviewing" row at the head — 2026-11-05, gap 6: the button survives a
  restart; the next read rewrites or forgets the row; ⚠ only while `lineAt + TEAM_CLAIM_LEASE_MS > now`,
  since nothing re-reads it until a new run on the PR), or this machine's OPEN
  ledger row there while no run is going ("Your auto review didn't finish. Ensemble releases its pending
  GitHub line on its own."; the reconciler does it within a tick, Clear does it now). ⚠ READS the
  context's lines first and posts "Cleared by <login>" at the current synced head ONLY when the newest
  is still a pending, non-free claim — a teammate who finished since ("robin reviewed · 3 comments")
  is never overwritten by a free line (that re-opens the commit to every Ensemble, gap 12). Nothing to
  clear still forgets the skip, the stored line and the ledger rows (the button goes); an unreadable
  history posts nothing and errors. It closes every open ledger row there for that provider. ⚠ A teammate's LIVE claim clears only after
  a confirm naming them ("@bob is reviewing this now. Clear anyway?") — clearing it frees the commit for
  a second review while theirs runs; this machine's own unfinished line clears in one press. A new commit also frees the PR (claims are
  per commit).
- **RELEASING STALE LINES** (2026-10-28; the owner: "clear the pending line if a review for the PR is
  not running … Ensemble restarts and a review is dropped, or the agent could not finish … keep the manual
  button too, but Ensemble must do it itself"):
  - **THE LEDGER** (`team_claim_lines`, migration 0138, `team-claim-ledger.ts`): one row per line this
    machine holds. ⚠ Written as 'claiming' BEFORE the pending line is posted (no row ⇒ no line: the run
    goes ahead unmarked), 'pending' once it is up, then 'finished' (the success line) or 'released' (the
    release line, a Clear, a newer claim at the same head — 'superseded' —, a lost race, or GitHub's
    403/404). A claim POST refused (403/404) or rate-limited wrote nothing ⇒ released at once; any other
    failure may have landed ⇒ the row stays 'claiming' for the reconciler. A final line GitHub did not
    take keeps the row open, with the success line it meant (`final_description` / `final_target_url`)
    so the reconciler posts THAT, not "didn't finish". Migration 0138 backfilled, from the last 14 days,
    every (PR, head, context) whose newest auto run's record still read pending (`reviewing` /
    `unfinished`), so older Ensemble's pending lines are released at the first boot. `whose 'teammate'`
    rows record a teammate's line this machine released, so it is posted ONCE.
  - **THE RECONCILER** (`team-claim-release.ts releaseStaleTeamClaims`): once at boot (background,
    after the startup reconcile; never fails or delays the boot) and after every auto-review tick.
    Every OPEN row of ours whose run is not queued, starting or running in THIS process
    (`manager.ts reviewClaimBusy(account, pr, provider, head)`: a mid-start auto item, a pair between
    its halves at that head, a run holding that provider's line — its own or its first half's) and whose
    final line is not being written right now (`claimLineFinishing`: marked by `stopTeamClaimRenew`,
    cleared by `finishTeamClaim`, 30 min at most) is checked against GitHub at ITS OWN head.
    ⚠ **IT NEVER POSTS BLIND**: it reads the context's lines first and posts ONLY when the newest line
    is still OUR pending one (`newestLine`, `sameGithubLogin` against the row's login). A newer line
    by a teammate — they claimed or reviewed while this machine was down, during a backoff, or on a
    backfilled row's head — ⇒ closed 'superseded', nothing posted; one of ours already settled ⇒
    closed 'settled'; no line at all (the pending POST never landed) ⇒ closed 'no line'. `busy` is
    asked again after the read. ⚠ **A RELEASE IN FLIGHT HOLDS ITS HEAD**: it is registered
    synchronously after the last `busy` check (`trackClaimRelease`), and `claimBeforeAutoRun` waits
    for it (`waitForClaimRelease`) before reading GitHub, so a release never lands after a new claim's
    pending line. A failure (the read, the write, a repo lookup that THREW, an unknown login) is
    retried with backoff (1, 2, 4, 8 min), at most 5 times (`RELEASE_MAX_ATTEMPTS`), then logged and
    left — ⚠ OUT of the reconciler's read (`openClaimLines` filters on the count, so given-up rows can
    never fill its 50-row window), still found by Clear. 403/404 ⇒ closed with `no_access`. A rate
    limit ⇒ the row waits and the pass stops (`noteLimited` told the budget). ⚠ It never reads the
    team-claims switch: a workspace switched OFF after claiming still has its lines released. The row
    carries the repo's owner/name, and BOTH delete paths keep this machine's OPEN rows
    (`db/team-claim-lines-delete.ts`), so a line is still released after its PR or repo left Ensemble. One
    pass at a time (a module flag).
  - **AN UNMARKED CLAIM WITH A ROW** (its pending POST failed in a way that may have landed): the run's
    end posts nothing, but a review that SUCCEEDED stores its reviewed line on the row
    (`final_description`), so if the pending line did land the reconciler replaces it with "reviewed",
    never "didn't finish".
  - **TEAMMATES' STALE LINES** (`releaseExpiredTeammateLines`): a remembered "being reviewed by @bob"
    skip whose lease has ended, on a PR the sweeper did not take back (`reviewHeldForPr`), in a
    workspace with team claims on: re-read the head; if its newest line is still bob's PENDING one
    (past the lease, or an older Ensemble's pending "free to claim" — `staleTeammateLine`), post success
    "Cleared by alex: bob's claim expired" once and record it (a refusal is recorded too, never retried). A
    Ensemble about to claim the head itself needs none of this: its own pending line replaces bob's.
- **DEPENDENCY WORK HAS ITS OWN LINE** (2026-11-03): `ensemble/deps`, posted before every dependency
  automation action (approve, rebase ask, AI conflict run, AI fix, arming a merge) under the SAME
  workspace switch; its own fold (`merge/deps-claim.ts` `decideDepsClaim`: a 30-minute TTL, a
  teammate's finished action holds its family only, an armed merge on a renewed 2-hour lease). Since
  2026-11-14 it follows THIS section's rules too: its own ledger (`deps_claim_lines`) written before
  every line, a reconciler at boot and after every auto-merge tick (`merge/deps-claim-release.ts`:
  leftover pending lines released, failed final lines and AI-pushed lines retried, an armed line renewed
  and released when its intent ends unlanded), and a teammate's expired claim released once ("Cleared
  by alex: robin's claim expired"). docs/MERGE-CI-TRUNK.md § Dependency automation → Team claims for
  dependency work.
- **IMPLEMENT HAS ITS OWN LINE TOO** (2026-11-15): `ensemble/build`, on the head of the ticket branch (a
  placeholder commit until the build pushes), with its own fold (`coding/story-build/build-claim.ts`
  `decideBuildClaim`: only a pending line holds, a 30-minute lease renewed while the session runs, the
  earliest live claim wins), ledger (`story_build_claim_lines`) and reconciler. The REVIEW LOOP's rounds post
  THIS section's per-provider lines on the branch head they review (`loop/review-lines.ts`: `reviewingLine`,
  then `reviewedLine(login, null)` — kept, nothing went to GitHub), read by the ONE fold once the PR opens
  (the author's lines still hold nothing for a teammate). docs/STORY-BUILD.md § The team claim.
- **THE STORY CHECK HAS ITS OWN LINE** (2026-11-23; `review/ticket-review/story-claim.ts`; docs/TEAM-REVIEW.md
  § The story check's own claim). Not every teammate has story checks (a tracker, a ticket that resolves), so
  the review claims above NEVER hold the automatic ticket review: it claims `ensemble/story-check`
  (`storyClaimContext`, shared `STORY_CLAIM_STATUS_NAME`) — ⚠ ONE context, not one per provider: a story
  check is a single-vendor run (`storyCheckProvider`), never a pair, so a second model adds no second
  opinion. THIS section's machinery, reused, not forked: the per-head fold is `decideTeamClaim` itself
  (lease, renewal, earliest live claimant, "Cleared by" free lines, `releaseContextOf`, the `limn/` read
  via `sameStatusContext` — no Limn wrote one); the ledger is `team_claim_lines` with `provider =
  'story'` (`TeamClaimKey`, no migration — the column is free text; every review reader of the ledger skips
  the key: `teamClaimPendingFor`'s Clear, the reconciler's `busy`); the reconciler releases an orphaned
  story row on ITS context with ITS words (`claimKeyContext`, `unfinishedLineFor`, `deps.storyBusy` =
  `storyClaimBusy`); a teammate's expired story claim is released once (`releaseExpiredStoryTeammateLines`,
  from `releaseStaleTeamClaims`; ⚠ a head `storyClaimBusy` holds is skipped, and each head's read + post
  runs inside `trackClaimRelease` — a story check claiming that head meanwhile, another ticket's included,
  waits for it, so "claim expired" never lands over its fresh pending line). Lines: pending "alex is checking the story"; success "alex checked the
  story · 3 gaps" / "· no gaps" / "· no new gaps" (holds) or "· kept in Ensemble" (gaps found, nothing on
  GitHub: FREE, a `KEPT_PHRASES` entry); "Cleared by alex: story check didn't finish · free to claim".
  - **PER MEMBER HEAD**: the line goes on every OPEN member PR's head (`storyClaimHeads`, in the
    account's repos, ordered by repository and number). ONE pure rule, `decideStoryClaim`: a teammate holds
    the story check only when they hold EVERY head; otherwise the free heads (and the reader's own live
    ones) are claimed. After posting, each claimed head is re-read; the check stands down only when it
    LOST EVERY head it claimed (a split race runs twice — a duplicate, never a check nobody runs). ⚠ The
    PR AUTHOR'S story lines COUNT (no `author` passed): a story check gives no verdict.
  - **WHERE**: the sweeper (`ticket-review/sweep.ts`, step 6), right before a DUE automatic check is
    queued. Held ⇒ nothing queued (no row, no cap use), the ticket stays watched, and the plan reads
    `held` / `teammate` (`TicketAutoCheck.teammate`, from the claim's in-memory skip — per ticket AND per
    set of heads; a moved head reads GitHub at once) — "No automatic story check — @robin checked the
    story at these commits". The run carries the handle (`StartTicketArgs.storyClaim` → `TicketJob`);
    ⚠ EVERY exit settles it once (`settleStoryClaim`: after the auto-post on success — what reached GitHub
    words the line, `storyCheckedSummary` —, the launch catch, a cancel while queued); a call that did
    not queue settles it in the sweeper. A click (Re-check) never claims.
  - **THE KICK**: an auto PR review that steps aside for a teammate's REVIEW claim (`startAutoItem`'s
    skip and the own-PR pair stand-down) still fires `onAutoReviewLaunched`, so a first story check is not
    lost to the onboarding floor when the teammate who has the review has no story checks.
  - Not claimed: the review loops' story checks (Implement, AI Fix, the local branch review — a branch
    or a run the reader started, never a teammate's race).
- ⚠ **ENSEMBLE'S LINES ARE NEVER CI** (always on, no setting): shared `isLimnStatusContext` (`ensemble/` or the older `limn/` prefix)
  and `rollupStateWithoutLimn`. The PR head's stored `ci_status` (`ciStatusFromHead` in sync/upsert.ts —
  My Turn's ci_failing card, the CI-failure feed, dependency auto-merge's red-CI gate, the merge
  verdict), the `ci_status_events` failing set, the auto-merge runner's live rollup
  (`fetchPrHeadCheckRollup`, now selecting contexts), the CI review's checks (`fetchCommitChecks`) and
  trunk's failing set (`failingChecksFrom`) all leave them out. The PR details pane still LISTS them
  (`CheckRun.limnOwned`, a small "Ensemble" label) and never counts them.
  - ⚠ **NEVER GUESS GREEN**: every contexts read selects `pageInfo { hasNextPage }`; on an incomplete
    page (> 100 checks) `rollupStateWithoutLimn` keeps GitHub's state.
  - **MERGEABILITY**: GitHub reports `mergeStateStatus` UNSTABLE for ANY non-required non-passing
    status, Ensemble's included. Shared `mergeStateWithoutLimn` takes an UNSTABLE back to CLEAN when the CI
    without Ensemble's lines is green (or there is no other CI) — where the column is WRITTEN (`persistPr`,
    `applyPrLiveness` from the stored `ci_status`; a stored CLEAN over 'unknown' CI is not flipped back)
    and on the live merge options — so the merge verdict, the Pending headings and the merge caveat
    never say "checks failing" for an Ensemble line.
  - **COMMIT HISTORY** (`sync/limn-ci.ts`): the trunk snapshot, its history backfill and the one-time
    PR CI-history backfill read a rollup STATE only, so each also selects the commit's legacy status
    NAMES (`LIMN_MARK_FIELDS`, a plain list: zero cost). A commit carrying an Ensemble line in SUCCESS or
    PENDING (Ensemble posts nothing else) has its state recomputed from its contexts
    (`fetchRollupsWithoutLimn`, ≤ 10 commits a call); a commit with only Ensemble's lines has no CI. Trunk:
    ≤ 10 such commits per page, else GitHub's state stands; the PR backfill: under `MAX_DETAIL_SHAS`,
    else nothing is synthesized for the commit.
- If a team marks `ensemble/review-*` as REQUIRED in branch protection, a lapsed or unfinished line blocks
  merges — don't. Ensemble does not read the repo's branch rules (no call reads them today, and none is
  added for this), so it cannot warn per repo: the claims setting's ⓘ says "Don’t make ensemble/
  statuses required checks." (docs/TEAM-REVIEW.md § 13, gap 11).

## The Slack "Claude Review ran" signal

(A Claude + Codex pair announces ONCE, at its end — § Claude + Codex.) When a run SUCCEEDS — manual or auto — `manager.ts`'s `launch` calls core
`emitClaudeReviewCompleted({ accountId, prId, reviewId, trigger })` (`platform/event-hooks.ts`):
fire-and-forget, after the run is stored, never thrown into the review. Failed and cancelled runs
emit nothing. The platform decides the rest: ⚠ **AUTO runs only** — a manual run (event or stored
trigger `'manual'`) never reaches Slack and is never claimed; then the workspace's `notify_reviews`
switch, a `skip`-routed run is silent, once per run: [PLATFORM.md](PLATFORM.md) § The Slack EVENT
signals. Ticket, CI and thread-check reviews do not emit.

**Nothing a MANUAL run does is posted or sent without a click.** Every automatic write re-reads the
stored run's trigger: PR auto-post, auto-resolve and auto-pushback (`review.trigger !== 'auto'`),
the CI review's auto-post (`'auto'` only), the ticket review's (`'auto'`/`'cascade'`, both sweeper
starts, never a click), the Slack review signal, and the auto fix (`maybeStartAutoFix` returns
`not_auto` for a manual review; auto-push needs `ai_fixes.trigger = 'auto'`). The SonarCloud
auto-post is called only from the manager's auto branch. Design diagrams follow a manual review
too, but post nothing.

## Auto-posting (per workspace)

Settings → Workspace → Auto Claude review → **Post Claude reviews to GitHub automatically**. **ON by
default since 2026-11-04** (the owner: auto-post and the auto verdict on by default) for every
workspace, existing and new: `workspaces.auto_post_enabled` NULL reads ON and only a stored false is
off — in `resolveAutoPostSettings` and the writer (`setWorkspaceAutoReview` compares against
`!== false`); no migration (before: NULL/false = off, migration `0087`). It acts on AUTO
runs only, and auto review itself stays OFF per workspace until switched on, so the default matters only
where auto review is on. ⚠ A ticket review's member PR also needs auto review ON in ITS own workspace
(`readWorkspaceAutoPostForPr().autoReviewOn`): a ticket review started elsewhere never posts on a PR whose
workspace has auto review off. `auto_post_settings` is OVERRIDES ONLY `{ scope?, kinds? }`, folded by
`resolveAutoPostSettings`. Read and written through the auto-review route
(`autoPost` on `WorkspaceAutoReviewSettings` / `SetWorkspaceAutoReviewBody`; `setWorkspaceAutoReview`
is still the ONE writer). Like every agentic feature, the route and both hooks exist only
where `config.aiEnabled` registers them.

**Migration 0091 — the shared contract for the next batch** (types in `packages/shared`):
`AutoPostKinds.ciFailures` (default ON; record `ci_reviews.auto_post` = `CiAutoPostRecord`, one PR
comment per (PR, head, failing set)); `WorkspaceAutoPostSettings.autoVerdict` / `.autoResolve`
(inside `auto_post_settings`; `autoVerdict` ON by default since 2026-11-04 — absent reads on, a stored
`false` is the override — `autoResolve` OFF, then ALWAYS ON with no key since 2026-11-10; records `ClaudeAutoPostRecord.verdict` =
`ClaudeAutoVerdictRecord`, and per finding `claude_review_findings.auto_resolve` =
`FindingAutoResolveRecord` + `auto_resolved_at`); skip reason `'already_posted'`
(`alreadyPostedFindingIds`); `ci_review_items.confidence` (`ClaudeCiFailure.confidence`, 0-100);
`workspaces.auto_fix_settings` (`StoredAutoFixSettings` → `resolveAutoFixSettings` →
`AutoFixSettings {include, autoPush}`). `auto_fix_enabled` is OFF unless a stored true, in every
reader AND the writer. The verdict, resolve and push switches are under ⚠ the same rules as
auto-posting: claim before any GitHub write, never retried.

- **AUTO RUNS ONLY, AT ONCE.** `manager.ts` calls `maybeAutoPostReview` (`claude-review/auto-post.ts`)
  when an AUTO PR review SUCCEEDS, beside (not instead of) the auto fix; `ticket-review/manager.ts`
  calls `maybeAutoPostTicketReview` after an AUTOMATIC ticket review (`trigger` `auto` / `cascade`).
  No hold window. A run a person started is never auto-posted — it keeps the Post button (the
  Settings copy says so) — UNLESS they started it with "Review and post" (below). The switch only
  matters while auto review is on, and is stored independently of it.
- **"REVIEW AND POST" — THE MANUAL SPLIT BUTTON (2026-11-03).** The AI Review tab's run button is a
  split button: the main part runs the reader's LAST choice (remembered in this browser,
  `lib/reviewPostMode.ts`, localStorage wrapped in try/catch, default "Review only"); the caret
  (`CaretIcon`, the `ui/Menu`) offers both. The ModelPicker, the ONE `AiRunGate kind="review"` and
  `useRunCostText` are unchanged.
  - **"Review and post"** sends `postMode: 'post'` on `POST /api/prs/:id/claude-review` (raw-checked:
    exactly `"review_only"` or `"post"`, else 400). The run row stores `post_on_finish = true`
    (migration `0161`; both halves of a pair; only ever on a `manual` row). When the run — or the
    pair's END, both halves — SUCCEEDS, `runEnded` calls `maybeAutoPostReview` exactly as for an auto
    run: steps 1-8 of the rule below (the workspace's kinds, the verdict rules with `autoVerdict`, the
    not-approved reason, the dedupe, the hidden marker with `k=manual`, ⚠ the CLAIM before any
    write, a failure recorded and NEVER retried). ⚠ THE PRESS IS THE CONSENT: step 0 (the
    workspace switch) and the scope / bot-author part of step 1 are skipped
    (`isPressedPost` / `pressedPostEligibility`); open and not a draft still apply, synced and live.
    Auto resolve (except the own-PR path, § Resolve my Ensemble threads), auto pushback, Sonar's
    comment and auto fix stay AUTO-only. A pair a restart
    interrupted still posts when the boot ends it (`finishInterruptedPairs` reads `postOnFinish` off
    the first half); a single run a restart interrupted fails, like an auto run. The footer is the
    auto footer ("Posted automatically by Ensemble's … review"). Its REQUEST_CHANGES is recorded in
    `auto_post`, so a later auto run may LIFT it like any of Ensemble's automatic blocks (decided: the
    verdict was Ensemble's rule, not the reader's own judgement). The tab says "Posts to GitHub when
    done." while it runs, and "Nothing new to post." (or why not) when it skipped.
  - **"Review only"** is the old behaviour, kept in Ensemble. ⚠ **The SPA has NO whole-review manual
    post since 2026-12-14** (owner decision: the "Post…" composer — summary box, Verdict, Preview, Post
    — and its summary pre-fill are removed). A review reaches GitHub by "Review and post", by
    auto-posting, or one finding at a time (the finding's own Post). The `POST
    /api/claude-reviews/:id/post` route (and `userBody` / `userVerdict`) stay on the server, unmounted.
    What posting did beyond posting (a skip that says something, the auto verdict, lifted / withdrawn
    blocks and approvals) is said under the band's verdict (`AutoPostOutcomeLines`).
- **WHICH PRs** (`autoPostEligibility`, pure): open, not a draft, not bot-authored (the workspace's
  bot union, `isWorkspaceAutomationUser` over `hiddenBotUserIds`; an unmapped author counts as a bot),
  and under the DEFAULT scope `'mine'` the PR is the reader's own OR the reader is — or WAS — a
  requested reviewer: a `review_requests` row for the account's user, or a `requested` row in
  `review_request_events`. ⚠ The history arm is load-bearing: GitHub REMOVES a request the moment
  any review lands — our own COMMENT review included — so the outstanding row alone would make every
  re-run of an auto-posted PR ineligible. ALSO a PR the reader has reviewed or commented on (any
  synced `reviews`, `review_comments` or `pr_comments` row they wrote). ⚠ TEAM requests do not count: nothing models which teams the
  reader is in (My Turn's `reviewRequestedFromMe` is user-only too). `'all'` = every PR auto review
  covers. The LIVE PR is re-read before the claim (`deps.livePr`): merged / closed / draft there
  skips too.
- **WHICH KINDS** (`AutoPostKinds`, defaults `AUTO_POST_DEFAULT_KINDS`): blockers ON, warnings ON,
  nits OFF, questions ON → all in ONE GitHub review, questions included: `post-seam.ts` puts each on
  its line, else on its file's first change with the fallback note, else as a PR comment;
  story gaps ON (a ticket review's unmet / partly met criteria and missing pieces); "Not asked for"
  OFF. Praise never; a legacy story finding never (stories are the ticket review's).
- **THE REVIEW.** Event `'COMMENT'` unless AUTO VERDICT (below) lets a verdict through. Body = the
  summary's first plain paragraph, whole up to 3,000 chars and then cut at a sentence end (else "N comments from Claude.") + `AUTO_POST_FOOTER` ("_Posted automatically
  by Ensemble’s Claude review._"); every comment ends with the same footer (`PostReviewFinding.footer`),
  then the hidden `<!-- pierre:claude-review` marker, so `isLimnPostedComment` classifies it as ours
  and an auto re-review is NOT triggered by it. It reuses `ctx.review.postReview` / `postFinding`
  (`post-seam.ts`): the same head pin, anchoring and off-diff fallback as the button.
- **AUTO VERDICT** (`autoVerdict`, ON by default since 2026-11-04 — `AUTO_POST_DEFAULT_AUTO_VERDICT`;
  only a stored `false` is off; `autoVerdictFor` + `verdictGate`, pure). Stricter
  than Claude, over the run's NON-STORY findings the reader did not ignore (`isReaderIgnoredFinding` —
  ⚠ a re-raise the server stored `included: false` because its comment is already on this commit
  still COUNTS), whatever the kind toggles say: any blocker ⇒
  REQUEST_CHANGES; APPROVE only when Claude approved AND there is no blocker and no warning; else
  COMMENT. ⚠ **EARLIER POINTS STILL OPEN COUNT TOO** (decision D1, 2026-11-05;
  `review/claude-review/earlier-open.ts` `earlierOpenOf` / `earlierOpenForRuns`): an earlier point the
  run judges still open (shared `isStillOpenFollowUp` / `isStillOpenThread`) whose severity is KNOWN —
  a follow-up item's own severity, or a thread judgement's ROOT comment when it is an Ensemble finding
  (any Ensemble's, the lead read by `limnFindingPost`) — holds the verdict like a finding: an earlier
  blocker ⇒ REQUEST_CHANGES (same gates), an earlier warning ⇒ never APPROVE, earlier nits /
  questions ⇒ the leftovers rule. A person's comment or another bot's has no severity: it counts
  only in the "1 earlier point is still open." tail. ⚠ A follow-up item RE-RAISED as a finding of the
  run (`priorFindingId`) is never counted twice (and a reader-ignored re-raise stays ignored). One
  `EarlierOpen` feeds every verdict reader: `autoVerdictFor`, `findingsNotApproved`,
  `blockerWarningCounts` (the withdrawal message), the pair's code verdict (`pairCodeVerdict`, from
  `consolidatePair`), `notApprovedForView` and the replies outcome (`RepliesVerdictInput.earlier`,
  less any point a reply has settled since). The line names them apart: "Not approved: 1 earlier
  warning is still open." / "…: a blocker and 2 earlier warnings are still open." A non-COMMENT verdict is sent only (a) off the reader's own PR (GitHub refuses
  self-approval → `own_pr`) and (b) when the reader has no STANDING verdict — read LIVE
  (`GET …/pulls/:n/reviews`, the synced table can lag; `ownStandingReview`): their latest DECISIVE
  review (APPROVED / CHANGES_REQUESTED / DISMISSED). ⚠ A COMMENTED review never supersedes one on
  GitHub, and EVERY thread reply — Ensemble's auto-resolve and pushback replies included — is a COMMENTED
  review, so the old "latest review of any kind" read let an automatic APPROVE out over a person's
  standing request for changes after a single reply. A latest DISMISSED stands for nothing (GitHub's
  meaning too — so a person's review the author dismissed no longer holds it). A person's standing
  verdict ⇒ `prior_review` ("…: your own review on GitHub still stands."); a failed
  read is `reviews_unreadable`, never a guess, and (c) for an APPROVE, when the workspace allows
  auto-approve at the PR's IMPACT level (`approveImpact: {high, medium, low}`, Low only by default since 2026-11-28,
  overrides-only inside `auto_post_settings`; the level is the blast-radius chip's, read by
  `getPrImpactLevel` through the shared resolver + the account's config; UNKNOWN is held as HIGH; a
  failed read is unknown) — else `heldReason: 'impact'` with `impact` recorded ("Not approved: High
  impact."). The impact read comes FIRST, so a held approve costs no live review read;
  REQUEST_CHANGES is never held by it. Held ⇒ COMMENT. A sendable APPROVE / REQUEST_CHANGES
  goes out even with no new comment (body only); a held one with nothing to post sends only its
  REASON, once per (PR, head) (THE REASON, below), else is a skip. Recorded
  on `ClaudeAutoPostRecord.verdict`; the tab prints "Approved automatically." / "Not approved: …".
  ⚠ The verdict and the comments are ONE submission. A verdict GitHub REFUSES (a 4xx on the review
  POST other than 401/429 — repo policy, permissions; `isVerdictRefusal`) gets the ONE retry: the
  same review again as a COMMENT, leaving just the comments, recorded `heldReason: 'refused'` +
  `refusedError` ("Not approved: GitHub refused it, so the comments were posted on their own.").
  Safe because a refused POST created nothing (the seam posts PR-level comments only after the review
  lands). A 5xx / network / rate-limit failure is ambiguous and is NEVER retried; a refused bare
  verdict with no comments posts nothing more (`failed`).
- **THE TWO RULES** (migration 0145; user decision 2026-10-29, after PR 190400 — Claude APPROVE,
  Codex COMMENT with no findings because "the binary fixture change cannot be verified from this
  diff", which left the pair at COMMENT with nothing posted and nothing said). Both per workspace,
  OVERRIDES ONLY, on the auto-review route + PUT + the settings history (`setWorkspaceAutoReview`
  logs "Claude + Codex verdict: …" / "Auto-approve: …"), read through ONE reader
  (`readVerdictRulesForPr`; pure folds in `auto-verdict.ts`):
  - **`pairStrictness`** (`workspaces.pair_verdict_strictness`; wire top-level): 'strict' (NULL, the
    default — today's rule) = a pair approves only when BOTH approved; 'relaxed' = at least one
    approved and NEITHER asked for changes (a half that said COMMENT does not veto; a half with no
    verdict at all does). Every pair verdict: auto-post, the consolidation (= the manual pair's
    suggested verdict), the replies outcome (`repliesDissent`). Settings shows it ONLY while both
    Claude and Codex are signed in (`pairReviewReady`): "When Claude and Codex disagree", two radios,
    the ⓘ saying a model may hold back when it cannot check something (a binary file).
  - **`approveLeftovers`** (`workspaces.approve_leftovers`; wire `autoPost.approveLeftovers`): what may
    still be open when Ensemble approves, after every check (follow-up judgements, accepted replies,
    merged duplicates): 'none' / 'nits' / 'nits_questions' (NULL, the default — today's rule).
    Blockers and warnings ALWAYS hold; praise never counts (`leftoverAllowed`). Read by
    `autoVerdictFor` (single runs and pairs) and `repliesVerdict`. Settings: "Approve with open
    findings", three radios under Approve, dimmed while the verdict switch is off.
- **A COMMENT WITH NOTHING OPEN IS AN APPROVE CANDIDATE** (user decision 2026-11-09, PR 221287).
  A SINGLE run whose model said COMMENT while NOTHING is open — no counted finding but praise, no
  earlier point held open, no unmet ticket criterion (`nothingOpen`) — is read as APPROVE
  (`promotedModelVerdict`, applied by each single-run caller of `autoVerdictFor`: the auto post, the
  posting-off withdrawal, `findingsNotApproved`). It then goes through EVERY gate: impact, own PR,
  the reader's standing review; a held one gets the gate's reason (own PR stays in Ensemble). ⚠ Never a
  PAIR: its two verdicts fold by the workspace's strictness, and 'strict' means both halves
  approved. ⚠ REQUEST_CHANGES and no verdict are never promoted. Such a run never withdraws Ensemble's
  earlier approval. The review prompt now states the verdict rule (both providers, one shared
  text): APPROVE when no blocker or warning remains; REQUEST_CHANGES only with a blocker; COMMENT
  only with a warning, a nit or question to answer, or a one-sentence reason in the summary.
- **THE REASON — ALWAYS ONE WHEN NOT APPROVED** (migration 0145). While the auto verdict is on, a run
  that does not end in an APPROVE gets ONE plain-English line, "Not approved: …":
  - from the findings and the model(s) (`findingsNotApproved`, pure — null EXACTLY when
    `autoVerdictFor` would approve), in order: blockers / warnings still open ("Not approved: 2
    warnings are still open."); the model(s) — a model that asked for changes: "Not approved: Codex
    asked for changes. <its summary's first sentence, clipped at a sentence end>"; one that only
    COMMENTED: "Not approved: Claude did not approve." plus what is open ("A nit is still open." /
    "1 earlier point is still open." / "A ticket criterion is still unmet." — unmet story findings
    are named, so the line never says "No findings are open." beside a ticket gap) — ⚠ NEVER its
    summary (since 2026-11-05: a COMMENT's summary often says "The change is sound", which beside
    "didn’t approve" confused readers on PR #592), and ⚠ NEVER the word "comment" as the verdict's
    name (2026-11-09, PR 221287: "left a comment, not an approval" read as "there are comments to
    find" on a review with none); no
    verdict: "Claude gave no verdict." (`pair_strict` in a strict pair, `model_comment` for a single
    run, a relaxed pair's asker, or "neither Claude nor Codex approved. No findings are open."; the
    replies outcome's silent half: "… It raised no findings."); leftovers the rule forbids ("Not
    approved: a question is still open."); a pair whose other half failed names that provider's
    warning-or-above findings its cover left open or could not check apart ("Not approved: 2 earlier
    Codex points are still open." / "… 1 earlier Codex point was not checked.", § Claude + Codex → A
    FAILED HALF IS COVERED);
  - or the GATE'S, when a wanted APPROVE was held (`heldReasonText`): "your own pull request.",
    "your own review on GitHub still stands.", "the earlier request for changes still
    stands.", "couldn’t read the earlier reviews on GitHub.", "High impact." / "impact unknown.",
    "GitHub refused it.".
  Stored on the record (`ClaudeAutoVerdictRecord.reasonText`; `heldReason` gains `open_findings` /
  `model_comment` / `pair_strict` for a run that only wanted a COMMENT — a REQUEST_CHANGES keeps its
  gate's `heldReason`, the reason is its blockers). The tab ALWAYS shows it under the verdict
  (`ClaudeReview.notApproved`, `not-approved.ts` on the two GET routes): the record's, else — a manual
  run, auto-posting off, a skip before the verdict — computed on read by the SAME rule plus "your own
  pull request" (the live gates are only known to a real post). ON GITHUB (auto runs, auto-posting on):
  posted findings carry it as the body's LAST line before the footer; with NOTHING else to post (the
  old `nothing_new` skip) it goes out as ONE short COMMENT review — the reason + the auto footer + the
  marker — CLAIMED before the write (the run's own `auto_post`, `reasonPosted` + `reasonOnly`
  recorded from the claim on), never retried, at most ONCE per (PR, head): any record at this head
  (full review or replies pass) with `reasonPosted` ⇒ nothing more (`reasonPostedAtHead`).
  ⚠ **ENSEMBLE-ONLY REASONS** (`reasonMayPost`): a held APPROVE's `own_pr` (an author can never approve
  their own PR — it would go out on every head), `prior_review` (the reader's own review still stands,
  under the same account — "not approved" would only confuse), `reviews_unreadable` (a transient read failure) and
  `refused` are shown in Ensemble, never posted (no body line, no reason-only review, `reasonPosted` not
  set, so the head's one post is not used up). ⚠ **A REASON-ONLY REVIEW CONSUMES A REVIEW REQUEST**:
  it goes out under the reader's account, and any review the reader submits answers their pending
  request on GitHub (it leaves My Turn's "Awaiting your review"). So it is never sent while a request
  of the reader is OPEN (`AutoPostPrFacts.openRequestOfMe`, the synced `review_requests` row); the
  reason stays in Ensemble. (A review carrying findings already answered the request before 0145.) The
  tab keeps `autoVerdictLine` for a held REQUEST_CHANGES (its `reasonText` is the findings', not the
  hold's); only a held APPROVE's line yields to the reason. This
  supersedes "a held verdict with nothing to post is a skip" for this one case only. Model text is
  made safe first (`safeReasonText`: no @-pings, no `<!--`, one line). Pinned by
  `verdict-strictness.test.ts`, `auto-post.test.ts`, `replies-check-pipeline.test.ts` and the SPA's
  `test/verdictStrictness.test.ts`.
- ⚠ **ENSEMBLE LIFTS ITS OWN AUTOMATIC BLOCK** (`loadLimnAutoBlockIds`, `LIFT_BLOCK_MESSAGE`). An
  automatic REQUEST_CHANGES is posted under the reader's account, so GitHub cannot tell it from the
  reader's own — and the gate used to hold every later APPROVE as `prior_review`, leaving a PR
  "changes requested" by Ensemble after Ensemble itself had judged the blockers fixed (PR 530, 2026-10-22). Now:
  - Ensemble's own block is identified EXACTLY by an earlier run's stored `auto_post.githubReviewId`
    whose `verdict.submitted` is REQUEST_CHANGES — ⚠ NEVER by the marker or body: a review the reader
    sent with the Post button carries the same marker and is THEIR judgement, never lifted.
  - While it is the reader's standing verdict: a wanted APPROVE goes out over it (GitHub supersedes
    the same user's request; `liftedBlock.how: 'superseded'`); a wanted REQUEST_CHANGES is held as
    `already_requested` ("Changes already requested by Claude’s earlier review.").
  - A run with NO blocker (`autoVerdictFor ≠ REQUEST_CHANGES`, computed whatever the auto-verdict
    switch says NOW — switching it off must not freeze a block Ensemble left) that does not land an
    APPROVE (held by impact, only warnings left, verdict switched off, a refused approve) DISMISSES it
    with "Claude's blocking findings are fixed." — after the run's review, inside the same claim, at
    the reviewed head, once, never retried. Success stamps the local review row `dismissed` and
    settles (`deps.settle`); a refusal (branch rules restrict dismissing) is recorded in GitHub's
    words (`dismiss_failed`). Recorded as `ClaudeAutoPostRecord.liftedBlock` (on the wire too); the
    tab prints "Lifted Claude’s earlier request for changes." / "Couldn’t lift …: <why>". A run whose
    only write is the lift (no review sent) is `posted` / `failed` by the dismissal alone.
  - ⚠ "No blocker IN THIS RUN" is not enough: every blocker BEHIND the block must be judged settled
    first. An earlier blocker this run's follow-up left `not_checked` (over the cap, unreported,
    carried — `unsettledEarlierBlockers`), or a blocker of the blocking run that never reached GitHub
    (only a posted finding is followed up, so nothing would ever judge it —
    `loadUnpostedBlockersOfBlock`), holds the lift: no dismissal, and a wanted APPROVE that would
    supersede the block is held as `already_requested`.
  - Cost: a DB pre-check (any earlier auto REQUEST_CHANGES on this PR?) gates the extra live review
    read, so an ordinary run reads nothing more.
- ⚠ **WITHDRAWING ENSEMBLE'S APPROVAL** (2026-11-04; `review/claude-review/approval-withdraw.ts`). An
  automatic APPROVE judges ONE head; it used to stay in force after a push and after a later run found
  problems (PR #591: approved at 312c22e, 3 warnings at 91482c8 posted as COMMENT, the approval stood
  until withdrawn by hand). Now a later RUN withdraws it; a push alone never does (below):
  - Ensemble's own approval is identified EXACTLY by an earlier run's stored `auto_post.githubReviewId`
    whose `verdict.submitted` is APPROVE (`loadLimnAutoApprovals`, the twin of `loadLimnAutoBlockIds`;
    a pair's claim row is the half without `viaPairReviewId`) — ⚠ NEVER by marker or body: a hand
    approval, or one sent with the Post button, is the reader's own and is never touched. Only while it
    is still the reader's standing review LIVE (`ownStandingReview` → `LIMN_AUTO_APPROVED`).
  - **Posting off ("Keep it in Ensemble") still withdraws** (gap 7, 2026-11-05;
    `auto-post.ts` `withdrawApprovalWhenKept`): an AUTO run with the workspace's auto-posting off posts
    nothing, but when it is at a NEW head, does not approve (the same `autoVerdictFor`, earlier points
    included), the PR is open, not a draft and still at that head, and Ensemble's own approval is the
    reader's live standing review, it withdraws it — the same claim, message and once-only rule, then
    `settlePrAfterWrite`. The run itself keeps no `auto_post` record (it stays kept in Ensemble); the
    approving run's `approvalWithdrawal` carries `byReviewId`. ⚠ A manual "Review only" run never writes.
  - **The run path (always on)**: a run (auto, or "Review and post") at a NEW head whose verdict is not
    APPROVE (`autoVerdictFor`, whatever the auto-verdict switch says now) dismisses it BEFORE its own
    review, with "Ensemble withdrew its approval: 3 warnings found at 91482c8." (blockers and warnings
    counted; none ⇒ "not approved at …"), then posts as before. The gate reads `LIMN_AUTO_APPROVED` as
    not the reader's: a REQUEST_CHANGES goes out, a new APPROVE supersedes it. A run at the SAME head
    never withdraws. Recorded on the later run as `withdrewApproval` (`withdrawn` / `withdraw_failed`);
    a run whose only write is the withdrawal is `posted` / `failed` by it alone, and `skipped` when an
    earlier claim already holds it.
  - ⚠ **THERE IS NO PUSH PATH** (removed 2026-11-05). A push alone NEVER withdraws Ensemble's approval:
    GitHub's own rule (a ruleset's `dismiss_stale_reviews_on_push`, or classic branch protection's
    "Dismiss stale pull request approvals when new commits are pushed") does that per repo/branch,
    and Ensemble must not override a repo that keeps approvals. The switch "Withdraw Ensemble's approval when
    new commits are pushed" is gone; `workspaces.withdraw_approval_on_push` (0165) is DORMANT. Old
    `approvalWithdrawal` records with `why: 'push'` still read and render.
  - ⚠ **THE CLAIM**: `approvalWithdrawal` on the APPROVING run's `auto_post` JSON
    (`{status: withdrawing|withdrawn|failed, why: push|run, headSha, message, byReviewId?, error}`),
    written by a `json_set` compare-and-set guarded by `json_extract(…) IS NULL` BEFORE the GitHub
    write. Whichever run claims first dismisses; another does nothing. A refusal (403/422) is
    recorded in GitHub's words and NEVER retried. Both fields ride the wire
    (`ClaudeAutoPostWire`); the tab prints the message (approving run) or "Withdrew Ensemble’s earlier
    approval." / "Couldn’t withdraw …: <why>" (`approvalWithdrawLines`). The replies pass does not
    withdraw (it runs at the same head). Pinned by `approval-withdraw.test.ts`.
- **AUTO RESOLVE** also answers an accepted REPLY (`reply_accepted`: the acknowledgement, then the
  resolve) and **AUTO PUSHBACK** posts one reply on a disputed one — § Replies to Ensemble's findings.
- **AUTO RESOLVE** (`claude-review/auto-resolve.ts`, called from `maybeAutoPostReview` after the post,
  whatever it did). ⚠ **ALWAYS ON since 2026-11-10, NO SETTING** — path A runs on every AUTO run while
  auto-posting is on (it was `autoResolve`, "Resolve Ensemble's threads once fixed", OFF by default; the
  JSON key is DORMANT: never read, dropped on the next write). ⚠ The ONE automatic resolve, a deliberate
  exception to bot-triage's "user-initiated only", scoped to ENSEMBLE'S OWN threads: an earlier finding
  posted INLINE whose thread root is by the account's login AND carries the marker (found by the stored
  comment id, else by path + the finding's text — a finding posted inside a review keeps no comment
  id), which THIS run's follow-up judged `addressed` / `no_longer_applies`, on an eligible PR. ⚠ The
  follow-up names the LATEST raise, and a re-raise is never posted itself, so the id is walked back
  along `prior_finding_id` (cycle-guarded) to the first inline-posted ancestor, whose row and thread
  are the ones claimed and resolved. Claim
  `claude_review_findings.auto_resolve` from NULL, reply "Addressed in abc1234." / "No longer applies
  as of abc1234." (footer + finding marker), THEN `setReviewThreadResolved` + `stampThreadResolved` +
  the PR change signal + settle. `auto_resolved_at` on success; a failure (reply or resolve) is
  recorded with GitHub's error and shown on the finding ("Couldn’t resolve automatically: …"), never
  retried. A thread not synced yet records nothing. ⚠ **THE HOW (2026-11-09)**: the reply reads
  "Addressed in abc1234: \<how\>" when the item has a one-line how (§ The one-line how), made safe by
  shared `stillOpenReasonText`. ⚠ **A thread the person ALREADY RESOLVED**: an `addressed` /
  `no_longer_applies` item with a how gets the REPLY ONLY (no resolve, footer "Checked by Ensemble's …
  review."), and only while no Ensemble reply (any Ensemble's marker) follows the person's last comment there
  (`limnRepliedAfterLastPerson`); same claim, record `alreadyResolved: true`. Anything else on a
  resolved thread records nothing.
- **RESOLVE MY ENSEMBLE THREADS WHEN ADDRESSED** (`autoPost.resolveOwnPrs` in the same overrides JSON,
  no column; ⚠ ON BY DEFAULT — absent reads on, a stored false is off; Settings → Auto review, outside
  the dimmed auto-post block). The SAME writer (`auto-resolve.ts`, path B) on the reader's OWN PR
  (`authorIsMe`, open, a draft too) after ANY succeeded run of theirs: auto, "Review and post"
  (both through `maybeAutoPostReview`), a manual "Review only" run (`runEnded`, fire-and-forget, both
  halves of a pair) and a replies pass of either trigger (`afterPass`). Independent of auto-posting
  and of auto resolve; path A (the workspace's auto resolve) wins when both hold. ⚠ Still
  `ownOnly`: never a teammate's Ensemble thread on the reader's PR, never a person's. Same statuses
  (`addressed` / `no_longer_applies` / `reply_accepted`), same claim of
  `claude_review_findings.auto_resolve` BEFORE the reply (shared with "Post reply", so never two
  replies), same never-retry, same settle + PR change signal (the open pane's live refresh
  re-reads the tab). The record carries `why: 'own_pr'`; the reply's footer is "Resolved by Ensemble's
  Claude review." (not the auto footer) above the finding marker, so `isLimnPostedComment` holds and
  it never counts as a person's answer. Not a model run: no budget gate, no route, no tier. Pinned by
  `auto-post.test.ts` (own PRs) and `replies-check-pipeline.test.ts`.
- **PATH C — ANY ENSEMBLE'S THREAD, ANY OPEN PR** (2026-12-16, the SAME setting, now labelled "Resolve
  Ensemble threads when addressed"; `auto-resolve.ts` `teamResolve`, run by `maybeAutoResolveFindings`
  AFTER paths A/B): the TEAM FOLD (`loadTeamReviewView`, the tab's own) over the reader's AND imported
  teammates' findings; every INLINE-posted point whose state is `addressed` / `no_longer_applies`, whose
  thread is still unresolved and whose ROOT comment carries the hidden marker (`rootIsEnsemble`, any
  poster) gets one reply ("Addressed in abc1234." + "_Resolved by Ensemble's … review._") then the
  resolve, under the reader's account. The PR is open and not bot-authored (drafts too). Same claim on
  the point's finding row (`auto_resolve`, compare-and-set BEFORE the reply), never retried; the record
  says `why: 'team'`. ⚠ Never a thread a person started (no marker, no write). The fold flags such a
  point `openOnGithub` until then, and the tab lists it under "Done, not resolved" (a blue dot, open by default).
- **ON A TEAMMATE'S WORD** (gap 13, 2026-11-05; `claude-review/teammate-resolve.ts`): the same
  setting closes the reader's own fixed Ensemble threads while the reader's Ensemble STEPS ASIDE (a teammate
  holds the commit). After each import of a PR's teammate reviews, sync KICKS (never awaits;
  `sync/teammate-review-hooks.ts`, bound at boot in `startAgenticBackground`) `maybeResolveOnTeammateWord`:
  the PR is the reader's own, open, not bot-authored, `resolveOwnPrs` on; an imported teammate review
  (`kind = 'teammate'`, a STATED head — never `headInferred`) AT THE PR'S CURRENT HEAD judged the
  thread root's comment id `a` / `x` in its `j=`, and that is the NEWEST teammate word on it at that
  head (a later `n` / `o` keeps it open); no succeeded run of the reader's own at that head finished
  after the post; the thread is rooted on the reader's own posted inline finding (`ownRunsOnly`,
  `findFindingThread`, followed into the reader's own continuation) and unresolved; the finding has
  no `auto_resolve`. Same claim-before-write, never-retry, one reply per thread then the resolve,
  stamp, settle + change signal. The reply: "Addressed in abc1234 (checked by Robin’s Ensemble)." /
  "No longer applies as of abc1234 (checked by Robin’s Ensemble)." — or, when that Ensemble's marker sent a
  how (`jr=`), "Addressed in abc1234 (checked by Robin’s Ensemble): \<how\>" — + "_Resolved by Ensemble._" + the finding
  marker; the name is the teammate's first name (else login), reduced to letters, digits and spaces.
  The record carries `why: 'teammate'`, `checkedBy: <login>`, `byReviewId` = the imported teammate
  review; the tab reads "Resolved automatically (checked by robin’s Ensemble)". ⚠ **THE TRUST GATE**
  (rule 2b): the import is display-only and accepts any marker, so the WRITE path accepts an `a` / `x`
  word only from a reviewer who is not a bot (`users.is_bot`, then `isAutomation` for the workspace)
  AND has write access, read LIVE (`GET /repos/{o}/{r}/collaborators/{login}/permission` is `admin` /
  `write`; any failure refuses; `TeammateTrustDeps.canWrite`). A refused reviewer's words are dropped
  and returned as `untrusted` + logged — never a resolve. An `n` / `o`-only reviewer is not checked
  (it can only hold). Pinned by `teammate-resolve.test.ts`.
- ⚠ **NEVER TWICE** (`selectFindingsToPost` + `alreadyOnGithub`, pure): a finding posts only when
  INCLUDED (an ignored one never does; the server's own `included: false` re-raise counts as
  `already_posted`), not already posted, and not on GitHub from ANY earlier run of
  the PR (manual or auto) — through the follow-up chain (`prior_finding_id`, walked back) or by
  fingerprint (same path, `similarTitles` — the settled-by-reply identity; it can over-match a new
  point with a similar title on the same file, which is the safe direction). An earlier run whose
  record is still `posting` (cut off by a restart) counts everything it tried as POSSIBLY POSTED,
  for good. Nothing left ⇒ `skipped` and no GitHub call: `already_posted` (+ `alreadyPostedFindingIds`,
  wire `alreadyPostedCount`) when the dedupe alone emptied it — shown as "Not posted automatically:
  all N comments are already on GitHub." — else `nothing_new`, shown nowhere. ⚠ EXCEPT the
  not-approved REASON (§ AUTO VERDICT → THE REASON): with the verdict on and no reason posted at this
  head yet, the reason goes out alone instead of the skip.
- ⚠ **WHAT IS ALREADY ON GITHUB — ONE ANSWER FOR THE TAB, BOTH POST ROUTES AND AUTO-POSTING**
  (`claude-review/posted-state.ts`, applied inside `getClaudeReviewById`; DB-only). Measured on PR 4
  of FINCO/ledger-metric-template (2026-10-14): GitHub answered an auto post's review POST with **422
  "An internal error occurred" AND PUBLISHED THE REVIEW**, so the run read `failed`; and a re-raise
  (`prior_finding_id`) of an auto-posted nit, which auto-posting rightly skipped, showed a Post
  button. The reader posted both again by hand. Three nets now: (1) the seam reads a failed review
  POST back (`post-seam.ts` `findLandedReview`: a review at the commit with EXACTLY the sent body,
  new since the attempt — then it carries on as a 201; ⚠ the body's hidden marker carries a
  per-ATTEMPT nonce, `<!-- pierre:claude-review v=1 a=<hex> -->`, so an earlier review with the same
  body — every summary-less review was the bare marker — can never be adopted and have this attempt's
  findings stamped onto it; every marker reader matches the PREFIX), and a 422 "internal error" is never a
  verdict refusal (`isVerdictRefusal`), so it is never retried; (2) on read, an unposted finding
  whose text is on a comment of Ensemble's (own login + marker) made since its run started and owned by
  no posted finding is STAMPED posted — ⚠ matched on the ANCHOR too: an inline thread's current line
  must be the finding's (skipped when GitHub reports none, or the comment sat on the file's first change
  with the fallback note), a PR-level comment must name `path:line`, so the same words on another line
  ("Unused import." twice) are another finding — (auto when the comment has the footer), and a `failed` /
  `partial` record is corrected to what GitHub took (`landedAutoPosts`); (3) an unposted finding
  whose chain has a posted finding, or whose text AND anchor match an older comment of Ensemble's that no
  sibling in its own run owns, carries
  `ClaudeFinding.earlierPost` (derived, never stored — stamping a re-raise would hand two rows one
  thread): the SPA shows it posted and linked (`effectivePost`), single Post answers `409
  AlreadyPosted`, Post review leaves it out, auto-posting counts it `already_posted`. Pinned by
  `posted-state.test.ts` (the exact timeline) and `post-seam.test.ts`.
- **REMINDERS ARE ALLOWED, ALWAYS MARKED** (user decision 2026-10-14). A finding already on GitHub (its
  own post OR `earlierPost`) keeps its "Posted automatically · <ago>" / "Posted earlier" chip linking the
  earlier comment, and offers ONE post action: **"Post reminder"** (never the normal Post;
  `lib/autoPost.ts` `canPostReminder`, editable run only). The single route takes an explicit
  `{ reminder: true }`: WITHOUT it an already-posted finding still answers `409 AlreadyPosted` (nothing
  double-posts by accident); with it on an unposted finding → `409 NotPosted`. The reminder's comment
  opens on `**Reminder:** first raised [on 12 Oct 2026](<permalink of the earlier comment>).`
  (`posted-state.ts` `reminderLead` / `findingCommentUrl`, riding as the comment's LEAD before any story
  lead), then the finding's text, the footer when there is one and Ensemble's hidden marker — so
  `isLimnPostedComment` holds. It is RECORDED BESIDE the original, never instead of it:
  `claude_review_findings.reminder` (migration `0110`, `ClaudeFindingReminder`; the latest one,
  earlier reminders' comment ids kept in `earlierCommentIds`, stored only) → the tab adds "Reminder posted
  · <ago>" linking it. `posted_at` / `github_comment_id` / `earlierPost` are untouched, so the follow-up
  chain, auto resolve and pushback keep reading the original thread; ⚠ every reminder comment is CLAIMED
  in `posted-state.ts`, or it would be stamped as the next run's re-raise's "lost post" (same text, same
  line, made after that run started). Bulk "Post review" and auto-posting still skip the finding. A reply
  on the reminder's own thread is not followed up (Ensemble's marker keeps it out of "other reviewers'
  threads" too).
- ⚠ **THE CLAIM BEFORE ANY WRITE, AND NO RETRY.** `claude_reviews.auto_post` is written by a
  compare-and-set from NULL (`status:'posting'`, the finding ids it will try) before GitHub is
  touched, so a second call or a restart can never post the run twice. After a 201 nothing throws:
  findings are stamped through `markReviewPosted` with `posted_auto = true`
  (so the existing Post buttons read "Posted" and the manual route's `postedAt == null` filter never
  re-sends them), the record settles to `posted` / `partial` / `failed` + the FIRST error, then
  `settlePrAfterWrite` (no expectation — a comment changes no PR state). A failure is never retried:
  the Claude Review tab prints "Couldn’t post automatically: …" under the band's verdict, and each
  finding's own Post stays. While a run is `posting` (≤ `AUTO_POST_LOCK_MS`, 10 min, so a crash cannot lock it
  for good) both manual post routes answer `409 AutoPostInProgress`.
- **STORY GAPS** (`ticket-review/auto-post.ts`): posted ONLY on the member PR the run names as the
  owner (`owner_pr_id`, Claude's `expectedIn` — the manual button's target); NO owner ⇒ not posted.
  The owner's OWN workspace decides (switch, kind, scope) and it must pass the same PR rules. ONE
  collated comment per target PR — its gaps, then its "Not asked for" entries under their own heading
  — through `postStoryGapsComment` (`ticket-review/post-item.ts`, the manual route's own function): the
  SAME synchronous claim, the same in-claim re-read, `postedInChain` and the Superseded check, so a
  click and an auto post cannot both land; every item in it is stamped with the one comment id and a
  "Not asked for" entry records it too. Never twice across runs: the item's own / inherited
  posting (`prior_item_id`), plus any earlier run's item with the same `ticketItemMatchKey`. Only
  the ticket's LATEST succeeded run posts (`not_latest`). "Not asked for" items have no row: they post
  on the member that did them (`prId`), and their postings live on `ticket_reviews.auto_post.
  notRequested` keyed `prId|folded title`; an earlier run's entry is CARRIED onto the newer record,
  never re-posted. Story check shows "Posted automatically · 2 hours ago" and the failure line.
- **On screen.** A finding's / item's posted chip reads "Posted automatically · <time ago>"
  (`lib/autoPost.ts` `postedChipLabel`, `lib/ticketReview.ts` `postedLabel`); the band's meta row
  says "Posted automatically · …" once (`reviewPostedLine`). Pinned by `claude-review/auto-post.test.ts`,
  `ticket-review/auto-post.test.ts`, `auto-settings.test.ts` and the SPA's `test/autoPost.test.ts`.
- ⚠ **Side effects worth knowing** (by design, not fixed here): the review is the reader's, so GitHub
  clears the reader's outstanding review request on that PR, and the reader's own comments count as
  the reader acting for My Turn's ball rule.

## Severity labels on posted findings (2026-10-27)

Every comment Ensemble posts for a finding LEADS with the finding's severity as a bold word:
`**Blocker**`, `**Warning**`, `**Nit**`, `**Question**` (praise is never posted, so it has none).

- **Inline comment:** the word on its own line, then the body (`**Warning**\n\n<body>…`).
- **PR-level comment:** the word, then ` · ` and the file reference that comment always named
  (`**Warning** · \`src/x.ts:42\``), replacing the old bare bold reference. A finding with no file
  gets the bare word. A comment with no severity (the ticket review's story-gaps comment) keeps the
  old shape.
- **Order:** severity lead, then any reminder / story lead, then the body; the footer and the hidden
  `FINDING_COMMENT_MARKER` stay last and unchanged, so `isLimnPostedComment` still holds.
- **One owner each** (`packages/shared/src/limn-severity.ts`): `limnSeverityLabel` (the word),
  `limnSeverityLead(severity, {tag?, ref?})` (the line; `tag` is an extra part such as a provider
  name on a paired post: `**Warning** · Codex`), and **`severityForPostedFinding(finding)`**: the
  review's own severity, and nothing else. ⚠ It is never ML-graded (§ Ensemble findings are bots).
  The builders (`post-review.ts` `findingCommentBody` /
  `prLevelFindingBody`) take `severity` on the finding (`PostReviewFinding.severity`, optional) and
  call the seam. Replies (accept, pushback, resolve, manual reply) get no label.
- **The reply note** (2026-11-08): every INLINE finding comment (`findingCommentBody`, the first
  comment of an Ensemble thread, auto or manual) ends with `THREAD_REPLY_NOTE` ("_Replies will be picked up
  in the next Ensemble check._") after the footer, before the marker. PR-level finding comments and every
  reply Ensemble writes inside a thread never carry it. `parsePostedLimnFinding` strips it as one of its
  italic notes. Comments posted before it are never edited.
- ⚠ **Matching comments posted before and after the label.** `finding-thread.ts` compares a thread
  root's START with the finding's text; it accepts the start with or without a leading severity line
  (`stripLimnSeverityLead`). `posted-state.ts`'s PR-level match needs the backticked `path:line`,
  which both shapes carry. Everything else matches on the marker or the stored comment id.
- **In Ensemble:** the PR details pane shows the same word as a chip (`LimnSeverityChip`, the ML badge's
  shape, `vendorInk` colours) on a thread that is one of Ensemble's posted findings (the Changes tab's
  collapsed pill, every `ThreadCard` header incl. the Review tab) and on such a PR-level
  comment (Activity tab). It reads `ThreadDetail.limnSeverity` / `PrCommentDetail.limnSeverity` from
  GET `/api/prs/:id` (`db/limn-finding-severity.ts`: the finding's stored comment id = the thread's
  ROOT comment or the PR comment, its latest reminder's comment, else `findFindingThread`; severity
  through the same seam). No request of its own, no migration.

## Ensemble findings are bots (2026-11-01)

Ensemble posts findings under the reader's own GitHub account. Those comments are counted as a BOT,
one per poster ("Ensemble · alice"), beside CodeRabbit and Copilot, and never as the person's own
activity.

- **What counts** (shared `limnFindingPost(body)`, `packages/shared/src/limn-severity.ts`): the
  finding marker (`<!-- pierre:claude-review-finding`) PLUS a severity lead (`**Warning**` …) or a
  reminder lead (`**Reminder:**`), on an inline or PR-level comment, by ANY author, manual or
  automatic. ALSO an inline thread ROOT with the marker and no lead (`{ threadRoot: true }`): a
  finding posted before leads existed (2026-10-27) — the bot's, with NO severity. NOT a finding:
  replies (never a root), pushback, review bodies and auto verdicts, CI, Sonar, dependency and ticket
  "story check" posts, and a lead-less PR-level comment.
- **Ensemble's REPLIES are the bot's too** (gap 1, 2026-11-05; shared `isLimnThreadReply(body)`): a
  review-thread REPLY carrying ANY Ensemble marker (`<!-- pierre:claude-review…`) outside a quoted `>`
  line — a pushback, an acknowledgement / resolve reply, a "Still open:" reply, a "Post reply" of a
  drafted answer — is stored under the poster's `limn:` bot like a finding (sync `attribute`, the boot
  reconcile, and `upsertLocalReply`'s instant row via `limnReplyAttribution`). Every Ensemble reply writer
  emits a marker (auto-resolve + manual "Post reply": the finding marker; pushback: the pushback
  marker; still-open: finding + still-open). So no Ensemble reply is a person's reply in My Turn (bot set),
  derived thread state (`derive-thread-state.ts`, fixture 10), the replies pass (`humanReplies`
  already flags it `fromLimn`), or the re-review trigger (`newestReviewCommentTimes` /
  `loadReviewThreadsForReview` skip a non-root Ensemble reply — a teammate's "Still open:" never starts
  another review). A thread ROOT's author is unchanged by a reply. Everything else on GitHub (review
  bodies, PR-level non-finding posts, a person's own reply) stays the person's.
- **Identity**: a synthetic `users` row per poster, login `limn:<login>` (`:` is impossible in a
  GitHub login, so it never collides and is NEVER sent to GitHub), `is_bot` pinned, no node id,
  display name "Ensemble · <login>" (`db/limn-bots.ts` `ensureLimnBotUser`). Its `workspace_reviewers`
  row is kind `'pierre'` (vendor label "Ensemble"), role `'review'`, automated, written once with `DO NOTHING`
  (`ensureLimnReviewerRow`); `classifyReviewer` step 0 gives a `limn:` login the same verdict.
  ⚠ `REVIEW_BOT_KINDS` never gains `'pierre'` (the benchmark never ships Ensemble).
- **The true poster**: sync stores the comment under the bot (`author_id`) and keeps the person in
  `limn_posted_by_user_id` (migration `0151`). The event actor, search author and thread root
  (`original_commenter_id`) follow the bot. A body edited to drop the marker goes back to its person
  on the next walk (both columns are in the conflict `set`). The boot reconcile
  (`reconcileLimnFindingAuthors`, after `ensureLocalAccount`) applies the same rule to stored rows.
- ⚠ **Every "own post" check reads the TRUE author** (`trueAuthorId(t)` = `coalesce(limn_posted_by,
  author_id)`): `isLimnPostedComment`, finding replies, posted state, `findFindingThread`, the
  severity chip, auto-post's "did I take part". (NOT My Turn or the Feed: they count only what the
  reader did in person — BACKEND.md § My Turn.) So auto-resolve, pushback and
  reminders keep working, and the reader's OWN Ensemble posts still never trigger their auto review. A
  teammate's Ensemble findings are a review bot's comments, so they DO count for a re-review.
- **A bot everywhere**: never moves the ball in My Turn or in Chronology's "People" view (it does in
  "People + bots", BOTTLENECKS.md § Two views), the Bots side of the Feed, hidden on the Timeline, a
  `u<id>` row in Bots Monitoring with its own `bot-detail:<id>` tab. Since 2026-11-08 a person's
  reply in a thread rooted on your Ensemble finding does NOT summon you (your thread set is you alone).
- **Severity** is the lead's, never the scorer's: ML-SEVERITY.md § Ensemble findings.
- **Bulk bot-thread resolve** (`getResolvableBotThreads*`) leaves Ensemble threads out; auto-resolve owns
  them.
- ⚠ **A person is never classed a bot by Ensemble's marker**: `reviewerEvidence` drops Ensemble-marked text
  before fingerprinting, and a `'pierre'` fingerprint is ignored for any non-`limn:` login. The boot
  reconcile deletes untouched `'pierre'` rows on real people.
- **In the SPA**: a `limn:` login is never a profile link (`profileUrl` returns null); its name reads
  "Ensemble · alice" and its card names the poster. The severity badge on an Ensemble label says "From
  Ensemble's review." with no confidence. The old single `'pierre'` row in Bots Monitoring is gone (the
  vendor drill-down routes answer 400 for it).

## Ensemble's actions are bots (2026-11-08)

Owner rule: **"Everything Ensemble does on my behalf is not me."** The finding rule above is now the rule
for EVERY GitHub write Ensemble makes under a person's account: reviews and approvals, the empty wrapper
review GitHub makes around a reply or a standalone comment, story-check / CI / Sonar comments, the
"@dependabot rebase" request, AI Fix / conflict / Implement commits, auto-merge and Dependencies
merges, and PRs Ensemble opens. Each is the poster's `limn:<login>` bot; the person is kept beside it.
⚠ **One exception (owner decision 2026-11-11): Implement story / Fill gaps.** Its push writes as the
READER (no ledger row, no `Ensemble-Run:` trailer), so the PR and its commit are the reader's own and count
like any PR of theirs, auto review included (docs/STORY-BUILD.md § Push → "The reader's PR").

- **Whose is a write (`github/write-origin.ts`)**: every exported write in `github/mutations.ts`, the
  Ensemble posts in `review/post-review.ts`, the git push (`coding/git.ts` `PushTarget.origin` +
  `limnCommits`) and the team-claim status take a REQUIRED `origin: WriteOrigin` — `'reader'` (a plain
  button with the reader's own words or decision: Approve, Merge now, a typed reply, a reaction,
  "Update branch", "Merge all") or a `LimnWriteOrigin` (`limn`: `auto` · `policy` · `reader_pressed`,
  the account, repo, PR, the person, the source run). An Ensemble write runs through `limnWrite`, which
  CLAIMS a ledger row before the call and settles it `done` with GitHub's ids (or `failed`) after. The
  content rule: a plain comment route posting a body with an Ensemble marker is Ensemble's (`originForPostedBody`).
  The seam's posts carry `PostReviewArgs.limn` / `PostFindingArgs.limn` (`LimnPostContext`).
- **The ledger, `limn_actions`** (migration `0180`; DATA-MODEL.md): one row per write, `kind` shared
  `LimnActionKind`, unique `(account_id, kind, claim_key)`. The review id of a reply's wrapper comes
  back from the mutation (`pullRequestReview { fullDatabaseId }`), a standalone comment's from
  `pull_request_review_id`. AI Fix, Implement and the conflict resolver record the commits they push
  (one `push` row per sha); a rebase records none (rebased commits keep their authors). GitHub's
  update-branch merge commit is recorded when the auto-merge runner adopts it (`isOurUpdateMerge`).
- **The commit trailer**: every commit Ensemble creates ends `Ensemble-Run: <ref>` (`ai-fix/12`,
  `story-build/4`, `conflict/<session>`, `auto-merge/7`; shared `withLimnRunTrailer`), so any install
  knows it.
- **ONE resolver** (`db/limn-bots.ts`: `commentIsLimn`, `reviewIsLimn`, `commitIsLimn`,
  `prLimnRoles`): a row is Ensemble's when (a) its id / sha is in the ledger, (b) its body has an Ensemble
  marker outside quoted lines, (c) it is an EMPTY COMMENTED review whose every inline comment is
  Ensemble's (`review_comments.review_database_id`, from the fat query's `pullRequestReview`), or (d) a
  commit carries the trailer. A merge / an opening moves only when GitHub names the same person the
  ledger does.
- **Where the person goes**: `reviews.limn_posted_by_user_id`, `commits.limn_pushed_by_user_id`,
  `pull_requests.limn_merged_for_user_id` (beside `merged_by_id` = the bot) and
  `limn_opened_for_user_id` (beside `author_id` = the bot). Events, search rows and thread roots follow
  the bot. ⚠ "Is this mine" reads `trueAuthorId(table)` / `trueMergerId` (`db/true-author.ts`,
  DB-free): team standings, the teammate import, own-PR gates (auto fix, auto post, claims, story build).
  `isLimnPostedComment` also takes the reader's own `limn:` login as theirs.
- **The `limn` lane** (shared `ActorLane`, label "Ensemble"): `resolveActorLanes` puts every `limn:` bot
  there first. `PERIOD_METRICS_SCHEMA_VERSION` = 3.
- ⚠ **SWITCHED BY `config.limnAttributeAll`, ON by default since 2026-11-08 (`LIMN_ATTRIBUTE_ALL=false` only for a fresh test DB — never turn it off on a database it has run on).** Off, sync
  keeps the finding-era rule (findings and marked replies only) and writes no `limn_*` column; the
  ledger, the trailer and `review_database_id` are recorded either way. It flips together with the
  history: `reattributeLimnRows(accountId, { prIds? })` applies the same rule to stored rows
  (idempotent, ONE transaction). With the flag on, the boot reconcile uses the wide rule too. Past AI
  Fix commits (no sha stored then) are never guessed.
- **The history backfill** (`db/limn-history-backfill.ts`; boot job `kickLimnHistoryBackfill`, after
  listen, never awaited, ONLY with the flag on — off, the narrow rule would hand the rows back):
  1. it SEEDS the ledger from the records Ensemble kept — `claude_reviews.posted_review_id` (review),
     `claude_review_findings.github_comment_id`, `ticket_review_items.posted_comment_id`,
     `claude_still_open_posts.comment_id`, `auto_merge_requests` 'merged' + Dependencies
     `merge_landed` (ONE merge row per PR), Dependencies `result_sha` and Implement's
     `pushed_commit_sha` (push), Implement / new-branch AI Fix PR numbers (open_pr), and each
     Dependencies `rebase_request` matched to the reader's exact "@dependabot rebase" comment on that
     PR within 2 minutes. Claim key `history:…` (a push `sha:<sha>`, the live key), `detail` 'history';
  2. the WRAPPER RULE BY TIMING: an empty COMMENTED review of the READER's whose id no stored comment
     names, with an Ensemble comment of theirs on the PR within ±2 s and none of their own words in that
     window, gets a `review_wrapper` row (a teammate's wrappers wait for sync's exact rule);
  3. `reattributeLimnRows` in batches of 100 PRs with a yield between them.
  Done is recorded in `instance_meta` (`limn_history_backfill:v1:<accountId>`); a run past its 10-minute
  limit records nothing and the next boot carries on. On a copy of the dev DB (8 s): 2,725 ledger rows;
  1,071 reviews moved (596 of the reader's marked, 51 of a teammate's Ensemble, 424 wrappers — 346 beside a
  marked comment, 78 beside an unmarked finding the ledger names), 322 comments, 161 merges, 1 commit;
  the three My Turn "pushed since" cards (#444, #449, #455) went; a second run moved nothing.
- **Not yet**: the instant local stamps (`upsertLocalReview`, `markPrMergedLocally`) still write the
  reader until the next walk.

## Teammates' reviews (2026-11-03)

The reader and a teammate both run Ensemble on the same repos. A review the TEAMMATE'S Ensemble **posted to
GitHub** (summary + finding comments) joins the reader's AI Review tab as part of ONE review (below,
§ One review). A review a teammate kept in their own Ensemble never reaches GitHub, so it is never shown.

- **The tab's team layout** (2026-11-04; SPA only, `lib/teamReview.ts` + `components/TeamReviewLayout.tsx`;
  docs/FRONTEND.md § The AI Review tab → Team layout). On NOW (never on a past review):
  - **Latest review by each person** (`standingRows` over `teamView.standings`; "Where this PR stands"
    until 2026-11-17): one row per Ensemble reviewer, newest first, in the same columns as Reviews on
    this PR — "You · Comment · 17 Nov 14:14 · 1c66251", "Robin · Approve · 9 Nov 14:04 · abd62e3". ⚠ The
    row reads THE PERSON'S NEWEST REVIEW (2026-11-17; it read what GitHub holds, so a withdrawn Request
    changes of 10 Nov hid a Comment of 17 Nov on the head, PR 223735): `latest`, or `inForce` when it is
    newer. PR 221269 (2026-11-10): robin-dunn's Ensemble commented, then its replies pass APPROVED; a
    replies pass is never imported as a teammate row, so only `inForce` carries it. The loader reads the
    commit of an Ensemble review from its marker (`StandingGithubReview.markerHead`, `inForce.headSha`,
    `ClaudeReviewWithdrawal.headSha`). An EARLIER Request changes still in force is the ONE thing from
    GitHub's state kept: a flagged line under the row ("Request changes in force · 10 Nov 10:08 ·
    2105faf"); an earlier withdrawn verdict is not shown there. It replaces the single verdict: the summary shows none while it is on
    screen.
  - **Findings by their state now, across every review** (`teamFindingRows` over
    `teamView.allFindings`): an open point is a queue row in its severity's group (Blocker, To fix,
    Question, Minor); a closed one is in **Done** (closed by default), its open item saying why
    (`closedReason`: "Resolved on GitHub", "Robin’s review found it addressed · 4 Nov"). ⚠ "Resolved
    on GitHub" counts only when the resolved thread is the point's NEWEST raise: a later re-raise
    (the latest run's, unposted) keeps the point open with its actions ("Post reminder"). EVERY row names
    who raised it (`raisedByLabel`): "You", "Robin", "You and Robin", plus the model only when the
    raising review was a Claude + Codex pair ("You · Codex", "You · Claude + Codex"). EVERY ROW IS THE
    READER'S OWN FINDING CARD (docs/FRONTEND.md § Team layout). Only the reader's own findings of the
    latest run keep Post / Reword / Ignore; every other row keeps Copy, and a teammate's open point also
    "Post reminder" (§ A reminder of a teammate's finding) — ⚠ never on the reader's OWN PR, where no
    card offers a reminder (2026-11-10).
    An ignored point is left out unless it is a latest-run finding (its card shows it ignored).
  - **Reviews on this PR** (§ The review tab's history).
- **One review** (`review/claude-review/team-view.ts`: `foldTeamReview`, pure; `loadTeamReviewView`
  reads its inputs; wire `ClaudeReviewResponse.teamView`). The reader's latest review and every
  teammate's posted review read as ONE until their findings are settled:
  - **The newest review leads** — the summary heading the tab; the VERDICT shown follows § Standing
    verdicts (a Request changes still in force outranks a newer, milder review). A teammate review posted after the reader's latest run finished (or
    with no run of the reader's) heads the tab: "Robin's review", its verdict, "Posted on GitHub", its
    summary (without Ensemble's "_Posted automatically by Ensemble’s … review._" footer,
    `withoutAutoPostFooter`). The PR tab label carries no verdict pill. A run of the reader's that is queued or running is the newest work. A FAILED run or a
    skip (`review_mode = 'skip'`) reviewed nothing, so the reader's latest run that DID review
    competes in its place (`lastReviewedAt`; none ⇒ the teammate leads) — the tab
    and the Overview card agree, and so does the review count. The reader's older review stays in
    Reviews on this PR. ⚠ **THE RULE IS ONE PURE FUNCTION, `teamReviewLead(own, newestTeammateAt)`**
    (team-view.ts): `foldTeamReview` and the states batch both call it — never fork it.
  - **The Open PRs column and the Pending cards follow the same lead** (`POST
    /api/claude-review/states` → `ClaudeReviewPrState.teammateLead`, `persist.ts`
    `foldTeammateLeads`): ONE extra batched read for every listed PR's NEWEST teammate review
    (`db/teammate-reviews.ts` `newestTeammateReviewsForPrs`, the fold's `newest`: posted time, ties
    to the higher id), then `teamReviewLead` against the reader's latest full run (the pair's
    status for a Claude + Codex pair; `at` = finished, else created). `teammateLead = {reviewId,
    login, name, avatarUrl, verdict, postedAt, reviewedHeadSha, headMoved}` is set ONLY when the
    teammate leads; every other field stays the reader's own, so auto holds, AI Fix and team claims
    read exactly what they did. A PR with NO run of the reader's but a teammate review is listed
    (`reviewId: null`, `status: 'succeeded'`, no `trigger` / `summary` / `ranOn` / `fix`) so its
    column is not blank. An auto-review hold still replaces the entry (`withAutoHolds`): the
    reader's queued run is the newest work. No open-findings count rides it (that needs the full
    fold, per PR) — the surfaces show the verdict, attributed, and none of the reader's older counts.
  - **A teammate's finding is in the one Findings list** while its GitHub thread is UNRESOLVED and no
    later review judged it settled: the LATEST follow-up item naming it (directly, or through the
    reader's re-raise chain along `prior_finding_id`, or — for a twin matched only by spot — the
    reader's OWN finding at the same spot the item judged, when the teammate posted before that
    review ran) is not `addressed` / `no_longer_applies` / `reply_accepted`; with no such item, the
    reader's current thread judgement of its thread is not `addressed`. ⚠ A finding with NO thread
    (PR-level, or a comment that mapped to no thread) also drops out when the reader's latest
    SUCCEEDED, non-skip review ran after it, at a DIFFERENT head, and does not raise it again —
    otherwise a non-author teammate's PR-level point (never in the follow-up's prior set) could
    never leave. The same head means the reader's Ensemble only disagreed: the point stands. Each is
    labelled with the teammate's name and avatar.
  - **The same point shows once, naming both**: one of the reader's latest-review findings that
    re-raises it (`prior_finding_id` chain), or sits on the same path within 3 lines with a similar
    title (`similarTitles`, the auto-post dedupe's fingerprint; two PR-level points match on the
    title alone), carries "You and Robin"
    (`alsoRaisedBy`); two teammates on the same thread or spot fold into one entry naming both.
  - ⚠ A VIEW ONLY. Own-only readers (caps, budget, posting, the follow-up chain) never read it.
    Teammate findings are never rewritten: no Post, Re-post, Reword or Ignore; Reply / Resolve are on
    the GitHub thread (the path opens it in Changes). The ONE write is the reader's own reminder.
  - **The review count** (`teamReviewCount`, pure; `teamView.reviewCount`): ONE line in the run
    section (the right-hand column when wide), "4 Ensemble reviews so far · 1 by Robin". FULL reviews
    only: the reader's own SUCCEEDED runs (`kind IS NULL`; a skip ran no review and is left out; a
    Claude + Codex pair counts ONCE, by `pair_id`) plus every imported teammate review, per poster.
    A replies pass never counts; a run in flight or failed does not either.

- **The hidden metadata** (shared `packages/shared/src/limn-review-meta.ts`): every posted review
  summary ends in ONE marker, `<!-- pierre:claude-review v=1 a=<nonce> h=<head> k=auto|manual|replies
  [s=pair] p=<provider>[,<provider>] m=<model>[,<model>] e=<effort|->[,…] d=<verdict> lv=<Ensemble version>
  [j=<comment id>:<a|n|x|o>,…] [lift=1] -->` (`j=`: § Judgements travel with a post, `o`: § Still-open
  points; `lift=1`: § Lifting a teammate's block).
  Built ONLY by `limnReviewMarker` in `review/post-seam.ts` (head, verdict and version filled there;
  `PostReviewArgs.limnMeta` carries run kind, pair and runs — `review/claude-review/post-meta.ts`
  `limnMetaForReview` for the manual Post and auto-posting; a replies-pass outcome sends `k=replies`).
  Read ONLY by `parseLimnReviewMarker`, which tolerates a legacy post (no keys beyond `v`/`a`: every
  field null). Values are reduced to `[A-Za-z0-9._:@+/-]`, no `--`, ≤ 80 characters. No secrets, no
  paths, no names. `k` is how the RUN started (an auto run posted by hand is still `auto`).
- **The import** (`db/teammate-reviews-import.ts` `importTeammateReviews`, called at the end of
  `sync/upsert.ts` `persistPr` AFTER its transaction, when a review body carries the summary marker;
  non-fatal): a GitHub review with the summary marker whose author is NOT the account's own login (and
  not `k=replies`) becomes a `claude_reviews` row with **`kind = 'teammate'`** (migration `0160`):
  status `succeeded`, `trigger` always `'manual'`, cost and tokens NULL, `posted_review_id` NULL (the
  provenance readers key on it), `posted_at` = submitted time, `source_user_id` = the teammate,
  `source_review_node_id` = the GitHub review (the idempotency key; partial unique index), `teammate`
  JSON (`TeammateReviewRecord`: run kind, pair, runs, Ensemble version, the GitHub review id,
  `headInferred`, `unlabelled`). Summary = body without the marker; verdict = `d=`, else the review
  state; provider/model/effort from the first run (`model` `''` on a legacy post). Its findings are
  the teammate's Ensemble FINDING comments (`limn_posted_by_user_id` = the teammate, a thread root or a
  PR-level comment, never a reminder or a reply), keyed on the comment node id: severity from the
  lead (none ⇒ stored `warning`, named in `teammate.unlabelled`, served as null), path/line from the
  thread (inline) or the lead's reference (PR-level), body without lead, notes, footer and marker
  (`parsePostedLimnFinding`), `included` false, `posted_at` / `github_comment_id` /
  `posted_comment_kind` from the comment. A comment belongs to the poster's Ensemble review submitted at or
  just before it (+60 s); a comment no longer there leaves the review. The head is `h=`; on a legacy
  post, the PR's newest synced commit at the post time (`headInferred`). A legacy post with no text
  and no finding is skipped.
- ⚠ **Every reader that means "the reader's own runs" leaves these rows out.** `kind IS NULL`
  already does (latest review, latest succeeded, listAll, hasReviewAtHead, settle/retry/failed-auto
  at head, carry, follow-up `loadPriorReviewForFollowUp`, replies anchor, team-claim record,
  getUnseenOwnAiReviews, the auto sweeper's runs). A reader with no kind filter
  uses `db/teammate-reviews.ts` `ownRunsOnly(cr.kind)` / `ownFindingsOnly(crf.reviewId)`: the tab's
  `history`, Open PRs states (`getLatestReviewStates`), posted-state reconcile, earlier-runs chain
  (`loadEarlierRuns`), usage-lockout boot read (`failedRunsSinceLastSuccess`), post contexts (→ 404),
  draft and finding writes (no-op), chat history, the AI usage
  report, the first-landing "a review ran" check, `listClaudeReviewsByRepo`, and the own posted
  findings of `isLimnPostedComment`. Readers left as they are, on purpose: by-id reads (a teammate row
  read by id is a normal view), `auto_post`/`team_claim`/`ticket`/`follow_up`/`thread_assessments`
  readers (all NULL on a teammate row), the severity chip (`limn-finding-severity.ts`: the lead's
  word, same either way), delete paths and account erase (they must include them).
- **The follow-up anchor** (`db/teammate-reviews.ts` `latestFullReviewAtOrBefore`): the latest
  succeeded full review, the reader's OWN or a TEAMMATE'S, that read the given head or a commit of
  the PR committed no later (by synced commit times). The own-only chain stays
  `loadPriorReviewForFollowUp`. Wired for ONE case only, the PR AUTHOR'S own review (§ Follow-up on
  the previous review → The author's own review); the writers never act on a teammate's thread there.
- **The auto-post dedupe** (`auto-post.ts` `loadEarlierFindings`) reads every teammate's imported
  finding as ON GITHUB (any id: a row may be imported after the run started), so a re-raise of one,
  or the same point found again, is never posted a second time.
- **The wire**: `ClaudeReviewResponse.teammateReviews: ClaudeTeammateReview[]` (newest first;
  `db/teammate-reviews.ts` `listTeammateReviews`) and the fold over it, `teamView` (§ One review, above).
  Never in `review` / `history`. The SPA's `components/TeammateReviews.tsx` (the lead summary) has no
  Post, Re-post, Delete or auto-post control; their findings use the reader's own card (Copy, Post
  reminder). The point carries the card's fields (`side`, `diffAnchorId`, `suggestion`, `postedAt`,
  comment id/kind, `reminder`, `remindable`; docs/API.md § Team review), all from the import's rows —
  no GitHub call. A teammate's title / body: the comment text split at its first sentence
  (`postedFindingDisplay`; Ensemble posts a finding's body, never its title).
- **A teammate on an old Ensemble** (2026-11-05; docs/TEAM-REVIEW.md § 12): the `lv=` each import stores
  (`ClaudeTeammateReview.limnVersion`) is read by ONE rule — shared `isLimnBelowTeamMinimum` against
  `MIN_TEAM_LIMN_VERSION` (`limn-review-meta.ts`, semver order by `compareLimnVersions`; prerelease <
  release). For each teammate's NEWEST review on the PR that is older, the tab's status slot shows one
  line (`lib/teammateReviews.ts` `teammateVersionLines`, `TeamReviewLayout.tsx`
  `TeammateVersionNotes`): "Robin is on Ensemble 0.1.188 — update for still-open replies and claim
  fixes."; no `lv=` or an unreadable one reads "an older Ensemble". Words only — nothing acts on the
  version. Raise the constant when a release changes how Ensemble installs on one team cooperate.

### A reminder of a teammate's finding (2026-11-04)

"Post reminder" on a teammate's OPEN point (`POST /api/claude-findings/:id/post {reminder: true}` with
the teammate finding's id; `review/claude-review/teammate-reminder.ts` `postTeammateReminder`) posts the
point again AS THE READER: their own Ensemble finding comment (finding marker, severity lead, so
`isLimnPostedComment` holds and sync re-attributes it to `limn:<reader>`), led by the SAME line as the
reader's own reminders (`reminderLead`: "**Reminder:** first raised [on 4 Nov 2026](<teammate's
comment>)."). The teammate's comment and thread are never edited, replied to or resolved.

- **What may be reminded** — ONE rule, `team-view.ts` `teammatePointRemindable`, on the SAME fold the
  tab shows (`loadTeamReviewView`): the entry is the teammate's own point (one folded under the reader's
  re-raise carries the reader's card instead → `409 NotOpen`), still OPEN, its comment id synced. The
  wire's `ClaudeTeamPoint.remindable` is the same predicate. Another account's / unknown id → 404.
- **Where** — inline on the line GitHub shows the teammate's thread on NOW (not outdated), at the PR's
  SYNCED head (the teammate's review head may be older); else a PR-level comment naming the file. The
  seam refuses a live head past the synced one (`409 HeadMoved`, nothing written). The text is the
  stored body; a trailing ```suggestion block goes as the finding's suggestion (`splitTrailingSuggestion`).
- **Recorded exactly like the reader's own reminder**: `markFindingReminder` on the teammate's finding
  row (`claude_review_findings.reminder`; the import never writes that column, so a later walk keeps
  it). posted-state.ts already reads every run's reminders, teammates' rows included, so the comment is
  CLAIMED and never read as a lost post. No claim-before-write, as for own reminders (the button is
  disabled while posting); the SPA refetches through `invalidateAfterPrWrite`.

### Standing verdicts (2026-11-04)

The VERDICT the Open PRs card, the Pending card and the AI Review tab pill show follows GitHub's own
rule, not "newest review leads". Per Ensemble reviewer (the reader, each teammate whose Ensemble posted):

- Their **verdict in force** is their newest DECISIVE synced review (`reviews.state` approved /
  changes_requested; commented and pending never replace one; a dismissed newest one stands for
  nothing) — when that review is an Ensemble review (it carries the summary marker, or it is one of the
  reader's posted runs by `posted_review_id` / `auto_post.githubReviewId`). A later decisive review of
  theirs that is not Ensemble's replaced the Ensemble verdict. A teammate's Comment never lifts the reader's
  Request changes; neither does the reader's newer UNPOSTED run (GitHub still holds the old one).
- The surface shows the **strictest in force** (`blocking`: the newest Request changes still
  standing, anyone's) when the review it leads with is not that one, and names **who reviewed last**
  beside it ("Latest: Robin · Comment · 4 Nov"). Nothing blocking ⇒ the newest review leads, as
  before (`teamReviewLead`). A run of the reader's in flight still shows as running.
- ⚠ ONE FOLD, `team-view.ts` `teamStandings` (pure). The states batch reads it through
  `loadTeamStandingsForPrs` (a fixed number of batched reads for every listed PR, DB only) →
  `ClaudeReviewPrState.standing`; the tab reads the same loader → `teamView.standings`. The SPA picks
  the block in ONE place, `lib/claudeReviewColumn.ts` `standingBlockShown` (`reviewCellFor`,
  `leadFinishedAt`, `leadCurrency`, `reviewTabPill`). Own-only readers (auto holds, caps, posting,
  the reader's own `summary` counts) are unchanged.
- Example (PR 203001): the reader's Claude + Codex pair asked for changes on 3 Nov and it was
  posted; Robin's Ensemble commented on 4 Nov. Shown: "Request changes" with "Latest: Robin · Comment ·
  4 Nov". Dismissing the reader's review on GitHub lifts it.
- **A WITHDRAWN VERDICT STAYS VISIBLE** (2026-11-09, PR 221270; migration 0183). `withdrawnVerdict`
  (pure, beside `teamStandings`): a reviewer's most recent DECISIVE Ensemble review — Approve / Request
  changes, or a dismissed one — when it was DISMISSED, even after a later Comment became their newest
  (`dismissed` stays "the newest was dismissed"). Its verdict comes from the dismissed body's marker
  `d=` (never the GitHub state, never guessed: no `d=` ⇒ null); its time, who and reason from the
  synced ReviewDismissedEvent (`reviews.dismissed_*`); its commit from the marker's `h=`. →
  `ClaudeReviewStanding.withdrawn`. Since 2026-11-17 the tab's "Latest review by each person" does
  not read it (the row is the newest review); "Reviews on this PR" shows the withdrawal through
  `teamView.decisions` ("Approve (withdrawn)", "dismissed" when a person did it or it is unknown,
  `reviewOutcomeWord`; the reason is on GitHub). ⚠ Ensemble reviews only: a person's own
  dismissed review is never read as Ensemble's.
- **DECISIONS NO ROW SHOWS** (`teamDecisions` / `loadTeamDecisions` → `teamView.decisions`): every
  synced Ensemble review that is a DECISIVE replies pass (marker `k=replies` + `d=APPROVE` /
  `REQUEST_CHANGES`; a Comment never) or DISMISSED, with the list row it belongs to (the reader's run
  by GitHub review id, a teammate's imported review by node id) and its withdrawal. "Reviews on this
  PR" marks that row "Approve (withdrawn)", gives the reader's replies pass its verdict, and lists a
  teammate's decisive replies pass as a DECISION-ONLY row (nothing to open; a link to GitHub). ⚠ The
  teammate importer still skips replies passes: they never become `claude_reviews` rows.

### Judgements travel with a post (2026-11-04)

A posted review's marker carries `j=<comment id>:<a|n|x|o>,…` (≤ `LIMN_META_MAX_JUDGED` = 50 ids; a =
addressed, n = not addressed, x = no longer applies, o = still open — § Still-open points): what this review found about earlier Ensemble
findings ON GITHUB, keyed by the finding comment's databaseId. Built by `post-meta.ts`
`loadJudgedForPost` (DB only, never throws) for the manual Post and auto-posting, from the run's
follow-up items whose prior finding is posted (the reader's own and a teammate's; `reply_accepted`
counts as addressed, `partly_addressed` / `reply_disputed` as not, `not_checked` is left out) and
from its thread judgements of threads ROOTED on an Ensemble finding (`addressed` / not; `unclear` left
out) — and, since 2026-11-05, a STILL-OPEN judgement (`o`) of any thread, a person's too (§ Still-open
points). The follow-up wins for the same comment. The import stores the parsed list on the teammate
row (`teammate.judged`, no migration: it is part of the marker record) and serves it as
`ClaudeTeammateReview.judged`. Without it, the reader's Ensemble learns of a teammate's judgement only
when the thread is resolved or replied to. An older post has no `j=`: nothing is assumed.

**The how travels too (`jr=`, 2026-11-09).** Beside `j=`, `jr=<comment id>:<base64>,…` carries each
entry's one-line how (the follow-up item's `how`, else its explanation's first sentence; a thread
judgement's `reason`), UTF-8 then standard base64 without padding — an alphabet that cannot close the
comment — only for ids `j=` names, within `LIMN_META_JUDGED_REASONS_CHARS` (6,000; later reasons are
left out whole). Shared `limnJudgedReasonsValue` / `parseLimnJudgedReasons`; the parse is tolerant
(a malformed entry is dropped, never the outcome) and the text is untrusted: one line, ≤ 120
characters, made safe again before any post. An Ensemble from before it ignores the key. Stored as
`teammate.judged[].reason`. Pinned by `limn-review-meta.test.ts`.

### Every finding (2026-11-04)

`teamView.allFindings: ClaudeTeamPoint[]` (`team-view.ts` `foldAllTeamFindings`, pure) lists every
point on the PR once: the reader's runs (a re-raise chain is one point, shown from its newest raise;
an older run's never-posted finding is left out; the latest run's ignored ones are flagged), and every
teammate's posted finding. Who raised it (`author`), which model (`providers`: the pair's
`sourceOf`, else the run's provider; a teammate pair's comment lead tag, stored at import as
`teammate.findingProviders`), and its state now: resolved on GitHub (its thread), else the NEWEST
judgement — the reader's follow-up, the reader's thread judgement, or a teammate's posted `judged`
entry — else open; a re-raise newer than a judgement keeps it open. The same point raised by several
reviewers (the chain, the same thread, or the same spot) is ONE entry, the reader's first, the rest in
`alsoRaisedBy`. Order: open first, then newest. Shapes: docs/API.md § Team review.

### A teammate's standing block (2026-11-04)

Besides the PR author's review (§ Follow-up on the previous review → The author's own review), the
reader's run follows up EVERY teammate's Ensemble review whose Request changes is still in force
(`teammate-anchor.ts` `loadStandingBlockAnchors`, through `teamStandings`). Its findings — a pair's
Codex half's too, they are in the posted comments — join the follow-up as CARRIED items
(`mergeStandingBlocks`), less those the reader's Ensemble already settled. With no previous review at all,
the newest block anchors (`follow_up.teammate` names its poster). The writers never act on those
threads (`ownOnly`), and the run's post carries its judgements back (`j=`). Team claims are per commit,
so a teammate's standing block never holds a NEW head; the same head stays held as before. A failed
read costs the block only.

### Lifting a teammate's block (2026-11-04)

Once the reader's Ensemble finds every point behind a teammate's standing Ensemble Request changes settled, it
may DISMISS that review and post its own (`review/claude-review/teammate-lift.ts`, wired into
`auto-post.ts`, so it runs for an AUTO run and a manual "Review and post" — never the Post button).
The reader's OWN block is the other path (§ Auto-posting, the lift).

- **ALWAYS ON since 2026-11-10, NO SETTING** (the owner: "this is how Ensemble works fundamentally. We
  limit approves based on impact anyway"). Before, two opt-ins per workspace, both OFF by default
  (`teamLiftConsent` / `liftTeammateBlocks` in `workspaces.auto_post_settings`; both JSON keys are now
  DORMANT: never read, dropped on the next write). What stays: (a) THE BLOCKED SIDE'S CONSENT —
  `lift=1` in the marker of a review that reader's AUTO-POSTING sends (an auto run, or "Review and
  post": Ensemble's own computed verdict), imported as `teammate.liftConsent`; written on every such post
  now. ⚠ The manual Post button NEVER writes it: the person chose that verdict and body, and a review a
  person chose is never dismissed. ⚠ Nor does a post whose comments leave out a BLOCKER its verdict
  counts (`blockersAllInPost`: the blocker was already on GitHub from an earlier post, so the re-post
  omits it yet still requests changes): the other side reads the points from the post's own comments
  only. A post from before 2026-11-10 made without the opt-in carries no consent: only THE AWAY PATH
  lifts it. (b) The lifting side's setting is gone: every reader's Ensemble lifts a consented block.
- **The rule** (`teammateLiftHold`, pure, first failure decides): not the reader's own PR; the
  block is a teammate's (never the reader's — standings `you: false` AND the live login); still in
  force (DB standings, then the LIVE review list: the poster's newest decisive review is this
  CHANGES_REQUESTED); never tried before (`teammate_lift` NULL); the LIVE body carries ENSEMBLE'S SUMMARY
  MARKER (a person's typed review is never dismissed) and `lift=1`; the reader's run has no blocker and
  no own earlier blocker left unjudged; the run is at the PR's CURRENT head (the live head; a moved
  head fails the post); and EVERY POINT is settled.
- **The points** (`pointsBehindBlock`): the blocking review's findings the verdict counts — every
  blocker, warning and unlabelled finding, plus each nit / question the READER'S `approveLeftovers`
  does not let stay open. A pair's Codex-half comments are in the posted review like any other. ⚠ FAIL
  SAFE: a review whose comments hold no blocker, warning or unlabelled finding is NEVER lifted (no
  points): its block rests on something the comments do not show. One with no findings is never lifted.
  **Settled** = the point's NEWEST follow-up word that HOLDS AT THE HEAD BEING LIFTED (`wordsAtHead`;
  `not_checked` never counts) is `addressed`, `no_longer_applies` or `reply_accepted`. ⚠ A code
  judgement holds only at the commit it read (a push can undo a fix): a word from a run at another head
  never counts, and a later off-head word clears an earlier one; only a `reply_accepted` (a settled
  discussion) holds across heads. The standing-block loader uses the SAME fold, so a point not settled
  at this head is sent to this run's follow-up again — the dismissal message and `j=` describe a check
  made at that commit (§ A teammate's standing block).
- **The writes**, inside the run's auto-post claim: the reader's review goes out — APPROVE when the
  auto verdict and its gate allow it (§ Auto-posting, rule 3), else COMMENT; always sent, because its
  `j=` carries the judgements to the teammate's Ensemble. Then, only once it LANDED: ⚠ **CLAIM BEFORE WRITE**
  — `claude_reviews.teammate_lift` on the teammate's imported row (migration 0164, JSON
  `TeammateLiftRecord`) goes NULL → `dismissing` by compare-and-set, so one teammate review is
  dismissed at most once by any run; then the REST dismissal with "Ensemble (alex) checked all 3 points are
  addressed at 70cc9b5." (`teammateLiftMessage`); then `dismissed` (the local `reviews` row stamped
  dismissed) or `failed` with GitHub's words. ⚠ **NEVER RETRIED** — a 403 (no write access, dismissal
  restricted by branch protection) stays `failed`. The run's record copies it
  (`ClaudeAutoPostRecord.liftedTeammateBlocks`, on the wire): the tab prints "Dismissed robin's request
  for changes: every point is addressed." / "Couldn't dismiss robin's request for changes: <why>"
  (`teammateLiftLines`). The teammate review serves it as `ClaudeTeammateReview.lift`. The post settles
  the PR (`settlePrAfterWrite`) as every auto post does.
- **THE AWAY PATH (2026-11-10)** — no opt-in on either side. A block is a candidate with `why: 'away'`
  when (b) is off or (a) is absent, and: the run WANTS an APPROVE (`autoVerdictFor` with the auto verdict
  on — so the auto-verdict switch gates it); every DB-side condition above except the consent; and THE
  TEAMMATE IS AWAY (`teammateAwayHold`, pure): no teammate review of theirs at the head
  (`claude_reviews.kind='teammate'`, `source_user_id`) and no `team_claim_seen` line of theirs there
  (`teammateSeenAtHead` — a block posted AT the head is itself "reviewed this commit"), and the newest
  thing seen from THEM (`teammateLastSeenMs`: imported Ensemble reviews' `posted_at`; `reviews` /
  `review_comments` / `pr_comments` with `author_id` = them (by hand) OR `limn_posted_by_user_id` = them
  (their Ensemble), on any PR of the account; `team_claim_seen.line_at` by login; account-scoped — a person
  active by hand is not away) is older than **`TEAMMATE_AWAY_AFTER_MS` (4 h, the one constant)**. LIVE, before
  any write: `liveLiftCheck(…, nowMs)` with `why: 'away'` skips the consent read but requires
  `k=auto` in the LIVE marker (`not_auto` otherwise; the DB side reads the imported
  `TeammateReviewRecord.run`) — a manual Post / "Review and post" is the person's judgement and is
  never dismissed this way — and holds
  (`teammate_active`) on any COMMENTED review of theirs after the block inside the window (no
  `submittedAt` = recent; `AutoPostDeps.liveReviews` now carries it), and `AutoPostDeps.liveTeamLines`
  reads both `ensemble/review-*` contexts at the head — any line by them, or an unreadable read (null; the
  default returns null under VITEST), holds it. After the verdict gate an away candidate survives only
  when `verdict.submitted === 'APPROVE'`, and the dismissal runs only when the APPROVE LANDED as one (a
  refused approve re-sent as a COMMENT dismisses nothing). Same claim (`teammate_lift`, now with
  `why: 'away'`), same never-retried write, same settle. ⚠ THE AWAY PATH'S POINTS are every counted
  finding (`countedFindings`: blocker, warning, unlabelled, and leftovers not allowed) across ALL of the
  poster's imported Ensemble reviews on the PR (`kind='teammate'`, same `source_user_id`), unioned with the
  block's own (whose `pointsBehindBlock` fail-safe still applies): the consent path leans on the poster's
  `blockersAllInPost` for a block resting on an earlier blocker, and the away path has no poster side.
  `loadStandingBlockAnchors` therefore also sends the poster's EARLIER Ensemble reviews' findings to the
  follow-up, so each can be judged. Message `teammateAwayLiftMessage`: "Ensemble (alex)
  checked all 3 points are addressed at 70cc9b5. robin's Ensemble has not reviewed it and has been away for 5
  hours." — the "Ensemble (x) checked " lead keeps `isLimnDismissalMessage` true on every Ensemble, an older one
  included. The run's record carries `liftedTeammateBlocks[].why = 'away'`; the tab says "Dismissed
  robin's request for changes: every point is addressed and robin's Ensemble is away."

## Still-open points (2026-11-05)

**Why (PR FINCO/ledger-metric-frontend#454, local 207912):** a teammate's Ensemble auto review posted COMMENT
with "Not approved: Claude didn’t approve. The change is sound and close to ready to merge, with one
open point from the previous review." Its marker judged all 9 earlier comments `:a`, it posted no
inline comment and reopened nothing — the PR author could not find the "open point" anywhere. RULE:
every open point an Ensemble review holds is LOCATABLE: recorded, said on its thread, and listed for the
author. And the prose may not name an open point that is not recorded.

- **A PR-LEVEL finding** (posted as a PR comment, no thread) gets ONE "**Still open:** <reason>" PR
  comment linking it, at most once per finding EVER (§ Replies → PR-level findings).
- **THE JUDGEMENT** (shared `still-open.ts`, ONE rule): a follow-up item `not_addressed` /
  `partly_addressed` / `reply_disputed` on an earlier Ensemble finding (`isStillOpenFollowUp`), or a thread
  judgement whose comment holds up (`valid` / `partly_valid`) and is `not_addressed` /
  `partly_addressed` (`isStillOpenThread`) holds a point OPEN. The reason is the judgement's own
  (`reason`, else the first sentence of `explanation`). Nothing new is stored on the run: it is
  derived from `follow_up` and `thread_assessments`.
- **THE MARKER: `o`** (`limn-review-meta.ts`). A posted review's `j=` carries a still-open judgement of
  ANY thread's root comment — a person's too, not only an Ensemble finding — as `o` (`post-meta.ts`
  `judgedOutcomeOfFollowUp` / `judgedOutcomeOfThread`; other outcomes stay Ensemble-finding-only).
  ⚠ **BACKWARD COMPATIBLE BY CONSTRUCTION:** it is written as TWO tokens, `<id>:n,<id>:o`. Every Ensemble
  before it parses `^(\d{1,20}):([anx])$` and keeps the FIRST entry per id, so it reads `n` (not
  addressed — what it already understood; a person's comment id matches none of its findings and is
  ignored) and skips the `o` token; the new parser lets `o` upgrade that `n` (never an `a`/`x`) and
  skips any other unknown code. The 50 cap counts ids, not tokens, on both. The reason does NOT
  travel in the marker (its alphabet is too small): it is the "Still open:" reply on the thread.
- **IN THE APP (2026-12-01, PR 250816).** The AI review tab's Findings fold (`team-view.ts`
  `foldAllTeamFindings`) reads replies-pass and COVER rows' items as judgements too (before, only
  full reviews: a cover's `not_addressed` never reached it), and a thread resolved on GitHub no longer
  closes a point whose NEWEST judgement holds it open: `{kind: 'open', resolvedOnGithub: true}`,
  "Resolved on GitHub · still open". "Reviews on this PR" reads a HELD verdict as what GitHub got
  (`ClaudeReviewSummary.postedVerdict`, from the auto-post record, compared to the RUN's verdict —
  `wanted` is already lowered by an open earlier point): "Comment (approval held)".
- **ON GITHUB** (`review/claude-review/still-open.ts` `maybePostStillOpen`, called by
  `maybeAutoPostReview` when the run went down the posting path — `stillOpenAfterPost`: posted /
  partial, or skipped `nothing_new` / `already_posted`; a run kept in Ensemble, an ineligible PR, a moved
  head or a failed post writes nothing). It acts only when the PR's synced head is the reviewed head.
  WHICH THREADS (`stillOpenCandidates`): a follow-up item with a thread (`item.threadId`), the reader's
  own or a teammate's Ensemble finding — `reply_disputed` ONLY on a RESOLVED thread (gap 2,
  `candidate.disputed`): on an unresolved one the ONE pushback reply (auto-pushback.ts) answers it, and
  pushback never writes on a resolved one, so there it is said like any other open point; a thread judgement of a PERSON'S thread or a teammate's Ensemble thread —
  never another review bot's (`authorIsBot` and no Ensemble root). A pair: both halves, the later half's
  word wins. THE PER-THREAD RULE (`planStillOpen`, pure):
  - **unresolved** → ONE reply, as the reader: `**Still open:** <reason>` (≤ 240 chars, two sentences
    at most, no pings, no HTML comment — `stillOpenReasonText`) + the auto-post footer + the FINDING
    marker + `<!-- pierre:claude-review-still-open v=1 h=<head> [r=1] [c=<id>] -->`. At most one per
    thread per HEAD: this account's `reply:<node>:<head>` claim, or ANY Ensemble's marker with `h=` = this head.
  - **resolved, never reopened** → the reply (unless one is there at this head), then `unresolveReviewThread`
    (the manual unresolve's mutation), `stampThreadResolved(…, false)`. ⚠ **REOPEN AT MOST ONCE PER
    THREAD, EVER**: this account's `reopen:<node>` claim, AND any comment on the thread whose marker says
    `r=1` — so a SECOND Ensemble (a teammate's, or the reader's on another machine) sees the first reopen on
    GitHub and never reopens it again. ⚠ A failed reply leaves the thread RESOLVED (the reopen claim is
    spent: `failed`, "The reply failed…") — Ensemble never reopens a thread without saying why.
  - **resolved, reopened once already** → a WARNING or BLOCKER starts ONE new inline thread about the
    same point (`ctx.review.postFinding`: on the thread's line when not outdated, else the re-raise's
    anchored line, else the seam's file-first-change / PR-level fallback), led by its severity: "This
    point is still open. It continues [an earlier thread](…#discussion_r<root>), which was reopened once
    already." + the reason + `c=<root comment id>`. Once per thread, ever: the `escalate:<node>` claim,
    or ANY Ensemble comment on the PR whose marker carries that `c=`. A nit, a question, or a point with no
    known severity (a person's comment) is left as it is — no reply spam. A new thread refused because
    the head moved wrote nothing: its claim is released. ⚠ A CONTINUATION (its own root carries `c=`)
    is never continued again (`escalatedBefore`): one new thread per point, ever.
  - ⚠ **THE READER'S OWN PR (decision D2, `facts.ownPr` = `prAuthorIsAccount`)**: never `unresolve`,
    never a new thread. The reply only: once per head on an unresolved thread, ONCE EVER on a resolved
    one (`repliedBefore`: any Ensemble's still-open marker on the thread, or any `reply:<node>:*` claim).
  - ⚠ **A THREAD THE READER RESOLVED (decision D4, 2026-11-09; `facts.resolvedByReader`, from
    `review_threads.resolved_by_login` = the account's login, kept only while GitHub's live read still
    says resolved)**: NOTHING — no reply, no reopen, no new thread, on any PR. The reader's resolve is
    their decision; Ensemble shows what is still needed and the row's "Post still open" posts it (§ The
    one-line how). The reason posted anywhere is the item's how first, its explanation on an older row.
  - ⚠ **READ GITHUB LIVE BEFORE WRITING (gap 3)**: when the synced facts plan a write, ONE small GraphQL
    read of that thread (`deps.liveThread`: `node(id)` → `isResolved`, its last 100 comments, and the
    PR's thread roots for `c=`), outside any transaction, is folded in (`mergeLiveFacts`: reply-at-head,
    reopen and continuation are the UNION of both readings; `resolved` is GitHub's live word) and the
    plan is made again — so two Ensemble installs at one head that have not synced each other do not both reply,
    reopen or continue. A disputed point found UNRESOLVED live is left to the pushback. ⚠ A FAILED read
    writes nothing: a `read:<node>:<head>` row, `failed`, "Nothing written: couldn't read the thread on
    GitHub first (…)", and that thread is not tried again at that head (`result.unread`).
  - ⚠ **CLAIM BEFORE EVERY WRITE, NEVER RETRIED** — `claude_still_open_posts` (migration `0170`): ONE
    row per claim, `INSERT … ON CONFLICT (account_id, claim_key) DO NOTHING` BEFORE the GitHub call
    (the unique index IS the compare-and-set), then `posted` (+ `comment_id`) / `failed` (+ GitHub's
    words). Composite FK onto `pull_requests` (cascade); erased; in `accountScopedTables()`. No
    transaction spans a fetch. After any write: the PR change signal + `settlePrAfterWrite`.
  - The reply is Ensemble's word, never the person's: shared `limnFindingPost` reads the `**Still open:**`
    lead as `{stillOpen: true}`, so sync stores it under the `limn:<poster>` bot (it never counts as a
    person's answer and never returns the ball); the teammate import skips it (never a finding);
    `deriveThreadState` ignores a still-open-marked comment as a reply (fixture
    `09-limn-still-open-reply-is-not-a-reply.json`). The NEW thread IS a finding (severity lead +
    finding marker): a teammate's Ensemble imports it as one.
  - **CONTINUATIONS ARE FOLLOWED (gap 8).** THE MAPPING lives on GitHub: the new thread's ROOT carries
    `c=<earlier root comment id>` (this account's `escalate:<node>` row also keeps the new root's
    `comment_id`). ONE pure reader, shared `continuationThreadMap(comments)` → earlier thread id → its
    continuation (thread roots only, the oldest continuation wins, chains followed). Its readers:
    finding-replies.ts `loadFindingThreadContexts` (the follow-up of the reader's own finding) and
    auto-resolve / auto-pushback follow the reader's OWN continuation (`followOwnContinuation`: root by
    the account's login with Ensemble's marker) — a teammate's continuation is their Ensemble's thread, judged as
    one; db/review-threads-for-review.ts sends a continued non-own thread ONCE, as its continuation
    (its id, place and state; the earlier thread's comments, then the continuation's — an own-rooted
    continuation included); `getThreadJudgements` moves a still-open word from the earlier thread to its
    continuation unless the continuation has a newer word of its own — so the Overview "Still open"
    list and My Turn (db/still-open-threads.ts, unchanged) follow it. No migration.
  - ⚠ An auto-post test passing its own `deps` gets NO still-open writes unless it passes
    `stillOpenDeps` (`maybeAutoPostReview`'s 4th argument) — real GitHub is never reached from a test.
- **THE PROSE GUARD** (`open-point-prose.ts`). The prompt (`prompts.ts` FINDINGS_AND_FINISHING, shared
  by Claude and Codex — `codexReviewSystemPrompt` derives Codex's from it; the user prompt and
  `prompt-golden.json` are unchanged) says: "Do not write in the summary that a point is still open,
  outstanding or unresolved unless you report it: as a finding, or as a followUp item or a thread with
  'not_addressed' or 'partly_addressed'." Then, deterministically, `manager.ts` (every run, every
  provider) and `pair-consolidate.ts` (the pair's merged summary): when the run records NO open point
  (`runHasOpenPoints`: no finding but praise, no still-open follow-up item or thread judgement),
  `withoutUnbackedOpenPoints` cuts the clause that claims one ("…, with one open point from the previous
  review." → "The change is sound and close to ready to merge."), drops a sentence that is only the claim,
  and drops a bullet that claims one. A recorded open point leaves the text as written. The stored
  summary IS the guarded one, so the tab, the post and a teammate's import agree.
- **THE "NOT APPROVED" LINE** (`auto-verdict.ts` `minorTail`, `findingsNotApproved(…, earlierOpen)`):
  with no blocker or warning open, the tail names held-open points — "1 earlier point is still open." —
  instead of "No findings are open." (`EarlierOpen.total`, one per thread; auto-post and
  `notApprovedForView` both pass it). ⚠ Since decision D1 (2026-11-05) a still-open point of KNOWN
  severity also holds the VERDICT (§ Auto-posting → AUTO VERDICT): "Not approved: 1 earlier warning is
  still open."; an earlier blocker requests changes.
- **SURFACED FOR THE AUTHOR** — ONE read, the thread cards' batch (`POST
  /api/claude-review/thread-judgements`, `getThreadJudgements`): each judgement may carry
  `stillOpen: ClaudeThreadStillOpen {by, reason, at, headSha, severity, path, line, threadResolved}` —
  the NEWER of the reader's own word (the fold's thread judgement, or the newest follow-up item on a
  Ensemble finding) and a TEAMMATE'S (`teammateStillOpenWordsForPrs`: every imported teammate review's
  `j=` entry matched to the thread's ROOT comment databaseId, its reason from that Ensemble's newest
  "Still open:" reply on the thread). A teammate's later `a` lifts the reader's older still-open and
  the reverse (`newerStillOpenWord`). A thread only a teammate's Ensemble judged is listed with
  `teammateOnly: true` (validity/addressed read valid / not addressed). ⚠ `currentThreadAssessmentsForPrs`
  itself is NOT changed: it feeds the next run's carry and the check's plan, which must never adopt a
  teammate's word as the reader's own; the teammate layer is applied on read, for display.
  - **Review tab + Changes**: a teammate's still-open wears ONE pill "Robin’s Ensemble: still open"
    (`claudeThreadMarker.ts` `stillOpenLabel`, `ClaudeThreadPills`) and its reason line reads "Robin’s
    Ensemble: still open — <reason>". The reader's own still-open reads in the existing pills.
  - **PR Overview → AI review card**: "Still open (N)" (`PrOverviewAiReview` `StillOpenList`,
    `stillOpenPoints`), unresolved first: path:line (a link through PrDetail `showThread`), whose
    Ensemble, "resolved on GitHub" when it was resolved again, and the reason. ⓘ explains.
  - **My Turn** (`db/still-open-threads.ts`, joined into the `own_thread` promotion in `getMyTurn`):
    on the reader's OWN open PR, a thread an Ensemble holds open becomes the `own_thread` card (it replaces
    an "Unanswered thread" card for the same thread — one card per thread, and `onePerPr` still
    applies), `since` = the judgement, `own.stillOpen {by, reason, severity}`, heading "Robin’s Ensemble:
    still open on src/x.ts", the reason on the card. THE BALL RULE, state-derived
    (`stillOpenOwesAuthor`): only while the judgement was made at the PR's CURRENT head, the thread is
    unresolved, and the author has not replied on it since (an Ensemble post never counts). Dismissible like
    every My Turn row (subject: the thread). Gated on `config.aiEnabled`.

## Chat about a review

After a review **succeeds**, the reader can ask Claude about it: ONE **thread** per review
(the "Chat about this review" section: full width under the AI Review tab's queue, above CI check and
SonarCloud, COLLAPSED by default), which covers the whole review. The per-finding
threads' route (`?findingId=`) still answers, for threads stored before the button was removed, but
nothing on screen opens a new one. Agentic like the rest of Claude Review. Host:
`review/chat-agent.ts`, reached as `ctx.review.chat` on the core `AgentContext`. Product:
`review/claude-review/chat.ts`. SPA: `components/ClaudeReviewChat.tsx` +
`hooks/useClaudeReviewChat.ts`. Table: `claude_review_chat_messages` (core `0073`).

- **AN AGENT THAT MIRRORS THE REVIEW'S MODE.** A worktree review's questions are answered with
  Read/Glob/Grep on a worktree checked out at the **REVIEWED** head (`review.headSha`), never the
  PR's current one; a diff-only review's are answered with **no tools**. The SDK's `tools` base set,
  `allowedTools` and the deny list all say the same thing, and **Bash is denied outright**
  (`chat-agent.test.ts` pins it). Same model as the review (a retired model falls back to the
  default), same credential ladder (`applyClaudeReviewAuth`; env mutation only under the review's
  own concurrency-1 rule AND no review in flight — `chatMayApplyAuthEnv`), its own per-turn budget
  `REVIEW_CHAT_BUDGET_USD` (default $1) and low turn caps (`REVIEW_CHAT_MAX_TURNS` 8,
  `REVIEW_CHAT_DIFF_ONLY_MAX_TURNS` 2). A plain answer is free text — no MCP tool (an "explain
  these" turn is the exception, below).
- **THE GROUNDING IS THE WHOLE REVIEW, FENCED.** PR title + description, verdict + summary, every
  finding (severity, file, line, body, the reader's reword, suggestion, hunk), the user story and its
  assessment, the follow-up record, the diff (`ctx.review.prepareReview`, cached 10 minutes per
  review) and the thread's earlier turns — each block inside a per-turn nonce fence
  (`pickReviewNonce`). A finding thread names its finding (`F3`) and carries only its own turns.
- ⚠ **THE TRANSCRIPT IS REBUILT SERVER-SIDE FROM STORED ROWS.** The client sends only the new
  question, so it cannot inject an earlier "assistant" turn. At most 8 prior turns and 40k
  characters, oldest dropped first (`trimmedTurns` on the answer); the grounding is never trimmed.
- ⚠ **A MOVED HEAD.** `gh pr diff` reads the CURRENT head, so once the PR has moved past
  `review.headSha` no diff is sent: the findings' own hunks (and, in worktree mode, the files at the
  reviewed commit) are what the answer reads, and the thread shows one line: "Answers are about the
  reviewed commit; the PR has moved on."
- **COST GATES** (the sprint-chat pattern): one answer per ACCOUNT at a time, the slot claimed
  SYNCHRONOUSLY before the first await (`409 Busy` otherwise), a process cap of 2, the
  `recordAiUsage({seam:'agent', feature:
  'claude_review_chat'})` for any turn that cost money — answered or not. Nothing is stored unless an
  answer came back; then the question and the answer are stored together.
- **Never carried across reviews**: a new review of the same PR starts with empty threads; an older
  review's threads stay readable when that review is picked from history.
- **SPA.** The section starts COLLAPSED (2026-12-14): its title is the show/hide button
  (`ReviewSection toggle`, the shared chevron) with a muted count ("2 pinned · 4 messages",
  `chatHeadingCount`). The thread's one DB read (the stored turns) runs on the FIRST EXPAND — the
  thread component mounts only while open — and nothing is fetched while it is shut; the heading's
  message count only observes the cache (`enabled: false`). Its words are about the whole review
  ("Chat about this review", "Ask about this review"); nothing names the item open in the queue.
  ⚠ Every thread of a review shares ONE mutation
  key (`claudeReviewChatAskKey(reviewId)`) read through `useIsMutating`/`useMutationState`, so a tab
  switch mid-answer cannot offer a second billed POST, and the completed turn is written into the
  thread's cache in the hook-level `onSuccess`, never a `mutate()` callback. A thread reopened while
  the server is still answering polls every 4s until the answer lands. Ask EMPTIES the box at once
  and the question shows as the pending turn (read off the shared mutation's variables), with the
  shared `RegenProgressBar` easing under it while Claude answers.
  ⚠ **"Could not load this conversation." means NOTHING TO SHOW** (`chatThreadLoadFailed`: error AND
  no data), with a Try again button. A failed BACKGROUND re-read (after an answer, the 4s poll, a
  remount) keeps React Query's data but sets `isError`; reading `isError` alone printed the line under a
  thread whose answer had landed (reported 2026-11-06). An answer with no cached thread SEEDS it
  (`mergeChatAnswer`) rather than being dropped. ⚠ **THE ROOT CAUSE was a passive observer**: the AI
  Review tab reads the same thread key with `enabled: false` (to link `#123` refs in answers), and it
  used `skipToken`, which each render wrote onto the SHARED query — so the re-read after every answer
  (`invalidateQueries`, which fetches with the query's own options) rejected with "Missing queryFn".
  Every observer of the thread now carries the real queryFn and gates on `enabled`
  (`claudeReviewChatQueryOptions`); never `skipToken` on a key another mount fetches. Pinned by
  `apps/frontend/test/reviewChatLoad.test.ts`.
  **Who said it**: the reader's turns sit RIGHT in a `bg-ui-sel` bubble under "You"; answers sit LEFT
  on the AI surface (`bg-ai-surface`, `border-ai-border`) under the provider + model in `text-ai-signal`.

### Add to chat — "explain these" (migration `0095`)

The AI Review tab's open item, when it is an AI finding of the chat's own run (`ChatPinTarget`,
`ReviewQueueEntry.chat`), and every not-done / partly-done story item of a ticket review
(`TicketReviewParts.tsx` `ItemAction`, PR pane only) carry **Add to chat** ("In chat" once pinned; the
card form of `FindingRow` keeps it too). Threads, SonarCloud issues and CI checks have NO button: the
server pins only `finding` and `story_item` (owner decision 2026-12-14: no backend change). It pins
the item to the review chat as a pill (removable) and EXPANDS the chat; Ask then sends the pins, and ONE agent run
answers with ONE CARD PER PIN (what it means, why it matters, where, what would fix it). Pure half:
`review/claude-review/chat-explain.ts`; SPA pins: `store/reviewChatPins.ts`.

- **THE CLIENT SENDS REFERENCES ONLY** — `{kind:'finding', findingId}` or `{kind:'story_item',
  ticketReviewId, itemId}` (`parsePinRefs`: ids and nothing else, duplicates collapse, more than
  `CLAUDE_REVIEW_CHAT_MAX_PINS` (10) REFUSES rather than cuts). The server reads each item's text
  itself (`resolveChatPins`): a finding must belong to THE review being chatted about; a story item
  must belong to one of the account's ticket reviews that this PR is on (a member, or the PR that
  started it). Anything else 404s before any agent call. Pins ride the GENERAL thread only.
- **STRUCTURED, VALIDATED ANSWER.** The run gets one extra in-process tool, `submit_explanations`
  (`mcp__chat__submit_explanations`; never in the `tools` base set, Bash still denied, 4 extra turns)
  and succeeds ONLY by calling it. The model answers each pin by its prompt handle `P1…Pn`;
  `validateExplanations` drops a card naming any other ref or a pin twice, keeps PIN order and
  stamps the SERVER's label (never model text). No surviving card = `502 NoAnswer`, nothing stored,
  the turn still metered. A pin with no card is said so under the cards.
- **STORED ON THE SAME ROWS.** The user row carries `pins` (refs + the server's label at ask time,
  so history reads the same after a finding or run is gone); the assistant row carries
  `explanations` AND a markdown rendering in `content`, which is what a later turn's transcript reads
  (`pairTurns` also appends the pins' labels to the question).
- **PINS LIVE IN MEMORY, PER PR** (never storage, the URL or the server until Ask). A finding pin
  also carries its review run and shows only on that run's chat (`pinsForChat`), so picking an older
  run hides — never mixes — them. The buttons render only while a review chat is MOUNTED for the PR
  (`registerChat`, on mount — a collapsed chat counts), and a press expands + scrolls to the chat
  (`focus` tick). At `CLAUDE_REVIEW_CHAT_MAX_PINS` a press adds nothing and says "The chat holds 10
  items. Remove one first." (The 2026-12-13 "docked under the open item" chat, which sent the open
  finding with the question by itself, is gone.) Ask removes the sent pins at
  once; a failed send puts them back in the HOOK-level `onError` (it survives the panel closing).
- **EARLIER REVIEWS' CHATS** — a collapsed section under the thread, fetched only once opened:
  `GET /api/prs/:id/claude-review-chats` (read tier; 404 for another account's PR) returns every run
  of the PR with a general-thread chat, newest first; a select (short sha · date/time · mode) shows
  one run's turns read-only, cards included.

## AI Fix (the agentic fixer)

CORE since 2026-10 (`apps/backend/src/coding/ai-fix/`: `manager.ts`, `routes.ts`, `review-seed.ts`,
`pr-context.ts`, `persist.ts`, `push.ts`, `auto-fix.ts`, `auto-push.ts`). Its table `ai_fixes` is core
since migration `0074`; `trigger`, `review_items` and `change_report` since `0078`; the session columns
since `0177`; `merge_json` + `merge_bundle` (the MERGE item) since `0178`. (The one-shot AI PR summary was removed 2026-10-18.)

- **EVERY RUN IS A SANDBOXED WORKSPACE SESSION** (2026-11-07; `sandbox/session/fix.ts`, the mechanics in
  [SANDBOX.md](SANDBOX.md) § AI Fix sessions): manual, Plan first, the unattended AUTO FIX and dependency
  automation's fix, on Claude Code or Codex (the run choice / `activeProviderId`). EVERY workspace repository
  is mirrored at the reader's layout, read only at its default branch beside the PR's (2026-11-19, reversing the
  2026-11-10 narrowing; at most 12, the PR's own first, then its ticket's, the reader's related repos, the rest by
  name; Settings → Sandbox → "AI Fix reads every repository", per workspace, ON by default; dependency automation's
  fix stays narrow), with the workspace's reference documents as files (memories as in Implement). ⚠ The fix's
  REVIEW ROUNDS keep the review's own scope (related repos, docs), never this set. The PR's repository is checked out at the
  PR's head sha and is the ONLY one pushed — to the PR's own branch, as before. Edits in other
  repositories are listed ("left out") and never stored. The agent has a shell INSIDE the sandbox and
  runs the repository's own tests itself (`limn-svc` for services, as in Implement). The shell-less
  fixer (`coding/agent.ts runCodingAgent` / `runPlanAgent`, its prompts, `no-shell.test.ts`, "Run
  tests") is REMOVED. ⚠ **NEVER QUEUED**: no runtime ⇒ `409 NoRuntime` and no row (the tab shows ONE
  line and "How to set up", as Implement does); no free session ⇒ `409 TooManySessions`; another session
  building ⇒ `409 BuildBusy` (AI Fix and Implement share the open sessions, 4, and the build slots, 3; a fix that finds none waits in THE FIX START QUEUE below). The
  unattended paths SKIP with a recorded reason (below; docs/MERGE-CI-TRUNK.md).
- **A MANUAL FIX RUNS AT ONCE.** Start boots the session and starts the fix in build mode; the reader
  watches it live (the shared `components/sandbox/SessionView.tsx`), can **Stop** (the turn stops, the
  session stays) and can send follow-up instructions into the SAME session (`POST
  /api/pro/ai-fixes/:fixId/message`; each is one more build turn and the agent rewrites the report for the
  whole change) before **Push**. Push ends the session; **Discard** closes it unpushed; **Resume** boots
  a closed, unpushed fix again with its patch put back.

- **The paths kept their historical `/api/pro/` prefix** — `GET|POST /api/pro/prs/:id/ai-fix`,
  `…/ai-fix/status`, `…/ai-fix/stream`, `…/ai-fix/cancel`, `GET /api/pro/ai-fixes/:fixId`,
  `POST /api/pro/ai-fixes/:fixId/push` — so the SPA client did not move. They register only through `registerAgenticRoutes`.
- **ONE ENTRY POINT IN THE SPA, TWO ON THE ROUTE** (`AiFixSeed`): `review` (the FIX PICKER in the
  AI Fix tab, reached also from the Claude Review tab) and `plain` (an instruction — the route still
  accepts it, the SPA no longer offers it; the tab's CI list, AI summary and text box are gone). With
  no succeeded Claude review the tab says so and offers "Open Claude Review" — unless the CI review
  has explained items at the current head: then it shows THE CI-ONLY picker (§ CI review, AI Fix). ⚠ The picked-comments
  basket (`comments`) and the old CI diagnosis (`ci_analysis`) were REMOVED as seeds: the route
  answers `400 SeedRemoved`, but rows stored under them still READ (`AiFixStoredSeed`) and render
  as history ("no longer offered"). Their `comment_targets` / `comment_verdicts` columns are dormant.
- **THE FIX PICKER** (`components/AiFix/FixPicker.tsx`, `GET /api/pro/prs/:id/ai-fix/preview
  ?sourceReviewId=` → `AiFixPickerPreview`, DB-only). The server lists every candidate (`buildPickerPreview`)
  with a STABLE key (`conflict:merge` — the MERGE item, first, § Merge conflicts below —, `finding:<id>`,
  `thread:<id>`, `ci:<ciReviewItemId>`, `story:<ticketIndex>:<ref>`),
  its section, its default and its CARD (`AiFixPickerCard`: which Claude Review card draws it — a
  thread the review never judged gets a synthesized `not_checked` judgement, display only); the
  reader ticks cards; Start sends `include: <keys>` and the server
  builds the seed from exactly those (`SeedSelection`). Sections: the review's findings (never an
  ignored one), earlier findings still open, threads Claude judged to fix, UNANSWERED threads
  (`derived_state = 'untouched'`, judged or not), CI failures, STYLE BOT threads (root author's
  role `quality_check` in the PR's workspace — the stored `workspace_reviewers` row first, then the
  login seed; `thread-candidates.ts`) and ticket gaps. Everything is ticked except style bots. A
  thread sits in ONE section: judged first, then style bot, then unanswered. ⚠ **Selection keys on
  the stable ids, never on refs** — refs are numbered AFTER selection, so a prompt reads F1, F2…
  with no holes. ⚠ **The budget is applied AFTER selection**: the preview's items come in priority
  order and `cutByBudget` names what the default selection loses; the SPA re-folds the same rule
  for the reader's ticks ("Won't fit"). An unknown key selects nothing; an empty list ⇒ `409
  NothingToFix` ("Nothing is ticked.").
  **SAME ISSUE** (§ Same issue): the preview's `sameIssueSets` — every set of two or more of its keys the
  source review links as one defect (`seedSameIssueSets`: shared `reviewSameIssueEdges` + the team points'
  `pointSameIssueEdges` + `sameIssueSets` over the items' keys; [] for the CI-only preview). The picker draws a set as ONE row in its lead's
  section and its tick box ticks every member; `include` still names EVERY member's key, so each item keeps
  its own ref and its own line in the report, and the ticked count stays a count of items.
- **THE REVIEW SEED IS THE WHOLE REVIEW EXCEPT PRAISE AND QUESTIONS, BUILT SERVER-SIDE** from the STORED run
  (`review-seed.ts`; the body carries only `sourceReviewId`, so the auto agent can use it with no
  browser). Items and their refs, numbered in the review's own order so one stored review always
  yields the same refs:
  - `F<n>` every finding but praise and questions (`NOT_FOR_FIX`: a question asks the author something — the answer is a reply, not a code change; the same rule drops a question from `P`), posted or not — EXCEPT one the reader IGNORED
    (`included === false`, never posted, and NOT a re-raise): an ignore is the reader's explicit
    "no". ⚠ A re-raise (`priorFindingId` set) saved `included: false` by `isAlreadyOnThisCommit`
    is still an OPEN issue and stays — `P` drops its earlier twin, so skipping it here would hand
    the fixer the issue nowhere (NothingToFix). Cost: a reader unticking a re-raise is not honoured
    by the fixer; the two cases share one stored shape.
  - `P<n>` the follow-up's earlier findings still `not_addressed` / `partly_addressed`, unless this
    run re-raised it (`reraisedFindingId`) — then `F` covers it.
  - `T<n>` other reviewers' threads `isThreadToFix` keeps, then (picker sections) unanswered and
    style-bot threads from the PR's open threads.
  - `S<t>-AC<n>` / `S<t>-M<n>` per user story: criteria `not_met` / `partly_met`, and `missing`
    pieces (`notRequested` is not a fix) — ⚠ ONLY those the review did NOT make a finding of (an
    older review, from before story findings). A story finding arrives as an `F` item and its `S`
    item is dropped, so each issue appears once; one the reader IGNORED is in neither. Refs keep
    their own numbering (the criterion's ref, the gap's position), so a dropped item moves no other.
  - `C<n>` the CI REVIEW's items (§ CI review) that are `diagnosed`, from its latest succeeded run at
    the PR's current head — never the code review's legacy `ciFailures`. One not judged
    `fixableInPr === true` is unticked and manual only (§ CI review, AI Fix).
  Every item is nonce-fenced (`pickReviewNonce`, re-rolled against all fenced text), its body
  clipped to 3,000 chars. A 40,000-char budget decides what is SHOWN, in priority order (CI and
  blockers first, nits last; the first item always); the rest are NAMED in the prompt as left out
  and stored `included: false` — never silently dropped. A review with nothing to fix is refused
  (`409 NothingToFix`) before GitHub is asked anything.
  **Same issue** (§ Same issue): after the item blocks, ONE outside-the-fence block names the SHOWN items
  the stored review links as one defect — "Same issue: the review says these items describe one defect.
  Fix each defect once, and still cite every ref in your report." then one "- F1, T2 and C1" line per set
  (`sameIssueSeedText`; refs only, our own words; a set with fewer than two shown members says nothing). The
  report contract is unchanged: every shown ref is still cited in `changes` or `unaddressed`.
- **THE PER-CHANGE REPORT** (`sandbox/workspace/fix-report.ts`). The agent writes ONE JSON FILE,
  `<root>/.limn/fix-report.json`, in the `submit_fix` shape (`coding/schema.ts`): `summary`,
  `commitMessage`, `changes: [{path, summary, refs}]` (one per changed file, 1–3 sentences) and
  `unaddressed: [{ref, reason}]`, and runs the checker Ensemble copied in (`node ~/.ensemble/fix-report-check.cjs`)
  until it prints OK. A FILE, not a tool: the sandbox drivers run no MCP server, nothing on the host
  listens for the sandbox, and a file is the same on both providers. After every build turn the host reads
  it, checks it with the SAME validator text the checker carries (`FIX_REPORT_VALIDATOR_SOURCE`), then
  `normalizeChangeReport` validates it against the extracted patch: a ref the run was not SHOWN is dropped, a file not in the captured git diff is dropped (the
  diff is authoritative), entries for one file merge, text is clipped, and `notReported` lists the
  shown refs it never mentioned. Stored on `ai_fixes.change_report`, the items on
  `ai_fixes.review_items`, both on the wire (`AiFix.changeReport` / `.reviewItems`). The SPA
  (`components/AiFix/FixLedger.tsx`, folded by `lib/aiFixView.ts` `fixLedger`) puts every asked item in
  ONE group — Fixed (a change cites it), Left on purpose (with the reason), Nothing reported, Left out
  (over the budget) — beside the diff, with "1 of N fixed" as the headline; picking a fixed item shows
  its files with the per-file summary (docs/FRONTEND.md § The AI Fix tab). A missing or
  malformed report never blocks a push: every shown ref reads "not reported" and the patch, taken from
  git by the host, stays what counts.
- **LIVE ITEM PROGRESS** (2026-12-13; mechanics: [SANDBOX.md](SANDBOX.md) § AI Fix sessions → Live item
  progress). While a build turn runs the agent says per item "working", "fixed" or "left" (with a reason) through
  `node ~/.limn/fix-progress.cjs`, a marker line in that command's output, on Claude and Codex alike (FIX.md's "Say
  how each item goes", seeded only with numbered items; goldens `seed-fix.md`, `seed-fix-merge.md`). No extra model
  run, no new channel. The server keeps the latest state per item of the fix's FROZEN list
  (`session_json.fixProgress`, `StoryBuildSession.fixProgress`, the `fix_progress` stream frame). It is the agent's
  word, never a checked fact: a valid report clears it, and without one the tab shows it marked "Said during the
  run" (docs/FRONTEND.md § The AI Fix tab). The fix loop, the merge item, Plan first (no updates in a chat turn),
  auto fix and dependency fixes are unchanged.
- **`startReviewFix(ctx, { accountId, prId, reviewId, model, trigger, include? })`** (`manager.ts`) is THE
  entry the auto-review agent calls (`trigger: 'auto'`, `include` = the workspace's sections); the
  manual route goes through the same `startFix` → `startRun` — the same one-fix-per-PR claim, the same
  session machine, and `trigger` is recorded on the row (`unattended` for an auto or dependency fix). Nothing is pushed until a person presses Push, except an AUTO
  fix under "Push automatically" (below).
- **AUTO FIX** (`coding/ai-fix/auto-fix.ts` `maybeStartAutoFix`, called by THE AUTO FIX QUEUE below —
  never directly by a manager since 2026-11-12; a failure here never touches the review). `reviewId`
  null is THE CI-ONLY SOURCE: the CI review's causes at the synced head (`loadCiOnlySeed`, only with
  `include.ciFailures`), started through `startFix` with `sourceReviewId: null`; same gates, no
  `head_moved`, and its outcome is not kept per review. ⚠ **ONLY THE READER'S OWN PR**: `pull_requests.author_id → users.github_login` equals
  `accounts.github_login` (case-insensitive); anyone else's PR gets nothing
  and records nothing. ⚠ **THE WORKSPACE SWITCH**: `workspaces.auto_fix_enabled` (core `0083`), **OFF by default** since core `0084` (which switched every existing workspace
  off; SQLite keeps 0083's DDL default of 1, so both workspace inserts write `false`), edited in
  Settings → Workspace → Auto Claude review as a second checkbox, "Auto AI Fix on your own PRs"
  (dimmed and inert while auto review is off; its value is kept), and carried on the same
  `GET`/`PUT /api/workspaces/:id/auto-review` as `autoReview.autoFixEnabled`. Read by
  `readWorkspaceAutoFixForPr` through the PR's repo membership (no membership row ⇒ the default, ON);
  OFF skips with reason **`off`** before the seed is loaded; then the spend gate (`over_budget`); then
  ⚠ **THE SANDBOX** (`fixSandboxReadiness`, never reserving; the runtime's answer reused 30 s): no
  container runtime ⇒ **`no_sandbox`**, every session taken or another session building ⇒
  **`sandbox_busy`** (or `fix_in_progress` when it is THIS PR's own fix that holds a session) —
  recorded, never queued, the next auto review decides. Then the first of these that holds SKIPS it, logged
  and returned to THE AUTO FIX QUEUE, whose ONE line says it (§ The auto fix queue; the per-review
  `autoFixOutcomeFor` → `ClaudeReviewResponse.autoFix` and the tab's "No auto fix: …" line are DELETED
  2026-11-18):
  `nothing_to_fix` (empty seed), `head_moved` (synced head ≠ reviewed head), `fix_in_progress`
  (a fix SESSION holds the PR — booting, building, a manual one open for follow-ups, a Plan first
  waiting; `startFix` claims it SYNCHRONOUSLY right after the check, so a click racing the auto
  start cannot both pass), `fix_waiting` (a SUCCEEDED, never-pushed fix with
  a non-empty patch on the CURRENT head — its `base_sha` is the synced head, the REVIEWED head, or,
  asked only when an unpushed fix sits on neither, the LIVE head: the fixer builds on the live
  head, so a lagging sync must not hide a waiting fix), `cap` (`AUTO_FIX_DAILY_CAP` = 3 rows with `trigger='auto'`
  for the PR created in the last 24h, shared constant), `already_tried` (the latest auto fix AT THIS
  HEAD listed every item this review would send under `unaddressed`). The FAULTS (2026-11-18: the
  catch-all `not_started` was split) — `review_unavailable` (the seed's review could not be read),
  `no_ai_login` (the start answered `no_auth`), `pr_unavailable` (`not_found` / `no_head`), `error`
  (a throw or any other start answer; the message is LOGGED, never shown). Otherwise
  `startReviewFix(…, {model: the review's model (a retired one → DEFAULT_AI_FIX_MODEL), trigger:
  'auto', include})` — the button's own start as an UNATTENDED session: build mode at once, ONE
  build turn (Claude capped by `--max-budget-usd` `AI_FIX_BUDGET_USD`, default 5, and `--max-turns`
  `AI_FIX_MAX_TURNS`), no TICKET.md, then the session CLOSES (the row stays resumable). `startRun` asks
  `automaticRunAllowed` once more for every unattended start (`over_budget`), and a start that loses
  the sandbox race answers `no_runtime` / `too_many` / `build_busy` ⇒ `no_sandbox` / `sandbox_busy`.
  ⚠ **WHAT IT CARRIES** is the workspace's
  "Always include" sections (`workspaces.auto_fix_settings.include`, overrides only, resolved by
  `resolveAutoFixSettings`; default every section but style bots and merge conflicts; never ticket
  items) — the same selection reaches the rule-6 seed and the start. ⚠ **EVERY ENSEMBLE FINDING COUNTS**
  (2026-11-10): "Ensemble's findings" are the WHOLE review — a pair's two halves (`getReviewView`) — and,
  when one half failed, the other half's COVER PASS (a `kind = 'replies'` row with `followUp.cover`,
  at the review's head, before the PR's next full review) joins the follow-up, so the failed
  provider's earlier findings it found still open are `P` items (`coding/ai-fix/manager.ts`
  `withCoverFollowUp`, pinned by `cover-seed.test.ts`; manual picker and auto fix alike). Before, they
  were dropped: the cover row is not part of the pair view. ⚠ **THE MERGE ITEM** (`include.conflicts`,
  "Merge conflicts with the base branch", OFF by default, 2026-11-10): with it on and the PR
  conflicting, the unattended session merges first (§ The merge item below); the host's checks still
  gate the push, and a merge-only fix counts as work (`fixRowHasWork`: rule 4's waiting fix and the
  auto push both use it). ⚠ **PUSHED ONLY UNDER "PUSH AUTOMATICALLY"**
  (`auto_fix_settings.autoPush`, OFF by default): `coding/ai-fix/auto-push.ts` runs from the fix
  subject's `onClosed` AFTER the unattended session is gone (phase `built`, status `succeeded`, a
  non-empty patch or a VALID merge; never from inside a live session) and re-checks at push time — auto +
  succeeded + work to push (`fixRowHasWork`) + unpushed, auto fix and autoPush still on, the reader's OWN PR — then pushes through the Push
  button's own path (`push.ts` `pushFix`, target `'existing'`, never forced, HEAD_MOVED refused,
  write access re-checked, the PR settled). A failure is written to the succeeded row's `error`
  ("Automatic push failed: …", shown in the AI Fix tab) and NEVER retried; a later manual push
  clears it. Otherwise it waits for Push.
  ⚠ **LOOP SAFETY.** Every fix now reviews ITS OWN work before it can be pushed (§ The review loop below), and
  the closing review becomes the PR's AI review at the PUSHED head — so auto review skips that head and no auto
  fix chains from it (the queue says `reviewed_by_fix`). The old push → auto re-review → fix chain survives only
  through a head the loop did not review (a stopped loop, a later commit). Without Push automatically every turn
  needs a PERSON pressing Push (an unpushed fix blocks the next one); with it the OUTER bound is the cap (3 per PR
  per 24h, rarely reached now) plus the AI quotas. `already_tried` stops the push-free loop (a fix that
  changed nothing, retried on every comment-triggered review). Items match across reviews by
  (kind, thread id, story index, path, title) — refs and finding ids are per review — so a finding
  a later review RE-WORDS counts as new and only the cap stops it. There is no "discard" for a fix,
  so "waiting" means succeeded + unpushed + on the current head.
  **Shown**: the AI Fix tab's "Auto fix" chip (`AiFix.trigger`); the Open PRs strip's "Fixing…" /
  "Fix ready" pill (`ClaudeReviewPrState.fix`, one batched `ai_fixes` read in
  `POST /api/claude-review/states`; "ready" = the same waiting rule); "Auto fix started" / "No auto
  fix: <why>" under the Claude Review controls.
- **In the sandbox.** The fix's instructions are the session seed (`sandbox/workspace/seed.ts`, the ONE
  fold: `FIX.md`, `PR.diff`, the report contract, `TICKET.md` for context on a manual fix; goldens
  `__fixtures__/seed-fix*.md`). PR text is UNTRUSTED and fenced; what bounds it is the sandbox (no route
  out but the allow-list proxy, no GitHub credential, host-side push — docs/SECURITY.md § Workspace
  sessions).
- A finished fix PUSHES AS-IS (no trunk step) and only when the reader presses Push — or, for an
  auto fix, under "Push automatically". Never while its review loop works (`409 NotPushable`, "Ensemble is still
  reviewing the fix. Wait, or press Stop.").

### The review loop (`coding/ai-fix/loop.ts`; migration 0207; 2026-11-18)

AI Fix reviews its OWN work with a full review cycle after each fix turn, as Implement story's loop does
(docs/STORY-BUILD.md § The review loop; the SHARED core is `coding/review-loop/`: the round and stop rule, the
REVIEW.md seed, the answers file and its checker, the branch review half, the branch story check,
`markLoopReviewOnPr`). Manual, auto and dependency automation's fixes alike; Plan first's chat turns never run it.

- **When.** After every BUILD turn that ended well (`completed` / `max_turns`) with work to push
  (`fixRowHasWork`) — the first turn, Start fix after a plan, every reader follow-up. The fix session decides it
  in `afterBuildTurn` (`markFixLoopPending`, BEFORE the phase is saved, so the row never reads `succeeded` in
  between) and starts it from `afterBuildTurnEnded` (`startFixLoop`, a compare-and-set claim on the row). No
  review vendor on and signed in ⇒ no loop; the row records `no_reviewer` and the fix goes on as before.
- **A round.** Round k reviews a LOCAL commit of the work in Ensemble's clone cache — `commitPatchToLocalRef`
  (the patch on the PR head) under `refs/pierre/local/ai-fix-loop/<fixId>/r<k>`, or, with the MERGE item, the
  CHECKED merge result pinned there — against the PR base branch's tip (pinned once per run; a merge's own base
  commit). NOTHING is pushed and no claim line moves. The review providers are Settings → AI → Review's through
  THE ONE PAIR RESOLVER (`branchReviewProviders`): a Claude + Codex pair is ONE pass, its halves AT ONCE and
  blind, consolidated. A story check runs beside it ONLY when the fix carries the PR's ticket criteria (an
  included S-item; `fixLoopTicket`). Prior rounds' findings and the agent's answers feed the follow-up.
- **The stop rule** (shared `nextAfterReview`): nothing open ⇒ `clean`; the closing review (step N + 1) ⇒
  `rounds`; every open item a criterion the agent said it CANNOT MEET last round, with a reason ⇒ `cannot_meet`
  (`onlyCannotMeetLeft`; the criterion STAYS NOT MET everywhere). Otherwise a host-started fix turn
  (`startHostBuildTurn`) seeded with REVIEW.md in AI Fix's words (`buildLoopFixSeed({subject: 'fix'})`,
  `buildAiFixLoopFixInstruction`; goldens `review-loop/__fixtures__/loop-seed-golden.json`): every F / AC / M
  item answered in `.limn/review-response.json`, and the fix report written again. A "fixed" whose work did not
  change reads as an answer. N = Settings → AI → AI Fix → Review rounds (the FIX profile's `rounds`, default 5,
  1–6, read when a run starts; `fixLoopRounds`).
- **Spend.** Every automatic step of an UNATTENDED fix asks THE ONE gate first, under `ai_fix_loop_review`,
  `ai_fix_loop_check` and `ai_fix_loop_fix`; a refusal STOPS the loop (`budget`), never queued or retried. A
  manual fix's rounds are part of the reader's click (never asked). Each review half and each fix turn stores and
  is ledgered under ITS OWN provider: the reviews run on the REVIEW profile, the fix turns on the FIX profile, so
  one fix may run two providers. `AI_FIX_BUDGET_USD` stays Claude's per-process cap of an unattended session.
- **The session** is HELD (no idle close) while the loop works; the row reads `running` (the fix stream sends
  progress, dependency automation's poll keeps waiting); a reader's message is refused ("Wait for the review round
  to finish, or press Stop."). Stop (`…/ai-fix/cancel`) ends the loop (`stopped`): a manual session stays open
  with the fix kept, an unattended one is discarded. A restart ends a working loop as `interrupted`.
- **The end.** The loop records why (shared `AI_FIX_LOOP_STOP_LINE`), then the session's own end
  (`afterFixLoopEnded`): an unattended fix closes and the EXISTING push rules decide (Push automatically, the
  Dependencies policy); a manual fix asks Push when done (unless the reader pressed Stop). Every rule is re-read at
  push time, unchanged.
- **After the push** (`importLoopReviewAfterPush`, from `pushFix`): the CLOSING review is written as the PR's
  `claude_reviews` row at the PUSHED head (`markLoopReviewOnPr`: `trigger 'manual'`, NOT posted, the consolidated
  findings; `ai_fixes.loop_review_id`) — only when it reviewed exactly what was pushed (the round's `work_key`:
  the patch's hash, or `merge:<result sha>`). The pushed commit's sha differs from the local one; the tree is the
  same, so the lines anchor. Auto review then skips that head (its first-review rule), and the auto fix queue
  reads it as `reviewed_by_fix` (`headReviewedByFixLoop`), not as a review to wait for. A push to a NEW branch
  imports nothing until its PR is synced (it never is: auto review reviews it).
- **The PR's earlier findings** (`loop-pr-prior.ts`, 2026-11-19). Because auto review skips the pushed head, the
  loop itself must judge what the PR's posted findings asked for, or their threads stay open forever. So EVERY
  round's follow-up input is the loop's own earlier round PLUS the PR's still-open earlier findings, loaded as a
  PR review on that half's provider loads them (`loadPriorReviewForFollowUp` + `attachFindingThreads`, settled-by-reply
  ones left out; a pair half: its own provider's only). ⚠ TWO ID SPACES: a PR finding rides the loop NEGATED
  (`-id`, carried), so a negative `priorFindingId` (a follow-up item or a re-raise) is the PR's and never
  collides with a loop finding. The import restores them: `prFollowUpForImport` turns the closing round's
  negated items into the imported row's `follow_up` (anchored on the newest PR review that raised one), a
  re-raise keeps its PR `prior_finding_id` (a loop-only link is dropped), and `maybeAutoResolveFindings` runs on
  the row — path B only (the reader's own PR, "Resolve my Ensemble threads when addressed"; the row is manual).
  Still-open replies and pushback are NOT written (the row is never posted); the next review's chain anchors on
  the row and carries what is still open. A failed read of the PR findings costs only them (the loop reviews its
  own rounds, as before).
- **Storage** (migration 0207): `ai_fix_loop_reviews` / `_findings` / `_story_checks` / `_ac_responses` keyed
  `(account_id, fix_id, round)`, plus `ai_fixes.loop_*`. The local refs are held while the loop reads them and
  kept after a restart only for a resumable fix (the `ai-fix-loop` keeper, registered before the boot sweep);
  discard and push drop them.
- **Shown** (the AI Fix tab, `components/AiFix/FixLoopSection.tsx`): the rounds strip (round k: found / fixed /
  answered / pushed back / cannot meet — counts only once that round's review SUCCEEDED; "Round k" / "Closing
  review" from the review row's stored `step` / `rounds`; each round's points behind a toggle), the progress
  ("Reviewing, round 2 of 5.", said ONCE — the session's status line) with Stop, the stop line, and the criteria
  the agent says cannot be done ("Not met: the agent says this cannot be done: <reason>"). The push footer has a
  `reviewing` state (no Push, no line). The AI Review tab shows only the imported closing review.
- **A story check that did not finish** stops the loop (`review_failed`, as Build pauses): its criteria are
  unknown, never "none open", so the loop never ends `clean` on a failed check.
- **Dependency automation's wait** (`watchFixAndPush`, 4 h) restarts at every loop step (`loopStep`), so it bounds
  one stuck step, never a loop making progress.

### Push when done (`coding/ai-fix/auto-push.ts` `pushWhenDoneHold`; migration 0190; 2026-11-12)

A MANUAL fix (the picker's Start fix, or Plan first's build) carries the reader's "Push when done" tick (ON by
default in the SPA, remembered per browser; `ai_fixes.push_when_done`). After every BUILD turn — and when the turn
ran its review loop, after the LOOP ends (§ The review loop) — the session asks `pushWhenDoneReady`: PUSH when the turn left work (`fixRowHasWork`), the agent's report is valid with nothing
`unaddressed` and nothing `notReported`, and the PR is the reader's OWN (`prAuthorIsAccount`) — then
`afterBuildTurn` answers `'close'`, and the close (`onClosed`, phase `built`) pushes through `maybePushWhenDone`
→ `pushFix` 'existing' (the Push button's path: never forced, HEAD_MOVED refused, write access re-checked;
ledger origin `reader_pressed` — the tick was the press). A failed push is recorded on the row ("Automatic push
failed: …") and never retried. Otherwise the session STAYS OPEN and says why in ONE notice ("Not pushed: the
agent says 2 items are not fixed. Ask for more, or press Push." · its report does not cover N items · no valid
report · "this is not your pull request" — a teammate's branch is pushed only on a press). A push ends a fix
session, so a reader who wants to talk first unticks it. An automatic fix never reads the tick (its own rule is
"Push automatically", above).

**The footer after an automatic push** (2026-11-18; both paths — Push when done and Push automatically). The
push runs AFTER the session closed, so the close's `done` reaches the SPA before the push lands. Three things
keep the AI Fix tab honest:
- **`AiFix.pushing`** (`push-guard.ts` `fixPushInFlight`): a push runs, or one is on its way. `afterBuildTurn`
  marks it (`notePushPending`) when its close WILL push — Push when done's `pushWhenDoneReady`, or the auto
  fix's gate parts 1–3 (`autoPushSkip(…, {closing: true})`) — and `onClosed` clears it once the push settles
  (pushed, failed or skipped). The SPA polls `['ai-fix', prId]` while `pushing` (`useAiFix`) — the ONLY path:
  ⚠ no second `done` goes on the fix stream (the route closes it on the close's `done`, and a late one for the OLD fix
  would end and mark finished the stream of a NEWER fix on the PR). While `pushing` the tab
  hides "New fix" (`holdsPr`). In memory: a restart reads false, and the guards below keep a press safe.
- **The footer is ONE pure fold, `fixPushFooter`** (`lib/aiFixSession.ts`), ranked: pushed ("Pushed to
  `<branch>` · `<short sha>`" linked to the commit through `safeExternalUrl`, plus "Pushed automatically" when it
  was not a press; a fix pushed before migration 0205 shows the branch only) → pushing ("Pushing to
  `<branch>`…", no button) → failed ("Automatic push failed: `<reason>`" above Push) → held (Push when done's one
  line, `AiFix.pushHold`, computed on read) → plain Push. ⚠ The failed / held line is drawn by `FixResult`, not
  `PushControls`, so the reason shows when Push is not offered (no write access, an invalid merge). While the
  review loop works the footer is `reviewing` ("Reviewing, round 2 of 5.", no Push), ranked right after pushed.
  On the transition to pushed the SPA runs `invalidateAfterPrWrite` (the head, CI and mergeability moved).
- **One push per fix**: `pushFixHeld` refuses a fix whose `pushedAt` is set (`409 NotPushable`, "This fix is
  already pushed."), so a stale tab's Push never opens a second branch and PR. `markFixPushed` stores
  `pushed_commit_sha` and `pushed_automatically` (migration 0205).

### The fix start queue (`coding/ai-fix/start-queue.ts`, 2026-11-12)

Up to `ENSEMBLE_SANDBOX_MAX_BUILDS` (3) fixes BUILD at once (story builds share the slots; the open-session cap,
`ENSEMBLE_SANDBOX_MAX_SESSIONS`, is 4). Before, a second fix was refused (`409 BuildBusy`) and an auto fix skipped
`sandbox_busy` until the next sweep. Now a start that finds every slot taken WAITS IN LINE (`StartFixInput
.queueIfBusy`, set by the reader's press and the auto fix; never dependency automation) and starts the moment
a slot frees — `onSessionSlotFreed` (sandbox/session/manager.ts: a reservation released, a build turn ended, a
session closed), plus the auto fix queue's minute sweep as a backstop.

- **The press answers `202 {fixId: null, status: 'waiting', position}`**; `GET …/ai-fix` and `…/status` carry
  `waiting {position, queuedAt, trigger}` (status reads `queued`), the stream pushes each new position, and
  Cancel (`POST …/ai-fix/cancel`) takes it out of line. Shown in the AI Fix tab ("Waiting for a free sandbox
  (2nd in line). It starts by itself." + Cancel) and the AI fixes toast.
- **One entry per PR**; a press replaces a waiting auto fix (keeps its place), never the reverse. ORDER:
  presses first, then auto fixes, oldest first. ONE start at a time (a start awaits its seed and GitHub before
  it reserves); one that loses the race goes back to the FRONT. A pump asked for while one runs is never
  dropped (`again`).
- **Re-validated at its turn**: a press re-runs the same `startRun` (the seed rebuilt then, at the PR's
  current head); an auto entry asks `evaluateAutoFix` again.
- **ROOM**: an unattended fix closes its sandbox after its turn, but a reader's fix session stays open for
  follow-ups. When every SANDBOX is open and a fix waits, the longest-idle FIX session (idle ≥
  `ENSEMBLE_SANDBOX_RECLAIM_IDLE_SECONDS`, 60) is closed with its work kept (`reclaimIdleFixSession`, built and
  resumable, "Closed to make room for another fix that was waiting."); never a story session. Nothing idle
  yet ⇒ the pump looks again every 30 s.
- **In memory**: a restart drops the line (an auto fix is asked again by the sweep; a reader presses again).
  Pinned by `start-queue.test.ts` and `fix-session-flow-db.test.ts` (five PRs at once: three build together,
  two wait, all five finish with no further press).
- **ONE TICKET AT A TIME** (`coding/ai-fix/ticket-line.ts`, OWNER DECISION 2026-11-19). A fix READS the open
  PRs of its ticket (the ≤ 3-ticket lookup: `ticketsForPr` → `ticketPrIds`) that sit in ANOTHER repository it
  loads, at their head (`fix.ts` `lineReadsFor`: the session's own repository set rules and `siblingHeads`; a
  same-repository sibling, or one in a repository it does not load, is not read and never blocks). While a fix of
  one of THOSE PRs RUNS — from its start's check through its boot, its agent turns and its own review loop — the
  start WAITS in this line (whatever `queueIfBusy` says), so no fix works from a sibling's outdated head. The check
  and the hold are ONE tick after the async lookups (`tryHoldTicketLine`): two starts of one ticket at once never
  block each other — the first holds, the second waits. A hold is a TOKEN: a start's bail releases its own token;
  the session releases by fix id only once `startFixSession` bound it, so an older session never releases a newer
  start's hold. The pump SKIPS a ticket-blocked entry (those behind it may start; each entry is tried once per pass)
  and tries it again when the holder stops running: `releaseTicketLine` (bound to the pump) runs from the fix's
  `onPhase` the moment its status stops reading `running` — built with the loop ended (the loop's end releases it in
  a `finally`, `withTicketLineReleased`), or a Plan first's PLAN TURN starting — and from its close (failed, stopped,
  discarded, pushed), and from every bail path of the start. **No jumping**: a DIRECT start (a press, the auto
  sweep) of a PR whose ticket already has an entry waiting goes in line behind it (`sameTicketWaiting`); a start the
  queue itself runs (`queuedPlaceOf`) is exempt and, when it has to wait again (blocked again, or Start now with no
  slot), KEEPS ITS PLACE (its `queuedAt`). Order among waiting fixes is the same (presses first, then auto, oldest
  first). **Plan first's Start fix TAKES THE LINE** (`approvePlan` → `approveWithLine`): blocked ⇒ the build waits
  like a press (`202 {fixId, status:'waiting', position, blockedBy}`, the waiting line, Start now). A reader's
  follow-up turn in a built manual session does NOT take it (a sibling's fix built meanwhile reads stale, below).
  Dependency automation's narrow fixes neither wait nor hold. The answer is `202 {…, status: 'waiting', position,
  blockedBy: {prNumber}}`; `waiting` carries `blockedBy`; the AI Fix tab says "Waiting for the fix of #12 (same
  ticket)." The next fix READS the holder's built, unpushed fix laid on its head (docs/SANDBOX.md § AI Fix sessions →
  Scope, "The overlay").
- **START NOW** (`POST /api/pro/prs/:id/ai-fix/start-now`, rate tier `ai` + `ai_hourly`): a reader's PRESS (or a
  Plan first's waiting Start fix) waiting behind the same ticket's fix starts at once against what the siblings have
  now (`startQueuedNow` → the entry's `runNow`, `StartFixInput.skipTicketLine`: it still HOLDS the line, it only
  skips the check). No slot free ⇒ it waits for the slot only (`skipLine`), in its old place. An auto fix always
  waits: `409 AutoFixWaits` ("This automatic fix starts by itself when the fix of #12 ends."); nothing waiting ⇒
  `404 NotWaiting`. Its refusals use the start route's words (the seed's `NothingToFix` line).
- **STALE, NEVER RE-RUN** (`coding/ai-fix/sibling-stale.ts`; `ai_fixes.sibling_state_json`, migration 0210).
  What the fix read of each sibling (its head SHA, the overlaid fix and its patch hash, the sibling's built fix ids)
  is stored WITH EACH STORED PATCH — never by a boot or Resume alone, so a Resume never clears staleness; a sibling
  that failed to mirror keeps its earlier entry. ON READ (`fixSiblingFacts`, the columns it needs only), a finished
  UNPUSHED fix is STALE when a sibling's synced head moved (not counting the push of the very fix it overlaid), the
  overlaid fix was discarded or changed, or a NEWER built fix of that sibling exists — except one built ON TOP OF
  this fix (its own sibling state overlays this fix: it follows it). ONE line in the AI Fix tab (`AiFix.stale`: "#12
  changed after this fix was built.", the push footer's held line); "Push automatically" (`autoPushSkip` →
  `'stale'`, gate part 3½) and "Push when done" (`pushWhenDoneHold` → `'stale'`) do NOT push it — it waits for the
  reader with `pushHold` ("Not pushed: #12 changed after this fix was built. Check it, then press Push."). The
  reader's Push still pushes. Nothing is re-run automatically.
- **BUILT ON AN UNPUSHED FIX**: while a sibling fix this one overlaid is built and NOT pushed, the same two automatic
  pushes HOLD it too (`'overlay_unpushed'`; "Not pushed: it builds on #12's AI Fix, which is not pushed yet."): its
  code would land before the code it builds on. Pushed (the head is that push) ⇒ fine; discarded ⇒ stale. A press
  pushes.

### The auto fix queue (`coding/ai-fix/auto-fix-queue.ts`, 2026-11-12)

Before it, an auto fix started ONLY after a succeeded AUTO PR review: CI causes the CI review explained
later started nothing. Now ONE per-PR decision (`evaluateAutoFix`) is made again on every event that may
change the PR's work — a succeeded AUTO review (`claude-review/manager.ts`), a succeeded CI review (any
trigger, `ci-review/manager.ts`), a fix session's close (after its automatic push, when there is one:
`sandbox/session/fix.ts`) — and by THE SWEEP once a minute (`registerAutoFixQueue`, from
`startAgenticBackground`), the pull that ends each bounded wait and catches a missed event. Only the reader's
OWN open non-draft PR in a workspace with auto AI Fix on is judged. The rule, in order:

1. a fix RUNS on the PR ⇒ `fix_running` (the queue). The next decision is made at the PR's CURRENT head: what
   the fix fixed and pushed is no longer in the review or CI review of that head — the re-validation;
   1½. the latest fix was PUSHED from the synced head ⇒ `push_settling` until the sync sees the new head
   (else that head's review and CI causes would be fixed a second time);
2. the head's CI jobs STILL RUN ⇒ `ci_running`, at most `AUTO_FIX_CI_WAIT_MAX_MS` (45 min). A LIVE read
   (`github/mutations.ts fetchPrHeadCheckCounts`, the rollup query counted per context, Ensemble's lines out),
   asked only when the synced `ci_status` is pending / expected / failure / error: the synced rollup reads
   FAILURE as soon as ONE job fails while others run;
3. CI failed and the CI review of this head is running, or due (none yet, auto review on) ⇒ `ci_review`, at
   most `AUTO_FIX_CI_REVIEW_WAIT_MS` (15 min);
4. THE SOURCE: a succeeded AUTO review of THIS head ⇒ a review fix (its seed already carries the CI causes).
   ⚠ **A CLAUDE + CODEX PAIR IS ONE REVIEW PASS** (2026-11-18): a succeeded half whose pair has not ENDED —
   the other half (same `pair_id`) queued or running, or the pair merging (`isPairBusy`) — is NO source; the
   pair is a review RUNNING (`review_running`), a wait, never a skip. Before, the first half to finish was
   taken, the seed read the pair view as running, and `not_started` was shown during the run. ⚠ One half
   failed ⇒ the pair stays in flight until the other's COVER PASS ends (`isPairCovering`, set by
   `startPairCover` and the boot's end of an interrupted pair, released before `runEnded`): the cover is a
   `kind = 'replies'` row with no `pair_id`, and a fix seeded earlier left out the failed half's findings.
   Then the half's id seeds and `loadSourceReview` reads the consolidated view plus the succeeded cover.
   ⚠ **A NEWER review of the head queued or running** (a comment-triggered re-review, a press; a row newer
   than the succeeded one) holds it too (`review_running`), and so does `reviewHeldForPr` (a lane item has
   no row yet) — except on the review's own end hook (cause `review`, its claim still held).
   Else CI causes at this head: an AI review of the head running (`reviewHeldForPr`), settling
   (`autoReviewWaiting`) or expected (auto review on, no full review row at the head) ⇒ `review_running` /
   `review_due`, at most `AUTO_FIX_REVIEW_WAIT_MS` (15 min) after CI was ready — one fix covers both; then a
   CI-ONLY fix. No CI causes and a review expected ⇒ wait for it, unbounded. Neither ⇒ `nothing_to_fix`.
   ⚠ **`reviewed_by_fix`** (2026-11-18): the head is the PUSH of an AI fix whose OWN review loop reviewed it (its
   closing review imported there, `trigger 'manual'`; `headReviewedByFixLoop`: an `ai_fixes` row with that
   `pushed_commit_sha` and a `loop_review_id`). With no CI causes it is idle with that reason — REVIEWED, never a
   wait for an auto review that will not come, and no auto fix starts from that review. CI causes at that head
   still start a CI-only fix.
   (`review_capped` is no longer produced: the auto-review daily cap was removed 2026-11-24; the reason
   stays in the type so an older stored state still reads.)
5. `maybeStartAutoFix` (every gate above). TRANSIENT refusals (`sandbox_busy`, `over_budget`, `no_sandbox`,
   `fix_in_progress`) are WAITS the sweep retries — a start that went into THE FIX START QUEUE reads its place
   there (`bindAutoFixStartPlace`): behind the same ticket's running fix it is `ticket_fix_running` ("Waiting for
   the fix of #12 (same ticket).", step 1¼ too); the rest (`fix_waiting`, `cap`, `already_tried`,
   `nothing_to_fix`) end until the PR's facts change — except the faults (`no_ai_login`,
   `review_unavailable`, `pr_unavailable`, `error`) and `review_capped`, which the sweep decides again every
   minute even on unchanged facts (shared `AUTO_FIX_QUEUE_REDECIDE`: a sign-in, a passing outage, a new
   UTC day). An unknown skip reason reads `error`.

**THE ONE LINE** (2026-11-18). Every word is shared `AUTO_FIX_QUEUE_LINE` (`cap` prints `AUTO_FIX_DAILY_CAP`;
`review_capped` is `autoReviewCappedLine(cap)`). The AI Review tab shows it ONLY in the Auto fix section;
an ENDED line (status `idle`) is hidden while the PR's latest review is queued or running
(`autoFixQueueLineShown`, frontend `lib/claudeAutoReview.ts`) — a reason appears only after the review
finished. Waits always show. "Nothing to fix." and "A finished fix is waiting for you to push it." are the
queue's quiet lines as before; auto fix off has no queue (no line).

The managers REGISTER their in-process facts (`bindAutoFixQueueFacts`: a fix running, a review queued or
settling, a CI review held) when they load; ⚠ the queue never imports a manager — its fire-and-forget import
chain then waited on theirs, and a fix's close never reached its automatic push. The state is IN MEMORY (a restart restarts the wait clocks; the sweep re-derives the rest within a minute).
The sweep skips a PR whose signature (head, synced CI, the head's review and CI review rows, the latest fix,
a fix running) did not change since a FINAL decision, so it never starts the same fix twice. Each fix is its
own run, commit and — under Push automatically — push. **Shown**: the AI Review tab's "Auto fix" section
(`AutoFixQueuePanel`: the line, "(up to N min)", and every auto fix of the PR, `GET
/api/pro/prs/:id/ai-fix/auto`); the "Auto fixes" toast (`AutoFixToast`, `GET
/api/pro/ai-fixes/auto-active?workspace=`: running now or ended within `AUTO_FIX_TOAST_RECENT_MS`, 2 h; a
failed run or failed automatic push is the alert). Both DB only, rate tier `read`.

### Run tests — REMOVED 2026-11-07

"Run tests" (2026-10-30, migration `0148`) let the shell-less fixer run a repository's DECLARED checks in
an OS sandbox through one tool, `run_check(name)` (`coding/checks/`, the picker's checkbox, `GET
…/ai-fix/checks`). It went with that fixer: in the workspace session the agent runs the tests itself,
inside the container. `GET /api/pro/prs/:id/ai-fix/checks` answers `404 ChecksRemoved` for one release;
a `checks` field in a start body is ignored. Rows that ran checks keep `ai_fixes.checks` (`AiFixChecks`),
shown read-only (`ChecksReport`, `ChecksStatus`).

### Plan mode ("Plan first", manual fixes only) — a chat-mode session

The picker's "Plan first" checkbox turns Start into **Make a plan** → `POST /api/pro/prs/:id/ai-fix/plan`
(the SAME body, parsed by the same `parseStartBody`) → `manager.ts startPlan`.

- **THE SESSION OPENS IN CHAT** with the picked items loaded (`FIX.md`) and sends ONE "make a plan" turn,
  then waits (phase `ready`, status `planned`). In chat mode the agent reads and runs commands, but the
  CLI's plan mode keeps it from editing (docs/SANDBOX.md § Agent drivers). The reader may steer with more
  messages (each one chat turn). **Start fix** (`POST …/ai-fixes/:fixId/plan/approve`, an optional
  `{text}`) switches the SAME session to build mode and fixes, following the plan it agreed with the
  reader. Plan first takes no build slot until Start fix; Start fix then needs it (`409 BuildBusy`).
- **SPEND**: chat turns bill `ai_fix_plan` (into `plan_cost_usd`), build turns `ai_fix` (`cost_usd`).
- **⚠ AN AUTO FIX NEVER PLANS.** `startReviewFix` has no plan option; a person's Plan first session
  (live, `planned`) skips an auto fix as `fix_in_progress`.
- **THE REMOVED PLAN MODE (2026-10-16 → 2026-11-07, migration `0113`).** A read-only host pass that
  answered through `submit_plan`, kept a `plan` / `plan_transcript` / `plan_revision` per row and built on
  "Approve and build". Nothing writes those columns now; `coding/ai-fix/plan.ts` only READS them, so an
  older row still shows its plan read-only (`AiFix.plan`, `components/AiFix/PlanPanel.tsx`), and "Discard
  plan" still ends such a row if it was waiting. The boot reconcile settles a NULL-phase row cut off by a
  restart as before.

### Merge conflicts — the MERGE item (owner decision 2026-11-07)

Conflicts are resolved BY HAND in the merge-conflict resolver, or by AI Fix: **"Resolve merge conflicts with
`<base>`"** is an item of the fix picker (key `conflict:merge`, section `conflicts`, ref `MERGE`), offered
FIRST and TICKED whenever the PR conflicts with its base on its synced merge state, is not in a merge queue
and the reader can push (`pr-context.ts` `getFixMergeOffer`). It is rendered as a row like the others and
needs no AI review and no CI item (alone, its seed reads "Resolve the merge conflicts below (ref MERGE).
Change nothing else."; with other items, one line says to merge first). It runs INSIDE the sandboxed
session with the picked agent (Claude Code or Codex), together with every other ticked item: Ensemble starts the
merge of the base tip before the agent starts, FIX.md's "First: the merge conflicts" section says how to
finish it (judgement, no duplicated or dropped lines, `git commit` makes the merge commit, then the other
fixes on top), and the host checks the agent's commits before anything can push ([SANDBOX.md](SANDBOX.md)
§ AI Fix sessions, "The merge"). Ensemble's check wins over the report: a merge that fails it is MERGE "not
addressed" with Ensemble's reason, and the fix does not push at all. The reader reviews the resolution
(`AiFix.merge.resolutionDiff`) apart from the fix on top (`AiFix.patch`). ⚠ **In an AUTO fix only with
the workspace's `AutoFixInclude.conflicts`** ("Merge conflicts with the base branch" under Always include,
OFF by default; 2026-11-10 — it was never, by one constant, `AUTO_FIX_RESOLVES_CONFLICTS`, now deleted).
The same host checks (parents, no markers, fixes on top) gate every push, and "Push automatically" still
decides whether a valid merge is pushed or waits for the reader. Dependency automation's conflict
path IS this item, unattended ([MERGE-CI-TRUNK.md](MERGE-CI-TRUNK.md) § Dependency automation).

The host-side "Resolve with Claude" (`coding/ai-resolve/`, `coding/agent.ts`, three `…/conflicts/ai-resolve`
routes, the resolver's AI menu, the AI Fix tab's card and "Also resolve merge conflicts" checkbox) was
REMOVED the same day: it was not reliable (it duplicated a line). Its ledger rows (`ai_resolve`) stay as
history.

## Story issues (the one vocabulary)

`packages/shared/src/story-issues.ts`, pure, tested in `apps/backend/src/db/story-issues.test.ts`. THREE
issues, each SPECIFIC, folded in CODE — never a new model call — from four inputs built by ONE builder,
`db/story-issue-input.ts`: today's criteria (`extractCriteria`), the CURRENT label (§ Story labels),
the ticket's stored tracker links (`blocked_by_json`, docs/TRACKERS.md) and the stored tickets a label
names (`knownTicketsFor`, account-predicated, same tracker site):

| Issue | Raised when | Detail it carries |
|---|---|---|
| Unclear when done | no criteria (code), or a criterion not `testable` | the FIRST TWO flagged criteria (number + REASON), then "and N more"; the chip keeps "N of M criteria" |
| Blocked | a REAL blocker (`isRealStoryBlocker`): a ticket — tracker link, or a key the label reads as `depends_on` — not done (unknown status counts, reading "status unknown"), or a named DECISION nobody has made | what, who (owner), ticket key and status; links first, a named key that is linked shown once |
| Spec gaps | the label lists missing details | ≤ 3 gaps, each typed (rule, edge case, design, data, non-functional) |

- ⚠ **This sprint no longer raises the issues** (2026-10-12: the chips, findings, highlights and checks
  were "not actually useful" and left with the sprint GRAPH). They lived on in the story report's
  rates and points — REMOVED 2026-10-18, so nothing consumes them now (§ Story report).
- ⚠ **BLOCKED IS REAL BLOCKERS ONLY** (2026-10-11, the review of all 42 LEDGER sprint tickets: of 63
  dependency items, 13 were done tickets, 15 tickets of unknown status, 14 open and 21 had no ticket,
  mostly inputs — Figma nodes, spreadsheets, reference files). `isRealStoryBlocker` (shared) keeps an
  unfinished ticket or an open decision and drops done tickets and every other text kind with no ticket
  key. Nothing left = no Blocked issue (no chip, not counted, not in the order). The rubric is unchanged
  and the story report's linked-blocker rate does not use it.

- **"Too big" and "Scope not stated" were REMOVED** (2026-10-11): the first fired on 69 of 73 real
  stories and splitting is the BA's call, not the reader's; the second was too generic to act on. Old
  stored ids (story report points, assessment bodies, sprint checks) drop through `isStoryIssueId`,
  never render and never fail a read.
- A label is used only when CURRENT (the caller's text-hash check) AND it judged today's number of
  criteria (`usableStoryLabel`); without one only code is raised: no criteria, and open linked blockers.
- ⚠ **TWO QUESTIONS, TWO FOLDS.** "Is it blocked NOW" (`foldStoryIssues`: a blocker
  whose status category is done — a link, or a named key resolved through stored tickets — is RESOLVED:
  listed, never raised). The story report's picks are merged stories, so they carry their issues "AS
  WRITTEN" (`storyIssueMeasure` / `storyIssuesAsWritten`: any ticket or decision, `isStoryDependencyItem`,
  finished ones marked `resolved`; inputs are dropped there too).
- ⚠ **RATES over many stories (the story report's figures) are a THIRD rule,
  `storyIssueRateUnits`** (2026-10-11, after an agreement test showed story-level rates near 100%):
  "Criteria that can't be checked" = untestable CRITERIA of all criteria in the stories with a usable
  label (pooled like criteria met); "Stories with a linked blocker" = stories whose tracker links were
  read with ≥ 1 blocking link, ANY status (finished counts, or the series rises at the right edge by
  construction) — CODE only: a dependency named only in the text is not counted, two readings disagree on
  those; spec gaps = stories with a gap (HELD). A no-criteria story is counted apart (`noCriteria` /
  `noCriteriaFound`), never folded in.
- Every sentence (chip detail, bullet) is TEMPLATED (`storyIssueChipText`, `storyIssueBullet`): the
  label's short phrases sit inside them as data. Bullets show three items (two criteria), then "and N
  more": "Criterion 3: no expected result · …", "Waits on FIN-568 cookie banner (To Do) · FIN-9 (status
  unknown) · Sign-off on the copy, product owner, no ticket".

## Story report (Reports → Stories) — REMOVED 2026-10-18

The agentic story report (one Haiku 5.5 run across 10-20 code-picked stories, the narrative at the
top of Reports → Stories) is GONE: `StoryReportCard`, its hooks and client methods, the
`/api/story-reports*` routes, `src/review/story-report/`, `db/story-selection.ts`, its rate-limit tiers,
`STORY_REPORT_BUDGET_USD` / `STORY_REPORT_MAX_TURNS`, and its shared types. Reports → Stories keeps its
charts and lists (`GET /api/stories`, `db/stories.ts`). ⚠ The `story_reports` table (migration `0097`) is DORMANT — kept, never dropped, still in `accountScopedTables()` + erasure; nothing reads
or writes it (docs/DATA-MODEL.md). It had replaced the plugin's per-story notes (`pro_story_notes`,
deleted; a dev DB may still hold an orphan `pro_story_notes` table, which is harmless).

⚠ **What it leaves without a consumer** (kept, not deleted): the three story issues' folds (§ Story
issues — `foldStoryIssues`, `storyIssueRateUnits`, `storyIssuesAsWritten`, the chip/bullet text) and
`db/story-issue-input.ts`'s `buildStoryIssueInput`; and the story labels (§ Story labels), whose only
automatic trigger it was.

## Story labels (Reports → Stories)

The model half of the three story issues everywhere: Haiku 5.5 answers a FIXED rubric about each
story; code folds the answers into the issues (§ Story issues) — the story report's rates and points. Everything else is code. ⚠ The Story health charts that first used them are
DELETED (2026-10-11, "not adding anything"): no `GET /api/story-health`, no panel.

- **Where**: `src/review/story-labels/` — `prompt.ts`, `validate.ts`, `manager.ts`, `routes.ts`; the
  input (what is sent, and so which label is current) is core `db/story-label-input.ts`; the label read
  (`currentLabelRowsFor`) and the run's population are `db/story-health.ts` + `db/story-health-fold.ts`
  (names kept). Contract: `packages/shared/src/story-health.ts`. Routes: docs/API.md § The story label
  run. (This sprint no longer labels: its tickets get a BRIEF instead — § Sprint briefs.)
- **LABELLING WAS AUTOMATIC — NO BUTTON** (2026-10-11, after Story health's "Label N stories" went).
  ⚠ **Since the story report's removal (2026-10-18) NOTHING triggers it**: the route stays, no screen
  calls it, and `runStoryLabelsToEnd` has no caller but its tests. What it did: (1) a **story report
  run labelled first** — before its agent starts, the window's stories with
  criteria and no CURRENT label go through the label run (`runStoryLabelsToEnd`, which claims the
  account's label slot, waits ONCE for a run already in flight, reads its list AFTER the claim, and
  waits for its own run; picked stories first, then newest; ≤ `STORY_LABEL_RUN_CAP`, its own
  `STORY_LABEL_BUDGET_USD`). The run then re-reads the selection so the picks' issues and the rates see
  the new labels (picks never depend on labels), and the row's `costUsd` is agent + labels (each still
  recorded under its own feature). A cancel cancels the label pass too. A rubric bump therefore
  relabels on the next report, with no reader action.
- **Gating**: agentic — registered only through `registerAgenticRoutes`. With `config.aiEnabled` false no label
  is made or read; only what code knows is shown.
- **THE RUBRIC** (`STORY_RUBRIC_VERSION` 2, 2026-10-11): rubric 1's yes/no answers (`bundled`,
  `dependsOnOtherWork`, `outOfScopeStated`, `dependencyNamed`, `nonCodeWork`) were too vague to act on,
  so each answer now carries its DETAIL. Per criterion: `testable` (rubric 1's measured wording, κ
  0.67–0.85) + `reason` (≤ 80 chars, required when not testable, e.g. "no expected result"). Per story:
  `dependencies` (≤ 8, each `kind` ticket/api/design/data/environment/decision/other, `what` ≤ 80,
  `owner` ≤ 60 or null, `ticketKey` as written or null; only what the TEXT names) and `gaps` (≤ 3, each
  `type` rule/edge_case/design/data/non_functional + `text` ≤ 100, specific, never "more detail
  needed"). The new prompt has NOT yet been measured for agreement the way rubric 1 was. ⚠ ONE WORD
  CHANGED IS A NEW RUBRIC: bump `STORY_RUBRIC_VERSION` in the same commit (it is in the row's identity,
  so every story relabels and old rows stop counting — the ONE reader, `currentLabelRowsFor`, filters
  on it). The issues are folded from the answers on READ, so changing the fold needs no relabel.
- **RUBRIC 3** (`STORY_RUBRIC_VERSION` 3, 2026-10-11): every answer is ANCHORED. An untestable
  criterion also gives `rule` — one of `STORY_CRITERION_RULE_IDS` (shared `story-rules.ts`: the CLOSED
  vocabulary, each rule owned by one issue, with a templated label and one-line hover; `no_criteria` is
  code-only) — and `quote`; each dependency and gap gives `quote` (a gap about something the text never
  mentions gives null); gap types gain `error_handling` (`rule` maps to the `business_rule` rule,
  `STORY_SPEC_GAP_RULE`). ⚠ The `testable` line is still word for word rubric 1's (the agreement
  measures read it exactly as before). ⚠ **A QUOTE IS VERIFIED, NEVER TRUSTED**: `verifyStoryQuote`
  against the text SENT (whitespace-normalised, curly quotes read straight, case-sensitive then
  insensitive, ≤ `STORY_QUOTE_MAX` 120) and stored in the TICKET's spelling; a miss is stored null and
  the answer survives, unanchored — never a guessed position, never a refusal. A missing or foreign
  rule on an untestable criterion IS a refusal (`bad_rule`).
- **RUBRIC 4** (`STORY_RUBRIC_VERSION` 4, 2026-10-11): `story.references` — EVERY other ticket the text
  names (key or browse link), each `{ticketKey, relation, quote, owner}` with `relation` one of
  `depends_on` (cannot be finished until that one is), `concurrent` (built alongside — coordinate),
  `builds_on` (extends shipped work or uses an existing feature / page), `supersedes`, `out_of_scope`
  (a follow-up or sibling explicitly left out), `context` (related, see also, a destination page). One
  real story named fifteen tickets and rubric 3 made dependencies of all of them, so Blocked listed a
  ticket the text had put OUT OF SCOPE and "status not stated" for an existing page. ⚠ **ONLY
  `depends_on` CAN BLOCK** (`storyBlockers`; a tracker link still blocks whatever the text says); one
  ticket named in two roles keeps the higher one (`storyReferencesByKey`: depends_on › concurrent ›
  builds_on › supersedes › out_of_scope › context — "out of scope" + "build alongside" reads as
  coordinate). Validation: relations strict (`shape`), ≤ `STORY_LABEL_REFERENCES_MAX` 20 (`too_many`),
  a key that is not a key shape or that the SENT text never names is dropped, quotes verified like any
  other; a ticket-keyed DEPENDENCY must agree — dropped unless its key reads `depends_on`, and one no
  reference names adds that `depends_on` reference. Non-ticket dependencies (decisions, APIs, data,
  teams) stay in `dependencies`. Statuses come from `knownTicketsFor`, including the sprint read's
  referenced-ticket lookup (docs/TRACKERS.md § The sprint list read). `testable` is still rubric 1's
  wording; the examples are generic (no customer names). `maxTokens` max(4,000, 1,800 + 110 × criteria).
- **The input**: the criteria are `extractCriteria` over the criteria field, else the description's
  "Acceptance criteria" section — the SAME list `countCriteriaLines` counts (the count is defined as
  its length) — numbered, each clipped to 500 characters; the description is colour-stripped and
  clipped to 2,500. `text_hash` is sha256 of exactly that plus the provider's text rule. A story with
  no criteria is not labellable (never "0 criteria").
- **The call**: core `cheapComplete` (review/llm.ts) — one tool-less completion, `ISOLATED_MCP` +
  `ownToolsOnlyHook([])` already inside it; no new Agent SDK `query()`. Model `claude-haiku-5-5`,
  `maxTokens` max(4,000, 1,800 + 110 × criteria) (rubric 3's quotes, rubric 4's references). The ticket text sits inside a per-call NONCE fence
  (`pickReviewNonce` over every fenced string) and the prompt says it is data.
- **Validation** (`validateStoryLabels`): JSON; EXACTLY one criterion entry per numbered criterion with
  `n` = 1, 2, 3 … in order; booleans strict (`true`/`false` or exactly `"true"`/`"false"`); a reason on
  every untestable criterion (a testable one stores null); both story lists present, enums exact, list
  caps held; control characters stripped. ⚠ Text over its cap FAILS (`too_long`), never cut — the
  reader sees these phrases verbatim. Anything else FAILS — not stored, retried on the next press. Never
  repaired: a shifted criterion would point an issue at the wrong criterion. The one softening: a
  `ticketKey` that is not a ticket-key shape is stored as null and the dependency kept.
- **The run**: `POST /api/story-health/label {workspaceId}` (path kept; NO screen calls it since Story
  health went — labelling is automatic, above) labels the last 13 weeks' stories (an open or merged PR in the workspace, by created
  week, else first PR opened) with criteria and no current label, newest first, at most `STORY_LABEL_RUN_CAP` (150),
  `STORY_LABEL_CONCURRENCY` (4) calls at once. ONE run per ACCOUNT, claimed SYNCHRONOUSLY before the
  route's first await and released on every path. State is in MEMORY (`GET /api/story-health/label`
  polls it); the labels are the durable part, so a restart loses a progress bar, never a label.
  Cancel stops new calls; in-flight calls finish. A missing credential (`detectAuth`) fails the run at
  once (`stoppedBy: 'auth'`); a missing AI runtime stops it (`'runtime'`).
- **Spend**: every call is recorded (`recordAiUsage`, seam `summary`, feature `story_labels`), priced
  from tokens at Haiku's rates (the ambient path reports no dollar figure). The run stops STARTING
  calls once its recorded spend reaches `STORY_LABEL_BUDGET_USD` (default $1); at most
  CONCURRENCY − 1 small calls already in flight finish past it. Measured noise of the labels on a
  weekly rate: median 2–4 points, p90 7–12 (`STORY_LABEL_NOISE`).
- **Storage**: `story_labels` (migration `0099`; docs/DATA-MODEL.md), insert
  `ON CONFLICT DO NOTHING` on (account, ident, rubric version, text hash): the first answer stands.
- **Held rates**: a rate whose judgement has not passed an agreement test is HELD from the story
  report (`STORY_ISSUE_RATES_HELD`: Spec gaps — saturated, gap types κ 0.13–0.47); the cards still show
  it.

## Sprint assessment — REMOVED (2026-10-18)

"Check against code" (one Sonnet 5 run per ticket over default-branch checkouts, PLAN / VERIFY) was
REMOVED with the sprint drawer: `src/review/sprint-assess/`, its three routes, its rate-limit tiers, the
repo picker (`PUT /api/sprint-stories/repos`, `db/sprint-ticket-repos.ts`, `db/sprint-repo-suggest.ts`),
`SPRINT_ASSESS_*` and the SPA's `SprintAssessment` / `SprintCodeCheck` are gone. A ticket now opens in the
STORY VIEW (docs/FRONTEND.md § The story view), whose Story section shows the ticket review's result or
the sprint brief. Its tables `sprint_assessments` + `sprint_ticket_repos` are DORMANT (docs/DATA-MODEL.md;
no drop migration). Old `sprint_assess` rows in `ai_usage` stay as history.

## Sprint briefs (This Sprint)

A cheap Haiku 5.5 pass that turns every node of the sprint graph — each sprint ticket and each GHOST
(an outside ticket reached through an edge) — into a BRIEF: `{summary, oneLiner, criteria: [{n, text}],
criteriaDerived, references}`. The graph's text edges and its ghost chains come from it; the card face
shows `oneLiner` and the criteria count (plus "n of m met" from the TICKET CHECK — § Ticket review →
Started by a sprint refresh).

- **Where**: `src/review/sprint-briefs/` — `prompt.ts`, `validate.ts`, `manager.ts`, `index.ts`; the
  input and the store are core `db/sprint-briefs.ts`; the to-do list is `db/sprint-graph.ts`
  `sprintBriefTodo` (the graph's own fold). Table `sprint_briefs` (migration `0107`), one row per
  (account, workspace, ident), replaced by each new brief.
- **WHEN**: after every stored sprint read (`setAfterSprintRead`, set only by `registerAgenticRoutes`;
  it REPLACES the story-label trigger This sprint used to have — the story labels themselves are
  untouched) — `config.aiEnabled` and a credential. Never on a view. ONE pass
  per (account, workspace), claimed synchronously; a read landing mid-pass re-runs it once after.
- **WHAT**: graph nodes with no CURRENT brief — sprint first, then ghosts by depth, ≤
  `SPRINT_BRIEF_RUN_CAP` (120) per pass. ⚠ A ghost's references come from its brief, so after each round
  the pass asks the tracker side for the chain's NEXT hop (`expandGhostsAfterBriefs` → ref-status mode
  `missing`, docs/TRACKERS.md) and briefs what that stored: ≤ `SPRINT_GHOST_DEPTH_MAX` + 1 rounds,
  stopping when a round briefs nothing and stores nothing.
- **CURRENCY**: a brief counts while its `text_hash` = today's `sprintBriefInput` hash (title,
  colour-stripped description ≤ 4,000, the criteria as written — the ONE extractor, each ≤ 500 — the
  ticket's TRACKER LINKS (key, title, the tracker's phrase; never their status) and the provider's text
  rule) AND `brief_version` = `SPRINT_BRIEF_VERSION`. ⚠ `sprintBriefInput` REQUIRES `blockedByJson`: a
  caller that dropped it would hash a different input from the pass and read every brief as stale. ⚠ Changing one word of the prompt
  is a new version.
- **THE PROMPT** (`SPRINT_BRIEF_SYSTEM`): the summary (one or two sentences, ≤ 400); the **`oneLiner`**
  (version 5, 2026-10-20: one plain line ≤ `SPRINT_BRIEF_CAPS.oneLiner` 90 naming what the ticket
  delivers, no full stop, no key — the card face; column `one_liner`, migration `0123`; the bump
  re-briefs every sprint ticket and ghost ONCE, and the themes re-run only if a summary changed); the CRITERIA itemised
  in the Open PRs Story check's words ("one entry per testable requirement, whether written as bullets,
  numbered lists, Given/When/Then scenarios, tables or prose … the criterion in one short sentence", ≤
  200 each, ≤ 40) — DERIVED from the title and description when the ticket has none, and then
  `criteriaDerived` is set by the SERVER from the input, never the model; the REFERENCES are rubric 4's
  rule word for word (`STORY_REFERENCE_RULES`, exported from the story labels' prompt so the two can
  never drift), each plus a **`why`** (version 3/4): one plain sentence (≤ `SPRINT_BRIEF_CAPS.why` 160) on
  WHAT the ticket needs from / shares with the other — never a restatement of the relation ("Listed under
  Dependencies" was 3's failure, hence 4); null when the text says no more. The TRACKER LINKS are listed
  inside the fence too and come back as `links: [{ticketKey, why}]` — a reason only where the text or the
  linked title supports one, never invented from the link type. The ticket sits inside a per-call NONCE fence; the "has / has no criteria" note sits
  outside it.
- **VALIDATION** (`validateSprintBrief`): JSON with a non-empty summary, a non-empty `oneLiner` (one trailing
  full stop dropped) and both arrays; over a cap → refused, never cut; criteria renumbered 1..k, blanks dropped, a ticket WITH criteria must get ≥ 1 back;
  references through the story labels' OWN `reference` rule (relation from the vocabulary, a key the
  text never names dropped, every quote verified, (key, relation) repeats once). A `why` over the cap is
  DROPPED alone (null — never cut, never a refused brief); a link reason for a key the input did not list
  is dropped. Link reasons share `references_json`, tagged `link: true` (`SprintBriefStoredReference`, no
  migration); `sprintBriefOf` splits them into `linkReasons`. The graph's edges carry `why` (a tracker edge that wins over the text's reading of the same tie keeps its reason).
  ONE retry on a refused answer, both calls billed.
- **COST**: one `cheapComplete` per ticket (Haiku 5.5, tool-less, connectors isolated), 4 at a time,
  recorded under feature `sprint_briefs`; the pass stops STARTING calls at `SPRINT_BRIEF_BUDGET_USD`
  (env, default $1).
- **EDGES** (`db/sprint-graph-fold.ts`): a reference `depends_on` / `concurrent` / `builds_on` /
  `supersedes` draws an edge from the ticket to the named one; `out_of_scope` / `context` draw none. A blocking tracker link draws `depends_on` with `source: 'tracker'`.

## Work summaries (one paragraph per story)

A short, stored description of what a story delivers, so it is knowable at a glance: ONE paragraph of
at most three short sentences, plain English, never naming a repository or a pull request. Served on
`GET /api/ticket-story` as `workSummary` (docs/API.md).

- **Where**: `src/review/work-summary/` — `prompt.ts`, `validate.ts`, `manager.ts`; the store is core
  `db/work-summaries.ts`. Table `ticket_work_summaries` (migration `0225`), ONE row per (account, ticket
  ident) — not per workspace — replaced when the text changes (docs/DATA-MODEL.md).
- **WHEN**: whenever an agent LOOKS AT a story — the ticket review (manual or automatic, at launch), the
  sprint brief pass (each ticket it briefs), the docs check (at its start) and the story chat (each
  question) call `noteStoryLooked`. Never on a view. ⚠ It is NOT part of those agents' prompts or
  schemas (their prompts stay byte-identical): it is a SEPARATE one-shot call.
- **CURRENCY**: a summary counts while its `text_hash` = the sha256 of today's text (`workSummaryTextHash`
  over the trimmed title, description and acceptance criteria, as stored) — the story view's sprint row
  (`getTicketStory`'s rule), else, with no sprint text, the newest successfully read `tracker_tickets`
  row. Writer and reader use the same rule, so a text edit makes it null until an agent next looks.
- **THE CALL**: `ctx.llm.complete` → `cheapComplete` → `ai/provider.ts` (the provider adds the WRITING
  RULES), the brief model (Haiku 5.5 or Codex's fast model), ≤ 400 output tokens, the ticket inside a
  per-call NONCE fence. Spend recorded under feature `story_work_summary` (Usage: "Summaries").
- **GATES**: AI on, a credential for `complete`, text to read, no current summary, then THE ONE BUDGET
  GATE (`automaticRunAllowed`, "story work summary"): over ⇒ SKIPPED, never queued — the next look after
  it recovers makes it. A context with no `llm.complete` (a test's fake) does nothing.
- **FIRE-AND-FORGET**: `noteStoryLooked` is synchronous and never throws; the agent that looked never
  waits for it or fails with it. One per ticket at a time (`${accountId}:${ident}`, queued or running),
  2 calls at once, ≤ 200 queued (past that a look is dropped; the next look tries again).
- **VALIDATION** (`validateWorkSummary`): quotes, markdown and a "Summary:" label stripped, whitespace
  folded, cut to three sentences, ≤ 600 characters; REFUSED when it names a PR (`#123`, "PR 12"), a
  repository (`owner/name` — any slash pair, so the prompt forbids slashes) or a URL. ONE retry on a
  refused answer, both billed; a refused or failed answer is not stored.

## Sprint themes (This Sprint → Theme)

ONE sprint-wide Haiku 5.5 call that names 3–8 short shared THEMES for the sprint, writes each a one-to-two
sentence SUMMARY, and puts every sprint ticket in exactly one, so the Theme view can lay the sprint out by area of work rather than by epic (one
lane per theme, "Other" last; the Critical path view's count table rows too).

- **Where**: `src/review/sprint-themes/` — `prompt.ts`, `validate.ts`, `manager.ts`; the input and store
  are core `db/sprint-themes.ts`, the to-do is `db/sprint-graph.ts` `sprintThemeTodo` /
  `sprintThemeInputOf`. Table `sprint_themes` (migration `0108`): ONE row per (account,
  workspace), replaced by each pass.
- **WHEN**: right AFTER the brief pass, from the same after-read seam (`review/sprint-briefs/index.ts`;
  `config.aiEnabled`, a credential). A brief pass that answered `busy`
  starts none (the running one's caller themes after it). ⚠ It CALLS THE MODEL ONLY WHEN THE INPUT HASH
  CHANGED: the sprint tickets' keys + CURRENT brief summaries (a pending brief hashes its title in the
  summary's place, so the brief landing re-runs it) + `SPRINT_THEME_VERSION`. A read that changed nothing
  costs nothing. Fewer than `SPRINT_THEME_CAPS.minTickets` (6) sprint tickets → not themed. Ghosts never.
- **THE PROMPT** (`SPRINT_THEME_SYSTEM`): every ticket's key, title and summary inside ONE per-call nonce
  fence; 3–8 themes, each plain English ≤ 4 words with no keys or jargon, each with a SUMMARY of one or
  two short sentences: what the work involves and whether it is development work (code changes) or other
  work (design, analysis, content, testing, configuration) — no numbers, no keys, nothing about progress
  or who does it; every ticket in one theme by NUMBER. Answer shape
  `{"themes":[{"name","summary"}],"tickets":[{"key","theme"}]}`. ⚠ Changing one word is a new
  `SPRINT_THEME_VERSION` (2 since the summaries, 2026-10-19). ⚠ The model is NOT sent statuses or PRs
  (they would move the hash on every status change and re-bill the pass): PROGRESS on a theme row is
  CODE's — shared `sprintLaneSummary` (tickets by column, with / without a pull request), labelled apart
  from the model's sentence.
- **VALIDATION** (`validateSprintThemes`): JSON; names cleaned (control characters, whitespace, quotes, a
  trailing full stop), a blank or repeated name refused, over 4 words / 40 characters refused (never
  cut); a key that is not a sprint key DROPPED; a sprint key given twice with two themes → `duplicate`, a
  sprint key never given → `missing`, an unknown theme number → `shape`; unused themes dropped and what
  remains must number 3–8. ONE retry on a refused answer, both billed; a failed pass stores nothing. The
  SUMMARY never fails a pass: missing, over `SPRINT_THEME_CAPS.summaryChars` (240), or carrying ANY
  numeral (`\p{Nd}\p{No}\p{Nl}`, the D4 spelling — figures are code's, beside it) → `summary: null`.
- **COST**: one `cheapComplete` per changed sprint (tool-less, connectors isolated), recorded under
  feature `sprint_themes` — measured 2026-10-13 on workspace 1 (77 tickets): one call, 3,680 output
  tokens, US$0.0018 as recorded (the ambient-session path under-reports cached input tokens, as for the
  briefs).
- **READ**: `getSprintGraph` returns `themes` (`SprintTheme {name, summary}`; a stored row without a
  summary reads `null`, `sprintThemesOf`) and each node's `theme` only while the stored row is
  CURRENT for today's hash and version — otherwise null, and the SPA disables "Theme" with "Themes
  appear after Claude reads the sprint".

## Sprint code judgements (This Sprint → "Needs code")

A cheap batched yes/no per NOT-STARTED sprint ticket: will it most likely need code changes (work that
ends in a pull request)? It feeds the board's "Needs code" filter (docs/FRONTEND.md § This Sprint), which
keeps tickets with a pull request plus the Not started ones judged "code".

- **Where**: `src/review/sprint-code/` — `prompt.ts`, `validate.ts`, `manager.ts`; the input and store
  are core `db/sprint-code-judgements.ts`, the to-do is `db/sprint-graph.ts` `sprintCodeJudgeTodo`.
  Table `sprint_code_judgements` (migration `0132`): one row per (account, workspace, ident).
- **WHO IS ASKED**: shared `sprintCodeAsked` — a sprint ticket (never a ghost) whose bucket MEANS Not
  started and that has no pull request of ANY state. The graph fold sets `node.codeJudgement` only for
  those (`{state: 'code' | 'no_code' | 'pending' | 'off', reason}`); every other node carries `null`.
- **WHEN**: step 3 of the AFTER-READ CHAIN (`review/sprint-briefs/index.ts`: briefs → themes → needs code
  → paths), never on a view. ⚠ It CALLS THE MODEL ONLY FOR A TICKET WHOSE TEXT CHANGED: a row is current
  while its `text_hash` (title, issue type, description clipped to 1,500 characters, ≤ 12 criteria) and
  `judge_version` (`SPRINT_CODE_JUDGE_VERSION`) match. A status move or a new assignee costs nothing.
- **BUDGET**: an AUTOMATIC run asks `automaticRunAllowed` itself (besides the chain's own gate — it may
  run long after the chain began) and is SKIPPED (`over_budget`), never queued; after the reader's Refresh
  (`manual`) it is never refused.
- **THE CALL**: ≤ `SPRINT_CODE_JUDGE_BATCH` (12) tickets per `cheapComplete` on the ACTIVE provider (the
  brief model), ≤ `SPRINT_CODE_JUDGE_RUN_CAP` (60) per pass; each ticket inside ONE per-call nonce fence
  (the text is attacker-authorable; the system prompt says it is data). Answer
  `{"tickets":[{"key","code","reason"}]}`. ⚠ Changing one word of `SPRINT_CODE_SYSTEM` is a new
  `SPRINT_CODE_JUDGE_VERSION`.
- **VALIDATION** (`validateSprintCode`): per ticket, never repaired — an unknown key or a non-boolean
  `code` drops that entry; a key answered twice two ways drops it; the REASON never drops the entry
  (missing, over `SPRINT_CODE_JUDGE_REASON_MAX` (120) or carrying any numeral → `null`). Keys left
  unanswered are retried ONCE in a second call; still missing, they wait for the next read.
- **COST**: every call is recorded (`recordAiUsage`, feature `sprint_code`, the provider and model that
  ran); each stored row carries its share. AI off (`config.aiEnabled` false) → no pass, and every asked
  node reads `off`, so the filter keeps only tickets with a pull request.
- **SPA**: the card's button `title` and accessible name carry "Likely needs code: <reason>" / "Likely no
  code"; under the Needs code filter a pending ticket stays on the board with a muted "Not judged yet"
  beside its key (lib/laneBoard.ts `ticketCodeNote`).

## Sprint paths (This Sprint, the sprint builder)

ONE agentic Sonnet 5.6 run per changed sprint — the SPRINT BUILDER — that picks up to 5 **CRITICAL PATHS**
(ordered ticket chains, ranked by risk to the sprint, each with a ≤ 40-character title, ONE sentence of
advice and a risk level) and up to 3 **CALL-OUTS** (a title + the tickets worth a look). It REPLACED the
Haiku sprint story (2026-10-17): `review/sprint-story/`, `db/sprint-story.ts` and `SprintStoryStrip` are
deleted; table `sprint_story` and `sprint_reads.story_attempt_*` are DORMANT. ⚠ CODE BUILDS THE MAP AND
COUNTS EVERY NUMBER; the model picks and words, with NO digit anywhere in its text.

- **Where**: `src/review/sprint-paths/` — `prompt.ts`, `validate.ts`, `agent.ts` (the SDK half),
  `manager.ts`; the input, store, pace and people are core `db/sprint-paths.ts`; the to-do is
  `db/sprint-graph.ts` `sprintPathsTodo` (folds exactly as `getSprintGraph` does, WITHOUT stamping the view or
  kicking a read) / `sprintPathsInputOf` (the ONE builder both share). Table `sprint_paths` (migration `0120`), ONE row per (account, workspace). The SPA half is This Sprint's **Critical path** view
  (`components/Activity/SprintBoards.tsx` `SprintPathsView`, state fold `sprintPathsModel.ts`; one lane per
  path on the lane board — docs/FRONTEND.md § This Sprint); the stored paths also mark the
  critical cards and arrows on the Theme and People views.
- **WHEN — THE AFTER-READ CHAIN** (`review/sprint-briefs/index.ts` `runSprintAfterRead`;
  registered by `registerAgenticRoutes`, never on a view): briefs (Haiku — every sprint ticket and ghost gets
  a summary) → themes (Haiku) → paths. A brief pass that did not finish starts nothing after it. The page
  reads `queued` while the chain holds the workspace (`markSprintPathsQueued`, released on every path).
- **THE INPUT** (`sprintPathsInput`, inside a per-run NONCE fence): the sprint name; the COLUMNS left to
  right (`statusLayout.columns`, each with its meaning when the name does not say it); counts (tickets,
  complete, in product review, not complete, open dependencies, chains as "N found, M listed below"); every SPRINT
  ticket as one line — key, short title, issue type, epic (when it has one — so "design work" is a code fact,
  not a guess from a title), theme, column name + its meaning, assigned / unassigned (⚠ NO PERSON IS NAMED), PR states
  (open / draft / failing checks / merged), the CURRENT brief's summary; the OUTSIDE tickets a sprint ticket
  `depends_on` or `builds_on` (key, title, status, complete or not); those LINKS with the brief's `why` (else
  the quote); the dependency CHAINS code found (`sprintChains`, delivery order, each cut to its LONGEST RUN
  of listed tickets — an unlisted ghost may sit at either end — with each cut end marked "(more work outside
  the sprint)", ≤ 8 listed). Plus ONE day line ("Sprint day: 4 of 14;
  days left after today: 10", from `sprintTimingFor`).
- **THE HASH**: sha256 over `[SPRINT_PATHS_VERSION, everything sent EXCEPT the day line]`. ⚠ The day line is
  now-derived and stays OUT (CLAUDE.md: a dormant sprint must not re-bill every day); the stored text carries
  no digit, so an older day never shows through. PR states and CI ARE in it, so a merge moves it — the next
  sprint read re-runs, bounded by the daily cap. Current only while `input_hash` matches AND `paths_version`
  is `SPRINT_PATHS_VERSION` (2: issue type + epic joined the ticket lines).
- **THE RUN** (`agent.ts`): ONE in-process tool, `submit_paths` on the `paths` MCP server; `tools: []`, Bash
  and every file / web tool on the deny list, the PreToolUse PATH GUARD over a throwaway cwd plus the
  `ownToolsOnlyHook` backstop and `ISOLATED_MCP`, `settingSources: []`. Agentic only so a refused answer can be
  fixed in the same run — it reads nothing from disk. Effort: `sdkModelOptions(model, 'diff_only')`.
- **VALIDATION** (`validateSprintPaths`, inside the tool — a refusal lists EVERY problem and what to do, ≤
  `SPRINT_PATHS_CAPS.maxSubmits` 3 calls — and AGAIN before storing): ≤ 5 paths, ≤ 3 call-outs (empty lists
  are valid); every ticket a key the INPUT listed (sprint or outside ticket, case-blind, stored as the input
  spells it; an unlisted ghost of a ghost is refused), none twice in one list, no empty list, ≤ 12 per path /
  20 per call-out; titles 1–40 chars, advice 1–200; risk `high` | `medium` | `low`. ⚠ THE DIGIT GATE: titles
  and advice must match `/^[^\p{Nd}\p{No}\p{Nl}]*$/u` — no number, no ticket key, no date, no other Unicode
  numeral; spelled-out counts are a prompt-only rule. PLAIN TEXT: no Markdown / HTML characters, no links.
  Paths are re-ordered high → medium → low, the model's order kept within a level.
- **STORE + READ**: `paths_json` holds KEYS only; `getSprintGraph` resolves idents on read against today's
  nodes (else `identOfKey`), dropping a key that no longer resolves. The page shows the LAST paths written
  (any version, marked `stale`) — the hash is the RE-BILL gate, never the display gate.
- **THE ATTEMPT, THE BACKOFF, THE DAILY CAP**: every run records `attempt_at / _hash / _error` on its own
  row (`SprintPathsFailure`: `refused` · `no_submit` · `stopped` (turns / budget) · `error`; null = stored). A
  failure for TODAY's hash is never run again until the hash moves — never a retry loop. At most
  `SPRINT_PATHS_DAILY_CAP` (default 12) runs per workspace per UTC day (`runs_day` + `runs_today`, counted
  BEFORE Claude is called); over it the pass answers `capped` and the status reads `failed` / `daily_cap`.
- **STATUS** (`sprintPathsStatusOf`, the ONE fold → `pathsStatus`): `current` · `writing`
  (`claimSprintPathsPass`, claimed SYNCHRONOUSLY) · `queued` · `failed` (backoff or cap) · `waiting` · `none`
  (AI off, no credential — `pathsCanRun` from the route — or fewer than 4 sprint tickets).
- **COST**: `SPRINT_PATHS_BUDGET_USD` (default $1) and `SPRINT_PATHS_MAX_TURNS` (8) per run, env only; spend
  recorded under feature `sprint_paths`, seam `agent`.
- **THE PACE** (`SprintGraphResponse.pace`, `sprintPaceOf`; code only, AI off too): `daysElapsed` /
  `daysTotal` / `timeUsedPct` from the real sprint window (null without one), and over SPRINT tickets:
  `tickets`, `live` (not in a Complete bucket), `done`, `productReview` (drawn in a Product review column: placed there, or moved by the merge rule),
  `codeMerged` (≥ 1 merged PR, none open, any column), `openDependencies` (`depends_on` edges from a live
  sprint ticket onto anything not Complete), `chains`.
- **THE PEOPLE** (`SprintGraphResponse.people`, `sprintPeopleOf`): one entry per distinct sprint ASSIGNEE
  through the ONE assignee → GitHub mapping, shared `sprintMembers` (`sprint-members.ts` — the Members
  filter's: an exact name match after case, accents and `. _ -`, or the name run together; a login matching
  two assignees joins neither). `reviewsWaiting` = open PRs in this workspace's repos with an outstanding
  `review_requests` row for any mapped login (`reviewsWaitingByLogin` — the same "reviews waiting" population the removed
  People report used). ⚠ No mapped login → `null`, never 0. GitHub-only members are not assignees and are left out.
- **THE CODE CARDS** (`SprintGraphResponse.signals`, `db/sprint-signals.ts`; shared `SprintSignal`,
  `SPRINT_SIGNAL_LABEL`): NO model, templated sentences in digits over counts taken from
  the SAME folded graph, computed on every GET from the DB only (never a tracker or GitHub call), shown with
  AI off too. Each carries its idents, drawn as ticket-key buttons that open the story view. On the Critical
  path view they follow Claude's call-outs, in order **Since you last looked**, **Out of step**, **Blocked
  outside the sprint**; **Pace** is not repeated there (the pace strip draws `SprintGraphResponse.pace`).
  Each is omitted when it has nothing to say.
  - *Out of step* (`outOfStepSignal`): sprint tickets whose stage disagrees with their PRs — In review with
    open PR (said apart: "with their code already merged" vs "with no pull request" — on workspace 1, 11 of
    the 14 had merged code: that team moves a ticket to In review AFTER the merge, so one count read as 14
    problems) · Complete with a PR still open · Not started with a PR open (a draft-only one said apart).
    "3 tickets: 1 in review with no pull request, 1 in review with its code already merged, 1 complete with
    a pull request still open."
  - *Pace* (`paceSignal`): "Day 9 of 14" + "64% of the sprint's time has gone and 35% of its tickets are
    complete (27 of 77)." — time share = day / days of shared `sprintDayOf` (today counts), from the SAME
    real sprint window as the pace (`sprintTimingFor`); none → no card. NEUTRAL: no "behind" /
    "on track" verdict, so no threshold exists. idents = the unfinished sprint tickets.
  - *Blocked outside the sprint* (`blockedOutsideSignal`): unfinished sprint tickets with a `depends_on`
    edge (tracker blocking link or a current brief's reading) onto a GHOST that is not Complete (status
    unknown counts as not complete), and how many of those outside tickets have not started. idents = both
    sides.
  - *Since you last looked* (`sinceLastLookedSignal`): stage moves grouped by the new stage (Complete
    first), tickets added to the sprint, PRs merged on sprint tickets — against a per-(account, workspace)
    BASELINE in `sprint_view_snapshots` (migration `0112`). Two slots: CURRENT is refreshed on
    every view; ⚠ it rolls into BASELINE only when it is ≥ `SPRINT_VISIT_GAP_MS` (30 min) old, i.e. the
    previous VISIT ended — so the page's own refetches (every 5 s while a pass runs) never erase the diff,
    and a move that happened while the reader was looking is not news. The title is "Since 3 hours ago"
    (the baseline's time). No card on a first-ever visit, when nothing moved, or when the baseline shares
    no ticket with today's sprint (a new sprint). ⚠ The snapshot is recorded only once a sprint read has
    produced sprint tickets — an empty list must never become a baseline that makes every ticket "added".
    A store failure only loses this card (never throws).

## Ask about this sprint (This Sprint)

`POST /api/sprint-graph/ask` — one Haiku 5.5 answer per turn (`review/sprint-ask/`), registered by
`registerAgenticRoutes`; the SPA gates it on `me.ai`. Grounded ONLY in the stored graph
(`getSprintGraph`: tickets with stage, status, assignee, epic, brief summary, criteria count and PRs; the
links; the sprint builder's stored critical paths and call-outs), the whole map inside ONE nonce fence and the prior turns inside another — a previous answer is
model text over the same data. ⚠ The turn cap is SERVER-side (`capAskHistory`: the newest
`SPRINT_ASK_MAX_TURNS` − 1 pairs, each re-capped; `trimmedTurns` counts the rest). Short Markdown naming
ticket keys; no ranking of people. Spend: feature `sprint_ask`. Tier `ai` + `ai_hourly`.

## The adoption report's commentary (Reports → Download report)

`POST /api/reports/ai-adoption/commentary` — one one-shot completion per slide (`review/adoption-report/`:
`prompt.ts`, `commentary.ts`, `routes.ts`), registered by `registerAgenticRoutes`; the SPA gates the
"Write commentary with AI" box on `me.ai.enabled` inside `AiRunGate kind="complete"`. At most eight
calls per download. The model is `SPRINT_BRIEF_MODEL` on Claude (Haiku 5.5) through `cheapComplete`
(the active provider; the WRITING RULES are added at the provider door).

- ⚠ **GROUNDING IS CODE'S.** The prompt carries only the slide title and its figure table
  (`commentaryFigures`: key, label, code's words, usable), inside a `---BEGIN FIGURES <nonce>---` fence
  (a review bot's label is reader-typed). Never a person, login, repo, workspace name or "Prepared
  for" (pinned by `routes.test.ts` on the captured prompt). The model must name every number as
  `{{key}}`; `validateCommentary` (shared) refuses the whole text on any numeral (Unicode too), any
  number or multiplying word ("three", "half", "twice", "percent"), a move word beside a change that is
  not clear, an unknown or unusable key, markup, `@`, a causal claim, or the wrong length. Valid ⇒ the TEMPLATE goes
  back and the SPA fills it; refused ⇒ `{source: 'fallback', reason: 'rejected'}` and the SPA uses
  `fallbackCommentary`. Nothing to interpret (only period phrases, sample sizes or zero counts) ⇒
  `nothing_to_say` with no call. A report the memo no longer holds ⇒ `stale` with no call (never a
  recompute; docs/AI-ADOPTION-REPORT.md § Routes).
- The reader's click: no `automaticRunAllowed`. Spend: feature `adoption_report`, seam `summary`,
  recorded on every completed call, accepted or refused (a machine-wide ledger row). `503
  no_credential` / `runtime`, `502` on any other failure. Tier `ai` + `ai_hourly`. Test seam
  `setAdoptionCommentaryCompleteForTests`. No `prompt-golden.json` entry: that file pins the code-review
  prompts only.

## Release blockers (This Sprint → Releases) — REMOVED 2026-12-04

"Explain what's blocking" (`POST /api/releases/blockers`, `review/release-blockers/`) is gone; "Do this next"
says what to finish, from code ([RELEASES.md](RELEASES.md) § Releases tab 3b). Its table
`release_blocker_reports` is dormant.

## Moved from CLAUDE.md (2026-10-26)

Verbatim text taken out of CLAUDE.md to keep it under its size budget. CLAUDE.md keeps a
shorter form of each rule; this is the full wording.

### The agentic features (the CLAUDE.md section as of 2026-10-25)

Claude Review (+ follow-up, auto review, chat, the per-ticket TICKET review, the CI review,
design diagrams, Check threads), AI Fix (+ Plan first), Resolve with Claude (removed 2026-11-07), the
reference-docs library, sprint briefs/paths and every one-shot completion. Details:
[docs/CLAUDE-REVIEW.md](CLAUDE-REVIEW.md). Non-negotiables:

- **ONE switch, `config.aiEnabled` = `ENSEMBLE_AI_DISABLED !== 'true'`.** `registerAgenticRoutes`
  registers NOTHING when off. `MeResponse.ai` carries `enabled` / `runtime` / `auth`; no
  credential swaps the Run button for ONE line, never hides the feature.
- **ONE CREDENTIAL LADDER FOR EVERY MODEL CALL** (`ai/credentials.ts` `resolveAiCredential`): the
  reader's Claude Code login first (a `claude` session on disk or `CLAUDE_CODE_OAUTH_TOKEN`), else
  the environment's `ANTHROPIC_API_KEY`; `ENSEMBLE_AI_USE_API_KEY=true` puts the key first. Agent runs
  pass the ladder's environment as the query `env` (`agentAuthOptions()`, so a login run never
  sees the key); one-shot `cheapComplete` (review/llm.ts) takes the Agent SDK on the login and the
  Anthropic API on the key. **No caller picks its own credential, and nothing is stored.** Copy
  says "runs on your own Claude Code login or Anthropic API key", never promises subscription
  billing. Per-review budget: `REVIEW_BUDGET_USD` (default $6.75). Spend is recorded
  (`recordAiUsage`), never metered.
- **No AI SDK in the npm manifest** — downloaded on the first boot (`ai/auto-install.ts`) / `ensemble ai install`
  and value-imported ONLY by `ai/runtime.ts` (`loadAgentSdk`/`loadAnthropicSdk`/`loadZod`);
  `build-release.mjs` asserts it.
- **THE CLAUDE SPEND BUDGET** (optional, per machine, `ai/budget.ts`): ⚠ **every AUTOMATIC model
  run asks the ONE gate first** (`review/budget-gate.ts` `automaticRunAllowed` / `ctx.aiBudget`) and
  is SKIPPED, never queued, when over; a reader's click is never refused (the SPA asks). On a
  subscription it is a share of the week and of the 5-hour session (Ensemble's own spend ÷ the estimated
  allowance; the 5-hour share follows the weekly one unless set) shown in PERCENTAGES ONLY — no US$
  on a subscription anywhere; the header item reads the SAME `['ai-budget']` query. Claude's usage
  reading (from the
  `loadAgentSdk` Query tap — never add per-runner forwarding) names the subscription and the reset,
  and NEVER blocks.
- **The agents' tools**: the reviewer and every chat are read-only with **`Bash` denied**; the
  fixer has Read/Glob/Grep + Write/Edit/MultiEdit + `submit_fix`, `DISALLOWED_TOOLS =
  ['Bash','NotebookEdit']` — **it builds and tests nothing**, and the SPA says "Not built or tested
  here." (templated) without promising CI. ⚠ `WORKTREE_RULES` and the tool list change together
  (`no-shell.test.ts`). Every agent run sits behind the PreToolUse PATH GUARD
  (`review/path-guard.ts`). Anything an agent reads from a PR is UNTRUSTED.
  ⚠ **THE ONE SHELL EXCEPTION: the workspace session** ("Implement story", docs/SANDBOX.md). Its Claude
  Code or Codex agent has a full shell, ONLY inside a sandbox `sandbox/runtime` started (no GitHub
  credential, no Docker socket, no writable host mount, the only way out Ensemble's allow-list proxy). It
  does NOT go through `ai/provider.ts` `runAgent`: the two drivers (`sandbox/drivers/claude.ts`
  `claude -p --input-format stream-json`, `sandbox/drivers/codex.ts` `codex app-server`) are the only
  code that starts either CLI in a sandbox, and neither picks its own model or effort (both come from
  `resolveSandboxAgentChoice`: `requestModelOf`, the provider's resolution, `agenticRunEffort`) —
  pinned by `provider-seam.test.ts`. Usage is recorded per turn (`story_plan` / `story_build`). The
  removed shell-less plan and build agents (`coding/story-build/plan-agent.ts`, `build.ts`, their write
  deny-list `protectWrites`) are gone; do not bring them back as a fallback (owner decision Q2).
- **Nothing is posted or pushed until the reader presses the button**, except the per-workspace
  auto-post (ON by default) / Push automatically (OFF) switches, and Implement / Fill gaps' opt-in
  "After the build: review and fix, then open the pull request" tick (docs/STORY-BUILD.md § The review
  loop). Auto-posting is AUTO RUNS ONLY, under
  the reader's account, ONE review, `COMMENT` unless `autoVerdict` (ON by default) allows
  stricter; ⚠ the `auto_post` record is CLAIMED (compare-and-set) BEFORE any GitHub write, a
  failure is recorded and NEVER retried. Every posted body carries the hidden marker so
  `isLimnPostedComment` holds.
- **Auto review is OFF per workspace until switched on**; ONE start rule (`autoReviewDue`); it
  re-reviews once per new HEAD; only a PERSON's or a REVIEW bot's (`=== 'review'`) comments count,
  never Ensemble's own. A succeeded auto run on the reader's own PR may start an AUTO FIX (≤ 3 per PR
  per 24h, `workspaces.auto_fix_enabled` OFF by default).
- **Thread judgements**: "what Claude says now" is ONE fold, `currentThreadAssessmentsForPrs`
  (latest review + later Check threads, newer wins); words only from `lib/claudeThreadMarker.ts`.
- **Separate processes, never inside a PR review**: the CI review (`review/ci-review/`; one run per
  PR × head × failing set; the signed log URL never leaves the server), the TICKET review
  (`review/ticket-review/`; currency is a server FINGERPRINT; ONE story per ticket via
  `ticketStory`; the Jira apiRoot fold is ONE `jiraApiRoot`), design diagrams (`review/diagrams/`,
  only `diagram_type = 'design'` rows read). ⚠ `tracker/runtime.ts` opens the DB at import — keep
  review-side tracker imports LAZY.
- **AI Fix has TWO seeds**, `review` (built server-side from the stored run; items selected by
  stable key) and `plain`. `comments`/`ci_analysis` seeds 400 `SeedRemoved` but still read as
  history. Plan mode is MANUAL and READ-ONLY. URL paths kept (`/api/pro/prs/:id/ai-fix*`).
- **The moved modules take ONE `AgentContext`** (`review/agent-context.ts`), never the platform
  context.
- ⚠ **EVERY MODEL CALL GOES THROUGH `ai/provider.ts`** ([docs/CODEX-PLAN.md](CODEX-PLAN.md)
  § 3.1): runners call the run's provider's `runAgent` (`runProvider`), `cheapComplete` calls `.complete`. ONLY
  `ai/providers/claude.ts` (+ `ai/runtime.ts`) calls `query`/loads an SDK, and adds the path guard,
  own-tools hook and isolation to every run (`provider-seam.test.ts`). Budget folds filter
  `ai_usage.provider` (sqlite `0127`). ⚠ Codex: Phase 3 is complete (see § Codex, the second
  provider); a Codex change must leave Claude's prompts byte-identical (`prompt-golden.json`).
- **SonarCloud** ([docs/SONARCLOUD.md](SONARCLOUD.md)) and **reference docs**
  ([docs/REFERENCE-DOCS.md](REFERENCE-DOCS.md)): sealed write-only tokens; one stored Sonar
  snapshot per (PR, head) kept only when SonarCloud analysed THIS head; the docs library is
  server-written files, crawls same-host only with LINEAR scanners over untrusted text, and every
  doc link goes through `resolveDocLink`.

## Measuring reviews (`scripts/review-eval.mjs`, 2026-10-31)

Reviews vary run to run (sampling with no temperature control, model-chosen exploration and
specialists, the confirm-or-drop threshold). To compare setups, `scripts/review-eval.mjs` runs N
FRESH reviews per PR through the local API and scores each against a hand-written list of KNOWN
issues: per-issue hit rate, recall per run, unmatched findings, words and cost. The cases file lives
OUTSIDE the repo (`~/.ensemble/review-eval/cases.json`: it describes a team's private code); results go to
`~/.ensemble/review-eval/results/`. `--score <results.json>` re-scores saved runs after a pattern is
refined. A manual run never posts, but each becomes that PR's latest review in the app.

**First results (2026-11-01, 18 known issues on 5 PRs, fresh runs):** Claude Opus alone 46% mean
recall ($14.77 / 15 runs; 5 issues found every run, 8 never); Codex alone 54% (9 runs; the ChatGPT
5-hour limit cut the rest); Claude + Codex combined ≈ 79%. The variance is mostly SYSTEMATIC: each
model reliably finds its own kinds of issue and reliably misses the other's. Specialists chosen in
code for Claude (impact + tests always, then accessibility or security; tried and REVERTED) moved
WHICH issues were found (52%) at twice the cost and with more test-gap noise.
A REVIEW PLAN (code ranked up to 15 changed files by risk; the reviewer had to report on each, tried
and REVERTED) made it worse: 37% recall, 1 issue found every run, and the reviewer marked 14–15 of 15
files "checked" even where it missed the issue. `claude_reviews.coverage` (migration 0150) stays as a
DORMANT column: nothing writes or reads it.

**Impact-ranked diff cap (2026-11-08, not measured yet):** when the diff cap trims a big PR,
`prepareReview` now keeps files by IMPACT (`review/diff-rank.ts` `capDiffRanked`: contract files
first whatever their size, then code, then tests, then non-code; API-touching and bigger changes first
within a tier; ties on path) instead of alphabetical diff order. The kept files stay in diff order
and the prompt's instructions are unchanged: this changes WHICH files are included under the cap, not
how the reviewer is told to work. It is not the review plan above. A file too big for the budget is
skipped; the top-ranked file is kept alone only when nothing fits. Chat shares `prepareReview`, so it
gets the same files. The other `capDiff` callers (CI, ticket, thread check, diagrams) are unchanged.

**Claude + Codex at the same time, with the finding check (2026-11-01, `--pair`):** 9 full pair runs
found 87% of the known issues on average (the earlier sequential pair ≈ 79%), about 4–7 minutes per
run. The ChatGPT Plus 5-hour limit cut Codex after 9 halves; the 6 runs left were Claude alone with
the new prompt and check: 43% (46% before), so the relaxed prompt does not lift Claude alone. The
check ran 49 times and asked nothing as a question; both were removed (§ The finding check). Codex's specialists (impact, security, tests) used about 73% of its input tokens.
