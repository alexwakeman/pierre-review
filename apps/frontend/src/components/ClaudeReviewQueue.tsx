// THE AI REVIEW TAB'S QUEUE AND OPEN ITEM (docs/FRONTEND.md § The AI Review tab → One queue, one open
// item). Every reviewable item — the AI's findings, other reviewers' threads, SonarCloud, CI — is ONE
// row in ONE of four groups (`lib/reviewQueue.ts`: Blocker, To fix, Your call, Done); picking a row
// opens it in the pane beside the list (under it when narrow), with the review chat docked under it.
//
// Rules:
//  - This screen is for reading: NO tick boxes and NO per-row buttons. A row is one real button.
//  - Source chips show only for a source with rows; "All" always.
//  - Done starts closed; every other group starts open.
//  - The open item's body is the item's existing card (`body`), drawn by the tab.
//  - The pane is the picked row while it is listed, else the first open row (`queueSelection`).
import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
  QUEUE_GROUP_LABEL,
  QUEUE_MARK_LABEL,
  QUEUE_SOURCE_FILTERS,
  QUEUE_SOURCE_LABEL,
  filterQueue,
  groupQueue,
  queueSourceCounts,
  type QueueGroup,
  type QueueItem,
  type QueueSource,
} from '../lib/reviewQueue.js';
import { initialOpenGroups, plainTitle, queueSelection } from '../lib/reviewTabQueue.js';
import type { ChatAbout } from './ClaudeReviewChat.js';
import { QueueGroupHeading, QueueGroupMark, QueueRow, cx, FOCUS_RING } from './ui/index.js';

/** One row of the review queue, with what its open item shows. */
export interface ReviewQueueEntry extends QueueItem {
  // "AI finding · Blocker · Impact", "Reviewer thread · 3 comments".
  kindLine: string;
  // The open item's body: the item's existing card, in its pane form.
  body: () => ReactNode;
  // What the docked chat is about (a finding of the chat's run can go with the question).
  chat: ChatAbout | null;
}

const rowDomId = (id: string): string => `review-queue-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`;

export function ReviewQueueView({
  entries: rawEntries,
  wide,
  chat,
  tools,
  emptyLine = 'Nothing to review.',
}: {
  entries: readonly ReviewQueueEntry[];
  // Side by side (the tab is wide enough); else the list, then the open item.
  wide: boolean;
  // The review chat, docked under the open item (null ⇒ no chat: no finished run to ask about).
  chat?: ((about: ChatAbout | null) => ReactNode) | null;
  // Under the list: the queue's own tools (Check threads, Copy all) and notes.
  tools?: ReactNode;
  emptyLine?: string;
}): JSX.Element {
  // Row titles are one line of plain words (`plainTitle`); the open item keeps the text as written.
  const entries = useMemo(() => rawEntries.map((e) => ({ ...e, title: plainTitle(e.title) })), [rawEntries]);
  const [source, setSource] = useState<QueueSource | 'all'>('all');
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<QueueGroup, boolean>>(initialOpenGroups);
  const paneRef = useRef<HTMLDivElement | null>(null);

  const counts = useMemo(() => queueSourceCounts(entries), [entries]);
  const chips = QUEUE_SOURCE_FILTERS.filter((s) => (counts[s] ?? 0) > 0);
  // A chip whose source emptied reads as All (derived, never written back).
  const effectiveSource: QueueSource | 'all' = source !== 'all' && (counts[source] ?? 0) > 0 ? source : 'all';
  const shown = useMemo(() => filterQueue(entries, effectiveSource), [entries, effectiveSource]);
  const selectedId = queueSelection(shown, picked);
  const selected = shown.find((e) => e.id === selectedId) ?? null;
  const groups = groupQueue(shown).filter((g) => g.items.length > 0);

  const pick = (id: string): void => {
    setPicked(id);
    // Stacked: bring the opened item into view under the list.
    if (!wide) requestAnimationFrame(() => paneRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };

  const list = (
    <div className="min-w-0 space-y-2" data-testid="review-queue">
      {chips.length > 0 && (
        <div role="group" aria-label="Show" className="flex flex-wrap items-center gap-1 px-3">
          {(['all', ...chips] as const).map((s) => {
            const on = effectiveSource === s;
            const n = s === 'all' ? entries.length : (counts[s] ?? 0);
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                onClick={() => setSource(s)}
                className={cx(
                  'inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-ui px-2 text-meta touch:h-9',
                  on ? 'bg-ui-accent-fill text-ui-on-accent' : 'bg-ui-raise text-ui-ink hover:bg-ui-hover',
                  FOCUS_RING,
                )}
              >
                {s === 'all' ? 'All' : QUEUE_SOURCE_LABEL[s]}
                <span className={on ? undefined : 'text-ui-mute'}>{n}</span>
              </button>
            );
          })}
        </div>
      )}
      {groups.length === 0 ? (
        <p className="px-3 text-meta text-ui-mute">{emptyLine}</p>
      ) : (
        <div className="space-y-1">
          {groups.map((g) => {
            const isOpen = open[g.group];
            const listId = `review-queue-group-${g.group}`;
            return (
              <div key={g.group}>
                <QueueGroupHeading
                  group={g.group}
                  count={g.items.length}
                  open={isOpen}
                  onToggle={() => setOpen((o) => ({ ...o, [g.group]: !o[g.group] }))}
                  controls={listId}
                />
                {isOpen && (
                  <ul id={listId} aria-label={QUEUE_GROUP_LABEL[g.group]} className="m-0 list-none p-0">
                    {g.items.map((e) => (
                      <li key={e.id}>
                        <QueueRow
                          id={rowDomId(e.id)}
                          item={e}
                          selected={e.id === selectedId}
                          onSelect={() => pick(e.id)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
      {tools != null && <div className="space-y-1.5 border-t border-ui-line px-3 pt-2 empty:hidden">{tools}</div>}
    </div>
  );

  const pane = (
    <div
      ref={paneRef}
      role="region"
      aria-label="Open item"
      className={cx('min-w-0 space-y-4', wide ? 'pt-1' : 'border-t border-ui-line pt-4')}
      data-testid="review-open-item"
    >
      {selected != null ? (
        <div className="space-y-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-ui-mute">
              <QueueGroupMark group={selected.group} />
              <span>{selected.kindLine}</span>
            </div>
            <h3 className="text-title font-semibold leading-snug text-ui-ink">{selected.title}</h3>
            {(selected.who != null || selected.mark != null) && (
              <div className="flex flex-wrap items-center gap-x-3 text-meta text-ui-mute">
                {selected.who != null && selected.who !== '' && <span>{selected.who}</span>}
                {selected.mark != null && <span className="text-ui-warn">{QUEUE_MARK_LABEL[selected.mark]}</span>}
              </div>
            )}
          </div>
          {selected.body()}
        </div>
      ) : null}
      {chat != null && chat(selected?.chat ?? null)}
    </div>
  );

  if (!wide) {
    return (
      <div className="space-y-4">
        {list}
        {pane}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-[minmax(20rem,32rem)_minmax(0,1fr)] gap-6">
      <div className="sticky top-0 max-h-[calc(100vh-4rem)] self-start overflow-y-auto border-r border-ui-line pb-2 pr-2">
        {list}
      </div>
      {pane}
    </div>
  );
}
