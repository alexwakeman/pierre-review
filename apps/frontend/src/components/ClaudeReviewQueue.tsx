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
//  - SAME ISSUE (`foldSameIssue`): items linked as one defect are ONE row, drawn as the set's lead with a
//    quiet "+2 same"; the open item lists the others under "Same issue", and pressing one shows THAT
//    member's own card (every action it has). A chip counts members and keeps a set with such a member.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { SameIssueEdge } from '@pierre-review/shared';
import {
  QUEUE_GROUP_LABEL,
  QUEUE_MARK_LABEL,
  QUEUE_SOURCE_FILTERS,
  QUEUE_SOURCE_LABEL,
  SAME_ISSUE_NOUN,
  filterQueueSets,
  foldSameIssue,
  groupQueue,
  queueSetSourceCounts,
  sameIssueCountLabel,
  type QueueGroup,
  type QueueItem,
  type QueueSource,
} from '../lib/reviewQueue.js';
import { initialOpenGroups, plainTitle, queueSelection } from '../lib/reviewTabQueue.js';
import type { ChatAbout } from './ClaudeReviewChat.js';
import { InfoButton } from './InfoModal.js';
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

const NO_EDGES: readonly SameIssueEdge[] = [];

/**
 * The open item's "Same issue" list: every OTHER member of its set — what it is, its title, who raised
 * it. Pressing one shows that member's own card in the pane.
 */
export function SameIssueList({
  members,
  onShow,
}: {
  members: ReadonlyArray<Pick<QueueItem, 'id' | 'source' | 'title' | 'who'>>;
  onShow: (id: string) => void;
}): JSX.Element {
  return (
    <section aria-label="Same issue" className="space-y-1" data-testid="same-issue">
      <div className="flex items-center gap-1">
        <h4 className="text-meta font-semibold text-ui-ink">Same issue</h4>
        {/* Where a link comes from: the review's own records, or the reviewer's word — never matched words. */}
        <InfoButton title="Same issue">
          <p>
            These items describe one defect. Ensemble links them only from the review itself: a finding and its thread, a
            finding raised again, a point several people made, or the reviewer saying so. A link the reviewer made is its
            reading, not a check. Ensemble never matches items by their words.
          </p>
        </InfoButton>
      </div>
      <ul className="m-0 list-none space-y-0.5 p-0">
        {members.map((m) => (
          <li key={m.id}>
            <button
              type="button"
              onClick={() => onShow(m.id)}
              className={cx(
                'flex w-full min-w-0 items-baseline gap-2 rounded-ui bg-transparent px-1 py-0.5 text-left text-meta hover:bg-ui-hover touch:min-h-10',
                FOCUS_RING,
              )}
            >
              <span className="shrink-0 text-ui-mute">{SAME_ISSUE_NOUN[m.source]}</span>
              <span className="min-w-0 flex-1 truncate text-ui-ink">{m.title}</span>
              {m.who != null && m.who !== '' && <span className="max-w-[35%] shrink-0 truncate text-ui-mute">{m.who}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const rowDomId = (id: string): string => `review-queue-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`;

export function ReviewQueueView({
  entries: rawEntries,
  sameIssue = NO_EDGES,
  wide,
  chat,
  tools,
  emptyLine = 'Nothing to review.',
}: {
  entries: readonly ReviewQueueEntry[];
  // The links between entries (shared `reviewSameIssueEdges` / `pointSameIssueEdges`); none ⇒ a row each.
  sameIssue?: readonly SameIssueEdge[];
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
  // A member of the open set picked from its "Same issue" list (null ⇒ the lead).
  const [member, setMember] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<QueueGroup, boolean>>(initialOpenGroups);
  const paneRef = useRef<HTMLDivElement | null>(null);

  const sets = useMemo(() => foldSameIssue(entries, sameIssue), [entries, sameIssue]);
  const counts = useMemo(() => queueSetSourceCounts(sets), [sets]);
  const chips = QUEUE_SOURCE_FILTERS.filter((s) => (counts[s] ?? 0) > 0);
  // A chip whose source emptied reads as All (derived, never written back).
  const effectiveSource: QueueSource | 'all' = source !== 'all' && (counts[source] ?? 0) > 0 ? source : 'all';
  const shown = useMemo(() => filterQueueSets(sets, effectiveSource), [sets, effectiveSource]);
  // A row is picked by any member's id (a set's lead can change as states change).
  const pickedSet = picked != null ? shown.find((s) => s.members.some((m) => m.id === picked)) : undefined;
  const selectedId = queueSelection(shown, pickedSet?.id ?? null);
  const selectedSet = shown.find((s) => s.id === selectedId) ?? null;
  // The member the pane shows: the one picked from "Same issue" while it is in the open set, else the lead.
  const selected = selectedSet?.members.find((m) => m.id === member) ?? selectedSet?.lead ?? null;
  const groups = groupQueue(shown).filter((g) => g.items.length > 0);

  // `showMember`: open that member's own card (a "Same issue" press, or "Open in AI Review" from the fix).
  const pick = (id: string, showMember = false): void => {
    setPicked(id);
    setMember(showMember ? id : null);
    // Stacked: bring the opened item into view under the list.
    if (!wide) requestAnimationFrame(() => paneRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };

  const list = (
    <div className="min-w-0 space-y-2" data-testid="review-queue">
      {chips.length > 0 && (
        <div role="group" aria-label="Show" className="flex flex-wrap items-center gap-1 px-3">
          {(['all', ...chips] as const).map((s) => {
            const on = effectiveSource === s;
            const n = s === 'all' ? sets.length : (counts[s] ?? 0);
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
                    {g.items.map((set) => (
                      <li key={set.id}>
                        <QueueRow
                          id={rowDomId(set.id)}
                          item={set.lead}
                          sameLabel={sameIssueCountLabel(set)}
                          selected={set.id === selectedId}
                          onSelect={() => pick(set.id)}
                        />
                        {/* Each other member keeps its own anchor (`review-queue-<key>`), so "Open in AI Review"
                            from the fix picker opens THAT member's card. Not a tab stop: the row is. */}
                        {set.members.slice(1).map((m) => (
                          <span key={m.id} id={rowDomId(m.id)} className="sr-only" aria-hidden="true">
                            <button type="button" tabIndex={-1} onClick={() => pick(m.id, true)} />
                          </span>
                        ))}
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
          {selectedSet != null && selectedSet.members.length > 1 && (
            <SameIssueList
              members={selectedSet.members.filter((m) => m.id !== selected.id)}
              onShow={(id) => pick(id, true)}
            />
          )}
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
