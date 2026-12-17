// THE CODE TAB'S COPY, KEPT UP TO DATE (docs/BACKEND.md § The repo Code tab).
//
// When sync sees a repository's default branch move (sync/branch-status.ts, after its transaction),
// Ensemble's copy in the clone cache fetches the new commit in the background, so the next Code tab
// open lists the files at once instead of answering `preparing`.
//
//   • ONLY A REPOSITORY ENSEMBLE ALREADY HAS A COPY OF. A first copy is still made on the reader's
//     first open of the tab (or by a review): sync never clones a repository nobody looked at.
//   • BLOBLESS: commits and trees only (`prepareDefaultBranch`), no file contents. A file body still
//     comes on the reader's click.
//   • ONE AT A TIME, the newest head per repository wins (a queued older one is replaced), under the
//     repository's lock like every clone-cache write. A head the copy already has costs nothing.
//   • NEVER FATAL, never awaited by sync: a failure is logged and dropped; the tab copies on open.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getAccessToken } from '../auth/account.js';
import { repoCloneDir } from '../review/clone-manager.js';
import { gitReason, hasCommitLocally, prepareDefaultBranch, type BrowseRepo } from './browse.js';

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

export interface RefreshInput {
  accountId: number;
  repoId: number;
  owner: string;
  name: string;
  /** The default branch's name, as synced (null = the remote's HEAD). */
  branch: string | null;
  /** The new default-branch head. */
  headSha: string;
}

/** Seams for tests; production passes nothing. */
export interface RefreshDeps {
  cloneDirOf: (owner: string, name: string) => string;
  hasCommit: (dir: string, sha: string) => Promise<boolean>;
  token: (accountId: number) => Promise<string>;
  prepare: (repo: BrowseRepo, token: string) => Promise<string>;
  log?: { info: (msg: string) => void; warn: (msg: string) => void };
}

export const REFRESH_DEFAULTS: RefreshDeps = {
  cloneDirOf: repoCloneDir,
  hasCommit: hasCommitLocally,
  token: getAccessToken,
  prepare: prepareDefaultBranch,
};

const queue = new Map<string, { input: RefreshInput; deps: RefreshDeps }>();
let draining: Promise<void> | null = null;

/** Tests: resolves once the queue is empty. */
export async function whenRefreshIdle(): Promise<void> {
  while (draining != null) await draining;
}

/** Tests only. */
export function resetRefreshQueue(): void {
  queue.clear();
}

/**
 * Sync saw the default branch at `headSha`. Queues a background fetch of that commit into Ensemble's
 * copy, when there is a copy. Returns at once; never throws.
 */
export function noteDefaultBranchHeadForCode(input: RefreshInput, deps: RefreshDeps = REFRESH_DEFAULTS): void {
  try {
    if (!SHA.test(input.headSha)) return;
    if (!existsSync(join(deps.cloneDirOf(input.owner, input.name), '.git'))) return;
    queue.set(`${input.owner}/${input.name}`.toLowerCase(), { input, deps });
    if (draining == null) {
      draining = drain().finally(() => {
        draining = null;
      });
    }
  } catch {
    /* a refresh is a nicety */
  }
}

async function drain(): Promise<void> {
  for (;;) {
    const next = queue.entries().next();
    if (next.done === true) return;
    const [key, { input, deps }] = next.value;
    queue.delete(key);
    await refreshOne(input, deps);
  }
}

async function refreshOne(input: RefreshInput, deps: RefreshDeps): Promise<void> {
  const full = `${input.owner}/${input.name}`;
  try {
    const dir = deps.cloneDirOf(input.owner, input.name);
    // Evicted since it was queued (the cache's size cap): the next open copies it afresh.
    if (!existsSync(join(dir, '.git'))) return;
    if (await deps.hasCommit(dir, input.headSha)) return;
    const token = await deps.token(input.accountId);
    const repo: BrowseRepo = {
      id: input.repoId,
      owner: input.owner,
      name: input.name,
      branch: input.branch,
      storedSha: input.headSha,
    };
    const got = await deps.prepare(repo, token);
    deps.log?.info(`code tab: ${full} copy updated to ${got.slice(0, 7)}`);
  } catch (err) {
    deps.log?.warn(`code tab: updating ${full}'s copy failed (non-fatal): ${gitReason(err)}`);
  }
}
