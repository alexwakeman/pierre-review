import type { ThreadCheckProgress, ThreadCheckRefusal, ThreadCheckRun } from '@pierre-review/shared';
import { ApiError } from '../api/client.js';
import { useThreadCheck } from '../hooks/useThreadCheck.js';
import { useAiProviderName } from '../hooks/useAiCapabilities.js';
import { AiRunGate } from './AiSetup.js';
import { AiStatusLine } from './AiStatusLine.js';
import { InfoButton } from './InfoModal.js';
import { PendingClaudeReviewIcon } from './Icons.js';
import { MENU_ROW, MENU_ROW_ICON } from './ui/Menu.js';
import { cx } from './ui/cx.js';

// "Check threads": a light Claude pass over ONLY the review threads that changed since their last
// judgement. On the PR's Changes tab and beside the Claude Review tab's Review threads section;
// both read the ONE status query (hooks/useThreadCheck.ts). Gated like Claude Review: visible on
// `me.ai.enabled`, and AiRunGate swaps the button for the setup/credential line when needed.

const REFUSAL_WORDS: Record<ThreadCheckRefusal, string> = {
  no_threads: 'This pull request has no review threads to check.',
  nothing_changed: 'Every thread already has a current judgement.',
  own_findings_only: 'Every thread here is one of Ensemble’s own review comments. An AI review follows those up.',
};

/** The status line's stage words for a running check. Exported for tests. */
export function threadCheckStage(
  check: Pick<ThreadCheckRun, 'status' | 'threadsSent'>,
  progress: ThreadCheckProgress | null | undefined,
): string {
  const phase = progress?.phase ?? (check.status === 'queued' ? 'queued' : 'checking');
  const n = progress?.threadsSent ?? check.threadsSent ?? null;
  switch (phase) {
    case 'queued':
      return 'Waiting for a free slot';
    case 'preparing':
      return 'Reading the threads';
    case 'saving':
      return 'Saving';
    case 'checking':
      return n != null && n > 0 ? `Checking ${n} thread${n === 1 ? '' : 's'}` : 'Checking threads';
  }
}

export function CheckThreadsButton({
  prId,
  menuRow = false,
}: {
  prId: number;
  // As a row of the review list's ⋯ menu: the menu row's look, its ⓘ at the row's end.
  menuRow?: boolean;
}): JSX.Element | null {
  const { enabled, data, active, start, cancel } = useThreadCheck(prId);
  const name = useAiProviderName();
  if (!enabled) return null;
  const check = data?.check ?? null;

  if (active && check != null) {
    return (
      <AiStatusLine
        stage={threadCheckStage(check, data?.progress)}
        since={check.startedAt ?? check.createdAt}
      >
        <button
          type="button"
          onClick={() => cancel.mutate()}
          disabled={cancel.isPending}
          className="hit rounded-ui px-1 text-meta text-ui-mute underline decoration-dotted underline-offset-2 hover:text-ui-ink disabled:opacity-50"
        >
          Cancel
        </button>
      </AiStatusLine>
    );
  }

  const answer = start.data;
  const refusal = answer?.outcome === 'refused' ? REFUSAL_WORDS[answer.reason] : null;
  const startError =
    start.error instanceof ApiError
      ? start.error.message
      : start.error
        ? 'The check could not start.'
        : null;
  const lastFailed =
    !start.isPending && start.data == null && check?.status === 'failed' && check.refused == null
      ? 'The last thread check failed.'
      : null;

  return (
    <span className={menuRow ? 'flex w-full flex-wrap items-center gap-x-2 gap-y-1' : 'inline-flex flex-wrap items-center gap-x-2 gap-y-1'}>
      <AiRunGate kind="thread_check">
        <button
          type="button"
          onClick={() => start.mutate()}
          disabled={start.isPending}
          className={
            menuRow
              ? cx(MENU_ROW, 'min-w-0 flex-1')
              : 'hit inline-flex items-center gap-1 rounded-ui border border-ai-border bg-ai-surface-2 px-2 py-0.5 text-meta font-medium text-ai-ink hover:bg-ai-surface disabled:opacity-50'
          }
        >
          {menuRow ? (
            <span className={MENU_ROW_ICON}>
              <PendingClaudeReviewIcon size={14} className="text-ai-signal" />
            </span>
          ) : (
            <PendingClaudeReviewIcon size={12} className="text-ai-signal" />
          )}
          {start.isPending ? 'Starting…' : 'Check threads'}
        </button>
      </AiRunGate>
      <InfoButton title="Check threads">
        <p>
          {name} reads only the review threads that changed since it last judged them: new threads,
          new replies, resolved or reopened threads, and threads whose code has new commits.
        </p>
        <p>Each thread then shows whether the comment holds up and where the code stands.</p>
        <p>It runs on its own when auto review is on for this workspace.</p>
      </InfoButton>
      {refusal != null && <span className="text-meta text-ui-mute">{refusal}</span>}
      {startError != null && <span className="text-meta text-ui-danger">{startError}</span>}
      {lastFailed != null && <span className="text-meta text-ui-mute">{lastFailed}</span>}
    </span>
  );
}
