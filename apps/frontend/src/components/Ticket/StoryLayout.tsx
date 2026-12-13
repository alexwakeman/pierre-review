// THE STORY VIEW'S SECTION PIECES (docs/FRONTEND.md § The story view). The story body (StoryViewBody.tsx)
// lays out its own columns; this file keeps the section look its blocks share with the PR pane (null
// outside a 'story' rail layout) and re-exports PaneWide.
import { PaneWide, useRailLayout } from '../RailLayout.js';

export { PaneWide };

/** The story layout around this component (null outside one, e.g. the PR pane). */
export function useStoryLayout(): ReturnType<typeof useRailLayout> {
  const layout = useRailLayout();
  return layout?.config.name === 'story' ? layout : null;
}

/**
 * THE STORY VIEW'S SECTION LOOK (decided 2026-11-01: "separate the sections more, larger headings"):
 * each section after the summary (Design, Outside the criteria, Not asked for, Docs) opens with a rule
 * and room above it, under a title-sized heading. Inside the story layout only — the same blocks in the
 * PR pane's Story check keep their compact look (null there).
 */
export function useStorySectionLook(): { section: string; heading: string } | null {
  return useStoryLayout() != null ? { section: 'mt-8 border-t border-ui-line pt-6', heading: 'text-title text-ui-ink' } : null;
}
