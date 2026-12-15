// THE STORY VIEW'S TICKET AND DESIGN PANELS (docs/FRONTEND.md § The story view → Ticket and Design).
//
//   Ticket  the tracker's text ("As written in Jira", `StoryAsWritten`), then the people's comments
//           (`StoryComments`, "New since the check" on the ones the check missed). COLLAPSED on every mount
//           (2026-12-15; nothing remembers it): a narrow clickable column on the RIGHT of the ledger
//           (`StoryTicketRail` — the AI Review tab's history rail look: chevron, vertical label), or, where
//           the view is too narrow for it, one compact "Ticket as written" row above the ledger
//           (`StoryTicketExpander`). Open, it sits beside the ledger on a wide view, above it on a narrow one,
//           with its own collapse button. ⚠ The tracker text is read only while the panel is open (it mounts then).
//   Design  the story's design (the ticket's, or its ONE pull request's) IN FULL, at the view's width: the
//           lane diagram the AI Review tab's Design shows (`DiagramSlotView`). Redraw and the model label
//           sit in its heading. Its show/hide button sits under the state line (`StoryDetailToggles`, the
//           SAME button the AI Review band uses, `ui/MetaToggle.tsx`); what the reader leaves open is
//           remembered in this browser (localStorage `ensemble.storyDetails`; only where the story has a
//           design — derived, never written back).
//
// A comment citation (`showTicketComment`, the ledger's "new since the check" rows, a "Met outside code
// changes" cite) opens the Ticket panel first, so the comment list is there to scroll to.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { SequenceDiagramMember, SequenceDiagramSlot, TicketComment } from '@pierre-review/shared';
import { useAiCapabilities } from '../../hooks/useAiCapabilities.js';
import { memberForRef } from '../../lib/designGrid.js';
import { redrawRefusalText } from '../../lib/sequenceDiagrams.js';
import {
  STORY_DETAILS_KEY,
  formatStoryDetails,
  parseStoryDetails,
  shownStoryDetails,
  type StoryDetailsOpen,
} from '../../lib/storyLedger.js';
import { SHOW_TICKET_COMMENT_EVENT, memberLabel } from '../../lib/ticketReview.js';
import { StoryDesignButton, type StoryDesign } from '../Activity/StoryDesignSection.js';
import { DesignLegend, DiagramSlotView, useOpenMemberFile } from '../ClaudeReviewDiagrams.js';
import { InfoButton } from '../InfoModal.js';
import { StoryComments } from '../TicketComments.js';
import { cx, FOCUS_RING, MetaToggle } from '../ui/index.js';
import { ChevronIcon } from '../Icons.js';

const MUTED = 'text-ui-mute';

/** Only the Design choice is remembered: the Ticket panel starts collapsed on every mount. */
function readOpen(): StoryDetailsOpen {
  try {
    return { ticket: false, design: parseStoryDetails(window.localStorage.getItem(STORY_DETAILS_KEY)).design };
  } catch {
    return { ticket: false, design: false };
  }
}

function writeOpen(o: StoryDetailsOpen): void {
  try {
    window.localStorage.setItem(STORY_DETAILS_KEY, formatStoryDetails(o));
  } catch {
    // Private mode / quota: the choice lasts this mount.
  }
}

/** What the Design panel draws: the story's design, or its ONE pull request's; null = none to show. */
export interface ShownDesign {
  slot: SequenceDiagramSlot;
  /** 'Ticket design' / 'Pull request design'. */
  heading: string;
  /** Who it covers: "api#113", "3 pull requests". */
  scope: string;
  members: readonly SequenceDiagramMember[];
  redrawing: boolean;
  refusal: string | null;
  error: string | null;
  openFile: (m: SequenceDiagramMember | null, path: string) => void;
}

function useShownDesign(design: StoryDesign | null): ShownDesign | null {
  const ai = useAiCapabilities();
  const openMember = useOpenMemberFile();
  if (design == null || !design.enabled || !ai.enabled) return null;
  const data = design.q.data;
  if (data == null) return null;
  const solo = design.solo;
  if (solo != null) {
    const slot = solo.q.data?.pr;
    if (slot == null) return null;
    return {
      slot,
      heading: 'Pull request design',
      scope: memberLabel(solo.pr),
      members: [solo.pr],
      redrawing: solo.redrawing,
      refusal: redrawRefusalText(solo.redraw.data),
      error: solo.redraw.isError ? solo.redraw.error.message : null,
      openFile: (_m, path) => openMember(solo.pr, path, true),
    };
  }
  // One pull request is not a story to draw; nothing unless a design was stored before.
  if (data.memberCount < 2 && data.diagram == null) return null;
  return {
    slot: data,
    heading: 'Ticket design',
    scope: `${data.memberCount} pull requests`,
    members: data.diagram?.members ?? [],
    redrawing: design.redrawing,
    refusal: redrawRefusalText(design.redraw.data),
    error: design.redraw.isError ? design.redraw.error.message : null,
    openFile: (m, path) => {
      if (m != null) openMember(m, path, true);
    },
  };
}

/** The panels' state — ONE per story view (the buttons and the two panels sit in different places). */
export interface StoryDetailsState {
  /** What is drawn now (Design only while there is one to show). */
  open: StoryDetailsOpen;
  toggle: (panel: keyof StoryDetailsOpen) => void;
  /** null = the story has no design to show: no Design button. */
  design: ShownDesign | null;
  ticketPanelId: string;
  designPanelId: string;
}

export function useStoryDetails(design: StoryDesign | null): StoryDetailsState {
  const shown = useShownDesign(design);
  const [chosen, setChosen] = useState<StoryDetailsOpen>(readOpen);
  const open = shownStoryDetails(chosen, shown != null);
  const toggle = useCallback((panel: keyof StoryDetailsOpen): void => {
    setChosen((c) => {
      const next = { ...c, [panel]: !c[panel] };
      // The Ticket panel is never remembered (it starts collapsed on every mount).
      if (panel === 'design') writeOpen({ ticket: false, design: next.design });
      return next;
    });
  }, []);
  // A comment citation needs the comment list on screen: open the Ticket panel.
  // The list mounts a frame later, so the citation is sent again once it is there.
  const ticketOpen = useRef(open.ticket);
  ticketOpen.current = open.ticket;
  useEffect(() => {
    const on = (e: Event): void => {
      if (ticketOpen.current) return;
      setChosen((c) => ({ ...c, ticket: true }));
      const detail = (e as CustomEvent<unknown>).detail;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(SHOW_TICKET_COMMENT_EVENT, { detail }))),
      );
    };
    window.addEventListener(SHOW_TICKET_COMMENT_EVENT, on);
    return () => window.removeEventListener(SHOW_TICKET_COMMENT_EVENT, on);
  }, []);
  const id = useId();
  return { open, toggle, design: shown, ticketPanelId: `${id}-ticket`, designPanelId: `${id}-design` };
}

/** "Design ⌄" (and the PR tab's "Post N gaps") — the row under the state line; nothing when both are absent. */
export function StoryDetailToggles({
  details,
  trailing = null,
}: {
  details: StoryDetailsState;
  /** At the row's right end (the PR's Ticket tab: "Post N gaps to this PR"). */
  trailing?: ReactNode;
}): JSX.Element | null {
  if (details.design == null && trailing == null) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 empty:hidden" data-testid="story-detail-toggles">
      {details.design != null && (
        <MetaToggle
          onClick={() => details.toggle('design')}
          expanded={details.open.design}
          controls={details.designPanelId}
          title="How data moves through this change"
          testId="story-toggle-design"
        >
          Design
        </MetaToggle>
      )}
      {trailing != null && <span className="ml-auto empty:hidden">{trailing}</span>}
    </div>
  );
}

const ticketWords = (comments: number): string =>
  comments > 0 ? `Ticket as written · ${comments} ${comments === 1 ? 'comment' : 'comments'}` : 'Ticket as written';

/** THE COLLAPSED TICKET COLUMN, on the right of the ledger: one button the ledger's height — a chevron and
 *  the vertical label (the AI Review tab's history rail look). A click opens the Ticket panel. */
export function StoryTicketRail({ details, comments }: { details: StoryDetailsState; comments: number }): JSX.Element {
  const words = ticketWords(comments);
  return (
    <button
      type="button"
      onClick={() => details.toggle('ticket')}
      aria-expanded={false}
      aria-controls={details.ticketPanelId}
      aria-label={`Show the ticket as written${comments > 0 ? `, and its ${comments === 1 ? 'comment' : `${comments} comments`}` : ''}`}
      title="Show the ticket as written, and its comments"
      className={cx('group flex w-8 shrink-0 justify-center self-stretch rounded-ui bg-ui-surface py-2 text-ui-mute hover:bg-ui-hover hover:text-ui-ink', FOCUS_RING)}
      data-testid="story-ticket-rail"
    >
      <span className="sticky top-2 flex flex-col items-center gap-2 self-start">
        <ChevronIcon dir="left" size={12} />
        <span className="whitespace-nowrap text-meta font-medium [writing-mode:vertical-rl]">{words}</span>
      </span>
    </button>
  );
}

/** Too narrow for the column: ONE compact row above the ledger that opens the Ticket panel there. */
export function StoryTicketExpander({ details, comments }: { details: StoryDetailsState; comments: number }): JSX.Element {
  return (
    <div className="px-1">
      <MetaToggle
        onClick={() => details.toggle('ticket')}
        expanded={false}
        controls={details.ticketPanelId}
        title="Show the ticket as written, and its comments"
        testId="story-ticket-expand"
      >
        {ticketWords(comments)}
      </MetaToggle>
    </div>
  );
}

/** The Ticket panel: the tracker's text, then the comments. */
export function StoryTicketPanel({
  details,
  asWritten,
  comments,
  newIds,
  maxHeight = null,
  beside = false,
}: {
  details: StoryDetailsState;
  /** Beside the ledger (its collapse chevron points right, back to the column); else above it. */
  beside?: boolean;
  /** "As written in Jira" (StoryAsWritten), or null when there is no text. */
  asWritten: ReactNode;
  comments: readonly TicketComment[] | undefined;
  newIds: ReadonlySet<string>;
  /** THE LONG-TICKET FOLD (2026-12-15): taller than this (px), the panel shows this much and "Show the whole
   *  ticket". Beside the ledger it is the ledger's own height, so a big ticket never makes the page long.
   *  null ⇒ never folded. */
  maxHeight?: number | null;
}): JSX.Element | null {
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState(0);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (content == null) return;
    const read = (): void => setHeight(content.scrollHeight);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(content);
    return () => ro.disconnect();
  }, [content]);
  if (!details.open.ticket) return null;
  // Fold only when it saves something worth a click (a few lines past the limit).
  const foldable = maxHeight != null && height > maxHeight + 48;
  const folded = foldable && !expanded;
  return (
    <div id={details.ticketPanelId} className="space-y-2 rounded-ui bg-ui-surface p-3" data-testid="story-ticket-panel">
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 text-meta font-semibold text-ui-ink">Ticket</h3>
        <button
          type="button"
          onClick={() => details.toggle('ticket')}
          aria-expanded
          aria-controls={details.ticketPanelId}
          aria-label="Hide the ticket as written"
          title="Hide the ticket as written"
          className={cx('inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-ui text-ui-mute hover:bg-ui-hover hover:text-ui-ink', FOCUS_RING)}
          data-testid="story-ticket-collapse"
        >
          <ChevronIcon dir={beside ? 'right' : 'up'} size={12} />
        </button>
      </div>
      <div className="relative">
        <div
          ref={setContent}
          className={`space-y-4${folded ? ' overflow-hidden' : ''}`}
          style={folded ? { maxHeight } : undefined}
          data-folded={folded ? 'true' : undefined}
        >
          {asWritten}
          <StoryComments comments={comments} newIds={newIds} />
          {asWritten == null && (comments ?? []).length === 0 && <p className={`text-meta ${MUTED}`}>The tracker has no text for this ticket.</p>}
        </div>
        {folded && <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-ui-surface to-transparent" />}
      </div>
      {foldable && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="hit inline-flex items-center gap-1 rounded-ui px-1 text-meta font-medium text-ui-ink hover:bg-ui-hover"
          data-testid="story-ticket-more"
        >
          <ChevronIcon size={10} dir={expanded ? 'up' : 'down'} />
          {expanded ? 'Show less' : 'Show the whole ticket'}
        </button>
      )}
    </div>
  );
}

/** The Design panel: the design in full, at the view's width. */
export function StoryDesignPanel({ details, design }: { details: StoryDetailsState; design: StoryDesign | null }): JSX.Element | null {
  const shown = details.design;
  if (!details.open.design || shown == null || design == null) return null;
  const story = shown.slot.diagram?.kind === 'story';
  return (
    <section
      id={details.designPanelId}
      aria-label={shown.heading}
      className="space-y-3 rounded-ui bg-ui-surface p-3"
      data-testid="story-design"
      data-story-design={story ? 'story' : 'pr'}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 text-body font-semibold text-ui-ink">
          {shown.heading} <span className={`font-normal ${MUTED}`}>· {shown.scope}</span>
        </h3>
        <InfoButton title={shown.heading}>
          {!story && shown.heading === 'Pull request design' && <p>This ticket has one pull request, so its design is that pull request’s.</p>}
          <DesignLegend story={story} />
        </InfoButton>
        <StoryDesignButton design={design} />
      </div>
      {/* The design IN FULL (title, caption, the lanes, its status), as the AI Review tab's Design draws it. */}
      <DiagramSlotView
        slot={shown.slot}
        redrawing={shown.redrawing}
        label={`${shown.heading}: ${shown.scope}`}
        openFile={(cell, path) => shown.openFile(story ? memberForRef(cell.pr, shown.members) : (shown.members[0] ?? null), path)}
        stickyClassName="bg-ui-surface"
      />
      {shown.refusal != null && <p className={`text-meta ${MUTED}`}>{shown.refusal}</p>}
      {shown.error != null && <p className="text-meta text-ui-danger">{shown.error}</p>}
    </section>
  );
}
