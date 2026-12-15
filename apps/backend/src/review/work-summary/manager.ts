import { SPRINT_BRIEF_MODEL } from '@pierre-review/shared';
import { config } from '../../config.js';
import type { WorkSummaryText } from '../../db/work-summaries.js';
import type { AgentContext } from '../agent-context.js';
import { automaticRunAllowed } from '../budget-gate.js';
import { cheapUsage } from '../cheap-usage.js';
import { pickReviewNonce } from '../claude-review/prompts.js';
import { labelCostUsd } from '../story-labels/manager.js';
import { WORK_SUMMARY_MAX_TOKENS, WORK_SUMMARY_SYSTEM, workSummaryPrompt, workSummaryUntrusted } from './prompt.js';
import { validateWorkSummary } from './validate.js';

// THE STORY'S WORK SUMMARY (docs/CLAUDE-REVIEW.md § Work summaries). Whenever an agent LOOKS AT a story
// — the ticket review (manual or automatic), the sprint brief pass, the docs check, the story chat —
// it calls `noteStoryLooked`. When no summary is stored for the ticket's CURRENT text, ONE small
// one-shot call (`ctx.llm.complete` → review/llm.ts `cheapComplete` → ai/provider.ts) writes one.
//
//   • FIRE-AND-FORGET: `noteStoryLooked` is synchronous, never throws and never waits; the agent run
//     that looked goes on whatever happens here.
//   • ONE PER TICKET at a time: a ticket queued or running is not queued again (`${accountId}:${ident}`).
//     At most WORK_SUMMARY_CONCURRENCY calls at once; the queue holds ≤ WORK_SUMMARY_QUEUE_MAX (a look
//     past that is dropped — the next look tries again).
//   • AUTOMATIC: every call asks THE ONE BUDGET GATE first (`automaticRunAllowed`) and is SKIPPED when
//     over — never queued for later; the next look after the budget recovers makes it.
//   • Spend is recorded (`recordAiUsage`, feature 'story_work_summary'). One retry on a refused answer;
//     a refused or failed answer is not stored.
//   • A context with no `llm.complete` (a test's fake) takes the no-model path: nothing runs.

export const WORK_SUMMARY_CONCURRENCY = 2;
export const WORK_SUMMARY_QUEUE_MAX = 200;
export const WORK_SUMMARY_FEATURE = 'story_work_summary';

type Ctx = Pick<AgentContext, 'log' | 'llm' | 'recordAiUsage' | 'aiBudget'>;

export type WorkSummaryOutcome =
  | 'off'
  | 'no_model'
  | 'no_credential'
  | 'no_text'
  | 'present'
  | 'over_budget'
  | 'refused'
  | 'stored'
  | 'failed';

/** What the ticket reads like today, and the summary stored for that text (null: none). */
export interface WorkSummaryState {
  text: WorkSummaryText | null;
  current: string | null;
}

export interface WorkSummarySeams {
  aiEnabled?: boolean;
  read?: (accountId: number, workspaceId: number, ident: string) => Promise<WorkSummaryState>;
  store?: (accountId: number, ident: string, textHash: string, w: { summary: string; provider: string | null; model: string }) => Promise<void>;
  allowed?: (ctx: Ctx, accountId: number) => Promise<boolean>;
}

/** The ticket's text by the story view's rule, and its current summary. */
async function defaultRead(accountId: number, workspaceId: number, ident: string): Promise<WorkSummaryState> {
  const { getTicketStory } = await import('../../db/sprint-graph.js');
  const { trackerTicketText } = await import('../../db/work-summaries.js');
  const s = await getTicketStory(accountId, workspaceId, ident, { aiEnabled: false });
  const text: WorkSummaryText | null =
    s.found && s.story != null
      ? { title: s.ticket?.title ?? '', description: s.story.description, acceptanceCriteria: s.story.acceptanceCriteria }
      : await trackerTicketText(accountId, ident);
  return { text, current: s.workSummary };
}

async function defaultStore(
  accountId: number,
  ident: string,
  textHash: string,
  w: { summary: string; provider: string | null; model: string },
): Promise<void> {
  const { storeWorkSummary } = await import('../../db/work-summaries.js');
  await storeWorkSummary(accountId, ident, textHash, w);
}

/** Make the ticket's summary if its current text has none. Never throws. */
export async function makeWorkSummary(
  ctx: Ctx,
  accountId: number,
  workspaceId: number,
  ident: string,
  seams: WorkSummarySeams = {},
): Promise<WorkSummaryOutcome> {
  if (!(seams.aiEnabled ?? config.aiEnabled)) return 'off';
  const complete = ctx.llm.complete;
  if (complete == null) return 'no_model';
  try {
    if (ctx.llm.detectAuth('complete').status !== 'ok') return 'no_credential';
    const { text, current } = await (seams.read ?? defaultRead)(accountId, workspaceId, ident);
    if (current != null) return 'present';
    const { workSummaryTextEmpty, workSummaryTextHash } = await import('../../db/work-summaries.js');
    if (text == null || workSummaryTextEmpty(text)) return 'no_text';
    const allowed = seams.allowed ?? ((c: Ctx, a: number) => automaticRunAllowed(c, a, 'story work summary'));
    if (!(await allowed(ctx, accountId))) return 'over_budget';
    const textHash = workSummaryTextHash(text);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const nonce = pickReviewNonce(workSummaryUntrusted(text));
      const out = await complete({
        model: SPRINT_BRIEF_MODEL,
        role: 'fast',
        system: WORK_SUMMARY_SYSTEM,
        prompt: workSummaryPrompt(text, nonce),
        maxTokens: WORK_SUMMARY_MAX_TOKENS,
      });
      const u = cheapUsage(out, SPRINT_BRIEF_MODEL, labelCostUsd);
      await ctx
        .recordAiUsage({ accountId, seam: 'summary', feature: WORK_SUMMARY_FEATURE, ...u })
        .catch((err) => ctx.log.warn({ err }, 'work summary: usage record failed'));
      const v = validateWorkSummary(out.text);
      if (v.ok) {
        await (seams.store ?? defaultStore)(accountId, ident, textHash, { summary: v.summary, provider: u.provider, model: u.model });
        return 'stored';
      }
      ctx.log.info({ accountId, reason: v.reason, attempt }, 'work summary: answer refused by validation');
    }
    return 'refused';
  } catch (err) {
    ctx.log.warn({ accountId, err: String(err).slice(0, 200) }, 'work summary: call failed');
    return 'failed';
  }
}

interface Job {
  ctx: Ctx;
  accountId: number;
  workspaceId: number;
  ident: string;
  seams: WorkSummarySeams;
}

const held = new Set<string>(); // `${accountId}:${ident}` — queued or running
const queue: Job[] = [];
let active = 0;
let idleWaiters: Array<() => void> = [];
const keyOf = (accountId: number, ident: string): string => `${accountId}:${ident}`;

function pump(): void {
  while (active < WORK_SUMMARY_CONCURRENCY && queue.length > 0) {
    const job = queue.shift()!;
    active += 1;
    void makeWorkSummary(job.ctx, job.accountId, job.workspaceId, job.ident, job.seams)
      .catch(() => 'failed' as const)
      .finally(() => {
        active -= 1;
        held.delete(keyOf(job.accountId, job.ident));
        pump();
        if (active === 0 && queue.length === 0) {
          const w = idleWaiters;
          idleWaiters = [];
          for (const f of w) f();
        }
      });
  }
}

/** An agent looked at this story: make its work summary in the background if none is current.
 *  Synchronous, never throws, never waits. */
export function noteStoryLooked(ctx: Ctx, accountId: number, workspaceId: number, ident: string, seams: WorkSummarySeams = {}): void {
  try {
    // A context with no one-shot call (a test's fake) never queues anything.
    if (ctx.llm.complete == null || !(seams.aiEnabled ?? config.aiEnabled)) return;
    const k = keyOf(accountId, ident);
    if (held.has(k) || queue.length >= WORK_SUMMARY_QUEUE_MAX) return;
    held.add(k);
    queue.push({ ctx, accountId, workspaceId, ident, seams });
    pump();
  } catch {
    // Never reaches the agent run that looked.
  }
}

/** Test seam: resolves once nothing is queued or running. */
export function workSummaryIdle(): Promise<void> {
  if (active === 0 && queue.length === 0) return Promise.resolve();
  return new Promise((r) => idleWaiters.push(r));
}

/** Test seam. */
export function _workSummaryHeldForTest(): string[] {
  return [...held];
}
