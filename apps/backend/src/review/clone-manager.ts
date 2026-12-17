import { execFile, spawn } from 'node:child_process';
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { getGithubToken } from '../github/auth.js';
import {
  assertCleanOrigin,
  cloneArgv,
  hasFreshWorktrees,
  insteadOfArgs,
  liveWorktrees,
  tightenCloneRoot,
  tightenClonePerms,
} from './clone-hygiene.js';
import { currentWorktreeOwner, type WorktreeOwner } from './worktree-owner.js';

// Re-exported so consumers see ONE clone API. The map itself lives in clone-hygiene.ts
// because the startup sweep needs it and this module imports that one, not the reverse.
export { liveWorktrees };

/**
 * THE WORKTREE LEDGER's seam (docs/BACKEND.md § Worktree cleanup). The boot installs it
 * (review/worktree-gc.ts `installWorktreeLedger`); until then — and in every unit test that drives
 * the git helpers — no row is written and no sweep is kicked, so this module never opens the database.
 * Each hook is best-effort and must never throw into a run.
 */
export interface WorktreeLedgerHooks {
  created(args: {
    path: string;
    cloneDir: string;
    owner: string;
    name: string;
    headSha: string;
    ownerInfo: WorktreeOwner | null;
  }): Promise<void>;
  released(path: string, removed: boolean): Promise<void>;
  /** A run is starting: a cheap, throttled, fire-and-forget sweep. */
  runStarting(): void;
}
let ledgerHooks: WorktreeLedgerHooks | null = null;
export function setWorktreeLedgerHooks(hooks: WorktreeLedgerHooks | null): void {
  ledgerHooks = hooks;
}

const execFileAsync = promisify(execFile);

/**
 * Run a git command. Args are passed as an array (never a shell string), so
 * there's no interpolation/injection surface. Bounded by a generous timeout
 * and a fat maxBuffer (clone/fetch can be chatty on stderr).
 */
async function git(args: string[], cwd?: string): Promise<void> {
  await execFileAsync('git', args, {
    cwd,
    timeout: 120_000,
    maxBuffer: 64 * 1024 * 1024,
  });
}

// Serialise git PREP/CLEANUP (clone / fetch / worktree add+remove) PER REPO so
// concurrent reviews of PRs in the same repo don't race on git's index / worktree
// locks (`index.lock` exists, worktree-registry contention) once reviewConcurrency
// > 1. A simple promise-chain mutex keyed by `owner/name`; only this short prep
// phase serialises — the agent runs themselves (each in its own worktree) overlap.
const repoLocks = new Map<string, Promise<unknown>>();
export async function withRepoLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = repoLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((r) => {
    release = r;
  });
  // The map tail resolves when WE release, so the next caller queues behind us.
  repoLocks.set(key, prev.then(() => next));
  await prev.catch(() => {}); // our turn once the previous holder releases (ignore its error)
  try {
    return await fn();
  } finally {
    release();
  }
}

/** Absolute path to a repo's long-lived partial clone under config.cloneDir. */
export function repoCloneDir(owner: string, name: string): string {
  return join(config.cloneDir, `${owner}__${name}`);
}

/** A tokenized https URL for a repo (used per git op — NEVER persisted to disk). */
function tokenizedUrl(owner: string, name: string, token: string): string {
  return `https://x-access-token:${token}@github.com/${owner}/${name}.git`;
}

/**
 * Ensure a long-lived partial clone for `owner/name` exists and return its
 * absolute path. Reused across runs — only the first call actually clones.
 *
 * The clone is blobless (`--filter=blob:none`) and has no working tree
 * (`--no-checkout`); ephemeral per-run worktrees provide the actual checkouts.
 *
 * The clone cache is keyed `owner__name` and SHARED across accounts (in cloud two
 * tenants can watch the same repo), so no credential may ever reach `.git/config`.
 * ⚠ THAT IS STRUCTURAL, NOT A CLEAN-UP: the clone runs with a process-scoped
 * `-c url.<tokenized>.insteadOf=` (see cloneArgv) and the POSITIONAL url is the plain
 * one, so there is nothing to strip afterwards. The predecessor cloned the tokenized
 * URL and rewrote `origin` in a `.catch(() => {})`; four clones on the author's machine
 * still carried a live `gho_` token. Every later fetch/push passes the caller's own
 * tokenized URL explicitly (see fetchPrHead / pushRef).
 *
 * The reuse path re-checks — a clone made by an older build, or by a crashed run, is
 * repaired or deleted before it is handed out. `token` defaults to the local gh token
 * (the Claude Review path); the Pro fixer passes a per-account token.
 */
export async function ensureClone(
  owner: string,
  name: string,
  token: string = getGithubToken(),
): Promise<string> {
  mkdirSync(config.cloneDir, { recursive: true, mode: 0o700 });
  tightenCloneRoot();
  const dir = repoCloneDir(owner, name);

  // Reuse an existing clone (presence of .git is our "already cloned" marker), but never
  // hand out one carrying a credential: repair it, and if the credential survives, drop the
  // clone and fall through to a fresh one.
  if (existsSync(join(dir, '.git'))) {
    const outcome = await assertCleanOrigin(dir, owner, name).catch(() => 'clean' as const);
    if (outcome !== 'removed') {
      tightenClonePerms(dir);
      return dir;
    }
  }

  await git(cloneArgv(owner, name, token, dir));
  // Fail closed: if a git version or a stray global `insteadOf` somehow persisted the
  // credential anyway, assertCleanOrigin deletes the clone — and then there is nothing to
  // return. Better a hard failure here than a token on disk.
  const outcome = await assertCleanOrigin(dir, owner, name);
  if (outcome === 'removed') {
    throw new Error(
      `refusing to use the clone of ${owner}/${name}: a credential survived in .git/config`,
    );
  }
  tightenClonePerms(dir);
  return dir;
}

/**
 * Fetch one remote ref into the clone under a CALLER-SUPPLIED local ref, and return the sha
 * it resolved to. Uses an explicit tokenized URL, never the token-less `origin`.
 *
 * ⚠ `destRef` is never optional and must never be FETCH_HEAD: the clone cache is shared
 * across accounts and jobs, and FETCH_HEAD is ONE FILE per repository — two concurrent
 * fetches and the second job checks out the first job's commit. Namespace it
 * (`refs/pierre/conflict/<sessionId>/…`); the startup sweep deletes that namespace, because
 * no job survives a restart.
 */
export async function fetchRefIntoClone(args: {
  cloneDir: string;
  owner: string;
  name: string;
  token: string;
  remoteRef: string;
  destRef: string;
  /**
   * Keep the fetch blobless (`--filter=blob:none`): commits and trees only, file bodies on
   * demand. The repo Code tab lists a whole branch and reads files one at a time, so the
   * bodies of every file a new commit touched are wasted bytes. Off by default: every
   * other caller checks the commit out right after, which needs the bodies anyway.
   */
  blobless?: boolean;
}): Promise<string> {
  const { cloneDir, owner, name, token, remoteRef, destRef, blobless = false } = args;
  await git([
    '-C',
    cloneDir,
    'fetch',
    '--no-tags',
    '--force',
    ...(blobless ? ['--filter=blob:none'] : []),
    tokenizedUrl(owner, name, token),
    `${remoteRef}:${destRef}`,
  ]);
  const { stdout } = await execFileAsync('git', ['-C', cloneDir, 'rev-parse', destRef], {
    timeout: 10_000,
    maxBuffer: 1024 * 1024,
  });
  return stdout.trim();
}

/**
 * Fetch git objects BY ID (today: file bodies the blobless clone lacks) into the clone, under the
 * caller's own token. The repo Code tab's one-file read.
 *
 * Why not git's own lazy fetch: it goes through the clone's `origin`, which carries no
 * credential BY DESIGN (see ensureClone), so a private repository's object would not come. This
 * is the same request lazy fetch makes (negotiation off, no tags, no submodules), sent to the
 * tokenized URL. `--no-write-fetch-head`: FETCH_HEAD is one file per repository, shared by every
 * job (see fetchRefIntoClone). Nothing is written but the objects.
 */
export async function fetchObjectsIntoClone(args: {
  cloneDir: string;
  owner: string;
  name: string;
  token: string;
  oids: readonly string[];
}): Promise<void> {
  const { cloneDir, owner, name, token, oids } = args;
  if (oids.length === 0) return;
  for (const oid of oids) {
    if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(oid)) throw new Error(`not an object id: ${oid}`);
  }
  await git([
    '-C',
    cloneDir,
    '-c',
    'fetch.negotiationAlgorithm=noop',
    'fetch',
    '--no-tags',
    '--no-write-fetch-head',
    '--recurse-submodules=no',
    tokenizedUrl(owner, name, token),
    ...oids,
  ]);
}

/**
 * Fetch a PR's head ref into the clone's object store so its head commit
 * (`sha`) becomes resolvable for a worktree checkout. The current PR head
 * commit equals `pull/<n>/head`, so fetching that ref is sufficient.
 *
 * Fast path: if `sha` is already present in the local object store (a prior
 * review of the same head left it there), skip the network fetch entirely —
 * it's the dominant per-review network cost and is fully redundant when the
 * head hasn't moved.
 */
export async function fetchPrHead(
  repoCloneDir: string,
  owner: string,
  name: string,
  prNumber: number,
  sha: string,
  token: string = getGithubToken(),
): Promise<void> {
  if (await hasCommit(repoCloneDir, sha)) return;
  // Fetch via an explicit tokenized URL (not the token-less `origin`) so no
  // credential is read from / written to the shared clone's config.
  await git([
    '-C',
    repoCloneDir,
    'fetch',
    '--no-tags',
    '--force',
    tokenizedUrl(owner, name, token),
    `pull/${prNumber}/head`,
  ]);
  if (await hasCommit(repoCloneDir, sha)) return;
  // The PR has MOVED since `sha` (a force-push or rebase), so its head ref no longer brings the
  // commit we were asked for — a review chat pins the REVIEWED head, not the current one. GitHub
  // serves an unadvertised commit by its sha, so ask for it directly. If GitHub has since
  // garbage-collected it this throws, and the caller's worktree add would have failed anyway.
  await git([
    '-C',
    repoCloneDir,
    'fetch',
    '--no-tags',
    '--force',
    tokenizedUrl(owner, name, token),
    sha,
  ]);
}

/** True if `sha` resolves to a commit object already in the local store. */
async function hasCommit(repoCloneDir: string, sha: string): Promise<boolean> {
  if (!sha) return false;
  try {
    await execFileAsync('git', ['-C', repoCloneDir, 'cat-file', '-e', `${sha}^{commit}`], {
      timeout: 10_000,
      maxBuffer: 1024 * 1024,
    });
    return true;
  } catch {
    return false;
  }
}

// Monotonic within the process; paired with the pid it makes a worktree path unique across
// every run on the machine, which is what stops one run's cleanup landing on another's tree.
let worktreeSeq = 0;

/**
 * Create an ephemeral detached worktree at `<clone>/.worktrees/<sha>-<pid>-<n>` checked out
 * at `sha`, and return its absolute path.
 *
 * ⚠ THE PATH IS PER-RUN, NOT PER-SHA, AND NOTHING IS PRE-CLEARED. Keying on the sha alone
 * meant two runs on the same head shared one directory, and the `existsSync → removeWorktree`
 * pre-clear that made that "work" DESTROYED the tree a concurrent run was reading from. A
 * leftover from a crashed run is not this function's problem: the startup sweep and
 * `git worktree prune` collect it.
 */
export async function addWorktree(
  repoCloneDir: string,
  sha: string,
  repo?: { owner: string; name: string },
): Promise<string> {
  const worktreePath = join(
    repoCloneDir,
    '.worktrees',
    `${sha}-${process.pid}-${++worktreeSeq}`,
  );
  await git([
    '-C',
    repoCloneDir,
    'worktree',
    'add',
    '--detach',
    '--force',
    worktreePath,
    sha,
  ]);
  liveWorktrees.set(worktreePath, Date.now());
  if (ledgerHooks && repo) {
    // AFTER `liveWorktrees.set`, so a sweep that reads the new row also sees the tree in use.
    await ledgerHooks
      .created({ path: worktreePath, cloneDir: repoCloneDir, owner: repo.owner, name: repo.name, headSha: sha, ownerInfo: currentWorktreeOwner() })
      .catch(() => {});
    ledgerHooks.runStarting();
  }
  return worktreePath;
}

/**
 * Tear down a per-run worktree. Best-effort: git's own removal is tried first,
 * then a raw directory delete as a fallback. Both swallow errors so cleanup in
 * a `finally` never masks the original failure.
 */
export async function removeWorktree(
  repoCloneDir: string,
  worktreePath: string,
): Promise<void> {
  liveWorktrees.delete(worktreePath);
  try {
    await git([
      '-C',
      repoCloneDir,
      'worktree',
      'remove',
      '--force',
      worktreePath,
    ]);
  } catch {
    /* git removal failed (already gone / locked) — fall through to rmSync */
  }
  try {
    rmSync(worktreePath, { recursive: true, force: true });
  } catch {
    /* best-effort */
  }
  // The rmSync fallback deletes the directory but leaves git's registry entry behind, and a
  // stale entry keeps the repo looking busy. Prune here so the fallback path self-heals.
  await git(['-C', repoCloneDir, 'worktree', 'prune']).catch(() => {});
  if (ledgerHooks) await ledgerHooks.released(worktreePath, !existsSync(worktreePath)).catch(() => {});
}

/**
 * Prepare a worktree for a review under the per-repo lock: ensure the clone, fetch
 * the PR head, add the worktree. Serialised per repo so several concurrent reviews
 * of the same repo can't collide on git locks; returns both the clone dir (for
 * later cleanup) and the worktree path the agent runs in.
 */
export async function prepWorktree(
  owner: string,
  name: string,
  prNumber: number,
  sha: string,
  token: string = getGithubToken(),
): Promise<{ repoCloneDir: string; worktreePath: string }> {
  return withRepoLock(`${owner}/${name}`, async () => {
    const dir = await ensureClone(owner, name, token);
    await fetchPrHead(dir, owner, name, prNumber, sha, token);
    const worktreePath = await addWorktree(dir, sha, { owner, name });
    return { repoCloneDir: dir, worktreePath };
  });
}

/**
 * A WRITE worktree at a BRANCH's commit, for a run that opens no PR of its own (a story build, its push).
 * One entry of `prepDefaultBranchCheckouts`, under the repo lock: ensure the clone; when `sha` is given
 * and already in the object store, no fetch at all; otherwise fetch `remoteRef` into the NAMESPACED
 * `destRef` (never FETCH_HEAD — the clone is shared). When the branch has moved past `sha`, the commit is
 * fetched by itself (GitHub serves an unadvertised commit by its sha). The worktree is checked out at
 * `sha` (or the fetched tip), detached; the caller owns its removal. `pinRef` (optional) is pointed at
 * the commit, under the same lock, so it stays reachable after the shared fetch ref moves.
 */
export async function prepBranchWorktree(
  owner: string,
  name: string,
  ref: { remoteRef: string; destRef: string; sha?: string | null; pinRef?: string },
  token: string = getGithubToken(),
): Promise<{ repoCloneDir: string; worktreePath: string; sha: string }> {
  return withRepoLock(`${owner}/${name}`, async () => {
    const { dir, sha } = await branchCommitLocked(owner, name, ref, token);
    const worktreePath = await addWorktree(dir, sha, { owner, name });
    return { repoCloneDir: dir, worktreePath, sha };
  });
}

/**
 * WHERE A BRANCH REVIEW'S HEAD COMMIT COMES FROM (docs/CLAUDE-REVIEW.md § Reviewing a branch → The head
 * source). Either
 *   • a REMOTE branch — `remoteRef` on GitHub, fetched into the namespaced `destRef` only when `sha` is not
 *     already in the clone cache (the Build loop's branches: it pushed them first); or
 *   • a LOCAL PINNED REF — `localRef`, a ref under `refs/pierre/local/` in Ensemble's clone cache
 *     (review/local-refs.ts) that already points at `sha`: a commit GitHub has never seen. It is NEVER
 *     fetched (GitHub does not have it) and nothing here pushes it.
 * The shape is told apart by `localRef` alone, so every existing `{ remoteRef, destRef, sha }` is unchanged.
 */
export type BranchHeadSource = { remoteRef: string; destRef: string; sha: string } | { localRef: string; sha: string };

/** THE ONE NAMESPACE of local pinned refs (review/local-refs.ts owns the layout and the sweep). */
export const LOCAL_PINNED_REF_PREFIX = 'refs/pierre/local/';

export const isLocalHead = (h: BranchHeadSource): h is { localRef: string; sha: string } => 'localRef' in h;

/**
 * A local head, checked under the repo lock (the caller holds it): the clone exists, the ref is in the ONE
 * namespace and points at `sha`. Throws a plain line otherwise. No network, no token.
 */
async function localHeadLocked(owner: string, name: string, h: { localRef: string; sha: string }): Promise<string> {
  const dir = repoCloneDir(owner, name);
  if (!existsSync(join(dir, '.git'))) throw new Error(`Ensemble has no copy of ${owner}/${name} to review.`);
  if (!h.localRef.startsWith(LOCAL_PINNED_REF_PREFIX)) throw new Error('Not a local ref Ensemble keeps.');
  let at = '';
  try {
    const { stdout } = await execFileAsync('git', ['-C', dir, 'rev-parse', '--verify', '--quiet', `${h.localRef}^{commit}`], { timeout: 10_000, maxBuffer: 1024 * 1024 });
    at = stdout.trim();
  } catch {
    at = '';
  }
  if (at === '' || at !== h.sha) throw new Error('The commit to review is no longer in Ensemble\'s copy of the repository.');
  return dir;
}

/** The token for an optional lazy blob fetch: a local head reads without one when `gh` gives none. */
function optionalToken(token: string | undefined): string | null {
  if (token != null) return token;
  try {
    return getGithubToken();
  } catch {
    return null;
  }
}

/**
 * A WORKTREE AT A BRANCH REVIEW'S HEAD, from either head source (`BranchHeadSource`). A remote head is
 * exactly `prepBranchWorktree`; a local head is checked out from the clone cache with no fetch at all.
 * Detached; the caller owns its removal (`removeWorktreeLocked`).
 */
export async function prepHeadWorktree(
  owner: string,
  name: string,
  head: BranchHeadSource,
  token?: string,
): Promise<{ repoCloneDir: string; worktreePath: string; sha: string }> {
  if (!isLocalHead(head)) return prepBranchWorktree(owner, name, { remoteRef: head.remoteRef, destRef: head.destRef, sha: head.sha }, token);
  return withRepoLock(`${owner}/${name}`, async () => {
    const dir = await localHeadLocked(owner, name, head);
    const worktreePath = await addWorktree(dir, head.sha, { owner, name });
    return { repoCloneDir: dir, worktreePath, sha: head.sha };
  });
}

/**
 * A LOCAL COMMIT (a ref under `refs/pierre/local/`, pointing at `sha`) as a sandbox base: checked under the repo
 * lock, NEVER fetched, and `pinRef` (the session's own base ref) pointed at it so it outlives the local ref. No
 * worktree. The AI Fix sibling overlay (sandbox/workspace/store.ts `resolveBase`).
 */
export async function resolveLocalCommit(owner: string, name: string, h: { localRef: string; sha: string; pinRef?: string }): Promise<{ repoCloneDir: string; sha: string }> {
  return withRepoLock(`${owner}/${name}`, async () => {
    const dir = await localHeadLocked(owner, name, h);
    if (h.pinRef) await git(['-C', dir, 'update-ref', h.pinRef, h.sha]);
    return { repoCloneDir: dir, sha: h.sha };
  });
}

/** `resolveLocalCommit` with a detached worktree at the commit (its blobs hydrated); the caller removes it. */
export async function prepLocalCommitWorktree(owner: string, name: string, h: { localRef: string; sha: string; pinRef?: string }): Promise<{ repoCloneDir: string; worktreePath: string; sha: string }> {
  return withRepoLock(`${owner}/${name}`, async () => {
    const dir = await localHeadLocked(owner, name, h);
    if (h.pinRef) await git(['-C', dir, 'update-ref', h.pinRef, h.sha]);
    const worktreePath = await addWorktree(dir, h.sha, { owner, name });
    return { repoCloneDir: dir, worktreePath, sha: h.sha };
  });
}

/**
 * `prepBranchWorktree` WITHOUT the worktree: the same clone, fetch and `pinRef` rules under the same
 * repo lock, so the commit is known (and pinned) before anything reads its files. The sandbox's repo
 * store uses it to learn the base commit, then copies the objects from the reader's own clone when that
 * clone has them (docs/SANDBOX.md § The repo store); the blobs come from GitHub only when it does not.
 */
export async function resolveBranchCommit(
  owner: string,
  name: string,
  ref: { remoteRef: string; destRef: string; sha?: string | null; pinRef?: string },
  token: string = getGithubToken(),
): Promise<{ repoCloneDir: string; sha: string }> {
  return withRepoLock(`${owner}/${name}`, async () => {
    const { dir, sha } = await branchCommitLocked(owner, name, ref, token);
    return { repoCloneDir: dir, sha };
  });
}

async function branchCommitLocked(
  owner: string,
  name: string,
  ref: { remoteRef: string; destRef: string; sha?: string | null; pinRef?: string },
  token: string,
): Promise<{ dir: string; sha: string }> {
  const dir = await ensureClone(owner, name, token);
  let sha = ref.sha ?? null;
  if (sha == null || !(await hasCommit(dir, sha))) {
    const tip = await fetchRefIntoClone({ cloneDir: dir, owner, name, token, remoteRef: ref.remoteRef, destRef: ref.destRef });
    if (sha == null) sha = tip;
    else if (!(await hasCommit(dir, sha))) {
      await git(['-C', dir, 'fetch', '--no-tags', '--force', tokenizedUrl(owner, name, token), sha]);
    }
  }
  // A caller-owned ref that keeps this commit reachable (a story build's base: coding/story-build/base-refs.ts).
  if (ref.pinRef) await git(['-C', dir, 'update-ref', ref.pinRef, sha]);
  return { dir, sha };
}

/**
 * A PR's diff computed LOCALLY, for when GitHub refuses to serve it (HTTP 406 `too_large`: more
 * than 20,000 lines). Same view as GitHub's: three-dot, i.e. from the merge base of the base
 * branch and the head. The base branch is fetched into a NAMESPACED ref (never FETCH_HEAD — the
 * clone is shared). The clone is blobless, so `git diff` lazily fetches the blobs it needs; the
 * token reaches that fetch only through the process-scoped `insteadOf`, never the clone's config.
 */
export async function localPrDiff(
  owner: string,
  name: string,
  prNumber: number,
  baseRef: string,
  headSha: string,
  token: string = getGithubToken(),
): Promise<string> {
  return withRepoLock(`${owner}/${name}`, async () => {
    const dir = await ensureClone(owner, name, token);
    await fetchPrHead(dir, owner, name, prNumber, headSha, token);
    const baseSha = await fetchRefIntoClone({
      cloneDir: dir,
      owner,
      name,
      token,
      remoteRef: `refs/heads/${baseRef}`,
      destRef: `refs/pierre/review-base/${prNumber}`,
    });
    const { stdout } = await execFileAsync(
      'git',
      [...insteadOfArgs(token), '-C', dir, 'diff', '--no-color', '--no-ext-diff', `${baseSha}...${headSha}`],
      { timeout: 300_000, maxBuffer: 512 * 1024 * 1024 },
    );
    return stdout;
  });
}

/**
 * A BRANCH's diff in the clone cache (the review loop, coding/review-loop/): three-dot `base...head`.
 * `head` is a sha (a REMOTE head: fetched by sha when missing — GitHub serves a pushed commit by its sha)
 * or a `BranchHeadSource`. A LOCAL head (`localRef`) is never fetched: it must already be in the clone cache
 * under its pinned ref; only a missing BASE is fetched (GitHub has the base). No PR, no gh. The same lock,
 * blobless lazy fetch and token rules as `localPrDiff`.
 */
export async function localBranchDiff(
  owner: string,
  name: string,
  baseSha: string,
  head: string | BranchHeadSource,
  token?: string,
): Promise<string> {
  if (typeof head !== 'string' && isLocalHead(head)) return localHeadDiff(owner, name, baseSha, head, token);
  const headSha = typeof head === 'string' ? head : head.sha;
  return remoteBranchDiff(owner, name, baseSha, headSha, token ?? getGithubToken());
}

async function localHeadDiff(owner: string, name: string, baseSha: string, head: { localRef: string; sha: string }, token: string | undefined): Promise<string> {
  return withRepoLock(`${owner}/${name}`, async () => {
    const dir = await localHeadLocked(owner, name, head);
    if (!(await hasCommit(dir, baseSha))) {
      const tok = token ?? getGithubToken();
      await git(['-C', dir, 'fetch', '--no-tags', '--force', tokenizedUrl(owner, name, tok), baseSha]);
    }
    const tok = optionalToken(token);
    const { stdout } = await execFileAsync(
      'git',
      [...(tok != null ? insteadOfArgs(tok) : []), '-C', dir, 'diff', '--no-color', '--no-ext-diff', `${baseSha}...${head.sha}`],
      { timeout: 300_000, maxBuffer: 512 * 1024 * 1024 },
    );
    return stdout;
  });
}

async function remoteBranchDiff(owner: string, name: string, baseSha: string, headSha: string, token: string): Promise<string> {
  return withRepoLock(`${owner}/${name}`, async () => {
    const dir = await ensureClone(owner, name, token);
    for (const sha of [baseSha, headSha]) {
      if (!(await hasCommit(dir, sha))) await git(['-C', dir, 'fetch', '--no-tags', '--force', tokenizedUrl(owner, name, token), sha]);
    }
    const { stdout } = await execFileAsync(
      'git',
      [...insteadOfArgs(token), '-C', dir, 'diff', '--no-color', '--no-ext-diff', `${baseSha}...${headSha}`],
      { timeout: 300_000, maxBuffer: 512 * 1024 * 1024 },
    );
    return stdout;
  });
}

/** Tear down a per-run worktree under the per-repo lock (matches prepWorktree). */
export async function removeWorktreeLocked(
  owner: string,
  name: string,
  repoCloneDir: string,
  worktreePath: string,
): Promise<void> {
  await withRepoLock(`${owner}/${name}`, () => removeWorktree(repoCloneDir, worktreePath));
}

export interface PeerCheckoutRequest {
  owner: string;
  name: string;
  number: number;
  // The head to check out (a merged PR: its final head, still reachable as `pull/N/head`).
  headSha: string;
}

export interface PeerCheckout extends PeerCheckoutRequest {
  // The per-run worktree, or null when it could not be prepared.
  path: string | null;
  repoCloneDir: string | null;
  // Why not, credential-free (git's message can carry the tokenized URL). null on success.
  error: string | null;
}

/** git's error text without any credential, first line, bounded. */
export function scrubGitError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/x-access-token:[^@\s]*@/g, 'x-access-token:***@')
    .replace(/\b(gh[opsu]_|github_pat_)[A-Za-z0-9_]+/g, '***')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)[0]
    ?.slice(0, 300) ?? 'checkout failed';
}

/**
 * Prepare a read-only checkout of several PRs at once (a ticket review's members, a deep PR review's
 * peers). Each gets its OWN per-run worktree via `prepWorktree`:
 *   • different repositories prepare IN PARALLEL (each takes its own repo lock);
 *   • two PRs of the SAME repository prepare one after the other under that repo's lock, into two
 *     distinct paths (`addWorktree` paths are per run, never per sha);
 *   • a failure is PER PEER — `path: null` and a scrubbed `error`; the others still prepare.
 * Commits are fetched by `pull/N/head` and then by sha into the shared clone's object store — never
 * through FETCH_HEAD, which is one file per repository and would race between concurrent jobs.
 * Results are in request order. `cleanup()` removes every worktree that was made (idempotent, never
 * throws); the caller still runs `cleanupCloneCache` afterwards, as a single review does.
 */
export async function prepPeerWorktrees(
  peers: readonly PeerCheckoutRequest[],
  token: string = getGithubToken(),
): Promise<{ peers: PeerCheckout[]; cleanup: () => Promise<void> }> {
  const out: PeerCheckout[] = peers.map((p) => ({ ...p, path: null, repoCloneDir: null, error: null }));
  const groups = new Map<string, number[]>();
  peers.forEach((p, i) => {
    const key = `${p.owner}/${p.name}`;
    const list = groups.get(key) ?? [];
    list.push(i);
    groups.set(key, list);
  });
  await Promise.all(
    [...groups.values()].map(async (indexes) => {
      for (const i of indexes) {
        const p = peers[i]!;
        try {
          const wt = await prepWorktree(p.owner, p.name, p.number, p.headSha, token);
          out[i] = { ...out[i]!, path: wt.worktreePath, repoCloneDir: wt.repoCloneDir };
        } catch (err) {
          out[i] = { ...out[i]!, error: scrubGitError(err) };
        }
      }
    }),
  );
  let cleaned = false;
  const cleanup = async (): Promise<void> => {
    if (cleaned) return;
    cleaned = true;
    await Promise.all(
      out
        .filter((c) => c.path != null && c.repoCloneDir != null)
        .map((c) =>
          removeWorktreeLocked(c.owner, c.name, c.repoCloneDir!, c.path!).catch(() => {}),
        ),
    );
  };
  return { peers: out, cleanup };
}

export interface DefaultBranchRequest {
  owner: string;
  name: string;
  // The repo's default branch name; null = the remote's HEAD.
  branch: string | null;
}

export interface DefaultBranchCheckout extends DefaultBranchRequest {
  path: string | null;
  repoCloneDir: string | null;
  // The commit checked out, or null.
  sha: string | null;
  error: string | null;
}

/**
 * A read-only checkout of each repository's DEFAULT BRANCH tip — a ticket review's view of what its
 * MERGED members landed. One per repository (deduplicated by owner/name, case-insensitively), in
 * parallel across repositories, each under its own repo lock. The branch is fetched into a
 * NAMESPACED ref resolved inside the lock (never FETCH_HEAD, which is one file per repository), then
 * a per-run worktree is added at that commit. A failure is per repository. `cleanup()` removes every
 * worktree made (idempotent, never throws).
 */
export async function prepDefaultBranchCheckouts(
  repos: readonly DefaultBranchRequest[],
  token: string = getGithubToken(),
): Promise<{ checkouts: DefaultBranchCheckout[]; cleanup: () => Promise<void> }> {
  const seen = new Set<string>();
  const uniq = repos.filter((r) => {
    const k = `${r.owner}/${r.name}`.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const checkouts: DefaultBranchCheckout[] = await Promise.all(
    uniq.map(async (r): Promise<DefaultBranchCheckout> => {
      try {
        return await withRepoLock(`${r.owner}/${r.name}`, async () => {
          const dir = await ensureClone(r.owner, r.name, token);
          const sha = await fetchRefIntoClone({
            cloneDir: dir,
            owner: r.owner,
            name: r.name,
            token,
            remoteRef: r.branch ? `refs/heads/${r.branch}` : 'HEAD',
            destRef: 'refs/pierre/ticket-default-branch',
          });
          const path = await addWorktree(dir, sha, { owner: r.owner, name: r.name });
          return { ...r, path, repoCloneDir: dir, sha, error: null };
        });
      } catch (err) {
        return { ...r, path: null, repoCloneDir: null, sha: null, error: scrubGitError(err) };
      }
    }),
  );
  let cleaned = false;
  const cleanup = async (): Promise<void> => {
    if (cleaned) return;
    cleaned = true;
    await Promise.all(
      checkouts
        .filter((c) => c.path != null && c.repoCloneDir != null)
        .map((c) => removeWorktreeLocked(c.owner, c.name, c.repoCloneDir!, c.path!).catch(() => {})),
    );
  };
  return { checkouts, cleanup };
}

/** Recursively sum file sizes and track the most-recent mtime under `dir`. */
function walkSize(dir: string): { bytes: number; mtimeMs: number } {
  let bytes = 0;
  let mtimeMs = 0;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return { bytes, mtimeMs };
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    mtimeMs = Math.max(mtimeMs, st.mtimeMs);
    if (st.isDirectory()) {
      const sub = walkSize(full);
      bytes += sub.bytes;
      mtimeMs = Math.max(mtimeMs, sub.mtimeMs);
    } else {
      bytes += st.size;
    }
  }
  return { bytes, mtimeMs };
}

/**
 * Best-effort LRU eviction of the clone cache. Synchronous and never throws.
 * If the total size of all repo clones exceeds config.cloneCacheMaxBytes,
 * delete whole repo dirs oldest-mtime-first until back under the cap.
 *
 * ⚠ "In use" is `hasFreshWorktrees`, NOT "`.worktrees/` is non-empty". Under the old test a
 * SINGLE orphan left by a crashed run exempted its repo from eviction permanently, so the
 * cache grew past the cap with nothing to show for it. `now` is a parameter so a test can
 * age a worktree without touching the clock.
 */
export function cleanupCloneCache(now: number = Date.now()): void {
  try {
    if (!existsSync(config.cloneDir)) return;

    // Size + recency for each immediate child repo dir.
    const repos: { dir: string; bytes: number; mtimeMs: number }[] = [];
    let totalBytes = 0;
    for (const entry of readdirSync(config.cloneDir)) {
      const dir = join(config.cloneDir, entry);
      try {
        if (!statSync(dir).isDirectory()) continue;
      } catch {
        continue;
      }
      const { bytes, mtimeMs } = walkSize(dir);
      totalBytes += bytes;
      repos.push({ dir, bytes, mtimeMs });
    }

    if (totalBytes <= config.cloneCacheMaxBytes) return;

    // Evict least-recently-used first, skipping in-use clones.
    repos.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const repo of repos) {
      if (totalBytes <= config.cloneCacheMaxBytes) break;
      if (hasFreshWorktrees(repo.dir, now)) continue;
      try {
        rmSync(repo.dir, { recursive: true, force: true });
        totalBytes -= repo.bytes;
      } catch {
        /* couldn't delete this one — leave it and move on */
      }
    }
  } catch {
    /* cleanup is advisory; never let it break a review run */
  }
}

/** A bundle the clone cache will not take: one plain line for the reader (never git's raw output). */
export class BundleRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BundleRefusedError';
  }
}

/**
 * A READER'S BRANCH, FROM A GIT BUNDLE (docs/CLAUDE-REVIEW.md § Reviewing a local branch; docs/SECURITY.md §
 * Local branch reviews). Under the repo lock: the clone is made when missing, the BASE is fetched from GitHub
 * by its sha when the cache lacks it (a base GitHub does not have is refused), then the bundle's pack is indexed
 * with every object checked (`index-pack --strict`: fsck and links; hooks off; no FETCH_HEAD) and its ONE head
 * pinned as `destRef` — a LOCAL PINNED REF (review/local-refs.ts). The head must be
 * `headSha`. Nothing is pushed; no path from the request is read (the caller wrote the bundle to its own temp
 * file). Throws `BundleRefusedError` with a plain line, or the underlying error for a failure of ours.
 */
export async function fetchBundleIntoClone(
  owner: string,
  name: string,
  b: { bundlePath: string; baseSha: string; headSha: string; destRef: string },
  token: string | null,
): Promise<{ repoCloneDir: string }> {
  if (!/^[0-9a-f]{40}$/.test(b.baseSha) || !/^[0-9a-f]{40}$/.test(b.headSha)) throw new BundleRefusedError('The base and head must be commit ids.');
  if (!b.destRef.startsWith(LOCAL_PINNED_REF_PREFIX)) throw new Error('Not a local ref Ensemble keeps.');
  return withRepoLock(`${owner}/${name}`, async () => {
    const dir = existsSync(join(repoCloneDir(owner, name), '.git'))
      ? repoCloneDir(owner, name)
      : await ensureClone(owner, name, token ?? getGithubToken());
    if (!(await hasCommit(dir, b.baseSha))) {
      try {
        if (token == null) throw new Error('no token');
        await git(['-C', dir, 'fetch', '--no-tags', '--force', '--no-write-fetch-head', tokenizedUrl(owner, name, token), b.baseSha]);
      } catch {
        /* refused below */
      }
      if (!(await hasCommit(dir, b.baseSha))) {
        throw new BundleRefusedError(`The base commit ${b.baseSha.slice(0, 12)} is not on GitHub. Push the base branch, or review against a base GitHub has.`);
      }
    }
    let heads: string;
    try {
      ({ stdout: heads } = await execFileAsync('git', ['-C', dir, 'bundle', 'list-heads', b.bundlePath], { timeout: 30_000, maxBuffer: 1024 * 1024 }));
    } catch {
      throw new BundleRefusedError('The upload is not a git bundle.');
    }
    const list = heads
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [sha, ref] = l.split(/\s+/, 2);
        return { sha: sha ?? '', ref: ref ?? '' };
      });
    if (list.length !== 1 || list[0]!.sha !== b.headSha || !/^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/.test(list[0]!.ref)) {
      throw new BundleRefusedError('The bundle must carry exactly one branch, at the head commit it names.');
    }
    // THE PACK, CHECKED: the bundle's pack goes through `index-pack --fsck-objects` (every object fsck'd; a thin
    // pack's bases come from the clone, a blobless clone's from GitHub), then the head's objects must connect
    // (`rev-list --objects`, a blobless clone's missing blobs allowed). Not `git fetch <bundle>`: before git 2.46
    // a bundle fetch ignores fetch.fsckObjects.
    const offset = bundlePackOffset(b.bundlePath);
    if (offset == null) throw new BundleRefusedError('The upload is not a git bundle.');
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          'git',
          [...(token != null ? insteadOfArgs(token) : []), '-c', 'core.hooksPath=/dev/null', '-C', dir, 'index-pack', '--fsck-objects', '--fix-thin', '--stdin'],
          { stdio: ['pipe', 'ignore', 'pipe'] },
        );
        let stderr = '';
        const timer = setTimeout(() => child.kill('SIGKILL'), 300_000);
        child.stderr.on('data', (c: Buffer) => {
          if (stderr.length < 8192) stderr += c.toString('utf8');
        });
        child.on('error', reject);
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(Object.assign(new Error('index-pack failed'), { stderr }));
        });
        child.stdin.on('error', () => {});
        createReadStream(b.bundlePath, { start: offset }).pipe(child.stdin);
      });
    } catch (err) {
      const line = (err as { stderr?: string }).stderr?.split('\n').find((l) => /error|fatal/i.test(l))?.replace(/https:\/\/[^@\s]+@/g, 'https://') ?? '';
      throw new BundleRefusedError(`Ensemble could not read the bundle${line ? `: ${line.replace(/^(fatal|error):\s*/i, '').trim().slice(0, 200)}` : '.'}`);
    }
    try {
      await execFileAsync('git', ['-C', dir, 'rev-list', '--quiet', '--objects', '--missing=allow-promisor', b.headSha, '--not', b.baseSha], {
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
        timeout: 300_000,
        maxBuffer: 1024 * 1024,
      });
    } catch {
      throw new BundleRefusedError('The bundle is missing objects of the head commit.');
    }
    await git(['-C', dir, 'update-ref', b.destRef, b.headSha]).catch(() => {
      throw new BundleRefusedError('The bundle did not give the head commit it names.');
    });
    const { stdout } = await execFileAsync('git', ['-C', dir, 'rev-parse', '--verify', '--quiet', `${b.destRef}^{commit}`], { timeout: 10_000, maxBuffer: 1024 * 1024 }).catch(() => ({ stdout: '' }));
    if (stdout.trim() !== b.headSha) throw new BundleRefusedError('The bundle did not give the head commit it names.');
    return { repoCloneDir: dir };
  });
}

/**
 * Where a bundle's PACK starts (after its header: the signature, capabilities, prerequisites, refs and a blank
 * line), or null when the file is not a v2 / v3 bundle. Reads at most the first 1 MB.
 */
export function bundlePackOffset(path: string): number | null {
  let head: Buffer;
  try {
    const fd = openSync(path, 'r');
    try {
      head = Buffer.alloc(1024 * 1024);
      const n = readSync(fd, head, 0, head.length, 0);
      head = head.subarray(0, n);
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
  const text = head.toString('latin1');
  if (!text.startsWith('# v2 git bundle\n') && !text.startsWith('# v3 git bundle\n')) return null;
  const end = text.indexOf('\n\n');
  if (end < 0) return null;
  const pack = end + 2;
  return text.slice(pack, pack + 4) === 'PACK' ? pack : null;
}
