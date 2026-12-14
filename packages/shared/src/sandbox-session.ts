// A WORKSPACE SESSION ON THE WIRE (docs/SANDBOX.md § Sessions). The new Implement: one disposable
// sandbox per story_builds row, holding every workspace repository, the ticket and the reader's notes;
// the reader talks to the agent, presses Start build, reviews the diffs and pushes (the EXISTING push
// routes, `STORY_BUILD_API.repoPush` / `pushAll`).
//
//   POST /api/story-builds                      start (boot the sandbox)         → StoryBuildStartResponse
//   GET  /api/story-builds/:id                  StoryBuild, with `session`
//   GET  /api/story-builds/:id/stream           SSE: SandboxSessionStreamEvent frames
//   POST /api/story-builds/:id/messages         one chat turn                     → SandboxSessionActionResponse
//   POST /api/story-builds/:id/interrupt        Stop the running turn             → SandboxSessionActionResponse
//   POST /api/story-builds/:id/build            Start build (the ticket is read again first)
//   POST /api/story-builds/:id/network/allow    an Allow click                    → SandboxNetworkAllowResponse
//   GET  /api/story-builds/:id/diff             every repository's stored patch   → SandboxSessionDiffResponse
//   POST /api/story-builds/:id/resume           re-boot a closed session from its stored patches
//   POST /api/story-builds/:id/discard          tear everything down              → StoryBuildDiscardResponse
//
// THE STATUS stays the old StoryBuildStatus (the one-open-session-per-ticket index, the sprint mark and
// the push code read it); the SESSION PHASE is the finer word (`story_builds.session_phase`), and the
// status is DERIVED from it by `sandboxSessionStatus` — never written apart.
import type { SandboxAgentErrorCode, SandboxAgentEvent, SandboxAgentMode, SandboxAgentState } from './sandbox-agent.js';
import type { SandboxServicesStatus } from './sandbox-services.js';
import type { BuildPlanView, StoryBuildPr } from './build-plan.js';
import type { StoryBuildStatus } from './story-build.js';
import type { StoryBuildLoop } from './story-build-loop.js';
import type { AiProviderId } from './types.js';

export type SandboxSessionPhase =
  /** The runtime, the proxy, the repositories, the reader's notes and the agent are being set up. */
  | 'booting'
  /** The agent is waiting for the reader (chat mode). */
  | 'ready'
  /** A chat turn is running. */
  | 'chatting'
  /** Plan first: the opening planning turn (or its repair) runs. */
  | 'planning'
  /** Plan first: a usable plan waits for the reader (live, or closed and resumable). */
  | 'plan_ready'
  /** Plan first: a reply, message or repair turn runs on an existing plan. */
  | 'revising'
  /** Start build was pressed: a build-mode turn is running. */
  | 'building'
  /** A build turn ended and its patches are stored: Push, or keep talking. */
  | 'built'
  /** Every repository with changes is pushed. */
  | 'pushed'
  | 'discarded'
  | 'failed';

export const SANDBOX_SESSION_PHASES: readonly SandboxSessionPhase[] = [
  'booting',
  'ready',
  'chatting',
  'planning',
  'plan_ready',
  'revising',
  'building',
  'built',
  'pushed',
  'discarded',
  'failed',
];

const STATUS_OF: Readonly<Record<SandboxSessionPhase, StoryBuildStatus>> = {
  booting: 'assessing',
  ready: 'plan_ready',
  chatting: 'planning',
  planning: 'planning',
  plan_ready: 'plan_ready',
  revising: 'planning',
  building: 'building',
  built: 'ready',
  pushed: 'ready',
  discarded: 'discarded',
  failed: 'failed',
};

/** The StoryBuildStatus a phase is stored as (open/running exactly as the old flow's words). */
export function sandboxSessionStatus(phase: SandboxSessionPhase): StoryBuildStatus {
  return STATUS_OF[phase];
}

/** The sandbox is (or should be) running: the phases a restart or an idle teardown cuts off. */
export const SANDBOX_SESSION_LIVE_PHASES: readonly SandboxSessionPhase[] = ['booting', 'ready', 'chatting', 'planning', 'plan_ready', 'revising', 'building', 'built'];

/** Open sessions (a running sandbox) per machine (LIMN_SANDBOX_MAX_SESSIONS). */
export const SANDBOX_MAX_OPEN_SESSIONS_DEFAULT = 4;
/** Build-mode turns running at once on this machine, story and fix alike (LIMN_SANDBOX_MAX_BUILDS). */
export const SANDBOX_MAX_BUILDS_DEFAULT = 3;
/**
 * A session with no turn and no reader action for this long is closed: its sandbox is stopped and
 * removed, its stored changes kept (Resume starts it again). LIMN_SANDBOX_IDLE_MINUTES.
 */
export const SANDBOX_IDLE_MINUTES_DEFAULT = 15;
/** One agent turn running longer than this is stopped (LIMN_SANDBOX_TURN_MAX_MINUTES). */
export const SANDBOX_TURN_MAX_MINUTES_DEFAULT = 120;

/** `GET /api/sandbox/running`: the sandboxes of this Limn running now. `running` null: no runtime answered. */
export interface SandboxRunningStatus {
  running: number | null;
  problem: string | null;
}

/** `POST /api/sandbox/stop-all`: every session closed, then every leftover removed. */
export interface SandboxStopAllResult {
  /** Sandboxes stopped (sessions closed, or leftovers removed). */
  stopped: number;
  /** Still running afterwards (null: no runtime answered). */
  running: number | null;
  /** One line when something could not be removed. */
  problem: string | null;
}
/** A reader's message, in characters. */
export const SANDBOX_MESSAGE_MAX = 8_000;
/** Conversation items kept on the row (the oldest go first). */
export const SANDBOX_CONVERSATION_MAX = 400;

// ---- what the session shows --------------------------------------------------------------------------

/** `task`: an AI Fix session reading its pull request (a story session reads its `ticket`). */
/** `docs`: Implement with docs copies a read-only subset of the reference library into the sandbox. */
export type SandboxBootStepKey = 'runtime' | 'image' | 'network' | 'proxy' | 'sandbox' | 'ticket' | 'task' | 'repos' | 'docs' | 'services' | 'agent' | 'patches';
export type SandboxBootStepState = 'running' | 'done' | 'failed' | 'skipped';

export interface SandboxBootStep {
  key: SandboxBootStepKey;
  /** Plain words: "Starting the sandbox". */
  label: string;
  state: SandboxBootStepState;
  /** The latest line of progress, or why it failed. */
  detail: string | null;
}

/** One row of the conversation, as stored and as streamed. The agent's partial deltas are NOT stored. */
export type SandboxConversationItem =
  | { kind: 'reader'; id: string; text: string; at: string; build: boolean }
  | { kind: 'agent'; id: string; text: string; at: string }
  | { kind: 'tool'; id: string; tool: string; summary: string; ok: boolean | null; output: string | null; at: string }
  | { kind: 'turn'; id: string; turn: number; mode: SandboxAgentMode; outcome: string; costUsd: number | null; at: string }
  | { kind: 'notice'; id: string; text: string; at: string }
  | { kind: 'error'; id: string; code: SandboxAgentErrorCode | 'session'; text: string; at: string };

/** One Network panel row (one per source, host, port and verdict; `count` climbs). */
export interface SandboxNetworkEntry {
  key: string;
  source: string | null;
  host: string;
  port: number;
  allowed: boolean;
  reason: string | null;
  /** 'ticket': a read Ensemble made on the HOST for `ensemble-ticket` (docs/SANDBOX.md § The ticket relay). */
  via: 'forward' | 'anthropic' | 'chatgpt' | 'ticket';
  count: number;
  up: number;
  down: number;
  lastStatus: number | null;
  firstAt: string;
  lastAt: string;
}

/** Where one repository is inside the sandbox. */
export interface SandboxSessionRepo {
  repoId: number;
  fullName: string;
  /** Absolute path inside the sandbox (the reader's own path when the folder matched). */
  path: string;
  branch: string;
  baseSha: string;
}

/** The Ticket panel: what TICKET.md holds now (read at the start and again at Start build). */
export interface SandboxSessionTicket {
  /** `AC1: text`, in the story view's order. */
  criteria: string[];
  /** The open points, one plain line each. */
  openPoints: string[];
}

export interface SandboxSessionSpend {
  /** US$ the provider reported (null when it reports none: Codex on ChatGPT). */
  costUsd: number | null;
  inputTokens: number;
  outputTokens: number;
  turns: number;
}

/** `StoryBuild.session` — set on every session row; null on a row of the old plan/build flow. */
/** One screenshot the agent took, as the build tab shows it live. */
export interface SandboxLiveShot {
  sha: string;
  /** The file's name (`<time>-<page>-<width>.png`). */
  name: string;
  at: string;
}

// ---- AI Fix: live item progress ------------------------------------------------------------------------

/**
 * AI FIX'S LIVE ITEM PROGRESS (docs/SANDBOX.md § AI Fix sessions → Live item progress). While a fix runs, the
 * agent says per item what it is doing by running `node ~/.limn/fix-progress.cjs <ref> working|fixed|left
 * "<reason>"`; the host reads the line out of that command's output (the channel the session already has) and
 * keeps the LATEST state per item. What the agent SAYS, never a proven fact: the final report (`AiFix.changeReport`)
 * stays the record and, once a valid one is stored, these are cleared.
 *   working  the agent says it is working on the item now
 *   fixed    the agent says it fixed it
 *   left     the agent says it leaves it on purpose (`reason` says why)
 */
export type AiFixItemLiveState = 'working' | 'fixed' | 'left';

export interface AiFixItemLive {
  /** A ref of this fix's frozen item list (`AiFix.reviewItems[].ref`); any other is dropped by the server. */
  ref: string;
  state: AiFixItemLiveState;
  /** `left`: the agent's reason, ≤ AI_FIX_PROGRESS_REASON_MAX characters. null otherwise. */
  reason: string | null;
  /** ISO: when the agent said it. */
  at: string;
}

export interface AiFixLiveProgress {
  /** One per item the agent spoke about, its latest state, in the order first said. */
  items: AiFixItemLive[];
  /** Updates taken in the current build turn (≤ AI_FIX_PROGRESS_MAX_UPDATES; the rest are dropped). */
  updates: number;
  /** Updates refused in the current build turn (an unknown ref, a bad state, over the cap). */
  dropped: number;
}

/** An item's reason is clipped to this many characters. */
export const AI_FIX_PROGRESS_REASON_MAX = 300;
/** At most this many item updates are taken per build turn. */
export const AI_FIX_PROGRESS_MAX_UPDATES = 200;

export interface StoryBuildSession {
  phase: SandboxSessionPhase;
  /** The runtime that ran it ('docker' today), null before detection. */
  runtime: string | null;
  /** One line about the runtime's licence (Docker Desktop), or null. */
  runtimeNote: string | null;
  provider: AiProviderId | null;
  model: string | null;
  effort: string | null;
  agentState: SandboxAgentState | null;
  mode: SandboxAgentMode;
  /** The sandbox is running now (false after an idle teardown, a restart, a failure, a discard). */
  live: boolean;
  /** A closed session with stored patches can be booted again from them. */
  resumable: boolean;
  boot: SandboxBootStep[];
  /** Plain lines from the boot: what was left out, what could not be cloned. */
  notes: string[];
  conversation: SandboxConversationItem[];
  repos: SandboxSessionRepo[];
  startDir: string | null;
  /** "The model's sign-in stays on your computer." — the credentials mode, in one line. */
  credentialLine: string | null;
  services: SandboxServicesStatus | null;
  network: SandboxNetworkEntry[];
  /** Screenshots the agent took in the build's browser, newest first, checked and copied out as it took them
   *  (docs/SANDBOX.md § The browser → Live screenshots). Each is `GET /api/story-builds/:id/shots/:sha`. */
  liveShots?: SandboxLiveShot[];
  /** AI Fix only: what the agent said per item during the run (cleared when a valid report is stored). Absent on
   *  a story session, an older row and a fix whose agent said nothing yet. */
  fixProgress?: AiFixLiveProgress | null;
  spend: SandboxSessionSpend;
  /** The ticket as the agent was last told it (TICKET.md): `AC<n>: text` lines and the open points. */
  ticket: SandboxSessionTicket;
  /** ISO: when an idle session will be closed; null while a turn runs or when closed. */
  idleCloseAt: string | null;
  /** Plan first (every new story session): the plan stage. null on older sessions and AI Fix. */
  plan: BuildPlanView | null;
}

// ---- the stream ----------------------------------------------------------------------------------------

/**
 * One SSE frame of `GET /api/story-builds/:id/stream` for a session (`data: <JSON>`). The stream stays
 * open while the sandbox runs; it starts with ONE `snapshot` (the whole `StoryBuildSession`), then the
 * changes. `done` ends it (the sandbox closed); the client then re-reads the session.
 */
export type SandboxSessionStreamEvent =
  | { type: 'snapshot'; session: StoryBuildSession }
  | { type: 'phase'; phase: SandboxSessionPhase; error: string | null }
  | { type: 'boot'; step: SandboxBootStep }
  | { type: 'agent'; event: SandboxAgentEvent }
  | { type: 'item'; item: SandboxConversationItem }
  | { type: 'network'; entry: SandboxNetworkEntry }
  | { type: 'services'; status: SandboxServicesStatus }
  /** A screenshot the agent took was copied out (newest first). */
  | { type: 'shots'; shots: SandboxLiveShot[] }
  /** AI Fix: the agent's item progress changed (a new state, or cleared because a valid report was stored). */
  | { type: 'fix_progress'; progress: AiFixLiveProgress }
  /** Plan first: the plan stage changed (a new revision, a decision, a reply, approval). */
  | { type: 'plan'; plan: BuildPlanView }
  /** Plan first: the planned pull requests after a build turn's extraction. */
  | { type: 'prs'; prs: StoryBuildPr[] }
  /** The review loop moved (state, round, pause): the tab refetches the build for the rounds. */
  | { type: 'loop'; loop: StoryBuildLoop }
  | { type: 'done' };

// ---- bodies --------------------------------------------------------------------------------------------

/** `POST /api/story-builds` for a session. `provider`/`model`: the reader's pick (absent ⇒ the default). */
export interface SandboxSessionStartBody {
  workspaceId: number;
  ident: string;
  /** Fill gaps adds the story check's verdicts to the ticket. Default 'implement'. */
  action?: 'implement' | 'fill_gaps';
  provider?: AiProviderId;
  model?: string;
  /** IGNORED since 2026-11-12: every session gets the reference documents when the library has one, and the
   *  agent decides whether they help. Kept on the wire for an older SPA. */
  docs?: boolean;
  /** "Push and open the pull request when the build finishes" (docs/STORY-BUILD.md § Push automatically).
   *  Off unless `true`; the reader may change it in the tab until the build pushed (`STORY_BUILD_API.autoPush`). */
  autoPush?: boolean;
  /** With `autoPush`: the review + fix rounds before the pull request opens (1..6, default 5, or Settings → AI). */
  loopRounds?: number;
  /** "Approve the plan automatically": every open point is taken as Agree and the build starts at once.
   *  Never writes the ticket. Off unless `true`; changeable in the tab until the plan is approved. */
  autoApprovePlan?: boolean;
  /** BUILD END TO END (docs/STORY-BUILD.md § Build end to end): the plan approved automatically, the review
   *  loop (`loopRounds`, default 5, or Settings → AI), and — once the PRs are open — the Jira ticket updated from the plan and a
   *  comment on it, under the reader's login. Implies `autoApprovePlan` and `autoPush`. */
  endToEnd?: boolean;
  /** "Treat as a hotfix" (docs/STORY-BUILD.md § Hotfix builds): each repository with a release is fixed on its
   *  latest release and the fix ported to the default branch. Refused with `autoPush` / `endToEnd`. */
  hotfix?: boolean;
}

/** `POST …/messages`. 1..SANDBOX_MESSAGE_MAX characters. */
export interface SandboxSessionMessageBody {
  text: string;
}

/** `POST …/build`. `text`: optional words added to the build instruction. */
export interface SandboxSessionBuildBody {
  text?: string;
}

/** 202 — the turn (or the boot) started; follow the stream. */
export interface SandboxSessionActionResponse {
  buildId: number;
}

/** `POST …/network/allow`. `rule`: a host, `*.suffix` or `host:port`. */
export interface SandboxNetworkAllowBody {
  rule: string;
  scope: 'session' | 'workspace';
}

export interface SandboxNetworkAllowResponse {
  rule: string;
  scope: 'session' | 'workspace';
}

/** `GET …/diff`: every repository's stored patch (the per-repository `…/repos/:repoId/diff` stays). */
export interface SandboxSessionDiffResponse {
  repos: Array<{ repoId: number; fullName: string; baseSha: string; patch: string | null; filesChanged: string[]; insertions: number | null; deletions: number | null }>;
}

/** `story_build_repos.stat_json`. */
export interface SandboxRepoStat {
  files: number;
  insertions: number;
  deletions: number;
  commits: number;
}

export type SandboxSessionErrorCode = 'NoRuntime' | 'TooManySessions' | 'BuildBusy' | 'AgentBusy' | 'NotLive' | 'NotResumable' | 'NetworkRule';

/** Every session path (the backend's registration, the client and the rate-limit tiers). */
export const SANDBOX_SESSION_API = {
  messages: '/api/story-builds/:id/messages',
  interrupt: '/api/story-builds/:id/interrupt',
  build: '/api/story-builds/:id/build',
  networkAllow: '/api/story-builds/:id/network/allow',
  diff: '/api/story-builds/:id/diff',
  resume: '/api/story-builds/:id/resume',
} as const;

export type SandboxSessionApiRoute = keyof typeof SANDBOX_SESSION_API;

export function sandboxSessionPath(route: SandboxSessionApiRoute, id: number): string {
  return SANDBOX_SESSION_API[route].replace(':id', String(id));
}
