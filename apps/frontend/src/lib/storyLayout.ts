// THE STORY VIEW'S LAYOUT, its pure half (components/Ticket/StoryViewBody.tsx measures it;
// test/storyLayout.test.ts; docs/FRONTEND.md § The story view → Wide layout).

/** The container width at which the story view goes to two columns: the ledger and, beside it, the
 *  open Ticket panel (20–26rem). At this width the ledger keeps ~36rem, so a criterion row keeps
 *  its mark, ref, text and state word on one line; below it (This Sprint's tray, the PR drawer, a phone)
 *  one column reads better than two cramped ones. */
export const STORY_TWO_COLUMN_MIN_PX = 1000;

export function storyTwoColumn(containerWidth: number): boolean {
  return containerWidth >= STORY_TWO_COLUMN_MIN_PX;
}

/** The width from which the COLLAPSED Ticket panel is a narrow column on the right of the ledger (~28rem):
 *  below it (a phone, a very narrow drawer) it is one compact "Ticket as written" row above the ledger. */
export const STORY_TICKET_RAIL_MIN_PX = 448;

export function storyTicketRailFits(containerWidth: number): boolean {
  return containerWidth >= STORY_TICKET_RAIL_MIN_PX;
}
