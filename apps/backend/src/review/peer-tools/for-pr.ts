// A PR'S PEER LOOKUPS, built from its stored row (docs/CLAUDE-REVIEW.md § Peers).
//
// `peerContextForPr` reads what the lookup tools and the GitHub discovery need: the PR's repo, number,
// branch, title and description; its ticket keys (the workspace's project keys make them exact); and
// the ALLOW-LIST (the PR's owner, plus every repo this account syncs). DB only; account-scoped.
// `peerLookupForPr` turns it into the run's three tools. Both return null when the context has no
// host GitHub seam (a test's fake ctx) or the PR is not this account's: the run then has no tools and
// is exactly as before. Never throw.
import { and, eq } from 'drizzle-orm';
import type { AgentContext } from '../agent-context.js';
import { acceptedRelatedRepos } from '../../db/team-policy.js';
import { parseProjectKeys } from '../../tracker/detect.js';
import { ticketKeysOf } from '../claude-review/related-repos.js';
import type { ReviewedPr } from './discover.js';
import type { PeerGithub } from './github.js';
import { createPeerLookup, peerAllowList, type PeerLookup } from './session.js';

export interface PeerContext {
  reviewed: ReviewedPr;
  headSha: string | null;
  ticketKeys: string[];
  allows(owner: string, name: string): boolean;
  github: PeerGithub;
}

export async function peerContextForPr(ctx: AgentContext, accountId: number, prId: number): Promise<PeerContext | null> {
  const make = ctx.github?.peerGithub;
  if (!make) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { pullRequests: prs, repos, workspaceRepos, workspaceTrackers } = ctx.schema as any;
    const row = (
      await ctx.db
        .select({
          repoId: prs.repoId,
          number: prs.number,
          title: prs.title,
          body: prs.body,
          headRefName: prs.headRefName,
          headSha: prs.headSha,
          owner: repos.owner,
          name: repos.name,
        })
        .from(prs)
        .innerJoin(repos, eq(repos.id, prs.repoId))
        .where(and(eq(prs.id, prId), eq(prs.accountId, accountId), eq(repos.accountId, accountId)))
        .limit(1)
        .execute()
    )[0] as
      | { repoId: number; number: number; title: string | null; body: string | null; headRefName: string | null; headSha: string | null; owner: string; name: string }
      | undefined;
    if (!row) return null;
    const synced = (await ctx.db
      .select({ owner: repos.owner, name: repos.name })
      .from(repos)
      .where(eq(repos.accountId, accountId))
      .execute()) as Array<{ owner: string; name: string }>;
    // The workspace's project keys make the ticket keys exact; a failed read costs that precision only.
    let allowKeys: string[] = [];
    try {
      if (workspaceRepos && workspaceTrackers) {
        const t = (
          await ctx.db
            .select({ projectKeys: workspaceTrackers.projectKeys })
            .from(workspaceRepos)
            .innerJoin(
              workspaceTrackers,
              and(eq(workspaceTrackers.workspaceId, workspaceRepos.workspaceId), eq(workspaceTrackers.accountId, accountId)),
            )
            .where(and(eq(workspaceRepos.accountId, accountId), eq(workspaceRepos.repoId, row.repoId)))
            .limit(1)
            .execute()
        )[0] as { projectKeys: string | null } | undefined;
        allowKeys = parseProjectKeys(t?.projectKeys ?? null);
      }
    } catch {
      allowKeys = [];
    }
    let ruleRepos: string[] = [];
    try {
      const ws = workspaceRepos
        ? ((
            await ctx.db
              .select({ workspaceId: workspaceRepos.workspaceId })
              .from(workspaceRepos)
              .where(and(eq(workspaceRepos.accountId, accountId), eq(workspaceRepos.repoId, row.repoId)))
              .limit(1)
              .execute()
          )[0] as { workspaceId: number } | undefined)
        : undefined;
      if (ws) ruleRepos = await acceptedRelatedRepos(accountId, ws.workspaceId, `${row.owner}/${row.name}`, ctx);
    } catch {
      ruleRepos = [];
    }
    return {
      reviewed: { owner: row.owner, name: row.name, number: row.number, branch: row.headRefName, title: row.title ?? '', body: row.body },
      headSha: row.headSha,
      ticketKeys: ticketKeysOf(row.title, row.headRefName, allowKeys),
      // The PR's owner, every synced repo, and the repos the workspace's accepted team rules relate to it.
      allows: peerAllowList(row.owner, [...synced.map((r) => `${r.owner}/${r.name}`), ...ruleRepos]),
      github: make(accountId),
    };
  } catch (err) {
    ctx.log.warn(`peer lookups pr ${prId}: not prepared: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** The run's lookup tools for this PR, or null (see the header). */
export async function peerLookupForPr(ctx: AgentContext, accountId: number, prId: number): Promise<PeerLookup | null> {
  const pc = await peerContextForPr(ctx, accountId, prId);
  return pc == null ? null : createPeerLookup({ github: pc.github, reviewed: pc.reviewed, ticketKeys: pc.ticketKeys, allows: pc.allows });
}
