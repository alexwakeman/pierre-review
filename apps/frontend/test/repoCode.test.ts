// The repo console's Code tab: which file opens first, the GitHub links it builds, and "Go to file".
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend
import { describe, expect, it } from 'vitest';
import { buildRepoFileIndex, githubCodeUrl, matchFiles, resolveRepoLink, rootReadme } from '../src/lib/repoCode.js';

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

describe('resolveRepoLink', () => {
  const index = buildRepoFileIndex([
    'README.md',
    'docs/setup.md',
    'docs/README',
    'docs/README.md',
    'docs/guides/deploy.md',
    'src/app.ts',
    'my file.md',
    'empty/x.ts',
  ]);
  // The path a link opens, as `file:<path>` or `folder:<path>`.
  const at = (from: string, href: string | undefined): string | null => {
    const t = resolveRepoLink(from, href, index);
    return t == null ? null : `${t.kind}:${t.path}`;
  };

  it('resolves against the file’s own folder, and from the root for a leading slash', () => {
    expect(at('README.md', './docs/setup.md')).toBe('file:docs/setup.md');
    expect(at('README.md', 'docs/setup.md')).toBe('file:docs/setup.md');
    expect(at('docs/setup.md', 'guides/deploy.md')).toBe('file:docs/guides/deploy.md');
    expect(at('docs/guides/deploy.md', '../../src/app.ts')).toBe('file:src/app.ts');
    expect(at('docs/guides/deploy.md', '/src/app.ts')).toBe('file:src/app.ts');
  });

  it('drops the anchor and query, and decodes escapes', () => {
    expect(at('README.md', 'docs/setup.md#install')).toBe('file:docs/setup.md');
    expect(at('README.md', 'docs/setup.md?plain=1')).toBe('file:docs/setup.md');
    expect(at('README.md', 'my%20file.md')).toBe('file:my file.md');
  });

  it('opens a folder’s README, Markdown first, else the folder itself', () => {
    expect(at('README.md', 'docs/')).toBe('file:docs/README.md');
    expect(at('README.md', './docs')).toBe('file:docs/README.md');
    expect(at('docs/setup.md', '..')).toBe('file:README.md');
    expect(at('README.md', 'empty/')).toBe('folder:empty');
    expect(at('docs/setup.md', 'guides')).toBe('folder:docs/guides');
  });

  it('leaves web links, anchors, escapes above the root and unknown paths alone', () => {
    for (const href of ['https://example.com/a.md', 'mailto:a@b.c', '//cdn.example.com/x', '#install', '', undefined]) {
      expect(at('README.md', href)).toBeNull();
    }
    expect(at('README.md', '../outside.md')).toBeNull();
    expect(at('README.md', 'docs/missing.md')).toBeNull();
    expect(at('README.md', '%E0%A4%A')).toBeNull();
  });
});
