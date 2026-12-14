// A TICKET'S OWN STORY, read-only, as markdown — ONE mount:
//
//   StoryAsWritten  — the story view's "As written in Jira" (Ticket/StorySidePanel.tsx, the side
//                     column's Ticket tab): the title, description and acceptance criteria, and for a
//                     Jira ticket the field the criteria come from (chosen in Settings → Integrations).
//                     The people's comments are the host's (`StoryComments`), never here.
//   (The Open PRs ticket-key modal is GONE, 2026-10-18: the key opens the story view instead.)
//
// ⚠ NEVER ON A BOARD. The stored Jira row (`GET /api/prs/:id/tracker-ticket?key=`, written by the
// plugin's worker when the PR was received — no Jira call) is read when the story view's Ticket tab
// mounts it. Nothing here fetches on a list's or a card's mount. Pure half: lib/ticketStory.ts. Every
// href goes through `safeExternalUrl`.
import { useId } from 'react';
import type { ClaudeReviewTicket, TicketRef } from '@pierre-review/shared';
import { hasFixedAcSource, jiraSiteOf } from '../lib/jiraTicket.js';
import { pulledAcField, jiraStoryFromDetails, acFieldText } from '../lib/storyText.js';
import { ticketDraftFromStored } from '../lib/claudeReviewFollowUp.js';
import { storySourceOf } from '../lib/ticketStory.js';
import { safeExternalUrl } from '../lib/ui.js';
import { useStoredJiraTicket } from '../hooks/useJiraTicket.js';
import { useSettingsModal } from '../store/settingsModal.js';
import { JiraStoryView, StoryText } from './ClaudeReviewTickets.js';
import { TicketComments } from './TicketComments.js';

const MUTED = 'text-ui-mute';
const ERROR_TEXT = 'text-ui-danger';
const BTN =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-50 touch:h-10 touch:px-3';
const LINK_BTN = 'text-meta text-ui-ink hover:underline disabled:opacity-50';

/** The stored Jira row, with the criteria-field line and picker. */
function JiraStory({
  prId,
  jiraRef,
  fallback,
  linkKey,
  withComments,
}: {
  prId: number;
  jiraRef: TicketRef;
  fallback: ClaudeReviewTicket | null;
  linkKey: boolean;
  withComments: boolean;
}): JSX.Element {
  const { data, isLoading, isError, error } = useStoredJiraTicket(prId, jiraRef.key, true);
  const openSettings = useSettingsModal((st) => st.openSettings);
  // GitHub Issues: the criteria come from a fixed place (sub-issues, a task list, a section), so
  // there is no field to change.
  const fixedSource = hasFixedAcSource(jiraRef);
  if (isLoading) return <p className={`text-meta ${MUTED}`}>Reading {jiraRef.key}…</p>;
  if (isError || data == null) {
    return (
      <div className="space-y-2">
        <p className={`text-meta ${ERROR_TEXT}`}>
          {fixedSource && error instanceof Error && error.message !== '' ? error.message : `Could not read ${jiraRef.key}.`}
        </p>
        {fallback != null && <StoredStory ticket={fallback} url={jiraRef.url} linkKey={linkKey} />}
      </div>
    );
  }
  const chosen = pulledAcField(data);
  const draft = jiraStoryFromDetails(jiraRef, data, chosen);
  return (
    <div className="space-y-2">
      <JiraStoryView
        capHeight={false}
        draft={draft}
        linkKey={linkKey}
        fieldControl={
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta">
            <span className={MUTED}>Criteria from:</span>
            <span className="font-medium text-ui-ink">{acFieldText(draft)}</span>
            {/* The field is chosen per issue type in Settings → Integrations (JiraAcFieldSettings). */}
            {!fixedSource && (
              <button type="button" onClick={() => openSettings('issue-tracker')} className={LINK_BTN}>
                Change in Settings
              </button>
            )}
          </div>
        }
      />
      {/* The people's comments, from the same stored read (docs/TRACKERS.md § Ticket comments) —
          left out where the host shows them itself (the story view's StoryComments). */}
      {withComments && <TicketComments comments={data.comments} />}
    </div>
  );
}

/** A story Limn stored with a run (read from the tracker at the time; an older run's may be typed). */
function StoredStory({ ticket, url, linkKey }: { ticket: ClaudeReviewTicket; url: string | null; linkKey: boolean }): JSX.Element {
  const d = ticketDraftFromStored(ticket);
  // A typed story (an older run's) keeps no key; a key known from the block (and its link) is still shown.
  return (
    <JiraStoryView
      capHeight={false}
      linkKey={linkKey}
      draft={{
        ...d,
        ...(ticket.key != null && d.key == null ? { key: ticket.key } : {}),
        ...(url != null && d.url == null ? { url } : {}),
      }}
    />
  );
}

function StorySourceBody({
  source,
  prId,
  fallback,
  url,
  linkKey,
  withComments,
}: {
  source: Exclude<ReturnType<typeof storySourceOf>, { kind: 'none' }>;
  prId: number | null;
  fallback: ClaudeReviewTicket | null;
  url: string | null;
  linkKey: boolean;
  withComments: boolean;
}): JSX.Element | null {
  return source.kind === 'jira' ? (
    // `source` is 'jira' only with a PR to read through.
    prId != null ? <JiraStory prId={prId} jiraRef={source.ref} fallback={fallback} linkKey={linkKey} withComments={withComments} /> : null
  ) : (
    <StoredStory ticket={source.ticket} url={url} linkKey={linkKey} />
  );
}

/**
 * THE STORY VIEW'S "As written in Jira" (Ticket/StorySidePanel.tsx, the side column's Ticket tab): the
 * stored row (else a stored snapshot), OPEN from the start under a quiet label — the ticket's own words beside
 * the check. The comments are the host's (`StoryComments`), never here. Its tracker read is the stored
 * row (`GET /api/prs/:id/tracker-ticket`, DB only, written when the PR was received); it starts when
 * this mounts, i.e. when the story view is open on its Ticket tab — never on a board.
 */
export function StoryAsWritten({
  prId,
  jiraRef,
  stored,
  url,
  label,
}: {
  prId: number | null;
  jiraRef: TicketRef | null;
  stored: readonly (ClaudeReviewTicket | null | undefined)[];
  url: string | null;
  label: string;
}): JSX.Element | null {
  const headingId = useId();
  const source = storySourceOf(prId != null ? jiraRef : null, stored);
  if (source.kind === 'none') return null;
  const fallback = stored.find((t): t is ClaudeReviewTicket => t != null) ?? null;
  return (
    <section aria-labelledby={headingId} className="space-y-1.5" data-testid="story-as-written">
      <h3 id={headingId} className="text-meta font-medium text-ui-mute">
        {label}
      </h3>
      <StorySourceBody source={source} prId={prId} fallback={fallback} url={url} linkKey={false} withComments={false} />
    </section>
  );
}
