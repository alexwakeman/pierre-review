// THE STORY VIEW'S HEADER (docs/FRONTEND.md § The story view → Header). ONE row of facts — the ticket's
// key, its type, the link out to the tracker, and (pushed right) the status picker and the assignee
// picker — and the title. In the PR's Ticket tab, "Open ticket tab" is a quiet link in that row (never
// the tab's first line). On the story TAB the title is the page title (`PageHeader`, the one every
// destination's title sits on): the pickers are its actions and the key row sits under it.
import type { ReactNode } from 'react';
import { TRACKER_PROVIDER_LABEL, canAssignTickets } from '@pierre-review/shared';
import type { CardTicket } from '../../lib/cardTickets.js';
import { TicketAssigneeFact, TicketStatusChip } from '../Activity/OpenPrsCards.js';
import { TicketIcon } from '../Icons.js';
import { TrackerLinkOut } from '../TrackerLinkOut.js';
import { PageHeader } from '../ui/PageHeader.js';
import { TicketAssigneePicker } from './TicketAssigneePicker.js';

type HeaderTicket = CardTicket & { ident: string };

/** The status (the Jira picker, else a plain chip) and the assignee (the picker where Ensemble can
 *  assign, else the plain fact). */
function StatusAndAssignee({ t }: { t: HeaderTicket }): JSX.Element {
  const cat = t.statusCategory ?? null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-meta text-ui-mute">
      <TicketStatusChip t={t} cat={cat} single />
      {canAssignTickets(t.provider) ? (
        <TicketAssigneePicker ident={t.ident} assignee={t.assignee ?? null} trackerLabel={TRACKER_PROVIDER_LABEL[t.provider ?? 'jira']} />
      ) : (
        <TicketAssigneeFact t={t} />
      )}
    </span>
  );
}

/** Key · type · "Open in Jira" (· "Open ticket tab"). */
function KeyFacts({ t, openTab }: { t: HeaderTicket; openTab: ReactNode }): JSX.Element {
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ui-mute">
      <span className="inline-flex items-center gap-1 font-mono text-body font-semibold text-ui-ink">
        <TicketIcon size={13} className="shrink-0" />
        {t.key}
      </span>
      {t.issueType != null && <span>{t.issueType}</span>}
      <TrackerLinkOut url={t.url} provider={t.provider} />
      {openTab}
    </span>
  );
}

export function StoryHeader({
  t,
  headingId,
  page,
  openTab = null,
}: {
  t: HeaderTicket;
  headingId: string;
  /** The story TAB: the title is the page title. */
  page: boolean;
  /** The PR's Ticket tab: the quiet "Open ticket tab" link. */
  openTab?: ReactNode;
}): JSX.Element {
  const title = (
    <>
      <span className="sr-only">{t.key}: </span>
      {t.title ?? t.key}
    </>
  );
  if (page) {
    return (
      <PageHeader
        inset={false}
        testId="story-header"
        titleId={headingId}
        title={title}
        actions={<StatusAndAssignee t={t} />}
        sub={
          <div className="mt-1">
            <KeyFacts t={t} openTab={openTab} />
          </div>
        }
      />
    );
  }
  return (
    <header className="space-y-1.5 pb-3" data-testid="story-header">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <KeyFacts t={t} openTab={openTab} />
        <span className="ml-auto">
          <StatusAndAssignee t={t} />
        </span>
      </div>
      <h2 id={headingId} className="break-words text-title font-semibold leading-snug text-ui-ink">
        {title}
      </h2>
    </header>
  );
}
