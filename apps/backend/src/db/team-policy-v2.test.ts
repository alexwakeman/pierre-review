// THE TEAM CONFIG — `.ensemble/policy.json` VERSION 2 (docs/TEAM-POLICY.md § Version 2). Throwaway sqlite, no
// GitHub, no model.
//
// What this pins:
//   1. Parse: version 2's new keys, strictly; version 1 still reads (its `true` dropped); a newer version asks
//      for an update.
//   2. Restrictions apply AT ONCE (from any member repo); enabling values never come through
//      `effectiveRepoTeamPolicy`.
//   3. ACCEPT BEFORE ENABLE: nothing enabling applies until this reader accepted that exact file through
//      POST /api/team-policy/accept; a changed file asks again (409 on a stale hash, and the old acceptance
//      no longer counts); without a licence key the accept is refused.
//   4. The export round trip: export → parse → apply → export is identical; a workspace export applies to an
//      empty workspace and reproduces it.
//   5. Clash: restrictions take the strictest (lowest effort too); enabling values come only from the team
//      rules repo, and a restriction still wins.
import { rmSync } from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  applyTeamPolicyToSnapshot,
  emptyTeamPolicy,
  exportTeamPolicy,
  hasEnablingKeys,
  parseTeamPolicy,
  policyAllowsAutomation,
  policyAllowsDependencySwitch,
  resolvePolicyClash,
  restrictiveTeamPolicy,
  strictestTeamPolicy,
  teamEffortLevel,
  teamPolicyChanges,
  type TeamConfigSnapshot,
  type TeamPolicy,
  type TeamPolicyResponse,
} from '@pierre-review/shared';

const DB_PATH = vi.hoisted(() => {
  const path = `${process.env.LIMN_TEST_RUN_DIR ?? '/tmp'}/pierre-team-policy-v2.sqlite`;
  process.env.DATABASE_URL = path;
  process.env.DISABLE_SCHEDULER = 'true';
  return path;
});

const DAY = 24 * 60 * 60 * 1000;

const parsed = (json: object): TeamPolicy => {
  const r = parseTeamPolicy(JSON.stringify(json));
  if (!r.ok) throw new Error(r.errors.join(' '));
  return r.policy;
};

const EMPTY: TeamConfigSnapshot = {
  automation: { auto_review: false, auto_post: true, auto_verdict: true, auto_fix: false, auto_push: false, auto_resolve: true },
  dependencies: { auto_merge: false, auto_approve: false, resolve_conflicts: false, ai_fix: false, trustedBots: [] },
  effort: null,
  tracker: null,
  relatedRepos: {},
};

describe('parse (version 2)', () => {
  it('reads every new key', () => {
    const p = parsed({
      version: 2,
      automation: { auto_review: true, auto_verdict: false, auto_push: true },
      ai: { approve: true },
      review: { effort: 'high' },
      dependencies: { trusted_bots: ['Renovate[bot]'], auto_merge: true, ai_fix: false },
      related_repos: { 'Acme/Web': ['acme/api', 'acme/web', 'acme/API'] },
      tracker: { kind: 'jira', site: 'https://acme.atlassian.net/', project_keys: ['ABC', 'ABC', 'WEB'] },
      note: 'Agreed.',
    });
    expect(p.version).toBe(2);
    expect(p.automation).toEqual({ auto_review: true, auto_verdict: false, auto_push: true });
    expect(p.ai.approve).toBe(true);
    expect(p.review.effort).toBe('high');
    expect(p.dependencies).toEqual({ trustedBots: ['renovate[bot]'], switches: { auto_merge: true, ai_fix: false } });
    // Lower-cased, de-duplicated, a repo never related to itself.
    expect(p.relatedRepos).toEqual({ 'acme/web': ['acme/api'] });
    expect(p.tracker).toEqual({ kind: 'jira', site: 'https://acme.atlassian.net', projectKeys: ['ABC', 'WEB'] });
    expect(hasEnablingKeys(p)).toBe(true);
  });

  it('is strict about the new keys too, and never takes a token', () => {
    for (const bad of [
      { version: 2, review: { effort: 'huge' } },
      { version: 2, tracker: { kind: 'jira', token: 'x' } },
      { version: 2, tracker: { kind: 'trello' } },
      { version: 2, tracker: { kind: 'jira', site: 'http://insecure.example' } },
      { version: 2, tracker: { kind: 'jira', project_keys: ['lower'] } },
      { version: 2, related_repos: { 'not a repo': ['acme/api'] } },
      { version: 2, related_repos: { 'acme/web': 'acme/api' } },
      { version: 2, dependencies: { auto_merge: 'yes' } },
      { version: 2, ai: { providers: ['claude'] } },
      { version: 2, budget: { weekly: 100 } },
    ]) {
      expect(parseTeamPolicy(JSON.stringify(bad)).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it('version 1 still reads, as restrictions only; its new keys are unknown to it', () => {
    const p = parsed({ version: 1, automation: { auto_fix: true, auto_push: false }, ai: { approve: true } });
    expect(p.version).toBe(1);
    expect(p.automation).toEqual({ auto_push: false });
    expect(p.ai.approve).toBeUndefined();
    expect(hasEnablingKeys(p)).toBe(false);
    expect(teamPolicyChanges(p, EMPTY)).toEqual([]);
    expect(parseTeamPolicy(JSON.stringify({ version: 1, review: { effort: 'low' } })).ok).toBe(false);
    expect(parseTeamPolicy(JSON.stringify({ version: 1, automation: { auto_verdict: false } })).ok).toBe(false);
  });

  it('a newer version asks for an update', () => {
    const r = parseTeamPolicy('{"version": 3}');
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.errors[0]).toMatch(/Update Ensemble/);
  });
});

describe('restrictions apply at once; enabling values never do', () => {
  it('restrictiveTeamPolicy keeps only what switches off or narrows', () => {
    const p = parsed({
      version: 2,
      automation: { auto_review: true, auto_post: false },
      ai: { approve: true },
      dependencies: { auto_merge: true, ai_fix: false, trusted_bots: ['dependabot[bot]'] },
      related_repos: { 'acme/web': ['acme/api'] },
      tracker: { kind: 'linear' },
    });
    const r = restrictiveTeamPolicy(p);
    expect(r.automation).toEqual({ auto_post: false });
    expect(r.ai).toEqual({});
    expect(r.dependencies).toEqual({ trustedBots: ['dependabot[bot]'], switches: { ai_fix: false } });
    expect(r.relatedRepos).toEqual({});
    expect(r.tracker).toBeNull();
    expect(policyAllowsDependencySwitch(r, 'ai_fix')).toBe(false);
    expect(policyAllowsDependencySwitch(r, 'auto_merge')).toBe(true);
    expect(policyAllowsDependencySwitch(parsed({ version: 2, automation: { dependencies: false } }), 'auto_merge')).toBe(false);
  });

  it('the effort: the repo file only lowers; the accepted team rules raise; a restriction wins', () => {
    expect(teamEffortLevel('high', { lowerTo: 'low' })).toBe('low');
    expect(teamEffortLevel('low', { lowerTo: 'high' })).toBeNull();
    expect(teamEffortLevel('low', { raiseTo: 'high' })).toBe('high');
    expect(teamEffortLevel('max', { raiseTo: 'high' })).toBeNull();
    expect(teamEffortLevel('low', { raiseTo: 'max', lowerTo: 'medium' })).toBe('medium');
  });
});

describe('the changes a file makes, in words', () => {
  it('lists only what differs, says which enable, and drops the token on a moved site', () => {
    const p = parsed({
      version: 2,
      automation: { auto_review: true, auto_post: true, auto_resolve: false },
      review: { effort: 'high' },
      dependencies: { auto_merge: true, trusted_bots: ['dependabot[bot]'] },
      related_repos: { 'acme/web': ['acme/api'] },
      tracker: { kind: 'jira', site: 'https://new.atlassian.net', project_keys: ['ABC'] },
    });
    const before: TeamConfigSnapshot = { ...EMPTY, tracker: { kind: 'jira', site: 'https://old.atlassian.net', projectKeys: [] } };
    const c = teamPolicyChanges(p, before);
    expect(c.map((x) => [x.key, x.enabling])).toEqual([
      ['automation.auto_review', true],
      ['automation.auto_resolve', false],
      ['dependencies.auto_merge', true],
      ['dependencies.trusted_bots.add', true],
      ['review.effort', true],
      ['related_repos.acme/web', true],
      ['tracker', true],
    ]);
    expect(c.find((x) => x.key === 'automation.auto_review')?.words).toBe('Auto review turns on.');
    expect(c.find((x) => x.key === 'tracker')?.words).toMatch(/no token.*Your saved token for the old site is removed\./);
    // Applied, nothing is left to change.
    expect(teamPolicyChanges(p, applyTeamPolicyToSnapshot(p, before))).toEqual([]);
  });
});

describe('the export round trip', () => {
  const full: TeamConfigSnapshot = {
    automation: { auto_review: true, auto_post: true, auto_verdict: false, auto_fix: true, auto_push: false, auto_resolve: true },
    dependencies: { auto_merge: true, auto_approve: false, resolve_conflicts: true, ai_fix: false, trustedBots: ['renovate[bot]', 'dependabot[bot]'] },
    effort: 'high',
    tracker: { kind: 'jira', site: 'https://acme.atlassian.net', projectKeys: ['ABC', 'WEB'] },
    relatedRepos: { 'acme/api': ['acme/web'], 'acme/web': ['acme/api'] },
  };

  it('export → parse → apply → export is identical', () => {
    const text = exportTeamPolicy(full);
    const p = parsed(JSON.parse(text));
    expect(p.version).toBe(2);
    const again = applyTeamPolicyToSnapshot(p, full);
    expect(exportTeamPolicy(again)).toBe(text);
    // Nothing to accept on the workspace it came from.
    expect(teamPolicyChanges(p, full)).toEqual([]);
  });

  it('applied to a fresh workspace, it reproduces every shareable setting that is on', () => {
    const text = exportTeamPolicy(full);
    const onFresh = applyTeamPolicyToSnapshot(parsed(JSON.parse(text)), EMPTY);
    for (const [k, v] of Object.entries(full.automation)) if (v) expect(onFresh.automation[k as keyof typeof full.automation], k).toBe(true);
    expect(onFresh.dependencies).toMatchObject({ auto_merge: true, resolve_conflicts: true });
    expect(onFresh.effort).toBe('high');
    expect(onFresh.tracker).toEqual(full.tracker);
    expect(onFresh.relatedRepos).toEqual(full.relatedRepos);
    expect(onFresh.dependencies.trustedBots).toEqual(['dependabot[bot]', 'renovate[bot]']);
  });

  it('never exports a switch that is off, a token or anything personal', () => {
    const text = exportTeamPolicy(full);
    expect(text).not.toMatch(/token|budget|provider|mute|false/i);
    expect(exportTeamPolicy(EMPTY)).toBe('{\n  "version": 2,\n  "automation": {\n    "auto_post": true,\n    "auto_verdict": true,\n    "auto_resolve": true\n  }\n}\n');
  });
});

describe('clash', () => {
  it('restrictions take the strictest (lowest effort); enabling only from the team rules; a restriction wins', () => {
    const a = parsed({ version: 2, review: { effort: 'high' }, automation: { auto_push: false } });
    const b = parsed({ version: 2, review: { effort: 'low' }, automation: { auto_review: true } });
    expect(strictestTeamPolicy([a, b]).review.effort).toBe('low');
    // b's `true` is not taken from a repo that is not the team rules.
    expect(resolvePolicyClash([a, b], null).policy?.automation.auto_review).toBeUndefined();
    const rules = parsed({ version: 2, automation: { auto_review: true, auto_push: true } });
    const r = resolvePolicyClash([a, b], rules);
    expect(r.source).toBe('chosen');
    expect(r.policy?.automation.auto_review).toBe(true);
    // acme/web's "no automatic push" still holds over the team rules' `true`.
    expect(policyAllowsAutomation(r.policy, 'auto_push')).toBe(false);
  });
});

describe('accept before enable (sqlite, the real routes)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let db: any;
  let schema: any;
  let closeDb: (() => Promise<void>) | undefined;
  let store: typeof import('./team-policy.js');
  let app: FastifyInstance;
  let wsId = 0;
  let web = 0;
  let api = 0;
  let pr = 0;
  const RULES = JSON.stringify({ version: 2, automation: { auto_review: true }, review: { effort: 'max' }, related_repos: { 'acme/web': ['acme/api', 'acme/unsynced'] } });

  beforeAll(async () => {
    const { runMigrations } = await import('./run-migrations.js');
    const client = await import('./client.js');
    db = client.db;
    schema = client.schema;
    closeDb = client.closeDb;
    await runMigrations();
    await db.insert(schema.accounts).values({ id: 1, githubUserId: 'U_me', githubLogin: 'me', isLocal: true }).onConflictDoNothing().execute();
    await db.insert(schema.accounts).values({ id: 2, githubUserId: 'U_b', githubLogin: 'b', isLocal: false }).onConflictDoNothing().execute();
    const [ws] = await db.insert(schema.workspaces).values({ accountId: 1, name: 'Team' }).returning().execute();
    wsId = ws.id;
    for (const [name, set] of [['web', (id: number) => (web = id)], ['api', (id: number) => (api = id)]] as const) {
      const [r] = await db.insert(schema.repos).values({ accountId: 1, owner: 'acme', name, githubNodeId: `R_${name}` }).returning().execute();
      set(r.id);
      await db.insert(schema.workspaceRepos).values({ accountId: 1, workspaceId: wsId, repoId: r.id }).onConflictDoNothing().execute();
    }
    const [u] = await db.insert(schema.users).values({ githubLogin: 'alice' }).returning().execute();
    pr = (
      await db
        .insert(schema.pullRequests)
        .values({ accountId: 1, repoId: web, githubNodeId: 'PR_1', number: 1, title: 'PR', state: 'open', authorId: u.id, openedAt: new Date(), updatedAt: new Date() })
        .returning()
        .execute()
    )[0].id;
    store = await import('./team-policy.js');
    const { teamPolicyRoutes } = await import('../api/routes/team-policy.js');
    app = Fastify();
    await app.register(teamPolicyRoutes);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await closeDb?.();
    for (const x of ['', '-shm', '-wal']) rmSync(DB_PATH + x, { force: true });
  });

  const evaluating = async (on: boolean) => {
    const { eq } = await import('drizzle-orm');
    await db
      .update(schema.accounts)
      .set({ licenceEvaluationEndsAt: on ? new Date(Date.now() + DAY) : null })
      .where(eq(schema.accounts.id, 1))
      .execute();
  };
  const get = async (): Promise<TeamPolicyResponse> => (await app.inject({ method: 'GET', url: `/api/team-policy?workspace=${wsId}` })).json();
  const autoReviewOn = async (): Promise<boolean> => {
    const { eq } = await import('drizzle-orm');
    return (await db.select({ on: schema.workspaces.autoReviewEnabled }).from(schema.workspaces).where(eq(schema.workspaces.id, wsId)).execute())[0].on === true;
  };

  it('a team rules file enables nothing until this reader accepts it', async () => {
    await evaluating(true);
    await store.recordRepoTeamPolicy(1, api, { text: RULES, commitOid: 'c1' });
    expect((await app.inject({ method: 'PUT', url: `/api/team-policy/clash?workspace=${wsId}`, payload: { repoId: api } })).statusCode).toBe(200);
    const r = await get();
    expect(r.teamRules?.accepted).toBe(false);
    expect(r.teamRules?.changes.map((c) => c.key)).toEqual(['automation.auto_review', 'review.effort', 'related_repos.acme/web']);
    expect(r.teamRules?.related).toEqual([
      { repo: 'acme/web', related: [{ repo: 'acme/api', state: 'in_workspace' }, { repo: 'acme/unsynced', state: 'not_synced' }] },
    ]);
    // Nothing applies yet.
    expect(await autoReviewOn()).toBe(false);
    expect(await store.acceptedTeamRules(1, wsId)).toBeNull();
    expect(await store.teamEffortForPr(1, pr)).toBeNull();
    expect(await store.acceptedRelatedRepos(1, wsId, 'acme/web')).toEqual([]);
    // Enabling values never reach enforcement.
    expect((await store.effectiveRepoTeamPolicy(1, api))?.automation.auto_review).toBeUndefined();
  });

  it('accept: refused on a stale hash, a non-member or without a licence; then applied', async () => {
    const hash = (await get()).teamRules!.fileHash!;
    expect(hash).toBe(store.teamPolicyFileHash(RULES));
    const accept = (payload: object) => app.inject({ method: 'POST', url: `/api/team-policy/accept?workspace=${wsId}`, payload });
    expect((await accept({ repoId: api, fileHash: 'a'.repeat(64) })).statusCode).toBe(409);
    expect((await accept({ repoId: 999999, fileHash: hash })).statusCode).toBe(400);
    await evaluating(false);
    expect((await accept({ repoId: api, fileHash: hash })).statusCode).toBe(403);
    await evaluating(true);
    const res = await accept({ repoId: api, fileHash: hash });
    expect(res.statusCode).toBe(200);
    const after = res.json() as TeamPolicyResponse;
    expect(after.teamRules?.accepted).toBe(true);
    // Written through the workspace's own writer; the read-time keys need no write.
    expect(await autoReviewOn()).toBe(true);
    expect(after.teamRules?.changes.map((c) => c.key)).not.toContain('automation.auto_review');
    expect(await store.teamEffortForPr(1, pr)).toEqual({ raiseTo: 'max' });
    expect(await store.acceptedRelatedRepos(1, wsId, 'acme/web')).toEqual(['acme/api', 'acme/unsynced']);
    // Another account sees none of it.
    expect(await store.acceptedTeamRules(2, wsId)).toBeNull();
  });

  it('a changed file asks again', async () => {
    await store.recordRepoTeamPolicy(1, api, { text: RULES.replace('"max"', '"xhigh"'), commitOid: 'c2' });
    const r = await get();
    expect(r.teamRules?.accepted).toBe(false);
    expect(await store.teamEffortForPr(1, pr)).toBeNull();
    expect(await store.acceptedRelatedRepos(1, wsId, 'acme/web')).toEqual([]);
  });

  it('the export is a valid version-2 file of this workspace', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/team-policy/export?workspace=${wsId}` });
    expect(res.statusCode).toBe(200);
    const text = (res.json() as { json: string }).json;
    const p = parseTeamPolicy(text);
    expect(p.ok).toBe(true);
    expect(p.ok && p.policy.automation.auto_review).toBe(true);
  });

  it('an empty policy has nothing to accept', () => {
    expect(hasEnablingKeys(emptyTeamPolicy())).toBe(false);
  });
});
