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
