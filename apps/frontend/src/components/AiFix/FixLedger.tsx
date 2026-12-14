import { useId, useMemo, useState, type ReactNode } from 'react';
import { AI_FIX_REVIEW_ITEM_LABELS, aiRunProviderName, type AiFix, type PrDetail } from '@pierre-review/shared';
import {
  LEDGER_GROUP_LABEL,
  LEDGER_GROUP_ORDER,
  LEDGER_RUNNING_ORDER,
  plainText,
  type FixLedger as Ledger,
  type LedgerGroup,
  type LedgerRow,
} from '../../lib/aiFixView.js';
import { DiffWrapToggle, FileDiffView, type DiffFile } from '../diff/FileDiffView.js';
import { CheckIcon, ExternalLinkIcon, SkipIcon, WarningIcon, YourCallMarkIcon } from '../Icons.js';
import { InfoButton } from '../InfoModal.js';
import { cx, FOCUS_RING } from '../ui/cx.js';
import { useOpenInReview } from './FixReport.js';

// THE RECEIPT (docs/FRONTEND.md § The AI Fix tab → Finished): every item the fix was asked about, in ONE
// of the groups `fixLedger` folds from the agent's validated report — Fixed, Left on purpose (with the
// agent's reason), Nothing reported, Left out (over the prompt budget) — as plain words; and beside it
// the DIFF. Picking a fixed item shows only its files with what the agent says it changed in each; an
// item with no change says so. With nothing picked the pane shows the whole diff. The report is the
// agent's SELF-REPORT; the diff is what actually changed.
//
// THE SAME PART DRAWS THE RUNNING FIX (`ledger.running`): Working on · Fixed · Left on purpose · Waiting · Left
// out, from what the agent says per item while it works (`session.fixProgress`), with no diff pane. A finished
// fix with no report for an item shows what the agent said during the run, marked so (`row.said`).

const GROUP_MARK: Record<LedgerGroup, { icon: ReactNode; ink: string }> = {
  working: { icon: <span className="decorative-mark h-1.5 w-1.5 animate-pulse rounded-full bg-ai-signal-fill" />, ink: 'text-ui-ink' },
  waiting: { icon: <span className="decorative-mark h-1.5 w-1.5 rounded-full bg-ui-faint" />, ink: 'text-ui-mute' },
  fixed: { icon: <CheckIcon size={11} />, ink: 'text-ui-success' },
  left_on_purpose: { icon: <SkipIcon size={11} />, ink: 'text-ui-warn' },
  nothing_reported: { icon: <YourCallMarkIcon size={10} />, ink: 'text-ui-mute' },
  left_out: { icon: <WarningIcon size={11} />, ink: 'text-ui-mute' },
};

function GroupMark({ group }: { group: LedgerGroup }): JSX.Element {
  const m = GROUP_MARK[group];
  return (
    <span aria-hidden className={cx('inline-flex w-3 shrink-0 items-center justify-center', m.ink)}>
      {m.icon}
    </span>
  );
}

/** A finding's anchor in the AI Review tab (its card id), or a thread's queue row. */
function reviewAnchors(row: LedgerRow, fix: AiFix): string[] | null {
  const it = (fix.reviewItems ?? []).find((i) => i.ref === row.ref);
  if (it == null) return null;
  if ((it.kind === 'finding' || it.kind === 'earlier_finding') && it.findingId != null) {
    return [`review-queue-finding-${it.findingId}`, `claude-finding-${it.findingId}`];
  }
  if (it.kind === 'thread' && it.threadId != null) return [`review-queue-thread-${it.threadId}`];
  return null;
}

export function FixLedger({
  pr,
  fix,
  ledger,
  diffFiles,
  diffTitle,
}: {
  pr: PrDetail;
  fix: AiFix;
  ledger: Ledger;
  /** null ⇒ the list alone (a running fix, a failed or stopped one). */
  diffFiles: DiffFile[] | null;
  /** The diff's heading words ("1 file changed", "Fixes on top of the merge · 2 files"). */
  diffTitle?: ReactNode;
}): JSX.Element {
  const by = aiRunProviderName(fix);
  const [picked, setPicked] = useState<string | null>(null);
  const openInReview = useOpenInReview(pr);
  const listId = useId();
  const row = ledger.rows.find((r) => r.ref === picked) ?? null;
  const summaries = useMemo(() => new Map((fix.changeReport?.changes ?? []).map((c) => [c.path, c])), [fix.changeReport]);
  const listOnly = ledger.running || diffFiles == null;
  const files = diffFiles == null ? [] : row == null ? diffFiles : diffFiles.filter((f) => row.files.includes(f.path));
  const anchors = row != null ? reviewAnchors(row, fix) : null;
  const order = ledger.running ? LEDGER_RUNNING_ORDER : LEDGER_GROUP_ORDER;

  return (
    <div
      data-testid="ai-fix-ledger"
      data-ledger-state={ledger.running ? 'running' : 'finished'}
      className={cx(!listOnly && 'grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]')}
    >
      <div id={listId} className={cx('min-w-0 rounded-ui bg-ui-surface py-1', ledger.running && 'max-h-80 overflow-y-auto')}>
        {order.filter((g) => ledger.counts[g] > 0).map((g, gi) => (
          <section key={g} aria-label={LEDGER_GROUP_LABEL[g]} data-ledger-group={g} className="py-1">
            <h4 className="flex min-h-7 items-center gap-2 px-3 text-meta">
              <GroupMark group={g} />
              <span className="font-semibold text-ui-ink">{LEDGER_GROUP_LABEL[g]}</span>
              <span className="text-ui-mute">{ledger.counts[g]}</span>
              {ledger.running && gi === 0 && (
                <InfoButton title="While it runs">
                  <p>{by} says how each item goes while it works. This is what it says, not a checked result.</p>
                  <p>Its report at the end is the record, and replaces these.</p>
                </InfoButton>
              )}
              {g === 'nothing_reported' && (
                <InfoButton title="Nothing reported">
                  <p>{by} saw these items but its report does not say it changed anything for them, or why it left them.</p>
                  <p>The diff is what actually changed. Check it before you push.</p>
                </InfoButton>
              )}
              {g === 'left_out' && (
                <InfoButton title="Left out">
                  <p>These review items did not fit in what {by} was sent, so it never saw them.</p>
                </InfoButton>
              )}
            </h4>
            <ul className="m-0 list-none p-0">
              {ledger.rows
                .filter((r) => r.group === g)
                .map((r) => {
                  if (listOnly) {
                    return (
                      <li key={r.ref} data-ledger-row={r.ref} className="flex min-h-[28px] min-w-0 items-start gap-2 px-3 py-1 text-body">
                        <GroupMark group={g} />
                        <span className="shrink-0 font-mono text-meta leading-5 text-ui-mute">{r.ref}</span>
                        <span className="min-w-0 flex-1">
                          <span className={cx('block break-words', g === 'waiting' || g === 'nothing_reported' || g === 'left_out' ? 'text-ui-mute' : 'text-ui-ink')}>{r.title}</span>
                          {r.reason != null && <span className="block text-meta text-ui-ink">{r.reason}</span>}
                          {!ledger.running && r.said && <SaidMark />}
                        </span>
                        {r.who != null && <span className="max-w-[35%] shrink-0 truncate text-meta leading-5 text-ui-mute">{r.who}</span>}
                      </li>
                    );
                  }
                  const sel = r.ref === picked;
                  return (
                    <li key={r.ref} className={cx(sel ? 'bg-ui-sel' : 'hover:bg-ui-hover')}>
                      <button
                        type="button"
                        aria-current={sel ? 'true' : undefined}
                        onClick={() => setPicked(sel ? null : r.ref)}
                        className={cx('flex min-h-[30px] w-full min-w-0 items-start gap-2 px-3 py-1 text-left text-body touch:min-h-10', FOCUS_RING)}
                      >
                        <GroupMark group={g} />
                        <span className="shrink-0 font-mono text-meta leading-5 text-ui-mute">{r.ref}</span>
                        <span className="min-w-0 flex-1">
                          <span className={cx('block break-words', g === 'fixed' || g === 'left_on_purpose' ? 'text-ui-ink' : 'text-ui-mute')}>{r.title}</span>
                          {r.reason != null && <span className="block text-meta text-ui-ink">{r.reason}</span>}
                          {r.said && <SaidMark />}
                        </span>
                        {r.who != null && <span className="max-w-[35%] shrink-0 truncate text-meta leading-5 text-ui-mute">{r.who}</span>}
                      </button>
                    </li>
                  );
                })}
            </ul>
          </section>
        ))}
        {!ledger.running && ledger.said > 0 && (
          <p data-testid="ai-fix-ledger-said" className="flex items-center gap-1 px-3 pb-1 pt-1.5 text-meta text-ui-mute">
            No report for {ledger.said === 1 ? '1 item' : `${ledger.said} items`}: shown as said during the run.
            <InfoButton title="Said during the run">
              <p>{by} said how these items went while it worked, but its report does not cover them. That is its word, not a checked result.</p>
              <p>The diff is what actually changed. Check it before you push.</p>
            </InfoButton>
          </p>
        )}
      </div>

      {!listOnly && (
      <section aria-label="The changes" data-testid="ai-fix-changes" className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-meta text-ui-mute">
          {row == null ? (
            <span>{diffTitle}</span>
          ) : (
            <span className="flex min-w-0 flex-wrap items-center gap-x-2">
              <span className="font-semibold text-ui-ink">
                {row.ref} · {AI_FIX_REVIEW_ITEM_LABELS[row.kind]}
              </span>
              <button type="button" className={cx('hit text-ui-accent hover:underline', FOCUS_RING)} onClick={() => setPicked(null)}>
                Show every change
              </button>
              {anchors != null && (
                <button
                  type="button"
                  className={cx('hit inline-flex items-center gap-1 text-ui-accent hover:underline', FOCUS_RING)}
                  onClick={() => openInReview(anchors)}
                >
                  Open in AI Review <ExternalLinkIcon size={11} />
                </button>
              )}
            </span>
          )}
          {files.length > 0 && <DiffWrapToggle />}
        </div>
        {row != null && (row.group !== 'fixed' || row.said) && (
          <p data-testid="ai-fix-ledger-nochange" className="rounded-ui bg-ui-surface p-2.5 text-body text-ui-ink">
            {row.said && row.group === 'fixed'
              ? `${by} said during the run that it fixed this. No report says which files changed.`
              : row.group === 'left_on_purpose'
              ? `No change, on purpose. ${row.reason ?? ''}`.trim()
              : row.group === 'left_out'
                ? `No change. It did not fit in what ${by} was sent.`
                : 'No change for this item. The agent reported nothing about it.'}
          </p>
        )}
        {files.length > 0 && (
          <div className="space-y-2">
            {files.map((f) => {
              const c = summaries.get(f.path);
              return (
                <div key={f.path}>
                  <div className="overflow-hidden rounded-ui bg-ui-surface text-ui-ink">
                    <FileDiffView files={[f]} />
                  </div>
                  <p className="mt-1 text-meta text-ui-ink">
                    {c?.refs.length ? <span className="font-medium">Fixes {c.refs.join(', ')}. </span> : null}
                    {c?.summary ? plainText(c.summary) : <span className="text-ui-mute">No summary reported.</span>}
                  </p>
                </div>
              );
            })}
          </div>
        )}
        {row == null && files.length === 0 && <p className="text-meta text-ui-mute">No files changed.</p>}
      </section>
      )}
    </div>
  );
}

/** A row whose group is only what the agent said during the run (no report covers it). */
function SaidMark(): JSX.Element {
  return <span className="block text-meta text-ui-mute">Said during the run</span>;
}
