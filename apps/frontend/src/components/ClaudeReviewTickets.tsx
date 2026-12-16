// The user-story pieces that need MARKDOWN or an HREF, kept out of ClaudeReviewFollowUp.tsx
// (whose source guard keeps every model- or reader-typed string there as plain text):
//
//   JiraStoryView — a story Limn READ from Jira, shown read-only. Its text is the plugin's
//                   markdown conversion of the ticket, through the sanitising <Markdown>.
//   JiraKeyLink   — a Jira key linked to its ticket.
//   StoryText     — a story's description + acceptance criteria as markdown (the Story check's
//                   "Story" disclosure and the Open PRs ticket modal render through it too).
//
// A story's results reach GitHub as FINDINGS (each with the finding card's own Post / Reword /
// Ignore); the per-ticket "Post as comment" is retired. Every href here goes through
// `safeExternalUrl` (a Jira browse URL is customer-typed).
import type { ReactNode } from 'react';
import { safeExternalUrl } from '../lib/ui.js';
import type { TicketDraft } from '../lib/claudeReviewFollowUp.js';
import { criteriaHasOwnHeading } from '../lib/storyText.js';
import { Markdown } from './Markdown.js';
import { ExternalLinkIcon } from './Icons.js';

const MUTED = 'text-ui-mute';

/** A Jira key as a link to the ticket (plain text when the URL is not http/https). */
export function JiraKeyLink({ ticketKey, url }: { ticketKey: string; url?: string | null }): JSX.Element {
  const href = url != null ? safeExternalUrl(url) : undefined;
  if (href == null || href === '') {
    return <span className="font-mono text-meta font-semibold">{ticketKey}</span>;
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="hit inline-flex items-center gap-1 font-mono text-meta font-semibold text-ui-ink hover:underline"
    >
      {ticketKey}
      <ExternalLinkIcon size={11} />
    </a>
  );
}

/**
 * A Jira-read story's tab body: key (linked) and title, the field its criteria came from, then the
 * description and acceptance criteria as markdown. Read-only: the tab's × removes it.
 */
export function JiraStoryView({
  draft,
  actions,
  fieldControl,
  capHeight = true,
  linkKey = true,
}: {
  draft: TicketDraft;
  // false: the key is plain text, no link into the tracker (the Story check).
  linkKey?: boolean;
  // false inside a disclosure the reader opened: show the whole story, no inner scroll box.
  capHeight?: boolean;
  // Refresh, when this session can read the ticket.
  actions?: ReactNode;
  // "Criteria section: <field> · Change", and the picker when open.
  fieldControl?: ReactNode;
}): JSX.Element {
  return (
    <div className="space-y-2">
      <div className="flex items-start gap-2">
        {draft.key != null && (
          <span className="pt-0.5">
            <JiraKeyLink ticketKey={draft.key} url={linkKey ? draft.url : null} />
          </span>
        )}
        <span className="min-w-0 flex-1 break-words text-body font-medium">{draft.title}</span>
        {actions}
      </div>
      {fieldControl}
      <StoryText description={draft.description} acceptanceCriteria={draft.acceptanceCriteria} capHeight={capHeight} />
    </div>
  );
}

/**
 * A story's description and acceptance criteria as markdown (through the sanitising <Markdown>).
 * `capHeight` scrolls each part inside a short box (a pane); a modal lets them run.
 */
export function StoryText({
  description,
  acceptanceCriteria,
  capHeight = true,
}: {
  description: string;
  acceptanceCriteria: string;
  capHeight?: boolean;
}): JSX.Element {
  const box = capHeight ? 'max-h-56 overflow-y-auto text-meta' : 'text-body';
  return (
    <>
      {description.trim() !== '' && (
        <div className={box}>
          <Markdown>{description}</Markdown>
        </div>
      )}
      <div>
        {!criteriaHasOwnHeading(acceptanceCriteria) && (
          <div className={`text-meta font-medium ${MUTED}`}>Acceptance criteria</div>
        )}
        {acceptanceCriteria.trim() !== '' ? (
          <div className={box}>
            <Markdown>{acceptanceCriteria}</Markdown>
          </div>
        ) : (
          <p className="text-meta text-ui-ink">None taken from this ticket.</p>
        )}
      </div>
    </>
  );
}
