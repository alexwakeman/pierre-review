// THE PR VIEW'S TAB ON THE WIRE, THE STORY TAB, AND THE AI REVIEW TAB'S WIDE LAYOUT
// (docs/FRONTEND.md § PrDetail, § The AI Review tab → Wide layout).
//
// Pins:
//   1. `?prTab=ai_review` opens AI Review; the old `?prTab=claude_review` still does (an alias), and
//      the serializer only ever writes `ai_review`.
//   2. `?prTab=story` is a PR tab; the Story tab is listed only while the PR names a story (an ident),
//      LAST in the strip, and mounts the ONE story body (never a copy).
//   3. The AI Review tab mounts the shared rail layout; the run controls, Reviews and actions and Post
//      go through rail pieces (in place when narrow); the design is wide content.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend test/prTabWire.test.ts
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PR_DETAIL_TABS } from '../src/store/filters.js';

const location = { pathname: '/app/', search: '' };
(globalThis as unknown as { window: unknown }).window = {
  location,
  history: { replaceState: (): void => {} },
};
const { readFromUrl, prTabFromUrl, prTabToUrl } = await import('../src/hooks/useUrlState.js');

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string => readFileSync(join(here, '../src', rel), 'utf8');

describe('prTab on the wire', () => {
  it('writes ai_review for the AI Review tab, every other tab by its id', () => {
    expect(prTabToUrl('claude_review')).toBe('ai_review');
    for (const t of PR_DETAIL_TABS.filter((x) => x !== 'claude_review')) expect(prTabToUrl(t)).toBe(t);
  });
  it('reads ai_review, and the old claude_review and threads as aliases', () => {
    expect(prTabFromUrl('ai_review')).toBe('claude_review');
    expect(prTabFromUrl('claude_review')).toBe('claude_review');
    expect(prTabFromUrl('threads')).toBe('claude_review');
    expect(prTabFromUrl('comments')).toBe('activity');
    expect(prTabFromUrl('story')).toBe('story');
    expect(prTabFromUrl('nope')).toBeNull();
    expect(prTabFromUrl(null)).toBeNull();
  });
  it('a deep link seats the pair from either spelling', () => {
    location.search = '?view=pr-detail:7&prTab=ai_review';
    expect(readFromUrl().prDetailTab).toEqual({ prId: 7, tab: 'claude_review' });
    location.search = '?view=pr-detail:7&prTab=claude_review';
    expect(readFromUrl().prDetailTab).toEqual({ prId: 7, tab: 'claude_review' });
    location.search = '?view=pr-detail:7&prTab=story';
    expect(readFromUrl().prDetailTab).toEqual({ prId: 7, tab: 'story' });
  });
  it('the serializer goes through prTabToUrl (never the raw id)', () => {
    const src = read('hooks/useUrlState.ts');
    expect(src).toMatch(/p\.set\('prTab', prTabToUrl\(s\.prDetailTab\.tab\)\)/);
  });
});

describe('the Story tab', () => {
  const pd = read('components/PrDetail.tsx');
  it('is listed only while the PR names a story, before Fix; only Fix and Bot activity come after it', () => {
    expect(pd).toMatch(/const storyTabVisible = storyTickets\.length > 0;/);
    expect(pd).toMatch(/\.\.\.\(storyTabVisible \? \(\['story'\] as Tab\[\]\) : \[\]\),\s*(\/\/[^\n]*\n\s*)*\.\.\.\(aiFixTabEnabled \? \(\['ai_fix'\] as Tab\[\]\) : \[\]\),/);
    // Bot activity is LAST in the strip and in the ⌘K list: it appears only once its data loads,
    // so at the end it never shifts the 1–9 keys of the tabs before it.
    expect(pd).toMatch(/\.\.\.\(aiFixTabEnabled \? \(\['ai_fix'\] as Tab\[\]\) : \[\]\),\s*(\/\/[^\n]*\n\s*)*\.\.\.\(botTabVisible \|\| effectiveTab === 'bot_activity' \? \(\['bot_activity'\] as Tab\[\]\) : \[\]\),\s*\];/);
    expect(pd).toMatch(/\.\.\.\(aiFixTabEnabled \? \(\['ai_fix'\] as Tab\[\]\) : \[\]\),\s*(\/\/[^\n]*\n\s*)*\.\.\.\(botTabVisible \? \(\['bot_activity'\] as Tab\[\]\) : \[\]\),\s*\] as Tab\[\];/);
    // A stale ?prTab=story on a PR with no story reads as Overview, derived.
    expect(pd).toMatch(/tab === 'story' && pr != null && !storyTabVisible/);
  });
  it('mounts the one story body', () => {
    const tab = read('components/pr/PrStoryTab.tsx');
    expect(tab).toMatch(/<StoryViewBody\s+key=\{ticket\.ident\}/);
    // "Open ticket tab" is a quiet link in the story header's key row, never the tab's first line.
    expect(tab).toMatch(/headerLink=\{/);
    expect(tab).toMatch(/useOpenStory\(\)/);
    // The "Open story" menu item stays.
    expect(pd).toMatch(/label: 'Open ticket'/);
  });
});

describe('the AI Review tab: verdict band, one queue, one open item', () => {
  const tab = read('components/ClaudeReviewTab.tsx');
  it('no rail any more: the band leads, then the queue beside the open item, from the tab\'s own width', () => {
    expect(tab).not.toMatch(/<RailLayout\b|<RailPiece\b|REVIEW_RAIL/);
    expect(tab).toMatch(/<ReviewVerdictBand\b/);
    expect(tab).toMatch(/<ReviewQueueView\b/);
    // Side by side from the TAB's width; the PR drawer is always one column.
    expect(tab).toMatch(/const wide = !oneColumn && boxWidth >= QUEUE_SIDE_BY_SIDE_PX;/);
    // No run-name status block, no "In this review" counts, no section nav.
    expect(tab).not.toMatch(/In this review/);
    expect(tab).not.toMatch(/ReviewRailStatus|ReviewedAgo|RailSectionNav/);
  });
  it('the review history is a rail down the left, closed from the start; the design opens on demand; no Post… composer', () => {
    expect(tab).toMatch(/reviewSwitcherLabel\(/);
    // ONE rail holds every review and each person's latest; the old panel under the band is gone.
    expect(tab).toMatch(/<ReviewHistoryRail\b/);
    expect(tab).not.toMatch(/reviewsPanel|<ReviewsOnPrSection\b|<StandingsSection\b|review-switcher-panel/);
    // ⚠ It stays open until the reader closes it: picking a review only shows it (`onShow={showPick}`).
    // It starts CLOSED on every mount: nothing remembers it.
    expect(tab).toMatch(/onShow=\{showPick\}/);
    // The latest outcomes head the rail and do not change with the review on screen.
    expect(tab).toMatch(/standings=\{data\?\.teamView\?\.standings\}/);
    expect(tab).toMatch(/const \[railOpen, setRailOpenState\] = useState\(false\);/);
    expect(tab).not.toMatch(/REVIEW_HISTORY_KEY|parseReviewRailOpen/);
    // The band's "Review 2 of 2" opens and closes the same rail.
    expect(tab).toMatch(/<MetaButton onClick=\{toggleRail\} expanded=\{railOpen\}/);
    // The review's own box is measured, not the rail beside it.
    expect(tab).toMatch(/\{historyRail\}[\s\S]{0,200}<div ref=\{setBoxEl\} className="min-w-0 flex-1 space-y-4">/);
    expect(tab).toMatch(/reviewCountLine\(data\?\.teamView\?\.reviewCount\)/);
    // Posting is "Review and post", auto-posting or one finding's own Post: no Post… button, no composer.
    expect(tab).not.toMatch(/const composer\b|postOpen|canPostReview/);
    expect(tab).toMatch(/const designPanel = designOpen && \(/);
    // The main button hands the review to AI Fix.
    expect(tab).toContain('Fix from this review');
    expect(tab).not.toMatch(/Generate fix from this review/);
    expect(tab).not.toMatch(/Also read/);
  });
  it('the design is full width with its own Expand, and the run button keeps its AiRunGate', () => {
    // The PR's diagram is its own RailWide with its own Expand; the ticket's design is not on this tab.
    const diagrams = read('components/ClaudeReviewDiagrams.tsx');
    expect(diagrams.match(/<RailWide className=/g)?.length).toBe(1);
    expect(diagrams).toMatch(/<RailWideToggle className="ml-auto" \/>/);
    expect(diagrams).not.toMatch(/data\.stories\.map/);
    expect(tab).toMatch(/<AiRunGate kind="review" auth=\{data\?\.auth\} anyProvider provider=\{modelPick\.chosen\.provider\}[^>]*>/);
  });
  it('the queue carries every source, and no tick boxes or per-row buttons', () => {
    expect(tab).toMatch(/threadQueueItem\(t\)/);
    expect(tab).toMatch(/sonarQueueItem\(issue\)/);
    expect(tab).toMatch(/ciQueueItem\(item\)/);
    expect(tab).toMatch(/pointQueueItem\(p, /);
    const queue = read('components/ClaudeReviewQueue.tsx');
    expect(queue).not.toMatch(/type="checkbox"|lead=\{/);
    // The chat is ONE section of the tab (not docked in the queue); the open item only adds to it.
    expect(tab).toMatch(/<ReviewChatSection reviewId=\{chatReviewId\} prId=\{review\.prId\} reviewProvider=\{chatProvider\} \/>/);
    expect(tab).toMatch(/chatPrId=\{chatReviewId != null \? review\.prId : null\}/);
    expect(queue).not.toMatch(/<ReviewChatSection|chatEl/);
  });
});
