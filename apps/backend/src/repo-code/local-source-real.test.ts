// The Code tab reading THE READER'S OWN CLONE, on real git (repo-code/local-source.ts + browse.ts).
// What this pins:
//
//   1. A complete clone that holds the synced head answers the listing and every file, with
//      `source: 'local'` and its folder, and never asks the cache (no copy, no token).
//   2. What is shown is the COMMIT, never the working tree: an uncommitted edit, a staged file and an
//      untracked file are not shown.
//   3. A clone behind the synced head, a shallow clone and a partial (blobless) clone are not used:
//      the cache answers.
//   4. ⚠ The reader's clone is NEVER WRITTEN and its hooks and fsmonitor NEVER RUN (every path's mtime
//      and size, `git status`, a mark file the hooks and fsmonitor would write).
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkLocalSource } from '../sandbox/workspace/store.js';
import { codeFileFor, codeTreeFor, resetBrowseJobs, type BrowseRepo } from './browse.js';
import { localSourceFor, resetLocalSources, type LocalSourceRepo } from './local-source.js';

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

/** Every path under `dir` with its mtime and size (the proof nothing was written). */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      const st = lstatSync(p);
      out.push(`${p} ${st.mtimeMs} ${st.size}`);
      if (st.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out.sort();
}

let root: string;
let reader: string;
let mark: string;
let sha: string;
let before: string[];
let statusBefore: string;

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'repo-code-local-')));
  reader = join(root, 'code', 'web');
  mark = join(root, 'ran');
  mkdirSync(join(reader, 'src'), { recursive: true });
  git(root, 'init', '-q', '-b', 'main', reader);
  git(reader, 'config', 'uploadpack.allowFilter', 'true');
  writeFileSync(join(reader, 'README.md'), '# Web\n');
  writeFileSync(join(reader, 'src', 'a.ts'), 'export const a = 1;\n');
  git(reader, 'add', '-A');
  git(reader, 'commit', '-q', '-m', 'one');
  sha = git(reader, 'rev-parse', 'HEAD');
  // Work in progress the tab must not show.
  writeFileSync(join(reader, 'src', 'a.ts'), 'export const a = 2; // uncommitted\n');
  writeFileSync(join(reader, 'staged.ts'), 'staged\n');
  git(reader, 'add', 'staged.ts');
  writeFileSync(join(reader, 'untracked.ts'), 'untracked\n');
  // Hooks and an fsmonitor that leave a mark if anything runs them.
  for (const hook of ['post-checkout', 'post-index-change', 'reference-transaction', 'pre-auto-gc']) {
    writeFileSync(join(reader, '.git', 'hooks', hook), `#!/bin/sh\necho ${hook} >> ${mark}\n`);
    chmodSync(join(reader, '.git', 'hooks', hook), 0o755);
  }
  writeFileSync(join(root, 'fsmonitor.sh'), `#!/bin/sh\necho fsmonitor >> ${mark}\n`);
  chmodSync(join(root, 'fsmonitor.sh'), 0o755);
  git(reader, 'config', 'core.fsmonitor', join(root, 'fsmonitor.sh'));
  // The test's own `git status` runs no hook and writes no index (it would fire post-index-change).
  statusBefore = git(reader, '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', 'status', '--porcelain=v2', '--branch');
  before = snapshot(reader);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  resetBrowseJobs();
  resetLocalSources();
});

const repo = (over: Partial<BrowseRepo> = {}): BrowseRepo => ({ id: 7, owner: 'acme', name: 'web', branch: 'main', storedSha: sha, ...over });
const found = (dirs: string[]) => ({ discover: () => dirs, check: checkLocalSource, now: Date.now });

describe('the reader’s clone as the source', () => {
  it('lists the commit’s files from the clone, says so, and never asks the cache', async () => {
    const prepare = vi.fn();
    const cloneDirOf = vi.fn(() => join(root, 'no-cache'));
    const res = await codeTreeFor(repo(), async () => 'tok', {
      cloneDirOf,
      prepare,
      now: Date.now,
      localSource: (r, s) => localSourceFor(r, s, found([reader])),
    });
    expect(res).toMatchObject({ status: 'ready', sha, source: 'local', localPath: reader, total: 2 });
    expect(res.status === 'ready' && res.files.sort()).toEqual(['README.md', 'src/a.ts']);
    expect(prepare).not.toHaveBeenCalled();
    expect(cloneDirOf).not.toHaveBeenCalled();
  });

  it('reads the committed file, never the working tree’s edit, with no token', async () => {
    const token = vi.fn(async () => 'tok');
    const deps = { cloneDirOf: () => join(root, 'no-cache'), localSource: (r: LocalSourceRepo, s: string) => localSourceFor(r, s, found([reader])) };
    expect(await codeFileFor(repo(), sha, 'src/a.ts', token, deps)).toEqual({ kind: 'text', lines: ['export const a = 1;'], bytes: 20 });
    expect(await codeFileFor(repo(), sha, 'untracked.ts', token, deps)).toEqual({ kind: 'missing' });
    expect(await codeFileFor(repo(), sha, 'staged.ts', token, deps)).toEqual({ kind: 'missing' });
    expect(token).not.toHaveBeenCalled();
  });

  it('skips a clone behind the synced head, a shallow clone and a partial clone', async () => {
    const behind = join(root, 'behind');
    git(root, 'init', '-q', '-b', 'main', behind);
    writeFileSync(join(behind, 'x'), 'x\n');
    git(behind, 'add', '-A');
    git(behind, 'commit', '-q', '-m', 'other');
    const shallow = join(root, 'shallow');
    git(root, 'clone', '-q', '--depth', '1', `file://${reader}`, shallow);
    const partial = join(root, 'partial');
    git(root, 'clone', '-q', '--filter=blob:none', '--no-checkout', `file://${reader}`, partial);
    expect(await localSourceFor(repo(), sha, found([behind, shallow, partial, join(root, 'missing')]))).toBeNull();
    // The first usable one wins.
    expect(await localSourceFor({ id: 8, owner: 'acme', name: 'web' }, sha, found([shallow, reader]))).toEqual({
      path: reader,
      gitDir: join(reader, '.git'),
    });
  });

  it('falls back to the cache when no clone has the commit', async () => {
    const prepare = vi.fn(() => new Promise<string>(() => {}));
    const res = await codeTreeFor(repo({ storedSha: 'b'.repeat(40) }), async () => 'tok', {
      cloneDirOf: () => join(root, 'no-cache'),
      prepare,
      now: Date.now,
      localSource: (r, s) => localSourceFor(r, s, found([reader])),
    });
    expect(res).toEqual({ status: 'preparing', repoId: 7 });
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('never wrote the reader’s clone, nor ran its hooks or fsmonitor', () => {
    expect(snapshot(reader)).toEqual(before);
    expect(git(reader, '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', 'status', '--porcelain=v2', '--branch')).toBe(statusBefore);
    expect(existsSync(mark) ? readFileSync(mark, 'utf8') : '').toBe('');
  });
});
