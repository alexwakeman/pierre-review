import { markSprintPathsQueued } from '../../db/sprint-paths.js';
import { setAfterSprintRead } from '../../tracker/sprint/hooks.js';
import type { AgentContext } from '../agent-context.js';
import { automaticRunAllowed } from '../budget-gate.js';
import { runSprintCodePass } from '../sprint-code/manager.js';
import { runSprintPathsPass } from '../sprint-paths/manager.js';
import { runSprintThemePass } from '../sprint-themes/manager.js';
import { registerSprintTicketChecks } from '../ticket-review/sprint-checks.js';
import { runSprintBriefPass } from './manager.js';

// Registered ONLY from `registerAgenticRoutes` (local; cloud registers nothing agentic): every stored
// sprint read hands its workspace to the AFTER-READ CHAIN, in this order:
//   1. the BRIEF pass (./manager.ts, Haiku) — every sprint ticket and ghost gets its summary;
//   2. the sprint-wide THEME pass (../sprint-themes/, Haiku), which runs only when the keys + summaries
//      changed;
//   3. the "NEEDS CODE" pass (../sprint-code/, the brief model, batched), which judges only not-started
//      tickets with no pull request whose text changed since their last judgement;
//   4. the SPRINT BUILDER (../sprint-paths/, Sonnet 5.6, agentic), which reads the themes and runs only when
//      the map it is sent changed.
// A brief pass that did not finish ('busy', or stopped by a missing runtime) starts nothing after it: the
// running one re-runs and its own caller continues the chain. (The Haiku sprint STORY pass that used to
// be step 3 is retired; its table is dormant.)

type PassCtx = Pick<AgentContext, 'log' | 'llm' | 'recordAiUsage' | 'aiBudget'>;

export interface SprintAfterReadSteps {
  briefs: (ctx: PassCtx, a: number, w: number) => Promise<{ state: string; stoppedBy?: string | null }>;
  themes: (ctx: PassCtx, a: number, w: number) => Promise<unknown>;
  code: (ctx: PassCtx, a: number, w: number, manual: boolean) => Promise<unknown>;
  paths: (ctx: PassCtx, a: number, w: number) => Promise<unknown>;
}

const STEPS: SprintAfterReadSteps = {
  briefs: (ctx, a, w) => runSprintBriefPass(ctx, a, w),
  themes: (ctx, a, w) => runSprintThemePass(ctx, a, w),
  code: (ctx, a, w, manual) => runSprintCodePass(ctx, a, w, { manual }),
  paths: (ctx, a, w) => runSprintPathsPass(ctx, a, w),
};

/** The chain for one stored read (exported for its order test). The page reads 'queued' while it holds
 *  the workspace (db/sprint-paths.ts), released on EVERY path out of it. Never throws. */
export async function runSprintAfterRead(
  ctx: PassCtx,
  accountId: number,
  workspaceId: number,
  steps: SprintAfterReadSteps = STEPS,
  manual = false,
): Promise<void> {
  // THE CLAUDE SPEND BUDGET (ai/budget.ts): after a SCHEDULED read the chain is automatic, so it asks
  // the gate; over the budget nothing runs and the next read after it recovers catches up (every
  // pass re-derives what changed). After the reader's own Refresh (`manual`) it is never refused.
  if (!manual && !(await automaticRunAllowed(ctx, accountId, 'sprint briefs'))) return;
  markSprintPathsQueued(accountId, workspaceId, true);
  try {
    const briefs = await steps.briefs(ctx, accountId, workspaceId);
    if (briefs.state !== 'done' || briefs.stoppedBy === 'runtime') return;
    await steps.themes(ctx, accountId, workspaceId);
    // "Needs code" asks the budget gate again itself (it may be reached long after the chain began).
    await steps.code(ctx, accountId, workspaceId, manual);
    // The PATHS read the themes, so they follow them (whatever the theme pass answered).
    await steps.paths(ctx, accountId, workspaceId);
  } catch (err) {
    ctx.log.warn({ err: String(err).slice(0, 200) }, 'sprint after-read chain failed');
  } finally {
    markSprintPathsQueued(accountId, workspaceId, false);
  }
}

export function registerSprintBriefs(ctx: AgentContext): void {
  setAfterSprintRead((accountId, workspaceId, manual) => {
    void runSprintAfterRead(ctx, accountId, workspaceId, STEPS, manual);
  });
  // The refresh's ticket checks (≤ SPRINT_REFRESH_TICKET_CHECKS per manual refresh) share this one
  // agentic registration point.
  registerSprintTicketChecks(ctx);
}
