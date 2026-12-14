// AN AI FIX'S LIVE ITEM PROGRESS (docs/SANDBOX.md § AI Fix sessions → Live item progress). While a build turn
// runs, the agent says per item what it is doing by running a script Ensemble copies in:
//
//   node ~/.limn/fix-progress.cjs F3 working
//   node ~/.limn/fix-progress.cjs F3 fixed
//   node ~/.limn/fix-progress.cjs F4 left "The item is wrong: the null check is already in parse()."
//
// The script checks the ref against the fix's refs file and prints ONE marker line,
// `ENSEMBLE-FIX-ITEM <nonce> {"ref":"F3","state":"fixed","reason":null}`. That line comes back to the host in the
// command's output — THE CHANNEL THE SESSION ALREADY HAS (the driver's `tool_result`, Claude and Codex alike) — so
// there is no new egress, credential, mount, listener or model run. `<nonce>` is the fix's own fence nonce
// (`FixFacts.nonce`, re-rolled against every fenced text), so a line in the PR's text or diff that the agent
// prints (`cat PR.diff`) cannot pass for one.
//
// ⚠ EVERYTHING IN A MARKER IS UNTRUSTED AGENT TEXT, checked again here (`applyFixProgress`): a ref not in this
// fix's frozen list is dropped, a state outside the three is dropped, the reason is clipped, the updates a turn
// may give are capped, and nothing is taken outside a running build turn. What is kept is what the agent SAID;
// the final report (fix-report.ts) stays the record and clears it when a valid one is stored.
import {
  AI_FIX_PROGRESS_MAX_UPDATES,
  AI_FIX_PROGRESS_REASON_MAX,
  clipSandboxText,
  type AiFixItemLive,
  type AiFixItemLiveState,
  type AiFixLiveProgress,
} from '@pierre-review/shared';

/** The script, as the agent's own file (beside fix-report.ts `FIX_REPORT_CHECKER`). */
export const FIX_PROGRESS_SCRIPT = '/home/agent/.limn/fix-progress.cjs';
/** The first word of a marker line. */
export const FIX_PROGRESS_MARKER = 'ENSEMBLE-FIX-ITEM';
/** At most this many marker lines are read from one command's output. */
const MAX_LINES_PER_OUTPUT = 40;
const STATES: readonly AiFixItemLiveState[] = ['working', 'fixed', 'left'];

export interface FixProgressUpdate {
  ref: string;
  state: AiFixItemLiveState;
  reason: string | null;
}

/** What one marker line said, before any check against the fix (`applyFixProgress` checks it). */
export interface RawFixProgress {
  ref: unknown;
  state: unknown;
  reason: unknown;
}

export const emptyFixProgress = (): AiFixLiveProgress => ({ items: [], updates: 0, dropped: 0 });

/**
 * The marker lines in a command's output that carry THIS fix's nonce, in order (at most MAX_LINES_PER_OUTPUT).
 * A line must start with the marker; the JSON must be one object. Pure; never throws.
 */
export function parseFixProgressLines(output: string, nonce: string): RawFixProgress[] {
  if (nonce === '' || !output.includes(FIX_PROGRESS_MARKER)) return [];
  const prefix = `${FIX_PROGRESS_MARKER} ${nonce} `;
  const out: RawFixProgress[] = [];
  for (const line of output.split('\n')) {
    if (out.length >= MAX_LINES_PER_OUTPUT) break;
    const t = line.replace(/\r$/, '');
    // The drivers clip a tool's output (SANDBOX_TOOL_OUTPUT_MAX); a long reason is clipped after the parse.
    if (!t.startsWith(prefix) || t.length > 8_000) continue;
    try {
      const v = JSON.parse(t.slice(prefix.length)) as unknown;
      if (v == null || typeof v !== 'object' || Array.isArray(v)) continue;
      const o = v as Record<string, unknown>;
      out.push({ ref: o.ref, state: o.state, reason: o.reason });
    } catch {
      /* not a marker */
    }
  }
  return out;
}

export interface ApplyFixProgressResult {
  progress: AiFixLiveProgress;
  /** Updates taken from this batch. */
  taken: number;
  /** This batch took the turn's last allowed update (once per turn: one notice). */
  capReached: boolean;
}

/**
 * Apply what the agent said to the stored progress. Pure.
 *   `open`   a build turn is running and its report has not been read yet; false ⇒ everything is dropped
 *   `refs`   the fix's frozen item list (the refs it was SHOWN); any other ref is dropped
 * One entry per ref, its LATEST state (an entry keeps its first position); `left` needs a reason (clipped to
 * AI_FIX_PROGRESS_REASON_MAX), the other states carry none. At most AI_FIX_PROGRESS_MAX_UPDATES per turn.
 */
export function applyFixProgress(
  prev: AiFixLiveProgress | null | undefined,
  raw: readonly RawFixProgress[],
  o: { open: boolean; refs: readonly string[]; at: string },
): ApplyFixProgressResult {
  const p: AiFixLiveProgress = prev ? { items: [...prev.items], updates: prev.updates, dropped: prev.dropped } : emptyFixProgress();
  let taken = 0;
  let capReached = false;
  const refs = new Set(o.refs);
  for (const r of raw) {
    const u = o.open ? checkUpdate(r, refs) : null;
    if (u == null) {
      p.dropped += 1;
      continue;
    }
    if (p.updates >= AI_FIX_PROGRESS_MAX_UPDATES) {
      p.dropped += 1;
      continue;
    }
    p.updates += 1;
    taken += 1;
    if (p.updates === AI_FIX_PROGRESS_MAX_UPDATES) capReached = true;
    const item: AiFixItemLive = { ref: u.ref, state: u.state, reason: u.reason, at: o.at };
    const i = p.items.findIndex((x) => x.ref === u.ref);
    if (i >= 0) p.items[i] = item;
    else p.items.push(item);
  }
  return { progress: p, taken, capReached };
}

function checkUpdate(r: RawFixProgress, refs: ReadonlySet<string>): FixProgressUpdate | null {
  if (typeof r.ref !== 'string' || !refs.has(r.ref)) return null;
  if (typeof r.state !== 'string' || !(STATES as readonly string[]).includes(r.state)) return null;
  const state = r.state as AiFixItemLiveState;
  if (state !== 'left') return { ref: r.ref, state, reason: null };
  const reason = typeof r.reason === 'string' ? r.reason.replace(/\s+/g, ' ').trim() : '';
  if (reason === '') return null;
  return { ref: r.ref, state, reason: clipSandboxText(reason, AI_FIX_PROGRESS_REASON_MAX) };
}

/** The start of a build turn: the per-turn count starts again; the states stay (a Resume, a follow-up). Pure. */
export function fixProgressForNewTurn(prev: AiFixLiveProgress | null | undefined): AiFixLiveProgress | null {
  return prev ? { items: prev.items, updates: 0, dropped: 0 } : null;
}

/**
 * The script the agent runs (CommonJS, Node only, no dependency). It checks the ref against the refs file and the
 * state, and prints the marker line and one plain line (exit 0), or the problem (exit 1). Nothing else: it writes
 * no file and opens no connection.
 */
export function fixProgressScriptSource(o: { refsFile: string; nonce: string }): string {
  return [
    '#!/usr/bin/env node',
    '// Ensemble: says what you are doing on one AI Fix item. Run: node ~/.limn/fix-progress.cjs <ref> working|fixed|left "<reason>"',
    "'use strict';",
    "const fs = require('fs');",
    `const REFS = ${JSON.stringify(o.refsFile)};`,
    `const NONCE = ${JSON.stringify(o.nonce)};`,
    `const MARK = ${JSON.stringify(FIX_PROGRESS_MARKER)};`,
    `const MAX = ${AI_FIX_PROGRESS_REASON_MAX};`,
    "const STATES = ['working', 'fixed', 'left'];",
    'function fail(line) { console.log(line); process.exit(1); }',
    'const args = process.argv.slice(2);',
    "const ref = args[0] || '';",
    "const state = args[1] || '';",
    "const reason = args.slice(2).join(' ').replace(/\\s+/g, ' ').trim();",
    'let shown = [];',
    "try { shown = JSON.parse(fs.readFileSync(REFS, 'utf8')).shown || []; } catch (e) { shown = []; }",
    "if (shown.indexOf(ref) < 0) fail('Unknown item \"' + ref + '\". Use one of: ' + shown.join(', ') + '.');",
    "if (STATES.indexOf(state) < 0) fail('The state must be working, fixed or left.');",
    "if (state === 'left' && reason === '') fail('Say why you leave it: node ~/.limn/fix-progress.cjs ' + ref + ' left \"<reason>\"');",
    "const r = state === 'left' ? (reason.length > MAX ? reason.slice(0, MAX - 1) + '…' : reason) : null;",
    "console.log(MARK + ' ' + NONCE + ' ' + JSON.stringify({ ref: ref, state: state, reason: r }));",
    "console.log('Noted: ' + ref + ' ' + state + '.');",
    '',
  ].join('\n');
}
