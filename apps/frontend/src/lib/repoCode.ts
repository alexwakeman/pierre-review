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
