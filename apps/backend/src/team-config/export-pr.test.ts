// "RAISE A PULL REQUEST" FOR THE EXPORTED TEAM CONFIG (team-config/export-pr.ts; docs/TEAM-CONFIG.md § Export).
// Throwaway sqlite; GitHub is a small in-memory fake (repo info, contents, refs, pull requests); no sync runs.
//
// What this pins:
//   1. The export names the workspace's repositories (External marked) and the file's hash.
//   2. The press opens ONE pull request, off the default branch, adding `.ensemble/workspace.json` with the
//      exact file the reader saw, as the READER (origin 'reader'); an existing file is updated with its blob sha.
//   3. A second press for the same file returns the open pull request instead of opening another.
//   4. Refusals: a repository outside the workspace (404), settings changed since the view (409 Changed), the
//      same file already on the default branch (409 Unchanged), no push access (403), and nothing is written.
import { rmSync } from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_CONFIG_REPO_PATH, type TeamConfigExportPrResponse, type TeamConfigExportResponse } from '@pierre-review/shared';

const DB_PATH = vi.hoisted(() => {
  const path = `${process.env.LIMN_TEST_RUN_DIR ?? '/tmp'}/pierre-team-config-export-pr.sqlite`;
  process.env.DATABASE_URL = path;
  process.env.DISABLE_SCHEDULER = 'true';
  return path;
});

// The fake GitHub: per `owner/name`, push access, the default branch's head, files on the default branch,
// branches made, and the pull requests opened (with the origin each write was made under).
const gh = vi.hoisted(() => ({
  push: new Map<string, boolean>(),
  files: new Map<string, { sha: string; text: string }>(),
  branches: new Set<string>(),
  prs: [] as Array<{ repo: string; number: number; head: string; base: string; title: string; body: string; open: boolean; origin: unknown }>,
  puts: [] as Array<{ repo: string; branch: string; text: string; sha?: string; origin: unknown }>,
}));

vi.mock('../github/client.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../github/client.js')>();
  const notFound = () => Object.assign(new Error('404'), { status: 404 });
  return {
    ...real,
    ghRestGetFor: async (_t: string, path: string) => {
      const url = new URL(`https://api.github.com${path}`);
      const m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(url.pathname);
      if (m == null) throw notFound();
      const repo = `${decodeURIComponent(m[1]!)}/${decodeURIComponent(m[2]!)}`;
      const rest = m[3] ?? '';
      if (!gh.push.has(repo)) throw notFound();
      if (rest === '') return { default_branch: 'main', permissions: { push: gh.push.get(repo) } };
      if (rest === '/git/ref/heads/main') return { object: { sha: 'c0ffee' } };
      if (rest === `/contents/${TEAM_CONFIG_REPO_PATH}`) {
        const f = gh.files.get(repo);
        if (f == null) throw notFound();
        return { sha: f.sha, content: Buffer.from(f.text).toString('base64'), encoding: 'base64' };
      }
      if (rest === '/pulls') {
        const head = url.searchParams.get('head')!;
        return gh.prs.filter((p) => p.repo === repo && p.open && `${repo.split('/')[0]}:${p.head}` === head).map((p) => ({ number: p.number, html_url: `https://github.com/${repo}/pull/${p.number}` }));
      }
      throw notFound();
    },
  };
});
vi.mock('../github/mutations.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../github/mutations.js')>()),
  createGitBranchRef: async (_t: string, owner: string, name: string, branch: string, _sha: string) => {
    const key = `${owner}/${name}:${branch}`;
    if (gh.branches.has(key)) throw Object.assign(new Error('Reference already exists'), { status: 422 });
    gh.branches.add(key);
  },
  putRepoFile: async (_t: string, a: { owner: string; name: string; branch: string; text: string; sha?: string }, origin: unknown) => {
    gh.puts.push({ repo: `${a.owner}/${a.name}`, branch: a.branch, text: a.text, ...(a.sha != null ? { sha: a.sha } : {}), origin });
    return 'abc123';
  },
  createPullRequest: async (_t: string, a: { owner: string; name: string; head: string; base: string; title: string; body: string }, origin: unknown) => {
    const number = gh.prs.length + 1;
    gh.prs.push({ repo: `${a.owner}/${a.name}`, number, head: a.head, base: a.base, title: a.title, body: a.body, open: true, origin });
    return { number, url: `https://github.com/${a.owner}/${a.name}/pull/${number}`, nodeId: null };
  },
}));
vi.mock('../auth/account.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth/account.js')>()),
  getAccessToken: async () => 'gho_test',
}));
vi.mock('../sync/sync-manager.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/sync-manager.js')>()),
  enqueueSyncForRepo: async () => true,
}));

describe('raising a pull request with the exported team config', () => {
  let app: FastifyInstance;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let db: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let schema: any;
  let closeDb: (() => Promise<void>) | undefined;
  let ws = 0;
  let otherWs = 0;
  let web = 0;
  let shared = 0;
  let elsewhere = 0;

  beforeAll(async () => {
    const { runMigrations } = await import('../db/run-migrations.js');
    const client = await import('../db/client.js');
    db = client.db;
    schema = client.schema;
    closeDb = client.closeDb;
    await runMigrations();
    await db.insert(schema.accounts).values({ id: 1, githubUserId: 'U_me', githubLogin: 'me', isLocal: true }).onConflictDoNothing().execute();
    ws = (await db.insert(schema.workspaces).values({ accountId: 1, name: 'Payments' }).returning().execute())[0].id;
    otherWs = (await db.insert(schema.workspaces).values({ accountId: 1, name: 'Other' }).returning().execute())[0].id;
    const repo = async (name: string, home: number) => {
      const [r] = await db.insert(schema.repos).values({ accountId: 1, owner: 'acme', name, githubNodeId: `R_${name}` }).returning().execute();
      await db.insert(schema.workspaceRepos).values({ accountId: 1, workspaceId: home, repoId: r.id }).execute();
      return r.id as number;
    };
    web = await repo('web', ws);
    elsewhere = await repo('billing', otherWs);
    shared = await repo('shared-ui', otherWs);
    // External here; its home is the other workspace.
    await db.insert(schema.workspaceExternalRepos).values({ accountId: 1, workspaceId: ws, repoId: shared }).execute();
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

  beforeEach(() => {
    gh.push = new Map([
      ['acme/web', true],
      ['acme/shared-ui', true],
      ['acme/billing', true],
    ]);
    gh.files.clear();
    gh.branches.clear();
    gh.prs.length = 0;
    gh.puts.length = 0;
  });

  const exported = async (): Promise<TeamConfigExportResponse> => (await app.inject({ method: 'GET', url: `/api/team-config/export?workspace=${ws}` })).json();
  const press = (repoId: number, fileHash: string) =>
    app.inject({ method: 'POST', url: `/api/team-config/export/pr?workspace=${ws}`, payload: { repoId, fileHash } });

  it('the export lists the workspace’s repositories, External marked, and the file’s hash', async () => {
    const e = await exported();
    expect(e.repos).toEqual([
      { repoId: shared, repo: 'acme/shared-ui', external: true },
      { repoId: web, repo: 'acme/web', external: false },
    ]);
    expect(e.fileHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(e.json).workspace.name).toBe('Payments');
  });

  it('opens one pull request off the default branch with the exact file, as the reader', async () => {
    const e = await exported();
    const res = await press(web, e.fileHash);
    expect(res.statusCode).toBe(200);
    const out = res.json<TeamConfigExportPrResponse>();
    expect(out).toMatchObject({ repo: 'acme/web', number: 1, existing: false, branch: `ensemble/workspace-config-${e.fileHash.slice(0, 8)}` });
    expect(out.linkAfterMerge).toBe(`https://github.com/acme/web/blob/main/${TEAM_CONFIG_REPO_PATH}`);
    expect(gh.puts).toEqual([{ repo: 'acme/web', branch: out.branch, text: e.json, origin: 'reader' }]);
    expect(gh.prs[0]).toMatchObject({ base: 'main', head: out.branch, title: 'Add the Ensemble team config for Payments', origin: 'reader' });
    expect(gh.prs[0]!.body).toContain(out.linkAfterMerge);
  });

  it('a second press for the same file returns the open pull request', async () => {
    const e = await exported();
    await press(web, e.fileHash);
    const again = (await press(web, e.fileHash)).json<TeamConfigExportPrResponse>();
    expect(again).toMatchObject({ number: 1, existing: true });
    expect(gh.prs).toHaveLength(1);
    expect(gh.puts).toHaveLength(1);
  });

  it('a branch left by a closed pull request is not reused: a fresh branch', async () => {
    const e = await exported();
    await press(web, e.fileHash);
    gh.prs[0]!.open = false;
    const again = (await press(web, e.fileHash)).json<TeamConfigExportPrResponse>();
    expect(again.existing).toBe(false);
    expect(again.branch).not.toBe(gh.prs[0]!.head);
    expect(gh.prs).toHaveLength(2);
  });

  it('updates an existing file with its blob sha, into an External repository too', async () => {
    gh.files.set('acme/shared-ui', { sha: 'blob1', text: '{ "version": 2 }\n' });
    const e = await exported();
    const res = await press(shared, e.fileHash);
    expect(res.statusCode).toBe(200);
    expect(gh.puts[0]).toMatchObject({ repo: 'acme/shared-ui', sha: 'blob1' });
    expect(gh.prs[0]!.title).toBe('Update the Ensemble team config for Payments');
  });

  it('refuses, writing nothing: outside the workspace, changed settings, the same file already there, no push access', async () => {
    const e = await exported();
    const outside = await press(elsewhere, e.fileHash);
    expect(outside.statusCode).toBe(404);

    const stale = await press(web, 'f'.repeat(64));
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toBe('Changed');

    gh.files.set('acme/web', { sha: 'blob2', text: e.json });
    const same = await press(web, e.fileHash);
    expect(same.statusCode).toBe(409);
    expect(same.json().error).toBe('Unchanged');

    gh.files.clear();
    gh.push.set('acme/web', false);
    const noPush = await press(web, e.fileHash);
    expect(noPush.statusCode).toBe(403);
    expect(noPush.json().error).toBe('NoWriteAccess');

    expect(gh.branches.size).toBe(0);
    expect(gh.puts).toHaveLength(0);
    expect(gh.prs).toHaveLength(0);
  });
});
