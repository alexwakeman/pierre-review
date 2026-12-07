// THE REPO LOAD after a team config is applied (docs/TEAM-CONFIG.md § Loading). One background job per
// (account, workspace), one repository at a time: a repository not in Ensemble is looked up on GitHub with the
// reader's login, added (the same steps as `POST /api/repos`), put in the workspace and queued for its first
// sync; one already here is put in the workspace (External ones in another workspace get an External row
// here — no move). Repositories living in another workspace are NOT handled here: they move only when the
// reader ticks them (service.ts). When the list is done, the related repositories and the bots are applied
// (they need the repositories); bots not seen yet are tried again as each repository finishes a walk.
//
// The job's own memory holds only what sync state cannot say (queued here, being added, could not be added).
// Everything else is DERIVED on read (`repoProgress`) from the repo row, its membership and its sync status,
// so a restart loses nothing but the reason a repository failed (it then reads "Not added").
import type { FastifyBaseLogger } from 'fastify';
import { and, eq, sql } from 'drizzle-orm';
import type { TeamConfig, TeamConfigBot, TeamConfigRepoMode, TeamConfigRepoProgress } from '@pierre-review/shared';
import { getAccessToken } from '../auth/account.js';
import { db, schema } from '../db/client.js';
import { assignReposToWorkspace, getAddedRepoNodeIds, setRepoMembership } from '../db/queries.js';
import { getGraphqlClientFor, isRateLimitError } from '../github/client.js';
import { REPO_ID_QUERY, type RepoIdResponse } from '../github/queries.js';
import type { AgentContext } from '../review/agent-context.js';
import { enqueueSyncForRepo, getSyncStatus } from '../sync/sync-manager.js';
import { upsertRepo } from '../sync/upsert.js';
import { onRepoWalked } from '../sync/walk-listeners.js';
import { kickGithubIssuesCheck } from '../tracker/index.js';
import { applyTeamConfigBots, applyTeamConfigSettings } from './settings.js';

/** The account's repository cap (the same as `POST /api/repos`). */
const MAX_REPOS = 100;

type MemState = { state: 'waiting' | 'adding' | 'failed' | 'no_access'; message: string | null };

interface Job {
  accountId: number;
  workspaceId: number;
  queue: Array<{ repo: string; mode: TeamConfigRepoMode }>;
  mem: Map<string, MemState>;
  /** Bots still to apply (not seen in the workspace yet). */
  bots: Record<string, TeamConfigBot>;
  related: Record<string, string[]> | null;
  running: boolean;
}

const jobs = new Map<string, Job>();
const key = (accountId: number, workspaceId: number) => `${accountId}:${workspaceId}`;

/** An account's repository by `owner/name`, case-insensitively. */
export async function findAccountRepo(accountId: number, fullName: string): Promise<{ id: number } | null> {
  const [owner, name] = fullName.toLowerCase().split('/');
  if (owner == null || name == null) return null;
  const row = (
    await db
      .select({ id: schema.repos.id })
      .from(schema.repos)
      .where(and(eq(schema.repos.accountId, accountId), sql`lower(${schema.repos.owner}) = ${owner}`, sql`lower(${schema.repos.name}) = ${name}`))
      .limit(1)
      .execute()
  )[0];
  return row ?? null;
}

/** Where a repository lives: its home workspace, and the workspaces holding an External row for it. */
export async function repoMemberships(accountId: number, repoId: number): Promise<{ home: number | null; extra: number[] }> {
  const [home, extra] = await Promise.all([
    db
      .select({ workspaceId: schema.workspaceRepos.workspaceId })
      .from(schema.workspaceRepos)
      .where(and(eq(schema.workspaceRepos.accountId, accountId), eq(schema.workspaceRepos.repoId, repoId)))
      .limit(1)
      .execute(),
    db
      .select({ workspaceId: schema.workspaceExternalRepos.workspaceId })
      .from(schema.workspaceExternalRepos)
      .where(and(eq(schema.workspaceExternalRepos.accountId, accountId), eq(schema.workspaceExternalRepos.repoId, repoId)))
      .execute(),
  ]);
  return { home: home[0]?.workspaceId ?? null, extra: extra.map((e) => e.workspaceId) };
}

/**
 * Start (or extend) the load of these repositories into the workspace, with the related repositories and
 * bots applied once the list is done. Returns at once; the work runs in the background.
 */
export function startRepoLoad(
  ctx: AgentContext,
  log: FastifyBaseLogger,
  accountId: number,
  workspaceId: number,
  repos: Record<string, TeamConfigRepoMode>,
  tail: { related: Record<string, string[]> | null; bots: Record<string, TeamConfigBot> },
): void {
  ensureWalkListener(log);
  const k = key(accountId, workspaceId);
  let job = jobs.get(k);
  if (job == null) {
    job = { accountId, workspaceId, queue: [], mem: new Map(), bots: {}, related: null, running: false };
    jobs.set(k, job);
  }
  for (const [repo, mode] of Object.entries(repos)) {
    if (job.queue.some((q) => q.repo === repo)) continue;
    job.queue.push({ repo, mode });
    job.mem.set(repo, { state: 'waiting', message: null });
  }
  job.bots = { ...job.bots, ...tail.bots };
  if (tail.related != null) job.related = { ...(job.related ?? {}), ...tail.related };
  if (!job.running) void runJob(ctx, log, job);
}

async function runJob(ctx: AgentContext, log: FastifyBaseLogger, job: Job): Promise<void> {
  job.running = true;
  try {
    const touched: number[] = [];
    for (let next = job.queue.shift(); next != null; next = job.queue.shift()) {
      const id = await loadOne(log, job, next.repo, next.mode).catch((err: unknown) => {
        job.mem.set(next.repo, { state: 'failed', message: err instanceof Error ? err.message.slice(0, 200) : 'It could not be added.' });
        return null;
      });
      if (id != null) touched.push(id);
    }
    if (touched.length > 0) kickGithubIssuesCheck(job.accountId, touched);
    if (job.related != null && Object.keys(job.related).length > 0) {
      const related = job.related;
      job.related = null;
      const outcome = await applyTeamConfigSettings(ctx, job.accountId, job.workspaceId, { version: 2, related_repos: related });
      for (const p of outcome.problems) log.warn(`team config: ${p}`);
    }
    await retryBots(job);
  } finally {
    job.running = false;
  }
}

/** One repository into the workspace. Returns its id when it is in Ensemble now. */
async function loadOne(log: FastifyBaseLogger, job: Job, fullName: string, mode: TeamConfigRepoMode): Promise<number | null> {
  const { accountId, workspaceId } = job;
  const existing = await findAccountRepo(accountId, fullName);
  if (existing != null) {
    job.mem.delete(fullName);
    await placeRepo(accountId, workspaceId, existing.id, mode, { newlyAdded: false });
    return existing.id;
  }
  job.mem.set(fullName, { state: 'adding', message: null });
  const [owner, name] = fullName.split('/') as [string, string];
  let resp: RepoIdResponse;
  try {
    resp = await getGraphqlClientFor(await getAccessToken(accountId))(REPO_ID_QUERY, { owner, name });
  } catch (err) {
    const rl = isRateLimitError(err);
    job.mem.set(fullName, {
      state: 'failed',
      message: rl.limited
        ? `GitHub's rate limit was reached${rl.resumeAt ? `; it resumes at ${rl.resumeAt.toISOString()}` : ''}. Retry then.`
        : 'GitHub could not be reached. Retry.',
    });
    return null;
  }
  if (resp.repository == null) {
    job.mem.set(fullName, { state: 'no_access', message: 'Your GitHub login cannot see this repository, or it does not exist.' });
    return null;
  }
  const added = await getAddedRepoNodeIds(accountId);
  if (added.size >= MAX_REPOS && !added.has(resp.repository.id)) {
    job.mem.set(fullName, { state: 'failed', message: `Ensemble holds at most ${MAX_REPOS} repositories. Remove one, then Retry.` });
    return null;
  }
  const repoId = await upsertRepo(resp.repository.owner.login, resp.repository.name, resp.repository.id, null, accountId, undefined, undefined, {
    firstRun: false,
  });
  await placeRepo(accountId, workspaceId, repoId, mode, { newlyAdded: true });
  job.mem.delete(fullName);
  void enqueueSyncForRepo(repoId, log).catch((err: unknown) =>
    log.error(`team config: first sync of repo ${repoId} not queued: ${err instanceof Error ? err.message : String(err)}`),
  );
  return repoId;
}

/**
 * Put a repository in the workspace. A new one (it landed in Default) is MOVED here. One already here keeps
 * its home; External in another workspace gets an External row here. A watched one living in another
 * workspace is left alone (it moves only when the reader ticks it).
 */
async function placeRepo(accountId: number, workspaceId: number, repoId: number, mode: TeamConfigRepoMode, o: { newlyAdded: boolean }): Promise<void> {
  const m = await repoMemberships(accountId, repoId);
  if (m.home === workspaceId) {
    await setRepoMembership(accountId, workspaceId, repoId, mode);
    return;
  }
  if (o.newlyAdded) {
    await assignReposToWorkspace(workspaceId, accountId, [repoId]);
    if (mode === 'external') await setRepoMembership(accountId, workspaceId, repoId, 'external');
    return;
  }
  if (mode === 'external') await setRepoMembership(accountId, workspaceId, repoId, 'external');
}

async function retryBots(job: Job): Promise<void> {
  if (Object.keys(job.bots).length === 0) return;
  const waiting = await applyTeamConfigBots(job.accountId, job.workspaceId, job.bots).catch(() => Object.keys(job.bots));
  job.bots = Object.fromEntries(waiting.map((l) => [l, job.bots[l] ?? {}]));
}

let listening = false;
function ensureWalkListener(log: FastifyBaseLogger): void {
  if (listening) return;
  listening = true;
  // A repository finished a walk: bots it brought may now be classifiable. Never blocks the walk.
  onRepoWalked((accountId) => {
    for (const job of jobs.values()) {
      if (job.accountId !== accountId || job.running || Object.keys(job.bots).length === 0) continue;
      void retryBots(job).catch((err: unknown) => log.warn(`team config: bots not applied: ${err instanceof Error ? err.message : String(err)}`));
    }
  });
}

/** Whether a load job is still working through its list for this workspace. */
export function repoLoadRunning(accountId: number, workspaceId: number): boolean {
  const job = jobs.get(key(accountId, workspaceId));
  return job != null && (job.running || job.queue.length > 0);
}

/** The repositories of a config, each with its loading state (derived; see the header). */
export async function repoProgress(accountId: number, workspaceId: number, config: TeamConfig): Promise<TeamConfigRepoProgress[]> {
  const job = jobs.get(key(accountId, workspaceId));
  const out: TeamConfigRepoProgress[] = [];
  for (const [repo, mode] of Object.entries(config.workspace?.repos ?? {})) {
    const base = { repo, mode, percent: null, resumeAt: null, message: null };
    const mem = job?.mem.get(repo);
    const found = await findAccountRepo(accountId, repo);
    if (found == null) {
      out.push({ ...base, repoId: null, state: mem?.state ?? 'failed', message: mem?.message ?? (mem == null ? 'Not added. Retry to add it.' : null) });
      continue;
    }
    const m = await repoMemberships(accountId, found.id);
    if (m.home !== workspaceId && !m.extra.includes(workspaceId)) {
      out.push({ ...base, repoId: found.id, state: mem?.state === 'waiting' || mem?.state === 'adding' ? mem.state : 'elsewhere' });
      continue;
    }
    const s = await getSyncStatus(found.id);
    const p = s?.progress ?? null;
    const synced = s != null && (s.lastFullSyncAt != null || s.lastIncrementalSyncAt != null);
    if (p?.paused?.reason === 'rate_limit') {
      out.push({ ...base, repoId: found.id, state: 'paused', resumeAt: p.paused.resumeAt ?? null, percent: p.percent });
    } else if (p?.paused?.reason === 'queued') {
      out.push({ ...base, repoId: found.id, state: 'waiting' });
    } else if (p != null && (p.mode === 'full' || !synced)) {
      out.push({ ...base, repoId: found.id, state: p.mode === 'full' && p.foregroundComplete === true ? 'backfilling' : 'first_sync', percent: p.percent });
    } else if (synced) {
      out.push({ ...base, repoId: found.id, state: 'ready' });
    } else if (s?.status === 'error') {
      out.push({ ...base, repoId: found.id, state: 'failed', message: s.lastSyncError ?? 'The first sync failed. Retry.' });
    } else {
      out.push({ ...base, repoId: found.id, state: 'waiting' });
    }
  }
  return out.sort((a, b) => a.repo.localeCompare(b.repo));
}

/** Loading, for the toast: null when no repository is still on its way. Backfilling counts as ready. */
export function loadingOf(progress: readonly TeamConfigRepoProgress[]): { ready: number; total: number } | null {
  const inFlight = progress.some((p) => p.state === 'waiting' || p.state === 'adding' || p.state === 'first_sync' || p.state === 'paused');
  if (!inFlight) return null;
  const counted = progress.filter((p) => p.state !== 'elsewhere');
  return { ready: counted.filter((p) => p.state === 'ready' || p.state === 'backfilling').length, total: counted.length };
}

/** Tests: forget every job. */
export function __resetRepoLoadForTests(): void {
  jobs.clear();
}
