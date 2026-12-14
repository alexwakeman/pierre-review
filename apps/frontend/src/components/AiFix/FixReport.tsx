import type { AiFix } from '@pierre-review/shared';

// WHAT STARTED A RUN, in one line. The AI Fix tab carries no "Open in AI Review" link (removed
// 2026-12-14): the reader reaches AI Review from the tab strip. The finished fix itself is drawn by
// FixLedger.tsx (the receipt beside the diff); the chip report it replaced (Changes / Not addressed / No report / Left out) is the
// same data, folded by lib/aiFixView.ts `fixLedger`.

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
