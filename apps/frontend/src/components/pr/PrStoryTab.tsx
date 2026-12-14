import { useOpenStory } from '../../lib/ticketTab.js';
import { StoryViewBody } from '../Ticket/StoryViewBody.js';
import { ArrowIcon } from '../Icons.js';

// THE PR VIEW'S STORY TAB (`?prTab=story`; docs/FRONTEND.md § PrDetail → The Story tab): the story view
// of one of the PR's linked tickets, inside the PR — the SAME body the story tab and This Sprint's tray
// mount (`StoryViewBody`), never a copy, so its layout measures THIS pane (two columns full-screen on a
// wide screen, one in the drawer or on a phone) and its reads are the story view's own two DB reads,
// made when the tab is opened and not before. Listed only while the PR names a ticket Limn can open as
// a story (a `TicketRef.ident` — the "Open story" menu item's condition). A PR naming several stories
// gets one tab each ("Story FIN-1182", "Story FIN-1190", PrDetail). "Open ticket tab" — a quiet link in
// the story header's key row — opens the full story tab (`useOpenStory`, the one way in).

export interface PrStoryTicket {
  ident: string;
  key: string;
}

export function PrStoryTab({
  ticket,
  prId,
  oneColumn = false,
}: {
  ticket: PrStoryTicket;
  /** This PR: the story's unposted gaps can be posted to it from here. */
  prId: number;
  /** The PR drawer: always one column. */
  oneColumn?: boolean;
}): JSX.Element {
  const openStory = useOpenStory();
  return (
    <div className="px-5 py-2 max-md:px-3" data-testid="pr-story-tab" data-story={ticket.key}>
      {/* Keyed on the ticket, so switching stories starts the body afresh. "Open ticket tab" is a quiet
          link in the header's key row, never the tab's first line. */}
      <StoryViewBody
        key={ticket.ident}
        ident={ticket.ident}
        meta={{ key: ticket.key, title: null }}
        embedded
        postGapsPrId={prId}
        oneColumn={oneColumn}
        headerLink={
          <button
            type="button"
            onClick={() => openStory({ ident: ticket.ident, key: ticket.key, title: null })}
            className="hit inline-flex items-center gap-1 rounded-ui text-meta font-medium text-ui-ink hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent"
          >
            <ArrowIcon size={11} />
            Open ticket tab
          </button>
        }
      />
    </div>
  );
}
