// THE STORY VIEW'S WIDE LAYOUT (docs/FRONTEND.md § The story view → Wide layout;
// components/Ticket/StoryViewBody.tsx, lib/storyLayout.ts).
//
// Pins:
//   1. Two columns from the CONTAINER's width (never the window's): the tray stays one column.
//   2. The rail is ONE sticky segment; the wide block (a design) stays in the reading column until the
//      reader presses Expand, which lays it over the rail (2026-11-01).
//   3. The wiring: the body measures its own width; the tab no longer caps the width itself; no
//      "On this page" nav; each action sits beside what it acts on.
//   4. The data-flow figure: lanes never narrower than 12rem (9rem in a phone-sized box), the lane cards
//      sticky with the visible scrollbar, and an overflowing step box is a named, focusable region.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend test/storyLayout.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STORY_TWO_COLUMN_MIN_PX, storyTwoColumn } from '../src/lib/storyLayout.js';
import { FLOW_LANE_MIN_REM, FLOW_LANE_MIN_REM_PHONE } from '../src/lib/dataFlow.js';

const src = (rel: string): string => readFileSync(join(__dirname, '..', 'src', rel), 'utf8');

describe('two columns', () => {
  it('turns on at the container breakpoint', () => {
    expect(storyTwoColumn(STORY_TWO_COLUMN_MIN_PX - 1)).toBe(false);
    expect(storyTwoColumn(STORY_TWO_COLUMN_MIN_PX)).toBe(true);
    // The This Sprint tray (~620–800px) never goes to two columns, however wide the window.
    expect(storyTwoColumn(800)).toBe(false);
  });
  it('measures the container, not the window', () => {
    // The measuring lives in the shared rail layout (the story view and the AI Review tab).
    const layout = src('components/RailLayout.tsx') + src('components/Ticket/StoryViewBody.tsx');
    expect(layout).not.toMatch(/window\.innerWidth|useIsDesktop|matchMedia\('\(min-width/);
    expect(layout).toMatch(/ResizeObserver/);
  });
});

describe('the wide block (the design)', () => {
  it('never splits the rail: one sticky segment, the block in the column until Expand', () => {
    const layout = src('components/RailLayout.tsx');
    expect(layout).not.toMatch(/rail-bottom|railSegments|topSlots/);
    // Expand lays it over the rail; Escape or Collapse puts it back.
    expect(layout).toMatch(/export function RailWideToggle/);
    // Escape is taken in the CAPTURE phase and stopped, so it never also leaves the PR view.
    expect(layout).toMatch(/e\.key !== 'Escape'/);
    expect(layout).toMatch(/addEventListener\('keydown', onKey, true\)/);
    expect(layout.match(/onEscapeFirst\(\(\) => setExpanded\(false\), el\)/g)?.length).toBe(2);
    // A layer holding the block (the PR drawer, the story tray) lets the block take Escape first.
    expect(src('components/ui/keys.ts')).toMatch(/!expandedBlockTakesEscape\(\)/);
    expect(src('components/Sprint/SprintStoryTray.tsx')).toMatch(/expandedBlockTakesEscape\(\)\) return/);
    // The PR's design header carries the button (the story's design is the side column's steps).
    expect(src('components/ClaudeReviewDiagrams.tsx')).toMatch(/<RailWideToggle/);
  });
});

describe('wiring', () => {
  it('the body measures its own width and lays the ledger beside the Ticket / Design column', () => {
    const body = src('components/Ticket/StoryViewBody.tsx');
    expect(body).toMatch(/ResizeObserver/);
    expect(body).not.toMatch(/window\.innerWidth|useIsDesktop|matchMedia/);
    expect(body).toMatch(/!oneColumn && storyTwoColumn\(width\)/);
    // The PR view's Ticket tab: embedded, the chat warms only once used.
    expect(src('components/pr/PrStoryTab.tsx')).toMatch(/<StoryViewBody[^>]*\bembedded\b/);
    expect(src('components/Ticket/TicketTabView.tsx')).not.toMatch(/max-w-5xl/);
  });
  it('"On this page" is gone; each action sits beside what it acts on', () => {
    const body = src('components/Ticket/StoryViewBody.tsx');
    expect(body).not.toMatch(/StorySectionNav|<StoryLayout\b|InRail/);
    // Check against docs: in the Docs check heading. Redraw: in the Design tab.
    expect(body).toMatch(/action=\{<StoryDocsButton/);
    expect(src('components/Ticket/StorySidePanel.tsx')).toMatch(/<StoryDesignButton design=\{design\} \/>/);
    // The lanes open at the window's width; the column draws steps.
    expect(src('components/Ticket/StorySidePanel.tsx')).toMatch(/width="full"/);
  });
});

describe('the data-flow figure', () => {
  it('lanes keep a readable minimum', () => {
    expect(FLOW_LANE_MIN_REM).toBeGreaterThanOrEqual(12);
    expect(FLOW_LANE_MIN_REM_PHONE).toBeLessThan(FLOW_LANE_MIN_REM);
  });
  it('sticky lane cards, a visible scrollbar, a focusable named region when it overflows', () => {
    const flow = src('components/FlowDiagram.tsx');
    expect(flow).toMatch(/sticky top-0/);
    expect(flow).toMatch(/scroll-x-visible/);
    expect(flow).toMatch(/role: 'region', tabIndex: 0, 'aria-label'/);
    expect(flow).toMatch(/max-w-\[26rem\]/);
  });
});
