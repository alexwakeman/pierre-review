import { useEffect } from 'react';
import { branchUpdateNoteText } from '../lib/branchUpdate.js';
import { BRANCH_UPDATE_DONE_MS, useBranchUpdates } from '../store/branchUpdates.js';
import { HeaderToast, ToastList, ToastRow } from './HeaderToasts.js';
import { CheckIcon, CloseIcon, RebaseIcon, WarningIcon } from './Icons.js';

// THE BRANCH UPDATES TOAST (store/branchUpdates.ts): a circle in the ONE cluster while the reader's
// "Rebase on main" / "Merge main in" runs, then what happened. A finished update clears itself after
// a few seconds; a failed one stays, with GitHub's or the server's reason, until dismissed.
export function BranchUpdateToast(): JSX.Element | null {
  const entries = useBranchUpdates((s) => s.entries);
  const clear = useBranchUpdates((s) => s.clear);

  // Each finished (not failed) entry leaves on its own timer.
  const doneIds = entries.filter((e) => e.state === 'done').map((e) => e.id).join(',');
  useEffect(() => {
    if (doneIds === '') return;
    const timers = doneIds.split(',').map((id) => window.setTimeout(() => clear(Number(id)), BRANCH_UPDATE_DONE_MS));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [doneIds, clear]);

  if (entries.length === 0) return null;
  const running = entries.filter((e) => e.state === 'running');
  const failed = entries.filter((e) => e.state === 'failed');
  const only = entries.length === 1 ? entries[0] : undefined;
  const label = only != null ? branchUpdateNoteText(only) : 'Branch updates';
  const summary =
    only != null
      ? undefined
      : [
          running.length > 0 ? `${running.length} running` : null,
          failed.length > 0 ? `${failed.length} failed` : null,
        ]
          .filter((x) => x != null)
          .join(' · ') || 'done';

  return (
    <HeaderToast
      testId="branch-update-toast"
      tone="merge"
      label={label}
      icon={<RebaseIcon size={13} />}
      summary={summary}
      count={running.length}
      alert={failed.length > 0}
      // A running update keeps its circle; the finished ones can go.
      onDismiss={running.length === entries.length ? undefined : () => clear()}
      dismissLabel="Dismiss the branch updates card"
    >
      <ToastList>
        {entries.map((e) => (
          <ToastRow key={e.id}>
            <div className="flex items-start gap-2" data-testid="branch-update-row">
              {e.state === 'done' ? (
                <CheckIcon size={11} className="mt-0.5 shrink-0 text-ui-success" />
              ) : e.state === 'failed' ? (
                <WarningIcon size={11} className="mt-0.5 shrink-0 text-ui-danger" />
              ) : (
                <span className="mt-0.5 inline-block h-2.5 w-2.5 shrink-0 animate-spin rounded-full border-2 border-ui-line border-t-ui-ink" />
              )}
              <div className="min-w-0 flex-1">
                <span className="block font-medium text-ui-ink">
                  {branchUpdateNoteText(e)}
                  {e.state === 'running' ? '…' : ''}
                </span>
                {e.error != null && <span className="mt-0.5 block text-ui-danger">{e.error}</span>}
              </div>
              {e.state !== 'running' && (
                <button
                  type="button"
                  onClick={() => clear(e.id)}
                  aria-label={`Dismiss the update of #${e.prNumber}`}
                  className="hit shrink-0 rounded-ui p-0.5 text-ui-mute hover:text-ui-ink"
                >
                  <CloseIcon size={10} />
                </button>
              )}
            </div>
          </ToastRow>
        ))}
      </ToastList>
    </HeaderToast>
  );
}
