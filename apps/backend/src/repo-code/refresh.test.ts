// The Code tab's background update (repo-code/refresh.ts): which repositories it touches, one at a
// time, the newest head per repository, never fatal. The git work itself is `prepareDefaultBranch`,
// pinned on real git by browse-real.test.ts; here it is a fake.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowseRepo } from './browse.js';
import { noteDefaultBranchHeadForCode, resetRefreshQueue, whenRefreshIdle, type RefreshDeps } from './refresh.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'code-refresh-'));
  // Copies exist for acme/web and acme/api; none for acme/none.
  for (const r of ['acme__web', 'acme__api']) mkdirSync(join(root, r, '.git'), { recursive: true });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));
beforeEach(() => resetRefreshQueue());

function deps(over: Partial<RefreshDeps> = {}) {
  const warn = vi.fn();
  const info = vi.fn();
  const d = {
    cloneDirOf: (owner: string, name: string) => join(root, `${owner}__${name}`),
    hasCommit: vi.fn(async () => false),
    token: vi.fn(async () => 'tok'),
    prepare: vi.fn(async (repo: BrowseRepo) => repo.storedSha!),
    log: { info, warn },
    ...over,
  };
  return { ...d, warn, prepareMock: vi.mocked(d.prepare) };
}
const input = (name: string, headSha: string) => ({ accountId: 1, repoId: 7, owner: 'acme', name, branch: 'main', headSha });

describe('noteDefaultBranchHeadForCode', () => {
  it('fetches the new head into an existing copy, with the reader’s token', async () => {
    const d = deps();
    noteDefaultBranchHeadForCode(input('web', A), d);
    await whenRefreshIdle();
    expect(d.prepare).toHaveBeenCalledTimes(1);
    expect(d.prepareMock.mock.calls[0]).toEqual([{ id: 7, owner: 'acme', name: 'web', branch: 'main', storedSha: A }, 'tok']);
    expect(d.token).toHaveBeenCalledWith(1);
  });

  it('never makes a first copy, and skips a head the copy already has', async () => {
    const d = deps({ hasCommit: vi.fn(async (_dir: string, sha: string) => sha === B) });
    noteDefaultBranchHeadForCode(input('none', A), d);
    noteDefaultBranchHeadForCode(input('web', B), d);
    await whenRefreshIdle();
    expect(d.prepare).not.toHaveBeenCalled();
    expect(d.token).not.toHaveBeenCalled();
  });

  it('ignores a head that is not a commit id', async () => {
    const d = deps();
    noteDefaultBranchHeadForCode(input('web', 'main'), d);
    await whenRefreshIdle();
    expect(d.prepare).not.toHaveBeenCalled();
  });

  it('runs one at a time, and a newer head replaces a queued one', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let running = 0;
    let most = 0;
    const d = deps({
      prepare: vi.fn(async (repo: BrowseRepo) => {
        running += 1;
        most = Math.max(most, running);
        if (repo.name === 'web') await gate;
        running -= 1;
        return repo.storedSha!;
      }),
    });
    noteDefaultBranchHeadForCode(input('web', A), d);
    noteDefaultBranchHeadForCode(input('api', B), d);
    noteDefaultBranchHeadForCode(input('api', C), d);
    release();
    await whenRefreshIdle();
    expect(d.prepareMock.mock.calls.map(([r]) => `${r.name}@${r.storedSha![0]}`)).toEqual(['web@a', 'api@c']);
    expect(most).toBe(1);
  });

  it('logs a failure without the token and goes on to the next repository', async () => {
    const d = deps({
      prepare: vi.fn(async (repo: BrowseRepo) => {
        if (repo.name === 'web') {
          throw Object.assign(new Error('git failed'), {
            stderr: 'fatal: could not read from https://x-access-token:gho_secret@github.com/acme/web.git\n',
          });
        }
        return repo.storedSha!;
      }),
    });
    noteDefaultBranchHeadForCode(input('web', A), d);
    noteDefaultBranchHeadForCode(input('api', B), d);
    await whenRefreshIdle();
    expect(d.warn).toHaveBeenCalledTimes(1);
    expect(String(d.warn.mock.calls[0]?.[0])).toContain('acme/web');
    expect(String(d.warn.mock.calls[0]?.[0])).not.toContain('gho_secret');
    expect(d.prepare).toHaveBeenCalledTimes(2);
  });
});
