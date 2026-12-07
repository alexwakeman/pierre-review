import type { PrMergeOptions } from '@pierre-review/shared';

// BRING A PR'S BRANCH UP TO DATE WITH ITS BASE (docs/FRONTEND.md § Updating a branch): "Rebase on
// main" and "Merge main in", offered on their own — under "Show actions" on the PR pane, in the Open
// PRs row menu and in the Pending row menu — never inside the Merge panel.
//
// ⚠ ONLY THE LIVE MERGE OPTIONS CAN SAY THE BRANCH IS BEHIND. The synced `mergeStateStatus` reads
// `behind` only where branch protection REQUIRES an up-to-date branch; everywhere else a PR twenty
// commits behind syncs as clean / blocked / unstable. So every surface asks `GET
// /api/prs/:id/merge-options` — and only after a CLICK (the menu opening, "Show actions"), never on
// mount: nothing on Open PRs or Pending may fetch to paint.
//
// ⚠ THE BASE IS NAMED, NEVER ASSUMED TO BE "main". The update brings in the PR's BASE branch, which
// for a stacked PR is another PR's branch.

export type BranchUpdateStrategy = 'rebase' | 'merge';

export type BranchUpdateOffer =
  /** The live answer is not in yet. */
  | { kind: 'checking' }
  /** The live answer could not be read. */
  | { kind: 'unknown' }
  /** Nothing to offer: up to date, conflicting (an update cannot fix that), or queued. */
  | { kind: 'none'; why: 'current' | 'conflicts' | 'queued'; baseRef: string }
  | {
      kind: 'offer';
      baseRef: string;
      /** Commits the head is behind the base; 0 when GitHub did not say how many. */
      behindBy: number;
      /** Rebase is offered only where the server can do it (`canRebaseUpdate`). */
      strategies: readonly BranchUpdateStrategy[];
    };

/** What a surface may offer, from the live merge-options read. Pure. */
export function branchUpdateOffer(read: {
  options: PrMergeOptions | undefined;
  isLoading: boolean;
  isError: boolean;
}): BranchUpdateOffer {
  const o = read.options;
  if (o == null) return read.isError ? { kind: 'unknown' } : read.isLoading ? { kind: 'checking' } : { kind: 'unknown' };
  // `canUpdateBranch` is the server's "behind AND not conflicting". A PR GitHub's merge queue holds
  // is the queue's to land; a new head would eject it.
  if (o.mergeQueue?.inQueue === true) return { kind: 'none', why: 'queued', baseRef: o.baseRef };
  if (o.conflicts) return { kind: 'none', why: 'conflicts', baseRef: o.baseRef };
  if (!o.canUpdateBranch) return { kind: 'none', why: 'current', baseRef: o.baseRef };
  return {
    kind: 'offer',
    baseRef: o.baseRef,
    behindBy: Math.max(0, o.behindBy),
    strategies: o.canRebaseUpdate ? ['rebase', 'merge'] : ['merge'],
  };
}

/** The verb on the button / menu item: "Rebase on main", "Merge main in". */
export function branchUpdateLabel(strategy: BranchUpdateStrategy, baseRef: string): string {
  return strategy === 'rebase' ? `Rebase on ${baseRef}` : `Merge ${baseRef} in`;
}

/** "3 commits behind main" — or "Behind main" when GitHub gave no count. */
export function behindText(behindBy: number, baseRef: string): string {
  return behindBy > 0 ? `${behindBy} commit${behindBy === 1 ? '' : 's'} behind ${baseRef}` : `Behind ${baseRef}`;
}

/** The toast's line for one update. */
export function branchUpdateNoteText(n: {
  prNumber: number;
  baseRef: string;
  strategy: BranchUpdateStrategy;
  state: 'running' | 'done' | 'failed';
}): string {
  if (n.state === 'failed') return `Couldn’t update #${n.prNumber}`;
  if (n.state === 'running') {
    return n.strategy === 'rebase' ? `Rebasing #${n.prNumber} on ${n.baseRef}` : `Merging ${n.baseRef} into #${n.prNumber}`;
  }
  return n.strategy === 'rebase' ? `Rebased #${n.prNumber} on ${n.baseRef}` : `Merged ${n.baseRef} into #${n.prNumber}`;
}
