// The repo console's Code tab: its pure helpers (components/Activity/RepoCodeView.tsx).

/** The root README, when the branch has one. Pure. */
export function rootReadme(files: readonly string[]): string | null {
  const candidates = files.filter((f) => !f.includes('/') && /^readme(\.(md|markdown|txt|rst))?$/i.test(f));
  return candidates.sort((a, b) => (a.toLowerCase().endsWith('.md') ? -1 : 0) - (b.toLowerCase().endsWith('.md') ? -1 : 0))[0] ?? null;
}

/** A GitHub link to one file (or the whole tree) at a commit. Pure. */
export function githubCodeUrl(githubUrl: string, sha: string, path: string | null): string {
  if (path == null) return `${githubUrl}/tree/${sha}`;
  return `${githubUrl}/blob/${sha}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** "Go to file" shows at most this many matches. */
export const GO_TO_FILE_MAX = 100;

/**
 * "Go to file": the paths that contain EVERY word of `query` (case ignored), best first, at most
 * `max`, and how many matched in all. Best first: the file's own name is the query, then starts
 * with its last word, then contains it, then only a folder matches; shorter paths first within
 * each. An empty query matches nothing. Pure.
 */
export function matchFiles(
  files: readonly string[],
  query: string,
  max: number = GO_TO_FILE_MAX,
): { matches: string[]; total: number } {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w !== '');
  if (words.length === 0) return { matches: [], total: 0 };
  const last = words[words.length - 1]!;
  const whole = words.join(' ');
  const hits: Array<{ path: string; rank: number }> = [];
  for (const path of files) {
    const lower = path.toLowerCase();
    if (!words.every((w) => lower.includes(w))) continue;
    const name = lower.slice(lower.lastIndexOf('/') + 1);
    const rank = name === whole ? 0 : name.startsWith(last) ? 1 : name.includes(last) ? 2 : 3;
    hits.push({ path, rank });
  }
  hits.sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { matches: hits.slice(0, max).map((h) => h.path), total: hits.length };
}

/** What a Markdown link can open: every path on the branch, every folder, and each folder's README. */
export interface RepoFileIndex {
  files: ReadonlySet<string>;
  /** Every folder that holds a file (at any depth), without the root. */
  dirs: ReadonlySet<string>;
  /** Folder ('' = the root) → its README (Markdown first), for a link that names a folder. */
  readmeOf: ReadonlyMap<string, string>;
}

const README = /^readme(\.(md|markdown|mdx|txt|rst))?$/i;

/** Build the index once per listing. Pure. */
export function buildRepoFileIndex(files: readonly string[]): RepoFileIndex {
  const readmeOf = new Map<string, string>();
  const dirs = new Set<string>();
  for (const f of files) {
    for (let i = f.indexOf('/'); i >= 0; i = f.indexOf('/', i + 1)) dirs.add(f.slice(0, i));
    const slash = f.lastIndexOf('/');
    if (!README.test(f.slice(slash + 1))) continue;
    const dir = slash < 0 ? '' : f.slice(0, slash);
    const had = readmeOf.get(dir);
    const md = (p: string): boolean => /\.(md|markdown|mdx)$/i.test(p);
    if (had == null || (md(f) && !md(had))) readmeOf.set(dir, f);
  }
  return { files: new Set(files), dirs, readmeOf };
}

/** What a Markdown link opens on the Code tab: a file, or a folder in the file list. */
export type RepoLinkTarget = { kind: 'file'; path: string } | { kind: 'folder'; path: string };

/**
 * What a link in the Markdown file `fromPath` opens on the Code tab, or null (then it prints as
 * text, or is an ordinary web link). Resolved like GitHub does: against the file's own folder, or
 * the repository root for a leading `/`; `?query` and `#anchor` dropped; `%20`-style escapes
 * decoded. A path that leaves the repository, or names nothing on the branch, is null. A folder
 * opens its README when it has one, else the folder itself in the file list. A web address
 * (`https:`, `mailto:`, `//host`) is null. Pure.
 */
export function resolveRepoLink(
  fromPath: string,
  href: string | null | undefined,
  index: RepoFileIndex,
): RepoLinkTarget | null {
  if (href == null) return null;
  const raw = href.trim();
  if (raw === '' || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return null;
  const bare = raw.replace(/[?#].*$/s, '');
  if (bare === '') return null; // `#install`: a place in this file, not another file
  let decoded: string;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    return null;
  }
  const base = decoded.startsWith('/') ? [] : fromPath.split('/').slice(0, -1);
  const parts = [...base];
  for (const seg of decoded.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null; // above the repository
      parts.pop();
    } else parts.push(seg);
  }
  const path = parts.join('/');
  if (path !== '' && index.files.has(path)) return { kind: 'file', path };
  const readme = index.readmeOf.get(path);
  if (readme != null) return { kind: 'file', path: readme };
  if (index.dirs.has(path)) return { kind: 'folder', path };
  return null;
}
