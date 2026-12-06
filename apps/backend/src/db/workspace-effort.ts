// THE WORKSPACE'S REVIEW EFFORT, for one PR's review (migration 0223; docs/TEAM-CONFIG.md). The ONE writer is
// `setWorkspaceAutoReview` (`reviewEffort`, review/claude-review/auto-settings.ts); this is the run's reader. Null =
// the reader's Settings → AI → Review level, exactly as before. Read through the caller's context; a fake context
// (no `reviewEffort` column) and a PR with no home workspace read null. Never throws.
import { and, eq } from 'drizzle-orm';
import { AI_EFFORTS, type AiEffort } from '@pierre-review/shared';
import type { AgentContext } from '../review/agent-context.js';

export async function workspaceReviewEffortForPr(ctx: AgentContext, accountId: number, prId: number): Promise<AiEffort | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { workspaces: w, workspaceRepos: wr, pullRequests: prs } = ctx.schema as any;
    if (w?.reviewEffort == null || wr == null || prs == null) return null;
    const rows = (await ctx.db
      .select({ effort: w.reviewEffort })
      .from(prs)
      .innerJoin(wr, and(eq(wr.repoId, prs.repoId), eq(wr.accountId, accountId)))
      .innerJoin(w, and(eq(w.id, wr.workspaceId), eq(w.accountId, accountId)))
      .where(and(eq(prs.id, prId), eq(prs.accountId, accountId)))
      .limit(1)
      .execute()) as Array<{ effort: string | null }>;
    const e = rows[0]?.effort;
    return e != null && (AI_EFFORTS as readonly string[]).includes(e) ? (e as AiEffort) : null;
  } catch {
    return null;
  }
}
