// THE STORY VIEW'S SIDE COLUMN (docs/FRONTEND.md § The story view → The side column): two tabs, TICKET
// and DESIGN, the reader's last choice remembered in this browser (localStorage `ensemble.storySideTab`;
// Design only where the story has a design — derived, never written back), and "Ask about this story"
// docked under both.
//
//   Ticket  the tracker's text OPEN from the start ("As written in Jira", `StoryAsWritten`), then the
//           people's comments (`StoryComments`, "New since the check" on the ones the check missed).
//   Design  the story's design (the ticket's, or its ONE pull request's) as NUMBERED STEPS — verb, what,
//           from → to, a "changed" mark — so nothing scrolls sideways in a narrow column; "Open as lanes"
//           opens today's lane diagram at the window's width. Redraw and the model label sit here.
//
// A comment citation (`showTicketComment`, the ledger's "new since the check" rows, a "Met outside code
// changes" cite) switches to the Ticket tab first, so the comment list is there to scroll to.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { aiRunLabel, type SequenceDiagramMember, type SequenceDiagramSlot, type TicketComment } from '@pierre-review/shared';
import { useAiCapabilities } from '../../hooks/useAiCapabilities.js';
import { memberForRef } from '../../lib/designGrid.js';
import { diagramProgressText, redrawRefusalText, slotDrawing, slotRunInFlight, slotStatusLine } from '../../lib/sequenceDiagrams.js';
import {
  STORY_SIDE_TAB_KEY,
  designStepPath,
  designSteps,
  parseStorySideTab,
  shownStorySideTab,
  type StorySideTab,
} from '../../lib/storyLedger.js';
import { SHOW_TICKET_COMMENT_EVENT, memberLabel } from '../../lib/ticketReview.js';
import { StoryDesignButton, type StoryDesign } from '../Activity/StoryDesignSection.js';
import { AiStatusLine } from '../AiStatusLine.js';
import { DesignLegend, DiagramSlotView, useOpenMemberFile } from '../ClaudeReviewDiagrams.js';
import { ExpandWideIcon } from '../Icons.js';
import { InfoButton, InfoModal } from '../InfoModal.js';
import { StoryComments } from '../TicketComments.js';
import { Tabs, panelId, tabId } from '../ui/Tabs.js';
import { StoryChat, type StoryChatPrefill } from './StoryChat.js';

const MUTED = 'text-ui-mute';
const BTN =
  'inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent touch:h-10 touch:px-3';
const TAB_PREFIX = 'story-side';

function readSideTab(): StorySideTab {
  try {
    return parseStorySideTab(window.localStorage.getItem(STORY_SIDE_TAB_KEY));
  } catch {
    return 'ticket';
  }
}

function writeSideTab(tab: StorySideTab): void {
  try {
    window.localStorage.setItem(STORY_SIDE_TAB_KEY, tab);
  } catch {
    // Private mode / quota: the choice lasts this mount.
  }
}

/** What the Design tab draws: the story's design, or its ONE pull request's; null = none to show. */
interface ShownDesign {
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

export function StorySidePanel({
  workspaceId,
  ident,
  asWritten,
  comments,
  newIds,
  design,
  warm,
  prefill,
}: {
  workspaceId: number;
  ident: string;
  /** "As written in Jira" (StoryAsWritten), or null when there is no text. */
  asWritten: ReactNode;
  comments: readonly TicketComment[] | undefined;
  newIds: ReadonlySet<string>;
  /** The story's design (read + redraw), null where the host leaves it out (This Sprint's tray). */
  design: StoryDesign | null;
  /** The story chat warms up at once (the story tab, the tray), else on first use (the PR's tab). */
  warm: boolean;
  prefill: StoryChatPrefill | null;
}): JSX.Element {
  const shown = useShownDesign(design);
  const [chosen, setChosen] = useState<StorySideTab>(readSideTab);
  const tab = shownStorySideTab(chosen, shown != null);
  const pick = (t: StorySideTab): void => {
    setChosen(t);
    writeSideTab(t);
  };
  // A comment citation needs the comment list on screen: show the Ticket tab (not remembered).
  // The list mounts a frame later, so the citation is sent again once it is there.
  const tabRef = useRef(tab);
  tabRef.current = tab;
  useEffect(() => {
    const on = (e: Event): void => {
      if (tabRef.current === 'ticket') return;
      setChosen('ticket');
      const detail = (e as CustomEvent<unknown>).detail;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(SHOW_TICKET_COMMENT_EVENT, { detail }))),
      );
    };
    window.addEventListener(SHOW_TICKET_COMMENT_EVENT, on);
    return () => window.removeEventListener(SHOW_TICKET_COMMENT_EVENT, on);
  }, []);
  return (
    <div className="space-y-3" data-testid="story-side">
      <div className="rounded-ui bg-ui-surface">
        {shown != null && (
          <div className="px-3 pt-2.5">
            <Tabs<StorySideTab>
              tabs={[
                { id: 'ticket', label: 'Ticket' },
                { id: 'design', label: 'Design' },
              ]}
              value={tab}
              onChange={pick}
              label="Ticket or design"
              idPrefix={TAB_PREFIX}
            />
          </div>
        )}
        <div
          {...(shown != null ? { role: 'tabpanel', id: panelId(TAB_PREFIX, tab), 'aria-labelledby': tabId(TAB_PREFIX, tab) } : {})}
          className="space-y-4 p-3"
          data-testid={`story-side-${tab}`}
        >
          {tab === 'design' && shown != null ? (
            <DesignSteps shown={shown} design={design!} />
          ) : (
            <>
              {asWritten}
              <StoryComments comments={comments} newIds={newIds} />
              {asWritten == null && (comments ?? []).length === 0 && <p className={`text-meta ${MUTED}`}>The tracker has no text for this ticket.</p>}
            </>
          )}
        </div>
      </div>
      <StoryChat workspaceId={workspaceId} ident={ident} warm={warm} prefill={prefill} />
    </div>
  );
}

function DesignSteps({ shown, design }: { shown: ShownDesign; design: StoryDesign }): JSX.Element {
  const [lanes, setLanes] = useState(false);
  const d = shown.slot.diagram;
  const drawing = shown.redrawing || slotDrawing(shown.slot);
  const line = drawing ? null : slotStatusLine(shown.slot, shown.redrawing);
  const steps = useMemo(() => (d?.flow != null ? designSteps(d.flow) : []), [d]);
  const drawn = d != null && (d.flow != null || d.design != null);
  const story = d?.kind === 'story';
  return (
    <section aria-label={shown.heading} className="space-y-3" data-testid="story-design" data-story-design={story ? 'story' : 'pr'}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-body font-semibold text-ui-ink">{d?.title ?? shown.heading}</h3>
          <p className={`text-meta ${MUTED}`}>
            {shown.heading} · {shown.scope}
          </p>
        </div>
        <InfoButton title={shown.heading}>
          {!story && shown.heading === 'Pull request design' && <p>This ticket has one pull request, so its design is that pull request’s.</p>}
          <DesignLegend story={story} />
        </InfoButton>
        {drawn && (
          <button type="button" className={BTN} onClick={() => setLanes(true)}>
            <ExpandWideIcon size={12} />
            Open as lanes
          </button>
        )}
      </div>
      {d?.caption != null && drawn && <p className="text-body text-ui-ink">{d.caption}</p>}
      {d != null && drawn && !d.current && <p className={`text-meta ${MUTED}`}>Drawn for an earlier commit.</p>}
      {drawing && <AiStatusLine stage={diagramProgressText(slotRunInFlight(shown.slot), shown.redrawing)} since={slotRunInFlight(shown.slot)?.createdAt ?? null} />}
      {steps.length > 0 && (
        <ol className="space-y-2.5" aria-label="Steps, in order">
          {steps.map((s) => {
            const member = story ? memberForRef(s.pr, shown.members) : (shown.members[0] ?? null);
            const file = s.files[0];
            const body = (
              <>
                <span aria-hidden className="mt-px inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ui-raise text-meta font-semibold text-ui-ink">
                  {s.n}
                </span>
                <span className="min-w-0">
                  <span className="block break-words text-body text-ui-ink">
                    <span className="sr-only">Step {s.n}: </span>
                    <span className={`font-semibold ${s.kind === 'write' ? 'text-ai-signal' : ''}`}>{s.verb}</span> {s.what}
                  </span>
                  <span className={`block break-words text-meta ${MUTED}`}>
                    {designStepPath(s)}
                    {s.change != null && <span className="text-ui-warn">{` · ${s.change}`}</span>}
                    {story && member != null && ` · ${memberLabel(member)}`}
                  </span>
                </span>
              </>
            );
            return (
              <li key={s.n}>
                {file != null && (member != null || !story) ? (
                  <button
                    type="button"
                    onClick={() => shown.openFile(member, file)}
                    title={`Open ${file} in the Changes tab`}
                    className="flex w-full items-start gap-2.5 rounded-ui text-left hover:bg-ui-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent"
                  >
                    {body}
                  </button>
                ) : (
                  <div className="flex items-start gap-2.5">{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {d != null && d.flow == null && d.design != null && (
        <p className={`text-meta ${MUTED}`} data-testid="design-old-layout">
          Drawn in the earlier layout. Open it as lanes, or redraw it to see the steps.
        </p>
      )}
      {line != null && <p className={`text-meta ${MUTED}`}>{line}</p>}
      {shown.refusal != null && <p className={`text-meta ${MUTED}`}>{shown.refusal}</p>}
      {shown.error != null && <p className="text-meta text-ui-danger">{shown.error}</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StoryDesignButton design={design} />
        {d?.model && <span className={`text-meta ${MUTED}`}>{aiRunLabel(d.provider, d.model)}</span>}
      </div>
      {lanes && (
        <InfoModal title={d?.title ?? shown.heading} width="full" onClose={() => setLanes(false)}>
          <DiagramSlotView
            slot={shown.slot}
            redrawing={shown.redrawing}
            label={`${shown.heading}: ${shown.scope}`}
            openFile={(cell, path) => shown.openFile(story ? memberForRef(cell.pr, shown.members) : (shown.members[0] ?? null), path)}
          />
        </InfoModal>
      )}
    </section>
  );
}
