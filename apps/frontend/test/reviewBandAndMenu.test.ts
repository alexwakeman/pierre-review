// THE REVIEW TAB'S FOLDED BAND, ITS ⋯ MENU AND ITS FULL-HEIGHT LIST (2026-12-16).
//   - The band starts folded to ONE row: chevron, verdict, counts, then "Diagram this PR" and the run
//     buttons on the right. No commit hash. "Fix from this review" is the Fix tab's wrench alone.
//   - Check threads, Copy all, "Chat about this review" and the list's ⓘ live in a ⋯ menu at the top
//     right of the list; the chat shows nothing on the page until asked for.
//   - Wide, the list and the open item fill the scroll pane down to its bottom (`fillPaneHeight`).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fillPaneHeight, QUEUE_BLOCK_MIN_PX } from '../src/components/ClaudeReviewQueue.js';

const src = (f: string): string => readFileSync(join(__dirname, '../src', f), 'utf8');

describe('the list fills its pane', () => {
  it('takes the pane height less its offset and a 16px gap', () => {
    expect(fillPaneHeight(1000, 244)).toBe(740);
  });
  it('never goes below the floor', () => {
    expect(fillPaneHeight(600, 400)).toBe(QUEUE_BLOCK_MIN_PX);
  });
});

describe('the folded band', () => {
  const band = src('components/ClaudeReviewBand.tsx');
  const tab = src('components/ClaudeReviewTab.tsx');
  it('starts folded, the chevron on the left, the choice remembered', () => {
    expect(band).toMatch(/useState\(readBandOpen\)/);
    expect(band).toMatch(/getItem\(BAND_OPEN_KEY\) === '1'/);
    expect(band).toContain('data-testid="review-band-toggle"');
  });
  it('"Diagram this PR" is pinned to the first row, on the right; no commit hash there', () => {
    expect(tab).toMatch(/Diagram this PR\s*<\/MetaButton>/);
    expect(band).toMatch(/className="ml-auto [^"]*" data-testid="review-band-pinned"/);
    expect(tab).not.toMatch(/pinned=\{[\s\S]{0,200}shortSha\(review\.headSha\)/);
  });
  it('"Fix from this review" is the wrench alone, its name its label', () => {
    const btn = tab.slice(tab.indexOf('function FixFromReviewButton'), tab.indexOf('function useElementWidth'));
    expect(btn).toContain('aria-label="Fix from this review"');
    expect(btn).toContain('<WrenchIcon size={14} aria-hidden />');
    expect(btn).not.toMatch(/>\s*Fix from this review\s*</);
  });
});

describe('the list ⋯ menu', () => {
  const tab = src('components/ClaudeReviewTab.tsx');
  const queue = src('components/ClaudeReviewQueue.tsx');
  it('holds Check threads, Copy all, the chat and the list ⓘ, each a menu row', () => {
    const tools = tab.slice(tab.indexOf('function QueueMoreTools'));
    expect(tools).toContain('<CheckThreadsButton prId={checkThreadsPrId} menuRow />');
    expect(tools).toContain('Chat about this review');
    expect(tools).toContain('About this list');
    expect(tools.match(/MENU_ROW_ICON/g)?.length).toBeGreaterThanOrEqual(2);
    expect(tab).toMatch(/<CopyIcon size=\{14\} \/>/);
  });
  it('an ⓘ pressed inside never closes it, and its Escape never leaves the PR', () => {
    const menu = queue.slice(queue.indexOf('function QueueMoreMenu'));
    expect(menu).toContain(`t.closest('[role="dialog"]') != null`);
    expect(menu).toMatch(/hasActivePopover\(\)\) return;[\s\S]*?e\.stopImmediatePropagation\(\)/);
    expect(menu).toContain("addEventListener('keydown', onKey, true)");
  });
  it('the chat opens from the menu through the store, which reveals the section', () => {
    expect(src('store/reviewChatPins.ts')).toMatch(/show: \(prId\) => \{\s*set\(\{ focus: \{ prId, tick:/);
    expect(tab).toMatch(/showChat\(chatPrId\);\s*close\(\);/);
  });
});

describe('done here, still open on GitHub: the blue dot', () => {
  it('only a Done item whose thread is unresolved', async () => {
    const { doneButOpenOnGithub } = await import('../src/lib/reviewQueue.js');
    expect(doneButOpenOnGithub('done', false)).toBe(true);
    expect(doneButOpenOnGithub('done', true)).toBe(false);
    expect(doneButOpenOnGithub('done', null)).toBe(false);
    expect(doneButOpenOnGithub('to_fix', false)).toBe(false);
  });
  it('a team point carries the flag only while Done', async () => {
    const { pointQueueItem } = await import('../src/lib/reviewQueue.js');
    const base = {
      findingId: 7, reviewId: 1, origin: 'own', author: { you: true, poster: null }, providers: ['claude'], path: 'a.ts', line: 1,
      severity: 'warning', title: 'T', raisedAt: '2026-12-16T00:00:00Z', headSha: 'x', githubUrl: null, threadId: 3, posted: true,
      ignored: false, alsoRaisedBy: [], side: 'RIGHT', diffAnchorId: 'd',
    } as const;
    const done = pointQueueItem({ ...base, state: { kind: 'addressed', by: { you: true, poster: null }, at: 'x', reviewId: 2 }, openOnGithub: true } as never);
    expect(done.group).toBe('done');
    expect(done.openOnGithub).toBe(true);
    const open = pointQueueItem({ ...base, state: { kind: 'open' }, openOnGithub: true } as never);
    expect(open.openOnGithub).toBeUndefined();
  });
  it('the row draws it in the "Likely addressed" thread colour, left of the mark', () => {
    const row = src('components/ui/ReviewQueue.tsx');
    expect(row).toMatch(/item\.openOnGithub === true && \(\s*<span[\s\S]*?absolute left-3[\s\S]*?DERIVED_STATE_META\.likely_addressed\.color/);
  });
});
