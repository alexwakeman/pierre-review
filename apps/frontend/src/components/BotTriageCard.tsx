import { useMemo, useState } from 'react';
import { isThreadToFix } from '@pierre-review/shared';
import type {
  PrDetail as PrDetailT,
  ThreadDetail,
  User,
  WorkspaceReviewer,
} from '@pierre-review/shared';
import { useRepos } from '../hooks/useTimeline.js';
import { useDetectedReviewers } from '../hooks/useBotTriage.js';
import { useResolveBotThreads } from '../hooks/usePrWrites.js';
import { useClaudeThreadJudgements } from '../hooks/useClaudeThreadJudgements.js';
import { useMlLabelIndex, useMlSeverityEnabled } from '../hooks/useMlLabels.js';
import { rollupCounts, threadSeverities } from './ThreadList/ThreadCountChips.js';
import {
  resolvableBotThreadIds,
  threadAuthorId,
  type ReviewerRoleInfo,
} from './ThreadList/resolvable.js';
import { DERIVED_STATE_META, ML_SEVERITY_META, userLabel } from '../lib/ui.js';
import { threadPillFor } from '../lib/claudeThreadMarker.js';
import { BotIcon } from './Icons.js';

// The per-PR bot triage card (Plan P3.2 / N2): one sentence that turns a bot-comment flood into
// a decision — "N bot comments: X real issues · Y likely addressed · Z nit-flagged — [Resolve]".
//
// Mounted twice: full at the top of the Changes tab's threads, compact in the Overview attention area.
// Renders ONLY when the PR carries ≥ MIN_BOT_COMMENTS bot-authored review comments; below the
// threshold (or before its inputs load) it renders NOTHING and enables NO extra query — the
// ThreadAssessment 60-empty-boxes lesson. Everything it reads is a query the SPA already shares:
// the workspace reviewer listing (FeedView/useBotColors keep the unnarrowed key warm), the ONE
// per-PR ML label index, and Claude Review's thread judgements (the ONE batched DB read the thread
// cards share — this card can never start a run).
//
// Bot membership is the CLIENT MIRROR OF THE SERVER'S UNION SET (`hiddenBotUserIds`): the
// workspace's stored judgement wins in both directions (`automated` adds, a manual "human"
// removes), the wire `User.isBot` — itself users.isBot ∪ GitHub-typed Bot ∪ a vendor login — is
// the fallback, the same rule FeedView's `isUnionBot` applies.
// Deliberately NOT the legacy login-string classification PrDetail's bot chips still use.
//
// Count discipline: every figure is computed by the SAME fold the Changes tab's threads uses on the same
// rows — `rollupCounts` (the state pills), `threadSeverities` (the severity pills; the nit count over UNRESOLVED threads only) and
// `resolvableBotThreadIds` (the resolve offer) — restricted to the union-bot thread subset, so
// the card and the tab can never disagree about one population.

const MIN_BOT_COMMENTS = 5;

/** The server's union-bot verdict for one actor, mirrored client-side (see FeedView). */
function isUnionBot(
  userId: number,
  reviewerByUserId: Map<number, WorkspaceReviewer>,
  usersById: Map<number, User>,
): boolean {
  const r = reviewerByUserId.get(userId);
  if (r != null) {
    if (r.automated) return true;
    // A manual "this is a human" beats the global isBot flag.
    if (r.isManualOverride) return false;
  }
  return usersById.get(userId)?.isBot ?? false;
}

function Dot({ color }: { color: string }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-2 w-2 rounded-full"
      style={{ background: color }}
    />
  );
}

export function BotTriageCard({
  pr,
  usersById,
  variant,
  onOpenThreads,
}: {
  pr: PrDetailT;
  usersById: Map<number, User>;
  variant: 'full' | 'compact';
  /** Compact (Overview) only: open the Review tab, where the threads are. */
  onOpenThreads?: () => void;
}): JSX.Element | null {
  // ── hooks first, unconditionally (early returns come after) ──────────────────────────────
  const [confirming, setConfirming] = useState(false);
  const resolveBotThreads = useResolveBotThreads();

  // Cheap pre-gate computed from data already in memory: with fewer than MIN_BOT_COMMENTS
  // review comments IN TOTAL the threshold is unreachable, so nothing below may fetch.
  const totalThreadComments = useMemo(
    () => pr.threads.reduce((n, t) => n + t.comments.length, 0),
    [pr.threads],
  );
  const plausible = totalThreadComments >= MIN_BOT_COMMENTS;

  // The PR's OWN workspace, not the selected one — a bot object is keyed per workspace and this
  // PR can be open from elsewhere (deep link, restored tab, search hit). Same rule + same shared
  // cache entry as ThreadList's resolve offer.
  const { data: repos } = useRepos();
  const prWorkspaceId = useMemo(
    () => (repos ?? []).find((r) => r.id === pr.repoId)?.workspaceId ?? null,
    [repos, pr.repoId],
  );
  const { data: detected } = useDetectedReviewers(prWorkspaceId, null, plausible);

  const reviewerByUserId = useMemo(() => {
    const m = new Map<number, WorkspaceReviewer>();
    for (const r of detected?.reviewers ?? []) m.set(r.userId, r);
    return m;
  }, [detected]);

  // Threads OPENED by a union bot (the same author anchor the server's resolve matches on).
  const botThreads = useMemo(
    () =>
      pr.threads.filter((t) => {
        const a = threadAuthorId(t);
        return a != null && isUnionBot(a, reviewerByUserId, usersById);
      }),
    [pr.threads, reviewerByUserId, usersById],
  );

  // Every bot-authored review comment on the PR (replies included, human replies excluded) —
  // the "N bot comments" figure and the render threshold.
  const botCommentCount = useMemo(() => {
    let n = 0;
    for (const t of pr.threads)
      for (const c of t.comments)
        if (c.authorId != null && isUnionBot(c.authorId, reviewerByUserId, usersById)) n += 1;
    return n;
  }, [pr.threads, reviewerByUserId, usersById]);

  // The card exists only above the threshold, and only once the reviewer listing has answered
  // (undefined data = render nothing, never a guess). Both index queries key their `enabled` on
  // this, so a below-threshold PR issues zero extra requests.
  const show =
    plausible && detected != null && botThreads.length > 0 && botCommentCount >= MIN_BOT_COMMENTS;

  const mlEnabled = useMlSeverityEnabled();
  const mlIndex = useMlLabelIndex(pr.id, mlEnabled && show);
  // Claude Review's thread judgements — gated on `me.ai` inside the hook, batched with every other
  // card on screen into one DB read. Never a run.
  const judgements = useClaudeThreadJudgements(show ? pr.id : null);

  // Free grade: the Threads tab's own state fold over the bot subset.
  const stateCounts = useMemo(() => rollupCounts(botThreads), [botThreads]);
  // ML split: UNRESOLVED bot threads containing a nit-severity comment — the tab's contains-fold,
  // reused. A resolved nit is done: counting it made a finished PR read like open work.
  const nitCount = useMemo(
    () => botThreads.filter((t) => !t.isResolved && threadSeverities(t, mlIndex).has('nit')).length,
    [botThreads, mlIndex],
  );

  // The latest Claude review's judgements (stored — this card never runs one): "real issues" =
  // the point holds up (fully or partly) AND the thread is neither resolved nor dealt with — the
  // ONE shared `isThreadToFix` rule AI Fix and the counts read.
  const proFold = useMemo(() => {
    if (judgements == null) return null;
    const byThread = new Map(judgements.judgements.map((j) => [j.threadId, j]));
    let judged = 0;
    let real = 0;
    for (const t of botThreads) {
      const j = byThread.get(t.id);
      // JUDGED = the thread card wears an AI pill (the same rule as the cards): an outcome on a Limn
      // finding counts, though its validity is never checked.
      if (j == null || threadPillFor(t, judgements).kind !== 'claude') continue;
      judged += 1;
      if (!t.isResolved && isThreadToFix(j)) real += 1;
    }
    return { judged, real, unjudged: botThreads.length - judged };
  }, [judgements, botThreads]);

  // The resolve offer — the EXACT predicate the server re-derives (and the Threads tab's own
  // vendor-scoped button uses), over the full thread list with no vendor narrowing.
  const reviewerRoles = useMemo(() => {
    if (detected == null) return null;
    const m = new Map<number, ReviewerRoleInfo>();
    for (const r of detected.reviewers) m.set(r.userId, { automated: r.automated, role: r.role });
    return m;
  }, [detected]);
  const resolvableIds = useMemo(
    () => resolvableBotThreadIds(pr.threads, usersById, null, reviewerRoles),
    [pr.threads, usersById, reviewerRoles],
  );
  const resolvableThreads = useMemo(() => {
    const wanted = new Set(resolvableIds);
    return pr.threads.filter((t) => wanted.has(t.id));
  }, [pr.threads, resolvableIds]);

  // ── render (nothing below the threshold) ─────────────────────────────────────────────────
  if (!show) return null;

  const stillOpen = stateCounts.untouched + stateCounts.replied_unresolved;
  const likelyAddressed = stateCounts.likely_addressed;
  const hasProFold = proFold != null && proFold.judged > 0;

  const segments: JSX.Element[] = [];
  if (hasProFold) {
    segments.push(
      <span key="real" className="inline-flex items-center gap-1 font-medium text-ui-danger">
        <Dot color="#e11d48" />
        {proFold.real} real issue{proFold.real === 1 ? '' : 's'}
      </span>,
    );
  } else if (stillOpen > 0) {
    segments.push(
      <span key="open" className="inline-flex items-center gap-1">
        <Dot color={DERIVED_STATE_META.untouched.color} />
        {stillOpen} awaiting a look
      </span>,
    );
  }
  if (likelyAddressed > 0) {
    segments.push(
      <span key="addr" className="inline-flex items-center gap-1">
        <Dot color={DERIVED_STATE_META.likely_addressed.color} />
        {likelyAddressed} likely addressed
      </span>,
    );
  }
  if (nitCount > 0) {
    segments.push(
      <span key="nits" className="inline-flex items-center gap-1">
        <Dot color={ML_SEVERITY_META.nit.color} />
        {nitCount} nit-flagged
      </span>,
    );
  }

  const headline = (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="inline-flex items-center gap-1 font-medium text-ui-ink">
        <BotIcon size={12} />
        {botCommentCount} bot comments
      </span>
      {segments.map((s, i) => (
        <span key={i} className="inline-flex items-center gap-2">
          {i === 0 ? <span className="text-ui-faint">:</span> : <span className="text-ui-faint">·</span>}
          {s}
        </span>
      ))}
    </span>
  );

  if (variant === 'compact') {
    const action =
      resolvableIds.length > 0
        ? `Resolve the ${resolvableIds.length} addressed →`
        : hasProFold && proFold.unjudged > 0
          ? 'Judge the rest →'
          : 'View threads →';
    const box =
      'mx-4 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-ui bg-ui-surface px-3 py-1.5 text-meta text-ui-mute md:mx-5';
    // THE WHOLE BANNER opens the Review tab (2026-12-15), not only its trailing words.
    if (!onOpenThreads) {
      return (
        <div data-testid="bot-triage-card" className={box}>
          {headline}
        </div>
      );
    }
    return (
      <button
        type="button"
        data-testid="bot-triage-card"
        onClick={onOpenThreads}
        className={`${box} group w-[calc(100%-2rem)] text-left hover:bg-ui-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent md:w-[calc(100%-2.5rem)]`}
        title={
          resolvableIds.length > 0
            ? 'See the threads. The likely-addressed ones can be resolved there.'
            : 'See the threads.'
        }
      >
        {headline}
        <span className="ml-auto px-1.5 py-0.5 font-medium text-ui-ink underline-offset-2 group-hover:underline">
          {action}
        </span>
      </button>
    );
  }

  return (
    <div
      data-testid="bot-triage-card"
      className="mx-4 mt-2 rounded-ui bg-ui-surface px-3 py-2 text-meta text-ui-mute md:mx-5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {headline}
        {/* Threads the latest Claude review did not judge; this card never runs one. */}
        {hasProFold && proFold.unjudged > 0 && (
          <span className="text-ui-mute">{proFold.unjudged} not judged</span>
        )}
        {resolvableIds.length > 0 && !confirming && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={resolveBotThreads.isPending}
            className="hit bg-ui-raise ml-auto rounded-ui px-2 py-0.5 font-medium text-ui-success hover:bg-ui-hover disabled:opacity-60"
            title="A later commit touched the file each of these threads flags — review the exact list, then resolve them on GitHub in one click."
          >
            Resolve the {resolvableIds.length} addressed
          </button>
        )}
      </div>

      {/* Confirm step: the exact threads, listed — resolve is user-initiated and confirm-gated,
          always naming what it will touch (nothing ever auto-resolves). */}
      {confirming && (
        <div className="mt-2 rounded-ui border border-ui-line bg-ui-surface p-2">
          <div className="mb-1 font-medium text-ui-ink">
            Resolve {resolvableThreads.length} likely-addressed bot thread
            {resolvableThreads.length === 1 ? '' : 's'} on GitHub?
          </div>
          <ul className="mb-2 max-h-48 space-y-1 overflow-y-auto">
            {resolvableThreads.map((t: ThreadDetail) => {
              const authorId = threadAuthorId(t);
              const author = authorId != null ? usersById.get(authorId) : undefined;
              const excerpt = (t.comments[0]?.body ?? '').replace(/\s+/g, ' ').slice(0, 90);
              return (
                <li key={t.id} className="flex items-baseline gap-1.5">
                  <code className="shrink-0 font-mono text-meta text-ui-mute">
                    {t.path.split('/').pop() ?? t.path}
                    {t.line != null ? `:${t.line}` : ''}
                  </code>
                  <span className="truncate text-ui-mute" title={t.comments[0]?.body ?? ''}>
                    {userLabel(author, authorId)}: {excerpt}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={resolveBotThreads.isPending}
              onClick={() =>
                resolveBotThreads.mutate(
                  { prId: pr.id, threadIds: resolvableIds },
                  { onSettled: () => setConfirming(false) },
                )
              }
              className="hit rounded-ui bg-ui-success px-2 py-0.5 font-medium text-white hover:bg-ui-success disabled:opacity-60"
            >
              {resolveBotThreads.isPending ? 'Resolving…' : 'Yes, resolve'}
            </button>
            <button
              type="button"
              disabled={resolveBotThreads.isPending}
              onClick={() => setConfirming(false)}
              className="hit rounded-ui px-2 py-0.5 text-ui-mute hover:text-ui-ink"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {resolveBotThreads.data &&
        (resolveBotThreads.data.resolved > 0 || resolveBotThreads.data.failed > 0) && (
          <div className="mt-1 text-ui-mute">
            Resolved {resolveBotThreads.data.resolved}
            {resolveBotThreads.data.failed > 0 && ` · ${resolveBotThreads.data.failed} failed`}.
          </div>
        )}
    </div>
  );
}
