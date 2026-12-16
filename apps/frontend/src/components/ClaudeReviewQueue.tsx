// THE AI REVIEW TAB'S QUEUE AND OPEN ITEM (docs/FRONTEND.md § The AI Review tab → One queue, one open
// item). Every reviewable item — the AI's findings, other reviewers' threads, SonarCloud, CI — is ONE
// row in ONE of five groups (`lib/reviewQueue.ts`: Blocker, To fix, Question, Minor, Done); picking a
// row opens it in the pane beside the list (under it when narrow). The review chat is NOT here: it is
// its own full-width section of the tab, under this block; an open AI finding carries "Add to chat".
//
// Rules:
//  - This screen is for reading: NO tick boxes and NO per-row buttons. A row is one real button.
//  - Source chips show only when the queue holds TWO or more sources (then "All" and one per source
//    with rows); one source has nothing to filter.
//  - Rows sit indented under their group heading.
//  - A row's "who" names a person or a bot, never the reader's own AI run (the tab passes null).
//  - WIDE: the list and the open item share ONE FIXED HEIGHT (`QUEUE_BLOCK_HEIGHT`), each scrolling on
//    its own, so what sits under them (the chat, CI, SonarCloud) never moves when another item opens. NARROW:
//    no fixed height (stacked, the page scrolls).
//  - Done starts closed; every other group starts open.
//  - The open item's body is the item's existing card (`body`), drawn by the tab.
//  - The pane is the picked row while it is listed, else the first open row (`queueSelection`). When
//    every row is Done and none is picked, it says "All findings addressed" with a tick, no item.
//  - SAME ISSUE (`foldSameIssue`): items linked as one defect are ONE row, drawn as the set's lead with a
//    quiet "+2 same"; the open item lists the others under "Same issue", and pressing one shows THAT
//    member's own card (every action it has). A chip counts members and keeps a set with such a member.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
import { SendToChatButton, type ChatPinTarget } from './ClaudeReviewChat.js';
import { InfoButton } from './InfoModal.js';
import { CheckIcon, EllipsisIcon } from './Icons.js';
import { FloatingLayer } from './ui/FloatingLayer.js';
import { useClickOutside } from '../hooks/useClickOutside.js';
import { hasActivePopover } from '../lib/activePopover.js';
import { QueueGroupHeading, QueueGroupMark, QueueRow, cx, FOCUS_RING } from './ui/index.js';

/** One row of the review queue, with what its open item shows. */
export interface ReviewQueueEntry extends QueueItem {
  // "AI finding · Blocker · Impact", "Reviewer thread · 3 comments": drawn as chips on the open item.
  kindLine: string;
  // WHO RAISED IT, for the open item's one chip: the model for the reader's own run ("Claude Opus 5.5",
  // "Claude + Codex"), else a person or a bot. Absent ⇒ `who`.
  by?: string | null;
  // The open item's body: the item's existing card, in its pane form.
  body: () => ReactNode;
  // What "Add to chat" pins (a finding of the chat's run); null ⇒ no button (threads, SonarCloud, CI).
  chat: ChatPinTarget | null;
  // Other ids a link may name this row by: a finding's posted thread ('thread:<id>'), which is not a row of
  // its own (lib/prThreadQueue.ts).
  alsoIds?: readonly string[];
  // The body is a finding card that draws its posted thread IN PLACE of its own text (`PostedThreadSlot`).
  // Absent ⇒ the thread is drawn under the body.
  threadInCard?: boolean;
}

/** A request from outside to open one row (a thread link landing here). `nonce` makes a repeat count. */
export interface QueueSelectRequest {
  id: string;
  nonce: number;
}

/** "Show only these" from outside (a bot's threads, the likely-addressed threads), with the way back. */
export interface QueueOnly {
  label: string;
  ids: ReadonlySet<string>;
  onClear: () => void;
}

const NO_EDGES: readonly SameIssueEdge[] = [];

const CHIP = 'inline-flex max-w-full items-center truncate rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta text-ui-ink';

/** The open item's chips: what it is, who raised it, its state, its same-issue count — each said once. */
export function OpenItemChips({
  kind,
  by,
  mark,
  same,
}: {
  kind: string;
  by: string | null | undefined;
  mark: string | null;
  same: string | null;
}): JSX.Element {
  // Each word once: a SonarCloud issue's kind and its raiser are both "SonarCloud".
  const parts = [...new Set(kind.split(' · ').filter((x) => x !== ''))];
  if (by != null && parts.includes(by)) by = null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-open-item-chips>
      {parts.map((p) => (
        <span key={p} className={cx(CHIP, 'text-ui-mute')}>
          {p}
        </span>
      ))}
      {by != null && by !== '' && (
        <span className={CHIP} data-open-item-by title={`Raised by ${by}`}>
          {by}
        </span>
      )}
      {mark != null && <span className={cx(CHIP, 'text-ui-warn')}>{mark}</span>}
      {same != null && (
        <span className={cx(CHIP, 'text-ui-mute')} data-same-issue-count>
          {same}
        </span>
      )}
    </div>
  );
}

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

/**
 * THE QUEUE BLOCK'S FIXED HEIGHT (wide layout): the list and the open item each scroll inside it.
 * 640px fits a laptop with the band above; 70vh keeps a short window's chat and checks in reach.
 */
export const QUEUE_BLOCK_HEIGHT = 'h-[min(640px,70vh)]';
// FILL THE PANE (2026-12-16): the block measures its own place and takes the rest of its scroll pane's
// height, from where it sits down to the pane's bottom (`fillPaneHeight`), never less than this.
// `QUEUE_BLOCK_HEIGHT` is only the first paint's height, before the measure.
export const QUEUE_BLOCK_MIN_PX = 480;
const QUEUE_BLOCK_GAP_BELOW_PX = 16;

/** The block's height: the pane's height less the block's offset from the pane's content top (as if
 *  the pane were scrolled to the top) and a small gap; at least `QUEUE_BLOCK_MIN_PX`. Exported for tests. */
export function fillPaneHeight(paneHeight: number, offsetInPane: number): number {
  return Math.max(QUEUE_BLOCK_MIN_PX, Math.floor(paneHeight - offsetInPane - QUEUE_BLOCK_GAP_BELOW_PX));
}

function scrollPaneOf(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p != null; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if (y === 'auto' || y === 'scroll') return p;
  }
  return document.scrollingElement as HTMLElement;
}

/** The block's measured height (null until measured, or while `enabled` is false). Re-measured when
 *  the pane resizes or what sits above the block changes height (the band opening). */
function useFillPaneHeight(el: HTMLElement | null, enabled: boolean): number | null {
  const [h, setH] = useState<number | null>(null);
  useEffect(() => {
    if (el == null || !enabled) {
      setH(null);
      return;
    }
    const pane = scrollPaneOf(el);
    const measure = (): void => {
      const paneTop = pane === document.scrollingElement ? 0 : pane.getBoundingClientRect().top;
      const offset = el.getBoundingClientRect().top - paneTop + pane.scrollTop;
      setH(fillPaneHeight(pane.clientHeight, offset));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(pane);
    // The pane's content: grows when the band above opens (the block's own height never moves its top).
    if (pane.firstElementChild != null) ro.observe(pane.firstElementChild);
    return () => ro.disconnect();
  }, [el, enabled]);
  return h;
}

const rowDomId = (id: string): string => `review-queue-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`;

export function ReviewQueueView({
  entries: rawEntries,
  sameIssue = NO_EDGES,
  wide,
  chatPrId = null,
  tools,
  emptyLine = 'Nothing to review.',
  emptyPane = null,
  more = null,
  select = null,
  only = null,
}: {
  // Open this row (its set), whatever group or chip hides it now.
  select?: QueueSelectRequest | null;
  // Show only the sets with a member among these ids, under a line that says so.
  only?: QueueOnly | null;
  entries: readonly ReviewQueueEntry[];
  // The links between entries (shared `reviewSameIssueEdges` / `pointSameIssueEdges`); none ⇒ a row each.
  sameIssue?: readonly SameIssueEdge[];
  // Side by side (the tab is wide enough); else the list, then the open item.
  wide: boolean;
  // The PR whose review chat the open item's "Add to chat" pins to (null ⇒ no chat, no button).
  chatPrId?: number | null;
  // Under the list: the queue's own tools (Check threads, Copy all) and notes.
  tools?: ReactNode;
  emptyLine?: string;
  // THE ⋯ MENU at the top right of the list (2026-12-16): the list's ⓘ, Check threads, Copy all, the
  // review chat. Given `close` so an action that leaves the panel (open the chat) shuts it.
  more?: ((close: () => void) => ReactNode) | null;
  // With NO rows at all: the list stays empty and the open-item space says this, in grey (the panel is
  // still drawn). null ⇒ the list says `emptyLine` instead.
  emptyPane?: string | null;
}): JSX.Element {
  // Row titles are one line of plain words (`plainTitle`); the open item keeps the text as written.
  const entries = useMemo(() => rawEntries.map((e) => ({ ...e, title: plainTitle(e.title) })), [rawEntries]);
  const [source, setSource] = useState<QueueSource | 'all'>('all');
  const [picked, setPicked] = useState<string | null>(null);
  // A member of the open set picked from its "Same issue" list (null ⇒ the lead).
  const [member, setMember] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<QueueGroup, boolean>>(initialOpenGroups);
  const paneRef = useRef<HTMLDivElement | null>(null);

  const allSets = useMemo(() => foldSameIssue(entries, sameIssue), [entries, sameIssue]);
  const sets = useMemo(
    () => (only == null ? allSets : allSets.filter((set) => set.members.some((m) => only.ids.has(m.id)))),
    [allSets, only],
  );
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

  // `showMember`: open that member's own card (a "Same issue" press).
  const pick = (id: string, showMember = false): void => {
    setPicked(id);
    setMember(showMember ? id : null);
    // Stacked: bring the opened item into view under the list.
    if (!wide) requestAnimationFrame(() => paneRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };

  // A REQUEST FROM OUTSIDE (a thread link): open the set holding that id (a member's own id, or one it is
  // also known by), show every source, open its group, and bring its row into view.
  const selectNonce = select?.nonce ?? null;
  useEffect(() => {
    if (select == null) return;
    const has = (m: ReviewQueueEntry): boolean => m.id === select.id || (m.alsoIds ?? []).includes(select.id);
    const set = sets.find((x) => x.members.some(has));
    if (set == null) return;
    const member = set.members.find(has)!;
    setSource('all');
    setPicked(member.id);
    setMember(member.id === set.lead.id ? null : member.id);
    setOpen((o) => ({ ...o, [set.group]: true }));
    requestAnimationFrame(() => {
      document.getElementById(rowDomId(set.id))?.scrollIntoView({ block: 'nearest' });
      if (!wide) paneRef.current?.scrollIntoView({ block: 'start' });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request
  }, [selectNonce, sets.length > 0]);

  // The open item starts at its top whenever another item opens (wide: the pane scrolls on its own).
  const paneScrollRef = useRef<HTMLDivElement | null>(null);
  const shownId = selected?.id ?? null;
  useEffect(() => {
    if (paneScrollRef.current != null) paneScrollRef.current.scrollTop = 0;
  }, [shownId]);

  // "Showing only …" from outside, with the way back to every row.
  const onlyRow =
    only != null ? (
      <div className="flex flex-wrap items-center gap-2 px-3 text-meta" data-testid="review-queue-only">
        <span className="font-medium text-ui-ink">{only.label}</span>
        <span className="text-ui-mute">{sets.length}</span>
        <button
          type="button"
          onClick={only.onClear}
          className={cx('hit rounded-ui px-1.5 py-0.5 text-ui-mute underline-offset-2 hover:underline', FOCUS_RING)}
        >
          Show all
        </button>
      </div>
    ) : null;

  // Source chips only when the queue mixes sources: one source needs no filter.
  const chipRow =
    chips.length > 1 ? (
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
    ) : null;

  // ⚠ Hooks above the early `!wide` return (rules of hooks): the measure runs only when wide.
  const [blockEl, setBlockEl] = useState<HTMLDivElement | null>(null);
  const fillHeight = useFillPaneHeight(blockEl, wide && sets.length > 0);

  // The list's head: the source chips, and the ⋯ menu on the right.
  const headRow =
    chipRow != null || more != null ? (
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">{chipRow}</div>
        {more != null && <QueueMoreMenu>{more}</QueueMoreMenu>}
      </div>
    ) : null;

  // NO ROWS, WITH AN EMPTY-PANE LINE: the list is empty and the open-item space carries the words.
  const paneEmpty = sets.length === 0 && emptyPane != null;
  const groupList = paneEmpty ? null : groups.length === 0 ? (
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
                        // THE TITLE ONLY: who raised it, its state and its same-issue count are chips on
                        // the open item, said once there.
                        item={{ ...set.lead, who: null, mark: null }}
                        selected={set.id === selectedId}
                        onSelect={() => pick(set.id)}
                        // Indented under the group heading: the row's mark sits under the heading's word.
                        className="pl-8"
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    );

  const toolRow =
    tools != null ? <div className="space-y-1.5 border-t border-ui-line px-3 pt-2 empty:hidden">{tools}</div> : null;

  const openItem =
    selected != null ? (
      <div className="space-y-3">
        <div className="space-y-1">
          <h3 className="flex items-start gap-2 text-title font-semibold leading-snug text-ui-ink">
            <QueueGroupMark group={selected.group} className="mt-1.5 w-3 shrink-0" />
            <span className="min-w-0">{selected.title}</span>
          </h3>
          {/* EVERYTHING ELSE ABOUT IT, ONCE, AS CHIPS: what it is and its severity, who raised it (the
              model for the reader's own run, else a person or a bot), its state, its same-issue count.
              The row shows the title only; the card below repeats none of these. */}
          <OpenItemChips
            kind={selected.kindLine}
            by={selected.by ?? selected.who}
            mark={selected.mark != null ? QUEUE_MARK_LABEL[selected.mark] : null}
            same={selectedSet != null ? sameIssueCountLabel(selectedSet) : null}
          />
          {/* ADD TO CHAT: a finding of the chat's run (the button hides while no chat is mounted). */}
          {chatPrId != null && selected.chat != null && (
            <div className="pt-1 empty:hidden" data-open-item-chat>
              <SendToChatButton
                prId={chatPrId}
                reviewId={selected.chat.reviewId}
                pinRef={selected.chat.ref}
                label={selected.chat.label}
              />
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
    ) : shown.length > 0 ? (
      // EVERY ROW IS DONE (nothing picked): no finding opens, just the outcome. A Done row still opens on a press.
      <p className="flex items-center gap-2 text-title font-semibold text-ui-success" data-testid="review-all-done">
        <CheckIcon size={16} className="shrink-0" aria-hidden />
        All findings addressed
      </p>
    ) : paneEmpty ? (
      // NO ROWS AT ALL (no review run, no thread): the panel stays, with this line in grey.
      <p className="flex min-h-32 items-center justify-center text-body text-ui-mute" data-testid="review-empty-pane">
        {emptyPane}
      </p>
    ) : null;

  if (!wide) {
    // Narrow (stacked): no fixed height — nested scroll boxes on a phone trap the thumb.
    return (
      <div className="space-y-4">
        <div className="min-w-0 space-y-2" data-testid="review-queue">
          {onlyRow}
          {headRow}
          {groupList}
          {toolRow}
        </div>
        <div
          ref={paneRef}
          role="region"
          aria-label="Open item"
          className="min-w-0 space-y-4 border-t border-ui-line pt-4"
          data-testid="review-open-item"
        >
          {openItem}
        </div>
      </div>
    );
  }
  // Wide: the list and the open item share ONE FIXED HEIGHT (`QUEUE_BLOCK_HEIGHT`), each scrolling on its
  // own, so what sits under them never moves when another item opens. An empty queue keeps its own height.
  // ⚠ NO `overscroll-contain` on either: it traps the wheel, so the page could not scroll with the pointer
  // over the rows (a list that fits, or one at its end, hands the scroll on to the page).
  return (
    <div className="space-y-4">
      <div
        ref={setBlockEl}
        className={cx(
          'grid grid-cols-[minmax(20rem,32rem)_minmax(0,1fr)] gap-6',
          sets.length > 0 && fillHeight == null && QUEUE_BLOCK_HEIGHT,
        )}
        style={sets.length > 0 && fillHeight != null ? { height: fillHeight } : undefined}
        data-testid="review-queue-block"
      >
        <div className="flex min-h-0 min-w-0 flex-col gap-2 border-r border-ui-line pb-2 pr-2" data-testid="review-queue">
          {onlyRow != null && <div className="shrink-0">{onlyRow}</div>}
          {headRow != null && <div className="shrink-0">{headRow}</div>}
          <div className="min-h-0 flex-1 overflow-y-auto" data-testid="review-queue-scroll">
            {groupList}
          </div>
          {toolRow != null && <div className="shrink-0">{toolRow}</div>}
        </div>
        <div
          ref={(el) => {
            paneRef.current = el;
            paneScrollRef.current = el;
          }}
          role="region"
          aria-label="Open item"
          className="min-h-0 min-w-0 overflow-y-auto pr-1 pt-1"
          data-testid="review-open-item"
        >
          {openItem}
        </div>
      </div>
    </div>
  );
}

/**
 * THE LIST'S ⋯ MENU (2026-12-16): a quiet button at the top right of the list that opens a small panel
 * holding the list's tools (its ⓘ, Check threads, Copy all, Chat about this review). Not a `Menu`
 * (role="menu" holds only plain actions): these are the tools themselves, with their own states and ⓘ.
 * ⚠ AN ⓘ PRESSED INSIDE NEVER CLOSES IT: its popover (role="dialog", portalled) counts as inside, and
 * an Escape while that popover is open is the popover's.
 */
function QueueMoreMenu({ children }: { children: (close: () => void) => ReactNode }): JSX.Element {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useClickOutside(
    panelRef,
    (e) => {
      const t = e?.target;
      if (t instanceof Element && (t.closest('[role="dialog"]') != null || triggerRef.current?.contains(t))) return;
      setOpen(false);
    },
    open,
  );
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || hasActivePopover()) return;
      // ⚠ CAPTURED AND STOPPED: the page's own Escape would otherwise also leave the PR view.
      e.stopImmediatePropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open]);
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="More for this list"
        title="More"
        data-testid="review-queue-more"
        className={cx(
          'hit inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-ui text-ui-mute hover:bg-ui-hover hover:text-ui-ink',
          open && 'bg-ui-hover text-ui-ink',
          FOCUS_RING,
        )}
      >
        <EllipsisIcon size={14} aria-hidden />
      </button>
      {open && (
        <FloatingLayer
          ref={panelRef}
          anchorRef={triggerRef}
          align="end"
          role="group"
          aria-label="More for this list"
          data-testid="review-queue-more-panel"
          className="z-[55] w-max max-w-[min(26rem,92vw)] rounded-ui bg-ui-raise p-1 shadow-xl shadow-black/25 ring-1 ring-ui-line motion-safe:animate-ui-pop"
        >
          {children(close)}
        </FloatingLayer>
      )}
    </>
  );
}
