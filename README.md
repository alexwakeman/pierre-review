# Ensemble (`ensemble-review`)

**From ticket to merged pull request, on your own machine. You press the button.**
Ensemble checks a ticket against your docs and code, implements it in a sandbox,
reviews the change with Claude and Codex, fixes what they find and brings it to a
merge, on your own AI account. It also shows your team's pull requests across every
GitHub repository: what is waiting on you, what is stuck and what can land now.

Already run a review bot (CodeRabbit, Greptile, Copilot, …)? Ensemble sits above it:
which of the bot's comments were acted on and which a person still needs to read.

Third-party review-bot output (CodeRabbit · Greptile · Copilot · Qodo · Sourcery)
is a **first-class, triaged signal**, not generic noise: bot threads a later commit
has likely addressed vs the ones still needing a human, a per-vendor signal-to-noise
rate, and one-click bulk-resolve of the stale ones. **Claude Review** and **AI Fix**
run on the Claude plan you already have (your Claude Code login) or an Anthropic API key — see
[Review and fix with Claude](#review-and-fix-with-claude).

Repos are organised into **Workspaces** — a named group of repos, and the one scope
the whole app runs on. Every repo lives in exactly one workspace (new repos land in
**Default**, which you can rename but not delete), so switching workspace re-scopes
the feed, the timeline, the metrics and the review-bot settings together.

Ensemble runs **only on your machine**: SQLite, your `gh` CLI for GitHub, no accounts and
no hosted backend. `npx ensemble-review` opens straight to the app. It is free for
individuals and small teams; a team config (one GitHub file that sets up a workspace for everyone) needs a licence key (see [License](#license)). (The package was `limn-review`, and before that
`pierre-review`; both names are deprecated. Your data moves from `~/.limn` to `~/.ensemble`
once, on first start, and settings named `LIMN_…` still work.)

## Screenshots

Pending — everything waiting on you or your workspace, across every repository, in
ranked tabs:

![Ensemble Pending board](apps/landing/public/shots/pending-board.png)

Open any pull request inside the app. Overview says whether it can land, what the AI
review found, the checks and the people on it:

![Ensemble PR detail](apps/landing/public/shots/pr-detail.png)

The Review tab lists every review thread beside the AI review's findings, grouped by
what is left to do; open one to read it, reply or resolve it, with every bot comment
graded for severity:

![Ensemble review threads](apps/landing/public/shots/pr-threads.png)

The pictures are taken from the demo data (`pnpm demo`, then `pnpm shots`); the Acme
team in them is made up.

## Prerequisites

- Node ≥ 22 (developed on 24)
- pnpm ≥ 9 (from a checkout)
- GitHub CLI (`gh`) authenticated: `gh auth login`. For org repos behind SSO you
  may need `gh auth refresh -h github.com -s read:org`.
- For AI Fix and Implement story: a container runtime (Docker, Colima or Podman) with
  at least 8 GB of memory, 4 CPUs and 60 GB of disk.

## Quick start

To use it: `npx ensemble-review`. To work on it, from a checkout:

```bash
pnpm install
cp .env.example .env        # optional; sensible defaults otherwise
pnpm db:migrate             # create the SQLite schema (also runs on startup)
pnpm dev                    # backend :4000 + frontend :5173
```

Open http://localhost:5173. Add repos from the UI (owner/name); the first sync
backfills the last 90 days, then each repo is re-synced as often as its activity
warrants.

By default bulky text (PR descriptions, diff hunks, commit messages) isn't stored —
it's fetched from GitHub when you open a PR and cached in the browser, keeping the DB
small and backfills fast. Comment and review text is always stored. Set
`PERSIST_BODIES=true` to store the rest locally too (larger DB, PR detail works fully
offline).

### One-off sync without the server

```bash
pnpm sync:once owner/repo
pnpm db:studio              # inspect the data
```

## Review and fix with Claude

Every pull request gets a **Claude** tab. It is on by default — there is no flag to
set. It runs on Claude or on Codex (see [Codex instead of Claude](#codex-instead-of-claude)).

- **Claude Review** — Claude reads the change and returns findings, each tied to a
  line. Tick the ones worth keeping and post them as **one** GitHub review. Paste in
  a story and it checks the change against it. **Auto review** reviews new pull
  requests as they arrive; it is off for every workspace until you switch it on.
- **Ask Claude** — a chat on the review, and on each finding.
- **AI Fix** — pick the review comments, failing CI or merge conflicts you want
  fixed. It works on a copy of the branch in a sandbox, shows you the diff, and
  pushes only when you click Push.
- **Implement story** — an agent implements a ticket in a sandbox and shows you one
  diff per repository; you press Push.

What the agents can do:

- The reviewer (and the chat) reads the code. It cannot edit files, run commands or
  reach the web.
- AI Fix and Implement story run commands, but only in a sandbox: a container or
  virtual machine on your computer, with no GitHub credentials. Their only way out is
  Ensemble's allow-list proxy. They need a container runtime such as Docker, Colima
  or Podman (see the docs' sandbox runtimes page).
- Nothing is posted or pushed until you press the button, unless you switch on an
  automatic setting yourself.

With an issue tracker connected (Jira, GitHub Issues or Linear, in Settings), a
review can fill its story from the linked ticket, auto review included. Without one,
paste the story in.

### Your Claude, not ours

It runs on the Claude plan you already have (Pro, Max or Ultra, through your Claude Code
login) or on an Anthropic API key. Ensemble stores neither and charges nothing; your plan or
your API bill covers the usage as usual. Every AI feature (reviews, fixes, chats, report write-ups) uses the same two
sources, first one wins:

1. **`ANTHROPIC_API_KEY`** in the environment (the default, and the route Anthropic
   recommends for tools built on the Agent SDK).
2. **Your Claude plan, through a Claude Code login** (run `claude` once to sign in), when no
   key is set. A run on the login never sees `ANTHROPIC_API_KEY`.

Untick **Use my API keys first** in Settings → AI (or set `ENSEMBLE_AI_USE_API_KEY=false`) to run
on your plan even with a key set. Codex reads `OPENAI_API_KEY`, but Codex runs on an API key are not
available yet. With
neither, the Run button is replaced by one line: *Sign in to Claude Code or set
ANTHROPIC_API_KEY*. The ladder lives in `apps/backend/src/ai/credentials.ts`.

### Codex instead of Claude

Every AI feature can run on Codex instead, on your own ChatGPT plan. One provider runs
everything at a time.

Codex comes with Ensemble (see One-time setup below). Sign in from **Settings → AI**, or:

```bash
npx ensemble-review ai login codex     # sign in with ChatGPT (add --device-auth on a headless machine)
```

Ensemble keeps its own Codex
sign-in in `~/.ensemble/codex`; your `~/.codex` is not read or changed. Codex with an
OpenAI API key is not available yet.

Pick the provider in **Settings → AI**, or set `ENSEMBLE_AI_PROVIDER` to `claude`, `codex`
or `auto` (the default: Claude when both are signed in, Codex when only Codex is).
Each run is labelled with the provider and model that ran it. On Codex the models are
`gpt-6.1-sol` (deep reviews), `gpt-6.1-terra` and `gpt-6-luna`. The rules are the same:
no shell, no web, and nothing posted or pushed until you press the button. The spend
budget counts Ensemble's share of your ChatGPT plan's 5-hour and weekly limits.

### One-time setup

Claude and Codex both work out of the box. The npm package ships no AI SDKs, so
`npx ensemble-review` stays small; the first time Ensemble starts, it downloads both in the
background (Claude about 110 MB, Codex about 360 MB unpacked) while you use the rest of
the app. Its progress shows where the Run buttons will be, with **Retry** if it fails.
Signing in to Claude Code or Codex is the only step.

To run the download yourself, or again:

```bash
npx ensemble-review ai install codex   # Claude and Codex; `ai install` alone is Claude only
```

This installs exact, pinned versions of the Claude Agent SDK and its peers, and the
Codex CLI, into `~/.ensemble/ai-runtime`. Set `ENSEMBLE_AI_AUTO_INSTALL=false` to skip the
automatic download (`ENSEMBLE_AI_DISABLED=true` skips it too). From a checkout (`pnpm dev`) they resolve from `node_modules`
and there is nothing to install. To use the `claude` you already have installed
instead of the bundled one, set `ENSEMBLE_CLAUDE_PATH=/path/to/claude`.

To hide every AI surface, set `ENSEMBLE_AI_DISABLED=true`.

## Bot-comment severity

Review-bot comments can be scored for **severity** (nit → critical) and **category** by a
small ML model, with badges on each comment and a rollup on the Bots tab. It uses no LLM
and costs nothing. The model runs inside Ensemble, at background priority. The first time,
press **Set up** in the app (a one-time download of about 240 MB), or run:

```bash
npx ensemble-review ml install     # or `ensemble ml install`
```

From a checkout, `pnpm dev` reads the model from the `packages/ml` submodule.
`ENSEMBLE_ML_DISABLED=true` turns scoring off. Full setup, tuning and caveats:
[docs/ML-SEVERITY.md](docs/ML-SEVERITY.md).

## Website

- `apps/site` is the small service behind ensemble.ac: the landing pages and the
  contact form. See [apps/site/README.md](apps/site/README.md).

## Layout

- `apps/backend` — Fastify API, Drizzle + SQLite, the GitHub sync engine; reporting,
  Bots Monitoring and Slack live in `src/platform/`
- `apps/frontend` — React + Vite + Tailwind + vis-timeline dashboard (served at `/app`)
- `apps/landing` — the marketing pages (prerendered; served by `apps/site`)
- `apps/site` — the website service (landing, contact form)
- `packages/shared` — the contract shared by both sides
- `packages/ml` — the bot-comment severity model (submodule)

See `CLAUDE.md` for the architecture and conventions.

## License

Ensemble is **source-available** under the [Ensemble License 1.0](./LICENSE).

- **Free** for individuals, and for any team or organisation where **3 people or
  fewer** use it. You may use, copy and change it.
- **More than 3 people** in one organisation (affiliates count together) need a
  commercial licence: one a year for the organisation, £600 for 4–10 people, £1,200
  for 11–25, £2,400 for 26–50, plus VAT where it applies; above 50, ask. See
  [pricing](https://ensemble.ac/pricing). Your AI usage is billed by your own
  provider, not included. Licences are sold by Corevo Systems Limited.
- You may **not** offer Ensemble, or a product built from it, as a competing
  commercial product or service.
- Copies you pass on must keep the licence and copyright notice.

The licence does not convert to MIT or any other licence over time.
