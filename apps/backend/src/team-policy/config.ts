// THE TEAM CONFIG, READ AND APPLIED (docs/TEAM-POLICY.md § Version 2; the format is shared `team-policy.ts`).
//
// `readTeamConfigSnapshot` reads a workspace's SHAREABLE settings (shared `TeamConfigSnapshot`): its automation
// switches, its dependency switches and trusted bots, this machine's review effort, its tracker (never a token)
// and its related repositories. The export and the "what would change" list both read it.
//
// `applyTeamConfig` makes an accepted file's changes, each through that setting's ONE writer:
//   • automations → `setWorkspaceAutoReview` (review/claude-review/auto-settings.ts);
//   • dependency switches and trusted bots → `setDependencyAutomation` (merge/dependency-automation.ts) — a bot
//     the workspace has not seen yet cannot be marked; the policy's list still restricts at run time;
//   • the tracker → `writeWorkspaceTracker` (tracker/settings.ts, imported LAZILY: tracker/runtime.ts opens the
//     DB at import). A moved site drops the saved token there, as in Settings.
// Two keys are NOT written: `related_repos` and a raised `review.effort` are read at run time from the accepted
// file (db/team-policy.ts `acceptedRelatedRepos`, `teamEffortForPr`), so a changed or withdrawn file stops them.
// ⚠ Never a credential, the spend budget, the AI provider or a My Turn mute: the format has no key for them.
import { and, eq, inArray } from 'drizzle-orm';
import {
  applyTeamPolicyToSnapshot,
  TEAM_POLICY_DEPENDENCY_SWITCHES,
  type SetWorkspaceAutoReviewBody,
  type TeamConfigSnapshot,
  type TeamPolicy,
  type TrackerProvider,
} from '@pierre-review/shared';
import { activeProviderId } from '../ai/provider-setting.js';
import { surfaceEffortLevel } from '../ai/effort.js';
import { db, schema } from '../db/client.js';
import { getRelatedRepoPairs } from '../db/related-repos.js';
import { getDependencyAutomation, setDependencyAutomation } from '../merge/dependency-automation.js';
import type { AgentContext } from '../review/agent-context.js';
import { readWorkspaceAutoReview, setWorkspaceAutoReview } from '../review/claude-review/auto-settings.js';

/** The workspace's shareable settings, or null when the workspace is not this account's. */
export async function readTeamConfigSnapshot(ctx: AgentContext, accountId: number, workspaceId: number): Promise<TeamConfigSnapshot | null> {
  const auto = await readWorkspaceAutoReview(ctx, accountId, workspaceId);
  if (auto == null) return null;
  const deps = await getDependencyAutomation(accountId, workspaceId);
  const { trackerContext } = await import('../tracker/runtime.js');
  const { readWorkspaceTracker } = await import('../tracker/settings.js');
  const tracker = await readWorkspaceTracker(trackerContext(), accountId, workspaceId);
  const issue = tracker.issue;
  return {
    automation: {
      auto_review: auto.enabled,
      auto_post: auto.autoPost.enabled,
      auto_verdict: auto.autoPost.autoVerdict,
      auto_fix: auto.autoFixEnabled,
      auto_push: auto.autoFix.autoPush,
      auto_resolve: auto.autoPost.resolveOwnPrs,
    },
    dependencies: {
      auto_merge: deps?.settings.autoMerge ?? false,
      auto_approve: deps?.settings.autoApprove ?? false,
      resolve_conflicts: deps?.settings.autoResolveConflicts ?? false,
      ai_fix: deps?.settings.autoFix ?? false,
      trustedBots: (deps?.bots ?? [])
        .filter((b) => b.trusted)
        .map((b) => b.login.toLowerCase())
        .sort(),
    },
    effort: surfaceEffortLevel('review', activeProviderId()),
    tracker:
      issue.provider == null
        ? null
        : { kind: issue.provider as TrackerProvider, site: issue.baseUrl ?? null, projectKeys: [...issue.projectKeys] },
    relatedRepos: await relatedReposOf(accountId, workspaceId),
  };
}

/** The workspace's relations as `owner/repo` (lower-cased) → sorted list, both directions. */
async function relatedReposOf(accountId: number, workspaceId: number): Promise<Record<string, string[]>> {
  const pairs = (await getRelatedRepoPairs(accountId, workspaceId)) ?? [];
  if (pairs.length === 0) return {};
  const ids = [...new Set(pairs.flatMap((p) => [p.repoId, p.relatedRepoId]))];
  const rows = await db
    .select({ id: schema.repos.id, owner: schema.repos.owner, name: schema.repos.name })
    .from(schema.repos)
    .where(and(eq(schema.repos.accountId, accountId), inArray(schema.repos.id, ids)))
    .execute();
  const name = new Map(rows.map((r) => [r.id, `${r.owner}/${r.name}`.toLowerCase()]));
  const out: Record<string, string[]> = {};
  const add = (a: string, b: string) => {
    out[a] = [...new Set([...(out[a] ?? []), b])].sort();
  };
  for (const p of pairs) {
    const a = name.get(p.repoId);
    const b = name.get(p.relatedRepoId);
    if (a == null || b == null) continue;
    add(a, b);
    add(b, a);
  }
  return out;
}

/**
 * APPLY an accepted file to the workspace: every setting the file names that differs is written through its
 * own writer. Returns false when the workspace is not this account's. Read-time keys (related repositories,
 * the effort) need no write.
 */
export async function applyTeamConfig(ctx: AgentContext, accountId: number, workspaceId: number, policy: TeamPolicy): Promise<boolean> {
  const before = await readTeamConfigSnapshot(ctx, accountId, workspaceId);
  if (before == null) return false;
  const after = applyTeamPolicyToSnapshot(policy, before);

  const a = before.automation;
  const b = after.automation;
  const post: NonNullable<SetWorkspaceAutoReviewBody['autoPost']> = {};
  if (a.auto_post !== b.auto_post) post.enabled = b.auto_post;
  if (a.auto_verdict !== b.auto_verdict) post.autoVerdict = b.auto_verdict;
  if (a.auto_resolve !== b.auto_resolve) post.resolveOwnPrs = b.auto_resolve;
  const change: SetWorkspaceAutoReviewBody = {
    ...(a.auto_review !== b.auto_review ? { enabled: b.auto_review } : {}),
    ...(a.auto_fix !== b.auto_fix ? { autoFixEnabled: b.auto_fix } : {}),
    ...(Object.keys(post).length > 0 ? { autoPost: post } : {}),
    ...(a.auto_push !== b.auto_push ? { autoFix: { autoPush: b.auto_push } } : {}),
  };
  if (Object.keys(change).length > 0) await setWorkspaceAutoReview(ctx, accountId, workspaceId, change);

  const d = before.dependencies;
  const e = after.dependencies;
  const patch: Parameters<typeof setDependencyAutomation>[2] = {};
  const toPatch = { auto_merge: 'autoMerge', auto_approve: 'autoApprove', resolve_conflicts: 'autoResolveConflicts', ai_fix: 'autoFix' } as const;
  for (const k of TEAM_POLICY_DEPENDENCY_SWITCHES) if (d[k] !== e[k]) patch[toPatch[k]] = e[k];
  if (d.trustedBots.join(',') !== e.trustedBots.join(',')) {
    const bots = (await getDependencyAutomation(accountId, workspaceId))?.bots ?? [];
    const want = new Set(e.trustedBots);
    patch.trustedBotIds = bots.filter((bot) => want.has(bot.login.toLowerCase())).map((bot) => bot.userId);
  }
  if (Object.keys(patch).length > 0) await setDependencyAutomation(accountId, workspaceId, patch);

  const t = after.tracker;
  const was = before.tracker;
  if (t != null && (was == null || was.kind !== t.kind || was.site !== t.site || was.projectKeys.join(',') !== t.projectKeys.join(','))) {
    const { trackerContext } = await import('../tracker/runtime.js');
    const { writeWorkspaceTracker } = await import('../tracker/settings.js');
    await writeWorkspaceTracker(trackerContext(), accountId, workspaceId, {
      issue: { provider: t.kind, ...(t.site != null ? { baseUrl: t.site } : {}), projectKeys: t.projectKeys },
    });
  }
  return true;
}
