// THE PR'S REVIEW THREADS IN THE REVIEW TAB (2026-12-15; it replaced the Threads tab). Every SYNCED thread
// is a row of the Review list (lib/prThreadQueue.ts decides its group and title); its open item is the full
// thread card — the conversation, Reply, Resolve, "Show in context" — with the AI's suggested reply and the
// other bots that flagged the same line under it. A thread that is the posted copy of an AI finding row is
// not a row: the finding's open item shows the thread card under the finding.
//
// Rules:
//  - Rows come from `PrDetail.threads` (live, resolved included), never from a review run. The AI's
//    judgement (the latest review's, or a later Check threads run's) is laid on top: it decides the group
//    when it exists. With AI off there is none, and every thread still lists.
//  - Nothing here fetches on mount but the per-PR reads the thread cards already share (ML labels, the
//    bot dedup clusters, the AI's judgements).
import { createContext, useId, useMemo, type ReactNode } from 'react';
import type { ClaudeThreadAssessment, PrDetail, ThreadDetail, User } from '@pierre-review/shared';
import {
  isJudged,
  prThreadKindLine,
  prThreadQueueItem,
  worstOf,
  type PrThreadFacts,
} from '../lib/prThreadQueue.js';
import { REVIEW_PROSE } from '../lib/reviewStyles.js';
import { useMlLabelIndex, useMlSeverityEnabled } from '../hooks/useMlLabels.js';
import { usePrBotDedup } from '../hooks/useBotTriage.js';
import { threadSeverities } from './ThreadList/ThreadCountChips.js';
import { threadAuthorId } from './ThreadList/resolvable.js';
import { ThreadCard } from './ThreadView/index.js';
import { CopyButton } from './CopyButton.js';
import type { ReviewQueueEntry } from './ClaudeReviewQueue.js';
import { cx, FOCUS_RING } from './ui/index.js';

/** "Show this thread in the Changes tab", resolved by PrDetail (null ⇒ its file left the diff). */
export type OpenThreadInChanges = (
  thread: ThreadDetail,
) => { run: () => void; approximate: boolean; line: number | null } | null;

/** What the Review tab needs to list the PR's threads. */
export interface LiveThreads {
  /**
   * Every synced thread as a row, but those in `skip` (the posted copies of finding rows). `judgements`: the
   * AI's latest read of each thread, by thread id (empty with AI off).
   */
  entries: (judgements: ReadonlyMap<number, ClaudeThreadAssessment>, skip: ReadonlySet<number>) => ReviewQueueEntry[];
  /** A finding's posted thread, drawn under the finding's card. null when the thread is not synced. */
  pane: (threadId: number) => ReactNode;
  /** The PR's threads that are synced (a finding's `threadId` may name one that is not yet). */
  has: (threadId: number) => boolean;
  /** Open (unresolved) threads: Check threads shows while there are some. */
  openCount: number;
}

/** A thread's first author, as the row and its chip name them: a bot by its product, a person by login. */
function whoOf(t: ThreadDetail, usersById: Map<number, User>): { who: string | null; isBot: boolean } {
  const id = threadAuthorId(t);
  const u = id != null ? usersById.get(id) : undefined;
  if (u == null) return { who: null, isBot: false };
  const login = u.githubLogin.replace(/\[bot\]$/, '');
  return { who: u.displayName?.trim() || login, isBot: u.isBot };
}

export function useLiveThreads({
  pr,
  usersById,
  openInChangesFor,
  onSelect,
}: {
  pr: PrDetail;
  usersById: Map<number, User>;
  openInChangesFor?: OpenThreadInChanges;
  // Open another row of the list (a dedup cluster's other thread).
  onSelect: (id: string) => void;
}): LiveThreads {
  const mlEnabled = useMlSeverityEnabled();
  const mlIndex = useMlLabelIndex(pr.id, mlEnabled);
  const hasBotThread = useMemo(
    () => pr.threads.some((t) => whoOf(t, usersById).isBot),
    [pr.threads, usersById],
  );
  // Where ≥2 bots flagged the same line (the same cached read the old Threads tab made); only on a PR with a
  // bot's thread.
  const { data: dedup } = usePrBotDedup(pr.id, hasBotThread);
  const alsoFlagged = useMemo(() => {
    const out = new Map<number, Array<{ threadId: number; label: string }>>();
    for (const c of dedup?.clusters ?? []) {
      const members = c.members.map((m) => ({
        threadId: m.threadId,
        ids: m.threadIds && m.threadIds.length > 0 ? m.threadIds : [m.threadId],
        label: m.label,
      }));
      for (const m of members) {
        for (const id of m.ids) {
          out.set(
            id,
            members.filter((o) => o !== m).map((o) => ({ threadId: o.threadId, label: o.label })),
          );
        }
      }
    }
    return out;
  }, [dedup]);

  const byId = useMemo(() => new Map(pr.threads.map((t) => [t.id, t] as const)), [pr.threads]);

  const card = (t: ThreadDetail): JSX.Element => (
    <ThreadCard
      thread={t}
      usersById={usersById}
      prUrl={pr.githubUrl}
      repoId={pr.repoId}
      openInChanges={openInChangesFor?.(t) ?? null}
    />
  );

  return {
    entries: (judgements, skip) =>
      pr.threads
        .filter((t) => !skip.has(t.id))
        .map((t) => {
          const { who, isBot } = whoOf(t, usersById);
          const judgement = judgements.get(t.id) ?? null;
          const facts: PrThreadFacts = {
            thread: t,
            judgement,
            isBot,
            worst: worstOf(threadSeverities(t, mlIndex)),
          };
          const others = alsoFlagged.get(t.id) ?? [];
          return {
            ...prThreadQueueItem(facts, who),
            kindLine: prThreadKindLine(t, isBot),
            by: who,
            body: () => (
              <PrThreadPane
                card={card(t)}
                draftReply={isJudged(judgement) ? (judgement as ClaudeThreadAssessment).draftReply : null}
                alsoFlagged={others}
                onSelect={onSelect}
              />
            ),
            chat: null,
          };
        }),
    pane: (threadId) => {
      const t = byId.get(threadId);
      if (t == null) return null;
      return (
        <section key={`posted-${threadId}`} aria-label="The thread on GitHub" data-testid="posted-thread">
          {card(t)}
        </section>
      );
    },
    has: (threadId) => byId.has(threadId),
    openCount: pr.threads.filter((t) => !t.isResolved).length,
  };
}

/** A thread's open item: the full thread card, the AI's suggested reply, the other bots on the same line. */
function PrThreadPane({
  card,
  draftReply,
  alsoFlagged,
  onSelect,
}: {
  card: ReactNode;
  draftReply: string | null;
  alsoFlagged: ReadonlyArray<{ threadId: number; label: string }>;
  onSelect: (id: string) => void;
}): JSX.Element {
  const replyId = useId();
  return (
    <div className="space-y-3" data-testid="thread-pane">
      {alsoFlagged.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-meta text-ui-mute" data-testid="also-flagged">
          Also flagged on this line by
          {alsoFlagged.map((o) => (
            <button
              key={o.threadId}
              type="button"
              onClick={() => onSelect(`thread:${o.threadId}`)}
              className={cx('hit rounded-ui bg-ui-raise px-1.5 py-0.5 text-ui-ink hover:bg-ui-hover', FOCUS_RING)}
            >
              {o.label}
            </button>
          ))}
        </p>
      )}
      {card}
      {draftReply != null && draftReply.trim() !== '' && (
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span id={replyId} className="text-meta font-medium text-ui-mute">
              Suggested reply
            </span>
            <CopyButton text={draftReply} what="suggested reply" />
          </div>
          <p aria-labelledby={replyId} className={`rounded-ui bg-ui-raise px-2 py-1 ${REVIEW_PROSE} whitespace-pre-wrap`}>
            {draftReply}
          </p>
        </div>
      )}
    </div>
  );
}

/** A POSTED FINDING'S THREAD, handed to its finding card (`FindingRow` in its pane form): the card shows the
 *  thread in place of its own text, file and code, and drops Copy and its "On GitHub" link (the thread has
 *  them). null ⇒ the finding is not posted as a synced thread. */
export const PostedThreadSlot = createContext<ReactNode>(null);

/**
 * The finding rows' posted threads: each finding row whose thread is synced gets the thread card under its
 * own card, and answers to the thread's id (`alsoIds`). Returns the rows and the thread ids now shown that way
 * (they are not rows of their own).
 */
export function attachPostedThreads(
  entries: readonly ReviewQueueEntry[],
  candidates: ReadonlyMap<number, string>,
  live: LiveThreads,
): { entries: ReviewQueueEntry[]; shown: Set<number> } {
  const rowIds = new Set(entries.map((e) => e.id));
  const byRow = new Map<string, number[]>();
  const shown = new Set<number>();
  for (const [threadId, rowId] of candidates) {
    if (!rowIds.has(rowId) || !live.has(threadId)) continue;
    byRow.set(rowId, [...(byRow.get(rowId) ?? []), threadId]);
    shown.add(threadId);
  }
  return {
    shown,
    entries: entries.map((e) => {
      const ids = byRow.get(e.id);
      if (ids == null) return e;
      return {
        ...e,
        alsoIds: [...(e.alsoIds ?? []), ...ids.map((id) => `thread:${id}`)],
        body: () =>
          e.threadInCard === true ? (
            // The finding card draws the posted thread in place of its own text (it says the same).
            <PostedThreadSlot.Provider value={<div className="mt-2 space-y-2">{ids.map((id) => live.pane(id))}</div>}>
              {e.body()}
            </PostedThreadSlot.Provider>
          ) : (
            <>
              {e.body()}
              {ids.map((id) => live.pane(id))}
            </>
          ),
      };
    }),
  };
}
