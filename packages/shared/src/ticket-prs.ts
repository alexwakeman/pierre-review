import type { JiraStatusCategory, TimelinePr, TrackerProvider } from './types.js';
import type { SprintBrief, SprintBriefState } from './sprint-graph.js';
import type { TicketComment } from './ticket-comments.js';
import type { TicketAcLocation } from './ticket-layout.js';

// THE STORY VIEW (the ticket tab) — one ticket's story and pull requests, in isolation (docs/FRONTEND.md § The story view;
// docs/API.md § GET /api/ticket-prs). CORE and FREE: PR data is free, so the tab is free wherever it
// is opened from (a Pro surface's button still needs that surface to be open).
//
//   GET /api/ticket-prs?workspace=<id>&ident=<trackerTicketIdent>  →  TicketPrsResponse
//
// DB-only (`read` tier): the stored ticket rows (`tracker_tickets`, incl. manual links) on the
// workspace tracker's CURRENT site, joined to `pull_requests`, built into the SAME `TimelinePr` rows the
// Open PRs cards draw (`buildTimelinePrs`) so the tab reuses `OpenPrsCards` (open, and
// `variant="merged"`). NO tracker call, NO GitHub call.
//
//   • MEMBERSHIP is the ticket review's (`ticketMembers`): this account, the same site + key, any
//     workspace, state 'ok'. Rows are LISTED only for repos in THIS workspace; PRs in other workspaces'
//     repos are COUNTED (`outsideWorkspace`), never listed.
//   • `?workspace=` resolves like every scoped route (absent / unknown / another tenant's → Default) and
//     is echoed. An ident that does not parse, or names another tracker / site than the workspace's,
//     answers `found: false` with empty lists — never a 404 (no existence oracle).

/** The tab key prefix: `ticket:<ident>` (the ident verbatim; URLSearchParams escapes it in `view=`). */
export const TICKET_TAB_PREFIX = 'ticket:';

/** PRs listed per state at most (a payload guard; a real ticket rarely has more). */
export const TICKET_PRS_MAX = 100;

export interface TicketPrsTicket {
  key: string;
  /** From the freshest stored row; null when never read. */
  title: string | null;
  /** Browse URL — render through `safeExternalUrl`. */
  url: string | null;
  provider: TrackerProvider;
  status: { name: string; category: JiraStatusCategory | null } | null;
  /** The freshest row's assignee (null = nobody). Absent from an older server. */
  assignee?: { name: string; avatarUrl: string | null } | null;
}

export interface TicketPrsResponse {
  workspaceId: number;
  /** Echo of the request's ident. */
  ident: string;
  /** false = unparseable, or not this workspace tracker's site: everything below is empty. */
  found: boolean;
  /** null when `found` is false or no stored row exists for it on this site. */
  ticket: TicketPrsTicket | null;
  /** Newest activity first (as /api/open-prs). */
  open: TimelinePr[];
  /** Newest merge first. */
  merged: TimelinePr[];
  /** Closed without merging, newest first. */
  closed: TimelinePr[];
  /** PRs on this ticket in repos outside this workspace — counted, not listed. */
  outsideWorkspace: number;
  /** A list hit TICKET_PRS_MAX. */
  truncated: boolean;
}

// ── The story view's ticket text and brief ───────────────────────────────────────────────────────
//
//   GET /api/ticket-story?workspace=<id>&ident=<trackerTicketIdent>  →  TicketStoryResponse
//
// DB-only (`read` tier), CORE and FREE. ONE ticket's stored SPRINT text (this workspace's
// `sprint_tickets` row, in the sprint or not, else its `sprint_ref_tickets` row) on the tracker's
// CURRENT site, and its CURRENT sprint brief (Claude's summary + itemised criteria; text hash +
// SPRINT_BRIEF_VERSION). It is how a ticket with NO pull request still gets its header facts, its
// story and its summary. Workspace resolution as above; an ident Limn holds no sprint text for answers
// `found: false` with nulls — never a 404.

export interface TicketStoryTicket {
  key: string;
  title: string | null;
  url: string | null;
  provider: TrackerProvider;
  status: { name: string; category: JiraStatusCategory | null } | null;
  issueType: string | null;
  assignee: { name: string; avatarUrl: string | null } | null;
  epic: { key: string; title: string | null } | null;
  /** In this workspace's current sprint. */
  inSprint: boolean;
}

export interface TicketStoryResponse {
  workspaceId: number;
  ident: string;
  found: boolean;
  ticket: TicketStoryTicket | null;
  /** 'current' = `brief` is today's; 'pending' = the brief pass will read this text after the next
   *  sprint read; 'off' = agentic AI does not run here; 'none' = nothing will summarise it (not found,
   *  or it left the sprint). */
  briefState: SprintBriefState | 'none';
  /** The CURRENT brief only; null otherwise. */
  brief: SprintBrief | null;
  /** The ticket's text as the sprint read stored it ('' when empty); null when not found. */
  story: { description: string; acceptanceCriteria: string } | null;
  /** The people's comments on the ticket as stored (`tracker_ticket_comments`, every tracker; bots
   *  left out), OLDEST first, ≤ TICKET_COMMENTS_KEPT. Read per ticket, so present even when `found` is
   *  false (a ticket with PRs but no sprint text). [] when none are stored. Absent from an older server. */
  comments: TicketComment[];
  /** The story's WORK SUMMARY (`ticket_work_summaries`, docs/CLAUDE-REVIEW.md § Work summaries): one
   *  short paragraph, at most three sentences, saying what the story delivers — no repo or PR named.
   *  Made the first time an agent looks at the ticket's current text; null when none is stored for
   *  TODAY's text (never made yet, or the text changed since). Read even when `found` is false (the
   *  text then comes from the PR's stored ticket). */
  workSummary: string | null;
}

// ── The story view's status picker — A TRACKER WRITE (Jira only) ───────────────────────────
//
//   GET  /api/ticket-status/transitions?workspace=<id>&ident=…  →  TicketTransitionsResponse
//   POST /api/ticket-status?workspace=<id>  { ident, transitionId }  →  TicketStatusChangeResponse
//
// docs/TRACKERS.md § The status change. The GET is made when the picker OPENS, never on mount: one
// Jira call (`/rest/api/2/issue/{key}/transitions`), plus a permission check only when Jira offers
// nothing. The POST makes the transition the reader picked, re-reads the ticket's status and writes
// it to every stored row of that ticket. Both refuse a ticket Limn holds no row for (not a proxy),
// a workspace whose tracker is not Jira, and an ident on another site. Every failure answers a
// sentence Limn wrote, never Jira's.

export interface TicketTransition {
  /** Jira's transition id — what the POST sends back. */
  id: string;
  /** The transition's own name ("Start progress"). */
  name: string;
  /** The status it leads to. */
  to: { name: string; category: JiraStatusCategory | null };
}

export interface TicketTransitionsResponse {
  workspaceId: number;
  ident: string;
  /** Only the transitions Jira allows from the current status, in Jira's order. Transitions that
   *  need fields only Jira's own form asks for are left out. */
  transitions: TicketTransition[];
  /** false = the saved Jira token may not change this issue (asked only when `transitions` is
   *  empty); null = not asked, or Jira did not say. */
  canTransition: boolean | null;
}

export interface TicketStatusChangeBody {
  ident: string;
  transitionId: string;
}

export interface TicketStatusChangeResponse {
  workspaceId: number;
  ident: string;
  /** The status Jira reports after the change; null when the re-read failed (the change was made). */
  status: { name: string; category: JiraStatusCategory | null } | null;
}

/** The one-line refusal when the saved token may not change an issue. */
export const TICKET_STATUS_NO_PERMISSION = 'Your Jira token cannot change this issue.';

// ── The story view's assignee picker — A TRACKER WRITE (Jira, GitHub Issues, Linear) ────────────────
//
//   GET  /api/ticket-assignees?workspace=<id>&ident=…  →  TicketAssignablesResponse
//   POST /api/ticket-assignee?workspace=<id>  { ident, assigneeId }  →  TicketAssignResponse
//
// docs/TRACKERS.md § The assignee change. The GET is made when the picker OPENS, never on mount: the
// people the tracker lets this ticket be assigned to (Jira: the project's assignable users; GitHub
// Issues: the repository's assignable users; Linear: the team's active members), kept for a few
// minutes per workspace. The POST assigns the ticket to one of them (or nobody), reads the assignee
// back and writes it to every stored row of that ticket. Both refuse a ticket Limn holds no row for,
// a tracker that cannot assign (Notion), and an ident on another site. Every failure answers a
// sentence Limn wrote.

/** The trackers whose tickets Limn can assign. Notion is read-only in Limn. */
export const TICKET_ASSIGN_PROVIDERS: readonly TrackerProvider[] = ['jira', 'github', 'linear'];

export function canAssignTickets(provider: TrackerProvider | null | undefined): boolean {
  return provider != null && TICKET_ASSIGN_PROVIDERS.includes(provider);
}

/** The longest assignee id the POST accepts. */
export const TICKET_ASSIGNEE_ID_MAX = 256;

export interface TicketAssignable {
  /** The tracker's own id for the person, as the POST sends it back. */
  id: string;
  /** How the ticket names its assignee once assigned (GitHub: the login). */
  name: string;
  /** A second line that tells two people apart (GitHub: the full name); null when none. */
  detail: string | null;
  /** https only — render through `safeExternalUrl`. */
  avatarUrl: string | null;
}

export interface TicketAssignablesResponse {
  workspaceId: number;
  ident: string;
  /** Sorted by name. */
  users: TicketAssignable[];
  /** The tracker had more people than Limn lists. */
  truncated: boolean;
}

export interface TicketAssignBody {
  ident: string;
  /** A `TicketAssignable.id`; null = unassign. */
  assigneeId: string | null;
}

export interface TicketAssignResponse {
  workspaceId: number;
  ident: string;
  /** The assignee after the change (null = nobody). */
  assignee: { name: string; avatarUrl: string | null } | null;
}

// ── THE TICKET UPDATE (the reader's press in the build tab's plan panel) ─────────────────────────────
//
//   POST /api/ticket-update?workspace=<id>  { ident, description, acceptanceCriteria }  →  TicketUpdateResponse
//   GET  /api/ticket-update/current?workspace=<id>&ident=<ident>                     →  TicketUpdateCurrent
//
// docs/TRACKERS.md § The ticket update. Jira only, like the status change, and behind the same
// not-a-proxy gate. Writes the fields the reader sent (null = leave that field as it is), in ONE PUT:
// the description as markdown, converted to Jira's wiki markup; the acceptance criteria in their
// field's OWN format (Jira's editmeta: a rich-text field gets wiki markup, a one-line text field plain
// text of at most 255 characters, any other type is refused), or — when the ticket keeps its criteria
// in the description — spliced into the description's criteria section. Nothing else writes the
// ticket: no automation, no retry.

/** The longest text one field may carry (the plan's own cap on a drafted field). */
export const TICKET_UPDATE_FIELD_MAX = 12_000;

export interface TicketUpdateBody {
  ident: string;
  /** The whole new description, in markdown; null leaves it. */
  description: string | null;
  /** The whole new acceptance criteria, in markdown; null leaves them. */
  acceptanceCriteria: string | null;
}

export interface TicketUpdateResponse {
  workspaceId: number;
  ident: string;
  /** What was written. */
  updated: { description: boolean; acceptanceCriteria: boolean };
  /** The field the criteria went into ("Acceptance Criteria"), or null when they were not written to a field. */
  criteriaField: string | null;
  /** Where the criteria went: their own field, the description's criteria section, or nowhere (not sent). */
  criteriaWritten: 'field' | 'description' | null;
}

/** The ticket as Limn holds it, for the plan panel's review. DB only. */
export interface TicketUpdateCurrent {
  workspaceId: number;
  ident: string;
  /** The update route can write it (the workspace's tracker is Jira). */
  jira: boolean;
  /** Markdown, as stored. When the criteria live in the description, the WHOLE description. */
  description: string;
  /** Markdown, as stored (the field's text, or the description's criteria section). */
  acceptanceCriteria: string;
  acLocation: TicketAcLocation;
  /** When Limn last read the ticket. */
  readAt: string | null;
}

/** Kept for old clients: the route now splices criteria into the description instead of refusing. */
export const TICKET_UPDATE_NO_CRITERIA_FIELD =
  'This ticket keeps its acceptance criteria in the description. Put them in the description and clear the criteria box.';

/** `CriteriaFieldNotEditable`: the field is not on Jira's edit screen, or not a text field. */
export const TICKET_UPDATE_FIELD_NOT_EDITABLE =
  "Jira does not let Ensemble write this ticket's acceptance criteria field. Copy the text into the ticket instead.";

/** `CriteriaTooLong`: a one-line text field and a longer text. */
export const TICKET_UPDATE_FIELD_ONE_LINE =
  "This ticket's acceptance criteria field holds one line of at most 255 characters. Shorten the text, or copy it into the ticket.";
