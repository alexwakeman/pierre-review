// THE AI FIX TAB'S SCREEN FOLDS (docs/FRONTEND.md § The AI Fix tab → The step bar, The receipt), pure and
// React-free so test/aiFixView.test.ts pins them. Each one READS fields the tab already has (the fix row,
// its session, the picker's preview, the head info); none decides a state the server owns.
//
//   fixSteps         the step bar: Choose · Setup · Plan · Fix · Check · Push, each done / current / waiting /
//                    skipped. Setup is the sandbox being made (session phase 'booting', a start on its way, a
//                    fix waiting for a free sandbox); Fix is current only while a build turn runs
//   fixLedger        every asked item in ONE outcome group: Fixed · Left on purpose · Nothing reported · Left out;
//                    while the fix runs: Working on · Fixed · Left on purpose · Waiting · Left out, from what the
//                    agent says per item (`session.fixProgress`)
//   fixHeadline      "1 of 16 fixed" and its tail; running: "Fixing 16 items" and "3 fixed, 1 left on purpose"
//   ledgerItemText   an item's title as plain words (no raw markdown, no mid-sentence "…"), and who raised it
//   nextFixKeys      "Fix the N next": the picker keys of the items with no outcome, matched from existing data
//   pushTargetOffReason / defaultBranchName   the push bar's words
//   recentActivity / workTurns               the agent's work, short
import { aiFixLoopRunning } from '@pierre-review/shared';
import type {
  AiFix,
  AiFixLiveProgress,
  AiFixPickerPreview,
  AiFixReviewItem,
  AiFixReviewItemKind,
  PrHeadInfo,
  SandboxConversationItem,
  StoryBuildSession,
} from '@pierre-review/shared';

// ---- plain words ----

/**
 * One line of plain words from text that may carry markdown or a bot's styling lead ("_⚠️ Potential
 * issue_ — `botUserIds()` runs…", "**Suggestion** — …"): links keep their words, emphasis and code
 * marks go, a leading emoji run goes, and a short styled lead before " — " goes.
 */
export function plainWords(s: string): string {
  let t = plainText(s);
  // A bot's label lead: up to four words, then " — " ("Potential issue — ", "🧹 Nitpick — ").
  const lead = /^[\p{Extended_Pictographic}\uFE0F\s]*[A-Za-z][A-Za-z ]{1,30}? — (.+)$/u.exec(t);
  if (lead != null && lead[1]!.length >= 12 && lead[0]!.indexOf(' — ') <= 34) t = lead[1]!;
  return t !== '' ? t : s.trim();
}

/** Text with its markdown marks taken out (links keep their words), on one line. The agent's own
 *  sentences (a change's summary, a reason) read through this. */
export function plainText(s: string): string {
  let t = s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_]+)[*_](?=$|[\s).,:;!?—-])/g, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^[#>\s]+/, '');
  t = t.replace(/^[\p{Extended_Pictographic}️‍\s]+/u, '');
  t = t.replace(/[*_`]+/g, (m) => (m.length > 1 ? '' : m)).replace(/\s+/g, ' ').trim();
  // A bot's label lead: up to four words, then " — " ("Potential issue — ", "🧹 Nitpick — ").
  const lead = /^[\p{Extended_Pictographic}️\s]*[A-Za-z][A-Za-z ]{1,30}? — (.+)$/u.exec(t);
  if (lead != null && lead[1]!.length >= 12 && lead[0]!.indexOf(' — ') <= 34) t = lead[1]!;
  return t !== '' ? t : s.trim();
}

/**
 * A title the server clipped ("…" at the end): cut back to its last whole sentence when it has one, so
 * a row never stops mid-sentence. With no whole sentence the clip stays (the "…" says it is cut).
 */
export function wholeSentences(s: string): string {
  if (!s.endsWith('…')) return s;
  const body = s.slice(0, -1);
  let end = -1;
  for (const m of body.matchAll(/[.!?](?=\s)/g)) end = m.index;
  return end >= 12 ? body.slice(0, end + 1) : s;
}

/** A reviewer thread's stored title is "@login: words" ("@coderabbitai (bot): …"): the words, and who. */
export function ledgerItemText(item: Pick<AiFixReviewItem, 'kind' | 'title'>): { title: string; who: string | null } {
  let title = item.title;
  let who: string | null = null;
  if (item.kind === 'thread') {
    const m = /^(@[^\s:]+(?: \(bot\))?|a reviewer): ([\s\S]+)$/.exec(title);
    if (m != null) {
      who = m[1]!.replace(/^@/, '').replace(/ \(bot\)$/, '');
      title = m[2]!;
    }
  }
  return { title: wholeSentences(plainWords(title)), who };
}

/** A picker row's title: plain words, a thread's "@login: " lead taken off (the row says who apart). */
export function pickerRowTitle(item: { section: string; label: string }): string {
  const thread = item.section === 'judged_threads' || item.section === 'untouched_threads' || item.section === 'style_bots';
  return ledgerItemText({ kind: thread ? 'thread' : 'finding', title: item.label }).title;
}

// ---- the receipt ----

export type LedgerGroup = 'working' | 'fixed' | 'left_on_purpose' | 'waiting' | 'nothing_reported' | 'left_out';

/** The finished receipt's groups, in order. */
export const LEDGER_GROUP_ORDER: readonly LedgerGroup[] = ['fixed', 'left_on_purpose', 'nothing_reported', 'left_out'];
/** The running ledger's groups, in order. */
export const LEDGER_RUNNING_ORDER: readonly LedgerGroup[] = ['working', 'fixed', 'left_on_purpose', 'waiting', 'left_out'];

export const LEDGER_GROUP_LABEL: Record<LedgerGroup, string> = {
  working: 'Working on',
  fixed: 'Fixed',
  left_on_purpose: 'Left on purpose',
  waiting: 'Waiting',
  nothing_reported: 'Nothing reported',
  left_out: 'Left out',
};

export interface LedgerRow {
  ref: string;
  kind: AiFixReviewItemKind;
  title: string;
  who: string | null;
  path: string | null;
  line: number | null;
  group: LedgerGroup;
  /** Left on purpose: the agent's reason. */
  reason: string | null;
  /** Fixed: the files whose change cites it, in the report's order. */
  files: string[];
  /** The group comes from what the agent SAID during the run (`session.fixProgress`), not from a report. */
  said: boolean;
}

export interface FixLedger {
  rows: LedgerRow[];
  counts: Record<LedgerGroup, number>;
  total: number;
  /** The fix is running: the groups are the running ones (LEDGER_RUNNING_ORDER). */
  running: boolean;
  /** Rows whose group is only what the agent said during the run (a finished fix with no report for them). */
  said: number;
}

export interface FixLedgerLive {
  /** A build turn runs now (the running ledger). */
  running?: boolean;
  /** What the agent said per item (`StoryBuildSession.fixProgress`). */
  progress?: AiFixLiveProgress | null;
}

/**
 * Every item the fix was asked about (`reviewItems`), each in ONE group, read off the agent's validated
 * report (`changeReport`, the same data as today's Changes / Not addressed / No report):
 *   fixed             a change cites it
 *   left_on_purpose   listed as not addressed, with the agent's reason
 *   left_out          did not fit the prompt budget (`included: false`): the agent never saw it
 *   nothing_reported  everything else (the report's `notReported`, or no report at all)
 * THE REPORT IS THE RECORD. What the agent SAID during the run (`live.progress`; the server clears it once a valid
 * report is stored) fills in only an item the report says nothing about: its fixed / left becomes the group,
 * marked `said` (a "working" with no later word stays nothing reported).
 * RUNNING (`live.running`): Working on · Fixed · Left on purpose · Waiting · Left out — the agent's latest word per
 * item, else an earlier turn's report (a follow-up), else Waiting.
 * null when the fix had no item list (your instruction, an older row).
 */
export function fixLedger(fix: Pick<AiFix, 'reviewItems' | 'changeReport'>, live: FixLedgerLive = {}): FixLedger | null {
  const items = fix.reviewItems ?? [];
  if (items.length === 0) return null;
  const report = fix.changeReport;
  const filesByRef = new Map<string, string[]>();
  for (const c of report?.changes ?? []) {
    for (const r of c.refs) {
      const list = filesByRef.get(r) ?? [];
      if (!list.includes(c.path)) list.push(c.path);
      filesByRef.set(r, list);
    }
  }
  const reasonByRef = new Map((report?.unaddressed ?? []).map((u) => [u.ref, u.reason]));
  const running = live.running === true;
  const saidByRef = new Map((live.progress?.items ?? []).map((p) => [p.ref, p]));
  const rows: LedgerRow[] = items.map((i) => {
    const { title, who } = ledgerItemText(i);
    const files = filesByRef.get(i.ref) ?? [];
    const p = i.included ? saidByRef.get(i.ref) : undefined;
    let group: LedgerGroup;
    let reason: string | null = null;
    let said = false;
    if (!i.included && files.length === 0 && !reasonByRef.has(i.ref)) group = 'left_out';
    else if (running && p != null) {
      group = p.state === 'working' ? 'working' : p.state === 'fixed' ? 'fixed' : 'left_on_purpose';
      reason = p.state === 'left' ? plainText(p.reason ?? '') || null : null;
      said = true;
    } else if (files.length > 0) group = 'fixed';
    else if (reasonByRef.has(i.ref)) {
      group = 'left_on_purpose';
      reason = plainText(reasonByRef.get(i.ref) ?? '') || null;
    } else if (p != null && p.state !== 'working') {
      group = p.state === 'fixed' ? 'fixed' : 'left_on_purpose';
      reason = p.state === 'left' ? plainText(p.reason ?? '') || null : null;
      said = true;
    } else group = running ? 'waiting' : 'nothing_reported';
    return { ref: i.ref, kind: i.kind, title, who, path: i.path, line: i.line, group, reason, files: said ? [] : files, said };
  });
  const order = running ? LEDGER_RUNNING_ORDER : LEDGER_GROUP_ORDER;
  rows.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
  const counts: Record<LedgerGroup, number> = { working: 0, fixed: 0, left_on_purpose: 0, waiting: 0, nothing_reported: 0, left_out: 0 };
  for (const r of rows) counts[r.group] += 1;
  return { rows, counts, total: rows.length, running, said: running ? 0 : rows.filter((r) => r.said).length };
}

/**
 * "1 of 16 fixed" and "1 left on purpose, 14 with nothing reported" (zeros left out; an item only said during the
 * run is "N as said during the run", never counted fixed or left). RUNNING: "Fixing 16 items"
 * (the items the agent was sent) and "3 fixed, 1 left on purpose" (what it said so far; empty until it says).
 */
export function fixHeadline(l: FixLedger): { headline: string; tail: string } {
  if (l.running) {
    const asked = l.total - l.counts.left_out;
    const said: string[] = [];
    if (l.counts.fixed > 0) said.push(`${l.counts.fixed} fixed`);
    if (l.counts.left_on_purpose > 0) said.push(`${l.counts.left_on_purpose} left on purpose`);
    return { headline: `Fixing ${asked} item${asked === 1 ? '' : 's'}`, tail: said.join(', ') };
  }
  // ⚠ The headline counts what the REPORT says. An item only SAID during the run (no report covers it) is counted
  // apart, never as fixed or left: a word said mid-run is not the record.
  const saidIn = (g: LedgerGroup): number => l.rows.filter((r) => r.said && r.group === g).length;
  const fixed = l.counts.fixed - saidIn('fixed');
  const left = l.counts.left_on_purpose - saidIn('left_on_purpose');
  const parts: string[] = [];
  if (left > 0) parts.push(`${left} left on purpose`);
  if (l.said > 0) parts.push(`${l.said} as said during the run`);
  if (l.counts.nothing_reported > 0) parts.push(`${l.counts.nothing_reported} with nothing reported`);
  if (l.counts.left_out > 0) parts.push(`${l.counts.left_out} left out`);
  return { headline: `${fixed} of ${l.total} fixed`, tail: parts.join(', ') };
}

/**
 * "FIX THE N NEXT": the picker keys of the items with no outcome (nothing reported, left out), matched
 * from data the tab already has. The key scheme is the server's (`review-seed.ts`): a finding or earlier
 * finding → `finding:<id>`, a thread → `thread:<id>`, a ticket item `S<n>-<ref>` → `story:<n-1>:<ref>`,
 * the merge → `conflict:merge`. A CI failure and a SonarCloud item carry no id on the fix, so they match a
 * picker item of their section with the SAME title, path and line (the server writes both from one
 * value). Only keys the current picker lists are returned: an item the picker no longer offers is gone.
 */
export function nextFixKeys(
  fix: Pick<AiFix, 'reviewItems' | 'changeReport'>,
  preview: Pick<AiFixPickerPreview, 'items'> | null | undefined,
): string[] {
  const ledger = fixLedger(fix);
  if (ledger == null || preview == null) return [];
  const listed = new Set(preview.items.map((i) => i.key));
  const byRef = new Map((fix.reviewItems ?? []).map((i) => [i.ref, i]));
  const out: string[] = [];
  for (const r of ledger.rows) {
    if (r.group !== 'nothing_reported' && r.group !== 'left_out') continue;
    const it = byRef.get(r.ref);
    if (it == null) continue;
    const key = pickerKeyOf(it, preview);
    if (key != null && listed.has(key) && !out.includes(key)) out.push(key);
  }
  return out;
}

function pickerKeyOf(it: AiFixReviewItem, preview: Pick<AiFixPickerPreview, 'items'>): string | null {
  switch (it.kind) {
    case 'finding':
    case 'earlier_finding':
      return it.findingId != null ? `finding:${it.findingId}` : null;
    case 'thread':
      return it.threadId != null ? `thread:${it.threadId}` : null;
    case 'story': {
      const m = /^S\d+-(.+)$/.exec(it.ref);
      return it.ticketIndex != null && m != null ? `story:${it.ticketIndex}:${m[1]}` : null;
    }
    case 'merge_conflicts':
      return 'conflict:merge';
    case 'ci_failure':
    case 'sonar_issue': {
      const section = it.kind === 'ci_failure' ? 'ci_failures' : 'sonar';
      const hit = preview.items.filter((p) => p.section === section && p.label === it.title && p.path === it.path && p.line === it.line);
      return hit.length === 1 ? hit[0]!.key : null;
    }
  }
}

// ---- the step bar ----

export type FixStepId = 'choose' | 'setup' | 'plan' | 'fix' | 'check' | 'push';
export type FixStepState = 'done' | 'current' | 'waiting' | 'skipped';
export interface FixStep {
  id: FixStepId;
  label: string;
  fact: string;
  state: FixStepState;
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function turnsOf(conversation: readonly SandboxConversationItem[] | undefined, mode: 'chat' | 'build'): number {
  return (conversation ?? []).filter((c) => c.kind === 'turn' && (mode === 'build' ? c.mode === 'build' : c.mode !== 'build')).length;
}

export interface FixStepsInput {
  /** The picker shows (a new fix is being chosen). */
  choosing: boolean;
  /** Choosing: ticked items, and how many the picker lists. */
  picked?: number;
  listed?: number;
  /** Plan first is ticked in the picker (choosing, and — until the session says — while the sandbox is made). */
  planFirst?: boolean;
  fix: Pick<AiFix, 'status' | 'seed' | 'reviewItems' | 'plan' | 'loop' | 'pushedAt' | 'pushing' | 'filesChanged'> | null;
  session: (Pick<StoryBuildSession, 'phase' | 'live' | 'mode' | 'conversation'> & Partial<Pick<StoryBuildSession, 'boot'>>) | null;
  /** A start is on its way, or the fix waits in line for a sandbox. */
  starting: boolean;
  /** Push would send something (`fixPushable`). */
  pushable: boolean;
  /** The old "Run tests" results' one line ("Tests: 3 passed"), when the row has them. */
  checksLine?: string | null;
}

/** The chat phases of a Plan first session (the agent makes or revises the plan). */
const PLAN_PHASES: ReadonlySet<StoryBuildSession['phase']> = new Set(['chatting', 'planning', 'plan_ready', 'revising']);

/**
 * Choose · Setup · Plan · Fix · Check · Push. Derived on every render from fields the tab has.
 *
 * SETUP is the sandbox being made: current while the session boots, a start is on its way or the fix waits
 * for a free sandbox; done once the session is past booting. A failed session whose boot failed keeps it current,
 * "failed".
 *
 * PLAN: with Plan first off it reads "skipped" THROUGHOUT — never current, also not while the sandbox is made
 * (a fresh session is in chat mode before its first build turn). With Plan first on it waits during Setup, then
 * is current while the live session is in a plan phase (or has chat turns). Plan first is known from the
 * row (status 'planned'), the session (a plan phase, chat turns, a stored plan) or, before it says, from the picker's tick (`planFirst`).
 *
 * FIX is current only while a build turn runs (or the fix failed / was stopped after Setup). The Check step
 * says what the row recorded: the old tests' line, the review rounds, else "in the log" (the agent runs the
 * checks in its session and says so there).
 */
export function fixSteps(o: FixStepsInput): FixStep[] {
  const s = (id: FixStepId, label: string, state: FixStepState, fact: string): FixStep => ({ id, label, state, fact });
  if (o.choosing) {
    const picked = o.picked ?? 0;
    return [
      s('choose', 'Choose', 'current', o.listed != null ? `${picked} of ${o.listed} ticked` : 'pick items'),
      s('setup', 'Setup', 'waiting', 'waiting'),
      o.planFirst ? s('plan', 'Plan', 'waiting', 'next') : s('plan', 'Plan', 'skipped', 'skipped'),
      s('fix', 'Fix', 'waiting', 'waiting'),
      s('check', 'Check', 'waiting', 'waiting'),
      s('push', 'Push', 'waiting', 'waiting'),
    ];
  }
  const fix = o.fix;
  const ses = o.session;
  if (fix == null) {
    return [
      s('choose', 'Choose', o.starting ? 'done' : 'current', o.starting ? 'chosen' : 'pick items'),
      o.starting ? s('setup', 'Setup', 'current', 'setting up') : s('setup', 'Setup', 'waiting', 'waiting'),
      o.planFirst ? s('plan', 'Plan', 'waiting', 'waiting') : s('plan', 'Plan', 'skipped', 'skipped'),
      s('fix', 'Fix', 'waiting', 'waiting'),
      s('check', 'Check', 'waiting', 'waiting'),
      s('push', 'Push', 'waiting', 'waiting'),
    ];
  }
  const n = fix.reviewItems?.length ?? 0;
  const choose = s('choose', 'Choose', 'done', fix.seed === 'plain' ? 'your instruction' : n > 0 ? plural(n, 'item') : 'chosen');

  const chatTurns = turnsOf(ses?.conversation, 'chat');
  const buildTurns = turnsOf(ses?.conversation, 'build');
  const succeeded = fix.status === 'succeeded';

  // SETUP: the sandbox being made.
  const bootFailed = ses?.phase === 'failed' && ses.boot?.some((b) => b.state === 'failed') === true;
  const settingUp = ses?.phase === 'booting' || (o.starting && !succeeded);
  let setup: FixStep;
  if (bootFailed && !settingUp) setup = s('setup', 'Setup', 'current', 'failed');
  else if (settingUp) setup = s('setup', 'Setup', 'current', 'setting up');
  else if (ses != null || succeeded || fix.status === 'failed' || fix.status === 'cancelled') setup = s('setup', 'Setup', 'done', 'done');
  else setup = s('setup', 'Setup', 'current', 'setting up');
  const setupOpen = setup.state !== 'done';

  // PLAN: Plan first is known from the session once it says, else from the picker's tick.
  const planFirst = chatTurns > 0 || fix.plan != null || fix.status === 'planned' || (ses != null && PLAN_PHASES.has(ses.phase)) || o.planFirst === true;
  const planning = !setupOpen && ses != null && ses.live && ses.mode === 'chat' && (chatTurns > 0 || PLAN_PHASES.has(ses.phase));
  const plan = planning
    ? s('plan', 'Plan', 'current', chatTurns > 0 ? plural(chatTurns, 'turn') : 'making a plan')
    : chatTurns > 0
      ? s('plan', 'Plan', 'done', plural(chatTurns, 'turn'))
      : fix.plan?.plan != null
        ? s('plan', 'Plan', 'done', 'planned')
        : planFirst && (setupOpen || (ses?.live === true && buildTurns === 0 && ses.phase !== 'building'))
          ? s('plan', 'Plan', 'waiting', 'waiting')
          : s('plan', 'Plan', 'skipped', 'skipped');

  // AI Fix's own review loop: the row reads 'running' while it reviews the finished fix.
  const loopRunning = fix.loop != null && aiFixLoopRunning(fix.loop);
  let fixStep: FixStep;
  if (planning || setupOpen) fixStep = s('fix', 'Fix', 'waiting', 'waiting');
  else if (ses?.live === true && ses.phase === 'building') fixStep = s('fix', 'Fix', 'current', `turn ${buildTurns + 1}`);
  else if (succeeded || loopRunning) fixStep = s('fix', 'Fix', 'done', buildTurns > 0 ? plural(buildTurns, 'turn') : plural(fix.filesChanged.length, 'file') + ' changed');
  else if (fix.status === 'failed') fixStep = s('fix', 'Fix', 'current', 'failed');
  else if (fix.status === 'cancelled') fixStep = s('fix', 'Fix', 'current', 'stopped');
  else if (ses?.live === true && ses.phase === 'ready' && buildTurns === 0) fixStep = s('fix', 'Fix', 'waiting', 'next');
  else fixStep = s('fix', 'Fix', 'current', 'working');

  let check: FixStep;
  if (loopRunning && fixStep.state !== 'current') check = s('check', 'Check', 'current', 'review rounds');
  else if (!succeeded || fixStep.state === 'current') check = s('check', 'Check', 'waiting', 'waiting');
  else if (o.checksLine != null) check = s('check', 'Check', 'done', o.checksLine.replace(/^Tests: /, ''));
  else if (fix.loop != null && fix.loop.history.length > 0) check = s('check', 'Check', 'done', plural(fix.loop.history.length, 'review round'));
  else check = s('check', 'Check', 'done', 'in the log');

  let push: FixStep;
  if (fix.pushedAt != null) push = s('push', 'Push', 'done', 'pushed');
  else if (fix.pushing === true) push = s('push', 'Push', 'current', 'pushing');
  else if (succeeded && fixStep.state === 'done' && check.state !== 'current') push = o.pushable ? s('push', 'Push', 'current', 'ready') : s('push', 'Push', 'skipped', 'nothing to push');
  else push = s('push', 'Push', 'waiting', 'waiting');

  return [choose, setup, plan, fixStep, check, push];
}

// ---- the push bar ----

/**
 * Why "The PR's branch" is off, in words (null when it is on). Today's reason lived only in a hover
 * title; the bar writes it out.
 */
export function pushTargetOffReason(
  headInfo: Pick<PrHeadInfo, 'canPushSameBranch' | 'isFork' | 'maintainerCanModify'> | null,
  viewerCanPush: boolean,
): string | null {
  if (!viewerCanPush) return 'You need write access to push this fix.';
  if (headInfo == null) return 'GitHub did not say whether you can push to the PR’s branch.';
  if (headInfo.canPushSameBranch) return null;
  if (headInfo.isFork && !headInfo.maintainerCanModify) return 'The PR head is a fork you cannot push to.';
  return 'You cannot push to the PR’s branch.';
}

/** The new branch's name, filled in: the server's suggestion, else the same rule over the PR's head ref. */
export function defaultBranchName(headInfo: Pick<PrHeadInfo, 'suggestedBranch'> | null, headRefName: string | null, prNumber: number): string {
  if (headInfo?.suggestedBranch) return headInfo.suggestedBranch;
  const base = (headRefName ?? '').replace(/[^A-Za-z0-9._/-]/g, '-').replace(/^-+|-+$/g, '');
  return base !== '' ? `${base}-ai-fix` : `pr-${prNumber}-ai-fix`;
}

// ---- the agent's work, short ----

export interface ActivityLine {
  id: string;
  state: 'ok' | 'running' | 'failed' | 'said';
  text: string;
}

/** What the agent did last, newest last: its tool calls ("Read src/x.ts") and the first line of what it said. */
export function recentActivity(conversation: readonly SandboxConversationItem[], n = 4): ActivityLine[] {
  const out: ActivityLine[] = [];
  for (const c of conversation) {
    if (c.kind === 'tool') {
      out.push({ id: c.id, state: c.ok == null ? 'running' : c.ok ? 'ok' : 'failed', text: `${c.tool} ${c.summary}`.trim() });
    } else if (c.kind === 'agent') {
      const line = firstLine(c.text);
      if (line !== '') out.push({ id: c.id, state: 'said', text: line });
    } else if (c.kind === 'error') {
      out.push({ id: c.id, state: 'failed', text: c.text });
    }
  }
  return out.slice(-n);
}

export interface WorkTurn {
  id: string;
  /** "Turn 1 · Plan", "Turn 2 · Fix". */
  label: string;
  outcome: string;
  /** Tool calls in the turn. */
  tools: number;
  /** The first line of the last thing the agent said in the turn, or null. */
  said: string | null;
}

/** "The work": one entry per finished turn, read off the conversation. */
export function workTurns(conversation: readonly SandboxConversationItem[]): WorkTurn[] {
  const out: WorkTurn[] = [];
  let tools = 0;
  let said: string | null = null;
  for (const c of conversation) {
    if (c.kind === 'tool') tools += 1;
    else if (c.kind === 'agent') {
      const l = leadLines(c.text);
      if (l !== '') said = l;
    } else if (c.kind === 'turn') {
      out.push({ id: c.id, label: `Turn ${c.turn} · ${c.mode === 'build' ? 'Fix' : 'Plan'}`, outcome: c.outcome, tools, said });
      tools = 0;
      said = null;
    }
  }
  return out;
}

/** The first line of a message, joined with the next when it only introduces it ("My plan:"). */
function leadLines(s: string): string {
  const lines = s.split('\n').filter((l) => l.trim() !== '' && !/^```/.test(l.trim()));
  const first = lines[0] != null ? firstLine(lines[0]) : '';
  if (first.endsWith(':') && lines[1] != null) return `${first} ${firstLine(lines[1])}`;
  return first;
}

function firstLine(s: string): string {
  const line = s.split('\n').find((l) => l.trim() !== '' && !/^```/.test(l.trim())) ?? '';
  return plainWords(line.replace(/^\s*(?:[-*]|\d+\.)\s+/, ''));
}
