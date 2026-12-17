// The repo Code tab's two routes on a THROWAWAY sqlite DB (the pr-files-head.test.ts pattern): the
// real route and query layer, with the git layer (repo-code/browse.ts) and the token stubbed.
// What this pins:
//
//   1. Another account's repo is a 404, and git is never touched for it.
//   2. The repo handed to the git layer carries the SYNCED default branch and head.
//   3. `preparing` is a 202; a bad path is a 400 before any lookup; a gone commit is a 409.
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const DB_PATH = `${process.env.LIMN_TEST_RUN_DIR ?? '/tmp'}/pierre-repo-code-route-test.sqlite`;
process.env.DATABASE_URL = DB_PATH;
process.env.DISABLE_SCHEDULER = 'true';

const codeTreeFor = vi.fn();
const codeFileFor = vi.fn();
vi.mock('../../repo-code/browse.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  codeTreeFor,
  codeFileFor,
}));
const getAccessToken = vi.fn(async () => 'tok');
vi.mock('../../auth/account.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getAccessToken,
}));

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: any;
let closeDb: (() => Promise<void>) | undefined;
let CommitNotCachedError: any;
let repoId = 0;
let foreignRepoId = 0;
const SHA = 'c'.repeat(40);

beforeAll(async () => {
  for (const s of ['', '-shm', '-wal']) rmSync(DB_PATH + s, { force: true });
  const { runMigrations } = await import('../../db/run-migrations.js');
  const client = await import('../../db/client.js');
  const { db, schema } = client;
  closeDb = client.closeDb;
  await runMigrations();
  await db.insert(schema.accounts).values({ id: 2, githubUserId: 'gh_2', githubLogin: 'neighbour' }).execute();
  const insertRepo = async (accountId: number): Promise<number> => {
    const [r] = await db
      .insert(schema.repos)
      .values({
        accountId,
        owner: 'acme',
        name: 'web',
        githubNodeId: `R_code_${accountId}`,
        defaultBranch: 'trunk-old',
        defaultBranchName: 'main',
        defaultBranchHeadSha: SHA,
      })
      .returning()
      .execute();
    return r!.id;
  };
  repoId = await insertRepo(1);
  foreignRepoId = await insertRepo(2);
  ({ CommitNotCachedError } = await import('../../repo-code/browse.js'));
  const { repoCodeRoutes } = await import('./repo-code.js');
  const { default: Fastify } = await import('fastify');
  app = Fastify({ logger: false });
  await app.register(repoCodeRoutes);
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
  await closeDb?.();
  for (const s of ['', '-shm', '-wal']) rmSync(DB_PATH + s, { force: true });
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/repos/:id/code/tree', () => {
  it('hands the git layer the synced branch and head, and returns its answer', async () => {
    const ready = { status: 'ready', repoId, branch: 'main', sha: SHA, files: ['a.ts'], total: 1, truncated: false, githubUrl: 'https://github.com/acme/web', source: 'cache', localPath: null };
    codeTreeFor.mockResolvedValueOnce(ready);
    const res = await app.inject({ method: 'GET', url: `/api/repos/${repoId}/code/tree` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(ready);
    expect(codeTreeFor.mock.calls[0]?.[0]).toEqual({ id: repoId, owner: 'acme', name: 'web', branch: 'main', storedSha: SHA });
  });

  it('answers 202 while the copy runs', async () => {
    codeTreeFor.mockResolvedValueOnce({ status: 'preparing', repoId });
    const res = await app.inject({ method: 'GET', url: `/api/repos/${repoId}/code/tree` });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ status: 'preparing', repoId });
  });

  it("404s another account's repo and never touches git", async () => {
    const res = await app.inject({ method: 'GET', url: `/api/repos/${foreignRepoId}/code/tree` });
    expect(res.statusCode).toBe(404);
    expect(codeTreeFor).not.toHaveBeenCalled();
  });
});

describe('GET /api/repos/:id/code/file', () => {
  const url = (id: number, path: string, sha = SHA): string =>
    `/api/repos/${id}/code/file?path=${encodeURIComponent(path)}&sha=${sha}`;

  it('returns the lines with no refusal', async () => {
    codeFileFor.mockResolvedValueOnce({ kind: 'text', lines: ['a', 'b'], bytes: 4 });
    const res = await app.inject({ method: 'GET', url: url(repoId, 'src/a.ts') });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ path: 'src/a.ts', sha: SHA, lines: ['a', 'b'], refused: null, bytes: 4 });
    expect(codeFileFor.mock.calls[0]?.slice(1, 3)).toEqual([SHA, 'src/a.ts']);
  });

  it('carries a refusal and its size', async () => {
    codeFileFor.mockResolvedValueOnce({ kind: 'too_large', bytes: 2_000_000 });
    const res = await app.inject({ method: 'GET', url: url(repoId, 'big.txt') });
    expect(res.json()).toEqual({ path: 'big.txt', sha: SHA, lines: null, refused: 'too_large', bytes: 2_000_000 });
  });

  it('refuses an unsafe path before any lookup', async () => {
    for (const bad of ['../etc/passwd', '/abs', 'a//b', 'a\\b']) {
      const res = await app.inject({ method: 'GET', url: url(repoId, bad) });
      expect(res.statusCode).toBe(400);
    }
    expect(codeFileFor).not.toHaveBeenCalled();
  });

  it('refuses a sha that is not a commit id', async () => {
    const res = await app.inject({ method: 'GET', url: url(repoId, 'a.ts', 'HEAD') });
    expect(res.statusCode).toBe(400);
    expect(codeFileFor).not.toHaveBeenCalled();
  });

  it('says 409 when the commit is no longer in the cache', async () => {
    codeFileFor.mockRejectedValueOnce(new CommitNotCachedError());
    const res = await app.inject({ method: 'GET', url: url(repoId, 'a.ts') });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('NotCached');
  });

  it('says 502 on any other failure, without detail', async () => {
    codeFileFor.mockRejectedValueOnce(new Error('fatal: https://x-access-token:gho_x@github.com'));
    const res = await app.inject({ method: 'GET', url: url(repoId, 'a.ts') });
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain('gho_x');
  });

  it("404s another account's repo and never touches git", async () => {
    const res = await app.inject({ method: 'GET', url: url(foreignRepoId, 'a.ts') });
    expect(res.statusCode).toBe(404);
    expect(codeFileFor).not.toHaveBeenCalled();
  });
});
