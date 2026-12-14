import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  TRACKER_PROVIDER_LABEL,
  foldCriterionConfirmations,
  storyDocsItemsByN,
  type SprintGraphNode,
  type StoryDocsCriterion,
  type StoryDocsCriterionItem,
  type TicketMergedPr,
  type TicketRef,
  type TicketReviewState,
  type TimelinePr,
} from '@pierre-review/shared';
import { useAiCapabilities } from '../../hooks/useAiCapabilities.js';
import { workspaceKey } from '../../hooks/useActivity.js';
import { useClaudeReviewStates } from '../../hooks/useClaudeReview.js';
import { useCriterionConfirmationWrite, useCriterionConfirmations } from '../../hooks/useCriterionConfirmations.js';
import { useStartStoryDocsAlignment, useStoryDocsAlignment, useStoryDocsStarting } from '../../hooks/useStoryDocsAlignment.js';
import { useTicketPrs, useTicketStory } from '../../hooks/useTicketPrs.js';
import { useTicketReviewById, useTicketReviewStates } from '../../hooks/useTicketReview.js';
import { useRepos, useUsers } from '../../hooks/useTimeline.js';
import { reviewTexts, type KnownPr } from '../../lib/reviewPrRefs.js';
import { criteriaMatch, shownRun } from '../../lib/storyDocsAlignment.js';
import { storyTwoColumn } from '../../lib/storyLayout.js';
import { newSinceCheckIds } from '../../lib/ticketComments.js';
import { prLabelOf } from '../../lib/ticketReview.js';
import { storyDesignOffered, storyFallbackTicket, storySummaryOf, storyViewTicket } from '../../lib/ticketStory.js';
import { indexUsers } from '../../lib/ui.js';
import { useFilters } from '../../store/filters.js';
import { ticketKeyOfIdent, usePinnedTabs, type TabMeta } from '../../store/pinnedTabs.js';
import { useStoryDesign } from '../Activity/StoryDesignSection.js';
import { StoryDocsAlignmentBlock, StoryDocsButton } from '../Activity/StoryDocsAlignment.js';
import { ReviewPrRefsProvider } from '../ReviewPrRefs.js';
import { StoryBuildEntry, StoryBuildEntryProvider, type StoryBuildEntryFacts } from '../StoryBuild/StoryBuildEntry.js';
import { MemberCards } from '../TicketReviewParts.js';
import { StoryAsWritten } from '../TicketStory.js';
import type { StoryChatPrefill } from './StoryChat.js';
import { StoryHeader } from './StoryHeader.js';
import { AlsoAskedFor, BriefCriteriaLedger, CheckTail, CriteriaLedger, type CriteriaHand } from './StoryLedger.js';
import { StoryPrList } from './StoryPrList.js';
import { StorySidePanel } from './StorySidePanel.js';
import { StoryStateLine } from './StoryStateLine.js';

// THE STORY VIEW'S BODY (docs/FRONTEND.md § The story view) — one ticket, criteria first:
//
//   header       key · type · "Open in Jira" (· "Open ticket tab" in the PR's tab) · status · assignee; title
//   state line   ONE mark (the overall verdict), "2 of 3 criteria met", the check's sentence; its age, what changed
//                since, the automatic check and Re-check, together (StoryStateLine.tsx)
//   main column  THE LEDGER: Acceptance criteria (how the code meets each, inside its row) · Also asked for
//                (+ the comments new since the check) · Not asked for · the check's own notes · Docs check
//                (its button beside it) · Pull requests (one line each; the build entry in the heading;
//                "What each PR adds" under it)
//   side column  Ticket | Design tabs, "Ask about this story" docked under both (StorySidePanel.tsx)
//
// THREE HOSTS, ONE BODY: the story TAB (TicketTabView.tsx, `page`), This Sprint's story TRAY
// (Sprint/SprintStoryTray.tsx, with the board's node for the build action, no design) and the PR view's
// Ticket tab (pr/PrStoryTab.tsx, `embedded`). All mount THIS component, never a copy. Two columns from
// THIS component's own width (`storyTwoColumn`, a ResizeObserver — never the window: the tray is narrow
// on a wide screen); `oneColumn` forces one (the PR drawer). One column: header, state, ledger, then the
// side column's tabs and the chat.
//
// READS, every one of them the story view's before this redesign (no new fetch): GET /api/ticket-prs and
// GET /api/ticket-story (DB only), the ticket check's batched state and its latest run, the docs check,
// the design, the AI review states of the listed open PRs (one batched read), and the stored tracker row
// behind "As written" (DB only; it opens from the start now). `workspaceId === null` renders nothing.

const MUTED = 'text-ui-mute';
const NO_DOCS_ITEMS: ReadonlyMap<number, StoryDocsCriterionItem> = new Map();

/** This element's width, measured (never the window's). */
function useOwnWidth(): [(el: HTMLDivElement | null) => void, number] {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (el == null) return;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w != null) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width];
}

/** A story check re-reads the ticket's comments before it runs, and the states read counts the ones it
 *  did not see. When either moves after mount, read the stored comments again — never on mount. */
function useRefetchCommentsAfterCheck(workspaceId: number | null, ident: string, state: TicketReviewState | undefined): void {
  const qc = useQueryClient();
  const sig = `${state?.checkedAt ?? ''}|${state?.newComments ?? 0}`;
  const prev = useRef(sig);
  useEffect(() => {
    if (sig === prev.current) return;
    prev.current = sig;
    void qc.invalidateQueries({ queryKey: ['ticket-story', workspaceKey(workspaceId), ident] });
  }, [qc, sig, workspaceId, ident]);
}

const NO_KNOWN: readonly KnownPr[] = [];

/** PR references in model text become in-app buttons once a check is loaded. ALWAYS mounted (an empty
 *  index before then): swapping a wrapper in when a new run loads would remount the whole body and
 *  drop open rows, the side tab and the story chat. */
function RefsScope({ known, texts, repo, children }: { known: KnownPr[] | null; texts: string[]; repo: string; children: ReactNode }): JSX.Element {
  return (
    // No PR is "the one being viewed" here, so every ref is a link.
    <ReviewPrRefsProvider currentPrId={-1} currentRepoFullName={repo} known={known ?? NO_KNOWN} texts={texts}>
      {children}
    </ReviewPrRefsProvider>
  );
}

export function StoryViewBody({
  ident,
  meta,
  page = false,
  embedded = false,
  oneColumn = false,
  sprintNode = null,
  headerLink = null,
}: {
  /** This Sprint's tray: the board's node for this ticket, so the story's build action reads it and
   *  fetches nothing (StoryBuild/StoryBuildEntry.tsx). */
  sprintNode?: SprintGraphNode | null;
  /** The PR view's Ticket tab (PrStoryTab): the chat warms up only once used. */
  embedded?: boolean;
  /** Always one column (the PR drawer's Ticket tab). */
  oneColumn?: boolean;
  /** The story TAB (TicketTabView): the ticket's title is the page title. */
  page?: boolean;
  /** Shared `trackerTicketIdent`. */
  ident: string | null;
  /** What the opener knew (the header's fallback until a read names the ticket). */
  meta: { key: string; title: string | null } | null;
  /** A quiet link in the header's key row (the PR's Ticket tab: "Open ticket tab"). */
  headerLink?: ReactNode;
}): JSX.Element | null {
  const openPrDetailTab = usePinnedTabs((s) => s.openPrDetailTab);
  const openClaudeReview = useFilters((s) => s.openClaudeReview);
  const workspaceId = useFilters((s) => s.workspaceId);
  const ai = useAiCapabilities();
  const prsQ = useTicketPrs(workspaceId, ident);
  const storyQ = useTicketStory(workspaceId, ident);
  const headingId = useId();
  const [measure, width] = useOwnWidth();
  const [prefill, setPrefill] = useState<StoryChatPrefill | null>(null);

  const { data: users } = useUsers();
  const { data: repos } = useRepos();
  const usersById = useMemo(() => indexUsers(users), [users]);
  const repoNameById = useMemo(() => new Map((repos ?? []).map((r) => [r.id, r.fullName])), [repos]);

  const data = prsQ.data;
  const found = data?.found === true || storyQ.data?.found === true;
  const ticket = useMemo(
    () =>
      ident == null
        ? null
        : storyViewTicket(
            ident,
            { key: meta?.key ?? ticketKeyOfIdent(ident), title: meta?.title ?? null },
            data?.ticket,
            storyQ.data?.ticket,
          ),
    [ident, meta?.key, meta?.title, data?.ticket, storyQ.data?.ticket],
  );
  const open = useMemo(() => data?.open ?? [], [data?.open]);
  const closed = data?.closed ?? [];
  const mergedRows = useMemo<TicketMergedPr[]>(
    () =>
      (data?.merged ?? []).map((pr) => {
        const u = pr.authorId != null ? usersById.get(pr.authorId) : undefined;
        return {
          prId: pr.id,
          repoId: pr.repoId,
          repoFullName: repoNameById.get(pr.repoId) ?? '',
          number: pr.number,
          title: pr.title,
          authorLogin: u?.githubLogin ?? null,
          authorDisplayName: u?.displayName ?? null,
          authorAvatarUrl: u?.avatarUrl ?? null,
          mergedAt: pr.mergedAt ?? pr.closedAt ?? pr.updatedAt,
        };
      }),
    [data?.merged, usersById, repoNameById],
  );
  const prTotal = open.length + mergedRows.length + closed.length;
  const buildFacts = useMemo<StoryBuildEntryFacts>(() => ({ sprintNode, prTotal }), [sprintNode, prTotal]);

  // THE TICKET CHECK: its batched state (the read the story stack made) and its latest run.
  const checkOn = ai.enabled && found;
  const statesQ = useTicketReviewStates(ident != null ? [ident] : [], checkOn);
  const state = checkOn ? statesQ.data?.states.find((s) => s.ident === ident) : undefined;
  const summary = storySummaryOf(state, storyQ.data);
  const reviewQ = useTicketReviewById(summary.kind === 'review' ? summary.runId : null);
  const review = summary.kind === 'review' ? reviewQ.data : undefined;
  const succeeded = review?.status === 'succeeded' && review.assessment != null ? review : null;
  const brief = summary.kind === 'brief' ? summary.brief : null;
  // "CONFIRMED BY HAND": the reader's own statements, folded against THIS run's criteria (shared
  // `foldCriterionConfirmations`). null while not loaded: nothing is offered or counted then.
  const confirmationsQ = useCriterionConfirmations(succeeded?.id ?? null);
  const hand = useMemo(
    () =>
      succeeded?.assessment != null && confirmationsQ.data != null
        ? foldCriterionConfirmations(succeeded.assessment.criteria, confirmationsQ.data.confirmations)
        : null,
    [succeeded, confirmationsQ.data],
  );
  const handWrite = useCriterionConfirmationWrite(succeeded?.id ?? null);
  const { confirm: handConfirm, withdraw: handWithdraw } = handWrite;
  const handActions = useMemo<CriteriaHand | null>(() => {
    if (hand == null) return null;
    const refOfId = (id: number): string | null => [...hand.byRef.values()].find((m) => m.confirmation.id === id)?.ref ?? null;
    return {
      fold: hand,
      confirm: (ref) => handConfirm.mutate(ref),
      withdraw: (confirmationId) => handWithdraw.mutate({ confirmationId, ref: refOfId(confirmationId) ?? '' }),
      confirmingRef: handConfirm.isPending ? (handConfirm.variables ?? null) : null,
      withdrawingId: handWithdraw.isPending ? (handWithdraw.variables?.confirmationId ?? null) : null,
      failedRef: handConfirm.isError ? (handConfirm.variables ?? null) : handWithdraw.isError ? (handWithdraw.variables?.ref ?? null) : null,
    };
  }, [hand, handConfirm, handWithdraw]);
  // Who starts the check: any PR on the ticket (open first, then merged).
  const storyPrId = open[0]?.id ?? mergedRows[0]?.prId ?? null;

  // THE COMMENTS (the story read's): those written after the check are its "Not checked" rows.
  const comments = storyQ.data?.comments;
  const newIds = useMemo(() => newSinceCheckIds(comments ?? [], state), [comments, state]);
  const newComments = useMemo(() => (comments ?? []).filter((c) => newIds.has(c.id)), [comments, newIds]);
  useRefetchCommentsAfterCheck(workspaceId, ident ?? '', state);

  // THE DOCS CHECK: one read + one start, shared by its button and its block.
  const docsQ = useStoryDocsAlignment(workspaceId, ident ?? '');
  const docsStart = useStartStoryDocsAlignment(workspaceId, ident ?? '');
  const docsStarting = useStoryDocsStarting(workspaceId, ident ?? '');
  const shownCriteria = useMemo<StoryDocsCriterion[] | null>(() => {
    if (succeeded?.assessment != null) return succeeded.assessment.criteria.map((c, i) => ({ n: i + 1, text: c.text }));
    if (brief != null) return brief.criteria.map((c) => ({ n: c.n, text: c.text }));
    return null;
  }, [succeeded, brief]);
  const docsRun = shownRun(docsQ.data);
  const docsAttached = criteriaMatch(docsRun, summary.kind, shownCriteria);
  const docsItems = useMemo(() => (docsAttached ? storyDocsItemsByN(docsRun?.result) : NO_DOCS_ITEMS), [docsAttached, docsRun]);

  // THE DESIGN: the story tab and the PR's tab (This Sprint's tray leaves it out).
  const design = useStoryDesign(ident ?? '', (page || embedded) && storyDesignOffered(ai.enabled, prTotal - closed.length));

  // THE AI REVIEW of each listed open PR: ONE batched read.
  const openIds = useMemo(() => open.map((p) => p.id), [open]);
  const { data: claudeData } = useClaudeReviewStates(openIds, ai.enabled);
  const reviewStates = useMemo(() => new Map((claudeData?.states ?? []).map((st) => [st.prId, st])), [claudeData]);

  const labelOf = useMemo(
    () =>
      prLabelOf([
        ...open.map((p) => ({ prId: p.id, number: p.number, repo: repoNameById.get(p.repoId) ?? null })),
        ...mergedRows.map((m) => ({ prId: m.prId, number: m.number, repo: m.repoFullName })),
      ]),
    [open, mergedRows, repoNameById],
  );
  const known = useMemo<KnownPr[] | null>(
    () => (review != null ? review.members.map((m) => ({ prId: m.prId, repoFullName: m.repo, number: m.number, title: m.title })) : null),
    [review],
  );
  const texts = useMemo(() => (review != null ? reviewTexts(null, [review]) : []), [review]);
  const homeRepo = review?.members.find((m) => m.prId === review.originPrId)?.repo ?? review?.members[0]?.repo ?? '';

  if (workspaceId == null || ident == null || ticket == null) return null;

  const metaOf = (pr: TimelinePr): TabMeta => {
    const u = pr.authorId != null ? usersById.get(pr.authorId) : undefined;
    return {
      id: pr.id,
      number: pr.number,
      title: pr.title,
      repoFullName: repoNameById.get(pr.repoId) ?? '',
      authorLogin: u?.githubLogin ?? null,
      authorDisplayName: u?.displayName ?? null,
      authorAvatarUrl: u?.avatarUrl ?? null,
    };
  };
  const openPr = (pr: TimelinePr): void => openPrDetailTab(metaOf(pr), { fromActivity: true });
  const openMerged = (m: TicketMergedPr): void =>
    openPrDetailTab(
      {
        id: m.prId,
        number: m.number,
        title: m.title,
        repoFullName: m.repoFullName,
        authorLogin: m.authorLogin,
        authorDisplayName: m.authorDisplayName,
        authorAvatarUrl: m.authorAvatarUrl,
      },
      { fromActivity: true },
    );

  const tracker = TRACKER_PROVIDER_LABEL[ticket.provider ?? 'jira'];
  const jiraRef: TicketRef | null =
    ticket.url != null ? { key: ticket.key, url: ticket.url, provider: ticket.provider ?? 'jira', canFetchDetails: true } : null;
  const fallback = storyFallbackTicket(storyQ.data, ticket.key, ticket.url);
  const asWritten = (
    <StoryAsWritten
      prId={storyPrId ?? review?.originPrId ?? null}
      jiraRef={jiraRef}
      stored={[review?.ticket, fallback]}
      url={ticket.url}
      label={`As written in ${tracker}`}
    />
  );
  const two = !oneColumn && storyTwoColumn(width);
  const askHowToTest = ai.enabled ? (question: string) => setPrefill((p) => ({ text: question, n: (p?.n ?? 0) + 1 })) : null;
  const docsOn = ai.enabled;

  const main = (
    <div className="min-w-0 space-y-7" data-testid="story-ledger">
      {summary.kind === 'review' && reviewQ.isLoading && <p className={`text-meta ${MUTED}`}>Loading the check…</p>}
      {summary.kind === 'review' && (reviewQ.isError || (review != null && succeeded == null)) && (
        <p className={`text-meta ${reviewQ.isError ? 'text-ui-danger' : MUTED}`}>{reviewQ.isError ? 'Could not load the check.' : 'No result stored.'}</p>
      )}
      {succeeded != null && <CriteriaLedger review={succeeded} docsItems={docsItems} onAsk={askHowToTest} hand={handActions} />}
      {succeeded == null && brief != null && <BriefCriteriaLedger brief={brief} docsItems={docsItems} />}
      <AlsoAskedFor review={succeeded} newComments={newComments} />
      {succeeded != null && <CheckTail review={succeeded} />}
      {docsOn && (
        <StoryDocsAlignmentBlock
          q={docsQ}
          start={docsStart}
          starting={docsStarting}
          attached={docsAttached}
          headingClassName="text-title font-semibold text-ui-ink"
          action={<StoryDocsButton q={docsQ} start={docsStart} starting={docsStarting} />}
        />
      )}
      <StoryPrList
        open={open}
        merged={mergedRows}
        closed={closed}
        outside={data?.outsideWorkspace ?? 0}
        truncated={data?.truncated === true}
        usersById={usersById}
        repoNameById={repoNameById}
        reviewStates={reviewStates}
        onOpenPr={openPr}
        onOpenMerged={openMerged}
        onOpenReview={ai.enabled ? (pr) => openClaudeReview(metaOf(pr), { fromActivity: true }) : null}
        action={
          // The story's actions (the build entry); `story-actions` is what the e2e suites anchor on.
          <span data-testid="story-actions" className="contents">
            <StoryBuildEntry ticket={ticket} state={state} />
          </span>
        }
        after={review != null ? <MemberCards members={review.members} /> : null}
      />
    </div>
  );

  const side = (
    <StorySidePanel
      workspaceId={workspaceId}
      ident={ident}
      asWritten={asWritten}
      comments={comments}
      newIds={newIds}
      design={page || embedded ? design : null}
      warm={!embedded}
      prefill={prefill}
    />
  );

  return (
    <StoryBuildEntryProvider facts={buildFacts}>
      <section ref={measure} aria-labelledby={headingId} data-testid="story-view-body" data-columns={two ? 2 : 1} className="space-y-4">
        <StoryHeader t={ticket} headingId={headingId} page={page} openTab={headerLink} />
        {prsQ.isError ? (
          <p className="text-body text-ui-danger">Couldn’t load this ticket.</p>
        ) : prsQ.isLoading || data == null ? (
          <div aria-busy="true" aria-label="Loading the ticket" className="h-32 rounded-ui bg-ui-surface motion-safe:animate-pulse" />
        ) : !found ? (
          <p className={`text-body ${MUTED}`}>This ticket isn’t on this workspace’s tracker.</p>
        ) : (
          <RefsScope known={known} texts={texts} repo={homeRepo}>
            <StoryStateLine
              ident={ident}
              state={state}
              review={review}
              brief={brief}
              reading={summary.kind === 'reading'}
              prId={storyPrId}
              labelOf={labelOf}
              canCheck={checkOn}
              hand={hand}
            />
            {/* ONE tree for both layouts: crossing the width keeps open rows, the side tab and the chat's draft. */}
            <div className={two ? 'grid grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)] items-start gap-6' : 'space-y-7'}>
              {main}
              <aside aria-label="Ticket and design">{side}</aside>
            </div>
          </RefsScope>
        )}
      </section>
    </StoryBuildEntryProvider>
  );
}

