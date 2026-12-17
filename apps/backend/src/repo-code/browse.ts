// A REPO'S CODE TAB: its default branch, file by file, from THE READER'S OWN CLONE when it has the
// synced commit (local-source.ts), else from ENSEMBLE'S OWN CLONE CACHE (docs/API.md § Repo code,
// docs/BACKEND.md § The repo Code tab).
//
// ⚠ NOTHING HERE IS STORED IN THE DATABASE. The clone cache (review/clone-manager.ts) is blobless:
// the listing (`git ls-tree`) needs only commits and trees, so it costs no download; a file body
// comes on the reader's click, once, and stays in the cache for the next read. The reader's clone is
// only READ (object reads under the hardened source environment), and needs no download at all.
//
// ⚠ EVERY READ RUNS WITH `GIT_NO_LAZY_FETCH=1`. git's own lazy fetch would go through the clone's
// `origin`, which carries no credential by design, so a private repository's body would fail
// (and a public one would download on a read that is meant to be local). The one download is the
// explicit `fetchObjectsIntoClone`, under the reader's token, into the cache only.
//
// WHICH COMMIT: the default-branch head the sync recorded (`repos.default_branch_head_sha`), so the
// tab shows what the rest of the app shows. When the reader's clone or the cache already holds it,
// the listing is local and immediate. Otherwise a BACKGROUND JOB copies the repository (a first
// clone of a large one can outlast the 60s request timeout) and the SPA asks again
// (`status: 'preparing'`).
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { REPO_CODE_TREE_MAX_FILES, type RepoCodeTreeResponse } from '@pierre-review/shared';
import { MAX_FILE_CONTENT_BYTES } from '../github/pr-file-content.js';
import { SOURCE_GIT_CONFIG, sourceGitEnv } from '../sandbox/workspace/store.js';
import {
  ensureClone,
  fetchObjectsIntoClone,
  fetchRefIntoClone,
  repoCloneDir,
  scrubGitError,
  withRepoLock,
} from '../review/clone-manager.js';
import { localSourceFor, type LocalSource } from './local-source.js';

const run = promisify(execFile);

/** The ref a Code-tab fetch writes (never FETCH_HEAD: one file per repository, shared by every job). */
export const BROWSE_REF = 'refs/pierre/browse/default';

/** A prepared commit is reused this long while the synced head has not moved. */
export const READY_TTL_MS = 10 * 60_000;

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/**
 * Where a read runs. A plain string is a folder of Ensemble's clone cache (`-C dir`); a `GitPlace`
 * built by `readerPlace` is the reader's own git dir.
 */
export interface GitPlace {
  args: readonly string[];
  env: NodeJS.ProcessEnv;
}
export type Where = string | GitPlace;

/** A clone-cache read: no hooks, no fsmonitor, no lazy fetch, no prompt, no optional locks. */
function cachePlace(dir: string): GitPlace {
  return {
    args: ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-C', dir],
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
  };
}

/**
 * A read of the READER'S clone: the sandbox's hardened source environment (no `GIT_*` from ours, no
 * global or system config, no replace objects) and `--git-dir`, so the working tree and its index
 * are never looked at.
 */
export function readerPlace(gitDir: string): GitPlace {
  return { args: [...SOURCE_GIT_CONFIG, `--git-dir=${gitDir}`], env: sourceGitEnv() };
}

const placeOf = (w: Where): GitPlace => (typeof w === 'string' ? cachePlace(w) : w);

async function gitText(where: Where, args: string[], maxBuffer = 128 * 1024 * 1024): Promise<string> {
  const p = placeOf(where);
  const { stdout } = await run('git', ['--literal-pathspecs', ...p.args, ...args], {
    env: p.env,
    timeout: 30_000,
    maxBuffer,
  });
  return stdout;
}

async function gitBuffer(where: Where, args: string[], maxBuffer: number): Promise<Buffer> {
  const p = placeOf(where);
  const { stdout } = await run('git', ['--literal-pathspecs', ...p.args, ...args], {
    env: p.env,
    timeout: 30_000,
    maxBuffer,
    encoding: 'buffer',
  });
  return stdout;
}

/** True when the object is in the clone's own store (never downloads it). */
async function hasObject(dir: Where, spec: string): Promise<boolean> {
  try {
    await gitText(dir, ['cat-file', '-e', spec], 1024 * 1024);
    return true;
  } catch {
    return false;
  }
}

export async function hasCommitLocally(dir: Where, sha: string): Promise<boolean> {
  return SHA.test(sha) && (await hasObject(dir, `${sha}^{commit}`));
}

interface TreeEntry {
  mode: string;
  type: string;
  oid: string;
  path: string;
}

/** `git ls-tree -z` records: `<mode> <type> <oid>\t<path>`. Pure. */
export function parseLsTree(out: string): TreeEntry[] {
  const entries: TreeEntry[] = [];
  for (const rec of out.split('\0')) {
    if (rec === '') continue;
    const tab = rec.indexOf('\t');
    if (tab < 0) continue;
    const [mode, type, oid] = rec.slice(0, tab).split(' ');
    if (mode == null || type == null || oid == null) continue;
    entries.push({ mode, type, oid, path: rec.slice(tab + 1) });
  }
  return entries;
}

/** Every file at `sha` (submodules left out), at most `max`. Local only: trees, no bodies. */
export async function listFilesAtCommit(
  dir: Where,
  sha: string,
  max: number = REPO_CODE_TREE_MAX_FILES,
): Promise<{ files: string[]; total: number; truncated: boolean }> {
  if (!SHA.test(sha)) throw new Error('not a commit id');
  const files = parseLsTree(await gitText(dir, ['ls-tree', '-r', '-z', '--full-tree', sha]))
    .filter((e) => e.type === 'blob')
    .map((e) => e.path);
  return { files: files.slice(0, max), total: files.length, truncated: files.length > max };
}

/** A file body as display lines: no phantom last line for the trailing newline, `\r` stripped. */
export function splitFileLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
}

export type FileRead =
  | { kind: 'text'; lines: string[]; bytes: number }
  | { kind: 'missing' }
  | { kind: 'binary'; bytes: number }
  | { kind: 'too_large'; bytes: number };

/**
 * One file at `sha`. The path is matched EXACTLY (literal pathspecs, then an equality check), so a
 * folder, a submodule or a glob-shaped name reads as `missing`. A body the blobless clone lacks is
 * fetched through `fetchMissing` (the caller's token), once; everything else is local. `null` (the
 * reader's clone) never downloads.
 */
export async function readFileAtCommit(
  dir: Where,
  sha: string,
  path: string,
  fetchMissing: ((oid: string) => Promise<void>) | null,
): Promise<FileRead> {
  if (!SHA.test(sha)) return { kind: 'missing' };
  const entry = parseLsTree(await gitText(dir, ['ls-tree', '-z', '--full-tree', sha, '--', path], 1024 * 1024)).find(
    (e) => e.path === path,
  );
  if (entry == null || entry.type !== 'blob') return { kind: 'missing' };
  if (!(await hasObject(dir, entry.oid))) {
    // The reader's clone is complete: a missing body there is an error, never a download.
    if (fetchMissing == null) throw new Error('the file is missing from the clone');
    await fetchMissing(entry.oid);
    if (!(await hasObject(dir, entry.oid))) throw new Error('the file did not arrive');
  }
  const bytes = Number((await gitText(dir, ['cat-file', '-s', entry.oid], 1024)).trim());
  if (!Number.isFinite(bytes)) throw new Error('unreadable size');
  if (bytes > MAX_FILE_CONTENT_BYTES) return { kind: 'too_large', bytes };
  const body = await gitBuffer(dir, ['cat-file', 'blob', entry.oid], MAX_FILE_CONTENT_BYTES + 1024);
  // A NUL byte marks it binary (git's own test).
  if (body.includes(0)) return { kind: 'binary', bytes };
  return { kind: 'text', lines: splitFileLines(body.toString('utf8')), bytes };
}

/** A branch name safe to put in a refspec, or null (then the remote's HEAD is fetched). Pure. */
export function safeBranch(branch: string | null): string | null {
  if (branch == null || branch === '' || branch.length > 255) return null;
  if (!/^[A-Za-z0-9._/-]+$/.test(branch)) return null;
  if (branch.startsWith('-') || branch.startsWith('/') || branch.endsWith('/') || branch.endsWith('.lock')) return null;
  if (branch.includes('..') || branch.includes('//')) return null;
  return branch;
}

export interface BrowseRepo {
  id: number;
  owner: string;
  name: string;
  /** The default branch's name, as synced (null = not known yet). */
  branch: string | null;
  /** The default branch's head as synced (null = not known yet). */
  storedSha: string | null;
}

/**
 * Copy the repository (first time) and its default branch into the clone cache, and return the
 * commit to show: the SYNCED head when the cache has it after the fetch, else the fetched tip (the
 * sync has not recorded a head yet, or GitHub moved on and the old head is gone). Under the
 * repository's lock, like every other clone-cache write.
 */
export async function prepareDefaultBranch(repo: BrowseRepo, token: string): Promise<string> {
  return withRepoLock(`${repo.owner}/${repo.name}`, async () => {
    const dir = await ensureClone(repo.owner, repo.name, token);
    if (repo.storedSha != null && (await hasCommitLocally(dir, repo.storedSha))) return repo.storedSha;
    const branch = safeBranch(repo.branch);
    const tip = await fetchRefIntoClone({
      cloneDir: dir,
      owner: repo.owner,
      name: repo.name,
      token,
      remoteRef: branch != null ? `refs/heads/${branch}` : 'HEAD',
      destRef: BROWSE_REF,
      blobless: true,
    });
    if (repo.storedSha != null && (await hasCommitLocally(dir, repo.storedSha))) return repo.storedSha;
    return tip;
  });
}

/**
 * The reason git gave, for a reader: its `fatal:` / `error:` line (stderr), never the command
 * line (it names local folders), with any credential masked. Pure.
 */
export function gitReason(err: unknown): string {
  const stderr = typeof (err as { stderr?: unknown })?.stderr === 'string' ? (err as { stderr: string }).stderr : '';
  const line = stderr
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^(fatal|error):/i.test(l))
    .pop();
  if (line == null) return 'git failed.';
  const said = scrubGitError(new Error(line.replace(/^(fatal|error):\s*/i, '')));
  return said.charAt(0).toUpperCase() + said.slice(1);
}

// ---- the background copy, one per repository in this process ----

type Job =
  | { state: 'running' }
  | { state: 'ready'; sha: string; forStoredSha: string | null; at: number }
  | { state: 'failed'; message: string };

const jobs = new Map<number, Job>();

/** Tests only. */
export function resetBrowseJobs(): void {
  jobs.clear();
}

/** Seams for the route test; production passes nothing. */
export interface CodeTreeDeps {
  cloneDirOf: (owner: string, name: string) => string;
  prepare: (repo: BrowseRepo, token: string) => Promise<string>;
  now: () => number;
  /** The reader's clone that holds the commit, or null (local-source.ts). */
  localSource: (repo: BrowseRepo, sha: string) => Promise<LocalSource | null>;
}
const defaultDeps: CodeTreeDeps = {
  cloneDirOf: repoCloneDir,
  prepare: prepareDefaultBranch,
  now: Date.now,
  localSource: (repo, sha) => localSourceFor(repo, sha),
};

type ReadyTree = Extract<RepoCodeTreeResponse, { status: 'ready' }>;

async function listReady(
  repo: BrowseRepo,
  where: Where,
  sha: string,
  local: LocalSource | null,
): Promise<ReadyTree> {
  const listed = await listFilesAtCommit(where, sha);
  return {
    status: 'ready',
    repoId: repo.id,
    branch: repo.branch,
    sha,
    files: listed.files,
    total: listed.total,
    truncated: listed.truncated,
    githubUrl: `https://github.com/${repo.owner}/${repo.name}`,
    source: local != null ? 'local' : 'cache',
    localPath: local?.path ?? null,
  };
}

/**
 * GET /api/repos/:id/code/tree's answer. Never throws: a failure is `status: 'failed'` with a
 * sentence. A running copy answers `preparing`; a failed one is reported ONCE and then forgotten,
 * so the reader's "Try again" starts a fresh copy.
 */
export async function codeTreeFor(
  repo: BrowseRepo,
  getToken: () => Promise<string>,
  deps: CodeTreeDeps = defaultDeps,
): Promise<RepoCodeTreeResponse> {
  // The reader's own clone first: it needs no copy, so it wins over a running or failed one.
  if (repo.storedSha != null && SHA.test(repo.storedSha)) {
    const local = await deps.localSource(repo, repo.storedSha);
    if (local != null) {
      try {
        return await listReady(repo, readerPlace(local.gitDir), repo.storedSha, local);
      } catch {
        // Unreadable after all (moved, pruned): the cache answers.
      }
    }
  }

  const dir = deps.cloneDirOf(repo.owner, repo.name);
  const job = jobs.get(repo.id);
  if (job?.state === 'running') return { status: 'preparing', repoId: repo.id };
  if (job?.state === 'failed') {
    jobs.delete(repo.id);
    return { status: 'failed', repoId: repo.id, message: job.message };
  }

  let sha: string | null = null;
  if (job?.state === 'ready' && job.forStoredSha === repo.storedSha && deps.now() - job.at < READY_TTL_MS) {
    sha = job.sha;
  } else if (repo.storedSha != null && existsSync(join(dir, '.git')) && (await hasCommitLocally(dir, repo.storedSha))) {
    sha = repo.storedSha;
  }

  if (sha == null) {
    // Re-checked after the awaits above: two requests a tick apart must not both start a copy.
    if (jobs.get(repo.id)?.state === 'running') return { status: 'preparing', repoId: repo.id };
    jobs.set(repo.id, { state: 'running' });
    void (async () => {
      try {
        const token = await getToken();
        const got = await deps.prepare(repo, token);
        jobs.set(repo.id, { state: 'ready', sha: got, forStoredSha: repo.storedSha, at: deps.now() });
      } catch (err) {
        jobs.set(repo.id, {
          state: 'failed',
          message: `Couldn’t copy ${repo.owner}/${repo.name} from GitHub. ${gitReason(err)}`,
        });
      }
    })();
    return { status: 'preparing', repoId: repo.id };
  }

  try {
    return await listReady(repo, dir, sha, null);
  } catch (err) {
    // The cache can be evicted between the check and the read (its size cap): forget the commit,
    // so the next ask copies again.
    jobs.delete(repo.id);
    return {
      status: 'failed',
      repoId: repo.id,
      message: `Couldn’t read the files of ${repo.owner}/${repo.name}. ${gitReason(err)}`,
    };
  }
}

/** Neither the reader's clone nor the cache holds the commit (never prepared here, or evicted by its size cap). */
export class CommitNotCachedError extends Error {
  constructor() {
    super('commit not in the clone cache');
  }
}

/** Seams for tests; production passes nothing. */
export interface CodeFileDeps {
  cloneDirOf: (owner: string, name: string) => string;
  localSource: (repo: Pick<BrowseRepo, 'id' | 'owner' | 'name'>, sha: string) => Promise<LocalSource | null>;
}
const defaultFileDeps: CodeFileDeps = {
  cloneDirOf: repoCloneDir,
  localSource: (repo, sha) => localSourceFor(repo, sha),
};

/**
 * GET /api/repos/:id/code/file's read: the reader's clone when it holds the commit (never a
 * download), else the cache, plus one download of a missing body. Throws `CommitNotCachedError`
 * when neither holds the commit (the SPA reloads the file list).
 */
export async function codeFileFor(
  repo: Pick<BrowseRepo, 'id' | 'owner' | 'name'>,
  sha: string,
  path: string,
  token: () => Promise<string>,
  deps: CodeFileDeps = defaultFileDeps,
): Promise<FileRead> {
  if (SHA.test(sha)) {
    const local = await deps.localSource(repo, sha);
    if (local != null) {
      try {
        return await readFileAtCommit(readerPlace(local.gitDir), sha, path, null);
      } catch {
        // Unreadable after all: the cache answers.
      }
    }
  }
  const dir = deps.cloneDirOf(repo.owner, repo.name);
  if (!existsSync(join(dir, '.git')) || !(await hasCommitLocally(dir, sha))) throw new CommitNotCachedError();
  return readFileAtCommit(dir, sha, path, async (oid) => {
    const t = await token();
    await withRepoLock(`${repo.owner}/${repo.name}`, () =>
      fetchObjectsIntoClone({ cloneDir: dir, owner: repo.owner, name: repo.name, token: t, oids: [oid] }),
    );
  });
}
