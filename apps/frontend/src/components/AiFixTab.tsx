import { fixCanStartNow, fixWaitingLine } from '../lib/aiFixProgress.js';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import {
  aiProviderName,
  aiRunProvider,
  aiRunProviderName,
  aiRunLabel,
  DEFAULT_AI_FIX_MODEL,
  type AiFix,
  type AiFixMerge,
  type AiFixSummary,
  type PrDetail,
  type PrHeadInfo,
  type SandboxNetworkAllowBody,
  type SandboxSessionRepo,
  type StoryBuildSession,
} from '@pierre-review/shared';
import { relativeTime, safeExternalUrl } from '../lib/ui.js';
import { useAiCapabilities } from '../hooks/useAiCapabilities.js';
import { AiRunGate } from './AiSetup.js';
import { useMe } from '../hooks/useTriage.js';
import { aiProviderReadyFor } from '../lib/aiCapabilities.js';
import { useModelPick } from '../hooks/useModelPick.js';
import { ModelPicker } from './ModelPicker.js';
import { useFilters } from '../store/filters.js';
import {
  aiFixSessionMutationKey,
  aiFixStartMutationKey,
  useAiFix,
  useAiFixPreview,
  useCancelFix,
  useStartFixNow,
  useDiscardFix,
  useFixAllow,
  useFixMessage,
  useFixSessionStream,
  usePushFix,
  useResumeFix,
  useStartFix,
  useStartFixBuild,
  useStartPlan,
} from '../hooks/useAiFix.js';
import { useSandboxRuntime } from '../hooks/useStoryBuild.js';
import { useRunCostText } from '../hooks/useAiBudget.js';
import { mergeSessionViews, networkRows, sessionCanDiscard, sessionTurnRunning } from '../lib/sandboxSession.js';
import {
  fixErrorTone,
  fixMergeBlockedLine,
  fixMergeLine,
  fixPushable,
  fixPushFooter,
  fixRepoStatus,
  fixSessionHoldsPr,
  fixSessionShown,
  fixLoopStatusLine,
  fixSessionStatusLine,
  leftOutLine,
  type FixPushFooter,
} from '../lib/aiFixSession.js';
import {
  defaultBranchName,
  fixHeadline,
  fixLedger,
  fixSteps,
  nextFixKeys,
  pushTargetOffReason,
  recentActivity,
  workTurns,
  type FixStepId,
} from '../lib/aiFixView.js';
import { ApprovedPlanNote, PlanHistory } from './AiFix/PlanPanel.js';
import { FixLoopSection } from './AiFix/FixLoopSection.js';
import { FixLedger } from './AiFix/FixLedger.js';
import { CHANGE_REPORT_CHIP, ChangeReportSections } from './AiFix/ChangeReport.js';
import { useClaudeReview, useClaudeReviewById } from '../hooks/useClaudeReview.js';
import { fixSourceReviewId, olderSourceNote } from '../lib/aiFixSource.js';
import { ApiError } from '../api/client.js';
import { fixSourceLine } from './AiFix/FixReport.js';
import { FixPicker } from './AiFix/FixPicker.js';
import { budgetCutKeys, onlySectionOverrides, pickedKeys, type PickerOverrides } from './AiFix/fixPickerModel.js';
import { Markdown } from './Markdown.js';
import { DiffWrapToggle, FileDiffView, type DiffFile } from './diff/FileDiffView.js';
import { parseGitPatch } from '../lib/diff.js';
import { InfoButton } from './InfoModal.js';
import { CheckboxBox, RadioBox } from './ui/FormControls.js';
import { useLocalStorage } from '../hooks/useLocalStorage.js';
import { ChecksReport, ChecksStatus, checksStatusLine } from './AiFix/RunTests.js';
import { SessionLog, SessionRail, SharedSessionView, type SessionActions, type SessionWords } from './sandbox/SessionView.js';
import { SandboxRuntimeLine } from './StoryBuild/SandboxSetupHelp.js';
import { Button } from './ui/Button.js';
import { StepBar, type Step } from './ui/StepBar.js';
import { cx, FOCUS_RING } from './ui/cx.js';
import { CheckIcon, ChevronIcon, ConflictIcon, WarningIcon } from './Icons.js';

/** "Push when done" (ON by default): this browser remembers the reader's last choice. */
const AI_FIX_PUSH_WHEN_DONE_KEY = 'limn.aiFix.pushWhenDone';

const BTN_PRIMARY =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-50 touch:h-10 touch:px-3';
function errText(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong';
}

const BTN_SECONDARY =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-50 touch:h-10 touch:px-3';

/** A section heading inside the tab ("The work", "Checks"). */
const SUBHEAD = 'mb-1.5 flex items-center gap-1.5 text-meta font-semibold text-ui-ink';

// THE AI FIX TAB (docs/FRONTEND.md § The AI Fix tab; docs/SANDBOX.md § AI Fix sessions). Every fix runs
// as a WORKSPACE SESSION: a sandbox on this computer with every repository of the workspace, the PR's
// repository checked out at the PR's head. A STEP BAR heads the tab in every state (Choose · Setup · Plan ·
// Fix · Check · Push, `lib/aiFixView.ts` `fixSteps`), with the run's details behind ONE control and New fix
// beside it. Under it, one of: the FIX PICKER (AiFix/FixPicker.tsx: one row per item, the picked one read
// in a pane, the run bar pinned under the list — or, with no container runtime, ONE line and How to set
// up in place of Start); the RUN (a headline, what the agent did last, the terminal behind "Show
// terminal", the follow-up box, the asked items waiting); or the RESULT in the order the reader needs it:
// the receipt (AiFix/FixLedger.tsx) beside the diff, the checks, the work, and the push bar pinned at
// the foot. Then the review loop, the plan history and the earlier fixes. Nothing is pushed before Push.
export function AiFixTab({ pr }: { pr: PrDetail }): JSX.Element {
  // FREE and local-only (`me.ai`).
  const aiFix = useAiCapabilities().enabled;
  const aiFixTabFocus = useFilters((s) => s.aiFixTabFocus);
  const consumeAiFixTabFocus = useFilters((s) => s.consumeAiFixTabFocus);

  // The review picked in the Claude Review tab ("Generate fix from this review"), delivered via the
  // store and consumed into local state on arrival. Absent ⇒ the PR's latest review.
  const [handoffReviewId, setHandoffReviewId] = useState<number | null>(null);
  // "Fix with AI" from the CI check section: tick only the CI failures once the picker loads.
  const [onlySection, setOnlySection] = useState<'ci_failures' | null>(null);
  useEffect(() => {
    if (aiFixTabFocus && aiFixTabFocus.prId === pr.id) {
      if (aiFixTabFocus.reviewId != null) setHandoffReviewId(aiFixTabFocus.reviewId);
      if (aiFixTabFocus.only != null) setOnlySection(aiFixTabFocus.only);
      consumeAiFixTabFocus();
    }
  }, [aiFixTabFocus, pr.id, consumeAiFixTabFocus]);

  if (!aiFix) return <></>;

  return (
    <div className="pb-6">
      <FixerSection
        pr={pr}
        handoffReviewId={handoffReviewId}
        onlySection={onlySection}
        onOnlySectionApplied={() => setOnlySection(null)}
      />
    </div>
  );
}

// ---- The fixer ----

function FixerSection({
  pr,
  handoffReviewId,
  onlySection,
  onOnlySectionApplied,
}: {
  pr: PrDetail;
  handoffReviewId: number | null;
  onlySection: 'ci_failures' | null;
  onOnlySectionApplied: () => void;
}): JSX.Element {
  const { data, isLoading } = useAiFix(pr.id, true);
  // The review the fix is built from: the one handed over from the Claude Review tab, else the
  // PR's newest SUCCEEDED review (a failed newer run never hides it). A DB-only read the Claude
  // Review tab already makes.
  const { data: reviewData, isLoading: reviewLoading } = useClaudeReview(pr.id);
  const latest = reviewData?.review ?? null;
  const reviewId = fixSourceReviewId(handoffReviewId, latest, reviewData?.history ?? []);
  const olderNote = olderSourceNote(handoffReviewId, reviewId, latest);
  const setPrDetailTab = useFilters((s) => s.setPrDetailTab);

  // THE PER-RUN MODEL MENU (lib/modelPick.ts): every signed-in provider that can run a fix, opening on
  // Settings → AI → AI Fix's vendor and model (none stored ⇒ the default provider at the shared default's
  // depth, Opus 5.5 — the same constant the start route falls back to). The effort is AI Fix's, read
  // server-side.
  const modelPick = useModelPick('fix', DEFAULT_AI_FIX_MODEL);
  // The info text names the provider the menu PICKED (the run about to start), not the default.
  const pickedName = aiProviderName(modelPick.chosen.provider);
  const me = useMe().data;
  const startFix = useStartFix(pr.id);
  const startPlan = useStartPlan(pr.id);
  // "Plan first" (manual only): the session opens in chat mode, makes a plan from the picked items and
  // waits for Start fix. Off by default. When the PICKED provider cannot run a plan, there is no
  // checkbox and none is sent — the plan would only fail.
  const canPlan = aiProviderReadyFor(me, modelPick.chosen.provider, 'plan');
  const [planFirstPicked, setPlanFirst] = useState(false);
  const planFirst = planFirstPicked && canPlan;
  // "PUSH WHEN DONE" (docs/CLAUDE-REVIEW.md § AI Fix): ON by default, remembered in this browser. A fix that
  // finishes cleanly on your own PR is pushed to its branch without a press; otherwise it waits for Push and
  // the session says why (the server decides: coding/ai-fix/auto-push.ts `pushWhenDoneHold`).
  const [pushWhenDone, setPushWhenDone] = useLocalStorage<boolean>(AI_FIX_PUSH_WHEN_DONE_KEY, true);

  const noteAiFixRun = useFilters((s) => s.noteAiFixRun);
  // In-flight read off the SHARED start key, not this mount's `startFix.isPending` — a per-mount
  // flag resets on a tab switch mid-start, inviting a second BILLED agent turn.
  const fixStarting =
    useIsMutating({ mutationKey: aiFixStartMutationKey(pr.id) }) > 0;

  const fix = data?.fix ?? null;

  // THE SESSION: the query's read, and — while the sandbox runs — its SSE stream on top
  // (`mergeSessionViews`: the stream owns what it streams, the read the rest).
  const read = fix?.session ?? null;
  const live = read?.live === true;
  const stream = useFixSessionStream(pr.id, fix?.id ?? null, live);
  const session = read != null ? mergeSessionViews(read, live || stream.done ? stream.session : null) : null;
  const sessionShown = fix != null && session != null && fixSessionShown(session);
  const turnRunning = session != null && sessionTurnRunning(session);
  // A live session holds the PR: the picker waits until it ends.
  // THE FIX START QUEUE: a fix waiting for a free sandbox holds the PR too (it starts by itself).
  const waiting = data?.waiting ?? null;
  // A push on its way holds it too (`AiFix.pushing`: the session closed before the push): no "New fix" until it settles.
  const holdsPr = fixSessionHoldsPr(session) || fixStarting || waiting != null || fix?.pushing === true;

  // The picker: the server's items for this review, the reader's ticks on top. A new review (or a
  // hand-over) starts from the defaults again.
  // With NO succeeded AI review, the same read without an id answers THE CI-ONLY preview (the CI
  // check's fixable items at the current head) — or a 409, which simply leaves "Open AI Review".
  const preview = useAiFixPreview(pr.id, reviewId, data?.enabled !== false && (reviewId != null || !reviewLoading));
  const ciOnly = reviewId == null && preview.data != null && preview.data.sourceReviewId == null && preview.data.items.length > 0;
  const fixSource = reviewId != null || ciOnly;
  // The source review in full, so the picker can draw each item with the Claude Review tab's own
  // card: the latest is already loaded; an older hand-over is one DB-only read (the history
  // selector's query).
  const olderSource = useClaudeReviewById(reviewId != null && latest?.id !== reviewId ? reviewId : null);
  const sourceReview = reviewId != null && latest?.id === reviewId ? latest : (olderSource.data ?? null);
  const [overrides, setOverrides] = useState<PickerOverrides>({});
  useEffect(() => setOverrides({}), [reviewId]);
  // With a finished fix on screen the picker folds away behind "New fix"; it is open otherwise.
  const [pickerOpen, setPickerOpen] = useState(false);
  // Declared AFTER the reset above, so a hand-over that also changes the review keeps its ticks.
  // The reader asked for a fix, so the picker opens even over a finished one.
  useEffect(() => {
    if (onlySection == null || !preview.data) return;
    setOverrides(onlySectionOverrides(preview.data, onlySection));
    setPickerOpen(true);
    onOnlySectionApplied();
  }, [onlySection, preview.data, onOnlySectionApplied]);
  const showPicker = !holdsPr && (pickerOpen || !fix || fix.status !== 'succeeded');
  const choosing = fixSource && showPicker;

  // THE CONTAINER RUNTIME (docs/SANDBOX.md § Setting up a runtime). Read only while the picker shows
  // (DB-free; the server caches it). None ⇒ the picker stays (what would be fixed) and the run bar says
  // ONE line + How to set up in Start's place, before anything is ticked — hidden, never disabled.
  const runtime = useSandboxRuntime(showPicker && fixSource);
  const noRuntime = runtime.data != null && !runtime.data.available;

  // Merge conflicts are a PICKER ITEM ('conflict:merge', section 'conflicts'; the server offers it when
  // the PR conflicts and the reader can push): the agent merges the base and resolves in the sandbox,
  // first, then fixes the rest on top. There is no separate conflict run any more.

  const picked = preview.data ? pickedKeys(preview.data, overrides) : [];
  const cutCount = preview.data ? budgetCutKeys(preview.data, overrides).size : 0;

  // "FIX THE N NEXT" (lib/aiFixView.ts `nextFixKeys`): the finished fix's items with no outcome, matched to
  // the picker's keys from data on hand. None matched ⇒ no button.
  const nextKeys = fix?.status === 'succeeded' && preview.data ? nextFixKeys(fix, preview.data) : [];
  const fixNext =
    !holdsPr && fixSource && nextKeys.length > 0 && preview.data
      ? (): void => {
          const next: PickerOverrides = {};
          for (const i of preview.data!.items) next[i.key] = nextKeys.includes(i.key);
          setOverrides(next);
          setPickerOpen(true);
          requestAnimationFrame(() => topRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
        }
      : null;

  const startFromReview = (): void => {
    if (!fixSource || !preview.data || picked.length === 0) return;
    // The run goes to the provider the menu picked (the server validates the pair). No review id ⇒
    // the CI-only seed.
    const body = {
      model: modelPick.chosen.model,
      provider: modelPick.chosen.provider,
      seed: 'review' as const,
      ...(reviewId != null ? { sourceReviewId: reviewId } : {}),
      include: picked,
      pushWhenDone,
    };
    if (planFirst) {
      // The plan is read here, in the session; the banner follows the fix from Start fix.
      startPlan.mutate(body, { onSuccess: () => setPickerOpen(false) });
    } else {
      // The bottom-right AiFixBanner follows the run once the reader leaves this tab.
      noteAiFixRun({
        prId: pr.id,
        repoFullName: pr.repoFullName,
        prNumber: pr.number,
        prTitle: pr.title,
      });
      startFix.mutate(body, { onSuccess: () => setPickerOpen(false) });
    }
  };

  // THE STEP BAR (lib/aiFixView.ts `fixSteps`): derived from what the tab already has.
  const topRef = useRef<HTMLDivElement | null>(null);
  const pushRef = useRef<HTMLDivElement | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();
  const stepFacts = fixSteps({
    choosing,
    picked: picked.length,
    listed: preview.data?.items.length,
    planFirst,
    fix: choosing ? null : fix,
    session: choosing ? null : session,
    starting: fixStarting || waiting != null,
    pushable: fix != null && fixPushable(fix),
    checksLine: checksStatusLine(fix?.checks)?.text ?? null,
  });
  const canOpenPicker = !holdsPr && fixSource && fix != null && !showPicker;
  const goTo: Partial<Record<FixStepId, () => void>> = {
    ...(canOpenPicker ? { choose: () => setPickerOpen(true) } : {}),
    ...(!choosing && fix?.status === 'succeeded' ? { push: () => pushRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }) } : {}),
  };
  const steps: Step[] = stepFacts.map((st) => ({
    ...st,
    fact: st.id === 'choose' && !fixSource && fix == null && !holdsPr ? 'needs an AI review' : st.fact,
    onClick: goTo[st.id],
    title: st.id === 'choose' && goTo.choose ? 'Choose what to fix next' : undefined,
  }));
  const agentWorking = !choosing && (turnRunning || session?.phase === 'booting' || fixStarting);

  const runner = !choosing && sessionShown && session != null && fix != null && (turnRunning || session.phase === 'booting' || (session.live && session.mode === 'chat'));

  return (
    <div ref={topRef} className="scroll-mt-4">
      <div className="flex items-center gap-1.5 px-4 pb-2 pt-4 md:px-5">
        <h3 className="text-title text-ui-ink">AI Fix</h3>
        <InfoButton title="AI Fix">
          <p>
            {pickedName} reads the PR's code and fixes it in a sandbox on this computer. The sandbox holds
            every repository in the workspace; the PR's repository is at the PR's latest commit. There{' '}
            {pickedName} can run the project's own tests, lint and type checks, and start the services you
            picked for integration tests.
          </p>
          <p>
            A fix starts from an AI review. Pick what it should work on: the review's findings,
            earlier findings still open, threads the review says need a fix, unanswered threads, CI
            failures and ticket gaps are ticked; style bot comments are not.
          </p>
          <p>
            With no AI review, a fix can start from a finished CI check: it works on the failures
            the check says this PR can fix.
          </p>
          <p>
            When the PR conflicts with its base branch, Resolve merge conflicts is ticked too. {pickedName}{' '}
            merges the base first and resolves each conflict, then fixes the other items on top. Ensemble checks
            the merge commit before Push. You can still resolve conflicts by hand with Resolve conflicts.
          </p>
          <p>
            Start fix starts at once. Watch it work, press Stop, or ask for more in the same session.
            Tick Plan first to read and discuss {pickedName}'s plan before anything changes, then press
            Start fix.
          </p>
          <p>{pickedName} reports what it changed in each file and what it left alone, and why.</p>
          <p>
            Only the PR's repository is pushed, to the PR's own branch. Edits in other repositories are
            shown and left out. Nothing is pushed until you press Push. An automatic fix on your own PR is
            pushed for you only when Push automatically is on in Settings.
          </p>
        </InfoButton>
      </div>
      <div className="px-4 md:px-5">
        {data?.enabled === false ? (
          <p className="text-body text-ui-mute">
            The agentic fixer is turned off.
          </p>
        ) : (
          <>
            <StepBar
              steps={steps}
              label="Fix steps"
              currentTone={agentWorking ? 'ai' : 'accent'}
              className="mb-3"
              trailing={
                <span className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                  {!choosing && fix != null && (
                    <RunDetailsButton fix={fix} session={session} open={detailsOpen} controls={detailsId} onToggle={() => setDetailsOpen((v) => !v)} />
                  )}
                  {!choosing && !runner && fix != null && session != null && sessionShown && (
                    <FixSessionButtons pr={pr} fix={fix} session={session} />
                  )}
                  {canOpenPicker && (
                    <button type="button" data-ai-fix-action="new-fix" className={BTN_SECONDARY} onClick={() => setPickerOpen(true)}>
                      New fix
                    </button>
                  )}
                </span>
              }
            />
            {!choosing && fix != null && detailsOpen && (
              <RunDetailsPanel id={detailsId} pr={pr} fix={fix} session={session} headRef={data?.headInfo?.headRef ?? pr.headRefName ?? null} />
            )}

            {waiting != null && <FixWaitingLine prId={pr.id} line={fixWaitingLine(waiting)} startNow={fixCanStartNow(waiting)} />}

            {!holdsPr && !fixSource && !reviewLoading && !preview.isLoading && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-meta text-ui-mute">
                  {latest?.status === 'running' || latest?.status === 'queued'
                    ? 'A fix starts from an AI review. One is running.'
                    : 'A fix starts from a finished AI review.'}
                </p>
                <button
                  type="button"
                  className={BTN_PRIMARY}
                  onClick={() => setPrDetailTab(pr.id, 'claude_review')}
                >
                  Open AI Review
                </button>
              </div>
            )}

            {choosing && (
              <div>
                {olderNote && (
                  <p className="mb-2 text-meta text-ui-mute">{olderNote}</p>
                )}
                {ciOnly && preview.data?.items.some((i) => i.section === 'ci_failures') && (
                  <p className="mb-2 text-meta text-ui-mute">No AI review yet. This fix works on the CI check’s failures.</p>
                )}
                {preview.isLoading && (
                  <p className="text-meta text-ui-mute">Loading…</p>
                )}
                {preview.isError && reviewId != null && (
                  <p className="text-meta text-ui-danger">{errText(preview.error)}</p>
                )}
                {preview.data && (
                  <FixPicker
                    preview={preview.data}
                    overrides={overrides}
                    onChange={setOverrides}
                    disabled={fixStarting}
                    pr={pr}
                    review={sourceReview}
                    footer={
                      preview.data.items.length > 0 && (
                        // THE RUN BAR, pinned under the list (sticky on a phone, where the list runs
                        // several screens): the tick count and whether it fits, the model, Plan first,
                        // Push when done and Start fix — or, with no container runtime, the ONE line and
                        // How to set up in Start's place, before anything is ticked.
                        <div
                          data-testid="ai-fix-run-bar"
                          className="sticky bottom-0 z-20 mt-2 space-y-2 rounded-ui bg-ui-raise px-3 py-2 max-lg:-mx-4 max-lg:rounded-none max-lg:pl-4 max-lg:pr-20"
                        >
                          <p className="text-meta text-ui-mute">
                            {picked.length === 0
                              ? 'Nothing ticked.'
                              : cutCount === 0
                                ? `${picked.length} ticked · all fit in one fix`
                                : `${picked.length} ticked · ${cutCount} won’t fit`}
                          </p>
                          {noRuntime && (
                            <div data-testid="ai-fix-no-runtime">
                              <SandboxRuntimeLine status={runtime.data} loading={false} testId="ai-fix-runtime-line" />
                            </div>
                          )}
                          {!noRuntime && (
                            <div className="flex flex-wrap items-center gap-2">
                              <ModelPicker state={modelPick} onPick={modelPick.pick} disabled={fixStarting} />
                              {canPlan && (
                                <label className="flex cursor-pointer items-center gap-1.5 text-meta text-ui-ink touch:min-h-10">
                                  <CheckboxBox
                                    checked={planFirst}
                                    disabled={fixStarting}
                                    onChange={(e) => setPlanFirst(e.target.checked)}
                                  />
                                  Plan first
                                </label>
                              )}
                              <label data-testid="ai-fix-push-when-done" className="flex cursor-pointer items-center gap-1.5 text-meta text-ui-ink touch:min-h-10">
                                <CheckboxBox checked={pushWhenDone} disabled={fixStarting} onChange={(e) => setPushWhenDone(e.target.checked)} />
                                Push when done
                                <InfoButton title="Push when done">
                                  <p>When the fix finishes on your own pull request, Ensemble pushes it to the pull request's branch. You do not press Push.</p>
                                  <p className="mt-2">
                                    It waits for your press instead when the agent says something is not fixed, its report does not cover
                                    every item, or the pull request is someone else's. The session says which.
                                  </p>
                                  <p className="mt-2">A push ends the session, so untick this to keep talking to the agent first.</p>
                                </InfoButton>
                              </label>
                              <span className="ml-auto flex flex-wrap items-center gap-2">
                                <SandboxRuntimeLine status={runtime.data} loading={runtime.isLoading} testId="ai-fix-runtime-line" showAvailable={false} />
                                {fix?.status === 'succeeded' && (
                                  <button type="button" className={BTN_SECONDARY} onClick={() => setPickerOpen(false)}>
                                    Close
                                  </button>
                                )}
                                {/* No AI runtime or no credential: one line (or the one-time setup) in place
                                    of the start button. Any provider that can fix may run it (the menu lists
                                    those); "Plan first" shows only when the PICKED one can also plan (canPlan). */}
                                <AiRunGate kind="fix" auth={data?.auth} anyProvider provider={modelPick.chosen.provider}>
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    data-ai-fix-action="start"
                                    disabled={fixStarting || picked.length === 0}
                                    title={picked.length === 0 ? 'Tick at least one item.' : undefined}
                                    onClick={startFromReview}
                                  >
                                    {fixStarting ? 'Starting…' : planFirst ? 'Make a plan' : 'Start fix'}
                                  </Button>
                                </AiRunGate>
                              </span>
                            </div>
                          )}
                        </div>
                      )
                    }
                  />
                )}
              </div>
            )}

            {(startFix.isError || startPlan.isError) && (
              <p className="mt-1 text-meta text-ui-danger">
                {errText(startFix.error ?? startPlan.error)}
              </p>
            )}

            {/* WHILE IT RUNS (or plans): the headline, what the agent did last, the terminal behind a press,
                the follow-up box, the asked items waiting. */}
            {runner && (
              <FixRunning pr={pr} fix={fix} session={session} partials={stream.partials} headRef={data?.headInfo?.headRef ?? pr.headRefName ?? null} />
            )}

            {/* AI FIX'S OWN REVIEW LOOP: the rounds, what each found and what the agent did, why it stopped. */}
            {/* The progress sentence is said ONCE: in the session's status line when that shows, else here. */}
            {fix?.loop != null && <FixLoopSection prId={pr.id} loop={fix.loop} showProgress={!(sessionShown && session != null)} />}

            {fix && !turnRunning && session?.phase !== 'booting' && !runner && (
              <FixResult
                pr={pr}
                fix={fix}
                headInfo={data?.headInfo ?? null}
                viewerCanPush={data?.viewerCanPush ?? false}
                onFixNext={fixNext}
                nextCount={nextKeys.length}
                pushRef={pushRef}
                pinned={!choosing}
                work={
                  <FixWork
                    pr={pr}
                    fix={fix}
                    session={session}
                    partials={stream.partials}
                    sessionShown={sessionShown}
                    underPicker={choosing}
                    headRef={data?.headInfo?.headRef ?? pr.headRefName ?? null}
                  />
                }
              />
            )}
            {isLoading && !fix && (
              <p className="mt-3 text-meta text-ui-mute">Loading…</p>
            )}
          </>
        )}
        <FixHistory
          history={data?.history ?? []}
          currentFixId={data?.fix?.id ?? null}
        />
      </div>
    </div>
  );
}

// ---- The session ----

const FIX_WORDS: SessionWords = {
  startBuild: 'Start fix',
  startBuildTitle: 'The agent changes the code and runs the checks. The words in the box go with it.',
  // The first press reads "Start fix" itself, and a follow-up after it is a build turn too.
  readerBuildLabel: 'You · Build turn',
  empty: 'The agent has read the items to fix and the repositories.',
  chatPlaceholder: 'Ask about the plan, or say what to change in it.',
  buildPlaceholder: 'Ask for more. It is a build turn: the agent may edit and test.',
  resumeNote: 'Resume starts a new sandbox with this fix. The agent does not remember the conversation.',
  // A chat turn (Plan first) is a plan pass; every build turn is a fix.
  gate: { chat: 'plan', build: 'fix' },
  // "The sandbox is closed" is said ONCE, in the status line above the composer.
  closedLine: null,
};

function fixActions(prId: number, fixId: number, workspaceId: number | null, noteBuild: () => void): SessionActions {
  return {
    busyKey: aiFixSessionMutationKey(prId),
    useSend() {
      const m = useFixMessage(prId);
      return { run: (text, done) => m.mutate({ fixId, text }, { onSuccess: done }), pending: m.isPending, error: m.error, succeeded: m.isSuccess };
    },
    useStartBuild() {
      const m = useStartFixBuild(prId);
      // The bottom-right banner follows the fix from Start fix (noted BEFORE the POST, like a start).
      return { run: (text, done) => (noteBuild(), m.mutate({ fixId, text }, { onSuccess: done })), pending: m.isPending, error: m.error, succeeded: m.isSuccess };
    },
    useStop() {
      const m = useCancelFix(prId);
      return { run: (_v, done) => m.mutate(undefined, { onSuccess: done }), pending: m.isPending, error: m.error, succeeded: m.isSuccess };
    },
    useResume() {
      const m = useResumeFix(prId);
      return { run: (_v, done) => m.mutate(fixId, { onSuccess: done }), pending: m.isPending, error: m.error, succeeded: m.isSuccess };
    },
    useAllow() {
      const m = useFixAllow(prId, workspaceId);
      return {
        run: (body: SandboxNetworkAllowBody, done) => m.mutate({ fixId, body }, { onSuccess: done }),
        pending: m.isPending,
        error: m.error,
        succeeded: m.isSuccess,
      };
    },
  };
}

function useFixSessionActions(pr: PrDetail, fix: AiFix): SessionActions {
  const workspaceId = useFilters((s) => s.workspaceId);
  const noteAiFixRun = useFilters((s) => s.noteAiFixRun);
  return useMemo(
    () =>
      fixActions(pr.id, fix.id, workspaceId, () =>
        noteAiFixRun({ prId: pr.id, repoFullName: pr.repoFullName, prNumber: pr.number, prTitle: pr.title }),
      ),
    [pr.id, pr.repoFullName, pr.number, pr.title, fix.id, workspaceId, noteAiFixRun],
  );
}

function repoStatusFor(pr: PrDetail, fix: AiFix, headRef: string | null): (r: SandboxSessionRepo) => ReturnType<typeof fixRepoStatus> {
  const leftOut = fix.leftOut ?? [];
  return (r) =>
    fixRepoStatus(r, { prRepoId: pr.repoId, headRef, filesChanged: fix.filesChanged.length, pushed: fix.pushedAt != null, leftOut, merge: fix.merge ?? null });
}

/** The session's ONE status sentence: the review loop's round, a refused merge, else the session's phase. */
function statusLineOf(fix: AiFix, session: StoryBuildSession): string {
  return fixLoopStatusLine(fix.loop) ?? fixMergeBlockedLine(fix.merge, session) ?? fixSessionStatusLine(session, fix.unattended === true);
}

/**
 * THE SHARED SESSION VIEW in the AI Fix tab: the composer (Send, Start fix, Stop, Resume, Discard), the
 * terminal only when asked (`terminal`), no rail (its panels sit behind the run-details control).
 */
function FixSessionView({
  pr,
  fix,
  session,
  partials,
  headRef,
  terminal,
  discard = true,
  rail = false,
}: {
  pr: PrDetail;
  fix: AiFix;
  session: StoryBuildSession;
  partials: ReadonlyMap<string, string>;
  headRef: string | null;
  terminal: boolean;
  /** Discard on the composer's row (default true). Off where FixSessionButtons draws it beside the step bar. */
  discard?: boolean;
  /** Draw the session's rail beside it (default false: it sits behind the run-details control). */
  rail?: boolean;
}): JSX.Element {
  const actions = useFixSessionActions(pr, fix);
  return (
    <SharedSessionView
      session={session}
      partials={partials}
      actions={actions}
      words={FIX_WORDS}
      provider={providerOf(fix)}
      testPrefix="fix-session"
      actionAttr="data-ai-fix-action"
      railTop={null}
      rail={rail}
      terminal={terminal}
      repoStatus={repoStatusFor(pr, fix, headRef)}
      composerExtra={discard && sessionCanDiscard(session) && session.phase !== 'pushed' ? <DiscardFixButton prId={pr.id} fixId={fix.id} live={session.live} /> : null}
    />
  );
}

/**
 * RESUME and DISCARD beside the step bar, for a finished fix whose session is still shown (a closed,
 * resumable sandbox; or a live one waiting for a follow-up). Resume sits in the session's own gate (a
 * follow-up fix turn on the provider that ran it), as on the composer.
 */
function FixSessionButtons({ pr, fix, session }: { pr: PrDetail; fix: AiFix; session: StoryBuildSession }): JSX.Element | null {
  const resume = useResumeFix(pr.id);
  const busy = useIsMutating({ mutationKey: aiFixSessionMutationKey(pr.id) }) > 0;
  const canResume = !session.live && session.resumable;
  const canDiscard = sessionCanDiscard(session) && session.phase !== 'pushed';
  if (!canResume && !canDiscard) return null;
  return (
    <span data-testid="ai-fix-session-buttons" className="flex flex-wrap items-center gap-2">
      {canResume && (
        <AiRunGate kind="fix" followUp provider={providerOf(fix)}>
          <Button size="sm" data-ai-run data-ai-fix-action="resume" disabled={busy} onClick={() => resume.mutate(fix.id)}>
            Resume
          </Button>
        </AiRunGate>
      )}
      {canDiscard && <DiscardFixButton prId={pr.id} fixId={fix.id} live={session.live} />}
      {resume.isError && <span className="text-meta text-ui-danger">{errText(resume.error)}</span>}
    </span>
  );
}

/** "Show terminal" / "Hide terminal": the full conversation, one press away. */
function TerminalToggle({
  open,
  onToggle,
  controls,
  label = 'Show terminal',
  openLabel = 'Hide terminal',
}: {
  open: boolean;
  onToggle: () => void;
  controls?: string;
  label?: string;
  openLabel?: string;
}): JSX.Element {
  return (
    <button
      type="button"
      data-testid="ai-fix-terminal-toggle"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cx('hit inline-flex items-center gap-1 text-meta font-medium text-ui-accent hover:underline', FOCUS_RING)}
    >
      <ChevronIcon dir={open ? 'down' : 'right'} size={10} />
      {open ? openLabel : label}
    </button>
  );
}

/**
 * WHILE IT RUNS: "Fixing 16 items · 3 fixed, 1 left on purpose" (or "· turn 2" until the agent says how an item
 * goes), the status sentence, what the agent did last (a few lines), the terminal behind "Show terminal" (open
 * while Plan first plans: the plan IS the conversation), the composer with Stop and the follow-up box, and THE
 * LEDGER in its running state: each asked item Working on, Fixed, Left on purpose or Waiting, as the agent says it
 * (`session.fixProgress`, streamed; docs/FRONTEND.md § The AI Fix tab → While it runs).
 */
function FixRunning({
  pr,
  fix,
  session,
  partials,
  headRef,
}: {
  pr: PrDetail;
  fix: AiFix;
  session: StoryBuildSession;
  partials: ReadonlyMap<string, string>;
  headRef: string | null;
}): JSX.Element {
  const planning = session.mode === 'chat';
  const [terminal, setTerminal] = useState<boolean | null>(null);
  const showTerminal = terminal ?? planning;
  const asked = (fix.reviewItems ?? []).filter((i) => i.included);
  const n = asked.length;
  const buildTurns = session.conversation.filter((c) => c.kind === 'turn' && c.mode === 'build').length;
  const what = fix.seed === 'plain' ? 'your instruction' : `${n} item${n === 1 ? '' : 's'}`;
  const ledger = useMemo(
    () => (fix.seed === 'plain' ? null : fixLedger(fix, { running: true, progress: session.fixProgress ?? null })),
    [fix, session.fixProgress],
  );
  const said = ledger != null ? fixHeadline(ledger).tail : '';
  const headline =
    session.phase === 'booting'
      ? `Setting up to fix ${what}`
      : planning
        ? `Planning ${what}`
        : `Fixing ${what} · ${said !== '' ? said : `turn ${buildTurns + 1}`}`;
  const recent = recentActivity([...session.conversation], 4);
  const termId = useId();
  return (
    <div data-testid="ai-fix-session" className="mt-1">
      <div className="flex flex-wrap items-center gap-2">
        {fix.trigger === 'auto' && <AutoFixChip />}
        <h4 className="text-title text-ui-ink">{headline}</h4>
      </div>
      <p data-testid="ai-fix-session-status" className="mt-0.5 text-meta text-ui-mute">
        {statusLineOf(fix, session)}
      </p>
      {session.phase !== 'booting' && (
        <div className="mt-3 rounded-ui bg-ui-surface px-3 py-2">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-meta font-semibold text-ui-ink">Now</span>
            <TerminalToggle open={showTerminal} controls={termId} onToggle={() => setTerminal(!showTerminal)} />
          </div>
          {recent.length === 0 ? (
            <p className="text-meta text-ui-mute">Nothing yet.</p>
          ) : (
            <ul data-testid="ai-fix-recent" className="m-0 list-none space-y-0.5 p-0 text-meta">
              {recent.map((r) => (
                <li key={r.id} className="flex min-w-0 items-start gap-1.5">
                  <span aria-hidden className="mt-0.5 inline-flex w-3 shrink-0 justify-center">
                    {r.state === 'ok' ? (
                      <CheckIcon size={11} className="text-ui-success" />
                    ) : r.state === 'failed' ? (
                      <WarningIcon size={11} className="text-ui-danger" />
                    ) : r.state === 'running' ? (
                      <span className="decorative-mark mt-1 h-1.5 w-1.5 animate-pulse rounded-full bg-ai-signal-fill" />
                    ) : (
                      <span className="decorative-mark mt-1 h-1.5 w-1.5 rounded-full bg-ui-faint" />
                    )}
                  </span>
                  <span className="sr-only">{r.state === 'ok' ? 'Done:' : r.state === 'failed' ? 'Failed:' : r.state === 'running' ? 'Running:' : 'Said:'}</span>
                  <span className={cx('min-w-0 truncate', r.state === 'said' ? 'text-ui-ink' : 'font-mono text-ui-ink')}>{r.text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div id={termId}>
        <FixSessionView pr={pr} fix={fix} session={session} partials={partials} headRef={headRef} terminal={showTerminal} />
      </div>
      {ledger != null && n > 0 && (
        <section aria-label="Asked for" data-testid="fix-session-items" className="mt-4">
          <FixLedger fix={fix} ledger={ledger} diffFiles={null} />
        </section>
      )}
      {(fix.seed === 'plain' || n === 0) && <p className="mt-3 text-meta text-ui-mute">{fixSourceLine(fix)}</p>}
      <p className="mt-1.5 text-meta text-ui-mute">
        Pushes only to <span className="font-mono">{pr.repoFullName}</span>.
      </p>
    </div>
  );
}

/**
 * "THE WORK" under the result: one short entry per turn, "Open the log" for the terminal, and the session's
 * own line and buttons once (Resume, Discard when closed; the follow-up box while the sandbox lives).
 */
function FixWork({
  pr,
  fix,
  session,
  partials,
  sessionShown,
  underPicker,
  headRef,
}: {
  pr: PrDetail;
  fix: AiFix;
  session: StoryBuildSession | null;
  partials: ReadonlyMap<string, string>;
  sessionShown: boolean;
  /** The picker is open above (a new fix being chosen): the step bar is the new fix's, so this session keeps
   *  its own controls here — the rail, Resume and Discard on the composer. */
  underPicker: boolean;
  headRef: string | null;
}): JSX.Element | null {
  const [log, setLog] = useState(false);
  const logId = useId();
  const actions = useFixSessionActions(pr, fix);
  if (session == null) return null;
  const turns = workTurns(session.conversation);
  return (
    <section aria-label="The work" data-testid="ai-fix-work" className="mt-5">
      <div className={SUBHEAD}>
        <h4>The work</h4>
        {session.conversation.length > 0 && (
          <span className="ml-2 font-normal">
            <TerminalToggle open={log} controls={logId} onToggle={() => setLog((v) => !v)} label="Open the log" openLabel="Close the log" />
          </span>
        )}
      </div>
      {turns.length > 0 && (
        <ol className="m-0 list-none space-y-1 p-0 text-meta">
          {turns.map((t) => (
            <li key={t.id} className="min-w-0">
              <span className="font-medium text-ui-ink">{t.label}.</span>{' '}
              <span className="text-ui-mute">
                {t.tools > 0 ? `${t.tools} tool call${t.tools === 1 ? '' : 's'}. ` : ''}
                {t.outcome !== 'done' && t.outcome !== 'completed' ? `${t.outcome}.` : ''}
              </span>
              {t.said != null && <span className="line-clamp-2 block text-ui-ink">{t.said}</span>}
            </li>
          ))}
        </ol>
      )}
      {sessionShown ? (
        <div data-testid="ai-fix-session" className="mt-2">
          <p data-testid="ai-fix-session-status" className="flex flex-wrap items-center gap-2 text-meta text-ui-mute">
            {fix.trigger === 'auto' && <AutoFixChip />}
            <span>{statusLineOf(fix, session)}</span>
            {!underPicker && !session.live && session.resumable && <span>{FIX_WORDS.resumeNote}</span>}
          </p>
          <div id={logId}>
            {underPicker || session.live ? (
              // The composer: the follow-up box while the sandbox lives; under the picker, Resume and Discard too.
              <FixSessionView pr={pr} fix={fix} session={session} partials={partials} headRef={headRef} terminal={log} discard={underPicker} rail={underPicker} />
            ) : (
              // Closed: Resume and Discard sit beside the step bar (FixSessionButtons); here only the log.
              log && (
                <div className="mt-2">
                  <SessionLog session={session} partials={partials} actions={actions} words={FIX_WORDS} provider={providerOf(fix)} testPrefix="fix-session" actionAttr="data-ai-fix-action" />
                </div>
              )
            )}
          </div>
        </div>
      ) : (
        log && (
          <div id={logId} className="mt-2">
            <SessionLog session={session} partials={partials} actions={actions} words={FIX_WORDS} provider={providerOf(fix)} testPrefix="fix-session" actionAttr="data-ai-fix-action" />
          </div>
        )
      )}
    </section>
  );
}

/**
 * THE RUN'S DETAILS, behind ONE control beside the step bar: who ran it (`aiRunLabel`: provider, model,
 * effort) and what it cost (`useRunCostText`); opened, the session's rail (repositories, services, network
 * with its Allow buttons, spend). A blocked request is counted on the control itself, so it is never
 * hidden behind it.
 */
function RunDetailsButton({
  fix,
  session,
  open,
  controls,
  onToggle,
}: {
  fix: AiFix;
  session: StoryBuildSession | null;
  open: boolean;
  controls: string;
  onToggle: () => void;
}): JSX.Element {
  const costText = useRunCostText();
  const provider = session?.provider ?? providerOf(fix);
  const cost = costText(session?.spend.costUsd ?? fix.costUsd, provider);
  const tokens = session != null ? session.spend.inputTokens + session.spend.outputTokens : 0;
  const blocked = session != null ? networkRows(session.network).filter((r) => !r.allowed).length : 0;
  const label = session?.model != null ? aiRunLabel(session.provider, session.model, session.effort) : runLabelOf(fix);
  return (
    <button
      type="button"
      data-testid="ai-fix-run-details"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cx('hit inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-ui bg-ui-raise px-2.5 text-meta text-ui-ink hover:bg-ui-hover touch:min-h-10', FOCUS_RING)}
    >
      <span className="truncate">
        {label}
        {cost != null && ` · ${cost}`}
        {cost == null && tokens > 0 && ` · ${tokens.toLocaleString('en-GB')} tokens`}
      </span>
      {blocked > 0 && <span className="shrink-0 font-medium text-ui-warn">· {blocked} blocked</span>}
      <ChevronIcon dir={open ? 'up' : 'down'} size={10} className="shrink-0 text-ui-mute" />
    </button>
  );
}

function RunDetailsPanel({ id, pr, fix, session, headRef }: { id: string; pr: PrDetail; fix: AiFix; session: StoryBuildSession | null; headRef: string | null }): JSX.Element {
  const actions = useFixSessionActions(pr, fix);
  const costText = useRunCostText();
  return (
    <div id={id} data-testid="ai-fix-run-details-panel" className="mb-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {session != null ? (
        <SessionRail
          session={session}
          actions={actions}
          words={FIX_WORDS}
          provider={providerOf(fix)}
          testPrefix="fix-session"
          actionAttr="data-ai-fix-action"
          railTop={null}
          repoStatus={repoStatusFor(pr, fix, headRef)}
        />
      ) : (
        <p className="text-meta text-ui-mute">
          {runLabelOf(fix)}
          {costText(fix.costUsd, providerOf(fix)) != null && ` · ${costText(fix.costUsd, providerOf(fix))}`}
          {fix.numTurns != null && ` · ${fix.numTurns} turn${fix.numTurns === 1 ? '' : 's'}`}
        </p>
      )}
    </div>
  );
}

/** Discard asks once while the sandbox runs (it ends the agent and removes the sandbox). Runs no model. */
function DiscardFixButton({ prId, fixId, live }: { prId: number; fixId: number; live: boolean }): JSX.Element {
  const discard = useDiscardFix(prId);
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <span className="flex items-center gap-1.5 text-meta text-ui-ink">
        <span>{live ? 'Stop the agent and remove the sandbox? Nothing is pushed.' : 'Drop this fix? Nothing is pushed.'}</span>
        <Button size="sm" variant="secondary" data-ai-fix-action="discard-confirm" disabled={discard.isPending} onClick={() => discard.mutate(fixId, { onSettled: () => setAsking(false) })}>
          Discard
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
          Keep
        </Button>
      </span>
    );
  }
  return (
    <Button size="sm" variant="secondary" data-ai-fix-action="discard" onClick={() => setAsking(true)}>
      Discard
    </Button>
  );
}

// A fix the auto review started (after an auto review of the reader's own PR). It waits for Push
// like any other, unless the workspace switched "Push automatically" on.
function AutoFixChip(): JSX.Element {
  return (
    <span className="inline-flex items-center rounded-ui bg-ui-raise px-1.5 py-px text-meta font-medium text-ui-mute">
      Auto fix
    </span>
  );
}

/** The provider that ran a fix (its stored provider, else read from its model id). */
function providerOf(run: Pick<AiFix, 'provider' | 'model'>): ReturnType<typeof aiRunProvider> {
  return aiRunProvider(run.provider, run.model);
}

/** Who built the fix: the provider and the model that ran (packages/shared `aiRunLabel`). */
function runLabelOf(run: Pick<AiFix, 'provider' | 'model' | 'effort'>): string {
  return aiRunLabel(run.provider, run.model, run.effort);
}

/**
 * THE RESULT, in the order the reader needs it: the headline ("1 of 16 fixed", what was left on purpose
 * and what has nothing reported) with "Fix the N next"; the receipt beside the diff; the merge, the old
 * tests' results, edits left out; the work; and the push bar pinned at the foot.
 */
function FixResult({
  pr,
  fix,
  headInfo,
  viewerCanPush,
  onFixNext,
  nextCount,
  pushRef,
  pinned,
  work,
}: {
  pr: PrDetail;
  fix: AiFix;
  headInfo: PrHeadInfo | null;
  viewerCanPush: boolean;
  onFixNext: (() => void) | null;
  nextCount: number;
  pushRef: React.RefObject<HTMLDivElement>;
  /** Pin the push bar at the foot (off while the picker is open above: its run bar is pinned then). */
  pinned: boolean;
  work: ReactNode;
}): JSX.Element {
  const diffFiles = useMemo<DiffFile[]>(
    () => parseGitPatch(fix.patch),
    [fix.patch],
  );
  // What the agent said per item during the run fills in an item no report covers (`fixLedger`; marked so).
  const progress = fix.session?.fixProgress ?? null;
  const ledger = useMemo(() => fixLedger(fix, { progress }), [fix, progress]);
  // A failed or stopped fix: what the agent said during the run stays visible (the list alone, no diff).
  const saidLedger = ledger != null && (progress?.items.length ?? 0) > 0 ? (
    <div className="mt-3">
      <FixLedger fix={fix} ledger={ledger} diffFiles={null} />
    </div>
  ) : null;
  const merge = fix.merge ?? null;

  // Plan mode: a first planning pass that produced no plan, and a plan the reader discarded.
  if (fix.status === 'failed' && fix.plan?.status === 'failed') {
    return (
      <div className="mt-3 rounded-ui border border-ui-danger/40 bg-ui-danger/10 p-2 text-meta text-ui-danger">
        {aiRunProviderName(fix.plan ?? fix)} could not make a plan: {fix.error ?? 'unknown error'}
      </div>
    );
  }
  if (fix.status === 'cancelled' && fix.plan?.status === 'discarded') {
    return <p className="mt-3 text-meta text-ui-mute">The plan was discarded.</p>;
  }
  if (fix.status === 'failed') {
    return (
      <>
        <div className="mt-3 rounded-ui border border-ui-danger/40 bg-ui-danger/10 p-2 text-meta text-ui-danger">
          The fix run failed: {fix.error ?? 'unknown error'}
        </div>
        {saidLedger}
        {work}
      </>
    );
  }
  if (fix.status === 'cancelled') {
    return (
      <>
        <p className="mt-3 text-meta text-ui-mute">
          {fix.session != null ? 'The fix was stopped or discarded. Nothing was pushed.' : 'The fix run was cancelled.'}
        </p>
        {saidLedger}
        {work}
      </>
    );
  }
  if (fix.status !== 'succeeded') return <>{work}</>;

  const noFixChanges = !fix.patch || fix.filesChanged.length === 0;
  // A fix with the merge: Push sends a VALID merge (and the fix on top, if any); anything else sends nothing.
  const pushable = fixPushable(fix);
  const errorTone = fixErrorTone(fix);
  const leftOut = (fix.leftOut ?? []).filter((x) => x.files.length > 0);
  // THE PUSH FOOTER's line (`fixPushFooter`): an AUTOMATIC push that failed (never retried), or "Push when done"
  // held. Drawn in the push bar, ABOVE PushControls, so the reason shows even when Push is not offered (no write
  // access, a merge the reader cannot push, an invalid merge).
  const footer = fixPushFooter(fix, { headRef: headInfo?.headRef ?? pr.headRefName ?? null, repoFullName: pr.repoFullName });
  const head = ledger != null ? fixHeadline(ledger) : null;
  const filesWord = `${fix.filesChanged.length} file${fix.filesChanged.length === 1 ? '' : 's'} changed`;
  const diffTitle = (
    <>
      {merge != null && <span className="font-semibold text-ui-ink">Fixes on top of the merge · </span>}
      {filesWord}
    </>
  );

  return (
    <div data-testid="ai-fix-result" className="mt-1">
      {/* THE HEADLINE: the result, said first. */}
      <div className="mb-3 flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-[min(100%,20rem)] flex-1">
          {/* One flowing line, never a flex row: wrapped as a block, the tail started a line with "·". */}
          <p>
            {fix.trigger === 'auto' && <><AutoFixChip />{' '}</>}
            <span data-testid="ai-fix-headline" className="text-title font-semibold text-ui-ink">
              {head != null ? head.headline : noFixChanges ? 'No files changed' : filesWord}
            </span>
            {head != null && head.tail !== '' && <span className="text-body text-ui-mute"> · {head.tail}</span>}
          </p>
          <p className="mt-0.5 text-meta text-ui-mute">
            {fixSourceLine(fix)}
            {fix.finishedAt && <> · {relativeTime(fix.finishedAt)}</>}
          </p>
          {fix.summary && (
            <div className="prose prose-sm mt-1 max-w-none dark:prose-invert">
              <Markdown>{fix.summary}</Markdown>
            </div>
          )}
        </div>
        {onFixNext != null && (
          <button type="button" data-ai-fix-action="fix-next" className={BTN_SECONDARY} onClick={onFixNext}>
            Fix the {nextCount} next
          </button>
        )}
      </div>
      {/* A row's own error. An AUTOMATIC push that failed is the push footer's line (`fixPushFooter`). */}
      {fix.pushedAt == null && errorTone === 'warn' && !(fix.error ?? '').startsWith('Automatic push failed') && (
        <p className="mb-2 rounded-ui bg-ui-raise p-2 text-meta text-ui-warn">
          {fix.error}
        </p>
      )}
      {/* A closed session's line (idle close, a restart) on a kept fix: a note, not a warning. Shown
          only when the session view is not already saying it is closed. */}
      {fix.pushedAt == null && errorTone === 'note' && fix.session?.resumable !== true && (
        <p className="mb-2 text-meta text-ui-mute">{fix.error}</p>
      )}
      <ApprovedPlanNote fix={fix} />
      {merge != null && <MergeResult merge={merge} headSha={fix.baseSha} />}

      {/* THE RECEIPT beside THE DIFF. A fix with no item list (your instruction, an older row) shows the diff alone. */}
      {ledger != null ? (
        <div className="mt-2">
          <FixLedger fix={fix} ledger={ledger} diffFiles={noFixChanges ? [] : diffFiles} diffTitle={noFixChanges ? (merge != null ? 'No other changes on top of the merge.' : 'No files changed.') : diffTitle} />
        </div>
      ) : noFixChanges ? (
        <>
          <NoItemsReport fix={fix} />
          <p className="mt-2 text-meta text-ui-mute">
            {merge != null ? 'No other changes on top of the merge.' : 'No files changed.'}
          </p>
        </>
      ) : (
        <div data-testid="ai-fix-changes">
          <NoItemsReport fix={fix} />
          <div className="mb-1 mt-2 flex items-center justify-between gap-3 text-meta text-ui-mute">
            <span>{diffTitle}</span>
            <DiffWrapToggle />
          </div>
          <div className="overflow-hidden rounded-ui bg-ui-surface text-ui-ink">
            <FileDiffView files={diffFiles} />
          </div>
        </div>
      )}
      {/* Edits the agent made in other repositories of the workspace: shown, never pushed. */}
      {leftOut.length > 0 && (
        <ul data-testid="ai-fix-left-out" className="mt-2 space-y-0.5 text-meta text-ui-mute">
          {leftOut.map((x) => (
            <li key={x.repoId}>
              {leftOutLine(x, pr.repoFullName)}{' '}
              <span className="font-mono">{x.files.slice(0, 5).join(', ')}{x.files.length > 5 ? `, and ${x.files.length - 5} more` : ''}</span>
            </li>
          ))}
        </ul>
      )}
      {/* "Run tests" on an older row: Limn's own run of the chosen checks (read-only history). */}
      <ChecksReport checks={fix.checks} />
      {work}
      <PlanHistory fix={fix} />

      {/* THE PUSH BAR, pinned at the foot while the result is on screen. Its right padding keeps Push clear
          of the toast cluster, FIXED at the bottom right (HeaderToasts). Below md it is NOT pinned: there it
          would cover half the screen; it closes the result instead. */}
      <div
        ref={pushRef}
        data-testid="ai-fix-push-bar"
        className={cx(
          'mt-4 scroll-mb-4 rounded-ui bg-ui-raise py-2.5 pl-3 pr-20 shadow-sm ring-1 ring-ui-line max-md:-mx-4 max-md:rounded-none max-md:pl-4',
          pinned && 'md:sticky md:bottom-0 md:z-20',
        )}
      >
        {footer.kind === 'failed' && (
          <p data-testid="ai-fix-push-line" className="mb-2 text-meta text-ui-warn">
            {footer.line}
          </p>
        )}
        {footer.kind === 'held' && (
          <p data-testid="ai-fix-push-line" className="mb-2 text-meta text-ui-mute">
            {footer.line}
          </p>
        )}
        {pushable ? (
          <PushControls
            pr={pr}
            fix={fix}
            headInfo={headInfo}
            viewerCanPush={viewerCanPush}
          />
        ) : (
          <p className="text-meta text-ui-mute">
            {merge != null && merge.status !== 'valid' ? 'Nothing will be pushed: the merge did not pass the check.' : 'Nothing to push.'}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * A fix with NO item list (your instruction, an older row) still has the agent's report: what it changed in
 * each file and why. Its refs are plain tags (there are no review items to open).
 */
function NoItemsReport({ fix }: { fix: AiFix }): JSX.Element | null {
  if (fix.changeReport == null) return null;
  return (
    <div data-testid="ai-fix-report" className="mt-2 text-meta">
      <ChangeReportSections
        report={fix.changeReport}
        filesChanged={fix.filesChanged}
        by={aiRunProviderName(fix)}
        renderRef={(r) => (
          <span key={r} className={CHANGE_REPORT_CHIP}>
            {r}
          </span>
        )}
      />
    </div>
  );
}

/**
 * THE MERGE of a fix with the "Resolve merge conflicts" item: Limn's check of the merge commit (its
 * parents, the conflict markers), the files that were in conflict, and the RESOLUTION — the agent's merge
 * commit against git's automatic merge with the markers, so each hunk shows how a conflict was settled —
 * apart from the fixes on top.
 */
function MergeResult({ merge, headSha }: { merge: AiFixMerge; headSha: string | null }): JSX.Element {
  const files = useMemo<DiffFile[]>(() => parseGitPatch(merge.resolutionDiff), [merge.resolutionDiff]);
  const line = fixMergeLine(merge, headSha);
  const n = merge.conflictedFiles.length;
  return (
    <div data-testid="ai-fix-merge" data-merge-status={merge.status} className="mt-2">
      <div className="mb-1 flex items-center gap-1.5 text-meta font-semibold text-ui-ink">
        <ConflictIcon size={12} />
        Merge of <span className="font-mono">{merge.baseRef}</span>
        <InfoButton title="How the conflicts were resolved">
          <p>
            The agent merged {merge.baseRef} into the PR in the sandbox and made a merge commit. Ensemble then
            checked it: the merge commit's parents must be the PR head and the {merge.baseRef} commit Ensemble
            picked, no conflict markers may be left in the files that were in conflict, and every other change
            must sit on top of the merge.
          </p>
          <p>
            The diff below compares the merge commit with git's own merge, conflict markers and all. Each
            hunk shows how one conflict was settled. Check for lines that are doubled or dropped.
          </p>
          <p>Push sends the merge commit and the fixes on top to the PR's branch. A merge that fails the check sends nothing.</p>
        </InfoButton>
      </div>
      <p
        data-testid="ai-fix-merge-check"
        className={`flex items-start gap-1.5 text-meta ${line.tone === 'ok' ? 'text-ui-success' : line.tone === 'bad' ? 'text-ui-danger' : 'text-ui-mute'}`}
      >
        {line.tone === 'ok' ? <CheckIcon size={12} className="mt-0.5 shrink-0" /> : line.tone === 'bad' ? <WarningIcon size={12} className="mt-0.5 shrink-0" /> : null}
        <span>{line.text}</span>
      </p>
      {n > 0 && (
        <p className="mt-0.5 break-words text-meta text-ui-mute">
          In conflict: <span className="font-mono">{merge.conflictedFiles.slice(0, 8).join(', ')}</span>
          {n > 8 ? `, and ${n - 8} more` : ''}
        </p>
      )}
      {files.length > 0 ? (
        <div data-testid="ai-fix-resolution" className="mt-2">
          <div className="mb-1 text-meta text-ui-mute">
            <span className="font-semibold text-ui-ink">How the conflicts were resolved</span> · {files.length} file
            {files.length === 1 ? '' : 's'}
          </div>
          <div className="overflow-hidden rounded-ui bg-ui-surface text-ui-ink">
            <FileDiffView files={files} />
          </div>
        </div>
      ) : (
        merge.status === 'valid' && n > 0 && (
          <p className="mt-1 text-meta text-ui-mute">The merge commit matches git's own merge outside the conflicts.</p>
        )
      )}
    </div>
  );
}


function PushedCard({ fix, footer }: { fix: AiFix; footer: Extract<FixPushFooter, { kind: 'pushed' }> }): JSX.Element {
  return (
    <div data-testid="ai-fix-pushed" className="mb-2 rounded-ui bg-ui-raise p-2 text-meta text-ui-success">
      <div>
        Pushed to <span className="font-mono">{footer.branch}</span>
        {footer.commitUrl != null && (
          <>
            {' · '}
            <a href={safeExternalUrl(footer.commitUrl)} target="_blank" rel="noreferrer" className="hit font-mono underline">
              {footer.shortSha}
            </a>
          </>
        )}
        {fix.pushedPrUrl && (
          <>
            {' · '}
            <a
              href={safeExternalUrl(fix.pushedPrUrl)}
              target="_blank"
              rel="noreferrer"
              className="hit underline"
            >
              PR #{fix.pushedPrNumber}
            </a>
          </>
        )}
        {fix.pushedAt && <> · {relativeTime(fix.pushedAt)}</>}
      </div>
      {footer.automatic && <div className="mt-0.5">Pushed automatically</div>}
      {fix.commitMessage && (
        <div className="mt-1 font-mono text-meta text-ui-success">
          {fix.commitMessage}
        </div>
      )}
    </div>
  );
}

// The record of every EARLIER fix Pierre pushed for this PR (branch + commit message +
// where it landed). Surfaced because multiple fixes on one PR are common. The current
// fix (`currentFixId`) is excluded — it's already shown above as the result / PushedCard.
function FixHistory({
  history,
  currentFixId,
}: {
  history: AiFixSummary[];
  currentFixId: number | null;
}): JSX.Element | null {
  const pushed = history.filter(
    (h) => h.pushedAt != null && h.id !== currentFixId,
  );
  if (pushed.length === 0) return null;
  return (
    <div className="mt-6">
      <div className="mb-2 text-title text-ui-ink">
        Earlier fixes pushed
      </div>
      <ul className="space-y-2">
        {pushed.map((h) => (
          <li key={h.id} className="text-meta">
            <div className="font-mono text-ui-ink">
              {h.commitMessage ?? '(no commit message)'}
            </div>
            <div className="mt-0.5 text-meta text-ui-faint">
              {h.pushedBranch && (
                <span className="font-mono">{h.pushedBranch}</span>
              )}
              {h.pushedPrUrl && (
                <>
                  {' · '}
                  <a
                    href={safeExternalUrl(h.pushedPrUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="hit underline"
                  >
                    PR #{h.pushedPrNumber}
                  </a>
                </>
              )}
              {h.pushedAt && <> · {relativeTime(h.pushedAt)}</>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Push a finished fix as it is: onto the PR's own branch, or onto a new branch with a PR opened.
// There is no trunk step — no check against the trunk on mount and no rebase. A fix that conflicts
// with the trunk pushes as-is and the PR shows as conflicted on GitHub, unless the fix had the
// "Resolve merge conflicts" item: then it pushes only to the PR's own branch, and only a valid merge. The server never force-pushes this and refuses a push to the
// PR's own branch if that branch moved since the fix was generated.
//
// THE PUSH BAR's controls: the commit message under its label, "Send to" with the reason a choice is
// off WRITTEN OUT (`pushTargetOffReason`, never only a hover title), the new branch's name filled in
// (`defaultBranchName`, editable), and Push — a Push that cannot run says why beside it.
function PushControls({
  pr,
  fix,
  headInfo,
  viewerCanPush,
}: {
  pr: PrDetail;
  fix: AiFix;
  headInfo: PrHeadInfo | null;
  viewerCanPush: boolean;
}): JSX.Element | null {
  const push = usePushFix(pr.id);
  const ids = useId();

  const canPushSameBranch = headInfo?.canPushSameBranch ?? false;
  // A fix with the merge pushes ONLY to the PR's own branch (GitHub sees the conflict resolved there).
  const mergeOnly = fix.merge != null;
  const [target, setTarget] = useState<'existing' | 'new'>(
    canPushSameBranch ? 'existing' : 'new',
  );
  const [branch, setBranch] = useState(() => defaultBranchName(headInfo, pr.headRefName ?? null, pr.number));
  const branchRef = useRef(false);

  useEffect(() => {
    if (!branchRef.current && headInfo?.suggestedBranch) {
      setBranch(headInfo.suggestedBranch);
      branchRef.current = true;
      if (!headInfo.canPushSameBranch && !mergeOnly) setTarget('new');
    }
  }, [headInfo, mergeOnly]);

  // THE PUSH FOOTER (lib/aiFixSession.ts `fixPushFooter`): a pushed fix — to the PR's own branch or to a new
  // one — is a record, nothing more; while an automatic push runs there is no button.
  const footer = fixPushFooter(fix, { headRef: headInfo?.headRef ?? pr.headRefName ?? null, repoFullName: pr.repoFullName });
  if (footer.kind === 'pushed') return <PushedCard fix={fix} footer={footer} />;
  // THE REVIEW LOOP works: nothing is pushed until it ends, so no Push. The round is already said once (the
  // session's status line, or the loop section), so the footer says nothing.
  if (footer.kind === 'reviewing') return null;
  if (footer.kind === 'pushing') {
    return (
      <p data-testid="ai-fix-pushing" className="text-meta text-ui-mute">
        Pushing to {footer.branch != null ? <span className="font-mono">{footer.branch}</span> : 'the PR branch'}…
      </p>
    );
  }

  if (!viewerCanPush) {
    return (
      <p className="text-meta text-ui-mute">
        You need write access to push this fix.
      </p>
    );
  }
  if (mergeOnly && !canPushSameBranch) {
    return (
      <p className="text-meta text-ui-mute">
        A fix with a merge pushes only to the PR's own branch, and you can't push to it.{' '}
        {pushTargetOffReason(headInfo, viewerCanPush)}
      </p>
    );
  }

  const effectiveTarget = mergeOnly ? 'existing' : target;
  const branchInvalid = effectiveTarget === 'new' && branch.trim().length === 0;
  const busy = push.isPending;
  const offReason = pushTargetOffReason(headInfo, viewerCanPush);

  const doPush = (): void => {
    push.mutate({
      fixId: fix.id,
      body: {
        target: effectiveTarget,
        branch: target === 'new' && !mergeOnly ? branch.trim() : undefined,
      },
    });
  };

  return (
    <div className="grid gap-x-4 gap-y-2 text-meta md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
      {/* The failed / held line sits above this box (FixResult), so it shows when Push is not offered too. */}
      <div className="min-w-0">
        <div id={`${ids}-msg`} className="mb-0.5 font-medium text-ui-mute">
          Commit message
        </div>
        <div aria-labelledby={`${ids}-msg`} className="break-words rounded-ui bg-ui-surface px-2 py-1 font-mono text-ui-ink">
          {fix.commitMessage ?? <span className="font-sans text-ui-mute">Written at push.</span>}
        </div>
      </div>

      <fieldset className="min-w-0">
        <legend className="mb-0.5 font-medium text-ui-mute">Send to</legend>
        <label className={cx('flex items-center gap-2 touch:min-h-10', canPushSameBranch ? 'text-ui-ink' : 'text-ui-mute')}>
          <RadioBox
            className="mt-0"
            checked={effectiveTarget === 'existing'}
            disabled={!canPushSameBranch || busy}
            onChange={() => setTarget('existing')}
            aria-describedby={offReason != null ? `${ids}-off` : undefined}
          />
          <span className="min-w-0">
            The PR’s branch
            {headInfo?.headRef && <span className="font-mono text-ui-mute"> ({headInfo.headRef})</span>}
          </span>
        </label>
        {offReason != null && (
          <p id={`${ids}-off`} className="ml-6 text-ui-mute">
            {offReason}
          </p>
        )}
        {!mergeOnly && (
          <label className="mt-0.5 flex items-center gap-2 text-ui-ink touch:min-h-10">
            <RadioBox
              className="mt-0"
              checked={target === 'new'}
              disabled={busy}
              onChange={() => setTarget('new')}
            />
            New branch + pull request
          </label>
        )}
        {target === 'new' && !mergeOnly && (
          <label className="mt-1 block">
            <span className="sr-only">New branch</span>
            <input
              type="text"
              aria-label="New branch"
              className="w-full rounded-ui bg-ui-surface px-2 py-1 font-mono text-meta text-ui-ink ring-1 ring-inset ring-ui-line focus:outline-none focus:ring-2 focus:ring-ui-accent touch:min-h-10"
              value={branch}
              disabled={busy}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="branch-name"
            />
          </label>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center gap-2 md:justify-end">
        {/* "Run tests": the results' one line. Push works whatever they say. */}
        <ChecksStatus checks={fix.checks} />
        {branchInvalid && <span className="text-ui-warn">Name the new branch.</span>}
        <Button variant="primary" size="sm" data-ai-fix-action="push" disabled={busy || branchInvalid} onClick={doPush}>
          {busy ? 'Pushing…' : effectiveTarget === 'new' ? 'Push + open PR' : 'Push'}
        </Button>
      </div>

      {push.isError && (
        <div className="text-meta text-ui-danger md:col-span-3">{errText(push.error)}</div>
      )}
    </div>
  );
}

/** THE FIX START QUEUE: the PR's fix waits for a free sandbox; Cancel takes it out of line (nothing ran). */
function FixWaitingLine({ prId, line, startNow }: { prId: number; line: string | null; startNow: boolean }): JSX.Element {
  const cancel = useCancelFix(prId);
  const now = useStartFixNow(prId);
  return (
    <div data-testid="ai-fix-waiting" className="mb-3 flex flex-wrap items-center gap-2 rounded-ui bg-ui-raise px-3 py-2 text-meta text-ui-ink">
      <span>{line}</span>
      {startNow && (
        <>
          <InfoButton title="Waiting for the same ticket">
            <p>
              A pull request of this ticket that this fix reads is being fixed. This fix starts when that one ends: built,
              stopped or failed. When it is built and not pushed, this fix reads it with that fix applied.
            </p>
            <p className="mt-2">Start now starts it at once, with that pull request as it is now.</p>
          </InfoButton>
          <button type="button" data-testid="ai-fix-start-now" className={BTN_PRIMARY} disabled={now.isPending || cancel.isPending} onClick={() => now.mutate()}>
            Start now
          </button>
        </>
      )}
      {now.isError && (
        <span data-testid="ai-fix-start-now-error" className="w-full text-meta text-ui-danger">
          {errText(now.error)}
        </span>
      )}
      <button type="button" className={BTN_SECONDARY} disabled={cancel.isPending} onClick={() => cancel.mutate()}>
        Cancel
      </button>
    </div>
  );
}
