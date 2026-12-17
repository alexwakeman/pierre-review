// The repo Code tab's git layer on REAL git (repo-code/browse.ts). A local "GitHub" (a plain repo
// that allows filters and any-sha wants) is cloned BLOBLESS, the way ensureClone clones, and the
// reads run against that clone. What this pins:
//
//   1. Listing a commit's files downloads NO file body (`GIT_NO_LAZY_FETCH=1` and trees only).
//   2. A file read fetches exactly the missing body, once, through the caller's fetcher; a body
//      already present is read with no fetch.
//   3. Paths match EXACTLY: a folder, a glob-shaped name or a prefix is `missing`.
//   4. Binary (a NUL byte) and over-1 MB files are refused, with their size.
//   5. The background copy: `preparing` while it runs, then `ready` at the commit it returned; a
//      failure is reported once, then a fresh ask starts a new copy.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_FILE_CONTENT_BYTES } from '../github/pr-file-content.js';
import {
  codeTreeFor,
  listFilesAtCommit,
  readFileAtCommit,
  resetBrowseJobs,
  safeBranch,
  type BrowseRepo,
} from './browse.js';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.invalid',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.invalid',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
  }).trim();

const present = (dir: string, oid: string): boolean => {
  try {
    execFileSync('git', ['-C', dir, 'cat-file', '-e', oid], { env: { ...process.env, GIT_NO_LAZY_FETCH: '1' }, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

let root: string;
let origin: string;
let clone: string;
let sha: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'repo-code-'));
  origin = join(root, 'origin');
  mkdirSync(join(origin, 'src', 'lib'), { recursive: true });
  git(origin, 'init', '-q', '-b', 'main');
  git(origin, 'config', 'uploadpack.allowFilter', 'true');
  git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  writeFileSync(join(origin, 'README.md'), '# Hello\r\nsecond line\n');
  writeFileSync(join(origin, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(origin, 'src', 'lib', 'b.ts'), 'export const b = 2;\n');
  writeFileSync(join(origin, 'src', '[x].ts'), 'glob-shaped\n');
  writeFileSync(join(origin, 'logo.bin'), Buffer.from([0x89, 0x50, 0x00, 0x47]));
  writeFileSync(join(origin, 'big.txt'), 'x'.repeat(MAX_FILE_CONTENT_BYTES + 10));
  writeFileSync(join(origin, 'empty.txt'), '');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-q', '-m', 'one');
  sha = git(origin, 'rev-parse', 'HEAD');
  clone = join(root, 'clone');
  git(root, 'clone', '-q', '--filter=blob:none', '--no-checkout', `file://${origin}`, clone);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const oidOf = (path: string): string => git(origin, 'rev-parse', `${sha}:${path}`);
const fetchFromOrigin = vi.fn(async (oid: string) => {
  git(clone, '-c', 'fetch.negotiationAlgorithm=noop', 'fetch', '-q', '--no-tags', '--no-write-fetch-head', `file://${origin}`, oid);
});

beforeEach(() => {
  fetchFromOrigin.mockClear();
});

describe('listFilesAtCommit', () => {
  it('lists every file and downloads no body', async () => {
    const listed = await listFilesAtCommit(clone, sha);
    expect(listed.files.sort()).toEqual(
      ['README.md', 'big.txt', 'empty.txt', 'logo.bin', 'src/[x].ts', 'src/a.ts', 'src/lib/b.ts'].sort(),
    );
    expect(listed).toMatchObject({ total: 7, truncated: false });
    expect(present(clone, oidOf('src/a.ts'))).toBe(false);
  });

  it('cuts the list at the limit and says so', async () => {
    const listed = await listFilesAtCommit(clone, sha, 3);
    expect(listed.files).toHaveLength(3);
    expect(listed).toMatchObject({ total: 7, truncated: true });
  });
});

describe('readFileAtCommit', () => {
  it('fetches a missing body once, then reads it locally', async () => {
    const first = await readFileAtCommit(clone, sha, 'src/a.ts', fetchFromOrigin);
    expect(first).toEqual({ kind: 'text', lines: ['export const a = 1;'], bytes: 20 });
    expect(fetchFromOrigin).toHaveBeenCalledWith(oidOf('src/a.ts'));
    const again = await readFileAtCommit(clone, sha, 'src/a.ts', fetchFromOrigin);
    expect(again.kind).toBe('text');
    expect(fetchFromOrigin).toHaveBeenCalledTimes(1);
  });

  it('strips \\r and drops the phantom last line', async () => {
    const got = await readFileAtCommit(clone, sha, 'README.md', fetchFromOrigin);
    expect(got).toMatchObject({ kind: 'text', lines: ['# Hello', 'second line'] });
  });

  it('reads an empty file as no lines', async () => {
    expect(await readFileAtCommit(clone, sha, 'empty.txt', fetchFromOrigin)).toEqual({ kind: 'text', lines: [], bytes: 0 });
  });

  it('matches paths exactly: a folder, a prefix or an absent name is missing, with no fetch', async () => {
    for (const p of ['src', 'src/lib', 'src/a', 'nope.ts', 'src/*.ts']) {
      expect(await readFileAtCommit(clone, sha, p, fetchFromOrigin)).toEqual({ kind: 'missing' });
    }
    expect(fetchFromOrigin).not.toHaveBeenCalled();
  });

  it('reads a glob-shaped name literally', async () => {
    expect(await readFileAtCommit(clone, sha, 'src/[x].ts', fetchFromOrigin)).toMatchObject({ kind: 'text', lines: ['glob-shaped'] });
  });

  it('refuses binary and over-1 MB files with their size', async () => {
    expect(await readFileAtCommit(clone, sha, 'logo.bin', fetchFromOrigin)).toEqual({ kind: 'binary', bytes: 4 });
    expect(await readFileAtCommit(clone, sha, 'big.txt', fetchFromOrigin)).toEqual({
      kind: 'too_large',
      bytes: MAX_FILE_CONTENT_BYTES + 10,
    });
  });

  it('throws when the fetch brings nothing', async () => {
    await expect(readFileAtCommit(clone, sha, 'src/lib/b.ts', async () => {})).rejects.toThrow();
  });

  it('treats a non-commit id as missing', async () => {
    expect(await readFileAtCommit(clone, 'not-a-sha', 'src/a.ts', fetchFromOrigin)).toEqual({ kind: 'missing' });
  });
});

describe('codeTreeFor — the background copy', () => {
  const repo = (over: Partial<BrowseRepo> = {}): BrowseRepo => ({
    id: 9,
    owner: 'acme',
    name: 'web',
    branch: 'main',
    storedSha: null,
    ...over,
  });

  beforeEach(() => resetBrowseJobs());

  it('reads at once when the clone holds the synced head', async () => {
    const prepare = vi.fn();
    const res = await codeTreeFor(repo({ storedSha: sha }), async () => 'tok', {
      cloneDirOf: () => clone,
      prepare,
      now: Date.now,
      localSource: async () => null,
    });
    expect(res).toMatchObject({ status: 'ready', sha, total: 7, branch: 'main', githubUrl: 'https://github.com/acme/web' });
    expect(prepare).not.toHaveBeenCalled();
  });

  it('says preparing while a copy runs, then reads at the commit it returned', async () => {
    let finish!: (s: string) => void;
    const prepare = vi.fn(() => new Promise<string>((r) => (finish = r)));
    const deps = { cloneDirOf: () => clone, prepare, now: Date.now, localSource: async () => null };
    expect(await codeTreeFor(repo(), async () => 'tok', deps)).toEqual({ status: 'preparing', repoId: 9 });
    expect(await codeTreeFor(repo(), async () => 'tok', deps)).toEqual({ status: 'preparing', repoId: 9 });
    expect(prepare).toHaveBeenCalledTimes(1);
    finish(sha);
    await new Promise((r) => setTimeout(r, 0));
    expect(await codeTreeFor(repo(), async () => 'tok', deps)).toMatchObject({ status: 'ready', sha });
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('reports a failed copy once, without the token, then starts afresh', async () => {
    const prepare = vi.fn(async () => {
      throw new Error('fatal: could not read from https://x-access-token:gho_secret123@github.com/acme/web.git');
    });
    const deps = { cloneDirOf: () => clone, prepare, now: Date.now, localSource: async () => null };
    await codeTreeFor(repo(), async () => 'tok', deps);
    await new Promise((r) => setTimeout(r, 0));
    const failed = await codeTreeFor(repo(), async () => 'tok', deps);
    expect(failed.status).toBe('failed');
    expect(failed.status === 'failed' && failed.message).not.toContain('gho_secret123');
    expect(await codeTreeFor(repo(), async () => 'tok', deps)).toEqual({ status: 'preparing', repoId: 9 });
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  it('copies again once the synced head moves past the prepared one', async () => {
    const prepare = vi.fn(async () => sha);
    const deps = { cloneDirOf: () => join(root, 'no-clone'), prepare, now: Date.now, localSource: async () => null };
    await codeTreeFor(repo({ storedSha: 'a'.repeat(40) }), async () => 'tok', deps);
    await new Promise((r) => setTimeout(r, 0));
    await codeTreeFor(repo({ storedSha: 'b'.repeat(40) }), async () => 'tok', deps);
    expect(prepare).toHaveBeenCalledTimes(2);
  });
});

describe('safeBranch', () => {
  it('keeps ordinary names and refuses refspec tricks', () => {
    expect(safeBranch('main')).toBe('main');
    expect(safeBranch('release/2.x')).toBe('release/2.x');
    for (const bad of [null, '', '-x', 'a..b', 'a b', 'a:b', '/a', 'a/', 'x.lock', 'a//b']) expect(safeBranch(bad)).toBeNull();
  });
});
