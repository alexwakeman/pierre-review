// The repo console's Code tab: which file opens first, the GitHub links it builds, and "Go to file".
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend
import { describe, expect, it } from 'vitest';
import { githubCodeUrl, matchFiles, rootReadme } from '../src/lib/repoCode.js';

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

describe('matchFiles', () => {
  const files = ['src/app.ts', 'src/lib/app-shell.tsx', 'test/app.test.ts', 'apps/web/index.ts', 'README.md', 'docs/Application.md'];

  it('matches nothing for an empty query', () => {
    expect(matchFiles(files, '   ')).toEqual({ matches: [], total: 0 });
  });

  it('ranks the exact name, then a name that starts with it, then contains it, then a folder match', () => {
    expect(matchFiles(files, 'app.ts').matches).toEqual(['src/app.ts']);
    expect(matchFiles(files, 'APP').matches).toEqual(['src/app.ts', 'test/app.test.ts', 'docs/Application.md', 'src/lib/app-shell.tsx', 'apps/web/index.ts']);
  });

  it('needs every word, in any order, and ranks on the last one', () => {
    expect(matchFiles(files, 'src app').matches).toEqual(['src/app.ts', 'src/lib/app-shell.tsx']);
    expect(matchFiles(files, 'shell lib').matches).toEqual(['src/lib/app-shell.tsx']);
  });

  it('cuts at max and says how many matched', () => {
    expect(matchFiles(files, 'a', 2)).toEqual({ matches: ['src/app.ts', 'test/app.test.ts'], total: 6 });
  });
});
