// THE CI REVIEW in the PR pane — the "CI check" section of the Claude Review tab, after Story check
// and before Review chat, drawn through the same ReviewSection shell.
//
// The CI review is its OWN Claude run (docs/CLAUDE-REVIEW.md § CI review), not part of the code
// review: one run per (PR, head commit, failing-check set). This section shows the latest
// SUCCEEDED run (read by id while a newer one runs, failed or was refused), its currency, how long
// ago it ran, Check CI / Re-check (mutation key `['ci-review-start', prId]`), live progress, and one
// row per failing check. With no CI review at all, an older code review's stored CI diagnosis is
// shown as history. ONLY THE PR'S CURRENT HEAD is ever shown (`ciRunAtCurrentHead`): a run of an
// earlier commit is hidden whether the head is green or red.
//
// Rules: every string from a check or from Claude in a ROW renders as plain text (CiFailureRow);
// the run's summary is markdown through the sanitizing <Markdown>. The one href per row is the
// check's details page — the signed log URL never reaches the client. Pure half: lib/ciReview.ts.
import { useMemo } from 'react';
import type { ClaudeFindingSide, ClaudeReview, PrDetail } from '@pierre-review/shared';
import { aiRunLabel, aiRunProviderName } from '@pierre-review/shared';
import { dateTime } from '../lib/ui.js';
import { useAiCapabilities } from '../hooks/useAiCapabilities.js';
import {
  useCiReview,
  useCiReviewById,
  useCiReviewStarting,
  useCiReviewStream,
  useStartCiReview,
} from '../hooks/useCiReview.js';
import {
  CI_CURRENCY_CLASS,
  CI_PHASE_LABEL,
  ciCheckButtonLabel,
  ciCurrency,
  ciFixableCount,
  ciProgressPct,
  ciRefusalSentence,
  ciRunAtCurrentHead,
  ciSectionShow,
  type CiCurrency,
} from '../lib/ciReview.js';
import { ciCountPills, ciFailingLabel, orderCiFailures } from '../lib/claudeReviewCi.js';
import { REVIEW_CHIP, REVIEW_META } from '../lib/reviewStyles.js';
import { AiRunGate } from './AiSetup.js';
import { CiFailureRow } from './ClaudeReviewCiFailures.js';
import { useFilters } from '../store/filters.js';
import { ArrowIcon, CheckIcon, SparkleIcon, WarningIcon } from './Icons.js';
import { InfoButton } from './InfoModal.js';
import { Markdown } from './Markdown.js';
import { ReviewSection } from './ReviewSection.js';
import { RegenProgressBar } from './Activity/RegenProgressBar.js';

type OpenInChanges = (path: string, line: number | null, side: ClaudeFindingSide) => void;

const MUTED = 'text-ui-mute';
const ERROR_TEXT = 'text-ui-danger';
const BTN =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-50 touch:h-10 touch:px-3';
const BTN_PRIMARY =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-50 touch:h-10 touch:px-3';

function CurrencyPill({ currency }: { currency: CiCurrency }): JSX.Element {
  return (
    <span className={`${REVIEW_CHIP} ${CI_CURRENCY_CLASS[currency.tone]}`} title={currency.title}>
      {currency.tone === 'current' ? (
        <CheckIcon size={11} />
      ) : currency.tone === 'stale' ? (
        <WarningIcon size={11} />
      ) : (
        <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-ui-accent-fill" />
      )}
      {currency.label}
    </span>
  );
}

/**
 * WHICH CI ROWS SHOW (the section's own rule, shared with the AI Review tab's queue so the queue lists
 * exactly the rows the section would): the latest succeeded CI review at the PR's current head, else an
 * older code review's stored diagnosis of this commit as history. Reads the same cached queries.
 */
export function useCiCheckRows(
  pr: PrDetail,
  legacy: Pick<ClaudeReview, 'ciFailures' | 'headSha'> | null = null,
) {
  const ai = useAiCapabilities();
  const { data, isLoading, isError } = useCiReview(pr.id, ai.enabled);
  const state = data?.state ?? null;
  const review = data?.review ?? null;
  const running = state?.status === 'running';
  // The result shown is the latest SUCCEEDED run: `review` when it is that run, else read by id.
  const latestOk = review?.status === 'succeeded' ? review : null;
  // (Not fetched when that run read an earlier commit — it would not be shown.)
  const { data: earlier } = useCiReviewById(
    latestOk == null && state?.latestRunId != null && ciRunAtCurrentHead(state.headSha, pr.headSha)
      ? state.latestRunId
      : null,
  );
  // ONLY THE CURRENT HEAD (`ciRunAtCurrentHead`): a run, or an older code review's CI diagnosis, of
  // an earlier commit is not shown — green CI makes it noise, red CI on this head makes it the
  // wrong commit's story.
  const shownAny = latestOk ?? (earlier?.status === 'succeeded' ? earlier : null);
  const shown = shownAny != null && ciRunAtCurrentHead(shownAny.headSha, pr.headSha) ? shownAny : null;
  const legacyFailures = legacy != null && ciRunAtCurrentHead(legacy.headSha, pr.headSha) ? legacy.ciFailures : null;
  const items = useMemo(() => orderCiFailures(shown?.items ?? []), [shown]);
  const legacyItems = useMemo(() => orderCiFailures(legacyFailures ?? []), [legacyFailures]);
  // A refusal of the newest attempt at the PR's current head (the server says which), and a run
  // that failed outright — only while it is the latest, and only at the current head.
  const refused = !running ? (state?.refused ?? null) : null;
  const failed =
    !running &&
    review?.status === 'failed' &&
    review.refused == null &&
    ciRunAtCurrentHead(review.headSha, pr.headSha)
      ? (review.error ?? 'The check failed.')
      : null;
  const show = isError
    ? ('offer' as const)
    : ciSectionShow({
        hasCurrentRun: shown != null || refused != null || failed != null,
        running,
        legacyFailures,
        prCiStatus: pr.ciStatus,
      });
  return { ai, isLoading, isError, state, review, running, shown, items, legacyItems, refused, failed, show };
}

/** The "CI check" section. Local only (`me.ai`); null when there is nothing to say. */
export function CiCheckSection({
  pr,
  legacy = null,
  changedPaths,
  onOpenInChanges,
  rowsInQueue = false,
}: {
  pr: PrDetail;
  // The shown code review: its stored CI diagnosis is history, shown only when no CI review exists.
  legacy?: Pick<ClaudeReview, 'ciFailures' | 'headSha'> | null;
  changedPaths: ReadonlySet<string>;
  onOpenInChanges?: OpenInChanges;
  // The AI Review tab lists each failing check as a row of its queue (`useCiCheckRows`): the section
  // then keeps its header, Check / Re-check, summary and the AI Fix hand-off, and draws no rows.
  rowsInQueue?: boolean;
}): JSX.Element | null {
  const { ai, isLoading, isError, state, running, shown, items, legacyItems, refused, failed, show } = useCiCheckRows(pr, legacy);
  const start = useStartCiReview(pr.id);
  const starting = useCiReviewStarting(pr.id);
  const stream = useCiReviewStream(state?.runningRunId ?? null, running);
  const openAiFixForCi = useFilters((s) => s.openAiFixForCi);

  if (!ai.enabled || isLoading) return null;
  if (show === 'hidden') return null;

  const currency = state != null && (shown != null || running) ? ciCurrency(state) : null;
  const rows = show === 'legacy' ? legacyItems : items;
  const countPills = ciCountPills(rows);

  return (
    <ReviewSection
      title="CI check"
      section="ci"
      pills={
        <>
          {/* NO RUN NAME, NO "reviewed … ago", NO "On latest commit" (2026-11-10, as the Summary
              section): only a stale/running pill shows; when and which model is behind the ⓘ. */}
          {currency != null && currency.tone !== 'current' && <CurrencyPill currency={currency} />}
          {rows.length > 0 && <span className={`text-meta ${MUTED}`}>{ciFailingLabel(rows.length)}</span>}
          {countPills.map((p) => (
            <span key={p.key} className={`${REVIEW_CHIP} ${p.cls}`}>
              {p.label}
            </span>
          ))}
        </>
      }
      info={
        <InfoButton title="CI check">
          <p>
            {ai.providerName} reads each failing GitHub Actions job’s log, picks out the error lines, reads the
            code, and says why it failed, how sure it is, and whether this PR can fix it.
          </p>
          <p className="mt-2">Checks outside GitHub Actions have no log to read, so they are listed only.</p>
          {shown?.completedAt != null && (
            <p className="mt-2">
              Checked {dateTime(shown.completedAt)}
              {shown.model != null && shown.model !== '' ? ` with ${aiRunLabel(shown.provider, shown.model)}` : ''}.
            </p>
          )}
          <p className="mt-2">When auto review is on, a check that fails is looked at on its own.</p>
          <p className="mt-2">
            When auto-posting is on, the causes {ai.providerName} is more than 50% sure of are posted to the PR
            as one comment, once for each set of failing checks.
          </p>
        </InfoButton>
      }
      actions={
        !running ? (
          <AiRunGate kind="ci_review">
            <button
              type="button"
              disabled={starting}
              onClick={() => start.mutate()}
              className={state?.status === 'stale' ? BTN_PRIMARY : BTN}
            >
              {ciCheckButtonLabel(shown != null, starting)}
            </button>
          </AiRunGate>
        ) : null
      }
    >
      <div className="empty:hidden">
        <RegenProgressBar
          active={running}
          label="Checking CI"
          value={ciProgressPct(stream.progress)}
          timeConstantSec={30}
        />
      </div>
      {running && (
        <p className={`text-meta ${MUTED}`}>
          {stream.progress != null ? CI_PHASE_LABEL[stream.progress.phase] : 'Starting'}…
        </p>
      )}
      {start.isError && <p className={`text-meta ${ERROR_TEXT}`}>{start.error.message || 'Could not start the check.'}</p>}
      {isError && <p className={`text-meta ${ERROR_TEXT}`}>Could not load the CI check.</p>}
      {refused != null && <p className={`text-meta ${MUTED}`}>{ciRefusalSentence(refused)}</p>}
      {failed != null && <p className={`text-meta ${ERROR_TEXT}`}>{failed}</p>}
      {show === 'legacy' && (
        <p className={REVIEW_META}>From an earlier AI review of this commit.</p>
      )}
      {show === 'ci' && shown?.summary != null && shown.summary !== '' && <Markdown prRefs>{shown.summary}</Markdown>}
      {show === 'ci' && shown?.autoPost?.status === 'posted' && (
        <p className={REVIEW_META}>Posted to the PR automatically.</p>
      )}
      {show === 'ci' && shown?.autoPost?.status === 'failed' && (
        <p className={`text-meta ${ERROR_TEXT}`}>
          Couldn’t post automatically{shown.autoPost.error ? `: ${shown.autoPost.error}` : '.'}
        </p>
      )}
      {!rowsInQueue && rows.length > 0 && (
        <ul className="space-y-1.5">
          {show === 'legacy'
            ? legacyItems.map((f) => (
                <CiFailureRow
                  key={`${f.checkName}:${f.jobId ?? ''}`}
                  f={f}
                  changedPaths={changedPaths}
                  onOpenInChanges={onOpenInChanges}
                />
              ))
            : items.map((f) => (
                <CiFailureRow
                  key={f.id}
                  f={f}
                  suggestion={f.suggestion}
                  changedPaths={changedPaths}
                  onOpenInChanges={onOpenInChanges}
                  by={aiRunProviderName(shown)}
                />
              ))}
        </ul>
      )}
      {/* THE HAND-OFF TO AI FIX: the CURRENT run's explained items (never the legacy history),
          fixable in this PR or not. It opens the AI Fix tab with just the CI failures ticked; the
          fix starts only on that tab's Start fix (its AiRunGate kind="fix"). */}
      {show === 'ci' && shown != null && !running && ciFixableCount(items) > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openAiFixForCi(pr.id)}
            className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover touch:h-10 touch:px-3"
          >
            <SparkleIcon size={12} className="text-ai-signal" />
            Fix with AI
            <ArrowIcon dir="right" size={11} />
          </button>
          <InfoButton title="Fix the failing CI">
            <p>
              Opens AI Fix with the failing checks ticked. {ai.providerName} edits the code in a private
              copy. Nothing changes until you press Start fix, and nothing is pushed until you press Push.
            </p>
          </InfoButton>
        </div>
      )}
      {show !== 'legacy' && shown == null && !running && refused == null && failed == null && (
        <p className={`text-meta ${MUTED}`}>Not checked yet.</p>
      )}
    </ReviewSection>
  );
}
