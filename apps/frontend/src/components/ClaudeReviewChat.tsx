import { Select } from './ui/index.js';
import { useEffect, useRef, useState } from 'react';
import { ReviewSection } from './ReviewSection.js';
import {
  aiRunLabel,
  CLAUDE_REVIEW_CHAT_EXPLAIN_DEFAULT_QUESTION,
  CLAUDE_REVIEW_CHAT_MAX_PINS,
  CLAUDE_REVIEW_CHAT_MAX_QUESTION_CHARS,
  type ClaudeReviewChatExplanation,
  type ClaudeReviewChatHistoryRun,
  type ClaudeReviewChatMessage,
  type ClaudeReviewChatPinRef,
} from '@pierre-review/shared';
import {
  chatThreadLoadFailed,
  useAskClaudeReviewChat,
  useClaudeReviewChat,
  useClaudeReviewChatBusy,
  useClaudeReviewChatHistory,
  useClaudeReviewChatPendingQuestion,
} from '../hooks/useClaudeReviewChat.js';
import {
  chatPinKey,
  pinsForChat,
  useReviewChatPins,
  type ChatPinEntry,
} from '../store/reviewChatPins.js';
import { Markdown } from './Markdown.js';
import { CheckIcon, ChevronIcon, CloseIcon, CommentIcon } from './Icons.js';
import { AiRunGate } from './AiSetup.js';
import { aiProviderName, type AiProviderId } from '@pierre-review/shared';
import { useFollowUpProvider } from '../hooks/useModelPick.js';
import { RegenProgressBar } from './Activity/RegenProgressBar.js';
import {
  CHAT_AI_BUBBLE,
  CHAT_AI_LABEL,
  CHAT_AI_ROW,
  CHAT_YOU_BUBBLE,
  CHAT_YOU_LABEL,
  CHAT_YOU_ROW,
  REVIEW_ANCHOR_MUTED,
  REVIEW_ITEM_CARD,
  REVIEW_SUBHEAD,
} from '../lib/reviewStyles.js';

// Claude Review chat: ONE thread per review, about the whole review and any of its findings. The
// per-finding "Ask Claude" threads were removed from the screen (the review thread covers them);
// `findingId` stays on the component because the route still serves those older threads.
// The review's thread opens EXPANDED (it sits under Story check), so its one DB read runs on mount;
// Hide collapses it and nothing more is fetched while it is shut.
//
// SEND TO CHAT: every finding card and every not-done story item carries a "Send to chat" button
// (`SendToChatButton`) that pins it here as a pill (store/reviewChatPins.ts — in memory, per PR).
// Ask with pins sends their REFERENCES; the server reads each item itself and ONE agent run answers
// with one card per pin. Earlier review runs' chats sit under a collapsed "Earlier reviews' chats",
// fetched only once opened.

export const CHAT_HEAD_MOVED_LINE = 'Answers are about the reviewed commit; the PR has moved on.';
/** The line while an answer is being written, naming the provider that writes it. */
export const answeringLine = (name: string): string => `${name} is reading the code…`;

const BTN_SMALL =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-50 touch:h-10 touch:px-3';
const BTN_ASK =
  'whitespace-nowrap rounded-ui bg-ui-accent-fill disabled:bg-ui-raise disabled:text-ui-ink px-4 py-1.5 text-body font-semibold text-ui-on-accent hover:bg-ui-accent-fill disabled:opacity-50';
const MUTED = 'text-ui-mute';
const PILL =
  'inline-flex max-w-full items-center gap-1 rounded-full bg-ui-sel px-2.5 py-0.5 text-meta text-ui-accent';

// WHO SAID IT, AT A GLANCE: the reader's turns sit on the RIGHT in a selected-tone bubble under "You";
// the answers sit on the LEFT on the AI surface under the provider and model that answered. Both inks
// are measured on these grounds in every colour scheme (designTokens + colorSchemes tests).
// (The classes are shared with the build tab's conversation: lib/reviewStyles.ts CHAT_*.)
const YOU_ROW = CHAT_YOU_ROW;
const YOU_BUBBLE = CHAT_YOU_BUBBLE;
const YOU_LABEL = CHAT_YOU_LABEL;
const AI_ROW = CHAT_AI_ROW;
const AI_BUBBLE = CHAT_AI_BUBBLE;
const AI_LABEL = CHAT_AI_LABEL;

/** One of the reader's turns: their words and any items they sent. */
function YouTurn({ text, pins }: { text: string; pins: readonly { key: string; label: string }[] }): JSX.Element {
  return (
    <div className={YOU_BUBBLE} data-chat-role="user">
      <div className={YOU_LABEL}>You</div>
      <div className="whitespace-pre-wrap">{text}</div>
      {pins.length > 0 && (
        <ul className="mt-1 flex flex-wrap justify-end gap-1.5" aria-label="Items sent">
          {pins.map((p) => (
            <PinPill key={p.key} label={p.label} onBubble />
          ))}
        </ul>
      )}
    </div>
  );
}

const sameRef = (a: ClaudeReviewChatPinRef, b: ClaudeReviewChatPinRef): boolean => chatPinKey(a) === chatPinKey(b);

/**
 * "Send to chat" on a finding or story-item card. Renders only while this PR's Review chat is on
 * screen — and, for a finding, only when that chat is about the finding's own review run. A second
 * press scrolls to the chat; pinning twice adds nothing.
 */
export function SendToChatButton({
  prId,
  reviewId,
  pinRef,
  label,
}: {
  prId: number;
  // The finding's review run; null for a story item (it belongs to a ticket review).
  reviewId: number | null;
  pinRef: ClaudeReviewChatPinRef;
  label: string;
}): JSX.Element | null {
  const chatReview = useReviewChatPins((s) => s.chats[prId]);
  const key = chatPinKey(pinRef);
  const pinned = useReviewChatPins((s) => (s.byPr[prId] ?? []).some((e) => e.key === key));
  const pin = useReviewChatPins((s) => s.pin);
  const [full, setFull] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current != null) clearTimeout(timer.current);
  }, []);
  if (chatReview == null) return null;
  if (reviewId != null && chatReview !== reviewId) return null;
  const onClick = (): void => {
    const out = pin(prId, { ref: pinRef, label, reviewId });
    if (out === 'full') {
      setFull(true);
      if (timer.current != null) clearTimeout(timer.current);
      timer.current = setTimeout(() => setFull(false), 4000);
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={onClick}
        className={BTN_SMALL}
        aria-label={pinned ? `In the review chat: ${label}. Show the chat` : `Send to the review chat: ${label}`}
      >
        {pinned ? <CheckIcon size={11} /> : <CommentIcon size={11} />}
        {pinned ? 'In chat' : 'Send to chat'}
      </button>
      {full && (
        <span className="text-meta text-ui-warn">
          The chat holds {CLAUDE_REVIEW_CHAT_MAX_PINS} items. Remove one first.
        </span>
      )}
    </span>
  );
}

function PinPill({
  label,
  onRemove,
  onBubble = false,
}: {
  label: string;
  onRemove?: () => void;
  // Inside the reader's bubble (already the selected tone): the pill steps to the surface tone.
  onBubble?: boolean;
}): JSX.Element {
  return (
    <li className={onBubble ? PILL.replace('bg-ui-sel', 'bg-ui-surface') : PILL}>
      <span className="min-w-0 break-words">{label}</span>
      {onRemove != null && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${label} from the chat`}
          className="hit -mr-1 shrink-0 rounded-full p-0.5 hover:bg-ui-hover"
        >
          <CloseIcon size={10} />
        </button>
      )}
    </li>
  );
}

function CardField({ title, text }: { title: string; text: string }): JSX.Element | null {
  if (text.trim() === '') return null;
  return (
    <div className="mt-1.5">
      <h6 className={REVIEW_SUBHEAD}>{title}</h6>
      <Markdown prRefs>{text}</Markdown>
    </div>
  );
}

/** One explain answer: a card per pin, in the order they were sent. */
function ExplanationCards({
  cards,
  pins,
}: {
  cards: readonly ClaudeReviewChatExplanation[];
  pins: readonly { ref: ClaudeReviewChatPinRef; label: string }[];
}): JSX.Element {
  const missing = pins.filter((p) => !cards.some((c) => sameRef(c.ref, p.ref)));
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {cards.map((c) => (
          <li key={chatPinKey(c.ref)} className={REVIEW_ITEM_CARD}>
            <div className="font-semibold">{c.label}</div>
            <CardField title="What it means" text={c.meaning} />
            <CardField title="Why it matters" text={c.whyItMatters} />
            {c.where.length > 0 && (
              <div className="mt-1.5">
                <h6 className={REVIEW_SUBHEAD}>Where</h6>
                <ul className="flex flex-wrap gap-x-3">
                  {c.where.map((w, i) => (
                    <li key={i} className={REVIEW_ANCHOR_MUTED}>
                      {w.line != null ? `${w.path}:${w.line}` : w.path}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <CardField title="What would fix it" text={c.fix} />
          </li>
        ))}
      </ul>
      {missing.length > 0 && (
        <p className={`text-meta ${MUTED}`}>
          No explanation came back for: {missing.map((p) => p.label).join('; ')}.
        </p>
      )}
    </div>
  );
}

/** A thread's stored turns (live or read-only history). */
function ChatMessages({ messages }: { messages: readonly ClaudeReviewChatMessage[] }): JSX.Element | null {
  if (messages.length === 0) return null;
  return (
    <ol className="space-y-3">
      {messages.map((m, i) => {
        if (m.role === 'user') {
          return (
            <li key={m.id} className={YOU_ROW}>
              <YouTurn text={m.content} pins={(m.pins ?? []).map((p) => ({ key: chatPinKey(p.ref), label: p.label }))} />
            </li>
          );
        }
        const question = messages[i - 1];
        return (
          <li key={m.id} className={AI_ROW}>
            <div className={AI_BUBBLE} data-chat-role="assistant">
              {/* Who answered (the provider and the model that ran); an older answer stored no model. */}
              <div className={AI_LABEL}>{m.model ? aiRunLabel(m.provider, m.model) : 'Claude'}</div>
              {m.explanations != null ? (
                <ExplanationCards cards={m.explanations} pins={question?.role === 'user' ? (question.pins ?? []) : []} />
              ) : (
                <Markdown prRefs>{m.content}</Markdown>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** One open thread: its stored turns, the question being answered, the pins and the composer. */
/** WHO ANSWERS THE CHAT (the server's rule, review/claude-review/chat.ts): the review's own provider
 *  when it can answer, else the default provider (Settings → AI). Absent ⇒ the default. */
export function useChatProvider(reviewProvider: AiProviderId | null | undefined): AiProviderId {
  return useFollowUpProvider(reviewProvider, 'review_chat');
}

/**
 * THE ITEM THE CHAT IS DOCKED UNDER (the AI Review tab's open item). A finding of the chat's own run
 * can go with the question as a pin (the server reads it itself, as with Send to chat); any other
 * item only names the box ("Ask about this thread"), since a pin exists only for findings and story
 * items. null ⇒ the whole review.
 */
export interface ChatAbout {
  // What the box asks about: "finding", "thread", "issue", "check".
  noun: string;
  pin: { ref: ClaudeReviewChatPinRef; label: string; reviewId: number } | null;
}

export function ReviewChatThread({
  reviewId,
  findingId,
  prId = null,
  reviewProvider,
  about = null,
}: {
  about?: ChatAbout | null;
  reviewId: number;
  findingId: number | null;
  // The review's PR: the pins live per PR. null ⇒ no pins (a finding thread).
  prId?: number | null;
  // The provider that ran the review: the chat answers on it when it can (`useChatProvider`).
  reviewProvider?: AiProviderId | null;
}): JSX.Element {
  const thread = useClaudeReviewChat(reviewId, findingId, true);
  const chatProvider = useChatProvider(reviewProvider);
  const providerName = aiProviderName(chatProvider);
  const ask = useAskClaudeReviewChat(reviewId);
  const busy = useClaudeReviewChatBusy(reviewId);
  const pendingHere = useClaudeReviewChatPendingQuestion(reviewId, findingId);
  const allPins = useReviewChatPins((s) => (prId != null ? s.byPr[prId] : undefined));
  const unpin = useReviewChatPins((s) => s.unpin);
  const removePins = useReviewChatPins((s) => s.remove);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const pinned: ChatPinEntry[] = prId != null && findingId == null ? pinsForChat(allPins ?? [], reviewId) : [];
  // The open item goes with the question unless the reader took it off (per item).
  const aboutPin = about?.pin != null && about.pin.reviewId === reviewId ? about.pin : null;
  const aboutKey = aboutPin != null ? chatPinKey(aboutPin.ref) : null;
  const [droppedAbout, setDroppedAbout] = useState<string | null>(null);
  const aboutOn = aboutPin != null && aboutKey !== droppedAbout && !pinned.some((p) => p.key === aboutKey);
  const pins: ChatPinEntry[] =
    aboutOn && aboutPin != null && aboutKey != null
      ? [...pinned, { key: aboutKey, ref: aboutPin.ref, label: aboutPin.label, reviewId: aboutPin.reviewId }]
      : pinned;
  const messages = thread.data?.messages ?? [];
  // Answering on the server but not from this tab's mutation (the pane was reopened mid-answer).
  const answeringElsewhere = thread.data?.answering === true && !busy;
  const answering = pendingHere != null || answeringElsewhere;
  const tooLong = draft.trim().length > CLAUDE_REVIEW_CHAT_MAX_QUESTION_CHARS;
  const canSend =
    (draft.trim() !== '' || pins.length > 0) &&
    pins.length <= CLAUDE_REVIEW_CHAT_MAX_PINS &&
    !tooLong &&
    !busy &&
    !answeringElsewhere;

  const send = (): void => {
    if (!canSend) return;
    const question = draft.trim();
    const sent = pins;
    setError(null);
    // The box empties AT ONCE; the question shows in the thread as the pending turn. The pins leave
    // the composer too (a failed send puts them back — at the hook level, see useAskClaudeReviewChat).
    setDraft('');
    if (prId != null && pinned.length > 0) removePins(prId, pinned.map((p) => p.key));
    ask.mutate(
      {
        question,
        findingId,
        ...(sent.length > 0 ? { pins: sent.map((p) => p.ref), prId: prId ?? undefined, pinEntries: sent } : {}),
      },
      {
        // Display only: give the reader their words back if the box is still empty.
        onError: (e) => {
          setError(e.message);
          setDraft((d) => (d === '' ? question : d));
        },
      },
    );
  };

  const pendingQuestion =
    pendingHere == null
      ? null
      : pendingHere.question !== ''
        ? pendingHere.question
        : CLAUDE_REVIEW_CHAT_EXPLAIN_DEFAULT_QUESTION;
  const explaining = (pendingHere?.pins.length ?? 0) > 0;

  return (
    <div className="mt-2 space-y-3 rounded-ui bg-ui-raise p-3">
      {thread.data?.headMoved && (
        <div className="text-meta text-ui-warn">{CHAT_HEAD_MOVED_LINE}</div>
      )}
      {thread.isLoading && <div className={`text-meta ${MUTED}`}>Loading…</div>}
      {/* Only when there is NOTHING to show: a failed background re-read keeps the thread on screen. */}
      {chatThreadLoadFailed(thread) && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-meta text-ui-danger">Could not load this conversation.</span>
          <button type="button" onClick={() => void thread.refetch()} className={BTN_SMALL}>
            Try again
          </button>
        </div>
      )}
      <ChatMessages messages={messages} />
      {pendingQuestion != null && (
        <div className={YOU_ROW}>
          <YouTurn text={pendingQuestion} pins={pendingHere?.pins ?? []} />
        </div>
      )}
      {answering && (
        <div className="space-y-1">
          <div className="text-meta text-ai-signal">{answeringLine(providerName)}</div>
          <RegenProgressBar active label={answeringLine(providerName)} timeConstantSec={explaining ? 40 : 20} />
        </div>
      )}
      <div className="space-y-2">
        {pins.length > 0 && (
          <div className="space-y-1">
            <div className={`text-meta ${MUTED}`}>
              {pins.length === 1 ? '1 item' : `${pins.length} items`} to explain
              {pins.length >= CLAUDE_REVIEW_CHAT_MAX_PINS ? ` (the most one question can take)` : ''}
            </div>
            <ul className="flex flex-wrap gap-1.5" aria-label="Items to explain">
              {pins.map((p) => (
                <PinPill
                  key={p.key}
                  label={p.label}
                  onRemove={() => (p.key === aboutKey && aboutOn ? setDroppedAbout(p.key) : prId != null && unpin(prId, p.key))}
                />
              ))}
            </ul>
          </div>
        )}
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              send();
            }
          }}
          rows={3}
          placeholder={
            pins.length > 0
              ? 'Add a question, or just press Ask to explain these'
              : findingId != null
                ? 'Ask about this finding'
                : about != null
                  ? `Ask about this ${about.noun}`
                  : 'Ask about this review'
          }
          aria-label={findingId != null ? 'Question about this finding' : 'Question about this review'}
          className="w-full resize-y rounded-ui bg-ui-surface px-2.5 py-1.5 text-title leading-normal"
        />
        <div className="flex flex-wrap items-center gap-3">
          <AiRunGate kind="review_chat" followUp provider={chatProvider}>
            <button type="button" onClick={send} disabled={!canSend} className={BTN_ASK}>
              {busy ? 'Answering…' : 'Ask'}
            </button>
          </AiRunGate>
          {busy && pendingHere == null && (
            <span className={`text-meta ${MUTED}`}>Answering another question…</span>
          )}
          {tooLong && (
            <span className="text-meta text-ui-danger">
              Keep it under {CLAUDE_REVIEW_CHAT_MAX_QUESTION_CHARS.toLocaleString('en-US')} characters.
            </span>
          )}
          {error != null && <span className="text-meta text-ui-danger">{error}</span>}
        </div>
      </div>
    </div>
  );
}

const MODE_WORD: Record<string, string> = { diff_only: 'Quick review', worktree: 'Deep review', skip: 'Skipped' };

export function historyRunLabel(run: Pick<ClaudeReviewChatHistoryRun, 'headSha' | 'at' | 'reviewMode'>): string {
  const sha = run.headSha ? run.headSha.slice(0, 7) : 'unknown commit';
  const when = new Date(run.at).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const mode = run.reviewMode != null ? MODE_WORD[run.reviewMode] : null;
  return [sha, when, mode].filter(Boolean).join(' · ');
}

/** "Earlier reviews' chats": collapsed by default, fetched only once opened, read-only. */
function EarlierChats({ prId, reviewId }: { prId: number; reviewId: number }): JSX.Element {
  const [open, setOpen] = useState(false);
  const history = useClaudeReviewChatHistory(prId, open);
  const runs = (history.data?.runs ?? []).filter((r) => r.reviewId !== reviewId);
  const [picked, setPicked] = useState<number | null>(null);
  const run = runs.find((r) => r.reviewId === picked) ?? runs[0] ?? null;
  return (
    <div className="mt-3 border-t border-ui-line pt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="hit inline-flex items-center gap-1.5 text-meta font-medium text-ui-ink hover:underline"
      >
        <ChevronIcon dir={open ? 'down' : 'right'} size={11} />
        Earlier reviews&apos; chats
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          {history.isLoading && <div className={`text-meta ${MUTED}`}>Loading…</div>}
          {history.isError && (
            <div className="text-meta text-ui-danger">Could not load earlier chats.</div>
          )}
          {history.data != null && runs.length === 0 && (
            <div className={`text-meta ${MUTED}`}>No earlier review of this PR has a chat.</div>
          )}
          {run != null && (
            <>
              <div className="flex flex-wrap items-center gap-2 text-meta">
                <span className={MUTED}>Review</span>
                <Select<string>
                  label="Review"
                  size="sm"
                  value={String(run.reviewId)}
                  onChange={(v) => setPicked(Number(v))}
                  options={runs.map((r) => ({ value: String(r.reviewId), label: historyRunLabel(r) }))}
                />
              </div>
              <div className="rounded-ui border border-ui-line p-2">
                <ChatMessages messages={run.messages} />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The whole review's thread, open by default. Pinning an item opens it and scrolls to it. */
export function ReviewChatSection({
  reviewId,
  prId,
  reviewProvider,
  about = null,
}: {
  reviewId: number;
  prId: number;
  reviewProvider?: AiProviderId | null;
  // The AI Review tab's open item, the chat docked under it.
  about?: ChatAbout | null;
}): JSX.Element {
  const [open, setOpen] = useState(true);
  const ref = useRef<HTMLDivElement | null>(null);
  const registerChat = useReviewChatPins((s) => s.registerChat);
  const unregisterChat = useReviewChatPins((s) => s.unregisterChat);
  const focusTick = useReviewChatPins((s) => (s.focus?.prId === prId ? s.focus.tick : null));
  const lastTick = useRef<number | null>(focusTick);
  const providerName = aiProviderName(useChatProvider(reviewProvider));

  useEffect(() => {
    registerChat(prId, reviewId);
    return () => unregisterChat(prId, reviewId);
  }, [prId, reviewId, registerChat, unregisterChat]);

  useEffect(() => {
    if (focusTick == null || focusTick === lastTick.current) return;
    lastTick.current = focusTick;
    setOpen(true);
    // After the open renders.
    requestAnimationFrame(() => ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }, [focusTick]);

  return (
    <div ref={ref}>
      <ReviewSection
        title="Review chat"
        section="chat"
        actions={
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="hit inline-flex items-center gap-1.5 text-body font-medium text-ui-ink hover:underline"
          >
            <CommentIcon size={13} />
            {open ? 'Hide' : `Ask ${providerName} about this review`}
            <ChevronIcon dir={open ? 'down' : 'right'} size={12} />
          </button>
        }
      >
        {open && (
          <>
            <ReviewChatThread reviewId={reviewId} findingId={null} prId={prId} reviewProvider={reviewProvider} about={about} />
            <EarlierChats prId={prId} reviewId={reviewId} />
          </>
        )}
      </ReviewSection>
    </div>
  );
}
