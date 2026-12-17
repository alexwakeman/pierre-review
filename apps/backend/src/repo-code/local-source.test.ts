// How long the Code tab trusts what it found about the reader's clones (repo-code/local-source.ts).
// Discovery reads the disk synchronously, so it runs once per FOUND_TTL_MS per repository; a verdict
// for one commit is reused for CHECK_TTL_MS. Real git: local-source-real.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK_TTL_MS, FOUND_TTL_MS, localSourceFor, resetLocalSources } from './local-source.js';

const SHA = 'a'.repeat(40);
const REPO = { id: 1, owner: 'acme', name: 'web' };

beforeEach(() => resetLocalSources());

function deps(dirs: string[], ok: Set<string>) {
  let t = 0;
  return {
    discover: vi.fn(() => dirs),
    check: vi.fn(async (path: string) => (ok.has(path) ? { ok: true as const, gitDir: `${path}/.git` } : { ok: false as const, reason: 'no' })),
    now: () => t,
    tick: (ms: number) => (t += ms),
  };
}

describe('localSourceFor', () => {
  it('returns the first clone that passes the check', async () => {
    const d = deps(['/a', '/b'], new Set(['/b']));
    expect(await localSourceFor(REPO, SHA, d)).toEqual({ path: '/b', gitDir: '/b/.git' });
  });

  it('reuses a verdict, then checks again after CHECK_TTL_MS', async () => {
    const d = deps(['/a'], new Set(['/a']));
    await localSourceFor(REPO, SHA, d);
    await localSourceFor(REPO, SHA, d);
    expect(d.check).toHaveBeenCalledTimes(1);
    d.tick(CHECK_TTL_MS);
    await localSourceFor(REPO, SHA, d);
    expect(d.check).toHaveBeenCalledTimes(2);
    expect(d.discover).toHaveBeenCalledTimes(1);
  });

  it('discovers again after FOUND_TTL_MS, and on no clone answers null', async () => {
    const d = deps([], new Set());
    expect(await localSourceFor(REPO, SHA, d)).toBeNull();
    d.tick(FOUND_TTL_MS);
    expect(await localSourceFor(REPO, SHA, d)).toBeNull();
    expect(d.discover).toHaveBeenCalledTimes(2);
  });

  it('treats a throwing discovery or check as no clone', async () => {
    const d = deps(['/a'], new Set());
    d.discover.mockImplementationOnce(() => {
      throw new Error('no projects folder');
    });
    expect(await localSourceFor(REPO, SHA, d)).toBeNull();
    resetLocalSources();
    d.check.mockRejectedValueOnce(new Error('spawn failed'));
    expect(await localSourceFor(REPO, SHA, d)).toBeNull();
  });
});
