// THE TEAM CONFIG BY LINK (docs/TEAM-CONFIG.md). Throwaway sqlite; GitHub mocked (the contents read and the
// repository lookup); no sync runs; no model.
//
// What this pins:
//   1. The format: version 2 strictly (no AI provider key, never a token), version 1 still read (its `false`
//      values only), the export round trip, the link forms.
//   2. Changes against the version APPLIED: a switch-off applies at once, once per version; anything else waits
//      for Accept; a dropped key or repository changes nothing.
//   3. Apply: a new workspace is created, or the one with the same link, else the same name, is topped up;
//      repositories in another workspace move only when ticked; a repository the file does not list is never
//      removed; a changed file between preview and apply is refused; no licence, no preview.
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  exportTeamConfig,
  parseTeamConfig,
  parseTeamConfigLink,
  teamConfigChanges,
  teamConfigRefCandidates,
  type TeamConfig,
  type TeamConfigApplyResponse,
  type TeamConfigPreviewResponse,
  type TeamConfigResponse,
} from '@pierre-review/shared';

const DB_PATH = vi.hoisted(() => {
  const path = `${process.env.LIMN_TEST_RUN_DIR ?? '/tmp'}/pierre-team-config.sqlite`;
  process.env.DATABASE_URL = path;
  process.env.DISABLE_SCHEDULER = 'true';
  return path;
});

// The linked files, by `owner/repo/ref/path`. The ETag is the text's hash: an unchanged file answers 304.
const files = vi.hoisted(() => new Map<string, string>());
const etagOf = (text: string) => `"${createHash('sha256').update(text).digest('hex').slice(0, 16)}"`;

vi.mock('../github/client.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../github/client.js')>();
  return {
    ...real,
    ghRestGetContentConditional: async (_t: string, owner: string, repo: string, path: string, ref: string, etag: string | null) => {
      const text = files.get(`${owner}/${repo}/${ref}/${path}`);
      if (text == null) return { status: 404, etag: null, text: null, tooLarge: false };
      const e = etagOf(text);
      if (etag === e) return { status: 304, etag: e, text: null, tooLarge: false };
      return { status: 200, etag: e, text, tooLarge: false };
    },
    // The repository lookup of a repo not in Ensemble: only acme/new exists on GitHub.
    getGraphqlClientFor: () => async (_q: string, vars: { owner: string; name: string }) => ({
      repository: vars.name === 'new' ? { id: 'R_new', name: 'new', owner: { login: 'acme' } } : null,
    }),
  };
});
vi.mock('../auth/account.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth/account.js')>()),
  getAccessToken: async () => 'gho_test',
}));
vi.mock('../sync/sync-manager.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/sync-manager.js')>()),
  enqueueSyncForRepo: async () => true,
}));

const DAY = 24 * 60 * 60 * 1000;

const parsed = (json: object): TeamConfig => {
  const r = parseTeamConfig(JSON.stringify(json));
  if (!r.ok) throw new Error(r.errors.join(' '));
  return r.config;
};

describe('the format', () => {
  it('reads a version-2 file and normalises it', () => {
    const c = parsed({
      version: 2,
      workspace: { name: ' Payments ', repos: ['Acme/Web', { repo: 'acme/infra', external: true }] },
      auto_review: { enabled: true },
      auto_post: { kinds: { nits: true }, approve_impact: { low: false } },
      review: { effort: 'high' },
      dependencies: { auto_merge: true, trusted_bots: ['Renovate[bot]'], ecosystems: ['python', 'javascript'] },
      tracker: { kind: 'jira', site: 'https://acme.atlassian.net/', project_keys: ['PAY'] },
      related_repos: { 'Acme/Web': ['acme/api', 'acme/web'] },
      reporting: { working_hours: { time_zone: 'Europe/London', days: [5, 1, 2], start: '09:00', end: '17:30' }, chronology: 'people' },
      sandbox: { allowed_hosts: ['Registry.acme.dev'] },
      bots: [{ login: 'CodeRabbitAI[bot]', role: 'review', monthly_usd: 24 }],
    });
    expect(c.workspace).toEqual({ name: 'Payments', repos: { 'acme/web': 'watched', 'acme/infra': 'external' } });
    expect(c.dependencies?.trusted_bots).toEqual(['renovate[bot]']);
    expect(c.dependencies?.ecosystems).toEqual(['javascript', 'python']);
    expect(c.tracker?.site).toBe('https://acme.atlassian.net');
    expect(c.related_repos).toEqual({ 'acme/web': ['acme/api'] });
    expect(c.reporting?.working_hours?.days).toEqual([1, 2, 5]);
    expect(c.sandbox?.allowed_hosts).toEqual(['registry.acme.dev']);
    expect(c.bots).toEqual({ 'coderabbitai[bot]': { role: 'review', monthly_usd: 24 } });
  });

  it('is strict: no AI provider, no token, no unknown key, a workspace required', () => {
    const ws = { name: 'W', repos: [] };
    for (const bad of [
      { version: 2, workspace: ws, ai: { provider: 'codex' } },
      { version: 2, workspace: ws, review: { effort: 'high', model: 'x' } },
      { version: 2, workspace: ws, tracker: { kind: 'jira', token: 'x' } },
      { version: 2, workspace: ws, review: { effort: 'huge' } },
      { version: 2, workspace: ws, auto_post: { kinds: { praise: true } } },
      { version: 2, workspace: ws, reporting: { working_hours: { start: '18:00', end: '09:00' } } },
      { version: 2 },
      { version: 3, workspace: ws },
    ]) {
      expect(parseTeamConfig(JSON.stringify(bad)).ok).toBe(false);
    }
    const newer = parseTeamConfig(JSON.stringify({ version: 3 }));
    expect(!newer.ok && newer.errors[0]).toMatch(/Update Ensemble/);
  });

  it('reads version 1: its false values become starting settings, its true values set nothing', () => {
    const c = parsed({ version: 1, automation: { auto_review: true, auto_post: false, dependencies: false }, ai: { approve: false } });
    expect(c.workspace).toBeUndefined();
    expect(c.auto_review).toBeUndefined();
    expect(c.auto_post).toEqual({ enabled: false, approve_impact: { high: false, medium: false, low: false } });
    expect(c.dependencies).toEqual({ auto_merge: false, auto_approve: false, resolve_conflicts: false, ai_fix: false });
  });

  it('exports a file that parses back to the same config', () => {
    const c = parsed({
      version: 2,
      workspace: { name: 'Payments', repos: ['acme/web', { repo: 'acme/infra', external: true }] },
      auto_post: { scope: 'all', approve_leftovers: 'nits' },
      dependencies: { ecosystems: null, max_level: 'minor' },
      reporting: { sprint: { cadence_days: 14, start_date: '2026-01-05' }, hourly_cost_usd: null },
      reference_docs: { in_review: true, urls: ['https://docs.acme.dev/api'] },
      bots: [{ login: 'renovate[bot]', role: 'dependency', kind: null }],
      note: 'Agreed in planning.',
    });
    expect(parsed(JSON.parse(exportTeamConfig(c)))).toEqual(c);
  });

  it('reads a sprint start written as a UTC-midnight timestamp (earlier exports) as its date', () => {
    const c = parsed({ version: 2, workspace: { name: 'W', repos: ['acme/web'] }, reporting: { sprint: { cadence_days: 14, start_date: '2026-09-02T00:00:00.000Z' } } });
    expect(c.reporting?.sprint?.start_date).toBe('2026-09-02');
    for (const bad of ['2026-09-02T13:00:00.000Z', '2026-09-02T00:00:00+01:00', '2026-13-40T00:00:00.000Z', 'soon']) {
      const r = parseTeamConfig(JSON.stringify({ version: 2, workspace: { name: 'W', repos: ['acme/web'] }, reporting: { sprint: { start_date: bad } } }));
      expect(r.ok).toBe(false);
    }
  });

  it('reads the link forms GitHub gives, and only GitHub links', () => {
    const blob = parseTeamConfigLink('https://github.com/acme/platform/blob/release/2.0/ensemble/team.json?plain=1#L3');
    expect(blob.ok && teamConfigRefCandidates(blob.link).map((c) => `${c.ref} | ${c.path}`)).toEqual([
      'release | 2.0/ensemble/team.json',
      'release/2.0 | ensemble/team.json',
      'release/2.0/ensemble | team.json',
    ]);
    const raw = parseTeamConfigLink('https://raw.githubusercontent.com/acme/platform/refs/heads/main/team.json');
    expect(raw.ok && raw.link.rest).toEqual(['main', 'team.json']);
    const sha = parseTeamConfigLink(`https://github.com/acme/platform/blob/${'a'.repeat(40)}/team.json`);
    expect(sha.ok && teamConfigRefCandidates(sha.link)[0]?.refKind).toBe('commit');
    expect(parseTeamConfigLink('https://gitlab.com/acme/platform/blob/main/team.json').ok).toBe(false);
    expect(parseTeamConfigLink('http://github.com/acme/platform/blob/main/team.json').ok).toBe(false);
    expect(parseTeamConfigLink('https://github.com/acme/platform').ok).toBe(false);
  });

  it('lists changes against the applied version: switch-offs apart, dropped keys change nothing', () => {
    const applied = parsed({ version: 2, workspace: { name: 'W', repos: ['acme/web', 'acme/api'] }, auto_review: { enabled: true }, review: { effort: 'low' } });
    const next = parsed({ version: 2, workspace: { name: 'W', repos: ['acme/web', 'acme/new'] }, auto_review: { enabled: false }, dependencies: { auto_merge: true } });
    const changes = teamConfigChanges(applied, next);
    expect(changes.map((c) => [c.words, c.enabling])).toEqual([
      ['Add acme/new to the workspace.', true],
      ['Auto review: off.', false],
      ['Merging dependency updates when checks pass: on.', true],
    ]);
  });
});

describe('apply, check and accept (sqlite)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let db: any;
  let schema: any;
  let closeDb: (() => Promise<void>) | undefined;
  let app: FastifyInstance;
  let otherWs = 0;
  let api = 0;
  let infra = 0;
  const URL = 'https://github.com/acme/platform/blob/main/ensemble/team.json';
  const KEY = 'acme/platform/main/ensemble/team.json';
  const v1 = {
    version: 2,
    workspace: { name: 'Payments', repos: ['acme/web', 'acme/api', 'acme/new', 'acme/gone', { repo: 'acme/infra', external: true }] },
    auto_review: { enabled: true },
    review: { effort: 'high' },
  };

  beforeAll(async () => {
    const { runMigrations } = await import('../db/run-migrations.js');
    const client = await import('../db/client.js');
    db = client.db;
    schema = client.schema;
    closeDb = client.closeDb;
    await runMigrations();
    await db.insert(schema.accounts).values({ id: 1, githubUserId: 'U_me', githubLogin: 'me', isLocal: true }).onConflictDoNothing().execute();
    const [ws] = await db.insert(schema.workspaces).values({ accountId: 1, name: 'Platform' }).returning().execute();
    otherWs = ws.id;
    for (const [name, set] of [['web', () => {}], ['api', (id: number) => (api = id)], ['infra', (id: number) => (infra = id)]] as const) {
      const [r] = await db.insert(schema.repos).values({ accountId: 1, owner: 'acme', name, githubNodeId: `R_${name}` }).returning().execute();
      set(r.id);
      await db.insert(schema.workspaceRepos).values({ accountId: 1, workspaceId: otherWs, repoId: r.id }).execute();
    }
    files.set(KEY, JSON.stringify(v1));
    const { teamConfigRoutes } = await import('../api/routes/team-config.js');
    app = Fastify();
    await app.register(teamConfigRoutes);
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
  const wsRow = async (id: number) => {
    const { eq } = await import('drizzle-orm');
    return (await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, id)).execute())[0];
  };
  const homeOf = async (repoId: number): Promise<number> => {
    const { eq } = await import('drizzle-orm');
    return (await db.select().from(schema.workspaceRepos).where(eq(schema.workspaceRepos.repoId, repoId)).execute())[0].workspaceId;
  };
  const state = async (ws: number): Promise<TeamConfigResponse> => (await app.inject({ method: 'GET', url: `/api/team-config?workspace=${ws}` })).json();
  const settle = () => new Promise((r) => setTimeout(r, 50));
  let paymentsId = 0;

  it('needs a licence key to preview', async () => {
    await evaluating(false);
    const res = await app.inject({ method: 'POST', url: '/api/team-config/preview', payload: { url: URL } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('NoLicence');
    await evaluating(true);
  });

  it('previews a new workspace: repos to add, to move, external ones elsewhere, the settings in words', async () => {
    const p: TeamConfigPreviewResponse = (await app.inject({ method: 'POST', url: '/api/team-config/preview', payload: { url: URL } })).json();
    expect(p.workspace).toEqual({ action: 'create', workspaceId: null, name: 'Payments', matchedBy: null });
    expect(p.source.ref).toBe('main');
    expect(p.source.path).toBe('ensemble/team.json');
    expect(p.repos.toAdd).toEqual(['acme/gone', 'acme/new']);
    expect(p.repos.toMove.map((m) => m.repo)).toEqual(['acme/api', 'acme/web']);
    expect(p.repos.externalElsewhere).toEqual(['acme/infra']);
    expect(p.settings).toEqual(['Auto review: on.', 'Review effort: high.']);
  });

  it('refuses a file that changed since the preview', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/team-config/apply', payload: { url: URL, fileHash: 'f'.repeat(64), moveRepoIds: [] } });
    expect(res.statusCode).toBe(409);
  });

  it('applies: creates the workspace, moves only the ticked repo, adds the new one, writes the settings', async () => {
    const p: TeamConfigPreviewResponse = (await app.inject({ method: 'POST', url: '/api/team-config/preview', payload: { url: URL } })).json();
    const res = await app.inject({ method: 'POST', url: '/api/team-config/apply', payload: { url: URL, fileHash: p.fileHash, moveRepoIds: [api] } });
    expect(res.statusCode).toBe(200);
    const out: TeamConfigApplyResponse = res.json();
    paymentsId = out.state.workspaceId;
    expect(paymentsId).not.toBe(otherWs);
    expect((await wsRow(paymentsId)).name).toBe('Payments');
    expect((await wsRow(paymentsId)).autoReviewEnabled).toBe(true);
    expect((await wsRow(paymentsId)).reviewEffort).toBe('high');
    expect(await homeOf(api)).toBe(paymentsId);
    await settle();
    const s = await state(paymentsId);
    const by = Object.fromEntries((s.config?.repos ?? []).map((r) => [r.repo, r.state]));
    expect(by['acme/web']).toBe('elsewhere'); // not ticked: stays in Platform
    expect(by['acme/gone']).toBe('no_access'); // GitHub does not know it
    expect(by['acme/new']).toBe('waiting'); // added, first sync queued
    expect(by['acme/infra']).not.toBe('elsewhere'); // External: a row here, its home unchanged
    expect(await homeOf(infra)).toBe(otherWs);
    expect(s.config?.loading).toEqual({ ready: 0, total: 4 });
  });

  it('moves a left-behind repository on request', async () => {
    const { eq } = await import('drizzle-orm');
    const web = (await db.select().from(schema.repos).where(eq(schema.repos.name, 'web')).execute())[0].id;
    const res = await app.inject({ method: 'POST', url: `/api/team-config/move?workspace=${paymentsId}`, payload: { repoId: web } });
    expect(res.statusCode).toBe(200);
    expect(await homeOf(web)).toBe(paymentsId);
  });

  it('a newer version: switch-offs apply at once and once only; the rest waits for Accept; repos never leave', async () => {
    const { eq } = await import('drizzle-orm');
    files.set(
      KEY,
      JSON.stringify({ ...v1, workspace: { name: 'Payments', repos: ['acme/web'] }, auto_review: { enabled: false }, dependencies: { auto_merge: true } }),
    );
    let s: TeamConfigResponse = (await app.inject({ method: 'POST', url: `/api/team-config/check?workspace=${paymentsId}` })).json();
    expect((await wsRow(paymentsId)).autoReviewEnabled).toBe(false);
    expect(s.config?.autoApplied.map((c) => c.words)).toEqual(['Auto review: off.']);
    expect(s.config?.pending.map((c) => c.words)).toEqual(['Merging dependency updates when checks pass: on.']);
    expect(s.config?.notInConfig.map((r) => r.repo)).toEqual(['acme/api', 'acme/infra', 'acme/new']);

    // The reader switches auto review back on: a second check of the same version does not undo that.
    await db.update(schema.workspaces).set({ autoReviewEnabled: true }).where(eq(schema.workspaces.id, paymentsId)).execute();
    s = (await app.inject({ method: 'POST', url: `/api/team-config/check?workspace=${paymentsId}` })).json();
    expect((await wsRow(paymentsId)).autoReviewEnabled).toBe(true);

    const stale = await app.inject({ method: 'POST', url: `/api/team-config/accept?workspace=${paymentsId}`, payload: { seenHash: 'e'.repeat(64) } });
    expect(stale.statusCode).toBe(409);
    const ok = await app.inject({ method: 'POST', url: `/api/team-config/accept?workspace=${paymentsId}`, payload: { seenHash: s.config?.seenHash } });
    expect(ok.statusCode).toBe(200);
    expect((await wsRow(paymentsId)).dependencyAutoMerge).toBe(true);
    expect((await wsRow(paymentsId)).autoReviewEnabled).toBe(true);
    const after: TeamConfigApplyResponse = ok.json();
    expect(after.state.config?.pending).toEqual([]);
    expect(await homeOf(api)).toBe(paymentsId); // dropped from the file, still here
  });

  it('the same name tops up the existing workspace instead of creating one', async () => {
    const other = 'acme/platform/main/other.json';
    files.set(other, JSON.stringify({ version: 2, workspace: { name: 'Platform', repos: ['acme/new'] } }));
    const p: TeamConfigPreviewResponse = (
      await app.inject({ method: 'POST', url: '/api/team-config/preview', payload: { url: 'https://github.com/acme/platform/blob/main/other.json' } })
    ).json();
    expect(p.workspace).toEqual({ action: 'update', workspaceId: otherWs, name: 'Platform', matchedBy: 'name' });
    expect(p.repos.toMove.map((m) => m.repo)).toEqual(['acme/new']);
  });

  it('exports the workspace as a valid file with its name and repositories', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/team-config/export?workspace=${paymentsId}` });
    const c = parsed(JSON.parse(res.json().json));
    expect(c.workspace?.name).toBe('Payments');
    expect(Object.keys(c.workspace?.repos ?? {}).sort()).toEqual(['acme/api', 'acme/infra', 'acme/new', 'acme/web']);
    expect(c.workspace?.repos?.['acme/infra']).toBe('external');
    expect(c.review?.effort).toBe('high');
    expect(c.dependencies?.auto_merge).toBe(true);
  });

  it('exports a stored sprint start as a bare date that reads back', async () => {
    const { registerTeamConfigPlatformSettings } = await import('./platform-settings.js');
    // The platform store's own answer shape: the anchor as `toISOString()` of UTC midnight.
    registerTeamConfigPlatformSettings({
      read: async (_a, workspaceId) => ({ workspaceId, cadenceDays: 14, startDate: '2026-09-02T00:00:00.000Z', comparisonMode: 'rolling_14', hourlyCostUsd: null }),
      write: async () => undefined,
    });
    try {
      const res = await app.inject({ method: 'GET', url: `/api/team-config/export?workspace=${paymentsId}` });
      const raw = JSON.parse(res.json().json);
      expect(raw.reporting.sprint).toEqual({ cadence_days: 14, start_date: '2026-09-02' });
      expect(parsed(raw).reporting?.sprint?.start_date).toBe('2026-09-02');
    } finally {
      registerTeamConfigPlatformSettings(null);
    }
  });

  it('unlinking keeps the workspace and its settings', async () => {
    const s: TeamConfigResponse = (await app.inject({ method: 'DELETE', url: `/api/team-config?workspace=${paymentsId}` })).json();
    expect(s.config).toBeNull();
    expect((await wsRow(paymentsId)).name).toBe('Payments');
  });
});
