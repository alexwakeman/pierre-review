// THE STORY VIEW'S WIDE LAYOUT, its pure half (components/Ticket/StoryViewBody.tsx measures it;
// test/storyLayout.test.ts; docs/FRONTEND.md § The story view → Wide layout).

/** The container width at which the story view goes to two columns: the ledger and, beside it, the
 *  Ticket / Design column (20–26rem). At this width the ledger keeps ~36rem, so a criterion row keeps
 *  its mark, ref, text and state word on one line; below it (This Sprint's tray, the PR drawer, a phone)
 *  one column reads better than two cramped ones. */
export const STORY_TWO_COLUMN_MIN_PX = 1000;

export function storyTwoColumn(containerWidth: number): boolean {
  return containerWidth >= STORY_TWO_COLUMN_MIN_PX;
}
