import type { AiFix, PrDetail } from '@pierre-review/shared';
import { useFilters } from '../../store/filters.js';

// THE AI FIX TAB'S LINKS BACK: what started a run, in one line, and "Open in AI Review" for an item (the
// picker's reading pane, the receipt). The finished fix itself is drawn by FixLedger.tsx (the receipt
// beside the diff); the chip report it replaced (Changes / Not addressed / No report / Left out) is the
// same data, folded by lib/aiFixView.ts `fixLedger`.

// Open the Claude Review tab, then bring the item into view once it has rendered. The tab mounts
// lazily and loads its review, so the element may take a moment to exist; give up quietly after
// ~3s (an older review's item is not on screen at all — the tab still opens). Each anchor is tried in
// order: a queue row (`review-queue-<key>`, its button pressed so the item opens) or a card's own id.
export function useOpenInReview(pr: PrDetail): (anchorIds: readonly string[]) => void {
  const openClaudeReview = useFilters((s) => s.openClaudeReview);
  return (anchorIds) => {
    openClaudeReview({
      id: pr.id,
      number: pr.number,
      title: pr.title,
      repoFullName: pr.repoFullName,
      authorLogin: null,
      authorDisplayName: null,
      authorAvatarUrl: null,
    });
    const until = Date.now() + 3000;
    const tick = (): void => {
      for (const id of anchorIds) {
        const el = document.getElementById(id);
        if (el == null) continue;
        const press = el.tagName === 'BUTTON' ? el : el.querySelector('button');
        if (id.startsWith('review-queue-') && press instanceof HTMLElement) press.click();
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (Date.now() < until) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
}

/** The review tab's anchors for a picker key (`finding:12`, `thread:7`…): its queue row, then the card's id. */
export function reviewAnchorsForKey(key: string): string[] {
  const out = [`review-queue-${key.replace(/[^A-Za-z0-9_-]/g, '-')}`];
  const m = /^finding:(\d+)$/.exec(key);
  if (m != null) out.push(`claude-finding-${m[1]}`);
  return out;
}

/** What started this run, in one line. Rows from removed seeds read as history. */
export function fixSourceLine(fix: AiFix): string {
  // An auto-started fix wears the "Auto fix" chip beside this line (AiFixTab.tsx), so the line
  // does not say it twice.
  switch (fix.seed) {
    case 'review': {
      const n = fix.reviewItems?.length ?? 0;
      // No source review ⇒ the CI-only seed ("Fix with AI" beside a finished CI check).
      const from = fix.sourceReviewId == null ? 'the CI check' : 'the AI review';
      return `Fix from ${from}${n > 0 ? ` (${n} item${n === 1 ? '' : 's'})` : ''}.`;
    }
    case 'plain':
      return 'Fix from your instruction.';
    case 'comments':
      return 'Fix from picked comments (no longer offered).';
    case 'ci_analysis':
      return 'Fix from the CI analysis (no longer offered).';
    default:
      return '';
  }
}
