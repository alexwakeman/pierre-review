// THE WHOLE STORY'S DESIGN — its read and its Draw / Redraw button, for the story view only (docs/FRONTEND.md
// § Design diagrams): one data-flow sequence across every open and merged pull request on the ticket, in
// every repository involved. Only where agentic AI runs and the ticket has a PR. Drawn after a review of
// any of its pull requests. The read is the STORED row (no model, no tracker call) and polls only while a
// run is queued or running. The design itself is drawn by the story view's side column (Design tab,
// Ticket/StorySidePanel.tsx), which also carries the button.
//
// ONE PULL REQUEST (2026-11-15): a story design needs two (`too_few_prs`), so a ticket with exactly one
// open or merged PR shows THAT PR's own design instead (the story read's `soloPr`; its newest succeeded
// 'pr' row through the PR read, the same "Drawn for an earlier commit" rule), and the button draws or
// redraws THAT PR's design. No second model run, no change to the story fingerprint or the caps.
//
// The story view owns ONE `useStoryDesign` (the read + the redraw mutation) and hands it to the button and
// the Design tab, so a refusal or error from the button shows there.
import type { SequenceDiagramMember } from '@pierre-review/shared';
import { useAiCapabilities } from '../../hooks/useAiCapabilities.js';
import {
  slotDrawing,
  usePrSequenceDiagrams,
  useRedrawPrDiagram,
  useRedrawStoryDiagram,
  useRedrawingPr,
  useRedrawingStory,
  useStorySequenceDiagram,
} from '../../hooks/useSequenceDiagrams.js';
import { soloDesignPr } from '../../lib/sequenceDiagrams.js';

const BTN =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2 text-meta text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-40 touch:h-10 touch:px-3';

/** The story design's read and its redraw mutation — ONE per story view, shared by the button and
 *  the Design tab. `enabled` = `storyDesignOffered(ai.enabled, prCount)`. */
export interface StoryDesign {
  enabled: boolean;
  q: ReturnType<typeof useStorySequenceDiagram>;
  redraw: ReturnType<typeof useRedrawStoryDiagram>;
  redrawing: boolean;
  /** The ticket's ONE pull request and ITS design (read + redraw), when the story read says it has
   *  exactly one; null otherwise. */
  solo: SoloDesign | null;
}

export interface SoloDesign {
  pr: SequenceDiagramMember;
  q: ReturnType<typeof usePrSequenceDiagrams>;
  redraw: ReturnType<typeof useRedrawPrDiagram>;
  redrawing: boolean;
}

export function useStoryDesign(ident: string, enabled: boolean): StoryDesign {
  const q = useStorySequenceDiagram(ident, enabled);
  const redraw = useRedrawStoryDiagram(ident);
  const redrawing = useRedrawingStory(ident);
  // Hooks run every render; with no solo PR the PR read stays idle (`enabled` false) on id 0.
  const soloPr = soloDesignPr(q.data);
  const soloId = soloPr?.prId ?? 0;
  const soloQ = usePrSequenceDiagrams(soloId, enabled && soloPr != null, null);
  const soloRedraw = useRedrawPrDiagram(soloId);
  const soloRedrawing = useRedrawingPr(soloId);
  const solo = soloPr != null ? { pr: soloPr, q: soloQ, redraw: soloRedraw, redrawing: soloRedrawing } : null;
  return { enabled, q, redraw, redrawing, solo };
}

/** "Draw design" / "Redraw design" / "Drawing design…" — the design's run button (the Design tab's). With one
 *  pull request it draws THAT pull request's design. */
export function StoryDesignButton({ design }: { design: StoryDesign }): JSX.Element | null {
  const ai = useAiCapabilities();
  const data = design.q.data;
  if (!design.enabled || !ai.enabled || data == null) return null;
  const solo = design.solo;
  if (solo != null) {
    const slot = solo.q.data?.pr;
    if (slot == null) return null;
    const drawing = solo.redrawing || slotDrawing(slot);
    const label = drawing ? 'Drawing design…' : slot.diagram != null ? 'Redraw design' : 'Draw design';
    return (
      <button type="button" className={BTN} disabled={drawing} onClick={() => solo.redraw.mutate()}>
        {label}
      </button>
    );
  }
  if (data.memberCount < 2) return null;
  const drawing = design.redrawing || slotDrawing(data);
  // Named by what it draws: beside "Check against docs" a bare "Redraw" says nothing.
  const label = drawing ? 'Drawing design…' : data.diagram != null ? 'Redraw design' : 'Draw design';
  return (
    <button type="button" className={BTN} disabled={drawing} onClick={() => design.redraw.mutate()}>
      {label}
    </button>
  );
}
