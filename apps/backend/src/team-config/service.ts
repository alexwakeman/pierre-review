// THE TEAM CONFIG, BY LINK (docs/TEAM-CONFIG.md): read the file a reader links, preview it, apply it to a new
// or existing workspace, list a newer version's changes, apply switch-offs at once and the rest on Accept.
//
// ⚠ Read with the READER'S `gh` login (contents API, raw), only github.com links. Nothing is stored but the
//   link, the version applied and the latest version read (≤ 64 KB of text each), per (account, workspace).
// ⚠ STARTING SETTINGS: a setting is written once (Apply), or when a NEWER version changes it (switch-offs at
//   once, once per seen version; the rest on Accept). Never re-applied otherwise; repositories never removed.
// ⚠ The workspace is matched by the SAME LINK first, then by EXACT NAME, else created. A version-1 file names
//   no workspace: it applies to the workspace the reader is in.
import { createHash } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { and, eq } from 'drizzle-orm';
import {
  describeTeamConfig,
  parseTeamConfig,
  parseTeamConfigLink,
  TEAM_CONFIG_MAX_BYTES,
  teamConfigCanonicalUrl,
  teamConfigChanges,
  teamConfigLeavesFor,
  teamConfigRefCandidates,
  teamConfigWithLeaves,
  type TeamConfig,
  type TeamConfigApplyBody,
  type TeamConfigLeaf,
  type TeamConfigPreviewResponse,
  type TeamConfigRepoMode,
  type TeamConfigResponse,
  type TeamConfigSource,
} from '@pierre-review/shared';
import { getAccessToken } from '../auth/account.js';
import { db, schema } from '../db/client.js';
import { assignReposToWorkspace, createWorkspace, listWorkspaces, renameWorkspace, resolveWorkspaceScope, setRepoMembership } from '../db/queries.js';
import { ghRestGetContentConditional } from '../github/client.js';
import { orgFeaturesUnlockedFor } from '../licence/status.js';
import type { AgentContext } from '../review/agent-context.js';
import { kickGithubIssuesCheck } from '../tracker/index.js';
import { findAccountRepo, loadingOf, repoLoadRunning, repoMemberships, repoProgress, startRepoLoad } from './load.js';
import { applyTeamConfigSettings, workspaceRepoIdsByName } from './settings.js';

export type ConfigRow = typeof schema.workspaceTeamConfigs.$inferSelect;

export class TeamConfigError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly errors: string[] = [],
  ) {
    super(message);
  }
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

// ── Reading the file ─────────────────────────────────────────────────────────────────────────────

interface ReadFile {
  source: TeamConfigSource;
  text: string;
  hash: string;
  etag: string | null;
}

function readFailure(status: number, rateLimited: { resumeAt: Date | null } | undefined, tooLarge: boolean): TeamConfigError {
  if (tooLarge) return new TeamConfigError(400, 'TooLarge', `The file is larger than ${TEAM_CONFIG_MAX_BYTES / 1024} KB.`);
  if (rateLimited) {
    return new TeamConfigError(429, 'RateLimited', `GitHub's rate limit was reached${rateLimited.resumeAt ? `; try again after ${rateLimited.resumeAt.toISOString()}` : ''}.`);
  }
  if (status === 401 || status === 403) return new TeamConfigError(403, 'NoAccess', 'Your GitHub login cannot read that file.');
  return new TeamConfigError(502, 'GitHubError', `GitHub answered ${status}.`);
}

/** Resolve a pasted link and read the file (the ref may hold slashes: each split is tried). */
export async function readLinkedFile(accountId: number, input: string): Promise<ReadFile> {
  const parsed = parseTeamConfigLink(input);
  if (!parsed.ok) throw new TeamConfigError(400, 'BadLink', parsed.error);
  const { owner, repo } = parsed.link;
  const token = await getAccessToken(accountId);
  for (const c of teamConfigRefCandidates(parsed.link)) {
    if (c.path === '') continue;
    const res = await ghRestGetContentConditional(token, owner, repo, c.path, c.ref, null, TEAM_CONFIG_MAX_BYTES);
    if (res.status === 404 || res.status === 422) continue;
    if (res.status !== 200 || res.text == null) throw readFailure(res.status, res.rateLimited, res.tooLarge);
    const source: TeamConfigSource = { owner, repo, ref: c.ref, refKind: c.refKind, path: c.path, url: '' };
    source.url = teamConfigCanonicalUrl(source);
    return { source, text: res.text, hash: sha256(res.text), etag: res.etag };
  }
  throw new TeamConfigError(404, 'NotFound', 'There is no file at that link that your GitHub login can read. Check the branch and the path.');
}

function parseOrThrow(text: string): TeamConfig {
  const p = parseTeamConfig(text);
  if (!p.ok) throw new TeamConfigError(400, 'InvalidConfig', 'The file is not a valid team config.', p.errors);
  return p.config;
}

// ── The stored row ───────────────────────────────────────────────────────────────────────────────

export async function configRow(accountId: number, workspaceId: number): Promise<ConfigRow | null> {
  const t = schema.workspaceTeamConfigs;
  return (
    (
      await db
        .select()
        .from(t)
        .where(and(eq(t.accountId, accountId), eq(t.workspaceId, workspaceId)))
        .limit(1)
        .execute()
    )[0] ?? null
  );
}

async function rowByLink(accountId: number, s: TeamConfigSource): Promise<ConfigRow | null> {
  const t = schema.workspaceTeamConfigs;
  const rows = await db.select().from(t).where(eq(t.accountId, accountId)).execute();
  return (
    rows.find(
      (r) => r.owner.toLowerCase() === s.owner.toLowerCase() && r.repo.toLowerCase() === s.repo.toLowerCase() && r.ref === s.ref && r.path === s.path,
    ) ?? null
  );
}

const parsedOrNull = (text: string | null): TeamConfig | null => {
  if (text == null) return null;
  const p = parseTeamConfig(text);
  return p.ok ? p.config : null;
};

// ── Preview ──────────────────────────────────────────────────────────────────────────────────────

interface Plan {
  preview: TeamConfigPreviewResponse;
  config: TeamConfig;
  file: ReadFile;
  /** The row of a workspace already linked to this file (apply then applies only the changes). */
  linked: ConfigRow | null;
}

async function plan(accountId: number, url: string, currentWorkspace: number | undefined): Promise<Plan> {
  const file = await readLinkedFile(accountId, url);
  const config = parseOrThrow(file.text);
  const all = await listWorkspaces(accountId);
  const linked = await rowByLink(accountId, file.source);
  let target: { id: number; name: string } | null = null;
  let matchedBy: TeamConfigPreviewResponse['workspace']['matchedBy'] = null;
  if (linked != null) {
    const w = all.find((x) => x.id === linked.workspaceId);
    if (w != null) {
      target = w;
      matchedBy = 'link';
    }
  }
  if (target == null && config.version === 1) {
    const ws = (await resolveWorkspaceScope(accountId, currentWorkspace ?? null)).workspaceId;
    const w = all.find((x) => x.id === ws);
    if (w != null) {
      target = w;
      matchedBy = 'current';
    }
  }
  const name = config.workspace?.name ?? target?.name ?? 'Workspace';
  if (target == null) {
    const w = all.find((x) => x.name === name);
    if (w != null) {
      target = w;
      matchedBy = 'name';
    }
  }

  const repos: TeamConfigPreviewResponse['repos'] = { toAdd: [], alreadyHere: [], toMove: [], externalElsewhere: [] };
  for (const [repo, mode] of Object.entries(config.workspace?.repos ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    const found = await findAccountRepo(accountId, repo);
    if (found == null) {
      repos.toAdd.push(repo);
      continue;
    }
    const m = await repoMemberships(accountId, found.id);
    if (target != null && (m.home === target.id || m.extra.includes(target.id))) {
      repos.alreadyHere.push(repo);
      continue;
    }
    if (mode === 'external') {
      repos.externalElsewhere.push(repo);
      continue;
    }
    const from = all.find((x) => x.id === m.home);
    if (from != null) repos.toMove.push({ repoId: found.id, repo, fromWorkspaceId: from.id, fromWorkspace: from.name });
  }

  const applied = linked != null && matchedBy === 'link' ? parsedOrNull(linked.appliedText) : null;
  const settings =
    applied != null
      ? teamConfigChanges(applied, config)
          .filter((c) => !c.key.startsWith('["workspace","repos"'))
          .map((c) => c.words)
      : describeTeamConfig(config);
  return {
    config,
    file,
    linked: matchedBy === 'link' ? linked : null,
    preview: {
      source: file.source,
      version: config.version,
      fileHash: file.hash,
      workspace: { action: target == null ? 'create' : 'update', workspaceId: target?.id ?? null, name, matchedBy },
      repos,
      settings,
      note: config.note ?? null,
    },
  };
}

export async function previewTeamConfig(accountId: number, url: string, currentWorkspace: number | undefined): Promise<TeamConfigPreviewResponse> {
  return (await plan(accountId, url, currentWorkspace)).preview;
}

// ── Apply ────────────────────────────────────────────────────────────────────────────────────────

/**
 * Apply some leaves of a config to a workspace: the name (a rename, skipped on a clash), the repositories
 * (started as a background load), everything else through each setting's writer. Related repositories and
 * bots wait for the repositories when some are loading.
 */
async function applyLeaves(
  ctx: AgentContext,
  log: FastifyBaseLogger,
  accountId: number,
  workspaceId: number,
  config: TeamConfig,
  leaves: readonly TeamConfigLeaf[],
): Promise<string[]> {
  const problems: string[] = [];
  const repos: Record<string, TeamConfigRepoMode> = {};
  const rest: TeamConfigLeaf[] = [];
  for (const l of leaves) {
    if (l.path[0] === 'workspace' && l.path[1] === 'repos' && l.path[2] != null) repos[l.path[2]] = l.value as TeamConfigRepoMode;
    else if (l.path[0] === 'workspace' && l.path[1] === 'name') {
      const name = String(l.value);
      const all = await listWorkspaces(accountId);
      if (all.some((w) => w.name === name && w.id !== workspaceId)) problems.push(`The workspace was not renamed: another workspace is called ${name}.`);
      else await renameWorkspace(workspaceId, accountId, name);
    } else rest.push(l);
  }
  const part = teamConfigWithLeaves(config.version, rest);
  const later = { related: part.related_repos ?? null, bots: part.bots ?? {} };
  const now: TeamConfig = { ...part };
  delete now.related_repos;
  delete now.bots;
  const outcome = await applyTeamConfigSettings(ctx, accountId, workspaceId, now);
  problems.push(...outcome.problems);
  startRepoLoad(ctx, log, accountId, workspaceId, repos, later);
  return problems;
}

/** Apply a previewed file. 409 when the file changed since the preview (`fileHash`). */
export async function applyTeamConfig(
  ctx: AgentContext,
  log: FastifyBaseLogger,
  accountId: number,
  body: TeamConfigApplyBody,
): Promise<{ workspaceId: number; problems: string[] }> {
  const p = await plan(accountId, body.url, body.workspaceId);
  if (p.file.hash !== body.fileHash) throw new TeamConfigError(409, 'Changed', 'The file changed since the preview. Look at it again.');
  let workspaceId = p.preview.workspace.workspaceId;
  if (workspaceId == null) {
    try {
      workspaceId = (await createWorkspace(accountId, p.preview.workspace.name)).id;
    } catch {
      throw new TeamConfigError(409, 'NameTaken', `A workspace named ${p.preview.workspace.name} already exists. Look at the preview again.`);
    }
  }

  // Leaves to write: only the changes on a workspace already linked to this file; everything otherwise.
  const applied = p.linked != null ? parsedOrNull(p.linked.appliedText) : null;
  const leaves =
    applied != null
      ? teamConfigLeavesFor(p.config, teamConfigChanges(applied, p.config).map((c) => c.key))
      : teamConfigLeavesFor(p.config, teamConfigChanges(null, p.config).map((c) => c.key));

  const now = new Date();
  const t = schema.workspaceTeamConfigs;
  const cols = {
    url: p.file.source.url,
    owner: p.file.source.owner,
    repo: p.file.source.repo,
    ref: p.file.source.ref,
    refKind: p.file.source.refKind,
    path: p.file.source.path,
    appliedHash: p.file.hash,
    appliedText: p.file.text,
    appliedAt: now,
    seenHash: p.file.hash,
    seenText: p.file.text,
    checkError: null,
    checkedAt: now,
    etag: p.file.etag,
    autoAppliedHash: null,
  };
  // ⚠ EXACTLY the table's unique index (`workspace_team_configs_account_ws`).
  await db
    .insert(t)
    .values({ accountId, workspaceId, ...cols })
    .onConflictDoUpdate({ target: [t.accountId, t.workspaceId], set: cols })
    .execute();

  // The ticked moves (only repositories the preview listed as living elsewhere).
  const movable = new Set(p.preview.repos.toMove.map((m) => m.repoId));
  const moves = body.moveRepoIds.filter((id) => movable.has(id));
  if (moves.length > 0) {
    await assignReposToWorkspace(workspaceId, accountId, moves);
    kickGithubIssuesCheck(accountId, moves);
  }
  const problems = await applyLeaves(ctx, log, accountId, workspaceId, p.config, leaves);
  return { workspaceId, problems };
}

// ── State ────────────────────────────────────────────────────────────────────────────────────────

export async function teamConfigState(accountId: number, workspaceId: number): Promise<TeamConfigResponse> {
  const licensed = await orgFeaturesUnlockedFor(accountId);
  const row = await configRow(accountId, workspaceId);
  if (row == null) return { workspaceId, licensed, config: null };
  const applied = parsedOrNull(row.appliedText);
  const seen = parsedOrNull(row.seenText) ?? applied;
  const changes = seen != null && row.seenHash !== row.appliedHash ? teamConfigChanges(applied, seen) : [];
  const autoDone = row.autoAppliedHash != null && row.autoAppliedHash === row.seenHash;
  const pending = changes.filter((c) => c.enabling || !autoDone);
  const shown = seen ?? { version: 2 as const };
  const repos = await repoProgress(accountId, workspaceId, applied ?? shown);
  const listed = new Set(Object.keys(shown.workspace?.repos ?? {}));
  const here = await workspaceRepoIdsByName(accountId, workspaceId);
  const notInConfig =
    shown.version === 1
      ? []
      : [...here.entries()].filter(([name]) => !listed.has(name)).map(([repo, repoId]) => ({ repoId, repo })).sort((a, b) => a.repo.localeCompare(b.repo));
  const loading = loadingOf(repos) ?? (repoLoadRunning(accountId, workspaceId) ? { ready: 0, total: repos.length } : null);
  return {
    workspaceId,
    licensed,
    config: {
      source: { url: row.url, owner: row.owner, repo: row.repo, ref: row.ref, refKind: row.refKind === 'commit' ? 'commit' : 'branch', path: row.path },
      appliedAt: (row.appliedAt ?? new Date(0)).toISOString(),
      checkedAt: row.checkedAt?.toISOString() ?? null,
      checkError: row.checkError,
      note: seen?.note ?? null,
      pending,
      autoApplied: autoDone ? changes.filter((c) => !c.enabling) : [],
      seenHash: pending.length > 0 ? row.seenHash : null,
      repos,
      notInConfig,
      loading,
    },
  };
}

/** Every workspace still loading repositories (the toast). */
export async function loadingWorkspaces(accountId: number): Promise<Array<{ workspaceId: number; name: string; ready: number; total: number }>> {
  const t = schema.workspaceTeamConfigs;
  const rows = await db.select({ workspaceId: t.workspaceId, appliedText: t.appliedText }).from(t).where(eq(t.accountId, accountId)).execute();
  if (rows.length === 0) return [];
  const names = new Map((await listWorkspaces(accountId)).map((w) => [w.id, w.name]));
  const out: Array<{ workspaceId: number; name: string; ready: number; total: number }> = [];
  for (const r of rows) {
    const applied = parsedOrNull(r.appliedText);
    if (applied == null) continue;
    const progress = await repoProgress(accountId, r.workspaceId, applied);
    const l = loadingOf(progress);
    if (l != null) out.push({ workspaceId: r.workspaceId, name: names.get(r.workspaceId) ?? 'Workspace', ...l });
  }
  return out;
}

// ── Accept, retry, unlink ───────────────────────────────────────────────────────────────────────

/** Apply the pending changes of exactly the version `seenHash`. 409 when a newer one was read meanwhile. */
export async function acceptTeamConfig(
  ctx: AgentContext,
  log: FastifyBaseLogger,
  accountId: number,
  workspaceId: number,
  seenHash: string,
): Promise<string[]> {
  const row = await configRow(accountId, workspaceId);
  if (row == null) throw new TeamConfigError(404, 'NotLinked', 'This workspace has no team config.');
  if (row.seenHash !== seenHash || row.seenText == null) throw new TeamConfigError(409, 'Changed', 'A newer version of the file was read. Look at the changes again.');
  const seen = parseOrThrow(row.seenText);
  const applied = parsedOrNull(row.appliedText);
  const autoDone = row.autoAppliedHash === row.seenHash;
  const keys = teamConfigChanges(applied, seen)
    .filter((c) => c.enabling || !autoDone)
    .map((c) => c.key);
  const problems = await applyLeaves(ctx, log, accountId, workspaceId, seen, teamConfigLeavesFor(seen, keys));
  const t = schema.workspaceTeamConfigs;
  await db
    .update(t)
    .set({ appliedHash: row.seenHash, appliedText: row.seenText, appliedAt: new Date() })
    .where(and(eq(t.accountId, accountId), eq(t.workspaceId, workspaceId)))
    .execute();
  return problems;
}

/** Load again the config's repositories that are not in the workspace yet (failed, no access, not added). */
export async function retryTeamConfigRepos(ctx: AgentContext, log: FastifyBaseLogger, accountId: number, workspaceId: number): Promise<void> {
  const row = await configRow(accountId, workspaceId);
  const applied = parsedOrNull(row?.appliedText ?? null);
  if (row == null || applied == null) throw new TeamConfigError(404, 'NotLinked', 'This workspace has no team config.');
  const progress = await repoProgress(accountId, workspaceId, applied);
  const again: Record<string, TeamConfigRepoMode> = {};
  for (const p of progress) if (p.state === 'failed' || p.state === 'no_access') again[p.repo] = p.mode;
  const failedSync = progress.filter((p) => p.state === 'failed' && p.repoId != null).map((p) => p.repoId as number);
  startRepoLoad(ctx, log, accountId, workspaceId, again, { related: applied.related_repos ?? null, bots: applied.bots ?? {} });
  if (failedSync.length > 0) {
    const { enqueueSyncForRepo } = await import('../sync/sync-manager.js');
    for (const id of failedSync) void enqueueSyncForRepo(id, log).catch(() => {});
  }
}

/** Forget the link. The workspace, its repositories and its settings stay. */
export async function unlinkTeamConfig(accountId: number, workspaceId: number): Promise<boolean> {
  const t = schema.workspaceTeamConfigs;
  const rows = await db
    .delete(t)
    .where(and(eq(t.accountId, accountId), eq(t.workspaceId, workspaceId)))
    .returning({ id: t.id })
    .execute();
  return rows.length > 0;
}

/** Move one repository the reader ticked after Apply ("Move here" on an `elsewhere` row). */
export async function moveRepoHere(accountId: number, workspaceId: number, repoId: number): Promise<boolean> {
  const row = await configRow(accountId, workspaceId);
  const applied = parsedOrNull(row?.appliedText ?? null);
  if (applied == null) return false;
  const progress = await repoProgress(accountId, workspaceId, applied);
  const p = progress.find((x) => x.repoId === repoId && x.state === 'elsewhere');
  if (p == null) return false;
  if (p.mode === 'external') await setRepoMembership(accountId, workspaceId, repoId, 'external');
  else await assignReposToWorkspace(workspaceId, accountId, [repoId]);
  kickGithubIssuesCheck(accountId, [repoId]);
  return true;
}

// ── Checking for a newer version ────────────────────────────────────────────────────────────────

/**
 * Read the linked file again (free when unchanged: ETag). A new valid version is stored as SEEN; its
 * switch-off changes apply at once, once for that version; the rest wait for Accept. A commit link never
 * changes and is not read again. Returns the row's state after the check.
 */
export async function checkTeamConfig(ctx: AgentContext, log: FastifyBaseLogger, accountId: number, workspaceId: number): Promise<void> {
  const row = await configRow(accountId, workspaceId);
  if (row == null) throw new TeamConfigError(404, 'NotLinked', 'This workspace has no team config.');
  if (row.refKind === 'commit' && row.seenText != null) return;
  const t = schema.workspaceTeamConfigs;
  const where = and(eq(t.accountId, accountId), eq(t.workspaceId, workspaceId));
  const now = new Date();
  const res = await ghRestGetContentConditional(await getAccessToken(accountId), row.owner, row.repo, row.path, row.ref, row.etag, TEAM_CONFIG_MAX_BYTES);
  if (res.status === 304) {
    await db.update(t).set({ checkedAt: now, checkError: null }).where(where).execute();
    return;
  }
  if (res.rateLimited) return; // Checked again later; never an error.
  if (res.status !== 200 || res.text == null) {
    const why =
      res.tooLarge
        ? `The file is larger than ${TEAM_CONFIG_MAX_BYTES / 1024} KB.`
        : res.status === 404
          ? 'The file is not at the link any more.'
          : res.status === 401 || res.status === 403
            ? 'Your GitHub login cannot read the file any more.'
            : `GitHub answered ${res.status}.`;
    await db.update(t).set({ checkedAt: now, checkError: why }).where(where).execute();
    return;
  }
  const hash = sha256(res.text);
  const parsed = parseTeamConfig(res.text);
  if (!parsed.ok) {
    await db
      .update(t)
      .set({ checkedAt: now, etag: res.etag, checkError: `The newest version is not valid: ${parsed.errors.slice(0, 3).join(' ')}` })
      .where(where)
      .execute();
    return;
  }
  await db.update(t).set({ checkedAt: now, etag: res.etag, checkError: null, seenHash: hash, seenText: res.text }).where(where).execute();
  if (hash === row.appliedHash) return;
  const applied = parsedOrNull(row.appliedText);
  const changes = teamConfigChanges(applied, parsed.config);
  const offs = changes.filter((c) => !c.enabling);
  if (offs.length > 0 && row.autoAppliedHash !== hash) {
    const problems = await applyLeaves(ctx, log, accountId, workspaceId, parsed.config, teamConfigLeavesFor(parsed.config, offs.map((c) => c.key)));
    for (const p of problems) log.warn(`team config: ${p}`);
    await db.update(t).set({ autoAppliedHash: hash }).where(where).execute();
  }
  // Nothing left to accept (only switch-offs, or only removals): this version is the applied one now.
  if (changes.every((c) => !c.enabling)) {
    await db.update(t).set({ appliedHash: hash, appliedText: res.text, appliedAt: now }).where(where).execute();
  }
}

const lastCheck = new Map<number, number>();
const MIN_CHECK_GAP_MS = 60_000;

/**
 * The background checks: every config whose file's repository is NOT synced here (the 15-minute job), or
 * the configs reading from one repository that just synced (`onlyRepo`). Licensed accounts only; at most
 * one read a minute per config. Never throws.
 */
export async function checkDueTeamConfigs(ctx: AgentContext, log: FastifyBaseLogger, o: { accountId?: number; onlyRepo?: { owner: string; name: string } } = {}): Promise<void> {
  const t = schema.workspaceTeamConfigs;
  const rows = await db.select().from(t).execute();
  const licence = new Map<number, boolean>();
  for (const row of rows) {
    if (o.accountId != null && row.accountId !== o.accountId) continue;
    if (row.refKind === 'commit') continue;
    const sameRepo = (owner: string, name: string) => row.owner.toLowerCase() === owner.toLowerCase() && row.repo.toLowerCase() === name.toLowerCase();
    if (o.onlyRepo != null) {
      if (!sameRepo(o.onlyRepo.owner, o.onlyRepo.name)) continue;
    } else if ((await findAccountRepo(row.accountId, `${row.owner}/${row.repo}`)) != null) {
      continue; // Its repository syncs here: checked when it syncs.
    }
    const last = lastCheck.get(row.id) ?? 0;
    if (Date.now() - last < MIN_CHECK_GAP_MS) continue;
    if (!licence.has(row.accountId)) licence.set(row.accountId, await orgFeaturesUnlockedFor(row.accountId));
    if (licence.get(row.accountId) !== true) continue;
    lastCheck.set(row.id, Date.now());
    await checkTeamConfig(ctx, log, row.accountId, row.workspaceId).catch((err: unknown) =>
      log.warn(`team config: check failed: ${err instanceof Error ? err.message : String(err)}`),
    );
  }
}

/** Tests. */
export function __resetTeamConfigChecksForTests(): void {
  lastCheck.clear();
}
