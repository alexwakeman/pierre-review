import type { FastifyInstance } from 'fastify';
import { and, eq, inArray } from 'drizzle-orm';
import {
  describeTeamPolicy,
  exportTeamPolicy,
  hasEnablingKeys,
  teamPolicyChanges,
  type RepoTeamPolicy,
  type TeamPolicyAcceptBody,
  type TeamPolicyClashChoiceBody,
  type TeamPolicyExportResponse,
  type TeamPolicyRelatedRepo,
  type TeamPolicyResponse,
} from '@pierre-review/shared';
import { accountIdOf } from '../plugins/auth.js';
import { db, schema } from '../../db/client.js';
import { resolveWorkspaceScope } from '../../db/queries.js';
import {
  recordTeamPolicyAcceptance,
  setWorkspaceClashChoice,
  storedRepoTeamPolicies,
  teamPolicyAccepted,
  workspaceClashChoice,
} from '../../db/team-policy.js';
import { orgFeaturesUnlockedFor } from '../../licence/status.js';
import { buildAgentContext } from '../../review/agent-context.js';
import { applyTeamConfig, readTeamConfigSnapshot } from '../../team-policy/config.js';

// THE TEAM POLICY, for Settings → Team policy (docs/TEAM-POLICY.md; docs/API.md § Team policy).
// DB only: the policies were read from each repo's default branch by sync. No GitHub call, no model.
//
//   GET /api/team-policy?workspace=<id> → TeamPolicyResponse: every member repo, its policy (or
//   problems, or none), whether THIS copy applies policies (a licence key or the evaluation), the
//   workspace's team rules repository and, for it, whether this reader accepted the current file and
//   what accepting it would change.
//   PUT /api/team-policy/clash?workspace=<id> { repoId | null } → the new TeamPolicyResponse; 400 when
//   the repo is not one of the workspace's members.
//   POST /api/team-policy/accept?workspace=<id> { repoId, fileHash } → the new TeamPolicyResponse: makes the
//   repo the team rules, records the acceptance of THAT file and writes its changes through each setting's
//   own writer. 400 not_a_member / 409 changed (the file is not that hash any more) / 400 invalid (the file
//   does not parse) / 403 no_licence.
//   GET /api/team-policy/export?workspace=<id> → TeamPolicyExportResponse: a valid version-2 file built
//   from the workspace's shareable settings (never a token or anything personal).
const clashBody = {
  type: 'object',
  required: ['repoId'],
  additionalProperties: false,
  properties: { repoId: { type: ['integer', 'null'], minimum: 1 } },
} as const;

const acceptBody = {
  type: 'object',
  required: ['repoId', 'fileHash'],
  additionalProperties: false,
  properties: { repoId: { type: 'integer', minimum: 1 }, fileHash: { type: 'string', pattern: '^[0-9a-f]{64}$' } },
} as const;

async function teamPolicyFor(app: FastifyInstance, accountId: number, workspace: string | number | undefined): Promise<TeamPolicyResponse> {
  const scope = await resolveWorkspaceScope(accountId, workspace);
  const [stored, applied, names, chosen] = await Promise.all([
    storedRepoTeamPolicies(accountId, scope.repoIds),
    orgFeaturesUnlockedFor(accountId),
    scope.repoIds.length === 0
      ? Promise.resolve([])
      : db
          .select({ id: schema.repos.id, owner: schema.repos.owner, name: schema.repos.name })
          .from(schema.repos)
          .where(and(eq(schema.repos.accountId, accountId), inArray(schema.repos.id, scope.repoIds)))
          .execute(),
    workspaceClashChoice(accountId, scope.workspaceId),
  ]);
  const repos: RepoTeamPolicy[] = names
    .map((r) => {
      const s = stored.get(r.id);
      const state: RepoTeamPolicy['state'] = s == null ? 'none' : s.policy == null ? 'invalid' : 'ok';
      return {
        repoId: r.id,
        repo: `${r.owner}/${r.name}`,
        state,
        policy: s?.policy ?? null,
        rules: s?.policy != null ? describeTeamPolicy(s.policy) : [],
        errors: s?.errors ?? [],
        commitOid: s?.commitOid ?? null,
        readAt: s?.readAt.toISOString() ?? null,
        fileHash: s?.fileHash ?? null,
        hasSettings: s?.policy != null && hasEnablingKeys(s.policy),
      };
    })
    // Repos with a file first, then by name.
    .sort((a, b) => Number(a.state === 'none') - Number(b.state === 'none') || a.repo.localeCompare(b.repo));
  const chosenRepo = chosen == null ? undefined : repos.find((r) => r.repoId === chosen);
  const out: TeamPolicyResponse = {
    workspaceId: scope.workspaceId,
    applied,
    notAppliedReason: applied ? null : 'no_licence',
    repos,
    clash: { repoId: chosen, repo: chosenRepo?.repo ?? null, usable: chosen == null || chosenRepo?.state === 'ok' },
  };
  if (chosenRepo?.policy != null && chosenRepo.policy.version >= 2) {
    const ctx = buildAgentContext(app.log);
    const snapshot = await readTeamConfigSnapshot(ctx, accountId, scope.workspaceId);
    const accepted = await teamPolicyAccepted(accountId, chosenRepo.repoId, chosenRepo.fileHash ?? null);
    out.teamRules = {
      repoId: chosenRepo.repoId,
      fileHash: chosenRepo.fileHash ?? null,
      accepted,
      changes: snapshot == null ? [] : teamPolicyChanges(chosenRepo.policy, snapshot),
      related: await relatedStates(accountId, scope.workspaceId, scope.repoIds, chosenRepo.policy.relatedRepos),
    };
  }
  return out;
}

/** For each member repo the file relates, whether this copy has each related repo (in this workspace, another, none). */
async function relatedStates(
  accountId: number,
  workspaceId: number,
  memberIds: readonly number[],
  related: Record<string, string[]>,
): Promise<NonNullable<TeamPolicyResponse['teamRules']>['related']> {
  if (Object.keys(related).length === 0) return [];
  const all = await db
    .select({ id: schema.repos.id, owner: schema.repos.owner, name: schema.repos.name, workspaceId: schema.workspaceRepos.workspaceId })
    .from(schema.repos)
    .leftJoin(schema.workspaceRepos, and(eq(schema.workspaceRepos.repoId, schema.repos.id), eq(schema.workspaceRepos.accountId, accountId)))
    .where(eq(schema.repos.accountId, accountId))
    .execute();
  const byName = new Map(all.map((r) => [`${r.owner}/${r.name}`.toLowerCase(), r]));
  const members = new Set(memberIds);
  const out: NonNullable<TeamPolicyResponse['teamRules']>['related'] = [];
  for (const key of Object.keys(related).sort()) {
    const self = byName.get(key);
    // Only this workspace's repositories: a line about a repo elsewhere says nothing here.
    if (self == null || !members.has(self.id)) continue;
    out.push({
      repo: `${self.owner}/${self.name}`,
      related: (related[key] ?? []).map((name): TeamPolicyRelatedRepo => {
        const r = byName.get(name);
        return { repo: r != null ? `${r.owner}/${r.name}` : name, state: r == null ? 'not_synced' : r.workspaceId === workspaceId ? 'in_workspace' : 'other_workspace' };
      }),
    });
  }
  return out;
}

export async function teamPolicyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/team-policy', async (req): Promise<TeamPolicyResponse> => {
    const q = req.query as { workspace?: string };
    return teamPolicyFor(app, accountIdOf(req), q.workspace);
  });

  app.put<{ Body: TeamPolicyClashChoiceBody }>('/api/team-policy/clash', { schema: { body: clashBody } }, async (req, reply) => {
    const accountId = accountIdOf(req);
    const q = req.query as { workspace?: string };
    const scope = await resolveWorkspaceScope(accountId, q.workspace);
    if (!(await setWorkspaceClashChoice(accountId, scope.workspaceId, req.body.repoId))) {
      return reply.status(400).send({ error: 'not_a_member', message: 'That repository is not in this workspace.' });
    }
    return teamPolicyFor(app, accountId, scope.workspaceId);
  });

  app.post<{ Body: TeamPolicyAcceptBody }>('/api/team-policy/accept', { schema: { body: acceptBody } }, async (req, reply) => {
    const accountId = accountIdOf(req);
    const q = req.query as { workspace?: string };
    const scope = await resolveWorkspaceScope(accountId, q.workspace);
    const { repoId, fileHash } = req.body;
    if (!scope.repoIds.includes(repoId)) {
      return reply.status(400).send({ error: 'not_a_member', message: 'That repository is not in this workspace.' });
    }
    if (!(await orgFeaturesUnlockedFor(accountId))) {
      return reply.status(403).send({ error: 'no_licence', message: 'Team policy needs a licence key.' });
    }
    const s = (await storedRepoTeamPolicies(accountId, [repoId])).get(repoId);
    if (s?.policy == null) return reply.status(400).send({ error: 'invalid', message: 'That repository has no valid policy file.' });
    // ⚠ The reader accepts what they SAW: a file that changed since asks again.
    if (s.fileHash !== fileHash) {
      return reply.status(409).send({ error: 'changed', message: 'The file changed since you opened it. Read the new changes and accept again.' });
    }
    if (!(await setWorkspaceClashChoice(accountId, scope.workspaceId, repoId))) {
      return reply.status(400).send({ error: 'not_a_member', message: 'That repository is not in this workspace.' });
    }
    await recordTeamPolicyAcceptance(accountId, repoId, fileHash);
    await applyTeamConfig(buildAgentContext(app.log), accountId, scope.workspaceId, s.policy);
    return teamPolicyFor(app, accountId, scope.workspaceId);
  });

  app.get('/api/team-policy/export', async (req, reply): Promise<TeamPolicyExportResponse | void> => {
    const accountId = accountIdOf(req);
    const q = req.query as { workspace?: string };
    const scope = await resolveWorkspaceScope(accountId, q.workspace);
    const snapshot = await readTeamConfigSnapshot(buildAgentContext(app.log), accountId, scope.workspaceId);
    if (snapshot == null) return reply.status(404).send({ error: 'NotFound', message: 'Workspace not found' });
    return { workspaceId: scope.workspaceId, json: exportTeamPolicy(snapshot) };
  });
}
