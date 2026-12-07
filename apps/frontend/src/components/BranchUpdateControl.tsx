import { useState } from 'react';
import { useIsMutating, useQueryClient } from '@tanstack/react-query';
import { usePrArmedIntent } from '../hooks/useAutoMerge.js';
import { startBranchUpdate, updateBranchMutationKey, useMergeOptions } from '../hooks/usePrWrites.js';
import { behindText, branchUpdateLabel, branchUpdateOffer } from '../lib/branchUpdate.js';
import { CaretIcon, MergeIcon, RebaseIcon } from './Icons.js';
import { Button } from './ui/index.js';

// UPDATE THE BRANCH FROM ITS BASE (lib/branchUpdate.ts): "Rebase on main" and "Merge main in" as two
// buttons of their own, never inside the Merge panel. Shown only when the live merge options say
// the base has commits the branch lacks; hidden on a conflict (an update cannot fix that, and the
// conflict row offers the resolver), while GitHub's merge queue holds the PR, and while a "merge
// when ready" intent is armed (the watcher brings the branch up to date itself, and a new head from
// here would disarm it).
//
// ⚠ NOTHING HERE FETCHES ON MOUNT UNLESS THE MOUNT IS A CLICK. `eager` is for the PR pane's actions
// row, which mounts only after "Show actions". Everywhere else (a Pending card) it starts as one
// collapsed "Update branch" button and the press buys the live read.
//
// The caller gates on push access and an open PR (HIDE, never disable); the route re-checks both.
export function BranchUpdateControl({
  prId,
  prNumber,
  eager = false,
}: {
  prId: number;
  prNumber: number;
  /** Read the live merge options at once (the mount itself was a click). */
  eager?: boolean;
}): JSX.Element | null {
  const qc = useQueryClient();
  const [open, setOpen] = useState(eager);
  const read = useMergeOptions(prId, open);
  const updating = useIsMutating({ mutationKey: updateBranchMutationKey(prId) }) > 0;
  const armed = usePrArmedIntent(prId) != null;
  if (armed) return null;
  if (!open) {
    return (
      <Button size="sm" onClick={() => setOpen(true)} icon={<RebaseIcon size={13} />}>
        Update branch
        <CaretIcon />
      </Button>
    );
  }
  if (updating) {
    return <span className="text-meta text-ui-mute">Updating the branch…</span>;
  }
  const offer = branchUpdateOffer({
    options: read.data,
    isLoading: read.isLoading,
    isError: read.isError,
  });
  if (offer.kind === 'checking') {
    return eager ? null : <span className="text-meta text-ui-faint">Checking for new commits…</span>;
  }
  if (offer.kind === 'unknown') {
    return eager ? null : <span className="text-meta text-ui-danger">Couldn’t check the base branch.</span>;
  }
  if (offer.kind === 'none') {
    // On the pane there is simply nothing to offer. On a card the reader pressed "Update branch",
    // so say why nothing follows.
    if (eager || offer.why === 'queued') return null;
    return (
      <span className="text-meta text-ui-mute">
        {offer.why === 'conflicts'
          ? `It conflicts with ${offer.baseRef}. Resolve the conflicts first.`
          : `Already up to date with ${offer.baseRef}.`}
      </span>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="branch-update-control">
      <span className="text-meta text-ui-mute">{behindText(offer.behindBy, offer.baseRef)}</span>
      {offer.strategies.map((strategy) => (
        <Button
          key={strategy}
          size="sm"
          icon={strategy === 'rebase' ? <RebaseIcon size={13} /> : <MergeIcon size={13} />}
          onClick={() => void startBranchUpdate(qc, { id: prId, number: prNumber }, strategy, offer.baseRef)}
          title={
            strategy === 'rebase'
              ? `Replay this branch's commits on top of ${offer.baseRef} (rewrites the branch)`
              : `Add a merge commit that brings ${offer.baseRef} into this branch`
          }
        >
          {branchUpdateLabel(strategy, offer.baseRef)}
        </Button>
      ))}
    </div>
  );
}
