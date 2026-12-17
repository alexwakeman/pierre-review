// The repo console's Code tab: which file opens first, and the GitHub links it builds.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend
import { describe, expect, it } from 'vitest';
import { githubCodeUrl, rootReadme } from '../src/lib/repoCode.js';

describe('rootReadme', () => {
  it('picks the root README, Markdown first', () => {
    expect(rootReadme(['src/a.ts', 'README', 'README.md'])).toBe('README.md');
    expect(rootReadme(['readme.rst', 'x.ts'])).toBe('readme.rst');
  });

  it('ignores a README below the root, and says null when there is none', () => {
    expect(rootReadme(['docs/README.md', 'a.ts'])).toBeNull();
    expect(rootReadme([])).toBeNull();
  });
});

describe('githubCodeUrl', () => {
  const base = 'https://github.com/acme/web';
  const sha = 'a'.repeat(40);
  it('links the tree at the commit', () => {
    expect(githubCodeUrl(base, sha, null)).toBe(`${base}/tree/${sha}`);
  });
  it('encodes each path segment, keeping the slashes', () => {
    expect(githubCodeUrl(base, sha, 'src/a b/#x.ts')).toBe(`${base}/blob/${sha}/src/a%20b/%23x.ts`);
  });
});
