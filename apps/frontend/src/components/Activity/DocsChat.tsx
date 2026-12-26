import { useCallback, useEffect, useRef, useState } from 'react';
import { REFERENCE_DOCS_CHAT_MAX_QUESTION_CHARS, type ReferenceDocsChatMessage } from '@pierre-review/shared';
import {
  useAskDocs,
  useDeleteDocsConversation,
  useDocsChatBusy,
  useDocsChatPendingQuestion,
  useDocsConversation,
  useDocsConversations,
} from '../../hooks/useReferenceDocs.js';
import { LIBRARY_INDEX_PATH, citationLabel } from '../../lib/referenceDocs.js';
import { useRunCostText } from '../../hooks/useAiBudget.js';
import { useDocsView } from '../../store/docsView.js';
import { AiRunGate } from '../AiSetup.js';
import { BookIcon, ChevronIcon, SparkleIcon } from '../Icons.js';
import { InfoButton } from '../InfoModal.js';
import { Markdown } from '../Markdown.js';
import { useDocLinkRenderer } from './DocsViewer.js';
import { useAiProvider } from '../../hooks/useAiCapabilities.js';
import { aiCredentialWords, aiModelWords, aiProviderOfRun, aiRunLabel } from '@pierre-review/shared';
import { Select } from '../ui/index.js';

// Activity → Docs, the chat: ad hoc questions about this workspace's library, answered by Sonnet 5.6
// reading the library's files (POST /api/docs/chat). Multi-turn; the server rebuilds the transcript
// from its own stored rows, so only the new question is sent. ⚠ The completed turn is written into
// the cache in `useAskDocs`' HOOK-level onSuccess, never a mutate() callback.
// Citations are the answer's links that name a real file of this library (the server checks); each
// opens that section in the viewer, and so does any library link inside the answer's text.

const MUTED = 'text-ui-mute';
/** The header's "Hide the chat" chevron — the same control as the library's (DocsView.tsx). */
const COLLAPSE_BUTTON =
  'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-ui text-ui-mute hover:bg-ui-hover hover:text-ui-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent touch:h-10 touch:w-10';

function Answer({
  message,
  onOpen,
}: {
  message: ReferenceDocsChatMessage;
  onOpen: (path: string, anchor: string | null, quote?: string | null) => void;
}): JSX.Element {
  // A chat answer speaks from the library root (`<slug>/sections/…`). An inline link highlights the
  // quote the server checked for its citation (the first verified one per path#anchor).
  const quoteFor = useCallback(
    (path: string, anchor: string | null): string | null =>
      message.citations.find((c) => c.path === path && c.anchor === anchor)?.quote ?? null,
    [message.citations],
  );
  const renderLink = useDocLinkRenderer(LIBRARY_INDEX_PATH, onOpen, undefined, quoteFor);
  // US$ on an API key, the share of the week on a Claude subscription (lib/aiBudget.ts `runCostText`).
  // Judged by the provider that ANSWERED: a Codex answer is never priced by the Claude reading.
  const runProvider = message.model || message.provider ? aiProviderOfRun(message) : null;
  const cost = useRunCostText()(message.costUsd, runProvider) ?? (message.costUsd == null ? 'Cost not reported' : null);
  // Who answered ("Claude Sonnet 5.6", "Codex · GPT-6.1 Sol"), as the ⓘ promises.
  const ranOn = message.model ? aiRunLabel(message.provider ?? null, message.model) : null;
  const usedLine = [ranOn, cost].filter((x): x is string => x != null).join(' · ');
  return (
    <div className="space-y-1.5">
      <div className="text-body text-ui-ink">
        <Markdown renderLink={renderLink} wideTables>{message.text}</Markdown>
      </div>
      {message.citations.length > 0 && (
        <div className="space-y-0.5">
          <p className={`text-meta font-medium ${MUTED}`}>Sources</p>
          <ul className="space-y-0.5">
            {message.citations.map((c) => (
              <li key={`${c.path}#${c.anchor ?? ''}`}>
                <button
                  type="button"
                  onClick={() => onOpen(c.path, c.anchor, c.quote ?? null)}
                  className="hit inline-flex items-start gap-1 text-left text-body text-ui-ink hover:underline"
                >
                  <BookIcon size={12} className="mt-0.5 shrink-0" />
                  <span>{citationLabel(c)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {usedLine !== '' && <p className={`text-meta ${MUTED}`}>{usedLine}</p>}
    </div>
  );
}

export function DocsChat({
  workspaceId,
  canAsk,
  onOpen,
  onCollapse,
}: {
  workspaceId: number;
  /** False while the library has no built document (the server would refuse). */
  canAsk: boolean;
  onOpen: (path: string, anchor: string | null, quote?: string | null) => void;
  /** Collapses the column to its strip; absent when the chat is not beside the viewer (no chevron). */
  onCollapse?: () => void;
}): JSX.Element {
  const active = useDocsView((s) => s.conversation[workspaceId] ?? null);
  const setConversation = useDocsView((s) => s.setConversation);
  const conversations = useDocsConversations(workspaceId);
  const conversation = useDocsConversation(workspaceId, active);
  const ask = useAskDocs(workspaceId);
  const remove = useDeleteDocsConversation(workspaceId);
  const busy = useDocsChatBusy(workspaceId);
  const pending = useDocsChatPendingQuestion(workspaceId, active);
  const [question, setQuestion] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const aiProvider = useAiProvider();

  const messages = active != null ? (conversation.data?.messages ?? []) : [];
  const list = conversations.data?.conversations ?? [];

  useEffect(() => {
    const el = listRef.current;
    if (el != null) el.scrollTop = el.scrollHeight;
  }, [messages.length, pending]);
  useEffect(() => setConfirmDelete(false), [active]);

  const submit = (): void => {
    const q = question.trim();
    if (q === '' || busy || !canAsk) return;
    setQuestion('');
    ask.mutate({ question: q, conversationId: active });
  };

  return (
    <section
      aria-label="Ask about these docs"
      className="flex min-h-0 min-w-0 flex-1 flex-col rounded-ui bg-ui-surface"
      data-testid="docs-chat"
    >
      {/* The title and the conversation picker wrap inside; the "Hide the chat" chevron stays top right. */}
      <div className="flex min-h-11 items-start gap-1.5 px-4 py-2">
        <div className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <SparkleIcon size={12} className="text-ai-signal" />
          <h3 className="text-body font-semibold text-ui-ink">Ask about these docs</h3>
          <InfoButton title="Ask about these docs">
            <p>
              {aiModelWords(aiProvider, 'Sonnet')} answers from this workspace&rsquo;s documents only. It starts at the library&rsquo;s contents, opens the
              documents that matter, and reads only the sections it needs.
            </p>
            <p>Each point links to the section it came from. When two documents disagree, it cites both.</p>
            <p>It remembers the earlier questions in a conversation, up to a limit. It changes nothing.</p>
            <p>Each answer runs on {aiCredentialWords(aiProvider)}; what it used is shown under it.</p>
          </InfoButton>
          <span className="ml-auto" />
          {list.length > 0 && (
            <Select
              label="Conversation"
              size="sm"
              className="max-w-[14rem]"
              value={active ?? ''}
              onChange={(v) => setConversation(workspaceId, v === '' ? null : v)}
              options={[{ value: '', label: 'New conversation' }, ...list.map((c) => ({ value: c.conversationId, label: c.title }))]}
            />
          )}
        </div>
        {onCollapse != null && (
          <button
            type="button"
            onClick={onCollapse}
            aria-expanded={true}
            aria-label="Hide the chat"
            title="Hide the chat"
            className={COLLAPSE_BUTTON}
          >
            <ChevronIcon dir="right" size={12} />
          </button>
        )}
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-2" aria-live="polite">
        {messages.length === 0 && pending == null && (
          <p className={`text-body ${MUTED}`}>
            {canAsk ? 'For example: what do the docs say about refunds?' : 'Add a document first.'}
          </p>
        )}
        {active != null && conversation.isError && (
          <p className="text-body text-ui-danger">This conversation could not be loaded.</p>
        )}
        {messages.map((m) =>
          m.role === 'user' ? (
            <p key={m.id} className="ml-6 whitespace-pre-wrap rounded-ui bg-ui-raise px-2.5 py-1.5 text-body text-ui-ink">
              {m.text}
            </p>
          ) : (
            <Answer key={m.id} message={m} onOpen={onOpen} />
          ),
        )}
        {pending != null && (
          <div className="space-y-1">
            <p className="ml-6 whitespace-pre-wrap rounded-ui bg-ui-raise px-2 py-1 text-body text-ui-ink">
              {pending}
            </p>
            <p className={`text-body ${MUTED}`}>Reading the docs…</p>
          </div>
        )}
        {ask.isError && !busy && <p className="text-body text-ui-danger">{ask.error.message}</p>}
      </div>

      <div className="space-y-1.5 px-4 pb-3 pt-2">
        <AiRunGate kind="docs_chat">
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              maxLength={REFERENCE_DOCS_CHAT_MAX_QUESTION_CHARS}
              rows={2}
              disabled={!canAsk}
              aria-label="Your question"
              placeholder="Ask about these docs"
              id="docs-chat-question"
              className="min-w-0 flex-1 resize-none rounded-ui bg-ui-raise px-2.5 py-1.5 text-body text-ui-ink ring-1 ring-inset ring-ui-line placeholder:text-ui-faint focus:outline-none focus:ring-2 focus:ring-ui-accent disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={busy || !canAsk || question.trim() === ''}
              className="inline-flex h-8 items-center gap-1 rounded-ui bg-ui-raise px-3 text-body font-medium text-ai-ink hover:bg-ui-hover disabled:opacity-50 touch:h-10"
            >
              Ask
            </button>
          </form>
        </AiRunGate>
        {active != null && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta">
            <button type="button" onClick={() => setConversation(workspaceId, null)} className="hit text-ui-ink hover:underline">
              New conversation
            </button>
            {confirmDelete ? (
              <>
                <span className="text-ui-ink">Delete this conversation?</span>
                <button
                  type="button"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(active)}
                  className="hit font-medium text-ui-danger hover:underline disabled:opacity-50"
                >
                  Delete
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="hit text-ui-ink hover:underline">
                  Keep
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setConfirmDelete(true)} className="hit text-ui-ink hover:underline">
                Delete conversation
              </button>
            )}
            {remove.isError && <span className="text-ui-danger">{remove.error.message}</span>}
          </div>
        )}
      </div>
    </section>
  );
}
