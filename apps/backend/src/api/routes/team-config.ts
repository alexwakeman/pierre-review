import type { FastifyInstance, FastifyReply } from 'fastify';
import { eq } from 'drizzle-orm';
import {
  type TeamConfigAcceptBody,
  type TeamConfigApplyBody,
  type TeamConfigApplyResponse,
  type TeamConfigExportPrBody,
  type TeamConfigExportPrResponse,
  type TeamConfigExportResponse,
  type TeamConfigLoadingResponse,
  type TeamConfigPreviewBody,
  type TeamConfigPreviewResponse,
  type TeamConfigResponse,
} from '@pierre-review/shared';
import { accountIdOf } from '../plugins/auth.js';
import { db, schema } from '../../db/client.js';
import { resolveWorkspaceScope } from '../../db/queries.js';
import { orgFeaturesUnlockedFor } from '../../licence/status.js';
import { buildAgentContext } from '../../review/agent-context.js';
import { registerRepoSyncedHook } from '../../sync/repo-synced-hooks.js';
import { registerScheduledJob } from '../../sync/scheduled-jobs.js';
import { TEAM_CONFIG_CHECK_MINUTES } from '@pierre-review/shared';
import {
  acceptTeamConfig,
  applyTeamConfig,
  checkDueTeamConfigs,
  checkTeamConfig,
  loadingWorkspaces,
  moveRepoHere,
  previewTeamConfig,
  retryTeamConfigRepos,
  TeamConfigError,
  teamConfigState,
  unlinkTeamConfig,
} from '../../team-config/service.js';
import { exportOfWorkspace, raiseTeamConfigPr } from '../../team-config/export-pr.js';

// THE TEAM CONFIG (docs/TEAM-CONFIG.md; docs/API.md § Team config). A workspace defined by a GitHub file the
// reader links. Rate tiers in api/plugins/rate-limit.ts: preview and check read GitHub (`search`), apply,
// accept and retry may add repositories and start syncs (`sync`), "Raise a pull request" writes to GitHub
// (`githubWrite`), the rest is DB only (`read`).
//
//   GET    /api/team-config?workspace=<id>            → TeamConfigResponse (the link, pending changes, repo progress)
//   GET    /api/team-config/loading                   → TeamConfigLoadingResponse (the toast)
//   POST   /api/team-config/preview { url, workspaceId? } → TeamConfigPreviewResponse — 403 NoLicence
//   POST   /api/team-config/apply { url, fileHash, workspaceId?, moveRepoIds } → TeamConfigApplyResponse — 409 Changed
//   POST   /api/team-config/accept?workspace=<id> { seenHash } → TeamConfigApplyResponse — 409 Changed
//   POST   /api/team-config/check?workspace=<id>      → TeamConfigResponse ("Check now")
//   POST   /api/team-config/retry?workspace=<id>      → TeamConfigResponse (load failed repositories again)
//   POST   /api/team-config/move?workspace=<id> { repoId } → TeamConfigResponse (move one repository here)
//   DELETE /api/team-config?workspace=<id>            → TeamConfigResponse (forget the link; nothing else changes)
//   GET    /api/team-config/export?workspace=<id>     → TeamConfigExportResponse (the file, its hash, the repos)
//   POST   /api/team-config/export/pr?workspace=<id> { repoId, fileHash } → TeamConfigExportPrResponse — the
//          reader's pull request adding `.ensemble/workspace.json`; 409 Changed / Unchanged, 403 NoWriteAccess
// ⚠ Errors carry `{ error, message, errors? }`; `errors` lists every problem of an invalid file.
const urlBody = {
  type: 'object',
  required: ['url'],
  additionalProperties: false,
  properties: { url: { type: 'string', minLength: 1, maxLength: 2048 }, workspaceId: { type: 'integer', minimum: 1 } },
} as const;

const applyBody = {
  type: 'object',
  required: ['url', 'fileHash', 'moveRepoIds'],
  additionalProperties: false,
  properties: {
    url: { type: 'string', minLength: 1, maxLength: 2048 },
    fileHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
    workspaceId: { type: 'integer', minimum: 1 },
    moveRepoIds: { type: 'array', maxItems: 100, items: { type: 'integer', minimum: 1 } },
  },
} as const;

const acceptBody = {
  type: 'object',
  required: ['seenHash'],
  additionalProperties: false,
  properties: { seenHash: { type: 'string', pattern: '^[0-9a-f]{64}$' } },
} as const;

const exportPrBody = {
  type: 'object',
  required: ['repoId', 'fileHash'],
  additionalProperties: false,
  properties: { repoId: { type: 'integer', minimum: 1 }, fileHash: { type: 'string', pattern: '^[0-9a-f]{64}$' } },
} as const;

const moveBody = {
  type: 'object',
  required: ['repoId'],
  additionalProperties: false,
  properties: { repoId: { type: 'integer', minimum: 1 } },
} as const;

type WsQuery = { workspace?: string };

function fail(reply: FastifyReply, err: unknown): { error: string; message: string; errors?: string[] } {
  if (err instanceof TeamConfigError) {
    reply.status(err.status);
    return { error: err.code, message: err.message, ...(err.errors.length > 0 ? { errors: err.errors } : {}) };
  }
  throw err;
}

const NO_LICENCE = {
  error: 'NoLicence',
  message: 'A team config needs a licence key.',
};

let checksStarted = false;

export async function teamConfigRoutes(app: FastifyInstance): Promise<void> {
  const ctx = buildAgentContext(app.log);
  const wsOf = async (accountId: number, q: WsQuery) => (await resolveWorkspaceScope(accountId, q.workspace ?? null)).workspaceId;
  const licensed = async (accountId: number, reply: FastifyReply) => {
    if (await orgFeaturesUnlockedFor(accountId)) return true;
    reply.status(403);
    return false;
  };

  // The checks for a newer version: when the file's repository syncs here, else every 15 minutes.
  if (!checksStarted) {
    checksStarted = true;
    registerScheduledJob(`*/${TEAM_CONFIG_CHECK_MINUTES} * * * *`, () => checkDueTeamConfigs(ctx, app.log), 'team-config-check');
    registerRepoSyncedHook(async ({ accountId, repoId }) => {
      const repo = (
        await db.select({ owner: schema.repos.owner, name: schema.repos.name }).from(schema.repos).where(eq(schema.repos.id, repoId)).limit(1).execute()
      )[0];
      if (repo != null) await checkDueTeamConfigs(ctx, app.log, { accountId, onlyRepo: repo });
    });
  }

  app.get('/api/team-config', async (req): Promise<TeamConfigResponse> => {
    const accountId = accountIdOf(req);
    return teamConfigState(accountId, await wsOf(accountId, req.query as WsQuery));
  });

  app.get('/api/team-config/loading', async (req): Promise<TeamConfigLoadingResponse> => ({
    workspaces: await loadingWorkspaces(accountIdOf(req)),
  }));

  app.post('/api/team-config/preview', { schema: { body: urlBody } }, async (req, reply) => {
    const accountId = accountIdOf(req);
    if (!(await licensed(accountId, reply))) return NO_LICENCE;
    const b = req.body as TeamConfigPreviewBody;
    try {
      const out: TeamConfigPreviewResponse = await previewTeamConfig(accountId, b.url, b.workspaceId);
      return out;
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/api/team-config/apply', { schema: { body: applyBody } }, async (req, reply) => {
    const accountId = accountIdOf(req);
    if (!(await licensed(accountId, reply))) return NO_LICENCE;
    try {
      const { workspaceId, problems } = await applyTeamConfig(ctx, req.log, accountId, req.body as TeamConfigApplyBody);
      const out: TeamConfigApplyResponse = { state: await teamConfigState(accountId, workspaceId), problems };
      return out;
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/api/team-config/accept', { schema: { body: acceptBody } }, async (req, reply) => {
    const accountId = accountIdOf(req);
    if (!(await licensed(accountId, reply))) return NO_LICENCE;
    const workspaceId = await wsOf(accountId, req.query as WsQuery);
    try {
      const problems = await acceptTeamConfig(ctx, req.log, accountId, workspaceId, (req.body as TeamConfigAcceptBody).seenHash);
      const out: TeamConfigApplyResponse = { state: await teamConfigState(accountId, workspaceId), problems };
      return out;
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/api/team-config/check', async (req, reply) => {
    const accountId = accountIdOf(req);
    if (!(await licensed(accountId, reply))) return NO_LICENCE;
    const workspaceId = await wsOf(accountId, req.query as WsQuery);
    try {
      await checkTeamConfig(ctx, req.log, accountId, workspaceId);
      return await teamConfigState(accountId, workspaceId);
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/api/team-config/retry', async (req, reply) => {
    const accountId = accountIdOf(req);
    const workspaceId = await wsOf(accountId, req.query as WsQuery);
    try {
      await retryTeamConfigRepos(ctx, req.log, accountId, workspaceId);
      return await teamConfigState(accountId, workspaceId);
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/api/team-config/move', { schema: { body: moveBody } }, async (req, reply) => {
    const accountId = accountIdOf(req);
    const workspaceId = await wsOf(accountId, req.query as WsQuery);
    if (!(await moveRepoHere(accountId, workspaceId, (req.body as { repoId: number }).repoId))) {
      reply.status(404);
      return { error: 'NotFound', message: 'That repository is not waiting to move here.' };
    }
    return teamConfigState(accountId, workspaceId);
  });

  app.delete('/api/team-config', async (req): Promise<TeamConfigResponse> => {
    const accountId = accountIdOf(req);
    const workspaceId = await wsOf(accountId, req.query as WsQuery);
    await unlinkTeamConfig(accountId, workspaceId);
    return teamConfigState(accountId, workspaceId);
  });

  app.get('/api/team-config/export', async (req, reply) => {
    const accountId = accountIdOf(req);
    const workspaceId = await wsOf(accountId, req.query as WsQuery);
    const out: TeamConfigExportResponse | null = await exportOfWorkspace(ctx, accountId, workspaceId);
    if (out == null) {
      reply.status(404);
      return { error: 'NotFound', message: `Workspace ${workspaceId} not found` };
    }
    return out;
  });

  // The reader's press: no licence needed (like the export itself; loading the file needs one).
  app.post('/api/team-config/export/pr', { schema: { body: exportPrBody } }, async (req, reply) => {
    const accountId = accountIdOf(req);
    const workspaceId = await wsOf(accountId, req.query as WsQuery);
    try {
      const out: TeamConfigExportPrResponse = await raiseTeamConfigPr(ctx, req.log, accountId, workspaceId, req.body as TeamConfigExportPrBody);
      return out;
    } catch (err) {
      return fail(reply, err);
    }
  });
}
