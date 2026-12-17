// THE READER'S OWN CLONE as a source for the Code tab (docs/BACKEND.md § The repo Code tab).
//
// When the reader has a COMPLETE clone (not shallow, not partial) that holds the synced default-branch
// head, the listing and every file come from its object store: no copy, no download, no token. Else
// Ensemble's clone cache answers, as before (browse.ts).
//
// ⚠ THE READER'S CLONE IS READ, NEVER WRITTEN. Only object reads (`ls-tree`, `cat-file`) run against
// its git dir, under the sandbox's hardened source environment (`sourceGitEnv` + `SOURCE_GIT_CONFIG`:
// no global/system config, no hooks, no fsmonitor, no lazy fetch, no optional locks, no replace
// objects). Its working tree, index and refs are never touched, so uncommitted work is never shown.
//
// FINDING IT: the same discovery as the workspace session (sandbox/workspace/discover.ts), through the
// reader's Claude Code projects (`~/.claude/projects`). A clone Claude Code has never opened is not
// found; the cache answers then. Discovery reads the disk synchronously (bounded), so its answer is
// kept for `FOUND_TTL_MS` per repository.
import { homedir } from 'node:os';
import { discoverReaderClones } from '../sandbox/workspace/discover.js';
import { defaultClaudePlaces } from '../sandbox/workspace/memories.js';
import { checkLocalSource } from '../sandbox/workspace/store.js';

/** How long a repository's discovered clone folders are reused. */
export const FOUND_TTL_MS = 5 * 60_000;
/** How long a (repository, commit) verdict is reused: a `git pull` shows up within this. */
export const CHECK_TTL_MS = 60_000;

export interface LocalSource {
  /** The clone's folder, shown to the reader. */
  path: string;
  /** Its absolute git dir (a linked worktree's own, whose objects are the main clone's). */
  gitDir: string;
}

export interface LocalSourceRepo {
  id: number;
  owner: string;
  name: string;
}

/** Seams for tests; production passes nothing. */
export interface LocalSourceDeps {
  discover: (repo: LocalSourceRepo) => string[];
  check: typeof checkLocalSource;
  now: () => number;
}

function discoverDefault(repo: LocalSourceRepo): string[] {
  const found = discoverReaderClones([{ repoId: repo.id, owner: repo.owner, name: repo.name }], defaultClaudePlaces(), homedir());
  return found.clones.map((c) => c.dir);
}

const defaultDeps: LocalSourceDeps = { discover: discoverDefault, check: checkLocalSource, now: Date.now };

const found = new Map<number, { at: number; dirs: string[] }>();
const checked = new Map<string, { at: number; source: LocalSource | null }>();

/** Tests only. */
export function resetLocalSources(): void {
  found.clear();
  checked.clear();
}

/**
 * The reader's clone that can show `sha`, or null. Never throws: any failure (no Claude projects, no
 * clone, a shallow or partial one, a clone behind the synced head) is null, and the cache answers.
 */
export async function localSourceFor(
  repo: LocalSourceRepo,
  sha: string,
  deps: LocalSourceDeps = defaultDeps,
): Promise<LocalSource | null> {
  const now = deps.now();
  const key = `${repo.id}:${sha}`;
  const seen = checked.get(key);
  if (seen != null && now - seen.at < CHECK_TTL_MS) return seen.source;

  let dirs = found.get(repo.id);
  if (dirs == null || now - dirs.at >= FOUND_TTL_MS) {
    let list: string[] = [];
    try {
      list = deps.discover(repo);
    } catch {
      list = [];
    }
    dirs = { at: now, dirs: list };
    found.set(repo.id, dirs);
  }

  let source: LocalSource | null = null;
  for (const path of dirs.dirs) {
    const c = await deps.check(path, sha).catch(() => ({ ok: false as const, reason: 'reading it failed' }));
    if (c.ok) {
      source = { path, gitDir: c.gitDir };
      break;
    }
  }
  // One verdict per repository: an older commit's entry is dropped when a new one is written.
  for (const k of checked.keys()) if (k.startsWith(`${repo.id}:`)) checked.delete(k);
  checked.set(key, { at: now, source });
  return source;
}
