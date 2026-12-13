import { useId, useMemo, useState, type ReactNode } from 'react';
import { AI_FIX_REVIEW_ITEM_LABELS, aiRunProviderName, type AiFix, type PrDetail } from '@pierre-review/shared';
import {
  LEDGER_GROUP_LABEL,
  LEDGER_GROUP_ORDER,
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

const GROUP_MARK: Record<LedgerGroup, { icon: ReactNode; ink: string }> = {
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
  diffFiles: DiffFile[];
  /** The diff's heading words ("1 file changed", "Fixes on top of the merge · 2 files"). */
  diffTitle: ReactNode;
}): JSX.Element {
  const by = aiRunProviderName(fix);
  const [picked, setPicked] = useState<string | null>(null);
  const openInReview = useOpenInReview(pr);
  const listId = useId();
  const row = ledger.rows.find((r) => r.ref === picked) ?? null;
  const summaries = useMemo(() => new Map((fix.changeReport?.changes ?? []).map((c) => [c.path, c])), [fix.changeReport]);
  const files = row == null ? diffFiles : diffFiles.filter((f) => row.files.includes(f.path));
  const anchors = row != null ? reviewAnchors(row, fix) : null;

  return (
    <div data-testid="ai-fix-ledger" className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div id={listId} className="min-w-0 rounded-ui bg-ui-surface py-1">
        {LEDGER_GROUP_ORDER.filter((g) => ledger.counts[g] > 0).map((g) => (
          <section key={g} aria-label={LEDGER_GROUP_LABEL[g]} data-ledger-group={g} className="py-1">
            <h4 className="flex min-h-7 items-center gap-2 px-3 text-meta">
              <GroupMark group={g} />
              <span className="font-semibold text-ui-ink">{LEDGER_GROUP_LABEL[g]}</span>
              <span className="text-ui-mute">{ledger.counts[g]}</span>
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
                        </span>
                        {r.who != null && <span className="max-w-[35%] shrink-0 truncate text-meta leading-5 text-ui-mute">{r.who}</span>}
                      </button>
                    </li>
                  );
                })}
            </ul>
          </section>
        ))}
      </div>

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
        {row != null && row.group !== 'fixed' && (
          <p data-testid="ai-fix-ledger-nochange" className="rounded-ui bg-ui-surface p-2.5 text-body text-ui-ink">
            {row.group === 'left_on_purpose'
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
        {row == null && diffFiles.length === 0 && <p className="text-meta text-ui-mute">No files changed.</p>}
      </section>
    </div>
  );
}
