// "RAISE A PULL REQUEST" FOR THE EXPORTED TEAM CONFIG (docs/TEAM-CONFIG.md § Export). On the reader's press,
// propose the workspace's exported file as `.ensemble/workspace.json` in one of the workspace's repositories:
// a new branch off the default branch, one commit, one pull request. The pull request is the READER'S (origin
// 'reader': no Ensemble ledger, no marker); nothing is merged, and nothing changes in Ensemble.
//
// ⚠ The file proposed is the file the reader saw: the press names its sha256 (`fileHash`); a workspace changed
//   since the view answers 409 Changed.
// ⚠ The repository must be in the workspace (home or External) — the id arrives in a request BODY.
// ⚠ Idempotent per content: the branch name carries the file's hash, so a second press for the same file finds
//   the open pull request and returns it instead of opening another.
import type { FastifyBaseLogger } from 'fastify';
import { and, eq, inArray } from 'drizzle-orm';
import { exportTeamConfig, TEAM_CONFIG_REPO_PATH, type TeamConfigExportPrResponse, type TeamConfigExportResponse } from '@pierre-review/shared';
import { createHash } from 'node:crypto';
import { getAccessToken } from '../auth/account.js';
import { db, schema } from '../db/client.js';
import { extraExternalRepoIdsIn } from '../db/external-repos.js';
import { ghRestGetFor, isRateLimitError } from '../github/client.js';
import { createGitBranchRef, createPullRequest, putRepoFile } from '../github/mutations.js';
import type { AgentContext } from '../review/agent-context.js';
import { enqueueSyncForRepo } from '../sync/sync-manager.js';
import { TeamConfigError } from './service.js';
import { readTeamConfigOfWorkspace } from './settings.js';

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** The workspace's repositories (home rows, then EXTRA External rows), sorted by name. */
export async function workspaceRepoChoices(accountId: number, workspaceId: number): Promise<TeamConfigExportResponse['repos']> {
  const home = await db
    .select({ id: schema.repos.id, owner: schema.repos.owner, name: schema.repos.name, mode: schema.workspaceRepos.mode })
    .from(schema.workspaceRepos)
    .innerJoin(schema.repos, and(eq(schema.repos.id, schema.workspaceRepos.repoId), eq(schema.repos.accountId, accountId)))
    .where(and(eq(schema.workspaceRepos.accountId, accountId), eq(schema.workspaceRepos.workspaceId, workspaceId)))
    .execute();
  const extraIds = await extraExternalRepoIdsIn(accountId, workspaceId);
  const extra =
    extraIds.length === 0
      ? []
      : await db
          .select({ id: schema.repos.id, owner: schema.repos.owner, name: schema.repos.name })
          .from(schema.repos)
          .where(and(eq(schema.repos.accountId, accountId), inArray(schema.repos.id, extraIds)))
          .execute();
  const out = new Map<number, TeamConfigExportResponse['repos'][number]>();
  for (const r of home) out.set(r.id, { repoId: r.id, repo: `${r.owner}/${r.name}`, external: r.mode === 'external' });
  for (const r of extra) if (!out.has(r.id)) out.set(r.id, { repoId: r.id, repo: `${r.owner}/${r.name}`, external: true });
  return [...out.values()].sort((a, b) => a.repo.localeCompare(b.repo));
}

/** The export: the file, its hash and the repositories a pull request may go to. Null when no such workspace. */
export async function exportOfWorkspace(ctx: AgentContext, accountId: number, workspaceId: number): Promise<TeamConfigExportResponse | null> {
  const config = await readTeamConfigOfWorkspace(ctx, accountId, workspaceId);
  if (config == null) return null;
  const json = exportTeamConfig(config);
  return { workspaceId, json, fileHash: sha256(json), repos: await workspaceRepoChoices(accountId, workspaceId) };
}

function githubFailure(err: unknown, repo: string): TeamConfigError {
  const rl = isRateLimitError(err);
  if (rl.limited) {
    return new TeamConfigError(429, 'RateLimited', `GitHub's rate limit was reached${rl.resumeAt ? `; try again after ${rl.resumeAt.toISOString()}` : ''}.`);
  }
  const status = (err as { status?: number } | null)?.status;
  if (status === 401 || status === 403 || status === 404) return new TeamConfigError(403, 'NoWriteAccess', `Your GitHub login cannot push to ${repo}.`);
  return new TeamConfigError(502, 'GitHubError', status != null ? `GitHub answered ${status}.` : 'GitHub could not be reached.');
}

interface RepoInfo {
  default_branch?: unknown;
  permissions?: { push?: unknown };
}

const seg = encodeURIComponent;

/** The file's blob sha and text on `ref`, or null when there is no such file. */
async function currentFile(token: string, owner: string, name: string, ref: string): Promise<{ sha: string; text: string } | null> {
  try {
    const path = TEAM_CONFIG_REPO_PATH.split('/').map(seg).join('/');
    const f = await ghRestGetFor<{ sha?: unknown; content?: unknown; encoding?: unknown }>(token, `/repos/${seg(owner)}/${seg(name)}/contents/${path}?ref=${seg(ref)}`);
    if (typeof f.sha !== 'string') return null;
    const text = typeof f.content === 'string' && f.encoding === 'base64' ? Buffer.from(f.content, 'base64').toString('utf8') : '';
    return { sha: f.sha, text };
  } catch (err) {
    if ((err as { status?: number } | null)?.status === 404) return null;
    throw err;
  }
}

/** The open pull request from `branch` into `base`, if there is one. */
async function openPrFrom(token: string, owner: string, name: string, branch: string, base: string): Promise<{ number: number; url: string } | null> {
  const rows = await ghRestGetFor<Array<{ number?: unknown; html_url?: unknown }>>(
    token,
    `/repos/${seg(owner)}/${seg(name)}/pulls?state=open&head=${seg(`${owner}:${branch}`)}&base=${seg(base)}&per_page=5`,
  );
  const pr = (Array.isArray(rows) ? rows : []).find((p) => typeof p.number === 'number' && typeof p.html_url === 'string');
  return pr != null ? { number: pr.number as number, url: pr.html_url as string } : null;
}

/** Propose the exported file in one of the workspace's repositories (the reader's press). */
export async function raiseTeamConfigPr(
  ctx: AgentContext,
  log: FastifyBaseLogger,
  accountId: number,
  workspaceId: number,
  body: { repoId: number; fileHash: string },
  now: () => number = Date.now,
): Promise<TeamConfigExportPrResponse> {
  const exported = await exportOfWorkspace(ctx, accountId, workspaceId);
  if (exported == null) throw new TeamConfigError(404, 'NotFound', `Workspace ${workspaceId} not found`);
  const target = exported.repos.find((r) => r.repoId === body.repoId);
  if (target == null) throw new TeamConfigError(404, 'NotFound', 'That repository is not in this workspace.');
  if (exported.fileHash !== body.fileHash) {
    throw new TeamConfigError(409, 'Changed', 'The workspace’s settings changed since you exported them. Look at the file again.');
  }
  const [owner, name] = target.repo.split('/') as [string, string];
  const wsName = (
    await db
      .select({ name: schema.workspaces.name })
      .from(schema.workspaces)
      .where(and(eq(schema.workspaces.id, workspaceId), eq(schema.workspaces.accountId, accountId)))
      .limit(1)
      .execute()
  )[0]?.name;

  const token = await getAccessToken(accountId);
  try {
    const info = await ghRestGetFor<RepoInfo>(token, `/repos/${seg(owner)}/${seg(name)}`);
    const base = typeof info.default_branch === 'string' ? info.default_branch : null;
    if (base == null) throw new TeamConfigError(502, 'GitHubError', `GitHub did not say which branch is ${target.repo}’s default.`);
    if (info.permissions?.push !== true) throw new TeamConfigError(403, 'NoWriteAccess', `Your GitHub login cannot push to ${target.repo}.`);
    const linkAfterMerge = `https://github.com/${owner}/${name}/blob/${base.split('/').map(seg).join('/')}/${TEAM_CONFIG_REPO_PATH}`;

    const onBase = await currentFile(token, owner, name, base);
    if (onBase != null && onBase.text === exported.json) {
      throw new TeamConfigError(409, 'Unchanged', `${target.repo} already has this file on ${base}.`);
    }

    // One branch per file content: a second press for the same file finds its open pull request.
    let branch = `ensemble/workspace-config-${exported.fileHash.slice(0, 8)}`;
    const baseSha = (await ghRestGetFor<{ object?: { sha?: unknown } }>(token, `/repos/${seg(owner)}/${seg(name)}/git/ref/heads/${base.split('/').map(seg).join('/')}`)).object?.sha;
    if (typeof baseSha !== 'string') throw new TeamConfigError(502, 'GitHubError', `GitHub did not answer ${base}’s head.`);
    try {
      await createGitBranchRef(token, owner, name, branch, baseSha, 'reader');
    } catch (err) {
      if ((err as { status?: number } | null)?.status !== 422) throw err;
      const open = await openPrFrom(token, owner, name, branch, base);
      if (open != null) return { repo: target.repo, number: open.number, url: open.url, branch, existing: true, linkAfterMerge };
      // The branch is left from a closed pull request: a fresh one, never a move of someone's branch.
      branch = `${branch}-${now().toString(36)}`;
      await createGitBranchRef(token, owner, name, branch, baseSha, 'reader');
    }

    const verb = onBase != null ? 'Update' : 'Add';
    const title = `${verb} the Ensemble team config${wsName != null ? ` for ${wsName}` : ''}`;
    await putRepoFile(token, { owner, name, path: TEAM_CONFIG_REPO_PATH, branch, message: title, text: exported.json, ...(onBase != null ? { sha: onBase.sha } : {}) }, 'reader');
    const pr = await createPullRequest(
      token,
      {
        owner,
        name,
        head: branch,
        base,
        title,
        body: [
          `This ${onBase != null ? 'updates' : 'adds'} \`${TEAM_CONFIG_REPO_PATH}\`: the workspace${wsName != null ? ` **${wsName}**` : ''}, its repositories and its settings, exported from Ensemble.`,
          '',
          `When it merges, each person can paste this link in Ensemble's **Settings → Team config** to set up the same workspace:`,
          '',
          linkAfterMerge,
        ].join('\n'),
      },
      'reader',
    );
    // The new pull request shows up in Ensemble at the repository's next sync; ask for it now.
    void enqueueSyncForRepo(target.repoId, log).catch((err: unknown) => log.warn({ err, repoId: target.repoId }, 'team config pull request: sync not queued'));
    return { repo: target.repo, number: pr.number, url: pr.url, branch, existing: false, linkAfterMerge };
  } catch (err) {
    if (err instanceof TeamConfigError) throw err;
    log.warn({ err, repo: target.repo }, 'team config pull request failed');
    throw githubFailure(err, target.repo);
  }
}
